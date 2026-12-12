// 동 이름 맞추기 — 한 규칙(2026-12-13 사용자 '이와 같은 사례는 어쨌든 나오게 규칙으로').
// 같은 동이 자료마다 다르게 적힌다: 법원 주소 '비동' · '에이동', 공동주택가격 'T.S센트리아 B동', 건축물대장 'B동',
// 단지 이름이 붙은 '몽베르타운하우스2차 (104동)', 숫자 '101동' · '101'. 비교 · 짝짓기는 모두 이 함수로 끝 표시만 남겨 견준다.
// 결과: 'B' · 'A' · '104' · '101' · '가'. 맞출 수 없는 이름(빌라 이름만 있는 동)은 띄어쓰기 · 끝 '동'만 뗀 그대로.

/** 영문 한 글자를 한글로 읽어 적은 동('에이동' · '비동') */
const LETTER_READ: Record<string, string> = {
  에이: 'A', 비: 'B', 씨: 'C', 시: 'C', 디: 'D', 이: 'E', 에프: 'F', 지: 'G', 에이치: 'H',
};

/** 동 이름 → 견줄 열쇠('T.S센트리아 B동' · '비동' · 'B동' → 'B', '몽베르타운하우스2차 (104동)' → '104') */
export const dongCanon = (d?: unknown): string => {
  const s = String(d ?? '').replace(/[\s()（）]/g, '').replace(/동$/, '');
  if (!s) return '';
  if (LETTER_READ[s]) return LETTER_READ[s];
  // 단지 · 빌라 이름이 앞에 붙은 동 — 끝의 영문 1~2자 · 숫자만(이름 바로 뒤에 붙은 것)
  const tail = /(?:^|[^A-Za-z0-9])([A-Za-z]{1,2}|\d{1,4})$/.exec(s)?.[1] ?? (/^([A-Za-z]{1,2}|\d{1,4})$/.exec(s)?.[1]);
  if (tail) return tail.toUpperCase();
  return s;
};

/** 두 동 이름이 같은 동인가(둘 중 하나라도 비면 아니다) */
export const sameDong = (a?: unknown, b?: unknown): boolean => {
  const x = dongCanon(a); const y = dongCanon(b);
  return !!x && x === y;
};
