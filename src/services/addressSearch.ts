// 주소 찾기 — '정자동' 처럼 동 이름 · 도로명 · 건물 이름 일부만 적어도 후보를 띄운다.
// 카카오 주소 검색(행정구역 · 도로명 · 지번)을 먼저 보고, 모자라면 장소 검색(건물 · 아파트 이름)으로 채운다.
import { apiPath } from './apiBase';

const KEY = import.meta.env.VITE_KAKAO_REST_API_KEY ?? '';
const BASE = import.meta.env.VITE_KAKAO_GEOCODE_BASE_URL ?? apiPath('/api-kakao');
const headers = () => (!import.meta.env.DEV && KEY ? { Authorization: `KakaoAK ${KEY}` } : undefined);

export type AddressHit = {
  /** 고르면 칸에 들어갈 주소 — 도로명이 있으면 도로명, 없으면 지번 · 행정구역 */
  address: string;
  /** 아래 작은 글 — 지번 주소나 건물 이름 */
  sub: string;
};

const get = async (path: string, query: string, size: number) => {
  const params = new URLSearchParams({ query, size: String(size) });
  const res = await fetch(`${BASE}${path}?${params.toString()}`, { headers: headers() });
  if (!res.ok) return [];
  const json = (await res.json()) as { documents?: Array<Record<string, unknown>> };
  return json.documents ?? [];
};

export const searchAddress = async (q: string): Promise<AddressHit[]> => {
  const query = q.trim();
  if (query.length < 2) return [];
  const out: AddressHit[] = [];
  const seen = new Set<string>();
  const push = (h: AddressHit) => { if (h.address && !seen.has(h.address)) { seen.add(h.address); out.push(h); } };
  try {
    for (const d of await get('/v2/local/search/address.json', query, 10)) {
      const road = (d.road_address as { address_name?: string; building_name?: string } | null) ?? null;
      const jibun = String(d.address_name ?? '');
      push({ address: road?.address_name || jibun, sub: road?.address_name ? `${jibun}${road.building_name ? ` · ${road.building_name}` : ''}` : '' });
    }
    if (out.length < 5) {
      for (const d of await get('/v2/local/search/keyword.json', query, 10)) {
        const road = String(d.road_address_name ?? ''); const jibun = String(d.address_name ?? '');
        push({ address: road || jibun, sub: `${String(d.place_name ?? '')}${road && jibun ? ` · ${jibun}` : ''}` });
      }
    }
  } catch { /* 찾기가 막혀도 손으로 적을 수 있다 */ }
  return out.slice(0, 10);
};

/** 도로명 · 지번 글 → 카카오 주소 검색의 지번 주소들('인천 서구 검암동 675-16'). 경매검색 머리글 검색이 도로명을 지번으로 바꿔 맞출 때(2026-12-21) */
export const addrJibuns = async (q: string): Promise<{ jibun: string; road: string; type: string }[]> => {
  const query = q.trim(); if (query.length < 2) return [];
  try {
    return (await get('/v2/local/search/address.json', query, 30)).map((d) => ({ jibun: String(((d.address as { address_name?: string } | null) ?? null)?.address_name ?? ''), road: String(((d.road_address as { address_name?: string } | null) ?? null)?.address_name ?? ''), type: String(d.address_type ?? '') })).filter((h) => h.jibun);
  } catch { return []; }
};

/** 지번 주소 → 카카오 주소 검색이 아는 건물명(도로명 주소의 building_name). 없으면 ''.
 *  건축물대장에 이름이 비어 있는 작은 빌라(검암동 614-3 '디자인' 등)를 채운다(2026-11-19). 지번마다 한 번만 묻고 이 브라우저에 기억한다 */
const NAME_KEY = 'ta.kakaoBldName';
const nameMemo = new Map<string, Promise<string>>();
const nameStore = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(NAME_KEY) || '{}'); } catch { return {}; } };
export const kakaoBuildingName = (lot: string): Promise<string> => {
  const q = lot.replace(/\s*\(.*$/, '').replace(/\s+/g, ' ').trim();
  if (!q) return Promise.resolve('');
  const saved = nameStore()[q];
  if (saved !== undefined) return Promise.resolve(saved);
  if (!nameMemo.has(q)) {
    nameMemo.set(q, (async () => {
      try {
        const d = (await get('/v2/local/search/address.json', q, 1))[0];
        const name = String(((d?.road_address as { building_name?: string } | null) ?? null)?.building_name ?? '').trim();
        if (d) { try { const all = nameStore(); all[q] = name; localStorage.setItem(NAME_KEY, JSON.stringify(all)); } catch { /* 기억만 못 한다 */ } }
        return name;
      } catch { return ''; }
    })());
  }
  return nameMemo.get(q)!;
};

/** 장소 이름(역 · 학교 · 단지) → 위경도 — 카카오 장소 검색 첫 줄. 물건등록 › 검색 '근처 물건'(2026-12-14). 못 찾으면 null */
export const placeLatLng = async (q: string): Promise<{ name: string; lat: number; lng: number; cat: string } | null> => {
  const query = q.trim(); if (query.length < 2) return null;
  try {
    const d = (await get('/v2/local/search/keyword.json', query, 5))[0];
    if (!d) return null;
    const lat = Number(d.y); const lng = Number(d.x);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { name: String(d.place_name ?? query), lat, lng, cat: String(d.category_group_code ?? '') } : null;
  } catch { return null; }
};

/** 주소(지번 · 도로명) → 위경도. 법원 좌표가 없는 물건을 지도에 놓을 때(2026-12-15 사용자 '좌표 없는 물건도 지도에').
 *  같은 주소는 이 브라우저에 기억한다 — 500곳까지(약 40KB, localStorage 예산 규칙), 못 찾은 것도 기억해 다시 묻지 않는다 */
const GEO_KEY = 'ta.geoAddr';
const geoStore = (): Record<string, [number, number] | 0> => { try { return JSON.parse(localStorage.getItem(GEO_KEY) || '{}'); } catch { return {}; } };
export const addrLatLng = async (q: string): Promise<{ lat: number; lng: number } | null> => {
  const query = q.trim(); if (query.length < 4) return null;
  const st = geoStore(); const hit = st[query];
  if (hit !== undefined) return hit ? { lat: hit[0], lng: hit[1] } : null;
  let out: { lat: number; lng: number } | null = null;
  try {
    const d = (await get('/v2/local/search/address.json', query, 1))[0];
    const lat = Number(d?.y); const lng = Number(d?.x);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat && lng) out = { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 };
  } catch { return null; }   // 막힘 · 끊김은 기억하지 않는다 — 다음에 다시
  try {
    const keys = Object.keys(st); if (keys.length >= 500) keys.slice(0, keys.length - 499).forEach((k) => { delete st[k]; });
    st[query] = out ? [out.lat, out.lng] : 0; localStorage.setItem(GEO_KEY, JSON.stringify(st));
  } catch { /* 저장 못 해도 이번엔 쓴다 */ }
  return out;
};

/** 위경도 → 법정동 이름(시도 · 시군구 · 동) — 카카오 좌표 → 행정구역. 매물목록 지도 위 위치 표시(2026-12-14). 못 찾으면 null */
export const regionAt = async (lat: number, lng: number): Promise<{ sido: string; sigu: string; dong: string } | null> => {
  try {
    const params = new URLSearchParams({ x: String(lng), y: String(lat) });
    const res = await fetch(`${BASE}/v2/local/geo/coord2regioncode.json?${params.toString()}`, { headers: headers() });
    if (!res.ok) return null;
    const json = (await res.json()) as { documents?: Array<Record<string, unknown>> };
    const d = (json.documents ?? []).find((x) => x.region_type === 'B') ?? json.documents?.[0];
    return d ? { sido: String(d.region_1depth_name ?? ''), sigu: String(d.region_2depth_name ?? ''), dong: String(d.region_3depth_name ?? '') } : null;
  } catch { return null; }
};
