// 건축물대장 동 묶음 실행 — .github/workflows/bld-dong.yml 이 새벽 3시(한국)에 부른다. 내용은 blddong.mjs
import { appendFileSync } from 'node:fs';
import { runBldDong } from './blddong.mjs';
import { saveJobLog, supabaseOn } from './rtms.mjs';

const LINES = [];
const log = (...a) => { const line = [new Date().toISOString().slice(11, 19), ...a].join(' '); console.log(line); if (LINES.length < 300) LINES.push(line); };
if (!supabaseOn()) { console.error('SUPABASE_URL · SUPABASE_SECRET_KEY 없음'); process.exit(1); }
const started = Date.now();
let stat = null; let err = '';
try {
  stat = await runBldDong({ serviceKey: process.env.DATA_GO_KR_KEY ?? '', log, force: process.env.BLD_FORCE ?? '', limitDongs: Number(process.env.BLD_DONG_LIMIT ?? 0) || 0 });
} catch (e) { err = e instanceof Error ? e.message : String(e); log(`멈춤 — ${err}`); }
const id = `bldDong-${new Date(started + 9 * 3600 * 1000).toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
await saveJobLog(id, { job: 'bldDong', startedAt: started, endedAt: Date.now(), stat, err, lines: LINES });
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## 건축물대장 동 묶음\n\n${LINES.map((l) => `- ${l}`).join('\n')}\n`);
// 로그는 로그인해야 보여서, 줄을 GitHub 알림(annotation)으로도 남긴다 — 공개 API 로 결과를 볼 수 있게
LINES.slice(-8).forEach((l) => console.log(`::notice::${l.replace(/\r?\n/g, ' ')}`));
if (err) { console.log(`::error::${err}`); process.exit(1); }
