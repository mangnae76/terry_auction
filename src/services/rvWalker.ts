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
  el.innerHTML = `<svg viewBox="0 0 120 120" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;overflow:visible"><circle data-rv="ring" cx="60" cy="60" r="58" style="pointer-events:none;fill:rgba(255,255,255,.01)"/><path data-rv="fan" d="${FAN}" style="fill:rgba(43,109,243,.22);stroke:#2b6df3;stroke-width:1.5;pointer-events:auto;cursor:grab"/></svg>`
    + '<i data-rv="dot" style="pointer-events:none;position:absolute;left:50%;top:50%;width:22px;height:22px;margin:-11px 0 0 -11px;box-sizing:border-box;border-radius:50%;background:#2b6df3;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></i>'
      const ov = new k.CustomOverlay({ content: el, xAnchor: 0.5, yAnchor: 0.5, zIndex: 70, clickable: false });
  let shown = false;
  const turn = () => { try { el.style.transform = `rotate(${rv.getViewpoint().pan}deg)`; } catch { /* 아직 사진 없음 */ } };
  /* 로드뷰 사진 칸(avoid)이 점을 덮으면 지도를 옆으로 밀어 사진 칸 왼쪽 빈 곳 가운데에 보이게 — 덮이면 잡아 돌릴 수가 없다(2026-12-22) */
  const clear = () => ((opt.doc && opt.doc.defaultView) || window).requestAnimationFrame(() => {   // 지도가 든 창 것으로 — 목록 창이 가려져도 돈다
    const pe = opt.avoid && opt.avoid(); const dot = el.querySelector('[data-rv=dot]') as HTMLElement | null;
    if (!pe || !dot || !pe.offsetParent || !shown) return;
    const pr = pe.getBoundingClientRect(); const d = dot.getBoundingClientRect(); if (!pr.width || !d.width) return;
    const pad = 64; if (d.right + pad < pr.left || d.left - pad > pr.right || d.bottom < pr.top || d.top > pr.bottom) return;
    const ml = (pe.offsetParent as HTMLElement).getBoundingClientRect().left; const mn = map.getNode(); const z = mn.offsetWidth ? mn.getBoundingClientRect().width / mn.offsetWidth : 1;   // CSS 확대된 지도는 화면 px 를 배율로 나눠 민다
    map.panBy(Math.round((d.left + d.width / 2 - (ml + pr.left) / 2) / z), 0);
  });
  const place = () => { const p = rv.getPosition && rv.getPosition(); if (!p || !shown) return; ov.setPosition(p); ov.setMap(map); turn(); clear(); };
  const onPos = () => { place(); if (shown && opt.follow) { const p = rv.getPosition(); if (p) map.panTo(p); } };
  const onView = () => turn();
  k.event.addListener(rv, 'position_changed', onPos);
  k.event.addListener(rv, 'viewpoint_changed', onView);
  /* 2026-12-22 사용자 — 지도에서는 돌리지 않는다(사진에서만 돌림). 보는 방향 표시만 남김 */
  return {
    show: () => { shown = true; place(); },
    hide: () => { shown = false; ov.setMap(null); },   // up() — 끌어 돌리기를 뺄 때(12-22 18:37) 지운 함수를 부르던 것, 끄기가 거기서 멈춰 로드뷰 단추가 켜진 채 갇혔다
    destroy: () => { shown = false; ov.setMap(null); k.event.removeListener(rv, 'position_changed', onPos); k.event.removeListener(rv, 'viewpoint_changed', onView); },
  };
};
