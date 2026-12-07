// 지번 좌표 동 묶음(2026-12-07 사용자 '위치정보요약DB로 받아 DB 한 곳에') — 주소정보누리집 위치정보요약DB(주출입구 좌표) + 건물DB(지번 ↔ 도로명)를 이어
// 법정동 하나에 문서 하나로 넣어 둔 것(Supabase cache_docs 'lotGeo', id = 법정동코드 10자리, payload.b = { 지번: [위도, 경도] }).
// 지도는 지번마다 카카오에 묻지 않고 동 하나를 한 번에 읽는다. 묶음이 없는 동(아직 안 넣은 시도)은 undefined → 예전처럼 카카오로 찾는다.
import { jibunKeyOf } from './buildingFacts';
import { readCacheEntry } from './marketCache';

type GeoBundle = { b: Record<string, [number, number]>; n?: number; ym?: string };
const AGE = 400 * 24 * 60 * 60 * 1000;   // 월별 전체분으로 덮어쓴다 — 오래돼도 쓴다
const memo = new Map<string, Promise<GeoBundle | null>>();
const bundleOf = (bCode10: string) => {
  let p = memo.get(bCode10);
  if (!p) { p = readCacheEntry<GeoBundle>('lotGeo', bCode10, AGE).then((r) => r?.value ?? null).catch(() => null); memo.set(bCode10, p); }
  return p;
};

/** 그 동 묶음에서 지번들의 좌표를 꺼낸다 — 묶음이 없으면 undefined(카카오로 찾아야 함), 있으면 찾은 지번만 담아 준다 */
export const lotGeoOf = async (bCode10: string, jibuns: string[]): Promise<Record<string, { lat: number; lng: number }> | undefined> => {
  if (!bCode10) return undefined;
  const bun = await bundleOf(bCode10);
  if (!bun || !bun.b) return undefined;
  const out: Record<string, { lat: number; lng: number }> = {};
  jibuns.forEach((j) => { const v = bun.b[jibunKeyOf(j)]; if (v && v[0] && v[1]) out[j] = { lat: v[0], lng: v[1] }; });
  return out;
};
