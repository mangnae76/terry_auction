// 낙찰가예측 미리 계산 — 집 PC 가 화면과 같은 코드로 날마다 계산해 둔 결과 한 장(mai_docs bidPredict/snap/{날짜}).
// 화면은 이 한 장만 읽어 바로 그린다(받는 자료 50MB · 계산 25초 → 한 장, 2026-12-12 사용자 '탱크옥션처럼 계산 끝낸 결과만').
// 낙찰가 분포는 함수라 저장할 수 없어, 확률 0 ~ 100% 의 금액(만원 단위 101칸)으로 남기고 읽을 때 같은 꼴(q · win · median · lo · hi)로 되살린다.

export type Dist = { q: (p: number) => number; win: (w: number) => number; median: number; lo: number; hi: number };
export type DistTable = { m: number; lo: number; hi: number; q: number[] };

const STEP = 100;   // 1% 칸

export const distToTable = (d: Dist): DistTable => ({
  m: d.median, lo: d.lo, hi: d.hi,
  q: Array.from({ length: STEP + 1 }, (_, i) => Math.round(d.q(i / STEP) / 1e4)),
});

export const tableToDist = (t: DistTable): Dist => {
  const v = t.q.map((x) => x * 1e4);
  const q = (p: number) => {
    const x = Math.min(Math.max(p, 0), 1) * STEP; const i = Math.floor(x);
    if (i >= STEP) return v[STEP];
    const r = v[i] + (v[i + 1] - v[i]) * (x - i);
    return Math.round(r / 1e4) * 1e4;
  };
  /** 이 금액을 쓰면 이길 확률 = 낙찰가가 이보다 낮게 나올 확률 — 칸 사이는 곧게 잇는다 */
  const win = (w: number) => {
    if (w <= v[0]) return 0;
    if (w > v[STEP]) return 1;
    let lo = 0; let hi = STEP;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (v[mid] < w) lo = mid; else hi = mid; }
    const a = v[lo]; const b = v[hi];
    return (lo + (b > a ? (w - a) / (b - a) : 1)) / STEP;
  };
  return { q, win, median: t.m, lo: t.lo, hi: t.hi };
};

export const SNAP_VER = 1;
export const snapPath = (day: string) => `bidPredict/snap/${day}`;
