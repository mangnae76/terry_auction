// 도면 크게 보기 — 방위표(2026-12-20 사용자 '그 방법으로 웹 앱에 넣어'). 앱(사진 크게 보기)과 웹(사진 전체 화면)이 같이 쓴다.
//  · 지도와 모양이 맞는 도면 — 원본 그대로, 왼쪽 위에 방위표만.
//  · 아리송한 도면 — 실제 지도(카카오 위성 · 지도) 위에 도면을 1:1(비율 그대로)로 겹쳐 사용자가 밀고 돌려 맞춘다. 저장하지 않는다.
//    처음엔 건물 선만 그렸는데, 위아래가 똑같이 파인 도면은 헷갈려 실제 지붕이 보이게 바꿨다(2026-12-20 사용자). 카카오가 안 열리면 건물 선 그림 그대로.
//  · 현장모드(앱만) — 휴대폰 방향 감지로 도면과 방위표가 실제 방향대로 돈다.
// 거실 향은 적지 않는다 — 도면에서 거실이 어느 쪽인지 자동으로 알 수 없다. 겹침 % 도 적지 않는다.
import { fetchFootprints, judgePlans, pickBuildings, placePlan, planMasks, type Footprint, type Gray, type PlanPlace } from './planCompass';
import { loadKakaoMaps } from './mapView';

const RAD = Math.PI / 180; const DECL = -8.7;   // 우리나라 자북 → 진북
const N8 = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
const dirOf = (d: number) => N8[Math.round((((d % 360) + 360) % 360) / 45) % 8];
const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export type PlanView = { st: 'ok' | 'q'; ang: number; imgW: number; imgH: number; place: PlanPlace & { w: number; h: number }; me: Footprint; near: Footprint[]; r: number; at: { lat: number; lng: number } };
export type PlanAsk = { srcs: string[]; index: number; unit: string; bldName: string; kind?: string; pos: () => Promise<{ lat: number; lng: number } | null> };

/** 주소에서 지번 · 도로 번호 뒤(건물 이름 · 동 · 호)만 — 법정동 '괴안동'을 건물 동으로 읽지 않게 */
export const unitPartOf = (address: string): string => { const a = String(address ?? '').replace(/\([^)]*\)/g, ' ').replace(/,/g, ' '); const m = /(?:동|리|가|로|길)\s*(?:산\s*)?\d+(?:-\d+)?(?:번지)?(?=\s|$)(.*)$/.exec(a); return m ? m[1].trim() : ''; };

/* ---------- 자료 ---------- */
type Read = { w: number; h: number; m: Gray[] };
const READ = new Map<string, Promise<Read>>();
const readPlan = (src: string): Promise<Read> => {
  const had = READ.get(src); if (had) return had;
  const p = (async () => {
    const bm = await createImageBitmap(await (await fetch(src)).blob()); const k = Math.min(1, 1600 / Math.max(bm.width, bm.height));
    const c = document.createElement('canvas'); c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k); const g = c.getContext('2d', { willReadFrequently: true })!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bm, 0, 0, c.width, c.height);
    return { w: bm.width, h: bm.height, m: planMasks(g.getImageData(0, 0, c.width, c.height)) };
  })();
  READ.set(src, p); p.catch(() => READ.delete(src)); if (READ.size > 24) READ.delete(READ.keys().next().value as string); return p;
};
const rest = () => new Promise<void>((ok) => { setTimeout(ok, 0); });
/** 연 도면 한 장의 방위 — 물건의 도면을 다 보고 가장 또렷한 한 장을 정한다(시험과 같은 방법). 못 찾으면 null */
export const loadPlanView = async (a0: PlanAsk): Promise<PlanView | null> => {
  const me0 = a0.srcs[a0.index]; if (!me0 || /#map$/.test(me0)) return null; const srcs = a0.srcs.filter((s) => !/#map$/.test(s)); const a = { ...a0, srcs, index: srcs.indexOf(me0) };   // 위치도와 섞인 장은 겹치지 않는다
  const [pos, me] = await Promise.all([a.pos(), readPlan(a.srcs[a.index])]); if (!pos || !me.m.length) return null;
  const all = await fetchFootprints(pos.lat, pos.lng, /아파트/.test(a.kind ?? '')); const blds = pickBuildings(all, a.unit, a.bldName); if (!blds.length) return null;
  const lists = await Promise.all(a.srcs.map((s, i) => (i === a.index ? me.m : readPlan(s).then((r) => r.m).catch(() => [] as Gray[]))));
  let f = await judgePlans(lists, blds, rest); if (!f) return null;
  if (f.plan !== a.index) { const o = await judgePlans([me.m], blds, rest); if (f.st !== 'ok' || !o || o.st !== 'ok' || Math.abs(((o.ang - f.ang + 540) % 360) - 180) > 12) return null; f = o; }   // 다른 장은 그 장도 확실하고 방향이 같을 때만
  const b = blds[f.bi]; const place = placePlan(f.mask, b.P, f.ang, me.w, me.h); const [cx, cy] = place.cx; const mv = (P: Footprint['P']) => P.map(([x, y]) => [x - cx, y - cy] as [number, number]);
  return { st: f.st, ang: f.ang, imgW: me.w, imgH: me.h, place, me: { ...b, P: mv(b.P) }, near: all.filter((x) => x !== b).map((x) => ({ ...x, P: mv(x.P) })).filter((x) => Math.min(...x.P.map((p) => Math.abs(p[0]))) < 70 && Math.min(...x.P.map((p) => Math.abs(p[1]))) < 70), r: Math.max(...mv(b.P).map((p) => Math.hypot(p[0], p[1]))), at: { lat: pos.lat - cy / 110950, lng: pos.lng + cx / (111320 * Math.cos(pos.lat * RAD)) } };
};

/* ---------- 그림 ---------- */
export const compassSvg = (deg: number): string => `<svg viewBox="-50 -50 100 100" aria-hidden="true"><circle r="48" fill="#fff" stroke="#1b2430" stroke-width="2"/><g transform="rotate(${deg})"><path d="M0-26 8 0H-8Z" fill="#e0342b"/><path d="M0 26 8 0H-8Z" fill="#9aa5b3"/>${([['북', 0, -35], ['동', 36, 0], ['남', 0, 36], ['서', -36, 0]] as const).map(([s, x, y]) => `<text transform="translate(${x} ${y}) rotate(${-deg})" text-anchor="middle" dominant-baseline="central" font-size="14" font-weight="700" fill="${s === '북' ? '#e0342b' : '#1b2430'}">${s}</text>`).join('')}</g></svg>`;
const pathOf = (P: Footprint['P']) => `M${P.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`;
const mapSvg = (v: PlanView, src: string, real: boolean): string => {
  const R = v.r * 1.12; const p = v.place; const [cx, cy, cw, ch] = p.crop;
  const name = (b: Footprint) => `${b.nm} ${b.dc}`.trim();
  return `<svg class="pcv-map" viewBox="${-R} ${-R} ${2 * R} ${2 * R}">${real ? '' : `${v.near.map((b) => `<path d="${pathOf(b.P)}" fill="#f3f5f8" stroke="#cfd6de" stroke-width=".2"/>`).join('')}${v.near.filter(name).map((b) => { const xs = b.P.map((q) => q[0]); const ys = b.P.map((q) => q[1]); return `<text x="${((Math.max(...xs) + Math.min(...xs)) / 2).toFixed(1)}" y="${((Math.max(...ys) + Math.min(...ys)) / 2).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="${R / 16}" font-weight="600" fill="#9aa5b3">${esc(name(b))}</text>`; }).join('')}<path d="${pathOf(v.me.P)}" fill="#fff3c9"/>`}<g class="pcv-pl" style="${real ? 'opacity:.68' : 'mix-blend-mode:multiply'}"><svg x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" viewBox="${cx} ${cy} ${cw} ${ch}"><image href="${esc(src)}" width="${v.imgW}" height="${v.imgH}"/></svg></g><path d="${pathOf(v.me.P)}" fill="none" stroke="#2b6df3" stroke-width="${R / 55}" stroke-linejoin="round" opacity=".85"/></svg>`;
};
const CSS = `.pcv{position:absolute;inset:0;display:flex;flex-direction:column;background:#000;color:#fff;font-size:16px;line-height:1.4;user-select:none;-webkit-user-select:none}
.pcv [hidden]{display:none!important}
.pcv-top{flex:none;min-height:54px;display:flex;align-items:center;gap:10px;padding:env(safe-area-inset-top) 12px 0 16px}.pcv-top b{flex:1;min-width:0;font-size:16px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pcv button{font-family:inherit;cursor:pointer}.pcv-sw{flex:none;height:34px;padding:0 12px;border-radius:8px;border:1px solid #4a5563;background:transparent;color:#fff;font-size:14px;font-weight:600}
.pcv-x{flex:none;width:36px;height:36px;padding:0;border:0;border-radius:50%;background:rgba(255,255,255,.16);color:#fff;display:flex;align-items:center;justify-content:center}.pcv-x svg{width:18px;height:18px;display:block}
.pcv-view{flex:1;min-height:0;position:relative;overflow:hidden;background:#fff;touch-action:none}.pcv-hold{position:absolute;inset:0}.pcv-hold.ed{cursor:grab}.pcv-hold.ed:active{cursor:grabbing}
.pcv-img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;will-change:transform;-webkit-touch-callout:none;-webkit-user-drag:none}
.pcv-map{position:absolute;inset:0;width:100%;height:100%;overflow:visible;will-change:transform}.pcv-map text{paint-order:stroke;stroke:#fff;stroke-width:.6px}
.pcv-km{position:absolute;left:50%;top:50%;pointer-events:none;will-change:transform}.pcv-km img{max-width:none!important;max-height:none!important}.pcv-cr{position:absolute;left:12px;bottom:8px;z-index:2;font-size:12px;color:#fff;text-shadow:0 0 3px #000;pointer-events:none}
.pcv-ty{position:absolute;right:12px;top:12px;z-index:3;display:flex;background:#fff;border-radius:8px;box-shadow:0 1px 5px rgba(0,0,0,.3);overflow:hidden;pointer-events:auto}.pcv-ty button{width:52px;height:36px;padding:0;border:0;background:#fff;color:#4a5563;font-size:14px;font-weight:600}.pcv-ty button.on{background:#e8f0ff;color:#2b6df3}
.pcv-cp{position:absolute;left:12px;top:12px;width:78px;height:78px;pointer-events:none;z-index:2}.pcv-cp svg{display:block;width:100%;height:100%}
.pcv-ah{position:absolute;top:8px;left:50%;transform:translateX(-50%);z-index:2;background:#fff;color:#1b2430;padding:3px 8px;border-radius:6px;font-size:13px;font-weight:700;text-align:center;line-height:1.1;pointer-events:none}.pcv-ah svg{display:block;margin:0 auto 2px}
.pcv-ft{flex:none;background:#10151c;padding:12px 16px calc(16px + env(safe-area-inset-bottom))}.pcv-t{font-size:20px;font-weight:700;min-height:28px}.pcv-m{font-size:14px;color:#c3ccd6;min-height:20px}
.pcv-rw{display:flex;gap:8px;margin-top:10px}.pcv-rw button,.pcv-fd{height:44px;flex:1;border-radius:8px;border:1px solid #4a5563;background:transparent;color:#fff;font-size:16px;font-weight:600}.pcv-fd{display:block;width:100%;height:48px;margin-top:10px}.pcv-fd.on{background:#2b6df3;border-color:#2b6df3}
.pcv.pc{background:none;pointer-events:none}.pcv.pc .pcv-view{background:none}.pcv.pc.map{pointer-events:auto}.pcv.pc.map .pcv-view{background:#fff;border-radius:8px 8px 0 0}
.pcv.pc .pcv-ft{display:none}.pcv.pc.q .pcv-ft{display:flex;align-items:center;gap:14px;padding:10px 16px;border-radius:0 0 8px 8px;pointer-events:auto}.pcv.pc .pcv-t{font-size:16px;min-height:0;flex:none}.pcv.pc .pcv-m{flex:1;min-width:0;min-height:0;font-size:14px}.pcv.pc .pcv-rw{margin:0}.pcv.pc .pcv-rw button{flex:none;height:36px;padding:0 14px;font-size:14px}.pcv.pc .pcv-ok{min-width:86px}.pcv.pc .pcv-sw{height:36px;min-width:86px}`;

const heading = (a0: number, b0: number, g0: number): number => { const a = a0 * RAD; const b = b0 * RAD; const g = g0 * RAD;   // 휴대폰 윗변 + 뒷면이 향한 쪽 — 눕혀도 세워도 앞을 본다
  const e = -Math.sin(a) * Math.cos(b) - (Math.cos(a) * Math.sin(g) + Math.sin(a) * Math.sin(b) * Math.cos(g)); const n = Math.cos(a) * Math.cos(b) - (Math.sin(a) * Math.sin(g) - Math.cos(a) * Math.sin(b) * Math.cos(g)); return Math.atan2(e, n) / RAD; };

export type PlanViewerOpt = { src: string; title?: string; pc?: boolean; field?: boolean; onClose?: () => void; load: () => Promise<PlanView | null>; onState?: (st: 'ok' | 'q' | 'none') => void };
/** 도면 한 장을 el 안에 — pc 면 웹 사진 전체 화면 위에 덧씌우는 꼴(확실한 도면은 방위표만, 원본 사진은 밑에 그대로) */
export const mountPlanViewer = (el: HTMLElement, o: PlanViewerOpt): { destroy: () => void } => {
  if (!document.getElementById('pcv-css')) { const s = document.createElement('style'); s.id = 'pcv-css'; s.textContent = CSS; document.head.appendChild(s); }
  const mouse = o.pc || window.matchMedia('(pointer: fine)').matches;
  const root = document.createElement('div'); root.className = `pcv${o.pc ? ' pc' : ''}`;
  const SW = '<button type="button" class="pcv-sw" hidden>도면보기</button>';
  root.innerHTML = `${o.pc ? '' : `<div class="pcv-top"><b>${esc(o.title ?? '')}</b>${SW}<button type="button" class="pcv-x" aria-label="닫기"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>`}
    <div class="pcv-view"><div class="pcv-km" hidden></div><div class="pcv-hold"></div><div class="pcv-ty" hidden><button type="button" data-ty="SKYVIEW" class="on">위성</button><button type="button" data-ty="ROADMAP">지도</button></div><div class="pcv-cr" hidden>© kakao</div><div class="pcv-cp" hidden></div><div class="pcv-ah" hidden><svg width="18" height="12" viewBox="0 0 18 12" aria-hidden="true"><path d="M9 0 18 12H0Z" fill="#2b6df3"/></svg>내 앞</div></div>
    <div class="pcv-ft"><div class="pcv-t"></div><div class="pcv-m"></div><div class="pcv-rw" hidden>${o.pc ? SW : ''}<button type="button" class="pcv-90">90° 돌리기</button><button type="button" class="pcv-rs">처음으로</button><button type="button" class="pcv-ok">맞춤</button></div>${o.pc ? '' : '<button type="button" class="pcv-fd" hidden>현장모드</button>'}</div>`;
  el.appendChild(root);
  const $ = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s)!; const H = $('.pcv-hold');
  let v: PlanView | null = null; let st: 'wait' | 'ok' | 'q' | 'none' = 'wait'; let asMap = false; let done = false; let dead = false; let T = { x: 0, y: 0, s: 1, r: 0 };
  let on = false; let got = false; let X = 0; let Y = 1; let raf = 0; let acc: number | null = null; let timer = 0; let first = true; let LH = 0; let lastTap = 0;
  // 실제 지도 — 카카오 가장 가까운 단계를 도면 축척에 맞춰 키워 깐다(1m = 지금 화면의 몇 px 인지로). 돌리기(현장모드)는 지도째 돈다
  let km: { k: any; map: any; m: number } | null = null; let ty = 'SKYVIEW';   // eslint-disable-line @typescript-eslint/no-explicit-any
  const kmFit = (h: number) => {
    const b = $('.pcv-km'); const show = !!km && asMap && !!v; b.hidden = !show; $('.pcv-ty').hidden = !show; $('.pcv-cr').hidden = !show; if (!km || !show || !v) return;
    const w = H.clientWidth; const z = Math.min(w, H.clientHeight) / (2 * v.r * 1.12) / km.m; const side = Math.ceil(Math.hypot(w, H.clientHeight) / z) + 8;
    if (b.clientWidth !== side) { b.style.width = `${side}px`; b.style.height = `${side}px`; km.map.relayout(); km.map.setCenter(new km.k.LatLng(v.at.lat, v.at.lng)); }
    b.style.transform = `translate(-50%,-50%) rotate(${-h}deg) scale(${z})`;
  };
  const kmOpen = async () => {
    const k = await loadKakaoMaps().catch(() => null); if (!k || dead || !v) return; const b = $('.pcv-km'); b.hidden = false; b.style.width = '200px'; b.style.height = '200px';
    try { const c = new k.LatLng(v.at.lat, v.at.lng); const map = new k.Map(b, { center: c, level: 1, draggable: false, scrollwheel: false, disableDoubleClick: true, keyboardShortcuts: false }); map.setMapTypeId(k.MapTypeId[ty]);
      const pj = map.getProjection(); const p0 = pj.containerPointFromCoords(c); const p1 = pj.containerPointFromCoords(new k.LatLng(v.at.lat, v.at.lng + 100 / (111320 * Math.cos(v.at.lat * RAD)))); const m = Math.hypot(p1.x - p0.x, p1.y - p0.y) / 100;
      if (!(m > 0)) { b.hidden = true; return; } km = { k, map, m }; draw(); redo(); } catch { b.hidden = true; }
  };
  const draw = () => { root.classList.toggle('q', st === 'q'); root.classList.toggle('map', asMap); H.classList.toggle('ed', asMap && !done); H.innerHTML = asMap && v ? mapSvg(v, o.src, !!km) : o.pc ? '' : `<img class="pcv-img" src="${esc(o.src)}" alt="도면" draggable="false">`; };
  const place = (h: number) => {
    kmFit(on ? h : 0);
    const cp = $('.pcv-cp'); const known = st === 'ok' || (st === 'q' && (asMap || done)); cp.hidden = !known; const a = v ? v.ang + (st === 'q' ? T.r : 0) : 0;
    if (asMap && v) { $('.pcv-map').style.transform = `rotate(${-h}deg)`; root.querySelectorAll('.pcv-map text').forEach((e) => e.setAttribute('transform', `rotate(${h} ${e.getAttribute('x')} ${e.getAttribute('y')})`)); const qx = v.place.x + v.place.w / 2; const qy = v.place.y + v.place.h / 2; const g = v.ang * RAD;   // 돌릴 때는 도면 한가운데를 축으로 — 건물 가운데로 돌리면 반대쪽으로 튄다
      $('.pcv-pl').setAttribute('transform', `translate(${T.x + qx * Math.cos(g) - qy * Math.sin(g)} ${T.y + qx * Math.sin(g) + qy * Math.cos(g)}) rotate(${a}) scale(${T.s}) translate(${-qx} ${-qy})`); cp.innerHTML = compassSvg(-h); return; }
    const im = root.querySelector<HTMLElement>('.pcv-img'); if (im) im.style.transform = `translate(${Z.x}px,${Z.y}px) rotate(${on && known ? a - h : 0}deg) scale(${Z.s * (on && known ? 0.84 : 1)})`;
    if (known) cp.innerHTML = compassSvg(on ? -h : -a);
    if (o.pc && v) { const w = H.clientWidth; const k = Math.min(w / v.imgW, H.clientHeight / v.imgH); const left = (w - v.imgW * k) / 2; const top = (H.clientHeight - v.imgH * k) / 2; cp.style.left = `${Math.max(4, left >= 94 ? left - 90 : left + 8)}px`; cp.style.top = `${Math.max(4, top + (left >= 94 ? 0 : 8))}px`; }   // 넓은 화면은 그림 왼쪽 바깥 위 — 도면을 가리지 않게
  };
  let Z = { x: 0, y: 0, s: 1 };   // 원본 보기 — 확대 · 이동
  const text = () => {
    const t = $('.pcv-t'); const m = $('.pcv-m'); $('.pcv-rw').hidden = st !== 'q'; $('.pcv-ok').textContent = done ? '다시 맞춤' : '맞춤'; for (const c of ['.pcv-90', '.pcv-rs', '.pcv-ok']) $(c).hidden = !asMap;
    const sw = $('.pcv-sw'); sw.hidden = st !== 'q'; sw.textContent = asMap ? '도면보기' : '지도보기'; const fd = root.querySelector<HTMLElement>('.pcv-fd'); if (fd) { fd.hidden = !o.field || !(st === 'ok' || st === 'q'); fd.classList.toggle('on', on); }
    $('.pcv-ah').hidden = !on; if (on) return;
    if (st === 'q' && !asMap) { t.textContent = '도면 원본'; m.textContent = done ? '직접 맞춘 방향, 저장 안 함' : '지도보기에서 방향 맞추기'; return; }
    t.textContent = st === 'ok' ? '방향 확인됨' : st === 'q' ? (done ? '직접 맞춤' : '지도에 맞춰 확인') : st === 'wait' ? '방향 찾는 중' : '방향 못 찾음';
    m.textContent = st === 'ok' ? '지도와 건물 모양 일치' : st === 'q' ? (done ? '저장 안 함' : mouse ? `끌어서 밀기 · 휠로 돌리기, ${km && ty === 'SKYVIEW' ? '지붕에' : '파란 테두리에'} 맞추기` : `손가락으로 밀고 돌려 ${km && ty === 'SKYVIEW' ? '지붕에' : '파란 테두리에'} 맞추기`) : st === 'none' ? '지도와 맞는 건물 모양 없음' : '';
  };
  const paint = (h: number) => { LH = h; place(h); $('.pcv-t').textContent = `${dirOf(h)}쪽을 보는 중`; $('.pcv-m').textContent = acc !== null && (acc < 0 || acc > 25) ? '나침반이 흔들림, 8자로 돌려 주세요' : st === 'q' && !done ? '도면 방향은 아직 모름' : `${Math.round((h + 360) % 360)}°`; };
  const redo = () => { text(); if (on) paint(LH); else place(0); };
  const feed = (h0: number) => { const h = (h0 + DECL + (screen.orientation?.angle ?? 0)) * RAD; const k = first ? 1 : 0.18; first = false; X += (Math.sin(h) - X) * k; Y += (Math.cos(h) - Y) * k; if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (on) paint(Math.atan2(X, Y) / RAD); }); };
  type OE = DeviceOrientationEvent & { webkitCompassHeading?: number; webkitCompassAccuracy?: number };
  const sensor = (ev: Event) => { if (!on) return; const e = ev as OE; let a: number; if (typeof e.webkitCompassHeading === 'number') { a = 360 - e.webkitCompassHeading; acc = e.webkitCompassAccuracy ?? null; } else if ((e.absolute || e.type === 'deviceorientationabsolute') && e.alpha !== null) a = e.alpha; else return; got = true; feed(heading(a, e.beta ?? 0, e.gamma ?? 0)); };
  const EV = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
  const stop = () => { on = false; clearTimeout(timer); window.removeEventListener(EV, sensor); redo(); };
  const start = async () => {
    const D = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent; let ok = true; try { if (D?.requestPermission) ok = (await D.requestPermission()) === 'granted'; } catch { ok = false; } if (dead) return;
    if (!ok) { $('.pcv-t').textContent = '방향 사용 허락 필요'; $('.pcv-m').textContent = '설정에서 동작 및 방향을 켜 주세요'; return; }
    on = true; got = false; first = true; acc = null; Z = { x: 0, y: 0, s: 1 }; text(); $('.pcv-t').textContent = '방향 찾는 중'; $('.pcv-m').textContent = ''; window.addEventListener(EV, sensor);
    timer = window.setTimeout(() => { if (on && !got) { stop(); $('.pcv-t').textContent = '나침반 없음'; $('.pcv-m').textContent = '이 기기는 방향을 알 수 없음'; } }, 2500);
  };
  const P = new Map<number, { x: number; y: number }>(); const two = () => { const [a, b] = [...P.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(b.x - a.x, b.y - a.y), r: Math.atan2(b.y - a.y, b.x - a.x) / RAD }; };
  const clampZ = () => { if (Z.s <= 1) Z = { x: 0, y: 0, s: 1 }; else { const mx = (H.clientWidth * (Z.s - 1)) / 2; const my = (H.clientHeight * (Z.s - 1)) / 2; Z.x = Math.max(-mx, Math.min(mx, Z.x)); Z.y = Math.max(-my, Math.min(my, Z.y)); } };
  const down = (e: PointerEvent) => { try { H.setPointerCapture(e.pointerId); } catch { /* 흉내 낸 손가락 */ } P.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (asMap || o.pc || P.size > 1) return; const n = Date.now(); if (n - lastTap < 300) { Z = Z.s > 1 ? { x: 0, y: 0, s: 1 } : { x: 0, y: 0, s: 2.5 }; lastTap = 0; redo(); } else lastTap = n; };
  const move = (e: PointerEvent) => {
    const p = P.get(e.pointerId); if (!p) return; const was = P.size > 1 ? two() : null; let dx = e.clientX - p.x; let dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; const now = was ? two() : null; if (was && now) { dx = now.x - was.x; dy = now.y - was.y; }
    if (Math.abs(dx) + Math.abs(dy) > 3) lastTap = 0;
    if (!asMap) { if (was && now) Z.s = Math.min(6, Math.max(1, (Z.s * now.d) / (was.d || 1))); if (Z.s > 1) { Z.x += dx; Z.y += dy; } clampZ(); if (on) paint(LH); else place(0); return; }
    if (done || !v) return; if (was && now) { T.s = Math.min(2, Math.max(0.5, (T.s * now.d) / (was.d || 1))); T.r = (T.r + now.r - was.r + 360) % 360; }
    const u = (2 * v.r * 1.12) / Math.min(H.clientWidth, H.clientHeight); const h = (on ? LH : 0) * RAD; T.x += (dx * Math.cos(h) - dy * Math.sin(h)) * u; T.y += (dx * Math.sin(h) + dy * Math.cos(h)) * u; place(on ? LH : 0);
  };
  const up = (e: PointerEvent) => { P.delete(e.pointerId); };
  const wheel = (e: WheelEvent) => { if (!asMap && o.pc) return; e.preventDefault(); const k = e.deltaY < 0 ? 1 : -1; if (!asMap) { Z.s = Math.min(6, Math.max(1, Z.s * (k > 0 ? 1.15 : 1 / 1.15))); clampZ(); } else if (!done) { if (e.ctrlKey) T.s = Math.min(2, Math.max(0.5, T.s * (k > 0 ? 1.02 : 1 / 1.02))); else T.r = (T.r + k + 360) % 360; } place(on ? LH : 0); };
  H.addEventListener('pointerdown', down); H.addEventListener('pointermove', move); H.addEventListener('pointerup', up); H.addEventListener('pointercancel', up); H.addEventListener('wheel', wheel, { passive: false });
  root.addEventListener('click', (e) => {
    e.stopPropagation(); const b = (e.target as HTMLElement).closest('button'); if (!b) return; const c = b.classList;   // 웹 전체 화면은 빈 곳을 누르면 닫힌다 — 이 판 안은 빼고
    if (b.dataset.ty) { ty = b.dataset.ty; km?.map.setMapTypeId(km.k.MapTypeId[ty]); root.querySelectorAll<HTMLElement>('.pcv-ty button').forEach((x) => x.classList.toggle('on', x === b)); redo(); } else if (c.contains('pcv-x')) o.onClose?.(); else if (c.contains('pcv-sw')) { asMap = !asMap; draw(); redo(); } else if (c.contains('pcv-90')) { T.r = (T.r + 90) % 360; done = false; draw(); redo(); } else if (c.contains('pcv-rs')) { T = { x: 0, y: 0, s: 1, r: 0 }; done = false; draw(); redo(); } else if (c.contains('pcv-ok')) { done = !done; H.classList.toggle('ed', !done); redo(); } else if (c.contains('pcv-fd')) { if (on) stop(); else void start(); }
  });
  const hide = () => { if (document.hidden && on) stop(); }; document.addEventListener('visibilitychange', hide); const size = () => place(on ? LH : 0); window.addEventListener('resize', size);
  draw(); redo();
  o.load().catch(() => null).then((r) => { if (dead) return; v = r; st = r ? r.st : 'none'; asMap = st === 'q'; draw(); redo(); o.onState?.(st); if (st === 'q') void kmOpen(); });
  return { destroy: () => { dead = true; if (on) { on = false; window.removeEventListener(EV, sensor); } clearTimeout(timer); document.removeEventListener('visibilitychange', hide); window.removeEventListener('resize', size); root.remove(); } };
};
