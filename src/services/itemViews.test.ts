import { describe, expect, it } from 'vitest';
import { bumpedViews, viewStatOf } from './itemViews';

describe('itemViews', () => {
  it('처음 세면 누적 1 · 오늘 1 · 평균 1', () => {
    const v = bumpedViews(null, '2026-12-15');
    expect(v).toEqual({ tot: 1, d: { '2026-12-15': 1 }, first: '2026-12-15' });
    expect(viewStatOf(v, '2026-12-15')).toEqual({ tot: 1, today: 1, avg14: 1, days: 1 });
  });
  it('14일 넘은 날은 지우고 평균은 14일로 나눈다', () => {
    const v = { tot: 40, d: { '2026-11-01': 10, '2026-12-02': 14, '2026-12-14': 7 }, first: '2026-11-01' };
    const n = bumpedViews(v, '2026-12-15');
    expect(n.d).toEqual({ '2026-12-02': 14, '2026-12-14': 7, '2026-12-15': 1 });
    expect(n.tot).toBe(41);
    expect(viewStatOf(n, '2026-12-15')).toEqual({ tot: 41, today: 1, avg14: 1.6, days: 14 });
  });
  it('쌓인 날이 짧으면 그 날 수로 나눈다', () => {
    expect(viewStatOf({ tot: 6, d: { '2026-12-13': 2, '2026-12-15': 4 }, first: '2026-12-13' }, '2026-12-15').avg14).toBe(2);
  });
});
