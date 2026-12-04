// 학원가 · 상권 모인 곳 색 단계 — 지도 오른쪽 학원 · 상권 단추(KakaoMapTools)와 손품조사1 입지 선 끝 도형이 같이 쓴다(2026-12-05)
export type ZoneCls = Array<[number, number, string, string]>;
export const ACAD_CLS: ZoneCls = [[1, 10, '#93d84f', '1~10개'], [11, 20, '#f5cf3f', '11~20개'], [21, 50, '#f2913d', '21~50개'], [51, 100, '#ec4b4b', '51~100개'], [101, 200, '#4c6cec', '101~200개'], [201, 1e9, '#8a3fd6', '200개 넘음']];
export const TRADE_CLS: ZoneCls = [[1, 10, '#93d84f', '10개 이하'], [11, 50, '#f5cf3f', '11~50개'], [51, 300, '#f2913d', '51~300개'], [301, 1000, '#ec4b4b', '301~1,000개'], [1001, 2000, '#4c6cec', '1,001~2,000개'], [2001, 1e9, '#8a3fd6', '2,000개 넘음']];
/** 수에 맞는 색 */
export const zoneColor = (cls: ZoneCls, n: number) => (cls.find(([lo, hi]) => n >= lo && n <= hi) ?? cls[cls.length - 1])[2];
