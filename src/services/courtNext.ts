// 담아 둔 물건의 매각기일 넘기기 — 유찰되면 법원 자료(courtItems)의 다음 기일 · 최저가 · 회차로 바꾼다(2026-12-20 사용자 '유찰이 됐으면 다음 진행이 나와야 되는데 회색').
// 담을 때의 매각기일을 그대로 들고 있어서, 다음 기일이 잡혀도 지난 물건(회색)으로 남던 것. 앱 · 웹이 같이 쓴다(auctionStore).
// 기일이 안 지났어도 최저가 · 회차가 법원과 다르면 맞춘다(날짜만 새것이고 값은 앞 회차인 물건이 있었다). 사용자가 적은 값(입찰가 · 메모 · 단계)은 바꾸지 않는다.
import type { AuctionDetail, AuctionHistoryRow } from '../types/auction';
import type { CourtItem } from './courtItems';
import { bidUnsetOf } from './confirmedPlan';

/** 법원 자료 문서 이름 — '인천지방법원 부천지원' → '부천지원'. 동부지원은 문서가 '부산동부지원' */
export const courtDocOf = (court?: string): string => {
  const t = String(court ?? '').trim().split(/\s+/).pop() ?? '';
  return t === '동부지원' ? '부산동부지원' : t === '서부지원' ? (/대구/.test(String(court)) ? '대구서부지원' : '부산서부지원') : t;
};
const caseKey = (s?: string) => String(s ?? '').replace(/\s+/g, '').replace(/\(.*$/, '');
const ymd = (s?: string) => String(s ?? '').trim().slice(0, 10).replace(/[./]/g, '-');

/** 입찰 결과가 난 물건 · 낙찰 뒤 단계 · 낙찰일을 적은 물건은 건드리지 않는다 */
export const needsCourtNext = (a: AuctionDetail): boolean => {
  return /^\d{4}-\d{2}-\d{2}$/.test(ymd(a.eventDate)) && /^\d{4}타경\d+/.test(caseKey(a.caseNumber))
    && a.status !== '낙찰' && !a.wonDate && !/낙찰|매도|유찰|취소/.test(String(a.bidStatus ?? ''));
};

const pick = (a: AuctionDetail, rows: CourtItem[]): CourtItem[] => {
  const doc = courtDocOf(a.courtName); const key = caseKey(a.caseNumber);
  const l = rows.filter((r) => caseKey(r.case) === key && courtDocOf(r.court) === doc);
  const pns = new Set(l.map((r) => Number(r.pn) || 1));
  const pn = Number(String(a.propertyNumber ?? '').replace(/\D/g, '')) || Number(/\((\d+)\)/.exec(String(a.caseNumber ?? ''))?.[1]) || 0;
  if (pn) return l.filter((r) => (Number(r.pn) || 1) === pn);
  if (pns.size <= 1) return l;
  // 물건번호를 모르는데 물건이 여럿 — 감정가가 같은 물건이 하나뿐일 때만(아니면 손대지 않는다)
  const same = l.filter((r) => Number(r.appr) > 0 && Number(r.appr) === Number(a.metrics?.appraisalValue));
  return new Set(same.map((r) => Number(r.pn) || 1)).size === 1 ? same : [];
};
/** '신건' · '1차' → 1, '3차' → 3 */
const num = (round?: string): number => (/신건/.test(String(round)) ? 1 : parseInt(String(round), 10) || 0);
const resultOf = (r: CourtItem): string => { const s = String(r.result ?? ''); return s === '02' ? '매각' : s === '03' ? '유찰' : s; };

/** 다음 기일이 없는 물건의 마지막 결과 — 매각이면 매각가 */
export type CourtEnd = { label: string; date: string; sold: number };
export type CourtNext = { auction: AuctionDetail; end: CourtEnd | null };
/** 담아 둔 물건 하나 → 법원의 이번 기일로 맞춘 물건(이미 같으면 null). 다음 기일이 없으면 그대로 두고 마지막 결과(end — 매각과 매각가 · 유찰 · 불허가)를 알려 준다 */
export const applyCourtNext = (a: AuctionDetail, items: CourtItem[], results: CourtItem[], today: string): CourtNext | null => {
  if (!needsCourtNext(a)) return null;
  const was = ymd(a.eventDate);
  const done = new Map<string, string>(); const sold = new Map<string, number>();
  pick(a, results).forEach((r) => { const s = resultOf(r); if (s) { done.set(ymd(r.date), s); if (s === '매각') sold.set(ymd(r.date), Number(r.sold) || 0); } });
  const next = pick(a, items).filter((r) => ymd(r.date) >= today && Number(r.min) > 0).sort((x, y) => ymd(x.date).localeCompare(ymd(y.date)))[0];
  const last = [...done.keys()].filter((d) => d >= was).sort().pop();
  if (!next) {
    if (!last || was >= today) return null;
    // 다음 기일이 없다 — 그 회차에 결과만 적는다
    const label = done.get(last) ?? '';
    return { auction: { ...a, auctionHistory: (a.auctionHistory ?? []).map((h) => (ymd(h.date) === last && (!h.result || h.result === '예정' || h.result === '진행') ? { ...h, result: label } : h)) }, end: { label, date: last, sold: sold.get(last) ?? 0 } };
  }

  const date = ymd(next.date); const min = Number(next.min); const fails = Number(next.fails) || 0;
  const hist: AuctionHistoryRow[] = (a.auctionHistory ?? []).map((h) => ({ ...h }));
  const open = (h: AuctionHistoryRow) => !h.result || h.result === '예정' || h.result === '진행';
  // 지난 회차 결과 — 법원 결과가 있으면 그대로, 없으면 유찰 횟수가 딱 맞을 때만 유찰
  const past = hist.filter((h) => ymd(h.date) < date);
  past.forEach((h) => { const s = done.get(ymd(h.date)); if (open(h) && s) h.result = s; });
  const blank = past.filter(open);
  if (blank.length && past.filter((h) => h.result === '유찰').length + blank.length === fails) blank.forEach((h) => { h.result = '유찰'; });
  let cur = hist.find((h) => ymd(h.date) === date);
  if (cur) { cur.minPrice = min; if (open(cur)) cur.result = ''; } else {
    const n = Math.max(0, ...past.map((h) => parseInt(h.round, 10) || 0));
    cur = { round: `${(n || fails) + 1}차`, date, minPrice: min, result: '' };
    const keep = past.length; hist.splice(0, hist.length, ...past, cur, ...hist.filter((h) => ymd(h.date) > date));
    hist.slice(keep + 1).forEach((h, i) => { h.round = `${(parseInt(cur!.round, 10) || 0) + i + 1}차`; });
  }
  if (date === was && min === Number(a.metrics?.minimumBidValue) && num(cur.round) === num(a.auctionRound)) return null;   // 이미 같다
  const m = a.metrics; const oldMin = Number(m?.minimumBidValue) || 0; const dep = Number(m?.depositValue) || 0;
  return {
    end: null,
    auction: {
      ...a, eventDate: date, auctionRound: cur.round || a.auctionRound, auctionHistory: hist,
      metrics: {
        ...m, minimumBidValue: min,
        // 보증금은 앞 회차와 같은 비율(10% · 재매각 20% …)로, 입찰가는 아직 안 정한 기본값(최저가 그대로)일 때만 따라간다
        ...(dep > 0 && oldMin > 0 ? { depositValue: Math.round((min * ([20, 30].includes(Math.round((dep / oldMin) * 100)) ? Math.round((dep / oldMin) * 100) : 10)) / 100) } : {}),
        ...(bidUnsetOf(a) ? { myBidValue: min } : {}),
      },
    },
  };
};

/** 관심물건 위 탭 — 법원 자료로 지금 어디쯤인지(2026-12-20 사용자). 종국은 취하 · 취소 · 기각만(배당종결 자료는 없어 매각된 물건은 매각에 남는다) */
export type CourtSt = '진행' | '예정' | '매각' | '종국' | '진행외';
export const COURT_ST: CourtSt[] = ['진행', '예정', '매각', '종국', '진행외'];
/** doc · pn · shop — 카드 사진을 찾는 법원 물건 번호 */
export type CourtNow = { st: CourtSt; doc: string; pn: number; shop: boolean };
const DAY = 86400000;
export const courtNowOf = (a: AuctionDetail, items: CourtItem[], results: CourtItem[], today: string): CourtNow => {
  const its = pick(a, items); const res = pick(a, results).sort((x, y) => ymd(y.date).localeCompare(ymd(x.date)));
  const next = its.filter((r) => ymd(r.date) >= today && !r.off).sort((x, y) => ymd(x.date).localeCompare(ymd(y.date)))[0];
  const off = its.find((r) => r.off); const one = next ?? off ?? its[0] ?? res[0];
  const ref = { doc: String(one?.id ?? ''), pn: Number(one?.pn) || 1, shop: /근린|상가|점포|판매|사무|업무/.test(String(one?.kind ?? a.propertyType ?? '')) };
  const won = a.status === '낙찰' || !!a.wonDate || /낙찰|매도/.test(String(a.bidStatus ?? ''));
  const date = ymd(a.eventDate); const last = res[0] ? resultOf(res[0]) : '';
  const st: CourtSt = won ? '매각'
    : next ? (next.sched ? '예정' : '진행')
      : off ? (/취하|기각|각하|취소|배당/.test(String(off.off)) ? '종국' : '진행외')
        : last === '매각' ? '매각'
          // 법원 자료에 없는 물건 — 적어 둔 매각기일로(법원은 2주 앞 물건부터 진행으로 올린다)
          : date >= today ? ((Date.parse(date) - Date.parse(today)) / DAY <= 14 ? '진행' : '예정') : '진행외';
  return { st, ...ref };
};
