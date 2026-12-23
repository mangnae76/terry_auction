// 실행 기록(jobLog) 바로잡기 — joblog-fix.json 을 푸시하면 한 번(.github/workflows/joblog-fix.yml).
// 2026-12-23 사용자 '오늘 칸 숫자도 바로 잡아' — 같은 날 앞 실행 기록이 덮여 운영 › 자료 받기 현황이 마지막 실행 건수만 보였다.
// 숫자는 GitHub 실행 기록(끝 줄)에서 옮긴 것만 쓴다. jobLog 묶음 말고는 쓰지 않는다.
import fs from 'fs';
const SB = process.env.SUPABASE_URL; const KEY = process.env.SUPABASE_SECRET_KEY;
if (!SB || !KEY) { console.log('Supabase 설정 없음 — 끝'); process.exit(1); }
const docs = JSON.parse(fs.readFileSync(new URL('./joblog-fix.json', import.meta.url), 'utf8'));
for (const d of docs) {
  if (!/^(courtDocs|courtThumbs)-20\d{2}-\d{2}-\d{2}(-[a-z0-9]+)?$/.test(String(d.id || ''))) { console.log('건너뜀(이름 꼴 다름)', d.id); continue; }
  const r = await fetch(`${SB}/rest/v1/cache_docs`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ collection: 'jobLog', id: d.id, saved_at: d.saved_at, updated_at: new Date().toISOString(), payload: d.payload }), signal: AbortSignal.timeout(30000) });
  console.log(d.id, r.status, r.ok ? '저장' : await r.text());
  if (!r.ok) process.exitCode = 1;
}
