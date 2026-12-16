// 예전 현장사진 · PDF 한꺼번에 옮기기(2026-12-16 사용자 '이어서 해').
// Firestore auctionPhotos(사진 한 장 = 글 하나 · PDF = 글 여러 조각, base64) → Supabase 스토리지 photos '{주인}/fs-{id}.jpg|pdf'.
// 화면(sitePhotoRepository loadSitePhoto · loadSitePdf)이 이 자리를 먼저 보므로 경매 문서는 고치지 않는다 — 볼 때 옮기기와 같은 자리 · 같은 방식.
// 올린 뒤 다시 받아 바이트가 같을 때만 Firestore 원본을 지우고 사용량(photoUsage)을 줄인다. DRY=1 이면 세기만.
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const SB = process.env.SUPABASE_URL; const KEY = process.env.SUPABASE_SECRET_KEY; const DRY = process.env.DRY === '1';
initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT ?? '{}')) });
const db = getFirestore();
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const day = new Date().toISOString().slice(0, 10);
const log = async (text, extra = {}) => {
  console.log(text);
  await fetch(`${SB}/rest/v1/cache_docs`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ collection: 'jobLog', id: `photoMove-${day}`, saved_at: Date.now(), updated_at: new Date().toISOString(), payload: { text, at: new Date().toISOString(), ...extra } }) }).catch(() => {});
};
const up = async (path, buf, type) => {
  const r = await fetch(`${SB}/storage/v1/object/photos/${path}`, { method: 'POST', headers: { ...H, 'Content-Type': type, 'x-upsert': 'true' }, body: buf });
  if (!r.ok) throw new Error(`올리기 ${r.status} ${(await r.text()).slice(0, 100)}`);
};
const down = async (path) => { const r = await fetch(`${SB}/storage/v1/object/authenticated/photos/${path}`, { headers: H }); return r.ok ? Buffer.from(await r.arrayBuffer()) : null; };
const b64buf = (s) => Buffer.from(String(s).replace(/^data:[^,]*,/, ''), 'base64');

// 전체 목록(내용 없이) — 주인 · 종류 · 조각
const heads = (await db.collection('auctionPhotos').select('uid', 'kind', 'parts', 'part', 'bytes').get()).docs;
const firsts = heads.filter((d) => !/-p\d+$/.test(d.id));
let n = { all: heads.length, items: firsts.length, photo: 0, pdf: 0, moved: 0, already: 0, fail: 0, noOwner: 0, bytes: 0 };
const fails = [];
await log(`시작 — 글 ${heads.length} · 옮길 것 ${firsts.length}${DRY ? ' (세기만)' : ''}`);
for (const h of firsts) {
  const m = h.data(); const uid = String(m.uid ?? ''); const isPdf = m.kind === 'pdf';
  if (isPdf) n.pdf++; else n.photo++;
  if (!uid) { n.noOwner++; continue; }
  if (DRY) continue;
  try {
    const cnt = isPdf ? Number(m.parts) || 1 : 1;
    const refs = Array.from({ length: cnt }, (_, i) => db.collection('auctionPhotos').doc(i === 0 ? h.id : `${h.id}-p${i}`));
    const snaps = await db.getAll(...refs);
    if (snaps.some((s) => !s.exists)) throw new Error('조각이 모자람');
    const raw = snaps.map((s) => String(s.get('dataUrl') ?? '')).join('');
    const buf = isPdf ? b64buf(raw) : b64buf(raw);
    if (!buf.length) throw new Error('빈 내용');
    const path = `${uid}/fs-${h.id}.${isPdf ? 'pdf' : 'jpg'}`;
    const have = await down(path);
    if (!(have && have.equals(buf))) {
      await up(path, buf, isPdf ? 'application/pdf' : 'image/jpeg');
      const back = await down(path);
      if (!(back && back.equals(buf))) throw new Error('올린 뒤 받은 것이 다름');
    } else n.already++;
    // 화면과 같은 셈으로 사용량을 줄인다 — 사진은 bytes, PDF 는 base64 글자 수
    const dec = isPdf ? raw.length : (Number(m.bytes) || raw.length);
    const batch = db.batch();
    for (const r of refs) batch.delete(r);
    batch.set(db.collection('photoUsage').doc(uid), { totalBytes: FieldValue.increment(-dec), updatedAt: Date.now() }, { merge: true });
    await batch.commit();
    n.moved++; n.bytes += buf.length;
  } catch (e) { n.fail++; fails.push(`${h.id} ${String(e.message ?? e).slice(0, 80)}`); }
  if ((n.moved + n.fail) % 50 === 0) await log(`진행 — 옮김 ${n.moved} · 실패 ${n.fail} / ${firsts.length}`, { n });
}
await log(`끝 — 사진 ${n.photo} · PDF ${n.pdf} · 옮김 ${n.moved}(이미 있던 것 ${n.already}) · 실패 ${n.fail} · 주인 없음 ${n.noOwner} · ${(n.bytes / 1e6).toFixed(1)}MB${DRY ? ' (세기만)' : ''}`, { n, fails: fails.slice(0, 30) });
