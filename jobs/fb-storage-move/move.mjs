// 예전 Firebase Storage 파일 → Supabase 스토리지 photos 로 옮기기(2026-12-17 사용자 '그 스토리지로 옮겨. 나머지도 전부 다').
// 버킷의 모든 파일마다: 경매 문서(auctions — 경로 두 번째 조각이 물건 id, 없으면 전체에서 주소를 찾음)에서 그 파일 주소가 든 칸을 찾고,
// 주인(문서 uid) 폴더 '{uid}/fbs-{파일 이름}' 에 올린 뒤 다시 받아 바이트가 같을 때만 → 그 칸 하나만 'sb~{경로}'(앱 · 웹 사진 꼴)로 바꾸고 → Firebase 파일을 지운다.
// 주인을 못 찾으면 옮기지도 지우지도 않고 목록만. Firebase Storage 사진은 사용량(photoUsage)에 들어 있지 않았으므로 셈은 그대로. DRY=1 이면 찾기만.
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

const SB = process.env.SUPABASE_URL; const KEY = process.env.SUPABASE_SECRET_KEY; const DRY = process.env.DRY === '1';
const BUCKET = 'terryauction-6b374.firebasestorage.app';
initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT ?? '{}')) });
const db = getFirestore(); const bucket = getStorage().bucket(BUCKET);
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const LOG_ID = 'fbStorageMove-2026-12-17';
const log = async (text, extra = {}) => {
  console.log(text, JSON.stringify(extra).slice(0, 2000));
  await fetch(`${SB}/rest/v1/cache_docs`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ collection: 'jobLog', id: LOG_ID, saved_at: Date.now(), updated_at: new Date().toISOString(), payload: { text, at: new Date().toISOString(), ...extra } }) }).catch(() => {});
};
const up = async (path, buf, type) => {
  const r = await fetch(`${SB}/storage/v1/object/photos/${path}`, { method: 'POST', headers: { ...H, 'Content-Type': type, 'x-upsert': 'true' }, body: buf });
  if (!r.ok) throw new Error(`올리기 ${r.status} ${(await r.text()).slice(0, 100)}`);
};
const down = async (path) => { const r = await fetch(`${SB}/storage/v1/object/authenticated/photos/${path}`, { headers: H }); return r.ok ? Buffer.from(await r.arrayBuffer()) : null; };

// 문서 안에서 이 파일 주소가 든 칸 — 최상위 칸만(문자열 · 문자열 배열). 다운로드 주소는 경로가 %2F 로 들어 있다
const hits = (data, name) => {
  const enc = encodeURIComponent(name); const has = (s) => typeof s === 'string' && (s.includes(enc) || s.includes(name));
  const out = [];
  for (const [k, v] of Object.entries(data || {})) {
    if (has(v)) out.push({ field: k, kind: 'str', old: v });
    else if (Array.isArray(v)) v.forEach((e, i) => { if (has(e)) out.push({ field: k, kind: 'arr', i, old: e }); });
    else if (v && typeof v === 'object' && has(JSON.stringify(v))) out.push({ field: k, kind: 'deep' });   // 안쪽 깊은 칸 — 고치지 않고 알리기만
  }
  return out;
};

const [files] = await bucket.getFiles({ autoPaginate: true });
let ALL = null;   // 경로로 못 찾을 때만 전체 경매 문서를 한 번 읽는다
const rows = []; const n = { files: files.length, moved: 0, fixed: 0, deleted: 0, noOwner: 0, unused: 0, fail: 0, bytes: 0 };
await log(`시작 — Firebase 파일 ${files.length}개${DRY ? ' (찾기만)' : ''}`);
for (const f of files) {
  const name = f.name; const seg = name.split('/'); const base = seg[seg.length - 1];
  const row = { name, size: Number(f.metadata?.size) || 0, type: f.metadata?.contentType || '' };
  try {
    let found = [];
    const byId = seg.length >= 3 ? await db.collection('auctions').doc(seg[1]).get() : null;
    if (byId && byId.exists) { const h = hits(byId.data(), name); if (h.length || !found.length) found = [{ snap: byId, h }]; }
    if (!found.length || !found.some((x) => x.h.length)) {
      ALL = ALL || (await db.collection('auctions').get()).docs;
      const more = ALL.map((s) => ({ snap: s, h: hits(s.data(), name) })).filter((x) => x.h.length);
      if (more.length) found = more;
    }
    const OWN = ['uid', 'ownerUid', 'ownerId', 'userId', 'createdBy', 'owner'];
    const owner = found.map((x) => { const d = x.snap.data() || {}; return OWN.map((k) => (typeof d[k] === 'string' ? d[k] : '')).find(Boolean) || ''; }).find(Boolean) || '';
    { const d = (found[0] && found[0].snap.data()) || {}; row.peek = Object.fromEntries(Object.entries(d).filter(([k]) => /uid|user|owner|creat|updat|address|case|title|name/i.test(k)).map(([k, v]) => [k, String(typeof v === 'object' && v && v.toDate ? v.toDate().toISOString() : v).slice(0, 60)])); row.nkeys = Object.keys(d).length; }
    row.auction = found.map((x) => x.snap.id).join(','); row.uid = owner;
    row.fields = found.flatMap((x) => x.h.map((h) => `${x.snap.id}.${h.field}${h.kind === 'arr' ? `[${h.i}]` : ''}${h.kind === 'deep' ? '(깊은 칸 · 안 고침)' : ''}`));
    if (!owner) { n.noOwner++; row.result = '주인 못 찾음 — 그대로 둠'; rows.push(row); continue; }
    const used = found.some((x) => x.h.some((h) => h.kind !== 'deep'));
    const deep = found.some((x) => x.h.some((h) => h.kind === 'deep'));
    if (!used && !deep) n.unused++;
    const path = `${owner}/fbs-${base}`; const entry = `sb~${path}`; row.to = path;
    if (DRY) { row.result = used ? '옮길 것 · 칸 고칠 것' : deep ? '옮길 것 · 깊은 칸이라 문서는 안 고침 · Firebase 남김' : '옮길 것 · 문서에서 안 씀'; rows.push(row); continue; }
    const [buf] = await f.download();
    const have = await down(path);
    if (!(have && have.equals(buf))) {
      await up(path, buf, row.type || 'image/jpeg');
      const back = await down(path);
      if (!(back && back.equals(buf))) throw new Error('올린 뒤 받은 것이 다름');
    }
    n.moved++; n.bytes += buf.length; row.moved = true;
    for (const x of found) {
      const flat = x.h.filter((h) => h.kind !== 'deep'); if (!flat.length) continue;
      const ref = x.snap.ref; const cur = (await ref.get()).data() || {};
      const upd = {};
      for (const h of flat) {
        if (h.kind === 'str') { if (cur[h.field] === h.old) upd[h.field] = entry; }
        else { const arr = Array.isArray(upd[h.field]) ? upd[h.field] : Array.isArray(cur[h.field]) ? [...cur[h.field]] : null; if (arr) { const k = arr.indexOf(h.old); if (k >= 0) arr[k] = entry; upd[h.field] = arr; } }
      }
      if (Object.keys(upd).length) { await ref.update(upd); n.fixed++; row.fixed = Object.keys(upd).join(','); }
    }
    if (deep) { row.result = '옮김 · 깊은 칸이 있어 Firebase 남김'; rows.push(row); continue; }
    await f.delete(); n.deleted++; row.deleted = true; row.result = used ? '옮김 · 칸 고침 · Firebase 지움' : '옮김(문서에서 안 씀) · Firebase 지움';
  } catch (e) { n.fail++; row.result = `실패 ${String(e.message ?? e).slice(0, 100)}`; }
  rows.push(row);
}
await log(`끝 — 파일 ${n.files} · 옮김 ${n.moved} · 문서 고침 ${n.fixed} · Firebase 지움 ${n.deleted} · 주인 없음 ${n.noOwner} · 문서에서 안 씀 ${n.unused} · 실패 ${n.fail} · ${(n.bytes / 1e6).toFixed(1)}MB${DRY ? ' (찾기만)' : ''}`, { n, rows });
