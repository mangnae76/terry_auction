import { describe, expect, it } from 'vitest';
import type { AuctionDetail } from '../types/auction';
import { favHasWork } from './favRemove';

const A = (o: Record<string, unknown> = {}) => ({ id: 'a', status: '손품', ...o }) as unknown as AuctionDetail;
describe('관심물건에서 빼기 — 해 둔 일이 있으면 묻는다', () => {
  it('담기만 한 물건은 바로 뺀다', () => {
    expect(favHasWork(A())).toBe(false);
    expect(favHasWork(A({ rightsDocUrls: [], rightsChecks: {}, sitePhotos: [], webMemo: '' }))).toBe(false);
  });
  it('단계 · 메모 · 분석 · 사진 · 확정한 안이 있으면 묻는다', () => {
    for (const o of [{ status: '임장완료' }, { webMemo: '글' }, { rightsChecks: { a: true } }, { sitePhotos: ['x'] }, { surveyForm: { a: 1 } }, { confirmedPlan: 0 }]) expect(favHasWork(A(o))).toBe(true);
  });
});
