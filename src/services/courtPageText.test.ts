import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => { throw new Error('unused'); } }));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '' }));
const { parseAuctionPdfText } = await import('./pdfAuctionImport');
const { courtPageText, isCourtPageText } = await import('./courtPageText');

// 법원경매정보 물건상세 화면 글(원클릭 버튼이 넘기는 글) — 2026타경505888
const raw = readFileSync(new URL('./__fixtures__/court-page-505888.txt', import.meta.url), 'utf8');

describe('원클릭 — 법원 화면 글', () => {
  it('물건상세 화면 글을 알아본다', () => {
    expect(isCourtPageText(raw)).toBe(true);
    expect(isCourtPageText('아무 글')).toBe(false);
  });
  const r = parseAuctionPdfText(courtPageText(raw), '법원경매정보');
  it('PDF 등록과 같은 값으로 읽힌다', () => {
    expect(r.caseNumber).toBe('2026타경505888');
    expect(r.courtName).toBe('인천지방법원');
    expect(r.courtDept).toBe('경매8계');
    expect(r.address).toBe('인천광역시 서해구 검암동 528-1 아이원파크 에이동 2층202호');
    expect(r.appraisalValue).toBe(160000000);
    expect(r.minimumBidValue).toBe(112000000);
    expect(r.eventDate).toBe('2026-12-15');
    expect(r.auctionRound).toBe('2차');
    expect(r.buildingAreaM2).toBe(51.07);
    expect(r.landAreaM2).toBe(39.4572);
    expect(r.caseStartDate).toBe('2026-07-23');
    expect(r.auctionHistory.map((h) => `${h.date} ${h.minPrice} ${h.result}`)).toEqual(['2026-11-13 160000000 유찰', '2026-12-15 112000000 예정']);
  });
  it('표 설명 줄 · 빈 비고가 메모에 섞이지 않는다', () => {
    expect(r.notes).not.toMatch(/나타낸 표|목록1 소재지/);
    expect(r.notes).toMatch(/청구금액 150,000,000원/);
  });
});
