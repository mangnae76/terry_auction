// 건축물대장 동 묶음(2026-12-04 사용자 '서울 · 경기 · 인천 세대수 DB 에 쌓아, 한 곳에 · 한 달에 한 번 1일 새벽 3시')
// 국토부 건축HUB 표제부(getBrTitleInfo)를 법정동 하나씩(시군구 + 법정동 코드만 주면 그 동 전체, 한 쪽 100줄) 받아
// 지번마다 세대수 · 엘베 · 주차 · 사용승인 해 · 건물명을 한 문서(Supabase cache_docs 'bldDong', id = 법정동 10자리)에 넣는다.
// 화면(src/services/buildingFacts.ts)은 이 묶음을 먼저 읽고, 묶음에 없는 건물(상가 등 · 다른 시도)만 하나씩 받아 같은 곳(bldDong, id = 동코드_지번)에 남긴다.
//  · 셈은 화면 fetchBuildingFacts 와 같다(지번의 모든 줄 합, 사용승인은 가장 이른 해, 건물명은 주거 줄 먼저)
//  · 세대 있는 건물만(사용자 선택) — 세대수 > 0 이거나 용도가 아파트 · 연립 · 다세대 · 오피스텔 · 다가구 · 공동주택 · 도시형
//  · 처음 한 번은 전체(하루 한도에 걸리면 다음 날 이어서). 그 뒤 매달 1일은 지난번 이후 대장에 새로 올라오거나 고쳐진 줄만(생성일 startDate~endDate) —
//    엘베 · 연식 · 주차 · 세대수는 거의 안 바뀌어 다시 받을 까닭이 없다(사용자). 바뀐 지번은 그 지번만 다시 받아 묶음을 고친다.
//  · 동 목록은 브이월드 법정구역(시군구 → 읍면동 → 읍 · 면이면 리) — 2026 인천 개편(서해구 · 검단구) 코드 그대로 나온다
import { readFileSync } from 'node:fs';

const PROXY = process.env.PROXY_BASE ?? 'https://terry-auction-proxy.goldenboy-auction.workers.dev';
// BLD_BASE 를 중계 서버로 주면 키 없이 시험할 수 있다(중계가 키를 붙인다)
const BLD = process.env.BLD_BASE ?? 'https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo';
const COL = 'bldDong';
const STATE_ID = '_state';
/** 묶음 판 — 2 = 가구수까지(2026-12-04) */
const VER = 2;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cnt = (v) => Number(String(v ?? '').replace(/[^\d]/g, '')) || 0;
const asArray = (v) => (Array.isArray(v) ? v : v ? [v] : []);

export class Quota extends Error {}

const sb = (path, init = {}) => fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, {
  ...init, headers: { apikey: process.env.SUPABASE_SECRET_KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal', ...(init.headers ?? {}) },
});
const sbGet = async (path) => { const r = await sb(path, { method: 'GET' }); if (!r.ok) throw new Error(`Supabase 읽기 ${r.status} ${(await r.text()).slice(0, 120)}`); return r.json(); };
const sbPut = async (docs) => {
  if (!docs.length) return;
  const now = new Date().toISOString();
  const r = await sb('cache_docs', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(docs.map((d) => ({ collection: COL, id: d.id, saved_at: Date.now(), payload: d.payload, updated_at: now }))) });
  if (!r.ok) throw new Error(`Supabase 저장 ${r.status} ${(await r.text()).slice(0, 120)}`);
};
const inList = (ids) => `(${ids.map((x) => `"${String(x).replace(/"/g, '')}"`).join(',')})`;

/** 지번 열쇠 — 화면 buildingFacts.ts jibunKeyOf 와 같다('657-5' · '산12' · '12' — 앞 0 · 부번 0 없음) */
export const jibunKey = (platGb, bun, ji) => {
  const b = Number(bun) || 0; const j = Number(ji) || 0;
  if (!b) return '';
  return `${String(platGb) === '1' ? '산' : ''}${b}${j ? `-${j}` : ''}`;
};
const LIVE = /아파트|연립|다세대|오피스텔|다가구|공동주택|도시형/;
const nameFromRows = (rows) => {
  const live = /공동주택|다세대|연립|아파트|오피스텔|주택/;
  const pick = (list) => { const n = new Map(); list.forEach((r) => { const nm = String(r.bldNm ?? '').trim(); if (nm) n.set(nm, (n.get(nm) ?? 0) + 1); }); return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''; };
  return pick(rows.filter((r) => live.test(String(r.mainPurpsCdNm ?? '')))) || pick(rows);
};
/** 한 지번의 표제부 줄들 → [사용승인 해, 세대수, 주차, 엘베, 건물명, 가구수]. 세대 있는 건물이 아니면 null */
export const factsOf = (rows) => {
  if (!rows.some((r) => cnt(r.hhldCnt) > 0 || LIVE.test(`${r.mainPurpsCdNm ?? ''} ${r.etcPurps ?? ''}`))) return null;
  let parking = 0; let elevator = 0; let households = 0; let families = 0; let year = 0;
  rows.forEach((r) => {
    families += cnt(r.fmlyCnt);   // 가구수 — 다가구는 세대수가 0이고 가구수에 적힌다(2026-12-04 사용자 '다가구 가구수도')
    parking += cnt(r.indrMechUtcnt) + cnt(r.oudrMechUtcnt) + cnt(r.indrAutoUtcnt) + cnt(r.oudrAutoUtcnt);
    elevator += cnt(r.rideUseElvtCnt) + cnt(r.emgenUseElvtCnt);
    households += cnt(r.hhldCnt);
    const y = Number(String(r.useAprDay ?? '').slice(0, 4)); if (y > 1900 && (!year || y < year)) year = y;
  });
  return [year, households, parking, elevator, nameFromRows(rows), families];
};
/** 줄들을 지번으로 묶는다(블록 지번 platGbCd 2 는 화면이 묻지 않아 뺀다) */
export const groupRows = (rows) => {
  const g = new Map();
  rows.forEach((r) => { if (String(r.platGbCd ?? '0') === '2') return; const k = jibunKey(r.platGbCd, r.bun, r.ji); if (!k) return; const l = g.get(k); if (l) l.push(r); else g.set(k, [r]); });
  return g;
};

let calls = 0;
/** 표제부 한 쪽 — 한도면 Quota, 서버 오류는 3번까지 다시 */
const titlePage = async (serviceKey, params) => {
  const u = new URL(BLD);
  if (serviceKey) u.searchParams.set('serviceKey', serviceKey);
  Object.entries({ numOfRows: '100', _type: 'json', ...params }).forEach(([k, v]) => u.searchParams.set(k, String(v)));
  let last = null;
  for (let i = 0; i < 4; i += 1) {
    try {
      calls += 1;
      const res = await fetch(u.toString(), { headers: { Accept: 'application/json' } });
      const text = await res.text();
      if (/REQUESTS_PER_SECOND/i.test(text)) throw new Error('초당 요청 제한');   // 23 — 잠깐 쉬고 다시(하루 한도가 아니다, 2026-12-06)
      if (/LIMITED_NUMBER_OF_SERVICE_REQUESTS/i.test(text)) throw new Quota('하루 호출 한도 초과');
      if (/SERVICE_KEY_IS_NOT_REGISTERED|SERVICE_ACCESS_DENIED/i.test(text)) throw new Quota('이 키로 신청 안 된 API');
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      const json = JSON.parse(text);
      if (!json?.response?.header) throw new Error(/SERVICETIMEOUT/.test(text) ? '국토부 시간 초과' : '응답 오류');
      const code = String(json.response.header.resultCode ?? '00');
      if (code === '22') throw new Quota(`한도 ${code}`);
      if (code === '03') return { rows: [], total: 0 };   // 자료 없음
      if (!/^0+$/.test(code)) throw new Error(`코드 ${code}`);
      return { rows: asArray(json.response.body?.items?.item), total: Number(json.response.body?.totalCount ?? 0) };
    } catch (e) {
      if (e instanceof Quota) throw e;
      last = e; await sleep(1500 * (i + 1));
    }
  }
  throw last ?? new Error('실패');
};
/** 한 동(또는 리)의 모든 줄 — extra 로 날짜 거르기 */
const dongRows = async (serviceKey, b10, extra = {}) => {
  const base = { sigunguCd: b10.slice(0, 5), bjdongCd: b10.slice(5, 10), ...extra };
  const first = await titlePage(serviceKey, { ...base, pageNo: 1 });
  const out = [...first.rows];
  const pages = Math.ceil(first.total / 100);
  for (let p = 2; p <= pages; p += 1) out.push(...(await titlePage(serviceKey, { ...base, pageNo: p })).rows);
  return out;
};
/** 한 지번의 모든 줄 */
const lotRows = async (serviceKey, b10, key) => {
  const m = key.match(/^(산)?(\d+)(?:-(\d+))?$/);
  return (await titlePage(serviceKey, { sigunguCd: b10.slice(0, 5), bjdongCd: b10.slice(5, 10), platGbCd: m[1] ? '1' : '0', bun: m[2].padStart(4, '0'), ji: (m[3] ?? '0').padStart(4, '0'), pageNo: 1 })).rows;
};

// ===== 동 목록(브이월드 법정구역) =====
const ned = async (op, admCode) => {
  const out = [];
  for (let page = 1; page < 20; page += 1) {
    const u = new URL(`${PROXY}/api-vworld/ned/data/${op}`);
    Object.entries({ admCode, format: 'json', numOfRows: '1000', pageNo: String(page) }).forEach(([k, v]) => u.searchParams.set(k, v));
    let j = null;
    for (let i = 0; i < 3 && !j; i += 1) { try { const r = await fetch(u.toString(), { headers: { Origin: 'https://terryauction-6b374.web.app' }, signal: AbortSignal.timeout(10000) }); j = await r.json(); } catch { await sleep(1000 * (i + 1)); } }
    const box = j?.admVOList; const list = asArray(box?.admVOList);
    out.push(...list);
    if (list.length < 1000 || out.length >= Number(box?.totalCount ?? 0)) break;
  }
  return out;
};
/** 시도 코드(11 · 41 · 28) → 법정동 10자리 목록(읍 · 면은 리까지) */
export const dongCodes = async (sidos) => {
  const codes = [];
  for (const sd of sidos) {
    const sis = await ned('admSiList', sd);
    if (!sis.length) throw new Error(`브이월드 시군구 목록 비었음(${sd})`);
    for (const si of sis) {
      for (const d of await ned('admDongList', si.admCode)) {
        const c8 = String(d.admCode);
        if (/[읍면]$/.test(String(d.lowestAdmCodeNm ?? ''))) {
          const rees = await ned('admReeList', c8);
          if (rees.length) { rees.forEach((r) => codes.push(String(r.admCode))); continue; }
        }
        codes.push(`${c8}00`);
      }
    }
  }
  return [...new Set(codes.filter((c) => /^\d{10}$/.test(c)))];
};

const kstDay = (t = Date.now()) => new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, '');

/** 예전 지번 하나씩 캐시(cacheBldFacts …_y)를 bldDong 한 곳으로 옮기고 지운다 — 같은 자료를 두 곳에 두지 않는다(사용자 '이원화 하지 마') */
const migrateOld = async (log) => {
  let moved = 0;
  for (;;) {
    const rows = await sbGet(`cache_docs?select=id,payload,saved_at&collection=eq.cacheBldFacts&id=match.${encodeURIComponent('^[0-9]{10}_.+_y$')}&limit=500`);
    if (!rows.length) break;
    const docs = rows.map((r) => {
      const m = String(r.id).match(/^(\d{10})_(.+)_y$/); const jm = m?.[2].match(/^(산)?(\d+)(?:-(\d+))?$/);
      return m && jm ? { id: `${m[1]}_${jibunKey(jm[1] ? '1' : '0', jm[2], jm[3] ?? 0)}`, payload: r.payload } : null;
    }).filter(Boolean);
    await sbPut(docs);
    const r = await sb(`cache_docs?collection=eq.cacheBldFacts&id=in.${encodeURIComponent(inList(rows.map((x) => x.id)))}`, { method: 'DELETE' });
    if (!r.ok) throw new Error(`예전 캐시 지우기 ${r.status}`);
    moved += rows.length;
  }
  if (moved) log(`예전 지번 캐시 ${moved}건을 bldDong 으로 옮기고 지움`);
};

export const runBldDong = async ({ serviceKey, log, sidos = ['11', '28', '41'], force = '', limitDongs = 0 }) => {
  const stat = { mode: '', dongs: 0, done: 0, todo: 0, saved: 0, rows: 0, lots: 0, changed: 0, failed: 0, calls: 0, quota: '' };
  const st = (await sbGet(`cache_docs?select=payload&collection=eq.${COL}&id=eq.${STATE_ID}`))[0]?.payload ?? {};
  const today = kstDay();
  const monthFirst = `${today.slice(0, 6)}01`;
  await migrateOld(log).catch((e) => log(`예전 캐시 옮기기 멈춤 — ${e.message}`));
  const saveState = (p) => sbPut([{ id: STATE_ID, payload: p }]);
  let mode = '';
  if (force === 'full' || !st.fullDone) mode = 'full';
  else if (force === 'delta' || (st.lastDelta ?? '') < monthFirst) mode = 'delta';
  stat.mode = mode || 'none';
  if (!mode) { log(`건축물대장 동 묶음 — 이번 달은 이미 끝(마지막 ${st.lastDelta})`); return stat; }
  // 동 목록 — 파일(bld-dongs.json, 이 컴퓨터에서 브이월드로 만든 것)을 쓴다. GitHub(해외)에서는 브이월드가 막혀 첫 실행이 멈췄다(2026-12-04).
  // 행정구역이 바뀌면 브이월드로 다시 만들어 본다 — 못 받으면 파일 그대로
  let codes = JSON.parse(readFileSync(new URL('./bld-dongs.json', import.meta.url), 'utf8')).codes;
  try { const fresh = await dongCodes(sidos); if (fresh.length >= codes.length * 0.9) codes = fresh; } catch (e) { log(`브이월드 동 목록 못 받음 — 파일(${codes.length}곳)로 (${e.message})`); }
  if (limitDongs) codes = codes.slice(0, limitDongs);
  stat.dongs = codes.length;
  log(`건축물대장 동 묶음 — ${mode === 'full' ? '전체' : '바뀐 것만'} · 법정동(리) ${codes.length}곳`);
  let stop = false; let pend = [];
  const flush = async () => { const d = pend; pend = []; if (d.length) { try { await sbPut(d); stat.saved += d.length; } catch (e) { stat.failed += d.length; log(e.message); } } };
  const pool = async (items, n, fn) => {
    let i = 0;
    await Promise.all(Array.from({ length: n }, async () => {
      while (i < items.length && !stop) {
        const x = items[i]; i += 1;
        try { await fn(x); } catch (e) { if (e instanceof Quota) { stop = true; stat.quota = e.message; } else { stat.failed += 1; if (stat.failed <= 20) log(`실패 ${x} — ${e.message}`); } }
        if (pend.length >= 10) await flush();
      }
    }));
    await flush();
  };
  if (mode === 'full') {
    const start = st.fullStart ?? today;
    // 이미 묶음이 있는 동은 건너뛴다(어제 받다 한도로 멈춘 데서 이어서)
    const have = new Set();
    for (let off = 0; ; off += 1000) {
      // 판 2(가구수 들어간 것)만 받은 것으로 친다 — 12-04 첫 실행이 가구수 없이 넣은 동은 다시 받는다
      const j = await sbGet(`cache_docs?select=id,v:payload->v&collection=eq.${COL}&id=match.${encodeURIComponent('^[0-9]{10}$')}&order=id&limit=1000&offset=${off}`);
      j.forEach((x) => { if (Number(x.v) >= VER) have.add(x.id); }); if (j.length < 1000) break;
    }
    const todo = codes.filter((c) => !have.has(c));
    stat.done = codes.length - todo.length; stat.todo = todo.length;
    if (!st.fullStart) await saveState({ ...st, fullStart: start });
    // 시도 하나씩 — 서울 → 인천 → 경기 차례로 끝낸다(사용자 '한 번에 못 받으면 나눠서', 12-04 '인천부터 · 경기는 그다음'). 한도로 멈추면 다음 새벽 3시에 그 시도 남은 동부터
    const SIDO_NM = { 11: '서울', 41: '경기', 28: '인천' };
    for (const sd of sidos) {
      if (stop) break;
      const part = todo.filter((c) => c.startsWith(sd));
      const all = codes.filter((c) => c.startsWith(sd)).length;
      if (!part.length) { log(`${SIDO_NM[sd] ?? sd} — 이미 다 받음(${all}곳)`); continue; }
      const before = { saved: stat.saved, rows: stat.rows, lots: stat.lots };
      log(`${SIDO_NM[sd] ?? sd} 시작 — ${part.length}곳 남음(전체 ${all}곳)`);
      await pool(part, 4, async (b10) => {
        const rows = await dongRows(serviceKey, b10);
        const b = {};
        for (const [k, list] of groupRows(rows)) { const f = factsOf(list); if (f) b[k] = f; }
        stat.rows += rows.length; stat.lots += Object.keys(b).length;
        pend.push({ id: b10, payload: { v: VER, b, n: rows.length, at: today } });
      });
      log(`${SIDO_NM[sd] ?? sd} ${stop ? '멈춤' : '끝'} — 저장 ${stat.saved - before.saved}곳 · 줄 ${stat.rows - before.rows} · 세대 있는 지번 ${stat.lots - before.lots}`);
    }
    if (!stop && stat.failed === 0) { await saveState({ fullDone: true, fullStart: start, lastDelta: start }); log('전체 받기 끝 — 다음부터 매달 1일 바뀐 것만'); }
  } else {
    // 바뀐 것만 — 지난번(lastDelta) 이후 생성일인 줄의 지번만 다시 받아 묶음을 고친다. 한도로 멈추면 다음 날 이어서(deltaDone)
    const from = st.lastDelta; const runId = st.deltaRun?.to === today.slice(0, 6) ? st.deltaRun : { to: today.slice(0, 6), from, done: [] };
    const doneSet = new Set(runId.done);
    const todo = codes.filter((c) => !doneSet.has(c));
    stat.done = doneSet.size; stat.todo = todo.length;
    await pool(todo, 4, async (b10) => {
      const rows = await dongRows(serviceKey, b10, { startDate: runId.from, endDate: today });
      const keys = [...groupRows(rows).keys()];
      if (keys.length) {
        const cur = (await sbGet(`cache_docs?select=payload&collection=eq.${COL}&id=eq.${b10}`))[0]?.payload ?? { b: {}, n: 0 };
        for (const k of keys) { const f = factsOf(await lotRows(serviceKey, b10, k)); if (f) cur.b[k] = f; else delete cur.b[k]; stat.changed += 1; }
        pend.push({ id: b10, payload: { ...cur, v: VER, at: today } });
      }
      doneSet.add(b10);
    });
    if (!stop && stat.failed === 0) { await saveState({ ...st, lastDelta: today, deltaRun: null }); log(`바뀐 것만 끝 — 지번 ${stat.changed}곳 고침`); }
    else await saveState({ ...st, deltaRun: { ...runId, done: [...doneSet] } });
  }
  stat.calls = calls;
  log(`건축물대장 동 묶음 — 저장 ${stat.saved}곳 · 줄 ${stat.rows} · 세대 있는 지번 ${stat.lots} · 실패 ${stat.failed} · 국토부 호출 ${calls}${stat.quota ? ` · 멈춤(${stat.quota}, 다음 새벽 3시 이어서)` : ''} · 남은 곳 ${Math.max(0, stat.todo - stat.saved)}`);
  return stat;
};
export const _test = { dongRows, titlePage };
