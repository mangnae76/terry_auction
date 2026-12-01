// 동 하나의 경매 물건 흐름 — 기간 안 낙찰 몇 건, 그중 매도 몇 건, 나머지 보유추정(2026-12-01 사용자: 거래랭킹 경매비중 아래에도).
// 셈은 수요분석 경매비중 · 시세분석 낙찰분석과 같다(auctionNear.matchAllAfter — 낙찰 뒤 2년 안 같은 호수 매매, 거래 한 건은 낙찰 한 건에만).
// 결과는 수요분석이 쓰는 하루 공용 캐시(aucShareDay, 같은 열쇠 · 같은 꼴)에 같이 둔다 — 한 동을 두 화면이 따로 계산하지 않는다.
import { aucsForMatch, auctionsOfDong, matchAllAfter, type AucRec } from './auctionNear';
import { cacheKey, readCacheEntry, writeCache } from './marketCache';
import { fetchDongTradeDetails, tradeWindowOf, type DongTradeDetailRow } from './publicDataApi';
import { fetchApartUnits, type ApartUnit } from './vworldApi';
import { unitLabelOf } from './priceAnalysis';
import { lookupAddress } from './addressLookup';
import { runLimited } from '../utils/runLimited';

export type AucShare = { /** 기간 안 낙찰 */ aucN: number; /** 그중 기간 안 매도 */ sold: number; /** 기간 안 매매 중 낙찰된 집을 판 거래 */ rows: number };
const ymd = (d: Date) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
/** 수요분석 aucDayKey 와 같은 열쇠(시군구 코드 · 동 · 종류 · 개월 · 그날) */
export const aucShareKey = (lawd: string, dong: string, kind: string, months: number, at: number) => cacheKey(lawd, dong, kind, String(months), ymd(new Date(at)));

const busy = new Map<string, Promise<AucShare | null>>();
/** 그 동의 경매 흐름 — 저장된 하루치가 있으면 그것, 없으면 계산해 저장. 매매만(전세 거래로는 매도를 셀 수 없다) */
export const aucShareOf = (o: { sido: string; lawd: string; dong: string; kind: 'villa' | 'apt' | 'officetel'; months: number; at: number }): Promise<AucShare | null> => {
  const key = aucShareKey(o.lawd, o.dong, o.kind, o.months, o.at);
  const run = busy.get(key) ?? (async () => {
    const hit = await readCacheEntry<{ n: number; rows: number; aucN: number }>('aucShareDay', key, 36 * 3600 * 1000).catch(() => null);
    if (hit?.value && hit.value.aucN > 0) return { aucN: hit.value.aucN, sold: hit.value.n, rows: hit.value.rows };   // 낙찰 0건 저장본은 믿지 않는다(못 읽은 순간의 값일 수 있다)
    const w = tradeWindowOf(o.at, o.months); const from = ymd(w.start); const to = ymd(w.end);
    let list: AucRec[];
    try { list = await auctionsOfDong(o.sido, o.dong); } catch { return null; }   // 못 읽었으면 저장하지 않는다
    const inWin = list.filter((a) => a.ymd >= from && a.ymd <= to);
    if (!inWin.length) return { aucN: 0, sold: 0, rows: 0 };
    const aucAll = aucsForMatch(list, from);
    const t0 = w.start.getTime(); const t1 = w.end.getTime();
    const pool = (await fetchDongTradeDetails({ lawdCd5: o.lawd, propertyType: o.kind, months: o.months, dealKind: 'sale' })).rows
      .filter((r) => r.umdNm === o.dong && r.kind !== '계약해제' && (!r.dealTime || (r.dealTime >= t0 && r.dealTime <= t1)));
    // 낙찰 뒤 매매가 있는 지번만 호실 목록(공동주택가격)을 받는다
    const byLot = new Map<string, DongTradeDetailRow[]>(); pool.forEach((r) => { const l = byLot.get(r.jibun); if (l) l.push(r); else byLot.set(r.jibun, [r]); });
    const lots = [...new Set(aucAll.filter((a) => a.lot && a.ho && (byLot.get(a.lot) ?? []).some((r) => r.contractDate.replace(/\D/g, '') > a.ymd)).map((a) => a.lot))];
    const units: Record<string, ApartUnit[]> = {};
    let shaky = false;   // 호실 목록을 못 받은 곳이 있으면 — 결과는 보여 주되 저장하지 않는다(다음에 다시 계산)
    if (lots.length) {
      let b10 = '';
      for (const a of inWin.slice(0, 3)) { b10 = (await lookupAddress(a.addr, { withPrice: false }).catch(() => null))?.region?.bCode10 ?? ''; if (b10) break; }
      if (!b10) shaky = true;
      else await runLimited(lots, 4, async (j) => { try { units[j] = await fetchApartUnits(b10, j); } catch { units[j] = []; shaky = true; } });
    }
    const hitMap = matchAllAfter(aucAll, pool, (r) => unitLabelOf(units[r.jibun] ?? [], r.areaM2, r.floorNum),
      (r) => [r.contractDate, r.jibun, r.priceWon, r.floorNum, Math.round(r.areaM2 * 100)].join('|'));
    const out: AucShare = { aucN: inWin.length, sold: inWin.filter((a) => hitMap.has(a.i)).length, rows: hitMap.size };
    if (!shaky) void writeCache('aucShareDay', key, { n: out.sold, rows: out.rows, aucN: out.aucN }).catch(() => {});
    return out;
  })().finally(() => busy.delete(key));
  busy.set(key, run);
  return run;
};
