import {
  mapMolitRentToAuction,
  mapMolitTradeToAuction,
  mapOnbidItemToAuction,
  mapStandardLandPriceToAuction,
} from './auctionMapper';
import { apiPath, usesRelay } from './apiBase';
import { cacheKey, readCacheEntry, writeCache } from './marketCache';
import type { AuctionDetail, AuctionSearchParams } from '../types/auction';

interface ApiResult {
  source: string;
  items: AuctionDetail[];
}

export interface ApiSourceError {
  source: string;
  message: string;
}

export interface ApiSourceStatus {
  source: string;
  status: 'success' | 'error';
  itemCount: number;
  message?: string;
}

export interface PublicDataSearchResult {
  items: AuctionDetail[];
  sources: string[];
  warning?: string;
  errors: ApiSourceError[];
  sourceStatuses: ApiSourceStatus[];
}

export interface TradeVolumeStat {
  region: string;
  count: number;
  sources: string[];
  /** 그 동네 매매가 합계 (원) — 평균가를 내는 데 쓴다 */
  priceSum: number;
  /** 금액이 적혀 온 거래 수 — 합계를 이 수로 나눠야 평균이 맞다 */
  priceCount: number;
  /** 평당 단가(원/평) 합계 · 건수 — 금액과 전용면적이 다 있는 거래만 */
  unitSum?: number;
  unitCount?: number;
  /** count 가운데 직거래 · count 에서 뺀 계약해제(없던 거래) — '총 거래건수 = 정상 + 직거래' 설명용 */
  directCount?: number;
  cancelCount?: number;
  /** 거래된 집의 준공연도 · 전용 평(정수) 분포 {값: 건수} — 가운데 값(중앙값)을 낸다. 해제 뺀 거래 전부, 빈 칸은 뺀다 */
  yearHist?: Record<string, number>;
  pyHist?: Record<string, number>;
  /** 정상거래 전용 평단가(만원) · 거래금액(만원) 분포 — 줌아웃 동 카드 중간값(2026-12-06 사용자 '중간값으로') */
  unitHist?: Record<string, number>;
  priceHist?: Record<string, number>;
}

/** 분포 {값: 건수} 의 가운데 값 — 없으면 0 */
export const histMedian = (h?: Record<string, number>): number => {
  if (!h) return 0;
  const keys = Object.keys(h).map(Number).sort((a, b) => a - b);
  const total = keys.reduce((a, k) => a + h[k], 0);
  if (!total) return 0;
  let acc = 0;
  for (const k of keys) { acc += h[k]; if (acc * 2 >= total) return k; }
  return keys[keys.length - 1];
};
/** 분포 더하기(앞 것에 뒤 것을 보탠다) */
export const histAdd = (a: Record<string, number> | undefined, b: Record<string, number> | undefined): Record<string, number> => {
  const out: Record<string, number> = { ...(a ?? {}) };
  Object.entries(b ?? {}).forEach(([k, v]) => { out[k] = (out[k] ?? 0) + v; });
  return out;
};

export interface TradeVolumeStatsResult {
  rows: TradeVolumeStat[];
  totalCount: number;
  sources: string[];
  warning?: string;
  errors: ApiSourceError[];
  sourceStatuses: ApiSourceStatus[];
}

const API_KEY = import.meta.env.VITE_PUBLIC_DATA_API_KEY ?? '';
/** 키가 있는가 — 묶음에 없어도 중계 서버를 거치면 그쪽이 붙인다 (웹) */
const HAS_DATA_KEY = !!API_KEY || usesRelay();
/** serviceKey 는 들고 있을 때만 싣는다 — 비우면 중계 서버가 붙인다 */
const setServiceKey = (url: URL) => { if (API_KEY) url.searchParams.set('serviceKey', API_KEY); };
const ENABLE_LIVE_API = import.meta.env.VITE_ENABLE_LIVE_API !== 'false';
const ENABLE_MOLIT_API = import.meta.env.VITE_ENABLE_MOLIT_API !== 'false';
const ENABLE_ONBID_API = import.meta.env.VITE_ENABLE_ONBID_API === 'true';
const ENABLE_LAND_PRICE_API = import.meta.env.VITE_ENABLE_LAND_PRICE_API === 'true';
const ENABLE_MOLIT_RENT_API = import.meta.env.VITE_ENABLE_MOLIT_RENT_API === 'true';
const ENABLE_OFFICETEL_TRADE_API = import.meta.env.VITE_ENABLE_OFFICETEL_TRADE_API === 'true';
const ENABLE_OFFICETEL_RENT_API = import.meta.env.VITE_ENABLE_OFFICETEL_RENT_API === 'true';
const ENABLE_VILLA_TRADE_API = import.meta.env.VITE_ENABLE_VILLA_TRADE_API === 'true';
const ENABLE_VILLA_RENT_API = import.meta.env.VITE_ENABLE_VILLA_RENT_API === 'true';
const ENABLE_SINGLE_TRADE_API = import.meta.env.VITE_ENABLE_SINGLE_TRADE_API === 'true';
const ENABLE_SINGLE_RENT_API = import.meta.env.VITE_ENABLE_SINGLE_RENT_API === 'true';
const ENABLE_COMMERCIAL_TRADE_API = import.meta.env.VITE_ENABLE_COMMERCIAL_TRADE_API === 'true';
const API_BASE = apiPath('/api-data');
const ONBID_BASE = apiPath('/api-onbid');
const ONBID_API_PATH = import.meta.env.VITE_ONBID_API_PATH ?? '/1160100/service/GetBondInfoService/getBondResultInfo';
const ONBID_FALLBACK_PATH = import.meta.env.VITE_ONBID_FALLBACK_PATH ?? '/openapi/services/ThingInfoInquireSvc/getUnifyUsageCltr';
const APT_TRADE_API_PATH =
  import.meta.env.VITE_MOLIT_APT_API_PATH ?? '/1613000/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev';
const APT_RENT_API_PATH =
  import.meta.env.VITE_MOLIT_APT_RENT_API_PATH ?? '/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent';
const OFFICETEL_TRADE_API_PATH =
  import.meta.env.VITE_MOLIT_OFFICETEL_TRADE_API_PATH ?? '/1613000/RTMSDataSvcOffiTrade/getRTMSDataSvcOffiTrade';
const OFFICETEL_RENT_API_PATH =
  import.meta.env.VITE_MOLIT_OFFICETEL_RENT_API_PATH ?? '/1613000/RTMSDataSvcOffiRent/getRTMSDataSvcOffiRent';
const VILLA_TRADE_API_PATH =
  import.meta.env.VITE_MOLIT_VILLA_TRADE_API_PATH ?? '/1613000/RTMSDataSvcRHTrade/getRTMSDataSvcRHTrade';
const VILLA_RENT_API_PATH =
  import.meta.env.VITE_MOLIT_VILLA_RENT_API_PATH ?? '/1613000/RTMSDataSvcRHRent/getRTMSDataSvcRHRent';
const SINGLE_TRADE_API_PATH =
  import.meta.env.VITE_MOLIT_SINGLE_TRADE_API_PATH ?? '/1613000/RTMSDataSvcSHTrade/getRTMSDataSvcSHTrade';
const SINGLE_RENT_API_PATH =
  import.meta.env.VITE_MOLIT_SINGLE_RENT_API_PATH ?? '/1613000/RTMSDataSvcSHRent/getRTMSDataSvcSHRent';
const COMMERCIAL_TRADE_API_PATH =
  import.meta.env.VITE_MOLIT_COMMERCIAL_TRADE_API_PATH ?? '/1613000/RTMSDataSvcNrgTrade/getRTMSDataSvcNrgTrade';
const LAND_PRICE_API_PATH =
  import.meta.env.VITE_MOLIT_LAND_API_PATH ?? '/1611000/nsdi/ReferLandPriceService/attr/getReferLandPriceAttr';

const buildApiUrl = (path: string) => new URL(`${API_BASE}${path}`, window.location.origin);
const buildOnbidUrl = (path: string, fallback = false) =>
  new URL(`${fallback ? ONBID_BASE : API_BASE}${path}`, window.location.origin);
const toLandLdCode = (value?: string) => {
  const raw = (value ?? '').replace(/[^\d]/g, '');
  if (raw.length >= 10) {
    return raw.slice(0, 10);
  }
  if (raw.length === 5) {
    return `${raw}00000`;
  }
  if (raw.length > 0) {
    return raw.padEnd(10, '0');
  }
  return '2823700000';
};

// 429는 재시도 대상이 아니다 — data.go.kr의 429는 '일일 요청제한 초과'라
// 다시 걸수록 한도만 더 깎인다. 끊김(502/503/504/408)만 다시 걸어 본다.
const RETRYABLE_STATUS = new Set([502, 503, 504, 408]);

/** 일일 한도를 다 쓰면 자정까지 아무리 불러도 429다 — 한 번 겪으면 그날은 더 안 부른다 */
export const QUOTA_EXCEEDED_MSG = '국토부 API 일일 요청 한도를 다 썼습니다 — 자정이 지나면 다시 됩니다.';
// 한도는 API마다 따로다 — 건축물대장(세대수)을 많이 불러 막혀도 실거래 조회까지 막으면 안 된다
type QuotaFamily = 'trade' | 'bld' | 'kapt';
const quotaBlockedAt: Record<QuotaFamily, number> = { trade: 0, bld: 0, kapt: 0 };
const familyOf = (url: URL): QuotaFamily => (/BldRgst|ArchPms/i.test(url.pathname) ? 'bld' : /AptListService|AptBasisInfo/i.test(url.pathname) ? 'kapt' : 'trade');
const quotaResetAt = (at: number) => {
  const d = new Date(at);
  d.setHours(24, 0, 0, 0); // 다음 자정
  return d.getTime();
};
export const isQuotaBlocked = (family: QuotaFamily = 'trade') => {
  const at = quotaBlockedAt[family];
  if (!at) return false;
  if (Date.now() >= quotaResetAt(at)) {
    quotaBlockedAt[family] = 0;
    return false;
  }
  return true;
};
const markQuotaBlocked = (family: QuotaFamily) => { quotaBlockedAt[family] = Date.now(); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// data.go.kr이 응답을 안 주고 매달리는 날이 있다. 그러면 프록시가 522를 뱉기 전까지
// fetch가 영영 끝나지 않아 화면이 '조회 중…'에 멈춘다 — 직접 끊는다.
const REQUEST_TIMEOUT_MS = 15000;
const fetchWithTimeout = async (url: string, init: RequestInit = {}, ms = REQUEST_TIMEOUT_MS) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
};
/** 끊긴 것·못 붙은 것은 다시 걸어 볼 값어치가 있다 */
const isRetryableError = (err: unknown) =>
  err instanceof TypeError || (err instanceof DOMException && err.name === 'AbortError');

const requestJson = async (url: URL) => {
  // 한도를 넘긴 날은 더 부르지 않는다 — 괜히 수십 번 더 던져 봐야 전부 429다
  const family = familyOf(url);
  if (isQuotaBlocked(family)) throw new Error(QUOTA_EXCEEDED_MSG);
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetchWithTimeout(url.toString(), {
        headers: { Accept: 'application/json, text/plain, */*' },
      });
      if (!response.ok) {
        if (response.status === 429) {
          // 429 는 '1초에 너무 많이'(잠깐)일 때도 온다 — 쉬었다가 두 번 더 해 보고, 그래도 막히면 그때 하루 한도로 본다
          if (attempt < 2) { await sleep(1500 * (attempt + 1)); continue; }
          markQuotaBlocked(family);
          throw new Error(QUOTA_EXCEEDED_MSG);
        }
        if (RETRYABLE_STATUS.has(response.status) && attempt < 2) {
          await sleep(400 * (attempt + 1));
          continue;
        }
        throw new Error(`API 요청 실패: ${response.status}`);
      }
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('application/json')) {
        return await response.json();
      }
      const text = await response.text();
      try {
        return JSON.parse(text);
      } catch {
        throw new Error(`JSON 변환 실패: ${text.slice(0, 120)}`);
      }
    } catch (err) {
      lastErr = err;
      // Network failures (no response) and timeouts — retry
      if (isRetryableError(err) && attempt < 2) {
        await sleep(400 * (attempt + 1));
        continue;
      }
      // Re-throw on the last attempt or non-retryable errors
      throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('API 요청 실패');
};

/** 공공데이터 API 하나를 부른다 — 키 · 중계 · 한도 · 재시도는 위와 같게(K-apt 단지 목록 · 기본정보, 2026-11-15) */
export const requestDataApi = async (path: string, params: Record<string, string | number>) => {
  const url = buildApiUrl(path);
  setServiceKey(url);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, String(v)));
  url.searchParams.set('_type', 'json');
  return requestJson(url);
};

const asArray = (value: unknown): Record<string, unknown>[] => {
  if (Array.isArray(value)) {
    return value as Record<string, unknown>[];
  }
  if (value && typeof value === 'object') {
    return [value as Record<string, unknown>];
  }
  return [];
};

const pickRegionName = (row: Record<string, unknown>, fallback = '기타') => {
  const candidates = [
    row.umdNm,
    row.umdNm1,
    row.umdNm2,
    row.aptNm,
    row.offiNm,
    row.mhouseNm,
    row.sggNm,
    row.estateAgentSggNm,
    row.법정동,
    row.법정동명,
    row.지역명,
    row.시군구,
    row.아파트,
    row.건물명,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return fallback;
};

const parseOnbidXmlItems = (xmlText: string) => {
  try {
    const xml = new DOMParser().parseFromString(xmlText, 'text/xml');
    const itemNodes = Array.from(xml.getElementsByTagName('item'));
    return itemNodes.map((node) => {
      const row: Record<string, unknown> = {};
      Array.from(node.children).forEach((child) => {
        row[child.tagName] = child.textContent?.trim() ?? '';
      });
      return row;
    });
  } catch {
    return [] as Record<string, unknown>[];
  }
};

const fetchOnbidRows = async (keyword: string, path: string, fallback = false) => {
  const url = buildOnbidUrl(path, fallback);
  setServiceKey(url);
  url.searchParams.set('numOfRows', '20');
  url.searchParams.set('pageNo', '1');
  url.searchParams.set('resultType', 'json');
  url.searchParams.set('_type', 'json');
  url.searchParams.set('itmsNm', keyword);
  url.searchParams.set('cltrNm', keyword);
  url.searchParams.set('keyword', keyword);

  const response = await fetchWithTimeout(url.toString(), {
    headers: {
      Accept: 'application/json, text/xml, application/xml, text/plain, */*',
    },
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`API 요청 실패: ${response.status} (${text.slice(0, 120)})`);
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const json = JSON.parse(text) as Record<string, unknown>;
    return asArray((json as { response?: { body?: { items?: { item?: unknown } } } }).response?.body?.items?.item);
  }
  if (text.trim().startsWith('{')) {
    try {
      const json = JSON.parse(text) as Record<string, unknown>;
      return asArray((json as { response?: { body?: { items?: { item?: unknown } } } }).response?.body?.items?.item);
    } catch {
      return [];
    }
  }
  return parseOnbidXmlItems(text);
};

const fetchOnbidAuctions = async (keyword: string): Promise<ApiResult> => {
  let rows: Record<string, unknown>[] = [];
  try {
    rows = await fetchOnbidRows(keyword, ONBID_API_PATH, false);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes('404')) {
      throw error;
    }
    rows = await fetchOnbidRows(keyword, ONBID_FALLBACK_PATH, true);
  }
  return {
    source: '온비드/유사 공공자산 API',
    items: rows.map((row, index) => mapOnbidItemToAuction(row, index)),
  };
};

const fetchMolitTrades = async (params: AuctionSearchParams): Promise<ApiResult> => {
  return fetchMolitTradeByPath(params, APT_TRADE_API_PATH, '국토교통부 실거래가');
};

const fetchMolitTradeByPath = async (
  params: AuctionSearchParams,
  path: string,
  source: string,
): Promise<ApiResult> => {
  const lawdCode = params.lawdCode ?? '28237';
  const dealYmd = params.dealYmd ?? new Date().toISOString().slice(0, 7).replace('-', '');
  const url = buildApiUrl(path);
  setServiceKey(url);
  url.searchParams.set('LAWD_CD', lawdCode);
  url.searchParams.set('DEAL_YMD', dealYmd);
  url.searchParams.set('numOfRows', '20');
  url.searchParams.set('pageNo', '1');
  url.searchParams.set('_type', 'json');

  const json = await requestJson(url);
  const rows = asArray(json?.response?.body?.items?.item);
  return {
    source,
    items: rows.map((row, index) => mapMolitTradeToAuction(row, index, params.keyword)),
  };
};

const fetchTradeVolumeByPath = async (
  params: AuctionSearchParams & { dateFrom?: string; dateTo?: string },
  path: string,
  source: string,
): Promise<{
  source: string;
  counts: Map<string, number>;
  prices: Map<string, { sum: number; n: number }>;
  units: Map<string, { sum: number; n: number }>;
  directs: Map<string, number>;
  cancels: Map<string, number>;
  years: Map<string, Record<string, number>>;
  pys: Map<string, Record<string, number>>;
  uhs: Map<string, Record<string, number>>;
  phs: Map<string, Record<string, number>>;
  itemCount: number;
}> => {
  const lawdCode = params.lawdCode ?? '28237';
  const dealYmd = params.dealYmd ?? new Date().toISOString().slice(0, 7).replace('-', '');
  // 지역분석과 같은 달별 자료(모든 쪽을 다 받고 서버에 저장해 둔 것)를 쓴다 — 직거래 · 계약해제 칸까지 그대로 있어 셈이 같다
  const month = await fetchMonthWithRetry(path, lawdCode, dealYmd);
  if (month.error && month.rows.length === 0) throw new Error(month.error);
  const rows = month.rows;
  const counts = new Map<string, number>();
  // 총 거래건수 = 정상 + 직거래, 계약해제는 없던 거래라 뺀다(지역분석과 같은 셈). 평균가 · 단가는 정상거래만
  const directs = new Map<string, number>();
  const cancels = new Map<string, number>();
  // 거래금액(만원)도 같이 모은다 — 동네마다 평균 매매가를 내려면 합계와 건수가 필요하다
  const prices = new Map<string, { sum: number; n: number }>();
  // 평당 단가도 — 거래마다 금액 ÷ 평(전용면적 ÷ 3.305785)을 모아 평균을 낸다
  const units = new Map<string, { sum: number; n: number }>();
  // 연식 · 평형 분포 — 동마다 가운데 값을 낸다(해제 뺀 거래 전부)
  const years = new Map<string, Record<string, number>>();
  const pys = new Map<string, Record<string, number>>();
  // 평단가 · 금액 분포(만원) — 동 카드 중간값(정상거래만, 평균과 같은 거래)
  const uhs = new Map<string, Record<string, number>>();
  const phs = new Map<string, Record<string, number>>();
  const bump = (m: Map<string, Record<string, number>>, region: string, v: number) => { const h = m.get(region) ?? {}; h[v] = (h[v] ?? 0) + 1; m.set(region, h); };
  const from = params.dateFrom ? new Date(`${params.dateFrom}T00:00:00`) : null;
  const to = params.dateTo ? new Date(`${params.dateTo}T23:59:59`) : null;
  rows.forEach((row) => {
    if (from || to) {
      const d = rowDealDate(row);
      if (d && ((from && d < from) || (to && d > to))) return;
    }
    const region = pickRegionName(row, params.keyword || '기타');
    const cancelled = String(row.cdealType ?? '').trim().toUpperCase() === 'O'
      || String(row.cdealDay ?? '').replace(/[^\d]/g, '').length >= 6;
    if (cancelled) { cancels.set(region, (cancels.get(region) ?? 0) + 1); return; }
    counts.set(region, (counts.get(region) ?? 0) + 1);
    const by = Number(String(row.buildYear ?? row['건축년도'] ?? '').replace(/[^\d]/g, ''));
    if (by > 1800) { const h = years.get(region) ?? {}; h[by] = (h[by] ?? 0) + 1; years.set(region, h); }
    const ar = Number(String(row.excluUseAr ?? row['전용면적'] ?? '').replace(/[^\d.]/g, ''));
    if (ar > 0) { const py = Math.round(ar / 3.305785); const h = pys.get(region) ?? {}; h[py] = (h[py] ?? 0) + 1; pys.set(region, h); }
    const direct = String(row.dealingGbn ?? row['거래유형'] ?? '').includes('직거래');
    if (direct) { directs.set(region, (directs.get(region) ?? 0) + 1); return; }
    // 전월세 자료에는 거래금액이 없다 — 보증금(만원)을 그 자리에 쓴다
    const manWon = Number(String(row.dealAmount ?? row['거래금액'] ?? row.deposit ?? row['보증금액'] ?? '').replace(/[^\d]/g, ''));
    if (manWon > 0) {
      const cur = prices.get(region) ?? { sum: 0, n: 0 };
      cur.sum += manWon * 10000;
      cur.n += 1;
      prices.set(region, cur);
      bump(phs, region, manWon);
      const areaM2 = Number(String(row.excluUseAr ?? row['전용면적'] ?? '').replace(/[^\d.]/g, ''));
      if (areaM2 > 0) {
        const u = units.get(region) ?? { sum: 0, n: 0 };
        u.sum += (manWon * 10000) / (areaM2 / 3.305785);
        u.n += 1;
        units.set(region, u);
        bump(uhs, region, Math.round(manWon / (areaM2 / 3.305785)));
      }
    }
  });

  return {
    source,
    counts,
    prices,
    units,
    directs,
    cancels,
    years,
    pys,
    uhs,
    phs,
    itemCount: rows.length,
  };
};

const fetchMolitRentByPath = async (
  params: AuctionSearchParams,
  path: string,
  source: string,
): Promise<ApiResult> => {
  const lawdCode = params.lawdCode ?? '28237';
  const dealYmd = params.dealYmd ?? new Date().toISOString().slice(0, 7).replace('-', '');
  const url = buildApiUrl(path);
  setServiceKey(url);
  url.searchParams.set('LAWD_CD', lawdCode);
  url.searchParams.set('DEAL_YMD', dealYmd);
  url.searchParams.set('numOfRows', '20');
  url.searchParams.set('pageNo', '1');
  url.searchParams.set('_type', 'json');

  const json = await requestJson(url);
  const rows = asArray(json?.response?.body?.items?.item);
  return {
    source,
    items: rows.map((row, index) => mapMolitRentToAuction(row, index, params.keyword, source)),
  };
};

const fetchStandardLandPrice = async (params: AuctionSearchParams): Promise<ApiResult> => {
  const ldCode = toLandLdCode(params.lawdCode);
  const currentYear = new Date().getFullYear();
  const candidateYears = [currentYear, currentYear - 1, currentYear - 2];
  let lastError: unknown;

  for (const year of candidateYears) {
    try {
      const url = buildApiUrl(LAND_PRICE_API_PATH);
      setServiceKey(url);
      url.searchParams.set('ldCode', ldCode);
      url.searchParams.set('stdrYear', String(year));
      url.searchParams.set('numOfRows', '20');
      url.searchParams.set('pageNo', '1');
      url.searchParams.set('_type', 'json');

      const json = await requestJson(url);
      const rows = asArray(json?.response?.body?.items?.item ?? json?.response?.result?.featureCollection?.features);
      return {
        source: '국토교통부 표준지공시지가',
        items: rows.map((row, index) => mapStandardLandPriceToAuction(row, index, params.keyword)),
      };
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes('500')) {
        throw error;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('표준지공시지가 API 호출 실패');
};

export const searchAuctionsFromPublicData = async (
  params: AuctionSearchParams,
): Promise<PublicDataSearchResult> => {
  if (!ENABLE_LIVE_API || !HAS_DATA_KEY) {
    return {
      items: [],
      sources: [],
      warning: 'API 키가 없거나 실 API 사용이 비활성화되어 샘플 데이터로 동작합니다.',
      errors: [],
      sourceStatuses: [],
    };
  }

  const tasks: Array<{ source: string; run: () => Promise<ApiResult> }> = [];
  if (params.onbidOnly) {
    tasks.push({
      source: '온비드/유사 공공자산 API',
      run: () => fetchOnbidAuctions(params.keyword),
    });
  }
  if (!params.onbidOnly && ENABLE_MOLIT_API) {
    tasks.push({ source: '국토교통부 실거래가', run: () => fetchMolitTrades(params) });
  }
  if (!params.onbidOnly && ENABLE_MOLIT_RENT_API) {
    tasks.push({ source: '국토교통부 아파트 전월세', run: () => fetchMolitRentByPath(params, APT_RENT_API_PATH, '국토교통부 아파트 전월세') });
  }
  if (!params.onbidOnly && ENABLE_OFFICETEL_TRADE_API) {
    tasks.push({
      source: '국토교통부 오피스텔 매매',
      run: () => fetchMolitTradeByPath(params, OFFICETEL_TRADE_API_PATH, '국토교통부 오피스텔 매매'),
    });
  }
  if (!params.onbidOnly && ENABLE_OFFICETEL_RENT_API) {
    tasks.push({
      source: '국토교통부 오피스텔 전월세',
      run: () => fetchMolitRentByPath(params, OFFICETEL_RENT_API_PATH, '국토교통부 오피스텔 전월세'),
    });
  }
  if (!params.onbidOnly && ENABLE_VILLA_TRADE_API) {
    tasks.push({
      source: '국토교통부 연립다세대 매매',
      run: () => fetchMolitTradeByPath(params, VILLA_TRADE_API_PATH, '국토교통부 연립다세대 매매'),
    });
  }
  if (!params.onbidOnly && ENABLE_VILLA_RENT_API) {
    tasks.push({
      source: '국토교통부 연립다세대 전월세',
      run: () => fetchMolitRentByPath(params, VILLA_RENT_API_PATH, '국토교통부 연립다세대 전월세'),
    });
  }
  if (!params.onbidOnly && ENABLE_SINGLE_TRADE_API) {
    tasks.push({
      source: '국토교통부 단독다가구 매매',
      run: () => fetchMolitTradeByPath(params, SINGLE_TRADE_API_PATH, '국토교통부 단독다가구 매매'),
    });
  }
  if (!params.onbidOnly && ENABLE_SINGLE_RENT_API) {
    tasks.push({
      source: '국토교통부 단독다가구 전월세',
      run: () => fetchMolitRentByPath(params, SINGLE_RENT_API_PATH, '국토교통부 단독다가구 전월세'),
    });
  }
  if (!params.onbidOnly && ENABLE_COMMERCIAL_TRADE_API) {
    tasks.push({
      source: '국토교통부 상업업무용 매매',
      run: () => fetchMolitTradeByPath(params, COMMERCIAL_TRADE_API_PATH, '국토교통부 상업업무용 매매'),
    });
  }
  if (!params.onbidOnly && ENABLE_ONBID_API) {
    tasks.push({ source: '온비드/유사 공공자산 API', run: () => fetchOnbidAuctions(params.keyword) });
  }
  if (!params.onbidOnly && ENABLE_LAND_PRICE_API) {
    tasks.push({ source: '국토교통부 표준지공시지가', run: () => fetchStandardLandPrice(params) });
  }
  if (tasks.length === 0) {
    return {
      items: [],
      sources: [],
      warning: '활성화된 API 소스가 없습니다. .env에서 API 토글 설정을 확인하세요.',
      errors: [],
      sourceStatuses: [],
    };
  }

  const settled = await Promise.allSettled(tasks.map((task) => task.run()));
  const items: AuctionDetail[] = [];
  const sources: string[] = [];
  const errors: string[] = [];
  const sourceErrors: ApiSourceError[] = [];
  const sourceStatuses: ApiSourceStatus[] = [];

  settled.forEach((result, index) => {
    const sourceName = tasks[index]?.source ?? '알 수 없는 API';
    if (result.status === 'fulfilled') {
      items.push(...result.value.items);
      sources.push(result.value.source);
      sourceStatuses.push({
        source: result.value.source,
        status: 'success',
        itemCount: result.value.items.length,
      });
    } else {
      const reason = result.reason instanceof Error ? result.reason.message : '알 수 없는 API 오류';
      let mappedReason = reason;
      if (reason.includes('403')) {
        mappedReason = `${reason} (해당 데이터셋 활용신청/승인 필요)`;
      } else if (reason.toLowerCase().includes('fetch')) {
        mappedReason = `${reason} (네트워크/CORS 가능성. dev 서버 재시작 후 재시도)`;
      }
      errors.push(mappedReason);
      sourceErrors.push({
        source: sourceName,
        message: mappedReason,
      });
      sourceStatuses.push({
        source: sourceName,
        status: 'error',
        itemCount: 0,
        message: mappedReason,
      });
    }
  });

  return {
    items,
    sources,
    warning: errors.length > 0 ? `일부 API 호출 실패: ${errors.join(', ')}` : undefined,
    errors: sourceErrors,
    sourceStatuses,
  };
};

export type PropertyType = 'apt' | 'villa' | 'officetel' | 'all';

export interface TradeVolumeStatsParams extends AuctionSearchParams {
  propertyType?: PropertyType;
  dealYmdList?: string[];
  /** 매매(기본) / 전월세 — 전월세면 각 종류의 전월세 자료를 부르고 평균은 보증금으로 낸다 */
  dealKind?: 'sale' | 'rent';
  /** 계약일 범위(YYYY-MM-DD) — 주면 그 안의 거래만 센다(지역분석의 '조회일 기준 N개월'과 같은 기간) */
  dateFrom?: string;
  dateTo?: string;
}

/* 같은 조건으로 받은 거래 랭킹은 30분 동안 다시 받지 않는다 — 웹은 시장분석 탭을 오갈 때마다 화면을 새로 붙여
   이미 받은 자료를 매번 다시 불러 기다리게 했다(2026-11-03). 같은 조건 요청이 겹치면 하나만 보낸다.
   오류 · 경고가 섞인 결과는 남기지 않는다(다시 들어오면 새로 받아 본다) */
const TRADE_STATS_TTL = 30 * 60 * 1000;
const tradeStatsMemo = new Map<string, { at: number; p: Promise<TradeVolumeStatsResult> }>();
export const fetchTradeVolumeStats = (params: TradeVolumeStatsParams): Promise<TradeVolumeStatsResult> => {
  const key = JSON.stringify(params);
  const hit = tradeStatsMemo.get(key);
  if (hit && Date.now() - hit.at < TRADE_STATS_TTL) return hit.p;
  const p = fetchTradeVolumeStatsLive(params);
  tradeStatsMemo.set(key, { at: Date.now(), p });
  p.then((r) => { if (r.warning || (r.errors && r.errors.length)) tradeStatsMemo.delete(key); }, () => tradeStatsMemo.delete(key));
  return p;
};

const fetchTradeVolumeStatsLive = async (params: TradeVolumeStatsParams): Promise<TradeVolumeStatsResult> => {
  if (!ENABLE_LIVE_API || !HAS_DATA_KEY) {
    return {
      rows: [],
      totalCount: 0,
      sources: [],
      warning: 'API 키가 없거나 실 API 사용이 비활성화되어 통계를 불러올 수 없습니다.',
      errors: [],
      sourceStatuses: [],
    };
  }

  const propertyType = params.propertyType ?? 'all';
  const includeApt = propertyType === 'all' || propertyType === 'apt';
  const includeVilla = propertyType === 'all' || propertyType === 'villa';
  const includeOfficetel = propertyType === 'all' || propertyType === 'officetel';

  const months = params.dealYmdList && params.dealYmdList.length > 0
    ? params.dealYmdList
    : [params.dealYmd ?? new Date().toISOString().slice(0, 7).replace('-', '')];

  type Task = {
    source: string;
    run: () => Promise<{
      source: string;
      counts: Map<string, number>;
      prices: Map<string, { sum: number; n: number }>;
      units: Map<string, { sum: number; n: number }>;
      directs: Map<string, number>;
      cancels: Map<string, number>;
      years: Map<string, Record<string, number>>;
      pys: Map<string, Record<string, number>>;
      uhs?: Map<string, Record<string, number>>;
      phs?: Map<string, Record<string, number>>;
      itemCount: number;
    }>;
  };
  const tasks: Task[] = [];

  // 사용자가 특정 거래유형을 명시적으로 고른 경우 env 토글을 우회.
  // 'all' 모드일 때만 활성화 토글을 존중해 기본 아파트만 집계.
  const explicit = propertyType !== 'all';
  const rent = params.dealKind === 'rent';
  const word = rent ? '전월세' : '매매';
  months.forEach((dealYmd) => {
    const monthSuffix = months.length > 1 ? ` ${dealYmd}` : '';
    const subParams: AuctionSearchParams = { ...params, dealYmd };
    if (includeApt && (explicit || ENABLE_MOLIT_API)) {
      tasks.push({
        source: `아파트 ${word}${monthSuffix}`,
        run: () => fetchTradeVolumeByPath(subParams, rent ? APT_RENT_API_PATH : APT_TRADE_API_PATH, `아파트 ${word}${monthSuffix}`),
      });
    }
    if (includeOfficetel && (explicit || ENABLE_OFFICETEL_TRADE_API)) {
      tasks.push({
        source: `오피스텔 ${word}${monthSuffix}`,
        run: () => fetchTradeVolumeByPath(subParams, rent ? OFFICETEL_RENT_API_PATH : OFFICETEL_TRADE_API_PATH, `오피스텔 ${word}${monthSuffix}`),
      });
    }
    if (includeVilla && (explicit || ENABLE_VILLA_TRADE_API)) {
      tasks.push({
        source: `연립다세대 ${word}${monthSuffix}`,
        run: () => fetchTradeVolumeByPath(subParams, rent ? VILLA_RENT_API_PATH : VILLA_TRADE_API_PATH, `연립다세대 ${word}${monthSuffix}`),
      });
    }
  });

  if (tasks.length === 0) {
    return {
      rows: [],
      totalCount: 0,
      sources: [],
      warning: '선택한 거래유형 API가 비활성화되어 있습니다. .env 설정을 확인하세요.',
      errors: [],
      sourceStatuses: [],
    };
  }

  const settled = await Promise.allSettled(tasks.map((task) => task.run()));
  const merged = new Map<string, TradeVolumeStat>();
  const errors: ApiSourceError[] = [];
  const sourceStatuses: ApiSourceStatus[] = [];
  const sources: string[] = [];
  let totalCount = 0;

  settled.forEach((result, index) => {
    const { source } = tasks[index];
    if (result.status === 'fulfilled') {
      sources.push(source);
      totalCount += result.value.itemCount;
      sourceStatuses.push({
        source,
        status: 'success',
        itemCount: result.value.itemCount,
      });
      // 해제만 있던 동도 해제 건수는 남긴다 — 거래건수 0 인 동은 아래에서 뺀다
      const regions = new Set([...result.value.counts.keys(), ...result.value.cancels.keys()]);
      regions.forEach((region) => {
        const count = result.value.counts.get(region) ?? 0;
        const money = result.value.prices.get(region) ?? { sum: 0, n: 0 };
        const unit = result.value.units.get(region) ?? { sum: 0, n: 0 };
        const direct = result.value.directs.get(region) ?? 0;
        const cancel = result.value.cancels.get(region) ?? 0;
        const yh = result.value.years.get(region);
        const ph = result.value.pys.get(region);
        const uh = result.value.uhs?.get(region);
        const mh = result.value.phs?.get(region);
        const current = merged.get(region);
        if (current) {
          current.count += count;
          current.priceSum += money.sum;
          current.priceCount += money.n;
          current.unitSum = (current.unitSum ?? 0) + unit.sum;
          current.unitCount = (current.unitCount ?? 0) + unit.n;
          current.directCount = (current.directCount ?? 0) + direct;
          current.cancelCount = (current.cancelCount ?? 0) + cancel;
          current.yearHist = histAdd(current.yearHist, yh);
          current.pyHist = histAdd(current.pyHist, ph);
          current.unitHist = histAdd(current.unitHist, uh);
          current.priceHist = histAdd(current.priceHist, mh);
          if (!current.sources.includes(source)) {
            current.sources.push(source);
          }
          return;
        }
        merged.set(region, {
          region,
          count,
          sources: [source],
          priceSum: money.sum,
          priceCount: money.n,
          unitSum: unit.sum,
          unitCount: unit.n,
          directCount: direct,
          cancelCount: cancel,
          yearHist: histAdd(undefined, yh),
          pyHist: histAdd(undefined, ph),
          unitHist: histAdd(undefined, uh),
          priceHist: histAdd(undefined, mh),
        });
      });
      return;
    }

    const message = result.reason instanceof Error ? result.reason.message : String(result.reason);
    errors.push({ source, message });
    sourceStatuses.push({
      source,
      status: 'error',
      itemCount: 0,
      message,
    });
  });

  return {
    rows: [...merged.values()].filter((r) => r.count > 0).sort((a, b) => b.count - a.count || a.region.localeCompare(b.region, 'ko')),
    totalCount,
    sources,
    warning: sources.length === 0 ? '거래건수 통계를 불러오지 못했습니다.' : undefined,
    errors,
    sourceStatuses,
  };
};

// 주변 실거래가 평균 조회
export interface RealTradeAverageParams {
  lawdCd5: string;
  dong: string;
  areaM2?: number;
  propertyType: 'apt' | 'villa' | 'officetel' | 'all';
  months?: number;
}

export interface RealTradeMatchRow {
  contractDate: string;
  price: number;
  areaM2: number;
  floor: string;
  umdNm: string;
  propertyTypeLabel: string;
  apartmentName?: string;
  buildYear?: number;
  /** 도로명 주소 (도로명 + 본번-부번) */
  roadName?: string;
  /** 지번 (도로명이 없는 자료 대비) */
  jibun?: string;
  /** 아파트 동(국토부 aptDong — 등기를 마친 거래 위주로 붙는다). 호수는 공개되지 않는다 */
  dong?: string;
  /** 거래유형 — '중개거래' / '직거래' */
  dealType?: string;
  /** 주택유형 — 국토부 houseType ('다세대' / '연립' / '연립다세대') */
  houseType?: string;
  /** 계약해제 — 없던 거래다. 시세로 쓰면 안 된다 */
  /** 등기일자(국토부, 2023~ · 'YY.MM.DD') — 호 짝짓기(2026-11-14) */
  rgstDate?: string;
  cancelled?: boolean;
}

export interface RealTradeAverageResult {
  average: number;
  sampleCount: number;
  fallbackUsed: boolean;
  periodFrom: string;
  periodTo: string;
  error?: string;
  matchedRows?: RealTradeMatchRow[];
  dongLabel?: string;
  /** 그 동에서 제외한 직거래 건수 */
  directCount?: number;
  /** 제외한 직거래 목록 — 화면에서 따로 펼쳐 볼 수 있게 같이 넘긴다 */
  directRows?: RealTradeMatchRow[];
  /** 그 동에서 제외한 계약해제 건수 */
  cancelledCount?: number;
  /** 계약해제된 거래 — 직거래와 같은 방식으로 따로 보여 준다 */
  cancelledRows?: RealTradeMatchRow[];
}

const pathsForPropertyType = (type: RealTradeAverageParams['propertyType']): string[] => {
  if (type === 'villa') return [VILLA_TRADE_API_PATH];
  if (type === 'officetel') return [OFFICETEL_TRADE_API_PATH];
  if (type === 'apt') return [APT_TRADE_API_PATH];
  return [APT_TRADE_API_PATH, VILLA_TRADE_API_PATH, OFFICETEL_TRADE_API_PATH];
};

/** '오늘부터 N개월 전' 의 그 날 — 12개월이면 작년 오늘의 다음 날부터 센다 */
const windowStart = (months: number): Date => {
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  d.setDate(d.getDate() + 1);
  d.setHours(0, 0, 0, 0);
  return d;
};
/** 그 창을 덮는 달 목록 (최신 → 오래된 순).
 *  이번 달부터 N칸만 세면 안 된다 — 오늘이 8일이면 그 달은 8일치뿐이라
 *  창의 시작 달이 통째로 빠진다. 12개월이 11개월 8일이 되던 까닭이다. */
const recentDealYmds = (months: number): string[] => {
  const start = windowStart(months);
  const now = new Date();
  const result: string[] = [];
  const d = new Date(now.getFullYear(), now.getMonth(), 1);
  const last = new Date(start.getFullYear(), start.getMonth(), 1);
  while (d >= last) {
    result.push(`${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`);
    d.setMonth(d.getMonth() - 1);
  }
  return result;
};
/** 그 줄의 계약일 — 없으면 null */
const rowDealDate = (row: Record<string, unknown>): Date | null => {
  const y = Number(String(row.dealYear ?? row['년'] ?? '').replace(/\D/g, ''));
  const m = Number(String(row.dealMonth ?? row['월'] ?? '').replace(/\D/g, ''));
  const dd = Number(String(row.dealDay ?? row['일'] ?? '').replace(/\D/g, ''));
  if (!y || !m || !dd) return null;
  return new Date(y, m - 1, dd);
};

const normalizeDongName = (name: string) => name.replace(/\s+/g, '').trim();

const propertyTypeLabel = (path: string): string => {
  if (path === VILLA_TRADE_API_PATH) return '연립다세대';
  if (path === OFFICETEL_TRADE_API_PATH) return '오피스텔';
  if (path === APT_TRADE_API_PATH) return '아파트';
  return path;
};

interface MonthFetchResult {
  rows: Record<string, unknown>[];
  error?: string;
  typeLabel: string;
  /** 정상 응답(resultCode 000)을 받아 저장한 달 — 0건이어도 믿는다(2026-11-10). 없으면 예전에 저장한 것이라 0건은 다시 받는다 */
  checked?: number;
}

const fetchRealTradeRowsForMonth = async (
  path: string,
  lawdCd5: string,
  dealYmd: string,
): Promise<MonthFetchResult> => {
  const typeLabel = propertyTypeLabel(path);
  const PAGE_SIZE = 1000;
  const MAX_PAGES = 10; // 한 달 1만 건이면 충분하다 — 무한 루프 방지
  const buildPageUrl = (pageNo: number) => {
    const url = buildApiUrl(path);
    setServiceKey(url);
    url.searchParams.set('LAWD_CD', lawdCd5);
    url.searchParams.set('DEAL_YMD', dealYmd);
    url.searchParams.set('numOfRows', String(PAGE_SIZE));
    url.searchParams.set('pageNo', String(pageNo));
    url.searchParams.set('_type', 'json');
    return url;
  };
  try {
    // 한 페이지(기존 500건)만 받으면 거래가 많은 시군구에서 조용히 잘린다.
    // totalCount를 보고 남은 페이지까지 모두 받는다.
    const first = await requestJson(buildPageUrl(1));
    // 한도 초과 · 키 오류도 200 으로 올 때가 있다 — 그걸 '거래 0건'으로 받아 저장하면
    // 그 달이 한동안(지난 달은 1년) 빈 채로 굳는다. 오류로 던져 저장하지 않는다
    // 정상 응답 꼴(response.header)이 아니면 오류 — data.go.kr 이 'OpenAPI_ServiceResponse(HTTP 에러)' 꼴로 줄 때 결과 코드가 비어 '정상 0건'으로 저장됐다(2026-11-29 9 · 10 · 11월 0건)
    if (!first?.response?.header) throw new Error(`응답 오류 ${String(first?.OpenAPI_ServiceResponse?.cmmMsgHeader?.returnAuthMsg ?? first?.OpenAPI_ServiceResponse?.cmmMsgHeader?.errMsg ?? '')}`.trim());
    const code = String(first.response.header.resultCode ?? '000');
    if (!/^0+$/.test(code)) throw new Error(`${code} ${String(first?.response?.header?.resultMsg ?? '')}`.trim());
    const rawRows = asArray(first?.response?.body?.items?.item);
    const totalCount = Number(first?.response?.body?.totalCount ?? rawRows.length) || rawRows.length;
    const pages = Math.min(MAX_PAGES, Math.ceil(totalCount / PAGE_SIZE));
    if (pages > 1) {
      const rest = await Promise.all(
        Array.from({ length: pages - 1 }, (_, i) => requestJson(buildPageUrl(i + 2))),
      );
      rest.forEach((json) => rawRows.push(...asArray(json?.response?.body?.items?.item)));
    }
    const tagged = rawRows.map((r) => ({ ...r, __typeLabel: typeLabel }));
    return { rows: tagged, typeLabel };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    let hint = msg;
    if (/403/.test(msg)) {
      hint = `${typeLabel} 403 (data.go.kr 해당 데이터셋 활용신청/승인 필요)`;
    } else if (/401/.test(msg)) {
      hint = `${typeLabel} 401 (서비스키 확인)`;
    }
    return { rows: [], error: hint, typeLabel };
  }
};

/** 전월세 한 줄 — 매매와 달리 보증금·월세가 따로 있다 */
export interface RealRentRow {
  contractDate: string;
  kind: '전세' | '월세';
  deposit: number;        // 만원
  monthlyRent: number;    // 만원
  areaM2: number;
  floor: string;
  umdNm: string;
  apartmentName?: string;
  buildYear?: number;
  jibun?: string;
}

const rentPathForType = (type: RealTradeAverageParams['propertyType']) => {
  if (type === 'officetel') return OFFICETEL_RENT_API_PATH;
  if (type === 'apt') return APT_RENT_API_PATH;
  return VILLA_RENT_API_PATH;
};

/** 그 시군구의 전월세를 최근 N개월치 받아 온다 (단지 추리기는 호출한 쪽에서) */
export const fetchRealRentRows = async (params: {
  lawdCd5: string;
  propertyType: RealTradeAverageParams['propertyType'];
  months: number;
}): Promise<RealRentRow[]> => {
  const path = rentPathForType(params.propertyType);
  const dealYmds = recentDealYmds(Math.max(1, params.months));
  const settled = await Promise.allSettled(
    dealYmds.map((ymd) => fetchRealTradeRowsForMonth(path, params.lawdCd5, ymd)),
  );
  const rows: Record<string, unknown>[] = [];
  settled.forEach((r) => { if (r.status === 'fulfilled') rows.push(...r.value.rows); });
  const num = (raw: unknown) => Number(String(raw ?? '').replace(/[^\d.]/g, '')) || 0;
  return rows.map((row) => {
    const year = String(row.dealYear ?? '').padStart(4, '0');
    const month = String(row.dealMonth ?? '').padStart(2, '0');
    const day = String(row.dealDay ?? '').padStart(2, '0');
    const monthlyRent = num(row.monthlyRent);
    const buildYearRaw = num(row.buildYear);
    return {
      contractDate: year && month && day ? `${year}.${month}.${day}` : '',
      kind: monthlyRent > 0 ? '월세' : '전세',
      deposit: num(row.deposit),
      monthlyRent,
      areaM2: num(row.excluUseAr),
      floor: String(row.floor ?? '').trim(),
      umdNm: String(row.umdNm ?? '').trim(),
      apartmentName: String(row.mhouseNm ?? row.aptNm ?? row.offiNm ?? '').trim() || undefined,
      buildYear: buildYearRaw > 1800 ? buildYearRaw : undefined,
      jibun: String(row.jibun ?? '').trim() || undefined,
    } as RealRentRow;
  }).filter((r) => r.contractDate);
};

/** 주어진 연·월부터 이번 달까지의 YYYYMM 목록 */
const monthsFrom = (fromYear: number, fromMonth: number): string[] => {
  const out: string[] = [];
  const now = new Date();
  const end = now.getFullYear() * 12 + now.getMonth();
  for (let t = fromYear * 12 + (fromMonth - 1); t <= end; t += 1) {
    out.push(`${Math.floor(t / 12)}${String((t % 12) + 1).padStart(2, '0')}`);
  }
  return out;
};

/** 오늘로부터 n년 전 날짜 — 'YYYY.MM.DD' (계약일과 같은 꼴이라 문자열끼리 비교하면 된다) */
const yearsAgoDate = (years: number) => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - years);
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p2(d.getMonth() + 1)}.${p2(d.getDate())}`;
};

const napMs = (ms: number) => new Promise((r) => { setTimeout(r, ms); });

/** 막히거나 끊겨서 빈손으로 오면 조용히 넘기지 않고 다시 부른다.
 *  (한 달이라도 빠지면 그 달 거래가 통째로 사라져, 볼 때마다 건수가 달라진다) */
/** 한 달치를 얼마나 오래 두고 쓸 것인가.
 *  지난 달 거래는 더 바뀌지 않는다. 다만 신고 기한(30일)과 계약해제 때문에
 *  최근 석 달은 뒤늦게 채워지므로 그 구간만 날마다 다시 받는다. */
const monthCacheTtl = (dealYmd: string) => {
  const now = new Date();
  const year = Number(dealYmd.slice(0, 4));
  const month = Number(dealYmd.slice(4, 6));
  if (!(year > 1900) || !(month >= 1 && month <= 12)) return 24 * 60 * 60 * 1000;
  const age = (now.getFullYear() * 12 + now.getMonth()) - (year * 12 + (month - 1));
  // 최근 석 달은 새벽 적재(jobs/trade-nightly, 매일 01:17)가 DB 의 달 문서를 날마다 새로 받는다 — 앱은 36시간 넘게 묵었을 때만(적재가 하루 빠졌을 때) 다시 받는다.
  // 예전엔 하루로 두어 그날 처음 연 사람이 새벽에 받은 달을 또 받았다(2026-11-10)
  return age <= 2 ? 36 * 60 * 60 * 1000 : 365 * 24 * 60 * 60 * 1000;
};

/** 한 달치 실거래 — 지역·종류·달이 같으면 누가 묻든 결과가 같다.
 *  그래서 물건이 아니라 '달' 단위로 모아 두고 다 같이 읽는다.
 *  (제대로 받은 달만 적어 둔다 — 실패한 달이 굳어 버리면 영영 비어 보인다) */
/** 키가 등록되지 않은 API(403 — 아파트 전월세, 2026-11-10) — 그날은 이 브라우저에서 다시 부르지 않는다.
 *  예전엔 달마다 두 번씩 다시 불러 13달 × 2 = 26번을 헛되이 기다렸다 */
const DENIED_KEY = 'mt.api.denied';
const todayKey = () => new Date().toISOString().slice(0, 10);
const deniedPaths = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(DENIED_KEY) ?? '{}') as { day?: string; paths?: string[] }; return v.day === todayKey() ? v.paths ?? [] : []; } catch { return []; }
};
const markDenied = (path: string) => {
  try { const paths = deniedPaths(); if (!paths.includes(path)) localStorage.setItem(DENIED_KEY, JSON.stringify({ day: todayKey(), paths: [...paths, path] })); } catch { /* 저장소를 못 써도 조회는 이어 간다 */ }
};

const fetchMonthWithRetry = async (
  path: string,
  lawdCd5: string,
  dealYmd: string,
  tries = 2,
): Promise<MonthFetchResult> => {
  const id = cacheKey(lawdCd5, path, dealYmd);
  // 기한이 지난 저장본도 한 번 읽어 둔다 — 국토부가 오류를 내면 그것을 쓰고, 거래가 있던 달을 0건으로 덮지 않는다(2026-11-29 사용자 'DB 에 남아 있었잖아')
  const entry = await readCacheEntry<MonthFetchResult>('cacheTradeMonth', id, Number.MAX_SAFE_INTEGER);
  const hit = entry && Date.now() - entry.savedAt <= monthCacheTtl(dealYmd) ? entry.value : null;
  const stale = entry && !entry.value.error && entry.value.rows.length > 0 ? entry.value : null;
  // 빈 달은 정상 응답으로 확인된 것(checked)만 믿는다 — 표 없이 예전에 저장된 0건은 오류 응답이 '0건'으로 굳은 것일 수 있어 다시 받는다.
  // 예전엔 0건이면 늘 다시 받아, 거래 없는 달이 많은 빌라 · 작은 구는 열 때마다 국토부를 불렀다(2026-11-10)
  // 최근 석 달의 '0건'은 믿지 않고 다시 묻는다 — 9 · 10 · 11월이 0건으로 저장돼 1년 거래가 315건 → 261건으로 줄어 보였다(2026-11-29). 지난 달들은 0건도 그대로 믿는다
  const recentMonth = monthCacheTtl(dealYmd) < 48 * 60 * 60 * 1000;
  if (hit && !hit.error && (hit.rows.length > 0 || (hit.checked && !recentMonth))) return hit;
  // 403 으로 막아 둔 API 는 국토부만 안 부른다 — DB 에 받아 둔 달(새벽 적재 · 다른 사람)은 위에서 먼저 쓴다.
  // 예전엔 이 검사가 DB 보다 앞이라, 그날 한 번 403 이 나면 DB 에 있는 전월세까지 하루 내내 0건이었다(2026-11-10 상록구 아파트 전월세)
  if (deniedPaths().includes(path)) return { rows: [], error: '403 (data.go.kr 해당 데이터셋 활용신청/승인 필요 — 오늘은 다시 부르지 않음)', typeLabel: '' };
  let last: MonthFetchResult = { rows: [], error: '미조회', typeLabel: '' };
  for (let i = 0; i < tries; i += 1) {
    if (isQuotaBlocked()) return { rows: [], error: QUOTA_EXCEEDED_MSG, typeLabel: '' };
    last = await fetchRealTradeRowsForMonth(path, lawdCd5, dealYmd);
    if (!last.error) {
      // 거래가 있던 달이 0건으로 왔으면 믿지 않는다 — 저장본을 그대로 쓰고 덮지 않는다
      if (last.rows.length === 0 && stale) return stale;
      last = { ...last, checked: 1 };   // 정상 응답 — 0건이어도 다음엔 믿는다
      void writeCache('cacheTradeMonth', id, last);
      return last;
    }
    // 403 — 키가 그 API 에 등록되지 않았다. 다시 불러도 같으니 바로 그만두고 그날은 부르지 않는다
    if (/403/.test(last.error)) { markDenied(path); return last; }
    await napMs(300 * (i + 1));
  }
  // 끝내 못 받았으면 기한이 지난 저장본이라도 쓴다(없으면 오류 그대로 — 화면이 '못 받은 달'로 알린다)
  return stale ?? last;
};

/** 한 번에 다 던지면 data.go.kr이 막는다 — 12개씩 끊어 보낸다 */
const inBatches = async <T>(jobs: Array<() => Promise<T>>, size = 5): Promise<T[]> => {
  const out: T[] = [];
  for (let i = 0; i < jobs.length; i += size) {
    if (isQuotaBlocked()) break; // 한도를 넘겼으면 남은 달은 더 던지지 않는다
    const chunk = await Promise.allSettled(jobs.slice(i, i + size).map((fn) => fn()));
    chunk.forEach((r) => { if (r.status === 'fulfilled') out.push(r.value); });
    if (i + size < jobs.length) await napMs(120); // 숨 고르기
  }
  return out;
};

export interface PlaceHistoryResult {
  trades: RealTradeMatchRow[];
  rents: RealRentRow[];
  /** 세 번 눌러도 못 받은 달 수 — 0이 아니면 결과가 모자란다는 뜻 */
  missedMonths: number;
  /** 매매 · 전월세 따로 — 전월세만 못 받아도 매매는 저장해 쓴다(2026-11-10) */
  tradeMissed?: number;
  rentMissed?: number;
}

/** 한 단지의 실거래 이력 — 매매와 전월세를 최근 n년치만 받아 온다 */
const BLD_TITLE_API_PATH =
  import.meta.env.VITE_BLD_TITLE_API_PATH ?? '/1613000/BldRgstHubService/getBrTitleInfo';

/** 그 법정동의 다세대·연립 세대수 합 — 건축물대장 표제부를 모두 훑어 더한다.
 *  주용도가 '공동주택'인 건물 중 아파트를 뺀 것이 다세대·연립(+도시형생활주택, 아파트형 도생은 아파트) — 나누는 셈은 dongUnitsOf */
/** 그 동의 건축물대장 표제부 — 같은 건물은 한 번만(대장 고유번호) */
const fetchDongTitleRows = async (bCode10: string): Promise<Record<string, unknown>[]> => {
  const sigunguCd = bCode10.slice(0, 5);
  const bjdongCd = bCode10.slice(5, 10);
  if (sigunguCd.length < 5 || bjdongCd.length < 5) return [];
  const PAGE = 100; // 이 API는 한 번에 100건까지만 준다
  const call = async (pageNo: number) => {
    const url = buildApiUrl(BLD_TITLE_API_PATH);
    setServiceKey(url);
    url.searchParams.set('sigunguCd', sigunguCd);
    url.searchParams.set('bjdongCd', bjdongCd);
    url.searchParams.set('numOfRows', String(PAGE));
    url.searchParams.set('pageNo', String(pageNo));
    url.searchParams.set('_type', 'json');
    return requestJson(url);
  };
  type Page = { response?: { header?: { resultCode?: string; resultMsg?: string }; body?: { totalCount?: number | string; items?: { item?: unknown } } } };
  const itemsOf = (j: Page) => asArray(j?.response?.body?.items?.item) as Record<string, unknown>[];
  const first = await call(1) as Page;
  // 한도 초과 · 키 오류도 200 으로 올 때가 있다 — 그때 0 을 내면 '세대 없음'과 구분이 안 된다. 오류로 던진다
  if (!first?.response?.header) throw new Error('건축물대장 조회 실패(응답 오류)');   // 정상 응답 꼴이 아니면 오류(결과 코드가 비어 정상으로 쳤다, 2026-11-29)
  const code = String(first?.response?.header?.resultCode ?? '00');
  if (!/^0+$/.test(code)) throw new Error(`건축물대장 조회 실패(${code} ${String(first?.response?.header?.resultMsg ?? '')})`);
  const total = Number(first?.response?.body?.totalCount ?? 0) || 0;
  if (total === 0) return [];
  const pages = Math.min(40, Math.ceil(total / PAGE));
  /** 그 쪽에 와야 할 건수 — 마지막 쪽만 나머지 */
  const want = (pg: number) => (pg < pages || total <= pages * PAGE ? Math.min(PAGE, total - (pg - 1) * PAGE) : PAGE);
  /** 한 쪽 — 오류 꼴이거나 건수가 모자라면 쉬었다가 다시(4번). 그래도 안 되면 던진다.
   *  2026-11-30 검암동: 15쪽 가운데 8쪽이 빈 응답으로 와 그냥 0건으로 더해졌다 → 아파트 단지가 통째로 빠져 940세대(실제 약 4,700) */
  const getPage = async (pg: number, had?: Page): Promise<Page> => {
    let j = had;
    // 이 서버는 빈 응답 · SERVICETIMEOUT 을 자주 낸다(2026-11-30 쪽마다 절반쯤) — 8번까지, 쉬는 틈을 늘려 가며
    for (let attempt = 0; attempt < 8; attempt += 1) {
      if (j?.response?.header && /^0+$/.test(String(j.response.header.resultCode ?? '00')) && itemsOf(j).length >= want(pg)) return j;
      if (attempt === 7) break;
      await sleep(attempt === 0 && !had ? 0 : Math.min(4000, 800 * attempt));
      j = await (call(pg) as Promise<Page>).catch(() => undefined);
    }
    throw new Error(`건축물대장 ${pg}쪽을 받지 못했습니다`);
  };
  // 쪽은 한 장씩 차례로 — 한꺼번에 던지면 429(너무 많이)로 막힌다(아파트가 많은 동은 수십 쪽)
  const all: Page[] = [await getPage(1, first)];
  for (let pg = 2; pg <= pages; pg += 1) {
    await sleep(120);
    all.push(await getPage(pg));
  }
  const rows: Record<string, unknown>[] = [];
  all.forEach((json) => rows.push(...itemsOf(json)));
  const seen = new Map<string, Record<string, unknown>>();
  rows.forEach((r) => seen.set(String(r.mgmBldrgstPk ?? `${r.platPlc}|${r.bldNm}|${r.dongNm}`), r));
  return [...seen.values()];
};
const cnt = (v: unknown) => Number(String(v ?? '').replace(/[^\d]/g, '')) || 0;
/** 종류별 세대수 — 연립·다세대(공동주택 중 아파트 아님) · 아파트(공동주택 중 아파트) · 오피스텔(호수).
 *  full: 모든 쪽을 다 받은 값(2026-11-30 쪽 빠짐 고친 뒤) — 이 표시가 없는 저장본은 다시 받는다 */
export type DongUnits = { villa: number; apt: number; officetel: number; full?: number };
/** 저장본 판 — 셈이 바뀌면 올린다. 이 판이 아닌 저장본은 다시 받는다(2: 쪽 빠짐 고침 + '공동주택'만 적힌 건물 층수로 나눔, 4: 도시형생활주택은 아파트형만 아파트 · 나머지 빌라 — 2026-11-30) */
export const DONG_UNITS_VER = 4;
export const dongUnitsOf = (rows: Record<string, unknown>[]): DongUnits => {
  const out: DongUnits = { villa: 0, apt: 0, officetel: 0 };
  rows.forEach((r) => {
    const main = String(r.mainPurpsCdNm ?? '');
    const etc = String(r.etcPurps ?? '');
    if (main === '공동주택') {
      // 기타용도에 종류가 적혀 있으면 그대로. 그냥 '공동주택'으로만 적힌 건물은 층수로 — 큰 아파트 단지가 그렇게 적혀
      // 빌라로 세어졌다(2026-11-30 검암동: 서해그랑블 951 · 풍림아이원 · 신명스카이뷰 · 삼보해피하임 → 아파트 940 · 빌라 10,013).
      // 6층 이상 = 아파트(1층 필로티 + 4개 층 다세대가 5층으로 적혀 5층은 빌라로 둔다). 층수가 비었으면(0 · 1) 한 동 20세대 이상을 아파트로
      const n = cnt(r.hhldCnt);
      const floors = cnt(r.grndFlrCnt);
      // 도시형생활주택 — 다세대형 · 원룸형은 빌라, '아파트(도시형생활주택)'처럼 아파트로 적힌 것만 아파트.
      // 아파트형 도생은 국토부 실거래가 아파트로 신고된다(2026-11-30 주안동 명주아르디에 · NS타워텔 등 확인) — 세대와 거래를 같은 쪽에(사용자 결정)
      const isApt = /아파트/.test(etc) ? true
        : /다세대|연립|도시형|다가구/.test(etc) ? false
          : floors >= 6 || (floors <= 1 && n >= 20);
      if (isApt) out.apt += n; else out.villa += n;
    } else if (/오피스텔/.test(etc) || /오피스텔/.test(main)) {
      // 오피스텔은 세대수 칸이 비어 오는 일이 많다 — 호수를 쓴다
      out.officetel += cnt(r.hoCnt) || cnt(r.hhldCnt);
    }
  });
  return out;
};
/** 최근 n년 안 사용승인 난 연립 · 다세대(빌라) — 신축 공급(손품조사1 수급, 2026-12-03 사용자). 빌라 구분은 dongUnitsOf 와 같다 */
export const fetchDongNewVilla = async (bCode10: string, years = 2): Promise<{ units: number; buildings: number; since: string }> => {
  const d = new Date(); d.setFullYear(d.getFullYear() - years);
  const since = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  let units = 0; let buildings = 0;
  (await fetchDongTitleRows(bCode10)).forEach((r) => {
    if (String(r.mainPurpsCdNm ?? '') !== '공동주택') return;
    const etc = String(r.etcPurps ?? ''); const n = cnt(r.hhldCnt); const floors = cnt(r.grndFlrCnt);
    const isApt = /아파트/.test(etc) ? true : /다세대|연립|도시형|다가구/.test(etc) ? false : floors >= 6 || (floors <= 1 && n >= 20);
    if (isApt) return;
    if (String(r.useAprDay ?? '').replace(/\D/g, '') >= since) { units += n; buildings += 1; }
  });
  return { units, buildings, since };
};
/** 그 동의 종류별 세대수 한 번에(웹 수요분석) */
export const fetchDongUnits = async (bCode10: string): Promise<DongUnits> => ({ ...dongUnitsOf(await fetchDongTitleRows(bCode10)), full: DONG_UNITS_VER });

/** 한 필지(지번)의 건축물대장 표제부 — 주차대수 · 승강기 수. 개별성 분석의 주차수 · 엘베를 PDF에 없을 때 채운다.
 *  jibun = '670-4' · '12' · '산 12-3'. 건물이 여럿이면 더한다. 못 찾으면 null(그때는 손으로) */
export type BuildingFacts = { /** 사용승인 해(가장 이른 주거 동) — 낙찰가예측 연식(2026-11-14) */ year?: number; parking: number; elevator: number; /** 세대수(표제부 hhldCnt 합) — 웹 건물랭킹 회전율, 2026-11-08 */ households?: number; /** 가구수(표제부 fmlyCnt 합) — 다가구는 세대수 0 · 가구수에 적힌다(2026-12-04) */ families?: number; /** 건물명(bldNm) — 주소에 이름이 없을 때 화면에 끼운다. 없으면 '' */ name?: string };
/** 표제부 줄들에서 건물명 하나 — 주거용(공동주택 · 다세대 · 연립 · 아파트 · 오피스텔) 줄을 먼저, 가장 많이 나온 이름 */
export const buildingNameFromRows = (rows: Record<string, unknown>[]): string => {
  const live = /공동주택|다세대|연립|아파트|오피스텔|주택/;
  const pick = (list: Record<string, unknown>[]) => {
    const n = new Map<string, number>();
    list.forEach((r) => { const nm = String(r.bldNm ?? '').trim(); if (nm) n.set(nm, (n.get(nm) ?? 0) + 1); });
    return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  };
  return pick(rows.filter((r) => live.test(String(r.mainPurpsCdNm ?? '')))) || pick(rows);
};
export const fetchBuildingFacts = async (bCode10: string, jibun: string): Promise<BuildingFacts | null> => {
  const m = jibun.replace(/\s+/g, ' ').match(/^(산\s*)?(\d+)(?:-(\d+))?$/);
  if (!m || bCode10.length < 10) return null;
  const url = buildApiUrl(BLD_TITLE_API_PATH);
  setServiceKey(url);
  url.searchParams.set('sigunguCd', bCode10.slice(0, 5));
  url.searchParams.set('bjdongCd', bCode10.slice(5, 10));
  url.searchParams.set('platGbCd', m[1] ? '1' : '0');
  url.searchParams.set('bun', m[2].padStart(4, '0'));
  url.searchParams.set('ji', (m[3] ?? '0').padStart(4, '0'));
  url.searchParams.set('numOfRows', '50');
  url.searchParams.set('pageNo', '1');
  url.searchParams.set('_type', 'json');
  const json = await requestJson(url);
  if (!json?.response?.header) throw new Error('건축물대장 조회 실패(응답 오류)');   // 정상 응답 꼴이 아니면 오류
  const code = String(json?.response?.header?.resultCode ?? '00');
  if (!/^0+$/.test(code)) throw new Error(`건축물대장 조회 실패(${code})`);
  const rows = asArray(json?.response?.body?.items?.item) as Record<string, unknown>[];
  if (rows.length === 0) return null;
  let parking = 0; let elevator = 0; let households = 0; let families = 0; let year = 0;
  rows.forEach((r) => {
    families += cnt(r.fmlyCnt);
    parking += cnt(r.indrMechUtcnt) + cnt(r.oudrMechUtcnt) + cnt(r.indrAutoUtcnt) + cnt(r.oudrAutoUtcnt);
    elevator += cnt(r.rideUseElvtCnt) + cnt(r.emgenUseElvtCnt);
    households += cnt(r.hhldCnt);
    const y = Number(String(r.useAprDay ?? '').slice(0, 4)); if (y > 1900 && (!year || y < year)) year = y;
  });
  return { parking, elevator, households, families, name: buildingNameFromRows(rows), ...(year ? { year } : {}) };
};
/** 건축물대장 표제부 — 물건정보 '표제부' 빈 칸에 쓴다(2026-12-10 사용자). 필지의 동마다 숫자만 줄여 받아(TitleRow)
 *  건축물대장 동 묶음과 같은 저장소(bldDong)에 한 번 남기고, 보여 줄 때 주소의 동을 골라 꼴을 만든다(pickBuildingTitle) */
export type TitleRow = { dong: string; use: string; plat: number; arch: number; tot: number; bc: number; vl: number; pms: string; stcns: string; apr: string;
  ug: number; gr: number; elev: number; park: number; hh: number; strct: string };
export type BuildingTitle = { landAreaTotal: string; buildingAreaTotal: string; totalFloorArea: string; buildingCoverage: string; floorAreaRatio: string; mainUse: string;
  permitDate: string; startDate: string; approvalDate: string; floors: string; elevator: string; parking: string; structure: string; households: string; dongName: string };
export const fetchBuildingTitleRows = async (bCode10: string, jibun: string): Promise<TitleRow[] | null> => {
  const m = jibun.replace(/\s+/g, ' ').match(/^(산\s*)?(\d+)(?:-(\d+))?$/);
  if (!m || bCode10.length < 10) return null;
  const url = buildApiUrl(BLD_TITLE_API_PATH);
  setServiceKey(url);
  url.searchParams.set('sigunguCd', bCode10.slice(0, 5));
  url.searchParams.set('bjdongCd', bCode10.slice(5, 10));
  url.searchParams.set('platGbCd', m[1] ? '1' : '0');
  url.searchParams.set('bun', m[2].padStart(4, '0'));
  url.searchParams.set('ji', (m[3] ?? '0').padStart(4, '0'));
  url.searchParams.set('numOfRows', '50');
  url.searchParams.set('pageNo', '1');
  url.searchParams.set('_type', 'json');
  const json = await requestJson(url);
  if (!json?.response?.header) throw new Error('건축물대장 조회 실패(응답 오류)');
  const code = String(json?.response?.header?.resultCode ?? '00');
  if (!/^0+$/.test(code)) throw new Error(`건축물대장 조회 실패(${code})`);
  const rows = asArray(json?.response?.body?.items?.item) as Record<string, unknown>[];
  if (rows.length === 0) return null;
  const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : 0; };
  return rows.map((r) => ({
    dong: String(r.dongNm ?? ''), use: String(r.mainPurpsCdNm ?? ''), plat: n(r.platArea), arch: n(r.archArea), tot: n(r.totArea), bc: n(r.bcRat), vl: n(r.vlRat),
    pms: String(r.pmsDay ?? ''), stcns: String(r.stcnsDay ?? ''), apr: String(r.useAprDay ?? ''), ug: cnt(r.ugrndFlrCnt), gr: cnt(r.grndFlrCnt),
    elev: cnt(r.rideUseElvtCnt) + cnt(r.emgenUseElvtCnt), park: cnt(r.indrMechUtcnt) + cnt(r.oudrMechUtcnt) + cnt(r.indrAutoUtcnt) + cnt(r.oudrAutoUtcnt),
    hh: cnt(r.hhldCnt) || cnt(r.hoCnt) || cnt(r.fmlyCnt), strct: String(r.strctCdNm ?? ''),
  }));
};
/** 건축물대장 총괄표제부 — 동이 여럿인 필지는 대지면적 · 건폐율 · 용적률이 동별 표제부에 0으로 오고 여기에만 있다(2026-12-18 사용자 '표제부 받아서 채워').
 *  필지 하나에 한 줄(여럿이면 첫 줄). 없으면 null */
const BLD_RECAP_API_PATH = BLD_TITLE_API_PATH.replace(/getBrTitleInfo$/, 'getBrRecapTitleInfo');
export type RecapRow = { plat: number; arch: number; tot: number; bc: number; vl: number; hh: number };
export const fetchBuildingRecap = async (bCode10: string, jibun: string): Promise<RecapRow | null> => {
  const m = jibun.replace(/\s+/g, ' ').match(/^(산\s*)?(\d+)(?:-(\d+))?$/);
  if (!m || bCode10.length < 10) return null;
  const url = buildApiUrl(BLD_RECAP_API_PATH);
  setServiceKey(url);
  url.searchParams.set('sigunguCd', bCode10.slice(0, 5));
  url.searchParams.set('bjdongCd', bCode10.slice(5, 10));
  url.searchParams.set('platGbCd', m[1] ? '1' : '0');
  url.searchParams.set('bun', m[2].padStart(4, '0'));
  url.searchParams.set('ji', (m[3] ?? '0').padStart(4, '0'));
  url.searchParams.set('numOfRows', '10');
  url.searchParams.set('pageNo', '1');
  url.searchParams.set('_type', 'json');
  const json = await requestJson(url);
  if (!json?.response?.header) throw new Error('건축물대장 조회 실패(응답 오류)');
  const code = String(json?.response?.header?.resultCode ?? '00');
  if (!/^0+$/.test(code)) throw new Error(`건축물대장 조회 실패(${code})`);
  const rows = asArray(json?.response?.body?.items?.item) as Record<string, unknown>[];
  if (rows.length === 0) return null;
  const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : 0; };
  const r = rows[0];
  return { plat: n(r.platArea), arch: n(r.archArea), tot: n(r.totArea), bc: n(r.bcRat), vl: n(r.vlRat), hh: cnt(r.hhldCnt) || cnt(r.hoCnt) || cnt(r.fmlyCnt) };
};
/** 필지의 동들 중 주소에 적힌 동(예: '비동' · '101동'), 없으면 세대가 가장 많은 주거 동 → 화면 꼴 */
export const pickBuildingTitle = (rows: TitleRow[], addressHint = ''): BuildingTitle | null => {
  if (!rows.length) return null;
  const hint = addressHint.replace(/\s+/g, '');
  const named = rows.filter((r) => { const d = r.dong.replace(/\s+/g, ''); return d && hint.includes(d.endsWith('동') ? d : `${d}동`); });
  const live = rows.filter((r) => /주택|오피스텔|공동/.test(r.use));
  const r = named[0] ?? (live.length ? live : rows).slice().sort((a, b) => b.hh - a.hh)[0];
  const area = (v: number) => (v ? `${v.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}㎡ (${(v / 3.305785).toLocaleString('ko-KR', { maximumFractionDigits: 3 })}평)` : '');   // PDF 표제부와 같은 꼴
  const pct = (v: number) => (v ? `${v.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}%` : '');
  const day = (v: string) => { const d = v.replace(/\D/g, ''); return d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : ''; };
  return {
    landAreaTotal: area(r.plat), buildingAreaTotal: area(r.arch), totalFloorArea: area(r.tot), buildingCoverage: pct(r.bc), floorAreaRatio: pct(r.vl), mainUse: r.use,
    permitDate: day(r.pms), startDate: day(r.stcns), approvalDate: day(r.apr), floors: r.gr || r.ug ? `지하 ${r.ug} / 지상 ${r.gr}` : '',
    elevator: `${r.elev}대`, parking: `${r.park}대`, structure: r.strct, households: r.hh ? `${r.hh}세대` : '', dongName: r.dong,
  };
};
/** 건축물대장 전유공용면적 — 한 호실의 전용 · 공급(전용 + 주건축물 공용)면적.
 *  주건축물 공용(벽체 · 계단실 · 승강기)이 주거공용이고, 부속건축물 공용(지하주차장 · 관리사무소 …)은 기타공용이라 공급에 넣지 않는다.
 *  2026타경50132 101동 2301호 — 59.9867 + 6.0765 + 17.1122 = 83.18㎡ (분양 평형 83㎡, 2026-11-10 확인) */
const BLD_PUBUSE_API_PATH = BLD_TITLE_API_PATH.replace(/getBrTitleInfo$/, 'getBrExposPubuseAreaInfo');
export type UnitArea = { exclusive: number; supply: number };
export const fetchUnitSupply = async (bCode10: string, jibun: string, dong: string, ho: string): Promise<UnitArea | null> => {
  const m = jibun.replace(/\s+/g, ' ').match(/^(산\s*)?(\d+)(?:-(\d+))?$/);
  const hoNo = ho.replace(/\D/g, '');
  if (!m || bCode10.length < 10 || !hoNo) return null;
  const call = async (dongNm: string) => {
    const url = buildApiUrl(BLD_PUBUSE_API_PATH);
    setServiceKey(url);
    url.searchParams.set('sigunguCd', bCode10.slice(0, 5));
    url.searchParams.set('bjdongCd', bCode10.slice(5, 10));
    url.searchParams.set('platGbCd', m[1] ? '1' : '0');
    url.searchParams.set('bun', m[2].padStart(4, '0'));
    url.searchParams.set('ji', (m[3] ?? '0').padStart(4, '0'));
    if (dongNm) url.searchParams.set('dongNm', dongNm);
    url.searchParams.set('hoNm', hoNo);
    url.searchParams.set('numOfRows', '100');
    url.searchParams.set('pageNo', '1');
    url.searchParams.set('_type', 'json');
    const json = await requestJson(url);
    if (!json?.response?.header) throw new Error('건축물대장 조회 실패(응답 오류)');   // 정상 응답 꼴이 아니면 오류
  const code = String(json?.response?.header?.resultCode ?? '00');
    if (!/^0+$/.test(code)) throw new Error(`건축물대장 조회 실패(${code})`);
    return asArray(json?.response?.body?.items?.item);
  };
  // 건축물대장 동 이름은 '101동' 꼴 — 동이 없는 건물은 동 없이
  const d = dong.trim();
  let rows = await call(d ? (/동$/.test(d) ? d : `${d}동`) : '');
  if (rows.length === 0 && d) rows = await call(d.replace(/동$/, ''));
  let exclusive = 0; let common = 0;
  rows.forEach((r) => {
    const area = Number(r.area) || 0;
    if (String(r.exposPubuseGbCdNm ?? '') === '전유') exclusive += area;
    else if (String(r.mainAtchGbCdNm ?? '') === '주건축물') common += area;
  });
  if (exclusive <= 0) return null;
  return { exclusive: Math.round(exclusive * 100) / 100, supply: Math.round((exclusive + common) * 100) / 100 };
};

/** 단지 전체 호실의 전용 · 공급면적 — 건축물대장 전유공용면적을 쪽(100줄)마다 다 받는다(1,129세대 단지 103쪽, 약 20초).
 *  공동주택(아파트) 전유가 있는 호실만 — 상가(근린생활시설)는 뺀다. 한 쪽이라도 못 받으면 던진다(덜 찬 값을 남기지 않게) */
export type ComplexUnitArea = { dong: string; ho: string; exclusive: number; supply: number };
export const fetchComplexSupplies = async (bCode10: string, jibun: string): Promise<ComplexUnitArea[]> => {
  const m = jibun.replace(/\s+/g, ' ').match(/^(산\s*)?(\d+)(?:-(\d+))?$/);
  if (!m || bCode10.length < 10) return [];
  const page = async (pageNo: number) => {
    const url = buildApiUrl(BLD_PUBUSE_API_PATH);
    setServiceKey(url);
    url.searchParams.set('sigunguCd', bCode10.slice(0, 5));
    url.searchParams.set('bjdongCd', bCode10.slice(5, 10));
    url.searchParams.set('platGbCd', m[1] ? '1' : '0');
    url.searchParams.set('bun', m[2].padStart(4, '0'));
    url.searchParams.set('ji', (m[3] ?? '0').padStart(4, '0'));
    url.searchParams.set('numOfRows', '100');
    url.searchParams.set('pageNo', String(pageNo));
    url.searchParams.set('_type', 'json');
    const json = await requestJson(url);
    if (!json?.response?.header) throw new Error('건축물대장 조회 실패(응답 오류)');   // 정상 응답 꼴이 아니면 오류
  const code = String(json?.response?.header?.resultCode ?? '00');
    if (!/^0+$/.test(code)) throw new Error(`건축물대장 조회 실패(${code})`);
    return { rows: asArray(json?.response?.body?.items?.item), total: Number(json?.response?.body?.totalCount) || 0 };
  };
  const first = await page(1);
  const pages = Math.ceil(first.total / 100);
  const rows = [...first.rows];
  let next = 2;
  // 둘씩 나눠 받는다 — 많이 던지면 429(1초 한도)가 나고, 브라우저 연결을 차지해 시세분석 · 지도 조회가 밀린다(2026-11-10)
  await Promise.all(Array.from({ length: Math.min(2, Math.max(0, pages - 1)) }, async () => {
    while (next <= pages) { const p = next; next += 1; rows.push(...(await page(p)).rows); }
  }));
  const units = new Map<string, { dong: string; ho: string; ex: number; common: number; home: boolean }>();
  rows.forEach((r) => {
    const dong = String(r.dongNm ?? '').trim(); const ho = String(r.hoNm ?? '').trim();
    const k = `${dong}|${ho}`;
    const u = units.get(k) ?? { dong, ho, ex: 0, common: 0, home: false };
    const area = Number(r.area) || 0;
    if (String(r.exposPubuseGbCdNm ?? '') === '전유') {
      u.ex += area;
      if (/아파트|공동주택/.test(`${r.mainPurpsCdNm ?? ''} ${r.etcPurps ?? ''}`)) u.home = true;
    } else if (String(r.mainAtchGbCdNm ?? '') === '주건축물') u.common += area;
    units.set(k, u);
  });
  return [...units.values()].filter((u) => u.home && u.ex > 0).map((u) => ({
    dong: u.dong, ho: u.ho, exclusive: Math.round(u.ex * 100) / 100, supply: Math.round((u.ex + u.common) * 100) / 100,
  }));
};

/** 그 동의 연립·다세대 세대수(물건상세 매매수요) */
export const fetchDongHouseholds = async (bCode10: string): Promise<number> => (await fetchDongUnits(bCode10)).villa;

/** 단지 이력을 몇 년치 볼 것인가 — 그보다 오래된 거래는 시세로 쓰기 어렵다 */
// 단지 전체 실거래 — 2년만 받았더니 '그 호실이 언제 얼마에 팔렸나'가 창 밖으로 나가
// 빈 표가 되는 일이 많았다. 받을 수 있는 만큼 받는다(달 단위 호출 × 2종).
// 결과는 시군구·종류 단위로 하루 모아 두고 모든 물건이 같이 쓴다.
export const PLACE_HISTORY_YEARS = 3;   // 10 → 3(2026-12-01 사용자 '전부 3년') — 실거래는 3년치만 남긴다

export const fetchPlaceHistory = async (params: {
  lawdCd5: string;
  propertyType: RealTradeAverageParams['propertyType'];
  /** 몇 년치를 받을지 (기본 2년) */
  years?: number;
}): Promise<PlaceHistoryResult> => {
  const years = params.years ?? PLACE_HISTORY_YEARS;
  const cutoff = yearsAgoDate(years);
  const start = new Date();
  start.setFullYear(start.getFullYear() - years);
  const ymds = monthsFrom(start.getFullYear(), start.getMonth() + 1);
  const tradePath = pathsForPropertyType(params.propertyType)[0];
  const rentPath = rentPathForType(params.propertyType);
  const num = (raw: unknown) => Number(String(raw ?? '').replace(/[^\d.]/g, '')) || 0;
  const dateOf = (row: Record<string, unknown>) => {
    const y = String(row.dealYear ?? '').padStart(4, '0');
    const m = String(row.dealMonth ?? '').padStart(2, '0');
    const d = String(row.dealDay ?? '').padStart(2, '0');
    return y && m && d ? `${y}.${m}.${d}` : '';
  };
  // 매매를 다 받고 전월세를 받으면 두 배로 걸린다 — 한 줄로 섞어 보낸다
  type MonthJob = { kind: 'trade' | 'rent'; res: MonthFetchResult };
  const jobs: Array<() => Promise<MonthJob>> = [
    ...ymds.map((ymd) => async (): Promise<MonthJob> => ({ kind: 'trade', res: await fetchMonthWithRetry(tradePath, params.lawdCd5, ymd) })),
    ...ymds.map((ymd) => async (): Promise<MonthJob> => ({ kind: 'rent', res: await fetchMonthWithRetry(rentPath, params.lawdCd5, ymd) })),
  ];
  const all = await inBatches(jobs);
  const tradeChunks = all.filter((r) => r.kind === 'trade').map((r) => r.res);
  const rentChunks = all.filter((r) => r.kind === 'rent').map((r) => r.res);
  const trades: RealTradeMatchRow[] = [];
  tradeChunks.forEach((c) => c.rows.forEach((row) => {
    const contractDate = dateOf(row);
    if (!contractDate || contractDate < cutoff) return;
    trades.push({
      contractDate,
      price: num(row.dealAmount) * 10000,
      areaM2: num(row.excluUseAr),
      floor: String(row.floor ?? '').trim(),
      umdNm: String(row.umdNm ?? '').trim(),
      propertyTypeLabel: '',
      apartmentName: String(row.mhouseNm ?? row.aptNm ?? row.offiNm ?? '').trim() || undefined,
      buildYear: num(row.buildYear) > 1800 ? num(row.buildYear) : undefined,
      jibun: String(row.jibun ?? '').trim() || undefined,
      dong: String(row.aptDong ?? '').trim().replace(/동$/, '') || undefined,
      dealType: String(row.dealingGbn ?? '').trim() || undefined,
      houseType: String(row.houseType ?? '').trim() || undefined,
      rgstDate: String(row.rgstDate ?? '').trim() || undefined,
      cancelled: String(row.cdealType ?? '').trim().toUpperCase() === 'O'
        || String(row.cdealDay ?? '').replace(/[^\d]/g, '').length >= 6,
    });
  }));
  const rents: RealRentRow[] = [];
  rentChunks.forEach((c) => c.rows.forEach((row) => {
    const contractDate = dateOf(row);
    if (!contractDate || contractDate < cutoff) return;
    const monthlyRent = num(row.monthlyRent);
    rents.push({
      contractDate,
      kind: monthlyRent > 0 ? '월세' : '전세',
      deposit: num(row.deposit),
      monthlyRent,
      areaM2: num(row.excluUseAr),
      floor: String(row.floor ?? '').trim(),
      umdNm: String(row.umdNm ?? '').trim(),
      apartmentName: String(row.mhouseNm ?? row.aptNm ?? row.offiNm ?? '').trim() || undefined,
      buildYear: num(row.buildYear) > 1800 ? num(row.buildYear) : undefined,
      jibun: String(row.jibun ?? '').trim() || undefined,
    });
  }));
  const missedMonths = all.filter((r) => r.res.error).length;
  const tradeMissed = tradeChunks.filter((r) => r.error).length;
  const rentMissed = rentChunks.filter((r) => r.error).length;
  return { trades, rents, missedMonths, tradeMissed, rentMissed };
};

export const fetchRealTradeAverage = async (
  params: RealTradeAverageParams,
): Promise<RealTradeAverageResult> => {
  const months = Math.max(1, params.months ?? 3);
  const dealYmds = recentDealYmds(months);
  const since = windowStart(months);
  const paths = pathsForPropertyType(params.propertyType);
  const periodTo = dealYmds[0];
  const periodFrom = dealYmds[dealYmds.length - 1];

  const tasks: Array<() => Promise<MonthFetchResult>> = [];
  for (const path of paths) {
    for (const dealYmd of dealYmds) {
      tasks.push(() => fetchMonthWithRetry(path, params.lawdCd5, dealYmd));
    }
  }

  const settled = await inBatches(tasks, 5);
  // 창의 양 끝 달은 통째로 받아 왔으니 날짜로 다시 자른다 —
  // 그래야 '오늘 기준 딱 N개월' 이 된다
  const allRows = settled.flatMap((r) => r.rows).filter((row) => {
    const d = rowDealDate(row as Record<string, unknown>);
    return !d || d >= since;
  });
  const errSet = new Set(settled.map((r) => r.error).filter((v): v is string => !!v));
  const errorSummary = errSet.size > 0 ? Array.from(errSet).join(' / ') : undefined;

  if (allRows.length === 0) {
    return {
      average: NaN,
      sampleCount: 0,
      fallbackUsed: false,
      periodFrom,
      periodTo,
      error: errorSummary ?? '시군구 내 실거래 조회 결과가 없습니다.',
    };
  }

  const targetDong = normalizeDongName(params.dong);
  const dongFiltered = targetDong
    ? allRows.filter((row) => {
        const umd = normalizeDongName(String(row.umdNm ?? row['법정동'] ?? ''));
        return umd === targetDong;
      })
    : allRows;

  // 실거래 = 정상거래 + 직거래 (국토부 엑셀의 '거래유형' 칸). 직거래도 실제로 이뤄진 거래라 건수 · 평균에 넣는다
  const isDirect = (row: Record<string, unknown>) =>
    /직거래/.test(String(row.dealingGbn ?? row['거래유형'] ?? ''));
  // 계약이 해제된 건만 뺀다 — 없던 거래다 (엑셀의 '해제사유발생일' 칸 — cdealType이 'O'면 해제)
  const isCancelled = (row: Record<string, unknown>) =>
    String(row.cdealType ?? '').trim().toUpperCase() === 'O' ||
    String(row.cdealDay ?? row['해제사유발생일'] ?? '').replace(/[^\d]/g, '').length >= 6;
  const usable = (row: Record<string, unknown>) => !isCancelled(row);
  const brokeredOnly = dongFiltered.filter(usable);
  const allBrokered = allRows.filter(usable);
  // 직거래 건수 · 목록은 '실거래 중 직거래가 몇 건인지' 보려고 따로 둔다 (실거래 목록에도 들어 있다)
  const directCount = dongFiltered.filter((row) => isDirect(row) && !isCancelled(row)).length;
  const cancelledCount = dongFiltered.filter(isCancelled).length;

  const area = params.areaM2 ?? 0;
  const inArea = (row: Record<string, unknown>) => {
    if (!area || area <= 0) return true;
    const rowArea = Number(String(row.excluUseAr ?? row['전용면적'] ?? '').replace(/[^\d.]/g, ''));
    if (!Number.isFinite(rowArea) || rowArea <= 0) return false;
    return rowArea >= area * 0.9 && rowArea <= area * 1.1;
  };

  const priceOf = (row: Record<string, unknown>): number => {
    const raw = row.dealAmount ?? row['거래금액'];
    const digits = String(raw ?? '').replace(/[^\d.]/g, '');
    const manWon = Number(digits);
    return Number.isFinite(manWon) && manWon > 0 ? manWon * 10_000 : 0;
  };

  // 단계적 완화: 동+면적 → 동만 → 시군구 전체+면적 → 시군구 전체
  const tryPools: Array<{ pool: Record<string, unknown>[]; fallback: boolean }> = [
    { pool: brokeredOnly.filter(inArea), fallback: false },
    { pool: brokeredOnly, fallback: true },
    { pool: allBrokered.filter(inArea), fallback: true },
    { pool: allBrokered, fallback: true },
  ];

  const toMatchedRow = (row: Record<string, unknown>): RealTradeMatchRow => {
    const priceWon = priceOf(row);
    const year = String(row.dealYear ?? row['년'] ?? '').padStart(4, '0');
    const month = String(row.dealMonth ?? row['월'] ?? '').padStart(2, '0');
    const day = String(row.dealDay ?? row['일'] ?? '').padStart(2, '0');
    const contractDate = year && month && day ? `${year}.${month}.${day}` : '';
    const areaM2 = Number(String(row.excluUseAr ?? row['전용면적'] ?? '').replace(/[^\d.]/g, '')) || 0;
    const floor = String(row.floor ?? row['층'] ?? '').trim();
    const umdNm = String(row.umdNm ?? row['법정동'] ?? '').trim();
    const propertyTypeLabel = String((row as { __typeLabel?: string }).__typeLabel ?? '');
    const apartmentName = String(row.aptNm ?? row.offiNm ?? row.mhouseNm ?? row['아파트'] ?? '').trim() || undefined;
    const buildYearRaw = Number(String(row.buildYear ?? row['건축년도'] ?? '').replace(/[^\d]/g, ''));
    const buildYear = Number.isFinite(buildYearRaw) && buildYearRaw > 1800 ? buildYearRaw : undefined;
    // 도로명 주소 — '승학로402번길 29-11' 형태로 합친다 (본번만 있으면 부번 생략)
    const roadNm = String(row.roadNm ?? row['도로명'] ?? '').trim();
    const bon = Number(String(row.roadNmBonbun ?? row['도로명건물본번호코드'] ?? '').replace(/[^\d]/g, ''));
    const bu = Number(String(row.roadNmBubun ?? row['도로명건물부번호코드'] ?? '').replace(/[^\d]/g, ''));
    const houseNo = bon > 0 ? (bu > 0 ? `${bon}-${bu}` : String(bon)) : '';
    const roadName = [roadNm, houseNo].filter(Boolean).join(' ') || undefined;
    const jibun = String(row.jibun ?? row['지번'] ?? '').trim() || undefined;
    const dealType = String(row.dealingGbn ?? row['거래유형'] ?? '').trim() || undefined;
    const houseType = String(row.houseType ?? row['주택유형'] ?? '').trim() || undefined;
    return { contractDate, price: priceWon, areaM2, floor, umdNm, propertyTypeLabel, apartmentName, buildYear, roadName, jibun, dealType, houseType };
  };

  for (const { pool, fallback } of tryPools) {
    if (pool.length === 0) continue;
    const withPrice = pool.filter((row) => priceOf(row) > 0);
    if (withPrice.length === 0) continue;
    const prices = withPrice.map(priceOf);
    const average = Math.round(prices.reduce((s, n) => s + n, 0) / prices.length);
    const matchedRows = withPrice
      .map(toMatchedRow)
      .sort((a, b) => b.contractDate.localeCompare(a.contractDate));
    return {
      average,
      sampleCount: prices.length,
      fallbackUsed: fallback,
      directCount,
      directRows: dongFiltered
        .filter((row) => isDirect(row) && !isCancelled(row))
        .map(toMatchedRow)
        .sort((a, b) => b.contractDate.localeCompare(a.contractDate)),
      cancelledCount,
      cancelledRows: dongFiltered
        .filter(isCancelled)
        .map(toMatchedRow)
        .sort((a, b) => b.contractDate.localeCompare(a.contractDate)),
      periodFrom,
      periodTo,
      matchedRows,
      dongLabel: targetDong ? params.dong : undefined,
    };
  }

  return {
    average: NaN,
    sampleCount: 0,
    fallbackUsed: false,
    periodFrom,
    periodTo,
  };
};

// === 거래랭킹 TOP 을 위한 raw 거래 fetch ===
export interface RawAptTrade {
  date: string;          // YYYY-MM-DD
  pricePerM2: number;    // 만원/m² (반올림)
  dealAmount: number;    // 만원
  areaM2: number;
  region: string;        // 법정동(umdNm)
  apartment: string;
  lawdCd: string;
}

export interface RawAptTradesResult {
  trades: RawAptTrade[];
  errors: string[];
}

export type RealEstateType = 'apt' | 'villa' | 'single';
const PATH_BY_TYPE: Record<RealEstateType, string> = {
  apt: APT_TRADE_API_PATH,
  villa: VILLA_TRADE_API_PATH,
  single: SINGLE_TRADE_API_PATH,
};

const monthYmd = (offset: number): string => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - offset);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export const fetchRawAptTrades = async (
  lawdCodes: string[],
  monthsBack = 4,
  type: RealEstateType = 'apt',
): Promise<RawAptTradesResult> => {
  const path = PATH_BY_TYPE[type];
  const ymds: string[] = [];
  for (let i = 0; i < monthsBack; i += 1) ymds.push(monthYmd(i));

  const tasks: Array<Promise<{ rows: Record<string, unknown>[]; lawdCd: string; error?: string }>> = [];
  for (const lawdCd of lawdCodes) {
    for (const ymd of ymds) {
      tasks.push(
        fetchRealTradeRowsForMonth(path, lawdCd, ymd).then((r) => ({
          rows: r.rows,
          lawdCd,
          error: r.error,
        })),
      );
    }
  }

  const settled = await Promise.all(tasks);
  const trades: RawAptTrade[] = [];
  const errSet = new Set<string>();
  for (const { rows, lawdCd, error } of settled) {
    if (error) errSet.add(error);
    for (const r of rows) {
      const y = Number(r.dealYear);
      const m = Number(r.dealMonth);
      const d = Number(r.dealDay);
      if (!y || !m || !d) continue;
      const amount = Number(String(r.dealAmount ?? '').replace(/[^\d]/g, ''));
      // 타입별 면적 필드: excluUseAr (APT/RH) | totalFloorAr (SH 단독·다가구는 연면적)
      const area = Number(r.excluUseAr ?? r.totalFloorAr ?? 0);
      if (!amount || !area) continue;
      trades.push({
        date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        pricePerM2: Math.round(amount / area),
        dealAmount: amount,
        areaM2: area,
        region: String(r.umdNm ?? ''),
        // 타입별 단지/주택명 필드: aptNm (APT) | mhouseNm (RH 다세대) | houseType (SH 단독·다가구)
        apartment: String(r.aptNm ?? r.mhouseNm ?? r.shouseNm ?? r.houseType ?? ''),
        lawdCd,
      });
    }
  }
  return { trades, errors: Array.from(errSet) };
};

// ===== 관리자 도구 · 수요공급 분석(시군구) =====
//
// 국토부 실거래는 '시군구 + 달' 로 부르면 그 안의 읍면동이 한꺼번에 온다.
// 그래서 12개월치 열두 번이면 시군구 전체의 읍면동별 거래량·평균가가 다 나온다.
// 동마다 따로 부를 까닭이 없다.

export interface DongTradeStat {
  /** 법정동 이름 — 응답의 umdNm */
  umdNm: string;
  /** 센 거래 건수 (직거래·해제분 제외) */
  count: number;
  /** 거래금액 평균 (원) — 건수가 0이면 0 */
  avgPrice: number;
  /** 전용면적 평균 (㎡) */
  avgAreaM2: number;
  /** 평당가 평균 (원) */
  avgUnitPrice: number;
  /** 그 동에서 뺀 건수 — 직거래와 계약해제 */
  excludedCount: number;
  /** 그중 직거래 · 계약해제 건수 (둘 다면 해제로 센다) */
  directCount?: number;
  cancelCount?: number;
  /** 건축연도 평균 — 연식을 가늠한다. 연도가 안 온 건은 뺀다 */
  avgBuildYear: number;
}

export interface DongTradeStatsResult {
  rows: DongTradeStat[];
  /** 창의 끝 달 · 시작 달 (YYYYMM) */
  periodFrom: string;
  periodTo: string;
  /** 실제로 센 날짜 (YYYYMMDD) — 달이 아니라 '오늘로부터 N개월' 이라
   *  시작·끝이 달 가운데에 걸린다. 화면에 날짜까지 적을 때 쓴다 */
  periodFromDate: string;
  periodToDate: string;
  /** 센 거래 건수 합 */
  totalCount: number;
  /** 뺀 건수 — 직거래와 계약해제 */
  excludedCount: number;
  error?: string;
}

/** 시군구 하나의 읍면동별 거래량·평균가. months 는 기본 12개월 */
/** 조회 기준 시각(asOf)으로부터 N개월 창 — 시작일 0시 ~ 기준일 끝. 오늘이 1월 1일이면 작년 1월 2일 ~ 1월 1일(365일) */
export const tradeWindowOf = (asOf: number | Date, months: number) => {
  const end = new Date(asOf);
  const start = new Date(end);
  start.setMonth(start.getMonth() - months);
  start.setDate(start.getDate() + 1);
  start.setHours(0, 0, 0, 0);
  const endOfDay = new Date(end); endOfDay.setHours(23, 59, 59, 999);
  return { start, end: endOfDay };
};
/** 날짜 → YYYYMMDD (한국 시간 그대로 — toISOString 은 UTC 라 오전 9시 전에 하루가 밀린다) */
export const ymd8Of = (d: Date) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

/**
 * 동별 거래 요약 — 줄 단위 실거래(fetchDongTradeDetails)에서 센다.
 * 수요분석 · 지역별 분석 · 앱 수요공급이 모두 이 하나로 세어 숫자가 갈라지지 않는다.
 * count 는 정상거래만(값 지표용), 직거래 · 계약해제는 따로 센다 — 총 거래건수 = 정상 + 직거래.
 */
export const dongStatsFromRows = (rows: DongTradeDetailRow[]): DongTradeStat[] => {
  type Acc = { count: number; sumPrice: number; sumArea: number; areaCount: number; direct: number; cancel: number; sumYear: number; yearCount: number };
  const byDong = new Map<string, Acc>();
  const accOf = (umdNm: string): Acc => {
    const acc = byDong.get(umdNm) ?? { count: 0, sumPrice: 0, sumArea: 0, areaCount: 0, direct: 0, cancel: 0, sumYear: 0, yearCount: 0 };
    byDong.set(umdNm, acc);
    return acc;
  };
  rows.forEach((r) => {
    if (!r.umdNm) return;
    const acc = accOf(r.umdNm);
    if (r.kind === '계약해제') { acc.cancel += 1; return; }
    if (r.kind === '직거래') { acc.direct += 1; return; }
    acc.count += 1;
    acc.sumPrice += r.priceWon;
    if (r.areaM2 > 0) { acc.sumArea += r.areaM2; acc.areaCount += 1; }
    if (r.buildYear > 1800) { acc.sumYear += r.buildYear; acc.yearCount += 1; }
  });
  const PYEONG = 3.305785;
  return Array.from(byDong.entries())
    .filter(([, a]) => a.count > 0 || a.direct > 0)
    .map(([umdNm, a]) => {
      const avgPrice = a.count > 0 ? Math.round(a.sumPrice / a.count) : 0;
      const avgAreaM2 = a.areaCount > 0 ? a.sumArea / a.areaCount : 0;
      const avgPyeong = avgAreaM2 / PYEONG;
      return {
        umdNm,
        count: a.count,
        avgPrice,
        avgAreaM2: Math.round(avgAreaM2 * 100) / 100,
        avgUnitPrice: avgPyeong > 0 ? Math.round(avgPrice / avgPyeong) : 0,
        excludedCount: a.direct + a.cancel,
        directCount: a.direct,
        cancelCount: a.cancel,
        avgBuildYear: a.yearCount > 0 ? Math.round(a.sumYear / a.yearCount) : 0,
      };
    })
    .sort((x, y) => (y.count + (y.directCount ?? 0)) - (x.count + (x.directCount ?? 0)));
};

export const fetchDongTradeStats = async (params: {
  lawdCd5: string;
  propertyType: 'apt' | 'villa' | 'officetel';
  months?: number;
  /** 매매(기본) / 전세 — 전세면 전월세 자료에서 월세 없는 것만, 값은 보증금 */
  dealKind?: 'sale' | 'jeonse';
}): Promise<DongTradeStatsResult> => {
  // 줄 단위로 받아 같은 규칙(dongStatsFromRows)으로 센다 — 화면마다 세는 법이 달라 1건씩 어긋나던 것
  const months = Math.max(1, params.months ?? 12);
  const asOf = new Date();
  const { start } = tradeWindowOf(asOf, months);
  const res = await fetchDongTradeDetails(params);
  const rows = dongStatsFromRows(res.rows);
  const excluded = res.rows.filter((r) => r.kind !== '정상거래').length;
  const base: DongTradeStatsResult = {
    rows,
    periodFrom: res.periodFrom,
    periodTo: res.periodTo,
    periodFromDate: ymd8Of(start),
    periodToDate: ymd8Of(asOf),
    totalCount: rows.reduce((s, r) => s + r.count, 0),
    excludedCount: excluded,
  };
  if (res.rows.length === 0) return { ...base, error: res.error ?? '그 기간에 거래가 없습니다.' };
  return res.error ? { ...base, error: res.error } : base;
};

// ===== 관리자 도구 · 실거래가 조건검색 분석 (해당 읍면동) =====

export interface DongTradeDetailRow {
  /** 'YYYY.MM.DD' */
  contractDate: string;
  /** 거를 때 쓰는 날짜 — 시간대 없는 그 날 0시 */
  dealTime: number;
  priceWon: number;
  areaM2: number;
  pyeong: number;
  floor: string;
  floorNum: number;
  buildYear: number;
  umdNm: string;
  name: string;
  jibun: string;
  /** 정상거래 / 직거래 / 계약해제 — 세는 자리가 셋이라 한 칸에 담는다 */
  kind: '정상거래' | '직거래' | '계약해제';
  /** 등기일자 — 국토부가 2023년부터 함께 준다(없으면 ''). 호 짝짓기 · 거래 확정 여부 확인용(2026-11-14) */
  rgstDate?: string;
  /** 연립 / 다세대 — 연립다세대 거래에만 온다 */
  houseType: string;
  /** 전월세 자료일 때만 — 전세 / 월세, 월세(원). priceWon 은 보증금 */
  rent?: '전세' | '월세';
  monthlyWon?: number;
}

export interface DongTradeDetailResult {
  rows: DongTradeDetailRow[];
  /** 그 시군구에 거래가 있던 읍면동 이름 (가나다순) */
  dongNames: string[];
  periodFrom: string;
  periodTo: string;
  error?: string;
}

/** 시군구 하나의 거래를 줄 단위로 다 받아 온다.
 *  거르기(기간·면적·연식)는 화면 쪽에서 한다 — 조건을 바꿀 때마다 다시
 *  부르면 하루 한도만 깎아먹는다. 한 번 받아 두고 그 안에서 추린다. */
export const fetchDongTradeDetails = async (params: {
  lawdCd5: string;
  propertyType: 'apt' | 'villa' | 'officetel';
  months?: number;
  /** 매매(기본) / 전세 — 전세면 전월세 자료에서 월세 없는 것만, 값은 보증금 */
  dealKind?: 'sale' | 'jeonse' | 'rent';   // rent — 전세 · 월세 모두(월세는 monthlyWon, 2026-12-18 지도 상세 실거래 탭)
}): Promise<DongTradeDetailResult> => {
  const months = Math.max(1, params.months ?? 12);
  const dealYmds = recentDealYmds(months);
  const since = windowStart(months);
  const periodTo = dealYmds[0] ?? '';
  const periodFrom = dealYmds[dealYmds.length - 1] ?? '';
  const empty: DongTradeDetailResult = { rows: [], dongNames: [], periodFrom, periodTo };
  if (!ENABLE_LIVE_API || !HAS_DATA_KEY) {
    return { ...empty, error: 'API 키가 없어 실거래를 불러올 수 없습니다.' };
  }
  if (!/^\d{5}$/.test(params.lawdCd5)) {
    return { ...empty, error: '시군구 코드(5자리)를 찾지 못했습니다.' };
  }

  const rentAll = params.dealKind === 'rent';
  const jeonse = params.dealKind === 'jeonse' || rentAll;
  const RENT_PATH = { apt: APT_RENT_API_PATH, villa: VILLA_RENT_API_PATH, officetel: OFFICETEL_RENT_API_PATH } as const;
  const path = jeonse ? RENT_PATH[params.propertyType] : pathsForPropertyType(params.propertyType)[0];
  const settled = await inBatches(
    dealYmds.map((dealYmd) => () => fetchMonthWithRetry(path, params.lawdCd5, dealYmd)),
    5,
  );
  const errSet = new Set(settled.map((r) => r.error).filter((v): v is string => !!v));
  // 못 받은 달이 있으면 몇 달인지 쉬운 말로 — 조용히 비면 거래가 줄어든 것처럼 보였다(2026-11-29 9 · 10 · 11월)
  const failed = settled.filter((r) => r.error).length;
  if (failed && !isQuotaBlocked()) { errSet.clear(); errSet.add(`국토부 자료 ${failed}개월을 받지 못했습니다(국토부 응답 오류) — 거래 수가 실제보다 적게 보입니다. 잠시 뒤 다시 조회해 주세요.`); }
  // 한도에 걸려 아예 못 부른 달이 있으면 '0건'이 아니라 한도 초과로 알린다(조용히 비면 '거래 없음'으로 보였다)
  if (settled.length < dealYmds.length) errSet.add(isQuotaBlocked() ? QUOTA_EXCEEDED_MSG : `${dealYmds.length - settled.length}개월 자료를 받지 못했습니다`);
  const raw = settled.flatMap((r) => r.rows) as Record<string, unknown>[];

  const num = (v: unknown) => Number(String(v ?? '').replace(/[^\d.]/g, ''));
  const PYEONG = 3.305785;
  const rows: DongTradeDetailRow[] = [];
  const dongSet = new Set<string>();

  raw.forEach((row) => {
    const d = rowDealDate(row);
    if (d && d < since) return;
    const monthlyMan = jeonse ? num(row.monthlyRent ?? row['월세금액']) : 0;
    if (jeonse && !rentAll && monthlyMan > 0) return; // 월세는 뺀다(rent 면 둔다)
    const y = String(row.dealYear ?? row['년'] ?? '').padStart(4, '0');
    const m = String(row.dealMonth ?? row['월'] ?? '').padStart(2, '0');
    const dd = String(row.dealDay ?? row['일'] ?? '').padStart(2, '0');
    const manWon = jeonse ? num(row.deposit ?? row['보증금액']) : num(row.dealAmount ?? row['거래금액']);
    const areaM2 = num(row.excluUseAr ?? row['전용면적']);
    const floor = String(row.floor ?? row['층'] ?? '').trim();
    const umdNm = normalizeDongName(String(row.umdNm ?? row['법정동'] ?? ''));
    if (umdNm) dongSet.add(umdNm);
    const isDirect = /직거래/.test(String(row.dealingGbn ?? row['거래유형'] ?? ''));
    const isCancelled = String(row.cdealType ?? '').trim().toUpperCase() === 'O'
      || String(row.cdealDay ?? row['해제사유발생일'] ?? '').replace(/[^\d]/g, '').length >= 6;
    const buildYear = num(row.buildYear ?? row['건축년도']);
    rows.push({
      contractDate: y && m && dd ? `${y}.${m}.${dd}` : '',
      dealTime: d ? d.getTime() : 0,
      priceWon: Number.isFinite(manWon) && manWon > 0 ? manWon * 10_000 : 0,
      areaM2: Number.isFinite(areaM2) ? areaM2 : 0,
      pyeong: Number.isFinite(areaM2) && areaM2 > 0 ? areaM2 / PYEONG : 0,
      floor,
      floorNum: Number(floor.replace(/[^\d-]/g, '')) || 0,
      buildYear: Number.isFinite(buildYear) && buildYear > 1800 ? buildYear : 0,
      umdNm,
      name: String(row.aptNm ?? row.offiNm ?? row.mhouseNm ?? row['아파트'] ?? '').trim(),
      jibun: String(row.jibun ?? row['지번'] ?? '').trim(),
      // 해제가 직거래보다 세다 — 해제된 계약은 거래유형과 상관없이 없던 거래다
      kind: isCancelled ? '계약해제' : (isDirect ? '직거래' : '정상거래'),
      houseType: String(row.houseType ?? row['주택유형'] ?? '').trim(),
      rgstDate: String(row.rgstDate ?? row['등기일자'] ?? '').trim(),
      ...(jeonse ? { rent: monthlyMan > 0 ? '월세' as const : '전세' as const, monthlyWon: monthlyMan > 0 ? monthlyMan * 10_000 : 0 } : {}),
    });
  });

  rows.sort((a, b) => b.dealTime - a.dealTime);
  return {
    rows,
    dongNames: Array.from(dongSet).sort((a, b) => a.localeCompare(b, 'ko')),
    periodFrom,
    periodTo,
    error: errSet.size > 0 ? Array.from(errSet).join(' / ') : undefined,
  };
};
