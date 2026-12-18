// 매각물건명세서 바로 받기(2026-12-18 사용자 '병렬로, 시도를 주면 그 안의 구마다 동시에 · 인천부터 8줄').
//  · 법원 화면을 열지 않는다. 명세서 PDF 를 보관한 자료 서버에서 주소를 만들어 파일만 받는다(로그인 없이 열림, 12-18 시험 4건).
//    주소 = {SPEC_SRC}/{사건연도}/{법원코드 6자리}/{1000 + 경매계}/{사건번호 14자리}/{물건번호}/Mulgun.pdf
//    받는 곳 주소(SPEC_SRC)는 GitHub 비밀값 — 코드 · 기록에 남기지 않는다.
//  · 대상: 법원 진행 · 예정 물건(courtItems) 중 SIDO(예 '인천')에 있는 것. 시군구마다 한 묶음, 묶음을 LANES 줄이 나눠 동시에 받는다.
//  · 저장: 법원 서류와 같은 자리 doc/{cd}/{cs}/{seq}/spec-{해시}-myturn.pdf + spec.json(src 'x'). 화면(courtDocs)은 spec.json 의 file 을 읽으니 따로 고칠 것 없음.
//    법원에서 받은 명세서(spec.json 에 src 없음)가 있으면 덮지 않는다. 같은 파일이면 다시 쓰지 않는다.
//  · 받은 표시: cache_docs 'specExt'(시도 하나 = 문서 하나) — rows['cd/cs/seq'] = [때, 바이트 | 0 없음 | -1 경매계 모름]. 없음은 하루 뒤 다시.
//    법원 서류 받기(docs.mjs)는 이 표시에 있는 물건의 명세서를 건너뛴다(같은 서류를 두 곳에서 받지 않게).
//  · 막힘(403 · 429 · 5xx 잇달아)이면 5분 쉬고 그 자리부터 다시(사용자 규칙 12-18), 우회하지 않는다.
import crypto from 'crypto';
const SB = process.env.SUPABASE_URL; const KEY = process.env.SUPABASE_SECRET_KEY;
const SRC = String(process.env.SPEC_SRC || '').replace(/\/$/, '');
const SIDO = String(process.env.SIDO || '').trim();
const LANES = Math.max(1, Number(process.env.LANES || 8));
const RUN_MIN = Number(process.env.RUN_MIN || 330);
const LIMIT = Number(process.env.LIMIT || 0);
const PACE = Number(process.env.PACE || 300);
const DAY = 864e5;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f0 = (n) => Number(n || 0).toLocaleString('ko-KR');
const sb = async (p) => { let e0; for (let i = 0; i < 4; i += 1) { try { const r = await fetch(`${SB}/rest/v1/${p}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` }, signal: AbortSignal.timeout(90000) }); if (r.ok) return r; e0 = new Error(`DB ${r.status}`); } catch (e) { e0 = e; } await sleep(5000 * (i + 1)); } throw e0; };   // DB 가 잠깐 안 받으면 다시(12-18 경기 첫 실행 28초 만에 실패)
const upsertDoc = (collection, id, payload) => fetch(`${SB}/rest/v1/cache_docs`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
  body: JSON.stringify({ collection, id, saved_at: Date.now(), updated_at: new Date().toISOString(), payload }), signal: AbortSignal.timeout(60000) }).catch(() => null);
const kstDay = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const LOG_ID = `specExt-${kstDay()}-${SIDO}`;   // 시도마다 기록 따로(동시에 돌 때 덮지 않게) const LINES = [];
const log = async (text, extra = {}) => { console.log(text); LINES.push(`${new Date(Date.now() + 9 * 3600e3).toISOString().slice(11, 16)} ${text}`); await upsertDoc('jobLog', LOG_ID, { job: 'specExt', label: '명세서 바로 받기', text, lines: LINES.slice(-80), at: new Date().toISOString(), ...extra }); };
const put = async (p, body, type, age) => { for (let i = 0; i < 3; i += 1) { const r = await fetch(`${SB}/storage/v1/object/court-thumb/${p}`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': type, 'x-upsert': 'true', 'Cache-Control': `max-age=${age}` }, body, signal: AbortSignal.timeout(120000) }).catch(() => null); if (r && r.ok) return true; await sleep(1000 * (i + 1)); } return false; };
const getJson = async (p) => { const r = await fetch(`${SB}/storage/v1/object/public/court-thumb/${p}`, { signal: AbortSignal.timeout(30000) }).catch(() => null); if (!r || !r.ok) return null; try { return await r.json(); } catch { return null; } };
const out = (left) => { if (process.env.GITHUB_OUTPUT) import('fs').then((fs) => fs.appendFileSync(process.env.GITHUB_OUTPUT, `left=${left}\n`)); };

const main = async () => {
  if (!SB || !KEY) { console.log('Supabase 설정 없음 — 끝'); return; }
  if (!SRC) { await log('명세서 바로 받기 — 받는 곳 주소(비밀값 SPEC_SRC)가 없어 시작 못 함'); return; }
  if (!SIDO) { await log('명세서 바로 받기 — 시도(SIDO)를 안 줘서 시작 못 함'); return; }
  const t0 = Date.now();
  /* 대상 — 진행 · 예정 물건 중 그 시도 */
  const ids = ((await (await sb('cache_docs?select=id&collection=eq.courtItems')).json()) || []).map((d) => d.id).filter((id) => id !== '_state');
  const items = new Map();
  for (const id of ids) {
    const d = ((await (await sb(`cache_docs?select=payload&collection=eq.courtItems&id=eq.${encodeURIComponent(id)}`)).json()) || [])[0];
    for (const x of (d && d.payload && d.payload.rows) || []) {
      const did = String(x.id || ''); if (!/^B\d{6}\d{14}/.test(did) || !String(x.sido || '').startsWith(SIDO)) continue;
      const cd = did.slice(0, 7); const cs = did.slice(7, 21); const seq = Math.max(1, Number(x.pn) || 1); const k = `${cd}/${cs}/${seq}`;
      if (!items.has(k)) items.set(k, { k, cd, cs, seq, gye: Number((/(\d+)\s*계/.exec(String(x.dept || '')) || [])[1]) || 0, sigu: String(x.sigu || '-') });
    }
  }
  /* 받은 표시 */
  const memoDoc = ((await (await sb(`cache_docs?select=payload&collection=eq.specExt&id=eq.${encodeURIComponent(SIDO)}`)).json()) || [])[0];
  const MEMO = new Map(Object.entries((memoDoc && memoDoc.payload && memoDoc.payload.rows) || {}));
  const keep = new Set(items.keys());
  const saveMemo = async () => { const rows = {}; for (const [k, v] of MEMO) if (keep.has(k)) rows[k] = v; await upsertDoc('specExt', SIDO, { sido: SIDO, at: new Date().toISOString(), n: Object.keys(rows).length, rows }); };
  const now = Date.now();
  const todo = [...items.values()].filter((it) => { const m = MEMO.get(it.k); if (!m) return true; if (m[1] > 0) return now - m[0] > 3 * DAY; return now - m[0] > DAY; });   // 받은 것은 3일마다 바뀜 확인, 없음은 하루 뒤 다시
  /* 시군구 묶음 — 묶음 하나를 한 줄이 맡는다(구마다 동시에) */
  const groups = new Map(); for (const it of (LIMIT ? todo.slice(0, LIMIT) : todo)) { if (!groups.has(it.sigu)) groups.set(it.sigu, []); groups.get(it.sigu).push(it); }
  const Q = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);   // 큰 구부터
  const total = Q.reduce((a, [, xs]) => a + xs.length, 0);
  const st = { got: 0, same: 0, court: 0, none: 0, noGye: 0, err: 0, bytes: 0, done: 0, block: 0 };
  await log(`명세서 바로 받기 시작 — ${SIDO} 물건 ${f0(items.size)}건 · 오늘 볼 것 ${f0(total)}건 · 시군구 ${f0(Q.length)}곳 · ${LANES}줄`);
  let blockUntil = 0; let errRun = 0; let stop = false;
  const rest = async (why) => { if (Date.now() >= blockUntil) { blockUntil = Date.now() + 5 * 60e3; st.block += 1; await log(`명세서 받는 곳 막힘(${why}) — 5분 쉬고 다시 · ${st.block}번째 · 처리 ${f0(st.done)}/${f0(total)}`); } while (Date.now() < blockUntil && !stop) await sleep(5000); };
  const one = async (it) => {
    if (!it.gye) { st.noGye += 1; MEMO.set(it.k, [Date.now(), -1]); return; }
    const base = `doc/${it.cd}/${it.cs}/${it.seq}`;
    const old = await getJson(`${base}/spec.json`);
    if (old && !old.src) { st.court += 1; MEMO.set(it.k, [Date.now(), Number(old.bytes) || 1]); return; }   // 법원에서 받은 것이 있음 — 덮지 않음
    const url = `${SRC}/${it.cs.slice(0, 4)}/${it.cd.slice(1)}/${1000 + it.gye}/${it.cs}/${it.seq}/Mulgun.pdf`;
    for (;;) {
      if (stop) return;
      if (Date.now() < blockUntil) { await rest('쉬는 중'); continue; }
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(60000) }).catch((e) => ({ status: 0, err: e }));
      if (r.status === 404) { st.none += 1; errRun = 0; MEMO.set(it.k, [Date.now(), 0]); return; }
      if (r.status === 403 || r.status === 429 || r.status >= 500 || r.status === 0) { errRun += 1; if (errRun >= 5) { errRun = 0; await rest(`응답 ${r.status || '없음'}`); } else await sleep(2000); continue; }
      const buf = Buffer.from(await r.arrayBuffer());
      if (r.status !== 200 || buf.subarray(0, 4).toString() !== '%PDF') { st.none += 1; errRun = 0; MEMO.set(it.k, [Date.now(), 0]); return; }   // 없는 물건이 PDF 아닌 글로 올 때
      errRun = 0;
      const h = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 10); const file = `spec-${h}-myturn.pdf`;   // 받는 곳 파일 이름(물건 뜻 영문)은 버리고 우리 이름을 붙인다(12-18 사용자)
      if (old && old.file === file) { st.same += 1; MEMO.set(it.k, [Date.now(), buf.length]); return; }
      if (!(await put(`${base}/${file}`, buf, 'application/pdf', 31536000))) { st.err += 1; return; }
      await put(`${base}/spec.json`, JSON.stringify({ file, src: 'x', bytes: buf.length, at: Date.now() }), 'application/json', 300);
      st.got += 1; st.bytes += buf.length; MEMO.set(it.k, [Date.now(), buf.length]); return;
    }
  };
  let gi = 0;
  const lane = async () => {
    while (!stop && gi < Q.length) {
      const [, xs] = Q[gi++];
      for (const it of xs) {
        if (Date.now() - t0 > RUN_MIN * 60e3) { stop = true; break; }
        await one(it).catch(() => { st.err += 1; });
        st.done += 1;
        if (st.done % 100 === 0) { await saveMemo(); await log(`명세서 바로 받기 진행 중 — 처리 ${f0(st.done)}/${f0(total)} · 새로 ${f0(st.got)} · 같음 ${f0(st.same)} · 법원본 있음 ${f0(st.court)} · 없음 ${f0(st.none)} · ${Math.round((Date.now() - t0) / 60000)}분`); }
        await sleep(PACE);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(LANES, Q.length || 1) }, (_, n) => sleep(n * 300).then(lane)));
  await saveMemo();
  const left = Math.max(0, total - st.done);
  await log(`명세서 바로 받기 끝 — ${SIDO} · 처리 ${f0(st.done)}/${f0(total)} · 새로 ${f0(st.got)}(${Math.round(st.bytes / 1048576)}MB) · 같음 ${f0(st.same)} · 법원본 있음 ${f0(st.court)} · 없음 ${f0(st.none)} · 경매계 모름 ${f0(st.noGye)} · 오류 ${f0(st.err)}${st.block ? ` · 막혀 5분 쉬고 다시 ${st.block}번` : ''} · ${Math.round((Date.now() - t0) / 60000)}분${left ? ` · 남음 ${f0(left)}` : ''}`, { stat: { ...st, left, total } });
  out(left);
};
main().catch(async (e) => { console.error('실패', e); await log(`명세서 바로 받기 — 실패 ${String(e && e.message || e).slice(0, 160)}`, { ok: false }); process.exit(1); });
