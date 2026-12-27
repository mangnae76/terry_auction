// 회원 정리(2026-12-27 사용자 '세 이메일 사용자만 남기고 다른 거 다 삭제, 그 아이디로 쓴 데이터도 다 지워 · 저 3개 관련 데이터는 지우면 안 돼').
// 남김: KEEP 세 이메일의 계정과 그 자료 전부. 나머지 계정(로그인 계정 · users 문서만 있는 것 포함)과 그 계정 자료를 지운다.
// MODE=DRY 는 세기만 — 결과는 Supabase cache_docs jobLog 'memberPurge-…'
import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldPath } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

const KEEP = new Set(['dark_0417@nate.com', 'hansun440@gmail.com', 'mangnae760723@gmail.com']);
const MODE = (process.env.MODE || 'DRY').toUpperCase(); const DEL = MODE === 'DELETE';
const SB = process.env.SUPABASE_URL; const KEY = process.env.SUPABASE_SECRET_KEY;
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };
initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT ?? '{}')) });
const auth = getAuth(); const db = getFirestore();
const stamp = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace(/[-:T]/g, '');
const lines = []; const report = {};
const log = async (text, done = false) => {
  console.log(text); lines.push(`${new Date(Date.now() + 9 * 3600e3).toISOString().slice(11, 19)} ${text}`);
  await fetch(`${SB}/rest/v1/cache_docs`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ collection: 'jobLog', id: `memberPurge-${stamp}`, saved_at: Date.now(), updated_at: new Date().toISOString(), payload: { mode: MODE, lines, report, ok: done ? true : undefined } }) }).catch(() => {});
};
const add = (uid, where, n) => { if (!n) return; const r = report[uid] || (report[uid] = { email: '', places: {} }); r.places[where] = (r.places[where] || 0) + n; };

// 1) 계정
const authUsers = []; let pt;
do { const r = await auth.listUsers(1000, pt); authUsers.push(...r.users); pt = r.pageToken; } while (pt);
const keepUids = new Set(authUsers.filter((u) => KEEP.has(String(u.email || '').toLowerCase())).map((u) => u.uid));
if (keepUids.size !== 3) { await log(`멈춤 — 남길 계정이 ${keepUids.size}개만 찾아짐(3개여야 함). 아무것도 지우지 않음`); process.exit(1); }
const emailOf = Object.fromEntries(authUsers.map((u) => [u.uid, u.email || '(이메일 없음)']));
const userDocIds = (await db.collection('users').listDocuments()).map((d) => d.id);
const targets = [...new Set([...authUsers.map((u) => u.uid), ...userDocIds])].filter((u) => !keepUids.has(u));
for (const u of targets) { report[u] = { email: emailOf[u] || '(로그인 계정 없음 — users 문서만)', places: {} }; }
await log(`${DEL ? '지우기' : '세기만'} 시작 — 로그인 계정 ${authUsers.length} · 남김 ${keepUids.size} · 대상 ${targets.length}`);

// 2) Firestore — 문서 아이디가 회원 아이디인 곳
for (const col of ['users', 'userPrefs', 'photoUsage', 'memberStatus', 'withdrawRequests']) {
  for (const u of targets) {
    const ref = db.collection(col).doc(u); const s = await ref.get();
    const subs = await ref.listCollections();
    if (!s.exists && !subs.length) continue;
    add(u, `${col}(문서)`, 1);
    for (const c of subs) { const n = (await c.count().get()).data().count; add(u, `${col}/${c.id}`, n); }
    if (DEL) await db.recursiveDelete(ref);
  }
}
// 3) Firestore — uid · authorUid 칸으로 회원 것을 고르는 곳(맨 위 모음 전부 훑음). 물건이면 그 사진 경로도 모은다
const auctionIds = {};
const roots = (await db.listCollections()).map((c) => c.id).filter((c) => !['users', 'userPrefs', 'photoUsage', 'memberStatus', 'withdrawRequests'].includes(c));
for (const col of roots) {
  for (const field of ['uid', 'authorUid']) {
    for (let i = 0; i < targets.length; i += 30) {
      const chunk = targets.slice(i, i + 30);
      let snap; try { snap = await db.collection(col).where(field, 'in', chunk).get(); } catch { continue; }
      for (const d of snap.docs) {
        const u = d.get(field); add(u, col, 1);
        if (col === 'auctions') (auctionIds[u] ||= []).push(d.id);
        if (DEL) await db.recursiveDelete(d.ref);
      }
    }
  }
}
// 4) Firebase Storage — 대상 회원 물건의 평면도 · 현장 사진
const bucket = getStorage().bucket('terryauction-6b374.firebasestorage.app');
for (const [u, ids] of Object.entries(auctionIds)) for (const id of ids) for (const pre of [`floor-plans/${id}/`, `site-photos/${id}/`]) {
  try { const [fs] = await bucket.getFiles({ prefix: pre }); add(u, 'Firebase 스토리지 사진', fs.length); if (DEL) for (const f of fs) await f.delete().catch(() => {}); } catch {}
}
// 5) Supabase — 결제 · 이용권 · cache_docs(payload.uid 또는 아이디에 회원 아이디) · 스토리지 photos/{uid}/
const sbGet = async (path) => { const r = await fetch(`${SB}/rest/v1/${path}`, { headers: H }); return r.ok ? r.json() : []; };
const sbDel = async (path) => { if (DEL) await fetch(`${SB}/rest/v1/${path}`, { method: 'DELETE', headers: H }); };
for (const u of targets) {
  for (const t of ['payments', 'entitlements']) { const rows = await sbGet(`${t}?uid=eq.${u}&select=uid`); add(u, `Supabase ${t}`, rows.length); if (rows.length) await sbDel(`${t}?uid=eq.${u}`); }
  const c1 = await sbGet(`cache_docs?payload->>uid=eq.${u}&select=collection,id`); add(u, 'Supabase cache_docs(uid 칸)', c1.length); if (c1.length) await sbDel(`cache_docs?payload->>uid=eq.${u}`);
  const c2 = await sbGet(`cache_docs?id=like.*${u}*&select=collection,id`); add(u, 'Supabase cache_docs(아이디)', c2.length); if (c2.length) await sbDel(`cache_docs?id=like.*${u}*`);
  let off = 0; const files = [];
  for (;;) { const r = await fetch(`${SB}/storage/v1/object/list/photos`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: `${u}/`, limit: 1000, offset: off }) }); const a = r.ok ? await r.json() : []; files.push(...a.map((f) => `${u}/${f.name}`)); if (a.length < 1000) break; off += 1000; }
  add(u, 'Supabase 스토리지 photos', files.length);
  if (DEL) for (let i = 0; i < files.length; i += 100) await fetch(`${SB}/storage/v1/object/photos`, { method: 'DELETE', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: files.slice(i, i + 100) }) });
}
// 6) 로그인 계정 — 맨 마지막
const authTargets = targets.filter((u) => emailOf[u]);
if (DEL && authTargets.length) { const r = await auth.deleteUsers(authTargets); await log(`로그인 계정 지움 ${r.successCount} · 실패 ${r.failureCount}`); }
for (const u of targets) await log(`${report[u].email} — ${Object.entries(report[u].places).map(([k, v]) => `${k} ${v}`).join(' · ') || '자료 없음'}`);
await log(`끝 — ${DEL ? '지움' : '세기만(지우지 않음)'} · 대상 ${targets.length}`, true);
