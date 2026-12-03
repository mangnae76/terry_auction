// 건축물대장 미리 받기(2026-12-04 사용자 'A로 진행') — 선정물건이 있는 동의 빌라마다 표제부(엘베 · 세대 · 주차 · 사용승인 · 건물명)를
// 새벽에 받아 공용 캐시(Supabase cache_docs 'cacheBldFacts')에 넣어 둔다. 화면(src/services/buildingFacts.ts getBuildingFacts)은 이 캐시를 먼저 읽으므로
// 손품조사 · 손품조사1 지도 · 표가 건축물대장(한 건 5~10초)을 기다리지 않는다.
//
//  1) 선정물건(Firestore auctions, 휴지통 뺌) 주소 → 동 코드(법정동 10자리). 브이월드 지번 검색(중계 서버가 키를 붙인다)의 PNU 앞 10자리 —
//     화면이 쓰는 카카오 b_code 와 같다(2026-12-04 검암동 661-1 = 2827510100 맞춤)
//  2) 그 동의 빌라 실거래(이미 받아 둔 달 묶음 cacheTradeMonth — 연립다세대 매매 · 전월세, 최근 37달)에 나온 지번
//  3) 캐시에 없는 지번만 국토부 건축물대장(getBrTitleInfo)을 부른다 — 화면 fetchBuildingFacts 와 같은 셈 · 같은 열쇠(cacheKey(동코드, 지번, 'y'))
//     대장에 없으면 { none: true } 로 남긴다(화면도 같은 표시값). 오류 · 한도는 남기지 않는다(다음 날 다시)
//  하룻밤 BLD_BUDGET 번(기본 3000)까지. 한도 초과(22 · LIMITED)면 그날은 멈춘다.
import { PATHS, cacheKey } from './rtms.mjs';

const PROXY = process.env.PROXY_BASE ?? 'https://terry-auction-proxy.goldenboy-auction.workers.dev';
const BLD_PATH = '/1613000/BldRgstHubService/getBrTitleInfo';
const VILLA_PATHS = [PATHS.villaTrade, PATHS.villaRent];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const sb = (path, init = {}) => fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, {
  ...init, headers: { apikey: process.env.SUPABASE_SECRET_KEY, 'Content-Type': 'application/json', ...(init.headers ?? {}) },   // rtms.mjs sbFetch 와 같은 머리
});
const inList = (ids) => `(${ids.map((x) => `"${String(x).replace(/"/g, '')}"`).join(',')})`;

/** 화면 publicDataApi.ts 와 같은 셈 — 숫자만 */
const cnt = (v) => Number(String(v ?? '').replace(/[^\d]/g, '')) || 0;
const asArray = (v) => (Array.isArray(v) ? v : v ? [v] : []);
/** 화면 buildingNameFromRows 와 같다 — 주거용 줄을 먼저, 가장 많이 나온 이름 */
const nameFromRows = (rows) => {
  const live = /공동주택|다세대|연립|아파트|오피스텔|주택/;
  const pick = (list) => { const n = new Map(); list.forEach((r) => { const nm = String(r.bldNm ?? '').trim(); if (nm) n.set(nm, (n.get(nm) ?? 0) + 1); }); return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''; };
  return pick(rows.filter((r) => live.test(String(r.mainPurpsCdNm ?? '')))) || pick(rows);
};

class Quota extends Error {}

/** 화면 fetchBuildingFacts 와 같은 값 — 대장에 없으면 { none: true }, 지번 꼴이 아니면 null(받지 않음), 오류는 throw */
const fetchFacts = async (bCode10, jibun, serviceKey) => {
  const m = String(jibun).replace(/\s+/g, ' ').match(/^(산\s*)?(\d+)(?:-(\d+))?$/);
  if (!m || bCode10.length < 10) return null;
  const u = new URL(`https://apis.data.go.kr${BLD_PATH}`);
  u.searchParams.set('serviceKey', serviceKey);
  u.searchParams.set('sigunguCd', bCode10.slice(0, 5));
  u.searchParams.set('bjdongCd', bCode10.slice(5, 10));
  u.searchParams.set('platGbCd', m[1] ? '1' : '0');
  u.searchParams.set('bun', m[2].padStart(4, '0'));
  u.searchParams.set('ji', (m[3] ?? '0').padStart(4, '0'));
  u.searchParams.set('numOfRows', '50');
  u.searchParams.set('pageNo', '1');
  u.searchParams.set('_type', 'json');
  let last = null;
  for (let i = 0; i < 3; i += 1) {
    try {
      const res = await fetch(u.toString(), { headers: { Accept: 'application/json' } });
      const text = await res.text();
      if (/LIMITED_NUMBER_OF_SERVICE_REQUESTS/i.test(text)) throw new Quota('하루 호출 한도 초과');
      if (/SERVICE_KEY_IS_NOT_REGISTERED|SERVICE_ACCESS_DENIED/i.test(text)) throw new Quota('이 키로 신청 안 된 API');
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      const json = JSON.parse(text);
      if (!json?.response?.header) throw new Error('응답 오류');
      const code = String(json.response.header.resultCode ?? '00');
      if (code === '22') throw new Quota(`한도 ${code}`);
      if (!/^0+$/.test(code)) throw new Error(`코드 ${code}`);
      const rows = asArray(json?.response?.body?.items?.item);
      if (!rows.length) return { none: true };
      let parking = 0; let elevator = 0; let households = 0; let year = 0;
      rows.forEach((r) => {
        parking += cnt(r.indrMechUtcnt) + cnt(r.oudrMechUtcnt) + cnt(r.indrAutoUtcnt) + cnt(r.oudrAutoUtcnt);
        elevator += cnt(r.rideUseElvtCnt) + cnt(r.emgenUseElvtCnt);
        households += cnt(r.hhldCnt);
        const y = Number(String(r.useAprDay ?? '').slice(0, 4)); if (y > 1900 && (!year || y < year)) year = y;
      });
      return { parking, elevator, households, name: nameFromRows(rows), ...(year ? { year } : {}) };
    } catch (e) {
      if (e instanceof Quota) throw e;
      last = e; await sleep(800 * (i + 1));
    }
  }
  throw last ?? new Error('실패');
};

/** 행정구역 개편 — 예전 주소로 못 찾으면 새 이름으로 다시(인천 서구 → 서해구 · 검단구, 2026) */
const RENAMED = [[/인천(광역시)?\s+서구/, ['인천광역시 서해구', '인천광역시 검단구']]];
/** 주소 → 동 코드 · 동 이름 — 못 찾으면 개편된 이름으로 다시 */
const dongOf = async (address) => {
  const first = await dongOf1(address); if (first) return first;
  for (const [re, alts] of RENAMED) if (re.test(String(address))) for (const nm of alts) { const d = await dongOf1(String(address).replace(re, nm)); if (d) return d; }
  return null;
};
/** 주소 → 동 코드 · 동 이름(브이월드 지번 검색 PNU) */
const dongOf1 = async (address) => {
  // '인천광역시 서해구 검암동 661-1 그랜드비스타 3동 2층201호' → 지번까지만('… 검암동 661-1')
  const base = String(address ?? '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const q = (base.match(/^(.*?[동리가]\s*(?:산\s*)?\d+(?:-\d+)?)(?=\s|$)/)?.[1] ?? base).trim();
  if (!q) return null;
  const u = new URL(`${PROXY}/api-vworld/req/search`);
  Object.entries({ service: 'search', request: 'search', version: '2.0', size: '1', page: '1', type: 'address', category: 'parcel', format: 'json', query: q }).forEach(([k, v]) => u.searchParams.set(k, v));
  try {
    const res = await fetch(u.toString(), { headers: { Origin: 'https://terryauction-6b374.web.app' } });
    const j = await res.json();
    const it = j?.response?.result?.items?.[0];
    const pnu = String(it?.id ?? '');
    if (!/^\d{19}$/.test(pnu)) return null;
    const parcel = String(it?.address?.parcel ?? '');
    const dong = (parcel.split(' ').find((w) => /[동리가]$/.test(w) && !/[시군구]$/.test(w)) ?? '').trim();
    return dong ? { bCode10: pnu.slice(0, 10), dong } : null;
  } catch { return null; }
};

export const prefetchBldFacts = async ({ db, serviceKey, months = 37, log, budget = Number(process.env.BLD_BUDGET ?? 3000) || 0 }) => {
  const stat = { items: 0, dongs: 0, buildings: 0, cached: 0, fetched: 0, none: 0, failed: 0, quota: '' };
  if (!budget) { log('건축물대장 미리 받기 — 꺼짐(BLD_BUDGET 0)'); return stat; }
  // 1) 선정물건 주소 → 동
  const snap = await db.collection('auctions').get();
  const addrs = [...new Set(snap.docs.map((d) => d.data()).filter((a) => a && a.address && !a.trashed && !a.deleted).map((a) => String(a.address).trim()))];
  stat.items = addrs.length;
  const dongs = new Map();   // bCode10 → dong
  for (const a of addrs) { const d = await dongOf(a); if (d) dongs.set(d.bCode10, d.dong); }
  stat.dongs = dongs.size;
  // 2) 동마다 빌라 실거래 지번 — 같은 시군구 달 묶음은 한 번만 읽는다
  const ymds = []; const now = new Date();
  for (let i = 0; i < months; i += 1) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); ymds.push(`${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`); }
  const monthRows = new Map();   // lawd5 → rows
  const rowsOf = async (lawd5) => {
    if (monthRows.has(lawd5)) return monthRows.get(lawd5);
    const ids = VILLA_PATHS.flatMap((p) => ymds.map((y) => cacheKey(lawd5, p, y)));
    const out = [];
    for (let i = 0; i < ids.length; i += 12) {
      const r = await sb(`cache_docs?select=payload&collection=eq.cacheTradeMonth&id=in.${encodeURIComponent(inList(ids.slice(i, i + 12)))}`);
      if (!r.ok) throw new Error(`달 묶음 읽기 ${r.status}`);
      for (const d of await r.json()) for (const row of asArray(d?.payload?.rows)) out.push({ umdNm: String(row.umdNm ?? '').trim(), jibun: String(row.jibun ?? '').trim() });
    }
    monthRows.set(lawd5, out);
    return out;
  };
  const todo = [];   // [bCode10, jibun]
  for (const [bCode10, dong] of dongs) {
    const rows = await rowsOf(bCode10.slice(0, 5));
    const jibuns = [...new Set(rows.filter((r) => r.umdNm === dong && r.jibun).map((r) => r.jibun))];
    stat.buildings += jibuns.length;
    // 3) 캐시에 이미 있는 건 건너뛴다(화면과 같은 열쇠)
    const ids = jibuns.map((j) => cacheKey(bCode10, j, 'y'));
    const have = new Set();
    for (let i = 0; i < ids.length; i += 100) {
      const r = await sb(`cache_docs?select=id&collection=eq.cacheBldFacts&id=in.${encodeURIComponent(inList(ids.slice(i, i + 100)))}`);
      if (r.ok) (await r.json()).forEach((x) => have.add(x.id));
    }
    jibuns.forEach((j, k) => { if (have.has(ids[k])) stat.cached += 1; else todo.push([bCode10, j, ids[k]]); });
  }
  log(`건축물대장 미리 받기 — 선정물건 주소 ${stat.items} · 동 ${stat.dongs} · 빌라 ${stat.buildings} (이미 있음 ${stat.cached} · 받을 것 ${todo.length}, 오늘 최대 ${budget})`);
  // 4) 없는 것만 — 4개씩 나눠, 한도면 멈춘다
  const save = [];
  const flush = async () => {
    if (!save.length) return;
    const body = save.splice(0, save.length);
    const r = await sb('cache_docs', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(body) });
    if (!r.ok) { stat.failed += body.length; log(`건축물대장 저장 실패 ${r.status} ${(await r.text()).slice(0, 120)}`); }
  };
  let calls = 0; let stop = false;
  const work = todo.slice(0, budget);
  for (let i = 0; i < work.length && !stop; i += 4) {
    await Promise.all(work.slice(i, i + 4).map(async ([bCode10, jibun, id]) => {
      if (stop) return;
      try {
        calls += 1;
        const v = await fetchFacts(bCode10, jibun, serviceKey);
        if (v === null) return;
        if (v.none) stat.none += 1; else stat.fetched += 1;
        save.push({ collection: 'cacheBldFacts', id, saved_at: Date.now(), payload: v, updated_at: new Date().toISOString() });
      } catch (e) {
        if (e instanceof Quota) { stop = true; stat.quota = e.message; } else stat.failed += 1;
      }
    }));
    if (save.length >= 50) await flush();
  }
  await flush();
  log(`건축물대장 미리 받기 끝 — 받음 ${stat.fetched} · 대장 없음 ${stat.none} · 실패 ${stat.failed} · 호출 ${calls}${stat.quota ? ` · 멈춤(${stat.quota})` : ''} · 남은 것 ${Math.max(0, todo.length - work.length)}`);
  return stat;
};
export const _test = { dongOf, fetchFacts };   // 시험용(rtms.test 처럼)
