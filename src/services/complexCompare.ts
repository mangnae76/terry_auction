// 단지 입지비교 — 같은 동의 다른 아파트 단지를 내 물건과 같은 입지조건 · 같은 규칙으로 등수를 매기고,
// 같은 평형(전용면적)의 최근 12개월 평균 전세가 · 매매가를 옆에 둔다(2026-11-10 시안 그대로, 웹 손품조사 · 아파트만).
//  · 입지등수 — 조건마다 가장 가까운 시설까지 거리: 도보 5분(400m) 안 1등 · 10분(800m) 안 2등 · 그 밖 3등. 물건상세 '실사용자 + 입지등수'와 같은 규칙
//  · 주변시설 — 카카오 장소검색(단지 좌표에서 1km). 단지마다 한 번 받아 이 브라우저(30일)와 DB(cacheNearby)에 둔다
//  · 전세 · 매매 — DB 에 받아 둔 국토부 실거래. 단지마다 내 전용면적과 가장 가까운 평형 하나(±5㎡ 안)만, 짐작한 값은 넣지 않는다
import { toRaw } from 'vue';
import type { CaseTradeRow } from './caseTradeAnalysis';
import { fetchNearbyEnvironment, type NearbyEnvironment, type NearbyPlace } from './kakaoNearby';
import { geocodeAddress } from './routeOptimizer';
import { browserCacheGet, browserCachePut } from './browserCache';
import { cacheKey, readCache, writeCache } from './marketCache';
import { buildingNameOf, buildingYearOf, groupByBuilding } from './buildingGroup';

/** 입지조건별로 어느 주변시설을 보는지 — 물건상세 입지등수와 이 비교가 같이 쓴다(여기 한 줄만 고치면 기준이 바뀐다).
 *  입지조건에서 '일자리'는 뺐다 — 교통이 편하면 일자리 접근성도 좋다(2026-11-10). 남은 조건은 모두 거리로 잰다 */
export const LOCATION_SOURCES: Record<string, Array<keyof NearbyEnvironment>> = {
  교통: ['subway', 'busStop'],
  // 인프라 = 큰 병원 · 큰 공원 · 상업지역(도시계획 용도지역). 마트 · 음식점 · 학원 같은 작은 가게는 뺐다(2026-11-10 사용자 기준)
  // 상권은 인프라 칸 안에서 따로 잰다 — 인프라 점수 = (병원 · 공원 · 상업지 · 시장 중 최고 + 상권) ÷ 2. 후보로만 두면 더 가까운 공원에 밀려 점수에 안 쓰였다(2026-12-05 사용자 '상권도 점수화', AuctionDetailPage cmpRows)
  인프라: ['hospital', 'bigPark', 'commercialZone', 'market'],   // 전통시장 — 중장년 · 노년층(2026-11-11). 상권(상가 모인 곳) — 2026-12-05 사용자 '상권은 인프라에 속한다, 점수화'
  공원: ['park'],
  유치원: ['daycare'],
  초등학교: ['school'],
  // 학원가 — 지도 학원 도형과 같은 묶음(academyMap: 학원끼리 100m 안 · 5곳 이상). 거리는 가장 가까운 실제 학원까지(2026-12-02). 학원 수 비율은 그대로(10곳 미만 0%)
  학원가: ['academyCluster'],
};
/** 도보 1분 ≈ 80m. 5분 안쪽 1등, 10분 안쪽 2등, 그 밖 3등 */
export const WALK_M_PER_MIN = 80;
/** 길 따라 돌아가는 몫 — 직선거리 × 1.5 를 걷는 거리로 본다(2026-11-11 사용자가 지도 거리재기로 잰 값: 안산파크푸르지오→중앙역 769m → 1.15km(1.50), 예술인→중앙역 808m → 1.12km(1.39)).
 *  TMAP 보행자 경로를 붙이면 이 배수 대신 실제 거리로 바꾼다 */
export const WALK_DETOUR = 1.5;
/** 직선거리(m) → 걸어서 몇 분(길 따라) */
export const walkMinOf = (m: number) => (m * WALK_DETOUR) / WALK_M_PER_MIN;
export const rankFromMeters = (m: number) => { const min = walkMinOf(m); return min <= 5 ? 1 : min <= 10 ? 2 : 3; };

/** ===== 입지점수 비율 — 절대 기준(2026-11-12 사용자 확정, 바꾸지 않는다) =====
 *  점수 = 거리 점수 × 비율. 역은 노선, 학원가는 학원 수로 같은 거리라도 값이 다르다 */
/** 역 노선 — 서울 직결 급행 · 광역 100% · 서울 지하철 · 서울 직결 전철 90% · 지역 지하철 60% · 경전철 50%. 환승역은 노선마다 따로 오고 그중 높은 쪽을 쓴다 */
export const stationLineRatio = (text: string): number => {
  const t = String(text ?? '').replace(/\s+/g, '');
  if (/인천(지하철)?2호선|우이신설|신림선|김포골드|의정부경전철|에버라인|경전철/.test(t)) return 0.5;
  if (/GTX|공항철도|신분당선|KTX|SRT/i.test(t)) return 1;
  if (/인천(지하철)?1호선|부산|대구|광주|대전|도시철도/.test(t)) return 0.6;
  if (/[1-9]호선|경의중앙|수인분당|분당선|경춘선|서해선|경강선/.test(t)) return 0.9;
  return 0.6;
};
/** 버스정류장 — 역보다 낮게(경전철 아래) */
export const BUS_RATIO = 0.4;
/** 학원가 학원 수 — 10곳 미만 학원가 아님 · 10~20 40% · 21~50 60% · 51~100 80% · 101~200 90% · 200 넘음 100% */
export const academyRatio = (n: number) => (n < 10 ? 0 : n <= 20 ? 0.4 : n <= 50 ? 0.6 : n <= 100 ? 0.8 : n <= 200 ? 0.9 : 1);
/** 상권 상가 수 — 10곳 이하 40% · 11~50 60% · 51~300 80% · 301~1,000 90% · 1,000 넘음 100%(지도 상권 색 단계와 같은 구간, 2026-12-05) */
export const tradeRatio = (n: number) => (n <= 10 ? 0.4 : n <= 50 ? 0.6 : n <= 300 ? 0.8 : n <= 1000 ? 0.9 : 1);
/** '상권 · ○○ · 상가 123곳' → 123 */
export const tradeCountOf = (name: string) => Number((String(name ?? '').match(/상가\s*([\d,]+)곳/)?.[1] ?? '0').replace(/,/g, ''));
/** '학원가 · 학원 123곳' → 123 */
export const academyCountOf = (name: string) => Number((String(name ?? '').match(/학원\s*([\d,]+)곳/)?.[1] ?? '0').replace(/,/g, ''));
/** 시설 하나의 비율 — 역 · 버스 · 학원가만, 나머지는 1 */
export const placeRatio = (p: { src?: string; name: string; category?: string }) => (p.src === 'subway' ? stationLineRatio(`${p.name} ${p.category ?? ''}`)
  : p.src === 'busStop' ? BUS_RATIO : p.src === 'academyCluster' ? academyRatio(academyCountOf(p.name)) : p.src === 'tradeZone' ? tradeRatio(tradeCountOf(p.name)) : 1);
/** 그 조건에서 점수가 가장 높은 한 곳 — 거리 점수 × 비율(같으면 가까운 곳). 가까운 경전철역보다 조금 먼 공항철도역이 높을 수 있다 */
type BestPlace = NearbyPlace & { src: keyof NearbyEnvironment; ratio: number };
/** b 가 a 보다 나은가 — 점수(거리 점수 × 비율)가 높거나, 같으면 더 가까운 곳. 완전히 같으면 앞의 것 */
const beatsPlace = (b: BestPlace, a: BestPlace, score: (m: number) => number) => { const sa = score(a.distanceMeters) * a.ratio; const sb = score(b.distanceMeters) * b.ratio; return sb > sa || (sb === sa && b.distanceMeters < a.distanceMeters); };
/** 시설 묶음(배열) 하나의 가장 나은 곳 — 배열마다 기억해 둔다. 입지 후보가 수백 곳이라 다시 계산될 때마다 모두 새로 훑어 1초 가까이 걸렸다(2026-12-06 속도). 값 · 순서는 예전과 같다 */
const bestMemo = new WeakMap<(m: number) => number, WeakMap<object, { k: string; n: number; v: BestPlace | null }>>();
const bestOfSource = (arr: NearbyPlace[] | undefined, k: keyof NearbyEnvironment, score: (m: number) => number): BestPlace | null => {
  if (!arr || !arr.length) return null;
  const raw = toRaw(arr) as NearbyPlace[];
  let memo = bestMemo.get(score); if (!memo) { memo = new WeakMap(); bestMemo.set(score, memo); }
  const hit = memo.get(raw); if (hit && hit.k === k && hit.n === raw.length) return hit.v;
  let best: BestPlace | null = null;
  for (const p0 of raw) {
    const p = toRaw(p0); if (!(Number(p.distanceMeters) > 0)) continue;
    const c: BestPlace = { ...p, src: k, ratio: placeRatio({ ...p, src: k }) };
    if (!best || beatsPlace(c, best, score)) best = c;
  }
  memo.set(raw, { k, n: raw.length, v: best });
  return best;
};
export const bestPlaceOf = (env: NearbyEnvironment | null | undefined, cond: string, score: (m: number) => number): BestPlace | null => {
  const keys = LOCATION_SOURCES[cond];
  if (!env || !keys) return null;
  let best: BestPlace | null = null;
  for (const k of keys) { const b = bestOfSource(env[k], k, score); if (b && (!best || beatsPlace(b, best, score))) best = b; }
  return best;
};
/** 비율 이름 — 팝업 '× 90%' 옆 글 */
export const placeRatioLabel = (src?: string) => (src === 'subway' ? '노선' : src === 'busStop' ? '버스' : src === 'academyCluster' ? '학원 수' : src === 'tradeZone' ? '상가 수' : '');

/** 그 조건에서 가장 가까운 한 곳 — 없으면 null(1km 안에 없음). src 는 어느 시설 묶음에서 왔는지(지도 그림 · 색) */
export const nearestPlaceOf = (env: NearbyEnvironment | null | undefined, cond: string): (NearbyPlace & { src: keyof NearbyEnvironment }) | null => {
  const keys = LOCATION_SOURCES[cond];
  if (!env || !keys) return null;
  const all = keys.flatMap((k) => (env[k] ?? []).map((p) => ({ ...p, src: k }))).filter((p) => Number(p.distanceMeters) > 0);
  return all.length ? all.reduce((a, b) => (b.distanceMeters < a.distanceMeters ? b : a)) : null;
};
/** 시설 묶음마다 그림 · 색 — 지도 도구 막대 '주변'(components/KakaoMapTools NEAR_KINDS)과 같은 그림 · 색 */
export const PLACE_ICON: Partial<Record<keyof NearbyEnvironment, { ic: string; color: string; label: string }>> = {
  school: { ic: '🏫', color: '#7c3aed', label: '초등학교' },
  daycare: { ic: '🧒', color: '#a855f7', label: '어린이집' },
  academy: { ic: '📚', color: '#6d28d9', label: '학원' },
  academyCluster: { ic: '📚', color: '#6d28d9', label: '학원가' },
  tradeZone: { ic: '🏪', color: '#f2913d', label: '상권' },
  subway: { ic: '🚇', color: '#2563eb', label: '지하철' },
  busStop: { ic: '🚌', color: '#0891b2', label: '버스정류장' },
  mart: { ic: '🛒', color: '#ea580c', label: '마트' },
  hospital: { ic: '🏥', color: '#dc2626', label: '병원' },
  commerce: { ic: '🍽', color: '#d97706', label: '상권' },
  park: { ic: '🌳', color: '#15803d', label: '공원' },
  bigPark: { ic: '🌳', color: '#15803d', label: '공원' },
  commercialZone: { ic: '🏬', color: '#ea580c', label: '상업지역' },
  market: { ic: '🧺', color: '#c2410c', label: '전통시장' },
};

export type ComplexNearby = { lat: number; lng: number; env: NearbyEnvironment };
const NEARBY_TTL = 30 * 24 * 60 * 60 * 1000;
/** 주소 하나의 좌표만 — 반경 범위로 단지를 고를 때(주변시설은 범위 안 단지만 받는다). 이 브라우저 → DB → 카카오 순 */
export const complexPointOf = async (address: string): Promise<{ lat: number; lng: number } | null> => {
  const key = cacheKey('pt', address);
  const local = await browserCacheGet<{ lat: number; lng: number }>(key, NEARBY_TTL);
  if (local) return local;
  const shared = await readCache<{ lat: number; lng: number }>('cacheNearby', key, NEARBY_TTL);
  if (shared) { void browserCachePut(key, shared); return shared; }
  const p = await geocodeAddress(address, { quick: true }).catch(() => null);
  if (!p) return null;
  const out = { lat: p.lat, lng: p.lng };
  void browserCachePut(key, out); void writeCache('cacheNearby', key, out);
  return out;
};
/** 두 점 사이 직선거리(m) */
export const metersBetween = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const kx = 111320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot((a.lng - b.lng) * kx, (a.lat - b.lat) * 110540);
};
/** 주소 하나의 좌표 + 주변시설 — 이 브라우저 → DB → 카카오 순. 못 찾으면 null */
export const complexNearbyOf = async (address: string): Promise<ComplexNearby | null> => {
  const key = cacheKey('nb5', address);   // nb5 — 학원가를 지도 학원 도형과 같은 100m 묶음 · 가장 가까운 실제 학원까지로(2026-12-02)   // nb4 — 인프라에 전통시장을 더한 뒤(2026-11-11)   // nb3 — 인프라(큰 공원 · 상업지역) · 학원가(밀집)를 더한 뒤
  const local = await browserCacheGet<ComplexNearby>(key, NEARBY_TTL);
  if (local) return withTradeZone(local);
  const shared = await readCache<ComplexNearby>('cacheNearby', key, NEARBY_TTL);
  if (shared) { void browserCachePut(key, shared); return withTradeZone(shared); }
  const p = await geocodeAddress(address, { quick: true }).catch(() => null);
  if (!p) return null;
  const env = await fetchNearbyEnvironment(p.lat, p.lng, 1000);
  const out = { lat: p.lat, lng: p.lng, env };
  void browserCachePut(key, out);
  void writeCache('cacheNearby', key, out);
  return withTradeZone(out);
};
/** 상권(상가 모인 곳) — 파일 자료라 저장해 둔 주변시설에 없으면 그때 셈해 붙인다(카카오를 다시 부르지 않는다). 1km 밖이면 없음 */
const withTradeZone = async (o: ComplexNearby): Promise<ComplexNearby> => {
  if (o.env?.tradeZone) return o;
  const tradeZone = await import('./locZones').then((m) => m.tradeZonePlaces(o.lat, o.lng)).catch(() => []);
  return { ...o, env: { ...o.env, tradeZone } };
};

export type CompareComplex = {
  /** 같은 동 안의 지번 — 단지 하나 */
  jibun: string;
  name: string;
  umdNm: string;
  /** 이 단지에서 고른 평형(전용면적) */
  area: number;
  /** 최근 12개월 평균(원) — 거래가 없으면 0 */
  jeonseAvg: number;
  saleAvg: number;
  /** 그 평형의 최근 12개월 전세 · 매매 줄(새것부터) */
  deals: CaseTradeRow[];
  /** 건축년도(국토부 실거래의 건축년도 — 사용승인 해). 모르면 0 */
  buildYear: number;
  mine: boolean;
  /** 경매 물건(운영진 손품조사1) — 실거래가 없어도 입지 순위에 넣는다. 법원 경매 취득은 거래신고 대상이 아니라 실거래에 안 나온다(2026-12-05) */
  auc?: boolean;
};

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const t2 = (n: number) => Math.floor(n * 100 + 1e-6) / 100;
const squash = (s: string) => String(s ?? '').replace(/\s+/g, '');

/** 실거래 → 단지 목록. 단지마다 내 전용면적과 가장 가까운 평형(±tol㎡ 안, 기본 5) 하나, 그 평형의 전세 · 매매가 한 건이라도 있어야 넣는다.
 *  fromYmd8 — 이 날짜(YYYYMMDD)부터의 거래만(조회일부터 12개월) */
/** range — 전용 면적 범위(㎡)를 직접 주면 tol 대신 그 안에서 가장 가까운 평형(매매수요 면적 막대, 2026-11-12) */
export const complexesOf = (rows: CaseTradeRow[], myArea: number, myJibun: string, fromYmd8: string, tol = 5, myUmd = '', range?: { lo: number; hi: number }): CompareComplex[] => {
  // 건물 묶기 · 이름 · 연식은 건물랭킹과 같은 한 벌(services/buildingGroup)
  const by = groupByBuilding(rows, (r) => ['매매', '직거래', '전세'].includes(r.kind) && r.contractDate.replace(/\D/g, '') >= fromYmd8);
  const out: CompareComplex[] = [];
  by.forEach((list) => {
    // 평형은 전용면적 소수 둘째 자리까지(버림 — 화면 trunc2 와 같게) 같은 것끼리
    const areas = [...new Set(list.map((r) => t2(r.areaM2)))];
    const near = areas.filter((a) => (range ? a >= range.lo - 1e-6 && a <= range.hi + 1e-6 : Math.abs(a - myArea) <= tol)).sort((a, b) => Math.abs(a - myArea) - Math.abs(b - myArea))[0];
    if (near === undefined) return;
    const same = list.filter((r) => t2(r.areaM2) === near).sort((a, b) => b.contractDate.localeCompare(a.contractDate));
    out.push({
      jibun: list[0].jibun, name: buildingNameOf(list), umdNm: list[0].umdNm, area: near,
      jeonseAvg: avg(same.filter((r) => r.kind === '전세').map((r) => r.price)),
      saleAvg: avg(same.filter((r) => r.kind !== '전세').map((r) => r.price)),
      // 선정물건 — 지번이 같고(동까지 주면 동도 같아야 — 반경 범위에선 다른 동의 같은 지번이 섞인다)
      deals: same, mine: squash(list[0].jibun) === squash(myJibun) && (!myUmd || squash(list[0].umdNm) === squash(myUmd)),
      // 단지 안에서 가장 많이 적힌 건축년도(동마다 다를 수 있다 — 가장 흔한 해)
      buildYear: buildingYearOf(list),
    });
  });
  return out;
};
