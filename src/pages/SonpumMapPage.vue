<script setup lang="ts">
// 손품조사1 — 손품 지도 화면(2026-12-03 시안 D안 https://claude.ai/artifact/Ft3Xz8byjusv8sr3Yxcyi5 그대로).
// 오른쪽은 지도 한 장, 왼쪽 판에 사건 카드 · 조건 · 결론 칸 · 단계(①입지 ②수급 ③시세 ④보정 ⑤호가 ⑥결론) · 단계 내용.
// 지도 · 자료(실거래 · 위치 · 엘베 · 공시가 · 낙찰)는 실거래분석 화면(SonpumPricePage)을 엔진으로 그대로 쓴다(shell) — 숫자가 손품조사와 같다.
// 단계별로 실제 자료를 잇는 중: 1단계 = ③시세. 아직 잇지 않은 단계는 잠가 둔다(빈 값 · 지어낸 값을 보이지 않으려고).
import { letterDongName } from '../utils/addressName';
import { pickBuildYear } from '../services/buildYearRule';
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from 'vue';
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
import AgencyTable from '../components/AgencyTable.vue';
import InfoTip from '../components/InfoTip.vue';
import PhotoGrid from '../components/PhotoGrid.vue';
import PhotoCountMark from '../components/PhotoCountMark.vue';
import chevronDownIcon from '../assets/icones/chevron-down (1).png';
import { placeRatioLabel, walkMinOf } from '../services/complexCompare';
import RangeInputBox from '../components/RangeInputBox.vue';
import type { TipRow } from '../services/tipRows';
import type { SonPriceOut } from '../services/priceAnalysis';
import { resolveRegionFromAddress } from '../services/regionResolver';
import { REGION_GROUPS } from '../services/regionCodes';
import { fetchDongTradeDetails, fetchDongNewVilla, tradeWindowOf, type DongTradeDetailRow } from '../services/publicDataApi';
import { browserCacheGet, browserCachePut } from '../services/browserCache';
import { demandPassText, demandTip, dec1 } from '../services/demandGrade';
import { useAuthStore } from '../stores/authStore';
import { getBuildingFacts } from '../services/buildingFacts';
import { loadHitsByKeys } from '../services/agentRemote';
import { isAdminEmail } from '../services/accessControl';

provide('sonApp', false);
// ④보정 · ⑤호가 · ⑥결론 — 지금 손품조사 화면(AuctionDetailPage)을 안 보이게 띄우면, 그 칸들이 이 화면의 자리(#sonUnitSlot · #sonAskSlot)로 옮겨 그려진다.
// 계산 · 저장(물건 문서 surveyForm)은 손품조사와 같다. 보정 기준가는 지도 엔진(시세)이 sonPriceOut 으로 건넨다
provide('sonpumMode', true);
provide('sonBaseDefault', 'med');
provide('sonRoomDefault', '3');   // 방수 기본 3룸(고른 적 없을 때, 저장 안 함)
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
// ===== 지역으로(시세분석 · 2026-12-07 사용자) — 기준 물건 없이 고른 동 전체. 웹이 'son.region'({ address, kind, label })에 적고 'son:region' 으로 알린다. 비어 있으면 물건으로
type RgPick = { address: string; kind: CasePropertyType; label: string; mode?: 'region' | 'addr' };   // mode 'addr' — 주소를 직접 적어 조회(기준 물건은 그 주소, 물건 문서는 없음)
const parseRg = (v: string): RgPick | null => { try { const o = JSON.parse(v || 'null') as RgPick | null; return o && typeof o.address === 'string' ? o : null; } catch { return null; } };   // address 가 '' 이면 아직 지역을 안 고른 것
const rgPick = ref<RgPick | null>(parseRg(readLS('son.region')));
const onRegionPick = (e: Event) => { rgPick.value = parseRg(String((e as CustomEvent<string>).detail ?? '')); };
window.addEventListener('son:region', onRegionPick);
onBeforeUnmount(() => window.removeEventListener('son:region', onRegionPick));
// 시세분석(시장분석 쪽)에서 조회가 끝나면 알림 — 웹이 'ta:toast' 를 받아 띄운다(2026-12-07 사용자 '다 되면 조회되었습니다'). 물건 화면의 손품조사는 알리지 않는다
watch(() => !!engine.value?.loading, (v, old) => { if (old && !v && document.body.classList.contains('son1-on')) window.dispatchEvent(new CustomEvent('ta:toast', { detail: { text: engine.value?.errorMsg ? '조회하지 못했습니다.' : '조회되었습니다.', tone: engine.value?.errorMsg ? 'error' : 'success' } })); });
const isRg = computed(() => !!rgPick.value && rgPick.value.mode !== 'addr');   // 지역으로(동 전체)
const isAddr = computed(() => !!rgPick.value && rgPick.value.mode === 'addr');   // 주소 입력 — 선정물건이 아닌 주소(2026-12-07 사용자 '시세분석은 입력하는 거야')
const noItem = computed(() => !!rgPick.value);   // 물건 문서가 없는 조회(지역 · 주소) — ①입지 · ④~⑥ · 저장이 없다
/** 지역으로 — 유형(연립다세대 · 아파트 · 오피스텔)은 필터 칩으로 고르고 [조회]를 눌러야 걸린다. 고르는 값 · 조회는 웹 조회 카드가 맡는다('son:kind' · 'son:go') */
const rgKindPick = ref<CasePropertyType>(rgPick.value?.kind ?? 'villa');
watch(rgPick, (v) => { if (v) rgKindPick.value = v.kind; });
const pickRgKind = (k: CasePropertyType) => { rgKindPick.value = k; window.dispatchEvent(new CustomEvent('son:kind', { detail: k })); };
const goRegion = () => { window.dispatchEvent(new CustomEvent('son:go')); };
const KIND_WORD: Record<CasePropertyType, string> = { apt: '아파트', officetel: '오피스텔', villa: '다세대' } as Record<CasePropertyType, string>;
const auction = computed<AuctionDetail | null>(() => (rgPick.value
  ? !rgPick.value.address ? null : ({ id: `${rgPick.value.mode === 'addr' ? 'addr' : 'region'}:${rgPick.value.kind}:${rgPick.value.address}`, address: rgPick.value.address, propertyType: KIND_WORD[rgPick.value.kind] ?? '다세대' } as AuctionDetail)
  : auctions.value.find((a) => a.id === pickId.value) ?? null));
const onPick = (e: Event) => { const v = (e as CustomEvent<string>).detail; if (v) pickId.value = v; };
window.addEventListener('son:pick', onPick);
onBeforeUnmount(() => window.removeEventListener('son:pick', onPick));
const kindOf = (t: string): CasePropertyType => (/아파트/.test(t) ? 'apt' : /오피스텔/.test(t) ? 'officetel' : 'villa');
const kind = computed<CasePropertyType>(() => (rgPick.value ? rgPick.value.kind : kindOf(auction.value?.propertyType ?? '')));
/** 화면 글에 쓰는 유형 이름 — 아파트 · 오피스텔도 같은 화면을 쓴다(2026-12-07) */
const kindWord = computed(() => (kind.value === 'apt' ? '아파트' : kind.value === 'officetel' ? '오피스텔' : '빌라'));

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
// 고른 단계 · 시세 탭은 이 브라우저에 남긴다 — 새로고침 · 새 창 · 다른 물건에서도 그 자리(2026-12-06 사용자 '리프레시하면 그 자리')
const STEP_KEY = 'smp.step'; const PTAB_KEY = 'smp.pTab';
const step = ref<Step>((() => { try { const v = localStorage.getItem(STEP_KEY) as Step | null; return v && ['loc', 'demand', 'price', 'adj', 'ask', 'conc'].includes(v) ? v : 'loc'; } catch { return 'loc'; } })());
watch(step, (v) => { if (noItem.value) return; try { localStorage.setItem(STEP_KEY, v); } catch { /* 이 창에서만 */ } });
watch(noItem, (rg) => { if (rg && !['demand', 'price'].includes(step.value)) step.value = 'price'; }, { immediate: true });   // 지역으로 — ②수급 · ③시세만(①입지는 기준 물건의 순위, ④~⑥은 물건 문서)
/** 결론 칸에서 지금 켜진 칸 — ① 입지순위 · ② 거래 회전율 · ③~⑥ 예상 매도가(머문다) */
const tileOn = computed(() => (step.value === 'loc' ? 'loc' : step.value === 'demand' ? 'turn' : 'price'));
const stepsShown = computed(() => (noItem.value ? STEPS.filter((x) => x[0] === 'demand' || x[0] === 'price') : STEPS.filter((x) => x[0] !== 'conc' || isOps.value)));
watch(isOps, (ops) => { if (!ops && step.value === 'conc') step.value = 'loc'; }, { immediate: true });   // 결론은 운영진만 — 남겨 둔 단계가 결론이면 입지로

// ===== 조건 — 거래 · 기간 · 반경 · 엘베 · 층 · 방수 · 기준. 고르면 바로 걸러진다(조회 · 저장 단추 없음, 엔진이 물건에 저장) =====
type Sel = 'deal' | 'period' | 'radius' | 'elev' | 'floor' | 'room' | 'basis' | 'kind' | 'area';
/* 필터 판 열림 · 고른 칩 — 이 브라우저에 남겨 F5 해도 그대로(2026-12-05 사용자 '필터 박스 닫지 마') */
const FLT_KEY = 'smp.flt2';   // 2026-12-07 열쇠를 바꿔 모두 '펼침'에서 다시 시작(사용자 '일단 펼쳐 놓는 게 맞다') — 그 뒤 접으면 기억한다
const fltSaved = (() => { try { return JSON.parse(localStorage.getItem(FLT_KEY) || 'null') as { open?: boolean; sel?: string } | null; } catch { return null; } })();
const sel = ref<Sel | ''>('deal');   // 늘 '거래' 칩으로 시작(2026-12-10 사용자) — 열림 · 닫힘만 기억한다
const fltOpen = ref(fltSaved ? !!fltSaved.open : true);   // 처음엔 열어 둔다(2026-12-05 사용자)
watch([fltOpen, sel], ([o, k]) => { try { localStorage.setItem(FLT_KEY, JSON.stringify({ open: o, sel: k })); } catch { /* 이 창에서만 */ } });
/** 필터 판 아래 안내 — 고른 값을 한 줄로(2026-12-05 사용자 '전부 필터에 짧게'). 기준은 따로 글이 있어 뺀다 */
const fltHint = computed(() => {
  const f = fv.value; const e = E.value; if (!f || !e) return '';
  const d = f.d as SearchFilter;
  switch (sel.value) {
    case 'deal': return `${f.deal} 실거래만 보여 줍니다.`;
    case 'period': { const p = PERS.find((x) => x[0] === e.viewMonths); return p ? `실거래 데이터 ${p[1]}을 보여 줍니다.` : ''; }
    case 'radius': return Number(d.range) === -1 ? '동 전체 실거래를 보여 줍니다.' : `${RADII.find((x) => x[0] === Number(d.range))?.[1] ?? ''} 반경 실거래를 보여 줍니다.`;
    case 'elev': return d.elev === 'yes' ? `승강기 있는 ${kindWord.value}만 보여 줍니다.` : d.elev === 'no' ? `승강기 없는 ${kindWord.value}만 보여 줍니다.` : '승강기 유무 상관없이 보여 줍니다.';
    case 'floor': return d.floorLv ? `${d.floorLv === 5 ? '5층 이상' : `${d.floorLv}층`} 실거래만 보여 줍니다.` : d.floor === 'same' ? '같은 층 실거래만 보여 줍니다.' : '층 상관없이 보여 줍니다.';
    case 'area': return [...(d.area || []), ...(d.year || [])].some((x) => x != null) ? '적은 전용 · 건축 범위만 보여 줍니다.' : '면적 · 연식 상관없이 보여 줍니다.';
    case 'room': return room.value ? `${room.value.label} 세대구성 기준 입지조건 · 입지 순위를 보여 줍니다.` : '방수를 고르면 입지조건 · 입지 순위가 바뀝니다.';
    default: return '';
  }
});
const pickChip = (k: Sel) => { if (fltOpen.value && sel.value === k) { fltOpen.value = false; return; } sel.value = k; fltOpen.value = true; };
const toggleFlt = () => { if (fltOpen.value) { fltOpen.value = false; return; } if (!sel.value) sel.value = 'basis'; fltOpen.value = true; };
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
    elev: d.elev === 'yes' ? '있음' : d.elev === 'no' ? '없음' : '전체', floor: d.floor === 'same' ? '같은층' : d.floorLv ? (d.floorLv === 5 ? '5층 이상' : `${d.floorLv}층`) : '전체',
    basis: d.mode === 'sim' ? `유사도 ${d.sim}%` : '직접범위', d,
  };
});
/** 걸려 있는 필터 — 칩 글자 오른쪽 위 파란 점(숫자 대신, 12-03 사용자 '매매를 골랐으면 거기도 점'). 거래 · 기간 · 기준은 늘 걸려 있고, 반경은 동전체가 아니면, 엘베 · 층은 전체가 아니면, 방수는 골랐으면 */
const fltMod = computed<Record<string, boolean>>(() => {
  const e = E.value; if (!e) return {} as Record<string, boolean>;
  const d = e.sfDraft as SearchFilter;
  return { deal: !!d.kind, period: Number(e.viewMonths) > 0, radius: Number(d.range) > 0, elev: d.elev != null, floor: d.floor != null || !!d.floorLv,
    room: !!detEngine.value?.selectedRoomType, basis: !!d.mode, kind: true, area: [...(d.area || []), ...(d.year || [])].some((x) => x != null) };   // 면적(지역) — 전용 · 건축 직접범위를 적었을 때만 점
});
const chipKeys = computed<Sel[]>(() => (isRg.value ? ['deal', 'period', 'kind', 'area', 'elev', 'floor'] : isAddr.value ? ['deal', 'period', 'kind', 'radius', 'elev', 'floor', 'basis'] : ['deal', 'period', 'radius', 'elev', 'floor', 'room', 'basis']));   // 지역으로 — 동 전체라 반경이 없고, 기준 물건이 없어 방수 · 기준도 없다
watch([noItem, chipKeys], () => { if (sel.value && !chipKeys.value.includes(sel.value as Sel)) sel.value = 'deal'; }, { immediate: true });
const chips = computed(() => chipKeys.value.map((k) => ({
  k, t: ({ deal: '거래', period: '기간', radius: '반경', elev: '엘베', floor: '층', room: '방수', basis: '기준', kind: '유형', area: '면적' } as Record<Sel, string>)[k],
  lock: false, mod: !!fltMod.value[k],
})));
const meArea = computed(() => Number(E.value?.me?.areaM2) || 0);
const meYear = computed(() => Number(E.value?.me?.year) || 0);
/* 기본값(2026-12-10 사용자) — 실거래가 · 준공년 · 평. 이 세 단추는 브라우저에 남는 값이라 한 번도 고른 적 없을 때만 기본값을 넣고, 초기화하면 기본값으로 */
const VIEW_DEF = () => { tmVal.value = 'price'; tmYear.value = 'built'; areaUnit.value = 'py'; };
try { if (localStorage.getItem('tm.val') == null) tmVal.value = 'price'; if (localStorage.getItem('son.areaUnit') == null) areaUnit.value = 'py'; } catch { /* 이 창에서만 */ }
let viewPrev: [typeof tmVal.value, typeof tmYear.value, typeof areaUnit.value] | null = null;   // 초기화 5초 안에 다시 누르면 필터처럼 단추도 되돌린다
const resetFlt = () => {
  const undoing = !!E.value?.undoSnap; E.value?.reset();
  if (undoing) { if (viewPrev) [tmVal.value, tmYear.value, areaUnit.value] = viewPrev; viewPrev = null; return; }
  viewPrev = [tmVal.value, tmYear.value, areaUnit.value]; VIEW_DEF();
};
// 유사도 막대 — 웹 필터 부품(SimRangeBox)과 같은 움직임: 끄는 동안 글만 따라가고, 놓은 뒤 0.25초에 적용
const simLive = ref<number | null>(null); let simT = 0;
const simD = computed(() => simLive.value ?? fv.value?.d.sim ?? 80);
const simSet = (v: number) => { simLive.value = v; window.clearTimeout(simT); simT = window.setTimeout(() => { const e = E.value; simLive.value = null; if (e) setDraft({ sim: v, ...(e.sfSimRange(v) as object) } as Partial<SearchFilter>); }, 250); };
const simText = computed(() => { const e = E.value; if (!e) return ''; const r = e.sfSimRange(simD.value) as { area: [number, number]; year: [number, number] }; return `전용 ${areaUnit.value === 'py' ? `${(r.area[0] / PY).toFixed(1)}~${(r.area[1] / PY).toFixed(1)}평` : `${r.area[0]}~${r.area[1]}㎡`} · 건축 ${r.year[0]}~${r.year[1]}년`; });   // 면적 → 전용, 평 · ㎡ 단추 따라(2026-12-06 사용자)
/** 직접범위 ± 글 — '전용 ±1.4평 · 건축 ±5년'. 양쪽이 다르면 '−1.6 +1.4평'(내 물건 값 기준, 평 · ㎡ 단추 따라) */
const pmText = (lo: number | null, hi: number | null, base: number, unit: string, f: (x: number) => string) => {
  if (lo == null || hi == null || !base) return '';
  const dn = base - lo; const up = hi - base;
  return f(dn) === f(up) ? `±${f(up)}${unit}` : `−${f(dn)} +${f(up)}${unit}`;
};
const rangePm = computed(() => {
  const d = fv.value?.d; if (!d) return '';
  const py = areaUnit.value === 'py'; const a = (d.area ?? [null, null]) as [number | null, number | null]; const y = (d.year ?? [null, null]) as [number | null, number | null];
  const r1 = (x: number) => String(Math.round(Math.max(0, x) * 10) / 10);
  const area = pmText(a[0] == null ? null : py ? a[0] / PY : a[0], a[1] == null ? null : py ? a[1] / PY : a[1], py ? meArea.value / PY : meArea.value, py ? '평' : '㎡', r1);
  const year = pmText(y[0], y[1], meYear.value, '년', (x) => String(Math.round(Math.max(0, x))));
  return [area && `전용 ${area}`, year && `건축 ${year}`].filter(Boolean).join(' · ');
});
/** 직접범위 전용 상자 — 저장은 늘 ㎡(fv.d.area), 평 단추면 평으로 보이고 적은 평을 ㎡ 로 바꿔 저장(2026-12-06 사용자) */
const areaBox = computed(() => {
  const a = (fv.value?.d.area ?? [null, null]) as [number | null, number | null]; const m = meArea.value; const py = areaUnit.value === 'py';
  const r1 = (x: number) => Math.round(x * 10) / 10; const f = (x: number | null) => (x == null ? null : py ? r1(x / PY) : x);
  const lo = f(a[0]); const hi = f(a[1]);
  return { label: py ? '전용평' : '전용㎡', min: py ? Math.floor(20 / PY) : 20, max: py ? Math.ceil(150 / PY) : 150, lo, hi, base: py ? m / PY : m,
    loText: lo == null ? '' : String(lo), hiText: hi == null ? '' : String(hi), baseText: py ? (m / PY).toFixed(1) : String(Number((Math.floor(m * 100 + 1e-6) / 100).toFixed(2))),
    sub: a[0] != null && a[1] != null ? (py ? `${a[0]}~${a[1]}㎡` : `${Math.round(a[0] / PY)}~${Math.round(a[1] / PY)}평`) : '',
    set: (l: number | null, h: number | null) => { const back = (x: number | null, was: number | null) => (x == null ? null : !py ? x : x === f(was) ? was : Math.round(x * PY * 100) / 100); setDraft({ area: [back(l, a[0]), back(h, a[1])] }); } };   // 안 건드린 쪽은 원래 ㎡ 그대로(평 → ㎡ 왕복으로 몇 소수 어긋나지 않게)
});
const YEAR_NOW = new Date().getFullYear();
const descText = computed(() => {
  const f = fv.value; if (!f) return '';
  return [step.value === 'price' && pTab.value === 'auc' ? '낙찰 → 매도' : f.deal, `최근 ${f.period}`, f.radius === '동전체' ? '동전체' : `반경 ${f.radius}`, f.elev !== '전체' ? `엘베 ${f.elev}` : '', f.floor !== '전체' ? f.floor : '', f.basis].filter(Boolean).join(' · ');
});

// ===== ③ 시세 — 고른 거래(엔진의 목록) =====
// 전체 목록(shownRows) — 엔진의 listRows 는 '더 보기' 전 10건으로 잘려 있다
const rows = computed<PriceRow[]>(() => (E.value?.shownRows ?? []) as PriceRow[]);
const live = computed<PriceRow[]>(() => rows.value.filter((r) => !E.value?.isOff(r)));
/** 시세 기준 묶음(빌라) — 상세 엔진의 같은 지번 · 유사빌라 계산(sonFinal). 아파트 · 지역 조회는 없음 */
type Fin = { basis: 'same' | 'sim'; n: number; rawPy: number; raw: number; unit: number; value: number; otherPy: number; other: number; otherN: number };
const fin = computed<Fin | null>(() => (isRg.value ? null : ((detEngine.value?.sonFinal as Fin | null) ?? null)));
const isSameRow = (r: PriceRow) => !!r.same || (!!E.value?.lot && r.jibun === String(E.value.lot));
/** 목록 두 묶음 — 같은 지번 먼저, 유사빌라 다음(제외한 줄도 그 묶음에 남는다) */
const dealGroups = computed(() => {
  const f = fin.value; const same = rows.value.filter(isSameRow); const sim = rows.value.filter((r) => !isSameRow(r));
  if (!f) return [{ k: 'all', t: '', sub: '', base: true, rows: rows.value }];
  const lotName = same[0] ? bldNameOf(same[0].jibun, same[0].name) : '';
  // 건수는 위 칸과 같게 계산에 넣은 것만, 제외한 줄은 따로(한 화면 숫자 맞춤)
  const cnt = (xs: PriceRow[]) => { const off = xs.filter((r) => E.value?.isOff(r)).length; return `${(xs.length - off).toLocaleString('ko-KR')}건${off ? ` · 제외 ${off.toLocaleString('ko-KR')}` : ''}`; };
  return [
    { k: 'same', t: `동일지번 ${cnt(same)}`, sub: [String(E.value?.lot ?? ''), lotName].filter(Boolean).join(' '), base: f.basis === 'same', rows: same },
    { k: 'sim', t: `유사빌라 ${cnt(sim)}`, sub: '', base: f.basis === 'sim', rows: sim },
  ];
});
/** 상자 두 개 — 기준 상자가 위. 선정물건 줄은 동일지번 거래가 있으면 그 상자, 없으면 유사빌라 상자 맨 위 */
const dealBoxes = computed(() => {
  const f = fin.value; if (!f) return [];
  const gs = dealGroups.value.filter((g) => g.k === 'same' || g.k === 'sim');
  const sameHas = gs.some((g) => g.k === 'same' && g.rows.length);
  const out = gs.map((g) => {
    const live = g.rows.filter((r) => !E.value?.isOff(r)); const off = g.rows.length - live.length;
    const py = med(live.map((r) => r.perPy));
    const nm = g.k === 'same' ? '동일지번' : '유사빌라';
    return { k: g.k, base: g.base, n: live.length, t: `${nm}${live.length ? ` ${live.length.toLocaleString('ko-KR')}건` : ''}`,
      sub: [g.k === 'same' ? g.sub : '', off ? `제외 ${off.toLocaleString('ko-KR')}` : ''].filter(Boolean).join(' · '), py: py ? `${man(py)}/평` : '', rows: g.rows,
      me: !isRg.value && (g.k === 'same' ? sameHas : !sameHas) };
  });
  return out.sort((a, b) => Number(b.base) - Number(a.base));
});
const setBasis = (k: 'same' | 'sim') => { detEngine.value?.setSonBasis?.(k); };
/** ④ 보정 — 같은 지번 거래마다(제외 안 한 것) 그 호실 ↔ 내 호실 */
const SAME_WHY = ['층', '복층', '욕실', '향'] as const;
const sameAdjRows = computed(() => {
  const X = detEngine.value; const e = E.value; if (!X || !e) return [];
  return live.value.filter(isSameRow).map((r) => {
    const key = String(e.rowKey(r)); const pct = Number(X.sameAdjPct(key)) || 0;
    return { key, t: `${ymd(r.contractDate)} · ${r.floorNo}층`, s: [hoList(r), areaTx(r.areaM2)].filter(Boolean).join(' · '), why: X.sameWhy(key) as string[], pct, py: r.perPy, adj: r.perPy * (1 + pct / 100) };
  });
});
const sameAdjTx = computed(() => { const f = fin.value; if (!f || !(f.rawPy > 0)) return '0%'; const p = (f.unit / f.rawPy - 1) * 100; return Math.abs(p) < 0.05 ? '0%' : `${p > 0 ? '+' : '−'}${Math.abs(p).toFixed(1)}%`; });
const sameFormula = computed(() => { const f = fin.value; return f ? `보정 뒤 평단가 중간값 ${man(f.unit)} × ${myPy.value.toFixed(2)}평 = ${won(f.value)}` : ''; });
const adjOpen = ref(false);
const myPy = computed(() => Number(E.value?.myPy) || 0);
const kindNow = computed<string>(() => fv.value?.deal ?? '매매');
/** 예상가 = 고른 거래 평단가의 중간값 × 내 전용평(평균 아님, 12-03 결정). 범위 = 평단가 아래 1/4 ~ 위 1/4 × 평(4건 이상) */
const estMid = computed(() => { if (fin.value?.value) return fin.value.value; const m0 = Number(detEngine.value?.cmpBase?.med) || 0; if (m0 > 0) return m0; const p = med(live.value.map((r) => r.perPy)); return p && myPy.value ? Math.round(p * myPy.value / 1e4) * 1e4 : 0; });   // ④ 보정 기준가(중간값)와 같은 숫자 — 한 화면 숫자는 맞게(2026-12-06)
const estRange = computed(() => (live.value.length >= 4 && myPy.value ? [qt(live.value.map((r) => r.perPy), 0.25) * myPy.value, qt(live.value.map((r) => r.perPy), 0.75) * myPy.value] : null));
const medPy = computed(() => (fin.value?.unit ? fin.value.unit : med(live.value.map((r) => r.perPy))));
/** 최저 · 최고 — 단추 따라(실거래가면 거래금액, 전용단가면 전용단가로 고른다, 2026-12-06 사용자) */
const mmOf = (r: PriceRow) => (tmVal.value === 'price' ? r.price : r.perPy);
const minMax = computed(() => { const a = live.value.filter((r) => mmOf(r) > 0); if (a.length < 3) return null; const s = [...a].sort((x, y) => mmOf(x) - mmOf(y)); return { lo: s[0], hi: s[s.length - 1] }; });
const tagOf = (r: PriceRow) => (minMax.value ? (r === minMax.value.lo ? '최저' : r === minMax.value.hi ? '최고' : '') : '');
const nOff = computed(() => { const e = E.value; return e ? rows.value.filter((r) => e.isOff(r)).length : 0; });   // 표에서 뺀 거래 수 — 초기화 단추
const clearOff = () => { E.value?.clearDrop?.(); };
const trimBoth = () => { const m = minMax.value; const e = E.value; if (!m || !e) return; e.toggleDrop(m.lo); e.toggleDrop(m.hi); };
const trimOn = computed(() => !!minMax.value);
const trend = computed(() => { const t = E.value?.trendData; if (!t || !t.now?.med) return null; const c = t.cmp?.[0]; return { med: man(t.now.med), pct: c?.pct ?? null }; });
const pctTx = (v: number | null) => (v == null ? '' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`);
// 가격동향 펼침(시안 그대로) — 묶음 기간 · 평당가 중간값 · 비교 세 칸 · 직거래 · 매물 소화기간 · 달별 그래프. 값은 엔진(priceTrend)
const TREND_WINS: Array<[3 | 6 | 12 | 24, string]> = [[3, '3개월'], [6, '6개월'], [12, '1년'], [24, '2년']];
const trendWinNow = computed(() => Number(E.value?.trendWin) || 3);
const setTrendWin = (w: number) => { const e = E.value; if (e) e.trendWin = w; };
const tdata = computed(() => E.value?.trendData ?? null);
const tsvg = computed(() => E.value?.trendSvg ?? null);
const tCmp = computed(() => ((tdata.value?.cmp ?? []) as Array<{ k: number; pct: number | null; lo: number | null; hi: number | null; verdict: string }>).map((c) => ({
  k: c.k, pct: c.pct == null ? '-' : pctTx(c.pct), verdict: c.verdict || '판단어려움', col: c.verdict === '상승' ? '#e03131' : c.verdict === '하락' ? '#2b6df3' : '#6b7280',
  tip: c.lo != null ? [['오차범위', `${pctTx(c.lo)} ~ ${pctTx(c.hi)}`], ['뜻', '그 기간에 다른 집들이 거래됐다면 나왔을 변화율 범위'], ['판정', '범위가 모두 +면 오름, 모두 −면 내림, 섞이면 판단어려움']] as TipRow[] : [] as TipRow[],
})));
const tClear = computed(() => { const v = D.value?.navStats; return v && v.listings > 0 && v.monthly > 0 ? `매물 ${v.listings.toLocaleString('ko-KR')}건 ÷ 월평균 거래 ${dec1(v.monthly)}건 = ${dec1(v.listings / v.monthly)}개월` : '②수급에서 총 매물수를 넣으면 계산합니다'; });
const KIND_DOT: Record<string, string> = { 매매: '#2b6df3', 전세: '#e8590c', 월세: '#2f9e44' };
/** 층 · 호 칸의 호 — 대장 동 이름이 빌라 이름이면('무지개마을동' · '해오름동') 빼고 호만. 'A동' · '101동' · 'A·B동'처럼 짧은 동 표시는 남긴다(2026-12-06 사용자 '층호만') */
const hoTrim = (t: string) => String(t ?? '').split(/\s+/).filter((w) => !/동$/.test(w) || /^([0-9A-Za-z가-힣]{1,2}|[0-9]+|[A-Za-z0-9·,]+)동$/.test(w)).join(' ');
/** 시세 목록 층 · 호 칸 — 호만(동 · '중 추정' 빼고), 넘치면 말줄임. 전체는 올리면 보인다(2026-12-06 사용자) */
/** 동이 여럿인 건물인가 — 건축물대장 호실 목록의 동 수(한 동이면 동은 안 쓴다, 2026-12-06 사용자) */
const dongMulti = (j: string) => new Set((((E.value?.units ?? {}) as Record<string, Array<{ dong?: string }>>)[j] ?? []).map((u) => String(u.dong ?? '').trim()).filter(Boolean)).size > 1;
/** '디자인빌A동' → 'A동', '101동' · '가동' 그대로 */
const shortDong = (w: string) => (w.length > 4 ? (/([A-Za-z0-9]+동)$/.exec(w)?.[1] ?? w) : w);
const hoKeep = (j: string, t: string) => { const multi = dongMulti(j); return t.split(/\s+/).map((w) => (/동$/.test(w) ? (multi ? shortDong(w) : '') : w)).filter(Boolean).join(' '); };
const hoList = (r: PriceRow) => hoOf(r).split(/\s+/).filter((w) => w && !/동$/.test(w)).join(' ').replace(/\s*중 추정$/, '') || '모름';   // 층 · 호 칸은 층 · 호만 — 동은 빌라 칸 이름 뒤에(2026-12-13 사용자)
/** 빌라 칸 이름 뒤 동 — 동이 여럿인 건물만('TS센트리아 B동' · '몽베르타운하우스2차 101동', 2026-12-13 사용자) */
const rowDong = (r: PriceRow) => (dongMulti(String(r.jibun)) ? hoKeep(String(r.jibun), hoOf(r)).split(/\s+/).filter((w) => /동$/.test(w)).join(' ') : '');
const hoOf = (r: PriceRow) => (E.value?.hoCand ? hoTrim(String(E.value.hoCand(r) || '')) : '');
/** 상세 판 호 — 이미 제목에 건물이 있으니 '상이파크빌동 303호' · '3동 503호'의 앞 동 이름은 뗀다. 모르면 '모름' */
const hoShort = (r: PriceRow) => hoKeep(String(r.jibun), hoOf(r)) || '모름';   // 동이 여럿이면 동도
const valOf = (r: PriceRow) => (tmVal.value === 'price' ? (r.group === '월세' ? `${won(r.price)}/${Math.round((r.monthly ?? 0) / 1e4)}` : won(r.price)) : `${man(r.perPy)}`);
const valHead = computed(() => (tmVal.value === 'price' ? (kindNow.value === '월세' ? '보증금/월세' : '거래금액') : '전용단가'));   // 매매가 대신 거래금액(2026-12-05 결정)   // 칸이 좁아 거래 종류는 빼고(설명 줄에 있음)
const pickedJ = ref('');
/** 시세 목록 선정물건 줄도 고를 수 있게 — 상세(실거래 탭) · 지도 초점(2026-12-06 사용자) */
const pickMe = () => { const j = String(E.value?.lot ?? ''); if (!j) return; pickedJ.value = j; detailJ.value = j; dTab.value = 'deal'; E.value?.focusJibun(j); };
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
    { id: 'deal' as DmId, k: '거래량', plain: '', pre: `최근 ${per.value} `, v: v.deals > 0 ? v.deals.toLocaleString('ko-KR') : '-', u: '건', line: v.monthly > 0 ? `월 ${dec1(v.monthly)}건` : '', tip: '정상 + 직거래 · 계약해제 제외' },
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
/** 거래 회전율 ↔ 총 매물수 자리 바꿈(2026-12-13 사용자, 앱 매매수요와 같게) — 윗줄 거래량 · 총 세대수 · 거래 회전율, 아랫줄 총 매물수 · 매물율 · 소화율 · 소화기간 */
type DmCell = { id: DmId; k: string; v?: string; u?: string; pre?: string; line?: string; c?: string; input?: boolean };
const dmCellRows = computed<DmCell[][]>(() => {
  const all = [...dmTop.value, ...dmBot.value] as DmCell[];
  const by = (ids: DmId[]) => ids.map((id) => all.find((c) => c.id === id)).filter((c): c is DmCell => !!c);
  return [by(['deal', 'units', 'turn']), by(['listings', 'burden', 'absorb', 'clear'])];
});
const aucBox = computed(() => { const d = D.value; if (!d || !isOps.value || !d.aucShareOn) return null; const c = d.aucCell as { all?: number; inPeriod?: number; before?: number; sold?: number; hold?: number; deals?: number; months?: number; pct?: number }; if (!c || !c.all) return null;
  const n = (x?: number) => (x ?? 0).toLocaleString('ko-KR'); return { all: n(c.all), inPeriod: n(c.inPeriod), before: n(c.before), per: per.value, sold: n(c.sold), hold: n(c.hold), deals: n(c.deals), pct: (c.pct ?? -1) >= 0 ? `${(c.pct ?? 0).toFixed(1)}%` : '-', mo: c.months ? c.months.toFixed(1) : '' }; });
/** 웹 수급 칸 말풍선(InfoTip 줄) — 칸 id 로 */
const dmTipOf = (id: string): TipRow[] => { const d = D.value; if (!d) return []; const all = [...((d.dmInputs ?? []) as Array<{ id: string; tip: TipRow[] }>), ...((d.dmResults ?? []) as Array<{ id: string; tip: TipRow[] }>)]; const t = all.find((x) => x.id === id)?.tip ?? []; return id === 'units' ? [['범위', '연립 · 다세대'] as TipRow, ...t] : t; };   // 총 세대수 — '연립·다세대'는 칸에서 빼고 말풍선에(2026-12-05 사용자)
const dmListings = computed(() => { const n = Number(D.value?.itemListings) || 0; return n ? n.toLocaleString('ko-KR') : ''; });   // 입력칸도 쉼표
const setListings = (e: Event) => { const el = e.target as HTMLInputElement; const raw = el.value.replace(/[^\d]/g, ''); D.value?.setItemListings(raw); el.value = raw ? Number(raw).toLocaleString('ko-KR') : ''; };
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
const locFloor = (r: any) => { const n = Number(String(lastSaleOf(r)?.floor ?? '').replace(/[^\d-]/g, '')); return n ? `${n}층` : '-'; };   // 상세 판 입지 칸 층 · 호
const room = computed(() => detEngine.value?.selectedRoomType ?? null);
/** 입지 목록 조건 칸 — 방수에 따른 입지조건(초등학교 · 학원가 · 인프라 · 교통 등), 칸 이름은 짧게 */
const LOC_SHORT: Record<string, string> = { 초등학교: '학교', 학원가: '학원', 유치원: '유치원', 인프라: '인프라', 교통: '교통', 공원: '공원' };
const locCols = computed(() => ((detEngine.value?.cmpConds ?? []) as string[]).map((k) => ({ k, t: LOC_SHORT[k] ?? k })));
const locGrid = computed(() => ({ gridTemplateColumns: `24px minmax(0, 1fr) 30px repeat(${locCols.value.length}, 34px) 44px 34px 28px` }));
/** 조건 칸 색 — 그 조건 1등(같으면 다) 초록, 50점 아래 흐리게 */
const locBest = computed(() => locCols.value.map((_, i) => { const vs = locRows.value.map((x) => Number(x.r.pts?.[i])).filter((v) => Number.isFinite(v)); const hi = vs.length ? Math.max(...vs) : 0; return vs.length && hi > Math.min(...vs) ? hi : Infinity; }));   // 모두 같으면 1등 없음(다 초록이 되지 않게)
const locScoreCls = (r: any, i: number) => { const v = Number(r.pts?.[i]); if (!Number.isFinite(v)) return ''; return v > 0 && v >= locBest.value[i] ? 'smp-best' : v < 50 ? 'smp-low' : ''; };
// 입지 계산 기간 = 손품조사1 '기간'(입지비교는 3 · 6 · 12 · 24개월까지, 3년은 2년으로) — 기간을 바꾸면 입지비교도 같은 기간으로 다시 받는다(12-03 사용자 '2년 맞아?')
watch([() => Number(E.value?.viewMonths) || 0, () => !!detEngine.value, () => Number(detEngine.value?.cmpMonths) || 0, () => Number(detEngine.value?.cmpScopeMonths) || 0], ([vm]) => {   // 물건 문서가 늦게 와 쓰는 기간을 되돌려도 다시 맞춘다
  const X = detEngine.value; if (!X || !vm) return;
  const want = (vm >= 24 ? 24 : vm >= 12 ? 12 : vm >= 6 ? 6 : 3) as 3 | 6 | 12 | 24;
  // 받아 온 기간(cmpScopeMonths)과 쓰는 기간(cmpMonths) 둘 다 맞아야 한다 — 물건에 저장된 매매수요 기간(예 3개월)이 쓰는 기간에 남아 입지비교가 선정물건만 나왔다(2026타경501308, 2026-12-05)
  if (Number(X.cmpScopeMonths) === want && Number(X.cmpMonths) === want) return;
  X.cmpQMonths = want; X.cmpQueryRun();
}, { immediate: true });
const locBusy = computed(() => !!detEngine.value?.cmpQBusy);
// 입지비교 거르기 = 손품조사1 필터(반경 · 거래 · 기준 유사도/직접범위 면적 · 건축 · 같은층 · 엘베) — 입지비교가 자기 거르기를 따로 들고 있어 필터가 안 먹었다(12-03 사용자). 화면 계산만, 저장 안 함
watch(() => { const e = E.value; return e && detEngine.value ? JSON.stringify(e.sfDraft) : ''; }, (j) => {
  const X = detEngine.value; if (!j || !X) return;
  const d = JSON.parse(j) as SearchFilter;
  const r = Number(d.range);
  X.cmpRange = r < 0 ? 'dong' : ([100, 300, 500, 1000, 2000].includes(r) ? r : 500);
  X.cmpKind = d.kind === '전세' ? '전세' : '매매';
  X.cmpModeR = d.mode === 'range' ? 'range' : 'sim';
  X.cmpSimR = Number(d.sim) || 80;
  X.cmpAreaR = [d.area?.[0] ?? null, d.area?.[1] ?? null];
  X.cmpYearR = [d.year?.[0] ?? null, d.year?.[1] ?? null];
  X.cmpFloorR = d.floor === 'same' ? 'same' : null;
  X.cmpFloorLvR = d.floor === 'same' ? null : (Number(d.floorLv) || null);
  X.cmpElevR = d.elev === 'yes' || d.elev === 'no' ? d.elev : null;
}, { immediate: true });
const ROOMS = computed<Array<{ id: string; label: string }>>(() => (detEngine.value?.ROOM_TYPES ?? []) as Array<{ id: string; label: string }>);
const pickRoom = (id: string) => { void detEngine.value?.pickRoomType(id); };
/** 세대구성 · 입지조건 한 줄 — 들어가면 가운데 점 띄어 쓰고, 넘치면(2룸 · 큰 2룸) 띄어쓰기를 붙이고 12px 로(12-03 사용자) */
const whoEl = ref<HTMLElement | null>(null);
const whoTight = ref(false);
const tightTx = (t: string) => String(t ?? '').replace(/\s*·\s*/g, '·');
const fitWho = async () => { whoTight.value = false; await nextTick(); const el = whoEl.value; if (!el) return; whoTight.value = [...el.querySelectorAll<HTMLElement>('.smp-whov')].some((v) => v.scrollWidth > v.clientWidth + 1); };
const locWho = computed(() => (room.value ? String(detEngine.value!.whoTextOf(room.value.details)) : '방수를 고르세요'));   // 예전 손품조사 세대구성 글 그대로
watch([() => room.value?.id, step], () => { if (step.value === 'loc') void fitWho(); }, { immediate: true });
/** 조건 이름 보이기 — '초등학교'는 '학교'로(옆 칸에 '인천검암초등학교'처럼 장소 이름이 나온다, 2026-12-14 사용자) */
const condName = (k: string) => (k === '초등학교' ? '학교' : k);
const locConds = computed(() => (room.value ? (room.value.conditions as string[]).map(condName).join(' · ') : '방수를 고르세요'));
type LocDeal = { kind: string; price: number; areaM2: number; contractDate: string; floor: string };
/** 최근 거래 한 건 — 지도 박스와 같은 자료(위 필터 · 기간 · 거래 종류를 거친 실거래, 제외한 줄은 뺌)만 쓴다.
 *  예전엔 입지비교 자료(손품조사의 다른 기간 · 조건)를 먼저 써서, 기간을 바꾸면 같은 빌라가 금액 ↔ '거래없음'을 오갔다(2026-12-05 사용자) */
const lastByJibun = computed(() => {
  const m = new Map<string, PriceRow>(); const e = E.value; if (!e) return m;
  ((e.kindRows ?? []) as PriceRow[]).forEach((x) => {
    if (e.isOff(x)) return;
    const k = x.same ? '__mine' : String(x.jibun);
    const was = m.get(k); if (!was || x.contractDate > was.contractDate) m.set(k, x);
  });
  return m;
});
const lastSaleOf = (r: any): LocDeal | null => {
  const x = lastByJibun.value.get(r.mine ? '__mine' : String(r.jibun));
  return x ? { kind: x.group, price: x.price, areaM2: x.areaM2, contractDate: x.contractDate, floor: String(x.floorNo) } : null;
};
/** 최근 매매가의 층(목록 '층' 칸) — 값과 같은 거래 */
const elevTx = (r: any) => { const v = E.value?.elevs?.[r.mine ? E.value?.lot : r.jibun]; return v == null ? '-' : v > 0 ? '있음' : '없음'; };   // ○ · ✕ 대신 글로(2026-12-05 사용자)
/** 연식 — 선정물건은 입지비교 줄에 없으면 실거래 엔진의 사용승인 연도 */
// 연식 한 규칙(buildYearRule) — 건축물대장 먼저, 없으면 실거래 건축년도, 선정물건은 물건 연식
const yearOf = (r: any): number => pickBuildYear((E.value?.bldYears as Record<string, number> | undefined)?.[String(r.jibun)], r.buildYear) || (r.mine ? Number(E.value?.me?.year) || 0 : 0);
/** 선정물건 줄 이름 · 층호 — '선정물건' 글 대신 건물명(그랜드비스타) · '2층 201호'(2026-12-04 사용자) */
const myName = computed(() => bldNameOf(String(E.value?.lot ?? ''), '') || '선정물건');
const myFlHo = computed(() => { const f = Number(E.value?.me?.floor) || 0; const ho = String(E.value?.myHo ?? ''); return [f ? `${f}층` : '', ho && ho !== '-' ? ho : ''].filter(Boolean).join(' '); });
/** 선정물건 동 — 동이 여럿인 건물이면 빌라 칸 이름 뒤에('TS센트리아 A동', 2026-12-13 사용자) */
const myDongTx = computed(() => { const d = String(E.value?.myDong ?? ''); return d && dongMulti(String(E.value?.lot ?? '')) ? `${d}동` : ''; });
const meLoc = computed(() => locRows.value.find((x) => x.r.mine) ?? null);
const locPick = ref('');
const pickLoc = (x: LocRow) => { const j = x.r.mine ? String(E.value?.lot ?? '') : x.r.jibun; locPick.value = x.r.mine ? 'mine' : x.r.jibun; detailJ.value = j; pickedJ.value = j; dTab.value = 'loc'; if (j) E.value?.focusJibun(j); };
/** 지도 시설 선(시안 — 선 끝 = 조건마다 고른 시설, 이름표 = 거리). ① 입지에서만, 고른 빌라(없으면 선정물건) 기준 */
const sonLocLines = computed(() => {
  if (step.value !== 'loc') return null;
  const want = locPick.value || 'mine';
  const x = locRows.value.find((y) => (y.r.mine ? 'mine' : y.r.jibun) === want); const a = x?.r.point;
  if (!a) return null;
  // 학원가 · 상권 도형 · 이름표는 지웠다 — 거리 상자에 종류만 붙인다('상권 212m' · '학원가 280m', 2026-12-05 사용자)
  const lines = ((x!.r.places ?? []) as Array<{ cond: string; name: string; m: number; lat: number; lng: number; color: string } | null>).filter((p): p is NonNullable<typeof p> => !!p && !!p.lat)
    .map((p) => {
      const m = Math.round(p.m); const kind = /^상권 · /.test(String(p.name ?? '')) ? '상권' : p.cond === '학원가' ? '학원가' : '';
      const dist = kind === '상권' && m <= 1 ? '안' : `${m.toLocaleString('ko-KR')}m`;
      return { a, b: { lat: p.lat, lng: p.lng }, color: p.color || '#2b6df3', label: kind ? `${kind} ${dist}` : dist, name: `${p.cond} · ${p.name}` };
    });
  // 상권 선 — 입지 점수에 쓴 그 상권(손품조사 cmpRows tz, 2026-12-05). 인프라 선과 따로 한 줄. 1km 넘어도 거리는 보인다(점수는 0)
  const tz = (x!.r as { tz?: { name: string; m: number; lat: number; lng: number } | null }).tz;
  if (tz && !lines.some((l) => l.label.startsWith('상권'))) {
    const far = tz.m > 600; const t = far ? 300 / tz.m : 1;
    lines.push({ a, b: { lat: tz.lat, lng: tz.lng }, color: '#f97316', label: tz.m <= 1 ? '상권 안' : tz.m >= 1000 ? `상권 ${(tz.m / 1000).toFixed(1)}km` : `상권 ${tz.m.toLocaleString('ko-KR')}m`, name: tz.name,
      ...(far ? { labelAt: { lat: a.lat + (tz.lat - a.lat) * t, lng: a.lng + (tz.lng - a.lng) * t } } : {}) } as (typeof lines)[number]);
  }
  return lines;
});
provide('sonLocLines', sonLocLines);
/** ① 입지 — 조건 거래가 없어 박스가 없는 순위 빌라도 지도에(입지 자료의 최근 매매로) */
provide('sonRankCards', computed(() => (step.value !== 'loc' ? [] : locRows.value.filter((x) => !x.r.mine && x.rank && x.r.point).map((x) => {
  const d = lastSaleOf(x.r);
  return { jb: String(x.r.jibun), at: x.r.point as { lat: number; lng: number }, name: String(x.r.name), rank: x.rank as number, unitMan: d ? Math.round(d.price / (d.areaM2 / PY) / 1e4) : 0, priceWon: d?.price ?? 0, dealYear: d ? Number(String(d.contractDate).slice(0, 4)) || undefined : undefined, year: yearOf(x.r) || undefined, areaM2: Number(x.r.area) || undefined, pick: () => pickLoc(x) };
}))));
provide('sonCover', computed(() => (detailJ.value ? 894 : 494)));   // 지도를 가린 폭 — 고른 곳을 보이는 칸 가운데로
/** 상세 '입지' 탭 ⓘ — 거리 점수 · 비율(손품조사 입지점수 계산 그대로, complexCompare · cmpDistScore) */
const LOC_TIP: TipRow[] = [
  ['거리 점수', '걸어서 5분 안 100점 · 10분 80점 · 15분 40점 · 20분 넘으면 0점(사이는 고르게)'],
  ['걷는 거리', '직선거리 × 1.5, 1분 80m'],
  ['역 노선', '급행 · 광역 100% · 서울 지하철 90% · 지역 지하철 60% · 경전철 50%'],
  ['버스', '40%'],
  ['학원 수', '10~20곳 40% · 21~50 60% · 51~100 80% · 101~200 90% · 200 넘음 100%'],
  ['상권', '인프라 점수의 절반 · 1km 넘으면 0점'],
  ['상가 수', '10곳 이하 40% · 11~50 60% · 51~300 80% · 301~1,000 90% · 1,000 넘음 100%'],
  ['입지점수', '조건마다 거리 점수 × 비율, 세대구성 비중으로 더함'],
];
/** 비중 글 — 반으로 나눈 인프라 · 상권(7.5%)을 반올림하면 합이 101%가 돼, 소수 한 자리까지 그대로(2026-12-05 사용자 '합이 100%') */
const wPct = (v: number) => `${Number.isInteger(Math.round(v * 10) / 10) ? Math.round(v) : (Math.round(v * 10) / 10).toFixed(1)}%`;
/** 상세 '입지' 탭 — 조건마다 가장 가까운 곳 · 거리 · 도보 · 점수 · 비중 */
const locDetail = computed(() => {
  const x = detEngine.value; if (!x) return null;
  const row = locRows.value.find((y) => (y.r.mine ? String(E.value?.lot ?? '') : y.r.jibun) === detailJ.value); if (!row) return null;
  const conds = (x.cmpConds ?? []) as string[]; const w = conds.map((c) => Number(x.cmpLocW(c)) || 0); const wSum = w.reduce((a, b) => a + b, 0) || 1;
  return { name: row.r.name, score: row.r.tot == null ? '-' : String(Math.round(row.r.tot)), rank: row.rank,
    rows: conds.flatMap((c, i) => { const p = row.r.places?.[i]; const ratio = Number(p?.ratio ?? 1);
      // 인프라는 상권과 반씩(상권 자료가 있는 지역만) — 줄을 둘로 나눠 보인다
      const tz = c === '인프라' ? (row.r as { tz?: { name: string; m: number; ratio: number; pt: number } | null }).tz : null;
      const wi = tz ? w[i] / 2 : w[i];
      const one = { k: c, place: p ? p.name : '1km 안에 없음', ratio: ratio < 1 ? `${placeRatioLabel(p?.src)} ${Math.round(ratio * 100)}%` : '', d: p ? `${Math.round(p.m).toLocaleString('ko-KR')}m · ${Math.max(1, Math.round(walkMinOf(p.m)))}분` : '-', pt: p ? String(Math.round(Number(x.cmpDistScore(p.m)) * ratio)) : '0', w: wPct(wi / wSum * 100) };
      return tz ? [one, { k: '상권', place: tz.name.replace(/^상권 · /, ''), ratio: tz.ratio < 1 ? `상가 수 ${Math.round(tz.ratio * 100)}%` : '', d: `${tz.m >= 1000 ? `${(tz.m / 1000).toFixed(1)}km` : `${tz.m.toLocaleString('ko-KR')}m`} · ${Math.max(1, Math.round(walkMinOf(tz.m)))}분`, pt: String(Math.round(tz.pt)), w: wPct(wi / wSum * 100) }] : [one]; }) };
});

// ===== ④ 보정 — 시안(D안) 그대로: 기준가(중간값 | 평균) · 빌라 개별성 · 호실 개별성 표 · 결과 칸. 고르기 · 비율 · 비교 · 저장은 손품조사(AuctionDetailPage) 함수 =====
const ADJ_MAIN: Record<'bld' | 'unit', string[]> = { bld: ['ind.parking', 'ind.elevator'], unit: ['ind.floorNum', 'ind.direction', 'ind.sunlight', 'ind.repair'] };   // 값을 크게 움직이는 줄만 펼침
const adjMore = ref<Record<string, boolean>>({});
const chipStyle = (on: boolean) => `height: 24px; min-width: 36px; padding: 0 6px; border-radius: 12px; box-sizing: border-box; font-family: inherit; font-size: 12px; cursor: pointer; ${on ? 'border: 1px solid #2b6df3; background: #eef4ff; color: #2b6df3; font-weight: 700;' : 'border: 1px solid #dfe4ec; background: #fff; color: #374151;'}`;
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
    id, label: ADJ_LABEL[item.label] ?? item.label, tip: id === 'ind.floorNum' ? [...floorTip(X), ...(X.indivTip(item) as TipRow[])] : X.indivTip(item) as TipRow[], auto, noAutoTag: id === 'ind.floorNum', autoTx: auto ? (id === 'ind.floorNum' ? floorTx(X) : String(X.indivAutoText(item))) : '', groups, money, locked,
    rateVal: money ? (X.indivValue('ind.repair.amt') ? Number(X.indivValue('ind.repair.amt')).toLocaleString('ko-KR') : '') : String(X.rateTyped(rid) ?? ''),
    rateDef: money ? Number(X.repairDefaultMan()).toLocaleString('ko-KR') : String(X.indivRateNum({ ...item, id: rid }) ?? ''),
    setRate: (e: Event) => { const v = (e.target as HTMLInputElement).value; if (money) X.indivPickText('ind.repair.amt', v); else X.indivRateInput(rid, v); },
    resetRate: () => X.resetIndivValue(money ? 'ind.repair.amt' : `${rid}.rate`),
    moneyTxt: money ? String(X.repairText(X.repairMan())) : '',
    cmps: (X.ZONE_CMP as Array<{ v: string; label: string; sg: number }>).map((c) => ({ t: c.label, style: segStyle(X.zoneCmpOf(id) === c.sg, CMP_COL[c.v] ?? '#18213a'), pick: () => X.pickZoneCmp(id, c.v) })),
  };
};
/** 층 — 시안 꼴 '2층 / 5층 · 비교 3 · 4층'(전체 층을 모르면 '2층' 만) */
/** 보정 표 이름 줄이기 — 두 글자로 줄 맞춤(2026-12-06 사용자) */
const ADJ_LABEL: Record<string, string> = { 현관구조: '현관', 건물외관: '외관', 수리유무: '수리' };
/** 층 말풍선 — 경매호실 층 · 건물 층수 · 비교 거래 가운데 층 */
const floorTip = (X: any): TipRow[] => {
  const cur = String(X.sumVal('sum.floorCurrent') ?? '').replace(/[^\d-]/g, ''); const tot = String(X.sumVal('sum.floorTotal') ?? '').replace(/[^\d]/g, '');
  const mid = /가운데 (\d+)층/.exec(String(X.cmpFloorsText ?? ''))?.[1];
  return [['경매호실', cur ? `${cur}층${tot ? `(${tot}층 건물)` : ''}` : '-'], ...(mid ? [['비교 가운데', `${mid}층`] as TipRow] : [])];
};
const floorTx = (X: any) => {
  const cur = String(X.sumVal('sum.floorCurrent') ?? '').replace(/[^\d-]/g, '');
  // 칸에는 '2층 · 비교 2~4층'만 — 건물 층수 · 가운데 층은 ⓘ 말풍선으로(2026-12-06 사용자 '뭔 말인지 모르겠어')
  const f = String(X.cmpFloorsText ?? '').replace(/\s*·\s*가운데 \d+층$/, '');
  return [cur ? `${cur}층` : '-', f].filter(Boolean).join(' · ');
};
/** 웹 공식 글의 '148,680,000원' → '1억 4,868만'(시안 꼴) */
const wonTx = (t: string) => String(t ?? '').replace(/(\d{1,3}(?:,\d{3}){2,})원?/g, (_m: string, n: string) => won(Number(n.replace(/,/g, ''))));   // 백만 넘는 쉼표 숫자 = 돈('A ~ B원' 앞 숫자도)
const pctSum = (t: string) => (/^[+−-]?0(\.0+)?%$/.test(t) ? '±0%' : t);
const adjTables = computed(() => {
  const X = detEngine.value; if (!X) return [];
  const zoneItems = (X.ZONE_UNIT_ITEMS ?? []) as any[]; const unitItems = ((X.unitGroupsView ?? []) as Array<{ items: any[] }>).flatMap((g) => g.items);
  const mk = (key: 'bld' | 'unit', title: string, hint: string, head: string[], items: any[], zone: boolean, sum: [number, number], reset: () => void) => {
    const all = items.map((it) => adjRow(X, it, zone)); const open = !!adjMore.value[key]; const hid = all.filter((r) => !ADJ_MAIN[key].includes(r.id)).length;
    return { key, title, hint, head, rows: open ? all : all.filter((r) => ADJ_MAIN[key].includes(r.id)), sum: pctSum(String(X.pctText(sum))), reset, moreOn: hid > 0, moreT: open ? '접기' : `펼치기 ${hid}`, moreGo: () => { adjMore.value = { ...adjMore.value, [key]: !open }; } };
  };
  return [
    mk('bld', '빌라 개별성', '경매빌라가 나으면 +', ['구분', '경매빌라', '비율(%)', '유사빌라와 비교'], zoneItems, true, X.zoneAdjSum as [number, number], () => X.resetRates(X.zoneRateKeys)),
    mk('unit', '호실 개별성', '경매호실이 나으면 +', ['구분', '경매호실', '비율(%)', '비교 호실과'], unitItems, false, X.unitAdjSum as [number, number], () => X.resetRates(X.unitRateKeys)),
  ];
});
const adjBase = computed(() => {
  const X = detEngine.value; if (!X) return null; const b = X.cmpBase as { value: number; med: number; formula: string; medFormula: string };
  const pick = (b.med > 0 ? 'med' : 'avg') as 'avg' | 'med';   // 손품조사1은 중간값 하나(평균 단추 뺌, 2026-12-06)
  const f = fin.value;   // 빌라 유사빌라 기준 — ① 은 유사빌라 평단가 중간값 × 내 전용평, ② 는 보정 뒤(2026-12-13)
  if (f && f.basis === 'sim') return { med: true, pick: 'med' as const, est: won(f.raw), formula: '', opts: [], adj: pctSum(String(X.unitAdjText)), after: won(f.value), formula2: `${won(f.raw)} × (1 ${pctSum(String(X.unitAdjText)).replace(/^([+−])/, '$1 ')}) = ${won(f.value)}` };
  return { med: b.med > 0, pick, est: won(pick === 'med' ? b.med : b.value), formula: wonTx(pick === 'med' ? b.medFormula : b.formula),
    opts: ([['med', '중간값'], ['avg', '평균']] as const).filter(([k]) => k !== 'med' || b.med > 0).map(([k, t]) => ({ t, on: pick === k, pick: () => X.pickUnitBase(k) })),
    adj: pctSum(String(X.unitAdjText)), after: wonTx(String(X.cmpUnitEst)), formula2: wonTx(String(X.cmpUnitFormula ?? '')) };
});

// 예전에 '평균'으로 저장한 물건 — ④ 보정을 열면 중간값으로 맞춘다(아래 계산이 같은 기준가를 쓰게)
watch([step, () => detEngine.value?.unitBasePick, () => Number(detEngine.value?.cmpBase?.med) || 0], ([st, pk, med]) => { const X = detEngine.value; if (X && st === 'adj' && pk === 'avg' && (med as number) > 0) X.pickUnitBase('med'); });

// ===== ⑤ 호가 — 시안 그대로: 묶음(경매빌라 · 유사빌라) × 줄(호가 · 평단 · 면적 · 주소 P N · 실거래 · 비고). 저장 칸은 손품조사와 같다(mkt.c.*) =====
/** '1억 6,500만' · '16500' · '165,000,000' → 원 */
/** 적는 칸 값 — 커서가 있는 칸은 화면을 다시 그려도 덮지 않는다(2026-12-13 사용자 '호가 · 비고 입력이 다 사라진다').
 *  :value 로 묶으면 Vue 가 다시 그릴 때마다 칸 값을 묶인 값으로 되돌려, 칸을 떠나기 전(@change 전)에 친 글자가
 *  다른 칸 저장 → 서버에서 물건이 다시 내려와 다시 그릴 때 사라졌다. 칸을 떠나면 저장된 값으로 맞춘다 */
type KeepEl = HTMLInputElement & { __kv?: string };
const vKeep = {
  mounted: (el: KeepEl, b: { value: unknown }) => {
    el.__kv = String(b.value ?? ''); el.value = el.__kv;
    // 칸을 떠나면 저장된(다듬어진) 값으로 — '15000' → '1억 5,000만'
    el.addEventListener('blur', () => { window.setTimeout(() => { if (document.activeElement !== el && el.__kv != null && el.value !== el.__kv) el.value = el.__kv; }, 0); });
  },
  updated: (el: KeepEl, b: { value: unknown }) => { el.__kv = String(b.value ?? ''); if (document.activeElement !== el && el.value !== el.__kv) el.value = el.__kv; },
};
const wonOf = (t: string) => { const x = String(t || '').replace(/[,\s원]/g, ''); if (!x) return 0; const e = x.match(/^([\d.]+)억(.*)$/); if (e) return Math.round((parseFloat(e[1]) * 1e4 + (parseFloat(e[2].replace('만', '')) || 0)) * 1e4); const n = parseFloat(x.replace('만', '')); if (!n) return 0; return /만$/.test(x) || n < 1e5 ? Math.round(n * 1e4) : Math.round(n); };
const askGroups = computed(() => {
  const X = detEngine.value; if (!X) return [];
  const sale = allRows.value.filter((r) => r.group === '매매');
  return ((X.LOW_GROUPS ?? []) as Array<{ sim: boolean; label: string }>).map((g) => {
    const n = Number(X.lowRowCountG(g.sim)) || 1;
    const rows = Array.from({ length: n }, (_, i) => {
      const key = (f: string) => X.lowKeyG(g.sim, i, f) as string;
      const set = (f: string, v: string) => { X.setMktVal(key(f), v); X.persistSoon(); };
      const ask = Number(String(X.mktVal(key('saleAsk'))).replace(/[^\d]/g, '')) || 0;
      const unit = Number(String(X.lowUnitTextG(g.sim, i)).replace(/[^\d]/g, '')) || 0;
      const addr = String(X.mktVal(key('addr')) ?? '');
      // 주소로 그 건물 실거래(매매) 최근 두 건 — 경매빌라는 이 건물, 유사빌라는 적은 주소의 건물
      const nm = g.sim ? addr.replace(/\s/g, '') : ''; const hit = g.sim ? sale.filter((r) => nm && (r.name || '').length >= 2 && nm.startsWith((r.name || '').replace(/\s/g, '').slice(0, 4))) : sale.filter((r) => r.same);
      const td = [...hit].sort((a, b) => b.contractDate.localeCompare(a.contractDate)).slice(0, 2);
      const tradeKey = td[0]?.jibun ?? '';
      return {
        i, ask: ask ? won(ask) : '', setAsk: (e: Event) => set('saleAsk', String(wonOf((e.target as HTMLInputElement).value) || '')),
        unit: unit ? man(unit) : '자동', area: String(X.lowAreaShow(g.sim, i, 'area') ?? ''), setArea: (e: Event) => { X.lowAreaSet(g.sim, i, 'area', e); X.persistSoon(); },
        addr, head: g.sim ? '' : String(X.subjectBuildingName ?? ''), setAddr: (e: Event) => set('addr', (e.target as HTMLInputElement).value),
        note: String(X.mktVal(key('note')) ?? ''), setNote: (e: Event) => set('note', (e.target as HTMLInputElement).value),
        goP: () => X.openAskMap(g.sim, 'planet', i), goN: () => X.openAskMap(g.sim, 'naver', i),
        del: () => X.removeLowRowAtG(g.sim, i),
        trade: !g.sim || addr ? (td.length ? td.map((d) => `${ymd(d.contractDate).slice(0, 5)} ${won(d.price)} (${d.floorNo}층)`).join(' · ') : (g.sim && !hit.length ? '이 주소 거래 못 찾음' : '매매없음')) : '주소를 적으면 그 건물 거래가 나옵니다',
        tradeGo: tradeKey ? () => { detailJ.value = tradeKey; pickedJ.value = tradeKey; dTab.value = 'deal'; E.value?.focusJibun(tradeKey); } : null,
      };
    });
    return { label: g.label, sim: g.sim, rows, minus: () => { X.removeLowRowG(g.sim); X.persistSoon(); }, plus: () => { void X.addLowRowG(g.sim); }, canMinus: n > 1, canPlus: n < (Number(X.LOW_ROW_MAX) || 10) };
  });
});
// ===== ⑥ 결론(운영) — 시안 그대로: 줄마다 체크(평균에 넣기) · 구분 · 조사가격 · 평당가, 평균 · 급매가 · 비고, 경매결과 한 줄. 값 · 저장은 손품조사 시세결론 =====
/** 경매지번 실거래가 툴팁 — 원래 거래 · 우리 전용으로 바꾼 계산(평형이 다르면 실거래 금액과 다른 숫자라서, 2026-12-06 사용자) */
const caseTip = (X: any, l: { unit: number; price: number }): TipRow[] => {
  const c = X.sonCaseSaleRow as { contractDate?: string; price?: number; areaM2?: number; floor?: string } | null;
  const my = Number(auction.value?.buildingAreaM2) || 0; const myPyN = my / 3.305785;
  const out: TipRow[] = [];
  if (c && c.price) out.push(['원래 거래', [String(c.contractDate ?? '').slice(2, 10).replace(/-/g, '.'), won(c.price), c.areaM2 ? `${c.areaM2}㎡` : '', c.floor ? `${String(c.floor).replace(/층$/, '')}층` : ''].filter(Boolean).join(' · ')]);
  if (l.unit > 0 && myPyN > 0) out.push(['계산', `전용단가 ${man(l.unit)} × 우리 ${myPyN.toFixed(2)}평 = ${won(l.price)}`]);
  return out;
};
/** 중간값 뜻 — 손품조사1에서 '중간값' 글자가 나오는 네 곳(가격동향 두 곳 · 그래프 범례 · 결론)이 같이 쓴다(2026-12-06 사용자) */
const MED_TIP: TipRow[] = [['중간값', '고른 거래 평당가를 줄 세운 한가운데 값'], ['평균과 차이', '너무 싸거나 비싼 거래 한두 건에 덜 흔들림']];
const concRows = computed(() => {
  const X = detEngine.value; if (!X) return [];
  const NONE: Record<string, string> = { caseSale: '경매지번 매매없음', simSale: '고른 거래없음', condSale: '고른 거래없음', askCase: '호가없음', askSim: '호가없음' };
  return ((X.sonConcLines ?? []) as Array<{ key: string; label: string; unit: number; price: number; how: string; tag?: string; guide?: string }>).map((l) => ({
    key: l.key, label: l.label, tag: l.tag ?? '', on: !X.sonConcOff(l.key), toggle: () => X.toggleSonConc(l.key),
    has: l.price > 0, v: l.price > 0 ? won(l.price) : '', p: l.unit > 0 ? man(l.unit) : '-', none: NONE[l.key] ?? '없음',
    tip: (l.key === 'caseSale' ? caseTip(X, l) : [...(l.label.includes('중간값') ? MED_TIP : []), l.how ? ['근거', l.how] : null, l.guide ? ['고르는 곳', l.guide] : null].filter(Boolean)) as TipRow[],   // 중간값 뜻 — 말풍선 첫 줄에(2026-12-06 사용자)
  }));
});
const concMean = computed(() => { const m = detEngine.value?.sonConcMean as { price: number; unit: number } | undefined; return { v: m?.price ? won(m.price) : '-', p: m?.unit ? man(m.unit) : '-' }; });
const quickWon = computed(() => Number(String(detEngine.value?.concVal('urgent', 'price') ?? '').replace(/[^\d]/g, '')) || 0);
const setQuick = (e: Event) => { const X = detEngine.value; if (!X) return; const w = wonOf((e.target as HTMLInputElement).value); X.setConcOwn('urgent', 'price', w ? String(w) : ''); };
const concNote = computed(() => String(detEngine.value?.fieldVal('fs.urgentSale.note') ?? ''));
const setConcNote = (e: Event) => detEngine.value?.setExtraNote('urgentSale', (e.target as HTMLInputElement).value);
const concAuc = computed(() => { const st = E.value?.aucStat as { total: number; sold: number; mid: number; soldMo: number } | undefined; if (!st || !st.total) return ''; return `낙찰 ${st.total} → 매도 ${st.sold} · 보유 ${st.total - st.sold} · 낙찰가율 ${st.mid.toFixed(1)}%${st.sold ? ` · 매도까지 ${Math.round(st.soldMo)}개월` : ''}`; });
const agency = computed(() => { const X = detEngine.value; return X ? { rows: X.agencyRows, min: X.AGENCY_ROW_MIN, near: X.fullAddress } : null; });

// ===== ③ 시세 › 경매결과(운영) — 시안 그대로: 낙찰 → 매도 · 보유추정, 낙찰가율 · 응찰 · 차수, 낙찰 목록. 자료는 엔진의 낙찰 짝 맞추기(aucRows · aucAfter) =====
const pTab = ref<'deal' | 'auc'>((() => { try { return localStorage.getItem(PTAB_KEY) === 'auc' ? 'auc' : 'deal'; } catch { return 'deal'; } })());
watch(pTab, (v) => { try { localStorage.setItem(PTAB_KEY, v); } catch { /* 이 창에서만 */ } });
/** 경매결과 — '실거래 같이 보기'(웹 낙찰분석의 실거래포함). 끄면 지도에 낙찰 점만 */
const aucWithDeals = ref(false);
const sonHideDeals = computed(() => step.value === 'price' && pTab.value === 'auc' && !aucWithDeals.value);
provide('sonHideDeals', sonHideDeals);
/** 경매결과 탭에서 실거래도 같이 볼 때 — 한 건물에 실거래 · 낙찰 점을 나눠 찍는다(2026-12-06 사용자) */
provide('sonAucSplit', computed(() => step.value === 'price' && pTab.value === 'auc' && aucWithDeals.value));
const aucOn = computed(() => isOps.value && !!E.value?.aucOn);
// 경매 물건도 입지 순위에(2026-12-05 사용자 '골든밸리도 순위에') — 지도에 뜬 낙찰 건물(매도 안 된 것)을 입지비교 후보에 더한다. 운영진만(낙찰 자료는 마이 수집 · 운영진 전용).
// 법원 경매 취득은 거래신고 대상이 아니라 실거래에 안 나와, 실거래만 후보로 잡던 입지비교에서 빠졌다. 같은 건물에 실거래가 있으면 엔진이 겹쳐 넣지 않는다
watch(() => {
  const e = E.value; const X = detEngine.value; if (!e || !X) return '';
  if (!aucOn.value) return '-';
  const after = e.aucAfter as Map<number, { k: string }> | undefined;
  const rows = ((e.aucRows ?? []) as Auc[]).filter((a) => a.lot && after?.get(a.i)?.k !== 'sell');
  const by = new Map<string, Auc>(); rows.forEach((a) => { const w = by.get(a.lot); if (!w || a.ymd > w.ymd) by.set(a.lot, a); });
  return JSON.stringify([String(e.region?.dong ?? ''), [...by.values()].map((a) => [a.lot, a.name, a.area, a.year || 0])]);
}, (sig) => {
  const X = detEngine.value; if (!X || !sig) return;
  if (sig === '-') { X.cmpExtra = []; return; }
  const [dong, list] = JSON.parse(sig) as [string, Array<[string, string, number, number]>];
  X.cmpExtra = list.map(([lot, name, area, year]) => ({ jibun: lot, name: name || lot, umdNm: dong, area, jeonseAvg: 0, saleAvg: 0, deals: [], mine: false, buildYear: year, auc: true }));
}, { immediate: true });
type Auc = { i: number; cs: string; date: string; ymd: string; ap: number; low: number; pr: number; rate: number; fails: number; bids: number; area: number; year: number; floor: number; ho: string; lot: string; name: string };
/** 선정물건 자기 사건 낙찰(경매결과 목록에 있으면) — 위 고정 줄에 실제 값으로 */
const myAuc = computed(() => aucList.value.find((x) => x.a.lot === String(E.value?.lot ?? '')) ?? null);
/** 낙찰 동 — 소재지에서 지번 뒤 '○○동'(동이 여럿인 건물만) */
const aucDong = (a: { lot: string; addr?: string }) => { if (!dongMulti(a.lot)) return ''; const t = String(a.addr ?? ''); const i = t.indexOf(a.lot); const m = /(\S+동)(?=\s|$)/.exec(i >= 0 ? t.slice(i + a.lot.length) : ''); return m ? shortDong(m[1]) : ''; };
const aucList = computed(() => {
  const e = E.value; if (!e || !aucOn.value) return [] as Array<{ a: Auc; after: { k: string; r: PriceRow } | null }>;
  const m = e.aucAfter as Map<number, { k: string; r: PriceRow }>;
  return ((e.aucRows ?? []) as Auc[]).map((a) => ({ a, after: m?.get(a.i) ?? null })).sort((x, y) => y.a.ymd.localeCompare(x.a.ymd));
});
const moBetween = (ymd: string, d: string) => { const a = new Date(`${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`); const x = d.replace(/\D/g, ''); const b = new Date(`${x.slice(0, 4)}-${x.slice(4, 6)}-${x.slice(6, 8)}`); return Math.max(0, Math.round((b.getTime() - a.getTime()) / 2.63e9)); };
const aucSum = computed(() => {
  const L = aucList.value; const sold = L.filter((x) => x.after?.k === 'sell');
  const gains = sold.map((x) => (x.after!.r.price / x.a.pr - 1) * 100);
  const mos = sold.map((x) => moBetween(x.a.ymd, x.after!.r.contractDate));
  /* 차수는 평균만 쓴다(최빈 차수 셈은 뺐다) */
  return { n: L.length, sold: sold.length, hold: L.length - sold.length, gain: gains.length ? med(gains.map((g) => g + 1000)) - 1000 : null,
    rate: L.length ? med(L.map((x) => x.a.rate)) : 0, bids: L.length ? Math.round(med(L.map((x) => x.a.bids).filter((b) => b > 0)) || 0) : 0,
    fails: L.length ? `평균 ${Math.round(L.reduce((a, x) => a + x.a.fails + 1, 0) / L.length)}차` : '-', /* 낙찰 차수 평균(2026-12-06 사용자 '평균 3차로') */ mo: mos.length ? Math.round(mos.reduce((a, b) => a + b, 0) / mos.length) : 0 };
});
const aucPick = ref<number | null>(null);
const pickAuc = (x: { a: Auc }) => { aucPick.value = x.a.i; detailJ.value = x.a.lot; pickedJ.value = x.a.lot; dTab.value = 'nak'; E.value?.focusJibun(x.a.lot); };
/** 상세 '낙찰' 탭 — 이 지번의 낙찰 카드(감정가 · 최저가 · 낙찰가 · 낙찰가율 · 차수 · 응찰 · 전용 → 매도 / 보유추정) */
/** 상세 '낙찰' 탭 — 조건(기간 · 반경 · 면적)과 상관없이 이 건물(지번) 낙찰 이력 전부(받아 둔 동 낙찰 자료에서, 최근 순). 운영 전용 */
const nakSrc = computed(() => {
  const e = E.value; if (!e || !aucOn.value) return [] as Array<{ a: Auc; after: { k: string; r: PriceRow } | null }>;
  const m = e.aucAfter as Map<number, { k: string; r: PriceRow }>;
  return ((e.aucRaw ?? []) as Auc[]).filter((a) => a.lot === detailJ.value).map((a) => ({ a, after: m?.get(a.i) ?? null })).sort((x, y) => y.a.ymd.localeCompare(x.a.ymd));
});
/** 낙찰자(1등) — 마이가 기일마다 모은 사건 문서(조회수)에 탱크 표기 그대로(김○○ · 주○○○○○○○ = 주택도시보증공사). 사건번호로 찾는다, 없으면 비움(2026-12-13 사용자). 운영 전용 화면 */
const winners = ref<Record<string, string>>({});
watch(() => nakSrc.value.map((x) => x.a.cs).filter(Boolean).join(','), async (j) => {
  const need = (j ? j.split(',') : []).filter((k) => !(k in winners.value));
  if (!need.length) return;
  try {
    const hs = await loadHitsByKeys(need);
    const m = { ...winners.value }; need.forEach((k) => { m[k] = m[k] ?? ''; });
    hs.forEach((h) => { if (h.winner) m[h.key] = h.winner; });
    winners.value = m;
  } catch { /* 못 받으면 비워 둔다 */ }
}, { immediate: true });
/* 매도 거래 유형 — 국토부 거래유형 그대로(직거래 · 중개). 모르면 칩 없음(2026-12-10 사용자) */
/** 실거래 한 건의 거래방식 — 국토부 거래유형 그대로(직거래 · 중개), 모르면 '' */
const dealWay = (r: PriceRow) => (r.kind === '직거래' || r.deal === '직거래' ? '직거래' : r.deal === '중개' ? '중개' : '');
const dealOf = (x: { after: { k: string; r: PriceRow } | null }) => (x.after?.k !== 'sell' ? '' : x.after.r.kind === '직거래' || x.after.r.deal === '직거래' ? '직거래' : x.after.r.deal === '중개' ? '중개' : '');
const nakCards = computed(() => nakSrc.value.map((x) => {
  const sold = x.after?.k === 'sell'; const r = x.after?.r; const held = Math.max(0, Math.floor((Date.now() - new Date(`${x.a.ymd.slice(0, 4)}-${x.a.ymd.slice(4, 6)}-${x.a.ymd.slice(6, 8)}`).getTime()) / 2.63e9));
  return { i: x.a.i, ho: x.a.ho ? `${x.a.ho}호` : '호 모름', no: `${x.a.cs} · ${x.a.date} 매각`, sold, st: sold ? '매도' : x.after?.k === 'rent' ? '보유(전세)' : '보유추정', deal: dealOf(x),
    // 두 단 — 왼쪽 금액(낙찰가 옆에 낙찰가율 %), 오른쪽 차수 · 응찰 · 전용. 이름표와 값은 한 줄(2026-12-05 사용자)
    left: [['감정가', won(x.a.ap), ''], ['최저가', won(x.a.low), ''], ['낙찰가', won(x.a.pr), `${x.a.rate.toFixed(1)}%`]] as Array<[string, string, string]>,
    right: [['차수', `${x.a.fails + 1}차`], ['응찰', `${x.a.bids}명`], ['전용', areaTx(x.a.area)]] as Array<[string, string]>,
    after: sold && r ? `${ymd(r.contractDate)} · ${won(r.price)} · ${r.price >= x.a.pr ? '+' : '−'}${Math.abs((r.price / x.a.pr - 1) * 100).toFixed(1)}% · ${moBetween(x.a.ymd, r.contractDate)}개월` : `${held}개월째 매도 없음`,
    // 칩 옆 짧은 글 — 매도면 '8개월 · +12.3%', 보유면 'N개월'(아래 한 줄은 지웠다, 2026-12-05 사용자 '박스가 두껍다')
    short: sold && r ? `${moBetween(x.a.ymd, r.contractDate)}개월 · ${r.price >= x.a.pr ? '+' : '−'}${Math.abs((r.price / x.a.pr - 1) * 100).toFixed(1)}%` : `${held}개월`, on: aucPick.value === x.a.i,
    // 경매결과 표(2026-12-05 사용자) — 매각일 · 면적 · 낙찰가 · 낙찰가율 · 층호 + 사건번호 | 응찰 · 감정가 · 최저가(차수) · 매각결정기일. 매각결정기일(매각허가결정 날)은 받는 자료에 없어 '-'(추정 안 함)
    cs: x.a.cs, day: `${x.a.ymd.slice(2, 4)}.${x.a.ymd.slice(4, 6)}.${x.a.ymd.slice(6, 8)}`, area: areaTx(x.a.area), pr: won(x.a.pr), rate: `${x.a.rate.toFixed(1)}%`, bids: `${x.a.bids}명`,
    // 층은 뺐다 — 호에 층이 들어 있다. 호를 모를 때만 층(2026-12-10 사용자 '호가 잘린다')
    fh: [aucDong(x.a), x.a.ho ? `${String(x.a.ho).replace(/호$/, '')}호` : x.a.floor ? `${x.a.floor}층` : ''].filter(Boolean).join(' ') || '-', ap: won(x.a.ap), low: `${won(x.a.low)} (${x.a.fails + 1}차)` };
}));

// ===== 결론 칸 — 윗줄 3칸 고정, 아랫줄은 단계 숫자 =====
const rgTiles = computed(() => { const ps = live.value.map((r) => r.perPy).filter((v) => v > 0); const m = med(ps); const lots = new Set(live.value.map((r) => String((r as unknown as { lot?: string; jibun?: string }).lot ?? (r as unknown as { jibun?: string }).jibun ?? r.name))); return [
  { id: 'loc', k: '거래건수', v: live.value.length ? `${live.value.length.toLocaleString('ko-KR')}건 · ${lots.size.toLocaleString('ko-KR')}곳` : '-', main: false },
  { id: 'turn', k: '거래 회전율', v: D.value && D.value.unitsTally.ready && D.value.navStats.turnover > 0 ? `${dec1(D.value.navStats.turnover)}%` : '-', main: false },
  { id: 'price', k: `중간 평단가`, v: m ? `${Math.round(m / 1e4).toLocaleString('ko-KR')}만` : '-', main: true },
]; });
const tilesTop = computed(() => {
  if (isRg.value) return rgTiles.value;
  const lab = kindNow.value === '매매' ? '예상 매도가' : `예상 ${kindNow.value}가`;
  const r = estRange.value;
  return [
    // 칸 차례 — 단계 순서대로 입지순위(①) · 거래 회전율(②) · 예상 매도가(③~⑥). 지금 단계 칸만 색이 켜진다(2026-12-06 사용자 시안)
    { id: 'loc', k: '입지순위', v: meLoc.value?.rank ? `${meLoc.value.rank}위${meLoc.value.r.tot != null ? ` · ${Math.round(meLoc.value.r.tot)}점` : ''}` : '-', main: false },
    { id: 'turn', k: '거래 회전율', v: D.value && D.value.unitsTally.ready && D.value.navStats.turnover > 0 ? `${dec1(D.value.navStats.turnover)}%` : '-', main: false },
    { id: 'price', k: lab, v: fin.value?.value ? won(fin.value.value) : r ? `${eok2(r[0]).replace('억', '')} ~ ${eok2(r[1])}` : estMid.value ? won(estMid.value) : '-', main: true },   // 빌라 — 시세 기준 묶음 · 보정 뒤 값 하나(2026-12-13)
  ];
});
// 아랫줄(단계 숫자) 세 칸은 모든 단계에서 지웠다 — 맞지도 않는 숫자로 헷갈린다, 정확한 값 몇 개만(2026-12-05 사용자)


// ===== 상세 판 — 목록 · 지도에서 고른 빌라(지번). 1단계는 실거래 탭 =====
const detailJ = ref('');
type DTab = 'loc' | 'deal' | 'nak' | 'bld' | 'graph';
const dTab = ref<DTab>('deal');
// 한 판 스크롤(2026-12-05) — 탭을 누르면 그 칸으로 미끄러지고, 스크롤하면 탭 줄 바로 아래 칸의 탭이 켜진다. 코드가 dTab 을 바꿔도(목록 · 지도에서 고름) 그 칸으로 간다
const dScrollEl = ref<HTMLElement | null>(null);
const dTabsEl = ref<HTMLElement | null>(null);
let dSpy = false;
const secTop = (k: DTab) => {
  const box = dScrollEl.value; const el = box?.querySelector<HTMLElement>(`[data-sec="${k}"]`);
  if (!box || !el) return null;
  return el.offsetTop - (dTabsEl.value?.offsetHeight ?? 0);
};
const goSec = (k: DTab, smooth = true) => {
  const box = dScrollEl.value; const y = secTop(k);
  dSpy = true; dTab.value = k;
  if (box && y != null) box.scrollTo({ top: Math.max(0, y), behavior: smooth ? 'smooth' : 'auto' });
};
const onDScroll = () => {
  const box = dScrollEl.value; if (!box) return;
  const ks: DTab[] = ['loc', 'deal', 'nak', 'bld', 'graph'];
  let on: DTab | null = null;
  for (const k of ks) { const y = secTop(k); if (y != null && y <= box.scrollTop + 2) on = k; }
  if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) on = ks.filter((k) => secTop(k) != null).pop() ?? on;   // 끝까지 내리면 마지막 칸
  if (!on) on = ks.find((k) => secTop(k) != null) ?? 'deal';
  if (on !== dTab.value) { dSpy = true; dTab.value = on; }
};
watch(dTab, (k) => { if (dSpy) { dSpy = false; return; } void nextTick(() => goSec(k, false)); });
watch(detailJ, () => { void nextTick(() => { const k = dTab.value; dSpy = false; goSec(k, false); }); });
const dKind = ref<'sale' | 'rent'>('sale');
const allRows = computed<PriceRow[]>(() => (E.value?.allRows ?? []) as PriceRow[]);
const dRows = computed(() => allRows.value.filter((r) => r.jibun === detailJ.value).sort((a, b) => b.contractDate.localeCompare(a.contractDate)));
/** 건물명 — 지번만 있거나 '(655-11)' 꼴이면 같은 지번의 다른 거래 · 낙찰 사건 · 입지비교 · 호실 목록(대장 동이름)에서 찾아 끼운다(주소엔 건물명 규칙) */
const isJibunName = (n: string) => !n || /^\(?[\d-]+\)?$/.test(n.trim());
const noLotTail = (n: string) => String(n ?? '').replace(/\s*\(\d+(-\d+)?\)\s*$/, '');   // '그랜드비스타(661-1)' → '그랜드비스타'(지번은 아래 주소 줄에)
const bldNameOf = (j: string, raw?: string) => letterDongName(bldNameRaw(j, raw));   // 동은 알파벳(A동, 2026-12-13 규칙)
const bldNameRaw = (j: string, raw?: string) => {
  if (raw && !isJibunName(raw)) return noLotTail(raw);
  const r = allRows.value.find((x) => x.jibun === j && !isJibunName(x.name)); if (r) return noLotTail(r.name);
  const a = aucList.value.find((x) => x.a.lot === j && !isJibunName(x.a.name)); if (a) return a.a.name;
  const l = locRows.value.find((x) => !x.r.mine && x.r.jibun === j && !isJibunName(x.r.name)); if (l) return String(l.r.name);
  for (const x of allRows.value) { if (x.jibun !== j) continue; const w = String(hoOf(x) || '').split(/\s+/)[0]; if (w.length >= 3 && /[가-힣]/.test(w) && !/^[A-Za-z0-9가-힣]?\d*동$/.test(w) && !/호$/.test(w)) return w; }
  return raw && raw.trim() ? raw : j;
};
/** 상세 제목 — 건물명(실거래 → 낙찰 사건 → 입지비교 → 건축물대장 차례), 지번만 적지 않는다. 낙찰 줄에서 열면 층 · 호까지 */
const dName = computed(() => {
  const j = detailJ.value;
  const n = bldNameOf(j, dRows.value[0]?.name);
  return n !== j ? n : (facts.value && facts.value !== 'loading' && facts.value.name) || j;
});
const dUnit = computed(() => { const x = aucList.value.find((y) => y.a.i === aucPick.value && y.a.lot === detailJ.value); return x ? [x.a.floor ? `${x.a.floor}층` : '', x.a.ho ? `${String(x.a.ho).replace(/호$/, '')}호` : ''].filter(Boolean).join(' ') : ''; });
const dAddr = computed(() => [dRows.value[0]?.umdNm ?? region.value?.dong, detailJ.value].filter(Boolean).join(' '));
const dShown = computed(() => dRows.value.filter((r) => (dKind.value === 'sale' ? r.group === '매매' : r.group !== '매매')));
const dLast = computed(() => dShown.value[0] ?? null);
// 상세 건물 탭 — 건축물대장 표제부(사용승인 · 세대 · 엘베 · 주차)
const facts = ref<{ year?: number; households?: number; elevator: number; parking: number; name?: string } | null | 'loading'>(null);
watch(detailJ, async (j) => {
  facts.value = null; const e = E.value; if (!j || !e) return;
  facts.value = 'loading'; const umd = dRows.value[0]?.umdNm ?? region.value?.dong ?? '';
  const f = await getBuildingFacts(e.lotAddr(umd, j)).catch(() => null); if (detailJ.value !== j) return; facts.value = f;
});
const bldRows = computed(() => { const f = facts.value; if (!f || f === 'loading') return []; const hh = f.households ?? 0; return [['건물명', f.name || dName.value], ['사용승인', f.year ? `${f.year}년 · ${new Date().getFullYear() - f.year + 1}년차` : '-'], ['세대', hh ? `${hh}세대` : '-'], ['엘베', `${f.elevator}대`], ['주차', `${f.parking}대${hh ? ` · 세대당 ${(f.parking / hh).toFixed(1)}` : ''}`]] as Array<[string, string]>; });
/** 파란 점으로 고른 건물(상세 실거래 표 연파랑 칠) */
const dealHiJ = ref('');
const closeDetail = () => { dealHiJ.value = ''; detailJ.value = ''; pickedJ.value = ''; const e = E.value as { meOpen?: boolean; focusAuc?: number | null } | null; if (e) { e.meOpen = false; e.focusAuc = null; } };   // 닫으면 지도 선정물건 · 경매 고름도 풀어 다음 누름에 다시 열리게
// ===== 사진(시안) — 고정카드 '사진 N' 칩을 누르면 상세판 자리에 본건사진 · 기타사진. 올리기 · 붙여넣기 · 지우기는 손품조사 본건사진 함수 그대로 =====
const photoOpen = ref(false);
const photoBig = ref('');
const photoList = computed<string[]>(() => ((detEngine.value?.propertyPhotos ?? []) as Array<{ url: string }>).map((p) => p.url));
const onPhotoEv = () => { photoOpen.value = !photoOpen.value; photoBig.value = ''; if (photoOpen.value) closeDetail(); };
window.addEventListener('son:photo', onPhotoEv);
onBeforeUnmount(() => window.removeEventListener('son:photo', onPhotoEv));
// 칩 숫자 · 눌린 표시 — 고정카드는 웹이 그려 다시 그릴 때도 남게 window 에도 적는다
const paintPhotoChip = () => { const n = photoList.value.length; (window as unknown as { __sonPhotoN?: number }).__sonPhotoN = n; const el = document.querySelector('#itemHead .ih-photo'); if (!el) return; const b = el.querySelector('b'); if (b) b.textContent = String(n); el.classList.toggle('on', photoOpen.value); };
watch([photoList, photoOpen], paintPhotoChip, { immediate: true });
let photoMo: MutationObserver | null = null;
onMounted(() => { const h = document.getElementById('itemHead'); if (h) { photoMo = new MutationObserver(() => paintPhotoChip()); photoMo.observe(h, { childList: true }); } });
onBeforeUnmount(() => { photoMo?.disconnect(); (window as unknown as { __sonPhotoN?: number }).__sonPhotoN = undefined; });
watch(detailJ, (j) => { if (j) photoOpen.value = false; });
const photoInput = computed({ get: () => String(detEngine.value?.exteriorInput ?? ''), set: (v: string) => { if (detEngine.value) detEngine.value.exteriorInput = v; } });
// 지도 박스를 눌러도 상세판(시안) — 엔진이 고른 건물(focus)을 따라 연다. 탭은 단계에 맞춰
watch(() => E.value?.focus as string | undefined, (j) => {
  if (j && !j.startsWith('__') && step.value === 'price' && pTab.value === 'auc') { aucPick.value = null; dealHiJ.value = j; if (j === detailJ.value) dTab.value = 'deal'; }   // 파란 점 — 상세 실거래 표에서 그 건물 일반 거래 줄을 연파랑으로   // 경매결과 탭 — 같은 건물 낙찰 점을 눌렀다가 파란 점을 눌러도 목록 선택을 풀고 상세는 실거래로(2026-12-06 사용자)
  if (!j || j === detailJ.value || j.startsWith('__')) return;
  detailJ.value = j; pickedJ.value = j; dTab.value = step.value === 'loc' ? 'loc' : 'deal';   // 지도 실거래 점 · 박스 — 경매결과 탭이어도 상세는 실거래 칸(낙찰 점은 focusAuc 로 와서 경매결과 칸, 2026-12-06)
  // 지도에서 고르면 목록도 그 줄을 고르고 보이게(목록 → 지도와 짝, 12-03 사용자)
  if (step.value === 'loc') locPick.value = j === String(E.value?.lot ?? '') ? 'mine' : j;
  if (step.value === 'price' && pTab.value === 'auc') aucPick.value = null;   // 지도 실거래 점(파란 점) — 같은 건물이어도 다른 호실이라 낙찰 줄은 고르지 않는다(2026-12-06 사용자 '302호 · 202호'). 낙찰 점은 focusAuc 로 와서 그 줄을 고른다
  void nextTick(() => document.querySelector('.smp-body :is(.smp-llr, .smp-lr, .smp-alr).smp-on')?.scrollIntoView({ block: 'nearest' }));
});

// 지도 선정물건 박스 · 경매 박스를 눌러도 상세판(2026-12-05 사용자 '1번 · 골든밸리는 왜 안 나와') — 둘은 focus 가 아니라 meOpen · focusAuc 로 와서 상세가 안 열렸다
watch(() => E.value?.meOpen as boolean | undefined, (o) => {
  const j = String(E.value?.lot ?? ''); if (!o || !j) return;
  detailJ.value = j; pickedJ.value = j; dTab.value = step.value === 'loc' ? 'loc' : step.value === 'price' && pTab.value === 'auc' ? 'nak' : 'deal';
  if (step.value === 'loc') locPick.value = 'mine';
});
watch(() => E.value?.focusAuc as number | null | undefined, (i) => {
  if (i == null) return;
  const a = ((E.value?.aucRaw ?? []) as Auc[]).find((x) => x.i === i); if (!a?.lot) return;
  detailJ.value = a.lot; pickedJ.value = a.lot; dTab.value = 'nak'; aucPick.value = a.i; dealHiJ.value = '';
});

// ===== 표 — 거래 한 줄(실거래가 · 공시가/매매가율 · 전세가/갭 · 전용 · 엘베 · 건축 · 거리 · 층/호 · 주소 · 바로가기) =====
const tableOpen = ref(false);
const hoOnly = ref(false);
/** 전세가 — 같은 지번 · 같은 전용의 최근 실제 전세. 없으면 공시가 × 126%(회색 = 추정, 12-03 사용자) */
const jeonOf = (r: PriceRow) => {
  const j = allRows.value.filter((x) => x.group === '전세' && x.jibun === r.jibun && Math.abs(x.areaM2 - r.areaM2) < 0.01).sort((a, b) => b.contractDate.localeCompare(a.contractDate))[0];
  if (j) return { v: j.price, est: false };
  return r.pub ? { v: Math.round(r.pub * 1.26), est: true } : { v: 0, est: true };
};
/** 표 탭 — 입지비교(① 입지에서 열면) | 실거래(③ 시세에서 열면). 시안 그대로 두 탭 */
const tTab = ref<'loc' | 'deal'>('deal');
const openTable = (t: 'loc' | 'deal') => { tTab.value = t; closeDetail(); tableOpen.value = true; };
const distM = (a: { lat: number; lng: number } | null | undefined, b: { lat: number; lng: number } | null | undefined) => {
  if (!a || !b) return null; const R = 6371000; const rad = Math.PI / 180;
  const dLa = (b.lat - a.lat) * rad; const dLo = (b.lng - a.lng) * rad;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h));
};
/** 입지비교 표 줄 — 매매가 · 전세가는 최근 실거래 한 건(같은 전용), 전세가 없으면 공시가 × 126%(회색) */
const locTRows = computed(() => {
  const mePt = locRows.value.find((x) => x.r.mine)?.r.point ?? null;
  return locRows.value.map(({ r, rank }) => {
    const deals = (r.deals ?? []) as Array<{ kind: string; price: number; areaM2: number; contractDate: string }>;
    const sale = lastSaleOf(r);
    const jr = deals.filter((d) => d.kind === '전세' && (!sale || Math.abs(d.areaM2 - sale.areaM2) < 0.01)).sort((a, b) => b.contractDate.localeCompare(a.contractDate))[0];
    const j = r.mine ? String(E.value?.lot ?? '') : String(r.jibun ?? '');
    // 최근 매매 그 거래(실거래 줄) — 호 · 공시가를 그 거래의 호실로(2026-12-04 사용자 '층 옆에 몇 호', '공시가 옆에 매매가율'). 못 찾으면 같은 면적 호실 공시가
    const dg = (t: string) => String(t ?? '').replace(/\D/g, '');
    const saleRow = sale ? allRows.value.find((x) => x.jibun === j && x.group === '매매' && dg(x.contractDate) === dg(sale.contractDate) && x.price === sale.price) ?? null : null;
    const pubRow = saleRow?.pub ? saleRow : sale ? allRows.value.find((x) => x.jibun === j && x.pub && Math.abs(x.areaM2 - sale.areaM2) < 0.01) : null;
    const ho = saleRow ? hoShort(saleRow) : '';
    const jeon = jr ? { v: jr.price, est: false } : pubRow?.pub ? { v: Math.round(pubRow.pub * 1.26), est: true } : null;
    const d = r.mine ? null : distM(mePt, r.point);
    return { key: r.mine ? 'mine' : r.jibun, mine: !!r.mine, rank, name: r.name, score: r.tot == null ? '-' : String(Math.round(r.tot)),
      year: yearOf(r) ? `${yearOf(r)} / ${new Date().getFullYear() - yearOf(r) + 1}년차` : '-', elev: elevTx(r), fl: locFloor(r) === '-' ? '-' : `${locFloor(r)}${ho && ho !== '모름' ? ` ${ho}` : ''}`, area: areaTx(r.area),
      areaFull: r.area ? `${Number(r.area)}㎡ / ${(Number(r.area) / PY).toFixed(2)}평` : '-', pub: pubRow?.pub ? won(pubRow.pub) : '-', pr: sale && pubRow?.pub ? `${Math.round(sale.price / pubRow.pub * 100)}%` : '-',
      sale: sale ? won(sale.price) : '-', per: sale ? man(sale.price / (sale.areaM2 / PY)) : '-',
      jeon: jeon ? won(jeon.v) : '-', jEst: !!jeon?.est, gap: sale && jeon ? won(sale.price - jeon.v) : '-', jr: sale && jeon ? `${Math.round(jeon.v / sale.price * 100)}%` : '-',
      n: `${deals.filter((x) => x.kind !== '전세').length}건`, dist: d == null ? '-' : `${Math.round(d).toLocaleString('ko-KR')}m`, row: { r, rank } as LocRow };
  });
});
const tRows = computed(() => (hoOnly.value ? rows.value.filter((r) => hoOf(r)) : rows.value));
const goN = (r: PriceRow) => openNaverSpot([r.umdNm, r.jibun, r.name].filter(Boolean).join(' '));
const goP = (r: PriceRow) => openPlanetSpot([r.umdNm, r.jibun].filter(Boolean).join(' '));

// ===== 지도 모드 칩 =====
const mapMode = computed(() => {
  // '박스 = 최근 매매가' 글은 뺐다 — 알아듣기 어렵다(2026-12-05 사용자). 모든 단계 같게
  if (step.value === 'price' && pTab.value === 'auc') return { t: '경매결과', s: `낙찰 ${aucSum.value.n} → 매도 ${aucSum.value.sold} · 보유 ${aucSum.value.hold}` };
  if (step.value === 'loc') return { t: '입지', s: '순위' };
  if (step.value === 'demand') return { t: '수급', s: region.value?.dong ?? '' };
  return { t: ({ price: '실거래가', adj: '보정', ask: '호가', conc: '결론' } as Record<string, string>)[step.value] ?? '', s: step.value === 'price' ? `${live.value.length}건` : '' };
});

// 웹 고정카드(#itemHead)가 왼쪽 판 맨 위에 붙는다(웹 CSS) — 판은 그 높이만큼 내려 시작한다
const headH = ref(0);
let headRo: ResizeObserver | null = null;
// 시장분석 › 시세분석1 은 사건 카드 자리에 조회 카드(#son1Head)가 온다(2026-12-07) — 그 높이만큼 내린다
const watchHead = () => { const el = (document.body.classList.contains('son1-on') && document.getElementById('son1Head')) || document.getElementById('itemHead'); if (!el) { headH.value = 0; return; } headH.value = el.offsetHeight; headRo?.disconnect(); headRo = new ResizeObserver(() => { headH.value = el.offsetHeight; }); headRo.observe(el); };
onMounted(() => { watchHead(); window.setTimeout(watchHead, 600); });
onBeforeUnmount(() => headRo?.disconnect());
// 조건 자동 저장(12-03 결정 — 조회 · 저장 단추 없이) — 조건 · 기간 · 제외가 바뀌면 1.2초 뒤 물건 문서(marketPicks)에. 처음 불러온 값은 적지 않는다
let saveT = 0;
const SON_AUTOSAVE = false;   // 12-05 사용자 '초기화 옆에 저장 단추' — 저장은 [저장하기]로만(사용자에게 알리고 끔). 단추가 파랑이면 저장 안 한 고른 값이 있다
watch(() => { const e = E.value; return e && e.res ? JSON.stringify([e.sfDraft, e.viewMonths, e.dropped]) : ''; }, (nv, ov) => {
  if (!nv || !ov) return;
  if (SON_AUTOSAVE) { window.clearTimeout(saveT); saveT = window.setTimeout(() => { E.value?.saveChoices?.(); }, 1200); }
});
onBeforeUnmount(() => window.clearTimeout(saveT));
// 물건이 바뀌면 상세 · 표를 닫는다
watch(() => auction.value?.id, () => { closeDetail(); tableOpen.value = false; });
</script>

<template>
  <div class="smp">
    <p v-if="!auction" class="smp-empty">{{ isAddr ? '왼쪽에 주소를 입력하고 조회를 눌러 주세요.' : isRg ? '왼쪽에서 시도 · 시군구 · 읍면동을 고르고 조회를 눌러 주세요.' : '물건을 불러오는 중입니다…' }}</p>
    <template v-else>
      <!-- 지도(엔진) — 지도만 그린다 -->
      <div class="smp-map">
        <SonpumPricePage :key="auction.id" :auction="auction" :kind="kind" shell :dong-only="isRg" :loose="noItem" />
        <!-- 손품조사 화면(보정 · 호가 · 결론 칸을 아래 자리로 옮겨 그린다) — 실거래가 카드 자리는 안 보이게 -->
        <div id="sonNaverSlot" class="smp-hide" />
        <div v-if="!noItem" class="smp-hide"><AuctionDetailPage :key="`adp-${auction.id}`" mode="view" :id="auction.id" /></div>
        <!-- 수급 엔진 — 화면에는 안 보이고 값만(세대수 받기 · 매물수 저장 · 경매비중) -->
        <div v-if="dmEmbed" class="smp-hide"><AdminRegionDemandPage :key="`${auction.id}|${dmMonths}|${dmDeal}`" :embed="dmEmbed" :dong-label="true" :auc-share="isOps" /></div>
        <div v-if="step !== 'loc'" class="smp-mode"><b>{{ mapMode.t }}</b><span>{{ mapMode.s }}</span></div><!-- ①입지 '입지 순위' 알약은 뺐다(2026-12-05 사용자 — 가리기만 한다) -->
      </div>

      <!-- ===== 왼쪽 판 ===== -->
      <aside class="smp-panel" :style="{ top: `${headH + 20}px` }">
        <!-- 조건 — 모든 단계 공통(시안 그대로): 칩 7개 + 조절 아이콘, 닫히면 보기 단추 줄, 열리면 고른 칩의 판(높이 고정 102) + 초기화 · 조건 · 닫기 -->
        <div class="smp-card smp-flt">
          <div class="smp-flt-chips" :style="{ gridTemplateColumns: `repeat(${chips.length}, minmax(0, 1fr)) 53px` }">
            <button v-for="c in chips" :key="c.k" type="button" :class="['smp-chip', { 'smp-sel': fltOpen && sel === c.k }]" :title="c.mod ? '필터 걸림' : ''" @click="pickChip(c.k)"><span class="smp-chipt">{{ c.t }}<i v-if="c.mod" class="smp-moddot" aria-label="필터 걸림" /></span></button>
            <button type="button" :class="['smp-fic', { 'smp-on': fltOpen }]" :aria-label="fltOpen ? '필터 닫기' : '필터 열기'" @click="toggleFlt"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18" /><circle cx="8" cy="6" r="2.4" fill="#fff" /><circle cx="16" cy="12" r="2.4" fill="#fff" /><circle cx="10" cy="18" r="2.4" fill="#fff" /></svg></button>
          </div>
          <div v-if="!fltOpen" class="smp-flt-view">
            <span class="smp-seg2"><button type="button" :class="{ 'smp-on': tmVal === 'price' }" @click="tmVal = 'price'">실거래가</button><button type="button" :class="{ 'smp-on': tmVal === 'unit' }" @click="tmVal = 'unit'">전용단가</button></span>
            <span class="smp-seg2"><button type="button" :class="{ 'smp-on': tmYear === 'built' }" @click="tmYear = 'built'">준공년</button><button type="button" :class="{ 'smp-on': tmYear === 'deal' }" @click="tmYear = 'deal'">거래년</button></span>
            <span class="smp-seg2"><button type="button" :class="{ 'smp-on': areaUnit === 'py' }" @click="areaUnit = 'py'">평</button><button type="button" :class="{ 'smp-on': areaUnit === 'm2' }" @click="areaUnit = 'm2'">㎡</button></span>
            <button v-if="noItem" type="button" class="smp-fb smp-go" @click="goRegion">조회</button>
          </div>
          <template v-else-if="fv">
            <div class="smp-flt-body">
              <template v-if="sel === 'room'">
                <div class="smp-seg"><button v-for="o in ROOMS" :key="o.id" type="button" :class="{ 'smp-on': room && room.id === o.id }" @click="pickRoom(o.id)">{{ o.label }}</button></div>
              </template>
              <div v-else-if="sel === 'kind'" class="smp-seg"><button v-for="o in ([['villa', '연립다세대'], ['apt', '아파트'], ['officetel', '오피스텔']] as const)" :key="o[0]" type="button" :class="{ 'smp-on': rgKindPick === o[0] }" @click="pickRgKind(o[0])">{{ o[1] }}</button></div>
              <div v-else-if="sel === 'deal'" class="smp-seg"><button v-for="k in ['매매', '전세', '월세']" :key="k" type="button" :class="{ 'smp-on': fv.deal === k }" @click="setDraft({ kind: k as SearchFilter['kind'] })">{{ k }}</button></div>
              <div v-else-if="sel === 'period'" class="smp-seg"><button v-for="p in PERS" :key="p[0]" type="button" :class="{ 'smp-on': E && E.viewMonths === p[0] }" @click="setPeriod(p[0])">{{ p[1] }}</button></div>
              <div v-else-if="sel === 'radius'" class="smp-seg"><button v-for="r in RADII" :key="r[0]" type="button" :class="{ 'smp-on': Number(fv.d.range) === r[0] }" @click="setDraft({ range: r[0] })">{{ r[1] }}</button></div>
              <div v-else-if="sel === 'elev'" class="smp-seg"><button v-for="o in ([[null, '전체'], ['yes', '있음'], ['no', '없음']] as const)" :key="String(o[0])" type="button" :class="{ 'smp-on': fv.d.elev === o[0] }" @click="setDraft({ elev: o[0] })">{{ o[1] }}</button></div>
              <div v-else-if="sel === 'floor'" class="smp-seg"><button v-for="o in ([[null, '전체'], ['same', '같은층']] as const).filter((x) => !isRg || x[0] === null)" :key="String(o[0])" type="button" :class="{ 'smp-on': fv.d.floor === o[0] && !fv.d.floorLv }" @click="setDraft({ floor: o[0], floorLv: null })">{{ o[1] }}</button><select :class="['smp-fsel', { 'smp-on': !!fv.d.floorLv }]" :value="fv.d.floorLv ?? ''" aria-label="층 고르기" @change="(e) => { const v = Number((e.target as HTMLSelectElement).value) || null; setDraft({ floor: null, floorLv: v }); }"><option value="">층 선택</option><option v-for="n in [1, 2, 3, 4]" :key="n" :value="n">{{ n }}층</option><option :value="5">5층 이상</option></select></div>
              <div v-else-if="sel === 'area'" class="smp-rng2">   <!-- 지역 — 유형 옆 면적: 전용 · 건축 직접범위(2026-12-07 사용자) -->
                <RangeInputBox :label="areaBox.label" :min="areaBox.min" :max="areaBox.max" :lo="areaBox.lo" :hi="areaBox.hi" :base="areaBox.base" :lo-text="areaBox.loText" :base-text="areaBox.baseText" :hi-text="areaBox.hiText" :sub="areaBox.sub" allow-blank @update="areaBox.set" />
                <RangeInputBox label="건축" :min="1980" :max="YEAR_NOW" :lo="fv.d.year[0]" :hi="fv.d.year[1]" :base="meYear" :lo-text="fv.d.year[0] == null ? '' : String(fv.d.year[0])" :base-text="String(meYear || '')" :hi-text="fv.d.year[1] == null ? '' : String(fv.d.year[1])" :sub="fv.d.year[0] != null && fv.d.year[1] != null ? `${YEAR_NOW - fv.d.year[1] + 1}~${YEAR_NOW - fv.d.year[0] + 1}년차` : ''" allow-blank @update="(lo, hi) => setDraft({ year: [lo, hi] })" />
              </div>
              <template v-else-if="sel === 'basis'">
                <!-- 시안 그대로 — 윗줄: 유사도 | 직접범위 + 오른쪽 남은 칸 가운데 고른 값 · 범위 글. 아랫줄: 유사도 막대(판 폭 끝까지) 또는 면적 · 건축 두 상자 한 줄 -->
                <div class="smp-basis"><span class="smp-btab"><button type="button" :class="{ 'smp-on': fv.d.mode === 'sim' }" @click="setDraft({ mode: 'sim' })">유사도</button><button type="button" :class="{ 'smp-on': fv.d.mode === 'range' }" @click="setDraft({ mode: 'range' })">직접범위</button></span><span v-if="fv.d.mode === 'sim'" class="smp-simn"><b>{{ simD }}%</b> · {{ simText }}</span><span v-else-if="rangePm" class="smp-simn">{{ rangePm }}</span></div><!-- 직접범위 — 내 물건 기준 ± (2026-12-10 사용자) -->
                <div v-if="fv.d.mode === 'sim'" class="smp-simbar">
                  <span class="smp-simtrack" :style="{ '--p': `${((simD - 60) / 35) * 100}%` }"><input type="range" min="60" max="95" step="5" :value="simD" aria-label="유사도 기준" @input="simSet(Number(($event.target as HTMLInputElement).value))"></span>
                  <span class="smp-simt"><span v-for="v in [60, 65, 70, 75, 80, 85, 90, 95]" :key="v">{{ v }}%</span></span>
                </div>
                <div v-else class="smp-rng2">
                  <RangeInputBox :label="areaBox.label" :min="areaBox.min" :max="areaBox.max" :lo="areaBox.lo" :hi="areaBox.hi" :base="areaBox.base" :lo-text="areaBox.loText" :base-text="areaBox.baseText" :hi-text="areaBox.hiText" :sub="areaBox.sub" allow-blank @update="areaBox.set" />
                  <RangeInputBox label="건축" :min="1980" :max="YEAR_NOW" :lo="fv.d.year[0]" :hi="fv.d.year[1]" :base="meYear" :lo-text="fv.d.year[0] == null ? '' : String(fv.d.year[0])" :base-text="String(meYear || '')" :hi-text="fv.d.year[1] == null ? '' : String(fv.d.year[1])" :sub="fv.d.year[0] != null && fv.d.year[1] != null ? `${YEAR_NOW - fv.d.year[1] + 1}~${YEAR_NOW - fv.d.year[0] + 1}년차` : ''" allow-blank @update="(lo, hi) => setDraft({ year: [lo, hi] })" />
                </div>
              </template>
              <div v-if="fltHint" class="smp-hint">{{ fltHint }}</div>   <!-- 고른 값 안내 한 줄(기준은 뺌, 2026-12-05 사용자) -->
            </div>
            <div class="smp-flt-foot"><!-- 조건 설명 글은 뺐다(2026-12-05 사용자 '필터 내용 지워도 돼') — 필터를 열어도 박스 단추(실거래가 · 평단가 / 준공년 · 거래년 / 평 · ㎡)는 초기화 · 닫기 옆에(2026-12-05 사용자) --><span class="smp-seg2"><button type="button" :class="{ 'smp-on': tmVal === 'price' }" @click="tmVal = 'price'">실거래가</button><button type="button" :class="{ 'smp-on': tmVal === 'unit' }" @click="tmVal = 'unit'">전용단가</button></span><span class="smp-seg2"><button type="button" :class="{ 'smp-on': tmYear === 'built' }" @click="tmYear = 'built'">준공년</button><button type="button" :class="{ 'smp-on': tmYear === 'deal' }" @click="tmYear = 'deal'">거래년</button></span><span class="smp-seg2"><button type="button" :class="{ 'smp-on': areaUnit === 'py' }" @click="areaUnit = 'py'">평</button><button type="button" :class="{ 'smp-on': areaUnit === 'm2' }" @click="areaUnit = 'm2'">㎡</button></span><span class="smp-qsp" /><button type="button" class="smp-fb" @click="resetFlt">초기화</button><button v-if="noItem" type="button" class="smp-fb smp-go" @click="goRegion">조회</button><button v-if="!noItem" type="button" :class="['smp-fb', 'smp-save', E?.saving ? 'is-saving' : E?.choicesDirty ? 'is-dirty' : 'is-saved']" :disabled="!!E?.saving || !E?.choicesDirty" @click="E?.saveNow?.(true)">{{ E?.saving ? '저장 중…' : E?.choicesDirty ? '저장하기' : '저장됨' }}</button></div>
          </template>
        </div>

        <!-- 결론 칸 -->
        <div class="smp-card smp-tiles">
          <div v-for="t in tilesTop" :key="t.id" :class="['smp-tile', `smp-k-${t.id}`, { 'smp-tile-on': tileOn === t.id }]"><small>{{ t.k }}</small><b>{{ t.v }}</b></div>
        </div>

        <!-- 단계 -->
        <nav class="smp-card smp-steps" :style="{ gridTemplateColumns: `repeat(${stepsShown.length}, minmax(0, 1fr))` }">
          <button v-for="(s, i) in stepsShown" :key="s[0]" type="button" :class="{ 'smp-on': step === s[0] }" :disabled="!s[3]" :title="s[3] ? '' : '다음 단계에서 엽니다'" @click="step = s[0]"><span class="smp-no">{{ '①②③④⑤⑥'[noItem ? i + 1 : i] }}</span>{{ s[1] }}<span v-if="s[0] === 'conc'" class="smp-opsk4">운영</span><span v-if="s[0] === 'adj'" class="smp-opsk4 smp-beta">베타</span></button>
        </nav>

        <!-- 단계 내용 — ① 입지 -->
        <section v-if="step === 'loc'" class="smp-card smp-body">
          <div class="smp-stitle smp-noline smp-st2"><b>실사용자</b><small>내가 고른 경매 물건은 누구한테 팔릴까?</small></div><!-- 맨 위 제목은 실사용자, 입지비교 제목 · 표 단추는 세대구성 아래 표 위로(2026-12-05 사용자) -->
          <div class="smp-who"><span v-if="room" ref="whoEl" :class="['smp-whog', { 'smp-tight': whoTight }]"><span class="smp-whok">세대구성</span><span class="smp-whov">{{ whoTight ? tightTx(locWho) : locWho }}</span><i class="smp-whosep" aria-hidden="true" /><span class="smp-whok">입지조건</span><span class="smp-whov">{{ whoTight ? tightTx(locConds) : locConds }}</span></span><span v-else class="smp-whok">위 필터 '방수'를 고르면 세대구성 · 입지조건이 나옵니다</span></div>
          <div class="smp-stitle smp-noline smp-st2"><b>입지비교 {{ locRows.length.toLocaleString('ko-KR') }}<small class="smp-unit">건</small></b><small>내 선정 {{ kindWord }}는 몇 등일까?</small><button type="button" class="smp-tbl-btn" aria-label="표로 보기" @click="openTable('loc')"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M9 10v10" /></svg>표</button></div>
          <p v-if="!detEngine || locBusy" class="smp-msg">입지 자료를 불러오는 중입니다…</p>
          <template v-if="detEngine && !locBusy">
            <div class="smp-llt"><!-- 표 꼴(2026-12-05 사용자 '박스 말고 표 형식') — 머리 줄 + 줄마다 가는 선, 네 모서리 8px -->
            <!-- 거래금액 · 층 칸은 뺐다 — 입지 경쟁 우위를 보는 칸(조건별 점수)으로, 금액은 ③ 시세 · 상세 실거래에(2026-12-14 사용자 시안) -->
            <div class="smp-llh" :style="locGrid"><span>순위</span><span class="smp-l">{{ kindWord }}</span><span>입지</span><span v-for="c in locCols" :key="c.k">{{ c.t }}</span><span>면적</span><span>연식</span><span>엘베</span></div>
            <button v-for="x in locRows" :key="x.r.mine ? 'mine' : x.r.jibun" type="button" :class="['smp-llr', { 'smp-me': x.r.mine, 'smp-on': locPick === (x.r.mine ? 'mine' : x.r.jibun) }]" :style="locGrid" @click="pickLoc(x)">
              <span v-if="x.r.mine" class="smp-pin"><svg width="20" height="25" viewBox="0 0 26 32" aria-hidden="true"><path d="M13 31S2 21.5 2 12.5a11 11 0 0 1 22 0C24 21.5 13 31 13 31Z" fill="#e03131" /></svg><b>{{ x.rank ?? '' }}</b></span>
              <span v-else :class="['smp-rk', { 'smp-rkg': x.r.auc }]">{{ x.rank ?? '-' }}</span>
              <b class="smp-lnm"><span class="smp-lnmt" :data-tip="letterDongName(x.r.name)" data-tip-trunc>{{ letterDongName(x.r.name) }}</span><!-- 경매 칩은 뺐다 — 회색 순위 동그라미가 경매(2026-12-05 사용자) --></b>
              <b :class="['smp-lsc', 'smp-lcs', 'smp-ltot', { 'smp-best': x.rank === 1 }]" :style="{ '--p': `${Math.max(0, Math.min(100, Math.round(Number(x.r.tot ?? 0))))}%` }">{{ x.r.tot == null ? '-' : Math.round(x.r.tot) }}<i aria-hidden="true" /></b>   <!-- 입지(합계)도 같은 막대, 1위 초록(2026-12-14 사용자) -->
              <span v-for="(c, ci) in locCols" :key="c.k" :class="['smp-lcs', locScoreCls(x.r, ci)]" :style="{ '--p': `${Math.max(0, Math.min(100, Number(x.r.pts?.[ci] ?? 0)))}%` }">{{ x.r.pts?.[ci] == null ? '-' : x.r.pts[ci] }}<i aria-hidden="true" /></span>
              <span>{{ areaTx(x.r.area) }}</span><span>{{ yearOf(x.r) || '-' }}</span><span>{{ elevTx(x.r) }}</span>
            </button>
            </div>
            <p v-if="!locRows.length" class="smp-msg">{{ room ? `비교할 ${kindWord}를 찾는 중입니다…` : '방수를 고르면 입지 순위가 나옵니다.' }}</p>
          </template>
        </section>

        <!-- 단계 내용 — ② 수급 -->
        <section v-if="step === 'demand'" class="smp-card smp-body">
          <div class="smp-stitle smp-noline smp-st2"><b>수급분석</b><span class="smp-area">{{ region?.dong }}</span><small>얼마나 빨리 팔릴까?</small></div>
          <div class="smp-desc smp-desc-b"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6b7280" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z" /></svg><span>{{ [region?.dong, kindNow === '전세' ? '전세' : '매매', `최근 ${per}`].filter(Boolean).join(' · ') }}</span></div>
          <p v-if="!D" class="smp-msg">수급 자료를 불러오는 중입니다…</p>
          <template v-else>
            <!-- 네 칸씩 두 줄(2026-12-04 사용자 '다시 4개로 두 줄') — 위: 거래량 · 총 세대수 · 총 매물수 · 경매비중(운영), 아래: 회전율 · 매물율 · 소화율 · 소화기간 -->
            <!-- 윗줄 거래량 · 총 세대수 · 거래 회전율, 아랫줄 총 매물수 · 매물율 · 소화율 · 소화기간(2026-12-13 사용자 — 회전율 ↔ 매물수 자리 바꿈, 앱과 같게) -->
            <div v-for="(row, ri) in dmCellRows" :key="ri" class="smp-dm" :style="{ gridTemplateColumns: `repeat(${row.length}, minmax(0, 1fr))` }">
              <div v-for="c in row" :key="c.id" :class="['smp-dmc', { 'smp-lit': lit(c.id) }]" @mouseenter="dmLit = c.id" @mouseleave="dmLit = ''">
                <span class="smp-dmh"><InfoTip float :rows="dmTipOf(c.id)" under="box" align="start">{{ c.k }}</InfoTip></span>
                <template v-if="c.input"><span class="smp-dmrow"><input type="text" inputmode="numeric" v-keep="dmListings" placeholder="입력" aria-label="총 매물수" class="smp-dmin" @change="setListings"><button type="button" class="smp-ab smp-n smp-nv2" title="네이버 부동산 매물" aria-label="네이버 부동산 매물" @click="goNaverDong">N</button></span><span class="smp-dml" aria-hidden="true">&nbsp;</span></template>
                <template v-else><b :style="c.c ? { color: c.c } : undefined"><small v-if="c.pre" class="smp-dmpre">{{ c.pre }}</small>{{ c.v }}<small v-if="c.u">{{ c.u }}</small></b><span class="smp-dml">{{ c.line }}</span></template>
              </div>
            </div>
            <div v-if="dmOp" class="smp-op"><b class="smp-opt">{{ dmOp.title }}</b><span>{{ dmOp.line }}</span></div>
            <p v-else class="smp-msg">총 매물수를 적으면 종합 의견이 나옵니다.</p>
            <div v-if="aucBox" class="smp-aucbox"><span class="smp-opsk3">운영</span><b class="smp-aucbox-t">경매 비중</b>
              <span>낙찰 <b>{{ aucBox.all }}</b> → 매도 <b>{{ aucBox.sold }}</b> · 보유추정 <b>{{ aucBox.hold }}</b></span>
              <small>낙찰 {{ aucBox.all }} = {{ aucBox.inPeriod }} ({{ aucBox.per }}) + {{ aucBox.before }} ({{ aucBox.per }} 이전)</small>
              <small>실거래 {{ aucBox.deals }}건 중 낙찰 {{ aucBox.all }}건 · 매도 {{ aucBox.sold }}건 {{ aucBox.pct }} · 보유추정 {{ aucBox.hold }}건<template v-if="aucBox.mo"> 소진 약 {{ aucBox.mo }}개월</template></small>
            </div><!-- 경매 비중 정리(운영) — 낙찰 = 매도 + 보유추정, 실거래분석 · 낙찰분석과 같은 셈(2026-12-06 사용자) -->
          </template>
        </section>

        <!-- 단계 내용 — ④ 보정(시안 그대로) -->
        <section v-if="step === 'adj'" class="smp-card smp-body">
          <!-- 위 제목 · 필터 설명 · 기준가 줄은 뺐다 — 보정 단계는 빌라 · 호실 개별성 표만(2026-12-06 사용자) -->
          <p v-if="!adjBase" class="smp-msg">보정 자료를 불러오는 중입니다…</p>
          <!-- 같은 지번이 기준 — 거래마다 그 호실 ↔ 내 호실(다른 점 칩 + %), 빌라 개별성은 안 본다(같은 건물, 2026-12-13 사용자 시안) -->
          <template v-else-if="fin && fin.basis === 'same'">
            <div class="smp-adj-res smp-adj-top"><div><small>① 동일지번 · 보정 전</small><b>{{ won(fin.raw) }}</b></div><div><small>보정</small><b class="smp-blue">{{ sameAdjTx }}</b></div><div><small>② 보정 뒤</small><b>{{ won(fin.value) }}</b></div></div>
            <div class="smp-sadj">
              <span class="smp-sah">거래</span><span class="smp-sah">다른 점</span><span class="smp-sah smp-r">보정</span><span class="smp-sah smp-r">평단가</span>
              <template v-for="x in sameAdjRows" :key="x.key">
                <span class="smp-san"><b>{{ x.t }}</b><small>{{ x.s }}</small></span>
                <span class="smp-saw"><button v-for="w in SAME_WHY" :key="w" type="button" :class="{ 'smp-on': x.why.includes(w) }" @click="detEngine?.toggleSameWhy(x.key, w)">{{ w }}</button></span>
                <span class="smp-sap"><input type="text" :value="x.pct ? String(x.pct) : ''" placeholder="0" :aria-label="`${x.t} 보정 %`" @change="detEngine?.setSameAdj(x.key, ($event.target as HTMLInputElement).value)"><em>%</em></span>
                <span class="smp-sav"><small v-if="x.pct">{{ man(x.py) }}</small><b>{{ man(x.adj) }}</b></span>
              </template>
            </div>
            <p class="smp-adj-note">다른 점이 있는 거래만 칩 · % 를 적는다(내 쪽이 못하면 −). 평형 차이는 평단가로 이미 맞췄고, 동일지번이라 빌라 개별성은 0</p>
            <div class="smp-adj-f">{{ sameFormula }}</div>
          </template>
          <template v-else>
            <div class="smp-adj-res smp-adj-top"><div><small>① 매도가 예상</small><b>{{ adjBase.est }}</b></div><div><small>보정</small><b class="smp-blue">{{ adjBase.adj }}</b></div><div><small>② 개별성 보정</small><b>{{ adjBase.after }}</b></div></div>
            <div class="smp-adj-f">{{ adjBase.formula2 }}</div>
            <!-- 유사빌라 기준 — 보정할 일이 드물어 처음엔 접어 둔다(2026-12-13 사용자 '유사는 보정 쓸 케이스가 거의 없다') -->
            <button type="button" class="smp-adj-fold" :aria-expanded="adjOpen" @click="adjOpen = !adjOpen"><b>빌라 · 호실 개별성</b><span>{{ adjBase.adj }}</span><em>{{ adjOpen ? '접기 ▴' : '펼치기 ▾' }}</em></button>
            <div v-for="t in (adjOpen ? adjTables : [])" :key="t.key" class="smp-adj-t">
              <div class="smp-adj-th"><b>{{ t.title }}</b><small>{{ t.hint }}</small><button type="button" class="smp-mini" @click="t.reset">초기화</button><button v-if="t.moreOn" type="button" class="smp-mini" @click="t.moreGo">{{ t.moreT }}</button></div>
              <div class="smp-adj-g">
                <span v-for="h in t.head" :key="h" class="smp-adj-h">{{ h }}</span>
                <template v-for="r in t.rows" :key="r.id">
                  <span class="smp-adj-l"><InfoTip float :rows="r.tip" align="start">{{ r.label }}</InfoTip></span>
                  <span class="smp-adj-c">
                    <span v-if="r.auto" class="smp-adj-auto"><b>{{ r.autoTx }}</b><small v-if="!r.noAutoTag">자동</small></span>
                    <span v-for="(g, gi) in r.groups" :key="gi" class="smp-adj-opts"><button v-for="o in g.opts" :key="o.t" type="button" :style="chipStyle(o.on)" @click="o.pick">{{ o.t }}</button></span>
                  </span>
                  <span class="smp-adj-r"><input type="text" v-keep="r.rateVal" :placeholder="r.rateDef" :aria-label="`${r.label} ${r.money ? '수리 금액' : '비율'}`" :class="{ 'smp-money': r.money }" @input="r.setRate"><small v-if="r.money">만</small><button v-if="!r.money" type="button" title="기본값으로" class="smp-rs" @click="r.resetRate">↺</button></span>
                  <span class="smp-adj-x">
                    <small v-if="r.locked" class="smp-lock">시세분석 조건으로 맞춤 · 0%</small>
                    <b v-else-if="r.money" class="smp-blue">{{ r.moneyTxt }}</b>
                    <span v-else class="smp-cmp"><button v-for="c in r.cmps" :key="c.t" type="button" :style="c.style" @click="c.pick">{{ c.t }}</button></span>
                  </span>
                </template>
                <span class="smp-adj-sum">합계</span><span class="smp-adj-sum" /><span class="smp-adj-sum" /><b class="smp-adj-sum smp-blue">{{ t.sum }}</b>
              </div>
            </div>
          </template>
        </section>
        <div class="smp-hide"><div id="sonUnitSlot" /></div>
        <!-- 단계 내용 — ⑤ 호가(시안 그대로) -->
        <section v-if="step === 'ask'" class="smp-card smp-body">
          <div class="smp-stitle smp-noline smp-st2"><b>호가매물 · 유선상담</b><small>지금 내놓은 값 · 부동산 말은?</small></div>
          <div class="smp-desc smp-desc-b"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6b7280" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z" /></svg><span>{{ descText }}</span></div>
          <p v-if="!askGroups.length" class="smp-msg">호가 자료를 불러오는 중입니다…</p>
          <div v-for="g in askGroups" :key="g.label" class="smp-ask-g">
            <div class="smp-ask-h"><span class="smp-ref">참고</span><b>{{ g.label }}</b><span class="smp-rowctl"><button type="button" :disabled="!g.canMinus" @click="g.minus">−</button><button type="button" :disabled="!g.canPlus" @click="g.plus">＋</button></span></div>
            <div v-for="r in g.rows" :key="r.i" class="smp-ask-r">
              <label class="smp-ask-a"><span>호가</span><input type="text" v-keep="r.ask" placeholder="입력" aria-label="매매호가(저가)" @change="r.setAsk"></label>
              <span class="smp-ask-p"><small>전용단가</small> {{ r.unit }}</span>
              <label class="smp-ask-m"><input type="text" v-keep="r.area" placeholder="입력" aria-label="전용면적" @change="r.setArea"><span>{{ areaUnit === 'py' ? '평' : '㎡' }}</span></label>
              <!-- 첫 줄 끝 — 지도 단추 둘 · 이 줄 지우기(2026-12-10 사용자) -->
              <span class="smp-ask-b"><button type="button" class="smp-ab smp-p" title="부동산플래닛" @click="r.goP">P</button><button type="button" class="smp-ab smp-n" title="네이버 부동산" @click="r.goN">N</button><button type="button" class="smp-ask-x" aria-label="이 줄 지우기" title="이 줄 지우기" @click="r.del">−</button></span>
              <span class="smp-ask-d"><!-- 경매빌라 이름 글은 뺐다(2026-12-06 사용자) --><input type="text" v-keep="r.addr" :placeholder="g.sim ? '주소 입력' : '동 · 층 · 호 입력'" aria-label="주소" @change="r.setAddr"></span>
              <!-- 실거래 칩 · 내용은 뺐다 — 지도 박스를 누르면 상세에서 본다(2026-12-06 사용자) -->
              <input type="text" class="smp-ask-e" v-keep="r.note" placeholder="비고 입력" aria-label="비고" @change="r.setNote">
            </div>
          </div>
          <div v-if="agency" class="smp-call">
            <div class="smp-ask-h"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#2b4fd8" stroke-width="2" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" /></svg><b>부동산 유선상담</b><span class="smp-rowctl"><button type="button" class="smp-mini" @click="detEngine?.openAgencyBook()">업체정보</button><button type="button" @click="detEngine?.removeLastAgencyRow()">−</button><button type="button" @click="detEngine?.addAgencyRow()">＋</button></span></div>
            <div class="smp-agency"><AgencyTable :rows="agency.rows" :min-rows="agency.min" :hide-note="true" :compact="true" :near-addr="agency.near" @change="detEngine?.persistSoon()" @remove="(i: number) => detEngine?.removeAgencyRow(i)" /></div>
          </div>
        </section>
        <!-- 단계 내용 — ⑥ 결론(운영, 시안 그대로) -->
        <section v-if="step === 'conc'" class="smp-card smp-body">
          <div class="smp-stitle smp-noline smp-st2"><b>시세결론</b><small>얼마에 팔 수 있나 — 급매가</small></div>
          <div class="smp-desc smp-desc-b"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6b7280" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z" /></svg><span>{{ descText }}</span></div>
          <div class="smp-cc">
            <span class="smp-cch" /><span class="smp-cch">구분</span><span class="smp-cch">조사가격</span><span class="smp-cch">평당가</span>
            <template v-for="r in concRows" :key="r.key">
              <span class="smp-ccb"><input type="checkbox" :checked="r.on" aria-label="평균에 넣기" @change="r.toggle"></span>
              <span class="smp-ccl"><InfoTip float v-if="r.tip.length" :rows="r.tip" align="start">{{ r.label }}</InfoTip><template v-else>{{ r.label }}</template><em v-if="r.tag" :class="['smp-cctag', { 'smp-ref': r.tag === '참고' }]">{{ r.tag }}</em></span>
              <template v-if="r.has"><b class="smp-ccv"><span>{{ r.v }}</span></b><span class="smp-ccp"><span>{{ r.p }}</span></span></template>
              <span v-else class="smp-ccn">{{ r.none }}</span>
            </template>
            <span class="smp-ccm" /><b class="smp-ccm">평균</b><b class="smp-ccm smp-ccv"><span>{{ concMean.v }}</span></b><span class="smp-ccm smp-ccp"><span>{{ concMean.p }}</span></span>
            <span class="smp-ccq" /><b class="smp-ccq smp-red">급매가</b><span class="smp-ccq smp-ccv"><input type="text" v-keep="quickWon ? won(quickWon) : ''" placeholder="급매가 입력" aria-label="급매가" @change="setQuick"></span><span class="smp-ccq smp-ccp"><span>{{ quickWon && myPy ? man(quickWon / myPy) : '-' }}</span></span>
            <span class="smp-ccnote"><b>비고</b><input type="text" v-keep="concNote" placeholder="비고 입력" aria-label="비고" @change="setConcNote"></span>
          </div>
          <div v-if="concAuc" class="smp-ccauc"><span class="smp-evk smp-redk">경매결과</span><span>{{ concAuc }}</span></div>
        </section>
        <div class="smp-hide"><div id="sonAskSlot" :ref="(el) => { sonAskReady = !!el; }" /></div>

        <!-- 단계 내용 — ③ 시세 -->
        <section v-if="step === 'price'" class="smp-card smp-body">
          <div class="smp-b-head">
            <span class="smp-tabs"><button type="button" :class="{ 'smp-on': pTab === 'deal' }" @click="pTab = 'deal'">실거래가 <em>{{ rows.length.toLocaleString('ko-KR') }}<small class="smp-unit">건</small></em></button><button v-if="aucOn" type="button" :class="{ 'smp-on': pTab === 'auc' }" @click="pTab = 'auc'">경매결과 <em>{{ aucList.length.toLocaleString('ko-KR') }}<small class="smp-unit">건</small></em><span class="smp-opsk3">운영</span></button></span>
            <button type="button" class="smp-tbl-btn" aria-label="표로 보기" @click="openTable('deal')"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M9 10v10" /></svg>표</button>
          </div>
          <div class="smp-desc smp-desc-b"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6b7280" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z" /></svg><span>{{ descText }}</span></div>
          <template v-if="pTab === 'auc' && aucOn">
            <div class="smp-asum"><!-- 낙찰 · 매도 · 보유추정 수는 지도 위 · 목록에 이미 있어 뺐다(2026-12-06 사용자) --><span class="smp-asr2">낙찰가율 <b>{{ aucSum.rate ? `${aucSum.rate.toFixed(1)}%` : '-' }}</b> · 응찰 <b>{{ aucSum.bids ? `${aucSum.bids}명` : '-' }}</b> · <b>{{ aucSum.fails }}</b></span></div><!-- 낙찰가율 · 응찰 · 차수는 아랫줄로(2026-12-06 사용자) -->
            <label class="smp-with"><input v-model="aucWithDeals" type="checkbox">실거래 같이 보기</label>
            <div class="smp-llt smp-plt smp-alt"><!-- 경매결과도 실거래와 같은 표 꼴(2026-12-06 사용자) -->
            <div class="smp-alh"><span /><span>{{ kindWord }} · 호</span><span>매각일</span><span>낙찰가율</span><span>현황</span><span class="smp-r">낙찰가</span></div>
            <div v-if="!isRg" :class="['smp-alr', 'smp-me', { 'smp-on': myAuc && aucPick === myAuc.a.i }]" @click="myAuc ? pickAuc(myAuc) : pickMe()"><svg width="20" height="24" viewBox="0 0 26 32" aria-hidden="true"><path d="M13 31S2 21.5 2 12.5a11 11 0 0 1 22 0C24 21.5 13 31 13 31Z" fill="#e03131" /><circle cx="13" cy="12.5" r="4.5" fill="#fff" /></svg><b class="smp-nm">{{ [myName, myAuc ? (myAuc.a.ho ? `${myAuc.a.ho}호` : '') : myFlHo].filter(Boolean).join(' ') }}</b><template v-if="myAuc"><span>{{ myAuc.a.date.slice(2) }}</span><span>{{ myAuc.a.rate.toFixed(1) }}%</span><span class="smp-stc"><span :class="myAuc.after?.k === 'sell' ? 'smp-st-s' : 'smp-st-h'">{{ myAuc.after?.k === 'sell' ? '매도' : '보유' }}</span><span v-if="dealOf(myAuc)" :class="['smp-dk', { d: dealOf(myAuc) === '직거래' }]">{{ dealOf(myAuc) }}</span></span><b class="smp-r smp-red">{{ won(myAuc.a.pr) }}</b></template><template v-else><span class="smp-red">입찰</span><span>-</span><span>-</span><b class="smp-r smp-red">{{ String(auction.eventDate || '').slice(2, 10).replace(/-/g, '.') }}</b></template></div><!-- 선정물건 — 이미 낙찰됐으면 실제 매각일 · 낙찰가율 · 현황 · 낙찰가, 아직이면 입찰 날짜(2026-12-06 사용자) -->
            <button v-for="x in aucList" :key="x.a.i" type="button" :class="['smp-alr', { 'smp-on': aucPick === x.a.i }]" @click="pickAuc(x)">
              <i :class="x.after?.k === 'sell' ? 'smp-ds' : 'smp-dh'" />
              <b class="smp-nm" :data-tip="[x.a.lot === String(E?.lot ?? '') ? myName : bldNameOf(x.a.lot, x.a.name), aucDong(x.a), x.a.ho ? `${x.a.ho}호` : ''].filter(Boolean).join(' ')" data-tip-trunc>{{ [x.a.lot === String(E?.lot ?? '') ? myName : bldNameOf(x.a.lot, x.a.name), aucDong(x.a), x.a.ho ? `${x.a.ho}호` : ''].filter(Boolean).join(' ') }}</b>
              <span>{{ x.a.date.slice(2) }}</span><span>{{ x.a.rate.toFixed(1) }}%</span>
              <span class="smp-stc"><span :class="x.after?.k === 'sell' ? 'smp-st-s' : 'smp-st-h'">{{ x.after?.k === 'sell' ? '매도' : '보유' }}</span><span v-if="dealOf(x)" :class="['smp-dk', { d: dealOf(x) === '직거래' }]">{{ dealOf(x) }}</span></span>
              <b class="smp-r">{{ won(x.a.pr) }}</b>
            </button>
            </div>
            <p v-if="!aucList.length" class="smp-msg">{{ E && E.aucReady === false ? '낙찰 자료를 불러오는 중입니다…' : '조건에 맞는 낙찰이 없습니다.' }}</p>
          </template>
          <template v-else>
          <!-- 빌라 가격동향 그래프는 오른쪽 상세 판 '건물' 아래 '그래프' 칸으로 옮겼다(2026-12-13 사용자) -->
          <div v-if="(trimOn && minMax) || nOff" class="smp-trim"><span v-if="trimOn && minMax">{{ tmVal === 'price' ? '거래금액' : '전용단가' }} 최저 <b>{{ tmVal === 'price' ? won(minMax.lo.price) : man(minMax.lo.perPy) }}</b> · 최고 <b>{{ tmVal === 'price' ? won(minMax.hi.price) : man(minMax.hi.perPy) }}</b></span><button v-if="nOff" type="button" class="smp-trim-rs" :data-tip="`뺀 거래 ${nOff}건 모두 되살리기`" @click="clearOff">↺ 초기화</button><button v-if="trimOn && minMax" type="button" class="smp-trim-mm" @click="trimBoth">최저 · 최고 빼기</button></div>
          <p v-if="E && E.loading" class="smp-msg">실거래를 불러오는 중입니다…</p>
          <p v-else-if="E && E.errorMsg" class="smp-msg smp-err">{{ E.errorMsg }}</p>
          <template v-else>
            <!-- 아파트 · 지역 조회 — 예전 한 표 -->
            <div v-if="!fin" class="smp-llt smp-plt"><!-- 시세 실거래도 입지비교와 같은 표 꼴(머리 띠 · 줄마다 가는 선 · 네 모서리 8px, 2026-12-05 사용자) -->
            <div class="smp-lh"><span /><span>{{ kindWord }}</span><span>계약일</span><span>전용</span><span>층 · 호</span><span class="smp-c">{{ valHead }}</span><span>제외</span></div>
            <div v-if="!isRg" :class="['smp-lr', 'smp-me', { 'smp-on': pickedJ && pickedJ === String(E?.lot ?? '') }]" @click="pickMe"><svg width="20" height="24" viewBox="0 0 26 32" aria-hidden="true"><path d="M13 31S2 21.5 2 12.5a11 11 0 0 1 22 0C24 21.5 13 31 13 31Z" fill="#e03131" /><circle cx="13" cy="12.5" r="4.5" fill="#fff" /></svg><span :class="['smp-nm', { 'smp-nm2': myDongTx }]"><b :data-tip="myName" data-tip-trunc>{{ myName }}</b><small v-if="myDongTx">{{ myDongTx }}</small></span><span>-</span><span>{{ areaTx(Number(auction.buildingAreaM2) || 0) }}</span><span>{{ myFlHo }}</span><b class="smp-v smp-red">{{ myRowVal }}</b><span class="smp-est">(예상)</span></div><!-- 선정물건 값은 계산한 예상가 — 제외 칸 자리에 '예상'(2026-12-06 사용자) -->
              <div v-for="r in rows" :key="r.id" :class="['smp-lr', { 'smp-off': E && E.isOff(r), 'smp-on': pickedJ === r.jibun }]" @click="pickRow(r)">
                <i :class="['smp-dot', { 'smp-dup': tagOf(r) === '최고', 'smp-ddn': tagOf(r) === '최저' }]" :style="{ background: KIND_DOT[r.group] }" :title="tagOf(r) || undefined" :aria-label="tagOf(r) || undefined" />
                <span :class="['smp-nm', { 'smp-nm2': rowDong(r) }]"><b :data-tip="bldNameOf(r.jibun, r.name)" data-tip-trunc>{{ bldNameOf(r.jibun, r.name) }}</b><small v-if="rowDong(r)" :data-tip="rowDong(r)" data-tip-trunc>{{ rowDong(r) }}</small></span>
                <span>{{ ymd(r.contractDate) }}</span><span>{{ areaTx(r.areaM2) }}</span>
                <span class="smp-fh"><span>{{ r.floorNo }}층</span><small :data-tip="hoList(r)" data-tip-trunc>{{ hoList(r) }}</small></span>
                <b class="smp-v">{{ valOf(r) }}</b>
                <input type="checkbox" aria-label="이 거래 제외" :checked="E ? E.isOff(r) : false" @click.stop @change="E && E.toggleDrop(r)">
              </div>
            </div>
            <!-- 빌라 — 동일지번 · 유사빌라 상자 따로(2026-12-13 사용자 시안). 기준 상자가 위 · 파랑, 참고 상자는 회색 + [기준으로] -->
            <div v-else class="smp-dboxes">
              <div v-for="g in dealBoxes" :key="g.k" :class="['smp-dbox', { 'smp-base': g.base }]">
                <div class="smp-dbh"><em :class="['smp-grp-tag', { ref: !g.base }]">{{ g.base ? '기준' : '참고' }}</em><b>{{ g.t }}</b><small v-if="g.sub">{{ g.sub }}</small><span v-if="g.py" class="smp-dbpy">{{ g.py }}</span><button v-if="!g.base && g.n" type="button" class="smp-dbgo" @click="setBasis(g.k as 'same' | 'sim')">기준으로</button></div>
                <template v-if="g.rows.length || g.me">
                  <div class="smp-llt smp-plt">
                  <div class="smp-lh"><span /><span>{{ kindWord }}</span><span>계약일</span><span>전용</span><span>층 · 호</span><span class="smp-c">{{ valHead }}</span><span>제외</span></div>
                  <div v-if="g.me" :class="['smp-lr', 'smp-me', { 'smp-on': pickedJ && pickedJ === String(E?.lot ?? '') }]" @click="pickMe"><svg width="20" height="24" viewBox="0 0 26 32" aria-hidden="true"><path d="M13 31S2 21.5 2 12.5a11 11 0 0 1 22 0C24 21.5 13 31 13 31Z" fill="#e03131" /><circle cx="13" cy="12.5" r="4.5" fill="#fff" /></svg><span :class="['smp-nm', { 'smp-nm2': myDongTx }]"><b :data-tip="myName" data-tip-trunc>{{ myName }}</b><small v-if="myDongTx">{{ myDongTx }}</small></span><span>-</span><span>{{ areaTx(Number(auction.buildingAreaM2) || 0) }}</span><span>{{ myFlHo }}</span><b class="smp-v smp-red">{{ myRowVal }}</b><span class="smp-est">(예상)</span></div><!-- 선정물건 값은 계산한 예상가 — 제외 칸 자리에 '예상'(2026-12-06 사용자) -->
              <div v-for="r in g.rows" :key="r.id" :class="['smp-lr', { 'smp-off': E && E.isOff(r), 'smp-on': pickedJ === r.jibun }]" @click="pickRow(r)">
                <i :class="['smp-dot', { 'smp-dup': tagOf(r) === '최고', 'smp-ddn': tagOf(r) === '최저' }]" :style="{ background: KIND_DOT[r.group] }" :title="tagOf(r) || undefined" :aria-label="tagOf(r) || undefined" />
                <span :class="['smp-nm', { 'smp-nm2': rowDong(r) }]"><b :data-tip="bldNameOf(r.jibun, r.name)" data-tip-trunc>{{ bldNameOf(r.jibun, r.name) }}</b><small v-if="rowDong(r)" :data-tip="rowDong(r)" data-tip-trunc>{{ rowDong(r) }}</small></span>
                <span>{{ ymd(r.contractDate) }}</span><span>{{ areaTx(r.areaM2) }}</span>
                <span class="smp-fh"><span>{{ r.floorNo }}층</span><small :data-tip="hoList(r)" data-tip-trunc>{{ hoList(r) }}</small></span>
                <b class="smp-v">{{ valOf(r) }}</b>
                <input type="checkbox" aria-label="이 거래 제외" :checked="E ? E.isOff(r) : false" @click.stop @change="E && E.toggleDrop(r)">
              </div>
                  </div>
                  <div v-if="g.base && fin.raw" class="smp-dbf"><span>평단가 중간값 {{ man(fin.rawPy) }} × 내 전용 {{ myPy.toFixed(2) }}평</span><b>보정 전 {{ won(fin.raw) }}</b></div>
                </template>
                <div v-else class="smp-dbe">거래 없음</div>
              </div>
            </div>
            <p v-if="!rows.length" class="smp-msg">조건에 맞는 거래가 없습니다.</p>
          </template>
          </template>
        </section>
      </aside>

      <!-- ===== 상세 판 — 왼쪽 판 오른쪽 ===== -->
      <aside v-if="detailJ" class="smp-detail">
        <div class="smp-d-head"><div class="smp-d-t"><svg v-if="detailJ && detailJ === String(E?.lot ?? '')" class="smp-d-pin" width="16" height="20" viewBox="0 0 26 32" role="img" aria-label="선정물건"><path d="M13 31S2 21.5 2 12.5a11 11 0 0 1 22 0C24 21.5 13 31 13 31Z" fill="#e03131" /><circle cx="13" cy="12.5" r="4.5" fill="#fff" /></svg><b class="smp-d-nm">{{ dName === detailJ ? dAddr : `${dAddr} ${dName}` }}</b><span v-if="dUnit" class="smp-d-unit">{{ dUnit }}</span></div><button type="button" class="smp-d-x" aria-label="닫기" @click="closeDetail">×</button></div>
        <!-- 한 판(2026-12-05 사용자 — 탭 구조 그대로 한 화면에 이어 붙이고 스크롤하면 탭이 따라 바뀜) — 사진은 올라가고 탭 줄은 위에 붙는다 -->
        <div ref="dScrollEl" class="smp-d-scroll" @scroll.passive="onDScroll">
        <nav ref="dTabsEl" class="smp-d-tabs">
          <button v-for="t in ([['loc', '입지', !!locDetail], ['deal', '실거래', true], ['nak', '경매결과', aucOn], ['bld', '건물', true], ['graph', '그래프', !!trend]] as const)" :key="t[0]" type="button" :class="{ 'smp-on': dTab === t[0] }" :disabled="!t[2]" :title="t[2] ? '' : t[0] === 'nak' ? '운영 전용' : '입지비교에 없는 빌라'" @click="goSec(t[0])">{{ t[1] }}<span v-if="t[0] === 'loc'" class="smp-tabtip" @click.stop><InfoTip float :rows="LOC_TIP" align="end" /></span></button>
        </nav>
        <section v-if="locDetail" data-sec="loc" class="smp-d-body">
          <!-- 칸 제목 줄 오른쪽에 점수 · 순위(2026-12-05 사용자 '입지랑 같은 라인에') — 손품조사 입지창(cmp-pop) 표 꼴 -->
          <div class="smp-d-shr"><h4 class="smp-d-sh"><svg class="smp-d-shi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.1-7-11.5A7 7 0 0 1 19 9.5C19 14.9 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></svg>입지</h4><small class="smp-d-hint">입지조건과 가까울수록 높은 점수</small><span class="smp-lpv smp-rkbox"><b>{{ locDetail.score }}점</b><template v-if="locDetail.rank"><i class="smp-rkbar" aria-hidden="true" /><b>{{ locDetail.rank }}위</b></template></span><!-- 점수 · 순위 한 상자, 사이 막대(2026-12-05 사용자) --></div>
          <div class="smp-lptw"><table class="smp-lpt">
            <thead><tr><th>조건</th><th class="smp-l">가장 가까운 곳</th><th class="smp-r">직선거리 · 도보</th><th class="smp-r">점수</th><th class="smp-r">비중</th></tr></thead>
            <tbody><tr v-for="q in locDetail.rows" :key="q.k"><td>{{ condName(q.k) }}</td><td class="smp-l">{{ q.place }}<small v-if="q.ratio">{{ q.ratio }}</small></td><td class="smp-r">{{ q.d }}</td><td class="smp-r">{{ q.pt }}</td><td class="smp-r">{{ q.w }}</td></tr></tbody>
          </table></div>
        </section>
        <section data-sec="deal" class="smp-d-body">
          <div class="smp-d-shr smp-mid"><h4 class="smp-d-sh"><svg class="smp-d-shi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></svg>실거래</h4><b v-if="dShown.length" class="smp-dcnt">{{ dShown.length.toLocaleString('ko-KR') }}<small class="smp-unit">건</small></b><span v-if="!dLast" class="smp-nsum2 smp-nemp smp-dempty">조회기간 거래 없음</span><span class="smp-dkind"><button type="button" :class="{ 'smp-on': dKind === 'sale' }" @click="dKind = 'sale'">매매</button><button type="button" :class="{ 'smp-on': dKind === 'rent' }" @click="dKind = 'rent'">전월세</button></span></div>   <!-- 매매 · 전월세는 제목 줄 오른쪽(2026-12-05 사용자) -->
          <div v-if="dLast" class="smp-d-last"><i class="smp-d-ico" aria-hidden="true">₩</i><span class="smp-d-lt"><b>최근 실거래</b><small>{{ ymd(dLast.contractDate) }}</small></span><span class="smp-d-lv"><span><b>{{ dLast.group === '월세' ? `${won(dLast.price)}/${Math.round((dLast.monthly ?? 0) / 1e4)}` : won(dLast.price) }}</b></span><small class="smp-d-ho">{{ dLast.floorNo }}층 · {{ hoShort(dLast) }}</small><small>전용 {{ areaTx(dLast.areaM2) }}<template v-if="dLast.group !== '월세' && dLast.perPy > 0"> · 전용단가 {{ man(dLast.perPy) }}</template></small></span></div>
          <!-- 평당가 흐름 그래프는 뺐다(2026-12-05 사용자) -->
          <!-- 실거래 표 — 입지 표와 같은 꼴(테두리 · 머리 띠 · 8px), 머리와 내용 가운데 맞춤. 마지막 칸은 호만(층은 호에 들어 있다 · 호를 모를 때만 층, 2026-12-10 사용자 '호가 잘린다') — 경매결과 표와 같게 -->
          <!-- 방식 칸(중개 · 직거래, 국토부 거래유형) — 직거래는 가족 · 지인 거래가 많아 믿을지 가리는 데 쓴다. 전용단가는 끝자리(만) 세로 맞춤(2026-12-14 사용자) -->
          <div v-if="dShown.length" class="smp-lptw"><table class="smp-lpt smp-c6 smp-dlt">
            <colgroup><col><col><col><col><col><col></colgroup>
            <thead><tr><th>계약일</th><th>면적</th><th>거래금액</th><th class="smp-r">전용단가</th><th>호</th><th>방식</th></tr></thead>
            <tbody><tr v-for="r in dShown" :key="r.id" :class="{ 'smp-dhi': dealHiJ && dealHiJ === detailJ && (E?.splitPick ? E?.rowKey?.(r) === E?.splitPick : !(E?.soldInWin?.(r))) }"><td>{{ ymd(r.contractDate) }}</td><td>{{ areaTx(r.areaM2) }}</td><td :title="r.group"><b>{{ won(r.price) }}</b><small v-if="r.group === '월세'" class="smp-dl-mo">/{{ Math.round((r.monthly ?? 0) / 1e4) }}</small></td><td class="smp-r smp-num">{{ r.group === '월세' ? '-' : man(r.perPy) }}</td><td><template v-if="hoShort(r) !== '모름'">{{ hoShort(r).replace(/\s*중 추정$/, '') }}<small v-if="/중 추정$/.test(hoShort(r))">중 추정</small></template><template v-else>{{ r.floorNo }}층</template></td><td><span v-if="dealWay(r)" :class="['smp-dk', { d: dealWay(r) === '직거래' }]">{{ dealWay(r) }}</span><template v-else>-</template></td></tr></tbody>
          </table></div>
        </section>
        <section v-if="aucOn" data-sec="nak" class="smp-d-body"><div class="smp-d-shr"><h4 class="smp-d-sh"><svg class="smp-d-shi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18M5 7h14M7 7l-3 7a3 3 0 0 0 6 0L7 7zM17 7l-3 7a3 3 0 0 0 6 0l-3-7z" /></svg>경매결과</h4><b v-if="nakCards.length" class="smp-dcnt">{{ nakCards.length }}<small class="smp-unit">건</small></b><span v-if="nakCards.length" class="smp-nsum2"><span class="smp-opsk3">운영</span>낙찰 <b>{{ nakCards.length }}</b> → 매도 <b>{{ nakCards.filter((c) => c.sold).length }}</b> · 보유추정 <b>{{ nakCards.filter((c) => !c.sold).length }}</b></span><span v-else class="smp-nsum2 smp-nemp smp-dempty">이 건물 경매 기록 없음</span></div><!-- 낙찰 → 매도 · 보유추정은 제목 줄 오른쪽(2026-12-05 사용자) -->
          <template v-if="nakCards.length">
          <!-- 경매결과 표 — 실거래 표와 같은 칸 폭(매각일 · 면적 · 낙찰가 · 응찰 · 층호 = 계약일 · 면적 · 거래금액 · 평단가 · 층호), 사건마다 위 사건번호 · 보유 줄, 아래 감정가 · 최저가 · 등기일 줄 -->
          <div class="smp-lptw"><table class="smp-lpt smp-c5 smp-nkt">
            <colgroup><col><col><col><col><col></colgroup>
            <thead><tr><th>매각일</th><th>면적</th><th>낙찰가</th><th>낙찰가율</th><th>호</th></tr></thead>
            <tbody v-for="c in nakCards" :key="c.i" :class="{ 'smp-on': c.on }">
              <tr class="smp-nk-m"><td>{{ c.day }}</td><td>{{ c.area }}</td><td><b class="smp-red">{{ c.pr }}</b></td><td>{{ c.rate }}</td><td>{{ c.fh }}</td></tr>
              <tr class="smp-nk-s"><td colspan="5"><span class="smp-nk-sl"><b>{{ c.cs }}</b><span>감정 {{ c.ap }} · 최저 {{ c.low }}</span></span><span class="smp-nk-bid2">응찰 {{ c.bids }}</span></td></tr>
              <tr class="smp-nk-s2"><td colspan="5"><span class="smp-nk-st"><span v-if="winners[c.cs]" class="smp-nk-win" :data-tip="`낙찰자 ${winners[c.cs]}`">{{ winners[c.cs] }}</span><span v-if="c.short" class="smp-nk-mo">{{ c.short }}</span><span :class="c.sold ? 'smp-st-sb' : 'smp-st-hb'" :title="c.after">{{ c.st }}</span><span v-if="c.deal" :class="['smp-dk', { d: c.deal === '직거래' }]">{{ c.deal }}</span></span></td></tr><!-- 배치(2026-12-05 사용자) — 매각일 · 면적 · 낙찰가 줄 먼저, 아래 사건번호 · 감정 · 최저 | 응찰(층 · 호 끝단), 그 아래 보유추정 · 개월 -->
            </tbody>
          </table></div>
          </template>
        </section>
        <section data-sec="bld" :class="['smp-d-body', { 'smp-d-end': !trend }]"><div class="smp-d-shr"><h4 class="smp-d-sh"><svg class="smp-d-shi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16" /><path d="M9 7h2M9 11h2M9 15h2M3 21h18M16 10h3a2 2 0 0 1 2 2v9" /></svg>건물</h4><span v-if="facts === 'loading'" class="smp-nsum2 smp-nemp smp-dempty">건축물대장을 불러오는 중입니다…</span><span v-else-if="!facts" class="smp-nsum2 smp-nemp smp-dempty">건축물 정보를 찾지 못했습니다.</span></div><!-- 없음 · 불러오는 중은 제목 오른쪽(2026-12-05 사용자) -->
          <div v-if="facts && facts !== 'loading'" class="smp-lptw"><table class="smp-lpt smp-bldt"><tbody><tr v-for="r in bldRows" :key="r[0]"><th scope="row">{{ r[0] }}</th><td>{{ r[1] }}</td></tr></tbody></table></div>   <!-- 입지 · 실거래 표와 같은 꼴(2026-12-05 사용자 '통일') -->
          <!-- 본건사진은 물건목록1 정보요약 위로 옮겼다(2026-12-13 사용자) — 임장조사 본건사진과 같은 칸 -->
        </section>
        <!-- 그래프 — 시세 단계 위에 있던 빌라 가격동향을 건물 아래 칸으로(2026-12-13 사용자 '그래프는 건물 아래쪽, 박스 넣어서, 제목 그래프') -->
        <section v-if="trend" data-sec="graph" class="smp-d-body smp-d-end"><div class="smp-d-shr"><h4 class="smp-d-sh"><svg class="smp-d-shi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18" /><path d="m7 15 4-4 3 3 5-6" /></svg>그래프</h4></div>
            <div class="smp-trendbox smp-trend-in">
              <div class="smp-trend"><b>{{ kindWord }} 가격동향</b><span>평당 <InfoTip float :rows="MED_TIP" align="start">중간값</InfoTip> <b>{{ trend.med }}</b></span><span v-if="trend.pct != null" :class="trend.pct >= 0 ? 'smp-up' : 'smp-dn'">12개월 <b>{{ pctTx(trend.pct) }}</b> {{ trend.pct > 0 ? '오름' : trend.pct < 0 ? '내림' : '보합' }}</span></div>
              <template v-if="tdata">
                <div class="smp-twin"><span class="smp-segg"><button v-for="w in TREND_WINS" :key="w[0]" type="button" :class="{ 'smp-on': trendWinNow === w[0] }" @click="setTrendWin(w[0])">{{ w[1] }}</button></span><span class="smp-tmed">평당가 <InfoTip float :rows="MED_TIP" align="end">중간값</InfoTip> <b>{{ tdata.now.med ? man(tdata.now.med) : '-' }}</b></span></div>
                <div v-if="tCmp.length" class="smp-tcmp" :style="{ gridTemplateColumns: `repeat(${tCmp.length}, minmax(0, 1fr))` }">
                  <div v-for="c in tCmp" :key="c.k"><span><InfoTip float v-if="c.tip.length" :rows="c.tip" under="box" align="start">{{ c.k }}개월 전 대비</InfoTip><template v-else>{{ c.k }}개월 전 대비</template></span><b :style="{ color: c.col }">{{ c.pct }} {{ c.verdict === '상승' ? '오름' : c.verdict === '하락' ? '내림' : '판단어려움' }}</b></div>
                </div>
                <div class="smp-tlines"><span>직거래</span><span>최근 1년 {{ tdata.direct.n.toLocaleString('ko-KR') }}건({{ tdata.direct.share.toFixed(0) }}%)<template v-if="tdata.direct.gap != null"> · 중개거래보다 평당가 {{ Math.abs(tdata.direct.gap).toFixed(0) }}% {{ tdata.direct.gap >= 0 ? '낮음' : '높음' }}</template></span><span>매물 소화기간</span><span>{{ tClear }}</span></div>
                <svg v-if="tsvg" :viewBox="`0 0 ${tsvg.W} ${tsvg.H}`" width="100%" role="img" aria-label="달마다 평당가 중간값">
                  <text :x="tsvg.x0 - 8" y="14" font-size="12" fill="#6b7280" text-anchor="end">만원/평</text>
                  <g v-for="g in tsvg.grid" :key="g.y"><line :x1="tsvg.x0" :x2="tsvg.x1" :y1="g.y" :y2="g.y" stroke="#eef1f6" /><text :x="tsvg.x0 - 8" :y="g.y + 4" font-size="12" fill="#6b7280" text-anchor="end">{{ g.t }}</text></g>
                  <line :x1="tsvg.x0" :x2="tsvg.x1" :y1="tsvg.base" :y2="tsvg.base" stroke="#9ca3af" stroke-dasharray="4 3" />
                  <text :x="tsvg.x1 + 10" :y="tsvg.base + 4" font-size="12" fill="#6b7280">{{ tsvg.baseTx }}</text>
                  <path :d="tsvg.path" fill="none" stroke="#2b6df3" stroke-width="2" />
                  <g v-for="(d, i) in tsvg.dots" :key="i"><circle :cx="d.x" :cy="d.y" :r="d.now ? 4.5 : 3" :fill="d.now ? '#fff' : '#2b6df3'" stroke="#2b6df3" :stroke-width="d.now ? 2 : 0" /></g>
                  <text v-if="tsvg.nowTx" :x="tsvg.x1 + 10" :y="tsvg.nowLabelY" font-size="12" font-weight="700" fill="#2b6df3">{{ tsvg.nowTx }}</text>
                  <g v-for="l in tsvg.labels" :key="l.x"><text :x="l.x" :y="tsvg.H - 22" font-size="12" fill="#6b7280" text-anchor="middle">{{ l.mo }}</text><text v-if="l.yr" :x="l.x" :y="tsvg.H - 8" font-size="12" fill="#9ca3af" text-anchor="middle">{{ l.yr }}</text></g>
                </svg>
                <div class="smp-tleg"><span><b>●</b> 한 달 <InfoTip float :rows="MED_TIP" align="start">중간값</InfoTip>(중개거래)</span><span>┄ 시작 달</span><span><b>○</b> 이번 달(아직 다 안 들어옴)</span></div>
              </template>
            </div>
        </section>
        </div>
      </aside>

      <!-- ===== 사진(시안) — 본건사진 + 기타사진 ===== -->
      <div v-if="photoOpen && detEngine" class="smp-photo">
        <div class="smp-ph-head"><b>본건사진</b><PhotoCountMark :n="photoList.length" /><button type="button" class="smp-d-x" aria-label="닫기" @click="photoOpen = false">×</button></div>
        <input v-model="photoInput" type="text" class="smp-ph-in" placeholder="링크 또는 이미지 붙여넣기" title="링크는 엔터, 이미지는 붙여넣기" @keydown.enter.prevent="detEngine.addExteriorUrl()" @paste="detEngine.pasteImageInto($event, 'exterior')">
        <p v-if="detEngine.floorPlanUploading" class="smp-ph-note">업로드 중…</p>
        <p v-if="detEngine.exteriorErrMsg || detEngine.floorPlanErrMsg" class="smp-ph-err">{{ detEngine.exteriorErrMsg || detEngine.floorPlanErrMsg }}</p>
        <PhotoGrid class="smp-pg" :items="photoList" :src="detEngine.photoSrc" :broken="detEngine.brokenImages" alt="본건사진" @open="(u: string) => { photoBig = u; }" @error="detEngine.onImageError" @remove="(i: number) => detEngine && detEngine.removePropertyPhoto(detEngine.propertyPhotos[i])" @add="detEngine.pickPhotoFor('exterior')" />
        <div v-if="photoBig" class="smp-ph-big" title="누르면 닫힘" @click="photoBig = ''"><img :src="detEngine.photoSrc(photoBig) || photoBig" alt="본건사진 크게"></div>
      </div>

      <!-- ===== 표 ===== -->
      <div v-if="tableOpen" class="smp-table" :style="{ top: `${headH ? headH + 20 : 12}px` }">
        <div class="smp-t-top"><span class="smp-ttabs"><button type="button" :class="{ 'smp-on': tTab === 'loc' }" @click="tTab = 'loc'">입지비교 <em>{{ locRows.length.toLocaleString('ko-KR') }}<small class="smp-unit">건</small></em></button><button type="button" :class="{ 'smp-on': tTab === 'deal' }" @click="tTab = 'deal'">실거래 <em>{{ rows.length.toLocaleString('ko-KR') }}<small class="smp-unit">건</small></em></button></span><button v-if="tTab === 'deal'" type="button" :class="['smp-ho', { 'smp-on': hoOnly }]" @click="hoOnly = !hoOnly">호수만보기</button><span class="smp-note">{{ tTab === 'loc' ? '매매가 · 전세가 = 최근 실거래 한 건 · 회색 전세 = 거래 없어 공시가 × 126%' : '회색 전세가 = 같은 면적 전세 없어 공시가 × 126%' }}</span><button type="button" class="smp-t-x" @click="tableOpen = false">닫기 ×</button></div>
        <div v-if="tTab === 'loc'" class="smp-t-scroll">
          <table class="smp-ltbl">
            <thead><tr><th>순위</th><th class="smp-l">{{ kindWord }}</th><th class="smp-r">입지</th><th>건축 / 연차</th><th>엘베</th><th>전용 / 평</th><th>층 / 호</th><th class="smp-r">매매가</th><th class="smp-r">전용단가</th><th class="smp-r">공시가</th><th class="smp-r">매매가율</th><th class="smp-r">전세가</th><th class="smp-r">갭</th><th class="smp-r">전세가율</th><th class="smp-r">매매</th><th class="smp-r">거리</th></tr></thead>
            <tbody>
              <tr v-for="x in locTRows" :key="x.key" :class="{ 'smp-me': x.mine }" @click="tableOpen = false; pickLoc(x.row)">
                <td><span v-if="x.mine" class="smp-pin"><svg width="18" height="23" viewBox="0 0 26 32" aria-hidden="true"><path d="M13 31S2 21.5 2 12.5a11 11 0 0 1 22 0C24 21.5 13 31 13 31Z" fill="#e03131" /></svg><b>{{ x.rank ?? '' }}</b></span><span v-else :class="['smp-rk', { 'smp-rkg': x.row?.r?.auc }]">{{ x.rank ?? '-' }}</span></td>
                <td class="smp-l"><b>{{ letterDongName(x.name) }}</b></td>
                <td class="smp-r"><b>{{ x.score }}</b></td>
                <td>{{ x.year }}</td><td>{{ x.elev }}</td><td>{{ x.areaFull }}</td><td>{{ x.fl }}</td>
                <td class="smp-r"><b>{{ x.sale }}</b></td><td class="smp-r">{{ x.per }}</td><td class="smp-r">{{ x.pub }}</td><td class="smp-r">{{ x.pr }}</td>
                <td class="smp-r" :class="{ 'smp-est': x.jEst }">{{ x.jeon }}</td><td class="smp-r">{{ x.gap }}</td><td class="smp-r">{{ x.jr }}</td>
                <td class="smp-r">{{ x.n }}</td><td class="smp-r">{{ x.dist }}</td>
              </tr>
            </tbody>
          </table>
          <p v-if="!locTRows.length" class="smp-msg">{{ room ? `비교할 ${kindWord}를 찾는 중입니다…` : '방수를 고르면 입지비교가 나옵니다.' }}</p>
        </div>
        <div v-else class="smp-t-scroll">
          <table>
            <thead><tr><th>제외</th><th>구분</th><th>계약일</th><th class="smp-r">실거래가</th><th class="smp-r">전용단가</th><th class="smp-r">공시가</th><th class="smp-r">매매가율</th><th class="smp-r">전세가</th><th class="smp-r">갭</th><th>전용 / 평</th><th>엘베</th><th>건축 / 연차</th><th class="smp-r">거리</th><th>층 / 호</th><th class="smp-l">주소</th><th>바로가기</th></tr></thead>
            <tbody>
              <tr v-for="r in tRows" :key="r.id" :class="{ 'smp-off': E && E.isOff(r) }">
                <td><input type="checkbox" :checked="E ? E.isOff(r) : false" aria-label="이 거래 제외" @change="E && E.toggleDrop(r)"></td>
                <td :style="{ color: KIND_DOT[r.group], fontWeight: 700 }">{{ r.group }}</td>
                <td>{{ ymd(r.contractDate) }}</td><td class="smp-r"><b>{{ won(r.price) }}</b></td>
                <td class="smp-r"><b>{{ r.group === '월세' ? '-' : man(r.perPy) }}</b></td>
                <td class="smp-r">{{ r.pub ? won(r.pub) : '-' }}</td><td class="smp-r">{{ r.pub && r.group === '매매' ? `${Math.round(r.price / r.pub * 100)}%` : '-' }}</td>
                <td class="smp-r" :class="{ 'smp-est': jeonOf(r).est }">{{ jeonOf(r).v ? won(jeonOf(r).v) : '-' }}</td><td class="smp-r" :class="jeonOf(r).v ? (jeonOf(r).est ? 'smp-est' : (r.price - jeonOf(r).v >= 0 ? 'smp-up' : 'smp-dn')) : ''">{{ jeonOf(r).v ? `${r.price - jeonOf(r).v >= 0 ? '+' : '−'}${man(Math.abs(r.price - jeonOf(r).v))}` : '-' }}</td>
                <td>{{ r.areaM2 }}㎡ / {{ (r.areaM2 / PY).toFixed(2) }}평</td>
                <td>{{ r.elev == null ? '-' : r.elev > 0 ? '있음' : '없음' }}</td>
                <td>{{ r.buildYear ? `${r.buildYear} / ${new Date().getFullYear() - r.buildYear + 1}년차` : '-' }}</td>
                <td class="smp-r">{{ r.dist == null ? '-' : r.same ? '-' : `${Math.round(r.dist).toLocaleString('ko-KR')}m` }}</td>
                <td>{{ r.floorNo }}층{{ hoShort(r) !== '모름' ? ` ${hoShort(r)}` : '' }}</td>
                <td class="smp-l smp-addr">{{ [r.umdNm, r.jibun, bldNameOf(r.jibun, r.name) === r.jibun ? '' : bldNameOf(r.jibun, r.name), hoOf(r)].filter(Boolean).join(' ') }}<em v-if="r.same" class="smp-chip-red">경매지번</em></td>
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
.smp-flt-chips { position: relative; display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)) 53px; height: 48px; }   /* 20% 키움 — 글자 17 · 높이 48 · 아이콘 26(2026-12-05 사용자) */
.smp-flt-chips::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 1px; background: #e3e8f0; z-index: 1; pointer-events: none; }   /* 아래 선은 조절 아이콘 칸까지 한 줄로 */
.smp-fic { height: 48px; display: grid; place-items: center; border: 0; border-left: 1px solid #e3e8f0; background: transparent; color: #374151; cursor: pointer; }
.smp-fic.smp-on { color: #2b6df3; background: #eaf1ff; }   /* 시안 — 열렸을 때 흐린 하늘색 바탕 */
.smp-flt-body { height: 102px; box-sizing: border-box; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.smp-hint { font-size: 12px; color: #6b7280; }
.smp-basis { display: flex; align-items: center; gap: 12px; }
.smp-btab { flex: none; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); width: 136px; height: 32px; background: #f1f3f7; border-radius: 8px; padding: 2px; gap: 2px; box-sizing: border-box; }
.smp-btab button { border: 0; border-radius: 6px; background: transparent; font-family: inherit; font-size: 13px; color: #374151; cursor: pointer; }
.smp-btab button.smp-on { background: #fff; color: #2b6df3; font-weight: 700; box-shadow: 0 1px 2px rgba(15, 23, 42, .12); }
.smp-simn { flex: 1 1 auto; min-width: 0; text-align: center; font-size: 12px; color: #6b7280; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.smp-simn b { color: #2b6df3; }
.smp-simbox { display: flex; align-items: center; height: 42px; box-sizing: border-box; padding: 0 14px; background: #fff; border: 1px solid #dde3ee; border-radius: 8px; overflow: hidden; user-select: none; }
.smp-simbox > * { flex: 1 1 auto; min-width: 0; }
.smp-sim input { width: 100%; accent-color: #2b6df3; margin: 0; }
.smp-simt { display: flex; justify-content: space-between; font-size: 12px; color: #6b7280; }
.smp-rng { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.smp-rbox { display: grid; grid-template-columns: 44px minmax(0, 1fr); align-items: center; gap: 6px; height: 42px; box-sizing: border-box; padding: 4px 6px 4px 10px; background: #fff; border: 1px solid #dde3ee; border-radius: 8px; }
.smp-rlab { font-size: 13px; font-weight: 700; color: #6b7280; white-space: nowrap; }
.smp-rin { display: grid; grid-template-columns: 44px minmax(0, 1fr) 44px; align-items: center; gap: 2px; height: 32px; box-sizing: border-box; background: #f3f5f9; border-radius: 6px; padding: 3px; }
.smp-rin input { width: 44px; height: 26px; padding: 0; box-sizing: border-box; border: 1px solid #2b6df3; border-radius: 5px; background: #fff; text-align: center; font-family: inherit; font-size: 13px; font-weight: 700; color: #2b6df3; }
.smp-rin i { font-style: normal; text-align: center; font-size: 13px; font-weight: 800; color: #e03e3e; }
.smp-flt-foot { display: flex; align-items: center; gap: 6px; padding: 6px 10px 6px 14px; background: #f6f8fb; border-top: 1px solid #e3e8f0; }   /* 아래 줄은 얇게 — 설명 왼쪽, 초기화 · 닫기 붙여 오른쪽(12-03 사용자) */
.smp-fb { flex: none; height: 28px; display: inline-flex; align-items: center; justify-content: center; gap: 4px; padding: 0 10px; border: 1px solid #d5dbe6; border-radius: 6px; background: #fff; color: #4b5563; font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
.smp-qsp { flex: 1 1 0; }
.smp-flt-foot .smp-seg2 button { white-space: nowrap; padding: 0 7px; }
.smp-flt-foot .smp-fb { height: 36px; font-size: 13px; }
/* 필터 아래 단추 줄 — 세로를 참고 화면처럼 36px 로(2026-12-05 사용자 '박스가 좀 작아'). 짝 단추 32 + 바깥 여백 2 · 2 = 36, 초기화 · 저장도 36 */
.smp-flt-foot .smp-seg2 button, .smp-flt-view .smp-seg2 button { height: 32px; font-size: 13px; }
.smp-flt-foot { padding-top: 8px !important; padding-bottom: 8px !important; }
/* 단추 줄 끝선 = 아래 결론 칸 끝선(2026-12-05 사용자) — 좌우 10px(결론 칸 안쪽과 같게), 줄을 꽉 채운다. 짝 단추는 둘이 같은 폭, 초기화 · 저장도 같은 폭 */
.smp-flt-foot, .smp-flt-view { padding-left: 10px !important; padding-right: 10px !important; gap: 4px !important; justify-content: stretch; }
.smp-flt-foot > .smp-seg2, .smp-flt-view > .smp-seg2 { flex: 1 1 auto; display: grid; grid-template-columns: 1fr 1fr; }
.smp-flt-foot .smp-seg2 button, .smp-flt-view .smp-seg2 button { min-width: 0; padding: 0 5px; }
.smp-flt-foot > .smp-qsp { display: none; }
.smp-flt-foot > .smp-fb, .smp-flt-foot > .smp-fb.smp-save { flex: 0 0 68px; min-width: 0; padding: 0 6px; }   /* 초기화 · 저장 같은 폭 */
.smp-fb.smp-go { flex: 0 0 68px; min-width: 0; height: 36px; padding: 0 6px; border: 0; background: #2b6df3; color: #fff; font-size: 13px; }   /* 지역으로 조회 — 파랑 */
.smp-flt-foot .smp-save { min-width: 72px; border: 0; font-weight: 700; }   /* 저장 — 웹 저장 단추 규칙: 파랑 '저장하기' · 회색 '저장됨'(2026-12-05 사용자 '잘 보이게 컬러') */
.smp-flt-foot .smp-save.is-dirty { background: #2b6df3; color: #fff; cursor: pointer; }
.smp-flt-foot .smp-save.is-saved, .smp-flt-foot .smp-save.is-saving { background: #eef1f6; color: #6b7280; cursor: default; box-shadow: inset 0 0 0 1px #d5dbe6; }   /* 저장됨도 테두리(초기화와 같은 선) */   /* 초기화 · 닫기 — 옆 단추 묶음(26 + 위아래 2)과 같은 높이(2026-12-05 사용자) */   /* 아래 줄 단추 — 한 줄로(꺾이지 않게) */
.smp-flt-foot { gap: 5px !important; padding-left: 10px !important; }   /* 단추 줄 — 박스 단추 왼쪽, 초기화 · 닫기 오른쪽 */
.smp-qn { flex: 1 1 0; min-width: 0; font-size: 12px; color: #6b7280; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* 기준(시안) — 막대: 회색 6px 길 · 파란 채움 · 16px 파란 손잡이(흰 테), 눈금 12px */
.smp-simbar { display: flex; flex-direction: column; gap: 4px; padding: 6px 4px 0; }
.smp-simtrack { position: relative; display: block; height: 16px; }
.smp-simtrack::before { content: ''; position: absolute; left: 0; right: 0; top: 5px; height: 6px; border-radius: 3px; background: linear-gradient(to right, #2b6df3 var(--p), #e5e7eb var(--p)); }
.smp-simtrack input { position: absolute; inset: 0; width: 100%; height: 16px; margin: 0; background: transparent; -webkit-appearance: none; appearance: none; cursor: pointer; }
.smp-simtrack input::-webkit-slider-runnable-track { height: 16px; background: transparent; }
.smp-simtrack input::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 16px; border-radius: 50%; background: #2b6df3; border: 2px solid #fff; box-shadow: 0 0 0 1px #2b6df3; box-sizing: border-box; }
.smp-simtrack input::-moz-range-thumb { width: 16px; height: 16px; border-radius: 50%; background: #2b6df3; border: 2px solid #fff; box-shadow: 0 0 0 1px #2b6df3; box-sizing: border-box; }
.smp-simt { display: flex; justify-content: space-between; font-size: 12px; color: #6b7280; }
/* 직접범위(시안) — 면적 · 건축 두 상자 한 줄, 웹 RangeInputBox 를 시안 크기로(이름 칸 50 · 적는 칸 44) */
.smp-rng2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.smp-rng2 :deep(.rib) { display: grid; grid-template-columns: 54px minmax(0, 1fr); align-items: center; gap: 4px; width: auto; min-width: 0; height: 42px; padding: 4px 6px 4px 10px; }
.smp-rng2 :deep(.rib .dn) { font-size: 13px; }
.smp-rng2 :deep(.rib .vals) { display: grid; grid-template-columns: 42px minmax(0, 1fr) 42px; align-items: center; gap: 2px; height: 32px; box-sizing: border-box; padding: 3px; }
.smp-rng2 :deep(.rib .vals input.in.in) { width: 42px; padding: 0 !important; font-size: 13px !important; }
.smp-rng2 :deep(.rib .me) { text-align: center; font-size: 13px; padding: 0; }
.smp-chip { position: relative; height: 48px; border: 0; background: transparent; font-family: inherit; font-size: 15px; font-weight: 600; color: #18213a; cursor: pointer; }
.smp-chip.smp-sel { color: #2b6df3; }
.smp-chipt { position: relative; }
.smp-moddot { position: absolute; top: -2px; right: -8px; width: 7px; height: 7px; border-radius: 50%; background: #2b6df3; }   /* 바뀐 필터 표시 — 글자 폭은 그대로(흔들림 없음) */
.smp-chip.smp-sel::after { content: ''; position: absolute; left: 10px; right: 10px; bottom: 0; height: 3px; background: #2b6df3; z-index: 2; }
.smp-chip.smp-lock { color: #c3c9d4; cursor: not-allowed; }
.smp-seg { display: flex; flex-wrap: wrap; gap: 6px; }
.smp-seg button { flex: 1 1 0; min-width: 64px; height: 32px; border: 1px solid #dfe4ec; border-radius: 16px; background: #fff; font-family: inherit; font-size: 13px; color: #374151; cursor: pointer; }
.smp-fsel { flex: 1 1 0; min-width: 96px; height: 32px; padding: 0 10px; border: 1px solid #dfe4ec; border-radius: 16px; background: #fff; font-family: inherit; font-size: 13px; color: #374151; cursor: pointer; }   /* 층 고르기(1~4층 · 5층 이상) — 같은층 옆(12-03 사용자) */
.smp-fsel.smp-on { border-color: #2b6df3; background: #eef4ff; color: #2b6df3; font-weight: 700; }
.smp-seg button.smp-on { border-color: #2b6df3; background: #eef4ff; color: #2b6df3; font-weight: 700; }
.smp-flt-view { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 6px 10px; }   /* 단추 묶음 가로 가운데(2026-12-05 사용자) */
.smp-seg2 { display: inline-grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 2px; padding: 2px; border-radius: 7px; background: #e7ebf1; }   /* 짝 단추는 같은 폭(좌우 대칭) · 회색은 결론 칸과 같게 조금 진하게(12-05 사용자) */
.smp-seg2.smp-r { margin-left: auto; }
.smp-seg2 button { height: 26px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent; font-family: inherit; font-size: 12px; color: #374151; cursor: pointer; }
.smp-seg2 button.smp-on { background: #18213a; color: #fff; font-weight: 700; box-shadow: none; }   /* 고른 쪽 검정 — 상세 매매/전월세와 같은 꼴(12-03 사용자) */
.smp-tiles { padding: 8px 10px; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.smp-tile { height: 46px; box-sizing: border-box; border-radius: 8px; background: #e7ebf1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; transition: background .45s ease, transform .45s ease; }
.smp-tile small { font-size: 12px; color: #6b7280; white-space: nowrap; transition: color .45s ease; }
.smp-tile b { font-size: 15px; font-weight: 800; font-variant-numeric: tabular-nums; transition: color .45s ease; }
/* 지금 단계 칸만 색(2026-12-06 시안) — ① 입지 연파랑 · ② 수급 연주황 · ③~⑥ 예상 매도가 초록이 머문다 */
.smp-tile.smp-tile-on { transform: translateY(-1px); }
.smp-tile-on.smp-k-loc { background: #eaf1ff; } .smp-tile-on.smp-k-loc small { color: #4a6fb8; } .smp-tile-on.smp-k-loc b { color: #2b6df3; }
.smp-tile-on.smp-k-turn { background: #fff1e0; } .smp-tile-on.smp-k-turn small { color: #a8662a; } .smp-tile-on.smp-k-turn b { color: #d9730d; }
.smp-tile-on.smp-k-price { background: #57a86b; } .smp-tile-on.smp-k-price small { color: #eaf7ec; } .smp-tile-on.smp-k-price b { color: #fff; }
.smp-d-pin { flex: none; margin-right: 2px; }   /* 주소 왼쪽(2026-12-06 사용자) */
.smp-d-hint { margin-right: auto; margin-left: 6px; font-size: 12px; color: #6b7280; white-space: nowrap; }   /* 입지 제목 옆 안내(2026-12-06 사용자) */   /* 상세 머리 선정물건 — 목록 · 지도와 같은 빨간 핀(2026-12-06 사용자) */
/* ① 입지 지도 시설 선 끝 — 손품조사 입지비교 지도(.cmp-map)와 같은 꼴 */
.smp-map :deep(.cmp-near) { position: relative; }
.smp-map :deep(.cmp-dot .kt-dot) { display: block; width: 10px; height: 10px; box-sizing: border-box; border-radius: 50%; background: var(--c); border: 2px solid #fff; box-shadow: 0 0 0 1px rgba(15, 23, 42, .25); }
.smp-map :deep(.cmp-near .kt-near) { position: absolute; left: 0; bottom: 4px; transform: translateX(-50%); font-weight: 400; }
.smp-steps { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); overflow: visible; border: 0 !important; box-shadow: 0 0 0 1px #e3e8f0, 0 6px 20px rgba(17, 24, 39, .14) !important; }   /* 테두리를 그림자로 — 고른 칸 색이 카드 끝까지 꽉 차게(흰 틈 없이, 12-03 사용자) */
.smp-steps button { position: relative; }
.smp-steps button.smp-on { z-index: 1; }
.smp-steps button { height: 44px; border: 0; border-left: 1px solid #eef1f6; background: #fff; font-family: inherit; font-size: 14px; color: #374151; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 3px; white-space: nowrap; }
.smp-steps button:first-child { border-left: 0; border-radius: 13px 0 0 13px; }
.smp-steps button:last-child { border-radius: 0 13px 13px 0; }
.smp-steps button.smp-on { margin: -1px; height: calc(100% + 2px); border-left-color: transparent; }   /* 위아래 1px 테두리까지 — 높이를 풀어야 아래쪽도 덮는다(44 고정이면 위로만 올라가 아래 1px 흰 줄) */   /* 고른 칸은 바깥 1px 테두리까지 덮는다 — 둘레에 연한 줄이 비치지 않게(12-03 사용자) */
.smp-steps button.smp-on + button { border-left-color: transparent; }   /* 결론 탭 운영 칩이 모서리 위로 넘쳐 보이게(overflow visible) — 끝 칸 둥근 모서리는 단추가 직접 */
.smp-steps button .smp-no { font-size: 13px; color: #2b6df3; }
.smp-steps button.smp-on { background: #213366; color: #fff; font-weight: 800; }
.smp-steps button { font-size: 15px !important; font-weight: 700; } .smp-steps button .smp-no { font-size: 14px; }   /* 단계 이름 굵게 · 한 단계 크게(2026-12-06 사용자) */   /* 우리 네이비(웹 --nav) */
.smp-steps button.smp-on .smp-no { color: #fff; }
.smp-steps button:disabled { color: #c3c9d4; cursor: not-allowed; }
.smp-steps button:disabled .smp-no { color: #c3c9d4; }
.smp-body { flex: 1 1 auto; min-height: 0; padding: 10px; display: flex; flex-direction: column; gap: 6px; overflow-y: auto; }
.smp-b-head { flex: none; display: flex; align-items: stretch; height: 30px; }
.smp-tabs { display: flex; gap: 14px; }   /* 탭 사이 띄움(2026-12-06 사용자 "바싹 붙어") */
.smp-tabs button { position: relative; height: 30px; padding: 0 12px; border: 0; background: transparent; font-family: inherit; font-size: 15px; color: #6b7280; cursor: pointer; }
.smp-tabs button.smp-on { font-weight: 800; color: #18213a; }
.smp-tabs button.smp-on::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: #18213a; }
.smp-tabs em { font-style: normal; font-weight: 800; color: #18213a; font-variant-numeric: tabular-nums; }   /* 탭 건수 — 'N건' 굵게(2026-12-06 사용자) */
.smp-tbl-btn { margin-left: auto; align-self: center; display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 10px; border: 1px solid #d5dbe6; border-radius: 6px; background: #fff; font-family: inherit; font-size: 12px; font-weight: 700; color: #374151; cursor: pointer; }
.smp-desc { flex: none; height: 36px; box-sizing: border-box; display: flex; align-items: center; gap: 6px; padding: 0 10px; border-radius: 8px; background: #f6f8fb; font-size: 12px; color: #374151; white-space: nowrap; overflow: hidden; }
.smp-trendbox { flex: none; border: 1px solid #e3e8f0; border-radius: 8px; background: #f7f9fc; padding: 0 10px; display: flex; flex-direction: column; gap: 6px; }
.smp-trendbox > .smp-trend { border: 0; background: transparent; padding: 0; width: 100%; cursor: pointer; font-family: inherit; color: inherit; text-align: left; }
.smp-trendbox.smp-trend-in { border: 0; background: transparent; padding: 0; gap: 8px; } .smp-trend-in > .smp-trend { cursor: default; padding: 0 10px; border: 1px solid #e3e8f0; background: #f7f9fc; }   /* 상세 판 '그래프' 칸 — 바깥 상자가 칸이라 안쪽 테두리는 뺀다(요약 줄만 회색 띠) */
.smp-trend em { margin-left: auto; font-style: normal; font-size: 12px; font-weight: 700; color: #2b6df3; }
.smp-twin { display: flex; align-items: center; gap: 8px; } .smp-tmed { margin-left: auto; font-size: 12px; color: #374151; } .smp-tmed b { font-size: 15px; }
.smp-tcmp { display: grid; gap: 4px; } .smp-tcmp > div { background: #fff; border: 1px solid #e3e8f0; border-radius: 6px; padding: 5px 6px; text-align: center; display: flex; flex-direction: column; gap: 2px; font-size: 12px; color: #6b7280; } .smp-tcmp b { font-size: 12px; }
.smp-tlines { display: grid; grid-template-columns: 74px 1fr; gap: 3px 6px; font-size: 12px; font-variant-numeric: tabular-nums; } .smp-tlines > span:nth-child(odd) { color: #6b7280; }
.smp-tleg { display: flex; gap: 10px; flex-wrap: wrap; font-size: 12px; color: #6b7280; padding-bottom: 8px; } .smp-tleg b { color: #2b6df3; }
.smp-trend { flex: none; display: flex; align-items: center; gap: 8px; height: 34px; box-sizing: border-box; padding: 0 10px; border: 1px solid #e3e8f0; border-radius: 8px; background: #f7f9fc; font-size: 13px; white-space: nowrap; }
.smp-trend .smp-up { color: #e03131; } .smp-trend .smp-dn { color: #2b6df3; }
.smp-trim .smp-trim-rs { margin-left: auto; border-color: #d1d5db; background: #fff; color: #374151; }   /* 초기화 — 뺀 거래가 있을 때만, 최저 · 최고 빼기 왼쪽(오른쪽 단추 자리는 그대로) */
.smp-trim > span + .smp-trim-mm, .smp-trim > .smp-trim-mm:first-child { margin-left: auto; }
.smp-trim { flex: none; display: flex; align-items: center; gap: 8px; height: 30px; font-size: 12px; color: #374151; font-variant-numeric: tabular-nums; }
.smp-trim button { margin-left: 0; height: 26px; padding: 0 10px; border: 1px solid #2b6df3; border-radius: 6px; background: #eef4ff; color: #2b6df3; font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
.smp-lh, .smp-lr { display: grid; grid-template-columns: 22px minmax(0, 1fr) 54px 50px 60px 78px 32px; column-gap: 3px; align-items: center; padding: 0 10px; white-space: nowrap; }
.smp-lh { flex: none; height: 22px; font-size: 12px; color: #6b7280; }
.smp-lh span { text-align: center; } .smp-lh .smp-r { text-align: right; } .smp-lh .smp-c { text-align: center; padding-left: 14px; }   /* 금액 머리는 금액 칸 가운데('매매가 제외'로 붙어 읽히지 않게) */
.smp-unit { margin-left: 1px; font-size: 12px !important; font-weight: 400 !important; color: #6b7280 !important; }   /* 'N건'의 건 — 회색 · 작게(2026-12-06 사용자) */
.smp-est { justify-self: center; white-space: nowrap; font-size: 12px; color: #e03131; font-weight: 400; }
.smp-plt .smp-lr.smp-me > :not(svg) { line-height: 18px; display: flex; align-items: center; justify-content: center; height: 18px; } .smp-plt .smp-lr.smp-me > .smp-v { justify-content: flex-end; } .smp-plt .smp-lr.smp-me > .smp-nm { justify-content: flex-start; } .smp-plt .smp-lr.smp-me > .smp-nm.smp-nm2 { height: auto; line-height: 14px; flex-direction: column; align-items: flex-start; justify-content: center; }   /* 동 줄이 있으면 두 줄(2026-12-13) */   /* 선정물건 줄 — 이름부터 '예상'까지 한 가로줄 가운데(2026-12-06 사용자) */
.smp-lr { flex: none; height: 38px; box-sizing: border-box; border: 1px solid #e3e8f0; border-radius: 8px; background: #f7f9fc; font-size: 12px; color: #6b7280; cursor: pointer; font-variant-numeric: tabular-nums; }
.smp-lr > span { text-align: center; }
.smp-lr.smp-on { box-shadow: inset 0 0 0 1.5px #2b6df3; }
.smp-plt { min-height: 0; overflow-y: auto; }
.smp-plt .smp-lh { position: sticky; top: 0; z-index: 1; height: 30px; font-weight: 700; color: #4b5563; background: #f3f5f9; border-bottom: 1px solid #dde3ee; }
.smp-plt .smp-lr { height: 38px; border: 0; border-bottom: 1px solid #e9edf4; border-radius: 0; background: #fff; color: #374151; }
.smp-plt .smp-lr:last-child { border-bottom: 0; border-radius: 0 0 7px 7px; }
.smp-plt .smp-lr:hover { background: #f7f9fc; }
.smp-plt .smp-lr.smp-me { background: #fff3f3; }
.smp-plt .smp-lr.smp-on { background: #eef4ff; }   /* 실거래 목록 고른 줄 — 연파랑(경매결과 고른 줄 연빨강과 짝, 2026-12-06 사용자) */
.smp-dlt tr.smp-dhi td { background: #eef4ff; }   /* 상세 실거래 표 — 파란 점으로 고른 건물의 일반 거래 줄 */
.smp-lr.smp-off > :not(input) { text-decoration: line-through; }   /* 제외한 거래 — 흐리게 말고 줄 긋기(2026-12-07 사용자) */
.smp-lr.smp-me { background: #fff3f3; border-color: #f3c9c9; cursor: pointer; }
.smp-lr .smp-nm { display: flex; align-items: center; gap: 5px; min-width: 0; text-align: left; }
/* 빌라 칸 — 동이 여럿인 건물은 이름 아래 줄에 작게 동(층 · 호 칸과 같은 두 줄 꼴, 2026-12-13 사용자) */
.smp-lr .smp-nm.smp-nm2 { flex-direction: column; align-items: flex-start; justify-content: center; gap: 0; line-height: 14px; }
.smp-lr .smp-nm.smp-nm2 > b { max-width: 100%; white-space: nowrap; }
.smp-lr .smp-nm > small { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: #6b7280; }
.smp-lr .smp-nm b, .smp-lr b.smp-nm { font-size: 13px; color: #18213a; overflow: hidden; text-overflow: ellipsis; }
.smp-lr .smp-tag { flex: none; height: 18px; padding: 0 5px; border-radius: 4px; background: #fff4d6; color: #b7791f; font-size: 12px; font-style: normal; font-weight: 700; display: inline-flex; align-items: center; }
.smp-lr .smp-dot.smp-dup, .smp-lr .smp-dot.smp-ddn { position: relative; width: 13px; height: 13px; }   /* 최고 · 최저 — 같은 색 점을 조금 키우고 흰 삼각형(▲ · ▼)만 넣는다(2026-12-06 사용자) */
.smp-lr .smp-dot.smp-dup::after, .smp-lr .smp-dot.smp-ddn::after { content: ''; position: absolute; left: 50%; top: 50%; width: 7px; height: 6.06px; transform: translate(-50%, -50%); background: no-repeat center / 100% 100%; }   /* 정삼각형(한 변 7 · 높이 6.06), 점 한가운데 */
.smp-lr .smp-dot.smp-dup::after { background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 7'><path d='M4 0 L8 6.93 L0 6.93 Z' fill='white'/></svg>"); margin-top: -0.5px; } .smp-lr .smp-dot.smp-ddn::after { background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 7'><path d='M0 0 L8 0 L4 6.93 Z' fill='white'/></svg>"); margin-top: 0.5px; }
.smp-lr .smp-dot { justify-self: center; width: 13px; height: 13px; border-radius: 50%; }   /* 점 · 핀 10% 키움(2026-12-05 사용자) */
.smp-lr .smp-v { font-size: 13px; color: #18213a; text-align: right; }
.smp-lr .smp-red { color: #e03131; font-weight: 700; }
.smp-fh { display: flex; flex-direction: column; align-items: center; line-height: 14px; min-width: 0; max-width: 100%; }
.smp-fh > span, .smp-fh small { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.smp-fh small { font-size: 12px; color: #6b7280; }
.smp-hide { display: none !important; }
.smp-with { flex: none; display: inline-flex; align-items: center; gap: 4px; height: 24px; font-size: 12px; color: #374151; cursor: pointer; } .smp-with span { color: #6b7280; } .smp-with input { margin: 0; }
.smp-bld { display: grid; grid-template-columns: 80px 1fr; gap: 10px 8px; padding: 12px; border: 1px solid #e3e8f0; border-radius: 10px; font-size: 13px; } .smp-bld span { color: #6b7280; }
.smp-opsk3 { margin-left: 4px; height: 18px; padding: 0 5px; border-radius: 4px; background: #fdecec; color: #e03131; font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; }
.smp-tile.smp-auc { background: #fff1f1; } .smp-tile.smp-auc small { color: #e03131; }
.smp-asum { flex: none; display: flex; align-items: center; gap: 8px; height: 36px; box-sizing: border-box; padding: 0 10px; border: 1px solid #e3e8f0; border-radius: 8px; font-size: 13px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.smp-asum { flex-wrap: wrap; height: auto !important; min-height: 36px; padding-top: 7px !important; padding-bottom: 7px !important; row-gap: 4px; } .smp-asr2 { flex-basis: 100%; color: #374151; }   /* 둘째 줄 */
.smp-asum .smp-sub { color: #6b7280; } .smp-asum > span { display: inline-flex; align-items: center; gap: 4px; }
.smp-asr { margin-left: auto; font-size: 12px; color: #374151; }
.smp-ds { width: 10px; height: 10px; box-sizing: border-box; border-radius: 50%; background: #e03131; display: inline-block; }   /* 매도 · 보유추정 같은 크기로 키움(2026-12-06 사용자) */
.smp-dh { width: 10px; height: 10px; box-sizing: border-box; border-radius: 50%; border: 1.5px solid #e03131; background: #fff; display: inline-block; }   /* 보유추정 — 매도 점과 같은 10px(테두리 포함) */
.smp-alh, .smp-alr { display: grid; grid-template-columns: 22px minmax(0, 1fr) 52px 44px 56px 72px; column-gap: 3px; align-items: center; padding: 0 8px; white-space: nowrap; }
.smp-alh { flex: none; height: 22px; font-size: 12px; color: #6b7280; } .smp-alh span { text-align: center; } .smp-alh .smp-r { text-align: right; }
.smp-alr { flex: none; width: 100%; height: 38px; box-sizing: border-box; border: 1px solid #e3e8f0 !important; border-radius: 8px !important; background: #f7f9fc; font-family: inherit; font-size: 12px; color: #6b7280; cursor: pointer; text-align: center; font-variant-numeric: tabular-nums; }
.smp-alr.smp-me { background: #fff3f3; border-color: #f3c9c9 !important; cursor: default; }
.smp-alr.smp-on { box-shadow: inset 0 0 0 1.5px #e03131; }
.smp-alt .smp-alh { position: sticky; top: 0; z-index: 1; height: 30px; font-weight: 700; color: #4b5563; background: #f3f5f9; border-bottom: 1px solid #dde3ee; }
.smp-alt .smp-alr { height: 38px; border: 0 !important; border-bottom: 1px solid #e9edf4 !important; border-radius: 0 !important; background: #fff; color: #374151; }
.smp-alt .smp-alr:last-child { border-bottom: 0 !important; border-radius: 0 0 7px 7px !important; }
.smp-alt .smp-alr:hover { background: #f7f9fc; } .smp-alt .smp-alr.smp-me { background: #fff3f3; }
.smp-alr i { justify-self: center; } .smp-alr i.smp-ds, .smp-alr i.smp-dh { width: 13px; height: 13px; } .smp-alr i.smp-dh { border-width: 2px; }   /* 경매결과 점도 실거래 목록 점과 같은 13px(2026-12-06 사용자) */ .smp-alr.smp-me > svg, .smp-lr.smp-me > svg { justify-self: center; }   /* 핀 · 점 같은 가운데 세로줄 */
.smp-alr .smp-nm { text-align: left; font-size: 13px; color: #18213a; overflow: hidden; text-overflow: ellipsis; }
.smp-alr .smp-r { text-align: right; font-size: 13px; color: #18213a; }
.smp-alr .smp-red { color: #e03131; font-weight: 700; }
.smp-stc { display: inline-flex; align-items: center; justify-content: center; gap: 3px; }   /* 현황 — 매도 옆 거래유형 칩(가운데) */
.smp-dk { height: 18px; padding: 0 3px; border-radius: 4px; background: #eef1f5; color: #4b5563; font-size: 12px; font-weight: 500; display: inline-flex; align-items: center; } .smp-dk.d { background: #fff4d6; color: #92400e; }   /* 직거래는 옅은 노랑 — 시세보다 싸거나 비쌀 수 있어 눈에 띄게 */
.smp-nk-st .smp-dk { align-self: center; height: 20px; }   /* 낙찰 카드 — 옆 매도 · 보유 칩과 같은 높이 */
.smp-st-s { color: #e03131; font-weight: 700; } .smp-st-h { color: #b7791f; font-weight: 700; }
.smp-nsum { display: flex; align-items: center; gap: 6px; height: 36px; box-sizing: border-box; padding: 0 10px; border: 1px solid #e3e8f0; border-radius: 8px; font-size: 13px; }
.smp-nsum .smp-opsk3 { margin-left: 0; }
.smp-nsum2 { display: inline-flex; align-items: baseline; gap: 4px; font-size: 13px; color: #374151; white-space: nowrap; } .smp-nsum2 b { font-weight: 800; color: #111827; font-variant-numeric: tabular-nums; } .smp-nsum2 .smp-opsk3 { margin: 0 2px 0 0; align-self: center; } .smp-nsum2.smp-nemp { color: #6b7280; } .smp-dempty { margin-right: auto; margin-left: 8px; }   /* 실거래 — 제목 바로 옆, 매매 · 전월세 단추는 오른쪽 끝 그대로 */   /* 경매 기록 없음도 제목 줄 오른쪽(내려 쓰지 않음) */
.smp-ncard { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px solid #e3e8f0; border-radius: 10px; }
.smp-ncard.smp-on { border-color: #e03131; }
.smp-nh { display: flex; align-items: baseline; gap: 8px; } .smp-nh b { font-size: 14px; font-weight: 800; } .smp-nh small { position: relative; top: 1px; font-size: 12px; color: #6b7280; }
.smp-st-sb, .smp-st-hb { margin-left: auto; align-self: center; height: 20px; padding: 0 6px; border-radius: 4px; font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; }
.smp-st-sb { background: #fdecec; color: #e03131; } .smp-st-hb { background: #fff4d6; color: #b7791f; }
.smp-ncell { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); column-gap: 20px; font-variant-numeric: tabular-nums; }   /* 두 단 — 금액 | 차수 · 응찰 · 전용(2026-12-05 사용자) */
.smp-ncol { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.smp-nrow { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.smp-nrow small { flex: none; font-size: 12px; color: #6b7280; }
.smp-nrow b { font-size: 13px; font-weight: 800; white-space: nowrap; text-align: right; }
.smp-nst { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; } .smp-nst em { font-style: normal; font-size: 12px; font-weight: 700; color: #111827; font-variant-numeric: tabular-nums; }   /* 칩 + 기간 한 묶음, 오른쪽 */
.smp-nrate { margin-left: 5px; font-style: normal; font-size: 12px; font-weight: 700; }   /* 낙찰가율 — 낙찰가 옆 % */

.smp-nafter { display: flex; align-items: center; gap: 8px; white-space: nowrap; padding: 7px 10px; border-radius: 8px; font-size: 13px; font-variant-numeric: tabular-nums; }
.smp-nafter b { flex: none; font-size: 12px; } .smp-sold { background: #f0faf3; } .smp-sold b { color: #16a34a; } .smp-held { background: #fffaf0; } .smp-held b { color: #b7791f; }
.smp-opsk4.smp-beta { background: #eef4ff; color: #2b6df3; }   /* ④ 보정 — 베타 칩(2026-12-13 사용자, 손볼 곳) */
.smp-opsk4 { position: absolute; right: 2px; top: -9px; z-index: 3; height: 16px; padding: 0 3px; box-shadow: 0 0 0 1px #fff; border-radius: 3px; background: #fdecec; color: #e03131; font-size: 12px; font-weight: 700; line-height: 16px; }   /* ⑥ 결론 탭 — 운영 칩은 탭에(12-03 사용자) */
.smp-opsk2 { align-self: flex-start; height: 20px; padding: 0 6px; border-radius: 4px; background: #fdecec; color: #e03131; font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; margin-bottom: -4px; }
.smp-cch, .smp-ccb, .smp-ccl, .smp-ccv, .smp-ccp, .smp-ccn { padding-top: 11px !important; padding-bottom: 11px !important; } .smp-ccq { padding-top: 8px !important; padding-bottom: 8px !important; }   /* 결론 표 세로 여유(2026-12-06 사용자) */
.smp-cc { display: grid; grid-template-columns: 26px minmax(0, 1fr) 90px 68px; border: 1px solid #e3e8f0; border-radius: 8px; overflow: hidden; font-size: 13px; font-variant-numeric: tabular-nums; }
.smp-cch { padding: 7px 6px; background: #f7f9fc; font-size: 12px; font-weight: 700; text-align: center; border-bottom: 1px solid #e3e8f0; }
.smp-ccb { padding: 7px 4px; text-align: center; border-bottom: 1px solid #eef1f6; display: flex; align-items: center; justify-content: center; }
.smp-ccl { padding: 6px 6px; border-bottom: 1px solid #eef1f6; display: flex; align-items: center; gap: 4px; white-space: nowrap; min-width: 0; }
.smp-cctag { flex: none; height: 17px; padding: 0 4px; border-radius: 3px; background: #eaf1ff; color: #2b6df3; font-size: 12px; font-style: normal; display: inline-flex; align-items: center; }
.smp-cctag.smp-ref { background: #eef1f5; color: #6b7280; }   /* 참고 줄 — 기준(파랑)과 구분 */
.smp-ccv { padding: 7px 6px; border-bottom: 1px solid #eef1f6; display: flex; align-items: center; justify-content: center; }
.smp-ccv > span { width: 78px; text-align: right; white-space: nowrap; }
.smp-ccp { padding: 7px 6px; color: #6b7280; border-bottom: 1px solid #eef1f6; display: flex; align-items: center; justify-content: center; }
.smp-ccp > span { width: 54px; text-align: right; white-space: nowrap; }
.smp-ccn { grid-column: span 2; padding: 7px 10px; border-bottom: 1px solid #eef1f6; display: flex; align-items: center; justify-content: flex-end; font-size: 12px; color: #9ca3af; white-space: nowrap; }
.smp-ccm { padding: 7px 6px; background: #f7f9fc; }
.smp-ccq { padding: 4px 6px; border-top: 1px solid #eef1f6; display: flex; align-items: center; }
.smp-red { color: #e03131; }
.smp-ccq.smp-ccv input { width: 104px; height: 28px; box-sizing: border-box; border: 1px solid #e03131; border-radius: 6px; text-align: right; font-family: inherit; font-size: 13px; font-weight: 800; color: #e03131; padding: 0 12px 0 6px; }   /* 급매가 만 끝 = 위 조사가격 만 끝(2026-12-06 사용자) */
.smp-ccnote { grid-column: span 4; padding: 4px 6px 4px 32px; border-top: 1px solid #eef1f6; display: flex; align-items: center; gap: 8px; }
.smp-ccnote b { flex: none; color: #374151; }
.smp-ccnote input { flex: 1 1 auto; min-width: 0; height: 26px; box-sizing: border-box; border: 1px solid #e3e8f0; border-radius: 6px; padding: 0 6px; font-family: inherit; font-size: 12px; }
.smp-ccauc { display: flex; align-items: center; gap: 6px; padding: 8px 10px; border-radius: 8px; background: #fff7f7; font-size: 12px; color: #374151; white-space: nowrap; overflow: hidden; }
.smp-redk { background: #fdecec !important; color: #e03131 !important; }
.smp-ask-g { display: flex; flex-direction: column; gap: 4px; }
.smp-ask-h { display: flex; align-items: center; gap: 6px; }
.smp-ask-h b { font-size: 14px; font-weight: 800; }
.smp-ref { height: 20px; padding: 0 6px; border-radius: 4px; background: #f1f3f7; color: #6b7280; font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; }
.smp-rowctl { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: #6b7280; }
.smp-rowctl > button:not(.smp-mini) { width: 24px; height: 24px; border: 1px solid #d5dbe6; border-radius: 6px; background: #fff; cursor: pointer; font-family: inherit; }
.smp-rowctl > button:disabled { color: #c3c9d4; cursor: default; }
.smp-ask-r { display: grid; grid-template-columns: 116px minmax(0, 1fr) 80px auto; grid-template-areas: 'a p m b' 'd d d d' 'e e e e'; gap: 4px 6px; align-items: center; padding: 6px 8px; border: 1px solid #e3e8f0; border-radius: 8px; background: #fff; font-size: 12px; }
.smp-ask-a, .smp-ask-m { display: flex; align-items: center; gap: 4px; height: 26px; box-sizing: border-box; border: 1px solid #d5dbe6; border-radius: 5px; padding: 0 6px; background: #fff; min-width: 0; cursor: text; }
.smp-ask-a { grid-area: a; } .smp-ask-m { grid-area: m; }
.smp-ask-a > span, .smp-ask-m > span { flex: none; font-size: 12px; color: #6b7280; }
.smp-ask-a input, .smp-ask-m input { flex: 1 1 auto; min-width: 0; width: 100%; height: 22px; border: 0; outline: none; padding: 0; background: transparent; font-family: inherit; text-align: right; font-variant-numeric: tabular-nums; }
.smp-ask-a input { font-size: 13px; font-weight: 700; } .smp-ask-m input { font-size: 12px; }
.smp-ask-p { grid-area: p; text-align: center; color: #374151; font-variant-numeric: tabular-nums; white-space: nowrap; }
.smp-ask-p small { font-size: 12px; color: #6b7280; }
.smp-ask-d { grid-area: d; display: flex; align-items: center; gap: 4px; min-width: 0; }
.smp-agency :deep(.adp-mkt-input), .smp-agency :deep(input), .smp-agency :deep(select), .smp-agency :deep(.adp-agency-trigger) { border-radius: 6px !important; }   /* 유선상담 칸도 둥근 모서리 */
/* 호가 칸 넓게 · 간격 일정(2026-12-06 사용자 '빡빡해') — 높이 32, 간격 8 */
.smp-ask-g { gap: 8px !important; }
.smp-ask-r { gap: 8px !important; padding: 10px !important; }
.smp-ask-a, .smp-ask-m, .smp-ask-d input, .smp-ask-e { height: 32px !important; border-radius: 6px !important; }
.smp-ask-d { gap: 6px !important; } .smp-ask-b .smp-ab { width: 32px !important; height: 32px !important; }
.smp-ask-b { grid-area: b; display: flex; align-items: center; gap: 4px; }   /* 첫 줄 끝 — P · N · 이 줄 지우기 */
.smp-ask-x { flex: none; width: 32px; height: 32px; padding: 0; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; color: #6b7280; font-family: inherit; font-size: 16px; line-height: 1; cursor: pointer; } .smp-ask-x:hover { border-color: #f3c9c9; color: #e03131; background: #fff5f5; }
.smp-agency :deep(.adp-agency-line) { gap: 8px; } .smp-agency :deep(.adp-agency-line) { align-items: center !important; } .smp-agency :deep(.adp-agency-tel), .smp-agency :deep(.adp-agency-tel .adp-mkt-input) { height: 32px !important; }
.smp-agency :deep(.adp-agency-line + .adp-agency-line) { margin-top: 8px !important; padding-top: 8px !important; }
.smp-agency :deep(.adp-mkt-input), .smp-agency :deep(.adp-agency-trigger) { height: 32px !important; font-size: 13px !important; }   /* 글자 하한 12 넘게 */
.smp-agency :deep(.adp-agency-trigger) { justify-content: center; position: relative; } .smp-agency :deep(.adp-agency-trigger .txt) { flex: 1 1 auto; text-align: center; } .smp-agency :deep(.adp-agency-trigger .caret) { position: absolute; right: 8px; }   /* 고른 값 가운데 */
.smp-agency :deep(input[inputmode="tel"]) { padding-left: 14px !important; padding-right: 26px !important; text-align: center !important; font-size: 12px !important; }   /* 전화번호도 가운데 — 오른쪽 아이콘 자리만큼 왼쪽도 비워 진짜 가운데(2026-12-06 사용자) */
.smp-ask-hd { flex: none; font-style: normal; font-size: 12px; font-weight: 700; color: #374151; }
.smp-ask-d input { flex: 1 1 auto; min-width: 0; height: 26px; box-sizing: border-box; border: 1px solid #d5dbe6; border-radius: 5px; padding: 0 6px; font-family: inherit; font-size: 12px; }
.smp-ab { flex: none; width: 26px; height: 22px; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; font-family: inherit; font-size: 12px; font-weight: 800; line-height: 1; cursor: pointer; }
.smp-p { color: #2f5bea; } .smp-n { color: #03a94d; }
.smp-ask-t { grid-area: t; display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 12px; color: #374151; font-variant-numeric: tabular-nums; }
.smp-ask-tt { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.smp-ask-t .smp-mini { margin-left: auto; flex: none; height: 22px; padding: 0 7px; }
.smp-ask-e { grid-area: e; height: 26px; box-sizing: border-box; border: 1px solid #e3e8f0; border-radius: 5px; padding: 0 6px; font-family: inherit; font-size: 12px; min-width: 0; }
.smp-call { display: flex; flex-direction: column; gap: 6px; margin-top: 4px; }
.smp-agency :deep(table) { width: 100%; }
/* 입력칸 안내 글은 보통 굵기 · 회색 · 작게(시안) — 적은 값만 굵게 */
.smp input::placeholder { font-weight: 400; font-size: 12px; color: #9ca3af; }
.smp-adj-base { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.smp-adj-base .smp-k { color: #6b7280; }
.smp-adj-base > b { margin-left: auto; font-weight: 800; }
.smp-segg { display: inline-flex; background: #f1f3f7; border-radius: 7px; padding: 2px; gap: 2px; }
.smp-segg button { height: 26px; padding: 0 10px; border: 0; border-radius: 6px; font-family: inherit; font-size: 12px; cursor: pointer; background: transparent; color: #6b7280; }
.smp-segg button.smp-on { background: #eef4ff; color: #2b6df3; font-weight: 700; box-shadow: inset 0 0 0 1px #2b6df3; }
.smp-adj-f { font-size: 12px; color: #6b7280; margin-top: -2px; }
.smp-adj-t { display: flex; flex-direction: column; gap: 4px; }
.smp-adj-th { display: flex; align-items: baseline; gap: 6px; }
.smp-adj-th b { font-size: 14px; font-weight: 800; }
.smp-adj-th small { position: relative; top: 1px; font-size: 12px; color: #6b7280; }
.smp-mini { align-self: center; height: 24px; padding: 0 8px; border: 1px solid #d5dbe6; border-radius: 6px; background: #fff; font-family: inherit; font-size: 12px; font-weight: 700; color: #4b5563; cursor: pointer; }
.smp-adj-th .smp-mini:first-of-type { margin-left: auto; }
.smp-adj-g { display: grid; grid-template-columns: 66px minmax(0, 1fr) 76px 124px; border: 1px solid #e3e8f0; border-radius: 8px; overflow: hidden; font-size: 12px; }   /* 보정 표 정리(2026-12-06 사용자) — 머리 가운데 · 내용 왼쪽 들여쓰기 · ⓘ 한 줄 · 알약 같은 크기 */
.smp-adj-l { justify-content: flex-start !important; padding-left: 10px !important; padding-right: 6px !important; }
.smp-adj-l :deep(.itip) { display: inline-flex; align-items: center; width: 100%; } .smp-adj-l :deep(.itip-i) { margin-left: auto; flex: none; }   /* ⓘ는 이름 칸 오른쪽 끝에 세로로 한 줄 */
.smp-adj-c { padding-left: 10px !important; align-items: flex-start; }
.smp-adj-opts { gap: 4px !important; }
.smp-adj-r { justify-content: center !important; padding-left: 4px !important; padding-right: 4px !important; }   /* 비율 · 비교 칸은 머리와 같이 가운데 — 칸 사이 간격 고르게 */ .smp-pct { margin-left: 1px; }
.smp-adj-x { justify-content: center !important; padding-left: 6px !important; padding-right: 6px !important; }
.smp-cmp button { height: 24px; min-width: 32px; box-sizing: border-box; }
.smp-adj-sum:first-child, .smp-adj-g > .smp-adj-sum:nth-last-child(4) { text-align: left; padding-left: 10px; }
.smp-adj-h { padding: 5px 3px; background: #f7f9fc; color: #374151; font-weight: 700; border-bottom: 1px solid #e3e8f0; text-align: center; line-height: 1.25; display: flex; align-items: center; justify-content: center; letter-spacing: -.3px; }
.smp-adj-l { padding: 6px 2px; white-space: nowrap; letter-spacing: -.4px; border-bottom: 1px solid #eef1f6; color: #374151; font-weight: 700; display: flex; align-items: center; justify-content: center; text-align: center; }
.smp-adj-c { padding: 5px 4px; border-bottom: 1px solid #eef1f6; display: flex; flex-direction: column; justify-content: center; gap: 3px; min-width: 0; }
.smp-adj-auto { display: block; line-height: 1.45; } .smp-adj-auto small { margin-left: 4px; white-space: nowrap; }   /* 자동 값이 길면 글처럼 이어 감('자동'만 따로 떨어지지 않게) */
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
/* 시세 — 동일지번 · 유사빌라 상자 따로(2026-12-13 시안). 두 상자를 한 칸에서 같이 굴린다, 안쪽 표는 굴리지 않는다 */
.smp-dboxes { min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
.smp-dbox { flex: none; border: 1px solid #e3e8f0; border-radius: 10px; overflow: hidden; background: #fff; }
.smp-dbox.smp-base { border-color: #2b6df3; box-shadow: inset 0 0 0 1px #2b6df3; }
.smp-dbh { display: flex; align-items: center; gap: 6px; padding: 8px 10px; background: #f7f9fc; border-bottom: 1px solid #e3e8f0; font-size: 13px; white-space: nowrap; }
.smp-dbox.smp-base .smp-dbh { background: #eef4ff; }
.smp-dbh b { font-weight: 800; color: #111827; } .smp-dbh small { font-size: 12px; color: #6b7280; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.smp-dbpy { margin-left: auto; font-weight: 800; color: #111827; font-variant-numeric: tabular-nums; } .smp-dbox.smp-base .smp-dbpy { color: #2b6df3; }
.smp-dbgo { flex: none; height: 24px; padding: 0 8px; border: 1px solid #2b6df3; border-radius: 6px; background: #fff; color: #2b6df3; font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
.smp-dbh .smp-dbpy + .smp-dbgo { margin-left: 4px; } .smp-dbh small + .smp-dbgo { margin-left: auto; }
.smp-dbox .smp-llt { border: 0; border-radius: 0; } .smp-dbox .smp-plt { overflow: visible; }
.smp-dbf { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 8px 10px; border-top: 1px solid #e3e8f0; background: #eef4ff; font-size: 12px; color: #6b7280; font-variant-numeric: tabular-nums; } .smp-dbf b { font-size: 14px; font-weight: 800; color: #2b6df3; white-space: nowrap; }
.smp-dbe { padding: 9px 10px; font-size: 12.5px; color: #6b7280; }
.smp-grp-tag { height: 17px; padding: 0 5px; border-radius: 4px; background: #2b6df3; color: #fff; font-size: 11.5px; font-style: normal; font-weight: 700; display: inline-flex; align-items: center; }
.smp-grp-tag.ref { background: #e3e8f0; color: #6b7280; }
/* 보정 — 같은 지번 거래마다 */
.smp-sadj { display: grid; grid-template-columns: minmax(0, 1fr) auto 64px 64px; border: 1px solid #e3e8f0; border-radius: 8px; overflow: hidden; font-size: 12px; font-variant-numeric: tabular-nums; }
.smp-sadj > span { padding: 7px 6px; border-bottom: 1px solid #eef1f6; display: flex; align-items: center; min-width: 0; }
.smp-sah { background: #f7f9fc; color: #6b7280; font-weight: 700; justify-content: center; border-bottom: 1px solid #e3e8f0 !important; } .smp-sah.smp-r { justify-content: flex-end; }
.smp-san { flex-direction: column; align-items: flex-start !important; gap: 1px; } .smp-san b { font-weight: 700; color: #111827; } .smp-san small { color: #6b7280; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.smp-saw { gap: 3px; } .smp-saw button { height: 22px; padding: 0 5px; border: 1px solid #e3e8f0; border-radius: 5px; background: #fff; font-family: inherit; font-size: 12px; color: #6b7280; cursor: pointer; } .smp-saw button.smp-on { border-color: #e03131; background: #fdecec; color: #e03131; font-weight: 700; }
.smp-sap { justify-content: flex-end; gap: 2px; } .smp-sap input { width: 40px; height: 24px; box-sizing: border-box; border: 1px solid #d5dbe6; border-radius: 5px; padding: 0 4px; text-align: right; font-family: inherit; font-size: 12px; } .smp-sap input::placeholder { color: #c3c9d4; } .smp-sap em { font-style: normal; color: #6b7280; }
.smp-sav { flex-direction: column; align-items: flex-end !important; gap: 1px; } .smp-sav small { color: #9aa3b2; text-decoration: line-through; } .smp-sav b { font-weight: 800; color: #111827; }
.smp-adj-note { margin: 0; font-size: 12px; color: #6b7280; line-height: 1.5; }
.smp-adj-fold { display: flex; align-items: center; gap: 8px; width: 100%; padding: 9px 10px; border: 1px dashed #d5dbe6; border-radius: 8px; background: #fff; font-family: inherit; font-size: 13px; color: #6b7280; cursor: pointer; text-align: left; }
.smp-adj-fold b { color: #111827; font-weight: 800; } .smp-adj-fold em { margin-left: auto; font-style: normal; font-size: 12px; font-weight: 700; color: #2b6df3; }
.smp-adj-t + .smp-adj-t { margin-top: 6px; padding-top: 14px; border-top: 1px solid #e3e8f0; }   /* 호실 개별성 위 가이드선(2026-12-06 사용자) */
.smp-adj-f + .smp-adj-t { margin-top: 6px; padding-top: 14px; border-top: 1px solid #e3e8f0; }   /* 빌라 개별성 위 가이드선(2026-12-06 사용자) */
.smp-adj-l, .smp-adj-c, .smp-adj-r, .smp-adj-x { padding-top: 9px !important; padding-bottom: 9px !important; }   /* 줄 세로 여유(빽빽하지 않게) */
.smp-adj-sum { padding-top: 9px !important; padding-bottom: 9px !important; }
.smp-adj-res > div { background: #f6f8fb; border-radius: 8px; padding: 8px; text-align: center; }
.smp-adj-res small { font-size: 12px; color: #6b7280; } .smp-adj-res b { display: block; font-size: 15px; font-weight: 800; }
.smp-who { flex: none; min-height: 40px; box-sizing: border-box; display: flex; align-items: center; gap: 6px; padding: 4px 0 9px; border-bottom: 1px solid #e3e8f0; font-size: 13px; white-space: nowrap; overflow: hidden; }   /* 아래 목록 상자 왼쪽 · 오른쪽 끝과 같은 폭(12-03 사용자) */
.smp-whok { flex: none; color: #6b7280; font-weight: 700; }   /* 이름표(세대구성 · 입지조건)는 회색으로 흐리게 — 값 상자와 구분(2026-12-05 사용자) */
.smp-whog { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 6px; white-space: nowrap; padding: 5px 8px; border-radius: 8px; background: #eef4ff; }   /* 세대구성 · 입지조건 전체를 연한 파란 상자로 묶음(필터 고른 칸 색), 안 값 상자는 회색 그대로 · 가이드선 유지(2026-12-05 사용자) */
.smp-whov { min-width: 0; height: 28px; display: inline-flex; align-items: center; padding: 0 8px; box-sizing: border-box; border-radius: 6px; background: #dfe4ec; color: #111827; font-weight: 700; letter-spacing: -.3px; overflow: hidden; text-overflow: ellipsis; }   /* 예전 손품조사(.cmp-persona .val) 그대로 — 회색 유지 */
.smp-whog.smp-tight .smp-whov { font-size: 12px; padding: 0 5px; letter-spacing: -.4px; }
.smp-whog.smp-tight { gap: 4px; }
.smp-whog > .smp-whov { flex: 1 1 auto; justify-content: center; padding: 0 12px; }   /* 두 값 상자가 남는 폭을 나눠 갖고 글은 가운데 — 양쪽 여유(12-03 사용자) */
.smp-whosep { flex: none; width: 1px; height: 22px; margin: 0 2px; background: #dde3ee; }
.smp-evid { flex: none; height: 18px; display: flex; align-items: center; gap: 6px; font-size: 12px; color: #374151; white-space: nowrap; overflow: hidden; }
.smp-evk { flex: none; height: 18px; padding: 0 5px; border-radius: 4px; background: #eaf1ff; color: #2b6df3; font-weight: 700; display: inline-flex; align-items: center; }
.smp-llh, .smp-llr { display: grid; grid-template-columns: 24px minmax(0, 1fr) 30px repeat(4, 34px) 44px 34px 28px; column-gap: 3px; align-items: center; padding: 0 10px 0 8px; white-space: nowrap; }
.smp-llt { flex: none; display: flex; flex-direction: column; border: 1px solid #dde3ee; border-radius: 8px; overflow: hidden; background: #fff; }
.smp-llt:has(.smp-llr) .smp-llh { border-bottom: 1px solid #dde3ee; }
.smp-llh { flex: none; height: 30px; font-size: 12px; font-weight: 700; color: #4b5563; background: #f3f5f9; }
.smp-llh span { text-align: center; }
.smp-llr { flex: none; width: 100%; height: 38px; box-sizing: border-box; border: 0 !important; border-bottom: 1px solid #e9edf4 !important; border-radius: 0 !important; background: #fff; font-family: inherit; font-size: 12px; color: #374151; text-align: center; cursor: pointer; font-variant-numeric: tabular-nums; }
.smp-llr:last-child { border-bottom: 0 !important; }
.smp-llr:hover { background: #f7f9fc; }
.smp-llr.smp-me { background: #fff3f3; }
.smp-llr.smp-on { box-shadow: inset 0 0 0 1.5px #2b6df3; }
.smp-llr, .smp-plt .smp-lr, .smp-alt .smp-alr { height: 42px !important; }   /* 입지 · 시세 실거래 · 경매결과 표 줄 높이 42로 통일(2026-12-06 사용자 '세로 여유') */   /* 고른 줄 — 줄 안쪽 파란 테두리(표 선은 그대로) */
.smp-rk { justify-self: center; display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: #2b4fd8; color: #fff; font-size: 12px; font-weight: 800; line-height: 1; }
.smp-pin { position: relative; justify-self: center; width: 20px; height: 25px; }
.smp-pin b { position: absolute; left: 0; top: 3px; width: 20px; text-align: center; font-size: 12px; font-weight: 800; line-height: 14px; color: #fff; }
.smp-lnm { display: flex; align-items: center; min-width: 0; text-align: left; font-size: 13px; color: #18213a; }
.smp-lnmt { min-width: 0; overflow: hidden; text-overflow: ellipsis; }   /* 이름만 말줄임 — '경매' 칩은 잘리지 않게 밖에(2026-12-05 사용자 'ㄴ자 빨간 선') */
.smp-lnm .smp-lauc { flex: none; }
.smp-llr:last-child { border-radius: 0 0 7px 7px !important; }
.smp-rk.smp-rkg { background: #9aa3b2; }   /* 실거래 없이 낙찰만 있는 경매 물건 — 회색 동그라미(2026-12-05 사용자) */   /* 마지막 줄 — 고른 파란 테두리가 표 둥근 모서리에 잘리지 않게 */
.smp-lsc { font-size: 13px; color: #18213a; }
.smp-llr .smp-r, .smp-llh .smp-r { text-align: right; }
.smp-llr b.smp-r, .smp-llr b.smp-lv { font-size: 13px; color: #18213a; }
.smp-llh .smp-l { text-align: left; }
/* 조건별 점수 칸 — 점수 + 아래 얇은 막대, 1등 초록 · 50점 아래 흐리게(2026-12-14 시안) */
.smp-lcs { display: flex; flex-direction: column; align-items: center; gap: 2px; font-weight: 700; color: #18213a; font-variant-numeric: tabular-nums; }
.smp-lcs i { position: relative; width: 24px; height: 3px; border-radius: 2px; background: #eef1f6; overflow: hidden; } .smp-lcs i::after { content: ''; position: absolute; inset: 0 auto 0 0; width: var(--p); background: currentColor; opacity: .55; }
.smp-lcs.smp-best { color: #16a34a; } .smp-lcs.smp-low { color: #9aa3b2; } .smp-ltot { font-weight: 800; } .smp-ltot i { width: 26px; }
.smp-llr b.smp-lv { text-align: right; font-variant-numeric: tabular-nums; }   /* 금액은 끝자리(만) 세로 맞춤 — 평단가든 실거래가든(12-03 사용자) */   /* 빌라 이름만 왼쪽, 나머지 말머리 · 값은 가운데(12-03 사용자) */
.smp-lpd { display: grid; grid-template-columns: 52px minmax(0, 1fr) 80px 40px 40px; gap: 6px 6px; align-items: center; font-size: 12px; font-variant-numeric: tabular-nums; }
.smp-lpd > span:nth-child(-n+5) { color: #6b7280; border-bottom: 1px solid #e3e8f0; padding-bottom: 6px; }
.smp-lpp { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.smp-lpd .smp-r { text-align: right; }
.smp-lptw { border: 1px solid #e3e8f0; border-radius: 8px; overflow: hidden; }   /* 표 모서리 8px */
.smp-lpt th { position: static; padding: 8px 8px; }
.smp-lpt td { padding: 10px 8px; white-space: normal; word-break: keep-all; }   /* 세로 간격 넓게(12-03 사용자) */
.smp-lpt td small { color: #6b7280; }
.smp-dlt td { white-space: nowrap; padding: 10px 6px; }   /* 실거래 — 한 줄, 칸 간격 같게(층 · 호 안 잘림) */
.smp-dlt th { padding: 8px 6px; }
.smp-dlt .smp-dl-mo { display: inline; }
.smp-c5, .smp-c6 { table-layout: fixed; }
.smp-c6 col:nth-child(1) { width: 15%; } .smp-c6 col:nth-child(2) { width: 14%; } .smp-c6 col:nth-child(3) { width: 23%; } .smp-c6 col:nth-child(4) { width: 15%; } .smp-c6 col:nth-child(5) { width: 18%; } .smp-c6 col:nth-child(6) { width: 15%; }
.smp-dlt .smp-r { text-align: right; } .smp-dlt .smp-num { font-variant-numeric: tabular-nums; }   /* 전용단가 끝자리(만) 세로 맞춤 */   /* 실거래 · 경매결과 칸 폭 같게 — 두 표 세로줄이 맞는다 */
.smp-c5 col:nth-child(1) { width: 17%; } .smp-c5 col:nth-child(2) { width: 16%; } .smp-c5 col:nth-child(3) { width: 26%; } .smp-c5 col:nth-child(4) { width: 15%; } .smp-c5 col:nth-child(5) { width: 26%; }
/* 경매결과 표 — 낙찰가 · 낙찰가율을 왼쪽으로 당겨 층 · 호 칸을 넓힌다('A동 5층 303호'가 다 들어가고, 아래 '응찰 12명'과 오른쪽 끝이 맞게). 칸 사이는 고르게(2026-12-06 사용자) */
.smp-nkt.smp-c5 col:nth-child(1) { width: 16%; } .smp-nkt.smp-c5 col:nth-child(2) { width: 15%; } .smp-nkt.smp-c5 col:nth-child(3) { width: 22%; } .smp-nkt.smp-c5 col:nth-child(4) { width: 15%; } .smp-nkt.smp-c5 col:nth-child(5) { width: 32%; }
.smp-nkt th, .smp-nkt td { padding-left: 6px; padding-right: 6px; }
.smp-nkt .smp-nk-h td { padding: 8px 10px 2px; border-bottom: 0; }
.smp-nk-win { font-size: 12px; font-weight: 700; color: #374151; white-space: nowrap; margin-right: 2px; }   /* 낙찰자 — 개월 왼쪽(2026-12-13) */
.smp-nk-hl { display: flex; align-items: center; gap: 8px; } .smp-nk-hl b { font-size: 13px; } .smp-nk-st { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; } .smp-nk-mo { font-size: 12px; color: #374151; font-variant-numeric: tabular-nums; } .smp-nk-mo2 { display: inline-block; min-width: 4em; text-align: right; } .smp-nk-mo { font-weight: 800; color: #18213a; }
.smp-nkt th:last-child, .smp-nkt .smp-nk-m td:last-child { text-align: right; padding-right: 10px; }
.smp-nkt th:first-child, .smp-nkt .smp-nk-m td:first-child { text-align: left; padding-left: 10px; }
.smp-dlt th:last-child, .smp-dlt td:last-child { text-align: right; padding-right: 10px; } .smp-dlt th:first-child, .smp-dlt td:first-child { text-align: left; padding-left: 10px; }   /* 실거래 표도 경매결과 표와 같은 자리 — 계약일 왼쪽 · 층 · 호 오른쪽 끝(2026-12-06 사용자) */   /* 매각일 시작 = 위 사건번호 · 아래 '감정' 시작(같은 왼쪽 선) */   /* 층 · 호 끝단 = 위 줄 'N개월' 끝단(경매결과, 2026-12-05 사용자) */   /* 보유추정 칩 + 개월(두 자리까지 자리 잡음) — 오른쪽 끝에 붙여 줄마다 칩 자리 같게 */
.smp-nk-bar { width: 1px; height: 12px; background: #d5dbe6; } .smp-nk-bid { font-size: 13px; color: #374151; }   /* 사건번호 | 응찰 인원 */
.smp-nkt .smp-nk-m td { padding-top: 6px; padding-bottom: 6px; border-bottom: 0; white-space: nowrap; }
.smp-nkt .smp-nk-s td { padding: 0 10px 10px; text-align: left; font-size: 12px; color: #6b7280; white-space: normal; word-break: keep-all; }
.smp-nkt tbody + tbody .smp-nk-m td { border-top: 1px solid #e3e8f0; }
.smp-nkt .smp-nk-m td { padding-top: 10px !important; }
.smp-nkt .smp-nk-s td { padding: 0 10px 4px !important; } .smp-nkt .smp-nk-s td { display: table-cell; }
.smp-nk-s td > .smp-nk-sl { display: inline-flex; align-items: baseline; gap: 6px; } .smp-nk-sl b { font-size: 12px; font-weight: 700; color: #374151; }
.smp-nk-bid2 { float: right; font-size: 12px; color: #6b7280; font-variant-numeric: tabular-nums; }   /* 응찰 — 층 · 호 끝단 */
.smp-nkt .smp-nk-s td, .smp-nkt .smp-nk-s2 td { padding-right: 10px !important; }   /* 응찰 '명' · 매도 · 보유 칩 · 중개 칩 끝을 위 '302호'의 '호' 끝(안쪽 10px)과 한 줄로(2026-12-10 다시 잼) */   /* '응찰 2명' · 보유추정 칩의 오른쪽 끝을 위 '302호' · 머리 '층 · 호' 끝과 한 줄로(10px 안쪽에 있었다, 2026-12-06 사용자) */
.smp-nkt .smp-nk-s2 td { padding: 0 10px 10px; text-align: right; } .smp-nkt .smp-nk-s td, .smp-nkt .smp-nk-s2 td { border-bottom: 0 !important; }   /* 한 사건 세 줄 사이엔 선 없음 */ .smp-nk-s2 .smp-nk-st { margin-left: 0; gap: 6px; }   /* 개월 왼쪽 · 칩 오른쪽 끝(응찰 끝단, 2026-12-06 사용자) */
.smp-nkt tbody.smp-on td { background: #fff7f7; }
.smp-nkt .smp-red { color: #e03131; }
.smp-bldt th { width: 84px; border-bottom: 1px solid #f1f3f7; text-align: left; padding: 10px 12px; }   /* 건물 — 이름표 칸은 머리 띠 색 */
.smp-bldt td { text-align: left; padding: 10px 12px; }
.smp-bldt tr:last-child th, .smp-bldt tr:last-child td, .smp-lpt tbody tr:last-child td { border-bottom: 0; }
.smp-lps { display: flex; flex-direction: column; gap: 6px; padding-top: 4px; font-size: 13px; }
.smp-lpn { font-size: 12px; color: #6b7280; }
.smp-d-shr { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.smp-d-shr.smp-mid { align-items: center; }
.smp-lpv { display: inline-flex; align-items: baseline; gap: 6px; text-align: right; font-size: 14px; color: #374151; }
.smp-rkbox { display: inline-flex; align-items: center; height: 24px; padding: 0 8px; border-radius: 6px; background: #eef4ff; color: #2b6df3; font-size: 14px !important; font-weight: 800; }   /* 입지 순위 강조 — 같은 줄 상자(2026-12-05 사용자) */   /* 표 위 오른쪽 끝 맞춤 */   /* 입지점수 · 순위 — 표 위, 숫자 굵게(12-03 사용자) */
.smp-lpv b { font-size: 16px; font-weight: 800; color: #111827; }
.smp-lpv.smp-rkbox { gap: 8px; align-items: center; height: 26px; padding: 0 10px; } .smp-lpv.smp-rkbox b { font-size: 14px; color: #2b6df3; } .smp-rkbar { width: 1px; height: 12px; background: #b9cdf6; }   /* 점수 · 순위 같은 크기 */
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
.smp-stitle { flex: none; display: flex; align-items: baseline; gap: 8px; height: 38px; padding: 5px 2px 8px; box-sizing: border-box; white-space: nowrap; border-bottom: 1px solid #eef1f6; }   /* 제목 아래 구분선(12-03 사용자) */
.smp-stitle.smp-noline { border-bottom: 0; }
.smp-dcnt { margin-left: 6px; margin-right: auto; font-size: 15px; font-weight: 800; color: #18213a; font-variant-numeric: tabular-nums; }   /* 실거래 N건 · 경매결과 N건 — 입지 'N점'처럼 제목 옆 굵게(2026-12-05 사용자) */
.smp-bldt td, [data-sec=loc] .smp-lpt td { font-weight: 400; color: #111827; }   /* 건물 · 입지 상세 표 값은 굵게 쓰지 않고 검정(2026-12-05 사용자) */
.smp-lauc { margin-left: 4px; padding: 0 4px; border: 1px solid #e03131; border-radius: 3px; color: #e03131; font-size: 12px; font-weight: 700; font-style: normal; line-height: 15px; vertical-align: 1px; }   /* 입지비교 경매 물건 칩(운영진) */
.smp-stitle.smp-st2 { height: auto; padding-top: 4px; padding-bottom: 0; }   /* 입지 두 묶음 제목(실사용자 · 입지비교 N곳) — 제목 글 → 상자 10px 로 같게, 세대구성 아래 가이드선 하나(2026-12-05 사용자) */   /* 입지비교 제목 아래 선은 뺌(2026-12-05 사용자) */
.smp-stitle b { font-size: 15px; font-weight: 800; }
.smp-stitle .smp-area { position: relative; top: 1px; font-size: 13px; font-weight: 700; color: #2b4fd8; }
.smp-stitle small { position: relative; top: 1px; font-size: 12px; color: #6b7280; }
.smp-dm { display: grid; gap: 8px 6px; }
.smp-dmc { position: relative; border: 1px solid #e3e8f0; border-radius: 8px; background: #fff; padding: 7px 6px; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 3px; min-width: 0; }
.smp-dmc.smp-lit { border-color: #f0b4b4; background: #fff5f5; }
.smp-dmh { display: inline-flex; align-items: center; gap: 2px; font-size: 13px; font-weight: 800; letter-spacing: -.6px; white-space: nowrap; }
.smp-dmc > .smp-dmh { align-self: stretch; justify-content: center; margin: -7px -6px 4px; padding: 7px 6px 6px; border-bottom: 1px solid #e3e8f0; }   /* 칸 제목 아래 가이드선 — 칸 끝선까지 그어 칸을 위아래로 나눔(2026-12-06 사용자) */
.smp-dmc em { font-style: normal; font-size: 12px; color: #6b7280; line-height: 1.3; letter-spacing: -.3px; }
.smp-dmc b { margin-top: auto; height: 26px; display: inline-flex; align-items: center; justify-content: center; font-size: 15px; font-weight: 800; white-space: nowrap; font-variant-numeric: tabular-nums; }
.smp-dmrow { margin-top: auto; height: 26px; display: inline-flex; align-items: center; gap: 4px; } .smp-dmrow .smp-dmin { margin-top: 0; } .smp-dmrow .smp-nv2 { margin-top: 0; height: 26px; }
.smp-dmc b small { font-size: 12px; font-weight: 700; color: #6b7280; margin-left: 2px; }
.smp-dml { font-size: 12px; color: #6b7280; line-height: 1.3; white-space: nowrap; letter-spacing: -.5px; }
.smp-dmin { margin-top: auto; width: 64px; height: 26px; box-sizing: border-box; border: 1px solid #d5dbe6; border-radius: 6px; text-align: right; padding: 0 6px; font-family: inherit; font-size: 14px; font-weight: 800; color: #18213a; }   /* 회색 테두리(2026-12-06 사용자) */
.smp-nv { display: inline-flex; align-items: center; gap: 2px; height: 20px; padding: 0 6px !important; border: 1px solid #dde3ee !important; border-radius: 999px !important; background: #fff; color: #6b7280; font-family: inherit; font-size: 12px; cursor: pointer; white-space: nowrap; }
.smp-ops { border-color: #f5c2c2; }
.smp-opsk { position: absolute; right: 6px; top: -9px; height: 16px; padding: 0 4px; border-radius: 3px; background: #fdecec; color: #e03131; font-size: 12px; font-weight: 700; line-height: 16px; }
.smp-opt { color: #2b6df3; font-size: 14px; }
.smp-aucbox { display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 10px 12px; border: 1px solid #f3c9c9; border-radius: 8px; background: #fff7f7; font-size: 13px; text-align: center; position: relative; } .smp-aucbox b { font-weight: 800; } .smp-aucbox-t { color: #e03131; font-size: 14px; } .smp-aucbox small { font-size: 12px; color: #6b7280; } .smp-aucbox .smp-opsk3 { position: absolute; left: 10px; top: 10px; margin: 0; }   /* 종합 의견 제목(매물 과잉 / 고거래) — 파랑으로 강조(2026-12-05 사용자) */
.smp-dmpre { margin-right: 3px; font-size: 12px !important; font-weight: 700; color: #6b7280; }
.smp-desc.smp-desc-b { height: 38px; background: #eef4ff; }   /* 수급 필터 설명 — 입지 세대구성 상자와 같은 색 · 높이 */
.smp-op { border: 1px solid #e3e8f0; border-radius: 8px; padding: 8px 10px; font-size: 13px; line-height: 1.5; display: flex; flex-direction: column; gap: 2px; align-items: center; text-align: center; }
.smp-msg { margin: 8px 0; text-align: center; font-size: 13px; color: #9ca3af; }
.smp-msg.smp-err { color: #e03131; }
.smp-detail { position: absolute; left: 494px; top: 12px; bottom: 12px; width: 400px; z-index: 790; background: #fff; border: 1px solid #e3e8f0; border-radius: 12px; box-shadow: 0 10px 28px rgba(17, 24, 39, .22); display: flex; flex-direction: column; overflow: hidden; }
.smp-d-head { position: relative; flex: none; padding: 10px 40px 10px 12px; border-bottom: 1px solid #eef1f6; }
.smp-d-t { display: flex; align-items: center; gap: 8px; min-width: 0; white-space: nowrap; }
.smp-d-t b { font-size: 16px; font-weight: 800; }
.smp-d-nm { min-width: 0; overflow: hidden; text-overflow: ellipsis; }   /* 상세 제목 — '검암동 657-5 상이파크빌' 한 덩어리, 이름과 같은 크기 · 색(12-03 사용자) */
.smp-ph-head.smp-ph-fold { width: 100%; border: 0; background: transparent; padding: 0; font-family: inherit; text-align: left; cursor: pointer; align-items: center; }
.smp-chev { margin-left: auto; margin-right: -4px; width: 28px; height: 16px; box-sizing: border-box; padding: 0 6px; object-fit: contain; transition: transform .15s; }   /* 접기 — 위 닫기(×, 오른쪽 8px · 폭 28px)와 같은 세로줄(12-04 사용자) */
.smp-chev.smp-up { transform: rotate(180deg); }
.smp-d-photo { flex: none; display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-bottom: 1px solid #eef1f6; }
.smp-d-photo.smp-d-photo-in { margin-top: 4px; padding: 14px 0 0; border-bottom: 0; border-top: 1px solid #e3e8f0; }   /* 건물 칸 안 — 위에 가이드선 하나(2026-12-06 사용자) */
.smp-d-me { flex: none; height: 18px; padding: 0 5px; border-radius: 4px; background: #e03131; color: #fff; font-size: 12px; display: inline-flex; align-items: center; }   /* 시안 — 선정물건이면 '선정' */
.smp-d-head small { font-size: 12px; color: #6b7280; }
.smp-photo { position: absolute; left: 494px; top: 12px; width: 400px; max-height: calc(100% - 24px); overflow: auto; box-sizing: border-box; z-index: 795; background: #fff; border: 1px solid #cfd6e2; border-radius: 12px; box-shadow: 0 10px 28px rgba(17, 24, 39, .22); padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; font-size: 13px; }
.smp-ph-head { position: relative; display: flex; align-items: baseline; gap: 6px; padding-right: 30px; }
.smp-ph-head b { font-size: 15px; font-weight: 800; }
.smp-ph-head small { font-size: 12px; color: #6b7280; }
.smp-ph-head .smp-d-x { top: -4px; right: -4px; }
.smp-ph-in { height: 32px; box-sizing: border-box; border: 1px solid #d5dbe6; border-radius: 6px; padding: 0 8px; font-family: inherit; font-size: 13px; font-weight: 400; }
.smp-ph-note { margin: 0; font-size: 12px; color: #6b7280; }
.smp-ph-err { margin: 0; font-size: 12px; color: #e03131; }
.smp-ph-big { border-radius: 8px; overflow: hidden; background: #eef1f6; cursor: zoom-out; }
.smp-ph-big img { display: block; width: 100%; max-height: 420px; object-fit: contain; }
.smp-d-unit { font-size: 14px; font-weight: 700; color: #374151; white-space: nowrap; }
.smp-d-x { position: absolute; right: 8px; top: 8px; width: 28px; height: 28px; border: 0; background: transparent; font-size: 22px; line-height: 1; color: #374151; cursor: pointer; }
.smp-d-scroll { position: relative; flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }   /* 한 판 — 사진 · 탭 · 칸이 같이 넘어간다(2026-12-05) */
.smp-d-tabs { position: sticky; top: 0; z-index: 2; background: #fff; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); border-bottom: 1px solid #e3e8f0; }   /* 탭 줄은 위에 붙어 남는다 */
.smp-d-tabs button { position: relative; height: 40px; border: 0; background: transparent; font-family: inherit; font-size: 15px; color: #6b7280; cursor: pointer; }
.smp-d-tabs button.smp-on { font-weight: 800; color: #18213a; }
.smp-tabtip { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); display: inline-flex; }   /* 입지 탭 ⓘ — 탭 오른쪽 끝(글자와 떨어져 탭을 누르기 쉽게, 12-04 사용자) */
.smp-d-photo :deep(.adp-photo-mark), .smp-photo :deep(.adp-photo-mark) { display: inline-flex; align-items: center; margin-left: 5px; padding: 1px 7px; border-radius: 999px; background: #e4f6ea; color: #1f7a45; font-size: 12px; font-weight: 800; }   /* 사진 장수 — 웹 사진 카드와 같은 초록 동그라미 */
.smp-d-tabs button.smp-on::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: #18213a; }
.smp-d-tabs button:disabled { color: #c3c9d4; cursor: not-allowed; }
.smp-d-body { padding: 16px 12px; display: flex; flex-direction: column; gap: 12px; }
/* 칸마다 옅은 상자 — 제목까지 같이 감싼다(물건목록1 물건정보 카드와 같은 꼴, 2026-12-06 사용자). 칸 사이 굵은 띠는 뺐다 */
.smp-d-body { margin: 6px 4px 0; padding: 12px 6px 14px; border: 1px solid #e3e8f0; border-radius: 10px; background: #fff; box-shadow: 0 1px 2px rgba(15, 23, 42, .05); }   /* 상자는 판 끝 가까이(4) · 안쪽 6 — 표가 좁아져 글이 삐져나오지 않게(2026-12-06 사용자) */
.smp-d-body.smp-d-end { margin-bottom: 6px; }
.smp-d-body > .smp-d-shr { padding: 0 4px; }   /* 제목 줄은 표보다 조금 안쪽 */
.smp-d-body.smp-d-end { min-height: calc(100% - 41px); box-sizing: border-box; }   /* 마지막 칸도 탭을 누르면 맨 위로 오게 */
.smp-d-sh { margin: 0; display: inline-flex; align-items: center; gap: 6px; font-size: 16px; font-weight: 800; color: #18213a; white-space: nowrap; }
.smp-d-shi { flex: none; width: 18px; height: 18px; color: #2a5fbf; }   /* 칸 제목 아이콘 — 물건정보 카드 제목과 같은 꼴(18px · 파랑, 2026-12-06 사용자) */   /* 칸 제목 — 카드 제목 16px */
.smp-d-body > .smp-seg2 { align-self: flex-start; }
.smp-d-areas { display: flex; flex-direction: column; border: 1px solid #e3e8f0; border-radius: 10px; overflow: hidden; }
.smp-d-areas > b { padding: 10px 12px; font-size: 16px; font-weight: 800; }
.smp-dkind { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); width: 160px; height: 34px; box-sizing: border-box; padding: 2px; gap: 2px; border-radius: 8px; background: #f1f3f7; }   /* 시안 — 고른 쪽 남색(#18213a) */
.smp-dkind button { border: 0; border-radius: 6px; background: transparent; color: #6b7280; font-family: inherit; font-size: 14px; cursor: pointer; }
.smp-dkind button.smp-on { background: #18213a; color: #fff; font-weight: 800; }
.smp-d-last { display: flex; align-items: center; gap: 10px; padding: 12px; border: 1px solid #e3e8f0; border-radius: 10px; }   /* 시안 — ₩ 동그라미 · 최근 실거래 / 날짜 · 오른쪽 금액(층) / 전용 · 평단가 */
.smp-d-ico { flex: none; width: 30px; height: 30px; border-radius: 50%; background: #fff4d6; color: #b7791f; display: grid; place-items: center; font-style: normal; font-size: 13px; font-weight: 800; }
.smp-d-lt { display: flex; flex-direction: column; }
.smp-d-lt b { font-size: 14px; font-weight: 800; }
.smp-d-lt small, .smp-d-lv small { font-size: 12px; color: #6b7280; }
.smp-d-lv { margin-left: auto; display: flex; flex-direction: column; align-items: flex-end; font-variant-numeric: tabular-nums; }
.smp-d-lv b { font-size: 20px; font-weight: 800; }
.smp-d-lv .smp-d-ho { max-width: 260px; text-align: right; white-space: normal; word-break: keep-all; }   /* 층 · 호는 금액 밑 줄로 — 후보 호가 늘어도 금액 줄은 그대로(2026-12-05 사용자) */
.smp-d-area { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-top: 1px solid #eef1f6; }   /* 면적 머리 한 줄 + 아래 세 줄(12-03 사용자) */
.smp-d-ar { font-size: 16px; font-weight: 800; color: #111827; white-space: nowrap; }
.smp-d-ar small { font-size: 13px; font-weight: 400; color: #6b7280; }
.smp-d-ar em { font-style: normal; font-size: 13px; font-weight: 400; color: #6b7280; }
/* 칸 폭 고정 — 줄마다 폭이 달라 금액 끝자리가 어긋났다. 금액 칸은 월세 세 자리(보증금/120)까지 들어가는 폭, 오른쪽 맞춤(12-03 사용자) */
.smp-d-area > span { display: grid; grid-template-columns: 128px minmax(0, 1fr) auto; gap: 4px 6px; align-items: center; font-size: 12px; font-variant-numeric: tabular-nums; }   /* 칩 · 건수 · 금액(월세 세 자리 '1억 5,000만/100'까지 들어가는 폭, 끝자리 맞춤) · 날짜 층 호 — 칸 폭 고정이라 줄마다 안 흔들린다 */
.smp-d-area > span > b { text-align: right; white-space: nowrap; }
.smp-d-area > span > small { white-space: normal; word-break: keep-all; color: #6b7280; text-align: left; font-size: 12px; }   /* 날짜 · 층 · 호 — 후보 호가 길면 줄바꿈(상자를 뚫지 않게, 2026-12-05 사용자) */
.smp-d-area .smp-d-kc { justify-self: end; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }   /* 매매 · 전세 · 월세 칩 + 건수(없으면 '없음') — 오른쪽 끝 */
.smp-d-area .smp-d-cnt { font-style: normal; font-size: 12px; font-weight: 700; color: #111827; }
.smp-d-area .smp-d-cnt.smp-none { color: #9ca3af; font-weight: 400; }   /* 날짜 · 층 · 호 · 거래없음 — 건수 · 금액과 같은 12px(2026-12-05 사용자 '스트링 크기 통일') */   /* 날짜 · 층 · 호 — 끝('503호')을 줄마다 맞춤(12-04 사용자) */
.smp-d-area .smp-k { justify-self: start; }
.smp-d-area .smp-k { font-style: normal; font-size: 12px; font-weight: 700; padding: 0 4px; border-radius: 3px; }
.smp-d-area .smp-k.매매 { background: #2b6df31a; color: #2b6df3; } .smp-d-area .smp-k.전세 { background: #e8590c1a; color: #e8590c; } .smp-d-area .smp-k.월세 { background: #2f9e441a; color: #2f9e44; }
.smp-d-cnt { font-style: normal; font-size: 12px; font-weight: 800; color: #111827; text-align: right; }   /* 건수 — 칩과 따로, 검정 굵게(12-03 사용자) */
.smp-d-list { display: flex; flex-direction: column; font-size: 13px; font-variant-numeric: tabular-nums; }
.smp-dl-h, .smp-dl-r { display: grid; grid-template-columns: 58px 52px 96px 60px minmax(0, 1fr); column-gap: 10px; align-items: center; padding: 7px 4px; border-bottom: 1px solid #f1f3f7; }   /* 계약일 · 거래 · 금액 · 평단가 · 층 호 — 금액 · 평단가 왼쪽으로, 칸 간격 같게(12px), 층 호는 왼쪽 세로선 맞춤(2026-12-05 사용자) */
.smp-dl-h { font-size: 12px; color: #6b7280; }
.smp-dl-r .smp-r, .smp-dl-h .smp-r { text-align: right; }
.smp-dl-fh { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }   /* 층 · 호 한 줄(건물 이름은 제목에, 12-03 사용자 '두 줄 겹침') */
.smp-dl-mo { font-size: 12px; font-weight: 400; color: #6b7280; }
.smp-table { position: absolute; left: 12px; top: 12px; bottom: 12px; right: auto; width: max-content; max-width: calc(100% - 96px); z-index: 900; background: #fff; border: 1px solid #e3e8f0; border-radius: 12px; box-shadow: 0 10px 28px rgba(17, 24, 39, .22); display: flex; flex-direction: column; overflow: hidden; }
.smp-t-top { flex: none; display: flex; align-items: center; gap: 10px; height: 52px; padding: 0 12px; border-bottom: 1px solid #e3e8f0; }
.smp-t-top > b { font-size: 15px; font-weight: 800; }
.smp-ttabs { display: flex; align-self: stretch; }
.smp-ttabs button { position: relative; display: flex; align-items: center; gap: 4px; padding: 0 14px; border: 0; background: transparent; font-family: inherit; font-size: 15px; font-weight: 600; color: #6b7280; cursor: pointer; }
.smp-ttabs button em { font-style: normal; font-weight: 800; }
.smp-ttabs button.smp-on { color: #18213a; font-weight: 800; }
.smp-ttabs button.smp-on::after { content: ''; position: absolute; left: 8px; right: 8px; bottom: -1px; height: 2px; background: #18213a; }
.smp-ltbl tbody tr { cursor: pointer; }
.smp-ltbl tbody tr.smp-me td { background: #fff1f1; }
.smp-ltbl .smp-pin { position: relative; display: inline-flex; width: 18px; height: 23px; }
.smp-ltbl .smp-pin b { position: absolute; left: 0; right: 0; top: 3px; text-align: center; font-size: 11px; font-weight: 800; color: #fff; }
.smp-ltbl .smp-rk { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 50%; background: #2b4fd8; color: #fff; font-size: 11px; font-weight: 800; }
.smp-t-top .smp-ho { height: 28px; padding: 0 10px; border: 1px solid #d5dbe6; border-radius: 6px; background: #fff; font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
.smp-t-top .smp-ho.smp-on { border-color: #2b6df3; color: #2b6df3; background: #eef4ff; }
.smp-t-top .smp-note { font-size: 12px; color: #6b7280; }
.smp-t-x { margin-left: auto; height: 32px; padding: 0 12px; border: 1px solid #d5dbe6; border-radius: 8px; background: #fff; font-family: inherit; font-size: 14px; font-weight: 700; color: #4b5563; cursor: pointer; }
.smp-t-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; }
/* 표 판 — 화면 끝까지 늘이지 않고 표 내용 폭에 맞춘다, 칸 사이 여백도 줄임(2026-12-14 사용자 '가로 간격 최대한 줄여 · 가로폭 픽스') */
.smp-table table { width: auto; } .smp-table th, .smp-table td { padding-left: 7px !important; padding-right: 7px !important; } .smp-table .smp-t-top { min-width: 0; }
table { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
th { position: sticky; top: 0; z-index: 1; background: #f6f8fb; border-bottom: 1px solid #e3e8f0; padding: 6px 10px; font-size: 12px; font-weight: 700; color: #6b7280; white-space: nowrap; text-align: center; vertical-align: middle; }
th small, td small { display: block; font-size: 12px; font-weight: 400; color: #6b7280; }
td { padding: 6px 10px; border-bottom: 1px solid #f1f3f7; white-space: nowrap; text-align: center; vertical-align: middle; }
td b { font-size: 13px; font-weight: 800; }
th.smp-r, td.smp-r { text-align: right; }
th.smp-l, td.smp-l { text-align: left; }
td.smp-addr { white-space: normal; min-width: 180px; word-break: keep-all; }   /* 주소는 줄바꿈 — 표가 판 폭 안에 들어 바로가기 칸이 잘리지 않게 */
td.smp-est, td.smp-est small { color: #9ca3af; }
td small.smp-up, td.smp-up { color: #e03131; } td small.smp-dn, td.smp-dn { color: #2b6df3; }
tr.smp-off td:not(:first-child) { text-decoration: line-through; }
.smp-chip-red { margin-left: 6px; height: 18px; padding: 0 5px; border-radius: 4px; background: #fdecec; color: #e03131; font-size: 12px; font-style: normal; font-weight: 700; }
.smp-links { display: inline-flex; gap: 3px; }
.smp-ab { width: 22px; height: 22px; padding: 0; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; font-family: inherit; font-size: 12px; font-weight: 800; line-height: 1; cursor: pointer; }
.smp-ab.smp-n { color: #03a94d; } .smp-ab.smp-p { color: #2f5bea; }
.smp-dmc .smp-nv2 { margin-top: 0; }   /* 총 매물수 — 호가 칸과 같은 N 아이콘만(2026-12-06 사용자) */
.smp-stitle.smp-st2 + .smp-desc-b { margin-top: 4px; }   /* 제목 → 설명 상자 10px — 모든 단계 같은 자리(딸깍 없게) */
/* '비교 임장경로에 추가' — 손품조사 시세분석과 같은 둥근 단추(.smp 단추 초기화가 모서리 · 여백 · 그림자를 지웠다, 2026-12-05 사용자) */
.smp :deep(.add-btn) { border-radius: 8px; padding: 0 14px; box-shadow: 0 2px 8px rgba(17, 24, 39, .2); }
.smp :deep(.add-btn.done) { box-shadow: inset 0 0 0 1px #cfe9d8, 0 2px 8px rgba(17, 24, 39, .12); }
</style>
