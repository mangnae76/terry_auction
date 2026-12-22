// 로드뷰 '보는 자리 · 방향' 지도 표시 — 파란 점 + 연파랑 부채꼴 시야 + 흰 손잡이(2026-12-22 사용자 '지도 쪽 내가 바라보는 방향이 어느 쪽인지 안 나와, 전체 로드뷰 쪽에').
//  · 부채꼴이나 손잡이를 끌면 로드뷰가 그 방향으로 돈다(끄는 동안 지도는 안 밀림).
//  · 로드뷰 사진에서 돌리거나 걸어가면 지도 표시가 따라 돈다 · 옮겨 간다.
//  웹 지도 도구(KakaoMapTools) · 새창 3 로드뷰 모두 이것 하나로. 꾸밈은 요소에 직접 넣는다(섀도 안 새창 3에서도 같은 꼴).
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface RvWalker { show: () => void; hide: () => void; destroy: () => void }

const FAN = 'M60 60 L32 11.5 A56 56 0 0 1 88 11.5 Z';

export const attachRvWalker = (k: any, map: any, rv: any, opt: { follow?: boolean; doc?: Document; avoid?: () => HTMLElement | null } = {}): RvWalker => {
  const doc = opt.doc || document;
  const el = doc.createElement('div');
  el.style.cssText = 'position:relative;width:120px;height:120px;pointer-events:none';
  el.innerHTML = `<svg viewBox="0 0 120 120" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;overflow:visible"><circle data-rv="ring" cx="60" cy="60" r="58" style="fill:rgba(255,255,255,.01);pointer-events:auto;cursor:grab"/><path data-rv="fan" d="${FAN}" style="fill:rgba(43,109,243,.22);stroke:#2b6df3;stroke-width:1.5;pointer-events:auto;cursor:grab"/></svg>`
    + '<i data-rv="dot" style="pointer-events:auto;cursor:grab;position:absolute;left:50%;top:50%;width:22px;height:22px;margin:-11px 0 0 -11px;box-sizing:border-box;border-radius:50%;background:#2b6df3;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></i>'
    + '<i data-rv="knob" title="끌어서 방향 돌리기" style="position:absolute;left:50%;top:6px;width:22px;height:22px;margin-left:-11px;box-sizing:border-box;border-radius:50%;background:#fff;border:3px solid #2b6df3;box-shadow:0 1px 3px rgba(0,0,0,.35);pointer-events:auto;cursor:grab"></i>';
  const ov = new k.CustomOverlay({ content: el, xAnchor: 0.5, yAnchor: 0.5, zIndex: 70, clickable: true });
  let shown = false;
  const turn = () => { try { el.style.transform = `rotate(${rv.getViewpoint().pan}deg)`; } catch { /* 아직 사진 없음 */ } };
  /* 로드뷰 사진 칸(avoid)이 점을 덮으면 지도를 옆으로 밀어 사진 칸 왼쪽 빈 곳 가운데에 보이게 — 덮이면 잡아 돌릴 수가 없다(2026-12-22) */
  const clear = () => requestAnimationFrame(() => {
    const pe = opt.avoid && opt.avoid(); const dot = el.querySelector('[data-rv=dot]') as HTMLElement | null;
    if (!pe || !dot || !pe.offsetParent || !shown) return;
    const pr = pe.getBoundingClientRect(); const d = dot.getBoundingClientRect(); if (!pr.width || !d.width) return;
    const pad = 64; if (d.right + pad < pr.left || d.left - pad > pr.right || d.bottom < pr.top || d.top > pr.bottom) return;
    const ml = (pe.offsetParent as HTMLElement).getBoundingClientRect().left; map.panBy(Math.round(d.left + d.width / 2 - (ml + pr.left) / 2), 0);
  });
  const place = () => { const p = rv.getPosition && rv.getPosition(); if (!p || !shown) return; ov.setPosition(p); ov.setMap(map); turn(); clear(); };
  const onPos = () => { place(); if (shown && opt.follow) { const p = rv.getPosition(); if (p) map.panTo(p); } };
  const onView = () => turn();
  k.event.addListener(rv, 'position_changed', onPos);
  k.event.addListener(rv, 'viewpoint_changed', onView);
  /* 끌어서 돌리기 — 점 가운데에서 누른 자리 쪽이 보는 방향(북 0 · 동 90) */
  let drag = false;
  const rot = (e: PointerEvent) => {
    const r = (el.querySelector('[data-rv=dot]') as HTMLElement).getBoundingClientRect();
    const a = (Math.atan2(e.clientX - r.left - r.width / 2, r.top + r.height / 2 - e.clientY) * 180 / Math.PI + 360) % 360;
    const v = rv.getViewpoint(); rv.setViewpoint({ pan: a, tilt: v.tilt, zoom: v.zoom });
  };
  ['mousedown', 'click', 'dblclick', 'touchstart', 'wheel'].forEach((t) => el.addEventListener(t, (e) => e.stopPropagation()));
  el.addEventListener('pointerdown', (e) => {
    const t = e.target as Element; if (!t.closest || !t.closest('[data-rv]')) return;
    e.preventDefault(); e.stopPropagation(); try { el.setPointerCapture(e.pointerId); } catch { /* 옛 브라우저 */ }
    drag = true; map.setDraggable(false); if (!t.closest('[data-rv=dot]')) rot(e);   // 점 둘레 어디를 잡아도 돈다(가운데 점은 끌기 시작만)
  });
  el.addEventListener('pointermove', (e) => { if (drag) rot(e); });
  const up = () => { if (!drag) return; drag = false; map.setDraggable(true); };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', up);
  return {
    show: () => { shown = true; place(); },
    hide: () => { shown = false; up(); ov.setMap(null); },
    destroy: () => { shown = false; up(); ov.setMap(null); k.event.removeListener(rv, 'position_changed', onPos); k.event.removeListener(rv, 'viewpoint_changed', onView); },
  };
};
