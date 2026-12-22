<script setup lang="ts">
// 카카오맵 지도 도구 막대 — 지도 오른쪽에 세로로. 확대 · 로드뷰 · 지적도 · 겹침 · 거리재기 · 면적재기 · 반경표시 · 검색 · 교육(학교) · 인쇄.
// 카카오맵 기능만 쓴다(학군 경계 · 개발 정보는 카카오에 없어 넣지 않았다). 지도는 부르는 화면이 만들어 k(kakao.maps) · map 으로 넘긴다.
// 재기 · 반경은 지도를 눌러 점을 찍고, 오른쪽 클릭이나 [끝내기]로 마친다(재기 상태도 꺼지고 그린 것은 남는다). 재는 중 같은 단추나 [취소]는 그린 것을 지우고 재기를 그만둔다. 다 잰 결과 글의 ✕는 그 그림을 지운다(2026-12-05).
import { ACAD_CLS as ACAD_TIERS, TRADE_CLS as TRADE_TIERS } from '../services/zoneTiers';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { readCacheEntry } from '../services/marketCache';
import { ageReady, ageTile, ageTileX, ageTileY } from '../services/buildingAge';
import { academyZonesOf, sggCodeAt, type AcademyZone } from '../services/academyMap';
import { tradeZonesOf, type TradeZone } from '../services/tradeZoneMap';
import { attachRvWalker, type RvWalker } from '../services/rvWalker';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** near — 주어지면 '주변' 단추가 생긴다(그 점 둘레 500m · 1km 안 지하철 · 버스 · 병원 · 약국 · 마트 · 편의점 · 공원 · 관공서). 웹 시세분석만 넘긴다 */
/** nearCenter — 내 물건이 없는 지도(랭킹지도)는 지금 지도에 보이는 동네 전체에서 '주변'을 찾는다. 지도를 옮기면 다시 찾는다 */
/** fs — 주면 ＋ 위에 전체화면 단추(아이콘 + 작은 '전체' · 켜져 있으면 '닫기'). 누르면 'fs' 를 알린다(2026-12-02 사용자 — 왼쪽 위 자리는 박스 숫자 · 연도 상자) */
/** boxes — 지도에 빌라 박스(실거래 상자)가 있으면 칠하기 묶음 맨 위에 '실거래' 단추(기본으로 켜짐). 빌라 실거래분석 · 낙찰분석 · 매매수요만 */
const props = defineProps<{ k: any; map: any; near?: { lat: number; lng: number } | null; nearCenter?: boolean; fs?: 'on' | 'off'; boxes?: boolean; rvBox?: () => HTMLElement | null }>();   // rvBox — 로드뷰 사진을 지도 밖 다른 칸 자리에 띄울 때(새창 3 지도/사진은 오른쪽 사진 칸, 2026-12-22)   // 불리언이면 안 넘겨도 false 가 돼 모든 지도에 단추가 생긴다 — 글로 받는다
const emit = defineEmits<{ (e: 'fs'): void }>();
/** 지도 칸 — 도구를 붙인 칸이 크기 0(지도검색 .ls-map-tools · 상세 창 .kmt)이어도 위로 올라가 실제 지도 크기를 잰다(2026-12-22 — 칠하기 캔버스 높이 0으로 노후 · 경사 · 학원 · 상권이 안 그려졌다) */
const paintBox = (): HTMLElement | null => { let e = (root.value?.parentElement ?? null) as HTMLElement | null; while (e && (e.clientWidth < 40 || e.clientHeight < 40)) e = e.parentElement; return e; };
const hasNear = () => !!props.near || !!props.nearCenter;
const nearPoint = (): { lat: number; lng: number } | null => {
  if (props.near) return props.near;
  if (!props.nearCenter) return null;
  const c = map.getCenter(); return { lat: c.getLat(), lng: c.getLng() };
};
const { k, map } = props;

type Tool = '' | 'dist' | 'area' | 'radius' | 'rv';
const tool = ref<Tool>('');
const hint = ref('');
const layerOpen = ref(false);
const searchOpen = ref(false);
const layers = ref({ district: false, sky: false, terrain: false, traffic: false, bicycle: false });
const school = ref(false);
const root = ref<HTMLElement | null>(null);
/* 지도가 든 창 — 상세2 · 새창 3 은 따로 뜬 창인데 이 코드는 목록 창에서 돈다. 목록 창의 requestAnimationFrame 은 그 창이 가려지면 멈춰서
   로드뷰가 까만 칸으로만 떴다(2026-12-22 사용자, 상세2 창이 목록 창을 다 덮을 때). 화면 맞춤은 늘 지도가 든 창 것으로 */
const win = (): Window => (root.value?.ownerDocument?.defaultView ?? window) as Window;

// ===== 그린 것 · 듣는 것 정리 =====
let drawn: any[] = [];          // 재기 · 반경 · 검색 · 학교 표식
let listeners: Array<[string, (e: any) => void]> = [];
/* 지도 칸이 CSS 로 확대돼(새창 3 크게 보기 scale) 있으면 카카오가 누른 자리를 배율만큼 틀리게 읽는다(4배에서 89m) — 마지막 마우스 자리로 바로잡는다.
   예전엔 켜는 순간 확대를 1배로 되돌려 지도가 확 줄며 딸깍했다(2026-12-22 사용자) */
let lastXY: [number, number] | null = null;
const mapNode: HTMLElement = map.getNode();
const trackXY = (ev: PointerEvent) => { lastXY = [ev.clientX, ev.clientY]; };
mapNode.addEventListener('pointerdown', trackXY, true); mapNode.addEventListener('pointermove', trackXY, true);
const mapZoom = () => { const w = mapNode.offsetWidth; return w ? mapNode.getBoundingClientRect().width / w : 1; };
const fixE = (e: any) => {
  const z = mapZoom(); if (!e?.latLng || !lastXY || Math.abs(z - 1) < 0.01) return e;
  const r = mapNode.getBoundingClientRect();
  return { ...e, latLng: map.getProjection().coordsFromContainerPoint(new k.Point((lastXY[0] - r.left) / z, (lastXY[1] - r.top) / z)) };
};
const on = (type: string, fn: (e: any) => void) => { const g = (e: any) => fn(fixE(e)); k.event.addListener(map, type, g); listeners.push([type, g]); };
const offAll = () => { listeners.forEach(([t, fn]) => k.event.removeListener(map, t, fn)); listeners = []; };
const clearDrawn = () => { drawn.forEach((o) => o.setMap(null)); drawn = []; };
const keep = <T,>(o: T): T => { drawn.push(o); return o; };

const fmtLen = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(2)}km` : `${Math.round(m)}m`);
const fmtArea = (m2: number) => `${Math.round(m2).toLocaleString('ko-KR')}㎡ (${(m2 / 3.305785).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}평)`;
const label = (pos: any, html: string, cls = '') => keep(new k.CustomOverlay({ map, position: pos, content: `<div class="kt-lbl ${cls}">${html}</div>`, xAnchor: 0, yAnchor: 1.4, zIndex: 50 }));
/** 다 잰 결과 글 — 오른쪽 작은 ✕를 누르면 이번에 그린 선 · 면 · 원 · 글을 지운다(끝낸 뒤 지울 길이 없었다, 2026-12-05 사용자). 모든 지도 같은 도구 */
const endLabel = (pos: any, html: string) => {
  const el = document.createElement('div'); el.className = 'kt-lbl end';
  el.innerHTML = `${html}<button type="button" class="kt-lbl-x" aria-label="지우기" title="지우기">✕</button>`;
  const x = el.querySelector('button')!;
  x.addEventListener('mousedown', (e) => e.stopPropagation());
  x.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); clearDrawn(); });
  return keep(new k.CustomOverlay({ map, position: pos, content: el, xAnchor: 0, yAnchor: 1.4, zIndex: 50, clickable: true }));
};
const dot = (pos: any) => keep(new k.CustomOverlay({ map, position: pos, content: '<span class="kt-dot"></span>', xAnchor: 0.5, yAnchor: 0.5, zIndex: 40 }));
const lenOf = (path: any[]) => new k.Polyline({ path }).getLength();

// 재는 동안은 지도 위 핀이 클릭을 가로채지 않게(핀 위를 눌러도 점이 찍히게) — 지도 상자에 표시
// 단지 입지비교 지도(.cmp-map)도 같이 — 예전엔 '.map'만 찾아 말풍선 · 시설 표가 오른쪽 클릭을 가로채 [끝내기]가 안 됐다(2026-11-11)
const mapBox = () => root.value?.closest('.map, .cmp-map') as HTMLElement | null;
// 오른쪽 클릭은 지도 위 무엇(점 · 말풍선 · 글 상자) 위에서 눌러도 끝낸다 — 카카오 'rightclick' 은 표식 위에선 오지 않는다
const onCtx = (e: MouseEvent) => { if (tool.value === 'dist' || tool.value === 'area') { e.preventDefault(); finish(); } };
const measuring = (onOff: boolean) => {
  const box = mapBox(); if (!box) return;
  box.classList.toggle('kt-measuring', onOff);
  box.removeEventListener('contextmenu', onCtx, true);
  if (onOff) box.addEventListener('contextmenu', onCtx, true);
};

// ===== 확대 =====
// ＋ · − 단추는 뺐다(2026-12-02 사용자 — 마우스 휠 · 두 손가락으로 다 한다)

// ===== 거리 · 면적 · 반경 =====
let path: any[] = [];
let live: any = null;          // 마우스를 따라오는 선 · 면 · 원
let liveLbl: any = null;
let first: any = null;         // 반경 가운데
let shape: any = null;         // 그리는 중인 선 · 면
const stopDraw = () => {
  live?.setMap(null); live = null;
  liveLbl?.setMap(null); liveLbl = null;
  path = []; shape = null; first = null;
};
const finish = () => {
  if (tool.value === 'dist' && path.length > 1) endLabel(path[path.length - 1], `총거리 <b>${fmtLen(lenOf(path))}</b> · 도보 약 ${Math.max(1, Math.round(lenOf(path) / 67))}분`);
  if (tool.value === 'area' && path.length > 2) endLabel(path[path.length - 1], `면적 <b>${fmtArea(new k.Polygon({ path }).getArea())}</b>`);
  if (shape && tool.value === 'area' && path.length < 3) shape.setMap(null);
  endTool();
};
/** 재기를 마친다 — 그린 것(선 · 면 · 원 · 글)은 남기고 재기 상태 · 안내 · 지도 듣기를 끈다. [끝내기]를 눌러도 재기가 이어져 '안 끝난다'고 보였다(2026-12-02 사용자). 같은 단추를 다시 누르면 지우고 새로 잰다 */
const endTool = () => { stopDraw(); offAll(); tool.value = ''; hint.value = ''; measuring(false); };
const startTool = (t: Tool) => {
  offAll(); stopDraw(); clearDrawn();
  if (tool.value === 'rv') { map.removeOverlayMapTypeId(k.MapTypeId.ROADVIEW); rvClose(); }
  if (tool.value === t) { tool.value = ''; hint.value = ''; measuring(false); return; }   // 재는 중 같은 단추 — 끄면서 지운다. 끝낸 뒤 다시 누르면 지난 것을 지우고 새로 잰다
  tool.value = t;
  measuring(t === 'dist' || t === 'area' || t === 'radius');
  layerOpen.value = false; searchOpen.value = false;
  if (t === 'dist') {
    hint.value = '잴 길을 따라 지도를 차례로 누르세요 · 다 찍었으면 [끝내기]';
    on('click', (e) => {
      const p = e.latLng;
      if (!shape) { shape = keep(new k.Polyline({ map, path: [p], strokeWeight: 3, strokeColor: '#e03e3e', strokeOpacity: 0.9 })); path = [p]; }
      else { path.push(p); shape.setPath(path); label(p, fmtLen(lenOf(path))); }
      dot(p);
    });
    on('mousemove', (e) => {
      if (!shape) return;
      const seg = [path[path.length - 1], e.latLng];
      if (!live) live = new k.Polyline({ map, path: seg, strokeWeight: 3, strokeColor: '#e03e3e', strokeOpacity: 0.5, strokeStyle: 'dash' });
      else live.setPath(seg);
      const total = lenOf(path) + lenOf(seg);
      if (!liveLbl) liveLbl = new k.CustomOverlay({ map, position: e.latLng, content: '<div class="kt-lbl live"></div>', xAnchor: 0, yAnchor: 1.4, zIndex: 60 });
      liveLbl.setPosition(e.latLng);
      liveLbl.setContent(`<div class="kt-lbl live">${fmtLen(total)}</div>`);
    });
  } else if (t === 'area') {
    hint.value = '잴 땅의 모서리를 차례로 누르세요(3곳 이상) · 다 찍었으면 [끝내기]';
    on('click', (e) => {
      path.push(e.latLng);
      if (!shape) shape = keep(new k.Polygon({ map, path, strokeWeight: 2, strokeColor: '#2b6df3', strokeOpacity: 0.9, fillColor: '#2b6df3', fillOpacity: 0.15 }));
      else shape.setPath(path);
      dot(e.latLng);
    });
    on('mousemove', (e) => {
      if (!path.length) return;
      const p = [...path, e.latLng];
      if (!live) live = new k.Polygon({ map, path: p, strokeWeight: 1, strokeColor: '#2b6df3', strokeStyle: 'dash', fillColor: '#2b6df3', fillOpacity: 0.08 });
      else live.setPath(p);
      if (!liveLbl) liveLbl = new k.CustomOverlay({ map, position: e.latLng, content: '', xAnchor: 0, yAnchor: 1.4, zIndex: 60 });
      liveLbl.setPosition(e.latLng);
      liveLbl.setContent(`<div class="kt-lbl live">${p.length > 2 ? fmtArea(new k.Polygon({ path: p }).getArea()) : '점을 더 찍으세요'}</div>`);
    });
  } else if (t === 'radius') {
    hint.value = '가운데를 누르고, 반경 끝을 한 번 더 누르세요';
    on('click', (e) => {
      if (!first) { first = e.latLng; dot(first); return; }
      const r = lenOf([first, e.latLng]);
      keep(new k.Circle({ map, center: first, radius: r, strokeWeight: 2, strokeColor: '#f4700a', strokeOpacity: 0.9, strokeStyle: 'dash', fillColor: '#f4700a', fillOpacity: 0.08 }));
      keep(new k.Polyline({ map, path: [first, e.latLng], strokeWeight: 2, strokeColor: '#f4700a' }));
      endLabel(e.latLng, `반경 <b>${fmtLen(r)}</b>`);
      endTool();
    });
    on('mousemove', (e) => {
      if (!first) return;
      const r = lenOf([first, e.latLng]);
      if (!live) live = new k.Circle({ map, center: first, radius: r, strokeWeight: 1, strokeColor: '#f4700a', strokeStyle: 'dash', fillColor: '#f4700a', fillOpacity: 0.05 });
      else live.setOptions({ radius: r });
      if (!liveLbl) liveLbl = new k.CustomOverlay({ map, position: e.latLng, content: '', xAnchor: 0, yAnchor: 1.4, zIndex: 60 });
      liveLbl.setPosition(e.latLng);
      liveLbl.setContent(`<div class="kt-lbl live">반경 ${fmtLen(r)}</div>`);
    });
  } else if (t === 'rv') {
    hint.value = '파란 길을 누르면 그 자리 로드뷰가 열립니다';
    map.addOverlayMapTypeId(k.MapTypeId.ROADVIEW);
    on('click', (e) => rvOpen(e.latLng));
  }
};

// ===== 로드뷰 =====
const rvEl = ref<HTMLElement | null>(null);
const rvShown = ref(false);
const rvMsg = ref('');
const rvWait = ref(false);   // 사진 준비 전 — 로드뷰 안쪽(방향 글자 · 화살표)이 꾸밈 없이 드러나 보여 가린다(2026-12-22 사용자 사진)
let rv: any = null;
let rvWalk: RvWalker | null = null;   // 지도 위 보는 자리 · 방향(부채꼴, 끌어서 돌리기) — services/rvWalker 하나(2026-12-22)
const rvClient = new k.RoadviewClient();
const rvPos = ref<Record<string, string>>({});
const placeRv = () => {
  const b = props.rvBox?.(); const r = b?.getBoundingClientRect();
  rvPos.value = r && r.width > 40 && r.height > 40 ? { position: 'fixed', left: `${Math.round(r.left)}px`, top: `${Math.round(r.top)}px`, width: `${Math.round(r.width)}px`, height: `${Math.round(r.height)}px`, right: 'auto', bottom: 'auto', aspectRatio: 'auto', maxWidth: 'none' } : {};
  paintBox()?.classList.toggle('kt-rvout', !!rvPos.value.position);   // 지도 칸이 자기 층이라 옆 칸 사진이 위로 그려졌다 — 띄운 동안 지도 칸을 올림
};
const onRvResize = () => { if (!rvShown.value) return; placeRv(); win().requestAnimationFrame(() => rv?.relayout()); };
/* 로드뷰 그림판 버리기 — 닫을 때마다 버리고 열 때 새로 만든다. 숨긴 채 남겨 둔 그림판이 다시 열 때 까맣게 나왔다(2026-12-22 사용자 상세2 사진) */
const rvDrop = () => { rvWalk?.destroy(); rvWalk = null; rv = null; if (rvEl.value) rvEl.value.innerHTML = ''; };
let rvTry = 0;
const rvOpen = (pos: any, again = false) => {
  rvShown.value = true; rvMsg.value = ''; placeRv();
  if (!again) rvTry = 0;
  if (props.rvBox) { const w = rvEl.value?.ownerDocument.defaultView ?? window; w.removeEventListener('resize', onRvResize); w.addEventListener('resize', onRvResize); }
  win().requestAnimationFrame(() => {
    const el = rvEl.value; if (!el) return;
    if (!rv || again) { rvDrop(); rvWait.value = true; rv = new k.Roadview(el); rvWalk = attachRvWalker(k, map, rv, { doc: el.ownerDocument, avoid: () => el.parentElement ?? null });
      el.addEventListener('webglcontextlost', () => { if (rvShown.value && rvTry < 2) { rvTry += 1; rvOpen(pos, true); } }, true); }   // 그래픽 판이 끊기면 다시 만든다
    const me = rv; let ok = false;
    if (me.__ready) ok = true; else k.event.addListener(me, 'init', () => { ok = true; me.__ready = true; if (rv === me) { me.relayout(); rvWait.value = false; } });   // 이미 떠 있는 판은 init 을 다시 안 부른다
    rvClient.getNearestPanoId(pos, 60, (panoId: number | null) => {
      if (rv !== me) return;
      if (!panoId) { ok = true; rvWait.value = false; rvMsg.value = '이 근처에는 로드뷰가 없습니다 — 파란 길 위를 눌러 주세요.'; return; }
      me.setPanoId(panoId, pos);
      me.relayout();
      rvWalk?.show();
    });
    win().setTimeout(() => {   // 5초 안에 사진이 안 뜨면 까만 칸으로 두지 않고 새로 불러온다 — 두 번 해도 안 되면 알림
      if (ok || rv !== me || !rvShown.value) return;
      if (rvTry < 2) { rvTry += 1; rvOpen(pos, true); } else rvMsg.value = '로드뷰를 불러오지 못했습니다 — 파란 길을 다시 눌러 주세요.';
    }, 5000);
  });
};
/* 사진 칸 ✕ — 사진만 닫지 않고 로드뷰도 끈다. 사진만 닫으면 다음에 누른 로드뷰 단추가 '끄기'로 먹어 안 눌리는 것처럼 보였다(2026-12-22 사용자) */
const rvEnd = () => { if (tool.value === 'rv') startTool('rv'); else rvClose(); };
const rvClose = () => { rvShown.value = false; rvWait.value = false; rvDrop(); paintBox()?.classList.remove('kt-rvout'); };

// ===== 지적도 · 겹침 =====
// 겹쳐 보기 목록 — 겹침 단추 윗변에 맞춰 연다(전체화면 단추가 있는 지도 · 없는 지도 모두). 지적편집도는 바깥 '지적도' 단추로만(2026-12-02 사용자)
const layerTop = ref(0);
// 재기 · 로드뷰 안내 띠 — 지도 위 지명 알약(.mv-rg, 상세2 · 새창 3)이 있으면 덮지 않게 그 바로 아래로(2026-12-22 사용자)
const hintEl = ref<HTMLElement | null>(null);
const hintTop = ref(0);
const placeHint = () => {
  const h = hintEl.value; const op = h?.offsetParent as HTMLElement | null; if (!h || !op) { hintTop.value = 0; return; }
  const pill = [...((op.closest('.mapv') || op).querySelectorAll('.mv-rg'))].find((e) => (e as HTMLElement).offsetWidth) as HTMLElement | undefined;
  hintTop.value = pill ? Math.round(pill.getBoundingClientRect().bottom - op.getBoundingClientRect().top + 6) : 0;
};
watch(hint, async (v) => { if (v) placeHint(); await nextTick(); measureLayerTop(); }, { flush: 'post' });   // 안내 띠가 뜨고 지면 설명 창 자리도 다시
const layerBtn = ref<HTMLElement | null>(null);
const searchPos = ref<Record<string, string>>({});
const measureSearch = () => { const rt = root.value?.getBoundingClientRect(); const bx = paintBox()?.getBoundingClientRect(); if (!rt || !bx) { searchPos.value = {}; return; } const room = Math.round(bx.bottom - rt.top - 8); const top = Math.max(0, Math.min(214, room - 300)); searchPos.value = { top: `${top}px`, maxHeight: `${Math.max(120, Math.min(300, room - top))}px` }; };   /* 2026-12-22 — 낮은 지도(상세 창)에선 214px 아래로 결과가 지도 밖에 잘렸다. 지도 높이 안에 들어오게 올림 */
/* 겹침 단추 윗변 — 범례 · 겹쳐 보기 목록이 지도 맨 위에 붙어 로드뷰 안내 띠 · 지명 알약과 겹쳤다(2026-12-22 사용자). 지도 아래로 넘치면 넘치지 않게만 올린다 */
const sideEl = ref<HTMLElement | null>(null);
const sideMax = ref(0);
const measureLayerTop = () => {
  const bt = layerBtn.value?.getBoundingClientRect(); const rt = root.value?.getBoundingClientRect(); if (!bt || !rt || !bt.height) return;
  let top = Math.round(bt.top - rt.top);
  const bx = paintBox()?.getBoundingClientRect(); const se = sideEl.value; const sh = se?.scrollHeight || 0;
  const limit = bx ? Math.round(bx.bottom - rt.top - 8) : Infinity;
  if (sh) top = Math.min(top, limit - sh);   // 지도 아래로 넘치면 올린다
  const hb = hintEl.value?.getBoundingClientRect(); const sr = se?.getBoundingClientRect();
  if (hb && hb.height && sr && hb.right > sr.left && hb.left < sr.right) top = Math.max(top, Math.round(hb.bottom - rt.top + 6));   // 안내 띠 아래에서 시작
  top = Math.max(0, top);
  sideMax.value = sh && limit - top < sh ? Math.max(80, limit - top) : 0;   // 그래도 자리가 모자라면(낮은 상세 창) 설명 창 안을 굴린다
  layerTop.value = top;
};
onMounted(() => window.setTimeout(measureLayerTop, 0));
const openLayers = () => { measureLayerTop(); layerOpen.value = !layerOpen.value; searchOpen.value = false; };
const OVER: Record<'district' | 'terrain' | 'traffic' | 'bicycle', string> = { district: 'USE_DISTRICT', terrain: 'TERRAIN', traffic: 'TRAFFIC', bicycle: 'BICYCLE' };
// 바탕 묶음(위성 · 지적도 · 겹쳐 보기)은 칠하기 묶음(실거래 · 노후 · 경사 · 학원 · 상권)과 같이 켜진다(2026-12-02 사용자 시안). 겹쳐 보기 목록 안(지형도 · 교통 · 자전거)만 하나씩
const POP_LAYERS = ['terrain', 'traffic', 'bicycle'] as const;
const toggleLayer = (key: keyof typeof layers.value) => {
  const nowOn = !layers.value[key];
  if (nowOn && (POP_LAYERS as readonly string[]).includes(key)) POP_LAYERS.forEach((x) => { if (x !== key && layers.value[x]) toggleLayer(x); });
  layers.value = { ...layers.value, [key]: nowOn };
  if (key === 'sky') { map.setMapTypeId(nowOn ? k.MapTypeId.HYBRID : k.MapTypeId.ROADMAP); return; }
  const id = k.MapTypeId[OVER[key]];
  if (nowOn) map.addOverlayMapTypeId(id); else map.removeOverlayMapTypeId(id);
};

// 지도 전체를 덮는 캔버스 붙이기 — 지도 가운데에 크기 0 상자를 붙이고 그 안에 캔버스를 (-W/2, -H/2) 에 둔다.
// 캔버스를 바로 붙이고 xAnchor 0.5 로 맞추면, 카카오가 붙일 때 크기를 못 재는 경우 캔버스 왼쪽 위가 가운데에 붙어 그림이 반 화면 밀렸다(학원가, 2026-12-02)
const canvasOverlay = (cv: HTMLCanvasElement, zIndex: number) => {
  const wrap = document.createElement('div'); wrap.style.cssText = 'position:relative;width:0;height:0;pointer-events:none';
  cv.style.position = 'absolute'; wrap.appendChild(cv);
  return new k.CustomOverlay({ content: wrap, xAnchor: 0, yAnchor: 0, zIndex, clickable: false });
};
const placeCanvas = (ov: any, cv: HTMLCanvasElement, ctr: any, W: number, H: number) => { cv.style.left = `${-W / 2}px`; cv.style.top = `${-H / 2}px`; ov.setPosition(ctr); ov.setMap(map); cv.style.visibility = 'visible'; };

// ===== 경사도(2026-12-02 사용자) — 칸(약 120m)마다 경사 % 색 + 내려가는 쪽 화살표. 가까이 볼 때(축척 100m 이하)만, 켠 사람만.
// 자료: 공개 지형 높이 타일(키 없음)로 미리 계산해 Supabase cache_docs 'slopeZ14'(z14 타일마다 16×16 칸)에 넣어 둔 것 — 볼 때 바깥 API 를 부르지 않는다.
// 그림은 한 장(캔버스 하나를 지도 왼쪽 위에 붙인 표식) — 칸마다 상자를 붙이면 느려진다
const SLOPE_KEY = 'map.slope';
const SLOPE_LV = 4;   // 카카오 4단계 = 축척 100m
const slopeOn = ref((() => { try { return localStorage.getItem(SLOPE_KEY) === '1'; } catch { return false; } })());
const slopeNote = ref('');
/** 경사 칸 색 — 낮은 경사는 노랑 → 초록 → 가파르면 파랑 */
const SLOPE_CLS: Array<[number, number, string, string]> = [[2, 5, '#f5c542', '완만'], [5, 9, '#c9dd4f', '약간 경사'], [9, 12, '#8fd05a', '경사'], [12, 16, '#3f9d4a', '가파름'], [16, 999, '#5b6ff0', '매우 가파름']];
const slopeColor = (pct: number) => SLOPE_CLS.find(([lo, hi]) => pct >= lo && pct < hi)?.[2] ?? '';
type SlopeTile = { n: number; s: Uint8Array; a: Uint8Array } | null;
const slopeTiles = new Map<string, Promise<SlopeTile>>();
const b64 = (t: string) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
const slopeTile = (x: number, y: number) => {
  const id = `${x}_${y}`; let p = slopeTiles.get(id);
  if (!p) { p = readCacheEntry<{ n: number; s: string; a: string }>('slopeZ14', id, Number.MAX_SAFE_INTEGER).then((e) => (e ? { n: e.value.n, s: b64(e.value.s), a: b64(e.value.a) } : null)).catch(() => null); slopeTiles.set(id, p); }
  return p;
};
const Z = 14; const ZN = 2 ** Z;
const lng2x = (lng: number) => ((lng + 180) / 360) * ZN;
const lat2y = (lat: number) => { const r = (lat * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * ZN; };
const x2lng = (x: number) => (x / ZN) * 360 - 180;
const y2lat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / ZN))) * 180) / Math.PI;
let slopeOv: any = null; let slopeCv: HTMLCanvasElement | null = null; let slopeRun = 0;
const slopeHide = () => { if (slopeCv) slopeCv.style.visibility = 'hidden'; };
const slopeDraw = async () => {
  const run = ++slopeRun;
  if (!slopeOn.value || map.getLevel() > SLOPE_LV) { slopeOv?.setMap(null); slopeNote.value = slopeOn.value ? '축척 100m 이하로 확대하면 보입니다' : ''; return; }
  // 지도 칸 크기 — 도구 막대(root)가 든 지도 칸. 카카오 지도에 getNode 가 없어 여기서 잰다
  const box = paintBox(); if (!box) return;
  const W = box.clientWidth; const H = box.clientHeight;
  const b = map.getBounds(); const sw = b.getSouthWest(); const ne = b.getNorthEast();
  const tx0 = Math.floor(lng2x(sw.getLng())); const tx1 = Math.floor(lng2x(ne.getLng())); const ty0 = Math.floor(lat2y(ne.getLat())); const ty1 = Math.floor(lat2y(sw.getLat()));
  const jobs: Array<Promise<[number, number, SlopeTile]>> = [];
  for (let x = tx0; x <= tx1; x += 1) for (let y = ty0; y <= ty1; y += 1) jobs.push(slopeTile(x, y).then((t) => [x, y, t]));
  const tiles = await Promise.all(jobs);
  if (run !== slopeRun) return;
  if (!tiles.some(([, , t]) => t)) { slopeOv?.setMap(null); slopeNote.value = '이 지역은 아직 경사 자료가 없습니다(인천 · 부천 · 시흥 · 안산만)'; return; }
  slopeNote.value = '';
  if (!slopeCv) { slopeCv = document.createElement('canvas'); slopeCv.style.pointerEvents = 'none'; slopeCv.style.display = 'block'; }
  const dpr = window.devicePixelRatio || 1;
  slopeCv.width = Math.round(W * dpr); slopeCv.height = Math.round(H * dpr); slopeCv.style.width = `${W}px`; slopeCv.style.height = `${H}px`;
  const g = slopeCv.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  // 기준점은 지도 가운데 — 모서리에 두면 카카오가 '화면 밖'으로 보고 통째로 숨겼다
  const proj = map.getProjection(); const ctr = map.getCenter(); const oc = proj.containerPointFromCoords(ctr); const ox = oc.x - W / 2; const oy = oc.y - H / 2;
  const pt = (lat: number, lng: number) => { const q = proj.containerPointFromCoords(new k.LatLng(lat, lng)); return [q.x - ox, q.y - oy]; };
  tiles.forEach(([x, y, t]) => {
    if (!t) return;
    const n = t.n;
    for (let r = 0; r < n; r += 1) {
      const la0 = y2lat(y + r / n); const la1 = y2lat(y + (r + 1) / n);
      for (let c = 0; c < n; c += 1) {
        const v = t.s[r * n + c]; if (v === 255) continue;
        const pct = v / 2; const col = slopeColor(pct); if (!col) continue;
        const [px0, py0] = pt(la0, x2lng(x + c / n)); const [px1, py1] = pt(la1, x2lng(x + (c + 1) / n));
        if (px1 < 0 || py1 < 0 || px0 > W || py0 > H) continue;
        g.globalAlpha = 0.42; g.fillStyle = col; g.fillRect(px0, py0, px1 - px0, py1 - py0);
        // 내려가는 쪽 화살표 — 칸이 충분히 클 때만
        const cw = px1 - px0;
        if (cw >= 28 && t.a[r * n + c] !== 255) {
          const ang = -(t.a[r * n + c] * Math.PI) / 4; const cx = (px0 + px1) / 2; const cy = (py0 + py1) / 2; const L = Math.min(11, cw * 0.22);
          g.globalAlpha = 0.95; g.strokeStyle = '#ffffff'; g.lineWidth = 2; g.lineCap = 'round';
          const ex = cx + Math.cos(ang) * L; const ey = cy + Math.sin(ang) * L; const bx = cx - Math.cos(ang) * L; const by = cy - Math.sin(ang) * L;
          g.beginPath(); g.moveTo(bx, by); g.lineTo(ex, ey);
          g.moveTo(ex, ey); g.lineTo(ex - Math.cos(ang - 0.55) * 5, ey - Math.sin(ang - 0.55) * 5);
          g.moveTo(ex, ey); g.lineTo(ex - Math.cos(ang + 0.55) * 5, ey - Math.sin(ang + 0.55) * 5); g.stroke();
        }
      }
    }
  });
  g.globalAlpha = 1;
  if (!slopeOv) slopeOv = canvasOverlay(slopeCv, 1);
  placeCanvas(slopeOv, slopeCv, ctr, W, H);
};
const onSlopeIdle = () => { slopeDraw().catch((e) => console.warn('[경사도]', e)); };
k.event.addListener(map, 'idle', onSlopeIdle);
k.event.addListener(map, 'zoom_start', slopeHide);
const toggleSlope = () => {
  if (!slopeOn.value) offOthers('slope');
  slopeOn.value = !slopeOn.value;
  try { if (slopeOn.value) localStorage.setItem(SLOPE_KEY, '1'); else localStorage.removeItem(SLOPE_KEY); } catch { /* 이 창에서만 */ }
  onSlopeIdle();
};
if (slopeOn.value) window.setTimeout(onSlopeIdle, 300);

// ===== 노후도(2026-12-02 사용자) — 필지마다 그 위 건물 사용승인 뒤 햇수 색(신축 필지만 따로 떨어져 보인다). 축척 100m 이하에서만, 켠 사람만. 자료는 services/buildingAge
// 빠르게 — ① 축척 250~500m 에서 미리 받아 둔다(확대하면 바로) ② 받은 타일부터 바로 그린다 ③ 한 번 본 곳은 이 브라우저에 30일
// 그림은 경사도처럼 캔버스 한 장. 좌표 → 화면 점은 화면 세 점으로 맞춘 1차식(꼭짓점마다 카카오 계산을 부르지 않게)
const AGE_KEY = 'map.age';
const AGE_LV = 4;   // 카카오 4단계 = 축척 100m(2026-12-02 사용자 — 50m 에서 넓힘)
const AGE_PRE_LV = 6;   // 이 단계(축척 500m)부터 미리 받기
const ageOn = ref((() => { try { return localStorage.getItem(AGE_KEY) === '1'; } catch { return false; } })());
const ageNote = ref('');
/** 사용승인 뒤 햇수 — 새 건물은 옅은 분홍, 오래될수록 짙은 빨강(한 색 계열, 2026-12-02 사용자 — 주황은 촌스럽다) */
const AGE_CLS: Array<[number, number, string, string]> = [[0, 5, '#fbe3e8', '5년 이하'], [6, 10, '#f6bfcb', '6~10년'], [11, 20, '#ee8ea2', '11~20년'], [21, 30, '#df5a74', '21~30년'], [31, 999, '#b82343', '30년 넘음']];
const AGE_NONE = '#c4cad4';
const NOW_Y = new Date().getFullYear();
const ageColor = (y: number) => { if (!y) return AGE_NONE; const a = NOW_Y - y; return AGE_CLS.find(([lo, hi]) => a >= lo && a <= hi)?.[2] ?? AGE_CLS[AGE_CLS.length - 1][2]; };
let ageOv: any = null; let ageCv: HTMLCanvasElement | null = null; let ageRun = 0;
const ageHide = () => { if (ageCv) ageCv.style.visibility = 'hidden'; };
/** 화면(또는 가운데 둘레)의 타일 번호들 */
const ageTilesOf = (W0: number, S0: number, E0: number, N0: number) => {
  const out: Array<[number, number]> = [];
  for (let x = ageTileX(W0); x <= ageTileX(E0); x += 1) for (let y = ageTileY(N0); y <= ageTileY(S0); y += 1) out.push([x, y]);
  return out;
};
/** 받아 둔 타일만으로 지금 화면을 그린다(동기 — 타일이 올 때마다 다시 부른다) */
const agePaint = () => {
  if (!ageOn.value || map.getLevel() > AGE_LV) return;
  const box = paintBox(); if (!box) return;
  const W = box.clientWidth; const H = box.clientHeight;
  const b = map.getBounds(); const sw = b.getSouthWest(); const ne = b.getNorthEast();
  const W0 = sw.getLng(); const S0 = sw.getLat(); const E0 = ne.getLng(); const N0 = ne.getLat();
  if (!ageCv) { ageCv = document.createElement('canvas'); ageCv.style.pointerEvents = 'none'; ageCv.style.display = 'block'; }
  const dpr = window.devicePixelRatio || 1;
  if (ageCv.width !== Math.round(W * dpr) || ageCv.height !== Math.round(H * dpr)) { ageCv.width = Math.round(W * dpr); ageCv.height = Math.round(H * dpr); ageCv.style.width = `${W}px`; ageCv.style.height = `${H}px`; }
  const g = ageCv.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const proj = map.getProjection(); const ctr = map.getCenter(); const oc = proj.containerPointFromCoords(ctr); const ox = oc.x - W / 2; const oy = oc.y - H / 2;
  const P = (lat: number, lng: number) => { const q = proj.containerPointFromCoords(new k.LatLng(lat, lng)); return [q.x - ox, q.y - oy]; };
  const [ax, ay] = P(S0, W0); const [bx, by] = P(S0, E0); const [cx, cy] = P(N0, W0);
  const dl = E0 - W0 || 1e-9; const dt = N0 - S0 || 1e-9;
  const kxl = (bx - ax) / dl; const kyl = (by - ay) / dl; const kxt = (cx - ax) / dt; const kyt = (cy - ay) / dt;
  const seen = new Set<string>();
  g.lineWidth = 0.6; g.strokeStyle = 'rgba(120, 20, 45, .22)';
  ageTilesOf(W0, S0, E0, N0).forEach(([x, y]) => (ageReady.get(`${x}_${y}`) ?? []).forEach((d) => {
    const [bw, bs, be, bn] = d.b;
    if (be < W0 || bw > E0 || bn < S0 || bs > N0) return;
    const id = `${bw},${bs},${be}`; if (seen.has(id)) return; seen.add(id);   // 타일 경계에 걸친 필지는 두 타일에 다 온다
    g.beginPath();
    d.p.forEach((ring) => {
      for (let i = 0; i < ring.length; i += 2) {
        const dx = ring[i] - W0; const dy = ring[i + 1] - S0;
        const px = ax + dx * kxl + dy * kxt; const py = ay + dx * kyl + dy * kyt;
        if (i) g.lineTo(px, py); else g.moveTo(px, py);
      }
      g.closePath();
    });
    g.globalAlpha = d.y ? 0.5 : 0.35; g.fillStyle = ageColor(d.y); g.fill();
    g.globalAlpha = 1; g.stroke();
  }));
  if (!ageOv) ageOv = canvasOverlay(ageCv, 2);
  placeCanvas(ageOv, ageCv, ctr, W, H);
};
/** 타일이 잇따라 올 때 한 화면 틀에 한 번만 그린다 */
let agePaintQ = 0;
const agePaintSoon = () => { if (agePaintQ) return; agePaintQ = win().requestAnimationFrame(() => { agePaintQ = 0; agePaint(); }); };
const ageDraw = async () => {
  const run = ++ageRun;
  const lv = map.getLevel();
  if (!ageOn.value || lv > AGE_PRE_LV) { ageOv?.setMap(null); ageNote.value = ageOn.value ? '축척 100m 이하로 확대하면 보입니다' : ''; return; }
  const b = map.getBounds(); const sw = b.getSouthWest(); const ne = b.getNorthEast();
  let W0 = sw.getLng(); let S0 = sw.getLat(); let E0 = ne.getLng(); let N0 = ne.getLat();
  if (lv > AGE_LV) {
    // 아직 멀다 — 가운데 둘레(약 1km × 0.7km)만 미리 받아 둔다. 그리지는 않는다
    ageOv?.setMap(null); ageNote.value = '축척 100m 이하로 확대하면 보입니다';
    const c = map.getCenter(); const hw = 0.011; const hh = 0.0065;   // 약 2km × 1.4km — 100m 로 확대했을 때의 한 화면
    W0 = Math.max(W0, c.getLng() - hw); E0 = Math.min(E0, c.getLng() + hw); S0 = Math.max(S0, c.getLat() - hh); N0 = Math.min(N0, c.getLat() + hh);
    ageTilesOf(W0, S0, E0, N0).slice(0, 24).forEach(([x, y]) => { void ageTile(x, y); });
    return;
  }
  // 가운데 칸부터 — 큰 모니터 · 전체화면은 100m 에서 칸이 40개 가까이 된다. 예전엔 32칸 넘으면 그리지 않아 100m 에서 노후도가 사라졌다(2026-12-02 사용자)
  const ctx0 = ageTileX((W0 + E0) / 2); const cty0 = ageTileY((S0 + N0) / 2);
  const want = ageTilesOf(W0, S0, E0, N0).sort((a, b) => Math.hypot(a[0] - ctx0, a[1] - cty0) - Math.hypot(b[0] - ctx0, b[1] - cty0));
  if (want.length > 90) { ageOv?.setMap(null); return; }   // 4K 화면 전체 등 — 받는 양이 너무 커서 그만
  agePaint();   // 받아 둔 것부터 바로
  const miss = want.filter(([x, y]) => !ageReady.has(`${x}_${y}`));
  if (!miss.length) { ageNote.value = ''; return; }
  ageNote.value = '불러오는 중…';
  let fail = false;
  // 한 번에 8칸씩(가운데부터) — 한꺼번에 수십 칸을 물으면 앞 칸도 늦게 왔다
  let qi = 0;
  const next = async (): Promise<void> => { while (qi < miss.length && run === ageRun) { const [x, y] = miss[qi]; qi += 1; const t = await ageTile(x, y); if (!t) fail = true; if (run === ageRun) agePaintSoon(); } };
  await Promise.all(Array.from({ length: 8 }, next));
  if (run !== ageRun) return;
  ageNote.value = fail ? '일부를 받지 못했습니다 — 지도를 움직이면 다시 받습니다' : '';
};
const onAgeIdle = () => { ageDraw().catch((e) => console.warn('[노후도]', e)); };
k.event.addListener(map, 'idle', onAgeIdle);
k.event.addListener(map, 'zoom_start', ageHide);
const toggleAge = () => {
  if (!ageOn.value) offOthers('age');
  ageOn.value = !ageOn.value;
  try { if (ageOn.value) localStorage.setItem(AGE_KEY, '1'); else localStorage.removeItem(AGE_KEY); } catch { /* 이 창에서만 */ }
  onAgeIdle();
};
/** 겹쳐 보기는 한 번에 하나만(2026-12-02 사용자) — 하나를 켜면 나머지(스카이뷰 · 지형도 · 교통 · 자전거 · 지적편집도 · 경사도 · 노후도)는 끈다. 도구 막대 '지적도'도 같은 지적편집도 */
/** 칠하기 묶음(노후 · 경사 · 학원 · 상권)은 여러 개 같이 켠다(2026-12-03 사용자 '멀티로'). 하나를 새로 켜면 지도 위 빌라 박스(실거래)만 먼저 숨긴다 —
 *  [실거래]를 다시 누르면 칠한 것과 박스를 같이 본다. 이름은 예전(하나만 남기기) 그대로 두고 하는 일만 바꿨다 */
/** 2026-12-05 사용자 '하나씩' — 실거래 · 노후 · 경사 · 학원 · 상권은 한 번에 하나만. 하나를 켜면 켜져 있던 것은 끄고 박스(실거래)도 숨긴다.
 *  켜진 칠하기를 다시 눌러 끄면 박스가 돌아온다(아래 watch(pickOn)). 12-03 '멀티로'는 겹쳐 읽기 어려워 되돌림 */
function offOthers(keep: string) {
  if (keep !== 'age' && ageOn.value) toggleAge();
  if (keep !== 'slope' && slopeOn.value) toggleSlope();
  if (keep !== 'acad' && acadOn.value) toggleAcad();
  if (keep !== 'trade' && tradeOn.value) toggleTrade();
  if (keep !== 'deal' && props.boxes) pickHide.value = true;   // 칠하기를 켜는 동안만 박스를 숨긴다 — 저장하지 않는다(2026-12-05)
}
// ===== 학원가 · 상권(2026-12-02 사용자) — 모인 곳 도형 · 수 단계 색 · 검은 이름표 'N개 / ○○ 1위'. 둘 다 같은 그림(makeZoneLayer)
// 학원가 — services/academyMap(카카오 학원 업종을 시군구 통째로 묶음), 상권 — services/tradeZoneMap(소상공인진흥공단 주요상권, 시도 통째). 이 브라우저 30일
type ZoneItem = { n: number; hull: Array<[number, number]>; label2: string; bb?: [number, number, number, number] };
type ZoneCls = Array<[number, number, string, string]>;
const makeZoneLayer = (o: { key: string; store: string; lv: number; z: number; cls: ZoneCls; far: string; codes: (spots: Array<[number, number]>) => Promise<string[]>; load: (cd: string) => Promise<ZoneItem[] | null> }) => {
  const on = ref((() => { try { return localStorage.getItem(o.store) === '1'; } catch { return false; } })());
  const note = ref('');
  const colorOf = (n: number) => o.cls.find(([lo, hi]) => n >= lo && n <= hi)?.[2] ?? o.cls[0][2];
  const data = new Map<string, ZoneItem[]>();
  let ov: any = null; let cv: HTMLCanvasElement | null = null; let run = 0;
  const hide = () => { if (cv) cv.style.visibility = 'hidden'; };
  const paint = () => {
    if (!on.value || map.getLevel() > o.lv) return;
    const box = paintBox(); if (!box) return;
    const W = box.clientWidth; const H = box.clientHeight;
    if (!cv) { cv = document.createElement('canvas'); cv.style.pointerEvents = 'none'; cv.style.display = 'block'; }
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = `${W}px`; cv.style.height = `${H}px`; }
    const g = cv.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const proj = map.getProjection(); const ctr = map.getCenter(); const oc = proj.containerPointFromCoords(ctr); const ox = oc.x - W / 2; const oy = oc.y - H / 2;
    const P = (lat: number, lng: number) => { const q = proj.containerPointFromCoords(new k.LatLng(lat, lng)); return [q.x - ox, q.y - oy]; };
    const labels: Array<{ x: number; y: number; z: ZoneItem }> = [];
    // 화면 밖 도형은 좌표를 바꾸기 전에 위경도 상자로 먼저 거른다 — 서울 · 경기 상가 모인 곳은 수천 곳이라 다 바꾸면 지도를 움직일 때 느리다(2026-12-04)
    const bnd = map.getBounds(); const sw = bnd.getSouthWest(); const ne = bnd.getNorthEast();
    const padX = (ne.getLng() - sw.getLng()) * 0.1; const padY = (ne.getLat() - sw.getLat()) * 0.1;
    [...data.values()].flat().forEach((z) => {
      const bb = z.bb ?? (z.bb = z.hull.reduce<[number, number, number, number]>((a, [x, y]) => [Math.min(a[0], x), Math.min(a[1], y), Math.max(a[2], x), Math.max(a[3], y)], [Infinity, Infinity, -Infinity, -Infinity]));
      if (bb[2] < sw.getLng() - padX || bb[0] > ne.getLng() + padX || bb[3] < sw.getLat() - padY || bb[1] > ne.getLat() + padY) return;
      const pts = z.hull.map(([lng, lat]) => P(lat, lng));
      const xs = pts.map((q) => q[0]); const ys = pts.map((q) => q[1]);
      if (Math.max(...xs) < -40 || Math.min(...xs) > W + 40 || Math.max(...ys) < -60 || Math.min(...ys) > H + 40) return;
      g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath();
      g.globalAlpha = 0.72; g.fillStyle = colorOf(z.n); g.fill();
      g.globalAlpha = 1; g.lineWidth = 1; g.strokeStyle = 'rgba(17, 24, 39, .35)'; g.stroke();
      const top = pts.reduce((a2, q) => (q[1] < a2[1] ? q : a2), pts[0]);
      labels.push({ x: top[0], y: top[1], z });
    });
    // 이름표 — 도형 위쪽 꼭짓점에서 선을 긋고 검은 상자. 큰 것을 나중에 그려 위에 오게
    labels.sort((a2, b2) => a2.z.n - b2.z.n).forEach(({ x, y, z }) => {
      const t1 = `${z.n.toLocaleString('ko-KR')}개`; const t2 = z.label2;
      g.font = '700 12px Pretendard, -apple-system, sans-serif'; const w1 = g.measureText(t1).width;
      g.font = '500 11px Pretendard, -apple-system, sans-serif'; const w2 = t2 ? g.measureText(t2).width : 0;
      const bw = Math.max(w1, w2) + 14; const bh = t2 ? 36 : 22;
      const bx = x - bw / 2; const by = y - 14 - bh;
      g.strokeStyle = '#1f2329'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(x, y); g.lineTo(x, by + bh); g.stroke();
      g.fillStyle = 'rgba(31, 35, 41, .92)'; g.beginPath(); g.roundRect(bx, by, bw, bh, 4); g.fill();
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = '700 12px Pretendard, -apple-system, sans-serif'; g.fillText(t1, x, by + (t2 ? 12 : 11));
      if (t2) { g.font = '500 11px Pretendard, -apple-system, sans-serif'; g.fillStyle = '#d6dae3'; g.fillText(t2, x, by + 26); }
    });
    if (!ov) ov = canvasOverlay(cv, o.z);
    placeCanvas(ov, cv, ctr, W, H);
  };
  const draw = async () => {
    const r = ++run;
    if (!on.value || map.getLevel() > o.lv) { ov?.setMap(null); note.value = on.value ? o.far : ''; return; }
    // 화면 가운데 · 네 모서리의 지역(겹치면 하나)
    const bb = map.getBounds(); const sw = bb.getSouthWest(); const ne = bb.getNorthEast(); const c = map.getCenter();
    const codes = await o.codes([[c.getLat(), c.getLng()], [sw.getLat(), sw.getLng()], [ne.getLat(), ne.getLng()], [sw.getLat(), ne.getLng()], [ne.getLat(), sw.getLng()]]);
    if (r !== run) return;
    paint();
    const miss = codes.filter((cd) => !data.has(cd));
    if (!miss.length) { note.value = ''; return; }
    note.value = '불러오는 중…(처음 여는 지역은 몇 초)';
    let fail = false;
    await Promise.all(miss.map((cd) => o.load(cd).then((z) => { if (z) data.set(cd, z); else fail = true; if (r === run) paint(); })));
    if (r !== run) return;
    note.value = fail ? '일부를 받지 못했습니다 — 지도를 움직이면 다시 받습니다' : '';
  };
  const onIdle = () => { draw().catch((e) => console.warn(`[${o.key}]`, e)); };
  k.event.addListener(map, 'idle', onIdle);
  k.event.addListener(map, 'zoom_start', hide);
  const toggle = () => {
    if (!on.value) offOthers(o.key);
    on.value = !on.value;
    try { if (on.value) localStorage.setItem(o.store, '1'); else localStorage.removeItem(o.store); } catch { /* 이 창에서만 */ }
    onIdle();
  };
  const dispose = () => { k.event.removeListener(map, 'idle', onIdle); k.event.removeListener(map, 'zoom_start', hide); ov?.setMap(null); };
  if (on.value) window.setTimeout(onIdle, 300);
  return { on, note, toggle, dispose, cls: o.cls };
};
const sggCodes = async (spots: Array<[number, number]>) => [...new Set((await Promise.all(spots.map(([la, ln]) => sggCodeAt(la, ln)))).filter(Boolean))];
const acad = makeZoneLayer({
  key: 'acad', store: 'map.acad', lv: 6, z: 3, far: '축척 500m 이하로 확대하면 보입니다',   // 카카오 6단계 = 축척 500m
  cls: ACAD_TIERS,   // 색 단계는 services/zoneTiers 한 곳(입지 선 끝 도형과 같은 색)
  codes: sggCodes,
  load: (cd) => academyZonesOf(cd).then((zs) => zs && zs.map((z: AcademyZone) => ({ n: z.n, hull: z.hull, label2: z.top && z.dong ? `${z.dong} 1위` : '' }))),
});
const trade = makeZoneLayer({
  key: 'trade', store: 'map.trade', lv: 7, z: 3, far: '축척 1km 이하로 확대하면 보입니다',   // 카카오 7단계 = 축척 1km
  cls: TRADE_TIERS,
  codes: async (spots) => [...new Set((await sggCodes(spots)).map((c) => c.slice(0, 2)))],
  load: (cd) => tradeZonesOf(cd).then((zs) => zs && zs.map((z: TradeZone) => ({ n: z.n, hull: z.hull, label2: z.top }))),
});
const acadOn = acad.on; const acadNote = acad.note; const toggleAcad = acad.toggle; const ACAD_CLS = acad.cls;
const tradeOn = trade.on; const tradeNote = trade.note; const toggleTrade = trade.toggle; const TRADE_CLS = trade.cls;
// '실거래'를 켠 채 다시 누르면 꺼짐 — 칠하기 묶음 아무것도 안 고른 상태, 빌라 박스도 숨긴다(2026-12-02 사용자). 다른 칠하기를 켜면 풀린다. 이 브라우저에 남김
// 2026-12-05 — 칠하기를 켜면 '실거래 꺼짐'으로 저장돼, 칠하기를 꺼도 박스가 계속 숨던 것을 고침. 예전 열쇠(kt-deal-off)에 남은 값은 버린다
// 실거래 꺼짐은 저장하지 않는다 — F5 하면 늘 박스가 보인다(2026-12-05 사용자 'F5 하면 점만 뜬다'). 예전 열쇠에 남은 값도 지운다
try { localStorage.removeItem('kt-deal-off'); localStorage.removeItem('kt-deal-off2'); } catch { /* 그만 */ }
const dealOff = ref(false);   // 사람이 [실거래]를 눌러 끈 것만 — 이 화면에서만
/** 칠하기를 켜서 잠깐 숨긴 것 — 칠하기를 다 끄면 저절로 풀린다 */
const pickHide = ref(false);
const setDealOff = (v: boolean) => { dealOff.value = v; };
const pickOn = computed(() => ageOn.value || slopeOn.value || acadOn.value || tradeOn.value);
watch(() => layerOpen.value || slopeOn.value || ageOn.value || acadOn.value || tradeOn.value, (v) => { if (v) measureLayerTop(); }, { flush: 'post' });   // 열 때마다 — 숨은 칸에서 만들어진 지도(새창 3)는 처음 잰 값이 0
// 설명 창이 늦게 그려지거나(켜진 채 열림) 설명 창 · 지도 높이가 바뀌면 다시 재서 지도 밖으로 넘치지 않게
let sideRO: ResizeObserver | null = null;
watch(sideEl, (el) => { sideRO?.disconnect(); sideRO = null; if (el && typeof ResizeObserver !== 'undefined') { sideRO = new ResizeObserver(() => measureLayerTop()); sideRO.observe(el); const bx = paintBox(); if (bx) sideRO.observe(bx); } });
onBeforeUnmount(() => sideRO?.disconnect());
// 처음엔 늘 실거래(박스) — 저장돼 있던 칠하기는 끈다(하나씩 규칙 + 'F5 하면 늘 박스', 2026-12-05). 실거래 단추가 없는 지도는 저장된 것 중 하나만 남긴다
if (props.boxes) offOthers('deal'); else offOthers(ageOn.value ? 'age' : slopeOn.value ? 'slope' : acadOn.value ? 'acad' : 'trade');
const dealOn = computed(() => !boxesHidden.value);   // 실거래 단추 켜짐 = 박스가 보임
/** [실거래] — 숨어 있으면 보이게(칠하기와 같이 봄), 보이면 끈다(이건 기억) */
const showDeals = () => { if (boxesHidden.value) { offOthers('deal'); setDealOff(false); pickHide.value = false; } else setDealOff(true); };   // 실거래를 켜면 칠하기는 끈다(하나씩)
// 노후 · 경사 · 학원 · 상권을 켜거나 실거래를 끄면 지도 위 빌라 박스(거래 상자 · 동 카드 · 선정물건 상자, tm-wrap)는 숨긴다 — 칠한 색을 가린다(2026-12-02 사용자, 모든 지도). 점 · 핀은 그대로
const boxesHidden = computed(() => (props.boxes ? dealOff.value || (pickOn.value && pickHide.value) : pickOn.value));
watch(pickOn, (v) => { if (!v) pickHide.value = false; });   // 칠하기를 다 끄면 박스가 다시 보인다   // 실거래 단추가 있는 지도는 그 단추대로, 없는 지도는 칠하기를 켜면 숨김(예전 그대로)
watch(boxesHidden, (v) => { root.value?.parentElement?.classList.toggle('kt-thematic', v); }, { immediate: true, flush: 'post' });
onMounted(() => root.value?.parentElement?.classList.toggle('kt-thematic', boxesHidden.value));
if (ageOn.value) window.setTimeout(onAgeIdle, 300);

// ===== 검색 =====
const places = new k.services.Places();
const q = ref('');
const results = ref<Array<{ name: string; addr: string; x: string; y: string }>>([]);
const searchMsg = ref('');
let found: any = null;
// 검색 창을 닫으면 찍어 둔 빨간 이름표도 지운다 — 창을 닫아도 · 다른 단추를 눌러도 남아 있었다(2026-12-02 사용자)
watch(searchOpen, (v) => { if (!v) { found?.setMap(null); found = null; } });
const runSearch = () => {
  const text = q.value.trim();
  if (!text) return;
  searchMsg.value = '찾는 중…';
  // 상태 값이 비어 올 때가 있다 — 결과 목록이 있는지로 본다
  places.keywordSearch(text, (data: any[], status: string) => {
    if (!Array.isArray(data) || !data.length) {
      results.value = [];
      const failed = status && status !== k.services.Status.OK && status !== k.services.Status.ZERO_RESULT;
      searchMsg.value = failed ? '검색을 하지 못했습니다 — 잠시 뒤 다시 해 주세요.' : '찾는 곳이 없습니다.';
      if (failed) console.warn('[지도 검색]', status);
      return;
    }
    searchMsg.value = '';
    results.value = data.slice(0, 8).map((d) => ({ name: d.place_name, addr: d.road_address_name || d.address_name, x: d.x, y: d.y }));
  }, { location: map.getCenter() });
};
const goPlace = (r: { name: string; x: string; y: string }) => {
  const pos = new k.LatLng(Number(r.y), Number(r.x));
  found?.setMap(null);
  found = new k.CustomOverlay({ map, position: pos, content: `<div class="kt-found"><b>${r.name.replace(/[&<>"]/g, '')}</b></div>`, xAnchor: 0.5, yAnchor: 1.15, zIndex: 80 });
  map.setLevel(3); map.panTo(pos);
};

// ===== 교육 — 지금 보이는 곳의 학교 =====
let schoolMarks: any[] = [];
let schoolTimer = 0;
/* 카카오는 한 번에 15곳 · 정확도 순이라 대학교만 먼저 차고 초 · 중 · 고가 빠졌다 — 지도 가운데에서 가까운 순으로 세 쪽(45곳)까지 받고,
   초 · 중 · 고 · 대학을 그림으로 가른다 */
const schoolMark = (name: string) => (/어린이집/.test(name) ? '🧒' : /유치원/.test(name) ? '🧸' : /대학교|대학|캠퍼스/.test(name) ? '🎓' : '🏫');   /* 그림만 — 종류 말은 이름에 이미 있다(토마토어린이집) */
let schoolRun = 0;
const drawSchools = () => {
  const run = ++schoolRun;
  const center = map.getCenter(); const b = map.getBounds();
  // 지금 보이는 범위의 반지름(가운데 → 모서리), 카카오 한도 20km
  const r = Math.min(20000, Math.round(new k.Polyline({ path: [center, b.getNorthEast()] }).getLength()));
  let acc: any[] = [];
  const done = () => {
    if (run !== schoolRun) return;
    schoolMarks.forEach((m) => m.setMap(null)); schoolMarks = [];
    if (!school.value) return;
    const seen = new Set<string>();
    schoolMarks = acc.filter((d) => { const key = d.id || `${d.x},${d.y}`; if (seen.has(key)) return false; seen.add(key); return true; }).map((d) => new k.CustomOverlay({
      map, position: new k.LatLng(Number(d.y), Number(d.x)), xAnchor: 0.5, yAnchor: 1, zIndex: 30,
      content: `<div class="kt-school">${schoolMark(String(d.place_name))} ${String(d.place_name).replace(/[&<>"]/g, '')}</div>`,
    }));
  };
  // 어린이집 · 유치원만(분류 PS3) — 초 · 중 · 고는 카카오 지도 바탕에 이미 이름이 나와 있다
  let left = 1;
  const opt = { location: center, radius: r, sort: k.services.SortBy.DISTANCE };
  const take = (keep: (d: any) => boolean) => (data: any[], status: string, pg: any) => {
    void status;
    if (run !== schoolRun) return;
    if (Array.isArray(data)) acc = acc.concat(data.filter(keep));
    if (pg && pg.hasNextPage && pg.current < 3) pg.nextPage(); else if (--left === 0) done();
  };
  places.categorySearch('PS3', take((d) => /유치원|어린이집/.test(String(d.place_name))), opt);
};
const onIdle = () => { window.clearTimeout(schoolTimer); schoolTimer = window.setTimeout(drawSchools, 250); };
const toggleSchool = () => {
  school.value = !school.value;
  if (school.value) { k.event.addListener(map, 'idle', onIdle); drawSchools(); }
  else { k.event.removeListener(map, 'idle', onIdle); schoolMarks.forEach((m) => m.setMap(null)); schoolMarks = []; }
};

// ===== 주변 — 선정물건 500m 안 생활시설(카카오 장소 검색). 종류마다 색 · 그림, 고르기 창에서 켜고 끈다 =====
/* 묶음 셋 — 교육 · 교통 · 인프라. code 는 카카오 업종 분류로 찾기, word 는 이름으로 찾기(cat 분류 안에서), keep 은 이름으로 한 번 더 거르기 */
type NearKind = { key: string; group: 'edu' | 'move' | 'infra'; label: string; ic: string; color: string; code?: string; word?: string; cat?: string; keep?: RegExp; skip?: RegExp; keepCat?: RegExp };
const NEAR_GROUPS: Array<[NearKind['group'], string]> = [['edu', '교육'], ['move', '교통'], ['infra', '인프라']];
const NEAR_KINDS: NearKind[] = [
  { key: 'daycare', group: 'edu', label: '어린이집', ic: '🧒', color: '#a855f7', word: '어린이집', cat: 'PS3', keep: /어린이집/ },
  { key: 'kinder', group: 'edu', label: '유치원', ic: '🧸', color: '#9333ea', word: '유치원', cat: 'PS3', keep: /유치원/, skip: /어린이집/ },
  { key: 'elem', group: 'edu', label: '초등학교', ic: '🏫', color: '#7c3aed', word: '초등학교', cat: 'SC4', keep: /초등학교/ },
  { key: 'middle', group: 'edu', label: '중학교', ic: '🏫', color: '#6d28d9', word: '중학교', cat: 'SC4', keep: /중학교/ },
  { key: 'high', group: 'edu', label: '고등학교', ic: '🏫', color: '#5b21b6', word: '고등학교', cat: 'SC4', keep: /고등학교/ },
  { key: 'subway', group: 'move', label: '지하철', ic: '🚇', color: '#2563eb', code: 'SW8' },
  { key: 'bus', group: 'move', label: '버스정류장', ic: '🚌', color: '#0891b2', word: '버스정류장' },
  /* 기차역(KTX · 일반철도) — 카카오에 업종 분류가 따로 없어 이름으로 찾고, 카카오 분류 이름(…> 기차역)으로 한 번 더 거른다 */
  { key: 'train', group: 'move', label: '기차역', ic: '🚆', color: '#1e40af', word: '기차역', keepCat: /기차역|철도역/ },
  { key: 'hospital', group: 'infra', label: '병원', ic: '🏥', color: '#dc2626', code: 'HP8' },
  { key: 'pharmacy', group: 'infra', label: '약국', ic: '💊', color: '#db2777', code: 'PM9' },
  { key: 'mart', group: 'infra', label: '마트', ic: '🛒', color: '#ea580c', code: 'MT1' },
  { key: 'conv', group: 'infra', label: '편의점', ic: '🏪', color: '#16a34a', code: 'CS2' },
  { key: 'park', group: 'infra', label: '공원', ic: '🌳', color: '#15803d', word: '공원' },
  { key: 'public', group: 'infra', label: '관공서', ic: '🏛', color: '#6b7280', code: 'PO3' },
  /* 부동산 — 카카오 업종 분류 '중개업소'(공인중개사무소). 주변 창이 있는 지도(손품조사 시세분석 · 경매사례)에만 보인다(2026-11-06) */
  { key: 'realtor', group: 'infra', label: '부동산', ic: '🏠', color: '#0d9488', code: 'AG2' },
];
const kindsOf = (g: NearKind['group']) => NEAR_KINDS.filter((x) => x.group === g);
/** 찾는 거리 — 카카오 장소 검색은 20km 까지 되지만 걸어서 볼 생활권만 고른다 */
const NEAR_RADII = [500, 1000];
const nearRadius = ref(500);
const nearOn = ref(false);
const nearOpen = ref(false);
/* 처음엔 아무것도 안 켠다 — 하나씩 체크하며 본다(개수는 미리 보인다) */
const nearShow = ref<Record<string, boolean>>(Object.fromEntries(NEAR_KINDS.map((x) => [x.key, false])));
const nearCount = ref<Record<string, number>>({});
const nearMarks: Record<string, any[]> = {};
const clearNear = (key?: string) => { (key ? [key] : Object.keys(nearMarks)).forEach((kk) => { (nearMarks[kk] ?? []).forEach((m) => m.setMap(null)); nearMarks[kk] = []; }); if (!key) placeClose(); };
const esc = (t: unknown) => String(t ?? '').replace(/[&<>"]/g, '');
/* 주변 표시를 누르면 정보 상자 — 이름 · 업종 · 전화번호 · 주소 · 거리 · 카카오맵 장소 링크(2026-12-22 사용자 '부동산 누르면 전화번호까지'). 하나만 띄운다 */
let placeOv: any = null;
const placeClose = () => { placeOv?.setMap(null); placeOv = null; };
const placeInfo = (d: any, pos: any, kind: NearKind) => {
  placeClose();
  const doc = root.value?.ownerDocument ?? document;
  const el = doc.createElement('div'); el.className = 'kt-pi'; el.style.setProperty('--c', kind.color);
  const tel = String(d.phone ?? '').trim(); const addr = String(d.road_address_name || d.address_name || '').trim();
  const cat = String(d.category_name ?? '').split('>').pop()?.trim() || kind.label;
  const dist = d.distance ? `${Number(d.distance).toLocaleString('ko-KR')}m` : '';
  el.innerHTML = `<div class="kt-pi-h"><b>${esc(d.place_name)}</b><button type="button" class="kt-pi-x" aria-label="닫기">✕</button></div>`
    + `<div class="kt-pi-c">${esc(cat)}${dist ? ` · ${esc(dist)}` : ''}</div>`
    + `<div class="kt-pi-r"><span>전화</span>${tel ? `<a href="tel:${esc(tel.replace(/[^0-9+]/g, ''))}">${esc(tel)}</a>` : '<em>번호 없음</em>'}</div>`
    + (addr ? `<div class="kt-pi-r"><span>주소</span><i>${esc(addr)}</i></div>` : '')
    + (d.place_url ? `<a class="kt-pi-k" href="${esc(d.place_url)}" target="_blank" rel="noopener">카카오맵에서 보기</a>` : '');
  ['mousedown', 'touchstart', 'dblclick', 'wheel'].forEach((t) => el.addEventListener(t, (e) => e.stopPropagation()));
  el.addEventListener('click', (e) => { e.stopPropagation(); if ((e.target as Element).closest('.kt-pi-x')) placeClose(); });
  placeOv = new k.CustomOverlay({ map, position: pos, xAnchor: 0.5, yAnchor: 1.18, zIndex: 80, content: el, clickable: true });
};
/* 받아 둔 목록으로 한 종류만 그린다 — 칸 하나 켤 때마다 18종을 다시 묻던 탓에 요청이 몰려 실패하면 아무것도 안 나왔다(2026-12-22 상세 · 지도검색 '부동산 안 나와') */
const nearRows: Record<string, any[]> = {};
const paintNear = (kind: NearKind) => {
  clearNear(kind.key);
  if (!nearOn.value || !nearShow.value[kind.key]) return;
  const doc = root.value?.ownerDocument ?? document;
  nearMarks[kind.key] = (nearRows[kind.key] ?? []).map((d) => {
    const el = doc.createElement('div'); el.className = 'kt-near'; el.style.setProperty('--c', kind.color); el.textContent = `${kind.ic} ${String(d.place_name ?? '')}`;
    const pos = new k.LatLng(Number(d.y), Number(d.x));
    ['mousedown', 'touchstart', 'dblclick'].forEach((t) => el.addEventListener(t, (e) => e.stopPropagation()));
    el.addEventListener('click', (e) => { e.stopPropagation(); placeInfo(d, pos, kind); });
    return new k.CustomOverlay({ map, position: pos, xAnchor: 0.5, yAnchor: 1, zIndex: 32, content: el, clickable: true });
  });
};
/* 켰는데 화면 안에 하나도 없으면(상세 창처럼 크게 확대) 물건 자리와 가장 가까운 3곳이 보이게 넓힌다 */
const nearIntoView = (keys: string[]) => {
  const on = keys.filter((x) => nearShow.value[x]); if (!on.length) return;
  const rows = on.flatMap((x) => nearRows[x] ?? []); if (!rows.length) return;
  const b = map.getBounds(); if (rows.some((d) => b.contain(new k.LatLng(Number(d.y), Number(d.x))))) return;
  const c = nearPoint(); const nb = new k.LatLngBounds(); if (c) nb.extend(new k.LatLng(c.lat, c.lng));
  rows.slice().sort((p, q) => Number(p.distance || 0) - Number(q.distance || 0)).slice(0, 3).forEach((d) => nb.extend(new k.LatLng(Number(d.y), Number(d.x))));
  map.setBounds(nb, 60, 60, 60, 60);
};
const paintOrDraw = (keys: string[]) => { if (keys.every((x) => nearRows[x])) { NEAR_KINDS.filter((x) => keys.includes(x.key)).forEach(paintNear); nearIntoView(keys); } else drawNear(); };
const drawNear = () => {
  const c = nearPoint(); if (!c) return;
  const loc = new k.LatLng(c.lat, c.lng);
  // 내 물건이 있으면 그 둘레 500m · 1km, 없는 지도(랭킹지도)는 지금 보이는 동네 전체
  const byArea = !props.near;
  const R = byArea ? Infinity : nearRadius.value;
  const opt: any = byArea ? { bounds: map.getBounds() } :   /* useMapBounds 는 Places 에 지도를 넘겨야 먹는다 — 안 넘겨 전국 45곳을 받아 화면엔 하나도 없었다(2026-12-22) */ { location: loc, radius: R, sort: k.services.SortBy.DISTANCE };
  NEAR_KINDS.forEach((kind) => {
    // 카카오는 한 쪽에 15곳 — 세 쪽(45곳)까지 받아 모은다
    let acc: any[] = [];
    const page = (data: any[], status: string, pg: any) => {
      void status;
      if (Array.isArray(data)) acc = acc.concat(data);
      if (pg && pg.hasNextPage && pg.current < 3) pg.nextPage(); else done(acc);
    };
    const done = (data: any[]) => {
      clearNear(kind.key);
      const rows = (Array.isArray(data) ? data : []).filter((d) => (byArea || !d.distance || Number(d.distance) <= R)
        && (!kind.keep || kind.keep.test(String(d.place_name))) && (!kind.skip || !kind.skip.test(String(d.place_name)))
        && (!kind.keepCat || kind.keepCat.test(String(d.category_name))));
      nearCount.value = { ...nearCount.value, [kind.key]: rows.length };
      nearRows[kind.key] = rows;
      paintNear(kind);
    };
    if (kind.code) places.categorySearch(kind.code, page, opt);
    else places.keywordSearch(kind.word, page, kind.cat ? { ...opt, category_group_code: kind.cat } : opt);
  });
};
let nearIdleTimer = 0;
const onNearIdle = () => { window.clearTimeout(nearIdleTimer); nearIdleTimer = window.setTimeout(drawNear, 350); };
const toggleNear = () => {
  nearOn.value = !nearOn.value;
  nearOpen.value = nearOn.value;
  if (nearOn.value) {
    layerOpen.value = false; searchOpen.value = false; drawNear();
    if (props.nearCenter && !props.near) k.event.addListener(map, 'idle', onNearIdle);   // 지도 가운데 기준 — 옮기면 다시
  } else { clearNear(); k.event.removeListener(map, 'idle', onNearIdle); }
};
const toggleNearKind = (key: string) => { nearShow.value = { ...nearShow.value, [key]: !nearShow.value[key] }; paintOrDraw([key]); };
/** 묶음 — 다 켜져 있으면 다 끄고, 아니면 다 켠다 */
const groupState = (g: NearKind['group']) => { const ks = kindsOf(g); const n = ks.filter((x) => nearShow.value[x.key]).length; return n === 0 ? 'off' : n === ks.length ? 'on' : 'some'; };
const toggleNearGroup = (g: NearKind['group']) => { const turn = groupState(g) !== 'on'; const next = { ...nearShow.value }; kindsOf(g).forEach((x) => { next[x.key] = turn; }); nearShow.value = next; paintOrDraw(kindsOf(g).map((x) => x.key)); };
const groupCount = (g: NearKind['group']) => kindsOf(g).reduce((a, x) => a + (nearCount.value[x.key] ?? 0), 0);
const setNearRadius = (r: number) => { if (nearRadius.value === r) return; nearRadius.value = r; nearCount.value = {}; drawNear(); };
const radText = (r: number) => (r >= 1000 ? `${r / 1000}km` : `${r}m`);

// 인쇄 단추는 뺐다(2026-12-02 사용자 — 모든 지도)

onBeforeUnmount(() => { (rvEl.value?.ownerDocument.defaultView ?? window).removeEventListener('resize', onRvResize);
  measuring(false);
  offAll(); stopDraw(); clearDrawn();
  if (school.value) k.event.removeListener(map, 'idle', onIdle);
  schoolMarks.forEach((m) => m.setMap(null)); found?.setMap(null); rvDrop();
  clearNear(); k.event.removeListener(map, 'idle', onNearIdle);
  k.event.removeListener(map, 'idle', onSlopeIdle); k.event.removeListener(map, 'zoom_start', slopeHide); slopeOv?.setMap(null);
  k.event.removeListener(map, 'idle', onAgeIdle); k.event.removeListener(map, 'zoom_start', ageHide); ageOv?.setMap(null);
  mapNode.removeEventListener('pointerdown', trackXY, true); mapNode.removeEventListener('pointermove', trackXY, true);
  acad.dispose(); trade.dispose(); root.value?.parentElement?.classList.remove('kt-thematic');
});
</script>

<template>
  <div ref="root" class="kt kt-noprint" @click.stop @mousedown.stop @wheel.stop>
    <div v-if="props.fs" class="kt-g kt-fsg">
      <button type="button" :class="['kt-fs', props.fs === 'on' ? 'close' : 'open']" :title="props.fs === 'on' ? '전체화면 닫기' : '지도 전체화면으로 보기'" :aria-label="props.fs === 'on' ? '전체화면 닫기' : '지도 전체화면으로 보기'" @click="emit('fs')"><svg v-if="props.fs !== 'on'" viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg><svg v-else viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></svg><span>{{ props.fs === 'on' ? '닫기' : '전체' }}</span></button>
    </div>
    <!-- 바탕 묶음(옅은 회색, 여러 개 같이) — 로드뷰 · 위성 · 지적도 · 겹쳐 보기 -->
    <div class="kt-gs">   <!-- 단추 묶음만 — 좁은 지도에서 이 안만 굴러가게(창 · 범례는 밖이라 안 잘림) -->
    <div class="kt-g base">
      <button type="button" :class="{ on: tool === 'rv' }" @click="startTool('rv')"><svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="2.2" /><path d="M9 21l1.5-7L8 12l2-4h4l2 4-2.5 2L15 21" /></svg><span>로드뷰</span></button>
      <button type="button" :class="{ on: layers.sky }" @click="toggleLayer('sky')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.6 2.4 2.6 14.6 0 17M12 3.5c-2.6 2.4-2.6 14.6 0 17" /></svg><span>위성</span></button>
      <button type="button" :class="{ on: layers.district }" @click="toggleLayer('district')"><svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="17" height="17" rx="1.5" /><path d="M3.5 9.5h17M3.5 15h17M9.5 3.5v17M15 3.5v17" /></svg><span>지적도</span></button>
      <button ref="layerBtn" type="button" :class="{ on: layerOpen || layers.terrain || layers.traffic || layers.bicycle }" @click="openLayers"><svg viewBox="0 0 24 24"><path d="M12 3 2.5 8 12 13l9.5-5L12 3Z" /><path d="m2.5 12.5 9.5 5 9.5-5M2.5 17l9.5 5 9.5-5" /></svg><span>겹침</span></button>
    </div>
    <!-- 칠하기 묶음(흰색, 여러 개 같이) — 실거래(박스, 기본) · 노후 · 경사 · 학원 · 상권 -->
    <div class="kt-g pick">
      <button v-if="props.boxes" type="button" :class="{ on: dealOn }" :title="dealOn ? '빌라 실거래 박스 — 다시 누르면 숨김' : '빌라 실거래 박스 보기'" @click="showDeals"><svg viewBox="0 0 24 24"><rect x="3.5" y="5.5" width="17" height="10.5" rx="2" /><path d="M8.5 16 6.5 19M7.5 10.75h9" /></svg><span>실거래</span></button>
      <button type="button" :class="{ on: ageOn }" @click="toggleAge"><svg viewBox="0 0 24 24"><path d="M4 20.5V9l6-4.5V20.5M10 20.5V11h10v9.5M2.5 20.5h19" /><path d="M13 14h1.5M16.5 14H18M13 17h1.5M16.5 17H18M6.5 12h1M6.5 15h1" /></svg><span>노후</span></button>
      <button type="button" :class="{ on: slopeOn }" @click="toggleSlope"><svg viewBox="0 0 24 24"><path d="M2.5 19.5 21.5 6v13.5z" /><path d="M15 19.5v-3.5h3" /></svg><span>경사</span></button>
      <button type="button" :class="{ on: acadOn }" @click="toggleAcad"><svg viewBox="0 0 24 24"><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5zM20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z" /></svg><span>학원</span></button>
      <button type="button" :class="{ on: tradeOn }" @click="toggleTrade"><svg viewBox="0 0 24 24"><path d="M3.5 9.5 5 4.5h14l1.5 5" /><path d="M3.5 9.5a2.8 2.8 0 0 0 5.67 0 2.8 2.8 0 0 0 5.66 0 2.8 2.8 0 0 0 5.67 0" /><path d="M5 12.5v7h14v-7M10 19.5v-4h4v4" /></svg><span>상권</span></button>
    </div>
    <div class="kt-g">
      <button type="button" :class="{ on: tool === 'dist' }" @click="startTool('dist')"><svg viewBox="0 0 24 24"><rect x="2.5" y="8" width="19" height="8" rx="1.5" /><path d="M6.5 8v3M10.5 8v4M14.5 8v3M18.5 8v4" /></svg><span>거리재기</span></button>
      <button type="button" :class="{ on: tool === 'area' }" @click="startTool('area')"><svg viewBox="0 0 24 24"><path d="M4 4h16v16H4z" stroke-dasharray="3 2.5" /><path d="M4 20 20 4" /></svg><span>면적재기</span></button>
      <button type="button" :class="{ on: tool === 'radius' }" @click="startTool('radius')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" /><path d="M12 12h8.5" /><circle cx="12" cy="12" r="1.2" /></svg><span>반경표시</span></button>
    </div>
    <div class="kt-g">
      <button type="button" :class="{ on: searchOpen }" @click="searchOpen = !searchOpen; layerOpen = false; if (searchOpen) measureSearch()"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg><span>검색</span></button>
      <!-- 교육 단추는 뺌 — 주변이 있어서(2026-12-22 사용자, 모든 지도) -->
      <button v-if="hasNear()" type="button" :class="{ on: nearOn }" :data-tip="props.near ? '선정물건 둘레 생활시설' : '지도에 보이는 곳의 생활시설'" @click="toggleNear"><svg viewBox="0 0 24 24"><path d="M12 21s-6-5.3-6-10a6 6 0 0 1 12 0c0 4.7-6 10-6 10Z" /><circle cx="12" cy="11" r="2.2" /></svg><span>주변</span></button>
    </div>

    </div>
    <!-- 겹쳐 보기 목록(지형도 · 교통 · 자전거) + 그 아래 노후 · 경사 범례(2026-12-02 사용자 — 왼쪽에 두면 지도를 많이 가린다). 위성 단추 높이에서 시작, 목록이 닫혀 있으면 범례가 그 자리.
         겹쳐 보기는 하나만이라 범례도 늘 하나 -->
    <div v-if="layerOpen || slopeOn || ageOn || acadOn || tradeOn" ref="sideEl" class="kt-side" :style="sideMax ? { top: `${layerTop}px`, maxHeight: `${sideMax}px`, overflowY: 'auto' } : { top: `${layerTop}px` }" @click.stop>
      <div v-if="layerOpen" class="kt-pop kt-layers">
        <b>겹쳐 보기</b>
        <label><input type="checkbox" :checked="layers.terrain" @change="toggleLayer('terrain')" />지형도</label>
        <label><input type="checkbox" :checked="layers.traffic" @change="toggleLayer('traffic')" />교통정보</label>
        <label><input type="checkbox" :checked="layers.bicycle" @change="toggleLayer('bicycle')" />자전거길</label>
      </div>
      <div v-if="ageOn" class="kt-slope">
        <b>노후도<button type="button" class="kt-x" aria-label="노후도 끄기" @click="toggleAge">✕</button></b>
        <span v-for="[lo, hi, col, nm] in AGE_CLS" :key="nm" class="r"><i :style="{ background: col }" />{{ nm }}<em>{{ hi > 100 ? `${NOW_Y - lo}년 이전` : lo ? `${NOW_Y - hi}~${NOW_Y - lo}년` : `${NOW_Y - hi}년 이후` }}</em></span>
        <span class="r"><i :style="{ background: AGE_NONE }" />사용승인일 없음<em /></span>
        <small>{{ ageNote || '필지 위 건물 사용승인일 기준' }}</small>
      </div>
      <div v-if="acadOn" class="kt-slope">
        <b>학원가<button type="button" class="kt-x" aria-label="학원가 끄기" @click="toggleAcad">✕</button></b>
        <span v-for="[, , col, nm] in ACAD_CLS" :key="nm" class="r"><i :style="{ background: col }" />{{ nm }}<em /></span>
        <small>{{ acadNote || '가까이 모인 학원 5곳 이상 · 이름표는 학원 수(동 1위)' }}</small>
      </div>
      <div v-if="tradeOn" class="kt-slope">
        <b>상권<button type="button" class="kt-x" aria-label="상권 끄기" @click="toggleTrade">✕</button></b>
        <span v-for="[, , col, nm] in TRADE_CLS" :key="nm" class="r"><i :style="{ background: col }" />{{ nm }}<em /></span>
        <small>{{ tradeNote || '상가 수(소상공인시장진흥공단) · 인천은 상가 모인 곳 · 서울 · 경기는 주요상권' }}</small>
      </div>
      <div v-if="slopeOn" class="kt-slope">
        <b>경사도<button type="button" class="kt-x" aria-label="경사도 끄기" @click="toggleSlope">✕</button></b>
        <span v-for="[lo, hi, col, nm] in SLOPE_CLS" :key="nm" class="r"><i :style="{ background: col }" />{{ nm }}<em>{{ hi > 100 ? `${lo}% 이상` : `${lo}~${hi - 1}%` }}</em></span>
        <small>{{ slopeNote || '화살표 = 내려가는 쪽 · 칸 약 120m' }}</small>
      </div>
    </div>
    <!-- 주변 — 종류 켜고 끄기 · 500m 안 개수 -->
    <div v-if="nearOpen" class="kt-pop kt-nearpop">
      <b>{{ props.near ? `주변 ${radText(nearRadius)}` : '지도에 보이는 곳' }} <button type="button" class="kt-x" aria-label="닫기" @click="nearOpen = false">✕</button></b>
      <span v-if="props.near" class="kt-nr" role="radiogroup" aria-label="찾는 거리"><button v-for="r in NEAR_RADII" :key="r" type="button" role="radio" :aria-checked="nearRadius === r" :class="{ on: nearRadius === r }" @click="setNearRadius(r)">{{ radText(r) }}</button></span>
      <div v-for="[g, gl] in NEAR_GROUPS" :key="g" class="kt-ng">
        <label class="kt-ngh"><input type="checkbox" :checked="groupState(g) === 'on'" :indeterminate.prop="groupState(g) === 'some'" @change="toggleNearGroup(g)" />{{ gl }}<em>{{ groupCount(g) }}</em></label>
        <label v-for="n in kindsOf(g)" :key="n.key" class="kt-ngi"><input type="checkbox" :checked="nearShow[n.key]" @change="toggleNearKind(n.key)" /><i :style="{ background: n.color }" />{{ n.ic }} {{ n.label }}<em>{{ nearCount[n.key] ?? '…' }}</em></label>
      </div>
    </div>
    <!-- 검색 -->
    <div v-if="searchOpen" class="kt-pop kt-search" :style="searchPos">
      <form @submit.prevent="runSearch"><input v-model="q" type="search" placeholder="장소 · 주소 검색" autofocus /><button type="submit">찾기</button></form>
      <p v-if="searchMsg" class="kt-msg">{{ searchMsg }}</p>
      <button v-for="r in results" :key="`${r.x},${r.y},${r.name}`" type="button" class="kt-res" @click="goPlace(r)"><b>{{ r.name }}</b><small>{{ r.addr }}</small></button>
    </div>
  </div>

  <!-- 재기 안내 -->
  <div v-if="hint" ref="hintEl" class="kt-hint kt-noprint" :style="hintTop ? { top: `${hintTop}px` } : undefined" @click.stop>
    {{ hint }}
    <button v-if="tool === 'dist' || tool === 'area'" type="button" @click="finish">끝내기</button>
    <button type="button" @click="startTool(tool)">취소</button>
  </div>
  <!-- 로드뷰 -->
  <div v-show="rvShown" class="kt-rv" :style="rvPos" @click.stop @mousedown.stop @wheel.stop>
    <div ref="rvEl" :class="['kt-rv-in', { wait: rvWait }]" />
    <p v-if="rvMsg" class="kt-rv-msg">{{ rvMsg }}</p>
    <button type="button" class="kt-rv-x" aria-label="로드뷰 닫기" @click="rvEnd">✕</button>
  </div>
</template>

<style scoped>
.kt { position: absolute; right: 10px; top: 10px; z-index: 600; display: flex; flex-direction: column; gap: 6px; }
.kt-gs { display: contents; }
.kt-g { display: flex; flex-direction: column; background: #fff; border: 1px solid #d7deea; border-radius: 9px; box-shadow: 0 1px 4px rgba(17, 24, 39, .14); overflow: hidden; }
.kt-g button { width: 48px; height: 36px; border: 0; border-top: 1px solid #edf0f6; background: #fff; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; padding: 0; cursor: pointer; color: #374151; font-family: inherit; }
.kt-g button:first-child { border-top: 0; }
.kt button:active, .kt-side button:active, .kt-pop button:active, .kt-rv button:active, .kt-hint button:active { transform: none; }   /* 웹 전체 button:active 1px 내림이 지도 단추를 딸깍 움직였다(2026-12-22 사용자) */
.kt-g button:hover { background: #f4f7ff; }
.kt-g button.on { background: #eaf0ff; color: #2b6df3; }
/* 전체 · 닫기 — 눈에 먼저 들어오게 옅은 색(2026-12-03 사용자). 전체는 파랑, 닫기는 빨강 */
.kt-g.kt-fsg { border-color: #bcd0fb; }
.kt-g button.kt-fs.open { background: #eaf1ff; color: #2b6df3; }
.kt-g button.kt-fs.open:hover { background: #dbe7ff; }
.kt-g.kt-fsg:has(.close) { border-color: #f5c2c2; }
.kt-g button.kt-fs.close { background: #fdecec; color: #e03131; }
.kt-g button.kt-fs.close:hover { background: #fbdcdc; }
.kt-g.base { background: #f1f4f9; border-color: #cdd6e4; }   /* 바탕 묶음 — 옅은 회색 상자(2026-12-02 시안) */
.kt-g.base button { background: #f1f4f9; border-top-color: #e2e8f1; }
.kt-g.base button:hover { background: #e8edf6; }
.kt-g.base button.on { background: #e3ebfb; color: #2b6df3; }
.kt-g.pick button.on { background: #2b6df3; color: #fff; }   /* 칠하기 묶음 — 고른 칸만 파란 바탕 */
.kt-g svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.kt-g span { font-size: 9.5px; font-weight: 700; line-height: 1; letter-spacing: -0.3px; }
.kt-side { position: absolute; right: 56px; width: 170px; display: flex; flex-direction: column; gap: 8px; }   /* 겹쳐 보기 목록 · 범례 세로 묶음 — 위는 겹침 단추 높이(layerTop) */
.kt-side > .kt-layers { position: static; width: auto; }
.kt-slope { box-sizing: border-box; width: 100%; display: grid; gap: 3px; padding: 8px 10px; background: #fff; border: 1px solid #d7deea; border-radius: 10px; box-shadow: 0 1px 4px rgba(17, 24, 39, .14); font-size: 12px; color: #111827; }   /* 경사도 범례 — 도구 막대 왼쪽 아래 */
.kt-slope b { display: flex; justify-content: space-between; align-items: center; font-size: 13px; font-weight: 800; margin-bottom: 2px; }
.kt-slope .r { display: grid; grid-template-columns: 12px 1fr auto; align-items: center; gap: 6px; }
.kt-slope .r i { width: 12px; height: 12px; border-radius: 3px; opacity: .8; }
.kt-slope .r em { font-style: normal; color: #6b7280; font-variant-numeric: tabular-nums; }
.kt-slope small { margin-top: 3px; font-size: 12px; color: #6b7280; line-height: 1.4; }
.kt-pop { position: absolute; right: 56px; top: 0; width: 260px; background: #fff; border: 1px solid #d7deea; border-radius: 10px; box-shadow: 0 1px 4px rgba(17, 24, 39, .14);   /* 도구 막대와 같은 옅은 그림자 — 짙은 그림자가 아래 경사도 상자에 닿아 층이 진 것처럼 보였다(2026-12-02) */ padding: 10px 12px; display: grid; gap: 6px; font-size: 13px; }
.kt-layers b { font-size: 12.5px; }
.kt-layers label { display: flex; align-items: center; gap: 6px; cursor: pointer; }
.kt-search { top: 214px; max-height: 300px; overflow: auto; }
.kt-search form { display: flex; gap: 6px; }
.kt-search input { flex: 1; min-width: 0; height: 32px; border: 1px solid #d5dbe6; border-radius: 7px; padding: 0 10px; font-family: inherit; font-size: 13px; }
.kt-search form button { height: 32px; padding: 0 12px; border: 0; border-radius: 7px; background: #1f3a72; color: #fff; font-family: inherit; font-weight: 700; cursor: pointer; }
.kt-msg { margin: 0; color: #6b7280; font-size: 12px; }
.kt-res { text-align: left; border: 0; border-top: 1px solid #f1f3f7; background: none; padding: 7px 2px; cursor: pointer; display: grid; gap: 2px; font-family: inherit; }
.kt-res b { font-size: 13px; color: #111827; }
.kt-res small { font-size: 11.5px; color: #6b7280; }
.kt-res:hover b { color: #2b6df3; }
.kt-hint { position: absolute; left: 50%; top: 10px; transform: translateX(-50%); z-index: 600; display: flex; align-items: center; gap: 8px; background: rgba(17, 24, 39, .82); color: #fff; border-radius: 999px; padding: 6px 8px 6px 14px; font-size: 12.5px; white-space: nowrap; }
.kt-hint button { height: 24px; padding: 0 10px; border: 0; border-radius: 999px; background: #fff; color: #111827; font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
.kt-rv { position: absolute; right: 70px; top: 10px; bottom: 10px; aspect-ratio: 1 / 1; max-width: calc(100% - 90px); z-index: 650; background: #111; border: 2px solid #2b6df3; border-radius: 8px; overflow: hidden; box-shadow: 0 4px 16px rgba(15, 23, 42, .35); }   /* 오른쪽 정사각형(2026-12-02 사용자 — 가로로 길게 나와 많이 일그러졌다). 도구 막대 왼쪽, 위아래 10px 띄우고 높이 = 폭 */
.kt-rv-in { position: absolute; inset: 0; }
.kt-rv-in.wait { opacity: 0; }   /* 사진 준비 전엔 어두운 바탕만 */
:global(.kt-rvout) { z-index: 30 !important; }
.kt-rv-msg { position: absolute; inset: 0; margin: 0; display: grid; place-items: center; color: #fff; font-size: 13px; background: rgba(17, 24, 39, .7); }
.kt-rv-x { position: absolute; right: 8px; top: 8px; z-index: 2; width: 30px; height: 30px; border: 0; border-radius: 8px; background: rgba(255, 255, 255, .92); font-size: 14px; cursor: pointer; }
/* 지도 위 표식(카카오가 지도 안에 그린다 — :deep 없이 전역 이름이라 kt- 로 묶는다) */
:global(.kt-measuring .cmp-bub), :global(.kt-measuring .cmp-bub *), :global(.kt-measuring .cmp-near), :global(.kt-measuring .cmp-near *), :global(.kt-measuring .kt-dot), :global(.kt-measuring .kt-lbl), :global(.kt-measuring .pa-pin), :global(.kt-measuring .pa-pin *), :global(.kt-measuring .trip-marker), :global(.kt-measuring .trade-map-marker-wrap), :global(.kt-measuring .mv-cards), :global(.kt-measuring .mv-cards *), :global(.kt-measuring .mv-pin), :global(.kt-measuring .mv-pin *), :global(.kt-measuring .tm-wrap), :global(.kt-measuring .tm-wrap *) { pointer-events: none !important; }   /* 빌라 박스 · 핀 · 상자 판도 — 그 위를 눌러도 점이 찍히게(2026-12-02 사용자 '면적재기 안 됨') */
:global(.kt-lbl) { background: #fff; border: 1px solid #e03e3e; border-radius: 6px; padding: 3px 8px; font-size: 12px; color: #111827; white-space: nowrap; box-shadow: 0 1px 4px rgba(17, 24, 39, .2); }
:global(.kt-lbl.live) { border-color: #9ca3af; color: #4b5563; }
:global(.kt-lbl.end) { border-width: 2px; font-size: 12.5px; display: inline-flex; align-items: center; gap: 6px; }
:global(.kt-lbl .kt-lbl-x) { flex: none; width: 16px; height: 16px; min-height: 0; padding: 0; display: grid; place-items: center; border: 0; border-radius: 4px; background: none; box-shadow: none; font-size: 10px; line-height: 1; color: #6b7280; cursor: pointer; pointer-events: auto; }   /* 범례 닫기와 같은 회색 ✕(16px) */
:global(.kt-lbl .kt-lbl-x:hover) { background: #f3f4f6; color: #111827; }
:global(.kt-dot) { display: block; width: 9px; height: 9px; border-radius: 50%; background: #fff; border: 2px solid #e03e3e; }
:global(.kt-thematic .tm-wrap), :global(.kt-thematic .tm-opts) { display: none !important; }   /* 박스를 숨기면 박스 숫자 · 연도 상자(TmBoxOpts)도 같이(2026-12-02 사용자) */
:global(.kt-found) { background: #e03e3e; color: #fff; border-radius: 8px; padding: 5px 10px; font-size: 12.5px; white-space: nowrap; box-shadow: 0 2px 8px rgba(17, 24, 39, .3); }
:global(.kt-pi) { position: relative; min-width: 200px; max-width: 260px; padding: 10px 12px; background: #fff; border: 1.5px solid var(--c, #2b6df3); border-radius: 8px; box-shadow: 0 4px 14px rgba(17, 24, 39, .2); color: #111827; font-size: 12.5px; line-height: 1.45; white-space: normal; }
:global(.kt-pi-h) { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
:global(.kt-pi-h b) { font-size: 14px; font-weight: 700; }
:global(.kt-pi-x) { flex: none; width: 20px; height: 20px; min-height: 0; padding: 0; border: 0; border-radius: 4px; background: none; color: #6b7280; font-size: 12px; cursor: pointer; }
:global(.kt-pi-c) { margin: 2px 0 6px; color: #6b7280; font-size: 12px; }
:global(.kt-pi-r) { display: flex; gap: 8px; margin-top: 3px; }
:global(.kt-pi-r span) { flex: none; width: 28px; color: #6b7280; }
:global(.kt-pi-r a) { color: #2b6df3; font-weight: 700; text-decoration: none; }
:global(.kt-pi-r i) { font-style: normal; }
:global(.kt-pi-r em) { font-style: normal; color: #9ca3af; }
:global(.kt-pi-k) { display: inline-block; margin-top: 8px; color: #2b6df3; font-size: 12px; text-decoration: none; }
:global(.kt-near) { cursor: pointer; }
:global(.kt-near) { background: #fff; border: 1.5px solid var(--c); color: var(--c); border-radius: 6px; padding: 2px 7px; font-size: 11.5px; font-weight: 700; white-space: nowrap; box-shadow: 0 1px 4px rgba(17, 24, 39, .15); }
.kt-nearpop { display: grid; gap: 6px; min-width: 170px; }
.kt-nearpop b { display: flex; align-items: center; justify-content: space-between; font-size: 13px; }
.kt-nearpop .kt-x, .kt-slope .kt-x { flex: none; width: 16px; height: 16px; min-height: 0; padding: 0; display: grid; place-items: center; border: 0; border-radius: 4px; background: none; box-shadow: none; font-size: 10px; line-height: 1; color: #6b7280; cursor: pointer; }   /* 닫기 — 노후 · 경사 · 학원 · 상권 범례 · 주변 상자 모두 같은 회색 ✕, 30% 작게(2026-12-05 사용자 '우리 쓰는 걸로' · '일괄') */
.kt-nr { display: flex; gap: 2px; padding: 2px; border-radius: 7px; background: #f1f4f9; }
.kt-nr button { flex: 1; height: 24px; border: 0; border-radius: 5px; background: none; font: inherit; font-size: 12px; color: #6b7280; cursor: pointer; }
.kt-nr button.on { background: #fff; color: #2b6df3; font-weight: 700; box-shadow: inset 0 0 0 1px #2b6df3; }
.kt-ng { display: grid; gap: 4px; padding-top: 6px; border-top: 1px solid #edf0f6; }
.kt-ngh { font-weight: 800 !important; color: #111827 !important; }
.kt-ngi { padding-left: 18px; }
.kt-nearpop label { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: #374151; cursor: pointer; }
.kt-nearpop label i { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.kt-nearpop label em { margin-left: auto; font-style: normal; font-weight: 700; color: #111827; }
:global(.kt-school) { background: #fff; border: 1px solid #7c3aed; color: #5b21b6; border-radius: 6px; padding: 2px 7px; font-size: 11.5px; font-weight: 700; white-space: nowrap; }
</style>
