// 이용가이드 영상의 소리(배경음 · 음성)를 Supabase 스토리지 'guide' 보관 칸에 올린다(2026-12-16).
// 영상 HTML 안에 글자(base64)로 넣어 두던 소리를 빼서 Firebase Hosting 다운로드(무료 월 10GB)를 줄이려고 — HTML 은 Supabase 가 글자로만 내보내서 Firebase 에 둔다.
// 파일 이름에 내용 해시가 붙어 있어 한 번 올린 이름은 바뀌지 않는다 → 1년 캐시.
// 2026-12-28 다시 올림 — 스토리지에 'guide' 칸이 없어져(Bucket not found) 이용가이드 영상 소리 · 그림 38개가 안 나옴. 칸이 없으면 아래에서 새로 만들고 files 를 모두 올린다.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SB = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SECRET_KEY;
if (!SB || !KEY) { console.log('SUPABASE_SECRET_KEY 없음 — 건너뜀'); process.exit(1); }
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const BUCKET = 'guide';

const MIMES = ['audio/mpeg', 'image/png', 'image/jpeg', 'image/webp'];   // 12-16 그림도(영상 안 그림을 빼서)
const TYPE = { mp3: 'audio/mpeg', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
const b = await fetch(`${SB}/storage/v1/bucket/${BUCKET}`, { headers: H });
if (b.status === 200) {
  const u = await fetch(`${SB}/storage/v1/bucket/${BUCKET}`, { method: 'PUT', headers: { ...H, 'Content-Type': 'application/json' },
    body: JSON.stringify({ public: true, allowed_mime_types: MIMES, file_size_limit: 20 * 1024 * 1024 }) });
  console.log('보관 칸 허용 형식', u.status);
}
if (b.status !== 200) {
  const r = await fetch(`${SB}/storage/v1/bucket`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: BUCKET, name: BUCKET, public: true, allowed_mime_types: MIMES, file_size_limit: 20 * 1024 * 1024 }) });
  console.log('보관 칸 만들기', r.status, (await r.text()).slice(0, 200));
  if (!r.ok) process.exit(1);
}

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'files');
let bad = 0;
for (const f of (await readdir(dir)).filter((x) => /\.(mp3|png|jpg|webp)$/.test(x))) {
  const head = await fetch(`${SB}/storage/v1/object/public/${BUCKET}/${f}`, { method: 'HEAD' });
  if (head.ok) { console.log('이미 있음', f); continue; }
  const r = await fetch(`${SB}/storage/v1/object/${BUCKET}/${f}`, { method: 'POST',
    headers: { ...H, 'Content-Type': TYPE[f.split('.').pop()], 'cache-control': 'public, max-age=31536000, immutable', 'x-upsert': 'false' },
    body: await readFile(path.join(dir, f)) });
  console.log('올림', f, r.status, r.ok ? '' : (await r.text()).slice(0, 200));
  if (!r.ok) bad++;
}
process.exit(bad ? 1 : 0);
