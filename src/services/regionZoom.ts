// 줌아웃 지역 카드 — 랭킹지도처럼 지도를 멀리 보면 시군구 · 시도 단위로 거래건수 · 평당가 · 평균 실거래가를 묶어 보인다(2026-12-04 사용자).
// 랭킹지도(TradeStatsPage) · 손품조사 · 손품조사1 지도(SonpumPricePage)가 같은 단계 기준과 같은 묶음 셈을 쓴다.
import { fetchTradeVolumeStats, histAdd, histMedian, tradeWindowOf, type PropertyType } from './publicDataApi';
import { districtsOf } from './regionCodes';
import { geocodeAddress } from './routeOptimizer';
import { runLimited } from '../utils/runLimited';

/** 카카오 지도 단계 — DONG(250m) 이상이면 그 시군구 동 카드 전부(거래량 등수), GU 이상이면 시군구 묶음, SIDO 이상이면 시도 하나(2026-12-04 사용자) */
export const DONG_LEVEL = 5;
export const GU_LEVEL = 7;
export const SIDO_LEVEL = 10;
/** 시도 카드는 32km(12단계)까지 — 더 멀면 걷는다(2026-12-04 사용자 '1km~4km 구, 8km~32km 시도') */
export const MAX_LEVEL = 12;
export type ZoomUnitKind = 'sido' | 'gu' | 'dong';
export const zoomUnitOf = (level: number): ZoomUnitKind => (level >= SIDO_LEVEL ? 'sido' : level >= GU_LEVEL ? 'gu' : 'dong');
export type { PropertyType };

/** 한 지역 묶음 — 건수 · 매매가 합 · 평당가 합(랭킹지도와 같은 셈: 평균 = 합 ÷ 건수) */
export type RegionSum = { key: string; count: number; ps: number; pc: number; us: number; uc: number; /** 정상거래 전용 평단가 · 금액 분포(만원) — 카드 중간값 */ uh?: Record<string, number>; ph?: Record<string, number>; /** 시군구 묶음일 때 — 그 안 동 이름들(경계를 시군구 색으로 묶어 칠할 때) */ dongs?: string[] };
export const avgPrice = (u: RegionSum) => (u.pc > 0 ? u.ps / u.pc : 0);
export const avgUnit = (u: RegionSum) => (u.uc > 0 ? u.us / u.uc : 0);
/** 동 카드 값 = 그 동 거래 전체의 중간값(원) — 평균 대신(2026-12-06 사용자 '빌라 전체의 중간값'). 분포가 없으면 평균 */
export const medPrice = (u: RegionSum) => { const m = histMedian(u.ph); return m > 0 ? m * 1e4 : avgPrice(u); };
export const medUnit = (u: RegionSum) => { const m = histMedian(u.uh); return m > 0 ? m * 1e4 : avgUnit(u); };

const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const monthsOf = (from: string, to: string) => {
  const out: string[] = []; let y = Number(from.slice(0, 4)); let m = Number(from.slice(5, 7));
  const ey = Number(to.slice(0, 4)); const em = Number(to.slice(5, 7));
  while (y < ey || (y === ey && m <= em)) { out.push(`${y}${String(m).padStart(2, '0')}`); m += 1; if (m > 12) { m = 1; y += 1; } }
  return out;
};

/** 시군구 하나의 동마다 매매 묶음 — 조회 기간(오늘부터 거꾸로 n달) · 종류 · 매매만. 같은 조건은 거래 랭킹 쪽이 30분 기억한다 */
export const guDongSums = async (sido: string, d: { label: string; lawdCode: string }, propertyType: PropertyType, months: number): Promise<RegionSum[]> => {
  const w = tradeWindowOf(Date.now(), months); const from = isoOf(w.start); const to = isoOf(w.end); const dealYmdList = monthsOf(from, to);
  const r = await fetchTradeVolumeStats({ keyword: `${sido} ${d.label}`, lawdCode: d.lawdCode, dealYmd: dealYmdList[0], dealYmdList, propertyType, dealKind: 'sale', dateFrom: from, dateTo: to });
  return r.rows.filter((x) => x.count > 0).map((x) => ({ key: x.region, count: x.count, ps: x.priceSum, pc: x.priceCount, us: x.unitSum ?? 0, uc: x.unitCount ?? 0, uh: x.unitHist, ph: x.priceHist }));
};
/** 그 시도 시군구마다 매매 묶음. 같은 조건은 한 번만 받는다(창 안) */
const memo = new Map<string, Promise<RegionSum[]>>();
export const sidoGuSums = (sido: string, propertyType: PropertyType, months: number): Promise<RegionSum[]> => {
  const key = `${sido}|${propertyType}|${months}`;
  const hit = memo.get(key); if (hit) return hit;
  const p = (async () => {
    const out: RegionSum[] = [];
    await runLimited(districtsOf(sido), 4, async (d) => {
      try {
        const rows = await guDongSums(sido, d, propertyType, months);
        const u = { ...sumAll(d.label, rows), dongs: rows.map((x) => (x.key.startsWith(`${d.label} `) ? x.key.slice(d.label.length + 1) : x.key)) };
        if (u.count > 0) out.push(u);
      } catch { /* 그 시군구만 빠진다 */ }
    });
    if (!out.length) memo.delete(key);
    return out;
  })();
  memo.set(key, p);
  return p;
};
/** 시도 하나로 합친 것 */
export const sumAll = (key: string, xs: RegionSum[]): RegionSum => xs.reduce<RegionSum>((a, u) => ({ key, count: a.count + u.count, ps: a.ps + u.ps, pc: a.pc + u.pc, us: a.us + u.us, uc: a.uc + u.uc, uh: histAdd(a.uh, u.uh), ph: histAdd(a.ph, u.ph) }), { key, count: 0, ps: 0, pc: 0, us: 0, uc: 0 });

/** 지역 자리 — 시군구 · 시도 이름을 주소 찾기로(한 번 찾은 것은 주소 찾기 쪽이 기억) */
const spotMemo = new Map<string, Promise<{ lat: number; lng: number } | null>>();
export const regionSpot = (addr: string) => {
  let p = spotMemo.get(addr);
  if (!p) { p = geocodeAddress(addr).then((g) => (g ? { lat: g.lat, lng: g.lng } : null)).catch(() => null); spotMemo.set(addr, p); }
  return p;
};

/** 영역 색 — 밝은 파랑 다섯 단계(낮음 → 높음). 랭킹지도 · 손품조사 지도가 같이 쓴다(2026-12-04 사용자 '탁하다, 화사한 블루톤') */
export const REGION_FILL = ['#e3f0ff', '#b9d8ff', '#86baff', '#4e95fb', '#1f6ff0'];
/** 값들을 같은 수씩 다섯 단계로 나누는 경계 넷 — 둘보다 적으면 빈 배열(한 색) */
export const fillBins = (vals: number[]): number[] => {
  const v = vals.filter((x) => x > 0).sort((a, b) => a - b);
  if (v.length < 2) return [];
  return [1, 2, 3, 4].map((i) => v[Math.min(v.length - 1, Math.floor((v.length * i) / 5))]);
};
export const fillIdx = (bins: number[], v: number) => { if (!bins.length) return 3; let i = 0; while (i < bins.length && v >= bins[i]) i += 1; return Math.min(i, 4); };
