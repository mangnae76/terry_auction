// 물건 한 채의 건축물대장(표제부) 사실 — 세대수 · 주차대수 · 승강기 수 · 사용승인 해 · 건물명.
// 한 곳(Supabase cache_docs 'bldDong')에서 읽는다(2026-12-04 사용자 '이원화 하지 말고 한 곳에'):
//  1) 동 묶음(id = 법정동 10자리) — 새벽 작업(jobs/trade-nightly/blddong.mjs)이 서울 · 경기 · 인천 세대 있는 건물을 동 단위로 받아 둔 것. 동 하나 한 번 읽으면 그 동 건물 전부
//  2) 묶음에 없는 건물(상가 등 · 다른 시도 · 아직 안 받은 동)만 건축물대장을 하나씩 받아 같은 곳(id = 동코드_지번)에 남긴다. 대장에 없음은 { none: true }
import { cachedEntryOrStale, cacheKey, CACHE_TTL, readCacheEntry } from './marketCache';
import { fetchBuildingFacts, fetchBuildingRecap, fetchBuildingTitleRows, fetchUnitSupply, pickBuildingTitle, type BuildingFacts, type BuildingTitle, type RecapRow, type TitleRow } from './publicDataApi';
import { dongCanon } from './dongName';
import { resolveRegionFromAddress } from './regionResolver';

/** 묶음 한 칸 — [사용승인 해, 세대수, 주차, 엘베, 건물명, 가구수(판 2부터)] */
type Lot = [number, number, number, number, string, number?];
type DongBundle = { b: Record<string, Lot>; n?: number; at?: string };

/** 지번 열쇠 — 새벽 작업 blddong.mjs jibunKey 와 같다('657-5' · '산12' · '12'). 지번 꼴이 아니면 '' */
export const jibunKeyOf = (jibun: string) => {
  const m = String(jibun ?? '').replace(/\s+/g, '').match(/^(산)?(\d+)(?:-(\d+))?$/);
  if (!m) return '';
  const b = Number(m[2]); const j = Number(m[3] ?? 0);
  return b ? `${m[1] ? '산' : ''}${b}${j ? `-${j}` : ''}` : '';
};

const BUNDLE_AGE = 400 * 24 * 60 * 60 * 1000;   // 묶음은 매달 바뀐 것만 고친다 — 오래돼도 쓴다
const bundles = new Map<string, Promise<DongBundle | null>>();
const bundleOf = (bCode10: string) => {
  let p = bundles.get(bCode10);
  if (!p) {
    p = readCacheEntry<DongBundle>('bldDong', bCode10, BUNDLE_AGE).then((r) => r?.value ?? null).catch(() => null);
    bundles.set(bCode10, p);
  }
  return p;
};
const fromLot = (l: Lot): BuildingFacts => ({ ...(l[0] ? { year: l[0] } : {}), households: l[1], parking: l[2], elevator: l[3], name: l[4], ...(l[5] !== undefined ? { families: l[5] } : {}) });

/** 주소 → 그 필지의 건축물대장 사실. 못 찾으면 null */
export const getBuildingFacts = async (address: string): Promise<BuildingFacts | null> => {
  try {
    const region = await resolveRegionFromAddress(address);
    if (!region?.bCode10 || !region.jibun) return null;
    const key = jibunKeyOf(region.jibun);
    if (!key) return null;
    const lot = (await bundleOf(region.bCode10))?.b?.[key];
    if (lot) return fromLot(lot);
    // 묶음에 없는 건물만 하나씩 — 받은 값(대장에 없음 포함)은 같은 곳에 1년. 오류 · 한도는 남기지 않는다(fetchBuildingFacts 가 throw)
    const got = await cachedEntryOrStale<BuildingFacts | { none: true }>('bldDong', cacheKey(region.bCode10, key), CACHE_TTL.units,
      async () => (await fetchBuildingFacts(region.bCode10, key)) ?? { none: true }, () => true, 365 * 24 * 60 * 60 * 1000);
    const v = got.value;
    return !v || 'none' in v ? null : v;
  } catch {
    return null;
  }
};

/** 동 묶음에서만 꺼낸다(받지 않는다) — 묶음이 없는 동이면 undefined, 묶음에 없는 지번(세대 없는 건물)이면 null.
 *  손품조사 표 · 지도 엘베를 건물마다 대장 부르지 않고 바로 채운다(2026-12-04 사용자 '받으면 엘베 항상 보이게') */
export const bundleFacts = async (bCode10: string, jibun: string): Promise<BuildingFacts | null | undefined> => {
  const bun = await bundleOf(bCode10);
  if (!bun) return undefined;
  const lot = bun.b?.[jibunKeyOf(jibun)];
  return lot ? fromLot(lot) : null;
};
/** 주소의 동 코드(10자리) — 카카오(이 브라우저에 저장) */
export const bCode10Of = async (address: string) => (await resolveRegionFromAddress(address).catch(() => null))?.bCode10 ?? '';

/** 주소 → 건축물대장 표제부(그 동). 필지의 표제부는 건축물대장 동 묶음과 같은 저장소(bldDong, id = 동코드_지번_t)에 한 번 남겨
 *  다음부터는 바로 꺼낸다(2026-12-10 사용자 '한 곳에 저장'). 대장에 없음도 { none } 으로 1년. 못 찾으면 null */
const titles = new Map<string, Promise<BuildingTitle | null>>();
export const getBuildingTitle = (address: string): Promise<BuildingTitle | null> => {
  const k = String(address ?? '').trim();
  let p = titles.get(k);
  if (!p) {
    p = (async () => {
      try {
        const region = await resolveRegionFromAddress(k);
        if (!region?.bCode10 || !region.jibun) return null;
        const key = jibunKeyOf(region.jibun);
        if (!key) return null;
        const got = await cachedEntryOrStale<{ rows: TitleRow[] } | { none: true }>('bldDong', cacheKey(region.bCode10, key, 't'), 365 * 24 * 60 * 60 * 1000,
          async () => { const rows = await fetchBuildingTitleRows(region.bCode10, key); return rows && rows.length ? { rows } : { none: true }; }, () => true);
        const v = got.value;
        const t = !v || 'none' in v ? null : pickBuildingTitle(v.rows, k);
        if (!t || (t.landAreaTotal && t.buildingCoverage && t.floorAreaRatio)) return t;
        /* 동이 여럿인 필지 — 대지 · 건폐율 · 용적률은 총괄표제부에서(같은 저장소, id = 동코드_지번_r). 동별 값이 있으면 그대로 */
        const rc = await cachedEntryOrStale<RecapRow | { none: true }>('bldDong', cacheKey(region.bCode10, key, 'r'), 365 * 24 * 60 * 60 * 1000,
          async () => (await fetchBuildingRecap(region.bCode10, key)) ?? { none: true }, () => true).catch(() => null);
        const r = rc?.value; if (!r || 'none' in r) return t;
        const area = (n: number) => (n ? `${n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}㎡ (${(n / 3.305785).toLocaleString('ko-KR', { maximumFractionDigits: 3 })}평)` : '');
        const pct = (n: number) => (n ? `${n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}%` : '');
        return { ...t, landAreaTotal: t.landAreaTotal || area(r.plat), buildingCoverage: t.buildingCoverage || pct(r.bc), floorAreaRatio: t.floorAreaRatio || pct(r.vl) };
      } catch { return null; }
    })();
    titles.set(k, p);
  }
  return p;
};

/** 주소 · 호실 글('에이동 5층502호') → 그 호실의 전용 · 공용(주거공용 = 공급 − 전용)면적, 건축물대장 전유공용면적.
 *  아파트 단지 면적과 같은 저장소 · 같은 열쇠(cacheBldFacts sup_…)에 한 해(2026-12-18 사용자 '공용면적 받아서 채워'). 못 찾으면 null */
const pubuses = new Map<string, Promise<{ exclusive: number; common: number } | null>>();
export const getUnitPubuse = (address: string, unitText: string): Promise<{ exclusive: number; common: number } | null> => {
  const k = `${String(address ?? '').trim()}|${String(unitText ?? '').trim()}`;
  let p = pubuses.get(k);
  if (!p) {
    p = (async () => {
      try {
        const u = String(unitText ?? '');
        const ho = (/(\d+)\s*호/.exec(u) || [])[1] || ''; if (!ho) return null;
        const dm = /([A-Za-z0-9가-힣.]+)동(?!\S*호)/.exec(u.replace(/\d+\s*층.*$/, '').trim()) || /([A-Za-z0-9가-힣.]+)동/.exec(u);
        const dong = dm ? dongCanon(dm[1]) : '';
        const region = await resolveRegionFromAddress(String(address ?? '').trim());
        if (!region?.bCode10 || !region.jibun) return null;
        const key = jibunKeyOf(region.jibun); if (!key) return null;
        const got = await cachedEntryOrStale('cacheBldFacts', cacheKey('sup', region.bCode10, key, dong || '-', ho), 365 * 24 * 60 * 60 * 1000,
          () => fetchUnitSupply(region.bCode10, key, dong, ho), (v) => v !== null);
        const v = got.value; if (!v) return null;
        return { exclusive: v.exclusive, common: Math.round((v.supply - v.exclusive) * 100) / 100 };
      } catch { return null; }
    })();
    pubuses.set(k, p);
  }
  return p;
};
