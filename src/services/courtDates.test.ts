import { describe, expect, it } from 'vitest';
import { dxBetter, dxFresh, dxRowsOf } from './courtDates';
const raw = { data: { dlt_dxdyDtsLst: [
  { dspslGdsSeq: 1, dxdyTime: '2027.02.04(10:00)', auctnDxdyKndNm: '매각기일', tsLwsDspslPrc: '91,000,000원', dxdyRslt: '' },
  { dspslGdsSeq: 1, dxdyTime: '2026.12.16(10:00)', auctnDxdyKndNm: '매각기일', tsLwsDspslPrc: '130,000,000원', dxdyRslt: '유찰' },
  { dspslGdsSeq: 2, dxdyTime: '2026.12.16(10:00)', auctnDxdyKndNm: '매각기일', tsLwsDspslPrc: '1원', dxdyRslt: '매각(123,752,000원)' }] } };
describe('사건 기일내역 → 회차', () => {
  it('그 물건번호만 날짜순으로', () => { expect(dxRowsOf(raw, 1).map((x) => [x.dxdyYmd, x.dxdyHm, x.auctnDxdyRsltCd, x.tsLwsDspslPrc])).toEqual([['20261216', '1000', '002', 130000000], ['20270204', '1000', null, 91000000]]); expect(dxRowsOf(raw, 2)[0].dspslAmt).toBe(123752000); expect(dxRowsOf(null, 1)).toEqual([]); });
  it('지금 것인지', () => { const r = dxRowsOf(raw, 1); expect([dxFresh(r, '20261220'), dxFresh(r.slice(0, 1), '20261220'), dxFresh([], '20261220'), dxFresh(dxRowsOf(raw, 2), '20261220')]).toEqual([true, false, false, true]); expect([dxBetter(r.slice(0, 1), r), dxBetter(r, r.slice(0, 1)), dxBetter([], [])]).toEqual([true, false, false]); });
});
