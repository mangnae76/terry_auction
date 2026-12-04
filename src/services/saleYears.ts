// 매각사례(마이가 모은 인근매각) 건축연도 — 건축물대장(공식)에서. 마이(탱크)로는 받지 않는다(2026-12-01 사용자 큰 규칙:
// 공식으로 받을 수 있는 자료는 그쪽에서, 탱크는 못 받는 것만).
// 한 건물 값은 한 곳 — 건축물대장 동 묶음(bldDong, getBuildingFacts). 묶음에 있으면 받지 않고, 없는 건물만 받는다.
import type { SaleRecord } from './agentRemote';
import { getBuildingFacts } from './buildingFacts';
import { runLimited } from '../utils/runLimited';

/** '인천광역시 서해구 검암동 679-2, 인가캐슬 3층 304호' → '인천광역시 서해구 검암동 679-2'(같은 건물 묶음 — 마이 building_key 와 같은 셈) */
export const buildingKeyOf = (addr: unknown): string => {
  const s = String(addr ?? '').trim();
  const m = /^(.*?[가-힣][가-힣0-9]*(?:동|읍|면|가|리)\s+(?:산\s*)?\d+(?:-\d+)?)/.exec(s);
  return (m ? m[1] : s.split(',')[0]).replace(/\s+/g, ' ').trim();
};
const noYear = (v: unknown) => !(Number(v) > 1800);

/* 이 브라우저 기억 — 건물(지번)마다 찾은 연도, 대장에도 없으면 0(30일 뒤 다시 찾음). 화면을 열 때마다 전국 수백 건을 다시 묻던 것(2026-12-04 사용자 '둘 다 해봐') */
const MEM_KEY = 'saleYears.v1';
const MISS_TTL = 30 * 24 * 3600 * 1000;
type Mem = Record<string, { y: number; at: number }>;
let memP: Promise<Mem> | null = null;
const memLoad = () => (memP ??= import('./browserCache').then(({ browserCacheGet }) => browserCacheGet<Mem>(MEM_KEY, 365 * 24 * 3600 * 1000)).then((m) => m ?? {}).catch(() => ({} as Mem)));
const memSave = (m: Mem) => import('./browserCache').then(({ browserCachePut }) => browserCachePut(MEM_KEY, m)).catch(() => undefined);

let chain: Promise<unknown> = Promise.resolve();
/** 건축연도가 빈 매각사례에 건축물대장 연도를 붙인다(그 자리에서 고친다). 부르는 쪽이 조회한 지역의 사례만 넘긴다(전국을 한꺼번에 하지 않는다).
 *  이 브라우저 기억 → 동 묶음(bldDong) → 건축물대장 차례. 채운 건수를 돌려준다. 같은 창에서 차례로 돈다 */
export const fillSaleYears = (recs: SaleRecord[]): Promise<number> => {
  const job = chain.then(() => fillNow(recs));
  chain = job.catch(() => 0);
  return job;
};
const fillNow = async (recs: SaleRecord[]): Promise<number> => {
  const groups = new Map<string, SaleRecord[]>();
  recs.forEach((r) => {
    if (!noYear(r['건축연도'])) return;
    const k = buildingKeyOf(r['소재지']); if (!k) return;
    const l = groups.get(k); if (l) l.push(r); else groups.set(k, [r]);
  });
  if (!groups.size) return 0;
  const mem = await memLoad(); const now = Date.now();
  let n = 0; let dirty = false;
  const put = (k: string, y: number) => { (groups.get(k) ?? []).forEach((r) => { if (noYear(r['건축연도'])) { r['건축연도'] = y; if (!r['건축연월']) r['건축연월'] = String(y); n += 1; } }); };
  const ask: string[] = [];
  groups.forEach((_, k) => { const e = mem[k]; if (e && e.y > 1800) put(k, e.y); else if (!(e && now - e.at < MISS_TTL)) ask.push(k); });
  await runLimited(ask, 8, async (k) => {
    // getBuildingFacts 가 동 묶음(bldDong)을 먼저 읽고, 없는 건물만 받아 같은 곳에 남긴다
    let facts: Awaited<ReturnType<typeof getBuildingFacts>> | undefined;
    try { facts = await getBuildingFacts(k); } catch { return; }   // 받다 끊긴 것은 기억하지 않는다(다음에 다시)
    const y = Number(facts?.year ?? 0);
    mem[k] = { y: y > 1800 ? y : 0, at: Date.now() }; dirty = true;
    if (y > 1800) put(k, y);
  });
  if (dirty) void memSave(mem);
  return n;
};
