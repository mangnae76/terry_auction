// 노후도(2026-12-02 사용자) — 필지(연속지적도) 모양을 그 위 건물 사용승인 연도 색으로. 오래된 필지는 구역처럼 이어 보이고 신축 필지만 따로 떨어져 보인다.
// 자료는 브이월드 공식 두 층 — 필지 LP_PA_CBND_BUBUN · 건물정보 LT_C_BLDGINFO(사용승인일 · 건축면적). 건물에는 필지 번호가 없어 건물 가운데 점이 든 필지로 맞춘다.
// 필지 안 건물이 여럿이면 가장 큰 건물(건축면적) 연도, 그 건물 사용승인일이 비면 연도 있는 건물 중 가장 큰 것. 건물 없는 필지(도로 · 공터)는 칠하지 않는다.
// z16 타일(약 480m × 480m) 단위 — 두 층 · 여러 쪽을 한꺼번에 받는다. 받은 타일은 이 브라우저에 30일(DB 에는 넣지 않는다)
import { apiPath } from './apiBase';
import { browserCacheGet, browserCachePut } from './browserCache';

const BASE = apiPath('/api-vworld');
export const AGE_Z = 16;
const N = 2 ** AGE_Z;
const x2lng = (x: number) => (x / N) * 360 - 180;
const y2lat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / N))) * 180) / Math.PI;
export const ageTileX = (lng: number) => Math.floor(((lng + 180) / 360) * N);
export const ageTileY = (lat: number) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * N); };

/** y — 사용승인 연도(0 = 모름), p — 바깥 고리들(각각 [경도, 위도, 경도, 위도 …] 한 줄), b — 감싸는 네모 [서, 남, 동, 북] */
export type AgeBld = { y: number; p: number[][]; b: [number, number, number, number] };
type Ring = number[][];
type Feature = { properties?: Record<string, string>; geometry?: { type?: string; coordinates?: unknown } };
type Resp = { response?: { status?: string; record?: { total?: string }; result?: { featureCollection?: { features?: Feature[] } } } };

const ringsOf = (g: Feature['geometry']): Ring[] => {
  if (!g?.coordinates) return [];
  const ps = (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) as Ring[][];
  return ps.map((p) => p[0]).filter((r) => r && r.length >= 3);
};
const inside = (x: number, y: number, ring: Ring) => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const areaOf = (ring: Ring) => { let a = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]); return Math.abs(a / 2); };
const centerOf = (ring: Ring) => { let sx = 0; let sy = 0; const n = Math.max(1, ring.length - 1); for (let i = 0; i < n; i += 1) { sx += ring[i][0]; sy += ring[i][1]; } return [sx / n, sy / n]; };
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** 한 층의 모든 쪽 — 첫 쪽에서 전체 수를 보고 나머지 쪽은 한꺼번에 */
const getAll = async (layer: string, box: string, columns: string): Promise<Feature[]> => {
  const one = async (page: number) => {
    const q = new URLSearchParams({ service: 'data', version: '2.0', request: 'GetFeature', data: layer, geomFilter: `BOX(${box})`, size: '1000', page: String(page), format: 'json', crs: 'EPSG:4326', geometry: 'true', attribute: 'true', columns });
    const res = await fetch(`${BASE}/req/data?${q.toString()}`);
    if (!res.ok) throw new Error(`vworld ${res.status}`);
    const r = ((await res.json()) as Resp).response;
    if (r?.status === 'NOT_FOUND') return { fs: [] as Feature[], total: 0 };
    if (r?.status !== 'OK') throw new Error(`vworld ${r?.status}`);
    return { fs: r.result?.featureCollection?.features ?? [], total: Number(r.record?.total ?? 0) };
  };
  const first = await one(1);
  const pages = Math.min(6, Math.ceil(first.total / 1000));
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => one(i + 2)));
  return [first.fs, ...rest.map((r) => r.fs)].flat();
};

const build = (parcels: Feature[], blds: Feature[]): AgeBld[] => {
  const P = parcels.flatMap((f) => ringsOf(f.geometry)).map((ring) => {
    let w = 999; let s = 999; let e = -999; let n = -999;
    ring.forEach(([x, y]) => { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; });
    return { ring, w, s, e, n, best: -1, bestY: 0, known: -1, knownY: 0, sum: 0, blds: [] as Array<[number, Ring]> };
  });
  const out: AgeBld[] = [];
  const pack = (y: number, ring: Ring, b: [number, number, number, number]) => out.push({ y, p: [ring.flatMap(([x, yy]) => [r6(x), r6(yy)])], b: [r6(b[0]), r6(b[1]), r6(b[2]), r6(b[3])] });
  blds.forEach((f) => {
    const d = String(f.properties?.useapr_day ?? '').trim();
    const yr = /^(19|20)\d{2}/.test(d) ? Number(d.slice(0, 4)) : 0;
    ringsOf(f.geometry).forEach((ring) => {
      const ar = Number(f.properties?.archarea) || areaOf(ring) * 111320 * Math.cos((ring[0][1] * Math.PI) / 180) * 110540;   // 건축면적(㎡), 없으면 모양 넓이
      const [cx, cy] = centerOf(ring);
      const p = P.find((q) => cx >= q.w && cx <= q.e && cy >= q.s && cy <= q.n && inside(cx, cy, q.ring));
      if (!p) {   // 필지를 못 찾은 건물(경계 밖 등) — 건물 모양 그대로
        let w = 999; let s = 999; let e = -999; let n = -999;
        ring.forEach(([x, y]) => { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; });
        pack(yr, ring, [w, s, e, n]); return;
      }
      p.sum += ar; p.blds.push([yr, ring]);
      if (ar > p.best) { p.best = ar; p.bestY = yr; }
      if (yr && ar > p.known) { p.known = ar; p.knownY = yr; }
    });
  });
  // 큰 필지(5,000㎡ 넘음)에 건물이 조금(바닥면적 합이 필지의 5% 미만)이면 — 숲 · 공원 · 학교 운동장 등. 필지 전체를 칠하면 동네가 통째로 낡아 보여 건물 모양만 칠한다
  const m2 = (ring: Ring) => { const la = (ring[0][1] * Math.PI) / 180; return areaOf(ring) * 111320 * Math.cos(la) * 110540; };
  P.forEach((p) => {
    if (p.best < 0) return;
    const pa = m2(p.ring);
    if (pa > 5000 && p.sum < pa * 0.05) { p.blds.forEach(([yr, ring]) => { let w = 999; let s = 999; let e = -999; let n = -999; ring.forEach(([x, y]) => { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; }); pack(yr, ring, [w, s, e, n]); }); return; }
    pack(p.bestY || p.knownY, p.ring, [p.w, p.s, p.e, p.n]);
  });
  return out;
};

const memo = new Map<string, Promise<AgeBld[] | null>>();
/** 이미 받아 둔 타일(그리기용) — 받는 중이면 없다 */
export const ageReady = new Map<string, AgeBld[]>();
/** 타일 하나의 필지(연도 붙음). 못 받으면 null(다음에 다시 묻는다) */
export const ageTile = (x: number, y: number): Promise<AgeBld[] | null> => {
  const id = `${x}_${y}`;
  const hit = memo.get(id); if (hit) return hit;
  const p = (async () => {
    const bk = `bldAge3_${id}`;
    const saved = await browserCacheGet<AgeBld[]>(bk, 30 * 24 * 3600 * 1000);
    if (saved) { ageReady.set(id, saved); return saved; }
    const box = `${x2lng(x)},${y2lat(y + 1)},${x2lng(x + 1)},${y2lat(y)}`;
    const [parcels, blds] = await Promise.all([getAll('LP_PA_CBND_BUBUN', box, 'ag_geom'), getAll('LT_C_BLDGINFO', box, 'useapr_day,archarea,ag_geom')]);
    const out = build(parcels, blds);
    ageReady.set(id, out);
    void browserCachePut(bk, out);
    return out;
  })().catch((e) => { memo.delete(id); console.warn('[노후도]', e); return null; });
  memo.set(id, p);
  return p;
};
