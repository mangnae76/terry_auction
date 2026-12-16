// 경매 법원 이름 — PDF 머리 줄에서 읽고 '부천지원' 처럼 지원만 적힌 것은 본원을 붙인다(2026-12-13 부천 물건이 관련사건 표의 서울남부 · 대전으로 들어갔다)

/** 지원 → 본원(지방법원) — 머리에 '부천지원'만 적힌 PDF 를 '인천지방법원 부천지원'으로. 서부 · 동부지원처럼 둘 이상인 이름은 넣지 않는다 */
const BRANCH_PARENT: Record<string, string> = {
  부천: '인천', 성남: '수원', 여주: '수원', 평택: '수원', 안산: '수원', 안양: '수원', 고양: '의정부', 남양주: '의정부',
  강릉: '춘천', 원주: '춘천', 속초: '춘천', 영월: '춘천', 충주: '청주', 제천: '청주', 영동: '청주',
  홍성: '대전', 논산: '대전', 천안: '대전', 공주: '대전', 서산: '대전', 안동: '대구', 경주: '대구', 포항: '대구', 김천: '대구', 상주: '대구', 의성: '대구', 영덕: '대구',
  마산: '창원', 진주: '창원', 통영: '창원', 밀양: '창원', 거창: '창원', 목포: '광주', 장흥: '광주', 순천: '광주', 해남: '광주', 군산: '전주', 정읍: '전주', 남원: '전주',
};
export const COURT_NAME = '(?:[가-힣]+지방법원(?:\\s*본원)?(?:\\s*[가-힣]{2,4}지원)?|[가-힣]{2,4}지원)';
/** 머리 줄 — 법원 + N계 + (전화) */
export const COURT_HEAD = new RegExp(`(?:^|\\s)(${COURT_NAME})\\s*(?:경매\\s*)?(\\d+)\\s*계\\s*\\(`, 'm');
export const COURT_DEPT = new RegExp(`(?:^|\\s)(${COURT_NAME})\\s*(?:경매\\s*)?(\\d+)\\s*계`, 'm');
const COURT_ANY = new RegExp(`(${COURT_NAME})`, 'g');
/** 법원 이름을 찾는 곳 — 관련사건 표(관련법원) · 등기국 줄 앞까지만. 그 뒤의 법원은 이 사건 법원이 아니다 */
export const courtZone = (text: string) => {
  const cut = [text.indexOf('관련법원'), text.search(/등기국/)].filter((i) => i > 0);
  return cut.length ? text.slice(0, Math.min(...cut)) : text;
};
/** '부천지원' → '인천지방법원 부천지원', '인천지방법원 본원' → '인천지방법원' */
export const courtFullName = (raw?: string): string => {
  const s = String(raw ?? '').replace(/\s+/g, ' ').replace(/\s*본원/, '').trim();
  if (!s) return '';
  const br = /^([가-힣]{2,4})지원$/.exec(s);
  if (br) return BRANCH_PARENT[br[1]] ? `${BRANCH_PARENT[br[1]]}지방법원 ${br[1]}지원` : '';   // 본원을 모르는 '○○지원'(보증지원 같은 낱말)은 법원으로 보지 않는다
  return s.replace(/(지방법원)\s*(?=[가-힣]{2,4}지원)/, '$1 ');
};

/** 글에서 처음 나오는 법원 이름(머리 줄이 없을 때) */
export const courtInText = (text: string): string => {
  for (const m of String(text ?? '').matchAll(COURT_ANY)) { const n = courtFullName(m[1]); if (n) return n; }
  return '';
};

/**
 * 화면에 보이는 법원 이름(2026-12-17 사용자 규칙) — '인천지방법원 부천지원' · '부천지원' → '부천법원', '인천지방법원' → '인천법원', '서울남부지방법원' → '서울남부법원'.
 * 동부 · 서부지원은 부산 · 대구에 같은 이름이 있어 도시를 앞에('부산동부법원').
 * 보이는 글에만 쓴다. 고르기 · 맞대기 · 저장은 원래 이름 그대로, 법원에 내는 서류도 정식 이름 그대로.
 */
export const courtDisp = (raw?: string): string => {
  const s = String(raw ?? '').replace(/\s+/g, ' ').replace(/\s*본원$/, '').trim();
  const br = /^(?:([가-힣]+?)지방법원\s*)?([가-힣]{2,4})지원$/.exec(s);
  if (br) return `${/^(동부|서부)$/.test(br[2]) ? br[1] ?? '' : ''}${br[2]}법원`;
  return s.replace(/(?:지방|가정|행정|회생)법원/, '법원');
};
