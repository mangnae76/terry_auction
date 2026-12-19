import { describe, it, expect } from 'vitest';
import { caseDash, caseLabelOf } from './caseLabel';

describe('화면 사건번호', () => {
  it('보이는 꼴은 2026-번호, 물건번호 · 나머지 글은 그대로', () => {
    expect(caseDash('2026타경30270')).toBe('2026-30270');
    expect(caseDash('2026 타경 131(2)')).toBe('2026-131(2)');
    expect(caseDash(undefined)).toBe('');
    expect(caseDash('사건번호 없음')).toBe('사건번호 없음');
  });
  it('되살린 같은 사건은 띄어서 (1) — 진짜 번호는 그대로', () => {
    expect(caseLabelOf({ caseNumber: '2026타경503385', dupNo: 1 })).toBe('2026타경503385 (1)');
    expect(caseLabelOf({ caseNumber: '2026타경503385' })).toBe('2026타경503385');
    expect(caseLabelOf(null)).toBe('');
  });
});
