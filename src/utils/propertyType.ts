// 물건 종류 — PDF 표기가 '다세대(빌라)', '도시형생활주택'처럼 제각각이라
// 패턴으로 한 가지로 모은다. 선정물건 목록의 동그란 배지와 마이페이지의
// 종류별 건수가 같은 기준을 쓴다.
//
// 도시형생활주택이 '주택'·'(다세대)'를 달고 오므로 먼저 검사한다.
const PROP_TYPES: Array<[RegExp, string, string]> = [
  [/아파트/, 'A', '아파트'],
  [/도시형|도생/, '도', '도시형'],
  [/다세대|빌라/, '다', '다세대'],
  [/근린|상가|점포/, '상', '상가'],
  [/연립/, '연', '연립'],
  [/오피스텔/, '오', '오피스텔'],
  [/단독|주택/, '단', '단독주택'],
];

/** 배지에 쓰는 한 글자 — 못 찾으면 첫 글자를 쓴다 */
export const propTypeMark = (raw?: string): string => {
  const t = raw ?? '';
  if (!t.trim()) return '';
  return PROP_TYPES.find(([re]) => re.test(t))?.[1] ?? t.trim()[0];
};

/** 세어 적을 때 쓰는 이름 — 못 찾으면 '기타' */
export const propTypeName = (raw?: string): string => {
  const t = (raw ?? '').trim();
  if (!t) return '기타';
  return PROP_TYPES.find(([re]) => re.test(t))?.[2] ?? '기타';
};

/** 유형 칩 줄임말 — 칩 규칙(2026-12-11 · 12-12): 다세대 · 아파트 · 오피 · 지산 · 단독 · 다가구 · 상가 · 근생. 연립 · 도생 · 빌라는 다세대.
 *  웹 공통 TYPE_NAME · 낙찰가예측 kindShort 와 같은 셈. 셀 때 쓰는 이름(propTypeName)은 그대로 둔다 */
export const propTypeChip = (raw?: string): string => {
  const t = (raw ?? '').trim();
  if (!t) return '';
  const rows: Array<[RegExp, string]> = [[/아파트/, '아파트'], [/오피스텔/, '오피'], [/지식산업/, '지산'], [/도시형|도생|다세대|빌라|연립/, '다세대'], [/근린생활/, '근생'], [/근린|상가|점포/, '상가'], [/다가구/, '다가구'], [/단독|주택/, '단독']];
  return rows.find(([re]) => re.test(t))?.[1] ?? t;
};
