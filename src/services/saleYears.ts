// 매각사례(마이가 모은 인근매각) 건축연도 — 건축물대장(공식)에서. 마이(탱크)로는 받지 않는다(2026-12-01 사용자 큰 규칙:
// 공식으로 받을 수 있는 자료는 그쪽에서, 탱크는 못 받는 것만).
// 한 건물 값은 한 곳 — 건축물대장 공용 캐시(cacheBldFacts, 웹 물건분석 · 낙찰가예측이 같이 쓰는 것). 이미 있으면 받지 않고, 없는 건물만 받는다.
import type { SaleRecord } from './agentRemote';
import { resolveRegionFromAddress } from './regionResolver';
import { cacheKey, readCacheEntry } from './marketCache';
import { getBuildingFacts } from './buildingFacts';
import type { BuildingFacts } from './publicDataApi';
import { runLimited } from '../utils/runLimited';

/** '인천광역시 서해구 검암동 679-2, 인가캐슬 3층 304호' → '인천광역시 서해구 검암동 679-2'(같은 건물 묶음 — 마이 building_key 와 같은 셈) */
export const buildingKeyOf = (addr: unknown): string => {
  const s = String(addr ?? '').trim();
  const m = /^(.*?[가-힣][가-힣0-9]*(?:동|읍|면|가|리)\s+(?:산\s*)?\d+(?:-\d+)?)/.exec(s);
  return (m ? m[1] : s.split(',')[0]).replace(/\s+/g, ' ').trim();
};
const noYear = (v: unknown) => !(Number(v) > 1800);
const YEAR_AGE = 365 * 24 * 60 * 60 * 1000;

let running: Promise<number> | null = null;
/** 건축연도가 빈 매각사례에 건축물대장 연도를 붙인다(그 자리에서 고친다). 공용 캐시에 있으면 그 값, 없는 건물만 건축물대장에서 받아 캐시에 남긴다.
 *  채운 건수를 돌려준다. 같은 창에서 한 번에 하나만 돈다 */
export const fillSaleYears = (recs: SaleRecord[]): Promise<number> => (running ??= (async () => {
  try {
    const groups = new Map<string, SaleRecord[]>();
    recs.forEach((r) => {
      if (!noYear(r['건축연도'])) return;
      const k = buildingKeyOf(r['소재지']); if (!k) return;
      const l = groups.get(k); if (l) l.push(r); else groups.set(k, [r]);
    });
    if (!groups.size) return 0;
    let n = 0;
    await runLimited([...groups.keys()], 8, async (k) => {
      const region = await resolveRegionFromAddress(k).catch(() => null);
      if (!region?.bCode10 || !region.jibun) return;
      // 먼저 공용 캐시만(받지 않는다) — 있으면 끝. 없을 때만 건축물대장(getBuildingFacts 가 받아 캐시에 남긴다)
      const hit = await readCacheEntry<BuildingFacts | null>('cacheBldFacts', cacheKey(region.bCode10, region.jibun, 'y'), YEAR_AGE).catch(() => null);
      const facts = hit?.value ?? await getBuildingFacts(k);
      const y = Number(facts?.year ?? 0);
      if (!(y > 1800)) return;
      (groups.get(k) ?? []).forEach((r) => { if (noYear(r['건축연도'])) { r['건축연도'] = y; if (!r['건축연월']) r['건축연월'] = String(y); n += 1; } });
    });
    return n;
  } finally { running = null; }
})());
