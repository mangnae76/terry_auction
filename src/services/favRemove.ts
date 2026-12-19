// 관심물건에서 빼기(하트) — 앱 · 웹이 같은 규칙(2026-12-16 웹 · 2026-12-20 앱). 빼면 문서를 지운다(되돌릴 수 없음).
// 해 둔 일이 없으면 바로 빼고, 있으면 한 번 묻는다
import type { AuctionDetail } from '../types/auction';
import { confirmedMarkOf } from './confirmedPlan';

const has = (x: unknown): boolean => x !== null && x !== undefined && x !== '' && x !== 0
  && !(Array.isArray(x) && !x.length) && !(typeof x === 'object' && !Array.isArray(x) && !Object.keys(x as object).length);

/** 이 물건에 해 둔 일(단계 · 메모 · 권리분석 · 손품조사 · 임장 · 수익분석)이 있나 */
export const favHasWork = (a: AuctionDetail): boolean => (!!a.status && a.status !== '손품')
  || [(a as { webMemo?: string }).webMemo, a.rightsAi, a.rightsChecks, a.rightsDocUrls, a.marketPicks, a.sitePhotos, a.surveyForm].some(has)
  || confirmedMarkOf(a) >= 0;

export const FAV_REMOVE_ASK = {
  title: '관심물건에서 빼겠습니까?',
  desc: '이 물건의 분석 내용(권리분석 · 손품조사 · 임장 · 수익분석 · 메모)이 모두 삭제되고 되돌릴 수 없습니다. 웹에서도 사라집니다.',
  okLabel: '빼기',
  skipKey: 'wlp.skip.unfavWork',
};
