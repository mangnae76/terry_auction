// 주소 한 줄로 그 지번의 공동주택가와 실거래를 한꺼번에 모은다.
//
// 주소에서 나오는 열쇠가 둘이다 — 법정동코드 앞 5자리는 국토부 실거래,
// 10자리+지번은 브이월드 공동주택가격. 그래서 사람이 지역을 따로 고르지
// 않아도 한 번에 끝난다.
//
// 화면이 아니라 여기에 둔 까닭: 분석 도구가 앱과 갈라져도 이 함수는 그대로
// 따라간다. Vue·스토어·물건 객체를 모르고, 주소를 받아 값을 돌려줄 뿐이다.
import { userMessage } from './userMessage';
import { fetchPlaceHistory } from './publicDataApi';
import { cacheKey, readChunkedCache, writeChunkedCache, CACHE_TTL } from './marketCache';
import { browserCacheGet, browserCachePut } from './browserCache';
import { lookupAddress, type AddressParts } from './addressLookup';
import type { ResolvedRegion } from './regionResolver';
import type { ApartPrice } from './vworldApi';
import { noteDistrictStats } from './landingStats';

export type CasePropertyType = 'villa' | 'apt' | 'officetel';

/** 실거래 한 줄 — 매매·직거래·전세·월세를 한 칸에 담는다 */
export interface CaseTradeRow {
  kind: '매매' | '직거래' | '계약해제' | '전세' | '월세';
  contractDate: string;
  /** 화면에 적는 금액 글 — 월세는 '보 n / 월 n' */
  amount: string;
  /** 견주는 데 쓰는 값 (원). 전월세는 보증금 */
  price: number;
  areaM2: number;
  floor: string;
  umdNm: string;
  name: string;
  jibun: string;
  /** 건축년도 — 유사물건을 연식으로 거를 때 쓴다(국토부 자료에 없으면 비어 있다) */
  buildYear?: number;
  /** 아파트 동(매매만 · 등기를 마친 거래 위주) */
  dong?: string;
  /** 월세 (원) — 월세 줄만 */
  monthly?: number;
  /** 거래유형(국토부 dealingGbn) — '중개거래'면 '중개'. 비어 있으면 모름(짐작하지 않는다, 2026-12-10) */
  deal?: '중개' | '직거래';
  /** 등기일자(국토부 'YY.MM.DD', 매매만) — 선정물건 등기부 소유권이전 접수일과 같으면 그 호(2026-11-14) */
  rgstDate?: string;
}

export interface CaseTradeResult {
  /** 카카오가 푼 지역 — 못 풀면 null */
  region: ResolvedRegion | null;
  parts: AddressParts;
  /** 그 호실의 공동주택가격 — 공동주택이 아니거나 자료가 없으면 null */
  price: ApartPrice | null;
  /** 공부상 전용면적 (㎡) — 공시가격 자료의 그 호실 줄에서 온다.
   *  실거래를 같은 평형으로 좁히는 잣대다. 0이면 모른다는 뜻. */
  baseAreaM2: number;
  /** 그 지번(또는 단지)의 거래만 */
  rows: CaseTradeRow[];
  /** 같은 동의 모든 거래 — 유사물건 · 조건분석 평균을 여기서 거른다(국토부를 더 부르지 않는다) */
  dongRows: CaseTradeRow[];
  /** 시군구 전체 거래 — 단지 입지비교의 반경(500m · 1km) 범위가 동을 넘을 때(2026-11-11) */
  allRows?: CaseTradeRow[];
  /** 시군구 전체로 받아 둔 거래 수 — 얼마나 큰 자료에서 추렸는지 */
  scanned: number;
  /** 세 번 눌러도 못 받은 달 수 */
  missedMonths: number;
  error?: string;
}

const squash = (v: string) => String(v ?? '').replace(/\s+/g, '').toLowerCase();
// 쉼표 꼴은 toLocaleString('ko-KR') 과 같다 — 부를 때마다 꼴을 새로 만들어 줄 수백 개에 0.4초 걸렸다(2026-12-06 속도)
const KO_NUM = new Intl.NumberFormat('ko-KR');
const won = (n: number) => (n > 0 ? KO_NUM.format(Math.round(n)) : '-');

/** 시군구 한 곳의 매매·전월세를 통째로 받는다 (받아 둔 것이 있으면 그걸 쓴다) */
/** 물건정보 '단지 이력'도 이것을 같이 쓴다 — 예전엔 물건정보가 따로 cachePlaceHistory 에 같은 시군구 이력을 또 저장했다(2026-12-02 하나로). force — 저장본을 건너뛰고 새로 */
export const loadDistrictHistory = (lawdCd5: string, propertyType: CasePropertyType, years: number, force = false) => loadDistrict(lawdCd5, propertyType, years, force);
const loadDistrict = async (lawdCd5: string, propertyType: CasePropertyType, years: number, force = false) => {
  const key = cacheKey(lawdCd5, propertyType, `y${years}e`);   // e — 국토부 'HTTP 에러'가 '정상 0건'으로 들어간 묶음을 버리고 새로(2026-11-29). d — 아파트 동(aptDong)을 더한 뒤(2026-11-11)   // d — 아파트 동(aptDong)을 더한 뒤(2026-11-11). 달 문서(cacheTradeMonth)는 원본 그대로라 국토부를 다시 부르지 않고 새로 편다
  type Payload = Awaited<ReturnType<typeof fetchPlaceHistory>>;
  // ① 이 브라우저 → ② DB(조각으로 나눠 둔 것, 다른 기기 · 다른 사람이 받아 둔 것) → ③ 국토부에서 새로(194번쯤). 하루 지나면 새로
  // 대문 숫자(모아 둔 실거래 · 단지) — 불러온 시군구를 하루 한 번 집계에 더한다(services/landingStats)
  const statKey = cacheKey(lawdCd5, propertyType);
  // 전월세를 못 받은 채 저장된 것(rentMissed — 키 미등록 403 때)은 다시 받는다. 매매 달은 달 문서(cacheTradeMonth)에서 바로 와 국토부를 거의 안 부른다.
  // 예전엔 하루 동안 그대로 써서, 전월세 키가 풀린 뒤에도 상록구 아파트 전월세가 0건으로 보였다(2026-11-10)
  const whole = (v: Payload | null) => !!v && !(v.rentMissed ?? 0);
  const local = force ? null : await browserCacheGet<Payload>(`place_${key}`, CACHE_TTL.place);
  if (whole(local)) { void noteDistrictStats(statKey, local!); return local!; }
  const shared = force ? null : await readChunkedCache<Payload>('cachePlaceHistoryV2', key, CACHE_TTL.place);
  if (whole(shared)) { void browserCachePut(`place_${key}`, shared); void noteDistrictStats(statKey, shared!); return shared!; }
  const fresh = await fetchPlaceHistory({ lawdCd5, propertyType, years });
  if (fresh.missedMonths === 0) void noteDistrictStats(statKey, fresh);
  // 매매를 몇 달이라도 못 받았으면 남기지 않는다 — 덜 받은 값이 하루 동안 굳는다.
  // 전월세만 못 받은 것(키 미등록 403 — 아파트 전월세)은 매매까지 버리지 않는다: 예전엔 그 탓에 아파트는 열 때마다 1년치를 다시 받았다(2026-11-10)
  if ((fresh.tradeMissed ?? fresh.missedMonths) === 0) {
    void browserCachePut(`place_${key}`, fresh);
    void writeChunkedCache('cachePlaceHistoryV2', key, fresh);
  }
  return fresh;
};

/** 유사물건 · 조건분석 거르기 — 기간(시작~종료일자, 기간선택 개월) · 면적(평) · 건축년도. 빈 칸은 전체 */
export type TradeRange = { months: number; from: string; to: string; areaMin: string; areaMax: string; buildMin: string; buildMax: string };
export const RANGE_MONTHS = [1, 3, 6, 12];
const PY = 3.305785;
const num = (v: string) => Number(String(v ?? '').replace(/[^\d.]/g, '')) || 0;
export const matchRange = (r: CaseTradeRow, f: TradeRange): boolean => {
  const d = r.contractDate.replace(/\D/g, '');
  const from = f.from.replace(/\D/g, ''); const to = f.to.replace(/\D/g, '');
  if (from && d < from) return false;
  if (to && d > to) return false;
  const py = r.areaM2 / PY;
  if (num(f.areaMin) > 0 && py < num(f.areaMin)) return false;
  if (num(f.areaMax) > 0 && py > num(f.areaMax)) return false;
  if (num(f.buildMin) > 0 && !((r.buildYear ?? 0) >= num(f.buildMin))) return false;
  if (num(f.buildMax) > 0 && !((r.buildYear ?? 9999) <= num(f.buildMax))) return false;
  return true;
};

/** 호수 → 층 — '402' 는 4층, '1203' 은 12층. 세 자리 · 네 자리 숫자가 아니면 0(모름) */
export const floorOfHo = (ho: string): number => (/^\d{3,4}$/.test(ho) ? Math.floor(Number(ho) / 100) : 0);

/**
 * 경매지번 실거래가 — 그 건물 거래 중 이 호실과 면적이 가장 가까운 것, 같으면 가장 최근.
 * 같은 평형이 있으면 그것이, 없으면 평수가 조금 다른 같은 건물 거래가 선다(정의: 같은 건물 같은 평형 → 비슷한 평형).
 * 층(baseFloor)을 주면 같은 평형 · 같은 층이 맨 앞이다 — 웹 손품조사만 넘긴다.
 * 이 호실 면적을 모르면 가장 최근 거래.
 */
export const pickCaseTrade = (rows: CaseTradeRow[], kinds: Array<CaseTradeRow['kind']>, baseAreaM2: number, baseFloor = 0): CaseTradeRow | null => {
  const list = rows.filter((r) => kinds.includes(r.kind) && r.price > 0);
  if (list.length === 0) return null;
  // 0.05㎡ 안쪽은 같은 평형으로 본다(신고 면적 소수 끝자리 차이)
  const gap = (r: CaseTradeRow) => (baseAreaM2 > 0 && r.areaM2 > 0 ? Math.max(0, Math.abs(r.areaM2 - baseAreaM2) - 0.05) : 0);
  const latest = (a: CaseTradeRow[]) => a.reduce((best, r) => (r.contractDate > best.contractDate ? r : best));
  // 1순위 — 같은 평형에 같은 층. 실거래 자료엔 호수가 없어 같은 층 같은 평형 옆집일 수도 있다
  if (baseFloor && baseAreaM2 > 0) {
    const same = list.filter((r) => r.areaM2 > 0 && gap(r) === 0 && Number(r.floor) === baseFloor);
    if (same.length) return latest(same);
  }
  return list.reduce((best, r) => {
    const d = gap(r) - gap(best);
    if (d < 0) return r;
    if (d > 0) return best;
    return r.contractDate > best.contractDate ? r : best;
  }, list[0]);
};

/** 국토부 자료를 화면이 쓰는 한 줄 꼴로 편다 */
const toRows = (data: Awaited<ReturnType<typeof fetchPlaceHistory>>): CaseTradeRow[] => [
  // 계약해제는 없던 거래다 — 표 · 자동 판단 · 평균 어디에도 넣지 않는다(정상거래 · 직거래만)
  ...data.trades.filter((r) => !r.cancelled).map((r) => ({
    // 해제가 직거래보다 세다 — 해제된 계약은 거래유형과 상관없이 없던 거래다
    kind: (r.cancelled ? '계약해제' : (r.dealType === '직거래' ? '직거래' : '매매')) as CaseTradeRow['kind'],
    deal: (r.dealType === '직거래' ? '직거래' : r.dealType === '중개거래' ? '중개' : undefined) as CaseTradeRow['deal'],
    contractDate: r.contractDate,
    amount: won(r.price),
    price: r.price,
    areaM2: r.areaM2,
    floor: r.floor,
    umdNm: r.umdNm,
    name: r.apartmentName ?? '',
    jibun: r.jibun ?? '',
    buildYear: r.buildYear,
    ...(r.dong ? { dong: r.dong } : {}),
    ...(r.rgstDate ? { rgstDate: r.rgstDate } : {}),
  })),
  // 전월세는 국토부가 '만원'으로 준다 — 매매(원)와 한 칸에 서니 원으로 맞춰 적는다
  ...data.rents.map((r) => ({
    kind: r.kind as CaseTradeRow['kind'],
    contractDate: r.contractDate,
    amount: r.monthlyRent > 0
      ? `보 ${won(r.deposit * 10000)} / 월 ${won(r.monthlyRent * 10000)}`
      : `보 ${won(r.deposit * 10000)}`,
    price: r.deposit * 10000,
    ...(r.monthlyRent > 0 ? { monthly: r.monthlyRent * 10000 } : {}),
    areaM2: r.areaM2,
    floor: r.floor,
    umdNm: r.umdNm,
    name: r.apartmentName ?? '',
    jibun: r.jibun ?? '',
    buildYear: r.buildYear,
  })),
].sort((a, b) => b.contractDate.localeCompare(a.contractDate));

/**
 * 그 자리의 거래만 고른다 — 물건 상세(손품+현장)와 같은 규칙.
 * 단지명이 들어 있거나, 동+지번이 맞으면 이 자리의 거래다.
 * 호수는 쓰지 않는다 — 국토부 거래 자료에는 동·호가 아예 없다.
 */
export const pickHere = (
  rows: CaseTradeRow[],
  where: { umdNm?: string; lot?: string; name?: string },
): CaseTradeRow[] => {
  const lot = squash(where.lot ?? '');
  const dong = squash(where.umdNm ?? '');
  const name = squash(where.name ?? '');
  if (!lot && !name) return [];
  return rows.filter((r) => {
    if (dong && squash(r.umdNm) !== dong) return false;
    if (lot && squash(r.jibun) === lot) return true;
    const n = squash(r.name);
    return !!name && n.length > 1 && n.includes(name);
  });
};

export interface AnalyzeOverrides {
  /** 카카오가 엉뚱한 구를 집었을 때 손으로 고른 값 */
  lawdCd5?: string;
  umdNm?: string;
  lot?: string;
  /** 지번 대신 단지명으로 찾을 때 */
  name?: string;
  /** 동 전체만(시세예측 지역으로 — 기준 물건 없이 그 동 거래만, 2026-11-29) */
  dongOnly?: boolean;
}

/**
 * 주소 한 줄 → 지역 · 공동주택가 · 그 지번의 실거래.
 * 고친 값(overrides)이 있으면 그쪽이 이긴다 — 주소 해석이 틀렸을 때 쓴다.
 */
export const analyzeAddress = async (
  input: { address: string; propertyType: CasePropertyType; years: number },
  overrides: AnalyzeOverrides = {},
): Promise<CaseTradeResult> => {
  const hit = await lookupAddress(input.address, { withPrice: true });
  const empty: CaseTradeResult = {
    region: hit.region, parts: hit.parts, price: hit.price,
    baseAreaM2: hit.price?.areaM2 ?? 0,
    rows: [], dongRows: [], scanned: 0, missedMonths: 0,
  };
  const lawdCd5 = overrides.lawdCd5 || hit.region?.lawdCd5 || '';
  if (!/^\d{5}$/.test(lawdCd5)) {
    return { ...empty, error: '주소에서 지역을 찾지 못했습니다 — 직접 고르기로 지역을 골라 주세요.' };
  }
  const lot = overrides.lot ?? hit.parts.lot;
  const name = overrides.name ?? '';
  if (!lot && !name && !overrides.dongOnly) {
    return { ...empty, error: '주소에 지번이 없습니다 — 지번이나 단지명을 적어 주세요.' };
  }
  try {
    const data = await loadDistrict(lawdCd5, input.propertyType, input.years);
    const rows = toRows(data);
    const dong = squash(overrides.umdNm ?? hit.region?.dong ?? '');
    return {
      ...empty,
      rows: pickHere(rows, { umdNm: overrides.umdNm ?? hit.region?.dong, lot, name }),
      // 동을 안 고른 지역으로 조회(시군구만, 2026-12-05 사용자) — 시군구 전체
      dongRows: dong ? rows.filter((r) => squash(r.umdNm) === dong) : overrides.dongOnly ? rows : [],
      allRows: rows,
      scanned: rows.length,
      missedMonths: data.missedMonths,
      // 매매를 못 받은 달이 있으면 알린다 — 조용히 비면 거래가 줄어든 것처럼 보였다(2026-11-29)
      ...((data.tradeMissed ?? data.missedMonths) > 0 ? { error: `국토부 자료 ${data.tradeMissed ?? data.missedMonths}개월을 받지 못했습니다(국토부 응답 오류) — 거래 수가 실제보다 적게 보입니다. 잠시 뒤 다시 조회해 주세요.` } : {}),
    };
  } catch (err) {
    return { ...empty, error: userMessage(err) };
  }
};
