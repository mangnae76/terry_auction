// 줌아웃 지역 카드 · 동 경계 칠하기 한 벌 — 손품조사(입지비교 지도) · 손품조사1 · 시세분석 지도가 같이 쓴다(2026-12-04 사용자 '손품조사도 같이').
// 250m ~ 500m: 그 시군구 동 카드 전부(거래 건수 등수) + 동 경계 밝은 파랑 다섯 단계(범례), 1km ~ 4km: 시군구 카드(등수) + 시군구마다 한 색으로 묶어 칠하기, 8km ~ 32km: 시도 카드.
// 숫자는 조회 기간 · 종류 · 매매만(아래 필터는 안 씀) — 랭킹지도와 같은 묶음 셈(regionZoom)
import { ref } from 'vue';
import type { AreaHandle, CardLayer, MapView } from './mapView';
import { DONG_LEVEL, MAX_LEVEL, REGION_FILL, avgPrice, avgUnit, fillBins, fillIdx, guDongSums, regionSpot, sidoGuSums, sumAll, zoomUnitOf, type PropertyType, type RegionSum } from './regionZoom';
import { boxWon, rankCardHtml, tmVal } from './tradeMarks';
import { dongShapeOf } from './zoning';
import { districtsOf, REGION_GROUPS } from './regionCodes';
import { runLimited } from '../utils/runLimited';

export type RegionCtx = { sido: string; gu: string; lawd?: string; dong: string; kind: PropertyType; months: number };

/** 실거래 조회가 돌려준 지역(법정동 코드 앞 5자리 · 시도 · 시군구 · 동) → 카드 조건. 시도 · 시군구 이름은 지역 표(REGION_GROUPS)의 이름으로 맞춘다 */
export const regionCtxOf = (r: { lawdCd5?: string; sido?: string; sigungu?: string; dong?: string } | null | undefined, kind: PropertyType, months: number): RegionCtx | null => {
  if (!r) return null;
  const g = r.lawdCd5 ? REGION_GROUPS.find((x) => x.districts.some((d) => d.lawdCode === r.lawdCd5)) : undefined;
  const sido = g?.sido ?? r.sido ?? ''; const gu = g?.districts.find((d) => d.lawdCode === r.lawdCd5)?.label ?? r.sigungu ?? '';
  return sido ? { sido, gu, lawd: r.lawdCd5, dong: r.dong ?? '', kind, months } : null;
};

export const createRegionZoomLayer = (mv: MapView) => {
  let layer: CardLayer | null = null; let sig = ''; let tok = 0;
  const areas = new Map<string, { h: AreaHandle; s: string }>();
  /** 범례(동 단계만) — 화면이 지도 위 구석에 그린다 */
  const legend = ref<Array<{ c: string; t: string }>>([]);
  const clearAreas = () => { areas.forEach((a) => a.h.remove()); areas.clear(); legend.value = []; };
  const clear = () => { tok += 1; clearAreas(); if (sig) { layer?.clear(); sig = ''; } };
  /** 박스 단추(평단가 · 실거래가)를 바꿨을 때 — 다음 sync 에서 다시 그린다 */
  const dirty = () => { sig = ''; areas.forEach((a) => { a.s = ''; }); };

  /** 경계 칠하기 — 동 단계는 동마다, 시군구 단계는 그 시군구 안 동 경계를 모두 시군구 색 하나로(묶어 보이게 테두리도 같은 색).
   *  parts: 칠할 동 하나하나(주소 · 묶음 이름 · 우리 지역인가), 색은 묶음 값의 다섯 단계 */
  let areaUnit = '';
  const paint = async (unit: 'dong' | 'gu', groups: Array<{ u: RegionSum; mine: boolean; parts: string[] }>, my: number) => {
    if (areaUnit !== unit) { clearAreas(); areaUnit = unit; }
    const byPrice = tmVal.value === 'price'; const valOf = (u: RegionSum) => (byPrice ? avgPrice(u) : avgUnit(u));
    const bins = fillBins(groups.map((g) => valOf(g.u)));
    const fmt = (v: number) => (byPrice ? boxWon(v) : `평 ${Math.round(v / 1e4).toLocaleString('ko-KR')}만`);
    legend.value = bins.length ? REGION_FILL.map((c, i) => ({ c, t: i === 0 ? `~${fmt(bins[0])}` : `${fmt(bins[i - 1])}~` })).filter((l, i, a) => i === 0 || l.t !== a[i - 1].t) : [];
    const parts = groups.flatMap((g) => { const c = REGION_FILL[fillIdx(bins, valOf(g.u))]; return g.parts.map((addr) => ({ addr, c, mine: g.mine })); });
    const keep = new Set(parts.map((x) => x.addr));
    areas.forEach((a, k) => { if (!keep.has(k)) { a.h.remove(); areas.delete(k); } });
    // 자리 · 경계를 받는 대로 칠한다(시군구 단계는 동이 많아 처음엔 몇 초)
    await runLimited(parts, 8, async (x) => {
      const at = await regionSpot(x.addr); if (my !== tok || !at) return;
      const ring = await dongShapeOf(at.lat, at.lng).catch(() => null); if (my !== tok || !ring || ring.length < 3) return;
      const st = unit === 'dong'
        ? { color: x.mine ? '#e03131' : '#3b82f6', fill: x.c, weight: x.mine ? 2.5 : 1, fillOpacity: 0.45 }   // 동 — 채움은 단계 색, 테두리 파랑(우리 동 빨강)
        : { color: x.c, fill: x.c, weight: 0.6, fillOpacity: 0.5 };   // 시군구 — 동 테두리도 같은 색이라 한 덩어리로 보인다
      const s = `${st.color}|${x.c}|${st.weight}`; const a = areas.get(x.addr);
      if (!a) areas.set(x.addr, { h: mv.area(ring, st), s });
      else if (a.s !== s) { a.h.style(st); a.s = s; }
    });
  };

  /** 지도 단계가 바뀌거나 조건이 바뀌면 부른다. ctx 가 없거나 250m 보다 가까우면 걷는다 */
  const sync = (lv: number, ctx: RegionCtx | null) => {
    if (!layer) layer = mv.cardLayer(45);
    const unit = lv >= DONG_LEVEL && lv <= MAX_LEVEL ? zoomUnitOf(lv) : null;
    if (unit !== 'dong' && unit !== 'gu') { clearAreas(); areaUnit = ''; }
    if (!unit || !ctx || !ctx.sido) { tok += 1; if (sig) { layer.clear(); sig = ''; } return; }
    const my = ++tok;
    const lawd = ctx.lawd || districtsOf(ctx.sido).find((d) => d.label === ctx.gu)?.lawdCode || '';
    if (unit === 'dong' && !lawd) { if (sig) { layer.clear(); sig = ''; } return; }
    const load: Promise<RegionSum[]> = unit === 'dong' ? guDongSums(ctx.sido, { label: ctx.gu, lawdCode: lawd }, ctx.kind, ctx.months) : sidoGuSums(ctx.sido, ctx.kind, ctx.months);
    void load.then(async (sums) => {
      if (my !== tok || !layer) return;
      const nameOf = (k: string) => (k.startsWith(`${ctx.gu} `) ? k.slice(ctx.gu.length + 1) : k);   // 동 이름 앞 시군구는 뗀다
      const units = unit === 'sido'
        ? [{ u: sumAll(ctx.sido, sums), name: ctx.sido, addr: ctx.sido, mine: true, rank: 0 }]
        : [...sums].sort((a, b) => b.count - a.count).map((u, i) => { const nm = nameOf(u.key); return { u, name: nm, addr: unit === 'dong' ? `${ctx.sido} ${ctx.gu} ${nm}` : `${ctx.sido} ${nm}`, mine: unit === 'dong' ? nm === ctx.dong : nm === ctx.gu, rank: i + 1 }; });   // 등수 — 거래 건수 순(동 · 시군구만)
      const spots = await Promise.all(units.map((x) => regionSpot(x.addr)));
      if (my !== tok || !layer) return;
      const list = units.flatMap((x, i) => { const at = spots[i]; if (!at || !(x.u.count > 0)) return [];
        return [{ key: `r:${x.addr}`, at, html: rankCardHtml({ rank: x.rank, name: x.name, n: x.u.count, unitMan: Math.round(avgUnit(x.u) / 1e4), priceWon: avgPrice(x.u), mine: x.mine }), passive: true, z: x.mine ? 1 : 0 }]; });
      if (unit === 'dong') void paint('dong', units.map((x) => ({ u: x.u, mine: x.mine, parts: [x.addr] })), my);
      else if (unit === 'gu') void paint('gu', units.map((x) => ({ u: x.u, mine: x.mine, parts: (x.u.dongs ?? []).map((d) => `${ctx.sido} ${x.name} ${d}`) })), my);
      const s = `${unit}|${list.map((c) => c.key + c.html).join('|')}`;
      if (s === sig) return;
      layer.set(list); sig = s;
    });
  };
  return { sync, clear, dirty, legend };
};
