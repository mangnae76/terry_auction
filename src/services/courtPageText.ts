// 원클릭 등록(2026-12-14) — 법원경매정보 '물건상세' 화면에서 원클릭 버튼(북마크)이 넘긴 화면 글을
// PDF 인쇄본 글 꼴로 다듬는다. 다듬은 글은 PDF 등록과 같은 파서(parseAuctionPdfText → applyCourtSite)로 읽는다.
//
// 화면 글은 인쇄본과 이렇게 다르다
//  - 이름표와 값이 다른 줄('감정평가액\n\t160,000,000원'), 칸 사이는 탭
//  - 표마다 읽기 도우미용 설명 줄('사건번호,물건번호,… 을(를) 나타낸 표')
//  - 따옴표가 '&apos;' 로 남는다

/** 값이 다음 줄로 떨어지는 이름표 — 같은 줄로 붙인다 */
const LABELS = ['사건번호', '물건번호', '물건종류', '감정평가액', '최저매각가격', '입찰방법', '매각기일', '물건비고', '담당', '사건접수', '경매개시일', '배당요구종기', '청구금액'];

/** 법원경매정보 물건상세 화면 글인가 */
export const isCourtPageText = (raw: string): boolean => /물건기본정보/.test(raw) && /기일내역/.test(raw) && /\d{4}타경\d+/.test(raw);

export const courtPageText = (raw: string): string => {
  const src = String(raw || '')
    .replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    .replace(/\r/g, '');
  const cut = src.search(/\n유의사항\n/);   /* 뒤쪽 유의사항 · 안내는 읽을 값이 없다 */
  const lines = (cut > 0 ? src.slice(0, cut) : src).split('\n')
    .map((l) => l.replace(/\t+/g, ' ').replace(/[  ]+$/g, ''))
    .filter((l) => !/을\(를\) 나타낸 표$/.test(l.trim()));
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const t = lines[i].trim();
    if (LABELS.includes(t) || t === '(매수신청보증금)') {
      /* 다음 빈 줄 아닌 줄이 값이면 붙인다 — 다음 줄도 이름표면 값이 빈 칸 */
      let j = i + 1; while (j < lines.length && !lines[j].trim()) j += 1;
      const v = (lines[j] ?? '').trim();
      if (j < lines.length && v && !LABELS.includes(v) && !/^목록\d+ 소재지$/.test(v) && !/^\(매수신청보증금\)$/.test(v)) {
        out.push(`${t} ${v}`); i = j; continue;
      }
      out.push(t); continue;
    }
    out.push(lines[i].replace(/^\s+/, (s) => (s.length > 1 ? ' ' : '')).replace(/\s{2,}/g, ' ').trim());
  }
  /* 물건상세검색 인쇄본으로 알아보게 머리에 이름을 둔다(경매사건검색에서 들어와도 같은 화면) */
  const body = out.filter((l, k, a) => l || (a[k - 1] ?? '') !== '').join('\n');
  return /물건상세검색/.test(body.slice(0, 400)) ? body : `물건상세검색\n${body}`;
};
