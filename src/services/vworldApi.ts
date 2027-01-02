// 브이월드(국가공간정보) 공동주택 공시가격 조회.
//
// 왜 프록시를 거치나 — api.vworld.kr 은 CORS 헤더를 주지 않아 브라우저에서 바로 못 부른다.
// 인증키도 query 로 받기 때문에 그대로 쓰면 키가 화면에 노출된다. 둘 다 워커가 처리한다.
import { dongCanon } from './dongName';
import { apiPath } from './apiBase';
import { cacheKey, readCache, writeCache } from './marketCache';
import { browserCacheGet, browserCachePut } from './browserCache';
import { DAY, sharedCached } from './sharedCache';

const VWORLD_BASE = apiPath('/api-vworld');
/** 브이월드 인증키 만료일 — 지나면 공시가격이 들어오지 않는다.
 *  (개발키는 6개월, 최대 3회 연장. 길게 쓰려면 운영키 2년으로 바꾼다) */
export const VWORLD_KEY_EXPIRES = '2027-04-06';

/** 공시가격은 한 해에 한 번(1월 1일 기준) 나온다 — 한 호실을 평생 한 번만 물어보면 된다 */
const PRICE_TTL = 365 * 24 * 60 * 60 * 1000;

/** 브이월드가 돌려주는 한 줄 */
interface PriceRow {
  stdrYear?: string;
  pblntfPc?: string;
  prvuseAr?: string;
  dongNm?: string;
  hoNm?: string;
  aphusNm?: string;
  lastUpdtDt?: string;
}

export interface ApartPrice {
  /** 공시가격 (원) */
  price: number;
  /** 기준연도 */
  year: string;
  /** 전용면적 (㎡) */
  areaM2: number;
  dong: string;
  ho: string;
  /** 단지 이름 — 브이월드 표기 ('프리스틴(105 106)') */
  name: string;
}

/** 행정구역이 개편되면 한동안 옛 코드로만 자료가 들어 있다.
 *  (인천 서구 → 서해구·검단구) 새 코드로 비면 옛 코드로 한 번 더 물어본다.
 *  구 번호만 바뀌는 게 아니라 법정동 순번까지 바뀌어서 계산으로는 못 구한다. */
const LEGACY_LD_CODES: Record<string, string> = {
  '2827510100': '2826010300', // 인천 서해구 검암동 ← 인천 서구 검암동
  '2827511100': '2826012200', // 인천 서해구 청라동 ← 인천 서구 청라동(2026타경414 청라 한양수자인레이크블루, 2026-11-11 확인)
};
/** 표에 없는 인천 서해구(28275) · 검단구(28290) 동 — 공시가격이 아직 옛 서구(28260) 코드로만 있다. 옛 서구 법정동을 차례로 물어
 *  같은 지번에 자료가 있는 코드를 찾아 이 브라우저에 적어 둔다(동 하나에 한 번, 2026-11-11) */
const OLD_SEOGU_DONGS = Array.from({ length: 30 }, (_, i) => `28260${10100 + i * 100}`);
const LEGACY_FOUND_KEY = 'vw.legacy2';   /* 2026-12-10 새 열쇠 — 매각 연도 공시가 시도 때 다른 해 자료로 잘못 기억됐을 수 있어 다시 찾게 한다 */
const legacyFound = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(LEGACY_FOUND_KEY) ?? '{}') as Record<string, string>; } catch { return {}; } };
const legacyRows = async (bCode10: string, lotText: string, year: string = PRICE_YEAR): Promise<PriceRow[]> => {
  const known = LEGACY_LD_CODES[bCode10] ?? legacyFound()[bCode10];
  if (known) return callOnce(buildPnu(known, lotText), year);
  if (!/^(28275|28290)/.test(bCode10)) return [];
  for (const old of OLD_SEOGU_DONGS) {
    const first = await callPage(buildPnu(old, lotText), 1, year);
    if (first.length) {
      try { localStorage.setItem(LEGACY_FOUND_KEY, JSON.stringify({ ...legacyFound(), [bCode10]: old })); } catch { /* 이 창에서만 */ }
      return callOnce(buildPnu(old, lotText), year);
    }
  }
  return [];
};

/** 지번에서 PNU 19자리를 만든다. 법정동코드10 + 산여부1 + 본번4 + 부번4 */
export const buildPnu = (bCode10: string, lotText: string): string => {
  const code = String(bCode10 ?? '').replace(/\D/g, '');
  if (code.length !== 10) return '';
  const mountain = /산\s*\d/.test(lotText) ? '2' : '1';
  const m = lotText.replace(/산\s*/, '').match(/(\d+)(?:\s*-\s*(\d+))?/);
  if (!m) return '';
  const main = String(Number(m[1])).padStart(4, '0');
  const sub = String(Number(m[2] ?? 0)).padStart(4, '0');
  return `${code}${mountain}${main}${sub}`;
};

const num = (v: unknown) => Number(String(v ?? '').replace(/[^\d.]/g, '')) || 0;

const callPage = async (pnu: string, pageNo: number, stdrYear?: string): Promise<PriceRow[]> => {
  const qs = new URLSearchParams({ pnu, format: 'json', numOfRows: '1000', pageNo: String(pageNo), ...(stdrYear ? { stdrYear } : {}) });
  const res = await fetch(`${VWORLD_BASE}/ned/data/getApartHousingPriceAttr?${qs.toString()}`);
  if (!res.ok) return [];
  const json = (await res.json()) as { apartHousingPrices?: { field?: PriceRow[] } };
  return json.apartHousingPrices?.field ?? [];
};

/** 공시가격은 무조건 올해(그해 1월 1일 기준) 값만 쓴다 — 지난해 값으로 메우지 않는다(사용자 결정, 2026-11-10).
 *  연도 없이 부르면 오래된 해부터 1,000줄씩 와서, 큰 단지(1,129세대 × 10년 = 11,290줄)는 첫 쪽에 2020년만 담겼다
 *  (2026타경50132 — 2026년 3억 4,500만 원 대신 2020년 2억 9,300만 원). 올해 연도를 붙이고 쪽을 넘겨 다 받는다 */
/* 그해 공시가는 4월 말에 나온다 — 1~4월에 '올해'를 찾으면 전부 빈칸 · 받아 둔 캐시도 다 빗나간다(2027-01-03 사용자 '공시가가 빠져 있어, 빨리 집어넣어').
 * 5월 1일 전까지는 공시된 가장 늦은 해(지난해)를 쓴다 */
export const PRICE_YEAR = ((d) => String(d.getMonth() >= 4 ? d.getFullYear() : d.getFullYear() - 1))(new Date());
const callOnce = async (pnu: string, year: string = PRICE_YEAR): Promise<PriceRow[]> => {   /* year — 매각사례는 매각 당시 연도(2026-12-10), 나머지는 올해 */
  const rows: PriceRow[] = [];
  for (let page = 1; page <= 5; page += 1) {
    const got = await callPage(pnu, page, year);
    rows.push(...got);
    if (got.length < 1000) break;
  }
  return rows.filter((r) => String(r.stdrYear ?? '') === year);
};

/** 한 지번의 호실 한 줄 — 가장 늦은 기준연도 값 */
export interface ApartUnit { dong: string; ho: string; areaM2: number; price: number; year: string }

/** 우리 DB 의 아파트 단지 문서 — 단지(지번 PNU) · 올해 하나. 호실별 전용 · 공동주택가격과 평형별 전용 · 공급 · 세대수를 묶어
 *  모든 사용자가 같이 쓴다(2026-11-10). 해가 바뀌면 새 문서를 만든다 */
export const APT_COMPLEX_COLLECTION = 'aptComplexes';
export type AptComplexGroup = { exclusive: number; supply: number; count: number };
/** supplies — 단지 전체 호실의 전용 · 공급(건축물대장 전유공용면적). 공급면적별 세대수는 여기서 센다 */
export type AptComplexDoc = { pnu: string; year: string; units: ApartUnit[]; groups?: AptComplexGroup[]; supplies?: Array<{ dong: string; ho: string; exclusive: number; supply: number }> };
export const aptComplexIdOf = (bCode10: string, lotText: string): string => {
  const pnu = buildPnu(bCode10, lotText);
  return pnu ? `${pnu}_${PRICE_YEAR}` : '';
};
export const readAptComplex = (id: string) => readCache<AptComplexDoc>(APT_COMPLEX_COLLECTION, id, PRICE_TTL);
export const writeAptComplex = (id: string, value: AptComplexDoc) => writeCache(APT_COMPLEX_COLLECTION, id, value);

/**
 * 한 지번의 호실 목록(호실마다 올해 공시가격) — 가격분석 표가 거래마다 같은 층 · 같은 면적 호실을 찾는다.
 * 우리 DB 단지 문서(aptComplexes)에 두고 같이 쓴다 — 예전엔 이 브라우저에만 두었다.
 */
export const fetchApartUnits = async (bCode10: string, lotText: string): Promise<ApartUnit[]> => {
  const pnu = buildPnu(bCode10, lotText);
  if (!pnu) return [];
  const id = aptComplexIdOf(bCode10, lotText);
  // 이 브라우저에 둔 값이 먼저 — 지번이 많은 시세분석에서 지번마다 DB 를 부르지 않게(2026-11-10)
  const localKey = `aptUnits${PRICE_YEAR}_${pnu}`;
  const local = await browserCacheGet<ApartUnit[]>(localKey, PRICE_TTL);
  if (local?.length) return local;
  const hit = await readAptComplex(id);
  if (hit?.units?.length) { void browserCachePut(localKey, hit.units); return hit.units; }
  let rows = await callOnce(pnu);
  if (rows.length === 0) rows = await legacyRows(bCode10, lotText);
  const best = new Map<string, PriceRow>();
  rows.filter((r) => num(r.pblntfPc) > 0).forEach((r) => {
    const k = `${r.dongNm ?? ''}|${r.hoNm ?? ''}`;
    const was = best.get(k);
    if (!was || (r.stdrYear ?? '') > (was.stdrYear ?? '')) best.set(k, r);
  });
  const out = [...best.values()].map((r) => ({
    dong: String(r.dongNm ?? ''), ho: String(r.hoNm ?? ''), areaM2: num(r.prvuseAr), price: num(r.pblntfPc), year: String(r.stdrYear ?? ''),
  }));
  if (out.length > 0) { void browserCachePut(localKey, out); void writeAptComplex(id, { pnu, year: PRICE_YEAR, units: out }); }
  return out;
};

/**
 * 그 호실의 최신 공시가격.
 * 전용면적이 같은 줄 중에서 호가 맞는 것, 그중 기준연도가 가장 늦은 것을 고른다.
 * 호를 못 찾으면 면적만 맞는 줄로, 그것도 없으면 그 지번의 아무 줄로 떨어진다.
 */
export const fetchApartHousingPrice = async (params: {
  bCode10: string;
  /** '670-4' 같은 지번 */
  lotText: string;
  /** '203' 같은 호수 (없으면 면적으로만 맞춘다) */
  ho?: string;
  /** '106' 같은 동 — 한 지번에 동이 여럿이면 호수만으로는 못 가린다 */
  dong?: string;
  /** 전용면적 ㎡ */
  areaM2?: number;
  /** 기준연도 — 없으면 올해. 매각사례는 매각 당시 연도(2026-12-10 사용자) */
  year?: string;
}): Promise<ApartPrice | null> => {
  const pnu = buildPnu(params.bCode10, params.lotText);
  if (!pnu) return null;
  const year = /^\d{4}$/.test(String(params.year ?? '')) ? String(params.year) : PRICE_YEAR;

  // 열쇠에 올해를 넣는다 — 해가 바뀌면 새로 받는다(예전 판은 큰 단지에서 2020년 값을 담았다, 2026-11-10)
  const id = cacheKey(pnu, params.dong ?? '-', params.ho ?? '-', Math.round((params.areaM2 ?? 0) * 100), `y${year}`);
  const hit = await readCache<ApartPrice | null>('cacheAptPrice', id, PRICE_TTL);
  if (hit) return hit;

  let rows = await callOnce(pnu, year);
  if (rows.length === 0) rows = await legacyRows(params.bCode10, params.lotText, year);
  if (rows.length === 0) return null;

  const wantHo = String(params.ho ?? '').replace(/\D/g, '');
  const wantArea = params.areaM2 ?? 0;
  // '106동' · '가동' 둘 다 받는다 — 끝의 '동' 만 떼고 견준다
  const dongKey = (v: unknown) => dongCanon(v);   // '에이동'(법원 주소) · 'T.S센트리아 A동'(공시가) 같게 — services/dongName
  const wantDong = dongKey(params.dong);
  const sameArea = (r: PriceRow) => wantArea <= 0 || Math.abs(num(r.prvuseAr) - wantArea) < 0.05;
  const sameHo = (r: PriceRow) => !!wantHo && String(r.hoNm ?? '').replace(/\D/g, '') === wantHo;
  const sameDong = (r: PriceRow) => !wantDong || dongKey(r.dongNm) === wantDong;

  // 동+호가 맞는 줄 → 호만 맞는 줄 → 면적만 맞는 줄 → 그 지번의 아무 줄
  const byDongHo = rows.filter((r) => sameDong(r) && sameHo(r) && sameArea(r));
  const byHo = byDongHo.length > 0 ? byDongHo : rows.filter((r) => sameHo(r) && sameArea(r));
  const fallback = byHo.length > 0 ? byHo : rows.filter(sameArea);
  const list = fallback.length > 0 ? fallback : rows;

  // 기준연도가 가장 늦은 것, 같은 해가 여러 줄이면 갱신일이 가장 늦은 것
  const best = list
    .filter((r) => num(r.pblntfPc) > 0)
    .sort((a, b) => (
      (b.stdrYear ?? '').localeCompare(a.stdrYear ?? '')
      || (b.lastUpdtDt ?? '').localeCompare(a.lastUpdtDt ?? '')
    ))[0];
  if (!best) return null;

  const out: ApartPrice = {
    price: num(best.pblntfPc),
    year: String(best.stdrYear ?? ''),
    areaM2: num(best.prvuseAr),
    dong: String(best.dongNm ?? ''),
    ho: String(best.hoNm ?? ''),
    name: String(best.aphusNm ?? ''),
  };
  void writeCache('cacheAptPrice', id, out);
  return out;
};


/** 개별공시지가(원/㎡) — 그 필지의 가장 최근 해. 브이월드 getIndvdLandPriceAttr(국토교통부 공식). 건물 부가세 계산기의 토지 기준시가(2026-12-01).
 *  이 브라우저 · 우리 DB · 같은 창에서 한 번만, 해마다 6월 1일 뒤 한 번 새로. 못 찾으면 null */
const landMemo = new Map<string, Promise<{ year: string; price: number } | null>>();
export const fetchIndvdLandPrice = (bCode10: string, lotText: string): Promise<{ year: string; price: number } | null> => {
  const pnu = buildPnu(bCode10, lotText);
  if (!pnu) return Promise.resolve(null);
  if (!landMemo.has(pnu)) landMemo.set(pnu, (async () => {
    // 이 브라우저 → 우리 DB(공용 캐시 landPrice) → 브이월드(2026-12-03 DB 에도). 개별공시지가는 해마다 5월 31일 공시 —
    // 올해 6월 1일 뒤에 받은 값은 내년 6월 1일까지 그대로, 그 전에 받은 값은 6월 1일이 지나면 한 번 다시 받아 덮는다(날수 기한은 넉넉히 400일)
    const now = new Date(); const y = now.getFullYear(); const june = `${y}-06-01`; const today = now.toISOString().slice(0, 10);
    const out = await sharedCached<{ year: string; price: number; chk?: string }>({
      collection: 'landPrice', id: pnu, browserKey: `landPrice2_${pnu}`, browserTtl: 400 * DAY, dbTtl: 400 * DAY, ok: (v) => !!v && v.price > 0,
      stale: (v) => today >= june && String(v.chk ?? '') < june,
      fetch: async () => {
        try {
          const qs = new URLSearchParams({ pnu, format: 'json', numOfRows: '100', pageNo: '1' });
          const res = await fetch(`${VWORLD_BASE}/ned/data/getIndvdLandPriceAttr?${qs.toString()}`);
          if (!res.ok) return null;
          const json = (await res.json()) as { indvdLandPrices?: { field?: Array<{ stdrYear?: string; pblntfPclnd?: string }> } };
          const rows = (json.indvdLandPrices?.field ?? []).filter((r) => Number(r.pblntfPclnd) > 0).sort((a, b) => String(b.stdrYear).localeCompare(String(a.stdrYear)));
          const top = rows[0];
          return top ? { year: String(top.stdrYear), price: Number(top.pblntfPclnd), chk: today } : null;   // chk — 받은 날(다시 받을 때를 가른다)
        } catch { return null; }
      },
    });
    if (!out) landMemo.delete(pnu);
    return out;
  })());
  return landMemo.get(pnu)!;
};
