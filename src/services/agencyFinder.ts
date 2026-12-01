// 경매도구 › 중개사무소 — 읍면동 경계 안의 부동산(카카오 장소 분류 '중개업소' AG2, 지도 도구 '부동산'과 같은 자료)을 모은다(2026-12-01).
import { shortAgencyName } from './agencyBook';
// 카카오는 한 번 찾기에 45곳(15곳 × 3쪽)까지만 준다 — 가득 차면 그 칸을 넷으로 나눠 다시 찾는다.
// 모은 목록은 따로 저장하지 않는다(사용자 결정 전 — 같은 자료 먼저 묻기 규칙). 즐겨찾기만 중개업체 목록(userPrefs.agencies)에 담는다.
import type { SggDong } from './zoning';

export type AgencyPlace = {
  /** 카카오 장소 번호 */
  id: string;
  name: string;
  phone: string;
  /** 지번 주소 */
  addr: string;
  road: string;
  lat: number;
  lng: number;
  /** 카카오 장소 페이지 */
  url: string;
  /** 어느 읍면동에서 찾았나 */
  dong: string;
};
type KPlace = { id: string; place_name: string; phone?: string; address_name?: string; road_address_name?: string; x: string; y: string; place_url?: string };
type KPaging = { totalCount: number; hasNextPage: boolean; nextPage: () => void };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type KakaoNS = any;

/** 점이 다각형 안에 있나(경도 x · 위도 y) */
const inRing = (lat: number, lng: number, ring: SggDong['ring']) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i]; const b = ring[j];
    if ((a.lat > lat) !== (b.lat > lat) && lng < ((b.lng - a.lng) * (lat - a.lat)) / (b.lat - a.lat) + a.lng) inside = !inside;
  }
  return inside;
};

/** 한 네모 칸(서 · 남 · 동 · 북)을 찾는다 — 45곳이 넘으면 넷으로 나눈다(깊이 4까지) */
const searchRect = (k: KakaoNS, rect: [number, number, number, number], depth: number, out: Map<string, KPlace>, stop: () => boolean): Promise<void> => new Promise((resolve) => {
  if (stop()) { resolve(); return; }
  const places = new k.services.Places();
  const got: KPlace[] = [];
  const done = async (total: number) => {
    if (total > 45 && depth < 4) {
      const [w, s, e, n] = rect; const mx = (w + e) / 2; const my = (s + n) / 2;
      for (const r of [[w, s, mx, my], [mx, s, e, my], [w, my, mx, n], [mx, my, e, n]] as Array<[number, number, number, number]>) await searchRect(k, r, depth + 1, out, stop);
    } else got.forEach((p) => out.set(p.id, p));
    resolve();
  };
  const cb = (data: KPlace[], status: string, pg: KPaging) => {
    if (status !== k.services.Status.OK) { void done(0); return; }
    got.push(...data);
    // 45곳을 넘으면 나눌 것이라 남은 쪽은 받지 않는다
    if (pg.totalCount > 45 && depth < 4) { void done(pg.totalCount); return; }
    if (pg.hasNextPage) pg.nextPage(); else void done(pg.totalCount);
  };
  places.categorySearch('AG2', cb, { rect: `${rect[0]},${rect[1]},${rect[2]},${rect[3]}` });
});

/** 고른 읍면동들 안의 부동산 — 동마다 경계 네모로 찾고, 경계 안 · 주소에 그 동 이름이 든 곳만 남긴다 */
export const findAgencies = async (k: KakaoNS, dongs: SggDong[], stop: () => boolean = () => false, onDong?: (name: string, n: number) => void): Promise<AgencyPlace[]> => {
  const all = new Map<string, AgencyPlace>();
  for (const d of dongs) {
    if (stop()) break;
    const lats = d.ring.map((p) => p.lat); const lngs = d.ring.map((p) => p.lng);
    const raw = new Map<string, KPlace>();
    await searchRect(k, [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)], 0, raw, stop);
    let n = 0;
    raw.forEach((p) => {
      const lat = Number(p.y); const lng = Number(p.x);
      const addr = String(p.address_name ?? '');
      if (!inRing(lat, lng, d.ring) && !addr.includes(` ${d.name} `)) return;
      if (all.has(p.id)) return;
      all.set(p.id, { id: p.id, name: shortAgencyName(p.place_name), phone: String(p.phone ?? ''), addr, road: String(p.road_address_name ?? ''), lat, lng, url: String(p.place_url ?? ''), dong: d.name });
      n += 1;
    });
    onDong?.(d.name, n);
  }
  return [...all.values()];
};

/** 휴대전화(010 · 011 …)인가 — 나중에 문자 보낼 때 이 번호만 */
export const isMobile = (phone: string) => /^01[016789]/.test(String(phone ?? '').replace(/\D/g, ''));
