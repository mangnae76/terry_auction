// 지도 상권(2026-12-02 사용자) — 소상공인시장진흥공단 상가(상권)정보(공식, 공공데이터)의 '주요상권' 경계 + 상권 안 상가 수.
// 미리 만든 파일(public/data/trade-zones-{시도코드}.json, jobs/trade-zones/build.mjs)만 읽는다 — 공공데이터 서버가 한꺼번에 묻는 요청을 막아(429)
// 사용자마다 브라우저에서 상권 수십 곳을 물으면 느리고 자주 실패했다. 지금 파일은 서울 · 인천 · 경기.
// 보이는 모양 · 수 · 순위는 학원가와 같은 그림(KakaoMapTools makeZoneLayer)으로 그린다.

import { readCache } from './marketCache';
import { DAY } from './sharedCache';

/** 상권 하나 — n 상가 수, hull 경계(경도 · 위도 쌍), name 상권 이름, top 그 시도 1위면 '인천 1위' */
export type TradeZone = { n: number; hull: Array<[number, number]>; name: string; top: string };

/** 서울 · 경기 · 인천 모두 '상가 모인 곳'(상가 위치를 50m 안끼리 묶고 20곳 이상, 음식 · 소매 · 생활서비스) — 주요상권 목록에 없는 동네 상권까지.
 *  인천 2026-12-03, 서울 · 경기 2026-12-04(사용자 '한 기준으로'). 이름표는 '○○동 1위'(동 기준). 만드는 법은 jobs/trade-zones/clusters.mjs */
const TRADE_ZONE_FILE: Record<string, string> = { '11': 'trade-clusters-11', '28': 'trade-clusters-28', '41': 'trade-clusters-41' };
/** 파일이 있는 시도 */
export const TRADE_ZONE_SIDO = ['11', '28', '41'];

const memo = new Map<string, Promise<TradeZone[] | null>>();
/** 시도(법정 코드 2자리)의 주요상권 — 파일이 없는 시도는 빈 목록, 못 받으면 null(다음에 다시) */
export const tradeZonesOf = (sido2: string): Promise<TradeZone[] | null> => {
  if (!TRADE_ZONE_SIDO.includes(sido2)) return Promise.resolve([]);
  const hit = memo.get(sido2); if (hit) return hit;
  // DB 먼저 — GitHub 가 매달 기준 달(분기)이 바뀐 시도만 다시 받아 둔다(cache_docs 'tradeClusters', jobs/trade-zones/run-clusters.mjs, 2026-12-05). 없으면 사이트 파일
  const p = readCache<{ zones?: TradeZone[] }>('tradeClusters', sido2, 400 * DAY).catch(() => null)
    .then((db) => (db?.zones?.length ? db.zones : fetch(`/data/${TRADE_ZONE_FILE[sido2] ?? `trade-zones-${sido2}`}.json`)
      .then((r) => { if (!r.ok) throw new Error(`trade-zones ${r.status}`); return r.json() as Promise<{ zones: TradeZone[] }>; })
      .then((j) => j.zones ?? [])))
    .catch((err) => { memo.delete(sido2); console.warn('[상권]', err); return null; });
  memo.set(sido2, p);
  return p;
};

/** 공공데이터 탭 상권 목록 — 시도마다 어디서 읽는지(DB · 사이트 파일) · 기준 달 · 상권 수. 기준 달 '202609' → '2026-09' */
export const tradeZoneInfo = async (sido2: string): Promise<{ src: 'DB' | '파일'; at: string; n: number | null }> => {
  const ymOf = (v: unknown) => { const t = String(v ?? ''); return /^\d{6}$/.test(t) ? `${t.slice(0, 4)}-${t.slice(4)}` : t || '-'; };
  const db = await readCache<{ at?: string; zones?: TradeZone[] }>('tradeClusters', sido2, 400 * DAY).catch(() => null);
  if (db?.zones?.length) return { src: 'DB', at: ymOf(db.at), n: db.zones.length };
  const j = await fetch(`/data/${TRADE_ZONE_FILE[sido2] ?? `trade-zones-${sido2}`}.json`).then((r) => (r.ok ? r.json() as Promise<{ at?: string; zones?: TradeZone[] }> : null)).catch(() => null);
  return { src: '파일', at: ymOf(j?.at), n: Array.isArray(j?.zones) ? j!.zones!.length : null };
};
