// 내 물건 예상 응찰 인원 — 낙찰가예측(BidPredictTest)과 같은 조회수 모델(누적 조회 · 마지막 7일 · 차수 + 엘베 · 세대수)로.
// 매각사례 입찰가에 '인원 구간 평균율'을 쓰려고 뗐다(2026-12-10 사용자 '인원까지 해서 우리 계산으로').
// 다른 점: 낙찰가예측의 범위(시군구) 모드 · 붙여넣은 조회수는 안 쓴다 — 그 동 차트만.
import { loadHits, type HitDoc } from './agentRemote';
import { getBuildingFacts } from './buildingFacts';
import type { BuildingFacts } from './publicDataApi';
import { caseKey, fitRoundModel, lotOf, predictRound, roundsOf, type Round } from './bidPredict';

export type BidderEstimate = { exp: number; pSold: number; date: string; views: number; upTo: string; round: number; n: number; past: boolean } | { why: string };

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dongMemo = new Map<string, Promise<{ hits: HitDoc[]; facts: Map<string, BuildingFacts | null> }>>();

/** 그 동 차트 + 건축물대장(엘베 · 세대수) — 동마다 한 번 */
const dongData = (dong: string) => {
  let p = dongMemo.get(dong);
  if (!p) {
    p = (async () => {
      const hits = await loadHits(dong);
      const facts = new Map<string, BuildingFacts | null>();
      const lots = new Map<string, string>(); hits.forEach((h) => { const l = lotOf(h.addr); if (l.dong === dong && l.jibun) lots.set(`${l.dong} ${l.jibun}`, h.addr); });
      for (const [k, a] of lots) { try { facts.set(k, await getBuildingFacts(a)); } catch { facts.set(k, null); } }
      return { hits, facts };
    })().catch((e) => { dongMemo.delete(dong); throw e; });
    dongMemo.set(dong, p);
  }
  return p;
};

/** 사건번호 · 동으로 다가오는 기일의 예상 응찰 인원. 조회수 차트가 없거나 기일이 지났으면 { why } */
export const estimateBidders = async (caseNo: string, dong: string): Promise<BidderEstimate> => {
  const key = caseKey(caseNo); if (!key) return { why: '사건번호 없음' };
  if (!/(동|가|읍|면|리)$/.test(dong)) return { why: '동 모름' };
  const { hits, facts } = await dongData(dong);
  const me = hits.find((h) => h.key === key); if (!me) return { why: '조회수 자료 없음(기일 전날 받음)' };
  const today = todayIso();
  const all = roundsOf(me);
  // 다가오는 기일 — 없으면(이미 팔림 · 유찰 끝) 마지막 기일을 그날 기준으로 다시 맞혀 본다(그날 전 자료만, 2026-12-10 사용자 — 지난 물건으로 맞는지 보기)
  const mine = all.filter((r) => r.result === 'none' && r.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0] ?? all.filter((r) => r.date < today).pop();
  if (!mine) return { why: '기일 없음' };
  // 기일을 며칠 앞서 모았으면(전날까지 안 닿음) 배울 때도 그 날수 앞 값으로 — 낙찰가예측 leadOf 와 같은 셈
  const lead = mine.upTo ? Math.max(0, Math.round((Date.parse(`${mine.date}T00:00:00Z`) - Date.parse(`${mine.upTo}T00:00:00Z`)) / 864e5) - 1) : 0;
  const rounds = hits.flatMap((h) => roundsOf(h, undefined, lead));
  const from = (() => { const d = new Date(`${mine.date}T00:00:00`); d.setMonth(d.getMonth() - 24); return d.toISOString().slice(0, 10); })();   // 낙찰가예측과 같은 2년
  const apt = new Set(hits.filter((h) => /아파트/.test(h.kind)).map((h) => h.addr));
  const xf = (r: Round) => { const l = lotOf(r.addr); const f = facts.get(`${l.dong} ${l.jibun}`); return [f ? (f.elevator > 0 ? 1 : 0) : 0, f?.households && apt.has(r.addr) ? Math.log(1 + f.households) : 0, f ? 0 : 1, Math.log1p(Math.max(0, r.views)) * (r.round >= 2 ? 1 : 0)]; };
  const m = fitRoundModel(rounds.filter((r) => r.date >= from), mine.date, xf); if (!m) return { why: '배울 회차 모자람' };
  const r = rounds.find((x) => x.key === key && x.date === mine.date) ?? mine;
  const p = predictRound(m, r);
  return { exp: p.expBids, pSold: p.pSold, date: mine.date, views: r.views, upTo: r.upTo, round: r.round, n: m.n, past: mine.date < today };
};
