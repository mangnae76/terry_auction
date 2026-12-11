// 화면 테마(밝은 · 어두운)가 바뀌면 부르는 공통 부품 — 캔버스 차트는 그릴 때 색을 정해서, 테마를 바꿔도 다시 그리지 않으면
// 밝은 색 그림이 어두운 화면에 남았다(2026-12-12 UI 점검: 동 사분면 · 금액대 · 점 분포 · 거래 타임라인).
/** 테마가 바뀔 때마다 cb 를 부른다 — 웹 단추(data-theme)와 기기 설정(prefers-color-scheme) 둘 다. 돌려받은 함수로 그만 듣는다 */
export const watchTheme = (cb: () => void): (() => void) => {
  if (typeof document === 'undefined') return () => {};
  const mo = new MutationObserver(() => cb());
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const mq = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null;
  mq?.addEventListener?.('change', cb);
  return () => { mo.disconnect(); mq?.removeEventListener?.('change', cb); };
};
