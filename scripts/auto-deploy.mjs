// 자동 배포 — 소스를 지켜보다가 저장이 45초 멈추면 빌드해서 새 호스팅 사이트(ws-desk-7q4k)에 올린다.
// 26.12.27 사용자 '맥에서 고치면 새 주소에 실시간으로 적용되게'. launchd com.myturn.auto-deploy 로 늘 돈다.
// 옛 사이트(terryauction-6b374)로는 절대 올리지 않는다 — firebase.json 의 "site" 가 ws-desk-7q4k 인지 매번 확인.
import { watch, readFileSync, appendFileSync, cpSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SITE = 'ws-desk-7q4k';
const QUIET_MS = 45_000;
const LOG = path.join(process.env.HOME || '/tmp', 'Library/Logs/myturn-auto-deploy.log');

// 지켜볼 곳(만드는 결과물 web/site · dist · faq.json 은 뺀다 — 안 빼면 스스로 다시 돈다)
const WATCH = ['src', 'web', 'public', 'company', 'index.html', 'vite.config.ts', 'firebase.json'];
const SKIP = [/^web\/site\//, /^dist\//, /node_modules/, /^public\/guide\/faq\.json$/, /\.DS_Store$/, /~$/, /\.swp$/, /(^|\/)\.[^/]+(\/|$)/];

const ts = () => new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' });
const log = (m) => { try { appendFileSync(LOG, `${ts()} ${m}\n`); } catch { /* 기록 실패는 넘어감 */ } };
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}` };
};
const notify = (msg) => spawnSync('osascript', ['-e', `display notification "${msg}" with title "마이턴 자동 배포"`]);

let timer = null;
let busy = false;
let again = false;
let lastFile = '';

const copyWeb = () => {
  const cp = (from, to) => { if (existsSync(path.join(ROOT, from))) { mkdirSync(path.join(ROOT, to), { recursive: true }); cpSync(path.join(ROOT, from), path.join(ROOT, to), { recursive: true }); } };
  cp('web/site', 'dist/web');
  for (const d of ['manual', 'ebook']) {
    const src = path.join(ROOT, 'web', d);
    if (!existsSync(src)) continue;
    mkdirSync(path.join(ROOT, 'dist/web', d), { recursive: true });
    for (const f of readdirSync(src)) if (f.endsWith('.html')) cpSync(path.join(src, f), path.join(ROOT, 'dist/web', d, f));
  }
  const forms = path.join(ROOT, 'web/forms');
  if (existsSync(forms)) {
    mkdirSync(path.join(ROOT, 'dist/web/forms'), { recursive: true });
    for (const f of readdirSync(forms)) if (/\.(html|json)$/.test(f)) cpSync(path.join(forms, f), path.join(ROOT, 'dist/web/forms', f));
    cp('web/forms/originals', 'dist/web/forms/originals');
  }
  cp('company', 'dist/company');
};

const deploy = () => {
  if (busy) { again = true; return; }
  busy = true;
  const t0 = Date.now();
  try {
    const fb = JSON.parse(readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
    if (fb.hosting?.site !== SITE) { log(`멈춤 — firebase.json site 가 ${fb.hosting?.site} (${SITE} 아님)`); notify('firebase.json 사이트가 달라 배포 안 함'); return; }
    log(`시작 (마지막 바뀐 파일 ${lastFile})`);
    const w = run('node', ['web/build.mjs']);
    if (!w.ok) { log(`웹 빌드 실패 — 안 올림\n${w.out.slice(-1500)}`); notify('웹 빌드 실패 — 안 올림'); return; }
    const v = run('npx', ['vite', 'build']);
    if (!v.ok) { log(`앱 빌드 실패 — 안 올림\n${v.out.slice(-1500)}`); notify('앱 빌드 실패 — 안 올림'); return; }
    copyWeb();
    const d = run('npx', ['-y', 'firebase-tools', 'deploy', '--only', 'hosting', '--non-interactive']);
    if (!d.ok || !d.out.includes(`hosting[${SITE}]: release complete`)) { log(`배포 실패\n${d.out.slice(-1500)}`); notify('배포 실패 — 기록 확인'); return; }
    log(`끝 ${Math.round((Date.now() - t0) / 1000)}초 → https://${SITE}.web.app`);
    gitSync();
  } catch (e) {
    log(`오류 ${e?.message || e}`);
  } finally {
    busy = false;
    if (again) { again = false; schedule(); }
  }
};

// 배포가 끝나면 지켜보는 곳의 바뀐 파일만 커밋 · 푸시(26.12.27 사용자 '깃에도 다 올려줘야 돼, 자동으로').
// jobs · worker · docs 는 넣지 않는다(작업 실행 파일이 반쯤 고친 채 올라가 GitHub 작업이 돌 수 있어서).
const SECRET = /(sb_secret_|service_role|-----BEGIN [A-Z ]*PRIVATE KEY|"private_key"|AIza[0-9A-Za-z_-]{30,}.*secret|ghp_[0-9A-Za-z]{30,}|github_pat_|xox[bp]-|sk-ant-)/;
const gitSync = () => {
  const paths = WATCH.filter((w) => existsSync(path.join(ROOT, w)));
  run('git', ['add', '-A', '--', ...paths]);
  const names = run('git', ['diff', '--cached', '--name-only', '--', ...paths]).out.trim().split('\n').filter(Boolean);
  if (!names.length) { log('깃 — 바뀐 파일 없음'); return; }
  const bad = names.filter((f) => /(^|\/)\.env|credentials|service-account|\.pem$|\.key$/.test(f));
  const diff = run('git', ['diff', '--cached', '-U0', '--', ...paths]).out;
  if (bad.length || SECRET.test(diff.split('\n').filter((l) => l.startsWith('+')).join('\n'))) {
    run('git', ['reset', '-q', '--', ...paths]);
    log(`깃 — 비밀값으로 보이는 것이 있어 커밋 안 함 ${bad.join(' ')}`); notify('비밀값 의심 — 깃 커밋 안 함'); return;
  }
  const head = names.slice(0, 6).join(', ') + (names.length > 6 ? ` 외 ${names.length - 6}개` : '');
  const msg = `자동 배포 · ${ts()} — ${head}\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`;
  const c = run('git', ['commit', '-q', '-m', msg, '--', ...paths]);
  if (!c.ok) { log(`깃 커밋 실패\n${c.out.slice(-800)}`); notify('깃 커밋 실패 — 기록 확인'); return; }
  const p = run('git', ['push', '-q']);
  if (!p.ok) { log(`깃 푸시 실패\n${p.out.slice(-800)}`); notify('깃 푸시 실패 — 기록 확인'); return; }
  log(`깃 — 커밋 · 푸시 ${names.length}개`);
};

const schedule = () => { clearTimeout(timer); timer = setTimeout(deploy, QUIET_MS); };

for (const w of WATCH) {
  const abs = path.join(ROOT, w);
  if (!existsSync(abs)) continue;
  watch(abs, { recursive: true }, (_ev, name) => {
    const rel = w.includes('.') || !name ? w : path.posix.join(w, String(name).split(path.sep).join('/'));
    if (SKIP.some((re) => re.test(rel))) return;
    lastFile = rel;
    if (busy) { again = true; return; }
    schedule();
  });
}
log(`감시 시작 — ${WATCH.join(' · ')} (저장 멈춘 뒤 ${QUIET_MS / 1000}초에 배포)`);
