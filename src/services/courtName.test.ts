import { describe, expect, it } from 'vitest';
import { COURT_HEAD, courtFullName, courtInText, courtZone } from './courtName';

const head = (t: string) => { const m = COURT_HEAD.exec(t) ?? null; return m ? courtFullName(m[1]) : courtInText(courtZone(t)); };

describe('법원 이름', () => {
  it('지원만 적힌 머리 — 본원을 붙인다, 관련사건 표 법원은 쓰지 않는다', () => {
    const t = '2026타경30895\n 부천지원 3계 (032-320-1133)\n No 관련법원 관련사건번호\n 1 서울남부지방법원 2023차전120866 지급명령\n 대전지방법원 등기국';
    expect(head(t)).toBe('인천지방법원 부천지원');
  });
  it('본원 머리', () => {
    expect(head(' 인천지방법원 2계 (032-860-1602)\n 1 인천지방법원 2024타경3215 중복')).toBe('인천지방법원');
    expect(courtFullName('인천지방법원 본원')).toBe('인천지방법원');
    expect(courtFullName('인천지방법원부천지원')).toBe('인천지방법원 부천지원');
  });
  it('머리가 없으면 관련사건 표 앞에서만 찾는다', () => {
    expect(head('사건 2026타경1\n No 관련법원\n 1 대전지방법원 2024카단1')).toBe('');
    expect(courtFullName('보증지원')).toBe('');
  });
});
