// 동 하나의 세대수 — 건축물대장(건축HUB) 표제부를 훑어 종류별로 더한 값. 수요분석 · 거래랭킹이 같이 쓴다.
// 한 번 받으면 세 종류(연립·다세대 · 아파트 · 오피스텔)가 다 나와 동 하나에 한 벌로 30일 저장(cacheDongUnitsAll).
// 하루 한도로 못 받으면 앱 물건상세가 받아 둔 연립·다세대 값(cacheDongUnits)이라도 쓴다.
import { cacheKey, CACHE_TTL, readCacheEntry, writeCache } from './marketCache';
import { DONG_UNITS_VER, fetchDongUnits, type DongUnits } from './publicDataApi';
import { resolveRegionFromAddress } from './regionResolver';

export type UnitKind = 'villa' | 'apt' | 'officetel';
const YEAR = 365 * 24 * 60 * 60 * 1000;

/** 이 창에서 받은(받는 중인) 동 — 같은 동을 두 번 부르지 않는다. 종류(연립 · 아파트 · 오피스텔)를 바꿔도
 *  한 번 받은 세 종류를 그대로 쓴다(로그인 전이라 저장본을 못 읽을 때도). 못 받은 동은 지워 다시 부를 수 있게 */
const inFlight = new Map<string, Promise<DongUnits | null>>();
/** 다 받은 동 — 저장본을 다시 읽지 않고 바로 꺼낸다 */
const received = new Map<string, DongUnits>();
const unitsOnce = (bCode10: string): Promise<DongUnits | null> => {
  const had = inFlight.get(bCode10);
  if (had) return had;
  // 다 받은 값(full)만 믿는다 — 2026-11-30 전 저장본은 대장 쪽이 빠진 채 더해진 것이 있다(검암동 아파트 940 · 실제 약 4,700). 표시가 없으면 다시 받는다
  const id = cacheKey(bCode10);
  const job = (async (): Promise<DongUnits | null> => {
    const hit = await readCacheEntry<DongUnits>('cacheDongUnitsAll', id, CACHE_TTL.units);
    if (hit?.value?.full === DONG_UNITS_VER) return hit.value;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const v = await fetchDongUnits(bCode10);
        if (v.villa + v.apt + v.officetel > 0) void writeCache('cacheDongUnitsAll', id, v, Date.now());
        return v;
      } catch { if (attempt === 0) await new Promise((r) => setTimeout(r, 1200)); }
    }
    // 못 받았다 — 다 받았던 옛 값(1년 안)만. 쪽이 빠진 옛 값은 쓰지 않는다(틀린 숫자보다 '못 받음')
    const old = await readCacheEntry<DongUnits>('cacheDongUnitsAll', id, YEAR);
    return old?.value?.full === DONG_UNITS_VER ? old.value : null;
  })().catch(() => null);
  inFlight.set(bCode10, job);
  void job.then((v) => { if (v === null) inFlight.delete(bCode10); else received.set(bCode10, v); });
  return job;
};

/** '시도 시군구 동' → 그 종류 세대수. 0 = 받았는데 없음 · -1 = 못 받음(한도 · 오류) */
export const fetchDongUnitCount = async (address: string, kind: UnitKind): Promise<number> => {
  try {
    const region = await resolveRegionFromAddress(address);
    if (!region?.bCode10) return -1;
    const got = await unitsOnce(region.bCode10);
    if (got !== null) return got[kind];
    // 앱이 받아 둔 연립 값(cacheDongUnits)도 같은 쪽 빠짐이 있을 수 있어 쓰지 않는다(2026-11-30)
  } catch { /* 못 받음 */ }
  return -1;
};

/** 저장된 값만 본다(건축물대장은 부르지 않는다) — 화면을 다시 열 때 한꺼번에 읽어 '받는 중'을 짧게. 없으면 undefined */
export const peekDongUnitCount = async (address: string, kind: UnitKind): Promise<number | undefined> => {
  try {
    const region = await resolveRegionFromAddress(address);
    if (!region?.bCode10) return undefined;
    // 이 창에서 이미 받은 동이면 저장본을 읽지 않고 그 값을(받는 중인 동은 기다리지 않는다)
    const mem = received.get(region.bCode10);
    if (mem) return mem[kind];
    // 다 받은 저장본(full)만 — 없으면 undefined 라 다시 받는다
    const hit = await readCacheEntry<DongUnits>('cacheDongUnitsAll', cacheKey(region.bCode10), CACHE_TTL.units);
    if (hit?.value?.full === DONG_UNITS_VER) return hit.value[kind];
  } catch { /* 저장본 없음 */ }
  return undefined;
};

/** 한 값 + 적어 둔 시각 — 물건정보 '세대수' 칸(갱신 시각을 같이 적는다). 예전엔 물건정보가 따로 cacheDongUnits 에 빌라 값만 저장했다 —
 *  같은 동을 두 번 받아 두 곳에 쌓여 하나(cacheDongUnitsAll)로 합쳤다(2026-12-02 사용자 'Supabase 안 겹치는 것 하나로') */
export const dongUnitEntry = async (address: string, kind: UnitKind): Promise<{ value: number; savedAt: number } | null> => {
  try {
    const region = await resolveRegionFromAddress(address);
    if (!region?.bCode10) return null;
    const hit = await readCacheEntry<DongUnits>('cacheDongUnitsAll', cacheKey(region.bCode10), CACHE_TTL.units);
    if (hit?.value?.full === DONG_UNITS_VER) return { value: hit.value[kind], savedAt: hit.savedAt };
    const got = await unitsOnce(region.bCode10);
    return got ? { value: got[kind], savedAt: Date.now() } : null;
  } catch { return null; }
};
