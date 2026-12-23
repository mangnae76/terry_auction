// 공용 자료 미리 받기(2026-12-05 사용자 '볼 때만 탭에서 스케줄러로 뺄 것은 GitHub 액션에') — 화면이 볼 때 받던 것을 새벽에 미리 받아
// Supabase cache_docs 에 화면과 같은 꼴로 넣는다. 화면은 지금처럼 브라우저 → DB → 바깥 API 순서라, DB 에 있으면 바깥 API 를 부르지 않는다.
//   sgg    법정구역 목록 · 동 경계 — 시군구마다 읍면동 이름 · 코드 · 경계(cache_docs 'vwSggDongs'/시군구) + 시군구 테두리 표('vwSggIndex'/all). 90일 지난 곳만
//   broker 부동산중개업 등록정보 — 시군구마다 사무소 목록('brokerOffices'/시군구). 6일 지난 곳만(화면 DB 기한 14일)
//   kapt   아파트 단지 정보(K-apt) — 시군구마다 단지 목록 + 세대수 · 주차 · 승강기 · 사용승인일('kaptSgg'/시군구). 30일 지난 곳만, 단지 값은 180일마다
// 12-05 첫 실행 — 브이월드(sgg · broker)는 GitHub(해외)에서 부르면 중계 서버 520 로 256곳 모두 실패(한국에선 200). 그 둘의 일 파일은 지우고 화면 볼 때만으로 되돌림. 지금 예약은 kapt 하나
// 시군구 목록은 화면과 같은 src/services/regionCodes.ts(전국 256곳, 서울 · 인천 · 경기 먼저).
// 브이월드는 열쇠가 중계 서버에만 있어 중계 서버로, K-apt 는 공공데이터 열쇠(DATA_GO_KR_KEY)로 바로 부른다(안 되면 중계 서버로).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROXY = process.env.PROXY_BASE ?? 'https://terry-auction-proxy.goldenboy-auction.workers.dev';
const ORIGIN = { Origin: 'https://terryauction-6b374.web.app' };
const DAY = 24 * 3600 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const asList = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : []);
const num = (v) => Number(String(v ?? '').replace(/[^\d.]/g, '')) || 0;

// ===== Supabase =====
const sb = (path, init = {}) => fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, {
  ...init, headers: { apikey: process.env.SUPABASE_SECRET_KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal', ...(init.headers ?? {}) },
});
const sbGet = async (path) => {
  for (let i = 0; ; i += 1) {
    const r = await sb(path, { method: 'GET' }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }));
    if (r.ok) return r.json();
    if (i >= 2) throw new Error(`Supabase 읽기 ${r.status} ${(await r.text()).slice(0, 120)}`);
    await sleep(2000 * (i + 1));
  }
};
const sbPut = async (collection, id, payload) => {
  const body = JSON.stringify({ collection, id, saved_at: Date.now(), payload, updated_at: new Date().toISOString() });
  for (let i = 0; ; i += 1) {
    const r = await sb('cache_docs', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }));
    if (r.ok) return;
    if (i >= 2) throw new Error(`Supabase 저장 ${r.status} ${(await r.text()).slice(0, 120)}`);
    await sleep(2000 * (i + 1));
  }
};
/** 묶음 안 문서들의 적은 시각(+ 고른 칸) — id → { at, ... } */
const savedOf = async (collection, extra = '') => {
  const out = new Map();
  for (let off = 0; ; off += 1000) {
    const j = await sbGet(`cache_docs?select=id,saved_at${extra}&collection=eq.${collection}&order=id&limit=1000&offset=${off}`);
    j.forEach((x) => out.set(x.id, { ...x, at: Number(x.saved_at) || 0 }));
    if (j.length < 1000) break;
  }
  return out;
};

// ===== 시군구 목록 — 화면 표와 같은 것 =====
export const sggCodes = () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../src/services/regionCodes.ts'), 'utf8');
  const codes = [...new Set([...src.matchAll(/lawdCode:\s*'(\d{5})'/g)].map((m) => m[1]))];
  const first = (c) => (['11', '28', '41'].indexOf(c.slice(0, 2)) + 4) % 4;   // 서울 · 인천 · 경기 먼저(0 · 1 · 2), 나머지 3
  return codes.sort((a, b) => first(a) - first(b) || a.localeCompare(b));
};

const getJson = async (url, headers = {}, tries = 6) => {   // 초당 제한에 걸리면 쉬었다 다시 — 여섯 번까지
  let last = '';
  for (let i = 0; i < tries; i += 1) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
      const t = await r.text();
      // 오류 검사가 먼저다 — 오류도 JSON 꼴로 와서, 먼저 돌려주면 빈 목록으로 읽힌다(2026-12-06 252곳이 '단지 0곳'으로 저장된 사고)
      // 초당 요청 제한(23)은 하루 한도가 아니다 — 쉬었다 다시
      if (/REQUESTS[_ ]PER[_ ]SECOND/i.test(t)) { last = '초당 요청 제한'; await sleep(2000 * (i + 1)); continue; }
      if (/LIMITED[_ ]NUMBER|SERVICE[_ ]KEY[_ ]IS[_ ]NOT[_ ]REGISTERED|SERVICE[_ ]ACCESS[_ ]DENIED/i.test(t)) { const e = new Error(t.slice(0, 120)); e.quota = /LIMITED/i.test(t); e.key = !e.quota; throw e; }
      if (/OpenAPI_ServiceResponse|cmmMsgHeader/.test(t)) { last = `공공데이터 오류 ${t.replace(/\s+/g, ' ').slice(0, 100)}`; await sleep(1500 * (i + 1)); continue; }
      if (r.ok) { try { return JSON.parse(t); } catch { last = `JSON 아님 ${t.slice(0, 80)}`; } } else last = `${r.status} ${t.slice(0, 80)}`;
    } catch (e) { if (e.quota || e.key) throw e; last = e instanceof Error ? e.message : String(e); }
    await sleep(1500 * (i + 1));
  }
  throw new Error(last || '응답 없음');
};

// ===== 1. 법정구역 목록 · 동 경계(브이월드 LT_C_ADEMD_INFO) — 화면 zoning.ts dongsOfSgg 와 같은 꼴 =====
const r6 = (v) => Math.round(v * 1e6) / 1e6;
const polygonsOf = (g) => (!g?.coordinates ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []);
export const sggDongs = async (lawd5) => {
  const q = new URLSearchParams({ service: 'data', request: 'GetFeature', data: 'LT_C_ADEMD_INFO', attrFilter: `emd_cd:like:${lawd5}`, format: 'json', size: '1000', crs: 'EPSG:4326', geometry: 'true', attribute: 'true' });
  const j = await getJson(`${PROXY}/api-vworld/req/data?${q}`, ORIGIN);
  const st = j?.response?.status;
  if (st && st !== 'OK' && st !== 'NOT_FOUND') throw new Error(`브이월드 ${st} ${JSON.stringify(j?.response?.error ?? '').slice(0, 80)}`);
  return (j?.response?.result?.featureCollection?.features ?? []).map((f) => {
    const pr = f.properties ?? {};
    const ring = polygonsOf(f.geometry).map((poly) => poly[0] ?? []).sort((a, b) => b.length - a.length)[0] ?? [];
    return { name: String(pr.emd_kor_nm ?? ''), code: String(pr.emd_cd ?? ''), ring: ring.map((p) => ({ lat: r6(p[1]), lng: r6(p[0]) })) };   // 소수 6자리(약 10cm) — 크기 줄이기
  }).filter((d) => d.name && d.ring.length >= 3).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
};
const bboxOf = (dongs) => {
  let a = 90; let b = 180; let c = -90; let d = -180;
  dongs.forEach((x) => x.ring.forEach((p) => { a = Math.min(a, p.lat); b = Math.min(b, p.lng); c = Math.max(c, p.lat); d = Math.max(d, p.lng); }));
  return [a, b, c, d].map((v) => Math.round(v * 1e5) / 1e5);
};
export const runSgg = async ({ log, limit = 0 }) => {
  const codes = sggCodes();
  const saved = await savedOf('vwSggDongs');
  const idxRow = (await sbGet('cache_docs?select=payload&collection=eq.vwSggIndex&id=eq.all'))[0];
  const idx = idxRow?.payload ?? {};
  const due = codes.filter((c) => !idx[c] || !saved.has(c) || Date.now() - saved.get(c).at > 90 * DAY);
  log(`법정구역 · 동 경계 — 전체 ${codes.length}곳 · 받을 곳 ${due.length}곳(90일 지남 · 처음)`);
  const st = { all: codes.length, due: due.length, saved: 0, empty: 0, failed: 0 };
  for (const c of limit ? due.slice(0, limit) : due) {
    try {
      const dongs = await sggDongs(c);
      if (!dongs.length) { st.empty += 1; log(`${c} 동 없음`); continue; }
      await sbPut('vwSggDongs', c, dongs);
      idx[c] = bboxOf(dongs); st.saved += 1;
      if (st.saved % 20 === 0) { await sbPut('vwSggIndex', 'all', idx); log(`${st.saved}곳 저장`); }
    } catch (e) { st.failed += 1; log(`${c} 실패 — ${e.message}`); }
  }
  if (st.saved) await sbPut('vwSggIndex', 'all', idx);
  log(`끝 — 법정구역 · 동 경계 저장 ${st.saved}곳 · 실패 ${st.failed}곳 · 동 없음 ${st.empty}곳 · 받을 곳 ${st.due}곳/${st.all}곳`);
  return st;
};

// ===== 2. 부동산중개업 등록정보(브이월드 NED getEBOfficeInfo) — 화면 brokerOffices.ts 와 같은 꼴 =====
export const brokerList = async (lawd5) => {
  const got = [];
  for (let page = 1; page <= 20; page += 1) {
    const qs = new URLSearchParams({ ldCode: lawd5, format: 'json', numOfRows: '1000', pageNo: String(page) });
    const j = await getJson(`${PROXY}/api-vworld/ned/data/getEBOfficeInfo?${qs}`, ORIGIN);
    const rows = asList(j?.EDOffices?.field);
    rows.forEach((r) => got.push({ name: r.bsnmCmpnm ?? '', boss: r.brkrNm ?? '', state: r.sttusSeCodeNm ?? '', jibun: r.mnnmadr ?? '', road: r.rdnmadr ?? '', regNo: r.jurirno ?? '' }));
    if (rows.length < 1000 || got.length >= Number(j?.EDOffices?.totalCount ?? 0)) break;
  }
  return got;
};
export const runBroker = async ({ log, limit = 0 }) => {
  const codes = sggCodes();
  const saved = await savedOf('brokerOffices');
  const due = codes.filter((c) => !saved.has(c) || Date.now() - saved.get(c).at > 6 * DAY);
  log(`중개업 등록정보 — 전체 ${codes.length}곳 · 받을 곳 ${due.length}곳(6일 지남 · 처음)`);
  const st = { all: codes.length, due: due.length, saved: 0, offices: 0, empty: 0, failed: 0 };
  for (const c of limit ? due.slice(0, limit) : due) {
    try {
      const list = await brokerList(c);
      if (!list.length) { st.empty += 1; continue; }
      await sbPut('brokerOffices', c, list);
      st.saved += 1; st.offices += list.length;
      if (st.saved % 40 === 0) log(`${st.saved}곳 저장 · 사무소 ${st.offices}곳`);
    } catch (e) { st.failed += 1; log(`${c} 실패 — ${e.message}`); }
  }
  log(`끝 — 중개업 저장 ${st.saved}곳(사무소 ${st.offices}곳) · 실패 ${st.failed}곳 · 없음 ${st.empty}곳 · 받을 곳 ${st.due}곳/${st.all}곳`);
  return st;
};

// ===== 3. 아파트 단지 정보(K-apt) — 화면 kaptApi.ts 가 읽는 꼴 =====
// 문서 = { done, items: [{ c 단지코드, n 이름, as3 읍면동, addr 지번주소, hh 세대수, use 사용승인일, pu 지상주차, pd 지하주차, ev 승강기, t 받은 시각 }] }
// 하루 한도를 몰라(확인 안 함) 한 번에 기본 · 상세 각 8,000번까지만. 한도에 걸리면 받은 데까지 적고 다음 날 이어서
const KAPT_LIST = '/1613000/AptListService4/getSigunguAptList4';
const KAPT_BASIS = '/1613000/AptBasisInfoServiceV5/getAphusBassInfoV5';
const KAPT_DETAIL = '/1613000/AptBasisInfoServiceV5/getAphusDtlInfoV5';
export const runKapt = async ({ log, serviceKey, budget = 8000, limit = 0 }) => {
  let viaProxy = !serviceKey;
  const call = async (path, params) => {
    const qs = new URLSearchParams({ ...params, _type: 'json' });
    if (!viaProxy) {
      try { return await getJson(`https://apis.data.go.kr${path}?serviceKey=${encodeURIComponent(serviceKey)}&${qs}`); } catch (e) {
        if (!e.key) throw e;
        viaProxy = true; log('공공데이터 열쇠가 K-apt 에 등록 안 됨 — 중계 서버로 부름');
      }
    }
    return getJson(`${PROXY}/api-data${path}?${qs}`, ORIGIN);
  };
  const codes = sggCodes();
  const saved = await savedOf('kaptSgg', ',done:payload->done');
  const due = codes.filter((c) => !saved.has(c) || saved.get(c).done !== true || Date.now() - saved.get(c).at > 30 * DAY);
  log(`K-apt — 전체 ${codes.length}곳 · 받을 곳 ${due.length}곳(30일 지남 · 처음 · 덜 받음)`);
  const st = { all: codes.length, due: due.length, saved: 0, partial: 0, complexes: 0, calls: 0, failed: 0, quota: false };
  let used = 0;
  const pool = async (items, n, fn) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i; i += 1; await fn(items[k]); } })); };
  for (const c of limit ? due.slice(0, limit) : due) {
    if (st.quota || used >= budget) break;
    try {
      const lj = await call(KAPT_LIST, { sigunguCode: c, pageNo: '1', numOfRows: '2000' }); st.calls += 1;
      if (String(lj?.response?.header?.resultCode ?? '') !== '00') throw new Error(`단지 목록 응답 이상 ${JSON.stringify(lj ?? null).slice(0, 80)}`);   // 빈 목록으로 읽어 '단지 0곳 완료'로 저장하지 않게
      const list = asList(lj?.response?.body?.items?.item ?? lj?.response?.body?.items)
        .map((r) => ({ c: String(r.kaptCode ?? ''), n: String(r.kaptName ?? ''), as3: String(r.as3 ?? '') })).filter((r) => r.c);
      if (!list.length) { await sbPut('kaptSgg', c, { done: true, n: 0, got: 0, items: [] }); st.saved += 1; continue; }
      // 이미 받은 단지 값은 180일 동안 다시 받지 않는다(주차 · 승강기는 거의 안 바뀐다) — 목록만 새로
      const old = saved.has(c) ? (await sbGet(`cache_docs?select=payload&collection=eq.kaptSgg&id=eq.${c}`))[0]?.payload?.items ?? [] : [];
      const oldBy = new Map(old.filter((x) => x.t && Date.now() - x.t < 180 * DAY).map((x) => [x.c, x]));
      const items = list.map((r) => ({ ...(oldBy.get(r.c) ?? {}), ...r }));
      const need = items.filter((x) => !x.t);
      const empty = new Set();   // 국토부 목록엔 있는데 기본정보가 통째로 빈 단지(테스트 · test001 · 한국부동산원테스트1 등 시험용) — 받을 것이 없어 뺀다(2026-12-23 확인)
      await pool(need, 2, async (x) => {   // 넷씩 부르면 초당 제한에 걸린다 — 둘씩
        if (st.quota || used >= budget) return;
        used += 1;
        try {
          const [b, d] = await Promise.all([call(KAPT_BASIS, { kaptCode: x.c }), call(KAPT_DETAIL, { kaptCode: x.c })]);
          st.calls += 2;
          const bi = b?.response?.body?.item ?? {}; const di = d?.response?.body?.item ?? {};
          // 하루 한도(22)가 표준 헤더 꼴로 오면 여기서 잡는다 — 못 잡으면 예산이 끝날 때까지 헛되이 부른다
          if ([b, d].some((r) => String(r?.response?.header?.resultCode ?? '') === '22')) { const e = new Error('하루 호출 한도'); e.quota = true; throw e; }
          // 기본 · 상세 둘 다 온 단지만 '받음'으로 적는다 — 한쪽만 오면 주차 · 승강기(또는 세대수)가 0 으로 180일 굳는다(2026-12-06 점검)
          if (String(b?.response?.header?.resultCode ?? '00') === '00' && b?.response?.body && !bi.kaptCode && !bi.kaptName && !bi.kaptAddr && !bi.kaptdaCnt) { empty.add(x.c); return; }
          if (!bi.kaptCode || !di.kaptCode) return;   // 못 받은 것으로 — 다음 실행 때 다시(화면은 그때 직접 받는다)
          Object.assign(x, { addr: String(bi.kaptAddr ?? ''), hh: num(bi.kaptdaCnt) || num(bi.hoCnt), use: String(bi.kaptUsedate ?? ''), pu: num(di.kaptdPcnt), pd: num(di.kaptdPcntu), ev: num(di.kaptdEcnt), t: Date.now() });
        } catch (e) { if (e.quota) { st.quota = true; log(`K-apt 하루 호출 한도 — ${c}에서 멈춤`); } else st.failed += 1; }
      });
      if (empty.size) { log(`${c} 기본정보 빈 단지 ${empty.size}곳 뺌 — ${items.filter((x) => empty.has(x.c)).map((x) => x.n.trim()).join(', ')}`); for (let i = items.length - 1; i >= 0; i -= 1) if (empty.has(items[i].c)) items.splice(i, 1); }
      const done = items.every((x) => x.t);
      await sbPut('kaptSgg', c, { done, n: items.length, got: items.filter((x) => x.t).length, items });   // n 단지 수 · got 값까지 받은 단지 — 공공데이터 수집목록이 이것만 읽는다
      st.saved += 1; st.complexes += items.filter((x) => x.t).length; if (!done) st.partial += 1;
      if (st.saved % 10 === 0) log(`${st.saved}곳 저장 · 단지 ${st.complexes}곳 · 호출 ${st.calls}번`);
    } catch (e) {
      if (e.quota) { st.quota = true; log(`K-apt 하루 호출 한도 — ${c}에서 멈춤`); break; }
      st.failed += 1; log(`${c} 실패 — ${e.message}`);
    }
  }
  const rest = st.quota || used >= budget ? ' · 남은 곳은 내일 새벽 이어서' : '';
  log(`끝 — K-apt 저장 ${st.saved}곳(단지 ${st.complexes}곳${st.partial ? ` · 덜 받은 곳 ${st.partial}` : ''}) · 실패 ${st.failed}건 · 호출 ${st.calls}번${st.quota ? ' · 하루 호출 한도' : ''}${rest}`);
  return st;
};
