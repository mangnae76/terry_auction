import { describe, expect, it, vi } from 'vitest';
vi.mock('../firebase', () => ({ firestore: null }));
vi.mock('./supabase', () => ({ getSupabase: async () => null }));
const { courtSaleRecords, mergeCourtSales } = await import('./agentRemote');

const row = (o: Record<string, unknown>) => ({ id: 'B0002402025013057425', case: '2025타경57425', pn: 1, kind: '아파트', sido: '경기도', sigu: '화성시', dong: '향남읍', lot: '482', bld: '파크드림', unit: '1511동 7층701호', road: '', area: 84, areaText: '철근콘크리트조 84.908㎡', appr: 372000000, min: 260400000, fails: 1, date: '2026-12-07', sold: 292889000, result: '매각', ...o });

describe('법원 매각결과 → 매각물건', () => {
  it('사건번호 · 칸', () => {
    const [r] = courtSaleRecords([row({})]);
    expect(r['사건번호']).toBe('2025-57425'); expect(r['매각일']).toBe('2026.12.07'); expect(r['전용면적']).toBe(84.908);
    expect(r['층']).toBe(7); expect(r['종류']).toBe('아파트'); expect(r['출처']).toBe('법원'); expect(r['매각가율']).toBe(0.7873); expect(r['응찰자수']).toBeNull();
  });
  it('유찰 · 주거 아닌 것은 뺀다', () => {
    expect(courtSaleRecords([row({ result: '유찰', sold: 0 }), row({ kind: '근린시설' })])).toHaveLength(0);
  });
  it('물건이 여럿인 사건만 (n)', () => {
    const rs = courtSaleRecords([row({ pn: 1 }), row({ pn: 2, id: 'x2' })]);
    expect(rs.map((r) => r['사건번호'])).toEqual(['2025-57425(1)', '2025-57425(2)']);
  });
  it('마이와 같은 사건은 마이 줄 · 빈 칸만 채움, 없는 사건만 더함', () => {
    const mai = [{ 사건번호: '2025-57425', 소재지: '경기도 화성시', 매각가: 292889000, 응찰자수: 7, 전용면적: null }];
    const court = courtSaleRecords([row({}), row({ case: '2026타경100', id: 'y' })]);
    const out = mergeCourtSales(mai as never, court);
    expect(out).toHaveLength(2);
    expect(out[0]['응찰자수']).toBe(7); expect(out[0]['전용면적']).toBe(84.908); expect(out[0]['출처']).toBeUndefined();
    expect(out[1]['사건번호']).toBe('2026-100');
  });
});
