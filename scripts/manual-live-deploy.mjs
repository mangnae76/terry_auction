#!/usr/bin/env node
// 매뉴얼만 운영에 올리기 — 지금 운영(live)에 있는 판을 그대로 복사하고 web/manual/*.html 만 바꿔 끼워 새 판으로 올린다.
// 웹 코드는 다시 빌드하지 않는다(개발 주소에서 확인 안 한 웹 변경이 운영에 섞이지 않게, 2026-12-05).
//   node scripts/manual-live-deploy.mjs          올리기
//   node scripts/manual-live-deploy.mjs --dry    바뀌는 매뉴얼만 보여 주고 올리지 않음
//   node scripts/manual-live-deploy.mjs --test   매뉴얼 전부를 새 판에 올려 보되 운영으로 내보내지 않음(시험)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const SITE = 'ws-desk-7q4k'; // 26.12.27 새 사이트(옛 사이트는 닫아 둠)
const API = 'https://firebasehosting.googleapis.com/v1beta1';
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const MANUAL_DIR = join(REPO, 'web/manual');
const DRY = process.argv.includes('--dry');
const TEST = process.argv.includes('--test');

// 로그인 열쇠 — firebase-tools 에 로그인된 것을 쓴다(명령 한 번 돌려 새로 받게 한 뒤 읽음). 화면 · 파일에 남기지 않는다
function accessToken() {
  const cfgPath = join(homedir(), '.config/configstore/firebase-tools.json');
  const read = () => JSON.parse(readFileSync(cfgPath, 'utf8')).tokens || {};
  let t = read();
  if (!t.access_token || !(Number(t.expires_at) > Date.now() + 120_000)) {
    execFileSync('npx', ['-y', 'firebase-tools', 'hosting:channel:list', '--project', 'terryauction-6b374'], { stdio: 'ignore' });
    t = read();
  }
  if (!t.access_token) throw new Error('firebase-tools 로그인이 없습니다 — 터미널에서 npx firebase-tools login');
  return t.access_token;
}
const TOKEN = accessToken();

async function api(method, url, body) {
  const r = await fetch(url.startsWith('http') ? url : `${API}/${url}`, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${url} → ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

// 1. 지금 운영 판 · 그 판의 파일 목록(경로 → 해시)
const live = await api('GET', `sites/${SITE}/channels/live`);
const liveVer = live.release?.version;
if (!liveVer?.name) throw new Error('운영 판을 찾지 못했습니다');
const files = {};
let page = '';
do {
  const q = `${liveVer.name}/files?pageSize=1000${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`;
  const got = await api('GET', q);
  for (const f of got.files || []) files[f.path] = f.hash;
  page = got.nextPageToken || '';
} while (page);

// 2. 매뉴얼 파일 — gzip 한 내용의 sha256 이 해시
const blobs = {};
const changed = [];
for (const name of readdirSync(MANUAL_DIR).filter((n) => n.endsWith('.html')).sort()) {
  const gz = gzipSync(readFileSync(join(MANUAL_DIR, name)), { level: 9 });
  const hash = createHash('sha256').update(gz).digest('hex');
  const path = `/web/manual/${name}`;
  blobs[hash] = gz;
  // 같은 내용이어도 압축이 달라 해시가 다를 수 있다 — 운영 파일을 받아 내용으로 비교
  let same = false;
  if (files[path]) {
    try {
      const cur = await fetch(`https://${SITE}.web.app${path}?v=${Date.now()}`).then((r) => (r.ok ? r.text() : ''));
      same = cur === readFileSync(join(MANUAL_DIR, name), 'utf8');
    } catch { /* 못 받으면 바뀐 것으로 */ }
  }
  if (!same || TEST) { changed.push(files[path] ? `${name}(바뀜)` : `${name}(새로)`); files[path] = hash; }
}

if (TEST) {   // 올리기 길도 시험 — 처음 보는 내용의 작은 파일 하나(운영으로 안 나감)
  const gz = gzipSync(Buffer.from(`test ${Date.now()}`));
  const h = createHash('sha256').update(gz).digest('hex');
  blobs[h] = gz; files['/web/manual/__upload-test.txt'] = h;
}
console.log(`운영 판 ${liveVer.name.split('/').pop()} · 파일 ${Object.keys(files).length.toLocaleString()}개`);
console.log(changed.length ? `올릴 매뉴얼 ${changed.length}개: ${changed.join(', ')}` : '바뀐 매뉴얼이 없습니다');
if (DRY || !changed.length) process.exit(0);

// 3. 새 판 — 운영 판의 설정(주소 돌리기 · 머리글)을 그대로
const ver = await api('POST', `sites/${SITE}/versions`, { config: liveVer.config, labels: { 'deployment-tool': 'manual-live-deploy' } });
const entries = Object.entries(files);
const need = new Set();
let uploadUrl = '';
for (let i = 0; i < entries.length; i += 1000) {
  const r = await api('POST', `${ver.name}:populateFiles`, { files: Object.fromEntries(entries.slice(i, i + 1000)) });
  (r.uploadRequiredHashes || []).forEach((h) => need.add(h));
  uploadUrl = r.uploadUrl || uploadUrl;
}
for (const h of need) {
  if (!blobs[h]) throw new Error(`운영 판에 없는 파일 해시 ${h} — 멈춤`);
  const r = await fetch(`${uploadUrl}/${h}`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/octet-stream' }, body: blobs[h] });
  if (!r.ok) throw new Error(`올리기 실패 ${h} → ${r.status}`);
}
if (TEST) {
  await api('DELETE', ver.name).catch(() => {});
  console.log(`시험 끝 — 새 판 만들기 · 올리기 ${need.size}개 됨, 운영으로 내보내지 않고 지움`);
  process.exit(0);
}
await api('PATCH', `${ver.name}?update_mask=status`, { status: 'FINALIZED' });
await api('POST', `sites/${SITE}/releases?versionName=${encodeURIComponent(ver.name)}`, { message: `매뉴얼만: ${changed.join(', ')}` });
console.log(`운영 배포 끝 — ${changed.join(', ')}`);
