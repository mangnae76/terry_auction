// 지도 상권 '상가 모인 곳' 자동 받기(2026-12-05 사용자 '자동으로') — .github/workflows/trade-clusters.yml 이 매달 2일 새벽 5시에 부른다.
// 소상공인 상가(상권)정보는 분기마다 기준 달(stdrYm)이 바뀐다. 시도마다 한 번 물어 DB 에 있는 기준과 같으면 건너뛰고, 바뀌었으면 시도 전체 상가를 받아
// clusters.mjs 와 같은 셈으로 묶어 Supabase cache_docs 'tradeClusters'/{시도} 에 넣는다. 화면(services/tradeZoneMap)은 DB 먼저, 없으면 public/data 파일.
// 한 번 다 받으면 약 1,360번(서울 553 · 인천 137 · 경기 667, 1,000곳씩). 실행 기록은 cache_docs 'jobLog'(zone-clusters-…), 공공데이터 탭이 읽는다.
import { appendFileSync } from 'node:fs';
import { buildClusters, stdrYmOf, storesOf } from './clusters.mjs';
import { saveJobLog, supabaseOn } from '../trade-nightly/rtms.mjs';

const SIDO = { 11: '서울', 28: '인천', 41: '경기' };
const COL = 'tradeClusters';
if (!supabaseOn()) { console.error('SUPABASE_URL · SUPABASE_SECRET_KEY 없음'); process.exit(1); }
const sb = (path, init = {}) => fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, {
  ...init, headers: { apikey: process.env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${process.env.SUPABASE_SECRET_KEY}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
});
const LINES = [];
const log = (...a) => { const line = [new Date().toISOString().slice(11, 19), ...a].join(' '); console.log(line); if (LINES.length < 300) LINES.push(line); };
const started = Date.now();
const force = process.env.FORCE === '1';
const st = { saved: 0, same: 0, failed: 0, calls: 0 };
let err = '';
try {
  for (const sido of Object.keys(SIDO)) {
    const nm = SIDO[sido];
    try {
      const ym = await stdrYmOf(sido); st.calls += 1;
      const r = await sb(`cache_docs?collection=eq.${COL}&id=eq.${sido}&select=payload->>ym`);
      const had = r.ok ? ((await r.json())[0]?.ym ?? '') : '';
      if (ym && had === ym && !force) { st.same += 1; log(`${nm} 그대로 — 기준 ${ym}`); continue; }
      const { stores, ym: y2 } = await storesOf(sido); st.calls += Math.ceil(stores.length / 1000);
      const zones = buildClusters(stores);
      if (!zones.length) throw new Error(`상가 ${stores.length}곳 · 상권 0`);
      const at = y2 || ym || new Date().toISOString().slice(0, 7);
      const w = await sb('cache_docs', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ collection: COL, id: sido, saved_at: Date.now(), payload: { at, ym: at, zones }, updated_at: new Date().toISOString() }) });
      if (!w.ok) throw new Error(`Supabase ${w.status} ${(await w.text()).slice(0, 100)}`);
      st.saved += 1; log(`${nm} 저장 — 기준 ${at}${had ? `(전 ${had})` : ''} · 상가 ${stores.length} → 상권 ${zones.length}`);
    } catch (e) { st.failed += 1; log(`${nm} 실패 — ${(e instanceof Error ? e.message : String(e)).slice(0, 120)}`); }
  }
  log(`끝 — 상권 저장 ${st.saved}곳 · 그대로 ${st.same}곳 · 실패 ${st.failed}곳 · 호출 약 ${st.calls}번`);
} catch (e) { err = e instanceof Error ? e.message : String(e); log(`멈춤 — ${err}`); }
const id = `zone-clusters-${new Date(started + 9 * 3600 * 1000).toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
await saveJobLog(id, { job: 'trade-clusters', startedAt: started, endedAt: Date.now(), stat: st, err, lines: LINES });
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## 상권 · 상가 모인 곳\n\n${LINES.map((l) => `- ${l}`).join('\n')}\n`);
LINES.slice(-5).forEach((l) => console.log(`::notice::${l}`));
if (err || st.failed === Object.keys(SIDO).length) process.exit(1);
