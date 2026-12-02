// 지도 학원가(2026-12-02 사용자) — 학원(카카오 학원 업종)이 가까이 모인 곳을 도형으로 묶고 학원 수 단계 색 · 'N개 / ○○동 1위' 이름표.
// 시군구 하나를 통째로 받는다 — 동 1위를 매기려면 그 동 학원가를 다 알아야 해서. 카카오는 한 범위에 45곳까지만 주므로 넘으면 네모를 넷으로 나눠 다시 묻는다.
// 받은 결과(학원가 목록)는 이 브라우저에 30일. 학원비는 넣지 않는다(사용자).
import { searchCategoryRect, type NearbyPlace } from './kakaoNearby';
import { dongsOfSgg, type SggDong } from './zoning';
import { apiPath } from './apiBase';
import { browserCacheGet, browserCachePut } from './browserCache';

/** 학원가 하나 — n 학원 수, hull 감싸는 도형(경도 · 위도 쌍), dong 법정동, top 그 동 1위인가, pts 묶인 학원 자리(입지비교 — 가장 가까운 실제 학원까지 잰다) */
export type AcademyZone = { n: number; hull: Array<[number, number]>; dong: string; top: boolean; pts?: Array<[number, number]> };

type Rect = [number, number, number, number];
type Pt = { id: string; lat: number; lng: number };

/** 동시에 묻는 수를 줄인다(카카오 한도) */
const pool = <T,>(limit: number) => {
  let run = 0; const q: Array<() => void> = [];
  const next = () => { if (run >= limit || !q.length) return; run += 1; q.shift()!(); };
  return (fn: () => Promise<T>) => new Promise<T>((res, rej) => { q.push(() => fn().then(res, rej).finally(() => { run -= 1; next(); })); next(); });
};

/** 네모 안 학원 전부 — 45곳 넘으면 넷으로 나눈다(작은 네모는 그만 나누고 45곳만) */
const collect = async (rect: Rect, run: ReturnType<typeof pool<unknown>>, out: Map<string, Pt>, depth = 0): Promise<void> => {
  const first = (await run(() => searchCategoryRect('AC5', rect, 1))) as Awaited<ReturnType<typeof searchCategoryRect>>;
  if (!first) throw new Error('kakao');
  const [w, s, e, n] = rect;
  if (first.total > 45 && depth < 9 && (e - w) > 0.0008) {
    const mx = (w + e) / 2; const my = (s + n) / 2;
    await Promise.all(([[w, s, mx, my], [mx, s, e, my], [w, my, mx, n], [mx, my, e, n]] as Rect[]).map((r) => collect(r, run, out, depth + 1)));
    return;
  }
  first.docs.forEach((d) => out.set(d.id, d));
  const pages = Math.min(3, Math.ceil(Math.min(first.total, 45) / 15));
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => run(() => searchCategoryRect('AC5', rect, i + 2)))) as Array<Awaited<ReturnType<typeof searchCategoryRect>>>;
  rest.forEach((r) => r?.docs.forEach((d) => out.set(d.id, d)));
};

const kx = (lat: number) => 111320 * Math.cos((lat * Math.PI) / 180);
/** 가까운 학원끼리 묶기 — 서로 EPS m 안이면 같은 무리(이어지면 계속). 100m — 길 건너까지 한 학원가(2026-12-02 사용자, 55m 에서 넓힘). 입지비교 학원가도 이 묶음 하나 */
const EPS = 100;
const MIN_N = 5;
const groups = (pts: Pt[]): Pt[][] => {
  if (!pts.length) return [];
  const lat0 = pts[0].lat; const KX = kx(lat0); const KY = 110540;
  const cell = new Map<string, number[]>();
  const key = (x: number, y: number) => `${Math.floor(x / EPS)},${Math.floor(y / EPS)}`;
  const xy = pts.map((p) => [(p.lng - pts[0].lng) * KX, (p.lat - lat0) * KY]);
  xy.forEach(([x, y], i) => { const k = key(x, y); const a = cell.get(k); if (a) a.push(i); else cell.set(k, [i]); });
  const seen = new Uint8Array(pts.length); const out: Pt[][] = [];
  for (let i = 0; i < pts.length; i += 1) {
    if (seen[i]) continue;
    const g: number[] = []; const st = [i]; seen[i] = 1;
    while (st.length) {
      const j = st.pop()!; g.push(j);
      const cx = Math.floor(xy[j][0] / EPS); const cy = Math.floor(xy[j][1] / EPS);
      for (let a = -1; a <= 1; a += 1) for (let b = -1; b <= 1; b += 1) (cell.get(`${cx + a},${cy + b}`) ?? []).forEach((m) => {
        if (seen[m]) return;
        if (Math.hypot(xy[m][0] - xy[j][0], xy[m][1] - xy[j][1]) <= EPS) { seen[m] = 1; st.push(m); }
      });
    }
    if (g.length >= MIN_N) out.push(g.map((m) => pts[m]));
  }
  return out;
};

/** 감싸는 도형(볼록 껍질)을 가운데에서 PAD m 만큼 넓힌다 — 한 건물에 몰려 있으면 작은 네모 */
const PAD = 14;
const hullOf = (g: Pt[]): Array<[number, number]> => {
  const lat0 = g[0].lat; const KX = kx(lat0); const KY = 110540;
  const P = [...new Map(g.map((p) => [`${p.lng.toFixed(6)},${p.lat.toFixed(6)}`, [p.lng, p.lat] as [number, number]])).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * KX * (b[1] - o[1]) * KY - (a[1] - o[1]) * KY * (b[0] - o[0]) * KX;
  let H: Array<[number, number]> = [];
  if (P.length >= 3) {
    const lo: Array<[number, number]> = []; const up: Array<[number, number]> = [];
    P.forEach((p) => { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); });
    [...P].reverse().forEach((p) => { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); });
    H = [...lo.slice(0, -1), ...up.slice(0, -1)];
  }
  const cx = P.reduce((a, p) => a + p[0], 0) / P.length; const cy = P.reduce((a, p) => a + p[1], 0) / P.length;
  if (H.length < 3) {   // 점 하나 · 한 줄 — 감싸는 네모
    const xs = P.map((p) => p[0]); const ys = P.map((p) => p[1]);
    const w = Math.min(...xs) - PAD / KX; const e = Math.max(...xs) + PAD / KX; const s = Math.min(...ys) - PAD / KY; const n = Math.max(...ys) + PAD / KY;
    return [[w, s], [e, s], [e, n], [w, n]];
  }
  return H.map(([x, y]) => { const dx = (x - cx) * KX; const dy = (y - cy) * KY; const d = Math.hypot(dx, dy) || 1; return [x + ((dx / d) * PAD) / KX, y + ((dy / d) * PAD) / KY] as [number, number]; });
};

const inRing = (x: number, y: number, ring: Array<{ lat: number; lng: number }>) => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i].lng; const yi = ring[i].lat; const xj = ring[j].lng; const yj = ring[j].lat;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};

/** 이 점의 시군구(법정 코드 5자리) — 브이월드 읍면동 경계. 같은 동네(약 1km)는 한 번만 묻는다 */
const sggMemo = new Map<string, Promise<string>>();
export const sggCodeAt = (lat: number, lng: number): Promise<string> => {
  const k = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  if (!sggMemo.has(k)) sggMemo.set(k, (async () => {
    const q = new URLSearchParams({ service: 'data', request: 'GetFeature', data: 'LT_C_ADEMD_INFO', geomFilter: `POINT(${lng} ${lat})`, format: 'json', size: '1', crs: 'EPSG:4326', geometry: 'false', attribute: 'true' });
    try {
      const res = await fetch(`${apiPath('/api-vworld')}/req/data?${q.toString()}`);
      const j = (await res.json()) as { response?: { result?: { featureCollection?: { features?: Array<{ properties?: { emd_cd?: string } }> } } } };
      const cd = String(j.response?.result?.featureCollection?.features?.[0]?.properties?.emd_cd ?? '');
      if (!/^\d{8}/.test(cd)) { sggMemo.delete(k); return ''; }
      return cd.slice(0, 5);
    } catch { sggMemo.delete(k); return ''; }
  })());
  return sggMemo.get(k)!;
};

const zoneMemo = new Map<string, Promise<AcademyZone[] | null>>();
/** 시군구 하나의 학원가 — 못 받으면 null(다음에 다시) */
export const academyZonesOf = (lawd5: string): Promise<AcademyZone[] | null> => {
  const hit = zoneMemo.get(lawd5); if (hit) return hit;
  const p = (async () => {
    const bk = `acadZones2_${lawd5}`;   // 2 — 100m 묶음 · 학원 자리(pts)
    const saved = await browserCacheGet<AcademyZone[]>(bk, 30 * 24 * 3600 * 1000);
    if (saved) return saved;
    const dongs: SggDong[] = await dongsOfSgg(lawd5);
    if (!dongs.length) throw new Error('dongs');
    let w = 999; let s = 999; let e = -999; let n = -999;
    dongs.forEach((d) => d.ring.forEach((q) => { if (q.lng < w) w = q.lng; if (q.lng > e) e = q.lng; if (q.lat < s) s = q.lat; if (q.lat > n) n = q.lat; }));
    const pts = new Map<string, Pt>();
    await collect([w, s, e, n], pool<unknown>(6), pts);
    // 시군구 안 학원만(네모 모서리는 옆 시군구)
    const mine = [...pts.values()].filter((p) => dongs.some((d) => inRing(p.lng, p.lat, d.ring)));
    const zones: AcademyZone[] = groups(mine).map((g) => {
      const cx = g.reduce((a, p) => a + p.lng, 0) / g.length; const cy = g.reduce((a, p) => a + p.lat, 0) / g.length;
      const dong = dongs.find((d) => inRing(cx, cy, d.ring))?.name ?? '';
      return { n: g.length, hull: hullOf(g), dong, top: false, pts: g.map((q) => [Math.round(q.lng * 1e6) / 1e6, Math.round(q.lat * 1e6) / 1e6] as [number, number]) };
    });
    const best = new Map<string, AcademyZone>();
    zones.forEach((z) => { if (!z.dong) return; const b = best.get(z.dong); if (!b || z.n > b.n) best.set(z.dong, z); });
    best.forEach((z) => { z.top = true; });
    void browserCachePut(bk, zones);
    return zones;
  })().catch((err) => { zoneMemo.delete(lawd5); console.warn('[학원가]', err); return null; });
  zoneMemo.set(lawd5, p);
  return p;
};

/** 입지비교 학원가(2026-12-02 사용자) — 지도 학원 도형과 같은 묶음. 이 점 둘레 radius 안 학원가마다 '가장 가까운 실제 학원'까지 거리 · 그 학원 자리.
 *  예전엔 1km 안 학원 45곳으로 따로 무리를 찾고 계산한 가운데 점까지 재 · 그 둘레 300m 학원 수를 세어 지도 도형과 숫자가 달랐다. 점수(거리 점수 × 학원 수 비율)는 complexCompare 그대로 */
export const academyZonesNear = async (lat: number, lng: number, radius = 1000): Promise<NearbyPlace[]> => {
  const d = radius / 110540; const dl = radius / kx(lat);
  const codes = [...new Set((await Promise.all([[lat, lng], [lat + d, lng], [lat - d, lng], [lat, lng + dl], [lat, lng - dl]].map(([a, b]) => sggCodeAt(a, b)))).filter(Boolean))];
  const lists = await Promise.all(codes.map((c) => academyZonesOf(c)));
  if (lists.some((l) => l === null)) throw new Error('academy zones');
  const KX = kx(lat); const out: NearbyPlace[] = [];
  lists.flat().forEach((z) => {
    if (!z?.pts?.length) return;
    let best: [number, number] = z.pts[0]; let bm = Infinity;
    z.pts.forEach((q) => { const m = Math.hypot((q[0] - lng) * KX, (q[1] - lat) * 110540); if (m < bm) { bm = m; best = q; } });
    if (bm > radius) return;
    const m = Math.max(1, Math.round(bm));
    out.push({ name: `학원가 · 학원 ${z.n.toLocaleString('ko-KR')}곳`, distanceMeters: m, distance: m >= 1000 ? `${(m / 1000).toFixed(2)}km` : `${m}m`, category: '교육 > 학원가', lat: best[1], lng: best[0] });
  });
  return out.sort((a, b) => a.distanceMeters - b.distanceMeters);
};
