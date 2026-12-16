// 주인 없는 5월 물건 3건 · 예전 Firebase 사진 4장 완전 삭제(2026-12-17 사용자 '그 사진 아예 다 지워. 흔적도 없이').
// 정확히 아래 세 물건만: 문서가 있고, 주인 칸이 없고, 사진 칸이 site-photos 를 가리킬 때만 지운다.
// 지우는 것: 경매 문서(안쪽 하위 컬렉션까지) · Firebase Storage site-photos/{물건}/ 파일 · 다른 컬렉션에서 auctionId 로 이 물건을 가리키는 문서.
// 끝나면 다시 세어 0 인지 확인. 기록(jobLog)에는 물건 id · 개수만 남긴다(이름 · 주소는 적지 않음).
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldPath } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

const SB = process.env.SUPABASE_URL; const KEY = process.env.SUPABASE_SECRET_KEY;
const IDS = ['07442854-3b75-4f0f-88a2-8dd886f95857', '0a70a7d5-fcad-4ab0-b452-d954a508914e', '43f5cbd1-0f77-4c89-b54c-2ee058018c8f'];
initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT ?? '{}')) });
const db = getFirestore(); const bucket = getStorage().bucket('terryauction-6b374.firebasestorage.app');
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const log = async (text, extra = {}) => {
  console.log(text, JSON.stringify(extra));
  await fetch(`${SB}/rest/v1/cache_docs`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ collection: 'jobLog', id: 'fbStorageWipe-2026-12-17', saved_at: Date.now(), updated_at: new Date().toISOString(), payload: { text, at: new Date().toISOString(), ...extra } }) }).catch(() => {});
};
const OWN = ['uid', 'ownerUid', 'ownerId', 'userId', 'createdBy', 'owner'];
const n = { docs: 0, sub: 0, files: 0, refs: 0, skipped: [] };
const refsOf = async (id) => {   // 다른 컬렉션에서 auctionId 로 이 물건을 가리키는 문서
  const out = [];
  for (const c of await db.listCollections()) {
    if (c.id === 'auctions') continue;
    try { const q = await c.where('auctionId', '==', id).get(); q.docs.forEach((d) => out.push(d.ref)); } catch { /* 색인 없음 등 — 건너뜀 */ }
  }
  return out;
};
for (const id of IDS) {
  const ref = db.collection('auctions').doc(id); const snap = await ref.get();
  const [files] = await bucket.getFiles({ prefix: `site-photos/${id}/` });
  if (snap.exists) {
    const d = snap.data() || {};
    if (OWN.some((k) => typeof d[k] === 'string' && d[k])) { n.skipped.push(`${id} 주인 칸 있음`); continue; }
    const sp = JSON.stringify(d.sitePhotos ?? '');
    if (!sp.includes('site-photos')) { n.skipped.push(`${id} 사진 칸이 다름`); continue; }
    const subs = await ref.listCollections(); for (const s of subs) n.sub += (await s.get()).size;
    await db.recursiveDelete(ref); n.docs++;
  }
  for (const r of await refsOf(id)) { await db.recursiveDelete(r); n.refs++; }
  for (const f of files) { await f.delete(); n.files++; }
}
// 다시 세기
const left = { docs: 0, files: 0, refs: 0 };
for (const id of IDS) {
  if ((await db.collection('auctions').doc(id).get()).exists) left.docs++;
  left.files += (await bucket.getFiles({ prefix: `site-photos/${id}/` }))[0].length;
  left.refs += (await refsOf(id)).length;
}
const [all] = await bucket.getFiles();
await log(`끝 — 물건 문서 ${n.docs} · 하위 문서 ${n.sub} · 가리키던 문서 ${n.refs} · 사진 ${n.files} 지움 · 남은 것 문서 ${left.docs} · 사진 ${left.files} · 가리킴 ${left.refs} · Firebase 스토리지 전체 ${all.length}개${n.skipped.length ? ` · 건너뜀 ${n.skipped.join(', ')}` : ''}`, { n, left, bucketFiles: all.length });
