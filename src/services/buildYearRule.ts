// 건물 연식 한 규칙(2026-12-05 사용자 'ㅇㅇ' — 실거래 · 건축물대장 겹침은 따로 두고, 화면이 연식을 읽는 규칙만 하나로).
// 건축물대장(사용승인 연도)을 먼저 쓰고, 없을 때만 실거래 거래에 적힌 건축년도. 실거래 건축년도는 신고자가 적은 값이라 가끔 1~2년 틀린다.
// 모든 화면이 이 함수만 쓴다 — 손품조사 · 손품조사1 · 시세분석(SonpumPricePage 거래 줄), 지도 박스 · 말풍선, 필터 '건축' 범위.
export const pickBuildYear = (bldYear: number | null | undefined, tradeYear: number | null | undefined): number => {
  const b = Number(bldYear) || 0; if (b > 1900) return b;
  const t = Number(tradeYear) || 0; return t > 1900 ? t : 0;
};
