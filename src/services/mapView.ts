// 지도 한 벌 — 카카오맵이 열리면 카카오맵, 못 열면(키 없음 · 도메인 미등록 · 막힘) 지금처럼 브이월드(Leaflet).
// 화면은 여기 몇 가지(범위 맞추기 · 원 · 선 · 표식 · 지우기)만 부른다 — 지도를 바꿔도 화면 코드는 그대로.
// 표식은 상자(className)에 html 을 넣는다. size 가 없으면 크기 0 인 상자의 왼쪽 위가 그 좌표(화면 CSS 가 점 · 이름표를 놓는다),
// size 가 있으면 그 크기 상자의 한가운데가 그 좌표다.
import L from 'leaflet';
import { addBaseTiles } from './mapTiles';

export type LatLng = { lat: number; lng: number };
export type CircleStyle = { color: string; weight?: number; dash?: boolean; fillOpacity?: number; /** 채움 색 — 없으면 선 색(영역에서 테두리만 다른 색, 2026-12-04) */ fill?: string };
export type AreaHandle = { style(s: CircleStyle): void; remove(): void };
export type LineStyle = { color: string; weight?: number; opacity?: number; dash?: boolean };
export type PinOpts = {
  className: string; html: string; z?: number;
  /** [가로, 세로] — 주면 상자 한가운데가 좌표 */
  size?: [number, number];
  onClick?: () => void;
  /** 누르면 위에 뜨는 말풍선 */
  popup?: { html: string; className?: string };
  /** false — 눌러도 아무 일 없게(화살표 같은 장식) */
  interactive?: boolean;
};
export type MapOpts = {
  center?: LatLng;
  /** Leaflet 확대 단계 기준(카카오는 비슷한 단계로 바꾼다) */
  zoom?: number;
  zoomControl?: 'topright' | 'topleft' | false;
  /** 브이월드(Leaflet)에만 — 휠 확대 세기 등 */
  leaflet?: L.MapOptions;
  /** 카카오맵 — 화면이 오른쪽 지도 도구 막대(components/KakaoMapTools)를 붙인다. 카카오 기본 확대 · 지도종류 단추는 막대 안으로 들어가 따로 달지 않는다 */
  kakaoTools?: boolean;
};
/** 찍은 표식 — 나중에 글 · 앞뒤 순서를 바꾼다 */
export interface PinHandle {
  el(): HTMLElement | null;
  setHtml(html: string): void;
  setZ(z: number): void;
  /** 이 표식만 지운다(화면 안 박스만 그릴 때) */
  remove(): void;
}
/** 박스 한 판 — 박스 여럿을 표식 하나에 담는다(2026-12-01 사용자 '지도 느림').
 *  이 사이트는 공통 CSS 가 무거워 표식을 하나 붙일 때마다 화면 모양 계산(6ms쯤)이 다시 돌았다 — 36개면 0.8초.
 *  한 판이면 한 번만 계산하고, 확대하면 자리만 다시 센다 */
export type CardItem = { key: string; at: LatLng; html: string; z?: number; /** 상자 꼴(기본 tm-wrap) */ cls?: string; /** [가로, 세로] — 주면 상자 한가운데가 좌표 */ size?: [number, number]; /** true — 눌러도 아무 일 없이 지도로(시설 이름표 같은 장식) */ passive?: boolean };
export interface CardLayer { set(list: CardItem[]): void; clear(): void; onClick(fn: (key: string) => void): void }
export interface MapView {
  kind: 'kakao' | 'leaflet';
  /** 가운데에서 반지름 meters 가 다 보이게(조금 여유) */
  fitRadius(c: LatLng, meters: number): void;
  /** 점들이 다 보이게 — pad 는 가장자리 여백(px), maxZoom 보다 가까이는 가지 않는다. animate=false 면 확대 움직임 없이 바로 */
  fitPoints(points: LatLng[], pad?: number, maxZoom?: number, animate?: boolean): void;
  /** 그 점으로 옮기고, 지금보다 멀면 minZoom 까지 당긴다 */
  focus(p: LatLng, minZoom: number): void;
  circle(c: LatLng, meters: number, s: CircleStyle): void;
  line(points: LatLng[], s: LineStyle): void;
  /** 다각형 테두리 · 옅은 칠(단지 경계 등) */
  polygon(points: LatLng[], s: CircleStyle): void;
  /** 오래 두는 다각형 — clear() 로 안 지워지고, 색 · 굵기만 바꿔 쓴다(랭킹지도 동 경계: 확대 단계가 바뀔 때마다 지우고 새로 만들면 버벅였다, 2026-12-01) */
  area(points: LatLng[], s: CircleStyle): AreaHandle;
  pin(p: LatLng, o: PinOpts): PinHandle;
  /** 점 하나 — 많이 찍을 때(수백 개) pin 대신. 카카오는 표식 그림이라 붙일 때마다 크기를 재지 않는다 */
  dot(p: LatLng, o: DotOpts): DotHandle;
  /** 그 좌표가 지도 칸 안 어디(px)인가 — 말풍선 자리 잡기 */
  toPoint(p: LatLng): { x: number; y: number } | null;
  /** 그 자리에 말풍선 하나(앞의 것은 닫는다) — 지도를 누르면 닫힌다. 내용은 나중에 바꿀 수 있다(건축물대장을 받아 온 뒤 등, 2026-12-01) */
  openPop(p: LatLng, html: string, className?: string): { setHtml(h: string): void; close(): void };
  clear(): void;
  /** 박스 한 판(위 CardLayer) — clear() 로 지워지지 않는다, 판의 clear() 로만 */
  cardLayer(zIndex?: number): CardLayer;
  /** fn 안에서 그린 것(원 · 선 · 다각형 · 표식 · 점)을 tag 로 묶는다 — clearTag(tag) 로 그것만 지운다 */
  tagged(tag: string, fn: () => void): void;
  clearTag(tag: string): void;
  /** true — 한 손가락 끌기 · 휠 확대를 막는다(두 손가락 · 두 번 눌러 확대는 그대로) */
  setLocked(locked: boolean): void;
  onClick(fn: () => void): void;
  /** 숨겨져 있던 칸이 보이거나 크기가 바뀔 때 — 다시 잰다 */
  relayout(): void;
  /** 지금 보이는 범위의 지도 조각을 다 받을 때까지 — 받을 것이 없으면 바로 */
  tilesReady(): Promise<void>;
  destroy(): void;
  /** 카카오맵일 때만 — 지도 도구 막대가 직접 다룬다(k = kakao.maps, map = 지도) */
  native?: { k: KakaoMaps; map: KakaoMaps };
}

// ===== 카카오맵 웹 SDK — 한 번만 불러온다. 6초 안에 못 열면 브이월드로 =====
const KAKAO_KEY = (import.meta.env.VITE_KAKAO_JAVASCRIPT_KEY as string | undefined) ?? '';
type KakaoMaps = any;   // eslint-disable-line @typescript-eslint/no-explicit-any
let kakaoP: Promise<KakaoMaps | null> | null = null;
export const loadKakaoMaps = (): Promise<KakaoMaps | null> => {
  if (kakaoP) return kakaoP;
  kakaoP = new Promise((ok) => {
    const w = window as unknown as { kakao?: { maps?: KakaoMaps } };
    if (!KAKAO_KEY) { ok(null); return; }
    if (w.kakao?.maps?.LatLng) { ok(w.kakao.maps); return; }
    const done = (v: KakaoMaps | null) => { window.clearTimeout(t); if (!v) kakaoP = null; ok(v); };
    // 15초 — 6초는 페이지가 처음 뜰 때 바쁘면 넘겨 브이월드로 바뀌었고, 그 실패를 기억해 새로고침 전까지 계속 브이월드였다(2026-11-30 사용자).
    // 못 기다렸으면 기억하지 않는다(kakaoP = null) — 스크립트는 그대로 받고 있어 다음 지도부터는 카카오
    const t = window.setTimeout(() => { kakaoP = null; ok(null); }, 15000);
    const had = document.querySelector('script[data-kakao-maps]') as HTMLScriptElement | null;
    if (had) { had.addEventListener('load', () => { try { w.kakao!.maps!.load(() => done(w.kakao!.maps!)); } catch { done(null); } }); return; }
    const s = document.createElement('script');
    s.dataset.kakaoMaps = '1';
    s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(KAKAO_KEY)}&autoload=false&libraries=services`;   // services — 장소 · 주소 검색(지도 도구)
    s.async = true;
    s.onload = () => { try { w.kakao!.maps!.load(() => done(w.kakao!.maps!)); } catch { done(null); } };
    s.onerror = () => done(null);
    document.head.appendChild(s);
  });
  return kakaoP;
};

// 사이트 공통 img 규칙(max-width:100% 등)이 카카오 지도 조각을 찌그러뜨리지 않게, 말풍선 모양 — 한 번만 넣는다
let kakaoCss = false;
const addKakaoCss = () => {
  if (kakaoCss) return;
  kakaoCss = true;
  const st = document.createElement('style');
  st.textContent = [
    '.kmap-box img{max-width:none!important;max-height:none!important}',
    '.kpop{position:relative;margin-bottom:26px;background:#fff;border-radius:10px;box-shadow:0 3px 14px rgba(0,0,0,.25);padding:10px 14px;white-space:nowrap;font-size:13px;color:#111827}',
    '.kpop::after{content:"";position:absolute;left:50%;bottom:-7px;width:14px;height:14px;margin-left:-7px;background:#fff;transform:rotate(45deg);box-shadow:3px 3px 6px rgba(0,0,0,.12)}',
  ].join('');
  document.head.appendChild(st);
};

const box = (o: PinOpts) => {
  const el = document.createElement('div');
  el.className = `mv-pin ${o.className}`;   // mv-pin — 모든 지도 표식 공통(마우스 화살표, style.css)
  el.innerHTML = o.html;
  if (o.size) { el.style.width = `${o.size[0]}px`; el.style.height = `${o.size[1]}px`; }
  if (o.interactive === false) el.style.pointerEvents = 'none';
  return el;
};
/** 가벼운 점 — 색 · 지름(px) · 고른 점 테두리. HTML 상자가 아니라 지도 기본 표식이라 수백 개여도 가볍다(2026-11-29 시세예측) */
/** hollow — 흰 안 + color 테두리(속 빈 원). 아니면 color 로 채우고 흰 테두리. ring — 고른 점 바깥 테두리 */
export type DotStyle = { /** 화면에서 좌표로부터 옮겨 그리기(px) — 같은 지번의 동별 점을 둘레에 놓는다(2026-11-30) */ dx?: number; dy?: number; color: string; size: number; ring?: string; hollow?: boolean; /** 빨간 테두리 + 왼쪽 반만 색(보유추정) */ half?: boolean; /** 흰 대신 이 색 테두리(낙찰 후 매도 — 파란 실거래 점에 빨간 테두리) */ edge?: string };
export type DotOpts = DotStyle & { z?: number; onClick?: () => void };
export interface DotHandle {
  set(s: DotStyle): void;
  setZ(z: number): void;
}
const spanOf = (c: LatLng, meters: number) => {
  const dLat = meters / 111000;
  const dLng = meters / (111000 * Math.cos((c.lat * Math.PI) / 180));
  return { dLat, dLng };
};

/** 누른 말풍선을 맨 위로 — 겹치면 뒤 말풍선이 안 보였다(2026-11-14 사용자, 웹 모든 지도). 위치마다 올린 높이를 기억해 다시 그려도 그대로 */
const raiser = (base: number) => {
  let top = base; const up = new Map<string, number>();
  const keyOf = (p: LatLng) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  return { zOf: (p: LatLng, z: number) => Math.max(z, up.get(keyOf(p)) ?? -Infinity), raise: (p: LatLng) => { top += 1; up.set(keyOf(p), top); return top; }, top: () => top };
};
const kakaoView = (k: KakaoMaps, el: HTMLElement, opts: MapOpts): MapView => {
  const rz = raiser(1500);
  addKakaoCss();
  el.classList.add('kmap-box');
  const c0 = opts.center ?? { lat: 37.5, lng: 126.7 };
  // Leaflet 확대 단계 → 카카오 지도 단계(숫자가 작을수록 가깝다)
  const levelOf = (zoom: number) => Math.max(1, Math.min(14, Math.round(20 - zoom)));
  const map = new k.Map(el, { center: new k.LatLng(c0.lat, c0.lng), level: levelOf(opts.zoom ?? 15) });
  if (opts.zoomControl !== false && !opts.kakaoTools) {
    const at = opts.zoomControl === 'topleft' ? k.ControlPosition.TOPLEFT : k.ControlPosition.TOPRIGHT;
    map.addControl(new k.MapTypeControl(), at);   // 지도 · 스카이뷰(위성) 바꾸기 — 확대 단추 위에
    map.addControl(new k.ZoomControl(), at);
  }
  // 손바닥으로 끌어 옮기기 · 휠 / 두 번 눌러 확대 — 처음부터 다 켠다(잠그는 건 화면이 setLocked 로)
  map.setDraggable(true); map.setZoomable(true);
  // 카카오 로고 · 축척은 오른쪽 아래 — 왼쪽은 웹의 경로설정 · 통계 판, 가격분석 범례가 덮는다(로고는 가리면 안 된다)
  map.setCopyrightPosition(k.CopyrightPosition.BOTTOMRIGHT, true);
  type Item = { setMap: (m: unknown) => void };
  let items: Item[] = [];
  const tags = new Map<string, Set<Item>>(); let curTag = '';
  const track = (o: Item) => { items.push(o); if (curTag) { const t = tags.get(curTag) ?? new Set<Item>(); t.add(o); tags.set(curTag, t); } };
  let pop: { setMap: (m: unknown) => void } | null = null;
  // 점 그림 — 같은 색 · 크기는 한 번만 만든다
  const dotImgs = new Map<string, unknown>();
  const dotImage = (st: DotStyle) => {
    const key = `${st.color}|${st.size}|${st.ring ?? ''}|${st.hollow ? 1 : 0}|${st.half ? 1 : 0}|${st.edge ?? ''}|${st.dx ?? 0}|${st.dy ?? 0}`;
    let im = dotImgs.get(key);
    if (!im) {
      // 색이 보이는 지름 = size 로 모든 점을 맞춘다 — 채운 점(파랑 · 초록)의 흰 테두리는 지름 바깥에 붙인다.
      // 흰 테두리를 안쪽에 넣었더니 지도 위에선 흰 테두리가 묻혀 파란 점이 빨간 테두리 점보다 작아 보였다(2026-11-30 사용자 '테두리 크기 정도로')
      const colorEdge = !!(st.hollow || st.edge);
      const ew = colorEdge && !st.half ? 0 : 1;   // 흰 테두리 폭(바깥) — 점을 6으로 줄이며 1.5 → 1
      const sw = st.size <= 9 ? 1.2 : 2.2;   // 색 테두리 폭 — 작은 점은 얇게(1.6 도 두껍다, 2026-11-30 사용자)
      const rw = st.ring ? 2 : 0; const sh = 2; const S = Math.ceil(st.size + ew * 2 + rw * 2 + sh * 2); const c = S / 2;   // sh — 그림자 자리
      const ring = st.ring ? `<circle cx="${c}" cy="${c}" r="${st.size / 2 + ew + rw / 2}" fill="none" stroke="${st.ring}" stroke-width="${rw}"/>` : '';
      const r0 = st.size / 2;
      const dot = st.half   // 흰 바깥 테두리 · 흰 바탕 · 왼쪽 반 색 · 색 테두리 — 겉 크기는 채운 점과 같다
        ? `<circle cx="${c}" cy="${c}" r="${r0 + ew}" fill="#fff"/><path d="M${c} ${c - r0}A${r0} ${r0} 0 0 0 ${c} ${c + r0}Z" fill="${st.color}"/><circle cx="${c}" cy="${c}" r="${r0 - sw / 2}" fill="none" stroke="${st.color}" stroke-width="${sw}"/>`
        : colorEdge
        ? `<circle cx="${c}" cy="${c}" r="${st.size / 2 - sw / 2}" fill="${st.hollow ? '#fff' : st.color}" stroke="${st.hollow ? st.color : st.edge}" stroke-width="${sw}"/>`
        : `<circle cx="${c}" cy="${c}" r="${st.size / 2 + ew}" fill="#fff"/><circle cx="${c}" cy="${c}" r="${st.size / 2}" fill="${st.color}"/>`;
      // 살짝 그림자 — 지도 위에서 점이 떠 보이게(2026-11-30 사용자)
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}"><defs><filter id="d" x="-60%" y="-60%" width="220%" height="220%"><feDropShadow dx="0" dy="0.6" stdDeviation="0.7" flood-color="#000" flood-opacity=".35"/></filter></defs><g filter="url(#d)">${ring}${dot}</g></svg>`;
      im = new k.MarkerImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, new k.Size(S, S), { offset: new k.Point(c - (st.dx ?? 0), c - (st.dy ?? 0)) });
      dotImgs.set(key, im);
    }
    return im;
  };
  const closePop = () => { pop?.setMap(null); pop = null; };
  k.event.addListener(map, 'click', closePop);
  const bounds = (points: LatLng[]) => { const b = new k.LatLngBounds(); points.forEach((p) => b.extend(new k.LatLng(p.lat, p.lng))); return b; };
  return {
    kind: 'kakao',
    native: { k, map },
    fitRadius(c, meters) {
      const { dLat, dLng } = spanOf(c, meters * 1.15);
      map.setBounds(bounds([{ lat: c.lat - dLat, lng: c.lng - dLng }, { lat: c.lat + dLat, lng: c.lng + dLng }]), 0, 0, 0, 0);
    },
    fitPoints(points, pad = 40, maxZoom) {
      if (!points.length) return;
      if (points.length === 1) map.setCenter(new k.LatLng(points[0].lat, points[0].lng));
      else map.setBounds(bounds(points), pad, pad, pad, pad);
      if (maxZoom != null && map.getLevel() < levelOf(maxZoom)) map.setLevel(levelOf(maxZoom));
    },
    focus(p, minZoom) {
      if (map.getLevel() > levelOf(minZoom)) map.setLevel(levelOf(minZoom));
      map.panTo(new k.LatLng(p.lat, p.lng));
    },
    circle(c, meters, s) {
      const o = new k.Circle({
        center: new k.LatLng(c.lat, c.lng), radius: meters,
        strokeWeight: s.weight ?? 1.6, strokeColor: s.color, strokeOpacity: 1, strokeStyle: s.dash ? 'dash' : 'solid',
        fillColor: s.color, fillOpacity: s.fillOpacity ?? 0.06,
      });
      o.setMap(map); track(o);
    },
    line(points, s) {
      const o = new k.Polyline({
        path: points.map((p) => new k.LatLng(p.lat, p.lng)),
        strokeWeight: s.weight ?? 4, strokeColor: s.color, strokeOpacity: s.opacity ?? 0.85, strokeStyle: s.dash ? 'shortdash' : 'solid',
      });
      o.setMap(map); track(o);
    },
    polygon(points, s) {
      const o = new k.Polygon({
        path: points.map((p) => new k.LatLng(p.lat, p.lng)),
        strokeWeight: s.weight ?? 2, strokeColor: s.color, strokeOpacity: 0.95, strokeStyle: s.dash ? 'dash' : 'solid',
        fillColor: s.color, fillOpacity: s.fillOpacity ?? 0.06,
      });
      o.setMap(map); track(o);
    },
    area(points, s) {
      const opt = (x: CircleStyle) => ({ strokeWeight: x.weight ?? 2, strokeColor: x.color, strokeOpacity: 0.95, strokeStyle: x.dash ? 'dash' : 'solid', fillColor: x.fill ?? x.color, fillOpacity: x.fillOpacity ?? 0.06 });
      const o = new k.Polygon({ path: points.map((p) => new k.LatLng(p.lat, p.lng)), ...opt(s) });
      o.setMap(map);
      return { style: (x) => o.setOptions(opt(x)), remove: () => o.setMap(null) };
    },
    pin(p, o) {
      const content = box(o);
      content.style.position = 'relative';   // 안쪽 그림(절대 위치)이 이 상자를 기준으로 서게
      const at = new k.LatLng(p.lat, p.lng);
      if (o.onClick || o.popup) {
        content.addEventListener('click', (e) => {
          e.stopPropagation();
          o.onClick?.();
          if (!o.popup) return;
          closePop();
          const pe = document.createElement('div');
          pe.className = `kpop ${o.popup.className ?? ''}`;
          pe.innerHTML = o.popup.html;
          const next = new k.CustomOverlay({ position: at, content: pe, xAnchor: 0.5, yAnchor: 1, zIndex: Math.max(3000, rz.top() + 1), clickable: true });
          next.setMap(map);
          pop = next;
        });
      }
      const ov = new k.CustomOverlay({
        // 누를 일이 있는 표식만 클릭을 잡는다 — 선정물건 같은 표식 위를 눌러도 지도(재기 · 반경 도구)로 간다
        position: at, content, zIndex: rz.zOf(p, o.z ?? 1), clickable: o.interactive !== false && !!(o.onClick || o.popup),
        xAnchor: o.size ? 0.5 : 0, yAnchor: o.size ? 0.5 : 0,
      });
      content.addEventListener('mousedown', () => { ov.setZIndex(rz.raise(p)); });
      // 마우스를 올리면 맨 위로 — 겹친 이름표도 올린 것이 다 보이게(2026-12-01 사용자)
      content.addEventListener('mouseenter', () => { ov.setZIndex(rz.raise(p)); });
      content.addEventListener('touchstart', () => { ov.setZIndex(rz.raise(p)); }, { passive: true });
      ov.setMap(map); track(ov);
      return { el: () => content, setHtml: (h) => { content.innerHTML = h; }, setZ: (z) => ov.setZIndex(z), remove: () => { ov.setMap(null); items = items.filter((x) => x !== ov); tags.forEach((t) => t.delete(ov)); } };
    },
    dot(p, o) {
      const mk = new k.Marker({ position: new k.LatLng(p.lat, p.lng), image: dotImage(o), zIndex: o.z ?? 1, clickable: !!o.onClick });
      if (o.onClick) k.event.addListener(mk, 'click', o.onClick);
      mk.setMap(map); track(mk);
      return { set: (st) => mk.setImage(dotImage(st)), setZ: (z) => mk.setZIndex(z) };
    },
    toPoint(p) { const pt = map.getProjection().containerPointFromCoords(new k.LatLng(p.lat, p.lng)); return pt ? { x: pt.x, y: pt.y } : null; },
    openPop(p, html, className) {
      closePop();
      const pe = document.createElement('div');
      pe.className = `kpop ${className ?? ''}`;
      pe.innerHTML = html;
      pe.addEventListener('click', (e) => e.stopPropagation());
      const next = new k.CustomOverlay({ position: new k.LatLng(p.lat, p.lng), content: pe, xAnchor: 0.5, yAnchor: 1, zIndex: Math.max(3000, rz.top() + 1), clickable: true });
      next.setMap(map); pop = next;
      return { setHtml: (h: string) => { pe.innerHTML = h; }, close: () => { if (pop === next) closePop(); } };
    },
    clear() { closePop(); items.forEach((x) => x.setMap(null)); items = []; tags.clear(); },
    tagged(tag, fn) { const was = curTag; curTag = tag; try { fn(); } finally { curTag = was; } },
    clearTag(tag) { const t = tags.get(tag); if (!t) return; t.forEach((x) => x.setMap(null)); items = items.filter((x) => !t.has(x)); tags.delete(tag); },
    cardLayer(zIndex = 30) {
      const root = document.createElement('div');
      root.className = 'mv-cards'; root.style.position = 'relative'; root.style.width = '0'; root.style.height = '0';
      let list: CardItem[] = []; let anchor: LatLng | null = null; let ov: { setMap: (m: unknown) => void; setPosition: (p: unknown) => void } | null = null;
      let clickFn: ((key: string) => void) | null = null;
      root.addEventListener('click', (e) => { const t = (e.target as HTMLElement).closest('[data-ck]'); if (!t) return; e.stopPropagation(); clickFn?.(t.getAttribute('data-ck') ?? ''); });
      // 자리 — 판의 기준점에서 몇 px 떨어졌나(확대 단계마다 다르다, 옮기기는 판이 같이 움직여 그대로)
      const place = () => {
        if (!anchor || !list.length) return;
        const proj = map.getProjection(); const a = proj.containerPointFromCoords(new k.LatLng(anchor.lat, anchor.lng));
        const kids = root.children;
        for (let i = 0; i < kids.length; i += 1) { const it = list[i]; const p = proj.containerPointFromCoords(new k.LatLng(it.at.lat, it.at.lng)); const st = (kids[i] as HTMLElement).style; st.left = `${Math.round(p.x - a.x)}px`; st.top = `${Math.round(p.y - a.y)}px`; }
      };
      k.event.addListener(map, 'zoom_changed', place);
      // 기준점은 늘 화면 안에 — 카카오는 기준점이 화면 밖인 표식을 통째로 숨긴다(확대 · 끌기 뒤 박스가 다 사라졌다, 2026-12-01)
      const reAnchor = () => {
        if (!ov || !list.length) return;
        const b = map.getBounds(); const c = map.getCenter();
        if (anchor && b.contain(new k.LatLng(anchor.lat, anchor.lng))) return;
        anchor = { lat: c.getLat(), lng: c.getLng() }; ov.setPosition(c); place();
      };
      k.event.addListener(map, 'idle', reAnchor);
      const escK = (v: string) => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
      return {
        set(next) {
          // 새로 나타난 박스만 'mv-new' — 부드럽게 커지며 나타난다. 이미 있던 박스는 끌기 · 다시 그리기에도 그대로(깜빡이지 않게, 2026-12-05 사용자)
          const had = new Set(list.map((x) => x.key));
          list = next;
          if (!next.length) { root.innerHTML = ''; return; }
          const c0 = map.getCenter(); anchor = { lat: c0.getLat(), lng: c0.getLng() };
          root.innerHTML = next.map((it) => {
            const sz = it.size ? `width:${it.size[0]}px;height:${it.size[1]}px;margin:${-it.size[1] / 2}px 0 0 ${-it.size[0] / 2}px;` : '';
            return `<div class="mv-pin ${it.cls ?? 'tm-wrap'}${had.has(it.key) ? '' : ' mv-new'}"${it.passive ? '' : ` data-ck="${escK(it.key)}"`} style="position:absolute;left:0;top:0;${sz}z-index:${it.z ?? 0}${it.passive ? ';pointer-events:none' : ''}">${it.html}</div>`;
          }).join('');
          const pos = new k.LatLng(anchor.lat, anchor.lng);
          if (!ov) { const o = new k.CustomOverlay({ position: pos, content: root, xAnchor: 0, yAnchor: 0, zIndex, clickable: true }); o.setMap(map); ov = o; } else ov.setPosition(pos);
          place();
        },
        clear() { list = []; root.innerHTML = ''; },
        onClick(fn) { clickFn = fn; },
      };
    },
    setLocked(locked) { map.setDraggable(!locked); map.setZoomable(!locked); },
    onClick(fn) { k.event.addListener(map, 'click', fn); },
    relayout() { map.relayout(); },
    tilesReady() { return new Promise<void>((res) => { let done = false; const fin = () => { if (!done) { done = true; res(); } }; k.event.addListener(map, 'tilesloaded', fin); window.setTimeout(fin, 1500); }); },
    destroy() { closePop(); items.forEach((x) => x.setMap(null)); items = []; el.innerHTML = ''; el.classList.remove('kmap-box'); },
  };
};

const leafletView = (el: HTMLElement, opts: MapOpts): MapView => {
  const rz = raiser(100000);   // 리플릿 zIndexOffset — 위도로 정해지는 높이(수백)보다 훨씬 위
  const c0 = opts.center ?? { lat: 37.5, lng: 126.7 };
  // 웹은 같은 칸에 지도를 또 만들면 있던 지도를 돌려준다(web/lib/shared.entry) — 그때 확대 단추 · 바닥 지도를 두 번 붙이지 않는다
  const reused = !!el.querySelector('.leaflet-pane');
  const map = L.map(el, { zoomControl: false, ...opts.leaflet }).setView([c0.lat, c0.lng], opts.zoom ?? 15);
  if (!reused && opts.zoomControl !== false) L.control.zoom({ position: opts.zoomControl ?? 'topright' }).addTo(map);
  if (!reused) addBaseTiles(map);
  const base = L.layerGroup().addTo(map);
  const tagLayers = new Map<string, L.LayerGroup>(); let curLayer: L.LayerGroup = base;
  const layer = { clearLayers: () => base.clearLayers() };
  const ll = (p: LatLng) => L.latLng(p.lat, p.lng);
  return {
    kind: 'leaflet',
    fitRadius(c, meters) { map.fitBounds(ll(c).toBounds(meters * 2.3), { animate: false }); },
    fitPoints(points, pad = 40, maxZoom, animate) {
      if (!points.length) return;
      const an = animate === false ? { animate: false } : {};
      if (points.length === 1) { map.setView(ll(points[0]), map.getZoom(), an); return; }
      map.fitBounds(L.latLngBounds(points.map(ll)), { padding: [pad, pad], ...(maxZoom != null ? { maxZoom } : {}), ...an });
    },
    focus(p, minZoom) { map.setView(ll(p), Math.max(map.getZoom(), minZoom), { animate: true }); },
    circle(c, meters, s) {
      L.circle(ll(c), { radius: meters, color: s.color, weight: s.weight ?? 1.6, dashArray: s.dash ? '7 5' : undefined, fillColor: s.color, fillOpacity: s.fillOpacity ?? 0.06 }).addTo(curLayer);
    },
    line(points, s) {
      L.polyline(points.map(ll), { color: s.color, weight: s.weight ?? 4, opacity: s.opacity ?? 0.85, dashArray: s.dash ? '6 6' : undefined }).addTo(curLayer);
    },
    polygon(points, s) {
      L.polygon(points.map(ll), { color: s.color, weight: s.weight ?? 2, dashArray: s.dash ? '7 5' : undefined, fillColor: s.color, fillOpacity: s.fillOpacity ?? 0.06 }).addTo(curLayer);
    },
    area(points, s) {
      const opt = (x: CircleStyle) => ({ color: x.color, weight: x.weight ?? 2, dashArray: x.dash ? '7 5' : undefined, fillColor: x.fill ?? x.color, fillOpacity: x.fillOpacity ?? 0.06 });
      const o = L.polygon(points.map(ll), opt(s)).addTo(map);
      return { style: (x) => { o.setStyle(opt(x)); }, remove: () => { o.remove(); } };
    },
    pin(p, o) {
      const iconOf = (html: string) => L.divIcon({
        className: `mv-pin ${o.className}`, html,
        iconSize: o.size ?? [0, 0], ...(o.size ? { iconAnchor: [o.size[0] / 2, o.size[1] / 2] as [number, number] } : {}),
      });
      const icon = iconOf(o.html);
      const mk = L.marker(ll(p), { icon, keyboard: false, zIndexOffset: rz.zOf(p, o.z ?? 0), interactive: o.interactive !== false });
      if (o.onClick) mk.on('click', o.onClick);
      mk.on('mousedown touchstart', () => { mk.setZIndexOffset(rz.raise(p)); });
      if (o.popup) mk.bindPopup(o.popup.html, { maxWidth: 680, minWidth: 0, className: o.popup.className ?? '' });
      mk.addTo(curLayer);
      return { el: () => mk.getElement() ?? null, setHtml: (h) => { mk.setIcon(iconOf(h)); }, setZ: (z) => { mk.setZIndexOffset(z); }, remove: () => { mk.remove(); } };
    },
    dot(p, o) {
      const styleOf = (st: DotStyle) => ({ radius: st.size / 2, fillColor: st.hollow ? '#fff' : st.color, fillOpacity: 1, stroke: true, color: st.ring ?? (st.hollow ? st.color : st.edge ?? '#fff'), weight: st.ring ? 2 : st.edge ? 2.2 : 1.5 });
      const mk = L.circleMarker(ll(p), { ...styleOf(o), interactive: !!o.onClick });
      if (o.onClick) mk.on('click', o.onClick);
      mk.addTo(curLayer);
      return { set: (st) => { mk.setStyle(styleOf(st)); mk.setRadius(st.size / 2); }, setZ: (z) => { if (z > 1) mk.bringToFront(); } };
    },
    toPoint(p) { const pt = map.latLngToContainerPoint(ll(p)); return { x: pt.x, y: pt.y }; },
    openPop(p, html, className) {
      const pp = L.popup({ className: `kpop ${className ?? ''}`, closeButton: false, offset: [0, -6] }).setLatLng(ll(p)).setContent(html).openOn(map);
      return { setHtml: (h: string) => { pp.setContent(h); }, close: () => { map.closePopup(pp); } };
    },
    clear() { layer.clearLayers(); tagLayers.forEach((g) => g.clearLayers()); },
    tagged(tag, fn) { const was = curLayer; let g = tagLayers.get(tag); if (!g) { g = L.layerGroup().addTo(map); tagLayers.set(tag, g); } curLayer = g; try { fn(); } finally { curLayer = was; } },
    clearTag(tag) { tagLayers.get(tag)?.clearLayers(); },
    cardLayer(zIndex = 30) {
      const g = L.layerGroup().addTo(map); let clickFn: ((key: string) => void) | null = null; let prevKeys: string[] = [];
      return {
        set(list) { const had = new Set(prevKeys); prevKeys = list.map((x) => x.key); g.clearLayers(); list.forEach((it) => { const mk = L.marker(ll(it.at), { icon: L.divIcon({ className: `mv-pin ${it.cls ?? 'tm-wrap'}${had.has(it.key) ? '' : ' mv-new'}`, html: it.html, iconSize: it.size ?? [0, 0] }), keyboard: false, zIndexOffset: zIndex * 100 + (it.z ?? 0), interactive: !it.passive }); mk.on('click', () => clickFn?.(it.key)); mk.addTo(g); }); },
        clear() { g.clearLayers(); prevKeys = []; },
        onClick(fn) { clickFn = fn; },
      };
    },
    setLocked(locked) {
      if (locked) { map.dragging.disable(); map.scrollWheelZoom.disable(); } else { map.dragging.enable(); map.scrollWheelZoom.enable(); }
      map.touchZoom.enable(); map.doubleClickZoom.enable();
    },
    onClick(fn) { map.on('click', fn); },
    relayout() { map.invalidateSize({ animate: false }); },
    tilesReady() {
      const loading: L.TileLayer[] = [];
      map.eachLayer((l) => { if (l instanceof L.TileLayer && l.isLoading()) loading.push(l); });
      return Promise.all(loading.map((l) => new Promise<void>((res) => { l.once('load', () => res()); }))).then(() => undefined);
    },
    destroy() { map.remove(); },
  };
};

// 지도는 카카오맵만(2026-11-30 사용자: 브이월드가 나오면 안 된다). 예전 브라우저 저장값(mapProvider = vworld)도 따르지 않는다.
// 카카오 키가 아예 없을 때(개발 환경)만 브이월드
/** el 에 지도를 만든다 — 카카오가 늦으면 브이월드로 바꾸지 않고 올 때까지 다시 기다린다 */
// ===== 지도 규칙(2026-12-01 사용자 '지도 넣을 때 규칙') — 모든 카카오 지도에 자동 =====
// 줌아웃은 지도 조각이 없는 빈 바다 · 흰 칸이 보이지 않는 데까지만(한국 전체가 최대, 큰 화면이면 더 일찍 멈춤), 끌어도 범위 안.
/** 멀리 보기 한도 — 카카오 끝(14단계). 32km 한도는 풀었다 — 지도 끝(빈 바다 · 흰 칸)이 안 보이는 데까지만은 keepInTiles 가 막는다(2026-12-15 사용자 '뒤로 더 빼도 괜찮아, 지도 잘리는 것만 안 보이면 돼 — 지도 전체 규칙') */
export const MAX_LEVEL = 14;
/** 지도 조각이 있는 범위(카카오) — 이 밖이 화면에 들어오면 빈 바다 · 흰 칸이 보인다 */
export const TILE_BOX = { s: 31.5, w: 117.0, n: 43.5, e: 137.0 };
/** 줌아웃은 지도 끝이 안 보이는 데까지만(2026-12-01 사용자: 큰 화면에선 13단계도 끝이 보였다).
 *  확대 단계가 바뀌거나 창 크기가 바뀌면 보이는 범위를 재서, 끝이 보이면 한 단계 당기고 그 단계를 최대로 묶는다.
 *  끌어서 끝이 보이면 범위 안으로 되돌린다 */
export const keepInTiles = (native: unknown) => {
  type LL = { getLat: () => number; getLng: () => number };
  const nat = native as { k: { event: { addListener: (m: unknown, e: string, f: () => void) => void }; LatLng: new (a: number, b: number) => unknown }; map: { getLevel: () => number; setLevel: (n: number) => void; setMaxLevel: (n: number) => void; getBounds: () => { getSouthWest: () => LL; getNorthEast: () => LL }; getCenter: () => LL; setCenter: (c: unknown) => void } };
  const out = () => { const b = nat.map.getBounds(); const sw = b.getSouthWest(); const ne = b.getNorthEast(); return { sw, ne, bad: sw.getLat() < TILE_BOX.s || sw.getLng() < TILE_BOX.w || ne.getLat() > TILE_BOX.n || ne.getLng() > TILE_BOX.e }; };
  let busy = false;
  const check = () => {
    if (busy) return; busy = true;
    try {
      let o = out();
      // 보이는 폭 · 높이가 조각 범위보다 크면 — 당긴다(그 단계를 최대로)
      while (o.bad && (o.ne.getLng() - o.sw.getLng() > TILE_BOX.e - TILE_BOX.w || o.ne.getLat() - o.sw.getLat() > TILE_BOX.n - TILE_BOX.s) && nat.map.getLevel() > 6) {
        const lv = nat.map.getLevel() - 1; nat.map.setMaxLevel(lv); nat.map.setLevel(lv); o = out();
      }
      // 범위 밖으로 끌렸으면 — 가운데를 안으로
      if (o.bad) {
        const c = nat.map.getCenter(); const hw = (o.ne.getLng() - o.sw.getLng()) / 2; const hh = (o.ne.getLat() - o.sw.getLat()) / 2;
        const lat = Math.min(TILE_BOX.n - hh, Math.max(TILE_BOX.s + hh, c.getLat())); const lng = Math.min(TILE_BOX.e - hw, Math.max(TILE_BOX.w + hw, c.getLng()));
        if (Math.abs(lat - c.getLat()) > 1e-6 || Math.abs(lng - c.getLng()) > 1e-6) nat.map.setCenter(new nat.k.LatLng(lat, lng));
      }
    } finally { busy = false; }
  };
  nat.k.event.addListener(nat.map, 'idle', check);
  window.addEventListener('resize', () => { nat.map.setMaxLevel(MAX_LEVEL); window.setTimeout(check, 200); });
  window.setTimeout(check, 300);
};
export const createMapView = async (el: HTMLElement, opts: MapOpts = {}): Promise<MapView> => {
  if (!KAKAO_KEY) return leafletView(el, opts);
  for (;;) {
    const k = await loadKakaoMaps();
    if (k) {
      try {
        const v = kakaoView(k, el, opts);
        if (v.native) { try { (v.native.map as unknown as { setMaxLevel: (n: number) => void }).setMaxLevel(MAX_LEVEL); keepInTiles(v.native); } catch { /* 규칙을 못 걸어도 지도는 쓴다 */ } }
        return v;
      } catch { /* 만들다 실패 — 잠깐 뒤 다시 */ }
    }
    await new Promise((r) => setTimeout(r, 800));
  }
};
/** 사이트를 열자마자 카카오 지도 스크립트를 미리 받아 둔다 — 지도를 그릴 때 받기 시작하면 그만큼 늦게 떴다 */
export const preloadKakaoMaps = () => { if (KAKAO_KEY) void loadKakaoMaps(); };
