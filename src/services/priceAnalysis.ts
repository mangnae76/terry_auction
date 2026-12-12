// 손품조사 › 가격분석 — 반경 · 유사도로 고른 근처 거래로 「실거래가 예상」을 낸다.
//
// 실거래가 예상 = 유사 매매 평당가 평균 × 선정물건 전용평. 중간값 · 최저 · 최고도 거래마다 선정물건 크기로 바꾼 값.
// 같은 건물(경매지번) 거래는 반경 · 유사 조건과 상관없이 늘 넣는다.
// 화면이 아니라 여기에 둔 까닭: 셈은 시험으로 지키고, 화면(SonpumPricePage)은 그리기만 한다.
import { dongCanon } from './dongName';
import type { CaseTradeRow } from './caseTradeAnalysis';
import type { ApartUnit } from './vworldApi';
import type { MarketPicks } from '../types/auction';

export const PY = 3.305785;
/** 보증보험 전세 한도 — 공동주택가 × 126% */
export const HUG_RATE = 1.26;
/** 시세분석 → 선정물건 호실 예상가(손품조사, 2026-11-11 사용자 시안) — 표에서 고른 거래로 낸 예상가와 그 거래들 */
export type SonPriceOut = {
  kind: '매매' | '전세' | '월세';
  est: number;
  n: number;
  /** 고른 거래 평균 평당가(원/평) · 이 물건 전용 평 — 호실 예상가 '평균 평당가 × 전용 평 = 예상가' 공식 줄(2026-11-12 사용자) */
  avgPy?: number;
  myPy?: number;
  /** 중간값 — 고른 거래 평당가의 가운데 × 전용 평. medName 은 가운데 거래 하나(짝수면 '' — 가운데 두 건 평균) */
  med?: number;
  medPy?: number;
  medName?: string;
  /** 짝수일 때 가운데 두 건 이름('A · B') */
  medPair?: string;
  /** 층 단추 '같은 층' — 층은 이미 기준가에 담겨 단지 내 개별성의 층 보정을 0 으로 */
  sameFloor: boolean;
  /** 다른 단지 거래가 섞였나 — 섞이면 구역 내 개별성을 열어 보정 */
  other: boolean;
  /** umd · jibun — 다른 단지 K-apt 값(주차 · 승강기)을 찾는 데(2026-11-15) */
  rows: Array<{ same: boolean; name: string; dong?: string; floorNo: number; price: number; areaM2: number; perPy?: number; umd?: string; jibun?: string }>;
  /** 시세분석에서 엘베(있음 · 없음)로 걸렀나 · 건축 연도 범위로 걸렀나 — 걸렀으면 그 개별성은 이미 맞춰져 보정 0 */
  elevFiltered?: boolean;
  yearFiltered?: boolean;
  /** 저장 전 고른 값 — 손품결론 시세결론이 저장하기 전에도 바로 쓴다(경매지번 · 유사물건 실거래가 · 평균, 2026-11-15 사용자) */
  picks?: Partial<Pick<MarketPicks, 'caseSale' | 'simSale' | 'condSaleAvg' | 'condSalePerPy' | 'caseSaleAvg' | 'caseSalePerPy' | 'simSaleAvg' | 'simSalePerPy' | 'price'>>;
};
export const RADII = [100, 300, 500, 1000] as const;
export const PERIODS = [3, 6, 12, 24] as const;   // 3년은 뺐다(2026-11-02)
export const radText = (m: number) => (m >= 1000 ? `${m / 1000}km` : `${m}m`);
export const periodText = (m: number) => (m % 12 === 0 ? `${m / 12}년` : `${m}개월`);

/** 유사도 단계 — 면적 ±% · 건축 ±년 · 층 ±(0 = 일치, null = 안 봄). 참고 웹에서 확인한 값, 75 · 65 는 사이값 */
export const SIM_TABLE: Record<number, [number, number, number | null]> = {
  95: [2, 1, 0], 90: [5, 2, 0], 85: [8, 3, 1], 80: [10, 5, 1], 75: [12, 6, 1], 70: [15, 8, 2], 65: [18, 9, 2], 60: [20, 10, null],
};
export const SIM_STEPS = [60, 65, 70, 75, 80, 85, 90, 95];

/** 유사 조건 — 면적(㎡) 범위 · 건축년 범위 · 층(null = 안 봄, n = ±n층) */
/** elev — 웹 직접범위의 엘베 고르기(있음 · 없음). 엘베를 아직 모르는 줄은 거르지 않는다 */
export type PriceCond = { mMin: number; mMax: number; yMin: number; yMax: number; floor: number | null; elev?: 'yes' | 'no' | null };
export type Subject = { areaM2: number; year: number; floor: number };

export const simCond = (sim: number, me: Subject): PriceCond => {
  const [a, y, f] = SIM_TABLE[sim] ?? SIM_TABLE[80];
  return {
    mMin: Math.round(me.areaM2 * (1 - a / 100)), mMax: Math.round(me.areaM2 * (1 + a / 100)),
    yMin: me.year - y, yMax: me.year + y, floor: f,
  };
};
export const simDefText = (sim: number) => {
  const [a, y, f] = SIM_TABLE[sim] ?? SIM_TABLE[80];
  return `면적 ±${a}% · 건축 ±${y}년 · ${f === null ? '층 안 봄' : f === 0 ? '층 일치' : `층 ±${f}`}`;
};

/** 화면 한 줄 — 국토부 거래 + 거리 · 공시가 · 호수 · 엘베 */
export interface PriceRow extends CaseTradeRow {
  id: string;
  /** 거래 종류 묶음 — 직거래도 매매 */
  group: '매매' | '전세' | '월세';
  /** 선정물건에서 m. 좌표를 못 찾으면 null */
  dist: number | null;
  /** 같은 건물(경매지번) */
  same: boolean;
  /** 같은 층 · 같은 면적 호실의 공동주택가 — 못 찾으면 0 */
  pub: number;
  /** 같은 층 · 같은 면적 호실이 하나뿐일 때만 */
  ho: string;
  /** 승강기 수 — undefined 아직 모름, null 대장 조회 실패 */
  elev?: number | null;
  /** 매매 · 전세는 금액 ÷ 평, 월세는 월세 ÷ 평 */
  perPy: number;
  floorNo: number;
}

export const groupOf = (k: CaseTradeRow['kind']): PriceRow['group'] | null => (
  k === '매매' || k === '직거래' ? '매매' : k === '전세' ? '전세' : k === '월세' ? '월세' : null
);
export const floorNum = (f: string) => Number(String(f ?? '').replace(/[^\d-]/g, '')) || 0;
export const r4 = (w: number) => Math.round(w / 1e4) * 1e4;
export const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y); const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};

/** 공시가 · 호수 — 그 지번 호실 중 같은 층 · 같은 면적(±0.05㎡). 호수는 하나뿐일 때만, 공시가는 여럿이면 가운데 값 */
/** 동 이름 맞추기 — 한 규칙(services/dongName): '101동' · '101', '비동' · 'B동' · 'T.S센트리아 B동' 을 같게 */
export const dongKey = (d?: string) => dongCanon(d);
/** 같은 층 · 같은 전용(±0.05㎡) 호실 — 국토부가 동을 준 거래면 그 동 안에서만(2026-11-15 사용자 '동부터') */
export const unitsAt = (units: ApartUnit[], areaM2: number, floor: number, dong?: string) => {
  const dk = dongKey(dong);
  return units.filter((u) => Math.abs(u.areaM2 - areaM2) < 0.05 && Math.floor(Number(u.ho.replace(/\D/g, '')) / 100) === floor && (!dk || dongKey(u.dong) === dk));
};
const unitText = (u: ApartUnit) => `${dongKey(u.dong) ? `${dongKey(u.dong)}동 ` : ''}${u.ho.replace(/\D/g, '')}호`;
export const matchUnit = (units: ApartUnit[], areaM2: number, floor: number, dong?: string): { pub: number; ho: string } => {
  const hit = unitsAt(units, areaM2, floor, dong);
  if (!hit.length) return { pub: 0, ho: '' };
  return { pub: Math.round(median(hit.map((u) => u.price))), ho: hit.length === 1 ? unitText(hit[0]) : '' };
};
/** 거래 한 건의 동 · 호 글 — 호실 목록(공동주택가격, 호마다 동)에서 같은 층 · 같은 전용 호실을 찾는다(2026-11-15 사용자).
 *  하나면 '101동 1905호', 여럿(2~4)이면 '101동 1901호 · 103동 1905호 중 추정'(같은 동이면 '101동 1901·1905호 중 추정'),
 *  호실을 못 찾으면 국토부가 준 동만 '101동'. 동을 모르면 지어내지 않는다 */
export const unitLabelOf = (units: ApartUnit[], areaM2: number, floor: number, dong?: string): { text: string; dong: string; est: boolean } => {
  const hit = unitsAt(units, areaM2, floor, dong);
  const dk = dongKey(dong);
  if (hit.length === 1) return { text: unitText(hit[0]), dong: dongKey(hit[0].dong) || dk, est: false };
  if (hit.length >= 2 && hit.length <= 8) {
    // 동마다 후보 호수를 모은다 — 호수가 같으면 동끼리 · 호수끼리 한 번만('102·103동 201·202·301·302호 중 추정'),
    // 다르면 동별로('1동 403호 · 2동 404호 중 추정'). 하나하나 다 쓰지 않는다(2026-11-30 사용자)
    const num = (h: string) => h.replace(/\D/g, '');
    const byD = new Map<string, string[]>();
    [...hit].sort((a, b) => Number(num(a.ho)) - Number(num(b.ho))).forEach((u) => { const d = dongKey(u.dong); const l = byD.get(d) ?? []; if (!l.includes(num(u.ho))) l.push(num(u.ho)); byD.set(d, l); });
    const ds = [...byD.keys()].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
    const same = ds.every((d) => byD.get(d)!.join(',') === byD.get(ds[0])!.join(','));
    const dl = (xs: string[]) => (xs.filter(Boolean).length ? `${xs.filter(Boolean).join('·')}동 ` : '');
    const text = same
      ? `${dl(ds)}${byD.get(ds[0])!.join('·')}호 중 추정`
      : `${ds.map((d) => `${dl([d])}${byD.get(d)!.join('·')}호`).join(' · ')} 중 추정`;
    return { text, dong: ds.length === 1 ? ds[0] : dk, est: true };
  }
  return { text: dk ? `${dk}동` : '', dong: dk, est: false };
};

/** 면적이 범위 안인가 — 화면처럼 소수 둘째 자리 버림으로 견준다(실거래 84.3986 = 84.39 · 2026-11-11) */
export const areaIn = (m: number, c: { mMin: number; mMax: number }) => { const a = Math.floor(m * 100 + 1e-6) / 100; return a >= c.mMin - 1e-6 && a <= c.mMax + 1e-6; };
export const matchCond = (r: PriceRow, c: PriceCond, myFloor: number) => (
  areaIn(r.areaM2, c)
  && (r.buildYear ?? 0) >= c.yMin && (r.buildYear ?? 0) <= c.yMax
  && (c.floor === null || !myFloor || Math.abs(r.floorNo - myFloor) <= c.floor)
  && (!c.elev || r.elev == null || (c.elev === 'yes' ? r.elev > 0 : r.elev === 0))
);

/** 반경 · 유사 조건에 드는 줄 — 같은 건물은 늘. 같은 건물 → 가까운 순 → 최근 순 */
export const inRange = (rows: PriceRow[], radius: number, c: PriceCond, myFloor: number) => rows
  .filter((r) => r.same || (r.dist !== null && r.dist <= radius && matchCond(r, c, myFloor)))
  .sort((a, b) => (Number(b.same) - Number(a.same)) || ((a.dist ?? 0) - (b.dist ?? 0)) || b.contractDate.localeCompare(a.contractDate));

export type EstStats = { n: number; est: number; med: number; min: number; max: number; avgPy: number };
/** 띠의 숫자 — 모두 선정물건 크기라면. 반올림(만원)은 다 셈한 뒤에 */
export const estStats = (rows: PriceRow[], myPy: number): EstStats | null => {
  if (!rows.length || myPy <= 0) return null;
  const mine = rows.map((r) => r.perPy * myPy);
  const avgPy = rows.reduce((t, r) => t + r.perPy, 0) / rows.length;
  // 원 단위 그대로 — 만 원으로 반올림하면 시세결론(평당가 × 평)과 몇만 원씩 어긋났다(2026-11-15 사용자 '반올림하지 말고')
  const w = (v: number) => Math.round(v);
  return { n: rows.length, est: w(avgPy * myPy), med: w(median(mine)), min: w(Math.min(...mine)), max: w(Math.max(...mine)), avgPy: w(avgPy) };
};

/** 실거래가 예상(전세) = min(유사 전세 예상, 보증보험 한도). 전세 거래가 없으면 한도만 */
export const jeonseEstimate = (j: EstStats | null, pub: number) => {
  const hug = pub * HUG_RATE;
  if (!j && !hug) return null;
  if (!j) return { est: hug, capped: true, n: 0, market: 0, avgPy: 0 };
  return { est: hug ? Math.min(j.est, hug) : j.est, capped: !!hug && j.est > hug, n: j.n, market: j.est, avgPy: j.avgPy };
};

/** 두 점 사이 m (구면 근사) */
export const distM = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371000; const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad; const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
};

/**
 * 현장(선정물건)에서 출발해 유사물건을 도는 순서 — 임장 동선. 가까운 곳부터 고른 뒤(가장 가까운 이웃),
 * 길이 꼬인 곳을 풀어(2-opt) 전체 거리를 줄인다. 직선거리 기준. 돌아오는 길은 셈하지 않는다.
 */
export const visitOrder = <T extends { lat: number; lng: number }>(start: { lat: number; lng: number }, points: T[]): T[] => {
  // 셈 순서 · 비교는 예전과 똑같다(결과 번호가 같다). 거리만 한 번 구해 표(d)로 두고 꺼내 쓴다 —
  // 예전엔 비교할 때마다 삼각함수로 다시 구해 지번 수백 개(동 전체)에서 한 번에 0.6초씩 걸렸다(2026-12-01 사용자 '지도 느림')
  const n = points.length; const S = n;   // S = 출발점 번호
  const W = n + 1; const d = new Float64Array(W * W);
  const at = (i: number) => (i === S ? start : points[i]);
  for (let i = 0; i < W; i += 1) for (let j = i + 1; j < W; j += 1) { const v = distM(at(i), at(j)); d[i * W + j] = v; d[j * W + i] = v; }
  const left: number[] = points.map((_, i) => i);
  const path: number[] = [];
  let cur = S;
  while (left.length) {
    let bi = 0;
    for (let i = 0; i < left.length; i += 1) if (d[cur * W + left[i]] < d[cur * W + left[bi]]) bi = i;
    cur = left[bi]; path.push(left[bi]); left.splice(bi, 1);
  }
  const node = (i: number) => (i < 0 ? S : path[i]);
  for (let improved = true, guard = 0; improved && guard < 50; guard += 1) {
    improved = false;
    for (let i = 0; i < path.length - 1; i += 1) {
      for (let k = i + 1; k < path.length; k += 1) {
        // i..k 구간을 뒤집으면 짧아지나 — 앞 연결(i-1→i)과 뒤 연결(k→k+1)만 바뀐다
        const a = node(i - 1);
        const before = d[a * W + path[i]] + (k + 1 < path.length ? d[path[k] * W + path[k + 1]] : 0);
        const after = d[a * W + path[k]] + (k + 1 < path.length ? d[path[i] * W + path[k + 1]] : 0);
        if (after + 0.5 < before) { path.splice(i, k - i + 1, ...path.slice(i, k + 1).reverse()); improved = true; }
      }
    }
  }
  return path.map((i) => points[i]);
};
