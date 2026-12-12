import { describe, expect, it } from 'vitest';
import { dongCanon, sameDong } from './dongName';

// 같은 동이 자료마다 다르게 적혀도 같은 열쇠가 나와야 한다(2026-12-13 TS센트리아 '비동' · 'T.S센트리아 B동')
describe('동 이름 한 규칙', () => {
  it('영문 동 — 한글 읽기 · 단지 이름 붙은 것 · 소문자', () => {
    for (const d of ['T.S센트리아 B동', '비동', 'B동', 'b', 'B']) expect(dongCanon(d)).toBe('B');
    for (const d of ['T.S센트리아 A동', '에이동', '디자인빌A동']) expect(dongCanon(d)).toBe('A');
  });
  it('숫자 동 — 이름 · 괄호가 붙어도 숫자만', () => {
    expect(dongCanon('몽베르타운하우스2차 (104동)')).toBe('104');
    expect(dongCanon('로엔그린105동')).toBe('105');
    expect(dongCanon('101동')).toBe('101');
  });
  it('맞출 수 없는 이름은 그대로(끝 동만 뗌) · 빈 값', () => {
    expect(dongCanon('가동')).toBe('가');
    expect(dongCanon('에이스빌')).toBe('에이스빌');
    expect(dongCanon('')).toBe('');
    expect(sameDong('', '')).toBe(false);
    expect(sameDong('비동', 'T.S센트리아 B동')).toBe(true);
  });
});
