// 예전(Firebase 에서 옮긴) 현장사진 · PDF 정리(2026-12-17 사용자 '압축 안 돼 있으면 압축하고, 물건과 매칭이 안 되거나 필요 없으면 다 지워').
// 대상: Supabase 스토리지 photos 의 '{uid}/fs-{예전 id}.jpg|pdf' 만(새로 올린 사진 · 법원 사진 court-thumb 은 건드리지 않는다).
//  · 쓰는 것 = 같은 주인(uid)의 경매 문서(auctions — 휴지통 · 보관함 물건 포함) 어딘가에 그 예전 id 가 있는 것. 화면(sitePhotoRepository)이 이 id 로 fs- 사본을 찾는다.
//  · 안 쓰는 것 = 주인의 어느 경매 문서에도 id 가 없는 것 → 지운다. 경매 문서를 못 읽었거나 0개인 주인은 하나도 지우지 않는다.
//  · 쓰는 사진은 법원 사진(court-thumb)과 같게 WebP 화질 75 로 다시 만들어(크기는 그대로), 더 작을 때만 같은 자리('.jpg' 이름 그대로 · 형식 image/webp)에 덮고 다시 받아 바이트 확인.
//  · PDF 는 줄이지 않는다(세기만). 사용량(photoUsage)은 Firestore 사진만 세므로 Supabase 사본은 셈에 없다 — 고칠 것 없음.
// DRY=1 이면 세기만. 기록: cache_docs jobLog 'photoTidy-2026-12-17' (경로 · 개수만, 이름 · 주소는 적지 않는다)
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import sharp from 'sharp';

const SB = process.env.SUPABASE_URL; const KEY = process.env.SUPABASE_SECRET_KEY; const DRY = process.env.DRY === '1'; const NO_SHRINK = true;
initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT ?? '{}')) });
const db = getFirestore();
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const log = async (text, extra = {}) => {
  console.log(text, JSON.stringify(extra).slice(0, 3000));
  await fetch(`${SB}/rest/v1/cache_docs`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ collection: 'jobLog', id: 'photoTidy-2026-12-17', saved_at: Date.now(), updated_at: new Date().toISOString(), payload: { text, at: new Date().toISOString(), dry: DRY, ...extra } }) }).catch(() => {});
};
const list = async (prefix) => {
  const out = [];
  for (let off = 0; ; off += 1000) {
    const r = await fetch(`${SB}/storage/v1/object/list/photos`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix, limit: 1000, offset: off, sortBy: { column: 'name', order: 'asc' } }) });
    if (!r.ok) throw new Error(`목록 ${r.status} ${(await r.text()).slice(0, 100)}`);
    const a = await r.json(); out.push(...a); if (a.length < 1000) return out;
  }
};
const down = async (path) => { const r = await fetch(`${SB}/storage/v1/object/authenticated/photos/${path}`, { headers: H }); return r.ok ? Buffer.from(await r.arrayBuffer()) : null; };
const up = async (path, buf) => {   // 자리는 앱이 읽는 '{uid}/fs-{id}.jpg' 그대로, 형식만 image/webp(앱은 받은 blob 형식으로 dataURL 을 만든다)
  const r = await fetch(`${SB}/storage/v1/object/photos/${path}`, { method: 'POST', headers: { ...H, 'Content-Type': 'image/webp', 'x-upsert': 'true' }, body: buf });
  if (!r.ok) throw new Error(`올리기 ${r.status} ${(await r.text()).slice(0, 100)}`);
};
const del = async (paths) => {
  if (!paths.length) return true;
  const r = await fetch(`${SB}/storage/v1/object/photos`, { method: 'DELETE', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: paths }) });
  return r.ok;
};

const uids = (await list('')).filter((x) => !x.id).map((x) => x.name);   // 폴더 = 주인
const per = {}; const gone = []; const shrunk = []; const fails = [];
const T = { uids: uids.length, fs: 0, jpg: 0, pdf: 0, used: 0, unused: 0, unusedBytes: 0, big: 0, bigBytes: 0, afterBytes: 0, deleted: 0, shrunk: 0, skippedUids: 0 };
await log(`시작 — 주인 폴더 ${uids.length}개${DRY ? ' (세기만)' : ''}`);
for (const uid of uids) {
  const files = (await list(`${uid}/`)).filter((f) => f.id && /^fs-/.test(f.name));
  if (!files.length) continue;
  const p = { fs: files.length, jpg: 0, pdf: 0, used: 0, unused: 0, docs: 0, big: 0, note: '' };
  per[uid.slice(0, 6)] = p; T.fs += files.length;
  let blob = '';
  try {
    const snap = await db.collection('auctions').where('uid', '==', uid).get();
    p.docs = snap.size; blob = snap.docs.map((d) => JSON.stringify(d.data())).join('\n');
  } catch (e) { p.note = `경매 문서 못 읽음 — 지우지 않음 (${String(e.message || e).slice(0, 60)})`; }
  const canDel = !p.note && p.docs > 0;
  if (!p.note && !p.docs) p.note = '경매 문서 0개 — 지우지 않음';
  if (!canDel) T.skippedUids++;
  const drop = [];
  for (const f of files) {
    const isPdf = /\.pdf$/i.test(f.name); const id = f.name.replace(/^fs-/, '').replace(/\.(jpe?g|pdf)$/i, '');
    const size = Number(f.metadata && f.metadata.size) || 0; const path = `${uid}/${f.name}`;
    if (isPdf) { p.pdf++; T.pdf++; } else { p.jpg++; T.jpg++; }
    const used = !canDel || blob.includes(id);   // 못 읽은 주인은 모두 '쓰는 것'으로 본다
    if (!used) { p.unused++; T.unused++; T.unusedBytes += size; drop.push(path); continue; }
    p.used++; T.used++;
    if (isPdf || NO_SHRINK) continue;   // 압축은 하지 않는다(12-17 00:20 사용자 '삭제하면 되지 압축을 왜 해')
    try {
      const buf = await down(path); if (!buf) throw new Error('받기 실패');
      const m = await sharp(buf).metadata();
      if (m.format === 'webp') continue;   // 이미 줄인 것
      const out = await sharp(buf).webp({ quality: 75 }).toBuffer();   // 법원 사진과 같게 — WebP 화질 75, 크기(긴 변)는 그대로(12-17 사용자 '법원 사진이랑 동일하게')
      if (out.length >= buf.length) continue;
      p.big++; T.big++; T.bigBytes += buf.length; T.afterBytes += out.length;
      if (DRY) continue;
      await up(path, out);
      const back = await down(path);
      if (!(back && back.equals(out))) throw new Error('덮은 뒤 받은 것이 다름');
      T.shrunk++; shrunk.push(path);
    } catch (e) { fails.push(`${path} ${String(e.message || e).slice(0, 60)}`); }
  }
  gone.push(...drop);   // 지우기는 넓게 다시 찾은 뒤에
}
// 넓게 다시 찾기 — '안 쓰는 것' id 가 주인 상관없이 모든 경매 문서 · 다른 컬렉션 어디에라도 있는지(있으면 지우지 않는다)
const wide = { checked: 0, found: [] };
if (gone.length) {
  let all = '';
  for (const c of await db.listCollections()) {
    if (['auctionPhotos'].includes(c.id)) continue;
    try { const q = await c.get(); all += q.docs.map((d) => JSON.stringify(d.data())).join('\n'); wide.checked += q.size; } catch { /* 건너뜀 */ }
  }
  const idOf = (p) => p.split('/').pop().replace(/^fs-/, '').replace(/\.(jpe?g|pdf)$/i, '');
  const hit = gone.filter((p) => all.includes(idOf(p)));
  wide.found = hit;
}
const keepWide = new Set(wide.found);
const drops = gone.filter((p) => !keepWide.has(p));
if (!DRY) for (let i = 0; i < drops.length; i += 100) { const part = drops.slice(i, i + 100); if (await del(part)) T.deleted += part.length; else fails.push(`지우기 실패 ${part.length}개`); }
const mb = (b) => (b / 1e6).toFixed(1);
const text = `${DRY ? '세어 보기 — ' : '끝 — '}fs 파일 ${T.fs}(사진 ${T.jpg} · PDF ${T.pdf}) · 쓰는 것 ${T.used} · 안 쓰는 것 ${T.unused}(${mb(T.unusedBytes)}MB)${DRY ? '' : ` 지움 ${T.deleted}`} · 줄일 사진 ${T.big}(${mb(T.bigBytes)}MB → ${mb(T.afterBytes)}MB)${DRY ? '' : ` 줄임 ${T.shrunk}`} · 지우기 건너뛴 주인 ${T.skippedUids} · 실패 ${fails.length}`;
await log(`${text} · 넓게 찾기 문서 ${wide.checked} 중 안 쓰는 것이 나온 곳 ${wide.found.length}`, { T, per, wide, [DRY ? 'willDelete' : 'deleted']: drops, shrunk, fails });
