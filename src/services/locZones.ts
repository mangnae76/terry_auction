// 손품조사1 ① 입지 — 선 끝 학원가 · 상권 도형(2026-12-05 사용자). 지도 오른쪽 학원 · 상권 단추와 같은 자료 · 같은 색.
// 학원가는 입지 거리(가장 가까운 실제 학원)가 든 그 묶음, 상권은 가장 가까운 상가 모인 곳까지(도형 가장자리, 안이면 0)
import { academyZonesOf, sggCodeAt, type AcademyZone } from './academyMap';
import { tradeZonesOf, type TradeZone } from './tradeZoneMap';
import { ACAD_CLS, TRADE_CLS, zoneColor } from './zoneTiers';

type LL = { lat: number; lng: number };
const kx = (lat: number) => 111320 * Math.cos((lat * Math.PI) / 180);
const ringOf = (hull: Array<[number, number]>): LL[] => hull.map(([lng, lat]) => ({ lat, lng }));
const inside = (p: LL, ring: LL[]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i]; const b = ring[j]; if ((a.lat > p.lat) !== (b.lat > p.lat) && p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) c = !c; } return c; };
/** 점 → 도형 가장자리의 가장 가까운 자리 · 거리(m). 안이면 0 · 그 점 */
const nearestEdge = (p: LL, ring: LL[]) => {
  if (ring.length >= 3 && inside(p, ring)) return { m: 0, at: p };
  const KX = kx(p.lat); const KY = 110540;
  let best = { m: Infinity, at: ring[0] };
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]; const b = ring[(i + 1) % ring.length];
    const ax = (a.lng - p.lng) * KX; const ay = (a.lat - p.lat) * KY; const bx = (b.lng - p.lng) * KX; const by = (b.lat - p.lat) * KY;
    const dx = bx - ax; const dy = by - ay; const L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    const x = ax + t * dx; const y = ay + t * dy; const m = Math.hypot(x, y);
    if (m < best.m) best = { m, at: { lat: p.lat + y / KY, lng: p.lng + x / KX } };
  }
  return best;
};
export type LocZone = { ring: LL[]; color: string; n: number; name: string };

/** 학원가 — 입지에서 고른 학원(선 끝 점)이 든 묶음 */
export const academyZoneAt = async (at: LL): Promise<LocZone | null> => {
  const cd = await sggCodeAt(at.lat, at.lng).catch(() => ''); if (!cd) return null;
  const zs = (await academyZonesOf(cd).catch(() => null)) ?? [];
  const z = zs.find((x: AcademyZone) => (x.pts ?? []).some(([lng, lat]) => Math.abs(lat - at.lat) < 1e-6 && Math.abs(lng - at.lng) < 1e-6))
    ?? zs.find((x) => inside(at, ringOf(x.hull)));
  return z && z.hull.length >= 3 ? { ring: ringOf(z.hull), color: zoneColor(ACAD_CLS, z.n), n: z.n, name: `학원가 · 학원 ${z.n.toLocaleString('ko-KR')}곳` } : null;
};

/** 상권 — 빌라에서 가장 가까운 상가 모인 곳(도형 가장자리까지). 서울 · 인천 · 경기만(파일이 있는 시도) */
export const nearestTradeZone = async (from: LL): Promise<(LocZone & { m: number; at: LL }) | null> => {
  const cd = await sggCodeAt(from.lat, from.lng).catch(() => ''); if (!cd) return null;
  const zs = (await tradeZonesOf(cd.slice(0, 2))) ?? [];
  let best: { z: TradeZone; m: number; at: LL } | null = null;
  zs.forEach((z) => { if (z.hull.length < 3) return; const e = nearestEdge(from, ringOf(z.hull)); if (!best || e.m < best.m) best = { z, m: e.m, at: e.at }; });
  if (!best) return null;
  const b = best as { z: TradeZone; m: number; at: LL };
  return { ring: ringOf(b.z.hull), color: zoneColor(TRADE_CLS, b.z.n), n: b.z.n, name: `상권 · ${b.z.name || b.z.top || '상가 모인 곳'} · 상가 ${b.z.n.toLocaleString('ko-KR')}곳`, m: b.m, at: b.at };
};

/** 주변시설 '상권' 한 곳 — 인프라 점수에 쓰는 꼴(가장자리까지, 안이면 1m, 1km 밖이면 없음). 주변시설 받기 · 저장해 둔 주변시설 모두 이것으로 */
export const tradeZonePlaces = async (lat: number, lng: number) => {
  const t = await nearestTradeZone({ lat, lng }).catch(() => null);
  const m = t ? Math.max(1, Math.round(t.m)) : 0;
  return t && m <= 1000 ? [{ name: t.name, distanceMeters: m, distance: m >= 1000 ? `${(m / 1000).toFixed(2)}km` : `${m}m`, category: '상권', lat: t.at.lat, lng: t.at.lng }] : [];
};
