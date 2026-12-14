import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => { throw new Error('unused'); } }));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '' }));
const { parsedFromCase } = await import('./caseRegister');
const { applyCourtDetail } = await import('./courtDetail');

// 서울동부 2023타경57705(천호동 562 스카이캐슬라 805호) — 중계 서버 /api-court-detail 응답(사진 줄임)
const d = JSON.parse(readFileSync(new URL('./__fixtures__/court-detail-57705.json', import.meta.url), 'utf8'));
const base = parsedFromCase({ source: '법원경매정보', caseNo: '2023타경57705', pn: '', court: '서울동부지방법원', kind: '다세대', addr: '서울특별시 강동구 천호동 562 스카이캐슬라 8층805호', fails: 19, date: '2026-12-14', appr: 228000000, min: 4107000, bArea: 15.93 });

describe('대법원 상세 1건 → 물건 칸', () => {
  const r = applyCourtDetail(base, d);
  it('경매 종류 · 경매계 · 개시일 · 배당요구종기', () => {
    expect(r.auctionKind).toBe('강제');
    expect(r.courtDept).toBe('경매3계');
    expect(r.caseStartDate).toBe('2023-08-23');
    expect(r.distributionRequestDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it('대지권 — 두 필지에 되풀이된 같은 지분은 한 번만', () => {
    expect(r.landAreaM2).toBe(7.13);
    expect(r.buildingHeader.landAreaTotal).toBe('257㎡');
  });
  it('기일내역 — 매각기일만 회차로', () => {
    expect(r.auctionHistory.length).toBeGreaterThan(10);
    expect(r.auctionHistory[0].round).toBe('1차');
    expect(r.auctionHistory.some((h) => h.result === '유찰')).toBe(true);
  });
  it('메모에 청구금액', () => { expect(r.notes).toMatch(/청구금액 93,797,880원/); });
});
