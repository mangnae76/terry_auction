// 공용 자료 미리 받기 실행 — .github/workflows/preload-*.yml 이 새벽에 부른다. PART = sgg · broker · kapt. 내용은 preload.mjs
import { appendFileSync } from 'node:fs';
import { runBroker, runKapt, runSgg } from './preload.mjs';
import { saveJobLog, supabaseOn } from './rtms.mjs';

const PART = process.env.PART ?? '';
const NAMES = { sgg: '법정구역 · 동 경계', broker: '중개업 등록정보', kapt: '아파트 단지 정보(K-apt)' };
if (!NAMES[PART]) { console.error(`PART 가 sgg · broker · kapt 중 하나여야 합니다(${PART})`); process.exit(1); }
if (!supabaseOn()) { console.error('SUPABASE_URL · SUPABASE_SECRET_KEY 없음'); process.exit(1); }
const LINES = [];
const log = (...a) => { const line = [new Date().toISOString().slice(11, 19), ...a].join(' '); console.log(line); if (LINES.length < 300) LINES.push(line); };
const started = Date.now();
const limit = Number(process.env.PRELOAD_LIMIT ?? 0) || 0;
let stat = null; let err = '';
try {
  if (PART === 'sgg') stat = await runSgg({ log, limit });
  if (PART === 'broker') stat = await runBroker({ log, limit });
  if (PART === 'kapt') stat = await runKapt({ log, limit, serviceKey: process.env.DATA_GO_KR_KEY ?? '', budget: Number(process.env.KAPT_BUDGET ?? 8000) || 8000 });
} catch (e) { err = e instanceof Error ? e.message : String(e); log(`멈춤 — ${err}`); }
const id = `pre-${PART}-${new Date(started + 9 * 3600 * 1000).toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
await saveJobLog(id, { job: `pre-${PART}`, startedAt: started, endedAt: Date.now(), stat, err, lines: LINES });
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ${NAMES[PART]}\n\n${LINES.map((l) => `- ${l}`).join('\n')}\n`);
LINES.slice(-6).forEach((l) => console.log(`::notice::${l.replace(/\r?\n/g, ' ')}`));
if (err) { console.log(`::error::${err}`); process.exit(1); }
