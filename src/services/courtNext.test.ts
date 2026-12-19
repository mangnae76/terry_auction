import { describe, expect, it } from 'vitest';
import type { AuctionDetail } from '../types/auction';
import type { CourtItem } from './courtItems';
import { applyCourtNext, courtDocOf, courtNowOf } from './courtNext';

const T = '2026-12-20';
const A = (o: Record<string, unknown> = {}) => ({ id: 'a', caseNumber: '2026타경500727', courtName: '인천지방법원', propertyNumber: '', eventDate: '2026-11-24', status: '손품', auctionRound: '2차',
  metrics: { appraisalValue: 136000000, minimumBidValue: 95200000, myBidValue: 90000000, bidRate: 70, depositValue: 9520000 },
  auctionHistory: [['1차', '2026-10-22', 136000000, '유찰'], ['2차', '2026-11-24', 95200000, ''], ['3차', '2027-01-12', 66640000, '예정'], ['4차', '2027-02-18', 46648000, '예정']]
    .map(([round, date, minPrice, result]) => ({ round, date, minPrice, result })), ...o }) as unknown as AuctionDetail;
const C = (o: Record<string, unknown> = {}) => ({ id: 'B', case: '2026타경500727', pn: 1, court: '인천지방법원', date: '2027-01-12', min: 66640000, fails: 2, appr: 136000000, ...o }) as unknown as CourtItem;

describe('유찰된 물건의 다음 기일', () => {
  it('기일 · 최저가 · 회차 · 보증금을 넘기고 적어 둔 입찰가는 그대로', () => {
    const r = applyCourtNext(A(), [C()], [], T)!.auction;
    expect([r.eventDate, r.auctionRound, r.metrics.minimumBidValue, r.metrics.depositValue, r.metrics.myBidValue]).toEqual(['2027-01-12', '3차', 66640000, 6664000, 90000000]);
    expect(r.auctionHistory.map((h) => h.result)).toEqual(['유찰', '유찰', '', '예정']);
  });
  it('회차가 1차뿐이면 다음 회차를 더한다', () => {
    const r = applyCourtNext(A({ eventDate: '2026-12-16', auctionHistory: [{ round: '1차', date: '2026-12-16', minPrice: 136000000, result: '예정' }] }), [C({ date: '2027-02-04', min: 95200000, fails: 1 })], [C({ date: '2026-12-16', result: '유찰' })], T)!.auction;
    expect(r.auctionHistory.map((h) => `${h.round}${h.date}${h.result}`)).toEqual(['1차2026-12-16유찰', '2차2027-02-04']);
  });
  it('매각이면 넘기지 않고 결과만', () => {
    const r = applyCourtNext(A(), [], [C({ date: '2026-11-24', result: '매각', sold: 110000000 })], T)!;
    expect([r.end, r.auction.eventDate, r.auction.auctionHistory[1].result]).toEqual([{ label: '매각', date: '2026-11-24', sold: 110000000 }, '2026-11-24', '매각']);
  });
  it('아직 안 지난 물건 · 낙찰 물건 · 다른 법원 · 어느 물건번호인지 모르면 그대로', () => {
    expect(applyCourtNext(A({ wonDate: '2026-11-24' }), [C()], [], T)).toBeNull();
    expect(applyCourtNext(A(), [C({ court: '부천지원' })], [], T)).toBeNull();
    expect(applyCourtNext(A(), [C(), C({ pn: 2, date: '2027-01-20' })], [], T)).toBeNull();
  });
  it('날짜는 새것인데 최저가 · 회차가 앞 회차면 맞추고, 이미 같으면 그대로', () => {
    const m = { appraisalValue: 136000000, minimumBidValue: 95200000, myBidValue: 95200000, bidRate: 70, depositValue: 6664000 };
    const r = applyCourtNext(A({ eventDate: '2027-01-12', metrics: m }), [C()], [], T)!.auction;
    expect([r.auctionRound, r.metrics.minimumBidValue, r.metrics.depositValue, r.metrics.myBidValue]).toEqual(['3차', 66640000, 6664000, 66640000]);
    expect(applyCourtNext(r, [C()], [], T)).toBeNull();
  });
  it('법원 이름', () => { expect([courtDocOf('인천지방법원 부천지원'), courtDocOf('부산지방법원 동부지원'), courtDocOf('동부지원')]).toEqual(['부천지원', '부산동부지원', '부산동부지원']); });
});

describe('관심물건 탭', () => {
  const st = (a: Record<string, unknown>, i: CourtItem[], r: CourtItem[] = []) => courtNowOf(A(a), i, r, T).st;
  it('법원 자료로 다섯 가지', () => {
    expect(st({}, [C()])).toBe('진행');
    expect(st({}, [C({ sched: true })])).toBe('예정');
    expect(st({}, [], [C({ date: '2026-11-24', result: '매각' })])).toBe('매각');
    expect(st({}, [C({ date: '', off: '취하' })])).toBe('종국');
    expect(st({}, [C({ date: '2026-11-24', off: '유찰(기일 미정)' })])).toBe('진행외');
    expect(st({ wonDate: '2026-11-24' }, [])).toBe('매각');
  });
  it('재매각으로 다시 나온 물건은 매각이 아니라 진행', () => { expect(st({}, [C()], [C({ date: '2026-11-24', result: '매각' })])).toBe('진행'); });
  it('법원 자료에 없으면 매각기일로', () => {
    expect([st({ eventDate: '2026-12-29' }, []), st({ eventDate: '2027-02-18' }, []), st({}, [])]).toEqual(['진행', '예정', '진행외']);
  });
  it('사진을 찾을 법원 물건 번호', () => { expect(courtNowOf(A(), [], [C({ id: 'B000X', pn: 1, kind: '근린상가', result: '매각' })], T)).toEqual({ st: '매각', doc: 'B000X', pn: 1, shop: true }); });
});
