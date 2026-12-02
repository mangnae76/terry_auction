// 노후도(2026-12-02 사용자) — 건물 모양마다 사용승인 뒤 몇 년인지 색으로. 자료는 브이월드 건물정보(LT_C_BLDGINFO, 공식)의 건물 모양 + 사용승인일.
// z16 타일(약 480m × 480m) 단위로 받는다 — 압축 약 80KB · 0.7초. 받은 타일은 이 브라우저에 30일(DB 에는 넣지 않는다).
// 사용승인일이 비어 있는 건물도 있다(동네마다 약 45~80% 만 채워짐) — 그 건물은 y=0(모름)으로 둔다.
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
type Feature = { properties?: { useapr_day?: string }; geometry?: { type?: string; coordinates?: unknown } };

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
const compact = (f: Feature): AgeBld | null => {
  const g = f.geometry; if (!g?.coordinates) return null;
  const polys = (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) as number[][][][];
  const p: number[][] = []; let w = 999; let s = 999; let e = -999; let n = -999;
  polys.forEach((poly) => {
    const ring = poly[0]; if (!ring || ring.length < 3) return;
    const flat: number[] = [];
    ring.forEach(([lng, lat]) => { flat.push(r6(lng), r6(lat)); if (lng < w) w = lng; if (lng > e) e = lng; if (lat < s) s = lat; if (lat > n) n = lat; });
    p.push(flat);
  });
  if (!p.length) return null;
  const d = String(f.properties?.useapr_day ?? '').trim();
  const y = /^(19|20)\d{2}/.test(d) ? Number(d.slice(0, 4)) : 0;
  return { y, p, b: [r6(w), r6(s), r6(e), r6(n)] };
};

const memo = new Map<string, Promise<AgeBld[] | null>>();
/** 타일 하나의 건물들. 못 받으면 null(다음에 다시 묻는다) */
export const ageTile = (x: number, y: number): Promise<AgeBld[] | null> => {
  const id = `${x}_${y}`;
  const hit = memo.get(id); if (hit) return hit;
  const p = (async () => {
    const bk = `bldAge1_${id}`;
    const saved = await browserCacheGet<AgeBld[]>(bk, 30 * 24 * 3600 * 1000);
    if (saved) return saved;
    const box = `${x2lng(x)},${y2lat(y + 1)},${x2lng(x + 1)},${y2lat(y)}`;
    const out: AgeBld[] = [];
    for (let page = 1; page <= 6; page += 1) {
      const q = new URLSearchParams({ service: 'data', version: '2.0', request: 'GetFeature', data: 'LT_C_BLDGINFO', geomFilter: `BOX(${box})`, size: '1000', page: String(page), format: 'json', crs: 'EPSG:4326', geometry: 'true', attribute: 'true', columns: 'useapr_day,ag_geom' });
      const res = await fetch(`${BASE}/req/data?${q.toString()}`);
      if (!res.ok) throw new Error(`vworld ${res.status}`);
      const json = (await res.json()) as { response?: { status?: string; record?: { total?: string }; result?: { featureCollection?: { features?: Feature[] } } } };
      const r = json.response;
      if (r?.status === 'NOT_FOUND') break;
      if (r?.status !== 'OK') throw new Error(`vworld ${r?.status}`);
      const fs = r.result?.featureCollection?.features ?? [];
      fs.forEach((f) => { const c = compact(f); if (c) out.push(c); });
      if (fs.length < 1000 || page * 1000 >= Number(r.record?.total ?? 0)) break;
    }
    void browserCachePut(bk, out);
    return out;
  })().catch((e) => { memo.delete(id); console.warn('[노후도]', e); return null; });
  memo.set(id, p);
  return p;
};
