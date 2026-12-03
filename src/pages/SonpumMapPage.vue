<script setup lang="ts">
// 손품조사1 — 손품 지도 화면(2026-12-03 시안 D안 https://claude.ai/artifact/Ft3Xz8byjusv8sr3Yxcyi5 그대로).
// 오른쪽은 지도 한 장, 왼쪽 판에 사건 카드 · 조건 · 결론 칸 · 단계(①입지 ②수급 ③시세 ④보정 ⑤호가 ⑥결론) · 단계 내용.
// 지도 · 자료(실거래 · 위치 · 엘베 · 공시가 · 낙찰)는 실거래분석 화면(SonpumPricePage)을 엔진으로 그대로 쓴다(shell) — 숫자가 손품조사와 같다.
// 단계별로 실제 자료를 잇는 중: 1단계 = ③시세. 아직 잇지 않은 단계는 잠가 둔다(빈 값 · 지어낸 값을 보이지 않으려고).
import { computed, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useAuctionStore } from '../stores/auctionStore';
import type { AuctionDetail } from '../types/auction';
import type { CasePropertyType } from '../services/caseTradeAnalysis';
import type { PriceRow } from '../services/priceAnalysis';
import type { SearchFilter } from '../components/SearchFilterBar.vue';
import SonpumPricePage from './SonpumPricePage.vue';
import { areaUnit } from '../services/areaUnit';
import { tmVal, tmYear } from '../services/tradeMarks';
import { openNaverSpot, openPlanetSpot, openNaverDongListing } from '../services/naverListing';
import AdminRegionDemandPage from './AdminRegionDemandPage.vue';
import AuctionDetailPage from './AuctionDetailPage.vue';
import type { SonPriceOut } from '../services/priceAnalysis';
import { resolveRegionFromAddress } from '../services/regionResolver';
import { REGION_GROUPS } from '../services/regionCodes';
import { fetchDongTradeDetails, fetchDongNewVilla, tradeWindowOf, type DongTradeDetailRow } from '../services/publicDataApi';
import { browserCacheGet, browserCachePut } from '../services/browserCache';
import { demandPassText, demandTip, dec1 } from '../services/demandGrade';
import { useAuthStore } from '../stores/authStore';
import { isAdminEmail } from '../services/accessControl';

provide('sonApp', false);
// ④보정 · ⑤호가 · ⑥결론 — 지금 손품조사 화면(AuctionDetailPage)을 안 보이게 띄우면, 그 칸들이 이 화면의 자리(#sonUnitSlot · #sonAskSlot)로 옮겨 그려진다.
// 계산 · 저장(물건 문서 surveyForm)은 손품조사와 같다. 보정 기준가는 지도 엔진(시세)이 sonPriceOut 으로 건넨다
provide('sonpumMode', true);
provide('sonpumTab', ref('price'));
const sonAskReady = ref(false);
provide('sonAskReady', sonAskReady);
provide('sonAreaUnit', areaUnit);
const sonPriceOut = ref<SonPriceOut | null>(null);
provide('sonPriceOut', sonPriceOut);
const detEngine = shallowRef<Record<string, any> | null>(null);
provide('sonDetailEngine', detEngine);
/** ①입지 — 지도 박스에 입지 순위 동그라미(①입지일 때만, 12-03 결정) */
const sonRanks = ref<Record<string, number> | null>(null);
provide('sonRanks', sonRanks);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Eng = Record<string, any>;
const engine = shallowRef<Eng | null>(null);
provide('sonEngine', engine);
const dEngine = shallowRef<Eng | null>(null);
provide('sonDemandEngine', dEngine);
const D = computed<Eng | null>(() => dEngine.value);
const authS = useAuthStore();
const isOps = computed(() => isAdminEmail(authS.email));
const E = computed<Eng | null>(() => engine.value);

// ===== 물건 — 선정물건에서 마지막으로 연 물건(웹이 'son.pick' 에 적는다) =====
const store = useAuctionStore();
const { auctions } = storeToRefs(store);
const readLS = (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };
const pickId = ref(readLS('son.pick'));
const auction = computed<AuctionDetail | null>(() => auctions.value.find((a) => a.id === pickId.value) ?? null);
const onPick = (e: Event) => { const v = (e as CustomEvent<string>).detail; if (v) pickId.value = v; };
window.addEventListener('son:pick', onPick);
onBeforeUnmount(() => window.removeEventListener('son:pick', onPick));
const kindOf = (t: string): CasePropertyType => (/아파트/.test(t) ? 'apt' : /오피스텔/.test(t) ? 'officetel' : 'villa');
const kind = computed<CasePropertyType>(() => kindOf(auction.value?.propertyType ?? ''));

// ===== 글 · 숫자 =====
const PY = 3.3058;
const won = (w: number) => { const m = Math.round(w / 1e4); if (!m) return '-'; const e = Math.floor(m / 1e4); const r = m % 1e4; return e ? `${e}억${r ? ` ${r.toLocaleString('ko-KR')}만` : ''}` : `${r.toLocaleString('ko-KR')}만`; };
const man = (w: number) => `${Math.round(w / 1e4).toLocaleString('ko-KR')}만`;
const eok2 = (w: number) => `${(w / 1e8).toFixed(2)}억`;
const ymd = (d: string) => { const x = String(d ?? '').replace(/\D/g, ''); return x.length >= 8 ? `${x.slice(2, 4)}.${x.slice(4, 6)}.${x.slice(6, 8)}` : d; };
const areaTx = (m2: number) => (areaUnit.value === 'm2' ? `${m2.toFixed(2).replace(/\.?0+$/, '')}㎡` : `${(m2 / PY).toFixed(1)}평`);
const med = (xs: number[]) => { const a = xs.filter((v) => v > 0).sort((x, y) => x - y); if (!a.length) return 0; const h = (a.length - 1) / 2; return (a[Math.floor(h)] + a[Math.ceil(h)]) / 2; };
const qt = (xs: number[], q: number) => { const a = xs.filter((v) => v > 0).sort((x, y) => x - y); if (!a.length) return 0; const i = (a.length - 1) * q; const lo = Math.floor(i); const hi = Math.ceil(i); return a[lo] + (a[hi] - a[lo]) * (i - lo); };

// ===== 단계 — 1단계는 ③시세만 연다 =====
type Step = 'loc' | 'demand' | 'price' | 'adj' | 'ask' | 'conc';
const STEPS: Array<[Step, string, string, boolean]> = [
  ['loc', '입지', '실사용자 눈에 몇 등일까?', true], ['demand', '수급', '얼마나 빨리 팔릴까?', true], ['price', '시세', '비슷한 빌라는 얼마에 팔렸나?', true],
  ['adj', '보정', '내 호실은 그보다 나은가?', true], ['ask', '호가', '지금 내놓은 값 · 부동산 말은?', true], ['conc', '결론', '얼마에 팔 수 있나 — 급매가', true],
];
const step = ref<Step>('loc');
const stepsShown = computed(() => STEPS.filter((x) => x[0] !== 'conc' || isOps.value));

// ===== 조건 — 거래 · 기간 · 반경 · 엘베 · 층 · 방수 · 기준. 고르면 바로 걸러진다(조회 · 저장 단추 없음, 엔진이 물건에 저장) =====
type Sel = 'deal' | 'period' | 'radius' | 'elev' | 'floor' | 'room' | 'basis';
const sel = ref<Sel | ''>('');
const setDraft = (patch: Partial<SearchFilter>) => { const e = E.value; if (!e) return; e.sfSet({ ...e.sfDraft, ...patch }); };
const RADII: Array<[number, string]> = [[100, '100m'], [300, '300m'], [500, '500m'], [1000, '1km'], [-1, '동전체']];
const PERS: Array<[number, string]> = [[3, '3개월'], [6, '6개월'], [12, '1년'], [24, '2년']];
const setPeriod = (m: number) => { const e = E.value; if (!e) return; e.viewMonths = m; if (m > e.loadedMonths) { e.months = m; void e.run(); } };
const fv = computed(() => {
  const e = E.value; if (!e) return null;
  const d = e.sfDraft as SearchFilter;
  return {
    deal: d.kind, period: PERS.find((p) => p[0] === e.viewMonths)?.[1] ?? `${e.viewMonths}개월`,
    radius: RADII.find((r) => r[0] === Number(d.range))?.[1] ?? `${d.range}m`,
    elev: d.elev === 'yes' ? '있음' : d.elev === 'no' ? '없음' : '전체', floor: d.floor === 'same' ? '같은층' : '전체',
    basis: d.mode === 'sim' ? `유사도 ${d.sim}%` : '직접범위', d,
  };
});
const chips = computed(() => (['deal', 'period', 'radius', 'elev', 'floor', 'room', 'basis'] as Sel[]).map((k) => ({
  k, t: ({ deal: '거래', period: '기간', radius: '반경', elev: '엘베', floor: '층', room: '방수', basis: '기준' } as Record<Sel, string>)[k],
  lock: false,
})));
const descText = computed(() => {
  const f = fv.value; if (!f) return '';
  return [f.deal, `최근 ${f.period}`, f.radius === '동전체' ? '동전체' : `반경 ${f.radius}`, f.elev !== '전체' ? `엘베 ${f.elev}` : '', f.floor !== '전체' ? f.floor : '', f.basis].filter(Boolean).join(' · ');
});

// ===== ③ 시세 — 고른 거래(엔진의 목록) =====
// 전체 목록(shownRows) — 엔진의 listRows 는 '더 보기' 전 10건으로 잘려 있다
const rows = computed<PriceRow[]>(() => (E.value?.shownRows ?? []) as PriceRow[]);
const live = computed<PriceRow[]>(() => rows.value.filter((r) => !E.value?.isOff(r)));
const myPy = computed(() => Number(E.value?.myPy) || 0);
const kindNow = computed<string>(() => fv.value?.deal ?? '매매');
/** 예상가 = 고른 거래 평단가의 중간값 × 내 전용평(평균 아님, 12-03 결정). 범위 = 평단가 아래 1/4 ~ 위 1/4 × 평(4건 이상) */
const estMid = computed(() => { const p = med(live.value.map((r) => r.perPy)); return p && myPy.value ? Math.round(p * myPy.value / 1e5) * 1e5 : 0; });
const estRange = computed(() => (live.value.length >= 4 && myPy.value ? [qt(live.value.map((r) => r.perPy), 0.25) * myPy.value, qt(live.value.map((r) => r.perPy), 0.75) * myPy.value] : null));
const medPy = computed(() => med(live.value.map((r) => r.perPy)));
const minMax = computed(() => { const a = live.value.filter((r) => r.perPy > 0); if (a.length < 3) return null; const s = [...a].sort((x, y) => x.perPy - y.perPy); return { lo: s[0], hi: s[s.length - 1] }; });
const tagOf = (r: PriceRow) => (minMax.value ? (r === minMax.value.lo ? '최저' : r === minMax.value.hi ? '최고' : '') : '');
const trimBoth = () => { const m = minMax.value; const e = E.value; if (!m || !e) return; e.toggleDrop(m.lo); e.toggleDrop(m.hi); };
const trimOn = computed(() => !!minMax.value);
const trend = computed(() => { const t = E.value?.trendData; if (!t || !t.now?.med) return null; const c = t.cmp?.[0]; return { med: man(t.now.med), pct: c?.pct ?? null }; });
const pctTx = (v: number | null) => (v == null ? '' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`);
const KIND_DOT: Record<string, string> = { 매매: '#2b6df3', 전세: '#e8590c', 월세: '#2f9e44' };
const hoOf = (r: PriceRow) => (E.value?.hoCand ? String(E.value.hoCand(r) || '') : '');
const valOf = (r: PriceRow) => (tmVal.value === 'price' ? (r.group === '월세' ? `${won(r.price)}/${Math.round((r.monthly ?? 0) / 1e4)}` : won(r.price)) : `${man(r.perPy)}`);
const valHead = computed(() => (tmVal.value === 'price' ? `${kindNow.value === '월세' ? '보증금/월세' : `${kindNow.value}가`}` : `${kindNow.value} 평단가`));
const pickedJ = ref('');
const pickRow = (r: PriceRow) => { pickedJ.value = r.jibun; detailJ.value = r.jibun; dTab.value = 'deal'; E.value?.focusJibun(r.jibun); };
const myRowVal = computed(() => (tmVal.value === 'price' ? (estMid.value ? won(estMid.value) : '-') : (medPy.value ? man(medPy.value) : '-')));

// ===== ② 수급 — 물건 주소의 동 · 조건의 기간(최대 2년, 12-03 확정) · 거래(매매/전세)로 수급 엔진(AdminRegionDemandPage)에 넘긴다 =====
const region = ref<{ sido: string; districtCode: string; dong: string; bCode10: string; label: string } | null>(null);
watch(() => auction.value?.address, async (addr) => {
  region.value = null; if (!addr) return;
  const r = await resolveRegionFromAddress(addr).catch(() => null); if (!r) return;
  const sido = REGION_GROUPS.find((g) => g.districts.some((d) => d.lawdCode === r.lawdCd5))?.sido ?? r.sido;
  const gu = REGION_GROUPS.flatMap((g) => g.districts).find((d) => d.lawdCode === r.lawdCd5)?.label ?? r.sigungu;
  region.value = { sido, districtCode: r.lawdCd5, dong: r.dong, bCode10: r.bCode10, label: `${sido} ${gu}` };
}, { immediate: true });
const dmMonths = computed(() => Math.min(24, Number(E.value?.viewMonths) || 12));
const dmDeal = computed<'sale' | 'jeonse'>(() => (kindNow.value === '전세' ? 'jeonse' : 'sale'));
const dmRows = shallowRef<DongTradeDetailRow[]>([]);
const dmAsOf = ref(0); const dmToken = ref(0);
watch(() => `${region.value?.districtCode ?? ''}|${kind.value}|${dmMonths.value}|${dmDeal.value}`, async () => {
  dmRows.value = []; const r = region.value; if (!r) return;
  const res = await fetchDongTradeDetails({ lawdCd5: r.districtCode, propertyType: kind.value, months: dmMonths.value, dealKind: dmDeal.value }).catch(() => null);
  if (!res) return;
  const w = tradeWindowOf(Date.now(), dmMonths.value);
  dmRows.value = res.rows.filter((x) => !x.dealTime || (x.dealTime >= w.start.getTime() && x.dealTime <= w.end.getTime()));
  dmAsOf.value = Date.now(); dmToken.value += 1;
}, { immediate: true });
const dmEmbed = computed(() => (region.value && auction.value ? {
  sido: region.value.sido, districtCode: region.value.districtCode, dong: region.value.dong, kind: kind.value,
  dealKind: dmDeal.value, months: dmMonths.value, token: dmToken.value, rows: dmRows.value, asOf: dmAsOf.value, label: region.value.label, itemId: auction.value.id,
} : null));
/** 신축 공급 — 최근 2년 사용승인 빌라 세대(건축물대장). 30일 간직 */
const newVilla = ref<{ units: number; buildings: number } | null>(null);
watch(() => region.value?.bCode10, async (b) => {
  newVilla.value = null; if (!b) return;
  const key = `sonmap.newVilla.${b}`;
  const hit = await browserCacheGet<{ at: number; units: number; buildings: number }>(key, 30 * 864e5).catch(() => null);
  if (hit) { newVilla.value = { units: hit.units, buildings: hit.buildings }; return; }
  const v = await fetchDongNewVilla(b, 2).catch(() => null); if (!v) return;
  newVilla.value = { units: v.units, buildings: v.buildings };
  void browserCachePut(key, { at: Date.now(), units: v.units, buildings: v.buildings });
}, { immediate: true });
// 칸 — 윗줄 거래량 · 총 세대수 · 총 매물수 · 경매비중(운영), 아랫줄 회전율 · 매물율 · 소화율 · 소화기간
type DmId = 'deal' | 'units' | 'listings' | 'auc' | 'turn' | 'burden' | 'absorb' | 'clear';
const dmLit = ref<DmId | ''>('');
const LINKS: Record<string, DmId[]> = { turn: ['turn', 'deal', 'units'], burden: ['burden', 'listings', 'units'], absorb: ['absorb', 'deal', 'listings'], clear: ['clear', 'listings', 'deal'], deal: ['deal', 'turn', 'absorb', 'clear'], units: ['units', 'turn', 'burden'], listings: ['listings', 'burden', 'absorb', 'clear'] };
const lit = (id: DmId) => !!dmLit.value && (LINKS[dmLit.value] ?? []).includes(id);
const per = computed(() => (dmMonths.value % 12 === 0 ? `${dmMonths.value / 12}년` : `${dmMonths.value}개월`));
const tipText = (rows: Array<[string, string]>) => rows.map(([k, v]) => `${k} ${v}`).join('\n');
const dmTop = computed(() => {
  const d = D.value; if (!d) return [];
  const v = d.navStats; const t = d.unitsTally; const scope = `${region.value?.dong ?? ''} 전체 연립·다세대`;
  const out = [
    { id: 'deal' as DmId, k: '거래량', plain: `최근 ${per.value}`, v: v.deals > 0 ? v.deals.toLocaleString('ko-KR') : '-', u: '건', line: v.monthly > 0 ? `월 ${dec1(v.monthly)}건` : '', tip: '정상 + 직거래 · 계약해제 제외' },
    { id: 'units' as DmId, k: '총 세대수', plain: '연립·다세대', v: t.ready ? (v.units > 0 ? v.units.toLocaleString('ko-KR') : '-') : '받는 중', u: t.ready && v.units > 0 ? '세대' : '', line: newVilla.value ? `신축 2년 ${newVilla.value.units.toLocaleString('ko-KR')}세대` : '', tip: `건축물대장 세대수 합 · ${scope}${newVilla.value ? `\n신축 최근 2년 사용승인 ${newVilla.value.buildings}동 ${newVilla.value.units}세대` : ''}` },
    { id: 'listings' as DmId, k: '총 매물수', plain: '직접 입력', v: '', u: '', line: '', tip: '직접 입력 · 네이버 부동산 매물 수', input: true },
  ];
  return out;
});
const dmBot = computed(() => {
  const d = D.value; if (!d) return [];
  const v = d.navStats; const ready = d.unitsTally.ready; const apt = kind.value === 'apt'; const scope = `${region.value?.dong ?? ''} 연립·다세대`;
  const pct = (x: number) => (x > 0 ? `${dec1(x)}%` : '-');
  const G = v.grades as Record<string, string>;
  const col = (g: string) => (g === 'A' || g === 'B' ? '#2f9e44' : g === 'C' ? '#e03131' : '#18213a');
  return [
    { id: 'turn' as DmId, k: '거래 회전율', plain: '거래 활발도', v: ready ? pct(v.turnover) : '받는 중', line: demandPassText('turnover', apt).replace(' 적합', ''), c: col(G.turnover), tip: tipText(demandTip('turnover', scope, apt) as Array<[string, string]>) },
    { id: 'burden' as DmId, k: '매물율', plain: '매물 쌓임', v: ready ? pct(v.burden) : '받는 중', line: demandPassText('burden', apt).replace(' 적합', ''), c: col(G.burden), tip: tipText(demandTip('burden', scope, apt) as Array<[string, string]>) },
    { id: 'absorb' as DmId, k: '매물 소화율', plain: '1년 소화 비율', v: pct(v.absorb), line: demandPassText('absorb', apt).replace(' 적합', ''), c: col(G.absorb), tip: tipText(demandTip('absorb', scope, apt) as Array<[string, string]>) },
    { id: 'clear' as DmId, k: '매물 소화기간', plain: '다 팔리는 기간', v: v.clearMonths > 0 ? `${dec1(v.clearMonths)}개월` : '-', line: demandPassText('clear', apt).replace(' 적합', ''), c: col(G.clear), tip: tipText(demandTip('clear', scope, apt) as Array<[string, string]>) },
  ];
});
const dmAuc = computed(() => { const d = D.value; if (!d || !isOps.value || !d.aucShareOn) return null; const c = d.aucCell; return { v: c.value, line: c.line ?? '', tip: tipText((c.tip ?? []) as Array<[string, string]>) }; });
const dmListings = computed(() => { const n = D.value?.itemListings; return n ? String(n) : ''; });
const setListings = (e: Event) => D.value?.setItemListings((e.target as HTMLInputElement).value);
const goNaverDong = () => { const r = region.value; if (r) openNaverDongListing([r.sido, r.label.split(' ').slice(1).join(' '), r.dong].filter(Boolean).join(' '), kind.value); };
/** 종합 의견 — 짧게(제목 + 한 줄) */
const dmOp = computed(() => {
  const d = D.value; const o = d?.dmOpinion; if (!o) return null;
  const v = d!.navStats;
  const lowL = /저매물/.test(o.title); const hiD = /고거래/.test(o.title);
  const line = `${lowL ? '매물 적정' : '매물 많음'} · ${hiD ? '거래 활발' : '거래 둔함'} — ${o.level === 1 ? '매도자 우위' : o.level === 4 ? '매수자 우위' : o.level === 2 ? '수급 균형' : '관망'}${v.clearMonths > 0 ? `, ${dec1(v.clearMonths)}개월 안에 소화` : ''}`;
  return { title: o.title, line };
});

// ===== ① 입지 — 손품조사 매매수요의 입지비교 계산(입지점수 = 조건마다 거리 점수 × 비율 × 세대구성 비중) 그대로 =====
type LocRow = { r: any; rank: number | null };
const locRows = computed<LocRow[]>(() => {
  const x = detEngine.value; if (!x) return [];
  const rk = x.cmpRankOf as Map<string, number>;
  return ((x.cmpRows ?? []) as any[]).map((r) => ({ r, rank: rk.get(x.cmpKeyOf(r)) ?? null }))
    .sort((a, b) => (Number(b.r.mine) - Number(a.r.mine)) || ((a.rank ?? 999) - (b.rank ?? 999)));
});
watch([step, locRows], () => {
  if (step.value !== 'loc') { sonRanks.value = null; return; }
  const m: Record<string, number> = {}; locRows.value.forEach(({ r, rank }) => { if (rank) m[r.mine ? 'mine' : r.jibun] = rank; }); sonRanks.value = m;
}, { immediate: true });
const room = computed(() => detEngine.value?.selectedRoomType ?? null);
const ROOMS = computed<Array<{ id: string; label: string }>>(() => (detEngine.value?.ROOM_TYPES ?? []) as Array<{ id: string; label: string }>);
const pickRoom = (id: string) => { void detEngine.value?.pickRoomType(id); };
const locWho = computed(() => (room.value ? String(detEngine.value!.whoTextOf(room.value.details)).replace(/\(([^)]*)\)/, (_m: string, x: string) => `(${x.replace(/ · /g, '·')})`) : '방수를 고르세요'));
const locConds = computed(() => (room.value ? (room.value.conditions as string[]).join(' · ') : '방수를 고르세요'));
const lastSaleOf = (r: any) => ((r.deals ?? []) as Array<{ kind: string; price: number; areaM2: number; contractDate: string; floor: string }>).filter((d) => d.kind !== '전세').sort((a, b) => b.contractDate.localeCompare(a.contractDate))[0] ?? null;
const locLast = (r: any) => { const d = lastSaleOf(r); if (!d) return '거래 없음'; return tmVal.value === 'price' ? won(d.price) : man(d.price / (d.areaM2 / PY)); };
const locHead = computed(() => (tmVal.value === 'price' ? '최근 매매가' : '매매 평단가'));
const elevTx = (r: any) => { const v = E.value?.elevs?.[r.mine ? E.value?.lot : r.jibun]; return v == null ? '-' : v > 0 ? '○' : '✕'; };
const meLoc = computed(() => locRows.value.find((x) => x.r.mine) ?? null);
const locPick = ref('');
const pickLoc = (x: LocRow) => { const j = x.r.mine ? String(E.value?.lot ?? '') : x.r.jibun; locPick.value = x.r.mine ? 'mine' : x.r.jibun; detailJ.value = j; pickedJ.value = j; dTab.value = 'loc'; if (j) E.value?.focusJibun(j); };
const evid = computed(() => { const x = locRows.value.find((y) => (y.r.mine ? 'mine' : y.r.jibun) === locPick.value); if (!x) return ''; const d = lastSaleOf(x.r); return d ? `${ymd(d.contractDate)} · ${d.floor}층 · ${areaTx(d.areaM2)} · ${won(d.price)}` : '조회 기간 안 매매 거래 없음'; });
/** 상세 '입지' 탭 — 조건마다 가장 가까운 곳 · 거리 · 도보 · 점수 · 비중 */
const locDetail = computed(() => {
  const x = detEngine.value; if (!x) return null;
  const row = locRows.value.find((y) => (y.r.mine ? String(E.value?.lot ?? '') : y.r.jibun) === detailJ.value); if (!row) return null;
  const conds = (x.cmpConds ?? []) as string[]; const w = conds.map((c) => Number(x.cmpLocW(c)) || 0); const wSum = w.reduce((a, b) => a + b, 0) || 1;
  return { name: row.r.name, score: row.r.tot == null ? '-' : String(Math.round(row.r.tot)), rank: row.rank,
    rows: conds.map((c, i) => { const p = row.r.places?.[i]; return { k: c, place: p ? p.name : '1km 안에 없음', d: p ? `${Math.round(p.m).toLocaleString('ko-KR')}m · ${Math.max(1, Math.round(p.m / 67))}분` : '-', pt: p ? String(Math.round(Number(x.cmpDistScore(p.m)) * (p.ratio ?? 1))) : '0', w: `${Math.round(w[i] / wSum * 100)}%` }; }) };
});

// ===== ④ 보정 — 시안(D안) 그대로: 기준가(중간값 | 평균) · 빌라 개별성 · 호실 개별성 표 · 결과 칸. 고르기 · 비율 · 비교 · 저장은 손품조사(AuctionDetailPage) 함수 =====
const ADJ_MAIN: Record<'bld' | 'unit', string[]> = { bld: ['ind.parking', 'ind.elevator'], unit: ['ind.floorNum', 'ind.direction', 'ind.sunlight', 'ind.repair'] };   // 값을 크게 움직이는 줄만 펼침
const adjMore = ref<Record<string, boolean>>({});
const chipStyle = (on: boolean) => `height: 22px; padding: 0 7px; border-radius: 11px; font-family: inherit; font-size: 12px; cursor: pointer; ${on ? 'border: 1px solid #2b6df3; background: #eef4ff; color: #2b6df3; font-weight: 700;' : 'border: 1px solid #dfe4ec; background: #fff; color: #374151;'}`;
const segStyle = (on: boolean, col: string) => `height: 22px; padding: 0 5px; white-space: nowrap; border: 0; border-radius: 5px; font-family: inherit; font-size: 12px; cursor: pointer; ${on ? `background: #fff; color: ${col}; font-weight: 800; box-shadow: 0 1px 2px rgba(15, 23, 42, .15);` : 'background: transparent; color: #6b7280;'}`;
const CMP_COL: Record<string, string> = { up: '#2b6df3', eq: '#18213a', down: '#e03131' };
const adjRow = (X: any, item: any, zone: boolean) => {
  const id = item.id as string; const money = id === 'ind.repair'; const rid = zone ? id : X.rateIdOf(id);
  const auto = X.INDIV_AUTO.has(id) && !X.autoMissing(id);
  const groups: Array<{ opts: Array<{ t: string; on: boolean; pick: () => void }> }> = [];
  if (!auto && item.options) {
    if (zone && X.ZONE_GRADED.has(id)) {
      groups.push({ opts: (X.ZONE_GRADE as string[]).map((o) => ({ t: o, on: X.indivPicked(item, o), pick: () => X.indivPickOne(id, o, X.ZONE_GRADE) })) });
      groups.push({ opts: (item.options as string[]).filter((o) => !(X.ZONE_GRADE as string[]).includes(o)).map((o) => ({ t: o, on: X.indivPicked(item, o), pick: () => X.indivPick(item, o) })) });
    } else if (!zone && X.unitPickGroups[id]) {
      (X.unitPickGroups[id] as Array<{ label: string; opts: string[] }>).forEach((g) => groups.push({ opts: g.opts.map((o) => ({ t: o, on: X.indivPicked(item, o), pick: () => X.indivPickOne(id, o, g.opts) })) }));
    } else {
      groups.push({ opts: (item.options as string[]).map((o) => ({ t: String(X.optText(id, o)), on: X.indivPicked(item, o), pick: () => X.indivPick(item, o) })) });
    }
  }
  const locked = !money && ((zone && X.zoneMatched(id)) || (!zone && id === 'ind.floorNum' && X.cmpFloorZero));
  return {
    id, label: item.label, auto, autoTx: auto ? String(X.indivAutoText(item)) : '', groups, money, locked,
    rateVal: money ? (X.indivValue('ind.repair.amt') ? Number(X.indivValue('ind.repair.amt')).toLocaleString('ko-KR') : '') : String(X.rateTyped(rid) ?? ''),
    rateDef: money ? Number(X.repairDefaultMan()).toLocaleString('ko-KR') : String(X.indivRateNum({ ...item, id: rid }) ?? ''),
    setRate: (e: Event) => { const v = (e.target as HTMLInputElement).value; if (money) X.indivPickText('ind.repair.amt', v); else X.indivRateInput(rid, v); },
    resetRate: () => X.resetIndivValue(money ? 'ind.repair.amt' : `${rid}.rate`),
    moneyTxt: money ? String(X.repairText(X.repairMan())) : '',
    cmps: (X.ZONE_CMP as Array<{ v: string; label: string; sg: number }>).map((c) => ({ t: c.label, style: segStyle(X.zoneCmpOf(id) === c.sg, CMP_COL[c.v] ?? '#18213a'), pick: () => X.pickZoneCmp(id, c.v) })),
  };
};
const adjTables = computed(() => {
  const X = detEngine.value; if (!X) return [];
  const zoneItems = (X.ZONE_UNIT_ITEMS ?? []) as any[]; const unitItems = ((X.unitGroupsView ?? []) as Array<{ items: any[] }>).flatMap((g) => g.items);
  const mk = (key: 'bld' | 'unit', title: string, hint: string, head: string[], items: any[], zone: boolean, sum: [number, number], reset: () => void) => {
    const all = items.map((it) => adjRow(X, it, zone)); const open = !!adjMore.value[key]; const hid = all.filter((r) => !ADJ_MAIN[key].includes(r.id)).length;
    return { key, title, hint, head, rows: open ? all : all.filter((r) => ADJ_MAIN[key].includes(r.id)), sum: String(X.pctText(sum)), reset, moreOn: hid > 0, moreT: open ? '접기' : `펼치기 ${hid}`, moreGo: () => { adjMore.value = { ...adjMore.value, [key]: !open }; } };
  };
  return [
    mk('bld', '빌라 개별성', '경매빌라가 나으면 +', ['구분', '경매빌라', '비율', '유사빌라와 비교'], zoneItems, true, X.zoneAdjSum as [number, number], () => X.resetRates(X.zoneRateKeys)),
    mk('unit', '호실 개별성', '경매호실이 나으면 +', ['구분', '경매호실', '비율', '비교 호실과'], unitItems, false, X.unitAdjSum as [number, number], () => X.resetRates(X.unitRateKeys)),
  ];
});
const adjBase = computed(() => {
  const X = detEngine.value; if (!X) return null; const b = X.cmpBase as { value: number; med: number; formula: string; medFormula: string };
  const pick = X.unitBasePick as 'avg' | 'med';
  return { med: b.med > 0, pick, est: String(X.cmpEok(pick === 'med' ? b.med : b.value)), formula: pick === 'med' ? b.medFormula : b.formula,
    opts: ([['med', '중간값'], ['avg', '평균']] as const).filter(([k]) => k !== 'med' || b.med > 0).map(([k, t]) => ({ t, on: pick === k, pick: () => X.pickUnitBase(k) })),
    adj: String(X.unitAdjText), after: String(X.cmpUnitEst), formula2: String(X.cmpUnitFormula ?? '') };
});

// ===== 결론 칸 — 윗줄 3칸 고정, 아랫줄은 단계 숫자 =====
const tilesTop = computed(() => {
  const lab = kindNow.value === '매매' ? '예상 매도가' : `예상 ${kindNow.value}가`;
  const r = estRange.value;
  return [
    { k: lab, v: r ? `${eok2(r[0]).replace('억', '')} ~ ${eok2(r[1])}` : estMid.value ? won(estMid.value) : '-', main: true },
    { k: '입지 순위', v: meLoc.value?.rank ? `${meLoc.value.rank}위 / ${locRows.value.filter((y) => y.rank).length}곳` : '-', main: false },
    { k: '거래 회전율', v: D.value && D.value.unitsTally.ready && D.value.navStats.turnover > 0 ? `${dec1(D.value.navStats.turnover)}%` : '-', main: false },
  ];
});
const tilesBot = computed(() => {
  const X = detEngine.value;
  const eok = (w: number) => (w > 0 ? won(w) : '-');
  if (step.value === 'adj' && X) {
    const c = X.cmpUnitClamp as { lo: number; hi: number } | null; const t = X.totalAdj as [number, number];
    const pt = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(1).replace(/\.0$/, '')}%`;
    return [{ k: '보정 전', v: eok(Number(X.cmpUnitBase) || 0) }, { k: '보정률', v: t ? (t[0] === t[1] ? pt(t[0]) : `${pt(t[0])}~${pt(t[1])}`) : '-' }, { k: '보정 후', v: c ? (Math.abs(c.lo - c.hi) < 5e5 ? eok(c.lo) : `${eok2(c.lo).replace('억', '')}~${eok2(c.hi)}`) : '-' }];
  }
  if (step.value === 'ask' && X) {
    const minOf = (sim: boolean) => { const n = Number(X.lowRowCountG(sim)) || 0; const xs: number[] = []; for (let i = 0; i < n; i += 1) { const v = Number(String(X.mktVal(X.lowKeyG(sim, i, 'saleAsk'))).replace(/[^\d]/g, '')); if (v > 0) xs.push(v); } return xs.length ? Math.min(...xs) : 0; };
    const a = minOf(false); const b = minOf(true); const base = estMid.value;
    const lo = [a, b].filter((x) => x > 0); const m = lo.length ? Math.min(...lo) : 0;
    return [{ k: '경매빌라 호가', v: eok(a) }, { k: '유사빌라 호가', v: eok(b) }, { k: '실거래 대비', v: m && base ? `${m >= base ? '+' : '−'}${Math.abs((m / base - 1) * 100).toFixed(1)}%` : '-' }];
  }
  if (step.value === 'conc' && X) {
    const q = Number(String(X.concVal('urgent', 'price')).replace(/[^\d]/g, '')) || 0; const mean = X.sonConcMean as { price: number; unit: number };
    return [{ k: '조사 평균', v: eok(mean?.price ?? 0) }, { k: '급매가', v: eok(q) }, { k: '급매 평단가', v: q && myPy.value ? man(q / myPy.value) : '-' }];
  }
  if (step.value === 'loc') {
    const others = locRows.value.filter((y) => !y.r.mine).map((y) => lastSaleOf(y.r)?.price ?? 0).filter((v) => v > 0);
    return [{ k: '입지점수', v: meLoc.value?.r.tot != null ? `${Math.round(meLoc.value.r.tot)} / 100` : '-' }, { k: '비교 매매가 중간값', v: others.length ? won(Math.round(med(others) / 1e5) * 1e5) : '-' }, { k: '비교 빌라', v: `${Math.max(0, locRows.value.length - 1)}곳` }];
  }
  if (step.value === 'demand') {
    const v = D.value?.navStats; const ready = D.value?.unitsTally?.ready;
    return [
      { k: `거래량 ${per.value} | 월`, v: v && v.deals > 0 ? `${v.deals.toLocaleString('ko-KR')} | ${dec1(v.monthly)}` : '-' },
      { k: '매물율', v: v && ready && v.burden > 0 ? `${dec1(v.burden)}%` : '-' },
      { k: '소화기간', v: v && v.clearMonths > 0 ? `${dec1(v.clearMonths)}개월` : '-' },
    ];
  }
  return [
    { k: '중간 평단가', v: medPy.value ? man(medPy.value) : '-' },
    { k: '유사 거래', v: `${live.value.length}건` },
    { k: '12개월 변동', v: trend.value?.pct != null ? pctTx(trend.value.pct) : '-' },
  ];
});

// ===== 상세 판 — 목록 · 지도에서 고른 빌라(지번). 1단계는 실거래 탭 =====
const detailJ = ref('');
type DTab = 'loc' | 'deal' | 'nak' | 'bld';
const dTab = ref<DTab>('deal');
const dKind = ref<'sale' | 'rent'>('sale');
const allRows = computed<PriceRow[]>(() => (E.value?.allRows ?? []) as PriceRow[]);
const dRows = computed(() => allRows.value.filter((r) => r.jibun === detailJ.value).sort((a, b) => b.contractDate.localeCompare(a.contractDate)));
const dName = computed(() => dRows.value[0]?.name || detailJ.value);
const dAddr = computed(() => [dRows.value[0]?.umdNm, detailJ.value].filter(Boolean).join(' '));
const dShown = computed(() => dRows.value.filter((r) => (dKind.value === 'sale' ? r.group === '매매' : r.group !== '매매')));
const dLast = computed(() => dShown.value[0] ?? null);
const dAreas = computed(() => {
  const m = new Map<number, PriceRow[]>(); dRows.value.forEach((r) => { const k = Math.round(r.areaM2 * 100) / 100; m.set(k, [...(m.get(k) ?? []), r]); });
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([a, rs]) => ({ a, n: rs.length, by: (['매매', '전세', '월세'] as const).map((g) => { const x = rs.find((r) => r.group === g); return { g, v: x ? (g === '월세' ? `${won(x.price)}/${Math.round((x.monthly ?? 0) / 1e4)}` : won(x.price)) : '', when: x ? `${ymd(x.contractDate).slice(0, 5)} · ${x.floorNo}층` : '' }; }) }));
});
const closeDetail = () => { detailJ.value = ''; pickedJ.value = ''; };
const copyAddr = async () => { try { await navigator.clipboard.writeText(dAddr.value); } catch { /* 그만 */ } };

// ===== 표 — 거래 한 줄(실거래가 · 공시가/매매가율 · 전세가/갭 · 전용 · 엘베 · 건축 · 거리 · 층/호 · 주소 · 바로가기) =====
const tableOpen = ref(false);
const hoOnly = ref(false);
/** 전세가 — 같은 지번 · 같은 전용의 최근 실제 전세. 없으면 공시가 × 126%(회색 = 추정, 12-03 사용자) */
const jeonOf = (r: PriceRow) => {
  const j = allRows.value.filter((x) => x.group === '전세' && x.jibun === r.jibun && Math.abs(x.areaM2 - r.areaM2) < 0.01).sort((a, b) => b.contractDate.localeCompare(a.contractDate))[0];
  if (j) return { v: j.price, est: false };
  return r.pub ? { v: Math.round(r.pub * 1.26), est: true } : { v: 0, est: true };
};
const tRows = computed(() => (hoOnly.value ? rows.value.filter((r) => hoOf(r)) : rows.value));
const goN = (r: PriceRow) => openNaverSpot([r.umdNm, r.jibun, r.name].filter(Boolean).join(' '));
const goP = (r: PriceRow) => openPlanetSpot([r.umdNm, r.jibun].filter(Boolean).join(' '));

// ===== 지도 모드 칩 =====
const mapMode = computed(() => ({ t: '실거래가', s: `${live.value.length}건 · 박스 = ${tmVal.value === 'price' ? `최근 ${kindNow.value}가` : `${kindNow.value} 평단가`}` }));

// 웹 고정카드(#itemHead)가 왼쪽 판 맨 위에 붙는다(웹 CSS) — 판은 그 높이만큼 내려 시작한다
const headH = ref(0);
let headRo: ResizeObserver | null = null;
const watchHead = () => { const el = document.getElementById('itemHead'); if (!el) { headH.value = 0; return; } headH.value = el.offsetHeight; headRo?.disconnect(); headRo = new ResizeObserver(() => { headH.value = el.offsetHeight; }); headRo.observe(el); };
onMounted(() => { watchHead(); window.setTimeout(watchHead, 600); });
onBeforeUnmount(() => headRo?.disconnect());
// 물건이 바뀌면 상세 · 표를 닫는다
watch(() => auction.value?.id, () => { closeDetail(); tableOpen.value = false; });
</script>

<template>
  <div class="smp">
    <p v-if="!auction" class="smp-empty">물건을 불러오는 중입니다…</p>
    <template v-else>
      <!-- 지도(엔진) — 지도만 그린다 -->
      <div class="smp-map">
        <SonpumPricePage :key="auction.id" :auction="auction" :kind="kind" shell />
        <!-- 손품조사 화면(보정 · 호가 · 결론 칸을 아래 자리로 옮겨 그린다) — 실거래가 카드 자리는 안 보이게 -->
        <div id="sonNaverSlot" class="smp-hide" />
        <div class="smp-hide"><AuctionDetailPage :key="`adp-${auction.id}`" mode="view" :id="auction.id" /></div>
        <!-- 수급 엔진 — 화면에는 안 보이고 값만(세대수 받기 · 매물수 저장 · 경매비중) -->
        <div v-if="dmEmbed" class="smp-hide"><AdminRegionDemandPage :key="`${auction.id}|${dmMonths}|${dmDeal}`" :embed="dmEmbed" :dong-label="true" :auc-share="isOps" /></div>
        <div class="smp-mode"><b>{{ mapMode.t }}</b><span>{{ mapMode.s }}</span></div>
      </div>

      <!-- ===== 왼쪽 판 ===== -->
      <aside class="smp-panel" :style="{ top: `${headH + 20}px` }">
        <!-- 조건 — 모든 단계 공통 -->
        <div class="smp-card smp-flt">
          <div class="smp-flt-chips">
            <button v-for="c in chips" :key="c.k" type="button" :class="['smp-chip', { 'smp-sel': sel === c.k, 'smp-lock': c.lock }]" :disabled="c.lock" :title="c.lock ? '①입지를 이을 때 엽니다' : ''" @click="sel = sel === c.k ? '' : c.k">{{ c.t }}</button>
          </div>
          <div v-if="sel && fv" class="smp-flt-body">
            <div v-if="sel === 'deal'" class="smp-seg"><button v-for="k in ['매매', '전세', '월세']" :key="k" type="button" :class="{ 'smp-on': fv.deal === k }" @click="setDraft({ kind: k as SearchFilter['kind'] })">{{ k }}</button></div>
            <div v-else-if="sel === 'period'" class="smp-seg"><button v-for="p in PERS" :key="p[0]" type="button" :class="{ 'smp-on': E && E.viewMonths === p[0] }" @click="setPeriod(p[0])">{{ p[1] }}</button></div>
            <div v-else-if="sel === 'radius'" class="smp-seg"><button v-for="r in RADII" :key="r[0]" type="button" :class="{ 'smp-on': Number(fv.d.range) === r[0] }" @click="setDraft({ range: r[0] })">{{ r[1] }}</button></div>
            <div v-else-if="sel === 'elev'" class="smp-seg"><button v-for="o in ([[null, '전체'], ['yes', '있음'], ['no', '없음']] as const)" :key="String(o[0])" type="button" :class="{ 'smp-on': fv.d.elev === o[0] }" @click="setDraft({ elev: o[0] })">{{ o[1] }}</button></div>
            <div v-else-if="sel === 'floor'" class="smp-seg"><button v-for="o in ([[null, '전체'], ['same', '같은층']] as const)" :key="String(o[0])" type="button" :class="{ 'smp-on': fv.d.floor === o[0] }" @click="setDraft({ floor: o[0] })">{{ o[1] }}</button></div>
            <div v-else-if="sel === 'room'" class="smp-seg"><button v-for="o in ROOMS" :key="o.id" type="button" :class="{ 'smp-on': room && room.id === o.id }" @click="pickRoom(o.id)">{{ o.label }}</button></div>
            <div v-else-if="sel === 'basis'" class="smp-seg">
              <button v-for="v in [70, 80, 90]" :key="v" type="button" :class="{ 'smp-on': fv.d.mode === 'sim' && fv.d.sim === v }" @click="setDraft({ mode: 'sim', sim: v })">유사도 {{ v }}%</button>
              <button type="button" :class="{ 'smp-on': fv.d.mode === 'range' }" @click="setDraft({ mode: 'range' })">직접범위</button>
            </div>
          </div>
          <div class="smp-flt-view">
            <span class="smp-seg2"><button type="button" :class="{ 'smp-on': tmVal === 'price' }" @click="tmVal = 'price'">실거래가</button><button type="button" :class="{ 'smp-on': tmVal === 'unit' }" @click="tmVal = 'unit'">평단가</button></span>
            <span class="smp-seg2"><button type="button" :class="{ 'smp-on': tmYear === 'built' }" @click="tmYear = 'built'">준공년</button><button type="button" :class="{ 'smp-on': tmYear === 'deal' }" @click="tmYear = 'deal'">거래년</button></span>
            <span class="smp-seg2 smp-r"><button type="button" :class="{ 'smp-on': areaUnit === 'py' }" @click="areaUnit = 'py'">평</button><button type="button" :class="{ 'smp-on': areaUnit === 'm2' }" @click="areaUnit = 'm2'">㎡</button></span>
          </div>
        </div>

        <!-- 결론 칸 -->
        <div class="smp-card smp-tiles">
          <div v-for="(t, i) in tilesTop" :key="`t${i}`" :class="['smp-tile', { 'smp-main': t.main }]"><small>{{ t.k }}</small><b>{{ t.v }}</b></div>
          <div v-for="(t, i) in tilesBot" :key="`b${i}`" class="smp-tile smp-bot"><small>{{ t.k }}</small><b>{{ t.v }}</b></div>
        </div>

        <!-- 단계 -->
        <nav class="smp-card smp-steps">
          <button v-for="(s, i) in stepsShown" :key="s[0]" type="button" :class="{ 'smp-on': step === s[0] }" :disabled="!s[3]" :title="s[3] ? '' : '다음 단계에서 엽니다'" @click="step = s[0]"><span class="smp-no">{{ '①②③④⑤⑥'[i] }}</span>{{ s[1] }}</button>
        </nav>

        <!-- 단계 내용 — ① 입지 -->
        <section v-if="step === 'loc'" class="smp-card smp-body">
          <div class="smp-stitle"><b>빌라 입지비교 {{ locRows.length }}곳</b><small>실사용자 눈에 몇 등일까?</small></div>
          <div class="smp-who"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#6b7280" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z" /></svg><span class="smp-whok">실사용자</span><span>{{ locWho }}</span><span class="smp-whok">입지조건</span><span>{{ locConds }}</span></div>
          <div class="smp-evid"><template v-if="evid"><span class="smp-evk">근거</span><span>{{ evid }}</span></template></div>
          <p v-if="!detEngine" class="smp-msg">입지 자료를 불러오는 중입니다…</p>
          <template v-else>
            <div class="smp-llh"><span>순위</span><span>빌라</span><span>점수</span><span>면적</span><span>연식</span><span>엘베</span><span class="smp-r">{{ locHead }}</span></div>
            <button v-for="x in locRows" :key="x.r.mine ? 'mine' : x.r.jibun" type="button" :class="['smp-llr', { 'smp-me': x.r.mine, 'smp-on': locPick === (x.r.mine ? 'mine' : x.r.jibun) }]" @click="pickLoc(x)">
              <span v-if="x.r.mine" class="smp-pin"><svg width="20" height="25" viewBox="0 0 26 32" aria-hidden="true"><path d="M13 31S2 21.5 2 12.5a11 11 0 0 1 22 0C24 21.5 13 31 13 31Z" fill="#e03131" /></svg><b>{{ x.rank ?? '' }}</b></span>
              <span v-else class="smp-rk">{{ x.rank ?? '-' }}</span>
              <b class="smp-lnm">{{ x.r.name }}</b>
              <b class="smp-lsc">{{ x.r.tot == null ? '-' : Math.round(x.r.tot) }}</b>
              <span>{{ areaTx(x.r.area) }}</span><span>{{ x.r.buildYear || '-' }}</span><span>{{ elevTx(x.r) }}</span>
              <b class="smp-r">{{ locLast(x.r) }}</b>
            </button>
            <p v-if="!locRows.length" class="smp-msg">{{ room ? '비교할 빌라를 찾는 중입니다…' : '방수를 고르면 입지 순위가 나옵니다.' }}</p>
          </template>
        </section>

        <!-- 단계 내용 — ② 수급 -->
        <section v-if="step === 'demand'" class="smp-card smp-body">
          <div class="smp-stitle"><b>수급분석</b><span class="smp-area">{{ region?.dong }}</span><small>얼마나 빨리 팔릴까?</small></div>
          <div class="smp-desc"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6b7280" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z" /></svg><span>{{ [region?.dong, kindNow === '전세' ? '전세' : '매매', `최근 ${per}`].filter(Boolean).join(' · ') }}</span></div>
          <p v-if="!D" class="smp-msg">수급 자료를 불러오는 중입니다…</p>
          <template v-else>
            <div class="smp-dm" :style="{ gridTemplateColumns: `repeat(${dmAuc ? 4 : 3}, minmax(0, 1fr))` }">
              <div v-for="c in dmTop" :key="c.id" :class="['smp-dmc', { 'smp-lit': lit(c.id) }]" :title="c.tip" @mouseenter="dmLit = c.id" @mouseleave="dmLit = ''">
                <span class="smp-dmh">{{ c.k }}<i>i</i></span><em>{{ c.plain }}</em>
                <template v-if="c.input"><input type="text" :value="dmListings" placeholder="입력" aria-label="총 매물수" class="smp-dmin" @change="setListings"><button type="button" class="smp-nv" @click="goNaverDong">네이버매물<svg viewBox="0 0 12 12" width="8" height="8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2.5h5.5V8" /><path d="M9.5 2.5 2.5 9.5" /></svg></button></template>
                <template v-else><b>{{ c.v }}<small>{{ c.u }}</small></b><span class="smp-dml">{{ c.line }}</span></template>
              </div>
              <div v-if="dmAuc" class="smp-dmc smp-ops" :title="dmAuc.tip"><span class="smp-opsk">운영</span><span class="smp-dmh">경매비중<i>i</i></span><em>경매 물건 비중</em><b>{{ dmAuc.v }}</b><span class="smp-dml">{{ dmAuc.line }}</span></div>
            </div>
            <div class="smp-dm" style="grid-template-columns: repeat(4, minmax(0, 1fr));">
              <div v-for="c in dmBot" :key="c.id" :class="['smp-dmc', { 'smp-lit': lit(c.id) }]" :title="c.tip" @mouseenter="dmLit = c.id" @mouseleave="dmLit = ''">
                <span class="smp-dmh">{{ c.k }}<i>i</i></span><em>{{ c.plain }}</em><b :style="{ color: c.c }">{{ c.v }}</b><span class="smp-dml">{{ c.line }}</span>
              </div>
            </div>
            <div v-if="dmOp" class="smp-op"><b>{{ dmOp.title }}</b><span>{{ dmOp.line }}</span></div>
            <p v-else class="smp-msg">총 매물수를 적으면 종합 의견이 나옵니다.</p>
          </template>
        </section>

        <!-- 단계 내용 — ④ 보정(시안 그대로) -->
        <section v-if="step === 'adj'" class="smp-card smp-body">
          <div class="smp-stitle"><b>선정물건 호실 예상가</b><small>내 호실은 그보다 나은가?</small></div>
          <div class="smp-desc"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6b7280" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z" /></svg><span>{{ descText }}</span></div>
          <p v-if="!adjBase" class="smp-msg">보정 자료를 불러오는 중입니다…</p>
          <template v-else>
            <div class="smp-adj-base"><span class="smp-k">기준가</span><span class="smp-segg"><button v-for="o in adjBase.opts" :key="o.t" type="button" :class="{ 'smp-on': o.on }" @click="o.pick">{{ o.t }}</button></span><b>{{ adjBase.est }}</b></div>
            <div class="smp-adj-f">{{ adjBase.formula }}</div>
            <div v-for="t in adjTables" :key="t.key" class="smp-adj-t">
              <div class="smp-adj-th"><b>{{ t.title }}</b><small>{{ t.hint }}</small><button type="button" class="smp-mini" @click="t.reset">초기화</button><button v-if="t.moreOn" type="button" class="smp-mini" @click="t.moreGo">{{ t.moreT }}</button></div>
              <div class="smp-adj-g">
                <span v-for="h in t.head" :key="h" class="smp-adj-h">{{ h }}</span>
                <template v-for="r in t.rows" :key="r.id">
                  <span class="smp-adj-l">{{ r.label }}</span>
                  <span class="smp-adj-c">
                    <span v-if="r.auto" class="smp-adj-auto"><b>{{ r.autoTx }}</b><small>자동</small></span>
                    <span v-for="(g, gi) in r.groups" :key="gi" class="smp-adj-opts"><button v-for="o in g.opts" :key="o.t" type="button" :style="chipStyle(o.on)" @click="o.pick">{{ o.t }}</button></span>
                  </span>
                  <span class="smp-adj-r"><input type="text" :value="r.rateVal" :placeholder="r.rateDef" :aria-label="`${r.label} ${r.money ? '수리 금액' : '비율'}`" :class="{ 'smp-money': r.money }" @input="r.setRate"><small v-if="r.money">만</small><button v-else type="button" title="기본값으로" class="smp-rs" @click="r.resetRate">↺</button></span>
                  <span class="smp-adj-x">
                    <small v-if="r.locked" class="smp-lock">시세분석 조건으로 맞춤 · 0%</small>
                    <b v-else-if="r.money" class="smp-blue">{{ r.moneyTxt }}</b>
                    <span v-else class="smp-cmp"><button v-for="c in r.cmps" :key="c.t" type="button" :style="c.style" @click="c.pick">{{ c.t }}</button></span>
                  </span>
                </template>
                <span class="smp-adj-sum">합계</span><span class="smp-adj-sum" /><span class="smp-adj-sum" /><b class="smp-adj-sum smp-blue">{{ t.sum }}</b>
              </div>
            </div>
            <div class="smp-adj-res"><div><small>① 매도가 예상</small><b>{{ adjBase.est }}</b></div><div><small>보정</small><b class="smp-blue">{{ adjBase.adj }}</b></div><div><small>② 개별성 보정</small><b>{{ adjBase.after }}</b></div></div>
            <div class="smp-adj-f">{{ adjBase.formula2 }}</div>
          </template>
        </section>
        <div class="smp-hide"><div id="sonUnitSlot" /></div>
        <section v-show="step === 'ask' || step === 'conc'" :class="['smp-card', 'smp-body', 'smp-slot', step === 'conc' ? 'smp-only-conc' : 'smp-no-conc']">
          <div class="smp-stitle"><b>{{ step === 'conc' ? '시세결론' : '호가매물 · 유선상담' }}</b><small>{{ step === 'conc' ? '얼마에 팔 수 있나 — 급매가' : '지금 내놓은 값 · 부동산 말은?' }}</small></div>
          <div id="sonAskSlot" :ref="(el) => { sonAskReady = !!el; }" class="app-detail tab-survey son-detail" />
        </section>

        <!-- 단계 내용 — ③ 시세 -->
        <section v-if="step === 'price'" class="smp-card smp-body">
          <div class="smp-b-head">
            <span class="smp-tabs"><button type="button" class="smp-on">실거래가 <em>{{ rows.length }}</em></button></span>
            <button type="button" class="smp-tbl-btn" aria-label="표로 보기" @click="tableOpen = true">표</button>
          </div>
          <div class="smp-desc"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6b7280" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z" /></svg><span>{{ descText }}</span></div>
          <div v-if="trend" class="smp-trend"><b>빌라 가격동향</b><span>평당 중간값 <b>{{ trend.med }}</b></span><span v-if="trend.pct != null" :class="trend.pct >= 0 ? 'smp-up' : 'smp-dn'">12개월 {{ pctTx(trend.pct) }}</span></div>
          <div v-if="trimOn && minMax" class="smp-trim"><span>평단가 최저 <b>{{ man(minMax.lo.perPy) }}</b> · 최고 <b>{{ man(minMax.hi.perPy) }}</b></span><button type="button" @click="trimBoth">최저 · 최고 빼기</button></div>
          <p v-if="E && E.loading" class="smp-msg">실거래를 불러오는 중입니다…</p>
          <p v-else-if="E && E.errorMsg" class="smp-msg smp-err">{{ E.errorMsg }}</p>
          <template v-else>
            <div class="smp-lh"><span /><span>빌라</span><span>계약일</span><span>전용</span><span>층 · 호</span><span class="smp-r">{{ valHead }}</span><span>제외</span></div>
            <div class="smp-lr smp-me"><svg width="18" height="22" viewBox="0 0 26 32" aria-hidden="true"><path d="M13 31S2 21.5 2 12.5a11 11 0 0 1 22 0C24 21.5 13 31 13 31Z" fill="#e03131" /><circle cx="13" cy="12.5" r="4.5" fill="#fff" /></svg><b class="smp-nm">선정물건</b><span class="smp-red">예상</span><span>{{ areaTx(Number(auction.buildingAreaM2) || 0) }}</span><span /><b class="smp-v smp-red">{{ myRowVal }}</b><span /></div>
            <div v-for="r in rows" :key="r.id" :class="['smp-lr', { 'smp-off': E && E.isOff(r), 'smp-on': pickedJ === r.jibun }]" @click="pickRow(r)">
              <i class="smp-dot" :style="{ background: KIND_DOT[r.group] }" />
              <span class="smp-nm"><b>{{ r.name || r.jibun }}</b><em v-if="tagOf(r)" class="smp-tag">{{ tagOf(r) }}</em></span>
              <span>{{ ymd(r.contractDate) }}</span><span>{{ areaTx(r.areaM2) }}</span>
              <span class="smp-fh"><span>{{ r.floorNo }}층</span><small>{{ hoOf(r) || '모름' }}</small></span>
              <b class="smp-v">{{ valOf(r) }}</b>
              <input type="checkbox" aria-label="이 거래 제외" :checked="E ? E.isOff(r) : false" @click.stop @change="E && E.toggleDrop(r)">
            </div>
            <p v-if="!rows.length" class="smp-msg">조건에 맞는 거래가 없습니다.</p>
          </template>
        </section>
      </aside>

      <!-- ===== 상세 판 — 왼쪽 판 오른쪽 ===== -->
      <aside v-if="detailJ" class="smp-detail">
        <div class="smp-d-head"><div class="smp-d-t"><b>{{ dName }}</b><button type="button" class="smp-d-copy" @click="copyAddr">주소복사</button></div><small>{{ dAddr }}</small><button type="button" class="smp-d-x" aria-label="닫기" @click="closeDetail">×</button></div>
        <nav class="smp-d-tabs">
          <button v-for="t in ([['loc', '입지', !!locDetail], ['deal', '실거래', true], ['nak', '낙찰', false], ['bld', '건물', false]] as const)" :key="t[0]" type="button" :class="{ 'smp-on': dTab === t[0] }" :disabled="!t[2]" :title="t[2] ? '' : '다음 단계에서 엽니다'" @click="dTab = t[0]">{{ t[1] }}</button>
        </nav>
        <div v-if="dTab === 'loc' && locDetail" class="smp-d-body">
          <div class="smp-lpd"><span>조건</span><span>가장 가까운 곳</span><span class="smp-r">거리 · 도보</span><span class="smp-r">점수</span><span class="smp-r">비중</span>
            <template v-for="q in locDetail.rows" :key="q.k"><b>{{ q.k }}</b><span class="smp-lpp">{{ q.place }}</span><span class="smp-r">{{ q.d }}</span><b class="smp-r">{{ q.pt }}</b><span class="smp-r">{{ q.w }}</span></template>
          </div>
          <div class="smp-lps"><small>5분 100 · 10분 80 · 15분 40 · 20분 넘으면 0</small><span>입지점수 <b>{{ locDetail.score }}</b>{{ locDetail.rank ? ` · ${locDetail.rank}위` : '' }}</span></div>
        </div>
        <div v-if="dTab === 'deal'" class="smp-d-body">
          <span class="smp-seg2"><button type="button" :class="{ 'smp-on': dKind === 'sale' }" @click="dKind = 'sale'">매매</button><button type="button" :class="{ 'smp-on': dKind === 'rent' }" @click="dKind = 'rent'">전월세</button></span>
          <div v-if="dLast" class="smp-d-last"><span>최근 실거래 <small>{{ ymd(dLast.contractDate) }}</small></span><b>{{ won(dLast.price) }} <small>({{ dLast.floorNo }}층)</small></b><small>전용 {{ areaTx(dLast.areaM2) }}</small></div>
          <p v-else class="smp-msg">조회 기간 안 거래 없음</p>
          <div class="smp-d-areas"><b>면적별 실거래 보기</b>
            <div v-for="a in dAreas" :key="a.a" class="smp-d-area"><b>{{ areaTx(a.a) }} <small>{{ a.n }}건</small></b><span><template v-for="x in a.by" :key="x.g"><i :class="['smp-k', x.g]">{{ x.g }}</i><b v-if="x.v">{{ x.v }}</b><small v-if="x.v">{{ x.when }}</small><small v-else class="smp-none">거래이력 없음</small></template></span></div>
          </div>
          <div class="smp-d-list"><div class="smp-dl-h"><span>계약일</span><span>거래</span><span class="smp-r">금액</span><span class="smp-r">평단가</span><span class="smp-r">층 · 호</span></div>
            <div v-for="r in dShown" :key="r.id" class="smp-dl-r"><span>{{ ymd(r.contractDate) }}</span><b :style="{ color: KIND_DOT[r.group] }">{{ r.group }}</b><b class="smp-r">{{ won(r.price) }}</b><span class="smp-r">{{ r.group === '월세' ? '-' : man(r.perPy) }}</span><span class="smp-r smp-fh"><span>{{ r.floorNo }}층</span><small>{{ hoOf(r) || '모름' }}</small></span></div>
          </div>
        </div>
      </aside>

      <!-- ===== 표 ===== -->
      <div v-if="tableOpen" class="smp-table">
        <div class="smp-t-top"><b>실거래 {{ rows.length }}</b><button type="button" :class="['smp-ho', { 'smp-on': hoOnly }]" @click="hoOnly = !hoOnly">호수만보기</button><span class="smp-note">회색 전세가 = 같은 면적 전세 없어 공시가 × 126%</span><button type="button" class="smp-t-x" @click="tableOpen = false">닫기 ×</button></div>
        <div class="smp-t-scroll">
          <table>
            <thead><tr><th>제외</th><th>구분</th><th class="smp-r">계약일<small>실거래가</small></th><th class="smp-r">평단가</th><th class="smp-r">공시가<small>매매가율</small></th><th class="smp-r">전세가<small>갭</small></th><th>전용<small>평</small></th><th>엘베</th><th>건축<small>연차</small></th><th class="smp-r">거리</th><th>층<small>호</small></th><th class="smp-l">주소</th><th>바로가기</th></tr></thead>
            <tbody>
              <tr v-for="r in tRows" :key="r.id" :class="{ 'smp-off': E && E.isOff(r) }">
                <td><input type="checkbox" :checked="E ? E.isOff(r) : false" aria-label="이 거래 제외" @change="E && E.toggleDrop(r)"></td>
                <td :style="{ color: KIND_DOT[r.group], fontWeight: 700 }">{{ r.group }}</td>
                <td class="smp-r"><small>{{ ymd(r.contractDate) }}</small><b>{{ won(r.price) }}</b></td>
                <td class="smp-r"><b>{{ r.group === '월세' ? '-' : man(r.perPy) }}</b></td>
                <td class="smp-r">{{ r.pub ? won(r.pub) : '-' }}<small>{{ r.pub ? `${Math.round(r.price / r.pub * 100)}%` : '' }}</small></td>
                <td class="smp-r" :class="{ 'smp-est': jeonOf(r).est }">{{ jeonOf(r).v ? won(jeonOf(r).v) : '-' }}<small :class="jeonOf(r).est ? '' : (r.price - jeonOf(r).v >= 0 ? 'smp-up' : 'smp-dn')">{{ jeonOf(r).v ? `${r.price - jeonOf(r).v >= 0 ? '+' : '−'}${man(Math.abs(r.price - jeonOf(r).v))}` : '' }}</small></td>
                <td>{{ r.areaM2 }}㎡<small>{{ (r.areaM2 / PY).toFixed(1) }}평</small></td>
                <td>{{ r.elev == null ? '-' : r.elev > 0 ? '○' : '✕' }}</td>
                <td>{{ r.buildYear || '-' }}<small>{{ r.buildYear ? `${new Date().getFullYear() - r.buildYear + 1}년차` : '' }}</small></td>
                <td class="smp-r">{{ r.dist == null ? '-' : r.same ? '-' : `${Math.round(r.dist).toLocaleString('ko-KR')}m` }}</td>
                <td>{{ r.floorNo }}층<small>{{ hoOf(r) || '모름' }}</small></td>
                <td class="smp-l">{{ [r.umdNm, r.jibun, r.name, hoOf(r)].filter(Boolean).join(' ') }}<em v-if="r.same" class="smp-chip-red">경매지번</em></td>
                <td><span class="smp-links"><button type="button" class="smp-ab smp-n" title="네이버 부동산" @click="goN(r)">N</button><button type="button" class="smp-ab smp-p" title="부동산플래닛" @click="goP(r)">P</button></span></td>
              </tr>
            </tbody>
          </table>
          <p v-if="!tRows.length" class="smp-msg">조건에 맞는 거래가 없습니다.</p>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* 웹 공통 단추 꼴(둥근 모서리 · 여백) 지우기 — :where 라 아래 각 단추 규칙이 이긴다 */
.smp :where(button) { border-radius: 0; padding: 0; margin: 0; min-height: 0; box-shadow: none; line-height: normal; }
.smp { position: fixed; left: 0; right: 0; top: calc(var(--stick-top, 0px) + var(--gnb-h, 57px) + var(--subtab-h, 43px)); bottom: 0; z-index: 1; background: #e9edf2; font-size: 13px; color: #18213a; }
.smp-empty { padding: 24px; color: #6b7280; }
.smp-map { position: absolute; inset: 0; }
.smp-mode { position: absolute; right: 84px; top: 12px; z-index: 700; height: 32px; box-sizing: border-box; padding: 0 12px; border-radius: 16px; background: rgba(24, 33, 58, .86); color: #fff; font-size: 13px; display: flex; align-items: center; gap: 6px; white-space: nowrap; pointer-events: none; }
.smp-mode span { color: #c9d3e3; }
.smp-panel { position: absolute; left: 12px; top: 12px; bottom: 12px; width: 470px; z-index: 800; display: flex; flex-direction: column; gap: 8px; }
.smp-card { flex: none; background: #fff; border: 1px solid #e3e8f0; border-radius: 12px; box-shadow: 0 6px 20px rgba(17, 24, 39, .14); }
.smp-me-card { padding: 10px 12px; display: flex; flex-direction: column; gap: 5px; }
.smp-mc-top { display: flex; align-items: center; gap: 6px; white-space: nowrap; }
.smp-mc-no { font-size: 16px; font-weight: 800; color: #2b4fd8; }
.smp-mc-sub { position: relative; top: 1px; font-size: 13px; color: #6b7280; }
.smp-mc-d { margin-left: auto; color: #2b6df3; font-size: 13px; }
.smp-mc-row { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.smp-mc-chip { height: 22px; padding: 0 8px; border-radius: 11px; background: #eaf1ff; color: #2b6df3; font-weight: 700; display: inline-flex; align-items: center; }
.smp-mc-addr { font-size: 13px; color: #374151; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.smp-flt { overflow: hidden; }
.smp-flt-chips { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); border-bottom: 1px solid #e3e8f0; }
.smp-chip { position: relative; height: 40px; border: 0; background: transparent; font-family: inherit; font-size: 14px; font-weight: 700; color: #18213a; cursor: pointer; }
.smp-chip.smp-sel { color: #2b6df3; }
.smp-chip.smp-sel::after { content: ''; position: absolute; left: 10px; right: 10px; bottom: 0; height: 3px; background: #2b6df3; }
.smp-chip.smp-lock { color: #c3c9d4; cursor: not-allowed; }
.smp-flt-body { padding: 8px 10px; border-bottom: 1px solid #e3e8f0; }
.smp-seg { display: flex; flex-wrap: wrap; gap: 6px; }
.smp-seg button { flex: 1 1 0; min-width: 64px; height: 32px; border: 1px solid #dfe4ec; border-radius: 16px; background: #fff; font-family: inherit; font-size: 13px; color: #374151; cursor: pointer; }
.smp-seg button.smp-on { border-color: #2b6df3; background: #eef4ff; color: #2b6df3; font-weight: 700; }
.smp-flt-view { display: flex; align-items: center; gap: 8px; padding: 6px 10px; }
.smp-seg2 { display: inline-flex; gap: 2px; padding: 2px; border-radius: 7px; background: #eef1f6; }
.smp-seg2.smp-r { margin-left: auto; }
.smp-seg2 button { height: 26px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent; font-family: inherit; font-size: 12px; color: #374151; cursor: pointer; }
.smp-seg2 button.smp-on { background: #2b4fd8; color: #fff; font-weight: 700; }
.smp-tiles { padding: 8px 10px; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.smp-tile { height: 46px; box-sizing: border-box; border-radius: 8px; background: #f6f8fb; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; }
.smp-tile small { font-size: 12px; color: #6b7280; white-space: nowrap; }
.smp-tile b { font-size: 15px; font-weight: 800; font-variant-numeric: tabular-nums; }
.smp-tile.smp-main { background: #57a86b; color: #fff; }
.smp-tile.smp-main small { color: #eaf7ec; }
.smp-tile.smp-bot { background: #eef4ff; }
.smp-tile.smp-bot small { color: #2b4fd8; }
.smp-steps { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); overflow: hidden; }
.smp-steps button { height: 44px; border: 0; border-left: 1px solid #eef1f6; background: #fff; font-family: inherit; font-size: 14px; color: #374151; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 3px; white-space: nowrap; }
.smp-steps button:first-child { border-left: 0; }
.smp-steps button .smp-no { font-size: 13px; color: #2b6df3; }
.smp-steps button.smp-on { background: #2b4fd8; color: #fff; font-weight: 800; }
.smp-steps button.smp-on .smp-no { color: #fff; }
.smp-steps button:disabled { color: #c3c9d4; cursor: not-allowed; }
.smp-steps button:disabled .smp-no { color: #c3c9d4; }
.smp-body { flex: 1 1 auto; min-height: 0; padding: 10px; display: flex; flex-direction: column; gap: 6px; overflow-y: auto; }
.smp-b-head { flex: none; display: flex; align-items: stretch; height: 30px; }
.smp-tabs { display: flex; }
.smp-tabs button { position: relative; height: 30px; padding: 0 12px; border: 0; background: transparent; font-family: inherit; font-size: 15px; color: #6b7280; cursor: pointer; }
.smp-tabs button.smp-on { font-weight: 800; color: #18213a; }
.smp-tabs button.smp-on::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: #18213a; }
.smp-tabs em { font-style: normal; font-weight: 400; color: #6b7280; }
.smp-tbl-btn { margin-left: auto; align-self: center; height: 26px; padding: 0 10px; border: 1px solid #d5dbe6; border-radius: 6px; background: #fff; font-family: inherit; font-size: 12px; font-weight: 700; color: #374151; cursor: pointer; }
.smp-desc { flex: none; height: 36px; box-sizing: border-box; display: flex; align-items: center; gap: 6px; padding: 0 10px; border-radius: 8px; background: #f6f8fb; font-size: 12px; color: #374151; white-space: nowrap; overflow: hidden; }
.smp-trend { flex: none; display: flex; align-items: center; gap: 8px; height: 34px; box-sizing: border-box; padding: 0 10px; border: 1px solid #e3e8f0; border-radius: 8px; background: #f7f9fc; font-size: 13px; white-space: nowrap; }
.smp-trend .smp-up { color: #e03131; } .smp-trend .smp-dn { color: #2b6df3; }
.smp-trim { flex: none; display: flex; align-items: center; gap: 8px; height: 30px; font-size: 12px; color: #374151; font-variant-numeric: tabular-nums; }
.smp-trim button { margin-left: auto; height: 26px; padding: 0 10px; border: 1px solid #2b6df3; border-radius: 6px; background: #eef4ff; color: #2b6df3; font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
.smp-lh, .smp-lr { display: grid; grid-template-columns: 22px minmax(0, 1fr) 56px 50px 66px 82px 22px; column-gap: 4px; align-items: center; padding: 0 10px; white-space: nowrap; }
.smp-lh { flex: none; height: 22px; font-size: 12px; color: #6b7280; }
.smp-lh span { text-align: center; } .smp-lh .smp-r { text-align: right; }
.smp-lr { flex: none; height: 38px; box-sizing: border-box; border: 1px solid #e3e8f0; border-radius: 8px; background: #f7f9fc; font-size: 12px; color: #6b7280; cursor: pointer; font-variant-numeric: tabular-nums; }
.smp-lr > span { text-align: center; }
.smp-lr.smp-on { box-shadow: inset 0 0 0 1.5px #2b6df3; }
.smp-lr.smp-off { opacity: .45; }
.smp-lr.smp-me { background: #fff3f3; border-color: #f3c9c9; cursor: default; }
.smp-lr .smp-nm { display: flex; align-items: center; gap: 5px; min-width: 0; text-align: left; }
.smp-lr .smp-nm b, .smp-lr b.smp-nm { font-size: 13px; color: #18213a; overflow: hidden; text-overflow: ellipsis; }
.smp-lr .smp-tag { flex: none; height: 18px; padding: 0 5px; border-radius: 4px; background: #fff4d6; color: #b7791f; font-size: 12px; font-style: normal; font-weight: 700; display: inline-flex; align-items: center; }
.smp-lr .smp-dot { justify-self: center; width: 8px; height: 8px; border-radius: 50%; }
.smp-lr .smp-v { font-size: 13px; color: #18213a; text-align: right; }
.smp-lr .smp-red { color: #e03131; font-weight: 700; }
.smp-fh { display: flex; flex-direction: column; align-items: center; line-height: 14px; min-width: 0; max-width: 100%; }
.smp-fh > span, .smp-fh small { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.smp-fh small { font-size: 12px; color: #6b7280; }
.smp-hide { display: none !important; }
/* 입력칸 안내 글은 보통 굵기 · 회색 · 작게(시안) — 적은 값만 굵게 */
.smp input::placeholder { font-weight: 400; font-size: 12px; color: #9ca3af; }
.smp-adj-base { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.smp-adj-base .smp-k { color: #6b7280; }
.smp-adj-base > b { margin-left: auto; font-weight: 800; }
.smp-segg { display: inline-flex; background: #f1f3f7; border-radius: 7px; padding: 2px; gap: 2px; }
.smp-segg button { height: 26px; padding: 0 10px; border: 0; border-radius: 6px; font-family: inherit; font-size: 12px; cursor: pointer; background: transparent; color: #6b7280; }
.smp-segg button.smp-on { background: #2b4fd8; color: #fff; font-weight: 700; }
.smp-adj-f { font-size: 12px; color: #6b7280; margin-top: -2px; }
.smp-adj-t { display: flex; flex-direction: column; gap: 4px; }
.smp-adj-th { display: flex; align-items: baseline; gap: 6px; }
.smp-adj-th b { font-size: 14px; font-weight: 800; }
.smp-adj-th small { position: relative; top: 1px; font-size: 12px; color: #6b7280; }
.smp-mini { align-self: center; height: 24px; padding: 0 8px; border: 1px solid #d5dbe6; border-radius: 6px; background: #fff; font-family: inherit; font-size: 12px; font-weight: 700; color: #4b5563; cursor: pointer; }
.smp-adj-th .smp-mini:first-of-type { margin-left: auto; }
.smp-adj-g { display: grid; grid-template-columns: 60px minmax(0, 1fr) 44px 114px; border: 1px solid #e3e8f0; border-radius: 8px; overflow: hidden; font-size: 12px; }
.smp-adj-h { padding: 5px 3px; background: #f7f9fc; color: #374151; font-weight: 700; border-bottom: 1px solid #e3e8f0; text-align: center; line-height: 1.25; display: flex; align-items: center; justify-content: center; letter-spacing: -.3px; }
.smp-adj-l { padding: 6px 2px; white-space: nowrap; letter-spacing: -.4px; border-bottom: 1px solid #eef1f6; color: #374151; font-weight: 700; display: flex; align-items: center; justify-content: center; text-align: center; }
.smp-adj-c { padding: 5px 4px; border-bottom: 1px solid #eef1f6; display: flex; flex-direction: column; justify-content: center; gap: 3px; min-width: 0; }
.smp-adj-auto { display: flex; align-items: baseline; gap: 4px; }
.smp-adj-auto b { font-size: 12px; } .smp-adj-auto small { font-size: 12px; color: #9ca3af; }
.smp-adj-opts { display: flex; flex-wrap: wrap; gap: 3px; }
.smp-adj-r { padding: 5px 4px; border-bottom: 1px solid #eef1f6; display: flex; align-items: center; justify-content: center; gap: 2px; }
.smp-adj-r input { width: 28px; height: 22px; box-sizing: border-box; border: 1px solid #d5dbe6; border-radius: 4px; text-align: center; font-family: inherit; font-size: 12px; padding: 0; }
.smp-adj-r input.smp-money { width: 40px; text-align: right; padding: 0 3px; }
.smp-adj-r small { font-size: 12px; color: #6b7280; }
.smp-rs { width: 14px; height: 22px; border: 0; background: transparent; color: #9ca3af; font-size: 12px; cursor: pointer; }
.smp-adj-x { padding: 5px 4px; border-bottom: 1px solid #eef1f6; display: flex; align-items: center; justify-content: center; }
.smp-lock { font-size: 12px; color: #6b7280; text-align: center; line-height: 1.25; }
.smp-cmp { display: inline-flex; background: #f1f3f7; border-radius: 6px; padding: 2px; gap: 2px; }
.smp-blue { color: #2b6df3; font-size: 12px; }
.smp-adj-sum { padding: 6px 4px; background: #f7f9fc; font-weight: 800; text-align: center; }
.smp-adj-res { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.smp-adj-res > div { background: #f6f8fb; border-radius: 8px; padding: 8px; text-align: center; }
.smp-adj-res small { font-size: 12px; color: #6b7280; } .smp-adj-res b { display: block; font-size: 15px; font-weight: 800; }
.smp-who { flex: none; height: 36px; box-sizing: border-box; display: flex; align-items: center; gap: 3px; padding: 0 5px; border-radius: 8px; background: #f6f8fb; font-size: 12px; letter-spacing: -.5px; white-space: nowrap; overflow: hidden; }
.smp-whok { flex: none; height: 22px; padding: 0 4px; border-radius: 11px; background: #eaf1ff; color: #2b6df3; font-weight: 700; display: inline-flex; align-items: center; margin-left: 3px; }
.smp-evid { flex: none; height: 18px; display: flex; align-items: center; gap: 6px; font-size: 12px; color: #374151; white-space: nowrap; overflow: hidden; }
.smp-evk { flex: none; height: 18px; padding: 0 5px; border-radius: 4px; background: #eaf1ff; color: #2b6df3; font-weight: 700; display: inline-flex; align-items: center; }
.smp-llh, .smp-llr { display: grid; grid-template-columns: 26px minmax(0, 1fr) 38px 56px 42px 34px 82px; column-gap: 4px; align-items: center; padding: 0 10px 0 8px; white-space: nowrap; }
.smp-llh { flex: none; height: 22px; font-size: 12px; color: #6b7280; }
.smp-llh span { text-align: center; }
.smp-llr { flex: none; width: 100%; height: 38px; box-sizing: border-box; border: 1px solid #e3e8f0 !important; border-radius: 9px !important; background: #f7f9fc; font-family: inherit; font-size: 12px; color: #374151; text-align: center; cursor: pointer; font-variant-numeric: tabular-nums; }
.smp-llr.smp-me { background: #fff3f3; border-color: #f5c2c2 !important; }
.smp-llr.smp-on { border-color: #2b6df3 !important; }
.smp-rk { justify-self: center; display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: #2b4fd8; color: #fff; font-size: 12px; font-weight: 800; line-height: 1; }
.smp-pin { position: relative; justify-self: center; width: 20px; height: 25px; }
.smp-pin b { position: absolute; left: 0; top: 3px; width: 20px; text-align: center; font-size: 12px; font-weight: 800; line-height: 14px; color: #fff; }
.smp-lnm { text-align: left; font-size: 13px; color: #18213a; overflow: hidden; text-overflow: ellipsis; }
.smp-lsc { font-size: 13px; color: #18213a; }
.smp-llr .smp-r, .smp-llh .smp-r { text-align: right; }
.smp-llr b.smp-r { font-size: 13px; color: #18213a; }
.smp-lpd { display: grid; grid-template-columns: 52px minmax(0, 1fr) 80px 40px 40px; gap: 6px 6px; align-items: center; font-size: 12px; font-variant-numeric: tabular-nums; }
.smp-lpd > span:nth-child(-n+5) { color: #6b7280; border-bottom: 1px solid #e3e8f0; padding-bottom: 6px; }
.smp-lpp { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.smp-lpd .smp-r { text-align: right; }
.smp-lps { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; padding-top: 8px; border-top: 1px solid #e3e8f0; font-size: 13px; }
.smp-lps small { color: #6b7280; font-size: 12px; }
/* 옮겨 온 손품조사 칸 — 좁은 판에 맞춘다 */
.smp-slot :deep(.adp-dm-block.boxed), .smp-slot :deep(.adp-mkt-block) { margin: 0; padding: 0; border: 0; box-shadow: none; background: transparent; }
.smp-slot :deep(table) { max-width: 100%; }
.smp-no-conc :deep(.son-conc-block) { display: none !important; }
/* ④보정 — 빌라 · 호실 개별성 두 칸을 위아래로, 기준가 두 칸도 위아래로(좁은 판) */
.smp-slot :deep(.cmp-two.pair), .smp-slot :deep(.cmp-bases) { display: flex !important; flex-direction: column !important; gap: 8px !important; grid-template-columns: none !important; }
.smp-slot :deep(.cmp-two.pair > *), .smp-slot :deep(.cmp-bases > *) { width: auto !important; max-width: none !important; min-width: 0 !important; }
.smp-slot :deep(.cmp-zone-guide) { white-space: normal; }
.smp-only-conc :deep(#sonAskSlot) > :not(.son-conc-block) { display: none !important; }
.smp-only-conc :deep(.son-conc-block) { display: block !important; }
.smp-stitle { flex: none; display: flex; align-items: baseline; gap: 8px; height: 30px; padding: 5px 2px 0; box-sizing: border-box; white-space: nowrap; }
.smp-stitle b { font-size: 15px; font-weight: 800; }
.smp-stitle .smp-area { position: relative; top: 1px; font-size: 13px; font-weight: 700; color: #2b4fd8; }
.smp-stitle small { position: relative; top: 1px; font-size: 12px; color: #6b7280; }
.smp-dm { display: grid; gap: 8px 6px; }
.smp-dmc { position: relative; border: 1px solid #e3e8f0; border-radius: 8px; background: #fff; padding: 7px 6px; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 3px; min-width: 0; }
.smp-dmc.smp-lit { border-color: #f0b4b4; background: #fff5f5; }
.smp-dmh { display: inline-flex; align-items: center; gap: 2px; font-size: 13px; font-weight: 800; letter-spacing: -.6px; white-space: nowrap; }
.smp-dmh i { display: inline-grid; place-items: center; width: 13px; height: 13px; border: 1px solid #9ca3af; border-radius: 50%; font-size: 9px; font-style: normal; color: #6b7280; }
.smp-dmc em { font-style: normal; font-size: 12px; color: #6b7280; line-height: 1.3; letter-spacing: -.3px; }
.smp-dmc b { margin-top: auto; font-size: 15px; font-weight: 800; white-space: nowrap; font-variant-numeric: tabular-nums; }
.smp-dmc b small { font-size: 12px; font-weight: 700; color: #6b7280; margin-left: 2px; }
.smp-dml { font-size: 12px; color: #6b7280; line-height: 1.3; white-space: nowrap; letter-spacing: -.5px; }
.smp-dmin { margin-top: auto; width: 64px; height: 26px; box-sizing: border-box; border: 1px solid #2b6df3; border-radius: 6px; text-align: right; padding: 0 6px; font-family: inherit; font-size: 14px; font-weight: 800; color: #18213a; }
.smp-nv { display: inline-flex; align-items: center; gap: 2px; height: 20px; padding: 0 6px !important; border: 1px solid #dde3ee !important; border-radius: 999px !important; background: #fff; color: #6b7280; font-family: inherit; font-size: 12px; cursor: pointer; white-space: nowrap; }
.smp-ops { border-color: #f5c2c2; }
.smp-opsk { position: absolute; right: 6px; top: -9px; height: 16px; padding: 0 4px; border-radius: 3px; background: #fdecec; color: #e03131; font-size: 12px; font-weight: 700; line-height: 16px; }
.smp-op { border: 1px solid #e3e8f0; border-radius: 8px; padding: 8px 10px; font-size: 13px; line-height: 1.5; display: flex; flex-direction: column; gap: 2px; align-items: center; text-align: center; }
.smp-msg { margin: 8px 0; text-align: center; font-size: 13px; color: #9ca3af; }
.smp-msg.smp-err { color: #e03131; }
.smp-detail { position: absolute; left: 494px; top: 12px; bottom: 12px; width: 400px; z-index: 790; background: #fff; border: 1px solid #e3e8f0; border-radius: 12px; box-shadow: 0 10px 28px rgba(17, 24, 39, .22); display: flex; flex-direction: column; overflow: hidden; }
.smp-d-head { position: relative; flex: none; padding: 10px 40px 10px 12px; border-bottom: 1px solid #eef1f6; }
.smp-d-t { display: flex; align-items: center; gap: 8px; }
.smp-d-t b { font-size: 16px; font-weight: 800; }
.smp-d-copy { height: 22px; padding: 0 8px; border: 1px solid #d5dbe6; border-radius: 11px; background: #fff; color: #2b4fd8; font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
.smp-d-head small { font-size: 12px; color: #6b7280; }
.smp-d-x { position: absolute; right: 8px; top: 8px; width: 28px; height: 28px; border: 0; background: transparent; font-size: 22px; line-height: 1; color: #374151; cursor: pointer; }
.smp-d-tabs { flex: none; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border-bottom: 1px solid #e3e8f0; }
.smp-d-tabs button { position: relative; height: 40px; border: 0; background: transparent; font-family: inherit; font-size: 15px; color: #6b7280; cursor: pointer; }
.smp-d-tabs button.smp-on { font-weight: 800; color: #18213a; }
.smp-d-tabs button.smp-on::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: #18213a; }
.smp-d-tabs button:disabled { color: #c3c9d4; cursor: not-allowed; }
.smp-d-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 12px; }
.smp-d-body > .smp-seg2 { align-self: flex-start; }
.smp-d-last { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; padding: 10px 12px; border: 1px solid #e3e8f0; border-radius: 10px; }
.smp-d-last > b { font-size: 18px; font-weight: 800; text-align: right; }
.smp-d-last small { font-size: 12px; color: #6b7280; }
.smp-d-areas { display: flex; flex-direction: column; border: 1px solid #e3e8f0; border-radius: 10px; overflow: hidden; }
.smp-d-areas > b { padding: 10px 12px; font-size: 16px; font-weight: 800; }
.smp-d-area { display: grid; grid-template-columns: 1fr auto; gap: 8px; padding: 10px 12px; border-top: 1px solid #eef1f6; }
.smp-d-area > span { display: grid; grid-template-columns: auto auto auto; gap: 3px 8px; align-items: center; justify-items: end; font-size: 12px; font-variant-numeric: tabular-nums; }
.smp-d-area .smp-k { font-style: normal; font-size: 12px; font-weight: 700; padding: 0 4px; border-radius: 3px; }
.smp-d-area .smp-k.매매 { background: #2b6df31a; color: #2b6df3; } .smp-d-area .smp-k.전세 { background: #e8590c1a; color: #e8590c; } .smp-d-area .smp-k.월세 { background: #2f9e441a; color: #2f9e44; }
.smp-d-area .smp-none { grid-column: span 2; color: #9ca3af; }
.smp-d-list { display: flex; flex-direction: column; font-size: 13px; font-variant-numeric: tabular-nums; }
.smp-dl-h, .smp-dl-r { display: grid; grid-template-columns: 60px 40px minmax(0, 1fr) 60px 70px; gap: 6px; align-items: center; padding: 7px 4px; border-bottom: 1px solid #f1f3f7; }
.smp-dl-h { font-size: 12px; color: #6b7280; }
.smp-dl-r .smp-r, .smp-dl-h .smp-r { text-align: right; }
.smp-dl-r .smp-fh { align-items: flex-end; }
.smp-table { position: absolute; left: 12px; top: 12px; bottom: 12px; right: 84px; z-index: 900; background: #fff; border: 1px solid #e3e8f0; border-radius: 12px; box-shadow: 0 10px 28px rgba(17, 24, 39, .22); display: flex; flex-direction: column; overflow: hidden; }
.smp-t-top { flex: none; display: flex; align-items: center; gap: 10px; height: 52px; padding: 0 12px; border-bottom: 1px solid #e3e8f0; }
.smp-t-top > b { font-size: 15px; font-weight: 800; }
.smp-t-top .smp-ho { height: 28px; padding: 0 10px; border: 1px solid #d5dbe6; border-radius: 6px; background: #fff; font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
.smp-t-top .smp-ho.smp-on { border-color: #2b6df3; color: #2b6df3; background: #eef4ff; }
.smp-t-top .smp-note { font-size: 12px; color: #6b7280; }
.smp-t-x { margin-left: auto; height: 32px; padding: 0 12px; border: 1px solid #d5dbe6; border-radius: 8px; background: #fff; font-family: inherit; font-size: 14px; font-weight: 700; color: #4b5563; cursor: pointer; }
.smp-t-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; }
table { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
th { position: sticky; top: 0; z-index: 1; background: #f6f8fb; border-bottom: 1px solid #e3e8f0; padding: 6px 10px; font-size: 12px; font-weight: 700; color: #6b7280; white-space: nowrap; text-align: center; vertical-align: middle; }
th small, td small { display: block; font-size: 12px; font-weight: 400; color: #6b7280; }
td { padding: 6px 10px; border-bottom: 1px solid #f1f3f7; white-space: nowrap; text-align: center; vertical-align: middle; }
td b { font-size: 13px; font-weight: 800; }
th.smp-r, td.smp-r { text-align: right; }
th.smp-l, td.smp-l { text-align: left; }
td.smp-est, td.smp-est small { color: #9ca3af; }
td small.smp-up { color: #e03131; } td small.smp-dn { color: #2b6df3; }
tr.smp-off { opacity: .45; }
.smp-chip-red { margin-left: 6px; height: 18px; padding: 0 5px; border-radius: 4px; background: #fdecec; color: #e03131; font-size: 12px; font-style: normal; font-weight: 700; }
.smp-links { display: inline-flex; gap: 3px; }
.smp-ab { width: 22px; height: 22px; padding: 0; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; font-family: inherit; font-size: 12px; font-weight: 800; line-height: 1; cursor: pointer; }
.smp-ab.smp-n { color: #03a94d; } .smp-ab.smp-p { color: #2f5bea; }
</style>
