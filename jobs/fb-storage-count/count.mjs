// 예전 Firebase Storage 에 남은 파일 세기(2026-12-16 사용자 '지금 할 일들 빨리 다 해' — 11번). 지우지 않는다, 세기만.
// 폴더(첫 경로 조각)별 개수 · 바이트 · 가장 최근 수정일 → Supabase cache_docs jobLog 'fbStorageCount-날짜'
import { initializeApp, cert } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';

const SB = process.env.SUPABASE_URL; const KEY = process.env.SUPABASE_SECRET_KEY;
initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT ?? '{}')) });
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const day = new Date().toISOString().slice(0, 10);
const log = async (text, extra = {}) => {
  console.log(text);
  await fetch(`${SB}/rest/v1/cache_docs`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ collection: 'jobLog', id: `fbStorageCount-${day}`, saved_at: Date.now(), updated_at: new Date().toISOString(), payload: { text, at: new Date().toISOString(), ...extra } }) }).catch(() => {});
};

const out = {};
for (const name of ['terryauction-6b374.firebasestorage.app', 'terryauction-6b374.appspot.com']) {
  try {
    const [files] = await getStorage().bucket(name).getFiles({ autoPaginate: true });
    const by = {};
    for (const f of files) {
      const top = f.name.includes('/') ? f.name.split('/')[0] : '(맨 위)';
      const m = f.metadata || {}; const b = by[top] || (by[top] = { n: 0, bytes: 0, last: '', sample: [] });
      b.n++; b.bytes += Number(m.size) || 0;
      const u = String(m.updated || m.timeCreated || ''); if (u > b.last) b.last = u;
      if (b.sample.length < 3) b.sample.push(f.name);
    }
    out[name] = { files: files.length, by };
  } catch (e) { out[name] = { error: String(e.message || e).slice(0, 200) }; }
}
const sum = Object.entries(out).map(([k, v]) => v.error ? `${k} 오류` : `${k} ${v.files}개`).join(' · ');
await log(`끝 — ${sum}`, { buckets: out });
