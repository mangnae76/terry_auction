// 용도지역 — 브이월드 2D 데이터(LT_C_UQ111 도시지역 용도지역)에서 가까운 상업지역까지의 거리.
// 입지조건 '인프라'의 상업지 — 가게 하나가 아니라 도시계획상 상업지역(중심 · 일반 · 근린 · 유통상업지역) 구역 경계까지 잰다(2026-11-10).
// 브이월드는 CORS 를 막고 키를 query 로 받아 중계 서버(/api-vworld)가 키를 붙인다
import { apiPath } from './apiBase';
import type { NearbyPlace } from './kakaoNearby';
import { browserCacheGet, browserCachePut } from './browserCache';
import { DAY, sharedCached } from './sharedCache';
import { readCache } from './marketCache';

const VWORLD_BASE = apiPath('/api-vworld');
type Ring = number[][];
type Feature = { properties?: { uname?: string }; geometry?: { type?: string; coordinates?: unknown } };

/** 위경도 → 이 점 둘레의 평면 m(가까운 거리만 재므로 평면으로 충분) */
const toXY = (lat0: number, lng0: number) => {
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180); const ky = 110540;
  return { xy: (lng: number, lat: number) => [(lng - lng0) * kx, (lat - lat0) * ky] as const, back: (x: number, y: number) => ({ lat: lat0 + y / ky, lng: lng0 + x / kx }) };
};
/** 점(0,0)이 다각형 안인가 — 반직선 세기 */
const inside = (ring: Array<readonly [number, number]>) => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
    if ((yi > 0) !== (yj > 0) && 0 < ((xj - xi) * (0 - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
/** 점(0,0)에서 선분까지 가장 가까운 점 */
const nearestOnSeg = (a: readonly [number, number], b: readonly [number, number]) => {
  const dx = b[0] - a[0]; const dy = b[1] - a[1]; const L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / L)) : 0;
  return [a[0] + t * dx, a[1] + t * dy] as const;
};
const polygonsOf = (g: Feature['geometry']): Ring[][] => {
  if (!g?.coordinates) return [];
  if (g.type === 'Polygon') return [g.coordinates as Ring[]];
  if (g.type === 'MultiPolygon') return g.coordinates as Ring[][];
  return [];
};

/** 이 점이 들어 있는 법정 읍면동 경계(가장 큰 다각형의 바깥 고리) — 브이월드 LT_C_ADEMD_INFO. 단지 입지비교 범위 '읍면동'을 지도에(2026-11-11) */
const dongMemo = new Map<string, Promise<Array<{ lat: number; lng: number }> | null>>();
export const dongShapeOf = (lat: number, lng: number) => {
  const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  if (!dongMemo.has(key)) dongMemo.set(key, (async () => {
    // 이 브라우저(30일) → 우리 DB(공용 캐시 vwDongShape, 180일) → 브이월드 — 랭킹지도가 동 100여 곳 경계를 한꺼번에 그려도 사람마다 다시 묻지 않게(2026-12-03 DB 에도)
    return sharedCached<Array<{ lat: number; lng: number }>>({
      collection: 'vwDongShape', id: key, browserKey: `dongShape1_${key}`, browserTtl: 30 * DAY, dbTtl: 180 * DAY, ok: (v) => !!v && v.length >= 3,
      fetch: async () => {
        const pre = await shapeFromSgg(lat, lng).catch(() => null);   // 미리 받은 시군구 경계에서 먼저(2026-12-05)
        if (pre) return pre;
        const q = new URLSearchParams({ service: 'data', request: 'GetFeature', data: 'LT_C_ADEMD_INFO', geomFilter: `POINT(${lng} ${lat})`, format: 'json', size: '5', crs: 'EPSG:4326', geometry: 'true', attribute: 'true' });
        try {
          const res = await fetch(`${VWORLD_BASE}/req/data?${q.toString()}`);
          if (!res.ok) return null;
          const json = (await res.json()) as { response?: { result?: { featureCollection?: { features?: Feature[] } } } };
          const f = json.response?.result?.featureCollection?.features?.[0];
          const rings = polygonsOf(f?.geometry).map((poly) => poly[0] ?? []).sort((a, b) => b.length - a.length);
          const ring = rings[0] ?? [];
          return ring.length >= 3 ? ring.map((p) => ({ lat: p[1], lng: p[0] })) : null;
        } catch { return null; }
      },
    });
  })());
  return dongMemo.get(key)!;
};

/** 시군구(법정 코드 5자리)의 읍면동 — 이름 · 코드 · 경계(가장 큰 다각형 바깥 고리). 브이월드 LT_C_ADEMD_INFO(공식).
 *  경매도구 › 중개사무소의 읍면동 고르기 · 그 동 안 부동산 찾기 범위(2026-12-01). 이 브라우저에 30일 */
export type SggDong = { name: string; code: string; ring: Array<{ lat: number; lng: number }> };
const sggMemo = new Map<string, Promise<SggDong[]>>();
export const dongsOfSgg = (lawd5: string): Promise<SggDong[]> => {
  if (!/^\d{5}$/.test(lawd5)) return Promise.resolve([]);
  if (!sggMemo.has(lawd5)) sggMemo.set(lawd5, (async () => {
    // 이 브라우저(30일) → 우리 DB(공용 캐시 vwSggDongs, 180일) → 브이월드(2026-12-03 DB 에도)
    const out = await sharedCached<SggDong[]>({
      collection: 'vwSggDongs', id: lawd5, browserKey: `sggDongs1_${lawd5}`, browserTtl: 30 * DAY, dbTtl: 180 * DAY, ok: (v) => !!v && v.length > 0,
      fetch: async () => {
        const q = new URLSearchParams({ service: 'data', request: 'GetFeature', data: 'LT_C_ADEMD_INFO', attrFilter: `emd_cd:like:${lawd5}`, format: 'json', size: '1000', crs: 'EPSG:4326', geometry: 'true', attribute: 'true' });
        try {
          const res = await fetch(`${VWORLD_BASE}/req/data?${q.toString()}`);
          if (!res.ok) return null;
          const json = (await res.json()) as { response?: { result?: { featureCollection?: { features?: Feature[] } } } };
          return (json.response?.result?.featureCollection?.features ?? []).map((f) => {
            const pr = (f as unknown as { properties?: Record<string, string> }).properties ?? {};
            const ring = polygonsOf(f.geometry).map((poly) => poly[0] ?? []).sort((a, b) => b.length - a.length)[0] ?? [];
            return { name: String(pr.emd_kor_nm ?? ''), code: String(pr.emd_cd ?? ''), ring: ring.map((pt) => ({ lat: pt[1], lng: pt[0] })) };
          }).filter((d) => d.name && d.ring.length >= 3).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
        } catch { return null; }
      },
    });
    if (!out?.length) sggMemo.delete(lawd5);
    return out ?? [];
  })());
  return sggMemo.get(lawd5)!;
};

/** 미리 받은 시군구 경계에서 이 점이 든 동 — GitHub 가 새벽에 시군구마다 읍면동 경계(vwSggDongs)와 시군구 테두리 표(vwSggIndex/all)를 받아 둔다
 *  (jobs/trade-nightly/preload.mjs, 2026-12-05). 테두리 안인 시군구만 열어 보고, 못 찾으면 null(그땐 브이월드에 바로 묻는다) */
let sggIndex: Promise<Record<string, number[]> | null> | null = null;
const inRing = (ring: Array<{ lat: number; lng: number }>, lat: number, lng: number) => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i]; const b = ring[j];
    if ((a.lat > lat) !== (b.lat > lat) && lng < ((b.lng - a.lng) * (lat - a.lat)) / (b.lat - a.lat) + a.lng) c = !c;
  }
  return c;
};
const shapeFromSgg = async (lat: number, lng: number) => {
  if (!sggIndex) sggIndex = readCache<Record<string, number[]>>('vwSggIndex', 'all', 400 * DAY).catch(() => null);
  const idx = await sggIndex; if (!idx) { sggIndex = null; return null; }
  const cands = Object.entries(idx).filter(([, b]) => b.length === 4 && lat >= b[0] && lng >= b[1] && lat <= b[2] && lng <= b[3]).map(([c]) => c);
  for (const c of cands) {
    const hit = (await dongsOfSgg(c).catch(() => [] as SggDong[])).find((d) => inRing(d.ring, lat, lng));
    if (hit) return hit.ring;
  }
  return null;
};

/** 이 점이 들어 있는 필지의 경계(바깥 고리, 위경도) — 브이월드 연속지적도(LP_PA_CBND_BUBUN). 아파트 단지 테두리를 그린다(2026-11-11).
 *  같은 점은 이 창에서 한 번만 받는다. 못 받으면 null */
const parcelMemo = new Map<string, Promise<Array<{ lat: number; lng: number }> | null>>();
export const parcelShapeOf = (lat: number, lng: number) => {
  const key = `${lat.toFixed(6)},${lng.toFixed(6)}`;
  if (!parcelMemo.has(key)) parcelMemo.set(key, (async () => {
    const q = new URLSearchParams({ service: 'data', request: 'GetFeature', data: 'LP_PA_CBND_BUBUN', geomFilter: `POINT(${lng} ${lat})`, format: 'json', size: '5', crs: 'EPSG:4326', geometry: 'true', attribute: 'true' });
    try {
      const res = await fetch(`${VWORLD_BASE}/req/data?${q.toString()}`);
      if (!res.ok) return null;
      const json = (await res.json()) as { response?: { result?: { featureCollection?: { features?: Feature[] } } } };
      const f = json.response?.result?.featureCollection?.features?.[0];
      const ring = polygonsOf(f?.geometry)[0]?.[0] ?? [];
      return ring.length >= 3 ? ring.map((p) => ({ lat: p[1], lng: p[0] })) : null;
    } catch { return null; }
  })());
  return parcelMemo.get(key)!;
};

/** 단지형 빌라 동별 자리 — 브이월드 도로명주소 건물(LT_C_SPBD)에서 그 건물 이름의 동(buld_nm_dc '1동')마다 건물 중심.
 *  지번 점 둘레 약 70m 안에서 이름이 같은 건물만. { '1': {lat,lng}, '2': … } — 못 받으면 빈 값(그땐 지번 점 하나로, 2026-11-30 사용자: 둘레에 대충 찍기 반대) */
const dongSpotMemo = new Map<string, Promise<Record<string, { lat: number; lng: number }>>>();
const normName = (s: unknown) => String(s ?? '').replace(/\s+/g, '').replace(/[()]/g, '');
export const buildingDongSpots = (lat: number, lng: number, name: string) => {
  const key = `${lat.toFixed(6)},${lng.toFixed(6)},${normName(name)}`;
  if (!dongSpotMemo.has(key)) dongSpotMemo.set(key, (async () => {
    const nm = normName(name); if (!nm) return {};
    // 이 브라우저(30일) → 우리 DB(공용 캐시 vwBldDongSpots, 180일) → 브이월드 — 새로고침마다 VWorld 에 90번씩 다시 묻던 것(2026-11-30, 12-03 DB 에도).
    // 동이 하나도 안 나온 건물(빈 값)은 이 브라우저에만 30일 기억한다(DB 에는 적지 않는다). 못 받은 것은 어디에도 적지 않는다
    const bk = `dongSpots1_${key}`;
    const saved = await browserCacheGet<Record<string, { lat: number; lng: number }>>(bk, 30 * DAY);
    if (saved) return saved;
    let empty = false;
    const got = await sharedCached<Record<string, { lat: number; lng: number }>>({
      collection: 'vwBldDongSpots', id: key, browserKey: bk, browserTtl: 30 * DAY, dbTtl: 180 * DAY, ok: (v) => !!v && Object.keys(v).length > 0,
      fetch: async () => {
        const d = 0.0007;
        const q = new URLSearchParams({ service: 'data', request: 'GetFeature', data: 'LT_C_SPBD', geomFilter: `BOX(${lng - d},${lat - d},${lng + d},${lat + d})`, format: 'json', size: '200', crs: 'EPSG:4326', geometry: 'true', attribute: 'true' });
        try {
          const res = await fetch(`${VWORLD_BASE}/req/data?${q.toString()}`);
          if (!res.ok) return null;
          const json = (await res.json()) as { response?: { result?: { featureCollection?: { features?: Array<Feature & { properties?: { buld_nm?: string; buld_nm_dc?: string } }> } } } };
          const out: Record<string, { lat: number; lng: number }> = {};
          (json.response?.result?.featureCollection?.features ?? []).forEach((f) => {
            const bn = normName(f.properties?.buld_nm); const dc = String(f.properties?.buld_nm_dc ?? '').trim();
            if (!bn || !(bn === nm || bn.includes(nm) || nm.includes(bn))) return;
            const dk = dc.replace(/동$/, '').trim(); if (!dk) return;
            const ring = polygonsOf(f.geometry)[0]?.[0] ?? []; if (ring.length < 3) return;
            const xs = ring.map((p) => p[0]); const ys = ring.map((p) => p[1]);
            out[dk] = { lat: (Math.min(...ys) + Math.max(...ys)) / 2, lng: (Math.min(...xs) + Math.max(...xs)) / 2 };
          });
          empty = !Object.keys(out).length;
          return out;
        } catch { return null; }
      },
    });
    if (got && Object.keys(got).length) return got;
    if (empty) void browserCachePut(bk, {});
    return {};
  })());
  return dongSpotMemo.get(key)!;
};

/** 이 점에서 가장 가까운 상업지역 — 안에 있으면 1m, 1.3km 안에 없거나 못 받으면 빈 배열 */
export const fetchCommercialZone = async (lat: number, lng: number): Promise<NearbyPlace[]> => {
  const d = 0.012;
  const q = new URLSearchParams({ service: 'data', request: 'GetFeature', data: 'LT_C_UQ111', geomFilter: `BOX(${lng - d},${lat - d},${lng + d},${lat + d})`, format: 'json', size: '1000', crs: 'EPSG:4326', geometry: 'true', attribute: 'true' });
  try {
    const res = await fetch(`${VWORLD_BASE}/req/data?${q.toString()}`);
    if (!res.ok) return [];
    const json = (await res.json()) as { response?: { result?: { featureCollection?: { features?: Feature[] } } } };
    const feats = (json.response?.result?.featureCollection?.features ?? []).filter((f) => /상업지역/.test(f.properties?.uname ?? ''));
    const { xy, back } = toXY(lat, lng);
    let best: { m: number; x: number; y: number; name: string } | null = null;
    feats.forEach((f) => polygonsOf(f.geometry).forEach((poly) => {
      const outer = (poly[0] ?? []).map((p) => xy(p[0], p[1]));
      if (outer.length < 3) return;
      const name = f.properties?.uname ?? '상업지역';
      if (inside(outer)) { best = { m: 1, x: 0, y: 0, name }; return; }
      for (let i = 0; i < outer.length; i += 1) {
        const [x, y] = nearestOnSeg(outer[i], outer[(i + 1) % outer.length]);
        const m = Math.hypot(x, y);
        if (!best || m < best.m) best = { m, x, y, name };
      }
    }));
    const b = best as { m: number; x: number; y: number; name: string } | null;
    if (!b || b.m > 1300) return [];
    const at = back(b.x, b.y); const m = Math.max(1, Math.round(b.m));
    return [{ name: b.name, distanceMeters: m, distance: m >= 1000 ? `${(m / 1000).toFixed(2)}km` : `${m}m`, category: '용도지역 > 상업지역', lat: at.lat, lng: at.lng }];
  } catch {
    return [];
  }
};
