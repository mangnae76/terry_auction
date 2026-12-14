import {
  arrayRemove,
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, firestore } from './firebase';
import { getSupabase } from './supabase';

// ===== Supabase 파일 저장소(2026-12-05 사용자 '사진 저장소는 슈퍼베이스로') =====
// 새 사진 · PDF 는 Supabase 버킷 'photos' 의 '{uid}/{id}.jpg|pdf' 에 파일 그대로 둔다. 경매 문서에는 'sb~{uid}/{id}.jpg'(사진) ·
// 'pdf:sb~{uid}/{id}.pdf:{이름}'(PDF) 한 줄만. 예전 것(Firestore auctionPhotos base64)은 그대로 읽는다.
// 버킷이 아직 없거나(사용자 SQL 전) 오류면 예전처럼 Firestore 에 저장한다.
const SB = 'sb~';
const BUCKET = 'photos';
const isSb = (entry: string) => entry.startsWith(SB);
const sbPath = (entry: string) => entry.slice(SB.length);
const sbClient = async () => { const c = await getSupabase(); if (!c) throw new Error('Supabase 설정이 없습니다'); return c; };
const sbUpload = async (path: string, blob: Blob, type: string, upsert = false) => {
  const { error } = await (await sbClient()).storage.from(BUCKET).upload(path, blob, { contentType: type, upsert });
  if (error) throw new Error(error.message);
};
const sbDownload = async (path: string): Promise<Blob | null> => {
  const { data, error } = await (await sbClient()).storage.from(BUCKET).download(path);
  return error || !data ? null : data;
};
const sbRemove = async (path: string) => { await (await sbClient()).storage.from(BUCKET).remove([path]); };
/** 예전(Firestore) 사진 · PDF 를 볼 때 Supabase 로 옮긴다(2026-12-05 사용자 '볼 때 옮기기').
 *  옮긴 사본은 '{uid}/fs-{예전 id}.jpg|pdf' — 경매 문서의 항목(예전 id)은 그대로 두고, 읽을 때 이 자리를 먼저 본다(문서를 고치지 않아 덮어쓰기 위험이 없다).
 *  사본이 생기면 Firestore 원본은 지운다. 사진은 주인만 볼 수 있어 보는 사람 = 주인 */
const meUid = () => auth?.currentUser?.uid ?? '';
const fsCopy = (id: string, ext: 'jpg' | 'pdf') => { const u = meUid(); return u ? `${u}/fs-${id}.${ext}` : ''; };
const blobToDataUrl = (b: Blob): Promise<string> => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result ?? '')); r.onerror = () => no(new Error('파일을 읽지 못했습니다.')); r.readAsDataURL(b); });
const dataUrlToBlob = (dataUrl: string): Blob => { const [meta, b64] = dataUrl.split(','); const bin = atob(b64); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i += 1) u8[i] = bin.charCodeAt(i); return new Blob([u8], { type: meta.match(/data:([^;]+)/)?.[1] ?? 'image/jpeg' }); };

// 현장사진은 Firestore에 장당 1문서로 저장한다.
// 경매 문서(auctions/{id}) 안에 base64를 넣으면 1MiB 문서 한계를 넘기 때문에
// auctionPhotos 컬렉션으로 분리하고, 경매 문서에는 photoId만 남긴다.
const COLLECTION_NAME = 'auctionPhotos';
const AUCTION_COLLECTION = 'auctions';

// 사용량 누계 문서. 총량을 알려고 사진 문서를 전부 읽으면 base64까지 내려받게 되므로
// 저장/삭제할 때마다 바이트 수를 증감시켜 누계만 따로 관리한다.
const USAGE_COLLECTION = 'photoUsage';

// Firestore 문서 한계 1MiB. base64 문자열 외 필드와 오버헤드를 감안해 여유를 둔다.
const MAX_DATA_URL_BYTES = 900 * 1024;

// 사진에 배정하는 예산. 무료 한도 1 GiB는 경매·자금 문서와 인덱스 용량까지 함께 쓰므로
// 전부를 사진에 주면 한도를 넘는다. 900 MiB만 사진 몫으로 두고 나머지를 여유로 남긴다.
export const PHOTO_BUDGET_BYTES = 900 * 1024 * 1024;

// 한 번 업로드에서 삭제를 시도할 최대 장수 (폭주 방지)
const MAX_EVICTIONS_PER_UPLOAD = 50;

// 압축 단계 — 순서대로 시도하며 MAX_DATA_URL_BYTES 아래로 떨어지면 채택
// 첫 단계 긴 변 1024 · 70% → 800 · 60%(2026-12-13 사용자 — 사용자 DB 에 쌓이니 더 낮게)
const COMPRESSION_STEPS: Array<{ maxEdge: number; quality: number }> = [
  { maxEdge: 800, quality: 0.6 },
  { maxEdge: 800, quality: 0.5 },
  { maxEdge: 640, quality: 0.45 },
  { maxEdge: 512, quality: 0.4 },
];

// 문서 ID를 시간순으로 정렬 가능하게 만든다.
// 이렇게 해야 orderBy(documentId())만으로 "예전 것부터"를 얻을 수 있고,
// createdAt으로 정렬할 때 필요한 복합 색인을 만들지 않아도 된다.
const createPhotoId = (): string => {
  const stamp = Date.now().toString().padStart(14, '0');
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${stamp}-${rand}`;
};

const loadImage = (blob: Blob): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('이미지를 읽을 수 없습니다. (HEIC 등 미지원 형식일 수 있습니다)'));
    };
    img.src = url;
  });

// dataURL의 실제 바이트 수 — base64는 원본의 약 4/3
const dataUrlBytes = (dataUrl: string): number => {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return Math.ceil((b64.length * 3) / 4);
};

const drawToDataUrl = (img: HTMLImageElement, maxEdge: number, quality: number): string => {
  const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('이미지 압축에 실패했습니다.');
  // JPEG은 투명도가 없으므로 흰 배경을 깔아 PNG 투명 영역이 검게 나오는 것을 막는다
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', quality);
};

export const compressImage = async (file: File | Blob): Promise<string> => {
  const img = await loadImage(file);
  let last = '';
  for (const step of COMPRESSION_STEPS) {
    last = drawToDataUrl(img, step.maxEdge, step.quality);
    if (dataUrlBytes(last) <= MAX_DATA_URL_BYTES) return last;
  }
  throw new Error('사진 용량이 너무 큽니다. 더 작은 이미지를 사용해 주세요.');
};

export const isPhotoId = (entry: string): boolean =>
  !entry.startsWith('http') && !entry.startsWith('data:') && !isPdfEntry(entry);

// === PDF 서류 (AI 분석 요청 칸) ===
// 사진과 같은 auctionPhotos 컬렉션에 둔다(보안 규칙이 같다). PDF는 줄이지 않으므로
// 900KB 조각으로 나눠 '<id>'(첫 조각) · '<id>-p1' · '<id>-p2' … 문서에 나눠 담는다.
// 경매 문서에는 'pdf:<id>:<파일 이름>' 한 줄만 남긴다 — 이름을 보이려고 조각을 읽지 않게.
const PDF_PREFIX = 'pdf:';
/** 한 파일 상한 — 조각 열한 개 남짓 */
export const PDF_MAX_BYTES = 10 * 1024 * 1024;
/** 매각물건명세서 그리기 자료 표('specd:{사건열쇠}:{이름}', 2026-12-15) — PDF 처럼 서류 칸에 놓이고 열면 다시 그린 명세서가 뜬다. 파일 저장소엔 아무것도 없다 */
const SPECD = 'specd:';
export const isSpecdEntryLite = (entry: string): boolean => entry.startsWith(SPECD);
export const isPdfEntry = (entry: string): boolean => entry.startsWith(PDF_PREFIX) || entry.startsWith(SPECD);
const pdfIdOf = (entry: string) => entry.slice(PDF_PREFIX.length).split(':')[0];
export const pdfNameOf = (entry: string): string => {
  const raw = entry.slice(entry.startsWith(SPECD) ? SPECD.length : PDF_PREFIX.length).split(':').slice(1).join(':');
  try { return decodeURIComponent(raw) || 'PDF'; } catch { return raw || 'PDF'; }
};
export const isPdfFile = (file: File) =>
  file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

const fileToBase64 = (file: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result ?? '');
      resolve(s.slice(s.indexOf(',') + 1));
    };
    reader.onerror = () => reject(new Error('파일을 읽지 못했습니다.'));
    reader.readAsDataURL(file);
  });

export const saveSitePdf = async (auctionId: string, uid: string, file: File): Promise<string> => {
  if (!firestore) throw new Error('Firestore에 연결되지 않았습니다.');
  if (!uid) throw new Error('로그인이 필요합니다.');
  if (file.size > PDF_MAX_BYTES) throw new Error('PDF는 10MB까지 올릴 수 있습니다.');
  try {   // Supabase 파일 저장소 먼저 — 파일 그대로
    const path = `${uid}/${createPhotoId()}.pdf`;
    await sbUpload(path, file, 'application/pdf');
    return `${PDF_PREFIX}${SB}${path}:${encodeURIComponent(file.name)}`;
  } catch (e) { console.warn('[사진 저장소] Supabase 에 못 올려 Firestore 에 저장합니다', e); }
  const b64 = await fileToBase64(file);
  const CHUNK = MAX_DATA_URL_BYTES; // base64 글자 수 = 문서 안 바이트 수
  const parts: string[] = [];
  for (let i = 0; i < b64.length; i += CHUNK) parts.push(b64.slice(i, i + CHUNK));
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  // 사진과 같은 예산을 쓴다 — 넘으면 오래된 것부터 비운다
  await evictOldestPhotos(uid, total, await readUsageBytes(uid));
  const id = createPhotoId();
  const now = Date.now();
  await Promise.all(parts.map((part, i) => setDoc(doc(firestore!, COLLECTION_NAME, i === 0 ? id : `${id}-p${i}`), {
    uid, auctionId, kind: 'pdf', name: file.name, parts: parts.length, part: i,
    dataUrl: part, bytes: part.length, createdAt: now,
  })));
  await addUsageBytes(uid, total);
  return `${PDF_PREFIX}${id}:${encodeURIComponent(file.name)}`;
};

/** 조각을 모아 PDF Blob 으로 — 열어 보기·AI 분석에 쓴다 */
export const loadSitePdf = async (entry: string): Promise<Blob | null> => {
  if (entry.startsWith(SPECD)) {   /* 명세서 그리기 자료 — 다시 그린 한 장(HTML). pdf.js 없는 가벼운 모듈만 부른다 */
    const v = await import('./specDrawView');
    const draw = await v.loadSpecDraw(v.specdKeyOf(entry)); if (!draw) return null;
    return new Blob([v.specDrawDocHtml(draw, pdfNameOf(entry).replace(/\.pdf$/i, ''))], { type: 'text/html' });
  }
  const id = pdfIdOf(entry);
  if (isSb(id)) { const b = await sbDownload(sbPath(id)); return b ? new Blob([b], { type: 'application/pdf' }) : null; }
  const cp = fsCopy(id, 'pdf');
  if (cp) { const b = await sbDownload(cp).catch(() => null); if (b) return new Blob([b], { type: 'application/pdf' }); }   // 이미 옮긴 것
  if (!firestore) return null;
  const first = await getDoc(doc(firestore, COLLECTION_NAME, id));
  if (!first.exists()) return null;
  const n = Number(first.data().parts) || 1;
  const rest = await Promise.all(
    Array.from({ length: n - 1 }, (_, i) => getDoc(doc(firestore!, COLLECTION_NAME, `${id}-p${i + 1}`))),
  );
  const b64 = [first, ...rest].map((s) => (s.exists() ? String(s.data().dataUrl ?? '') : '')).join('');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const owner = String(first.data().uid ?? '');
  if (cp && owner === meUid() && b64) {   // 옮기기 — 올라가면 조각 문서를 지운다
    void (async () => {
      try {
        await sbUpload(cp, blob, 'application/pdf', true);
        for (let i = 0; i < n; i += 1) await deleteDoc(doc(firestore!, COLLECTION_NAME, i === 0 ? id : `${id}-p${i}`));
        await addUsageBytes(owner, -b64.length);
      } catch (e) { console.warn('[PDF 옮기기] 다음에 다시', e); }
    })();
  }
  return blob;
};

export const deleteSitePdf = async (entry: string, uid: string): Promise<void> => {
  if (entry.startsWith(SPECD)) return;   // 그리기 자료는 명세서 저장소 한 곳 — 칸에서 빼도 지우지 않는다
  const id = pdfIdOf(entry);
  if (isSb(id)) { await sbRemove(sbPath(id)); return; }
  const cp = fsCopy(id, 'pdf'); if (cp) await sbRemove(cp).catch(() => undefined);   // 옮긴 사본도
  if (!firestore) return;
  const first = await getDoc(doc(firestore, COLLECTION_NAME, id));
  const n = first.exists() ? Number(first.data().parts) || 1 : 1;
  for (let i = 0; i < n; i += 1) await deleteSitePhoto(i === 0 ? id : `${id}-p${i}`, uid);
};

const usageRef = (uid: string) => doc(firestore!, USAGE_COLLECTION, uid);

export const readUsageBytes = async (uid: string): Promise<number> => {
  if (!firestore || !uid) return 0;
  const snap = await getDoc(usageRef(uid));
  const value = snap.exists() ? Number(snap.data().totalBytes) : 0;
  // 누계가 어긋나 음수가 되더라도 0 아래로는 내려가지 않게 한다
  return Number.isFinite(value) && value > 0 ? value : 0;
};

const addUsageBytes = async (uid: string, delta: number): Promise<void> => {
  if (!firestore || !uid || delta === 0) return;
  await setDoc(usageRef(uid), { totalBytes: increment(delta), updatedAt: Date.now() }, { merge: true });
};

export type EvictedPhoto = { photoId: string; auctionId: string; bytes: number };

// 예산을 넘지 않도록 오래된 사진부터 지운다.
// 사진 문서에는 base64가 들어 있어 한 번에 여러 건을 읽으면 전송량이 커지므로 1건씩 처리한다.
const evictOldestPhotos = async (
  uid: string,
  needBytes: number,
  currentTotal: number,
): Promise<EvictedPhoto[]> => {
  if (!firestore) return [];
  const evicted: EvictedPhoto[] = [];
  let total = currentTotal;

  for (let i = 0; i < MAX_EVICTIONS_PER_UPLOAD; i += 1) {
    if (total + needBytes <= PHOTO_BUDGET_BYTES) break;
    const snap = await getDocs(
      query(
        collection(firestore, COLLECTION_NAME),
        where('uid', '==', uid),
        orderBy(documentId()),
        limit(1),
      ),
    );
    if (snap.empty) break;
    const oldest = snap.docs[0];
    const data = oldest.data() as { auctionId?: string; bytes?: number; dataUrl?: string };
    const bytes = Number(data.bytes) || dataUrlBytes(data.dataUrl ?? '');
    const auctionId = data.auctionId ?? '';

    await deleteDoc(oldest.ref);
    // 경매 문서에 남은 참조도 함께 끊어야 깨진 썸네일이 남지 않는다
    if (auctionId) {
      await updateDoc(doc(firestore, AUCTION_COLLECTION, auctionId), {
        sitePhotos: arrayRemove(oldest.id),
      }).catch(() => undefined);
    }
    total -= bytes;
    evicted.push({ photoId: oldest.id, auctionId, bytes });
  }

  if (evicted.length > 0) {
    const freed = evicted.reduce((sum, e) => sum + e.bytes, 0);
    await addUsageBytes(uid, -freed);
  }
  return evicted;
};

export const saveSitePhoto = async (
  auctionId: string,
  uid: string,
  file: File | Blob,
): Promise<{ photoId: string; dataUrl: string; evicted: EvictedPhoto[] }> => {
  if (!firestore) throw new Error('Firestore에 연결되지 않았습니다.');
  if (!uid) throw new Error('로그인이 필요합니다.');
  const dataUrl = await compressImage(file);
  const bytes = dataUrlBytes(dataUrl);
  try {   // Supabase 파일 저장소 먼저 — 줄인 JPEG 그대로(용량 예산 · 오래된 것 비우기는 Firestore 몫이라 하지 않는다)
    const path = `${uid}/${createPhotoId()}.jpg`;
    await sbUpload(path, dataUrlToBlob(dataUrl), 'image/jpeg');
    return { photoId: `${SB}${path}`, dataUrl, evicted: [] };
  } catch (e) { console.warn('[사진 저장소] Supabase 에 못 올려 Firestore 에 저장합니다', e); }

  // 새 사진을 넣었을 때 예산을 넘으면 넘지 않을 만큼 오래된 것부터 비운다
  const total = await readUsageBytes(uid);
  const evicted = await evictOldestPhotos(uid, bytes, total);

  const photoId = createPhotoId();
  await setDoc(doc(firestore, COLLECTION_NAME, photoId), {
    uid,
    auctionId,
    dataUrl,
    bytes,
    createdAt: Date.now(),
  });
  await addUsageBytes(uid, bytes);
  // dataUrl을 함께 돌려주어 저장 직후 화면 표시에 재조회가 필요 없게 한다
  return { photoId, dataUrl, evicted };
};

export const loadSitePhoto = async (photoId: string): Promise<string> => {
  if (isSb(photoId)) { const b = await sbDownload(sbPath(photoId)); return b ? blobToDataUrl(b) : ''; }
  const cp = fsCopy(photoId, 'jpg');
  if (cp) { const b = await sbDownload(cp).catch(() => null); if (b) return blobToDataUrl(b); }   // 이미 옮긴 것
  if (!firestore) return '';
  const ref = doc(firestore, COLLECTION_NAME, photoId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return '';
  const d = snap.data() as { dataUrl?: string; uid?: string; bytes?: number };
  const dataUrl = d.dataUrl ?? '';
  if (dataUrl && cp && d.uid === meUid()) {   // 옮기기 — 올라가면 원본을 지운다(실패하면 다음에 볼 때 다시)
    void (async () => {
      try {
        await sbUpload(cp, dataUrlToBlob(dataUrl), 'image/jpeg', true);
        await deleteDoc(ref);
        await addUsageBytes(d.uid!, -(Number(d.bytes) || dataUrlBytes(dataUrl)));
      } catch (e) { console.warn('[사진 옮기기] 다음에 다시', e); }
    })();
  }
  return dataUrl;
};

export const deleteSitePhoto = async (photoId: string, uid: string): Promise<void> => {
  if (isSb(photoId)) { await sbRemove(sbPath(photoId)); return; }
  const cp = fsCopy(photoId, 'jpg'); if (cp) await sbRemove(cp).catch(() => undefined);   // 옮긴 사본도
  if (!firestore) return;
  const ref = doc(firestore, COLLECTION_NAME, photoId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;   // 이미 옮겨 원본이 없는 것
  const bytes = Number(snap.data().bytes) || 0;
  await deleteDoc(ref);
  if (bytes > 0) await addUsageBytes(uid, -bytes);
};
