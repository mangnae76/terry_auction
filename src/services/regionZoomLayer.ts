// 줌아웃 지역 카드 · 동 경계 칠하기 한 벌 — 손품조사(입지비교 지도) · 손품조사1 · 시세분석 지도가 같이 쓴다(2026-12-04 사용자 '손품조사도 같이').
// 250m ~ 500m: 그 시군구 동 카드 전부(거래 건수 등수) + 동 경계 밝은 파랑 다섯 단계(범례), 1km ~ 4km: 시군구 카드(등수) + 시군구마다 한 색으로 묶어 칠하기, 8km ~ 32km: 시도 카드.
// 숫자는 조회 기간 · 종류 · 매매만(아래 필터는 안 씀) — 랭킹지도와 같은 묶음 셈(regionZoom)
import { ref } from 'vue';
import type { AreaHandle, CardLayer, MapView } from './mapView';
import { DONG_LEVEL, MAX_LEVEL, REGION_FILL, medPrice, medUnit, fillBins, fillIdx, guDongSums, regionSpot, sidoGuSums, sumAll, zoomUnitOf, type PropertyType, type RegionSum } from './regionZoom';
import { boxWon, rankCardHtml, tmVal } from './tradeMarks';
import { dongsOfSgg } from './zoning';
import { districtsOf, REGION_GROUPS } from './regionCodes';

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

  /** 경계 칠하기 — 시군구의 읍면동 경계를 한 번에 받아(dongsOfSgg, DB 180일) 거래 없는 동까지 칠한다(2026-12-05 사용자 '거래 없는 동도 칠해').
   *  동 단계: 동마다 값의 다섯 단계, 거래 없는 동은 옅은 회청(범례 '거래 없음'). 시군구 단계: 그 시군구 동 전부를 시군구 색 하나로(테두리도 같은 색이라 한 덩어리) */
  let areaUnit = '';
  const NO_DEAL = '#eef2f7';
  const paint = async (unit: 'dong' | 'gu', groups: Array<{ lawd: string; gu: string; u: RegionSum | null; mine: boolean; dongVals?: Map<string, { u: RegionSum; mine: boolean }> }>, my: number) => {
    if (areaUnit !== unit) { clearAreas(); areaUnit = unit; }
    const byPrice = tmVal.value === 'price'; const valOf = (u: RegionSum) => (byPrice ? medPrice(u) : medUnit(u));   // 중간값(2026-12-06 사용자)
    const vals = unit === 'gu' ? groups.flatMap((g) => (g.u ? [valOf(g.u)] : [])) : [...(groups[0]?.dongVals?.values() ?? [])].map((x) => valOf(x.u));
    const bins = fillBins(vals);
    const fmt = (v: number) => (byPrice ? boxWon(v) : `평 ${Math.round(v / 1e4).toLocaleString('ko-KR')}만`);
    const lg = bins.length ? REGION_FILL.map((c, i) => ({ c, t: i === 0 ? `~${fmt(bins[0])}` : `${fmt(bins[i - 1])}~` })).filter((l, i, a) => i === 0 || l.t !== a[i - 1].t) : [];
    legend.value = [...lg, { c: NO_DEAL, t: '거래 없음' }];
    const rings = await Promise.all(groups.map((g) => dongsOfSgg(g.lawd).catch(() => [])));
    if (my !== tok) return;
    const keep = new Set<string>();
    groups.forEach((g, gi) => rings[gi].forEach((d) => {
      const k = `${g.lawd}:${d.code}`; keep.add(k);
      let st: { color: string; fill: string; weight: number; fillOpacity: number };
      if (unit === 'gu') { const c = g.u ? REGION_FILL[fillIdx(bins, valOf(g.u))] : NO_DEAL; st = { color: c, fill: c, weight: 0.6, fillOpacity: 0.5 }; }
      else {
        const hit = g.dongVals?.get(d.name);
        const c = hit ? REGION_FILL[fillIdx(bins, valOf(hit.u))] : NO_DEAL;
        st = { color: hit?.mine ? '#e03131' : '#3b82f6', fill: c, weight: hit?.mine ? 2.5 : 1, fillOpacity: hit ? 0.45 : 0.55 };
      }
      const s = `${st.color}|${st.fill}|${st.weight}`; const a = areas.get(k);
      if (!a) areas.set(k, { h: mv.area(d.ring, st), s });
      else if (a.s !== s) { a.h.style(st); a.s = s; }
    }));
    areas.forEach((a, k) => { if (!keep.has(k)) { a.h.remove(); areas.delete(k); } });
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
        return [{ key: `r:${x.addr}`, at, html: rankCardHtml({ rank: x.rank, name: x.name, n: x.u.count, unitMan: Math.round(medUnit(x.u) / 1e4), priceWon: medPrice(x.u), mine: x.mine }), passive: true, z: x.mine ? 1 : 0 }]; });
      // 동 이름 — 실거래는 군의 리를 '○○면 ○○리'로 주기도 해 앞 낱말(읍면동)로 맞춘다
      if (unit === 'dong') void paint('dong', [{ lawd, gu: ctx.gu, u: null, mine: true, dongVals: new Map(units.map((x) => [x.name.split(' ')[0], { u: x.u, mine: x.mine }])) }], my);
      else if (unit === 'gu') { const byGu = new Map(units.map((x) => [x.name, x])); void paint('gu', districtsOf(ctx.sido).map((d) => { const x = byGu.get(d.label); return { lawd: d.lawdCode, gu: d.label, u: x?.u ?? null, mine: d.label === ctx.gu }; }), my); }
      const s = `${unit}|${list.map((c) => c.key + c.html).join('|')}`;
      if (s === sig) return;
      layer.set(list); sig = s;
    });
  };
  return { sync, clear, dirty, legend };
};
