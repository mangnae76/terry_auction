<script lang="ts">
// 단지 전체 실거래 메모 — 목록↔상세를 오갈 때마다 다시 거르지 않게 모듈에 둔다.
// <script setup> 안에 두면 컴포넌트가 새로 뜰 때마다 비워져서 매번 '조회중…'이 보였다.
import { aiErrorText, userMessage } from '../services/userMessage';
export type PlaceRow = {
  kind: '매매' | '직거래' | '전세' | '월세';
  contractDate: string;
  amount: string;      // 보여 줄 금액 글자
  /** 전월세 보증금 (원) — 보여 주는 글자에서 되짚으면 단위를 틀리기 쉬워 숫자로 따로 들고 있는다 */
  deposit?: number;
  areaM2: number;
  floor: string;
};
const PLACE_MEMO_MAX = 30;   // 물건을 많이 열어도 메모리가 늘지 않게 오래된 것부터 버린다
const samePlaceCache = new Map<string, PlaceRow[]>();
const rememberPlaceRows = (id: string, rows: PlaceRow[]) => {
  samePlaceCache.set(id, rows);
  while (samePlaceCache.size > PLACE_MEMO_MAX) {
    const oldest = samePlaceCache.keys().next().value;
    if (oldest === undefined) break;
    samePlaceCache.delete(oldest);
  }
};
</script>

<script setup lang="ts">
import { confirmedMarkOf } from '../services/confirmedPlan';
// 현장 체크리스트 항목 — 웹 매뉴얼 › 낙찰이후 › 체크리스트와 같이 쓴다
import {
  FIELD_CHECKLIST, FIELD_EXTERIOR_CHECKS, FIELD_INTERIOR_CHECKS, FIELD_MANAGE_CHECKS, FIELD_SAFETY_CHECKS, FIELD_COMFORT_CHECKS,
} from '../services/fieldChecklist';
import { bCode10Of, bundleFacts, getBuildingFacts, getBuildingTitle } from '../services/buildingFacts';
import type { BuildingTitle } from '../services/publicDataApi';
import { pickBuildYear } from '../services/buildYearRule';
import { kaptFactsOf, kaptParkPerHome, type KaptFacts } from '../services/kaptApi';
import { loadBuildingFacts } from '../services/buildingGroup';
import { complexNameOf, totalParkingOf } from '../services/aptComplex';
import { getComplexAreas, supplyRowsOf, areaUnitsOf, sameExclusiveCountOf, type ComplexAreas } from '../services/complexAreas';
import { COMPLEX_BURDEN_LINE, DEMAND_PLAIN, dec1, demandFitText, demandGradeOf, demandOpinionOf, demandPassText, demandTip, type DemandMetric } from '../services/demandGrade';
import { openNaverComplexListing, openNaverDongListing, openNaverListing, openNaverSpot, openPlanetSpot } from '../services/naverListing';
import { computed, inject, markRaw, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, shallowRef, watch, type Ref } from 'vue';
import { cancelRightsAiJob, endRightsAiJob, rightsAiJobs, runningRightsAi, startRightsAiJob } from '../services/rightsAiJobs';
import { useRoute, useRouter } from 'vue-router';
import AppMobileBottomNav from '../components/AppMobileBottomNav.vue';
import AppToast from '../components/AppToast.vue';
import PhotoGrid from '../components/PhotoGrid.vue';
import AppConfirm from '../components/AppConfirm.vue';
import { balanceDueError, balanceDueOf, stageBeforeSaleError, wonDateError, wonDateWarning, balanceDueNotice, ymdOf } from '../utils/auctionDates';
import AgencyTable from '../components/AgencyTable.vue';
import AgencyBookModal from '../components/AgencyBookModal.vue';
import PhotoCountMark from '../components/PhotoCountMark.vue';
import { FAV_REMOVE_ASK, favHasWork } from '../services/favRemove';
import { skipsToday, type ConfirmBox } from '../services/confirmBox';
import FormattedNumberInput from '../components/FormattedNumberInput.vue';
import UnitText from '../components/UnitText.vue';
import InfoTip from '../components/InfoTip.vue';
import type { TipRow } from '../services/tipRows';
import DateWheelPicker from '../components/DateWheelPicker.vue';
import { useAuctionStore } from '../stores/auctionStore';
import {
  bidBaseValueOf, bidRoundsOf, depositAmountOf, headMetaLineOf,
  roundToneOf, saleKindOf, summaryApprovalAgeOf, summaryAreaText, summaryFloorPairOf, summarySeedOf, trunc2, withTitleHeader,
  currentMinBidOf, exclusiveAreaText, roundLabel,
} from '../services/detailSummary';
import { AUCTION_STATUS_LABELS, AUCTION_STATUS_ORDER, type AgencyRow, type AuctionDetail, type AuctionStatus, type BidCostAnalysis, type DemandFilter, type DemandSnap, type DemandSnapRow, type MarketPicks, type MarketSurveyRow } from '../types/auction';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { Clipboard } from '@capacitor/clipboard';
import chevronDownIcon from '../assets/icones/chevron-down (1).png';
import alertIcon from '../assets/icones/triangle-alert.png';
import fileTextIcon from '../assets/icones/file-text.png';
import { resolveRegionFromAddress } from '../services/regionResolver';
import { fetchDongTradeDetails, fetchRealTradeAverage, PLACE_HISTORY_YEARS, tradeWindowOf, type RealTradeMatchRow } from '../services/publicDataApi';
import { analyzeAddress, loadDistrictHistory, type CaseTradeRow } from '../services/caseTradeAnalysis';
import { dongUnitEntry } from '../services/dongUnits';
import { cached, cachedEntryOrStale, loadOrFail, cacheKey, CACHE_TTL, type FetchState } from '../services/marketCache';
// 셈은 화면 밖에 따로 둔다 — 표로 매번 확인할 수 있게 (profitMath.test.ts · registryAnalysis.test.ts)
import { taxRateOf, taxDeductOf, incomeTaxOf, localTaxOf, afterTaxProfitOf, ACQ_TAX_DEFAULT_RATE } from '../services/profitMath';
import { baseDateOf, isTakenOver, normalizeYmd } from '../services/registryAnalysis';
import { VWORLD_KEY_EXPIRES, PRICE_YEAR } from '../services/vworldApi';
import { simCond, type SonPriceOut } from '../services/priceAnalysis';
import { lookupAddress, priceUnitText } from '../services/addressLookup';
import { updateStamp } from '../services/updateStamp';
import { addressParts, buildingNameOf, dropKnownFloor, hasBuildingName, isUnitToken, letterDongName } from '../utils/addressName';
import { caseDash, caseLabelOf } from '../utils/caseLabel';
import { stageDates, bidStageOf, stageLabelOf } from '../utils/stageLabel';
import { useAuthStore } from '../stores/authStore';
import { isAdminEmail } from '../services/accessControl';
import { deleteSitePdf, deleteSitePhoto, isPdfEntry, isPdfFile, isPhotoId, loadSitePdf, loadSitePhoto, pdfNameOf, saveSitePdf, saveSitePhoto } from '../services/sitePhotoRepository';
import { getGeminiKey, isGeminiOn, loadGeminiPrefs } from '../services/geminiPdf';
import { askRightsAnalysis, type RightsAi, type RightsDocPart } from '../services/geminiRights';
import { buildRightsFacts } from '../services/rightsFacts';
import { collectRightsParts } from '../services/rightsDocParts';
import RightsPanel from '../components/RightsPanel.vue';
import SonpumPricePage from './SonpumPricePage.vue';
import type { CasePropertyType } from '../services/caseTradeAnalysis';
import { fetchNearbyEnvironment, type NearbyEnvironment, type NearbyPlace } from '../services/kakaoNearby';
import { dongShapeOf, dongsOfSgg, parcelShapeOf, type SggDong } from '../services/zoning';
import SearchFilterBar, { type SearchFilter } from '../components/SearchFilterBar.vue';
import { useFilterDraft } from '../composables/useFilterDraft';
import { bestPlaceOf, complexesOf, complexNearbyOf, complexPointOf, metersBetween, LOCATION_SOURCES, nearestPlaceOf, PLACE_ICON, placeRatio, placeRatioLabel, rankFromMeters, tradeCountOf, tradeRatio, walkMinOf, WALK_DETOUR, WALK_M_PER_MIN, type CompareComplex, type ComplexNearby } from '../services/complexCompare';
import KakaoMapTools from '../components/KakaoMapTools.vue';
import { areaUnit, aptAreaText, toggleAreaUnit } from '../services/areaUnit';
import { createMapView, type CardItem, type CardLayer, type DotHandle, type MapView } from '../services/mapView';
import { REGION_GROUPS } from '../services/regionCodes';
import { auctionsOfDong } from '../services/auctionNear';
import { createRegionZoomLayer, regionCtxOf } from '../services/regionZoomLayer';
import { DONG_LEVEL } from '../services/regionZoom';
import { bldCardHtml, bldComboHtml, bldPopHtml, dongCardHtml, ME_PIN_HTML, pickSide, PIN_UP, TRADE_DOT, type SideDir, unitPerPy, type PopFacts, tmVal, tmYear, lastDealYear } from '../services/tradeMarks';
import TmBoxOpts from '../components/TmBoxOpts.vue';
import { geocodeAddress } from '../services/routeOptimizer';
import { buildCashOutPlan } from '../services/cashOutPlan';
import { buildingAgeOf, buildingAgeText } from '../utils/buildingAge';

const props = defineProps<{
  mode?: 'create' | 'view' | 'edit';
  id?: string;
}>();

const router = useRouter();
/** 웹 물건상세에 띄웠는가 — 웹(shared.entry.js)이 넣어 준다. 앱에서는 늘 false */
const webEmbed = inject<boolean>('webEmbed', false);
/** 웹 시장분석 › 손품분석이 띄웠는가 — 손품조사에서 본건사진 · 2. 입지/개별성만 남기고, 그 사이에 지역분석 수요분석(slot 'son-demand')을 넣는다 */
const sonpumMode = inject<boolean>('sonpumMode', false);
/** 앱 손품+현장 › 시세조사 — 웹 손품조사 › 시세분석(SonpumPricePage)을 그대로 띄우고, 그 아래 참고 호가매물 둘(2026-11-09 시안 price-mock).
 *  예전 1. 실거래가 조사(경매지번 실거래가 · 실거래가 조건분석) · 3. 동일지번 매각물건은 앱에서 뺐다 */
const appPrice = !webEmbed && !sonpumMode;
/** 앱 손품조사 탭이 띄운 웹 손품조사인가 — 웹과 같게 그리고 지도만 뺀다(2026-11-12 사용자 '앱에서는 지도 기능만 없이') */
const sonApp = inject<boolean>('sonApp', false);
/** 시세분석 종류 — 손품분석(SonpumAnalysisPage)과 같은 가름 */
const priceKind = computed<CasePropertyType>(() => {
  const t = auction.value?.propertyType ?? '';
  return /아파트/.test(t) ? 'apt' : /오피스텔/.test(t) ? 'officetel' : 'villa';
});
/** 손품분석의 지금 탭 — 손품결론 탭을 처음 열 때만 결론에 드는 값(1년 거래량 · 세대수)을 받는다 */
const sonpumTab = inject<Ref<string> | null>('sonpumTab', null);
/** 시세분석 ④ 호가분석 자리가 있으면 네이버 매물조사(매물호가)를 그리로 옮긴다 */
const sonAskReady = inject<Ref<boolean> | null>('sonAskReady', null);
const route = useRoute();
const store = useAuctionStore();
const authStore = useAuthStore();
/** 물건카드 — 보관 · 숨김이 아닌 내 물건 전부(웹 salePicks 와 같다). 웹 목록과 같은 글: 사건번호 · 법원 · 감정가 / 매각기일 · 주소 · 건물 이름 */
const cardOpen = ref(false);
const cardWon = (n: number) => { if (!(n > 0)) return '-'; const man = Math.round(n / 1e4); const eok = Math.floor(man / 1e4); const rest = man % 1e4; return eok ? `${eok}억${rest ? ` ${rest.toLocaleString('ko-KR')}만` : ''}` : `${rest.toLocaleString('ko-KR')}만`; };
const cardPicks = computed(() => store.auctions.filter((a) => !a.archived && !a.hidden).map((a) => {
  const parts = addressParts(a.address || '', { ...summarySeedOf(a), ...Object.fromEntries(Object.entries(a.basicSummary || {}).filter(([, v]) => v)) }['sum.buildingName']);
  return { id: a.id, caseNo: caseLabelOf(a), court: a.courtName || '', apr: cardWon(bidBaseValueOf(a)), date: a.eventDate ? a.eventDate.replace(/-/g, '.').slice(2) : '–', addr: parts.before.trim(), bld: parts.name };
}));
/** 다른 물건으로 — 보던 탭을 그대로(주소의 tab 을 같이 넘긴다) */
const pickCard = (id: string) => {
  cardOpen.value = false;
  if (!id || id === auction.value?.id) return;
  void router.replace({ path: `/auctions/${id}`, query: { ...route.query, tab: activeTab.value } });
};
/** 수익분석 고정 머리 높이 — 웹은 그 바로 아래에 내비게이터(.bida-sum)를 같이 붙인다(--profit-head-h, 2026-11-13 사용자) */
const profitStickyEl = ref<HTMLElement | null>(null);
let profitHeadRO: ResizeObserver | null = null;
watch(profitStickyEl, (el) => {
  profitHeadRO?.disconnect(); profitHeadRO = null;
  if (!el || typeof ResizeObserver === 'undefined') return;
  profitHeadRO = new ResizeObserver(() => { el.parentElement?.style.setProperty('--profit-head-h', `${el.offsetHeight}px`); });
  profitHeadRO.observe(el);
});
onBeforeUnmount(() => profitHeadRO?.disconnect());
/** 운영자 — 앱 손품조사 매각분석 카드는 운영자만(웹 agIsAdmin 과 같은 명단) */
const isOperator = computed(() => isAdminEmail(authStore.email));
/** 앱 손품조사 하위 탭 — 매매수요 · 시세분석 · 매각분석(운영자만). 고른 탭은 이 기기에 남긴다(권리분석 탭과 같은 방식) */
type SonSub = 'demand' | 'price' | 'sale';
const SON_SUB_KEY = 'ta.app.sonTab';
const sonSubSaved = ref<SonSub>((() => { try { const v = localStorage.getItem(SON_SUB_KEY); return v === 'price' || v === 'sale' ? v : 'demand'; } catch { return 'demand'; } })());
const sonSub = computed<SonSub>({
  get: () => (sonSubSaved.value === 'sale' ? 'demand' : sonSubSaved.value),   // 매각분석은 앱에서 뺐다(2026-12-13 사용자) — 예전에 고른 기기도 매매수요로
  set: (v) => { sonSubSaved.value = v; try { localStorage.setItem(SON_SUB_KEY, v); } catch { /* 그만 */ } },
});
const sonSubTabs = computed(() => ([['demand', '매매수요'], ['price', '실거래분석']] as Array<[SonSub, string]>));   // 매각분석 탭은 앱에서 뺐다(2026-12-13 사용자 '매각 분석 삭제. 앱에')

type TabKey = 'basic' | 'rights' | 'profit' | 'verify' | 'survey' | 'field';
const TAB_KEYS: TabKey[] = ['basic', 'rights', 'profit', 'verify', 'survey', 'field'];
// 다른 화면에서 ?tab=survey 로 들어오면 그 탭을 바로 연다
const initialTab = (): TabKey => {
  const asked = String(route.query.tab ?? '');
  const wanted = asked === 'field' && webEmbed ? 'survey' : asked;   // 앱은 임장조사가 따로 탭(field)   // 임장경로 '임장조사 열기' — 앱은 손품+현장 탭에 현장 카드가 있다
  if (sonpumMode) return 'survey';
  // 앱은 가격정보 탭을 뺐다(2026-11-09) — 예전 ?tab=verify 로 와도 물건정보로
  if (!webEmbed && wanted === 'verify') return 'basic';
  return (TAB_KEYS as string[]).includes(wanted) ? (wanted as TabKey) : 'basic';
};
const activeTab = ref<TabKey>(initialTab());
/** 임장을 다녀왔는지 — 임장완료 · 입찰 · 낙찰이면 수익분석이 임장 결과를 반영한 것으로 본다 */
const fieldDone = computed(() => ['임장완료', '입찰', '낙찰'].includes(String(auction.value?.status ?? '')));
// 보던 탭을 주소에 적어 둔다 — 다른 화면에 갔다 '뒤로' 와도 그 자리로 돌아온다
watch(activeTab, (tab) => {
  if (sonpumMode || String(route.query.tab ?? '') === tab) return;
  void router.replace({ query: { ...route.query, tab } });
});
const ALL_TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'basic', label: '물건정보' },
  { key: 'rights', label: '권리분석' },
  { key: 'survey', label: '손품조사' },   // 앱 — '손품+현장' 에서 이름을 바꿨다(현장조사는 임장조사 탭으로, 2026-11-09)
  { key: 'verify', label: '가격정보' },
  { key: 'profit', label: '수익분석' },   // 이름은 수익분석으로 통일(2026-11-03) — '입찰가산정'은 쓰지 않는다
  { key: 'field', label: '임장조사' },   // 앱만 — 손품+현장에 있던 현장조사를 옮겼다(2026-11-09)
];
/** 앱은 가격정보 탭을 통째로 뺐다(2026-11-09). 웹은 그대로 */
const TABS = ALL_TABS.filter((t) => (webEmbed ? t.key !== 'field' : t.key !== 'verify'));
// 최근 작성 — 지금 고치는 화면 이름(마이페이지 내정보 「최근 작성」에 남는다)
watch(activeTab, (t) => { store.setEditWhere(sonpumMode ? '손품조사' : `물건상세 › ${TABS.find((x) => x.key === t)?.label ?? ''}`); }, { immediate: true });
onBeforeUnmount(() => store.setEditWhere(''));

const auction = computed<AuctionDetail | null>(() => {
  if (!props.id) return null;
  return store.auctions.find((item) => item.id === props.id) ?? null;
});

const formatMoney = (n: number | undefined | null) => {
  if (!n || !Number.isFinite(n)) return '-';
  return Math.round(n).toLocaleString('ko-KR');
};
const formatPct = (n: number | undefined | null) => {
  if (n === undefined || n === null || !Number.isFinite(n)) return '-';
  return `${n.toFixed(2)}%`;
};

// 물건종류 배지 — PDF 표기가 '다세대(빌라)', '도시형생활주택' 처럼 제각각이라 패턴으로 줄인다.
// 도시형생활주택이 '(다세대)'를 달고 오는 경우가 있어 먼저 검사한다.
const PROP_TYPE_RULES: Array<[RegExp, string]> = [
  [/아파트/, '아파트'],
  [/도시형|도생/, '도생'],
  [/다세대/, '다세대'],
  [/연립/, '연립'],
  [/오피스텔/, '오피스텔'],
  [/근린|상가|점포/, '상가'],
  [/단독/, '단독'],
];
const propTypeLabel = computed(() => {
  const t = auction.value?.propertyType || '다세대';
  return PROP_TYPE_RULES.find(([re]) => re.test(t))?.[1] ?? t;
});
const isApartment = computed(() => /아파트/.test(auction.value?.propertyType ?? ''));
const caseLabel = computed(() => auction.value?.caseNumber || '');
const saleKind = computed(() => saleKindOf(auction.value));
// 상단바 단계 드롭다운 — 관심/임장/입찰/낙찰/탈락. 목록으로 돌아가지 않고 여기서 바꾼다.
// 쓰레기통 아이콘 — 번들 PNG가 흰색 단색이라 보이지 않아 데이터 URI SVG를 직접 쓴다
/** 보관함 — 선정물건 카드와 같은 상자 그림을 쓴다 */
const stageOpen = ref(false);
/** 단계 목록 — 앞의 넷은 단계(status), 뒤의 여섯은 입찰 뒤의 상태(bidStatus)다.
 *  단계 칸을 늘리지 않고 예전부터 있던 bidStatus 한 칸을 그대로 쓴다. */
const STAGE_BID_RUNNING = 'bid:진행';
/** 입찰 뒤의 상태 — 단계 메뉴에서 입찰산정 아래로 이어 붙는다.
 *  속으로는 세 켜(層)다: 입찰장에서의 일(진행) → 그날의 결과(낙찰·유찰·취소) → 끝(매도).
 *  같은 켜끼리 묶어 두면 '어디까지 왔나'가 한눈에 읽힌다. */
const BID_STAGES: Array<{ value: string; label: string; tier: 1 | 2 | 3 }> = [
  // '입찰대기'는 두지 않는다 — 입찰산정에서 더 나아가지 않은 것이 곧 대기다 (한 줄 흐름)
  { value: '진행', label: '입찰진행', tier: 1 },
  { value: '낙찰', label: '낙찰', tier: 2 },
  { value: '유찰', label: '유찰', tier: 2 },
  { value: '취소', label: '경매취소', tier: 2 },
  { value: '매도', label: '매도', tier: 3 },
];
const stageOptions = computed(() => [
  ...AUCTION_STATUS_ORDER.map((st) => ({ key: st as string, label: AUCTION_STATUS_LABELS[st], tier: 0 })),
  ...BID_STAGES.map((b) => ({ key: `bid:${b.value}`, label: b.label, tier: b.tier })),
]);
/** 켜가 바뀌는 자리에 가는 선을 하나 긋는다 */
const stageBreakBefore = (i: number) => (
  i > 0 && stageOptions.value[i].tier !== stageOptions.value[i - 1].tier
);
/** 지금 켜져 있는 입찰 뒤 상태 — 단계가 '입찰'일 때만 뜻이 있다 */
const bidStage = computed(() => {
  if (auction.value?.status !== '입찰') return '';
  const raw = (auction.value?.bidStatus ?? '').replace(/^입찰/, '');
  // 옛 자료에 남은 '대기'는 자리로 치지 않는다 — 입찰산정과 같은 뜻이다
  return BID_STAGES.some((b) => b.value === raw) ? raw : '';
});
const stageLabel = computed(() => {
  // 입찰 뒤의 상태가 적혀 있으면 그 이름을 쓴다 ('낙찰' · '매도' · '유찰' …)
  const bid = bidStage.value;
  if (bid) return BID_STAGES.find((b) => b.value === bid)?.label ?? bid;
  const st = auction.value?.status;
  return st ? AUCTION_STATUS_LABELS[st] ?? String(st) : '단계';
});
const stageIsOn = (key: string) => {
  const bid = bidStage.value;
  if (key.startsWith('bid:')) return bid !== '' && key === `bid:${bid}`;
  return bid === '' && auction.value?.status === key;
};
const pickStage = async (key: string) => {
  stageOpen.value = false;
  const target = auction.value;
  if (!target) return;
  if (key.startsWith('bid:')) {
    const value = key.slice(4);
    // 입찰 기일 전엔 낙찰 · 유찰 · 취소 · 매도를 고를 수 없다(utils/auctionDates)
    const early = stageBeforeSaleError(target, value);
    if (early) { confirmBox.value = { title: '선택할 수 없습니다', desc: early, okLabel: '확인', skipKey: '', tone: 'calm', alertOnly: true, icon: 'warn', run: () => {} }; return; }
    const label = BID_STAGES.find((b) => b.value === value)?.label ?? value;
    // 낙찰일·매도일은 단계를 따라간다 — 앞으로 가면 적고, 뒤로 물러서면 지운다.
    // 규칙은 utils/stageLabel 한곳에 있다 (선정물건 카드도 같은 것을 쓴다)
    const dates = stageDates(target, value);
    const from = stageLabelOf(target);
    target.status = '입찰';
    target.bidStatus = value;
    target.wonDate = dates.wonDate;
    target.sellDate = dates.sellDate;
    await store.saveAuction(target, { where: '단계', note: `${from} → ${stageLabelOf(target)}` });
    flashToast(`단계를 '${label}'으로 바꿨습니다.${dates.note ? ` · ${dates.note}` : ''}`, 'success');
    return;
  }
  const st = key as AuctionStatus;
  if (target.status === st && !target.bidStatus) return;
  // 입찰 뒤의 상태(진행·낙찰·매도…)가 켜져 있는데 '입찰산정'을 고르면 그 표시를 내린다.
  // setStatus 는 '입찰' 안에서는 입찰상태를 건드리지 않아 그대로 머물기 때문이다.
  if (st === '입찰' && bidStage.value) {
    const dates = stageDates(target, '');
    const from = stageLabelOf(target);
    target.status = '입찰';
    target.bidStatus = '';
    target.wonDate = dates.wonDate;
    target.sellDate = dates.sellDate;
    await store.saveAuction(target, { where: '단계', note: `${from} → ${stageLabelOf(target)}` });
    flashToast(`단계를 '입찰산정'으로 바꿨습니다.${dates.note ? ` · ${dates.note}` : ''}`, 'success');
    return;
  }
  // 입찰 단계를 벗어나면 낙찰일·매도일도 함께 내린다.
  // 화면이 들고 있는 그 물건을 고쳐 저장한 뒤 단계를 바꾼다 — 사본을 저장하면
  // 화면 쪽에 남은 옛 날짜가 뒤늦게 되살아난다
  const from = stageLabelOf(target);
  target.wonDate = '';
  target.sellDate = '';
  target.status = st;
  target.bidStatus = '';
  await store.saveAuction(target, { where: '단계', note: `${from} → ${stageLabelOf(target)}` });
  // 관심·임장 표시 같은 딸림 규칙은 스토어가 맡는다 (화면 사본과 값이 같아 덮어쓰지 않는다)
  await store.setStatus(target.id, st);
  flashToast(`단계를 '${AUCTION_STATUS_LABELS[st]}'으로 바꿨습니다.`, 'success');
};

// 확인창은 앱 전체가 같은 것을 쓴다 (AppConfirm)
const confirmBox = ref<ConfirmBox | null>(null);
const askConfirm = (box: ConfirmBox) => {
  if (skipsToday(box.skipKey)) { void box.run(); return; }
  confirmBox.value = box;
};
/** 관심물건에서 빼기 — 빨간 하트(관심물건 카드와 같은 규칙, services/favRemove). 보관함 · 휴지통 단추는 뺐다(2026-12-20 사용자) */
const unfavThis = () => {
  const target = auction.value;
  if (!target) return;
  const out = async () => {
    const ok = await store.purgeAuctions([target.id]).then((r) => r.failed.length === 0, () => false);
    if (ok) router.replace('/auctions/watchlist');
    else flashToast('빼지 못했습니다. 잠시 뒤 다시 해 주세요.', 'error');
  };
  if (favHasWork(target)) askConfirm({ ...FAV_REMOVE_ASK, run: out });
  else void out();
};

const jibunAddress = computed(() => auction.value?.address || '');
const fullAddress = computed(() => auction.value?.address || auction.value?.roadAddress || '');
/** 동 + 번지 + 건물명 — '검암동 493-4 정성드림빌'.
 *  시·도와 구는 뗀다. 지금 보고 있는 물건의 바로 그 번지이니 거기까지 다시
 *  적을 까닭이 없고, 줄만 길어져 제목이 두 줄로 내려갔다.
 *  건물명까지 남기는 것은 같은 번지에 동이 여럿일 때 가려내기 위해서다. */
const lotWithBuildingAddress = computed(() => {
  const parts = jibunAddress.value.split(/\s+/).filter(Boolean);
  let last = -1;
  parts.forEach((t, i) => { if (/^\d+(-\d+)?$/.test(t)) last = i; });
  if (last < 0) return jibunAddress.value;
  // 번지 바로 앞의 '○○동'부터 — 그 앞(시·구)은 버린다
  let head = last;
  while (head > 0 && !/[동리가]$/.test(parts[head - 1])) head -= 1;
  const out = parts.slice(Math.max(0, head - 1), last + 1);
  for (let i = last + 1; i < parts.length; i += 1) {
    if (isUnitToken(parts[i])) break;
    out.push(parts[i]);
  }
  return out.join(' ');
});
/** 저가매물 주소에 자동으로 붙일 건물 이름 — '뉴월드빌4차'.
 *  매물호가는 네이버에서 찾는 '같은 빌라의 다른 집'이라, 이름만 같고
 *  동·층·호는 줄마다 다르다. 그래서 이름까지만 붙이고 동부터는 손으로 적는다.
 *  주소에 이름이 없는 빌라는 정보요약에 적어 둔 건물명을 쓴다. */
const subjectBuildingLabel = computed(() => {
  const parts = jibunAddress.value.split(/\s+/).filter(Boolean);
  let last = -1;
  parts.forEach((t, i) => { if (/^\d+(-\d+)?$/.test(t)) last = i; });
  const out: string[] = [];
  for (let i = last + 1; last >= 0 && i < parts.length; i += 1) {
    const t = parts[i];
    // '101동'은 건물이 아니라 그 안의 한 동이다 — 매물마다 다르니 붙이지 않는다
    if (/^제?\d+동$/.test(t) || isUnitToken(t)) break;
    out.push(t);
  }
  return out.join(' ') || String(auction.value?.basicSummary?.['sum.buildingName'] ?? '').trim();
});
/** 이 빌라에 '동'이 있는가 — 손으로 적을 안내문구에 '동'을 넣을지 가른다 */
const subjectHasDong = computed(() => /(^|\s)제?\d+동(\s|$)/.test(jibunAddress.value));
/** 상단 고정줄에 보여 줄 주소 — 주소에 건물명이 없는 물건은 정보요약에 적어 둔
 *  건물명을 지번 바로 뒤에 끼워 넣는다. 적어 두지 않았으면 주소 그대로다.
 *  (저장된 주소 자체는 건드리지 않는다 — 지역·실거래 조회가 그 값을 쓴다) */
const addrHasBuildingName = computed(() => hasBuildingName(jibunAddress.value));
/** 상단 고정줄에 보여 줄 주소 — 정보요약에 적어 둔 건물명을 지번 뒤에 끼운다 */
/** 상단 카드 주소 — '3층302호' 처럼 층과 호가 붙어 오면 층은 뗀다.
 *  층은 바로 아래 정보요약에 따로 있고, 여기서는 호수 끝이 잘리는 쪽이 더 아깝다. */
const dropFloorInUnit = (addr: string) => dropKnownFloor(addr);   // 호수로 아는 층만 뗀다(앱 · 웹 같은 규칙, 2026-12-14)
/** 상단 주소를 토막내 색을 입힌다 — 건물명과 호수가 파랗다 (규칙은 addressName 에) */
const headAddressParts = computed(() => addressParts(
  jibunAddress.value,
  auction.value?.basicSummary?.['sum.buildingName'],
  dropFloorInUnit,
));
// 건물명·동호수를 떼고 번지까지만 남긴 주소 (동일지번 검색 안내문구용)
const lotOnlyAddress = computed(() => {
  const parts = jibunAddress.value.split(/\s+/).filter(Boolean);
  let last = -1;
  parts.forEach((t, i) => { if (/^\d+(-\d+)?$/.test(t)) last = i; });
  return last >= 0 ? parts.slice(0, last + 1).join(' ') : jibunAddress.value;
});

// 회차 비율의 기준값 = 감정가. 1차 최저매각가격은 감정가와 같으므로,
// 감정가가 비어 있는 예전 임포트 데이터도 기일내역 1차 금액으로 비율을 낼 수 있다.
const bidBaseValue = computed(() => bidBaseValueOf(auction.value));

// PDF에 적힌 보증금이 있으면 그대로, 없으면 이번 회차 최저가의 10%
const depositAmount = computed(() => depositAmountOf(auction.value));

const formatRegistryDesc = (desc: string) => {
  if (!desc) return '';
  return desc
    .replace(/\s+(거래가액:)/g, '\n$1')
    .replace(/\s+(범위:)/g, '\n$1')
    .replace(/\s+(전입:)/g, '\n$1')
    .replace(/\s+(확정:)/g, '\n$1')
    .replace(/\s+(말소기준등기)/g, '\n$1')
    .replace(/\s+(\d{4}카[임단]\d+)/g, '\n$1')
    .replace(/\s+(\d{4}타경\d+)/g, ' / $1')
    .trim();
};
/** 설명글을 '말소기준등기' 앞뒤로 쪼갠다 — 그 네 글자만 빨갛게 칠하려는 것이다.
 *  글 전체를 한 덩어리로 뿌리면 글자 하나만 골라 칠할 방법이 없다. */
const REGISTRY_BASE_NOTE = '말소기준등기';
const splitRegistryDesc = (desc: string) => desc
  .split(REGISTRY_BASE_NOTE)
  .flatMap((part, i) => (i === 0
    ? [{ text: part, base: false }]
    : [{ text: REGISTRY_BASE_NOTE, base: true }, { text: part, base: false }]))
  .filter((pt) => pt.text !== '');
const registryRows = computed(() => {
  // 말소기준보다 앞선 권리는 낙찰자가 떠안는다. PDF 가 '소멸'로 적어 주지 않은
  // 줄은 빈 칸으로 남아 — 가장 위험한 '인수'가 보이지 않았다. 여기서 적어 준다.
  // 판단 규칙은 services/registryAnalysis 에 있다.
  const base = tenantBaseDate.value;
  return (auction.value?.registryRows ?? []).map((r) => {
    const desc = formatRegistryDesc(r.desc);
    return { ...r, desc, descParts: splitRegistryDesc(desc), taken: isTakenOver(r, base) };
  });
});
const stripWarnMarkers = (text: string) =>
  text.replace(/^[\s*▶⚠!！·•]+/gm, '').trim();
/** 채권금액 칸 — '청구금액 160,855,725' 처럼 이름이 붙어 오면 이름은 위 왼쪽, 숫자는 아래 오른쪽 (PDF 꼴) */
const regAmountParts = (raw?: string) => {
  const text = (raw || '').trim();
  const hit = text.match(/^(.*?)\s*([\d,]+원?)$/);
  if (!hit) return { label: '', num: text };
  return { label: hit[1].replace(/[:：]\s*$/, '').trim(), num: hit[2] };
};
const registryWarning = computed(() => stripWarnMarkers(auction.value?.registryWarnings || ''));
const tenantOtherNotes = computed(() => stripWarnMarkers(auction.value?.tenantOtherNotes || ''));
const tenantNotesOpen = ref(false);
const registryClaimAmount = computed(() => auction.value?.rights?.totalClaimAmount ?? 0);


// 말소기준이 PDF에서 안 읽혔으면 등기 목록에서 직접 구한다 (규칙은 registryAnalysis)
const baseDateFromRegistry = computed(() => baseDateOf(auction.value?.registryRows ?? []));
// PDF에 날짜가 없으면 '-' 대신 '미상' — 임차인 칸의 다른 빈값과 같은 말을 쓴다
const tenantBaseDate = computed(
  () => normalizeYmd(auction.value?.cancellationBaseDate) || baseDateFromRegistry.value || '미상',
);
const tenantDistDate = computed(() => auction.value?.distributionRequestDate || '미상');
const tenantSmallDate = computed(() => auction.value?.smallAmountBaseDate || '미상');

// 이미지 붙여넣기 업로드 중 표시 (본건사진 카드 공용)
const floorPlanUploading = ref(false);
const floorPlanErrMsg = ref('');
const exteriorInput = ref('');
const exteriorErrMsg = ref('');
// 로드 실패한 URL만 표시해 준다 (링크 하나가 깨져도 나머지는 그대로 보이게)
const brokenImages = ref<Record<string, boolean>>({});

// 예전에는 평면도가 단일 필드(floorPlanUrl)였다. 기존 데이터를 목록 앞에 붙여 그대로 보여준다.
const floorPlanList = computed<string[]>(() => {
  const legacy = auction.value?.floorPlanUrl ? [auction.value.floorPlanUrl] : [];
  // 최신이 위로 오므로 가장 오래된 레거시 값은 맨 뒤에 둔다
  return [...(auction.value?.floorPlanUrls ?? []), ...legacy];
});
const exteriorList = computed<string[]>(() => auction.value?.exteriorUrls ?? []);

// 본건사진 = 전경 + 평면도를 한 목록으로. 입력칸은 하나이고 새 사진은 전경 목록에 쌓인다.
// 평면도로 따로 등록해 둔 기존 사진도 같이 보여줘야 해서 두 목록을 이어 붙인다.
type PropertyPhoto = { url: string; kind: 'exterior' | 'floorPlan' };
const propertyPhotos = computed<PropertyPhoto[]>(() => [
  ...exteriorList.value.map((url) => ({ url, kind: 'exterior' as const })),
  ...floorPlanList.value.map((url) => ({ url, kind: 'floorPlan' as const })),
]);
/* 법원 사진(우리 스토리지) — 건물 사진 한 장 + 도면, 본건사진 칸 뒤에 읽기 전용으로(2026-12-19 사용자 '그 사진 공간에 넣어').
   웹 검색 등록 때 이미 법원 사진을 옮겨 둔 물건(courtPics)은 겹치지 않게 뺀다. 지우기 단추 없음 */
const courtShots = ref<string[]>([]);
const courtPlans = ref<string[]>([]);   // 그중 도면 — 크게 볼 때 방위표(2026-12-20)
watch(() => [auction.value?.id, auction.value?.courtName, auction.value?.caseNumber] as const, async ([id]) => {
  courtShots.value = []; courtPlans.value = [];
  const a = auction.value; if (webEmbed || !id || !a || (a.courtPics && (a.floorPlanUrls?.length || a.floorPlanUrl))) return;   /* 앱만(웹 안에 띄운 화면은 웹이 법원 사진을 따로 보여 준다) */
  try {
    const { courtKeptShotsFor } = await import('../services/courtDetail');
    const r = await courtKeptShotsFor(a.courtName, a.caseNumber, a.propertyNumber, a.propertyType || '');
    const planIn = !!a.courtPlanAsk && !!(a.floorPlanUrls?.length);   /* 도면을 이미 평면도 칸에 넣어 둔 물건 — 겹쳐 보이지 않게(2027-01-02) */
    const plan = planIn ? [] : r.plan;
    if (auction.value?.id === id) { courtShots.value = [...(a.courtPics ? [] : r.whole.slice(0, 1)), ...plan]; courtPlans.value = plan; }   // 옮겨 둔 물건은 도면만 — 그때 도면이 없던 것(2026-12-20)
  } catch { /* 없으면 빈 칸 그대로 */ }
}, { immediate: true });
const photoGridItems = computed(() => [...propertyPhotos.value.map((p) => p.url), ...courtShots.value]);
const removePropertyPhoto = async (photo: PropertyPhoto) => {
  if (photo.kind === 'exterior') {
    await removeExteriorAt(exteriorList.value.indexOf(photo.url));
  } else {
    await removeFloorPlanAt(floorPlanList.value.indexOf(photo.url));
  }
};

// 단일 필드에 남아 있던 값을 목록으로 옮긴다 (한 번만 일어남)
const migrateLegacyFloorPlan = (a: AuctionDetail) => {
  if (!a.floorPlanUrl) return;
  a.floorPlanUrls = [...(a.floorPlanUrls ?? []), a.floorPlanUrl];
  a.floorPlanUrl = '';
};

const removeFloorPlanAt = async (idx: number) => {
  if (!auction.value) return;
  migrateLegacyFloorPlan(auction.value);
  const [removed] = auction.value.floorPlanUrls?.splice(idx, 1) ?? [];
  await store.saveAuction(auction.value);
  await discardPastedImage(removed);
};

const addExteriorUrl = async () => {
  if (!auction.value) return;
  const url = exteriorInput.value.trim();
  if (!url) return;
  exteriorErrMsg.value = '';
  if (!auction.value.exteriorUrls) auction.value.exteriorUrls = [];
  if (auction.value.exteriorUrls.includes(url)) {
    exteriorErrMsg.value = '이미 추가된 링크입니다.';
    return;
  }
  auction.value.exteriorUrls.unshift(url);
  exteriorInput.value = '';
  await store.saveAuction(auction.value);
};

const removeExteriorAt = async (idx: number) => {
  if (!auction.value) return;
  const [removed] = auction.value.exteriorUrls?.splice(idx, 1) ?? [];
  await store.saveAuction(auction.value);
  await discardPastedImage(removed);
};

// 붙여넣어 저장된 이미지는 목록에서 빼면 Firestore에서도 지운다 (용량이 남지 않게)
const discardPastedImage = async (entry: string | undefined) => {
  if (entry && isPdfEntry(entry)) { await deleteSitePdf(entry, authStore.uid).catch(() => undefined); return; }
  if (!entry || !isPhotoId(entry)) return;
  delete photoData.value[entry];
  await deleteSitePhoto(entry, authStore.uid).catch(() => undefined);
};

const onImageError = (url: string) => { brokenImages.value[url] = true; };

// 이미지 자체를 복사해 붙여넣기(Ctrl+V)하면 Firestore에 저장하고 목록에 넣는다.
// 클립보드에 이미지가 없으면 막지 않고 기본 동작(URL 텍스트 붙여넣기)에 맡긴다.
type PhotoTarget = 'floorPlan' | 'exterior' | 'rightsDoc' | 'tradePhoto' | 'listPhoto' | `x:${string}`;
/** 사진 칸은 넉 장까지 — 더 넣으면 칸이 두 줄로 늘어나 아래가 밀린다 */
const PHOTO_MAX = 4;
/** 그 자리에 지금 몇 장 있나 */
const photoCountOf = (target: PhotoTarget): number => {
  if (target.startsWith('x:')) return extraList(target.slice(2)).length;
  if (target === 'rightsDoc') return rightsDocList.value.length;
  if (target === 'tradePhoto') return tradePhotoList.value.length;
  if (target === 'listPhoto') return listPhotoList.value.length;
  return propertyPhotos.value.length; // floorPlan · exterior 는 '본건사진' 한 칸을 같이 쓴다
};
const photoFullMsg = `사진은 ${PHOTO_MAX}장까지 넣을 수 있습니다.`;

const pasteImageInto = async (e: ClipboardEvent, target: PhotoTarget) => {
  const item = [...(e.clipboardData?.items ?? [])].find((it) => it.type.startsWith('image/'));
  if (!item) return;
  const file = item.getAsFile();
  if (!file || !auction.value) return;
  e.preventDefault();
  await addImageFile(file, target);
};

/** 사진 한 장을 그 자리에 더한다 — 붙여넣기와 '+' 단추가 같이 쓴다 */
const addImageFile = async (file: File, target: PhotoTarget) => {
  if (!auction.value) return;
  const errRefFor = (t: PhotoTarget) => (
    t === 'floorPlan' ? floorPlanErrMsg
      : t === 'rightsDoc' ? rightsDocErrMsg
        : t === 'tradePhoto' ? tradePhotoErrMsg
          : t === 'listPhoto' ? listPhotoErrMsg
            : exteriorErrMsg
  );
  if (photoCountOf(target) >= PHOTO_MAX) {
    if (target.startsWith('x:')) {
      extraErr.value = { ...extraErr.value, [target.slice(2)]: photoFullMsg };
    } else {
      errRefFor(target).value = photoFullMsg;
    }
    return;
  }

  // 'x:<키>' 형태는 입지조사처럼 항목별로 따로 모으는 사진 목록이다
  if (target.startsWith('x:')) {
    const key = target.slice(2);
    extraErr.value = { ...extraErr.value, [key]: '' };
    try {
      // AI 분석 요청 칸은 PDF 도 받는다 — 줄이지 않고 원본 그대로 둔다
      if (key.startsWith('doc.') && file instanceof File && isPdfFile(file)) {
        const entry = await saveSitePdf(auction.value.id, authStore.uid, file);
        if (!auction.value.extraPhotos) auction.value.extraPhotos = {};
        auction.value.extraPhotos[key] = [entry, ...(auction.value.extraPhotos[key] ?? [])];
        await store.saveAuction(auction.value);
        return;
      }
      const { photoId, dataUrl } = await saveSitePhoto(auction.value.id, authStore.uid, file);
      photoData.value[photoId] = dataUrl;
      if (!auction.value.extraPhotos) auction.value.extraPhotos = {};
      auction.value.extraPhotos[key] = [photoId, ...(auction.value.extraPhotos[key] ?? [])];
      await store.saveAuction(auction.value);
    } catch (err) {
      extraErr.value = { ...extraErr.value, [key]: userMessage(err, '이미지 붙여넣기에 실패했습니다.') };
    }
    return;
  }

  const errRef = errRefFor(target);
  errRef.value = '';
  try {
    const { photoId, dataUrl } = await saveSitePhoto(auction.value.id, authStore.uid, file);
    photoData.value[photoId] = dataUrl;
    if (target === 'floorPlan') {
      migrateLegacyFloorPlan(auction.value);
      if (!auction.value.floorPlanUrls) auction.value.floorPlanUrls = [];
      auction.value.floorPlanUrls.unshift(photoId);
    } else if (target === 'rightsDoc') {
      if (!auction.value.rightsDocUrls) auction.value.rightsDocUrls = [];
      auction.value.rightsDocUrls.unshift(photoId);
    } else if (target === 'tradePhoto') {
      if (!auction.value.tradePhotoUrls) auction.value.tradePhotoUrls = [];
      auction.value.tradePhotoUrls.unshift(photoId);
    } else if (target === 'listPhoto') {
      if (!auction.value.listPhotoUrls) auction.value.listPhotoUrls = [];
      auction.value.listPhotoUrls.unshift(photoId);
    } else {
      if (!auction.value.exteriorUrls) auction.value.exteriorUrls = [];
      auction.value.exteriorUrls.unshift(photoId);
    }
    await store.saveAuction(auction.value);
  } catch (err) {
    errRef.value = userMessage(err, '이미지 붙여넣기에 실패했습니다.');
  }
};

const cameraInputRef = ref<HTMLInputElement | null>(null);
const galleryInputRef = ref<HTMLInputElement | null>(null);
/** 사진 칸의 '+' — 고를 자리를 적어 두고 숨은 입력칸 하나를 돌려 쓴다 */
const photoPickRef = ref<HTMLInputElement | null>(null);
const photoPickTarget = ref<PhotoTarget | null>(null);
/** 고르기 창에 보일 파일 — AI 분석 요청 칸만 PDF 까지 */
const photoPickAccept = ref('image/*');
/** 카메라로 바로 찍기 — 앱 본건사진 머리줄 카메라 아이콘(2026-12-12) */
const photoPickCamera = ref(false);
const pickPhotoFor = (target: PhotoTarget, camera = false) => {
  photoPickTarget.value = target;
  photoPickCamera.value = camera;
  photoPickAccept.value = target.startsWith('x:doc.') ? 'image/*,application/pdf,.pdf' : 'image/*';
  // accept 를 바꾼 뒤 열어야 고르기 창에 반영된다
  void nextTick(() => photoPickRef.value?.click());
};
const onPhotoPicked = async (e: Event) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  const target = photoPickTarget.value;
  input.value = '';
  if (file && target) await addImageFile(file, target);
};

const photoUploading = ref(false);
const photoError = ref('');

// photoId → dataURL 캐시. sitePhotos에는 ID만 들어 있으므로 표시용으로 따로 읽어 둔다.
// 레거시 항목(Storage https URL, 예전 base64 data:)은 그대로 쓸 수 있어 조회하지 않는다.
const photoData = ref<Record<string, string>>({});

const photoSrc = (entry: string): string => (isPhotoId(entry) ? photoData.value[entry] ?? '' : entry);

const syncPhotoData = async (entries: string[] | undefined) => {
  const missing = (entries ?? []).filter((e) => isPhotoId(e) && photoData.value[e] === undefined);
  if (missing.length === 0) return;
  await Promise.all(
    missing.map(async (id) => {
      // 실패해도 빈 문자열로 확정해 같은 문서를 반복 조회하지 않는다
      photoData.value[id] = await loadSitePhoto(id).catch(() => '');
    }),
  );
};

// 현장사진·평면도·본건전경·서류사진 모두 같은 캐시를 쓴다 (붙여넣은 이미지는 photoId로 들어온다).
// 여기 빠진 목록은 photoId가 이미지로 복원되지 않아 '이미지 로드 실패'로 보인다.
// rightsDocUrls는 아래에서 선언되는 computed 대신 원본을 직접 읽는다 (immediate 실행 시 TDZ 회피).
watch(
  () => [
    ...(auction.value?.sitePhotos ?? []),
    ...floorPlanList.value,
    ...exteriorList.value,
    ...(auction.value?.rightsDocUrls ?? []),
    ...(auction.value?.rankPhotoUrls ?? []),
    ...(auction.value?.tradePhotoUrls ?? []),
    ...(auction.value?.listPhotoUrls ?? []),
    ...Object.values(auction.value?.extraPhotos ?? {}).flat(),
  ],
  (entries) => { void syncPhotoData(entries); },
  { immediate: true },
);

const lightboxUrl = ref('');
// 크게 보기 — 손가락 두 개로 확대, 확대한 뒤에는 끌어서 이동, 두 번 톡 치면 확대/원래대로
const lbScale = ref(1);
const lbX = ref(0);
const lbY = ref(0);
const LB_MAX = 6;
const lbPointers = new Map<number, { x: number; y: number }>();
let lbPinchStart = 0;
let lbScaleStart = 1;
let lbPanStart: { x: number; y: number; ox: number; oy: number } | null = null;
let lbLastTap = 0;
// 확대·이동 제스처 직후의 click으로 창이 닫히는 것을 막는다
let lbGesture = false;
const clampScale = (n: number) => Math.min(LB_MAX, Math.max(1, n));
const resetLightboxZoom = () => { lbScale.value = 1; lbX.value = 0; lbY.value = 0; };
const snapBackIfUnzoomed = () => { if (lbScale.value <= 1) { lbX.value = 0; lbY.value = 0; } };
// 도면이면 방위표 화면(services/planViewer, 웹과 같은 부품) — 맞는 도면은 방위표만, 아리송하면 지도 위에 겹쳐 맞추기, 앱은 현장모드까지(2026-12-20 사용자)
const planHost = ref<HTMLElement | null>(null);
const lightboxPlan = ref(false);
let planViewer: { destroy: () => void } | null = null;
const planSrcs = () => [...floorPlanList.value.map(photoSrc), ...courtPlans.value].filter(Boolean);
const openLightbox = async (url: string) => {
  lightboxUrl.value = url; resetLightboxZoom();
  const srcs = planSrcs(); const index = srcs.indexOf(url); const a = auction.value; lightboxPlan.value = index >= 0 && !!a;
  if (index < 0 || !a) return;
  const { mountPlanViewer, loadPlanView, unitPartOf } = await import('../services/planViewer'); await nextTick();
  if (!planHost.value || lightboxUrl.value !== url) return;
  const name = a.basicSummary?.['sum.buildingName'] || buildingNameOf(a.address ?? ''); const unit = unitPartOf(a.address ?? '');
  planViewer = mountPlanViewer(planHost.value, {
    src: url, title: unit || a.address || '도면', field: !webEmbed, onClose: closeLightbox,
    load: () => loadPlanView({ srcs, index, unit, bldName: name, kind: a.propertyType, pos: () => geocodeAddress(a.address ?? '', { quick: true }) }),
  });
};
const closeLightbox = () => { planViewer?.destroy(); planViewer = null; lightboxPlan.value = false; lightboxUrl.value = ''; resetLightboxZoom(); };
onBeforeUnmount(() => { planViewer?.destroy(); planViewer = null; });
const lbDown = (e: PointerEvent) => {
  lbGesture = false;
  (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  lbPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (lbPointers.size === 2) {
    const [a, b] = [...lbPointers.values()];
    lbPinchStart = Math.hypot(a.x - b.x, a.y - b.y);
    lbScaleStart = lbScale.value;
    lbPanStart = null;
    return;
  }
  lbPanStart = { x: e.clientX, y: e.clientY, ox: lbX.value, oy: lbY.value };
  const now = Date.now();
  if (now - lbLastTap < 300) {
    lbScale.value = lbScale.value > 1 ? 1 : 2.5;
    snapBackIfUnzoomed();
    lbLastTap = 0;
  } else {
    lbLastTap = now;
  }
};
const lbMove = (e: PointerEvent) => {
  if (!lbPointers.has(e.pointerId)) return;
  lbPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (lbPointers.size >= 2) {
    const [a, b] = [...lbPointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    if (lbPinchStart > 0) lbScale.value = clampScale((lbScaleStart * dist) / lbPinchStart);
    lbGesture = true;
    return;
  }
  if (lbPanStart && lbScale.value > 1) {
    lbGesture = true;
    lbX.value = lbPanStart.ox + (e.clientX - lbPanStart.x);
    lbY.value = lbPanStart.oy + (e.clientY - lbPanStart.y);
  }
};
const lbUp = (e: PointerEvent) => {
  lbPointers.delete(e.pointerId);
  if (lbPointers.size < 2) lbPinchStart = 0;
  if (lbPointers.size === 0) {
    lbPanStart = null;
    snapBackIfUnzoomed();
  }
};
const lbWheel = (e: WheelEvent) => {
  lbScale.value = clampScale(lbScale.value * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
  snapBackIfUnzoomed();
};
// 배경을 가볍게 톡 쳤을 때만 닫는다 — 확대했거나 방금 조작한 뒤에는 유지
const lbStageClick = () => {
  if (lbGesture || lbScale.value > 1) return;
  closeLightbox();
};
const lbZoom = (dir: 1 | -1) => {
  lbScale.value = clampScale(lbScale.value * (dir > 0 ? 1.4 : 1 / 1.4));
  snapBackIfUnzoomed();
};

const MAX_SITE_PHOTOS = 4;   // 6 → 4(2026-12-13 사용자 — 사진 칸도 네 장)

const addPhotos = async (files: File[]) => {
  if (!auction.value || files.length === 0) return;
  const existing = auction.value.sitePhotos?.length ?? 0;
  const remaining = MAX_SITE_PHOTOS - existing;
  if (remaining <= 0) {
    photoError.value = `현장사진은 최대 ${MAX_SITE_PHOTOS}장까지 등록 가능합니다.`;
    return;
  }
  const slice = files.slice(0, remaining);
  if (files.length > remaining) {
    photoError.value = `최대 ${MAX_SITE_PHOTOS}장 중 ${slice.length}장만 등록됩니다.`;
  }
  photoUploading.value = true;
  try {
    // 압축은 canvas를 쓰므로 순차 처리해 모바일에서 메모리가 튀지 않게 한다
    const ids: string[] = [];
    const evictedIds: string[] = [];
    for (const f of slice) {
      const { photoId, dataUrl, evicted } = await saveSitePhoto(auction.value.id, authStore.uid, f);
      photoData.value[photoId] = dataUrl;
      ids.push(photoId);
      evictedIds.push(...evicted.map((e) => e.photoId));
    }
    if (evictedIds.length > 0) {
      // 용량 확보로 지워진 사진의 참조를 메모리에서도 끊는다.
      // 특히 현재 물건의 배열을 비우지 않으면 바로 아래 saveAuction이 죽은 ID를 되살린다.
      const gone = new Set(evictedIds);
      store.auctions.forEach((item) => {
        if (item.sitePhotos?.some((p) => gone.has(p))) {
          item.sitePhotos = item.sitePhotos.filter((p) => !gone.has(p));
        }
      });
      evictedIds.forEach((id) => { delete photoData.value[id]; });
    }
    if (!auction.value.sitePhotos) auction.value.sitePhotos = [];
    auction.value.sitePhotos.push(...ids);
    await store.saveAuction(auction.value);
    if (evictedIds.length > 0) {
      photoError.value = `저장공간이 가득 차 오래된 사진 ${evictedIds.length}장을 삭제했습니다.`;
    }
  } catch (e) {
    photoError.value = userMessage(e, '사진 업로드 실패');
  } finally {
    photoUploading.value = false;
  }
};

const onCameraChange = async (e: Event) => {
  const t = e.target as HTMLInputElement;
  await addPhotos([...(t.files ?? [])]);
  t.value = '';
};
const onGalleryChange = async (e: Event) => {
  const t = e.target as HTMLInputElement;
  await addPhotos([...(t.files ?? [])]);
  t.value = '';
};
const removePhoto = async (idx: number) => {
  if (!auction.value?.sitePhotos) return;
  const removed = auction.value.sitePhotos[idx];
  auction.value.sitePhotos.splice(idx, 1);
  await store.saveAuction(auction.value);
  if (removed && isPhotoId(removed)) {
    delete photoData.value[removed];
    await deleteSitePhoto(removed, authStore.uid).catch(() => undefined);
  }
};




// 매각사례 / 실거래가 — from PDF
// 매각사례는 최근1개월 → 12개월 순으로 표시 (PDF 원본은 12개월부터 시작)
const nearBidRows = computed(() => {
  const raw = auction.value?.excelAnalysis?.nearBidRows ?? [];
  const periodOrder: Record<string, number> = { '1개월': 1, '3개월': 3, '6개월': 6, '12개월': 12 };
  const orderOf = (label: string) => {
    for (const key of Object.keys(periodOrder)) {
      if (label.includes(key)) return periodOrder[key];
    }
    return 99;
  };
  return [...raw].sort((a, b) => orderOf(a.saleInfo) - orderOf(b.saleInfo));
});
const realTradeRows = computed(() => auction.value?.excelAnalysis?.realTradeRows ?? []);

// === 단지 전체 실거래 (국토부 API) ===
// PDF 표는 이 호실과 '같은 전용면적'만 싣는다. 국토부 화면처럼 단지 전체를 보려면 따로 받아야 한다.
const squash = (text: string) => String(text ?? '').replace(/\s+/g, '');
const samePlaceRows = ref<PlaceRow[]>([]);
const samePlaceLoading = ref(false);
const samePlaceDone = ref(false);
const samePlaceError = ref('');
/** 최근 2년(오늘 기준) 같은 단지의 매매·전세·월세를 평수 가리지 않고 모두 받아 온다 */
// 한 번 받은 결과는 들고 있는다 (samePlaceCache는 모듈에 있다 — 화면을 떠나도 남는다)
// 못 받은 달 수 — 0이 아니면 '다시 조회'를 권한다
const samePlaceMissed = ref(0);
const loadSamePlaceTrades = async (forceReload = false) => {
  if (!auction.value?.address || samePlaceLoading.value) return;
  const memoKey = auction.value.id;
  const memo = forceReload ? null : samePlaceCache.get(memoKey);
  if (memo) {
    samePlaceRows.value = memo;
    samePlaceDone.value = true;
    return;
  }
  samePlaceLoading.value = true;
  samePlaceError.value = '';
  try {
    const region = await resolveRegionFromAddress(auction.value.address);
    if (!region) { samePlaceError.value = '주소에서 지역을 찾지 못했습니다.'; return; }
    const here = squash(auction.value?.address ?? '');
    // 건물명으로 맞춘다 — 주소에 그 이름이 들어 있으면 이 단지 것이다
    const byName = (name?: string) => {
      const n = squash(name ?? '');
      return n.length > 1 && here.includes(n);
    };
    // 이름이 없는 물건('검암동 637-2 4층403호')은 이름으로 맞출 수가 없다.
    // 그때는 동+지번으로 맞춘다 — 같은 지번이면 곧 이 경매지번의 거래다.
    const lot = squash(lotOnlyAddress.value);
    const byLot = (umdNm?: string, jibun?: string) => {
      const d = squash(umdNm ?? '');
      const j = squash(jibun ?? '');
      return !!d && !!j && lot.endsWith(`${d}${j}`);
    };
    // 지번이 있으면 지번까지 맞아야 이 건물이다 — 이름만 보면 다른 동 · 다른 지번의 같은 이름 빌라(검암동 636-5 '더라이프' 등)가 섞였다.
    // 이름으로는 지번을 모를 때만, 그것도 같은 동 안에서만 맞춘다
    const hasLot = /\d/.test(lot);
    const dongHere = squash(region.dong ?? '');
    const mine = (name?: string, umdNm?: string, jibun?: string) => (hasLot
      ? byLot(umdNm, jibun)
      : byName(name) && (!dongHere || squash(umdNm ?? '') === dongHere));
    // 받은 건 무조건 저장한다. 한 달이라도 실패하면 저장을 건너뛰게 해 뒀더니
    // 매번 처음부터 다시 받고 있었다. 모자란 건 '다시 조회'로 메운다.
    // 시군구 단지 이력 — 손품조사 · 시장분석과 같은 저장본 하나(cachePlaceHistoryV2, caseTradeAnalysis). 예전엔 여기만 따로 cachePlaceHistory 에 쌓았다(2026-12-02)
    const data = await loadDistrictHistory(region.lawdCd5, publicTradeType.value, PLACE_HISTORY_YEARS, forceReload);
    const { trades, rents, missedMonths } = data;
    const rows: PlaceRow[] = [
      // 계약해제는 없던 거래다 — 정상거래 · 직거래만 (총 거래건수와 같은 셈)
      ...trades.filter((r) => !r.cancelled && mine(r.apartmentName, r.umdNm, r.jibun)).map((r) => ({
        kind: (/직거래/.test(r.dealType ?? '') ? '직거래' : '매매') as PlaceRow['kind'],
        contractDate: r.contractDate,
        amount: formatWonSimple(r.price),
        areaM2: r.areaM2,
        floor: r.floor,
      })),
      // 전월세는 국토부가 '만원'으로 준다 — 매매(원)와 한 칸에 서니 원으로 맞춰 적는다
      ...rents.filter((r) => mine(r.apartmentName, r.umdNm, r.jibun)).map((r) => ({
        kind: r.kind as PlaceRow['kind'],
        contractDate: r.contractDate,
        amount: r.monthlyRent > 0
          ? `보 ${formatWonSimple(r.deposit * 10000)} / 월 ${formatWonSimple(r.monthlyRent * 10000)}`
          : `보 ${formatWonSimple(r.deposit * 10000)}`,
        deposit: r.deposit * 10000,
        areaM2: r.areaM2,
        floor: r.floor,
      })),
    ].sort((a, b) => b.contractDate.localeCompare(a.contractDate));
    samePlaceRows.value = rows;
    samePlaceDone.value = true;
    rememberPlaceRows(memoKey, rows);
    samePlaceMissed.value = missedMonths;
    if (rows.length === 0 && !samePlaceError.value) samePlaceError.value = '같은 단지의 실거래가 없습니다.';
  } catch {
    samePlaceError.value = '조회에 실패했습니다.';
  } finally {
    samePlaceLoading.value = false;
  }
};
// 물건을 바꾸면 결과를 비운다 (앞 물건의 거래가 남지 않게).
// 전에 본 물건이면 메모에서 바로 되살린다 — 뒤의 조회들을 기다리느라 '조회중…'이 뜨지 않게.
watch(() => auction.value?.id, (id) => {
  const memo = id ? samePlaceCache.get(id) : undefined;
  samePlaceRows.value = memo ?? [];
  samePlaceDone.value = !!memo;
  samePlaceError.value = '';
  samePlaceMissed.value = 0;
}, { immediate: true });

const tradeFilter = ref<'all' | '매매' | '전세' | '월세'>('매매');
const tradeAreaFilter = ref('');
const tradeYearFilter = ref('');

// 해당물건 실거래가 — PDF 자료를 화면에 올린 시각
const caseTradeUpdatedAt = ref('');
const stampCaseTradeUpdate = () => {
  const d = new Date();
  caseTradeUpdatedAt.value = updateStamp(d);
};
watch(() => realTradeRows.value.length, () => stampCaseTradeUpdate(), { immediate: true });
// 필터를 모두 풀고 저장된 자료를 처음부터 다시 읽는다
const refreshCaseTrades = () => {
  tradeAreaFilter.value = '';
  tradeYearFilter.value = '';
  stampCaseTradeUpdate();
};

// PDF 단지 자체 실거래가
const tradeAreaOptions = computed(() => {
  const set = new Set<string>();
  mergedTradeRows.value.forEach((r) => { if (r.areaM2 > 0) set.add(String(r.areaM2)); });
  return [...set].sort((a, b) => Number(a) - Number(b));
});
const tradeYearOptions = computed(() => {
  const set = new Set<string>();
  mergedTradeRows.value.forEach((r) => {
    const y = r.contractDate.slice(0, 4);
    if (y) set.add(y);
  });
  return [...set].sort().reverse();
});
// 면적·연도만 걸러 둔 목록 — 탭별 건수를 세는 데 쓴다
/** 표에 쓰는 줄 — 국토부 자료만 쓴다 (PDF 표는 쓰지 않는다) */
const mergedTradeRows = computed<PlaceRow[]>(() => samePlaceRows.value);
/** 매매는 있는데 전세만 없나 — 전세가율을 못 내니 찾아 헤매기 전에 알려 준다.
 *  거래가 아예 없을 때는 적지 않는다. 아래 '같은 단지의 실거래가 없습니다' 와 두 번 말하게 된다. */
/** 지금 고른 탭에 거래가 없을 때 띄울 말 — '전세 데이터 없음' 처럼 탭 이름을 그대로 쓴다.
 *  거래가 아예 없을 때는 적지 않는다. 아래 '같은 단지의 실거래가 없습니다' 와 두 번 말하게 된다. */
const emptyTabNote = computed(() => {
  if (!samePlaceDone.value || samePlaceLoading.value) return '';
  if (mergedTradeRows.value.length === 0) return '';
  if (tradeFilter.value === 'all') return '';
  return shownTradeRows.value.length === 0 ? `${tradeFilter.value} 데이터 없음` : '';
});
/** 면적·연도만 거른 줄 — 탭(매매/전세/월세)과 상관없이 쓴다.
 *  위쪽 요약 박스가 이걸 보고, 표는 여기에 탭을 한 번 더 얹는다. */
const tradeRowsByAreaYear = computed(() => mergedTradeRows.value.filter((r) => {
  if (tradeAreaFilter.value && !String(r.areaM2).startsWith(tradeAreaFilter.value)) return false;
  if (tradeYearFilter.value && r.contractDate.slice(0, 4) !== tradeYearFilter.value) return false;
  return true;
}));
/** 표에 그리는 줄 — 위에 탭 거르기까지 얹는다 */
const shownTradeRows = computed(() => tradeRowsByAreaYear.value.filter((r) => (
  tradeFilter.value === 'all' || r.kind === tradeFilter.value || (tradeFilter.value === '매매' && r.kind === '직거래')
)));
const mergedCounts = computed(() => {
  const rows = tradeRowsByAreaYear.value;
  const by = (t: string) => rows.filter((r) => r.kind === t || (t === '매매' && r.kind === '직거래')).length;
  return { all: rows.length, 매매: by('매매'), 전세: by('전세'), 월세: by('월세') };
});
// 선택한 탭에 맞춰 건수 박스의 제목과 숫자를 바꾼다 — 탭에 적힌 수와 같아야 한다
const tradeCountLabel = computed(() => (tradeFilter.value === 'all' ? '전체' : tradeFilter.value));
const tradeCountValue = computed(() =>
  tradeFilter.value === 'all' ? mergedCounts.value.all : mergedCounts.value[tradeFilter.value],
);
// 해당 물건의 층 — 정보요약과 같은 값을 쓴다
const tradeTypeClass = (t: string) =>
  t === '전세' ? 'tt-jeon' : t === '월세' ? 'tt-wol' : 'tt-buy';

const parsePriceNumber = (s: string | undefined | null) => {
  if (!s) return NaN;
  const n = Number(String(s).replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : NaN;
};
// 최근 실거래가 — 아래 표와 같은 줄에서 뽑는다.
// 예전에는 PDF 표에서 뽑느라 표에는 2025년 매매가 있는데 박스는 2022년을 가리켰다.
const recentSaleTrade = computed(() => {
  const dateKey = (r: PlaceRow) => r.contractDate.replace(/\D/g, '');
  const sales = tradeRowsByAreaYear.value
    .filter((r) => (r.kind === '매매' || r.kind === '직거래') && parsePriceNumber(r.amount) > 0);
  if (sales.length === 0) return null;
  return sales.reduce((best, r) => (dateKey(r) > dateKey(best) ? r : best), sales[0]);
});
const recentSaleTradePrice = computed(() => parsePriceNumber(recentSaleTrade.value?.amount));
/** ② 를 채울 때 쓰는 '가장 최근' 거래 — 표의 면적·연도 거르기와 상관없이 전체에서 고른다.
 *  거르기는 눈으로 볼 때의 조건이지, 이 물건의 실거래가가 바뀌는 건 아니다. */
const newestOf = (pick: (r: PlaceRow) => boolean) => {
  const key = (r: PlaceRow) => r.contractDate.replace(/\D/g, '');
  const rows = mergedTradeRows.value.filter(pick);
  if (rows.length === 0) return null;
  return rows.reduce((best, r) => (key(r) > key(best) ? r : best), rows[0]);
};
const newestSaleRow = computed(() => newestOf((r) => (
  (r.kind === '매매' || r.kind === '직거래') && parsePriceNumber(r.amount) > 0
)));
const newestJeonseRow = computed(() => newestOf((r) => r.kind === '전세' && (r.deposit ?? 0) > 0));
/** 그 거래가 언제였나 — 연도만으로는 어느 달인지 알 수 없어 월까지 적는다 ('2025-06') */
const recentSaleTradeYm = computed(() => {
  const d = (recentSaleTrade.value?.contractDate ?? '').replace(/\D/g, '');
  return d.length >= 6 ? `${d.slice(0, 4)}-${d.slice(4, 6)}` : '-';
});
// 평당가 — 그 거래의 전용면적 기준, 줄에 면적이 없으면 물건 전용면적으로 대신한다
const recentSaleTradePyeong = computed(() => {
  const price = recentSaleTradePrice.value;
  if (!Number.isFinite(price) || price <= 0) return NaN;
  const fromRow = recentSaleTrade.value?.areaM2 ?? 0;
  const m2 = fromRow > 0 ? fromRow : Number(auction.value?.buildingAreaM2) || 0;
  if (m2 <= 0) return NaN;
  return Math.round(price / (m2 / 3.305785));
});


// 입지조사 '실거래가' 초기값 — 해당단지 매매 평균 (필터 무관)
const pdfMaeMaeAvg = computed(() => {
  const nums = realTradeRows.value
    .filter((r) => r.type === '매매')
    .map((r) => parsePriceNumber(r.price))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (nums.length === 0) return NaN;
  return Math.round(nums.reduce((s, n) => s + n, 0) / nums.length);
});

// 주변 실거래가 (공공데이터 API)
const publicRealTradeRows = ref<RealTradeMatchRow[]>([]);
const publicRealTradeDong = ref('');
const publicRealTradeSigungu = ref('');
const fetchingPublicTrade = ref(false);
const publicStartDate = ref('');
const publicEndDate = ref('');
const publicMinArea = ref('');
const publicMaxArea = ref('');
const publicMinBuildYear = ref('');
const publicMaxBuildYear = ref('');

const parseContractToDate = (s: string | undefined | null): Date | null => {
  if (!s) return null;
  const m = s.match(/(\d{4})[.\-/]?(\d{1,2})[.\-/]?(\d{1,2})?/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3] || 1));
};

// 조건식 패널의 면적·건축연도는 손으로 적는다.
// 사다리(10·15·20평…)로 고르게 했더니 칸이 너무 넓어 원하는 구간을 집을 수 없었다.
const THIS_YEAR = new Date().getFullYear();
/** '16년차' — 건축연도 아래에 연차를 같이 적는다 */
const buildYearAge = (y: number | undefined | null) => buildingAgeText(y ?? 0);
// 옵션 목록 (드롭다운용)

// 컬럼별 체크박스 필터
type PubCol = 'contractDate' | 'price' | 'areaM2' | 'buildYear' | 'floor' | 'address';
const PUB_COLS: PubCol[] = ['contractDate', 'price', 'areaM2', 'buildYear', 'floor', 'address'];
const PUB_COL_LABELS: Record<PubCol, string> = {
  contractDate: '계약일',
  price: '거래금액',
  areaM2: '전용㎡/평',
  buildYear: '건축',
  floor: '층',
  address: '주소',
};
const emptyPubColSets = (): Record<PubCol, Set<string>> => ({
  contractDate: new Set(),
  price: new Set(),
  areaM2: new Set(),
  buildYear: new Set(),
  floor: new Set(),
  address: new Set(),
});
const publicColFilters = ref<Record<PubCol, Set<string>>>(emptyPubColSets());
// Draft state edited inside the open dropdown — only commits to publicColFilters on apply / outside-click
const pubColDraft = ref<Record<PubCol, Set<string>>>(emptyPubColSets());
const activePubCol = ref<PubCol | null>(null);

// 주소 = 도로명 + 건물명 (둘 다 없으면 법정동)
/** 표의 주소는 칸이 좁아 잘린다. 눌러서 전문을 보여 준다 —
 *  브라우저 기본 말풍선(title)은 흰색인 데다 폰에서는 아예 뜨지 않는다. */
const addrTip = ref('');
const addrTipTop = ref(0);
const addrTipLeft = ref(0);
const placeAddrTip = (text: string, evt: Event) => {
  const el = evt.currentTarget as HTMLElement | null;
  if (el) {
    addrTipTop.value = Math.round(el.getBoundingClientRect().bottom + 6);
    addrTipLeft.value = Math.round(Math.max(10, Math.min(el.getBoundingClientRect().left - 12, window.innerWidth - 370)));
  }
  addrTip.value = text;
};
/** 마우스가 있는 환경(PC)에서는 올려놓기만 해도 뜬다 — 다른 설명들과 같은 규칙 */
const addrEnter = (text: string, evt: Event) => { if (hasHover) placeAddrTip(text, evt); };
const addrLeave = () => { if (hasHover) addrTip.value = ''; };
/** 폰에서는 눌러야 뜬다 — 올려놓는 동작이 없다 */
const toggleAddrTip = (text: string, evt: Event) => {
  if (addrTip.value === text) { addrTip.value = ''; return; }
  placeAddrTip(text, evt);
};
const rowAddress = (r: RealTradeMatchRow) => {
  // 도로명(+건물명) 우선, 자료에 도로명이 없으면 법정동+지번으로 대체
  const base = r.roadName || [r.umdNm, r.jibun].filter(Boolean).join(' ');
  return [base, r.apartmentName].filter(Boolean).join(' ') || '-';
};
const rowValue = (r: RealTradeMatchRow, col: PubCol): string => {
  if (col === 'contractDate') return r.contractDate || '-';
  if (col === 'price') return r.price > 0 ? r.price.toLocaleString('ko-KR') : '-';
  if (col === 'areaM2') return r.areaM2 ? String(r.areaM2) : '-';
  if (col === 'floor') return r.floor || '-';
  if (col === 'buildYear') return r.buildYear ? `${r.buildYear}` : '-';
  if (col === 'address') return rowAddress(r);
  return '';
};
const pubColUniqueValues = computed(() => {
  const result: Record<PubCol, string[]> = {
    contractDate: [], price: [], areaM2: [], buildYear: [], floor: [], address: [],
  };
  // 목록은 늘 전부 보여 준다 (무엇이 있었는지 알 수 있게)
  PUB_COLS.forEach((col) => {
    const set = new Set<string>();
    publicRealTradeRows.value.forEach((r) => set.add(rowValue(r, col)));
    result[col] = [...set].sort((a, b) => a.localeCompare(b, 'ko'));
  });
  return result;
});
/** 다른 칸의 거르기까지 적용했을 때 그 칸에 실제로 남아 있는 값들.
 *  따로 고른 게 없으면 이 값들만 체크된 것으로 보여 준다 — 목록은 전부 보이되
 *  지금 쓸 수 있는 값이 무엇인지 체크로 드러난다. */
const pubColAvailable = computed(() => {
  const result: Record<PubCol, Set<string>> = {
    contractDate: new Set(), price: new Set(), areaM2: new Set(),
    buildYear: new Set(), floor: new Set(), address: new Set(),
  };
  PUB_COLS.forEach((col) => {
    applyColFilters(pubRangeRows.value, col).forEach((r) => result[col].add(rowValue(r, col)));
  });
  return result;
});
const isPubColChecked = (col: PubCol, val: string) => (
  pubColDraft.value[col].size === 0
    ? pubColAvailable.value[col].has(val)
    : pubColDraft.value[col].has(val)
);
const commitPubColDraft = (col: PubCol) => {
  publicColFilters.value = { ...publicColFilters.value, [col]: new Set(pubColDraft.value[col]) };
};
const togglePubColMenu = (col: PubCol, e: MouseEvent) => {
  e.stopPropagation();
  if (activePubCol.value === col) {
    // Closing the open menu — commit pending draft
    commitPubColDraft(col);
    activePubCol.value = null;
    return;
  }
  // If another menu was open, commit it first
  if (activePubCol.value) commitPubColDraft(activePubCol.value);
  // Snapshot current live filter into draft for the newly opened column
  pubColDraft.value = {
    ...pubColDraft.value,
    [col]: new Set(publicColFilters.value[col]),
  };
  activePubCol.value = col;
};
const togglePubColValue = (col: PubCol, val: string) => {
  const all = pubColUniqueValues.value[col];
  let set = new Set(pubColDraft.value[col]);
  if (set.size === 0) {
    // 아무것도 안 고른 상태 = '지금 남아 있는 값 전부'에서 하나를 뺀다
    set = new Set(pubColAvailable.value[col]);
    set.delete(val);
  } else if (set.has(val)) {
    set.delete(val);
  } else {
    set.add(val);
  }
  if (set.size === all.length) set.clear();
  pubColDraft.value = { ...pubColDraft.value, [col]: set };
};
const selectAllPubCol = (col: PubCol) => {
  pubColDraft.value = { ...pubColDraft.value, [col]: new Set() };
};
const clearAllPubCol = (col: PubCol) => {
  pubColDraft.value = { ...pubColDraft.value, [col]: new Set(['__none__']) };
};
const applyPubColFilter = (col: PubCol) => {
  commitPubColDraft(col);
  activePubCol.value = null;
};
const isPubColActive = (col: PubCol) => publicColFilters.value[col].size > 0;
const closePubColMenu = () => {
  if (activePubCol.value) commitPubColDraft(activePubCol.value);
  activePubCol.value = null;
};
const handleDocClickForPubMenu = (e: MouseEvent) => {
  if (!activePubCol.value) return;
  const target = e.target as HTMLElement | null;
  if (!target) return;
  // Ignore clicks inside the open dropdown or on the column toggle button
  if (target.closest('.adp-pub-dd') || target.closest('.adp-pub-th-btn')) return;
  closePubColMenu();
};
const handleDocClickForSurveyMulti = (e: MouseEvent) => {
  if (!surveyReportOpen.value) return;
  const target = e.target as HTMLElement | null;
  if (!target) return;
  // Stay open while clicking the trigger or inside the dropdown panel
  if (target.closest('.adp-multi-wrap')) return;
  surveyReportOpen.value = false;
};
onMounted(() => {
  document.addEventListener('click', handleDocClickForPubMenu);
  document.addEventListener('click', handleDocClickForSurveyMulti);
});
onBeforeUnmount(() => {
  document.removeEventListener('click', handleDocClickForPubMenu);
  document.removeEventListener('click', handleDocClickForSurveyMulti);
});

// 'YYYY-MM-DD'를 new Date()에 그대로 넣으면 UTC 자정으로 읽혀, 거래일(로컬 자정)과
// 9시간 어긋난다. 그 바람에 시작일 당일 거래가 통째로 빠지곤 했다 — 로컬 날짜로 직접 만든다.
const parseYmdLocal = (ymd: string, endOfDay = false) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return null;
  const [, y, mo, d] = m;
  return endOfDay
    ? new Date(Number(y), Number(mo) - 1, Number(d), 23, 59, 59, 999)
    : new Date(Number(y), Number(mo) - 1, Number(d));
};

// ===== 조건식 패널 위 '분포 내비게이터' =====
// 받아 온 자료를 평형·층·연식 구간으로 묶어 건수를 보여 주고, 누르면 그 구간으로 걸러 준다.
// 주의: 거래가 많은 구간 = 선호도가 높은 구간이 아니다(물량이 많아서일 수 있다).
//      그래서 '선호'가 아니라 건수와 비중만 적는다.
type NavBucket = { key: string; label: string; count: number };

/** 기간만 적용한 행 — 구간을 눌러도 다른 구간 숫자가 흔들리지 않게 한다 */
const navBaseRows = computed(() => publicRealTradeRows.value.filter((r) => {
  const d = parseContractToDate(r.contractDate);
  if (!d) return true;
  const start = publicStartDate.value ? parseYmdLocal(publicStartDate.value) : null;
  const end = publicEndDate.value ? parseYmdLocal(publicEndDate.value, true) : null;
  if (start && d < start) return false;
  if (end && d > end) return false;
  return true;
}));

/** 평형 구간 — 사다리(10/15/20/25/30평)와 같은 경계를 쓴다 */
const NAV_PYEONG_BANDS: Array<{ key: string; label: string; min: number | null; max: number | null }> = [
  // 10평 미만은 빌라에서 손에 꼽을 만큼이라 아래 칸에 합쳤다
  { key: 'p1', label: '~15평', min: null, max: 15 },
  { key: 'p2', label: '15~20평', min: 15, max: 20 },
  { key: 'p3', label: '20~25평', min: 20, max: 25 },
  // 30평 이상은 빌라에서 거의 없어 따로 칸을 두지 않는다.
  // 대신 마지막 칸을 열어 둬서 그 거래도 빠지지 않게 한다 (칸 수는 층·연식과 같은 4개).
  { key: 'p4', label: '25평~', min: 25, max: null },
];
const navPyeongBuckets = computed<NavBucket[]>(() =>
  NAV_PYEONG_BANDS.map((b) => ({
    key: b.key,
    label: b.label,
    count: navBaseRows.value.filter((r) => {
      const py = r.areaM2 / 3.305785;
      if (py <= 0) return false;
      if (b.min !== null && py < b.min) return false;
      if (b.max !== null && py >= b.max) return false;
      return true;
    }).length,
  })),
);

/** 층 구간 — 2~4층은 그대로, 5층 이상은 묶는다.
 *  1층은 빼 뒀다 — 빌라는 1층을 주차장으로 쓰는 집이 많아 거래가 거의 없다. */
const floorNumOf = (r: RealTradeMatchRow) => {
  const n = Number(String(r.floor ?? '').replace(/[^\d-]/g, ''));
  return Number.isFinite(n) ? n : NaN;
};
const NAV_FLOOR_BANDS = [2, 3, 4];
const navFloorBuckets = computed<NavBucket[]>(() => {
  const list: NavBucket[] = NAV_FLOOR_BANDS.map((f) => ({
    key: `f${f}`,
    label: `${f}층`,
    count: navBaseRows.value.filter((r) => floorNumOf(r) === f).length,
  }));
  list.push({
    key: 'f5',
    label: '5층↑',
    count: navBaseRows.value.filter((r) => floorNumOf(r) >= 5).length,
  });
  return list;
});

/** 연식 구간 — 건축년도 사다리와 같은 5년 단위 */
// 연도보다 '몇 년차'가 직관적이라 연차로 적는다 (내부 비교는 건축연도로 한다)
const NAV_YEAR_BANDS: Array<{ key: string; label: string; min: number | null; max: number | null }> = [
  // 5년 미만은 빌라 거래가 드물어 아래 칸에 합쳤다
  { key: 'y1', label: '~10년', min: THIS_YEAR - 10, max: null },
  { key: 'y2', label: '10~15년', min: THIS_YEAR - 15, max: THIS_YEAR - 11 },
  { key: 'y3', label: '15~20년', min: THIS_YEAR - 20, max: THIS_YEAR - 16 },
  { key: 'y4', label: '20년↑', min: null, max: THIS_YEAR - 21 },
];
const navYearBuckets = computed<NavBucket[]>(() =>
  NAV_YEAR_BANDS.map((b) => ({
    key: b.key,
    label: b.label,
    count: navBaseRows.value.filter((r) => {
      const y = r.buildYear ?? 0;
      if (!y) return false;
      if (b.min !== null && y < b.min) return false;
      if (b.max !== null && y > b.max) return false;
      return true;
    }).length,
  })),
);

/** 국토부 houseType 정리 — '연립다세대'처럼 섞여 들어오는 값을 둘로 모은다 */
const normalizeHouseType = (raw: string | undefined | null) => {
  const v = String(raw ?? '').replace(/\s/g, '');
  if (!v) return '';
  if (v.startsWith('연립')) return '연립';
  if (v.includes('다세대')) return '다세대';
  if (v.includes('연립')) return '연립';
  return '';
};
/** 각 줄에서 가장 많은 구간 — 파랗게 강조한다 */
const topKeyOf = (buckets: NavBucket[]) => {
  let best = '';
  let max = 0;
  buckets.forEach((b) => { if (b.count > max) { max = b.count; best = b.key; } });
  return best;
};
const navPyeongTop = computed(() => topKeyOf(navPyeongBuckets.value));
const navFloorTop = computed(() => topKeyOf(navFloorBuckets.value));
const navYearTop = computed(() => topKeyOf(navYearBuckets.value));

const navActive = ref({ pyeong: '', floor: '', year: '' });
const m2Of = (pyeong: number) => (pyeong * 3.305785).toFixed(2);

/** 평형 구간을 누르면 최소/최대 면적을 그 구간으로 채운다 (다시 누르면 전체) */
const pickNavPyeong = (key: string) => {
  const band = NAV_PYEONG_BANDS.find((b) => b.key === key);
  if (!band) return;
  if (navActive.value.pyeong === key) {
    navActive.value.pyeong = '';
    publicMinArea.value = '';
    publicMaxArea.value = '';
    return;
  }
  navActive.value.pyeong = key;
  publicMinArea.value = band.min === null ? '' : m2Of(band.min);
  publicMaxArea.value = band.max === null ? '' : m2Of(band.max);
};

/** 연식 구간을 누르면 건축년도 범위를 채운다 */
const pickNavYear = (key: string) => {
  const band = NAV_YEAR_BANDS.find((b) => b.key === key);
  if (!band) return;
  if (navActive.value.year === key) {
    navActive.value.year = '';
    publicMinBuildYear.value = '';
    publicMaxBuildYear.value = '';
    return;
  }
  navActive.value.year = key;
  publicMinBuildYear.value = band.min === null ? '' : String(band.min);
  publicMaxBuildYear.value = band.max === null ? '' : String(band.max);
};

/** 층 구간은 표 머리글의 층 필터(실제 값 체크박스)를 대신 채워 준다 */
const pickNavFloor = (key: string) => {
  if (navActive.value.floor === key) {
    navActive.value.floor = '';
    publicColFilters.value = { ...publicColFilters.value, floor: new Set<string>() };
    return;
  }
  navActive.value.floor = key;
  const want = (r: RealTradeMatchRow) =>
    key === 'f5' ? floorNumOf(r) >= 5 : floorNumOf(r) === Number(key.slice(1));
  const set = new Set<string>();
  navBaseRows.value.forEach((r) => { if (want(r)) set.add(rowValue(r, 'floor')); });
  publicColFilters.value = { ...publicColFilters.value, floor: set };
};

/** 위쪽 조건(기간·면적·건축연도)만 적용한 줄 — 머리글 거르기는 아직 안 건 상태 */
const pubRangeRows = computed(() => publicRealTradeRows.value.filter((r) => {
  const d = parseContractToDate(r.contractDate);
  if (publicStartDate.value && d) {
    const start = parseYmdLocal(publicStartDate.value);
    if (start && d < start) return false;
  }
  if (publicEndDate.value && d) {
    const end = parseYmdLocal(publicEndDate.value, true);
    if (end && d > end) return false;
  }
  const minA = parseFloat(publicMinArea.value);
  const maxA = parseFloat(publicMaxArea.value);
  if (Number.isFinite(minA) && minA > 0 && r.areaM2 < minA) return false;
  if (Number.isFinite(maxA) && maxA > 0 && r.areaM2 > maxA) return false;
  const minY = parseInt(publicMinBuildYear.value, 10);
  const maxY = parseInt(publicMaxBuildYear.value, 10);
  if (Number.isFinite(minY) && minY > 0 && (r.buildYear ?? 0) < minY) return false;
  if (Number.isFinite(maxY) && maxY > 0 && (r.buildYear ?? 9999) > maxY) return false;
  return true;
}));
/** 머리글 거르기를 건다. except 로 지정한 칸은 빼고 건다(그 칸의 보기 목록을 만들 때 쓴다) */
const applyColFilters = (rows: RealTradeMatchRow[], except?: PubCol) => rows.filter(
  (r) => PUB_COLS.every((col) => {
    if (col === except) return true;
    const sel = publicColFilters.value[col];
    if (sel.size === 0) return true;
    return sel.has(rowValue(r, col));
  }),
);
const filteredPublicTradeRows = computed(() => applyColFilters(pubRangeRows.value));


// 데이터 로드 후 자동 범위 채우기
const populatePublicRangeDefaults = (months = 12) => {
  const rows = publicRealTradeRows.value;
  if (rows.length === 0) {
    publicStartDate.value = '';
    publicEndDate.value = '';
    publicMinArea.value = '';
    publicMaxArea.value = '';
    publicMinBuildYear.value = '';
    publicMaxBuildYear.value = '';
    return;
  }
  const saved = savedPubFilter.value;
  if (saved) { applyPubFilter(saved); return; }
  // 첫 화면의 기간 창을 '기간선택 N개월' 버튼과 똑같이 맞춘다.
  // 예전에는 받아 온 자료의 최소·최대 날짜를 썼기 때문에, 버튼을 누르면 창이 달라져
  // 평균·평당가가 바뀌어 보였다.
  setPubMonths(months);
  // 면적·건축연도는 비워 둬서 '전체'로 시작한다
  publicMinArea.value = '';
  publicMaxArea.value = '';
  publicMinBuildYear.value = '';
  publicMaxBuildYear.value = '';
};
// 건수 박스 앞 — 기간선택 버튼을 눌렀으면 개월수를, 날짜를 직접 고쳤으면 그 기간을 보여준다
/** 소수점 두 자리에서 '자른다'(반올림하지 않는다). 자릿수는 항상 두 자리로 채워 줄을 맞춘다 */
/** 표 칸용 — '66.11 / 20.0' (단위는 머리글 '전용면적(㎡/평)'에 적어 폭을 아낀다) */
const areaWithPyeong = (v: number) => {
  if (!Number.isFinite(v) || v <= 0) return '-';
  return `${trunc2(v)} / ${(v / 3.305785).toFixed(1)}`;
};
/** 문자열로 들어온 면적('38.28', '38.28㎡', '38.28 (11.58)')도 같은 형태로 */
const areaTextWithPyeong = (raw: string | undefined | null) => {
  // 괄호 안에 평수가 같이 적힌 자료가 있어 '첫 번째 숫자'만 집는다
  const first = /\d+(?:\.\d+)?/.exec(String(raw ?? ''));
  const n = first ? Number(first[0]) : NaN;
  return Number.isFinite(n) && n > 0 ? areaWithPyeong(n) : (raw || '-');
};

// 연·월까지만 — 2025-09-27 → 25.09
const shortDate = (v: string) => (v ? v.slice(2, 7).replace(/-/g, '.') : '');
const publicRangeNote = computed(() => {
  if (pubMonthPreset.value) return `${pubMonthPreset.value}M`;
  const start = shortDate(publicStartDate.value);
  const end = shortDate(publicEndDate.value);
  if (start && end) return `${start}~${end}`;
  return start ? `${start}~` : end ? `~${end}` : '';
});

const publicTradeAvg = computed(() => {
  const nums = filteredPublicTradeRows.value.map((r) => r.price).filter((n) => n > 0);
  if (nums.length === 0) return NaN;
  return Math.round(nums.reduce((s, n) => s + n, 0) / nums.length);
});

/** 걸러진 거래의 평균 전용면적 (㎡) — 평균가와 짝지어야 평당가를 낼 수 있다 */
const publicAreaAvg = computed(() => {
  const list = filteredPublicTradeRows.value.map((r) => Number(r.areaM2) || 0).filter((v) => v > 0);
  return list.length > 0 ? list.reduce((a, b) => a + b, 0) / list.length : 0;
});
// 평균 평당가 — 금액 합계 ÷ 전용면적 합계(평). 면적이 큰 거래에 치우치지 않게 합계로 나눈다
const publicTradePyeongAvg = computed(() => {
  const rows = filteredPublicTradeRows.value.filter((r) => r.price > 0 && r.areaM2 > 0);
  if (rows.length === 0) return NaN;
  const priceSum = rows.reduce((sum, r) => sum + r.price, 0);
  const pyeongSum = rows.reduce((sum, r) => sum + r.areaM2 / 3.305785, 0);
  if (pyeongSum <= 0) return NaN;
  return Math.round(priceSum / pyeongSum);
});


// 가격정보 탭에서 늘 보이는 기준값 — 조건식 분석의 숫자를 견주어 읽을 때 쓴다.
// 사용승인은 날짜 전체 대신 '08년(18년차)'로 줄여 한 줄에 담는다.
/** 사건번호 줄에 붙는 한 줄 기준값 — '66.11㎡ · 2008년' */
const headMetaLine = computed(() => headMetaLineOf(auction.value, THIS_YEAR));
/** 앱 고정카드 — 웹 고정카드와 같은 줄(2026-11-13 사용자): 연차 · 면적. 아파트는 '공급(전용) 공급㎡ (전용)' + 오른쪽 ↻ 평 / ㎡ 단추, 빌라는 '전용 ㎡/평' */
const appHeadMeta = computed(() => {
  const a = auction.value; if (!a) return '';
  const yearOnly = headMetaLineOf({ ...a, buildingAreaM2: 0 }, THIS_YEAR);
  const areaOnly = headMetaLineOf({ ...a, approvalDate: '', buildingHeader: { ...(a.buildingHeader ?? {}), approvalDate: '' } } as typeof a, THIS_YEAR);
  const ex = Number(a.buildingAreaM2) || 0;
  const aptArea = isApartment.value && ex > 0 ? aptAreaText(mySupplyM2.value || null, ex, areaUnit.value) : '';
  const areaText = isApartment.value ? (aptArea && !/^전용/.test(aptArea) ? `공급(전용) ${aptArea}` : aptArea) : (areaOnly ? `전용 ${areaOnly}` : '');
  return [yearOnly, areaText].filter(Boolean).join(' · ');
});

const formatWonSimple = (n: number) =>
  Number.isFinite(n) && n > 0 ? n.toLocaleString('ko-KR') : '-';

// 실거래 비교 대상 종류 — 물건이 다세대/연립이면 연립다세대 자료만 본다.
// 국토부 실거래가 공개시스템도 연립다세대를 한 묶음으로 제공한다(도시형생활주택 포함).
const publicTradeType = computed<'apt' | 'villa' | 'officetel'>(() => {
  const t = (auction.value?.propertyType ?? '').replace(/\s/g, '');
  if (/아파트/.test(t)) return 'apt';
  if (/오피스텔/.test(t)) return 'officetel';
  return 'villa';
});

/** 국토부 API에 넘기는 종류를 사람이 읽는 말로 */
const publicTradeTypeLabel = computed(() => (
  { apt: '아파트', villa: '연립다세대', officetel: '오피스텔' }[publicTradeType.value]
));

const fetchPublicTradeRows = async (opts?: { months?: number; keepFilters?: boolean }) => {
  if (!auction.value || fetchingPublicTrade.value) return;
  fetchingPublicTrade.value = true;
  try {
    const region = await resolveRegionFromAddress(auction.value.address);
    if (!region) return;
    publicRealTradeSigungu.value = region.sigungu ?? '';
    publicRealTradeDong.value = region.dong ?? '';
    const months = opts?.months ?? 12;
    // 같은 동·같은 종류·같은 기간이면 누가 열든 결과가 같다 — 하루 동안 모아 둔 값을 쓴다
    const result = await cached(
      'cacheDongTrades',
      cacheKey(region.lawdCd5, region.dong, publicTradeType.value, months, DONG_TRADE_CACHE_VER),
      CACHE_TTL.trades,
      () => fetchRealTradeAverage({
        lawdCd5: region.lawdCd5,
        dong: region.dong,
        // 면적으로 미리 거르지 않는다 — 패널 안에 면적 필터가 따로 있고 기본은 '전체'다.
        propertyType: publicTradeType.value,
        months,
      }),
      (r) => Number.isFinite(r.average) && (r.matchedRows?.length ?? 0) > 0,
    );
    if (Number.isFinite(result.average)) {
      publicRealTradeRows.value = result.matchedRows ?? [];
      publicRealTradeDong.value = result.dongLabel ?? region.dong ?? '';
      publicTradeWarning.value = result.error ?? '';
      pubDirectCount.value = result.directCount ?? 0;
      pubDirectRows.value = result.directRows ?? [];
      pubCancelledRows.value = result.cancelledRows ?? [];
      if (!opts?.keepFilters) populatePublicRangeDefaults(opts?.months ?? 12);
      stampPublicTradeUpdate();
    } else {
      publicTradeWarning.value = result.error ?? '';
    }
  } catch (err) {
    // 조용히 삼키면 '조회 중…'만 사라지고 왜 비었는지 알 수 없다
    const aborted = err instanceof DOMException && err.name === 'AbortError';
    publicTradeWarning.value = aborted
      ? '국토부 응답이 없어 끊었습니다 — 잠시 뒤 다시 조회해 주세요.'
      : userMessage(err, '조회하지 못했습니다. 잠시 뒤 다시 해 주세요.');
  } finally {
    fetchingPublicTrade.value = false;
  }
};

// 조건식 패널의 '검색' — 고른 기간으로 다시 조회하되 면적·연도 선택은 그대로 둔다
// 수요공급의 12개월 거래량 — 동 전체 다세대·연립 1년치 건수를 따로 센다.
// 가격정보 rows는 면적(±10%)으로 걸러져 있어 그대로 쓰면 적게 나온다.
const fetchDeal12mCount = async () => {
  const target = auction.value;
  if (!target?.address) return;
  deal12mState.value = 'fresh';
  const fail = () => {
    deal12mState.value = 'failed';
    deal12mAuto.value = 0;
    deal12mDirect.value = 0;
    deal12mCancelled.value = 0;
    deal12mUpdatedAt.value = '';
  };
  try {
    const region = await resolveRegionFromAddress(target.address);
    if (!region) { fail(); return; }
    const got = await cachedEntryOrStale(
      'cacheDongTrades',
      cacheKey(region.lawdCd5, region.dong, publicTradeType.value, 12, DONG_TRADE_CACHE_VER),
      CACHE_TTL.trades,
      () => fetchRealTradeAverage({
        lawdCd5: region.lawdCd5,
        dong: region.dong,
        propertyType: publicTradeType.value,
        months: 12,
      }),
      (r) => Number.isFinite(r.average) && (r.matchedRows?.length ?? 0) > 0,
      // 거래량은 날마다 쌓인다 — 한 달 넘은 값은 지금 값이라 할 수 없다
      30 * 24 * 60 * 60 * 1000,
    );
    if (!got.value) { fail(); return; }
    deal12mState.value = got.state;
    const result = got.value;
    // 이 숫자가 언제 받아 온 것인지 말풍선에 적는다 — 캐시를 읽었으면 '그때 받은 시각'이다
    deal12mUpdatedAt.value = updateStamp(got.savedAt);
    // 동으로 못 좁히고 시군구 전체로 넓어졌으면 그 동의 수가 아니다 — 자동 입력하지 않는다
    deal12mAuto.value = result.fallbackUsed ? 0 : (result.matchedRows?.length ?? 0);
    // 뺀 건수도 적어 둔다 — 가격정보 탭의 숫자와 맞춰 보면 검증이 된다
    deal12mDirect.value = result.fallbackUsed ? 0 : (result.directCount ?? 0);
    deal12mCancelled.value = result.fallbackUsed ? 0 : (result.cancelledCount ?? 0);
  } catch {
    fail();
  }
};

/** 조회 조건을 처음 상태로 — 기간 12개월, 면적·건축년도 전체.
 *  내비게이터로 걸어 둔 구간(평형·층·연식)도 같이 푼다. 그 칸들이
 *  아래 조건을 채운 장본인이라, 조건만 비우면 칸만 눌린 채로 남는다. */
const resetPublicFilters = () => {
  // 적어 둔 조건도 같이 지운다 — 남겨 두면 다음에 열 때 되살아나 되돌린 뜻이 없어진다
  setMktVal(PUB_FILTER_KEY, '');
  pubFilterApplied.value = true;
  void persistSurvey();
  populatePublicRangeDefaults(12);
  navActive.value = { pyeong: '', floor: '', year: '' };
  publicColFilters.value = { ...publicColFilters.value, floor: new Set<string>() };
  // 표 안에서 찾던 말도 같이 지운다 — 조건은 처음인데 줄만 줄어 있으면 비어 보인다
  pubSearch.value = '';
};

const searchPublicTrades = async () => {
  await fetchPublicTradeRows({ months: pubMonthPreset.value || 12, keepFilters: true });
  // 검색을 누른 사람은 결과를 보려는 것이다 — 정상거래 목록을 펴 둔다
  pubTableCollapsed.value = false;
  pubDirectCollapsed.value = true;
  pubCancelledCollapsed.value = true;
};

// 낙찰일·매도일 — 편집 모드와 상관없이 바로 적는다
// 중요도 별 — 선정물건 목록의 별과 같은 priority 값. 1→2→3→빈 별 순으로 돈다
const priority = computed(() => auction.value?.priority ?? 0);
const cyclePriority = async () => {
  if (!auction.value) return;
  auction.value.priority = (priority.value + 1) % 4;
  await store.saveAuction(auction.value);
};
/** 날짜 칸이 좁다 — 앞의 '20' 을 떼어 '26-10-14' 로 적는다 */
const shortYmd = (d?: string) => (d && /^\d{4}[-./]/.test(d) ? d.slice(2) : (d ?? ''));
const setProfitDate = async (key: 'wonDate' | 'sellDate' | 'balanceDueDate', value: string) => {
  if (!auction.value) return;
  // 맞지 않는 날짜는 적지 않는다 — 낙찰일은 매각기일 그날, 잔금기한은 낙찰일 뒤 (utils/auctionDates)
  const err = key === 'wonDate' ? wonDateError(auction.value, value) : key === 'balanceDueDate' ? balanceDueError(auction.value, value) : '';
  if (err) {
    confirmBox.value = { title: '맞지 않는 날짜입니다', desc: err, okLabel: '확인', skipKey: '', tone: 'calm', alertOnly: true, icon: 'warn', run: () => {} };
    return;
  }
  const target = auction.value;
  // 낙찰 전 물건에서 입찰일을 매각기일과 같은 날로 고르면 적어 둔 값을 비운다 — 입찰일은 곧 매각기일(칸은 매각기일을 보여 주고, 일정에도 '낙찰일'이 따로 서지 않는다)
  const sameAsSale = key === 'wonDate' && !!ymdOf(value) && ymdOf(value) === ymdOf(target.eventDate) && !['낙찰', '매도'].includes(bidStageOf(target));
  const apply = async () => { target[key] = sameAsSale ? '' : value; await store.saveAuction(target); };
  // 묻고 바꾼다 — 매각기일과 다른 날(막지 않는 시험 기간) · 추정 예정일이던 잔금기한은 확인을 눌러야 바뀐다. 취소하면 그대로
  const ask = key === 'wonDate'
    ? { title: '입찰일과 다른 날짜입니다', desc: wonDateWarning(target, value) }
    : key === 'balanceDueDate'
      ? { title: '잔금기한은 추정 예정일입니다', desc: balanceDueNotice(target, value) }
      : null;
  if (ask?.desc) {
    confirmBox.value = { title: ask.title, desc: ask.desc, okLabel: '확인', skipKey: '', tone: 'calm', icon: 'warn', run: apply };
    return;
  }
  await apply();
};
const profitDateTarget = ref<'' | 'wonDate' | 'sellDate' | 'balanceDueDate'>('');
const profitDateValue = computed<string>({
  get: () => {
    const key = profitDateTarget.value;
    if (!key || !auction.value) return '';
    // 낙찰일이 비었으면 매각기일에서 휠을 연다 (BUG-0012)
    if (key === 'wonDate') return auction.value.wonDate || auction.value.eventDate || '';
    // 잔금기한이 비었으면 예정일(낙찰일 + 45일)에서 휠을 연다
    if (key === 'balanceDueDate') return balanceDueOf(auction.value).date;
    return auction.value[key] ?? '';
  },
  set: (value) => {
    const key = profitDateTarget.value;
    if (key) void setProfitDate(key, value);
  },
});

// 값 복사 (앱에서는 Capacitor 클립보드)
const copiedMsg = ref('');
const copiedTone = ref<'info' | 'success' | 'error'>('success');
/** 짧은 알림 — 앱 공통 토스트로 띄운다 */
const flashToast = (text: string, tone: 'info' | 'success' | 'error' = 'success') => {
  copiedTone.value = tone;
  copiedMsg.value = text;
  window.setTimeout(() => { copiedMsg.value = ''; }, 1600);
};
// 입찰 진행상황(대기/입찰) 알약은 예상수익분석 머리줄에서 뺐다.
// 입찰진행은 상단 단계 메뉴와 선정물건 카드의 알약에서 켜고 끈다 — 한 가지 길만 둔다.

/** 주소 복사 — 표에서는 주소가 잘려 보이므로 복사한 전체 주소를 토스트 윗줄에 같이 보여 준다 */
const copyAddressText = async (address: string) => {
  const value = String(address ?? '').trim();
  if (!value) return;
  try {
    if (Capacitor.isNativePlatform()) await Clipboard.write({ string: value });
    else await navigator.clipboard.writeText(value);
    flashToast(`${value}\n복사되었습니다.`, 'success');
  } catch {
    flashToast('복사에 실패했습니다.', 'error');
  }
};

const copyText = async (text: string) => {
  const value = String(text ?? '').trim();
  if (!value) return;
  try {
    if (Capacitor.isNativePlatform()) await Clipboard.write({ string: value });
    else await navigator.clipboard.writeText(value);
    flashToast('복사되었습니다.', 'success');
  } catch {
    flashToast('복사에 실패했습니다.', 'error');
  }
};

// 기간 필터 — 3/6/12개월 버튼과 휠 달력
const pubMonthPreset = ref(12); // 기본 12개월
const pubDateTarget = ref<'' | 'start' | 'end'>('');
const pubDateValue = computed({
  get: () => (pubDateTarget.value === 'start' ? publicStartDate.value : pubDateTarget.value === 'end' ? publicEndDate.value : ''),
  set: (value: string) => {
    if (pubDateTarget.value === 'start') publicStartDate.value = value;
    if (pubDateTarget.value === 'end') publicEndDate.value = value;
    pubMonthPreset.value = 0;
  },
});
const setPubMonths = (months: number) => {
  const end = new Date();
  const start = new Date();
  start.setMonth(start.getMonth() - months);
  const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  publicStartDate.value = fmt(start);
  publicEndDate.value = fmt(end);
  pubMonthPreset.value = months;
};

/** 조회 창을 '오늘 기준 12개월' 로 바로잡았다. 캐시에 남은 옛 숫자(한 달 모자란 값)가
 *  하루 동안 그대로 보이지 않도록 열쇠에 표를 달아 둔다. 창을 또 손보면 이 수를 올린다. */
const DONG_TRADE_CACHE_VER = 'w3'; // w3 — 실거래에 직거래를 넣었다(계약해제만 뺌)

// 국토부 실거래가 — 마지막으로 불러오거나 검색 조건을 바꾼 시각
const publicTradeUpdatedAt = ref('');
// 일부 월 조회가 실패하면 건수가 조용히 적게 나온다 — 숨기지 말고 알린다
const publicTradeWarning = ref('');
// 검색 결과 표 — 머리줄(구분)만 남기고 접어 둔다. 기본은 접힘.
// 정상거래는 들어오자마자 보여 준다 — 매번 눌러 펴야 했다
const pubTableCollapsed = ref(false);
// 실거래 중 직거래 — 실거래 목록 · 집계에 들어 있고, 몇 건인지 따로 펼쳐 본다
const pubDirectCount = ref(0);
const pubDirectRows = ref<RealTradeMatchRow[]>([]);
const filteredDirectRows = computed(() => pubDirectRows.value);
// 집계에서 뺀 계약해제 건 — 따로 펼쳐 본다
const pubCancelledRows = ref<RealTradeMatchRow[]>([]);
const filteredCancelledRows = computed(() => pubCancelledRows.value);
const pubCancelledCollapsed = ref(true);
const pubDirectCollapsed = ref(true);

// === 검색리스트 안에서 찾기 ===
// 선정물건리스트의 검색창과 같은 방식 — 한 칸에 적으면 줄 전체를 훑는다.
// 머리글 ▼ 거르기와는 역할이 다르다. 거르기는 '조건'이라 평균·③ 조건분석까지
// 바뀌지만, 이 검색은 '찾기'라 보이는 줄만 줄인다. 찾다가 결론이 흔들리면 안 된다.
const pubSearch = ref('');
/** 띄어쓰기·대소문자는 무시한다 — '검암동 493' 과 '검암동493' 이 같이 걸리게 */
const squish = (v: string) => v.replace(/\s+/g, '').toLowerCase();
/** 한 줄에서 찾을 수 있는 글자 모음. 화면에 보이는 모양과 날 값을 둘 다 담는다 —
 *  '146,000,000' 으로도 '146000000' 으로도 찾을 수 있어야 한다. */
const pubRowHaystack = (r: RealTradeMatchRow) => squish([
  r.contractDate ?? '',
  formatWonSimple(r.price), String(r.price ?? ''),
  areaWithPyeong(r.areaM2), String(r.areaM2 ?? ''),
  normalizeHouseType(r.houseType),
  r.buildYear ? String(r.buildYear) : '', buildYearAge(r.buildYear),
  r.floor ?? '',
  rowAddress(r),
].join(' '));
/** 적은 말과, 쉼표를 뺀 말 — 둘 중 하나만 걸려도 찾은 것으로 본다 */
const pubSearchKeys = computed(() => {
  const q = squish(pubSearch.value);
  if (!q) return [];
  const bare = q.replace(/,/g, '');
  return bare === q ? [q] : [q, bare];
});
const pubSearchHit = (r: RealTradeMatchRow) => {
  const keys = pubSearchKeys.value;
  if (keys.length === 0) return true;
  const hay = pubRowHaystack(r);
  return keys.some((k) => hay.includes(k));
};
const shownPubRows = computed(() => filteredPublicTradeRows.value.filter(pubSearchHit));
const shownDirectRows = computed(() => filteredDirectRows.value.filter(pubSearchHit));
const shownCancelledRows = computed(() => filteredCancelledRows.value.filter(pubSearchHit));
/** 세 표를 통틀어 몇 줄이 걸렸나 — 지금 접혀 있는 표에서 걸린 것도 세어 준다 */
const pubSearchCount = computed(() => (
  shownPubRows.value.length + shownDirectRows.value.length + shownCancelledRows.value.length
));
// 둘을 동시에 펼치면 서로 가려 눌러도 반응이 없는 것처럼 보인다 — 하나만 열리게 한다
// 셋 중 하나만 펼친다 — 두 표가 겹쳐 뜨면 어느 쪽 숫자인지 헷갈린다
const toggleTradeList = () => {
  pubTableCollapsed.value = !pubTableCollapsed.value;
  if (!pubTableCollapsed.value) { pubDirectCollapsed.value = true; pubCancelledCollapsed.value = true; }
};
const toggleDirectList = () => {
  pubDirectCollapsed.value = !pubDirectCollapsed.value;
  if (!pubDirectCollapsed.value) { pubTableCollapsed.value = true; pubCancelledCollapsed.value = true; }
};
const toggleCancelledList = () => {
  pubCancelledCollapsed.value = !pubCancelledCollapsed.value;
  if (!pubCancelledCollapsed.value) { pubTableCollapsed.value = true; pubDirectCollapsed.value = true; }
};
const stampPublicTradeUpdate = () => {
  const d = new Date();
  publicTradeUpdatedAt.value = updateStamp(d);
};

// 검색 조건을 바꾸면 UPDATE 시각을 다시 찍는다
watch(
  [publicStartDate, publicEndDate, publicMinArea, publicMaxArea, publicMinBuildYear, publicMaxBuildYear, publicColFilters],
  () => { if (publicTradeUpdatedAt.value) stampPublicTradeUpdate(); },
  { deep: true },
);

const fetchedAuctionId = ref<string | null>(null);
watch(
  () => auction.value?.id,
  (id) => {
    if (!id || fetchedAuctionId.value === id) return;
    fetchedAuctionId.value = id;
    // 급한 것부터 — 단지 전체(2년치 × 매매/전월세 = 50번 호출)를 먼저 던지면 이 둘이 밀려서 실패한다
    // 손품분석(웹 시장분석)은 본건사진 · 입지/개별성만 쓴다 — 가격정보 10년치 · 건축물대장을 뒤에서 받으면
    // 탭을 옮겨도 멈추지 않고 시세조사 조회와 같은 길을 막는다. 입지등수에 쓰는 주변환경만 받는다
    if (sonpumMode) {
      void Promise.resolve().then(() => fetchNearbyForAuction());
      // 손품결론 탭을 열 때 한 번 — 시세조사 조회와 길이 겹치지 않게 그때만 받는다
      // 마지막에 손품결론을 보고 나갔으면 immediate 콜백이 watch() 가 끝나기 전에 돈다 —
      // 그때 stop 은 아직 없어 'Cannot access before initialization' 이 났다 (BUG-0005). 끝난 뒤에 끊는다
      let concLoaded = false;
      let stop: (() => void) | undefined;
      stop = watch(() => sonpumTab?.value, (t) => {
        if (t !== 'conc' || concLoaded) return;
        concLoaded = true; stop?.();
        void (async () => { await fetchDeal12mCount(); await fetchDongUnits(); })();
      }, { immediate: true });
      if (concLoaded) stop();
      return;
    }
    void (async () => {
      await fetchPublicTradeRows();
      await fetchDeal12mCount();
      await fetchDongUnits();
      void fetchOfficialPrice();
      // 입지등수 자동값이 주변환경(도보 거리)을 쓴다 — 가장 뒤에서 조용히 받아 둔다
      void fetchNearbyForAuction();
      void loadSamePlaceTrades();
    })();
  },
  { immediate: true },
);


// === 주변환경 (Kakao Local API) ===
const nearbyEnv = ref<NearbyEnvironment | null>(null);
/** 선정물건 주소 좌표(주변시설 받을 때 찾은 것) — 실거래 조회 지역에 좌표가 없을 때 입지비교 반경 · 지도 기준점으로 쓴다(2026-12-05) */
const myGeoPt = ref<{ lat: number; lng: number } | null>(null);
const fetchingNearby = ref(false);

const fetchNearbyForAuction = async () => {
  console.log('[Nearby] called');
  const a = auction.value;
  if (!a) { console.log('[Nearby] no auction'); return; }
  if (fetchingNearby.value) { console.log('[Nearby] already fetching'); return; }
  const addr = a.roadAddress || a.address;
  if (!addr) {
    console.log('[Nearby] no address');
    return;
  }
  fetchingNearby.value = true;
  try {
    console.log('[Nearby] geocoding:', addr);
    const point = await geocodeAddress(addr);
    console.log('[Nearby] geocode result:', point ? `${point.lat},${point.lng}` : 'NULL');
    if (!point) return;
    myGeoPt.value = { lat: point.lat, lng: point.lng };
    console.log('[Nearby] fetching env at', point.lat, point.lng);
    const result = await fetchNearbyEnvironment(point.lat, point.lng, 1000);
    const counts = Object.fromEntries(Object.entries(result).map(([k, v]) => [k, (v as unknown[]).length]));
    console.log('[Nearby] counts:', JSON.stringify(counts));
    nearbyEnv.value = result;
  } catch (e) {
    console.log('[Nearby] error:', e instanceof Error ? `${e.name}: ${e.message}` : String(e));
  } finally {
    fetchingNearby.value = false;
  }
};

/** 앱 수익분석 표는 늘 열려 있다(편집 단추를 뺐다, 2026-11-09) — 값이 실제로 바뀌면 손을 멈출 때 적는다(아래 profitKey 감시) */
const profitAlwaysOpen = !webEmbed;
const editingProfit = ref(profitAlwaysOpen);

const apprValue = computed(() => auction.value?.metrics.appraisalValue ?? 0);
// 입찰보증금 — PDF 값이 있으면 그걸, 없으면 최저가의 10%
const bidDeposit = computed(
  () => auction.value?.metrics?.depositValue || Math.round((auction.value?.metrics?.minimumBidValue ?? 0) * 0.1),
);

// === 산정표 ===
// 'B안이면 얼마' 를 보려면 표가 한 벌 더 있어야 한다. A안은 물건에 바로 붙어 있는
// 값을 쓰고, 더 만든 표는 auction.bidScenarios 에 한 벌씩 들어간다.
// 감정가·최저가·보증금은 물건의 사실이라 모든 표가 같이 쓴다 — 표마다 다른 건
// 입찰가·비용·매도가다. 계산은 전부 '표 한 벌(sc)'을 받아서 한다. 표가 늘어도 식은 하나다.
type ProfitScenario = {
  label: string;
  /** 입찰가를 담은 그릇 — A안은 물건의 metrics 그대로다 */
  bid: { myBidValue: number };
  sale: { expectedSaleValue: number; expectedSaleValue2?: string };
  cost: BidCostAnalysis;
  /** 더 만든 표인가 — A안은 지울 수 없다 */
  extra: boolean;
};
const PROFIT_LABELS = ['A안', 'B안', 'C안', 'D안'];
const PROFIT_MAX = PROFIT_LABELS.length;
const profitScenarios = computed<ProfitScenario[]>(() => {
  const a = auction.value;
  if (!a) return [];
  const list: ProfitScenario[] = [
    { label: PROFIT_LABELS[0], bid: a.metrics, sale: a, cost: a.bidCost, extra: false },
  ];
  (a.bidScenarios ?? []).forEach((s, i) => {
    list.push({ label: PROFIT_LABELS[i + 1] ?? `${i + 2}안`, bid: s, sale: s, cost: s.bidCost, extra: true });
  });
  return list;
});

/** 돈이 나가는 순서 칸의 금액 — 0 도 '0원' 으로 적는다 (빈 줄처럼 보이면 안 된다) */
/** 계산 공식에 쓰는 숫자 — 0 도 '-' 가 아닌 0 으로 */
/** % 를 소수 둘째 자리까지 — 1.10 */
const fmtPctPlain = (n: number) => (Number.isFinite(n) ? n.toFixed(2) : '0.00');
const fmtN = (n: number) => Math.round(n || 0).toLocaleString('ko-KR');
const cashMoney = (n: number) => `${Math.round(n || 0).toLocaleString('ko-KR')}원`;

/** 돈이 나가는 순서 — 표의 값을 '언제 얼마' 로 다시 묶는다 (새로 적는 값은 없다) */
const scCashOut = (sc: ProfitScenario) => buildCashOutPlan({
  bid: scBid(sc),
  minPrice: auction.value?.metrics.minimumBidValue ?? 0,
  deposit: auction.value?.metrics.depositValue,
  loan: sc.cost?.loanAmount ?? 0,
  acquisitionTax: sc.cost?.acquisitionTaxAmount ?? 0,
  legalCost: sc.cost?.legalCostAmount ?? 0,
  eviction: sc.cost?.evictionCost ?? 0,
  repair: sc.cost?.repairCost ?? 0,
  arrears: sc.cost?.arrearsFee ?? 0,
  advertising: scAdvertising(sc),
  interest3m: sc.cost?.interestAmount ?? 0,
  midRepayment: sc.cost?.midRepaymentAmount ?? 0,
  brokerage: sc.cost?.brokerageAmount ?? 0,
  salePrice: scSale(sc),
  incomeTax: Math.round(scTransferTax(sc)),
  localTax: Math.round(scLocalTax(sc)),
  balanceDue: shortYmd(auction.value?.balanceDueDate),
});

const scBid = (sc: ProfitScenario) => sc.bid.myBidValue || auction.value?.metrics.minimumBidValue || 0;
/** 입찰가가 이번 회차 최저가보다 낮음 — 최저가 미만은 무효 입찰 (BUG-0003) */
const scBelowMin = (sc: ProfitScenario) => {
  const min = currentMinBidOf(auction.value);
  return sc.bid.myBidValue > 0 && min > 0 && sc.bid.myBidValue < min;
};
/** 입찰가 비중 — 감정가 대비 내 입찰가 */
const scBidPct = (sc: ProfitScenario) => (apprValue.value > 0 ? (scBid(sc) / apprValue.value) * 100 : 0);
// 광고비의 3.3%는 원천징수라 떼서 세무서에 내는 돈 — 지출 총액은 그대로다
const scAdvertising = (sc: ProfitScenario) => sc.cost?.advertisingCost ?? 0;
// 필요경비합계: 대출 제외, 취득세/법무비/이자/중도상환/매도중개료/미납관리비/수리비/명도비/광고비 합산
const scTotalCosts = (sc: ProfitScenario) => {
  const c = sc.cost;
  if (!c) return 0;
  return (c.acquisitionTaxAmount ?? 0)
    + (c.legalCostAmount ?? 0)
    + (c.interestAmount ?? 0)
    + (c.midRepaymentAmount ?? 0)
    + (c.brokerageAmount ?? 0)
    + (c.arrearsFee ?? 0)
    + (c.repairCost ?? 0)
    + (c.evictionCost ?? 0)
    + scAdvertising(sc);
};
const scSale = (sc: ProfitScenario) => sc.sale.expectedSaleValue ?? 0;
/** 예비 매도가 — 적어 두기만 하는 값이다. 어떤 계산에도 쓰지 않는다 */
/** 매도가 옆 자유 입력칸. 예전에 숫자 칸이던 때의 0 은 빈칸으로 본다 */
/** 입금가 메모 — 숫자만이면 천 단위 쉼표(웹 숫자 규칙). 글자를 섞어 적은 메모는 그대로 */
const altGroup = (v: string) => (/^[\d,]+$/.test(v) ? v.replace(/,/g, '').replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',') : v);
const scSaleAlt = (sc: ProfitScenario) => {
  // 예전에 숫자 칸이던 때 저장된 0 도 들어올 수 있어 문자로 맞춰 본다
  const v = String(sc.sale.expectedSaleValue2 ?? '');
  if (v === '0') return '';
  return webEmbed ? altGroup(v) : v;
};
const scSetSaleAlt = (sc: ProfitScenario, value: string) => { sc.sale.expectedSaleValue2 = value; };
/** 웹 — 적는 중에도 쉼표를 끼우고, 커서는 '왼쪽 숫자 몇 개' 자리로 되돌린다(FormattedNumberInput 과 같은 방식) */
const scTypeSaleAlt = (sc: ProfitScenario, ev: Event) => {
  const el = ev.target as HTMLInputElement;
  let v = el.value;
  if (webEmbed && /^[\d,]*$/.test(v)) {
    const left = v.slice(0, el.selectionStart ?? v.length).replace(/\D/g, '').length;
    const g = altGroup(v);
    if (g !== v) {
      el.value = g;
      let i = 0; let seen = 0;
      while (i < g.length && seen < left) { if (/\d/.test(g[i])) seen += 1; i += 1; }
      el.setSelectionRange(i, i);
    }
    v = g;
  }
  scSetSaleAlt(sc, v);
};
const scGain = (sc: ProfitScenario) => scSale(sc) - scBid(sc) - scTotalCosts(sc);
const scLocalTaxRate = (sc: ProfitScenario) => sc.cost?.localTaxRate ?? 10;

/** 세율·누진공제는 사업소득금액이 걸리는 구간에서 저절로 서지만,
 *  구간을 달리 보거나 다른 소득과 합산할 때가 있어 손으로도 고칠 수 있게 둔다. */
// 0 은 '안 적었다' 로 본다 — 구간이 바뀌어도 0 이 남아 공제를 먹어 버리면
// 세금이 조용히 많아진다. 6% 구간의 공제는 어차피 0 이라 잃는 것도 없다.
const scTaxRate = (sc: ProfitScenario) => sc.cost?.incomeTaxRateManual || taxRateOf(scGain(sc));
const scTaxDeduct = (sc: ProfitScenario) => sc.cost?.incomeTaxDeduct || taxDeductOf(scGain(sc));
const scTransferTaxAuto = (sc: ProfitScenario) => incomeTaxOf(scGain(sc), scTaxRate(sc), scTaxDeduct(sc));
const scBracket = (sc: ProfitScenario) => (scGain(sc) <= 0 ? '-' : `${scTaxRate(sc)}%`);
const scDeductionText = (sc: ProfitScenario) => {
  const d = scTaxDeduct(sc);
  return d > 0 ? `${Math.round(d / 10_000).toLocaleString('ko-KR')}만` : '';
};
/** 고칠 수 있는 것은 세율과 누진공제뿐이다 — 세액은 여기서 따라 셈한다 */
const scSetTaxRate = (sc: ProfitScenario, raw: string) => {
  const pct = parseFloat(raw);
  if (!Number.isFinite(pct)) return;
  sc.cost.incomeTaxRateManual = pct;
};
const scSetTaxDeduct = (sc: ProfitScenario, raw: string) => {
  const man = parseFloat(String(raw).replace(/[^\d.-]/g, ''));
  if (!Number.isFinite(man)) return;
  // 0 은 비운 것으로 둔다 — 구간의 기본 공제로 돌아간다
  sc.cost.incomeTaxDeduct = man > 0 ? Math.round(man * 10_000) : undefined;
};
/** 세액은 늘 과세표준에서 셈한다 — 손으로 덮어쓸 수 없는 값이다.
 *  (고칠 수 있는 것은 세율·누진공제·지방세율이고, 금액은 거기서 따라온다) */
const scTransferTax = (sc: ProfitScenario) => scTransferTaxAuto(sc);
const scLocalTax = (sc: ProfitScenario) => localTaxOf(scTransferTax(sc), scLocalTaxRate(sc));
const scAfterTaxProfit = (sc: ProfitScenario) => afterTaxProfitOf(scGain(sc), scTransferTax(sc), scLocalTax(sc));
const scNetInvestment = (sc: ProfitScenario) => scBid(sc) - (sc.cost?.loanAmount ?? 0) + scTotalCosts(sc);
const scTotalInvest = (sc: ProfitScenario) => scBid(sc) + scTotalCosts(sc);
const scAfterTaxRate = (sc: ProfitScenario) => (
  scNetInvestment(sc) > 0 ? (scAfterTaxProfit(sc) / scNetInvestment(sc)) * 100 : 0
);
/** 입찰가를 이만큼 썼다면 세후 순이익이 얼마가 되나 — 화면의 식을 그대로 옮긴 것이다.
 *  입찰가가 바뀔 때 따라 바뀌는 건 취득세뿐이고(비율로 묶여 있다), 대출·중도상환·이자·
 *  중개료는 대출금과 매도가에 묶여 있어 그대로다. */
const scProfitAtBid = (sc: ProfitScenario, bid: number) => {
  const c = sc.cost;
  if (!c) return 0;
  // 01~05 는 입찰가를 바꿔도 그대로(2026-12-01 사용자) — 취득세도 적힌 금액으로
  const costs = (c.acquisitionTaxAmount ?? Math.round((bid * ACQ_TAX_DEFAULT_RATE) / 100))
    + (c.legalCostAmount ?? 0)
    + (c.interestAmount ?? 0)
    + (c.midRepaymentAmount ?? 0)
    + (c.brokerageAmount ?? 0)
    + (c.arrearsFee ?? 0)
    + (c.repairCost ?? 0)
    + (c.evictionCost ?? 0)
    + (c.advertisingCost ?? 0);
  const gain = scSale(sc) - bid - costs;
  if (gain <= 0) return gain;
  // 세금 셈은 표와 같은 길을 쓴다 (services/profitMath)
  const tax = incomeTaxOf(gain, c.incomeTaxRateManual || taxRateOf(gain), c.incomeTaxDeduct || taxDeductOf(gain));
  return afterTaxProfitOf(gain, tax, localTaxOf(tax, c.localTaxRate ?? 10));
};
/** 세후 순이익을 적으면 그만큼 남기려면 입찰가를 얼마로 써야 하는지 거꾸로 푼다.
 *  입찰가가 오르면 순이익은 줄기만 해서(단조) 반씩 좁혀 가며 찾는다. */
const scSetAfterTaxProfit = (sc: ProfitScenario, value: number | string) => {
  const target = Number(String(value).replace(/[^\d.-]/g, '')) || 0;
  if (!sc.cost) return;
  let lo = 0;
  let hi = Math.max(scSale(sc), apprValue.value) * 2;
  if (hi <= 0) return;
  // 목표가 너무 커서 입찰가 0 으로도 못 미치면 더 줄일 방법이 없다
  if (scProfitAtBid(sc, 0) < target) { sc.bid.myBidValue = 0; return; }
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    if (scProfitAtBid(sc, mid) >= target) lo = mid; else hi = mid;
  }
  sc.bid.myBidValue = Math.round(lo);
};
/** 목표 수익률(세후 순이익 ÷ 실투자금)을 적으면 입찰가를 거꾸로 푼다 — 입찰가가 오르면 수익률은 줄기만 한다(01~05 비용 · 대출은 그대로) */
/** 입찰가 찾기 — 화면의 셈(세후 순이익 · 수익률) 그대로 반씩 좁혀, 목표를 지키는 가장 높은 만원 단위 입찰가 */
const scSolveBidBy = (sc: ProfitScenario, ok: () => boolean) => {
  /* 최저가 밑으로는 찾지 않는다 — 최저가로도 목표가 안 되면 최저가에 둔다(0 을 넣으면 화면은 최저가로 보이나 저장값이 0 이 됐다, 2026-12-12) */
  const floor = Math.max(0, currentMinBidOf(auction.value) || auction.value?.metrics.minimumBidValue || 0);
  let lo = floor; let hi = Math.max(scSale(sc), apprValue.value, floor) * 2;
  if (hi <= 0) return;
  sc.bid.myBidValue = floor || 1; if (!ok()) { sc.bid.myBidValue = floor; return; }
  for (let i = 0; i < 36; i += 1) { const mid = (lo + hi) / 2; sc.bid.myBidValue = mid; if (ok()) lo = mid; else hi = mid; }
  sc.bid.myBidValue = Math.floor(lo / 10_000) * 10_000;
};
const scSetAfterTaxRate = (sc: ProfitScenario, raw: number | string) => {
  const want = parseFloat(String(raw));
  if (!Number.isFinite(want) || !sc.cost) return;
  const loan = sc.cost.loanAmount ?? 0;
  const rateAt = (bid: number) => { const net = bid - loan + scTotalCosts(sc); return net > 0 ? (scProfitAtBid(sc, bid) / net) * 100 : Infinity; };
  let lo = 0; let hi = Math.max(scSale(sc), apprValue.value) * 2;
  if (hi <= 0) return;
  if (rateAt(lo) < want) { sc.bid.myBidValue = 0; return; }
  for (let i = 0; i < 40; i += 1) { const mid = (lo + hi) / 2; if (rateAt(mid) >= want) lo = mid; else hi = mid; }
  sc.bid.myBidValue = Math.round(lo / 10_000) * 10_000;
  /* 위 셈은 취득세를 적힌 금액으로 두어 실제 수익률과 조금 다르다(20% → 20.22%) — 화면이 쓰는 셈으로 다시 찾는다(2026-12-12 사용자) */
  scSolveBidBy(sc, () => scAfterTaxRate(sc) >= want);
};
/** 위 상자(2026-12-12 사용자 시안) — B 필요 비용 = 필요경비 + 세금(사업소득세 · 지방세). 그러면 입찰가 = 예상 매도가 − 필요 비용 − 세후 순이익 */
const scNeedCost = (sc: ProfitScenario) => scTotalCosts(sc) + scTransferTax(sc) + scLocalTax(sc);
/** 목표 세후 순이익(금액)으로 입찰가를 거꾸로 푼다 — 입찰가가 오를수록 순이익이 준다 */
const scSetAfterTaxAmount = (sc: ProfitScenario, want: number) => {
  if (!Number.isFinite(want) || !sc.cost) return;
  let lo = 0; let hi = Math.max(scSale(sc), apprValue.value) * 2;
  if (hi <= 0) return;
  if (scProfitAtBid(sc, lo) < want) { sc.bid.myBidValue = 0; return; }
  for (let i = 0; i < 40; i += 1) { const mid = (lo + hi) / 2; if (scProfitAtBid(sc, mid) >= want) lo = mid; else hi = mid; }
  sc.bid.myBidValue = Math.round(lo / 10_000) * 10_000;
  /* 위 셈은 취득세를 적힌 금액으로 두어 실제 세후 순이익과 조금 다르다(7% 840만 → 822만) — 화면이 쓰는 셈으로 다시 찾는다 */
  scSolveBidBy(sc, () => scAfterTaxProfit(sc) >= want);
};
/** 수익분석 상자 접기 — 상자마다 제 단추로 따로 접는다(2026-12-13 사용자 '돈이 나가는 순서 · 개인소득세율 · 계산 공식 등 접기 단추'). 웹 · 앱 같음, 이 기기에 남긴다.
 *  접으면 제목 · 대표 줄(.fk)만 남는다. 처음엔 필요비용 · 돈이 나가는 순서 · 개인소득세율 · 계산 공식을 접어 둔다(12-12 기본 그대로) */
type ProfBox = 'bid' | 'cost' | 'cash' | 'profit' | 'taxr' | 'formula' | 'auto';
// 처음엔 돈이 나가는 순서 · 개인소득세율 · 계산 공식 · 자동 적용 항목 모두 접힘(2026-12-13 사용자 '기본을 다 접어놔') — 열쇠를 바꿔 예전에 펼쳐 둔 것도 접힌 채로 시작
const PROF_FOLD_KEY = 'ta.web.profitFold4';
const PROF_FOLD_DEF: Record<ProfBox, boolean> = { bid: false, cost: true, cash: true, profit: false, taxr: true, formula: true, auto: true };
const profFold = ref<Record<ProfBox, boolean>>((() => { try { const v = JSON.parse(localStorage.getItem(PROF_FOLD_KEY) || 'null'); return { ...PROF_FOLD_DEF, ...(v && typeof v === 'object' && !Array.isArray(v) ? v : {}) }; } catch { return { ...PROF_FOLD_DEF }; } })());
const toggleProfFold = (k: ProfBox) => { const v = { ...profFold.value, [k]: !profFold.value[k] }; profFold.value = v; try { localStorage.setItem(PROF_FOLD_KEY, JSON.stringify(v)); } catch { /* 이 창에서만 */ } };
/** C 목표 수익 칩 — 안마다 고른 것(5 · 7 · 10 = 매도가의 % · 'x' = 직접 적기) */
const goalPick = ref<Record<number, number | 'x'>>({});
/** 고른 칩 · 적은 % 는 물건에 남긴다(2026-12-13 사용자) — fieldValues['pg.goal.{안}'] = '5' · '7' · '10' · 'x' · 'x:8.5' */
const GOAL_KEY = (si: number) => `pg.goal.${si}`;
const pickGoal = (sc: ProfitScenario, si: number, p: number | 'x') => {
  goalPick.value = { ...goalPick.value, [si]: p };
  if (p !== 'x') goalPctX.value = { ...goalPctX.value, [si]: null };
  setFieldValNow(GOAL_KEY(si), p === 'x' && goalPctX.value[si] != null ? `x:${goalPctX.value[si]}` : String(p));
  if (typeof p === 'number' && scSale(sc) > 0) scSetAfterTaxAmount(sc, Math.round((scSale(sc) * p) / 100));
};
const typeGoal = (sc: ProfitScenario, e: Event, si?: number) => { const v = Number(String((e.target as HTMLInputElement).value).replace(/[^\d-]/g, '')); if (Number.isFinite(v)) scSetAfterTaxAmount(sc, v); if (si != null) { goalPctX.value = { ...goalPctX.value, [si]: null }; setFieldValNow(GOAL_KEY(si), 'x'); } };
/** 직접 — % 를 적어 넣는다(2026-12-13 사용자). 적은 % 는 매도가가 바뀌어도 그대로 다시 푼다. 금액을 적으면 % 는 그 금액에서 거꾸로 보인다 */
const goalPctX = ref<Record<number, number | null>>({});
const goalPctShown = (sc: ProfitScenario, si: number) => {
  const p = goalPctX.value[si];
  if (p != null) return String(p);
  return scSale(sc) > 0 ? String(Math.round((scAfterTaxProfit(sc) / scSale(sc)) * 1000) / 10) : '';
};
const typeGoalPct = (sc: ProfitScenario, si: number, e: Event) => {
  const p = Number(String((e.target as HTMLInputElement).value).replace(/[^\d.]/g, ''));
  if (!Number.isFinite(p) || scSale(sc) <= 0) return;
  goalPctX.value = { ...goalPctX.value, [si]: p };
  setFieldValNow(GOAL_KEY(si), `x:${p}`);
  scSetAfterTaxAmount(sc, Math.round((scSale(sc) * p) / 100));
};
/* 매도가를 바꾸면 고른 % 그대로 입찰가를 다시 푼다(매각사례와 같게) */
watch(() => profitScenarios.value.map((sc) => scSale(sc)).join(','), () => { profitScenarios.value.forEach((sc, si) => { const g = goalPick.value[si]; const p = typeof g === 'number' ? g : g === 'x' ? goalPctX.value[si] : null; if (p != null && scSale(sc) > 0) scSetAfterTaxAmount(sc, Math.round((scSale(sc) * p) / 100)); }); });
const scPctOfBid = (sc: ProfitScenario, n: number | undefined | null) => (
  scBid(sc) > 0 && n ? (n / scBid(sc)) * 100 : 0
);

const scSetLocalTaxRate = (sc: ProfitScenario, raw: string) => {
  const pct = parseFloat(raw);
  if (!Number.isFinite(pct)) return;
  sc.cost.localTaxRate = pct;
};
// %는 소수점 둘째 자리까지만 받는다
/** 비중 칸은 늘 '70.00' 꼴로 다시 그려진다. 그래서 '70' 을 치는 순간 '.00' 이
 *  붙고 커서가 그 뒤로 밀려, 이어서 치면 '70.007' 이 된다.
 *  치고 있는 칸만 적은 그대로 두고, 손을 떼면(blur) 그때 자리수를 맞춘다. */
const pctEditKey = ref('');
const pctEditText = ref('');
const pctShow = (key: string, value: number) => (
  pctEditKey.value === key ? pctEditText.value : value.toFixed(2)
);
const pctType = (key: string, e: Event) => {
  limitPct(e);
  pctEditKey.value = key;
  pctEditText.value = (e.target as HTMLInputElement).value;
};
const pctDone = () => { pctEditKey.value = ''; pctEditText.value = ''; };

const limitPct = (e: Event) => {
  const el = e.target as HTMLInputElement;
  const cleaned = el.value.replace(/[^\d.-]/g, '').replace(/(\..*)\./g, '$1');
  const m = cleaned.match(/^-?\d*(?:\.\d{0,2})?/);
  const next = m ? m[0] : '';
  if (el.value !== next) el.value = next;
};

type BidCostAmountKey =
  | 'loanAmount'
  | 'acquisitionTaxAmount'
  | 'legalCostAmount'
  | 'interestAmount'
  | 'midRepaymentAmount'
  | 'brokerageAmount'
  | 'arrearsFee'
  | 'repairCost'
  | 'evictionCost'
  | 'advertisingCost';

/** 입찰가를 따라가는 비중 — 취득세 1.10%, 법무비 0.50%.
 *  담아 두는 값은 비중이 아니라 금액이라, 입찰가를 고치면 금액은 그대로인 채
 *  비중만 흘렀다(0.47%·0.53%). 비중이 기준이고 금액이 따라가야 맞다.
 *  손으로 비중을 고쳐 둔 표는 그 비중을 지킨다 — 기본값으로 되돌리지 않는다.
 *  대출은 뺐다 — 금액을 직접 적는 일이 많은 칸이다. */
const BID_PCT_PINNED: Array<[BidCostAmountKey, number]> = [
  ['acquisitionTaxAmount', 1.1],
  ['legalCostAmount', 0.5],
];
watch(
  () => profitScenarios.value.map((sc) => scBid(sc)),
  (next, prev) => {
    profitScenarios.value.forEach((sc, i) => {
      const after = next[i] ?? 0;
      const before = prev?.[i] ?? 0;
      if (!(after > 0) || after === before || !sc.cost) return;
      BID_PCT_PINNED.forEach(([key, defaultPct]) => {
        const amount = sc.cost[key] ?? 0;
        if (!(before > 0)) {
          // 물건을 막 열었을 때다 — 앞 값이 없어 비중을 셀 수 없다.
          // 적어 둔 금액이 있으면 그대로 두고, 비어 있을 때만 기본 비중으로 채운다.
          if (amount > 0) return;
          sc.cost[key] = Math.round((after * defaultPct) / 100);
          return;
        }
        // 화면에 보이는 자릿수(소수 둘째)로 끊어 쓴다 — 안 그러면 1.10039% 같은
        // 어중간한 비중이 그대로 따라다닌다
        const raw = amount > 0 ? (amount / before) * 100 : defaultPct;
        const pct = Math.round(raw * 100) / 100;
        const nextAmount = Math.round((after * pct) / 100);
        if (sc.cost[key] !== nextAmount) sc.cost[key] = nextAmount;
      });
    });
  },
);

/** 고정 줄에 늘 세워 두는 칸 — A·B·C 셋. 아직 만들지 않은 안은 빈 칸으로 둔다.
 *  D안은 만들 수는 있지만 여기 세우지 않는다 — 넷이 서면 한 줄을 넘는다. */
const PROFIT_NAV_LABELS = ['A', 'B', 'C', 'D']; // 산정표가 D안까지 있으니 칩도 넷
/** 지금 보고 있는 안 — 위 칩에서 고른다. 표 · 돈이 나가는 순서는 이 안 하나만 그린다 (앱·웹) */
const selectedPlan = ref(0);
watch(() => profitScenarios.value.length, (n) => { if (selectedPlan.value > n - 1) selectedPlan.value = Math.max(0, n - 1); });

/** 취득세 · 법무비 % — 적어 둔 비율(없으면 금액 ÷ 입찰가) */
const scAcqPct = (sc: ProfitScenario) => ((sc.cost?.acquisitionTaxRate ?? 0) > 0 ? sc.cost.acquisitionTaxRate ?? 0 : scPctOfBid(sc, sc.cost?.acquisitionTaxAmount));
const scLegalPct = (sc: ProfitScenario) => ((sc.cost?.legalCostRate ?? 0) > 0 ? sc.cost.legalCostRate ?? 0 : scPctOfBid(sc, sc.cost?.legalCostAmount));
/** 취득세 % 를 고치면 비율 · 금액을 같이 적는다(사용자가 고칠 때만) */
const scSetAcqPct = (sc: ProfitScenario, raw: string | number) => {
  const pct = typeof raw === 'number' ? raw : parseFloat(raw);
  if (!Number.isFinite(pct) || !sc.cost) return;
  sc.cost.acquisitionTaxRate = pct;
  sc.cost.acquisitionTaxAmount = Math.round((scBid(sc) * pct) / 100);
};
const scSetAmountByPct = (sc: ProfitScenario, key: BidCostAmountKey, raw: string | number) => {
  const pct = typeof raw === 'number' ? raw : parseFloat(raw);
  if (!Number.isFinite(pct)) return;
  sc.cost[key] = Math.round((scBid(sc) * pct) / 100);
};
/** 법무비 % — 금액과 비중을 같이 적는다.
 *  0% 로 비운 표는 비중이 0 으로 남아, 기본값 0.5% 가 다시 끼어들지 않는다. */
const scSetLegalPct = (sc: ProfitScenario, raw: string | number) => {
  const pct = typeof raw === 'number' ? raw : parseFloat(raw);
  if (!Number.isFinite(pct)) return;
  sc.cost.legalCostRate = pct;
  sc.cost.legalCostAmount = Math.round((scBid(sc) * pct) / 100);
};
/** 예상 매도가 슬라이더 — 감정가 대비 %. 만원 단위로 맞춘다 */
const scSalePct = (sc: ProfitScenario) => (apprValue.value > 0 ? (scSale(sc) / apprValue.value) * 100 : 0);
const scSetSaleByApprPct = (sc: ProfitScenario, raw: string | number) => {
  const pct = typeof raw === 'number' ? raw : parseFloat(raw);
  if (!Number.isFinite(pct) || apprValue.value <= 0) return;
  sc.sale.expectedSaleValue = Math.round((apprValue.value * pct) / 100 / 10_000) * 10_000;
};
const scSetBidByApprPct = (sc: ProfitScenario, raw: string | number) => {
  const pct = typeof raw === 'number' ? raw : parseFloat(raw);
  if (!Number.isFinite(pct)) return;
  sc.bid.myBidValue = Math.round((apprValue.value * pct) / 100);
};
/** 입찰가 슬라이더 — 최저가 아래로는 내려가지 않는다(최저가 미만은 무효 입찰). 바닥에 닿은 안(si)은 빨갛게 알린다 */
const bidFloorHit = ref(-1);
/** 슬라이더 왼쪽 끝 — 보통 50%, 최저가가 그보다 낮으면(3차 49% · 4차 34% 등) 최저가 비율까지 */
const bidSlideMin = computed(() => {
  const min = currentMinBidOf(auction.value);
  const pct = apprValue.value > 0 && min > 0 ? (min / apprValue.value) * 100 : 50;
  return Math.min(50, Math.floor(pct));
});
const scSlideBid = (sc: ProfitScenario, si: number, el: HTMLInputElement) => {
  const pct = parseFloat(el.value);
  if (!Number.isFinite(pct) || apprValue.value <= 0) return;
  const min = currentMinBidOf(auction.value);
  const want = Math.round((apprValue.value * pct) / 100);
  if (min > 0 && want <= min) {
    sc.bid.myBidValue = min;
    el.value = String(Math.min(100, Math.max(bidSlideMin.value, (min / apprValue.value) * 100)));   // 손잡이를 최저가 자리로 되돌린다
    bidFloorHit.value = si;
    return;
  }
  sc.bid.myBidValue = want;
  if (bidFloorHit.value === si) bidFloorHit.value = -1;
};

// 취득세 — 기본 1.10%. 입찰가가 바뀌면 이 비율로 다시 계산하고,
// 금액을 직접 고치면 그 값이 비율로 저장돼 다음 계산에 쓰인다.
const scSyncAcqRate = (sc: ProfitScenario) => {
  const c = sc.cost;
  const bid = scBid(sc);
  const amount = c?.acquisitionTaxAmount ?? 0;
  if (!c || !amount || bid <= 0) return;
  const rate = Number(((amount / bid) * 100).toFixed(2));
  if (Math.abs(rate - (c.acquisitionTaxRate ?? 0)) > 0.005) c.acquisitionTaxRate = rate;
};

// 중도상환: amount = loan × pct/100
// 기준 금액(대출금·매가)이 아직 0이면 %만 입력해도 금액이 0이라 값이 사라진 것처럼 보인다.
// 그래서 입력한 %는 비율 필드에 남겨 두고, 기준 금액이 생기면 그때 금액을 채운다.
type RateRow = {
  amountKey: BidCostAmountKey;
  rateKey: 'midRepaymentRate' | 'interestRate3m' | 'brokerageRate';
  base: (sc: ProfitScenario) => number;
  /** 연이율의 3개월분처럼 나눠 쓰는 경우 */
  divisor?: number;
};
/** 법무비(채권 포함) 기본 비중 — 입찰가의 0.5% */
const LEGAL_COST_DEFAULT_RATE = 0.5;
const RATE_ROWS: RateRow[] = [
  { amountKey: 'midRepaymentAmount', rateKey: 'midRepaymentRate', base: (sc) => sc.cost?.loanAmount ?? 0 },
  { amountKey: 'interestAmount', rateKey: 'interestRate3m', base: (sc) => sc.cost?.loanAmount ?? 0, divisor: 4 },
  { amountKey: 'brokerageAmount', rateKey: 'brokerageRate', base: (sc) => scSale(sc) },
];
// 화면에 보여 줄 % — 기준 금액이 있으면 금액에서, 없으면 저장해 둔 비율에서
const scRowPct = (sc: ProfitScenario, row: RateRow) => {
  const c = sc.cost;
  if (!c) return 0;
  if ((c[row.rateKey] ?? 0) > 0) return c[row.rateKey] ?? 0;   // 적어 둔 비율 그대로(금액 ÷ 기준으로 다시 세면 입찰가 · 매도가를 바꿀 때 %가 움직였다)
  const base = row.base(sc);
  const amount = c[row.amountKey] ?? 0;
  if (base > 0 && amount) return ((amount * (row.divisor ?? 1)) / base) * 100;
  return c[row.rateKey] ?? 0;
};
const scSetRowPct = (sc: ProfitScenario, row: RateRow, raw: string) => {
  const c = sc.cost;
  if (!c) return;
  const pct = parseFloat(raw);
  if (!Number.isFinite(pct)) return;
  c[row.rateKey] = pct;
  c[row.amountKey] = Math.round((row.base(sc) * pct) / 100 / (row.divisor ?? 1));
};
// 금액을 직접 고치면 비율도 같이 맞춰 둔다
const scSyncRowRate = (sc: ProfitScenario, row: RateRow) => {
  const c = sc.cost;
  if (!c) return;
  const base = row.base(sc);
  if (base <= 0) return;
  const rate = Number(((((c[row.amountKey] ?? 0) * (row.divisor ?? 1)) / base) * 100).toFixed(2));
  if (Math.abs(rate - (c[row.rateKey] ?? 0)) > 0.005) c[row.rateKey] = rate;
};

/** 비율로 묶인 금액을 다시 센다 — 표마다 따로 돈다.
 *  입찰가·대출·매도가가 바뀌면 그 표의 취득세·중도상환·이자·중개료가 따라간다. */
const profitSeeds = computed(() => profitScenarios.value.map((sc) => ({
  bid: scBid(sc),
  loan: sc.cost?.loanAmount ?? 0,
  sale: scSale(sc),
})));
watch(
  [() => auction.value?.id, profitSeeds],
  () => {
    profitScenarios.value.forEach((sc) => {
      const c = sc.cost;
      if (!c) return;
      // 01~05(취득세 · 법무비채권 · 중도상환 · 이자 · 매도중개료)는 사용자가 고칠 때만 바뀐다 — 입찰가 · 매도가 · 목표 순이익을 바꿔도
      // 따라 움직이지 않는다(2026-12-01 사용자 '절대 바뀌면 안 돼'). 아직 비어 있는 표에만 기본 비율로 한 번 채운다
      if (!c.acquisitionTaxRate || c.acquisitionTaxRate <= 0) c.acquisitionTaxRate = ACQ_TAX_DEFAULT_RATE;
      if (!(c.acquisitionTaxAmount ?? 0) && scBid(sc) > 0) c.acquisitionTaxAmount = Math.round((scBid(sc) * c.acquisitionTaxRate) / 100);
      // 법무비(채권 포함)는 늘 드는 돈이다 — 아직 안 적은 표에만 0.5% 를 깔아 둔다.
      // 한 번 적은 표는 그 금액을 지킨다(입찰가가 바뀌어도 건드리지 않는다).
      // 비중이 0 이면 쓰는 사람이 일부러 비운 것이다 — 그 표에는 끼어들지 않는다
      if (!(c.legalCostAmount ?? 0) && (c.legalCostRate ?? LEGAL_COST_DEFAULT_RATE) > 0) {
        const legalRate = c.legalCostRate && c.legalCostRate > 0 ? c.legalCostRate : LEGAL_COST_DEFAULT_RATE;
        c.legalCostRate = legalRate;
        c.legalCostAmount = Math.round((scBid(sc) * legalRate) / 100);
      }
      RATE_ROWS.forEach((row) => {
        const rate = c[row.rateKey] ?? 0;
        if (rate <= 0 || (c[row.amountKey] ?? 0) || row.base(sc) <= 0) return;   // 이미 적힌 금액은 지킨다
        c[row.amountKey] = Math.round((row.base(sc) * rate) / 100 / (row.divisor ?? 1));
      });
    });
  },
  { deep: true, immediate: true },
);

/** 표 한 벌을 더 만든다 — 지금 표를 베껴 간다. 대개 입찰가만 고쳐 보기 때문이다 */
const addProfitScenario = async () => {
  const a = auction.value;
  if (!a) return;
  if (!a.bidScenarios) a.bidScenarios = [];
  if (a.bidScenarios.length >= PROFIT_MAX - 1) return;
  a.bidScenarios.push({
    myBidValue: a.metrics.myBidValue ?? 0,
    expectedSaleValue: a.expectedSaleValue ?? 0,
    expectedSaleValue2: a.expectedSaleValue2 ?? '',
    bidCost: JSON.parse(JSON.stringify(a.bidCost)) as BidCostAnalysis,
  });
  await store.saveAuction(a);
  // 표가 길어 새 표가 화면 밖에 생기는 일이 많다 — 무엇이 늘었는지 알려 준다
  flashToast(`${PROFIT_LABELS[a.bidScenarios.length] ?? `${a.bidScenarios.length + 1}안`}이 추가되었습니다.`, 'success');
};
/** 마지막 표를 지운다. A안은 지울 수 없다 */
const removeProfitScenario = () => {
  const a = auction.value;
  if (!a?.bidScenarios?.length) return;
  askConfirm({
    title: '마지막 산정표를 지울까요?',
    desc: '그 표에 적어 둔 값이 같이 사라집니다.',
    okLabel: '지우기',
    skipKey: 'adp.skip.removeProfitTable',
    run: async () => {
      const gone = PROFIT_LABELS[a.bidScenarios?.length ?? 0] ?? '마지막 표';
      a.bidScenarios?.pop();
      await store.saveAuction(a);
      flashToast(`${gone}이 삭제되었습니다.`, 'success');
    },
  });
};


// 산정표는 칸이 서로 물려 자동으로 다시 셈한다 — 어느 칸이 바뀌든 손을 멈추면 적는다
watch(
  () => auction.value?.bidScenarios,
  () => { if (editingProfit.value && !profitAlwaysOpen) persistSoon(); },
  { deep: true },
);
/** 비중 기본값 — services/auctionMapper 의 createBidCostDefaults 와 같은 값이다.
 *  (두 곳이 갈라지면 '기본값' 이 두 가지가 되므로 고칠 때 같이 고친다) */
const BID_COST_DEFAULT_RATES: Array<[BidCostAmountKey, number]> = [
  ['loanAmount', 80],
  ['acquisitionTaxAmount', 1.1],
  ['legalCostAmount', 0.5],
];
/** 손으로 고친 비중을 그 표만 기본값으로 되돌린다. 입찰가는 건드리지 않는다 —
 *  그건 사용자가 정하는 값이지 기본값이 있는 자리가 아니다.
 *  표가 여럿이면 A안을 되돌리다 B안까지 지워지면 안 되므로 표 단위로 건다. */
const resetScenarioRates = (sc: ProfitScenario) => {
  askConfirm({
    title: `${sc.label} 비중을 기본값으로 되돌릴까요?`,
    desc: '대출 80% · 취득세 1.10% · 법무비 0.50% 로 다시 계산합니다. 이 표만 바뀌고, 입찰가는 그대로 둡니다.',
    okLabel: '되돌리기',
    skipKey: 'adp.skip.resetBidCost',
    run: async () => {
      if (!auction.value || !sc.cost) return;
      BID_COST_DEFAULT_RATES.forEach(([key, pct]) => scSetAmountByPct(sc, key, pct));
      // 취득세는 비율을 따로 들고 있다 — 입찰가가 바뀔 때 이 비율로 다시 계산된다
      sc.cost.acquisitionTaxRate = 1.1;
      await store.saveAuction(auction.value);
      flashToast(`${sc.label} 비중을 기본값으로 되돌렸습니다.`, 'success');
    },
  });
};

// 웹은 늘 새화면 — 새화면/클래식 바꾸기 단추를 뺐다
const webNew = computed(() => webEmbed);
/** 확정한 안 — 동그라미를 누르면 그 안으로(확정은 하나). 웹 낙찰이후 · 세금분석 · 자금관리가 이 안 값을 쓴다 */
const confirmedIdx = computed(() => confirmedMarkOf(auction.value));   // -1 = 확정 안 함(처음엔 아무것도 체크돼 있지 않다)
const confirmPlan = (ti: number) => {
  const a = auction.value; if (!a || !profitScenarios.value[ti]) return;
  // 확정한 안을 다시 누르면 확정을 푼다
  if (confirmedIdx.value === ti) { a.confirmedPlan = -1; persistSoon(); return; }
  a.confirmedPlan = ti;
  selectedPlan.value = ti;   // 확정하면 그 안을 바로 보여 준다 — 요약 카드 · 표 값이 확정 안으로 바뀐다
  persistSoon();
};
/** 안 탭 — 있는 안은 고르고, 바로 다음 빈 칸은 눌러서 안을 하나 더 만든다 */
const pickPlanTab = async (si: number) => {
  if (profitScenarios.value[si]) { selectedPlan.value = si; return; }
  if (si !== profitScenarios.value.length) return;
  try { await addProfitScenario(); } finally {
    // 저장이 늦거나 실패해도 안은 이미 생겼다 — 그 안으로 넘어간다
    if (profitScenarios.value[si]) selectedPlan.value = si;
  }
};
/** 개인소득세율 — [한도, 과세표준, 세율(%), 누진공제(만원)] */
const TAX_REF: [number, string, number, number][] = [
  [14_000_000, '1,400만원 이하', 6, 0],
  [50_000_000, '5,000만원 이하', 15, 126],
  [88_000_000, '8,800만원 이하', 24, 576],
  [150_000_000, '1억5천만원 이하', 35, 1544],
  [300_000_000, '3억원 이하', 38, 1994],
  [500_000_000, '5억원 이하', 40, 2594],
  [1_000_000_000, '10억원 이하', 42, 3594],
  [Infinity, '10억원 초과', 45, 6594],
];
/** 고른 안의 사업소득금액이 걸리는 구간 — 손해면 짚지 않는다 */
const taxRefIdx = computed(() => {
  const sc = profitScenarios.value[selectedPlan.value];
  const g = sc ? scGain(sc) : 0;
  return g > 0 ? TAX_REF.findIndex(([limit]) => g <= limit) : -1;
});
/** 오른쪽 상자 높이 맞춤 — 계산 공식 아래 끝을 수익 아래 끝과 같게 */
let bidaRaf = 0;
const measureBidaTop = () => {
  bidaRaf = 0;
  if (!webNew.value) return;
  // 계산 공식 상자 아래 끝을 왼쪽 수익 상자 아래 끝에 맞춘다 — 늘어난 높이는 공식 줄 사이에 고르게
  // 왼쪽 마지막 상자(돈이 나가는 순서) · 오른쪽 마지막 상자(계산 공식) — 짧은 쪽을 늘려 두 단 아래 끝을 맞춘다(2026-12-01 사용자: 오른쪽이 길어지면 왼쪽을)
  const left = document.querySelector('.bida-col > .bida-card:last-child') as HTMLElement | null;
  const formula = document.querySelector('.bida-right .bida-formula') as HTMLElement | null;
  if (left && formula) {
    left.style.minHeight = ''; formula.style.minHeight = '';
    // 한 줄로 쌓였거나(좁은 칸) 한쪽을 접었으면 맞추지 않는다 — 쌓인 채로 늘리면 돈이 나가는 순서 아래가 텅 비었다(2026-12-13)
    const side = formula.getBoundingClientRect().left >= left.getBoundingClientRect().right - 1;
    if (!side || left.classList.contains('folded') || formula.classList.contains('folded')) return;
    const lb = left.getBoundingClientRect().bottom; const rb = formula.getBoundingClientRect().bottom;
    if (lb > rb + 0.5) formula.style.minHeight = `${Math.round(lb - formula.getBoundingClientRect().top)}px`;
    else if (rb > lb + 0.5) left.style.minHeight = `${Math.round(rb - left.getBoundingClientRect().top)}px`;
  }
};
const onBidaResize = () => { if (!bidaRaf) bidaRaf = requestAnimationFrame(measureBidaTop); };
let bidaRo: ResizeObserver | null = null;
const watchBida = () => nextTick(() => {
  const el = document.querySelector('.bida-col');
  if (el && window.ResizeObserver) { bidaRo?.disconnect(); bidaRo = new ResizeObserver(onBidaResize); bidaRo.observe(el); const r = document.querySelector('.bida-right .bida-card'); if (r) bidaRo.observe(r); }
  onBidaResize();
});
watch(() => [activeTab.value, webNew.value, selectedPlan.value, profitScenarios.value.length], watchBida);
onMounted(() => { window.addEventListener('resize', onBidaResize); watchBida(); });
onBeforeUnmount(() => { window.removeEventListener('resize', onBidaResize); if (bidaRaf) cancelAnimationFrame(bidaRaf); bidaRo?.disconnect(); });
/* 새화면은 칸이 늘 열려 있다. 값이 실제로 바뀌었을 때만 손을 멈추면 적는다(물건을 읽은 것만으로는 적지 않는다) */
let profitJson = '';
const profitKey = () => ((webNew.value || profitAlwaysOpen) && auction.value ? JSON.stringify([auction.value.metrics?.myBidValue, auction.value.expectedSaleValue, auction.value.expectedSaleValue2, auction.value.bidCost, auction.value.bidScenarios]) : '');
watch(() => auction.value?.id, () => { profitJson = ''; });
// 물건이 통째로 새 객체가 되면(서버에서 내려옴 · 저장 뒤 정리) 기준만 지금 값으로 — 아래 감시보다 먼저 돈다.
// 내려온 값을 또 저장해 다른 창과 서로 주고받던 고리를 끊는다. 이 화면에서 칸을 고칠 때(같은 객체)만 저장된다
watch(() => auction.value, () => { if (profitJson) profitJson = profitKey(); });
watch(
  profitKey,
  (json) => {
    if (!json) { profitJson = ''; return; }
    if (!profitJson) { profitJson = json; return; }
    if (json === profitJson) return;
    profitJson = json;
    persistSoon();
  },
  // 화면을 여는 순간 처음 값을 기억한다 — 안 그러면 첫 번째로 고친 값을 '처음 값'으로 삼아 한 번만 고치고 나가면 저장되지 않았다
  { immediate: true },
);

/** 물건정보 탭의 기본 상태 — 정보요약·물건기본정보만 펴 두고 나머지는 접어 둔다.
 *  (처음 들어왔을 때 한 화면에서 핵심만 보이게) */
const collapsed = ref<Record<string, boolean>>({
  bld: true, status: true, apt: true, arrears: true, areaInfo: true,
  // 권리분석의 등기·임차인 표는 길다 — 접어 두고 볼 때만 편다
  registry: true, tenant: true,
  // 세율표는 가끔 들춰 보는 참고 자료다 — 산정표 아래를 길게 차지하지 않게 접어 둔다
  taxRef: true,
  // 현장에서만 쓰는 목록이라 평소에는 접어 둔다
  checklist: true,
});
const toggleSection = (key: string) => { collapsed.value[key] = !collapsed.value[key]; };
// 상세 화면의 모든 카드 키 — 전체 접기/펼치기에 쓴다
const ALL_SECTION_KEYS = [
  'summary', 'base', 'tenant', 'bld', 'status', 'registry', 'cases', 'apt', 'arrears',
  'areaInfo', 'photos', 'rightsPhotos', 'rightsCheck', 'sameLot', 'casePrice',
  'realUser', 'demand', 'survPrice', 'survField', 'trades', 'checklist', 'profit', 'taxRef',
  // 권리분석 탭의 AI 카드 · 정리 — 새 카드를 만들면 여기에도 넣어야 '전체 접기'가 같이 접는다
  'rightsDiag', 'evictDiag', 'rightsConclusion', 'rightsConc',
];
const allCollapsed = computed(() => ALL_SECTION_KEYS.every((key) => collapsed.value[key]));
const toggleAllSections = () => {
  const next = !allCollapsed.value;
  const map: Record<string, boolean> = { ...collapsed.value };
  ALL_SECTION_KEYS.forEach((key) => { map[key] = next; });
  collapsed.value = map;
};
// 웹 예상수익분석은 접지 않는다(접기 단추를 뺐다) — 예전에 접어 둔 물건도 펼쳐 보인다
const isCollapsed = (key: string) => (webEmbed && key === 'profit' ? false : !!collapsed.value[key]);


// === 손품조사 폼 ===
const defaultSurveyForm = () => ({
  fieldNote: '', surveyReport: [] as string[], oppositionStatus: '',
  arrearsTax: '', arrearsMaint: '', arrearsUtility: '',
  mailCheck: '' as '있음' | '없음' | '미확인' | '', occupancyDetail: '',
  sizeRange: '', layout: '', userType: '', locationConditions: '',
  regionGrade: '', complexGrade: '', pricePerPyeong: '', jeonsePrice: '',
  schoolNote: '', transportNote: '', jobNote: '', infraNote: '',
  realTradePrice: '', lowListPrice: '', urgentSalePrice: '',
  realTradeDate: '', realTradeBuilding: '', realTradeFloor: '',
  mktPubPrice: '', mktRegionArea: '', mktRegionJeonse: '', mktRegionReal: '',
  mktCaseArea: '', mktCaseJeonse: '', mktUnitArea: '', mktUnitPrice: '',
  mktLowListName: '', mktRows: [] as MarketSurveyRow[], mktValues: {} as Record<string, string>,
  agencyRows: [] as AgencyRow[], siteAgencyRows: [] as AgencyRow[],
  mktConcAvg: '', mktConcLow: '', mktConcPyeong: '', mktSimUnitPrice: '', mktSimPyeong: '',
  mktConcValues: {} as Record<string, string>, mktJeonseReset: false,
  fieldValues: {} as Record<string, string>,
  indivValues: {} as Record<string, string>, indivAvgPrice: '',
  hasUndergroundParking: false, brandTier: '',
  totalUnits: '', yearlyDeals: '', monthlyDeals: '', dealRate: '', dealRegion: '서울',
  listingUnits: '', listingCount: '', listingTarget: '', listingBacklog: '',
  saleDemandYn: '', saleDemandNote: '',
  buildYear: '', floorCurrent: '', floorTotal: '', floorPosition: '',
  structureType: '', hasElevator: false, slopeOk: false, noOdor: false,
  buildingState: '',
  direction: '', viewType: '', rooms: '', baths: '',
  households: '', parkingPerHouse: '', insideSurveyDone: false,
  repairState: '', insideNote: '',
  pdfAutoFilled: false,
});
const surveyForm = computed(() => {
  if (!auction.value) return defaultSurveyForm();
  if (!auction.value.surveyForm) auction.value.surveyForm = defaultSurveyForm();
  // Backward-compat: surveyReport was a single string previously
  const sf = auction.value.surveyForm as unknown as { surveyReport: string | string[] };
  if (typeof sf.surveyReport === 'string') {
    sf.surveyReport = sf.surveyReport ? [sf.surveyReport] : [];
  }
  return auction.value.surveyForm;
});
// 입지조사의 '실거래가'가 비어있을 때, 해당단지 매매 평균으로 자동 채움
watch(
  [() => auction.value?.id, pdfMaeMaeAvg],
  ([, avg]) => {
    const sf = surveyForm.value;
    if (!sf) return;
    if (sf.realTradePrice) return;
    if (!Number.isFinite(avg) || avg <= 0) return;
    sf.realTradePrice = String(avg);
  },
  { immediate: true },
);

// 개별성 분석 — PDF 건축물정보로 채울 수 있는 항목은 기본값으로 미리 넣어 둔다.
// (사용자가 고친 뒤 저장하면 pdfAutoFilled가 남아 다시 덮지 않는다)
const structureFromCommonUse = (commonUse: string | undefined) => {
  if (!commonUse) return '';
  if (/복도/.test(commonUse)) return '복도식';
  if (/계단/.test(commonUse)) return '계단식';
  return '';
};
// "0대 / 1대"(비상/승용) → 한 대라도 있으면 엘베 O
const elevatorFromPdf = (elevator: string | undefined) => {
  if (!elevator) return null;
  const counts = [...elevator.matchAll(/(\d+)\s*대/g)].map((m) => Number(m[1]));
  if (counts.length === 0) return null;
  return counts.some((n) => n > 0);
};

watch(
  () => auction.value?.id,
  () => {
    const a = auction.value;
    if (!a?.buildingHeader) return;
    const sf = surveyForm.value;
    if (!sf || sf.pdfAutoFilled) return;

    if (!sf.structureType) {
      sf.structureType = structureFromCommonUse(a.buildingHeader.commonUse);
    }
    const hasElevator = elevatorFromPdf(a.buildingHeader.elevator);
    if (hasElevator !== null) sf.hasElevator = hasElevator;
    if (!sf.floorTotal) sf.floorTotal = a.buildingHeader.floors ?? '';
    if (!sf.floorCurrent) sf.floorCurrent = a.buildingHeader.unitFloor ?? '';
    if (!sf.households) sf.households = a.buildingHeader.unitHouseholds || a.buildingHeader.households || '';
    if (!sf.buildYear) sf.buildYear = a.buildingHeader.approvalDate || a.approvalDate || '';
    if (!sf.parkingPerHouse) sf.parkingPerHouse = a.buildingHeader.unitTotalParking || a.buildingHeader.parking || '';
    sf.pdfAutoFilled = true;
  },
  { immediate: true },
);

// === 개별성 분석 — 구역내/단지내 항목표 ===
type IndivItem = {
  id: string;
  label: string;
  /** 초록 표시 — 직접 조사해야 하는 항목 */
  survey?: boolean;
  options?: string[];
  /** 선택이 아니라 직접 적는 항목 */
  text?: boolean;
  /** 입력칸 옆에 붙는 단위 (예: %) */
  suffix?: string;
  /** 입력칸을 칸의 절반만 쓰는 항목 (년식과 폭을 맞춘다) */
  half?: boolean;
  /** 년·월을 휠로 고르는 항목 (사용승인 연월) */
  yearMonth?: boolean;
  /** 목록에서 고르거나 직접 입력하는 항목 */
  combo?: boolean;
  /** 칸을 직접 꾸미는 항목 (세대수·주차수·동·층) */
  custom?: 'units' | 'dong' | 'floor';
  /** 기준 안내 문구 */
  note?: string;
  /** 가격율 */
  rate: string;
  /** 여러 개를 고를 수 있는 항목 */
  multi?: boolean;
  /** 한 줄에 선택칸이 두 개인 항목 (방/화장실) */
  sub?: { id: string; label: string; options: string[]; combo?: boolean };
};
type IndivGroup = { title: string; items: IndivItem[] };
const INDIV_GROUPS: IndivGroup[] = [
  {
    title: '빌라 개별성',
    items: [
      { id: 'ind.age', label: '연식', yearMonth: true, rate: '-15%' },
      { id: 'ind.parking', label: '주차', text: true, half: true, rate: '5%' },
      { id: 'ind.elevator', label: '엘베', options: ['O', 'X'], rate: '10%' },
      { id: 'ind.corridor', label: '현관구조', options: ['계단식', '복도식'], rate: '10%' },
      { id: 'ind.slope', label: '경사', survey: true, options: ['O', 'X'], rate: '-5%' },
      {
        id: 'ind.mgmt', label: '건물외관', survey: true, multi: true,
        options: ['좋음', '양호', '나쁨', '노후', '크랙', '누수', '곰팡이', '결로'], rate: '-5%',   // 등급 하나 + 나쁜 근거(있으면). 지정주차는 외관이 아니라 뺐다(2026-11-15 사용자)
      },
      {
        id: 'ind.inside', label: '공용부', survey: true, multi: true,
        options: ['좋음', '양호', '나쁨', '청결', '계단청소', '보안'], rate: '5%',
      },
    ],
  },
  {
    title: '호실 개별성',
    items: [
      { id: 'ind.floorNum', label: '층', custom: 'floor', rate: '3%' },
      { id: 'ind.direction', label: '향', multi: true, options: ['동', '서', '남', '북'], rate: '5%' },
      {
        id: 'ind.type', label: '타입', multi: true,
        options: ['판상형', '타워형', '복층형', '2베이', '3베이', '4베이', '다락', '2방', '3방', '1화', '2화'], rate: '5%',   // 2방 · 3방 — 같은 평형 안 A · B타입 방 수(아파트, 2026-11-11)
      },
      {
        id: 'ind.rooms', label: '구조', multi: true,
        options: ['1방', '2방', '3방', '4방', '1화', '2화', '3화'], rate: '5%',
      },
      { id: 'ind.view', label: '뷰', options: ['뻥뷰', '단지뷰', '호수·강·공원뷰'], rate: '5%' },   // 호수 · 강 · 공원뷰는 조망 비율(ind.viewLake) — 저장값을 지우는 거르기가 이 목록을 본다
      { id: 'ind.sunlight', label: '일조량', survey: true, options: ['좋음', '보통', '나쁨'], rate: '5%' },
      { id: 'ind.repair', label: '수리유무', survey: true, multi: true, options: ['부분수리', '올수리', '샤시'], note: '20평대 기준 부분수리 1,000만 · 올수리 2,000만 · 샤시까지 3,000만(강의 2026-11-11)', rate: '10%' },
    ],
  },
];
/** 아파트 단지 개별성 — 건물외부 · 건물내부는 빼고 지하주차장 연결 · 용적률을 넣는다(2026-11-11 사용자). 빌라는 그대로.
 *  용적률은 정보요약(표제부 · 단지정보) 값이 자동으로 들어가고, 손으로 고칠 수 있다 */
const APT_INDIV_EXTRA: IndivItem[] = [
  { id: 'ind.far', label: '용적률', text: true, suffix: '%', rate: '5%' },
];
/** 초품아 — 초등학교 가는 길에 큰길을 건너나(강의 '끼고 있냐 도로를 건너냐로 5천~1억'). 거리는 입지 점수가 이미 보므로
 *  개별성이 아니라 입지 점수의 초등학교 칸 보정으로: 건너면 초등학교 거리 점수를 절반(2026-11-11 사용자). 선정물건만 고른다 */
const SCHOOL_ROAD_CUT = 0.5;
const SCHOOL_HUG_ITEM = { id: 'ind.schoolHug', label: '초품아', options: ['O', 'X'], rate: '0%' } as IndivItem;
// 빌라는 초품아를 보지 않는다 — 빌라엔 크게 의미가 없다(2026-11-12 사용자)
const schoolCross = computed(() => isApartment.value && indivValue('ind.schoolHug') === 'X');
/** 지하주차장 연결은 같은 단지 안에서도 동마다 달라 단지 내 개별성(호실 가격)으로(2026-11-11 사용자) */
const APT_UNIT_EXTRA: IndivItem[] = [
  // 단지 안 입지 — 초등학교 · 학원가 · 출입구에 가까운 동이 로얄동(강의 2026-11-11)
  { id: 'ind.dongPos', label: '동 위치', options: ['로얄동', '보통', '외곽'], rate: '5%' },
];
/** 아파트 타입 — 모양 하나(판상형 · 타워형 · 복층형) + 베이 하나(2 · 3 · 4베이). 다락은 뺐다(2026-11-11 사용자) */
const TYPE_SHAPES = ['판상형', '타워형', '복층형'];
/** 뷰 — 호수 · 강 · 공원이 보이는 조망은 따로(청라 레이크뷰 동이 같은 평형 +25%, 2026-11-11 사용자 확인). 하나만 고른다 */
const VIEW_LAKE = '호수·강·공원뷰';
const VIEW_OPTS = ['뻥뷰', '단지뷰', '벽뷰', VIEW_LAKE];   // 벽뷰 — 앞 건물 벽이 막은 집(2026-11-15 사용자)
/** 묶음마다 하나만 고르는 칸 — 타입(모양 · 베이), 구조(방 · 화장실), 향(2026-11-11 사용자) */
const UNIT_PICK_GROUPS: Record<string, Array<{ label: string; opts: string[] }>> = {
  'ind.type': [{ label: '타입 모양', opts: TYPE_SHAPES }],   // 베이 · 방 · 화장실은 같은 평형이면 같아 뺐다(2026-11-11 사용자)
  'ind.rooms': [{ label: '방 수', opts: ['1방', '2방', '3방', '4방'] }, { label: '화장실 수', opts: ['1화', '2화', '3화'] }],
  'ind.direction': [{ label: '향', opts: ['동', '서', '남', '북'] }],
  'ind.view': [{ label: '뷰', opts: VIEW_OPTS }],   // 향도 하나만(2026-11-11 사용자)
};
/** 빌라 호실 개별성 — 묶음마다 하나만: 타입(모양 · 베이), 구조(방 수 · 화장실 수), 향, 뷰. 다락 · 1방 은 뺐다(2026-11-12 사용자) */
const UNIT_PICK_GROUPS_VILLA: Record<string, Array<{ label: string; opts: string[] }>> = {
  'ind.type': [{ label: '타입 모양', opts: TYPE_SHAPES }, { label: '베이', opts: ['2베이', '3베이', '4베이'] }],
  'ind.rooms': [{ label: '방 수', opts: ['2방', '3방'] }, { label: '화장실 수', opts: ['1화', '2화'] }],
  'ind.direction': [{ label: '향', opts: ['동', '서', '남', '북'] }],
  'ind.view': [{ label: '뷰', opts: VIEW_OPTS }],
};
const unitPickGroups = computed(() => (isApartment.value ? UNIT_PICK_GROUPS : UNIT_PICK_GROUPS_VILLA));
/** 빌라 건물외관 · 공용부 — 등급(좋음 · 양호 · 나쁨) 하나 + 근거 여러 개. 외관 근거는 나쁜 쪽(크랙 · 누수 · 곰팡이 · 결로), 공용부 근거는 좋은 쪽(청결 · 계단청소 · 보안)(2026-11-15 사용자) */
const ZONE_GRADE = ['좋음', '양호', '나쁨'];
const ZONE_GRADED = new Set(['ind.mgmt', 'ind.inside']);
const indivGroups = computed<IndivGroup[]>(() => (isApartment.value
  ? INDIV_GROUPS.map((g, i) => (i === 0
    ? { ...g, items: [...g.items.filter((it) => it.id !== 'ind.mgmt' && it.id !== 'ind.inside'), ...APT_INDIV_EXTRA] }
    : { ...g, items: [...g.items.map((it) => (it.id === 'ind.type' ? { ...it, options: TYPE_SHAPES } : it.id === 'ind.view' ? { ...it, options: VIEW_OPTS } : it.id === 'ind.direction' ? { ...it, label: '향/일조량' } : it)), ...APT_UNIT_EXTRA] }))
  : INDIV_GROUPS));
/** PDF(건축물대장 · 단지정보) · 건축물대장 API 로 자동으로 채우는 항목 — 이름 글자를 블루그레이로(아래 watch 의 자동 채움과 같은 목록) */
const INDIV_AUTO = new Set(['ind.age', 'ind.parking', 'ind.elevator', 'ind.corridor', 'ind.floorNum', 'ind.far']);
const indivValue = (id: string) => surveyForm.value.indivValues?.[id] ?? '';
// 년식 — 사용승인 연월(YYYY-MM)을 휠로 고르고, 옆에 올해 기준 연차를 보여 준다
const indivAgeOpen = ref(false);
const indivAgeValue = computed({
  get: () => indivValue('ind.age'),
  set: (value: string) => setIndivValue('ind.age', value),
});
// 주차수 ÷ 세대수 → '1.3대' (가구당 몇 대인지만 적는다)
const indivParkingPerHome = computed(() => {
  const parking = Number(indivValue('ind.parking').replace(/[^\d.]/g, ''));
  const units = Number(sumVal('sum.units').replace(/[^\d.]/g, ''));
  if (!Number.isFinite(parking) || !Number.isFinite(units) || parking <= 0 || units <= 0) return '';
  return `${(parking / units).toFixed(1)}대`;
});
const indivAgeYears = computed(() => (/^\d{4}/.test(indivValue('ind.age')) ? buildingAgeText(indivValue('ind.age')) : ''));

// 세대수·층은 물건정보의 '정보요약'과 같은 값을 쓴다 (한쪽을 고치면 다른 쪽도 같이 바뀐다)
const indivUnitsText = computed(() => {
  const total = sumVal('sum.units');
  const area = sumVal('sum.areaUnits');
  if (!total && !area) return '-';
  const fmt = (v: string) => (v ? `${Number(v).toLocaleString('ko-KR')}세대` : '-');
  return `${fmt(total)} / ${fmt(area)}`;
});
const indivFloorText = computed(() => {
  const total = sumVal('sum.floorTotal');
  const cur = sumVal('sum.floorCurrent');
  // 호수는 주소에 이미 적혀 있어 여기서는 층까지만 적는다
  if (!total && !cur) return '-';
  return `${total || '-'}층 중 ${cur || '-'}층`;
});
const indivDongText = computed(() => {
  const total = indivValue('ind.dongTotal');
  const note = indivValue('ind.dongNote');
  const parts = [total ? `총 ${total}개동` : '', note ? `입지조건 ${note}` : ''].filter(Boolean);
  return parts.length > 0 ? parts.join(' / ') : '-';
});
const indivParkingText = computed(() => {
  // 가구당 몇 대인지가 판단에 쓰이는 값이라 그것만 적는다
  if (indivParkingPerHome.value) return `세대당 ${indivParkingPerHome.value}`;   // 무엇의 대수인지 글로(2026-11-13)
  const raw = indivValue('ind.parking');
  if (!raw) return '-';
  const count = Number(raw.replace(/[^\d.]/g, ''));
  return count > 0 ? `총 ${count.toLocaleString('ko-KR')}대` : raw;
});

// 층 가격율 — 아파트/빌라와 층수에 따라 기본값이 달라진다
const indivFloorRate = () => {
  const kind = /아파트/.test(auction.value?.propertyType ?? '') ? '아파트' : '빌라';
  const floor = sumVal('sum.floorCurrent');
  const num = floor.match(/(\d+)/)?.[1];
  const isTop = Boolean(num) && num === sumVal('sum.floorTotal');
  if (kind === '아파트') {
    if (num === '1') return '-10';
    if (num === '2') return '-5';
    if (num === '3' || isTop) return '-3';
    return '';
  }
  if (kind === '빌라') {
    // 엘베 따라(2026-11-12 사용자) — 엘베 없으면 4 · 5층 −10% · 3층 −5% · 2층 0, 엘베 있으면 4층까지 0 · 5층 −10%. 1층은 보정 없음
    const n = Number(num) || 0; if (!n) return '';
    const hasElev = indivValue('ind.elevator') === 'O';
    if (hasElev) return n >= 5 ? '-10' : '0';
    return n >= 4 ? '-10' : n === 3 ? '-5' : n === 2 ? '0' : '';
  }
  return '';
};
// 가격율 — 저장·입력은 숫자만, 표시는 뒤에 %를 붙인다 (indivValues에 '<id>.rate'로 저장)
// 세대수·주차수처럼 숫자만 들어가는 값은 천단위 콤마로 보여 준다
/** 개별성 고르기 · 자동값 보이는 글 — 저장 값은 그대로 두고(O · X), 보이는 글만 '있음 · 없음'(2026-11-13 사용자 '빌라 개별성 글 정리') */
const OX_ITEMS = new Set(['ind.elevator', 'ind.slope']);
const optText = (id: string, opt: string) => (OX_ITEMS.has(id) ? (opt === 'O' ? '있음' : opt === 'X' ? '없음' : opt) : opt);
const indivDisplay = (item: IndivItem) => {
  // 용적률 — 손으로 적은 값이 없으면 정보요약 값(표제부 · 단지정보)
  const raw = indivValue(item.id) || (item.id === 'ind.far' ? summaryFarText.value.replace(/[^\d.]/g, '') : '');
  if (!raw) return '-';
  if (item.suffix) {
    const num = raw.replace(/[^\d.]/g, '');
    return num ? `${num}${item.suffix}` : '-';
  }
  if (/^\d+$/.test(raw)) return Number(raw).toLocaleString('ko-KR');
  return optText(item.id, raw);
};
// 가격율 기본값은 0 — 항목마다 정해 둔 비율은 참고용이고, 직접 적은 값만 쓴다.
// (층은 아파트/빌라 규칙으로 자동 계산되는 값이 있으면 그것을 쓴다)
/** 개별성 비율 기본값 — 물건마다 적지 않아도 모든 물건에 들어간다(2026-11-11 사용자 '자동화하려는 것'). 물건에 직접 적은 값이 있으면 그 값.
 *  값은 사용자가 안산파크푸르지오 물건에 적어 둔 비율 그대로. 지하주차장 연결 · 용적률은 5%(K-apt 연결 전까지),
 *  수리유무 · 건물외부 · 건물내부는 적힌 값이 없어 항목 참고 비율. 층은 층수 규칙(indivFloorRate)이 따로 정한다 */
/** 빌라 개별성 기본 비율(2026-11-12 사용자) — 연식 20 · 주차 5 · 엘베 10 · 현관구조 5 · 경사 5 · 건물외부 5 · 건물내부 5. 나머지는 아래 공통 값 */
const INDIV_RATE_VILLA: Record<string, string> = { 'ind.age': '20', 'ind.parking': '5', 'ind.elevator': '10', 'ind.corridor': '5', 'ind.slope': '5', 'ind.mgmt': '5', 'ind.inside': '5' };
const rateDefaultOf = (id: string) => (!/아파트/.test(auction.value?.propertyType ?? '') && INDIV_RATE_VILLA[id]) || INDIV_RATE_DEFAULT[id] || '';
const INDIV_RATE_DEFAULT: Record<string, string> = {
  'ind.age': '20~30', 'ind.parking': '5', 'ind.elevator': '10', 'ind.corridor': '15', 'ind.slope': '5', 'ind.far': '5',
  'ind.mgmt': '5', 'ind.inside': '5',
  'ind.direction': '5', 'ind.type': '5', 'ind.rooms': '5', 'ind.view': '5', 'ind.sunlight': '5', 'ind.repair': '10',
  'ind.ugLink': '3', 'ind.dongPos': '5', 'ind.viewLake': '20~25',   // 지하주차장 연결 동 약 3%(강의) · 동 위치는 강의 '층 · 동 · 타입 개별 편차 약 5%'
};
/** 수리는 % 가 아니라 금액(만 원) — 20평대 기준 부분수리 1,000 · 올수리 2,000 · 샤시 +1,000(강의 2026-11-11). 칸에 적으면 그 금액 */
const REPAIR_MAN: Record<string, number> = { 부분수리: 1000, 올수리: 2000, 샤시: 1000 };
const repairDefaultMan = () => {
  const picked = indivList('ind.repair');
  const base = picked.includes('올수리') ? REPAIR_MAN.올수리 : picked.includes('부분수리') ? REPAIR_MAN.부분수리 : 0;
  return base + (picked.includes('샤시') ? REPAIR_MAN.샤시 : 0);
};
const repairMan = () => {
  if (!indivList('ind.repair').length) return 0;
  const typed = Number(indivValue('ind.repair.amt').replace(/[^\d]/g, ''));
  return typed > 0 ? typed : repairDefaultMan();
};
const repairText = (man: number) => (man > 0 ? `+${man.toLocaleString('ko-KR')}만` : '0');
const indivRateNum = (item: IndivItem) => {
  if (item.id === 'ind.floorNum') {
    return String(Math.abs(Number(floorRateOr())));
  }
  return rateDefaultOf(item.id) || '0';
};
const indivRateOf = (item: IndivItem) => `${indivValue(`${item.id}.rate`) || indivRateNum(item)}%`;
// 가격율 합계 · 개별성 적용가는 화면에서 뺐다(웹 2026-11-06 · 앱 2026-11-09)
// 여러 개 고르는 항목 — 쉼표로 이어 붙인 한 문자열로 저장한다
const indivMultiOpen = ref('');
// 층처럼 '목록에서 고르거나 직접 입력'인 칸
const indivComboText = ref('');
const pickIndivCombo = (id: string, value: string) => {
  setIndivValue(id, value);
  indivMultiOpen.value = '';
  indivComboText.value = '';
};
const applyIndivCombo = (id: string) => {
  const text = indivComboText.value.trim();
  if (!text) return;
  pickIndivCombo(id, text);
};
const indivList = (id: string) => indivValue(id).split(',').map((v) => v.trim()).filter(Boolean);
const toggleIndivMulti = (id: string, opt: string) => {
  const picked = indivList(id);
  const idx = picked.indexOf(opt);
  if (idx >= 0) picked.splice(idx, 1);
  else picked.push(opt);
  setIndivValue(id, picked.join(', '));
};
const setIndivValue = (id: string, value: string) => {
  const sf = surveyForm.value;
  if (!sf.indivValues) sf.indivValues = {};
  sf.indivValues[id] = value;
};
// PDF에서 알 수 있는 항목은 빈 칸일 때만 기본 선택을 넣어 준다
watch(
  [() => auction.value?.id, () => surveyForm.value?.mktConcAvg],
  () => {
    const a = auction.value;
    const sf = surveyForm.value;
    if (!a || !sf) return;
    if (!sf.indivValues) sf.indivValues = {};
    const v = sf.indivValues;
    // 선택지가 바뀌기 전에 저장된 값은 지금 목록에 없으면 지운다 (여러 개 고르는 항목은 남은 것만 유지)
    INDIV_GROUPS.forEach((g) => g.items.forEach((item) => {
      const opts = item.options;
      if (!opts || item.combo) return;   // 콤보는 '직접 입력'도 허용하므로 건드리지 않는다
      const cur = v[item.id] ?? '';
      if (!cur) return;
      if (item.multi) {
        const picked = cur.split(',').map((x) => x.trim()).filter(Boolean);
        const kept = picked.filter((x) => opts.includes(x));
        if (kept.length !== picked.length) v[item.id] = kept.join(', ');
      } else if (!opts.includes(cur)) {
        v[item.id] = '';
      }
    }));
    // 예전에 '20년 이내'처럼 저장해 둔 값은 연월 형식으로 다시 채운다
    if (!/^\d{4}-\d{2}$/.test(v['ind.age'] ?? '')) {
      const m = (a.buildingHeader?.approvalDate || a.approvalDate || '').match(/(\d{4})[-./]?(\d{2})/);
      v['ind.age'] = m ? `${m[1]}-${m[2]}` : '';
    }
    const digits = (raw: string | undefined) => (raw ?? '').replace(/[^\d]/g, '');
    // '339대(자주식:511대, 기계식:949대)'처럼 숫자가 여러 개면 맨 앞 숫자만 쓴다
    const firstNum = (raw: string | undefined) => (raw ?? '').replace(/,/g, '').match(/\d+/)?.[0] ?? '';
    // 세대수 — 단지정보 세대수, 없으면 표제부 가구수
    if (!/^\d+$/.test(v['ind.units'] ?? '')) {
      const units = digits(a.aptComplexInfo?.households) || digits((a.buildingHeader?.households ?? '').split('/').pop());
      v['ind.units'] = units;
    }
    // 주차수 — 단지 총 주차대수, 없으면 표제부 주차 (숫자가 여러 개면 첫 숫자)
    const parkingNow = Number(v['ind.parking'] ?? '');
    if (!/^\d+$/.test(v['ind.parking'] ?? '') || parkingNow > 100000) {
      v['ind.parking'] = firstNum(a.aptComplexInfo?.parkingTotal) || firstNum(a.buildingHeader?.unitTotalParking) || firstNum(a.buildingHeader?.parking);
    }
    // 용적률 — 표제부 값 (숫자만)
    if (!v['ind.far'] || !/[\d]/.test(v['ind.far'])) {
      const far = (a.buildingHeader?.floorAreaRatio ?? '').match(/[\d.]+/);
      v['ind.far'] = far ? far[0] : '';
    }
    // 동 — 총 동수(단지정보)와 입지조건 기본 문구
    if (!v['ind.dongTotal']) v['ind.dongTotal'] = firstNum(a.aptComplexInfo?.buildings);
    if (!v['ind.dongNote']) v['ind.dongNote'] = '500m내';
    if (!v['ind.corridor']) v['ind.corridor'] = structureFromCommonUse(a.buildingHeader?.commonUse);
    if (!v['ind.elevator']) {
      const has = elevatorFromPdf(a.buildingHeader?.elevator);
      if (has !== null) v['ind.elevator'] = has ? 'O' : 'X';
    }
    if (!v['ind.floorNum'] && a.buildingHeader?.unitFloor) {
      const m = a.buildingHeader.unitFloor.match(/(\d+)/);
      if (m) v['ind.floorNum'] = `${m[1]}F`;
    }
  },
  { immediate: true },
);

// 아파트 평형별 세대수 · 공급면적, 내 호실 공급면적 — 정보요약 · 단지정보 면적 종류 · 건축물정보 전유부(아파트만, 2026-11-10)
const complexAreas = ref<ComplexAreas | null>(null);
watch([() => auction.value?.id, isApartment] as const, async ([id, apt]) => {   // 물건 · 아파트 여부가 바뀔 때만(저장할 때마다 다시 돌지 않게)
  complexAreas.value = null;
  const addr = auction.value?.buildingHeader?.unitLocation || auction.value?.address;
  if (!id || !apt || !addr) return;
  const got = await getComplexAreas(addr, { deferMs: 3000 });
  if (auction.value?.id !== id) return;
  complexAreas.value = got;
  // 물건 문서 정보요약에도 남긴다 — 빈 칸일 때만(공급면적은 예전에 PDF 공용까지 더해 넣은 틀린 값도 바꾼다). 사람이 적은 값은 덮지 않는다
  const a = auction.value;
  const supply = got?.mine?.supply || 0;   // 이 호실 건축물대장 값만 — 다른 호실 값으로 메우지 않는다
  if (!a.basicSummary) a.basicSummary = {};
  const v = a.basicSummary;
  const ex = Number(String(a.buildingHeader?.unitExclusiveArea ?? '').replace(/[^\d.]/g, '')) || Number(a.buildingAreaM2) || 0;
  const common = Number(String(a.buildingHeader?.unitCommonArea ?? '').replace(/[^\d.]/g, '')) || 0;
  const oldWrong = ex > 0 && common > 0 ? (ex + common).toFixed(2) : '';
  let changed = false;
  if (supply > 0 && (!v['sum.supplyArea'] || v['sum.supplyArea'] === oldWrong) && v['sum.supplyArea'] !== supply.toFixed(2)) { v['sum.supplyArea'] = supply.toFixed(2); changed = true; }
  // 해당면적 세대수 = 내 호실과 전용면적이 같은 호실 수(네이버 평형과 같은 묶음, 50132 는 123). 자동으로 넣은 값엔 표('sum.areaUnitsAuto')를 남겨 다음에 고칠 수 있게.
  // 잠깐 쓰던 자동값(공급면적이 같은 호실 수 · 122)도 바꾼다. 사람이 적은 값은 덮지 않는다
  const sameEx = sameExclusiveCountOf(got);
  const units = areaUnitsOf(got, v['sum.areaUnits'] ?? '', v['sum.areaUnitsAuto'] ?? '');
  if (sameEx && units === String(sameEx) && v['sum.areaUnits'] !== units) { v['sum.areaUnits'] = units; v['sum.areaUnitsAuto'] = '1'; changed = true; }
  if (changed) void store.saveAuction(a, { silent: true });
}, { immediate: true });
/** 해당면적 세대수 — 사람이 적은 값이 먼저, 아니면 공급면적이 같은 호실 수(건축물대장) */
const myAreaUnits = computed(() => areaUnitsOf(complexAreas.value, sumVal('sum.areaUnits'), sumVal('sum.areaUnitsAuto')));
/** 공급면적 — 이 호실 건축물대장(전용 + 주건축물 공용)만. 같은 전용의 다른 호실 값으로 메우지 않는다(추정값 금지).
 *  PDF 공용면적엔 지하주차장까지 들어 있어 쓰지 않는다 */
const mySupplyM2 = computed(() => {
  if (complexAreas.value?.mine?.supply) return complexAreas.value.mine.supply;
  // 대장을 아직 못 받았거나 이 화면에서 못 받으면 — 정보요약에 저장해 둔 이 호실 대장 값(옛 PDF 전용+공용 합은 빼고)
  const a = auction.value;
  const ex = Number(String(a?.buildingHeader?.unitExclusiveArea ?? '').replace(/[^\d.]/g, '')) || Number(a?.buildingAreaM2) || 0;
  const common = Number(String(a?.buildingHeader?.unitCommonArea ?? '').replace(/[^\d.]/g, '')) || 0;
  const saved = Number(String(a?.basicSummary?.['sum.supplyArea'] ?? '').replace(/[^\d.]/g, '')) || 0;
  return saved > 0 && !(ex > 0 && common > 0 && saved.toFixed(2) === (ex + common).toFixed(2)) ? saved : 0;
});
// 건축물정보 — 웹과 같다(2026-12-12 사용자 '앱도 웹과 동일하게'). 빈 칸은 PDF 값이 먼저, 없으면 건축물대장 표제부 · 이 호실 면적.
// 물건 문서에는 쓰지 않는다(웹과 같이 bldDong 한 곳에만). 웹 안에 띄운 화면(webEmbed)은 이 카드를 쓰지 않아 부르지 않는다
const bldTitle = ref<BuildingTitle | null>(null);
watch(() => auction.value?.id, async (id) => {
  bldTitle.value = null;
  const addr = auction.value?.buildingHeader?.unitLocation || auction.value?.address;
  if (webEmbed || !id || !addr) return;
  const t = await getBuildingTitle(addr).catch(() => null);
  if (auction.value?.id === id) bldTitle.value = t;
}, { immediate: true });
/** 빌라 · 오피스텔 호실 면적(아파트는 위 complexAreas) — 전유부 전용 · 공용이 비었을 때만 받는다 */
const bldMineOther = ref<{ exclusive: number; supply: number } | null>(null);
watch([() => auction.value?.id, isApartment] as const, async ([id, apt]) => {
  bldMineOther.value = null;
  const h = auction.value?.buildingHeader;
  const addr = h?.unitLocation || auction.value?.address;
  if (webEmbed || !id || apt || !addr || (h?.unitExclusiveArea && h?.unitCommonArea)) return;
  const got = await getComplexAreas(addr, { deferMs: 3000 }).catch(() => null);
  if (auction.value?.id === id) bldMineOther.value = got?.mine ?? null;
}, { immediate: true });
const BLD_FILL_KEYS = ['households', 'landAreaTotal', 'buildingCoverage', 'buildingAreaTotal', 'floorAreaRatio', 'totalFloorArea', 'mainUse', 'permitDate', 'startDate', 'floors', 'elevator', 'approvalDate', 'parking'] as const;
const bldView = computed(() => {
  const a = auction.value;
  const h: Record<string, string> = {};
  Object.entries(a?.buildingHeader ?? {}).forEach(([k, v]) => { if (typeof v === 'string') h[k] = v; });
  const bt = bldTitle.value; let fromReg = false;
  if (bt) BLD_FILL_KEYS.forEach((k) => { if (!h[k] && bt[k]) { h[k] = bt[k]; fromReg = true; } });
  const mine = (isApartment.value ? complexAreas.value?.mine : bldMineOther.value) ?? null;
  const m2 = (n: number) => `${n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}㎡ (${(n / 3.305785).toFixed(2)}평)`;
  if (!h.unitExclusiveArea && mine && mine.exclusive > 0 && !a?.buildingAreaM2) { h.unitExclusiveArea = m2(mine.exclusive); fromReg = true; }
  if (!h.unitCommonArea && mine && mine.supply > mine.exclusive) { h.unitCommonArea = m2(mine.supply - mine.exclusive); fromReg = true; }
  const structure = a?.structureType || bt?.structure || '';
  if (!a?.structureType && bt?.structure) fromReg = true;
  const hasTitle = !!(h.landAreaTotal || h.buildingAreaTotal || h.totalFloorArea);
  const hasUnit = !!(h.unitExclusiveArea || h.unitLocation);
  return { h, fromReg, structure, hasTitle, hasUnit };
});
/** 아파트 면적 한 줄 '공급㎡ (전용)' — 웹 aptAreaOf 와 같다(단위는 고정카드 ㎡ · 평 단추) */
const bldAptArea = computed(() => {
  const a = auction.value;
  const ex = Number(a?.buildingAreaM2) || complexAreas.value?.mine?.exclusive || 0;
  return aptAreaText(mySupplyM2.value || null, ex, areaUnit.value);
});
/** 단지정보 면적종류 — 건축물대장 공급면적마다 세대수 · 내 호실(타입 · 평형으로 묶지 않는다). 받기 전이면 PDF 평형 이름만 */
const aptAreaRows = computed(() => {
  if (complexAreas.value?.groups.length) return supplyRowsOf(complexAreas.value, webEmbed ? areaUnit.value : 'm2');
  return (auction.value?.aptComplexInfo?.areaTypes ?? '').split(/\s*,\s*/).filter(Boolean).map((text) => ({ text, count: 0, mine: false }));
});

// ===== 웹 손품조사 — 단지 수급(2026-11-10 · 웹만) =====
// 총세대수 · 현재 매물수 · 12개월 거래량 · 해당 세대수로 매물율 · 거래율 · 월평균 거래 · 매물소화기간을 계산한다.
// 거래량은 이 단지(같은 지번) 국토부 매매(정상 + 직거래, 계약해제 제외), 조회일부터 12개월. 짐작한 값은 넣지 않는다
const supRows = ref<CaseTradeRow[]>([]);
/** 같은 동의 실거래 줄 · 내 물건 지역(좌표 · 지번) — 단지 입지비교 */
const supDongRows = ref<CaseTradeRow[]>([]);
/** 시군구 전체 거래(1년) — 단지 입지비교 반경 범위 */
const supAllRows = ref<CaseTradeRow[]>([]);
/** 입지비교 건물 연식 — 건축물대장 동 묶음(umd|지번 → 사용승인 연도). 연식 한 규칙(buildYearRule). 위쪽에 둔다 — 아래에 두니 먼저 도는 감시가 읽다 멈췄다(2026-12-05) */
const cmpBldYears = ref<Record<string, number>>({});
const supRegion = ref<{ sido: string; sigungu: string; dong: string; jibun: string; lat: number; lng: number } | null>(null);
const supLoaded = ref(false);
// 물건이 바뀔 때만 — 배열을 돌려주는 한 함수로 지켜보면 저장할 때마다(물건 객체가 바뀔 때마다) 다시 돌았다
/** 매매수요 조회 기간(위 · 시세분석과 같은 자리 · 같은 꼴, 사용자가 고르고 [조회]) — 고른 값 cmpQMonths, 받아 온 값 cmpScopeMonths.
 *  받는 실거래는 1년(≤12개월) 또는 2년, 아래 결과(입지비교 · 낙찰 표시)는 조회한 개월만. 새로 열어도 마지막 조회 값(규칙 query-is-intent, 2026-12-01 사용자) */
const CMP_QM_KEY = 'son.cmp.qm';
const CMP_QMONTHS: Array<[3 | 6 | 12 | 24, string]> = [[3, '3개월'], [6, '6개월'], [12, '1년'], [24, '2년']];
const cmpScopeMonths = ref<3 | 6 | 12 | 24>((() => { try { const v = Number(localStorage.getItem(CMP_QM_KEY)); return ([3, 6, 12, 24].includes(v) ? v : 12) as 3 | 6 | 12 | 24; } catch { return 12; } })());
const cmpQMonths = ref<3 | 6 | 12 | 24>(cmpScopeMonths.value);
const cmpScopeYears = computed<1 | 2>(() => (cmpScopeMonths.value > 12 ? 2 : 1));
/** [조회]를 누를 때마다 다시 받는다(같은 기간이어도) — 시세분석 조회와 같은 동작 */
const cmpQueryN = ref(0);
/** 누른 게 보이게 — 받아 온 것이 바로 와도 '조회 중…'을 잠깐(0.6초) 보이고, 끝나면 조회한 시각을 적는다 */
const cmpQBusy = ref(false);
const cmpQueriedAt = ref('');
const cmpQueryRun = () => {
  cmpQueryN.value += 1; cmpQBusy.value = true;
  const t0 = Date.now();
  const done = () => { const d = new Date(); cmpQueriedAt.value = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; window.setTimeout(() => { cmpQBusy.value = false; }, Math.max(0, 600 - (Date.now() - t0))); };
  window.setTimeout(() => { const stop = watch(() => supLoaded.value, (ok) => { if (ok) { stop(); done(); } }, { immediate: true }); }, 0);
  cmpScopeMonths.value = cmpQMonths.value; cmpMonths.value = cmpQMonths.value; cmpDraft.value = { ...cmpDraft.value, months: cmpQMonths.value };
  try { localStorage.setItem(CMP_QM_KEY, String(cmpQMonths.value)); } catch { /* 그만 */ }
};
// 앱 손품조사 — 탭을 한 번 열면 웹 손품조사와 같은 입지비교(시군구 실거래 · 건물마다 주변시설)를 돌려 내 빌라 입지순위를 낸다(2026-12-13 사용자 '웹 결과 그대로').
// 다른 탭에선 받지 않는다(무거움). 한 번 켜면 그 물건에선 켜 둔다 — 탭을 오갈 때 다시 받지 않게
const appLocOn = ref(false);
watch([() => activeTab.value, () => auction.value?.id], ([t]) => { if (appPrice && t === 'survey') appLocOn.value = true; }, { immediate: true });
watch([() => auction.value?.id, () => webEmbed, () => cmpScopeYears.value, () => cmpQueryN.value, () => appLocOn.value] as const, async ([id, web0, yrs, , appLoc]) => {
  const web = web0 || appLoc;   // 앱도 웹처럼 시군구 줄 · 지역까지 받는다
  supRows.value = []; supLoaded.value = false; supDongRows.value = []; supAllRows.value = []; supRegion.value = null;
  const a = auction.value;
  // 아파트 · 빌라 모두 — 빌라도 입지비교(건물마다)에 이 실거래를 쓴다(2026-11-12). 단지 수급 상자는 아파트만 보인다
  // 앱 — ④ 단지 수급분석(아파트)에 쓸 이 단지 거래만 받는다. 입지비교는 웹 저장본으로 그려 시군구 거래는 받지 않는다(2026-11-15 사용자)
  const appSup = !web && appPrice && isApartment.value;
  if (!id || !(web || appSup) || !a?.address || (!isApartment.value && !sonpumMode && !appLoc)) return;
  const out = await analyzeAddress({ address: a.address, propertyType: priceKind.value, years: web ? yrs : 1 }).catch(() => null);
  if (auction.value?.id !== id || (web && yrs !== cmpScopeYears.value)) return;
  supRows.value = out?.rows ?? []; supLoaded.value = true;
  if (!web) return;
  supDongRows.value = out?.dongRows ?? []; supAllRows.value = out?.allRows ?? []; supRegion.value = out?.region ?? null;   // 단지 입지비교 — 같은 동 · 시군구 줄, 내 좌표
}, { immediate: true });
const supDeals = computed(() => {
  const w = tradeWindowOf(Date.now(), 12);
  const from = `${w.start.getFullYear()}${String(w.start.getMonth() + 1).padStart(2, '0')}${String(w.start.getDate()).padStart(2, '0')}`;
  return supRows.value.filter((r) => (r.kind === '매매' || r.kind === '직거래') && r.contractDate.replace(/\D/g, '') >= from);
});
/** 상자 제목의 단지(건물) 이름 — 고정카드와 같은 값: 적어 둔 건물명 → 주소 속 건물명 → PDF 단지명 */
const supName = computed(() => sumVal('sum.buildingName') || buildingNameOf(auction.value?.address ?? '') || (auction.value ? complexNameOf(auction.value) : ''));
const supNum = (v: string) => Number(String(v ?? '').replace(/[^\d]/g, '')) || 0;
/** 총세대수 — 자동값만(정보요약 세대수: PDF 단지정보 · 건축물대장). 손으로 적지 않는다 */
const supHouseholds = computed(() => supNum(sumVal('sum.units')));
const supListings = computed(() => supNum(sumVal('sup.listings')));
/** 해당 세대수 — 자동값만(짐작하지 않는다). 모르면 0 → 총세대수 기준 */
const supAreaUnits = computed(() => sameExclusiveCountOf(complexAreas.value));   // 이 호실과 공급면적이 같은 세대(건축물대장)
/** 그 평형의 공부상 전용면적 — 거래는 전용면적만 있어 이 값과 같은 거래를 센다 */
const supMyArea = computed(() => complexAreas.value?.mine?.exclusive || Number(auction.value?.buildingAreaM2) || 0);
const supDealCount = computed(() => (supAreaUnits.value && supMyArea.value
  ? supDeals.value.filter((r) => Math.abs(r.areaM2 - supMyArea.value) < 0.005).length
  : supDeals.value.length));
const supBase = computed(() => supAreaUnits.value || supHouseholds.value);
/** 아래 수요지표 — 위 동 수요분석과 같은 네 지표 · 같은 순서(중요한 것부터, 짝끼리) · 같은 등급 규칙(services/demandGrade).
 *  기준은 해당 평형(해당 세대수를 모르면 단지 전체) */
const supStats = computed(() => {
  const base = supBase.value; const deals = supDealCount.value; const listings = supListings.value;
  const monthly = deals / 12;
  const ready = supLoaded.value;
  const absorb = listings > 0 ? (deals / listings) * 100 : 0;
  const clear = listings > 0 && monthly > 0 ? listings / monthly : 0;
  const turnover = base > 0 ? (deals / base) * 100 : 0;
  const burden = base > 0 && listings > 0 ? (listings / base) * 100 : 0;
  const row = (id: DemandMetric, label: string, plain: string, value: string, ok: boolean, n: number) => {
    const grade = demandGradeOf(id, ok, n);
    // 매물율은 단지 하나 기준 3%(대장 아파트 2~3% 정상, 동 전체는 5%)
    const fit = id === 'burden' && ok ? (n <= COMPLEX_BURDEN_LINE ? '적합' : '부적합') : demandFitText(grade);
    return { id, label, plain, value, grade, fit };
  };
  // 중요한 것부터 — 종합 의견을 정하는 거래 회전율 · 매물율을 앞에, 그다음 짝인 매물 소화율 · 소화기간(2026-11-10)
  return [
    row('turnover', '거래 회전율', '단지 거래가 얼마나 활발한가', ready && base > 0 ? `${dec1(turnover)}%` : '-', ready && base > 0, turnover),
    row('burden', '매물율', DEMAND_PLAIN.burden, burden > 0 ? `${dec1(burden)}%` : '-', burden > 0, burden),
    row('absorb', '매물 소화율', DEMAND_PLAIN.absorb, ready && listings > 0 ? `${dec1(absorb)}%` : '-', ready && listings > 0, absorb),
    row('clear', '매물 소화기간', DEMAND_PLAIN.clear, clear > 0 ? `${dec1(clear)}개월` : '-', clear > 0, clear),  ];
});
/** 단지 수요분석 기초수치 ⓘ — 값이 어디서 왔는지 */
const SUP_TIPS: Record<'deal' | 'units' | 'areaUnits' | 'listings', Array<[string, string]>> = {
  deal: [['출처', '국토부 아파트 매매 실거래 — 이 단지(동일지번)'], ['기간', '조회일부터 지난 12개월'], ['계산', '정상 + 직거래, 계약해제 제외'], ['해당평형', '이 호실과 전용면적이 같은 거래']],
  units: [['출처', 'PDF 단지정보 · 건축물대장 세대수']],
  areaUnits: [['출처', '건축물대장 전유공용면적'], ['기준', '이 호실과 전용면적이 같은 세대(네이버 평형과 같은 묶음)']],
  listings: [['입력', '네이버 부동산에서 해당평형 매매 매물을 세어 적는다'], ['단추', '네이버매물 — 이 단지를 가운데 둔 매매 지도']],
};
/** 칸에 마우스를 대면 그 값과 이어진 칸이 같이 빨갛게 — 위 동 수요분석(DM_LIT_LINKS)과 같은 짝.
 *  세대수 칸은 계산에 실제로 쓰는 쪽(해당 세대수가 있으면 해당 세대수)이 켜진다 */
const supLitKey = ref('');
const supLit = (id: string) => {
  const k = supLitKey.value;
  if (!k) return false;
  const base = supAreaUnits.value ? 'areaUnits' : 'units';
  const links: Record<string, string[]> = {
    turnover: ['turnover', 'deal', base], absorb: ['absorb', 'deal', 'listings'], burden: ['burden', 'listings', base], clear: ['clear', 'listings', 'deal'],
    deal: ['deal', 'turnover', 'absorb', 'clear'], [base]: [base, 'turnover', 'burden'], listings: ['listings', 'absorb', 'burden', 'clear'],
  };
  return (links[k] ?? [k]).includes(id);
};
/** 단지 수요분석 지표 ⓘ — 공식 · 뜻은 실제 계산 기준(해당평형)으로, 기준 · 적정 · 위험 줄은 위 동 수요분석과 같은 글(services/demandGrade) */
const supTip = (m: DemandMetric): Array<[string, string]> => {
  const p = !!supAreaUnits.value;
  const deal = p ? '해당평형 12개월 거래량' : '12개월 거래량';
  const units = p ? '해당평형 세대수' : '총 세대수';
  const listings = p ? '현재 매물수(해당평형)' : '현재 매물수';
  const who = p ? '이 아파트 평형' : '이 단지';
  const head: Record<DemandMetric, Array<[string, string]>> = {
    turnover: [['공식', `${deal} ÷ ${units} × 100`], ['의미', `${who} 중 1년에 몇 %가 손바뀜되나`]],
    absorb: [['공식', `${deal} ÷ ${listings} × 100`], ['의미', `나와 있는 ${who} 매물 중 한 해에 몇 %가 팔리나`]],
    burden: [['공식', `${listings} ÷ ${units} × 100`], ['의미', `${who} 가운데 지금 팔려고 내놓은 집이 몇 %인가`], ['예', '123세대에 매물 6건이면 약 5%']],
    clear: [['공식', `${listings} ÷ ${p ? '해당평형 월평균 거래량' : '월평균 거래량'}`], ['의미', `${who} 매물이 다 팔리는 데 걸리는 달 수`]],
  };
  return [...head[m], ...demandTip(m, who, true, true).filter(([k]) => k !== '공식' && k !== '의미' && k !== '예')];
};
const openSupNaver = () => { const addr = auction.value?.address; if (addr) void openNaverComplexListing(addr, 'apt'); };
/** 종합 의견 — 매물수(해당평형)를 넣었을 때만 */
const supOpinion = computed(() => {
  const base = supBase.value; const deals = supDealCount.value; const listings = supListings.value;
  return demandOpinionOf(listings > 0 ? (deals / listings) * 100 : 0, base > 0 ? (deals / base) * 100 : 0, supLoaded.value && base > 0 && listings > 0, true, base > 0 ? (listings / base) * 100 : 0, COMPLEX_BURDEN_LINE);   // 단지 수요분석은 아파트만 — 회전율 선 3%
});
const setSupVal = (key: string, v: string | number) => setSumVal(key, String(supNum(String(v)) || ''));

// 주차수 · 엘베 — PDF에 없으면 그 필지의 건축물대장(표제부)에서 채운다. 사람이 넣은 값은 덮지 않는다
watch(() => auction.value?.id, async (id) => {
  const a = auction.value;
  if (!id || !a?.address) return;
  const v0 = surveyForm.value?.indivValues ?? {};
  const needParking = !/^\d+$/.test(v0['ind.parking'] ?? '');
  const needElevator = !v0['ind.elevator'];
  if (!needParking && !needElevator) return;
  const facts = await getBuildingFacts(a.address);
  if (!facts || auction.value?.id !== id) return;
  const sf = surveyForm.value;
  if (!sf.indivValues) sf.indivValues = {};
  const v = sf.indivValues;
  let changed = false;
  if (!/^\d+$/.test(v['ind.parking'] ?? '') && facts.parking > 0) { v['ind.parking'] = String(facts.parking); changed = true; }
  if (!v['ind.elevator']) { v['ind.elevator'] = facts.elevator > 0 ? 'O' : 'X'; changed = true; }
  if (changed) void persistSurvey({ silent: true });   // 건축물대장 자동 채움 — 최근 작성에 남기지 않는다
}, { immediate: true });

// K-apt — 아파트는 오래된 단지도 관리 단지면 주차 · 승강기 · 세대수가 있다(건축물대장 총괄표제부가 빈 구축, 2026-11-15 사용자).
// 비어 있는 칸만 채운다(사람이 넣은 값 · PDF · 건축물대장 값은 덮지 않는다)
const kaptSgg = ref('');
watch(() => `${auction.value?.id ?? ''}|${isApartment.value}`, async () => {
  const id = auction.value?.id; const a = auction.value;
  kaptSgg.value = '';
  if (!id || !a?.address || !isApartment.value) return;
  const region = await resolveRegionFromAddress(a.address).catch(() => null);
  if (!region?.lawdCd5 || auction.value?.id !== id) return;
  kaptSgg.value = region.lawdCd5;
  const v0 = surveyForm.value?.indivValues ?? {};
  const needParking = !/^\d+$/.test(v0['ind.parking'] ?? '') || Number(v0['ind.parking']) === 0;
  const needUnits = !sumVal('sum.units');
  if (!needParking && v0['ind.elevator'] && !needUnits) return;
  const f = await kaptFactsOf(region.lawdCd5, region.dong, supName.value, region.jibun);
  if (!f || auction.value?.id !== id) return;
  const sf = surveyForm.value; if (!sf.indivValues) sf.indivValues = {};
  const v = sf.indivValues; let changed = false;
  const park = f.parkUp + f.parkDown;
  if ((!/^\d+$/.test(v['ind.parking'] ?? '') || Number(v['ind.parking']) === 0) && park > 0) { v['ind.parking'] = String(park); changed = true; }
  if (!v['ind.elevator']) { v['ind.elevator'] = f.elevators > 0 ? 'O' : 'X'; changed = true; }
  if (!sumVal('sum.units') && f.households > 0) { setSumVal('sum.units', String(f.households)); changed = true; }
  if (changed) void persistSurvey({ silent: true });
}, { immediate: true });

// 카드마다·단락마다 따로 여닫는다. deal = 급매가의 1.실거래가 조사,
// listing = 2.저렴매물조사 (예전에는 둘이 location 하나를 같이 썼다)
// 손품분석 ④ 호가분석은 편집 단추 없이 칸이 늘 열려 있다(적으면 손을 멈출 때 저장)
const editingSurvey = ref({ field: false, deal: false, listing: sonpumMode || appPrice, individuality: false, realUser: false, demand: false });
/** silent — 사람이 고친 게 아닌 자동 채움(주차 · 엘베, 경매지번 실거래가)은 '최근 작성'에 남기지 않는다 */
const persistSurvey = async (opts: { silent?: boolean } = {}) => {
  if (!auction.value) return;
  await store.saveAuction(auction.value, opts.silent ? { silent: true } : {});
};
/** 글자를 칠 때마다 저장하면 한 글자에 한 번씩 서버로 간다.
 *  값은 바로 화면에 반영하고(저장은 메모리에 이미 끝나 있다), 손을 멈추면 그때 한 번 적는다.
 *  — 예전에는 엔터를 치거나 칸 밖을 눌러야(change) 값이 들어가서, 적고 바로 저장을 누르면
 *    방금 친 글자가 사라졌다. 이제 치는 즉시 들어간다. */
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const persistSoon = () => {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saveTimer = null; void persistSurvey(); }, 700);
};
onBeforeUnmount(() => { if (saveTimer) { clearTimeout(saveTimer); void persistSurvey(); } });
/* 저장 대기 중(손을 멈춘 지 0.7초 전)에 서버에서 물건이 새로 내려오면, 방금 친 글자 없이 물건이 통째로 바뀌어
   칸에서 숫자 · 글자가 사라졌다(호가 · 면적 · 주소, 2026-12-13 사용자). 대기 중인 조사 값은 새 물건에 그대로 옮겨 붙인다.
   내려온 값은 이 화면이 앞서 저장한 것이라 대기 중인 값이 그보다 새롭다. 곧 저장되면 서버도 같아진다 */
watch(auction, (n, o) => {
  if (!saveTimer || !n || !o || n === o || n.id !== o.id || !o.surveyForm || n.surveyForm === o.surveyForm) return;
  n.surveyForm = o.surveyForm;
}, { flush: 'sync' });
// 편집 구역의 칸은 저장을 눌러야 들어갔다 — 안 누르고 나가면 사라졌다.
// 이제 어느 칸이 바뀌든 손을 멈추면 적고, '완료'는 닫으면서 한 번 더 적는다.
// 값이 실제로 바뀌었을 때만 — 저장하면 물건이 새 객체로 바뀌어 '바뀌었다'고 또 저장하는 고리가 생겼다(손품조사 ④ 칸은 늘 열려 있다)
let surveyJson = '';
watch(() => auction.value?.id, () => { surveyJson = ''; });   // 다른 물건으로 바뀌면 처음부터(그 물건을 읽은 것만으로 저장하지 않게)
// 서버에서 새 물건이 내려오면(다른 창 · 다른 화면이 저장) surveyForm 이 통째로 새 객체가 된다 — 그때는 기준만 바꾸고 저장하지 않는다.
// 이 화면에서 칸을 고쳐 같은 객체 안이 바뀔 때만 저장한다. (예전에는 내려온 값도 '바뀌었다'며 다시 저장해,
// 손품조사를 연 창이 둘이면 서로 받아 다시 쓰는 고리가 1초마다 돌았다 — 탭 깜빡임 · 최근 작성 '방금')
watch(
  () => auction.value?.surveyForm,
  (sf, prev) => {
    const json = JSON.stringify(sf ?? null);
    if (json === surveyJson) return;
    const first = !surveyJson;
    surveyJson = json;
    if (sf !== prev) return;   // 새로 내려온 물건 — 저장하지 않는다
    if (!first && Object.values(editingSurvey.value).some(Boolean)) persistSoon();
  },
  { deep: true, immediate: true },
);
/** 개별성 분석 입력 상태 — 앱 · 웹 모두 편집 단추로 연다(유사 목록을 넣을 때 편집 화면이 필요하다) */
const indivEditing = computed(() => editingSurvey.value.individuality);
const saveSurveyAndClose = async (key: keyof typeof editingSurvey.value) => {
  if (!auction.value) return;
  await store.saveAuction(auction.value);
  editingSurvey.value[key] = false;
};

// === 현장조사 항목 ===
type FieldRow = {
  id: string;
  label: string;
  options?: string[];
  /** 여러 개 고를 수 있는 항목 */
  multi?: boolean;
  /** 선택 옆에 붙는 입력칸 */
  extra?: { id: string; placeholder: string; money?: boolean };
  /** 직접 적는 항목 */
  text?: boolean;
  /** 적는 칸 앞 기호 단추(눌러 넣고 이어서 숫자) — 출입문 · 현관 비번(2026-12-21 사용자) */
  keys?: string[];
  placeholder?: string;
  suffix?: string;
  /** 줄 밑에 비고 한 칸을 더 낸다 — 고른 값만으로는 모자란 말을 적는 자리 */
  note?: boolean;
  /** 누구에게 들었나 — O/X 와는 따로 고른다 (들은 사람과 확인 여부는 다른 값이다) */
  who?: { id: string; options: string[] };
  /** 비고 자리를 글칸이 아니라 '고르는 칸'으로 — 여러 개 고를 수 있다.
   *  현장에서 자판을 두드리는 것보다 눌러 고르는 편이 빠른 항목들이다. */
  noteOptions?: string[];
  /** 웹 현장조사 — 고르는 단추(하나만, 다시 누르면 해제). 값은 다른 항목(id)의 고르는 비고에 opts 글로 담는다(2026-12-12).
   *  앱의 예전 줄(건물관리 · CCTV · 도어 …)과 같은 자리를 읽고 써서 두 화면이 맞는다. labels 는 단추 글(O · X 등) */
  choice?: { id: string; opts: string[]; labels?: string[]; tones?: Array<'g' | 'b' | 'n'> };
  /** 웹 현장조사 — 개별성 값(indivValues)을 바로 고르는 단추. 묶음마다 하나(groups), multi 면 여럿. 손품조사 개별성과 같은 값 */
  indiv?: { id: string; groups: string[][]; multi?: boolean; labels?: Record<string, string>; badv?: string[]; goodv?: string[] };
};
/** 비고 값이 앉을 자리 — 항목 id 뒤에 붙인다 */
const fieldNoteId = (id: string) => `${id}.note`;
/** 열려 있는 '고르는 비고' — 한 번에 하나만 */
const fsPickOpen = ref('');
/** 골라 둔 것들 — 쉼표로 이어 한 칸에 담는다.
 *  고를 수 있는 것이 바뀌면 옛 값이 남는다('동·서' 가 '동향·서향' 이 된 뒤의 '서')
 *  — 지금 목록에 없는 값은 보여 주지 않고, 다음에 고를 때 같이 지워진다. */
const fieldPickList = (id: string, options?: string[]) => fieldVal(fieldNoteId(id))
  .split(',').map((v) => v.trim())
  .filter((v) => !!v && (!options || options.includes(v)));
/** '외벽크랙 O' 에서 'O' 를 뗀 이름 — 같은 항목의 O 와 X 를 가려내는 데 쓴다 */
const pickBase = (opt: string) => opt.replace(/\s[OX]$/, '');
const toggleFieldPick = (id: string, opt: string, options?: string[]) => {
  // 한 항목에 O 와 X 가 같이 남으면 말이 안 된다 — 같은 이름의 반대쪽은 지운다
  const picked = fieldPickList(id, options).filter((v) => v === opt || pickBase(v) !== pickBase(opt));
  const at = picked.indexOf(opt);
  if (at >= 0) picked.splice(at, 1);
  else picked.push(opt);
  setFieldValNow(fieldNoteId(id), picked.join(', '));
};
/** O/X 두 짝짜리 줄인가 — 그런 줄은 단추 둘 대신 체크 하나로 받는다.
 *  확인했으면 체크, 아니면 빈 칸. 'X' 를 따로 누를 까닭이 없다. */
const isOxRow = (item: FieldRow) => (item.options?.length === 2
  && item.options[0] === 'O' && item.options[1] === 'X');
/** 항목마다 O·X 를 짝지어 목록을 만든다 — '외벽크랙 O', '외벽크랙 X' … */
const oxPicks = (...names: string[]) => names.flatMap((n) => [`${n} O`, `${n} X`]);
/** 공과금 금액칸 — 숫자만 받던 칸이라 '미납 3개월' 같은 말을 적을 수가 없었다.
 *  글자를 그대로 받되, 숫자만 적은 경우에는 천 단위 쉼표를 붙여 준다. */
const setFieldMoneyText = (id: string, el: HTMLInputElement) => {
  const raw = el.value;
  const next = /^[\d,]*$/.test(raw)
    ? raw.replace(/,/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    : raw;
  setFieldValNow(id, next);
  // 쉼표를 다시 찍어 준 경우에는 칸도 맞춰 준다 (값이 그대로면 화면이 안 바뀐다)
  if (el.value !== next) el.value = next;
};
const FIELD_SECTIONS: Array<{ title: string; special?: 'report'; items: FieldRow[] }> = [
  {
    title: '① 현장조사',
    // 빌라에 가서 움직이는 차례 그대로 세운다 — 멀리서 집을 올려다보며 확인하는
    // 향·뷰·실외기·외벽, 한 바퀴 돌며 보는 것, 마지막으로 문 앞의 엘리베이터 · 비번.
    // 사람에게 묻는 것(우편함 · 공과금 · 관리비 · 누수 · 임차인)은 ③ 입찰자 현황조사로 모았다 (앱 · 웹 같게)
    items: [
      // 자판을 두드리는 대신 눌러 고른다 — 현장에서는 그편이 빠르다
      { id: 'fs.aspect', label: '향 / 뷰', options: ['O', 'X'], noteOptions: ['동향', '서향', '남향', '북향', '뻥뷰', '단지내뷰'] },
      { id: 'fs.outdoorUnit', label: '실외기', options: ['O', 'X'], noteOptions: ['실외기 있음', '실외기 없음'] },
      { id: 'fs.exterior', label: '건물관리', options: ['O', 'X'], noteOptions: oxPicks('외벽크랙', '필로티천장누수') },
      { id: 'fs.trash', label: '분리수거', options: ['O', 'X'], noteOptions: oxPicks('분리수거') },
      // 건물을 한 바퀴 돌며 보는 것
      { id: 'fs.cctv', label: 'CCTV 보안', options: ['O', 'X'], noteOptions: ['CCTV 있음', 'CCTV 없음'] },
      { id: 'fs.parkList', label: '주차장관리', options: ['O', 'X'], noteOptions: ['리스트 있음', '리스트 없음'] },
      { id: 'fs.bikeKeep', label: '자전거보관', options: ['O', 'X'], noteOptions: ['사용', '방치'] },
      { id: 'fs.cleanCo', label: '계단청소', options: ['O', 'X'], noteOptions: oxPicks('관리') },
      { id: 'fs.elevator', label: '엘리베이터', options: ['O', 'X'], noteOptions: ['엘리베이터 있음', '엘리베이터 없음'] },
      { id: 'fs.doorCode', label: '출입문비번', text: true, keys: ['bell', 'key', '#', '*'], placeholder: '비밀번호입력' },   /* 공동현관 — 종(호출) · 열쇠 · 샵 · 별(2026-12-21 사용자) */
      { id: 'fs.entryCode', label: '현관비번', text: true, keys: ['#', '*'], placeholder: '비밀번호입력' },
    ],
  },
  {
    title: '② 수리상태',
    items: [
      { id: 'fs.door', label: '도어', options: ['O', 'X'], noteOptions: ['분양상태', '교체'] },
      { id: 'fs.doorLock', label: '도어락', options: ['O', 'X'], noteOptions: ['분양상태', '교체'] },
      { id: 'fs.window', label: '샷시', options: ['O', 'X'], noteOptions: ['분양상태', '교체'] },
    ],
  },
  {
    // 문 앞에서 눈으로 보는 것(수리상태)을 먼저 적고, '누가 살고 있나'는 맨 뒤에 적는다.
    // 맨 위 '입찰자 현황조사' 고르는 줄은 템플릿에 따로 있고, 아래 줄들이 그 밑에 붙는다
    title: '③ 입찰자 현황조사',
    special: 'report',
    items: [
      { id: 'fs.mailbox', label: '우편함', options: ['O', 'X'], noteOptions: oxPicks('전기요금', '가스요금', '수도요금') },
      // '\n' 으로 줄을 나눈다 — 한 줄로 두면 '사용현황'이 어중간하게 끊긴다
      { id: 'fs.utility', label: '전기가스수도\n사용현황', options: ['O', 'X'], noteOptions: oxPicks('단전', '단수', '가스차단') },
      // 사람에게 묻는 것 — 금액·연락처가 따라붙는 줄들
      {
        id: 'fs.mailMaint', label: '미납관리비', options: ['O', 'X'],
        who: { id: 'fs.mailMaintWho', options: ['동대표'] },
        extra: { id: 'fs.mailMaintAmt', placeholder: '금액 및 기타 입력', money: true },
      },
      {
        id: 'fs.roofLeak', label: '누수', options: ['O', 'X'], noteOptions: ['누수 있음', '누수 없음'],
        who: { id: 'fs.roofLeakWho', options: ['임차인', '입주민', '동대표'] },
      },
      {
        id: 'fs.tenantContact', label: '임차인탐문', options: ['O', 'X'],
        who: { id: 'fs.tenantWho', options: ['임차인', '입주민', '동대표'] },
        extra: { id: 'fs.tenantPhone', placeholder: '연락처입력' },
      },
      {
        id: 'fs.tenantCar', label: '임차인차량', options: ['O', 'X'],
        extra: { id: 'fs.tenantCarInfo', placeholder: '임차인 연락처 및 차량번호' },
      },
    ],
  },
];
/** 웹 현장조사 — 카테고리로 나눈 꼴(2026-12-12 사용자). 고르는 칸은 모두 단추(펼치는 목록 없이). 앱은 아직 위 꼴 */
const FIELD_SECTIONS_WEB = computed<Array<{ title: string; special?: 'report'; items: FieldRow[] }>>(() => {
  const all = FIELD_SECTIONS.flatMap((sec) => sec.items);
  const row = (id: string) => all.find((r) => r.id === id)!;
  // O · X 한 쌍 — 뜻에 맞는 색(시안 2026-12-13): oxB = O 가 나쁨(크랙 · 누수 …), oxG = O 가 좋음(CCTV · 엘베 …), oxN = 좋고 나쁨 없음
  const oxT = (tones: Array<'g' | 'b' | 'n'>) => (id: string, label: string, of: string, o: string, x: string, labels = ['O', 'X']): FieldRow => ({ id, label, choice: { id: of, opts: [o, x], labels, tones } });
  const oxB = oxT(['b', 'g']); const oxG = oxT(['g', 'b']);
  const pick = (id: string, label: string, of: string, opts: string[], labels?: string[]): FieldRow => ({ id, label, choice: { id: of, opts, labels } });
  const ind = (id: string, label: string, groups: string[][], multi = false, labels?: Record<string, string>, badv?: string[], goodv?: string[]): FieldRow => ({ id: `${id}.f`, label, indiv: { id, groups, multi, labels, badv, goodv } });
  const ug = unitPickGroups.value;
  return [
    {
      title: '① 건물현황',
      items: [
        oxB('fs.crackOx', '외벽크랙', 'fs.exterior', '외벽크랙 O', '외벽크랙 X'),
        oxB('fs.pilotiOx', '필로티천장누수', 'fs.exterior', '필로티천장누수 O', '필로티천장누수 X'),
        oxB('fs.oldOx', '노후도', 'fs.exterior', '노후 O', '노후 X'),
        oxB('fs.moldOx', '곰팡이결로', 'fs.exterior', '곰팡이결로 O', '곰팡이결로 X'),
        // 경사는 탐문에서 뺐다(2026-12-13 사용자) — 값은 손품조사 개별성에 그대로
        oxG('fs.trashOx', '분리수거', 'fs.trash', '분리수거 O', '분리수거 X'),
        oxG('fs.cleanOx', '계단청소', 'fs.cleanCo', '관리 O', '관리 X'),
        oxG('fs.cctvOx', 'CCTV', 'fs.cctv', 'CCTV 있음', 'CCTV 없음'),
        oxG('fs.parkOx', '주차장관리', 'fs.parkList', '리스트 있음', '리스트 없음'),
        oxG('fs.bikeOx', '자전거보관', 'fs.bikeKeep', '사용', '방치', ['사용', '방치']),
        oxG('fs.elevOx', '엘리베이터', 'fs.elevator', '엘리베이터 있음', '엘리베이터 없음'),
      ],
    },
    {
      // 타입 · 구조 · 향 · 일조량 · 뷰 · 수리유무는 손품조사 '호실 개별성'과 같은 값(indivValues)
      title: '② 호실현황',
      items: [
        ind('ind.type', '타입', (ug['ind.type'] ?? []).map((g) => g.opts)),
        ind('ind.rooms', '구조', (ug['ind.rooms'] ?? []).map((g) => g.opts)),
        // 현관구조 — 호실현황으로(2026-12-12 사용자). 값은 개별성 그대로 '계단식 · 복도식', 단추 글만 짧게
        ind('ind.corridor', '현관구조', [['계단식', '복도식']], false, { 계단식: '계단', 복도식: '복도' }),
        ind('ind.direction', '향', [['동', '서', '남', '북']]),
        ind('ind.sunlight', '일조량', [['좋음', '보통', '나쁨']], false, undefined, ['나쁨']),
        ind('ind.view', '뷰', [VIEW_OPTS], false, undefined, ['벽뷰']),
        oxB('fs.outdoorOx', '실외기', 'fs.outdoorUnit', '실외기 있음', '실외기 없음'),   // 실외기는 있으면 나쁨(O 빨강 · X 초록) — 중립 파랑이던 것(2026-12-14 사용자)
      ],
    },
    { title: '③ 출입', items: [row('fs.doorCode'), row('fs.entryCode')] },
    {
      // 수리상태 — 수리유무(개별성과 같은 값) · 도어 · 도어락 · 샷시(2026-12-12 사용자). 단추 글은 '분양'으로 짧게, 값은 앱과 같은 '분양상태'
      title: '④ 수리상태',
      items: [
        ind('ind.repair', '수리유무', [['부분수리', '올수리', '샤시']], true),
        pick('fs.doorPick', '도어', 'fs.door', ['분양상태', '교체'], ['분양', '교체']),
        pick('fs.doorLockPick', '도어락', 'fs.doorLock', ['분양상태', '교체'], ['분양', '교체']),
        pick('fs.windowPick', '샷시', 'fs.window', ['분양상태', '교체'], ['분양', '교체']),
      ],
    },
    {
      // 체크 칸은 모두 뺐다(2026-12-13 사용자 '체크리스트 다 없애'). 우편함 · 전기가스수도는 세 가지만, 미납관리비 · 누수는 다른 줄과 같은 O · X 한 쌍
      title: '⑤ 입찰자 현황조사',
      special: 'report',
      items: [
        { id: 'fs.mailbox', label: '우편함', noteOptions: ['전기요금', '가스요금', '수도요금'] },
        { id: 'fs.utility', label: '전기가스수도\n사용현황', noteOptions: ['단전', '단수', '가스차단'] },
        { ...oxB('fs.mailMaintOx', '미납관리비', 'fs.mailMaint', '미납관리비 O', '미납관리비 X'), who: { id: 'fs.mailMaintWho', options: ['동대표'] }, extra: { id: 'fs.mailMaintAmt', placeholder: '금액 및 기타 입력', money: true } },
        { ...oxB('fs.roofLeakOx', '누수', 'fs.roofLeak', '누수 있음', '누수 없음'), who: { id: 'fs.roofLeakWho', options: ['임차인', '입주민', '동대표'] } },
        { id: 'fs.tenantContact', label: '임차인탐문', who: { id: 'fs.tenantWho', options: ['임차인', '입주민', '동대표'] }, extra: { id: 'fs.tenantPhone', placeholder: '연락처입력' } },
        { id: 'fs.tenantCar', label: '임차인차량', extra: { id: 'fs.tenantCarInfo', placeholder: '임차인 연락처 및 차량번호' } },
      ],
    },
  ];
});
/** 앱 탐문 — 웹과 같은 묶음, 자전거보관만 뺀다(2026-12-12 사용자) */
const FIELD_SECTIONS_APP = computed(() => FIELD_SECTIONS_WEB.value.map((sec) => ({ ...sec, items: sec.items.filter((i) => i.id !== 'fs.bikeOx') })));
/** 고르는 단추 — 고른 글(없으면 ''), 같은 묶음의 다른 것은 지운다, 다시 누르면 해제 */
const choicePicked = (c: { id: string; opts: string[] }) => fieldPickList(c.id).find((t) => c.opts.includes(t)) ?? '';
const setChoice = (c: { id: string; opts: string[] }, v: string) => {
  const now = choicePicked(c);
  const rest = fieldPickList(c.id).filter((t) => !c.opts.includes(t));
  if (now !== v) rest.push(v);
  setFieldValNow(fieldNoteId(c.id), rest.join(', '));
};
/** 개별성 단추 — 묶음마다 하나(multi 면 하나씩 켜고 끈다). 손품조사 개별성과 같은 칸 */
const fsIndivOn = (f: { id: string }, opt: string) => indivList(f.id).includes(opt);
const fsIndivPick = (f: { id: string; groups: string[][]; multi?: boolean }, opt: string) => {
  if (f.multi) { toggleIndivMulti(f.id, opt); persistSoon(); return; }
  indivPickOne(f.id, opt, f.groups.find((g) => g.includes(opt)) ?? [opt]);
};
/* ===== 웹 탐문 — 묶음별 채운 수 · 줄 색(좋음 · 나쁨) · 맨 위 '주의' 한 줄(시안 2026-12-13) ===== */
/** ⑤ 입찰자 현황조사 줄 중 나쁜 쪽 — 누수 있음 · 단전 · 단수 · 가스차단, 미납관리비를 적었으면 */
const FS_BAD_PICKS: Record<string, string[]> = { 'fs.roofLeak': ['누수 있음'], 'fs.utility': ['단전', '단수', '가스차단', '단전 O', '단수 O', '가스차단 O'] };   // 예전 값('단전 O')도 나쁨으로
const fsFilled = (it: FieldRow): boolean => {
  if (it.choice) return !!choicePicked(it.choice);
  if (it.indiv) return indivList(it.indiv.id).length > 0;
  if (it.text) return !!fieldVal(it.id).trim();
  return !!(fieldVal(it.id) || fieldPickList(it.id, it.noteOptions).length || (it.extra && fieldVal(it.extra.id).trim()) || (it.who && fieldVal(it.who.id)));
};
const fsTone = (it: FieldRow): '' | 'g' | 'b' | 'n' => {
  if (it.choice) { const v = choicePicked(it.choice); if (!v) return ''; return it.choice.tones?.[it.choice.opts.indexOf(v)] ?? 'n'; }
  if (it.indiv) { const vs = indivList(it.indiv.id); if (!vs.length) return ''; if (vs.some((v) => it.indiv!.badv?.includes(v))) return 'b'; if (vs.some((v) => it.indiv!.goodv?.includes(v))) return 'g'; return 'n'; }
  if (it.id === 'fs.mailMaint') return it.extra && fieldVal(it.extra.id).trim() ? 'b' : '';   // 예전 줄(앱 옛 꼴)
  const bad = FS_BAD_PICKS[it.id];
  return bad && fieldPickList(it.id, it.noteOptions).some((v) => bad.includes(v)) ? 'b' : '';
};
const fsSecCount = (sec: { special?: 'report'; items: FieldRow[] }) => {
  const extra = sec.special === 'report' ? 1 : 0;
  return { n: sec.items.length + extra, f: sec.items.filter(fsFilled).length + (extra && surveyForm.value.surveyReport.length ? 1 : 0) };
};
const fsAllCount = computed(() => (webEmbed ? FIELD_SECTIONS_WEB.value : FIELD_SECTIONS_APP.value).reduce((t, sec) => { const c = fsSecCount(sec); return { n: t.n + c.n, f: t.f + c.f }; }, { n: 0, f: 0 }));
const setExtraNote = (key: string, value: string) => {
  setFieldVal(`fs.${key}.note`, value);
  persistSoon();
};

// === 매매수요 (빌라) — 동단위 수요·공급 지표 ===
// 주소는 시 > 구 > 동 순서로 받고, 시/도는 서울·경기·인천만 다룬다.
// 손으로 적는 칸은 총 매물수 하나 — 12개월 거래량 · 총 세대수는 자동값만
/** 총 매물수는 네이버에서 사람이 세어 적는 값이라 받아 오는 시각이 없다.
 *  대신 '적은 시각'을 같이 남겨 말풍선의 갱신 줄에 쓴다. 비우면 시각도 지운다.
 *  (지우는 건 '' 로 해야 한다 — merge 저장이라 delete 로는 서버 값이 안 지워진다) */
const LISTINGS_AT_ID = 'fs.dm.listingsAt';
const setListingsVal = (value: string) => {
  setFieldVal('fs.dm.listings', value);
  setFieldVal(LISTINGS_AT_ID, value.replace(/[^\d.]/g, '') ? updateStamp() : '');
  persistSoon();
};
const dmNum = (id: string) => {
  const n = Number(fieldVal(id).replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
// ① 동단위 거래회전율 = 거래량 ÷ 총세대수 × 100
// 조사 대상 동 이름 — 주소에서 '○○동/읍/면/리'를 뽑아 '검암동 거래회전율'처럼 쓴다.
// (아파트 동 번호인 '101동' 같은 건 숫자로 시작하므로 걸러 낸다)
const surveyDongName = computed(() => {
  const address = auction.value?.address || auction.value?.roadAddress || '';
  const hit = address
    .trim()
    .split(/\s+/)
    .find((token) => /^[가-힣]+[0-9]*(동|읍|면|리|가)$/.test(token) && !/^\d/.test(token));
  return hit ?? '';
});
/** 제목에 쓸 지역 이름 — 못 찾으면 예전처럼 '동단위' */
const surveyAreaLabel = computed(() => surveyDongName.value || '동단위');

/** 국토부 공동주택가격 열람 — 유사물건은 자동조회가 안 되니 직접 찾아 적어야 한다.
 *  주소를 복사해 두면 그 창에 붙여 넣기만 하면 된다. */
const openOfficialPriceSite = () => {
  void copyText(jibunAddress.value);
  window.open('https://www.realtyprice.kr/notice/town/nfSiteLink.htm', '_blank');
};

// 총 매물수도 자동으로 받을 길이 없다 — 네이버 부동산에서 그 동을 띄워 주고 눈으로 세어 넣게 돕는다
const openListingLookup = () => {
  const dong = surveyDongName.value;
  if (!dong) {
    flashToast('주소에서 동 이름을 찾지 못했습니다.', 'error');
    return;
  }
  // 네이버 부동산의 동 검색 주소는 지역에 따라 '없는 동'으로 떨어진다.
  // 그래서 첫 화면만 띄우고, 검색어는 클립보드에 넣어 바로 붙여넣게 한다.
  if (naverPlace.value) { openNaverListing(naverListingQuery.value, naverPlace.value, publicTradeType.value); return; }
  void copyText(naverListingQuery.value);
  openNaverListing(naverListingQuery.value);
};
/** '인천광역시 서구 검암동' — 네이버 지도를 그 동 가운데에 세울 검색어 */
const naverListingQuery = computed(() => {
  const area = (auction.value?.address ?? '').trim().split(/\s+/).slice(0, 2).join(' ');
  return [area, surveyDongName.value].filter(Boolean).join(' ').trim();
});
/** 그 동 가운데 자리 — 물건(동)이 바뀌면 다시 찾는다. 누르는 순간 찾으면 브라우저가 새 창을 막아 미리 찾아 둔다 */
const naverPlace = ref<{ lat: number; lng: number } | null>(null);
watch(naverListingQuery, async (q) => {
  naverPlace.value = null;
  if (!q || !surveyDongName.value) return;
  try {
    const p = await geocodeAddress(q);
    if (q === naverListingQuery.value && p && Number.isFinite(p.lat) && Number.isFinite(p.lng)) naverPlace.value = { lat: p.lat, lng: p.lng };
  } catch { /* 못 찾으면 검색어 복사로 */ }
}, { immediate: true });

// 12개월 거래량 기본값 — 그 동의 다세대·연립 실거래 1년치 건수.
// 회전율 분모가 '동 전체 다세대·연립 세대수'라 면적 조건은 걸지 않는다.
const deal12mAuto = ref(0);
// 같은 조회에서 빠진 건수 — 툴팁에 적어 가격정보 탭과 대조할 수 있게 한다
const deal12mDirect = ref(0);
const deal12mCancelled = ref(0);
// 이 숫자를 언제 받아 온 것인지 — 말풍선 '갱신' 줄에 적는다 (UPDATE 표기와 같은 모양)
const deal12mUpdatedAt = ref('');
// 그 동의 다세대·연립 세대수 — 건축물대장에서 합산한다 (직접 입력이 있으면 그 값이 우선)
const unitsAuto = ref(0);
const unitsUpdatedAt = ref('');
/** 받아 오기가 어떻게 끝났나 — 못 받았으면 숫자 대신 '모름' 으로 적는다 */
const deal12mState = ref<FetchState>('fresh');
const unitsState = ref<FetchState>('fresh');
const officialPriceState = ref<FetchState>('fresh');
/** 공동주택 공시가격 — 브이월드에서 그 호실의 최신 기준연도 값을 받아 온다.
 *  PDF 파싱값은 단위가 깨져 들어오는 일이 있어(1,228 처럼) 이쪽을 우선한다. */
const officialPriceAuto = ref(0);
const officialPriceYear = ref('');
/** 어느 호실 값인지 — 말풍선에 같이 적어 눈으로 검산할 수 있게 */
const officialPriceUnit = ref('');
/** 공동주택가격 조회가 끝났나 — 물건현황에서 '조회 중…' / '못 찾음' 을 가른다 */
const officialPriceDone = ref(false);
/** 물건현황 PDF 표기 — 웹과 같다. 기본값 '1억 미만'은 PDF 값이 아니라 빼고, '1억 이상'은 PDF 에서만 온다 */
const officialPdfNote = computed(() => auction.value?.officialPriceNote
  || (auction.value?.officialPriceBand === '1억 이상' ? '공시가 1억 이상' : ''));
const fetchOfficialPrice = async () => {
  const target = auction.value;
  if (!target?.address) { officialPriceDone.value = true; return; }
  officialPriceDone.value = false;
  try { await fetchOfficialPriceInner(target); } finally { officialPriceDone.value = true; }
};
const fetchOfficialPriceInner = async (target: AuctionDetail) => {
  officialPriceState.value = 'fresh';
  // 주소에서 지역·지번·호수를 뽑아 공시가격까지 한 번에 — 관리자 도구와 같은 모듈이다
  const got = await loadOrFail(() => lookupAddress(target.address, { areaM2: subjectAreaM2.value }));
  if (got.state === 'failed') {
    // 못 받아온 것을 0 으로 두지 않는다 — 화면에는 '모름' 으로 적는다
    officialPriceState.value = 'failed';
    officialPriceAuto.value = 0;
    officialPriceYear.value = '';
    officialPriceUnit.value = '';
    return;
  }
  const hit = got.value;
  if (!hit?.price) return;
  officialPriceAuto.value = hit.price.price;
  officialPriceYear.value = hit.price.year;
  officialPriceUnit.value = priceUnitText(hit.price);
};
/** ⓘ 말풍선에 적을 내용 — 지표결과(dmTipData)와 같은 '라벨 + 사실' 꼴로 한곳에 모은다.
 *  여기 없는 키는 예전처럼 한 줄 글로 나간다. */
const noteTipRows = computed<Record<string, Array<[string, string]>>>(() => ({
  jeonseRate: [
    ['공식', `공동주택가 × ${mktJeonseRate.value}%`],
    ['의미', '허그 보증 126% 전세가 추정치'],
    ['수정', '편집해서 퍼센트 비율을 고칠 수 있음'],
  ],
  pubRatio: [
    ['공식', '실거래가 ÷ 공동주택가 × 100'],
    ['의미', '공시가격 대비 실거래가 수준'],
  ],
  pubPrice: officialPriceRows.value,
  loc: [
    ['조사', '지역 내 호재 · 공급 · 입지조건 (호갱, 네부)'],
    ['확인', '전세가 · 평당가로 등수 확인'],
  ],
  probe: [
    ['O', '확인'],
    ['X', '미확인'],
  ],
  jeonseRatio: [
    ['공식', '전세가 ÷ 매매가 × 100'],
    ['의미', '매매가에서 전세보증금이 차지하는 몫'],
    ['높으면', '적은 돈으로 사지만 역전세·깡통 위험이 커진다'],
    ['자료', '위 두 줄의 실제 거래값을 그대로 나눈다'],
  ],
  dong: [
    ['출처', 'PDF 주소'],
    ['주소', jibunAddress.value || '-'],
    ['쓰임', '거래량 조회 · 세대수/매물수 바로가기'],
  ],
  recv: [
    ['참조', '가격정보 → 경매지번 실거래가'],
    ['자료', `단지전체 (국토부) 최근 ${PLACE_HISTORY_YEARS}년`],
    ['들어옴', '거래일자 · 층 · 매매/전세 실거래가 — 비행기 선택, 없으면 가장 최근 거래'],
    ['전용면적', 'PDF 기본정보'],
    ['계산', '평단가 = 매매 실거래가 ÷ 전용면적(평)'],
  ],
  rank: [
    ['등수', '입지조건에 따라 등수화한다'],
    ['기준', '입지조건에 가까운 거리 — 5분(400m) 1등 · 10분(800m) 2등 · 그 밖 3등'],
    ['입력방법', '기본은 자동 입력 · 손으로 적으면 그 값이 파란 글씨로 선다'],
    ['교통', '지하철 우선 · 버스정류장'],
    // 조건을 한 줄씩 늘어놓으니 어디까지가 한 묶음인지 보이지 않았다.
    // '\n' 으로 줄을 나누면 말풍선이 값 칸 안에서 들여쓴 채 쌓아 준다
    ['입지조건', [
      '인프라 (대형마트, 대형병원, 상권)',
      '공원 (공원)',
      '학교 (초등학교, 어린이집)',
      '학원가 (학원)',
    ].join('\n')],
    ['룸수', '직접 고른다 — 세대구성·입지조건이 따라 바뀐다'],
    ['평균', '조건별 등수를 평균 내어 최종 등수'],
    ['수요', '세대구성 → 입지조건 → 수요자'],
  ],
}));
const noteRows = (key: string) => noteTipRows.value[key] ?? null;
/** 자동으로 채워도 되는 공동주택가 — 유사물건은 다른 집이라 이 물건의 공시가를 쓰면 안 된다.
 *  브이월드는 이 물건의 지번·호수로만 조회하므로 유사물건 값은 직접 찾아 적어야 한다. */
const officialPriceUsable = computed(() => (
  mktMode('d') === MKT_MODES[1] ? 0 : officialPriceAuto.value
));
/** 공동주택가 ⓘ — 어디서 온 값인지, 언제 기준인지 */
const officialPriceRows = computed<Array<[string, string]>>(() => {
  if (mktVal(mk('d', 'pub'))) return [['입력', '직접 입력 · 자동값보다 우선']];
  if (mktMode('d') === MKT_MODES[1]) {
    return [
      ['대상', '유사물건 — 다른 집이라 자동조회가 안 된다'],
      ['찾기!', '부동산공시가격알리미에서 그 집 공시가 확인'],
    ];
  }
  if (officialPriceAuto.value <= 0) return [['조회', '결과 없음 · 직접 입력']];
  const rows: Array<[string, string]> = [
    ['출처', '국토교통부 공시가격 API · 실시간'],
    ['기준', `${officialPriceYear.value}-01-01 · 연 1회 공시`],
  ];
  if (officialPriceUnit.value) rows.push(['대상', officialPriceUnit.value]);
  rows.push(['인증', `브이월드 개발키 · ${VWORLD_KEY_EXPIRES} 만료`]);
  return rows;
});
/** 화면에 쓸 공동주택가 — 손으로 적은 값이 있으면 그 값, 없으면 받아 온 값 */
const mktPubValue = computed(() => parseDigits(mktVal(mk('d', 'pub'))) || officialPriceUsable.value);
const mktPubText = computed(() => (mktPubValue.value > 0 ? mktPubValue.value.toLocaleString('ko-KR') : '-'));
const fetchDongUnits = async () => {
  const address = auction.value?.address;
  if (!address) return;
  unitsState.value = 'fresh';
  const fail = () => { unitsState.value = 'failed'; unitsAuto.value = 0; unitsUpdatedAt.value = ''; };
  try {
    // 동 세대수 — 시장분석과 같은 저장본 하나(cacheDongUnitsAll, services/dongUnits). 예전엔 여기만 따로 cacheDongUnits 에 쌓았다(2026-12-02)
    const got = await dongUnitEntry(address, 'villa');
    if (!got) { fail(); return; }
    unitsState.value = 'fresh';
    unitsAuto.value = got.value;
    unitsUpdatedAt.value = updateStamp(got.savedAt);
  } catch {
    fail();
  }
};
// 기준수치 칸의 도움말 — 갖다 대면 까만 말풍선으로 띄운다.
// 브라우저 기본 툴팁(흰 네모)은 모양을 못 고쳐서 쓰지 않는다.
type DmTipKey = '' | 'deal' | 'units' | 'listings' | 'monthly'
  | 'turn' | 'burden' | 'clear' | 'absorb'
  | 'total' | 'gTurn' | 'gBurden' | 'gClear' | 'gAbsorb';
const dmTip = ref<DmTipKey>('');
/** 제목 옆 파란 안내글 → ⓘ 말풍선. PC는 오버, 폰은 눌러서 본다 */
const noteTip = ref('');
const noteEnter = (key: string, evt: Event) => {
  if (!hasHover) return;
  placeNote(evt);
  noteTip.value = key;
};
const noteLeave = () => { if (hasHover) noteTip.value = ''; };
// 말풍선은 한 번에 하나만 띄운다 — 폰은 마우스를 떼는 동작이 없어
// 다른 것을 누르면 앞의 것이 저절로 닫혀야 한다
watch(dmTip, (v) => { if (v) noteTip.value = ''; });
watch(noteTip, (v) => { if (v) dmTip.value = ''; });
// 말풍선은 화면에 붙어 뜨기 때문에, 화면을 움직이면 엉뚱한 자리를 가린다 — 그때는 닫는다
const closeTips = (e?: Event) => {
  // 펼친 목록 안을 굴리는 것은 화면이 움직이는 게 아니다 — 그때 닫으면 목록을 내려 볼 수가 없다
  const t = e?.target;
  if (t instanceof Element && t.closest('.adp-rcase-list, .adp-agency-options, .adp-multi-panel')) return;
  dmTip.value = ''; noteTip.value = ''; addrTip.value = '';
  mktLitKey.value = ''; dmLitKey.value = '';
  // 웹 — 펼친 고르기 목록(면적 · 룸수 · 케이스)도 닫는다. 화면이 움직이면 목록이 위 고정 줄을 뚫고 올라가 보였다
  if (webEmbed) { bandOpen.value = false; roomOpen.value = false; caseOpen.value = false; }
};
onMounted(() => window.addEventListener('scroll', closeTips, true));

// 상단 고정줄(탭·주소) 아래에 또 붙일 것이 있다 — 예상수익분석의 제목·날짜 줄.
// 그 높이는 주소가 한 줄이냐 두 줄이냐로 달라지므로 재서 CSS 로 흘려보낸다.
const stickyHead = ref<HTMLElement | null>(null);
let headObserver: ResizeObserver | null = null;
onMounted(() => {
  const el = stickyHead.value;
  if (!el) return;
  const apply = () => {
    const h = Math.round(el.getBoundingClientRect().height);
    document.documentElement.style.setProperty('--adp-head-h', `${h}px`);
  };
  apply();
  if (typeof ResizeObserver !== 'undefined') {
    headObserver = new ResizeObserver(apply);
    headObserver.observe(el);
  }
});
onBeforeUnmount(() => {
  headObserver?.disconnect();
  headObserver = null;
  document.documentElement.style.removeProperty('--adp-head-h');
});
onBeforeUnmount(() => window.removeEventListener('scroll', closeTips, true));
/** 말풍선 세로 위치 — 화면 기준(fixed)으로 띄워 가장자리에서 잘리지 않게 한다 */
const noteTop = ref(0);
/** 웹은 화면이 넓어 좌우 끝까지 늘이면 한 줄이 너무 길다 — ⓘ 아래에 작게(최대 360) 띄운다 */
const NOTE_W = 360;
const noteLeft = ref(0);
const tipLeftAt = (el: HTMLElement) =>
  Math.round(Math.max(10, Math.min(el.getBoundingClientRect().left - 12, window.innerWidth - NOTE_W - 10)));
const noteStyle = computed(() => (webEmbed
  ? { top: `${noteTop.value}px`, left: `${noteLeft.value}px`, right: 'auto', width: 'max-content', maxWidth: `${NOTE_W}px`, textAlign: 'left' as const }
  : { top: `${noteTop.value}px` }));
const placeNote = (evt: Event) => {
  const el = evt.currentTarget as HTMLElement | null;
  if (!el) return;
  noteTop.value = Math.round(el.getBoundingClientRect().bottom + 6);
  noteLeft.value = tipLeftAt(el);
};
const toggleNote = (key: string, evt: Event) => {
  if (noteTip.value === key) { noteTip.value = ''; return; }
  placeNote(evt);
  noteTip.value = key;
};
/** 마우스가 있는 환경인가 — 폰에서는 오버가 없어 눌러야만 뜬다.
 *  오버 쪽을 켜 두면 손가락이 닿자마자 떴다 사라져 읽을 틈이 없다. */
const hasHover = typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
const tipEnter = (key: DmTipKey) => { if (hasHover) dmTip.value = key; };
/* 웹 — 꼬리 자리를 미리 적어 둔 % 대신, 말풍선을 연 ⓘ 의 실제 자리에서 잰다.
   (적어 둔 % 는 네 칸 표 기준이라 세 칸 표에서는 '총 매물수' 설명이 '총 세대수' 아래에 떴다) */
let lastTipBtn: HTMLElement | null = null;
const rememberTipBtn = (e: Event) => {
  const b = (e.target as HTMLElement | null)?.closest?.('.adp-dm-info') as HTMLElement | null;
  if (b) lastTipBtn = b;
};
onMounted(() => {
  document.addEventListener('mouseover', rememberTipBtn, true);
  document.addEventListener('pointerdown', rememberTipBtn, true);
});
onBeforeUnmount(() => {
  document.removeEventListener('mouseover', rememberTipBtn, true);
  document.removeEventListener('pointerdown', rememberTipBtn, true);
});
const dmArrowPx = ref(0);
const dmFlip = ref(false);
watch(dmTip, (v) => {
  if (!webEmbed || !v) return;
  void nextTick(() => {
    const bubble = document.querySelector('.adp-dm-bubble.is-web') as HTMLElement | null;
    const wrap = bubble?.parentElement;
    if (!bubble || !wrap || !lastTipBtn) return;
    const w = wrap.getBoundingClientRect();
    const b = lastTipBtn.getBoundingClientRect();
    dmArrowPx.value = Math.round(b.left + b.width / 2 - w.left);
    dmFlip.value = dmArrowPx.value > w.width / 2;
  });
});
/** 말풍선 꼬리 자리 — 웹은 잰 값, 앱은 적어 둔 % */
const dmArrowStyle = (key: string) => (webEmbed && dmArrowPx.value
  ? { '--arrow': `${dmArrowPx.value}px` }
  : { '--arrow': dmTipData.value[key]?.arrow ?? '12%' });
const dmIsFlip = (key: string) => (webEmbed && dmArrowPx.value ? dmFlip.value : parseFloat(dmTipData.value[key]?.arrow ?? '0') > 50);
const tipLeave = () => { if (hasHover) dmTip.value = ''; };
const DM_ROW1: DmTipKey[] = ['deal', 'units', 'turn', 'monthly'];   // 거래 회전율이 윗줄, 총 매물수가 아랫줄(2026-12-13 사용자)
// ③ 블록을 ②로 합치면서 'total' 말풍선도 ② 줄에서 띄운다
const DM_ROW3: DmTipKey[] = ['gTurn', 'gBurden', 'gClear', 'gAbsorb'];
/** 칸마다 띄울 설명 — 꼬리 위치(arrow)는 그 칸이 선 자리에 맞춘다 */
/** 말풍선 라벨 끝의 '!' 는 '사용자가 직접 해야 하는 일' 표시 — 초록으로 보여 준다 */
const tipAct = (label: string) => label.endsWith('!');
const tipLabel = (label: string) => label.replace(/!$/, '');
/** 수요지표 ⓘ — 웹 읍면동 수급분석과 같은 글(합격선 '3% 이상 적합' 등 — 빌라 1.5% → 3%는 2026-12-03). 등급 A~C 글은 뺐다 */
const dmTipWhat = computed(() => (isApartment.value ? '아파트' : '연립·다세대'));
const dmTipData = computed<Record<string, { arrow: string; rows: Array<[string, string]> }>>(() => ({
  deal: { arrow: '12%', rows: [
    ['출처', '국토부 실거래가 API · 자동 입력'],
    ['갱신', `24시간 후 업데이트${deal12mUpdatedAt.value ? ` (${deal12mUpdatedAt.value})` : ''}`],
    ...(dmPer.value ? [
      ['범위', `${surveyAreaLabel.value} · ${publicTradeTypeLabel.value} · 최근 ${dmPerLabel.value === '연' ? '1년' : dmPerLabel.value}(웹 손품조사 기간)`],
      ['계산', `정상 ${(dmPer.value.total - dmPer.value.direct).toLocaleString('ko-KR')}건 + 직거래 ${dmPer.value.direct.toLocaleString('ko-KR')}건 = ${dmPer.value.total.toLocaleString('ko-KR')}건`],
      ['제외', `계약해제 ${dmPer.value.cancelled.toLocaleString('ko-KR')}건 (없던 거래)`],
      ['표시', `${dmPerLabel.value === '연' ? '1년' : dmPerLabel.value} 거래량 | 월평균 거래량`],
    ] as Array<[string, string]> : [
      ['범위', `${surveyAreaLabel.value} · ${publicTradeTypeLabel.value} · 최근 12개월`],
      ['계산', `정상 ${(deal12mAuto.value - deal12mDirect.value).toLocaleString('ko-KR')}건 + 직거래 ${deal12mDirect.value.toLocaleString('ko-KR')}건 = ${deal12mAuto.value.toLocaleString('ko-KR')}건`],
      ['제외', `계약해제 ${deal12mCancelled.value.toLocaleString('ko-KR')}건 (없던 거래)`],
      ['표시', '1년 거래량 | 월평균 거래량'],
    ] as Array<[string, string]>),
  ] },
  units: { arrow: '37%', rows: [
    ['출처', '건축HUB(건축물대장) · 자동 입력'],
    ['갱신', `30일 후 업데이트${unitsUpdatedAt.value ? ` (${unitsUpdatedAt.value})` : ''}`],
    ['범위', `${surveyAreaLabel.value} 연립·다세대 · 도시형생활주택(빌라형)`],
    ['합산', '건물마다의 세대수를 모두 더한 값'],
  ] },
  listings: { arrow: '12%', rows: [
    ['입력', '직접 입력'],
    ...(fieldVal(LISTINGS_AT_ID) ? [['갱신', `입력함 (${fieldVal(LISTINGS_AT_ID)})`] as [string, string]] : []),
    ['이동!', '네이버 부동산'],
    ['찾기!', `${surveyAreaLabel.value} 매물 수`],
  ] },
  monthly: { arrow: '87%', rows: [
    ['공식', dmPer.value && dmPer.value.months !== 12 ? `${dmPerLabel.value} 거래량 ÷ ${dmPer.value.months}` : '12개월 거래량 ÷ 12'],
    ['의미', '1년 거래량을 나눈 한 달 평균 거래 건수'],
  ] },
  turn: { arrow: '62%', rows: demandTip('turnover', dmTipWhat.value, isApartment.value) },
  burden: { arrow: '37%', rows: demandTip('burden', dmTipWhat.value, isApartment.value) },
  clear: { arrow: '87%', rows: demandTip('clear', dmTipWhat.value, isApartment.value) },
  total: { arrow: '72%', rows: [
    ['대상', '매물 소화율 · 매물 소화기간 · 거래 회전율 · 매물율'],
    ['공식', '네 등급을 A 3 · B 2 · C 1로 바꿔 평균을 낸다'],
    ['기준', '평균 2.5↑ A · 1.5↑ B · 그 아래 C'],
    ['조건', '네 등급 중 셋 이상 매겨져야 종합등급이 나온다'],
  ] },
  gTurn: { arrow: '12%', rows: [
    ['기준', 'A 5%↑ · B 3~5% · C 1.5~3% · D 1.5%↓'],
    ['해석', '1%↓ 매우 적음 · 1~2% 낮음 · 2~3% 보통'],
    ['', '3~5% 비교적 활발 · 5%↑ 상당히 활발'],
  ] },
  gBurden: { arrow: '37%', rows: [
    ['기준', 'A 3%↓ · B 3~5% · C 5% 초과(부적합)'],
    ['의미', '매물이 적을수록 경쟁이 덜하다'],
  ] },
  gClear: { arrow: '62%', rows: [
    ['기준', 'A 6개월↓ · B 6~10개월 · C 10개월 초과'],
    ['의미', '짧을수록 빨리 팔린다'],
  ] },
  gAbsorb: { arrow: '87%', rows: [
    ['기준', 'A 180%↑ · B 120~180% · C 120%↓'],
    ['의미', '12개월 거래량 ÷ 총 매물수'],
  ] },
  absorb: { arrow: '62%', rows: demandTip('absorb', dmTipWhat.value, isApartment.value) },
}));
/** 12개월 거래량 · 총 세대수 — 국토부 실거래 · 건축물대장 자동값만 쓴다(손 입력 없음) */
/** 앱 손품조사 — 웹 손품조사 수급과 같은 기간(저장 필터 기간) · 같은 자료(시군구 거래 줄 → 이 동, 정상 + 직거래)로 센 거래량(2026-12-13 사용자 '회전율 웹이랑 맞춰').
 *  받기 전 · 웹이 아니면 null → 예전 12개월 값 */
const dmPer = ref<{ months: number; total: number; direct: number; cancelled: number } | null>(null);
const deal12mValue = computed(() => deal12mAuto.value); // 국토부 실거래 자동값만(손 입력은 받지 않는다)
const dmUnits = computed(() => unitsAuto.value); // 건축물대장 자동값만(손 입력은 받지 않는다)
const dmListings = computed(() => dmNum('fs.dm.listings'));  // 총 매물수 (네이버, 직접 입력)
/** 1년치로 바꾼 거래량 — 기간이 2년이면 ÷ 2(웹 수급분석과 같은 셈) */
const dmYearly = computed(() => (dmPer.value ? dmPer.value.total / (dmPer.value.months / 12) : deal12mValue.value));
const dmMonthly = computed(() => (dmPer.value ? dmPer.value.total / dmPer.value.months : deal12mValue.value / 12));   // 월평균 거래량
/** ③ 거래량 칸 앞 글 — 1년이면 '연', 아니면 '2년' · '6개월' */
const dmPerLabel = computed(() => { const m = dmPer.value?.months ?? 12; return m === 12 ? '연' : m % 12 === 0 ? `${m / 12}년` : `${m}개월`; });
const dmPerTotal = computed(() => dmPer.value?.total ?? deal12mValue.value);
// 연간 회전율 = 1년치 거래량 ÷ 총세대수 × 100
const dmTurnover = computed(() => (dmUnits.value > 0 ? (dmYearly.value / dmUnits.value) * 100 : 0));
/** 결론 — 웹 수급분석과 같은 함수(매물율 × 회전율). dmBurden · dmAbsorb 는 아래에서 정의되어 계산할 때 읽는다 */
const dmOpinion = computed(() => demandOpinionOf(dmAbsorb.value, dmTurnover.value, dmListings.value > 0 && dmUnits.value > 0, isApartment.value, dmBurden.value));
// 매물율 = 총매물수 ÷ 총세대수 × 100 (내놓은 물건이 동네에서 차지하는 비중)
const dmBurden = computed(() => (dmUnits.value > 0 ? (dmListings.value / dmUnits.value) * 100 : 0));
// 매물 소화기간 = 총매물수 ÷ 거래량 (지금 매물이 다 팔리는 데 걸리는 시간).
// 월평균으로 나눠 '달 수'로 셈한다 — 연평균으로 나눈 '해 수'에 12를 곱한 것과 같은 값이다.
// 화면에는 둘 다 적는다 ('111M / 9Y 3M').
const dmClearMonths = computed(() => (dmMonthly.value > 0 ? dmListings.value / dmMonthly.value : 0));
// 연간 매물 소화율 = 12개월 거래량 ÷ 총 매물수 × 100
// (엑셀은 월 기준이었다. 한 해에 매물이 몇 번 소화되는지가 더 읽기 쉬워 연간으로 바꿨다)
const dmAbsorb = computed(() => (dmListings.value > 0 ? (dmYearly.value / dmListings.value) * 100 : 0));

/* 수요지표 등급(A~C · 적합/부적합)은 앱에서도 뺐다(2026-11-12 사용자) — 웹처럼 값만 */
/* 종합등급(네 등급 평균)은 화면에서 뺐다 — 웹(2026-11-02) · 앱(2026-11-09) */
/** 소진기간 표시 — 12개월을 넘으면 해로 환산한다. 연은 Y, 달은 M (대문자) */
const dmClearParts = computed<Array<[string, string]>>(() => {
  const months = dmClearMonths.value;
  if (!(months > 0)) return [['-', '']];
  if (months < 12) return [[dmRateText(months), 'M']];
  let years = Math.floor(months / 12);
  let rest = Math.round(months - years * 12);
  if (rest === 12) { years += 1; rest = 0; }   // 11.7달이 반올림으로 12가 되는 경우
  // 개월 수 / 연·개월 — 총량과 체감 기간을 함께 보여 준다
  const head: Array<[string, string]> = [[String(Math.round(months)), 'M'], ['/', '']];
  return rest > 0
    ? [...head, [String(years), 'Y'], [String(rest), 'M']]
    : [...head, [String(years), 'Y']];
});
/** 숫자를 천 단위로, 없으면 '-' */
const dmIntText = (value: number) => (value > 0 ? Math.round(value).toLocaleString('ko-KR') : '-');
/** 월평균 거래량 — 웹 수요분석과 같게 소수 한 자리(반올림) */
const dmOneText = (value: number) => (value > 0 ? (Math.round(value * 10) / 10).toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '-');
const dmRateText = (value: number) => (value > 0 ? value.toFixed(2) : '-');

const isChecklistOn = (id: string) => fieldVal(id) === 'Y';
const toggleChecklist = async (id: string) => {
  setFieldVal(id, isChecklistOn(id) ? '' : 'Y');
  await persistSurvey();
};

const fieldVal = (id: string) => surveyForm.value.fieldValues?.[id] ?? '';
const setFieldVal = (id: string, value: string) => {
  const sf = surveyForm.value;
  if (!sf.fieldValues) sf.fieldValues = {};
  sf.fieldValues[id] = value;
};
// 현장조사는 편집 버튼 없이 바로 고친다 — 적는 즉시 저장한다
/* 비번 기호 단추 — 누르면 커서 자리에 기호를 넣고 칸에 커서를 둔다(이어서 숫자). 종 · 열쇠는 그림 글자로 적어 둔다 */
const FS_KEY_CH: Record<string, string> = { bell: '🔔', key: '🔑', '#': '#', '*': '*' };
const FS_KEY_NAME: Record<string, string> = { bell: '종', key: '열쇠', '#': '샵', '*': '별' };
const fsKeyIns = (id: string, k: string, ev: Event) => {
  const inp = (ev.currentTarget as HTMLElement).closest('.adp-fs-unit')?.querySelector('input') as HTMLInputElement | null;
  const v = fieldVal(id); const ch = FS_KEY_CH[k] ?? k;
  const live = !!inp && document.activeElement === inp;
  const a = live && inp!.selectionStart != null ? inp!.selectionStart : v.length;
  const b = live && inp!.selectionEnd != null ? inp!.selectionEnd : a;
  setFieldValNow(id, v.slice(0, a) + ch + v.slice(b));
  void nextTick(() => { if (!inp) return; inp.focus(); const p = a + ch.length; try { inp.setSelectionRange(p, p); } catch { /* 그만 */ } });
};
const setFieldValNow = (id: string, value: string) => {
  setFieldVal(id, value);
  persistSoon();
};
/* 수익분석 C 목표 순이익 — 물건을 열면 남겨 둔 칩 · % 를 되살린다(값만 되살리고 입찰가는 다시 풀지 않는다 — 저장된 입찰가 그대로) */
watch(() => auction.value?.id, () => {
  const pick: Record<number, number | 'x'> = {}; const pct: Record<number, number | null> = {};
  for (let si = 0; si < 4; si += 1) {
    const v = fieldVal(`pg.goal.${si}`);
    if (!v) continue;
    if (v.startsWith('x')) { pick[si] = 'x'; const n = Number(v.slice(2)); pct[si] = v.length > 2 && Number.isFinite(n) ? n : null; }
    else if (Number.isFinite(Number(v))) pick[si] = Number(v);
  }
  goalPick.value = pick; goalPctX.value = pct;
}, { immediate: true });

// === 현황조사서 멀티셀렉트 ===
/** 입찰자 현황조사 — 예전 '점유관계' 목록을 여기 합쳤다.
 *  둘 다 '누가 살고 있나'를 적는 자리라 칸을 둘로 둘 까닭이 없었다.
 *  겹치던 '점유자관계미상'은 '점유자미상' 하나만 남긴다. */
const SURVEY_REPORT_OPTIONS = [
  '폐문부재', '공실', '점유자미상',
  '임차인점유추정', '가장임차인점유', '진성임차인점유', '불법점유',
  '깔세 세입자', '전출',
];
const surveyReportOpen = ref(false);
const surveyReportCustom = ref('');
const toggleSurveyReportOption = (opt: string) => {
  const arr = surveyForm.value.surveyReport;
  const idx = arr.indexOf(opt);
  if (idx >= 0) arr.splice(idx, 1);
  else arr.push(opt);
};
const addSurveyReportCustom = () => {
  const v = surveyReportCustom.value.trim();
  if (!v) return;
  if (!surveyForm.value.surveyReport.includes(v)) {
    surveyForm.value.surveyReport.push(v);
  }
  surveyReportCustom.value = '';
};
const removeSurveyReportChip = (opt: string) => {
  const arr = surveyForm.value.surveyReport;
  const idx = arr.indexOf(opt);
  if (idx >= 0) arr.splice(idx, 1);
};

const parseDigits = (v: string) => {
  const n = Number(String(v ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};




// === 시세조사 및 급매가 조사 표 ===
const AGENCY_ROW_MIN = 1;
// === 시세조사 및 급매가 조사 — 항목값은 id별로 저장한다 ===
const mktVal = (id: string) => surveyForm.value.mktValues?.[id] ?? '';
const setMktVal = (id: string, value: string | number) => {
  const sf = surveyForm.value;
  if (!sf.mktValues) sf.mktValues = {};
  sf.mktValues[id] = String(value ?? '');
};
// 조회 조건 저장은 mktVal·setMktVal 아래에 둬야 한다 — watch 가 등록되는 순간
// 값을 한 번 읽는데, 위에 두면 그 둘이 아직 만들어지기 전이라 화면이 통째로 죽는다.
/** 조건분석에서 맞춰 놓은 조회 조건을 이 물건에 적어 둔다.
 *  조건분석은 값을 고쳐 가며 최종값을 만드는 곳이고, 그 최종값이 손품+현장 ③ 으로
 *  그대로 간다. 조건이 기본값으로 돌아가 버리면 ③ 의 숫자도 같이 달라진다. */
const PUB_FILTER_KEY = 'pub.filter';
interface PubFilter {
  months: number; start: string; end: string;
  minA: string; maxA: string; minY: string; maxY: string;
}
const savedPubFilter = computed<PubFilter | null>(() => {
  const raw = mktVal(PUB_FILTER_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw) as PubFilter; } catch { return null; }
});
const applyPubFilter = (f: PubFilter) => {
  pubMonthPreset.value = Number(f.months) || 0;
  publicStartDate.value = f.start ?? '';
  publicEndDate.value = f.end ?? '';
  publicMinArea.value = f.minA ?? '';
  publicMaxArea.value = f.maxA ?? '';
  publicMinBuildYear.value = f.minY ?? '';
  publicMaxBuildYear.value = f.maxY ?? '';
};
const savePublicFilters = async () => {
  setMktVal(PUB_FILTER_KEY, JSON.stringify({
    months: pubMonthPreset.value,
    start: publicStartDate.value,
    end: publicEndDate.value,
    minA: publicMinArea.value,
    maxA: publicMaxArea.value,
    minY: publicMinBuildYear.value,
    maxY: publicMaxBuildYear.value,
  }));
  await persistSurvey();
  flashToast('조회 조건을 저장했습니다.', 'success');
};
/** 자료가 들어온 뒤 한 번만 — 저장해 둔 조건이 있으면 그 조건으로 세운다.
 *  물건을 열 때 조사자료와 실거래가 들어오는 차례가 때마다 달라, 한쪽만 보고 있으면 놓친다. */
const pubFilterApplied = ref(false);
watch(
  [savedPubFilter, () => publicRealTradeRows.value.length, () => auction.value?.id],
  ([filter, rowCount], [, , prevId]) => {
    if (auction.value?.id !== prevId) pubFilterApplied.value = false;
    if (pubFilterApplied.value || !filter || !rowCount) return;
    applyPubFilter(filter);
    pubFilterApplied.value = true;
  },
);
// 매매·직거래면 연식을 가리지 않고 모두 보내기 버튼을 둔다 — 오래된 거래도 손으로 골라 쓰는 일이 있다
const canSendTrade = (row: PlaceRow) =>
  (row.kind === '매매' || row.kind === '직거래') && parsePriceNumber(row.amount) > 0;
// 고른 거래 한 줄을 손품+현장 1.실거래가 조사에 통째로 옮긴다.
// ③ 실거래가 칸(전용면적·거래일자·실거래가)과 ② 평단가 칸(전용면적·평단가)을 함께 채운다.
// '전용면적 X 평단가'는 두 값에서 자동 계산되는 칸이라 따로 쓰지 않는다.
/** 전세는 보증금만 있는 줄만 보낸다 — 월세는 보증금·월세가 섞여 한 값으로 못 쓴다 */
const canSendJeonse = (row: PlaceRow) => row.kind === '전세' && (row.deposit ?? 0) > 0;
/** 고른 전세 한 줄을 ② 경매물건 실거래가의 전세 줄로 옮긴다 */
const sendJeonseToMarket = async (row: PlaceRow) => {
  const price = row.deposit ?? 0;
  if (!(price > 0)) return;
  setMktVal(mk('d', 'jReal'), String(Math.round(price)));
  if (row.contractDate) setMktVal(mk('d', 'jYear'), row.contractDate.slice(0, 10).replace(/\./g, '-'));
  if (String(row.floor ?? '').trim()) setMktVal(mk('d', 'jFloor'), String(row.floor).trim());
  await persistSurvey();
  flashToast('손품조사 경매지번 전세 실거래가에 적용하였습니다.', 'success');
};
const sendTradePriceToMarket = async (row: PlaceRow) => {
  const price = parsePriceNumber(row.amount);
  if (!Number.isFinite(price) || price <= 0) return;
  setMktVal(mk('d', 'real'), String(Math.round(price)));
  if (row.contractDate) setMktVal(mk('d', 'year'), row.contractDate.slice(0, 10).replace(/\./g, '-'));
  if (String(row.floor ?? '').trim()) setMktVal(mk('d', 'floor'), String(row.floor).trim());
  // 전용면적은 건드리지 않는다 — 그 칸은 PDF 기본정보(이 호실의 면적)가 쓰는 자리다.
  // 평단가는 이 호실 면적으로 나눠야 '이 집 기준 평단가'가 된다.
  const areaM2 = Number(mktVal(mk('d', 'area'))) || Number(row.areaM2) || 0;
  if (areaM2 > 0) {
    const pyeong = Number((areaM2 / PYEONG_TO_M2).toFixed(2));
    if (pyeong > 0) setMktVal(mk('b', 'unit'), String(Math.round(price / pyeong)));
  }
  await persistSurvey();
  flashToast('손품조사 경매지번 실거래가에 적용하였습니다.', 'success');
};
/** ② 경매지번 실거래가를 채운다 — 값은 가격정보의 '경매지번 실거래가' 표에서만 온다.
 *  비행기로 한 줄을 고르면 그 줄이 서고, 고르기 전에는 가장 최근 거래가 선다.
 *  표에 그런 거래가 없으면 빈칸으로 둔다 (PDF 평균으로 메우지 않는다 — 이 호실 값이 아니다). */
watch(
  [() => auction.value?.id, newestSaleRow, newestJeonseRow, samePlaceDone, samePlaceMissed],
  () => {
    const sf = surveyForm.value;
    if (!sf) return;
    // 다 받기 전에는 채우지 않는다 — 못 받은 달이 있으면 '가장 최근' 이 그때그때 달라진다
    if (!samePlaceDone.value || samePlaceMissed.value > 0) return;
    if (!sf.mktValues) sf.mktValues = {};
    const v = sf.mktValues;
    // 늘 경매물건 칸이다 — mk() 를 쓰면 켜 둔 모드에 따라 유사물건 칸으로 샌다
    const ymd = (raw: string) => raw.slice(0, 10).replace(/\./g, '-');
    let changed = false;
    const set = (id: string, value: string) => { if ((v[id] ?? '') !== value) { v[id] = value; changed = true; } };
    const put = (id: string, value: string) => { if (!v[id] && value) { v[id] = value; changed = true; } };
    // 비행기로 고른 줄은 날짜가 같이 들어온다 — 날짜가 있으면 사람이 고른 줄이니 그대로 둔다.
    // 날짜가 없는 금액은 표에서 온 값이 아니다(옛 PDF 평균). 표의 가장 최근 거래로 갈아 끼우고,
    // 표에 거래가 없으면 빈칸으로 둔다 — 이 칸은 표에서만 온다.
    const sale = newestSaleRow.value;
    if (!v['mkt.d.year']) {
      const price = sale ? Math.round(parsePriceNumber(sale.amount)) : 0;
      set('mkt.d.real', price > 0 ? String(price) : '');
      set('mkt.d.year', sale ? ymd(sale.contractDate) : '');
      set('mkt.d.floor', sale ? String(sale.floor ?? '').trim() : '');
    }
    if (sale && Number(sale.areaM2) > 0) {
      // 전용면적은 PDF 기본정보가 먼저다 — 비어 있을 때만 거래의 면적으로 채운다
      put('mkt.d.area', String(Number(sale.areaM2)));
      put('mkt.b.area', String(Number(sale.areaM2)));
    }
    const jeonse = newestJeonseRow.value;
    if (!v['mkt.d.jYear']) {
      set('mkt.d.jReal', jeonse ? String(Math.round(jeonse.deposit ?? 0)) : '');
      set('mkt.d.jYear', jeonse ? ymd(jeonse.contractDate) : '');
      set('mkt.d.jFloor', jeonse ? String(jeonse.floor ?? '').trim() : '');
    }
    // 전세 줄 전용면적도 이 호실의 면적을 쓴다 — 거래마다 면적이 달라도 집은 하나다
    if (v['mkt.d.area']) put('mkt.d.jArea', v['mkt.d.area']);
    else if (jeonse && Number(jeonse.areaM2) > 0) put('mkt.d.jArea', String(Number(jeonse.areaM2)));
    if (changed) void persistSurvey({ silent: true });   // 실거래 표 자동 채움 — 최근 작성에 남기지 않는다
  },
  { immediate: true },
);

// 해당 경매물건 자료가 없으면 비슷한 물건으로 대신 조사한다.
// 모드를 바꾸면 저장 위치도 갈라져서 두 벌의 값을 따로 들고 있을 수 있다.
const MKT_MODES = ['경매물건', '유사물건'];
/** 화면에 보이는 이름. 저장값('경매물건/유사물건')은 그대로 두고 글자만 바꾼다.
 *  ②(실거래가)와 ①(저가매물)이 쓰는 말이 달라 쌍을 받아 쓴다. */
const mktModeLabel = (group: 'b' | 'c' | 'd', own: string, sim: string) =>
  (mktMode(group) === MKT_MODES[1] ? sim : own);

/** 계산 칸을 짚으면 그 값을 만든 칸이 같이 켜진다.
 *  '이 숫자가 어디서 나왔나'를 눈으로 따라가게 하려는 것이다 —
 *  말풍선을 열어 공식을 읽는 것보다 빠르다. */
const MKT_LIT_LINKS: Record<string, string[]> = {
  unit: ['unit', 'real', 'area'],                 // 평단가 = 매매 실거래가 ÷ 전용면적
  jeonse: ['jeonse', 'pub'],                      // 전세가 = 공동주택가 × 비율(같은 칸 안에 있다)
  pubRatio: ['pubRatio', 'real', 'pub'],          // 공시대비율 = 매매 ÷ 공동주택가
  saleRatio: ['saleRatio', 'jeonse', 'real'],     // 매매가율 = 전세가 ÷ 매매
  pub: ['pub', 'jeonse', 'pubRatio', 'saleRatio'], // 공동주택가는 거꾸로 — 이 값을 쓰는 칸들
  real: ['real', 'unit', 'pubRatio', 'saleRatio'],
};
/** 수요공급도 같은 규칙 — 지표를 짚으면 그 값을 만든 수치가 켜진다 */
const DM_LIT_LINKS: Record<string, string[]> = {
  turn: ['turn', 'deal', 'units'],        // 거래 회전율 = 거래량 ÷ 총세대수
  absorb: ['absorb', 'deal', 'listings'], // 매물 소화율 = 거래량 ÷ 총매물수
  burden: ['burden', 'listings', 'units'], // 매물율 = 총매물수 ÷ 총세대수
  clear: ['clear', 'listings', 'deal'],   // 매물 소화기간 = 총매물수 ÷ 월평균 거래량
  // 수치 칸은 거꾸로 — 그 값을 쓰는 지표들이 켜진다
  deal: ['deal', 'turn', 'absorb', 'clear'],
  units: ['units', 'turn', 'burden'],
  listings: ['listings', 'absorb', 'burden', 'clear'],
};
const dmLitKey = ref('');
const dmLit = (id: string) => (DM_LIT_LINKS[dmLitKey.value] ?? []).includes(id);
const dmLitEnter = (id: string) => { if (hasHover) dmLitKey.value = id; };
const dmLitLeave = () => { if (hasHover) dmLitKey.value = ''; };
const dmLitTap = (id: string) => { dmLitKey.value = dmLitKey.value === id ? '' : id; };

const mktLitKey = ref('');
const mktLit = (id: string) => (MKT_LIT_LINKS[mktLitKey.value] ?? []).includes(id);
const litEnter = (id: string) => { if (hasHover) mktLitKey.value = id; };
const litLeave = () => { if (hasHover) mktLitKey.value = ''; };
/** 폰은 올려놓는 동작이 없다 — 눌러서 켜고 다시 눌러 끈다 */
const litTap = (id: string) => { mktLitKey.value = mktLitKey.value === id ? '' : id; };
/** 경매물건 칸은 손으로 적지 않는다.
 *  가격정보에서 비행기로 보낸 값·브이월드 공시가가 그대로 서는 자리다. 여기서 고치면
 *  어디서 온 숫자인지 알 수 없어진다. 손으로 적을 일은 유사물건 쪽에서 한다. */
const mktCaseLocked = computed(() => mktMode('d') === MKT_MODES[0]);
/** 그 칸을 지금 고칠 수 있나 */
const mktCaseEditable = computed(() => editingSurvey.value.deal && !mktCaseLocked.value);
/** 저가매물은 줄을 늘려 가며 적는다. 첫 줄은 예전 키(mkt.c.area)를 그대로 써 자료가 이어진다. */
const LOW_ROW_MAX = 10;
const lowRowCount = computed(() => {
  const n = Number(mktVal('mkt.c.rowCount')) || 1;
  return Math.min(LOW_ROW_MAX, Math.max(1, n));
});
const addLowRow = async () => {
  setMktVal('mkt.c.rowCount', String(Math.min(LOW_ROW_MAX, lowRowCount.value + 1)));
  await persistSurvey();
};
const LOW_ROW_FIELDS = ['area', 'supply', 'name', 'addr', 'unit', 'saleAsk', 'note'];
/** 맨 마지막에 더한 줄부터 지운다. 적어 둔 값이 있으면 한 번 묻는다 */
const removeLowRow = () => {
  const last = lowRowCount.value - 1;
  if (last < 1) return;
  const drop = async () => {
    // 지운 줄의 값도 같이 비운다 — 다시 더했을 때 옛 값이 되살아나지 않게
    LOW_ROW_FIELDS.forEach((f) => { setMktVal(lowKey(last, f), ''); });
    setMktVal('mkt.c.rowCount', String(last));
    await persistSurvey();
  };
  const written = LOW_ROW_FIELDS.some((f) => mktVal(lowKey(last, f)).trim());
  if (!written) { void drop(); return; }
  askConfirm({
    title: '마지막 줄을 지울까요?',
    desc: '적어 둔 내용이 같이 사라집니다.',
    okLabel: '지우기',
    skipKey: 'skip-low-row-delete',
    run: drop,
  });
};
const mktMode = (group: 'b' | 'c' | 'd') => mktVal(`mkt.${group}.mode`) || MKT_MODES[0];
/** 경매물건 / 유사물건 — 두 단추 중 누른 쪽으로 바꾼다 */
const setMktMode = async (group: 'b' | 'c' | 'd', next: string) => {
  if (mktMode(group) === next) return;
  setMktVal(`mkt.${group}.mode`, next);
  // ② 블록은 평단가(b)와 실거래가(d)를 한 줄에 쓰므로 모드가 따로 놀면 안 된다
  if (group === 'd') setMktVal('mkt.b.mode', next);
  await persistSurvey();
};
const lowKey = (index: number, field: string) => mk('c', index === 0 ? field : `${field}${index}`);
/** 그 줄의 평당가 = 매매호가 ÷ 전용면적(평). 면적을 아는데 손으로 또 적을 일이 아니다 */
const lowUnitAuto = (index: number) => {
  const price = parseDigits(mktVal(lowKey(index, 'saleAsk')));
  const py = (Number(mktAreaNum(lowKey(index, 'area'))) || 0) / PYEONG_TO_M2;
  return price > 0 && py > 0 ? Math.round(price / py) : 0;
};
/** 손으로 적었나 — 적은 값은 파랗게, 계산해 낸 값은 검게 보여 준다 */
const lowUnitTyped = (index: number) => parseDigits(mktVal(lowKey(index, 'unit'))) > 0;
const lowUnitText = (index: number) => {
  const typed = parseDigits(mktVal(lowKey(index, 'unit')));
  const n = typed > 0 ? typed : lowUnitAuto(index);
  return n > 0 ? n.toLocaleString('ko-KR') : '-';
};
/** 경매빌라 저가매물의 주소. 같은 건물이라 빌라명·동은 늘 같으니 자동으로 붙이고,
 *  줄마다 다른 층·호만 손으로 적게 한다. 유사빌라는 다른 건물이라 붙이지 않는다.
 *  이미 빌라명을 적어 둔 줄(예전에 전체 주소를 적어 둔 경우)은 그대로 둔다. */
const lowAddrAuto = computed(() => (mktMode('c') === MKT_MODES[0] ? subjectBuildingLabel.value : ''));
const lowAddrText = (index: number) => {
  const typed = mktVal(lowKey(index, 'addr')).trim();
  const head = lowAddrAuto.value;
  if (!head) return typed || '-';
  if (!typed) return head;
  const name = head.split(' ')[0];
  return name && typed.includes(name) ? typed : `${head} ${typed}`;
};
/** 손으로 적은 줄은 파랗게 — 평당가와 같은 규칙 */
const lowAddrTyped = (index: number) => !!mktVal(lowKey(index, 'addr')).trim();
/** 손품분석(웹 시장분석) — 경매빌라 · 유사빌라 매물호가를 알약 없이 둘 다 펼친다.
 *  저장 자리는 알약과 같다(경매 mkt.c.* · 유사 mkt.c.sim.*). 유사 줄 수는 따로 센다(없으면 예전 공용 줄 수) */
/** 주소 앞 건물 이름 — 위 물건 카드 주소의 건물 이름 그대로('더라이프주건축물'). 동 · 층 · 호는 줄마다 손으로 */
const subjectBuildingName = computed(() => subjectBuildingLabel.value.trim());
/** 인근 매각사례 — 값이 하나라도 있는 줄만(빈 줄만 있으면 '데이터 없음') */
const nearBidRowsFilled = computed(() => nearBidRows.value.filter((r) => [r.saleInfo, r.appraisal, r.minimum, r.winning, r.rate, r.expectedWinning].some((v) => String(v ?? '').trim())));
/** 호가매물 두 묶음 — 아파트면 '경매아파트 · 유사아파트', 빌라면 '경매빌라 · 유사빌라'(2026-11-12 사용자) */
const lowKindWord = computed(() => (isApartment.value ? '아파트' : '빌라'));
const LOW_GROUPS = computed(() => [{ sim: false, label: `경매${lowKindWord.value} 호가매물` }, { sim: true, label: `유사${lowKindWord.value} 호가매물` }]);
const lowKeyG = (sim: boolean, index: number, field: string) => `mkt.c.${sim ? 'sim.' : ''}${index === 0 ? field : `${field}${index}`}`;
const lowCountKey = (sim: boolean) => (sim ? 'mkt.c.sim.rowCount' : 'mkt.c.rowCount');
const lowRowCountG = (sim: boolean) => {
  const n = Number(mktVal(lowCountKey(sim)) || (sim ? mktVal('mkt.c.rowCount') : '')) || 1;
  return Math.min(LOW_ROW_MAX, Math.max(1, n));
};
const addLowRowG = async (sim: boolean) => {
  setMktVal(lowCountKey(sim), String(Math.min(LOW_ROW_MAX, lowRowCountG(sim) + 1)));
  await persistSurvey();
};
const removeLowRowG = (sim: boolean) => {
  const last = lowRowCountG(sim) - 1;
  if (last < 1) return;
  const drop = async () => {
    LOW_ROW_FIELDS.forEach((f) => { setMktVal(lowKeyG(sim, last, f), ''); });
    setMktVal(lowCountKey(sim), String(last));
    await persistSurvey();
  };
  const written = LOW_ROW_FIELDS.some((f) => mktVal(lowKeyG(sim, last, f)).trim());
  if (!written) { void drop(); return; }
  askConfirm({ title: '마지막 줄을 지울까요?', desc: '적어 둔 내용이 같이 사라집니다.', okLabel: '지우기', skipKey: 'skip-low-row-delete', run: drop });
};
/** 호가 줄 하나 지우기 — 아래 줄을 한 칸씩 올리고 마지막 줄을 비운다. 한 줄뿐이면 그 줄 값만 비운다(2026-12-10 사용자 '밑에 거부터 지워져 불편') */
const removeLowRowAtG = (sim: boolean, index: number) => {
  const n = lowRowCountG(sim); if (index < 0 || index >= n) return;
  const drop = async () => {
    for (let i = index; i < n - 1; i++) LOW_ROW_FIELDS.forEach((f) => { setMktVal(lowKeyG(sim, i, f), mktVal(lowKeyG(sim, i + 1, f))); });
    LOW_ROW_FIELDS.forEach((f) => { setMktVal(lowKeyG(sim, n - 1, f), ''); });
    if (n > 1) setMktVal(lowCountKey(sim), String(n - 1));
    await persistSurvey();
  };
  const written = LOW_ROW_FIELDS.some((f) => String(mktVal(lowKeyG(sim, index, f)) ?? '').trim());
  if (!written) { void drop(); return; }
  askConfirm({ title: '이 줄을 지울까요?', desc: '적어 둔 내용이 같이 사라집니다.', okLabel: '지우기', skipKey: 'skip-low-row-delete', run: drop });
};
const lowUnitAutoG = (sim: boolean, index: number) => {
  const price = parseDigits(mktVal(lowKeyG(sim, index, 'saleAsk')));
  const py = (Number(mktAreaNum(lowKeyG(sim, index, 'area'))) || 0) / PYEONG_TO_M2;
  return price > 0 && py > 0 ? Math.round(price / py) : 0;
};
const lowUnitTextG = (sim: boolean, index: number) => {
  const typed = parseDigits(mktVal(lowKeyG(sim, index, 'unit')));
  const n = typed > 0 ? typed : lowUnitAutoG(sim, index);
  return n > 0 ? n.toLocaleString('ko-KR') : '-';
};
const lowAddrTypedG = (sim: boolean, index: number) => !!(mktVal(lowKeyG(sim, index, 'addr')).trim() || mktVal(lowKeyG(sim, index, 'name')).trim());
/** 앱 호가매물(아파트) — 면적 두 줄(위 공급 · 아래 전용), 평 단추를 누르면 둘 다 평으로. 저장은 늘 ㎡(2026-11-15 사용자) */
const lowAreaShow = (sim: boolean, index: number, f: 'area' | 'supply') => {
  const raw = mktAreaNum(lowKeyG(sim, index, f));
  // 경매아파트 공급 — 적지 않았으면 같은 단지 값을 글로(흐린 안내가 아니라 검은 값, 2026-11-15 사용자)
  if (!raw && f === 'supply' && !sim) return lowSupplyAuto(sim, index);
  // ㎡ 는 소수 둘째 자리까지만 보인다(59.9867 → 59.98, 칸에서 잘리지 않게)
  return raw && areaUnit.value === 'py' ? (Number(raw) / PYEONG_TO_M2).toFixed(2) : raw.replace(/(\.\d{2})\d+$/, '$1');
};
const lowAreaSet = (sim: boolean, index: number, f: 'area' | 'supply', ev: Event) => {
  const v = (ev.target as HTMLInputElement).value.replace(/[^\d.]/g, '');
  setMktVal(lowKeyG(sim, index, f), v && areaUnit.value === 'py' ? String(Math.round(Number(v) * PYEONG_TO_M2 * 10000) / 10000) : v);
};
/** 경매아파트 공급 — 적지 않았으면 같은 단지 호실 목록에서 그 전용의 공급(흐린 글로만 보여 준다) */
const lowSupplyAuto = (sim: boolean, index: number) => {
  if (sim) return '';
  const ex = Number(mktAreaNum(lowKeyG(false, index, 'area'))) || 0;
  const sp = ex > 0 ? cmpSupplyOf(complexAreas.value?.groups ?? [], ex)?.lo ?? 0 : 0;
  return sp > 0 ? (areaUnit.value === 'py' ? (sp / PYEONG_TO_M2).toFixed(2) : sp.toFixed(2)) : '';
};
/** 유사 줄 주소 — 앱은 아파트명(name) · 동층호(addr) 두 칸, 웹은 한 칸(addr). 지도 · 표시는 둘을 이어 쓴다 */
const lowSimAddr = (index: number) => [mktVal(lowKeyG(true, index, 'name')).trim(), mktVal(lowKeyG(true, index, 'addr')).trim()].filter(Boolean).join(' ');
/** 손품분석 ④ 호가분석 — 매물호가 머리 줄의 지도 단추 둘(부동산플래닛 P · 네이버 N). 매물을 찾아보고 손으로 적는다.
 *  줄마다 — 경매빌라는 이 물건 자리, 유사빌라는 그 줄에 적은 주소(없으면 이 동) */
const subjectDong = computed(() => jibunAddress.value.split(/\s+/).find((t) => /[동리가]$/.test(t) && !/^\d/.test(t)) ?? '');
const askKind = computed(() => (isApartment.value ? 'apt' : /오피스텔/.test(auction.value?.propertyType ?? '') ? 'officetel' : 'villa'));
const openAskMap = (sim: boolean, site: 'planet' | 'naver', index = 0) => {
  const typed = sim ? lowSimAddr(index) : '';
  const region = jibunAddress.value.split(/\s+/).slice(0, 3).join(' ');
  if (site === 'naver') {
    if (!sim) { void openNaverSpot(fullAddress.value, askKind.value); return; }
    if (typed) { void openNaverSpot(`${region} ${typed}`, askKind.value); return; }
    void openNaverDongListing(region, askKind.value);
    return;
  }
  const q = !sim ? lotOnlyAddress.value.split(/\s+/).slice(-2).join(' ') : (typed ? (subjectDong.value && !typed.includes(subjectDong.value) ? `${subjectDong.value} ${typed}` : typed) : subjectDong.value);
  void openPlanetSpot(q).then((ok) => flashToast(ok ? `복사했습니다 — 부동산플래닛 검색칸에 붙여넣으세요(${q})` : `부동산플래닛 검색칸에 '${q}'를 넣으세요`, ok ? 'success' : 'info'));
};
const lowAddrTextG = (sim: boolean, index: number) => {
  const typed = sim ? lowSimAddr(index) : mktVal(lowKeyG(sim, index, 'addr')).trim();
  const head = sim ? '' : subjectBuildingLabel.value;
  if (!head) return typed || '-';
  if (!typed) return head;
  const name = head.split(' ')[0];
  return name && typed.includes(name) ? typed : `${head} ${typed}`;
};
const mk = (group: 'b' | 'c' | 'd', field: string) =>
  (mktMode(group) === '유사물건' ? `mkt.${group}.sim.${field}` : `mkt.${group}.${field}`);
// 출처 안내 — 아파트와 빌라가 보는 사이트가 다르다

const mktMoney = (id: string) => {
  const n = parseDigits(mktVal(id));
  return n > 0 ? n.toLocaleString('ko-KR') : '-';
};
// 평수는 숫자만 저장하고 보여 줄 때 '평'을 붙인다
const mktAreaNum = (id: string) => mktVal(id).replace(/[^\d.]/g, '');
const PYEONG_TO_M2 = 3.305785;
// 면적은 ㎡로 입력·저장하고, 보여 줄 때 평으로 환산한다
const mktAreaText = (id: string) => {
  const m2 = Number(mktAreaNum(id)) || 0;
  // 아무것도 없으면 '-' 다. 전세 내역이 없는 줄에 '0.00㎡ / 0.00평' 이 서 있으면
  // 0 평짜리 집을 조사한 것처럼 읽힌다 — 빈 칸은 빈 칸으로 보여야 한다.
  if (m2 <= 0) return '-';
  // 칸 하나에 한 줄로 — 글자는 .adp-mkt-area1 에서 줄여 맞춘다
  return `${m2.toFixed(2)}㎡ / ${(m2 / PYEONG_TO_M2).toFixed(2)}평`;
};
/** 면적 조건은 평으로 적고, 걸러낼 때 쓰는 값은 ㎡ 로 담는다.
 *  (목록·필터가 전부 ㎡ 기준이라 저장은 ㎡ 로 맞춰 둔다) */
const pyeongBox = (m2Ref: { value: string }) => computed({
  get: () => {
    const m2 = Number(String(m2Ref.value).replace(/[^\d.]/g, '')) || 0;
    return m2 > 0 ? String(Math.round((m2 / PYEONG_TO_M2) * 100) / 100) : '';
  },
  set: (raw: string) => {
    const py = Number(String(raw).replace(/[^\d.]/g, '')) || 0;
    m2Ref.value = py > 0 ? (py * PYEONG_TO_M2).toFixed(2) : '';
  },
});
const pubMinPyeong = pyeongBox(publicMinArea);
const pubMaxPyeong = pyeongBox(publicMaxArea);

/** 조건식이 담고 있는 범위 — 조회된 줄들에서 바로 구한다 */
const pubAreaRange = computed(() => {
  const list = filteredPublicTradeRows.value
    .map((r) => Number(r.areaM2) || 0)
    .filter((v) => v > 0);
  return list.length > 0 ? { min: Math.min(...list), max: Math.max(...list) } : null;
});
const pubYearRange = computed(() => {
  const list = filteredPublicTradeRows.value
    .map((r) => Number(r.buildYear) || 0)
    .filter((v) => v > 1800);
  return list.length > 0 ? { min: Math.min(...list), max: Math.max(...list) } : null;
});
/** 전용면적범위 — 시작 줄과 끝 줄, 각 줄에 ㎡ 와 평을 같이 */
const areaPairText = (m2: number) => (m2 > 0 ? `${m2.toFixed(2)}㎡ / ${(m2 / PYEONG_TO_M2).toFixed(2)}평` : '-');
// ③ 의 세 칸은 가격정보 '실거래가 조건식 분석'의 지금 결과를 그대로 비춘다.
// 거기서 기간·면적·건축년도를 고쳐 원하는 값을 만들고, 그 마지막 결과가 여기에 선다.
// 그래서 여기서는 따로 적지 않는다 — 적어 두면 조건을 고쳐도 옛 값이 남아 두 화면이 어긋난다.
const mktAreaStartM2 = computed(() => pubAreaRange.value?.min ?? 0);
const mktAreaEndM2 = computed(() => pubAreaRange.value?.max ?? 0);
const mktAreaRangeText = computed(() => `${areaPairText(mktAreaStartM2.value)} ~\n${areaPairText(mktAreaEndM2.value)}`);
/** 국토부 실거래 평균 — 가격정보 '실거래가 조건식 분석'의 지금 결과를 그대로 비춘다.
 *  거기서 기간·면적·건축년도를 고쳐 가며 값을 만들고, 그 마지막 값이 여기에 선다.
 *  예전에는 처음 한 번 찍어 두고 말아서, 조건을 고쳐도 옛 값이 남아 두 화면이 어긋났다. */
const mktSaleAvgValue = computed(() => (Number.isFinite(publicTradeAvg.value) ? publicTradeAvg.value : 0));
const mktSaleAvgText = computed(() => (mktSaleAvgValue.value > 0 ? mktSaleAvgValue.value.toLocaleString('ko-KR') : '-'));
/** 사진 블록 접기 — 사진이 있으면 접힌 상태가 기본. 손으로 펴면 그 선택을 기억한다 */
const photoFold = ref<Record<string, boolean>>({});
/** 접혀 있나? — 손으로 고친 적이 없으면 PHOTO_AREAS 의 공통 규칙을 따른다.
 *  fold 'always' 인 칸은 사진이 없어도 접은 채로 연다 */
const photoFolded = (key: string) =>
  photoFold.value[key] ?? (photoAlwaysFold(key) || photoAreaCount(key) > 0);
const togglePhotoFold = (key: string) => {
  photoFold.value[key] = !photoFolded(key);
};
// 실거래가 거래일자 (YYYY-MM-DD)
// 매매·전세 두 칸이 같은 휠을 쓴다 — 어느 칸을 열었는지 키로 들고 있는다
const mktDealYmKey = ref('');
const mktDealYmValue = computed({
  get: () => (mktDealYmKey.value ? mktVal(mktDealYmKey.value) : ''),
  set: (value: string) => { if (mktDealYmKey.value) setMktVal(mktDealYmKey.value, value); },
});
// 전용면적 X 평단가
/** ② 경매물건 실거래가 — 평단가는 '실거래가 ÷ 면적(평)'.
 *  유사물건과 면적이 달라도 평단가로 맞춰 놓으면 바로 견줄 수 있다. */
const mktUnitFromReal = computed(() => {
  const price = parseDigits(mktVal(mk('d', 'real')));
  const py = (Number(mktAreaNum(mk('d', 'area'))) || 0) / PYEONG_TO_M2;
  return price > 0 && py > 0 ? Math.round(price / py) : 0;
});
const mktUnitFromRealText = computed(() => (mktUnitFromReal.value > 0 ? mktUnitFromReal.value.toLocaleString('ko-KR') : '-'));
/** 전세 평당가 — 전세 실거래가 ÷ 전세 전용면적(평).
 *  매매 평당가와 나란히 둬야 전세가 어느 수준인지 바로 보인다. */
const mktJeonseUnit = computed(() => {
  const price = parseDigits(mktVal(mk('d', 'jReal')));
  const py = (Number(mktAreaNum(mk('d', 'jArea'))) || 0) / PYEONG_TO_M2;
  return price > 0 && py > 0 ? Math.round(price / py) : 0;
});
const mktJeonseUnitText = computed(() => (mktJeonseUnit.value > 0 ? mktJeonseUnit.value.toLocaleString('ko-KR') : '-'));
// 결론표의 평단가도 같은 값을 쓰도록 저장해 둔다
watch(mktUnitFromReal, (n) => {
  const v = surveyForm.value?.mktValues;
  if (!v) return;
  const id = mk('b', 'unit');
  const next = n > 0 ? String(n) : '';
  if (next && (v[id] ?? '') !== next) v[id] = next;
}, { immediate: true });
/** 사용승인 — 손으로 적은 연월이 있으면 그 값, 없으면 조회된 건축연도 범위 */
/** 조회된 건축연도 범위 — 손으로 적지 않았을 때 쓰는 값 */
const mktApprovalAuto = computed(() => {
  const r = pubYearRange.value;
  if (!r) return '';
  const yy = (y: number) => String(y % 100).padStart(2, '0');
  // 연도만 있는 자료라 범위의 양 끝을 그대로 쓴다 — 시작 해의 1월, 끝 해의 12월
  return `${yy(r.min)}.01~${yy(r.max)}.12`;
});
const mktApprovalText = computed(() => mktApprovalAuto.value || '-');
/** 웹 — 사용승인 범위 뒤에 몇 년차인지 '86.01~20.12 / 7~41년차' (개별성 년식과 같은 셈: 올해 − 건축연도 + 1) */
const mktApprovalAgeText = computed(() => {
  const r = pubYearRange.value;
  if (!r || !mktApprovalAuto.value) return mktApprovalText.value;
  const age = (y: number) => buildingAgeOf(y);
  const span = r.min === r.max ? `${age(r.min)}년차` : `${age(r.max)}~${age(r.min)}년차`;
  return `${mktApprovalAuto.value} / ${span}`;
});
/** 거래기간 — 가격정보 탭에서 조회한 기간. 손으로 적으면 그 값이 이긴다 */
const pubPeriodText = computed(() => {
  const from = shortDate(publicStartDate.value);
  const to = shortDate(publicEndDate.value);
  return from && to ? `${from}~${to}` : publicRangeNote.value;
});
const mktPeriodText = computed(() => pubPeriodText.value || '-');
/** 이 물건의 층 — 정보요약에 적힌 값, 없으면 주소의 'N층'.
 *  거래 줄에서 못 받았을 때 쓴다 (이미 알고 있는 값이라 비워 둘 이유가 없다) */
const subjectFloor = computed(() => {
  const fromSummary = String(sumVal('sum.floorCurrent') ?? '').replace(/[^\d-]/g, '');
  if (fromSummary) return fromSummary;
  const m = (auction.value?.address ?? '').match(/(지하\s*)?(\d+)\s*층/);
  return m ? `${m[1] ? '-' : ''}${m[2]}` : '';
});
/** 화면에 쓸 층 — 손으로 적은 값이 있으면 그 값, 없으면 이 물건의 층 */
// 유사물건은 다른 집이라 이 물건의 층을 넣으면 안 된다 — 경매물건일 때만 자동으로 채운다
const mktFloorValue = computed(() => {
  const typed = mktVal(mk('d', 'floor')).trim();
  if (typed) return typed;
  // 거래가 들어온 줄에만 이 물건의 층을 대신 넣는다.
  // 빈 줄에 층만 떠 있으면 없는 거래가 있는 것처럼 보인다.
  const hasDeal = parseDigits(mktVal(mk('d', 'real'))) > 0;
  return hasDeal && mktMode('d') === MKT_MODES[0] ? subjectFloor.value : '';
});
/** 거래일자 아래에 층 — 보기 모드에서는 두 줄로 */
const dateFloorText = (dateKey: string, floor: string) => {
  const date = mktVal(dateKey) || '-';
  if (!floor) return date;
  // 한 줄에 담는다 — 칸이 좁아지는 만큼 글자는 .adp-mkt-area1 에서 줄인다
  return `${date} / ${/층$/.test(floor) ? floor : `${floor}층`}`;
};
const mktDealDateFloorText = computed(() => dateFloorText(mk('d', 'year'), mktFloorValue.value));

// 전세 줄 — 매매 줄과 같은 모양·같은 계산을 쓴다. 저장 키만 'j' 가 붙는다
const mktJeonseFloorValue = computed(() => {
  const typed = mktVal(mk('d', 'jFloor')).trim();
  if (typed) return typed;
  const hasDeal = parseDigits(mktVal(mk('d', 'jReal'))) > 0;
  return hasDeal && mktMode('d') === MKT_MODES[0] ? subjectFloor.value : '';
});
const mktJeonseDateFloorText = computed(() => dateFloorText(mk('d', 'jYear'), mktJeonseFloorValue.value));

// 전세가 = 공동주택가 × 비율(기본 126%)
const MKT_JEONSE_RATE = 126;
const mktJeonseRate = computed(() => {
  const r = Number(mktVal(mk('d', 'rate')).replace(/[^\d.]/g, ''));
  return Number.isFinite(r) && r > 0 ? r : MKT_JEONSE_RATE;
});
const mktJeonseFromPub = computed(() => {
  const pub = mktPubValue.value;
  return pub > 0 ? Math.round((pub * mktJeonseRate.value) / 100).toLocaleString('ko-KR') : '-';
});
/** 전세가율 / 갭 — '79% / 30,332,000' */
/** 전세가 ÷ 매매가 × 100 — 칸에 크게 서는 값 */
const mktJeonseToSale = computed(() => {
  const pub = mktPubValue.value;
  const jeonse = pub > 0 ? (pub * mktJeonseRate.value) / 100 : 0;
  const real = parseDigits(mktVal(mk('d', 'real')));
  return jeonse > 0 && real > 0 ? `${((jeonse / real) * 100).toFixed(0)}%` : '-';
});
/** 갭 = 매매가 − 전세가. 들고 들어가야 하는 돈이라 같이 적되,
 *  비율 옆에 작게 붙여 한 줄에 담는다 */
const mktGapText = computed(() => {
  const pub = mktPubValue.value;
  const jeonse = pub > 0 ? (pub * mktJeonseRate.value) / 100 : 0;
  const real = parseDigits(mktVal(mk('d', 'real')));
  return jeonse > 0 && real > 0 ? Math.round(real - jeonse).toLocaleString('ko-KR') : '';
});
// 공시대비율 = 실거래가 / 공동주택가
const mktCaseRatio = computed(() => {
  const pub = mktPubValue.value;
  const real = parseDigits(mktVal(mk('d', 'real')));
  return pub > 0 && real > 0 ? `${((real / pub) * 100).toFixed(0)}%` : '-';
});

// 시세조사·결론 기본값 — PDF와 다른 탭에서 끌어올 수 있는 값은 빈 칸일 때만 채운다.
const num = (v: number | undefined) => (Number.isFinite(v) && (v as number) > 0 ? (v as number) : 0);
watch(
  [
    () => auction.value?.id,
    publicTradeAvg,
    pdfMaeMaeAvg,
    () => auction.value?.officialPriceValue,
    () => auction.value?.buildingAreaPyeong,
    () => surveyForm.value?.mktValues?.['mkt.c.saleAsk'],
  ],
  () => {
    const a = auction.value;
    const sf = surveyForm.value;
    if (!a || !sf) return;
    if (!sf.mktValues) sf.mktValues = {};
    const v = sf.mktValues;
    const fill = (id: string, value: string) => { if (!v[id] && value) v[id] = value; };

    // 면적을 평에서 ㎡로 바꾸면서, 예전에 평으로 저장해 둔 값은 한 번만 비운다
    // 예전 빌드가 자동 채움을 유사물건 칸으로 흘려보냈다. 그때 들어간 다섯 칸만
    // 한 번 비운다 — 사람이 적었거나 비행기로 보낸 다른 칸은 건드리지 않는다.
    if (!v['mkt.simSeedCleared']) {
      const strays = ['mkt.b.sim.area', 'mkt.b.sim.unit', 'mkt.d.sim.area', 'mkt.d.sim.real', 'mkt.d.sim.rate'];
      const had = strays.some((id) => !!v[id]);
      strays.forEach((id) => { v[id] = ''; });
      v['mkt.simSeedCleared'] = '1';
      if (had) void persistSurvey();
    }
    // mk() 를 쓰면 안 된다 — 지금 켜져 있는 모드에 따라 키가 'sim' 쪽으로 간다.
    // 여기서 채우는 건 '이 물건의 값' 이라 늘 경매물건 칸이어야 한다.
    // 유사물건 칸은 사람이 직접 적는 자리인데, 켜 둔 채로 물건을 열면 그리로 들어갔다.
    const areaIds = ['mkt.a.area', 'mkt.a.area2', 'mkt.b.area', 'mkt.c.area', 'mkt.d.area'];
    if (!v['mkt.areaInM2']) {
      areaIds.forEach((id) => { v[id] = ''; });
      v['mkt.areaInM2'] = '1';
    }
    const m2 = num(a.buildingAreaM2);
    // 조건식 칸(mkt.a.*)은 '조회 범위'라 이 물건의 면적을 넣으면 안 된다 — 블록 칸에만 채운다
    if (m2 > 0) areaIds.filter((id) => !id.startsWith('mkt.a.')).forEach((id) => fill(id, String(m2)));
    // 예전에 이 물건의 면적·사용승인이 들어가 있던 조건식 칸은 한 번만 비운다.
    // (칸의 뜻이 '이 물건의 값'에서 '조회 범위'로 바뀌었다)
    if (!v['mkt.condRange']) {
      ['mkt.a.area', 'mkt.a.area2', 'mkt.a.approval'].forEach((id) => { v[id] = ''; });
      v['mkt.condRange'] = '1';
    }
    const py = num(a.buildingAreaPyeong);
    if (py > 0 && !sf.mktConcPyeong) sf.mktConcPyeong = py.toFixed(2);
    // 결론표 면적칸의 ㎡ 쪽도 같이 채워 둔다 (평에서 거꾸로 환산하면 소수점이 한 끗 어긋난다)
    if (m2 > 0 && !(sf.mktConcValues?.['case.areaM2'])) {
      sf.mktConcValues = { ...(sf.mktConcValues ?? {}), 'case.areaM2': m2.toFixed(2) };
    }
    const around = num(publicTradeAvg.value);
    if (around > 0 && py > 0) fill('mkt.b.unit', String(Math.round(around / py)));
    fill('mkt.d.rate', String(MKT_JEONSE_RATE));

    // 결론 줄
    if (!sf.mktConcAvg && around > 0) sf.mktConcAvg = String(around);
    if (!sf.mktConcLow && v['mkt.c.saleAsk']) sf.mktConcLow = v['mkt.c.saleAsk'];
    if (!sf.mktUnitPrice && v['mkt.b.unit']) sf.mktUnitPrice = v['mkt.b.unit'];
  },
  { immediate: true },
);

/** 이 물건의 전용면적 (㎡) — 기본정보가 비어 있으면 표제부 전유면적, 그 다음 정보요약 값을 쓴다 */
const subjectAreaM2 = computed(() => {
  const a = auction.value;
  if (!a) return 0;
  const firstNum = (raw: unknown) => Number(String(raw ?? '').replace(/[^\d.]/g, '').match(/\d+(\.\d+)?/)?.[0]) || 0;
  return Number(a.buildingAreaM2) || firstNum(a.buildingHeader?.unitExclusiveArea) || firstNum(a.basicSummary?.['sum.exclusiveArea']);
});
/** 단지 목록에서 '같은 전용면적'의 가장 최근 매매 — 소수 둘째 자리까지 같으면 같은 면적으로 본다 */
const sameAreaLatestSale = computed(() => {
  const target = subjectAreaM2.value;
  if (!(target > 0)) return null;
  const hits = samePlaceRows.value.filter(
    (r) => r.kind === '매매'
      && Math.abs(r.areaM2 - target) < 0.05
      && parsePriceNumber(r.amount) > 0,
  );
  if (hits.length === 0) return null;
  return hits.reduce((best, r) => (r.contractDate > best.contractDate ? r : best), hits[0]);
});

// 같은 면적의 최근 매매가 있으면 '경매물건' 칸을 그 값으로 채운다.
// 없으면 채울 것이 없으니 '유사물건' 쪽으로 돌려 둔다 — 빈칸을 들여다보지 않게.
watch(
  [() => auction.value?.id, sameAreaLatestSale, () => samePlaceRows.value.length],
  () => {
    const sf = surveyForm.value;
    if (!sf) return;
    if (!sf.mktValues) sf.mktValues = {};
    const v = sf.mktValues;
    const hit = sameAreaLatestSale.value;
    if (!hit) {
      // 조회가 아직 안 끝났을 수도 있으니, 목록이 비어 있는 동안에는 건드리지 않는다
      if (samePlaceRows.value.length === 0) return;
      // 자동으로 손댄 적이 없을 때만 유사물건으로 돌린다 (손으로 고른 모드를 덮지 않게)
      if (!v['mkt.autoPlace']) {
        v['mkt.autoPlace'] = 'none';
        v['mkt.b.mode'] = MKT_MODES[1];
        v['mkt.d.mode'] = MKT_MODES[1];
      }
      return;
    }
    // 같은 줄을 이미 썼으면 손으로 고친 값은 그대로 두고, 빈 칸만 다시 메운다.
    // (면적 단위를 ㎡로 바꾸면서 한 번 비워진 칸이 영영 빈 채로 남던 걸 막는다)
    const sign = `${hit.contractDate}|${hit.areaM2}|${hit.amount}`;
    const sameRow = v['mkt.autoPlace'] === sign;
    // 0이나 '0원'처럼 숫자로 쳐서 0인 값도 빈 칸으로 본다 — 편집창을 열었다 닫으면 0이 눌러앉는다
    const blank = (id: string) => {
      const cur = v[id];
      return !cur || !(Number(String(cur).replace(/[^\d.]/g, '')) > 0);
    };
    const put = (id: string, value: string) => {
      if (!value) return;
      if (!sameRow || blank(id)) v[id] = value;
    };
    if (!sameRow) {
      v['mkt.autoPlace'] = sign;
      v['mkt.b.mode'] = MKT_MODES[0];
      v['mkt.d.mode'] = MKT_MODES[0];
    }
    const price = parsePriceNumber(hit.amount);
    const area = String(hit.areaM2);
    // ③ 경매물건 실거래가 — 전용면적 · 거래일자 · 실거래가
    put('mkt.d.area', area);
    put('mkt.d.year', hit.contractDate.slice(0, 10).replace(/\./g, '-'));
    put('mkt.d.floor', String(hit.floor ?? '').trim());
    put('mkt.d.real', price > 0 ? String(Math.round(price)) : '');
    // ② 경매물건 평단가 — 전용면적 · 평단가 (전용면적 X 평단가는 자동 계산)
    put('mkt.b.area', area);
    const pyeong = Number((hit.areaM2 / PYEONG_TO_M2).toFixed(2));
    put('mkt.b.unit', pyeong > 0 && price > 0 ? String(Math.round(price / pyeong)) : '');
  },
  { immediate: true },
);

/** 시세 및 급매가 결론 표 — 칸 5개 × 줄 3개(면적 / 평당가 / 가격).
 *  지금은 모두 손으로 적는다. 자동으로 채울 칸은 나중에 지정해 이 표에만 손대면 된다. */
// 왼쪽부터 '이 물건 자체 → 비슷한 물건 → 동네 평균 → 시장에 나온 값 → 결론' 순으로
// 읽히게 세운다. 칸이 여섯이라 글자는 아래 .adp-conc-table 에서 줄여 뒀다.
// 한 표에 여섯 칸을 욱여넣으니 글자가 뭉개졌다 — 성격이 다른 둘로 가른다.
// '시세 결론'은 값을 모아 견주는 표, '급매가 결론'은 그걸 보고 적는 표.
const CONC_MEAN_SRC = ['case', 'sim', 'avg', 'low', 'lowSim'];

const MKT_CONC_LEGACY: Record<string, string> = {
  'avg.price': 'mktConcAvg',
  'low.price': 'mktConcLow',
  'case.area': 'mktConcPyeong',
  'case.unit': 'mktUnitPrice',
  'sim.area': 'mktSimPyeong',
  'sim.unit': 'mktSimUnitPrice',
  'urgent.price': 'urgentSalePrice',
};
/** 손으로 적는 칸 — 나머지는 다른 데서 만든 값을 그대로 비춘다 */
const CONC_MANUAL_COLS = ['lot', 'near', 'urgent'];
/** 결론표 네 칸의 출처.
 *  여기서 따로 적어 두면 원본이 바뀌어도 옛 값이 남아 둘이 어긋난다 —
 *  그래서 적어 두지 않고 만들어진 곳을 그때그때 읽는다.
 *  경매물건·유사물건은 ② 실거래가, 국토부는 ③ 조건분석, 네이버는 2.저렴매물조사. */
/** 그 줄의 평당가 = 가격 ÷ 면적(평). 적어 둔 값을 읽지 않는다 —
 *  예전에 찍힌 평당가가 남아 있으면 가격이 비어 있는데도 평당가만 떠 버린다. */
const concUnitFrom = (areaKey: string, priceKey: string): string => {
  const price = parseDigits(mktVal(priceKey));
  const py = (Number(mktAreaNum(areaKey)) || 0) / PYEONG_TO_M2;
  return price > 0 && py > 0 ? String(Math.round(price / py)) : '';
};
const concAuto = (col: string, row: string): string => {
  if (col === 'case') {
    if (row === 'areaM2') return mktVal('mkt.d.area');
    if (row === 'unit') return concUnitFrom('mkt.d.area', 'mkt.d.real');
    if (row === 'price') return mktVal('mkt.d.real');
  }
  if (col === 'sim') {
    if (row === 'areaM2') return mktVal('mkt.d.sim.area');
    if (row === 'unit') return concUnitFrom('mkt.d.sim.area', 'mkt.d.sim.real');
    if (row === 'price') return mktVal('mkt.d.sim.real');
  }
  // 저가매물은 경매빌라·유사빌라를 따로 적는다 (2.저렴매물조사의 모드 전환과 같은 자리)
  if (col === 'low' || col === 'lowSim') {
    const base = col === 'low' ? 'mkt.c' : 'mkt.c.sim';
    if (row === 'areaM2') return mktVal(`${base}.area`);
    // 평당가를 손으로 적었으면 그 값, 아니면 호가에서 낸다
    if (row === 'unit') return mktVal(`${base}.unit`) || concUnitFrom(`${base}.area`, `${base}.saleAsk`);
    if (row === 'price') return mktVal(`${base}.saleAsk`);
  }
  // 네 칸의 평균 — 빈 칸은 빼고 들어온 것만으로 낸다.
  // 면적은 평균을 내지 않는다 (범위·한 건이 섞여 있어 뜻이 안 선다)
  if (col === 'mean') {
    if (row !== 'unit' && row !== 'price') return '';
    const nums = CONC_MEAN_SRC
      .filter((k) => !concMeanOff(k))
      .map((k) => (row === 'unit' ? parseDigits(concVal(k, 'unit')) : concPriceValue(k)))
      .filter((n) => n > 0);
    if (nums.length === 0) return '';
    return String(Math.round(nums.reduce((a, b) => a + b, 0) / nums.length));
  }
  // 손으로 적는 칸도 평당가는 적을 일이 아니다 — 적어 둔 가격과 면적에서 낸다
  if (CONC_MANUAL_COLS.includes(col) && row === 'unit') {
    const price = parseDigits(concVal(col, 'price'));
    const py = concAreaPy(col);
    return price > 0 && py > 0 ? String(Math.round(price / py)) : '';
  }
  if (col === 'avg') {
    const m2 = publicAreaAvg.value;
    const price = mktSaleAvgValue.value;
    if (row === 'areaM2') return m2 > 0 ? m2.toFixed(2) : '';
    if (row === 'price') return price > 0 ? String(price) : '';
    // 평당가 — 평균가 ÷ 평균면적(평). 두 값이 같은 거래 묶음에서 나와야 뜻이 맞는다
    if (row === 'unit') {
      const py = m2 / PYEONG_TO_M2;
      return price > 0 && py > 0 ? String(Math.round(price / py)) : '';
    }
  }
  return '';
};
/** 시세 결론은 다른 데서 만든 값을 비추는 표지만, 비춘 값이 못 미더울 때는
 *  손으로 덮어쓸 수 있어야 한다. 자동으로 채워 두는 칸(case.areaM2 같은)과 섞이지 않게
 *  'fix:' 를 붙여 따로 담는다 — 지우면 다시 비추는 값으로 돌아간다. */
const CONC_FIX = 'fix:';
/** 평균에서 뺀 칸 — 체크를 풀면 그 칸은 평균 계산에 들어가지 않는다.
 *  값을 지우는 게 아니라 '이번 평균에는 넣지 말자' 는 표시라, 칸의 숫자는 그대로 남는다. */
const CONC_OFF = 'meanOff:';
const concMeanOff = (col: string): boolean => {
  const sf = surveyForm.value as unknown as Record<string, unknown>;
  return (sf?.mktConcValues as Record<string, string> | undefined)?.[`${CONC_OFF}${col}`] === '1';
};
const concFix = (col: string, row: string): string => {
  const sf = surveyForm.value as unknown as Record<string, unknown>;
  return (sf?.mktConcValues as Record<string, string> | undefined)?.[`${CONC_FIX}${col}.${row}`] ?? '';
};
/** 급매가 결론처럼 '원래 손으로 적는 칸' 의 값 — 예전 필드를 그대로 쓴다 */
const concOwn = (col: string, row: string): string => {
  if (!CONC_MANUAL_COLS.includes(col)) return '';
  const sf = surveyForm.value as unknown as Record<string, unknown>;
  const legacy = MKT_CONC_LEGACY[`${col}.${row}`];
  return legacy
    ? String(sf[legacy] ?? '')
    : (sf.mktConcValues as Record<string, string> | undefined)?.[`${col}.${row}`] ?? '';
};
const concVal = (col: string, row: string): string => concOwn(col, row) || concFix(col, row) || concAuto(col, row);
const concNum = (col: string, row: string) => Number(concVal(col, row).replace(/[^\d.]/g, '')) || 0;
// 한쪽만 저장돼 있던 예전 자료도 보이게 서로에게서 끌어온다
const concAreaPy = (col: string) => concNum(col, 'area') || concNum(col, 'areaM2') / PYEONG_TO_M2;
/** 가격 = 평당가 × 면적(평). 손으로 적은 값이 있으면 그 값이 이긴다 */
const concPriceAuto = (col: string) => {
  const unit = parseDigits(concVal(col, 'unit'));
  const py = concAreaPy(col);
  return unit > 0 && py > 0 ? Math.round(unit * py) : 0;
};
/** 그 칸에 실제로 서는 가격 — 손으로 적은 값이 있으면 그 값, 없으면 평당가 × 면적 */
const concPriceValue = (col: string) => {
  const manual = parseDigits(concVal(col, 'price'));
  return manual > 0 ? manual : concPriceAuto(col);
};
/* 손품결론(운영자만) — 손품조사 ④ 호가분석의 호가매물 아래에 예전 손품결론의 시세결론 · 급매가결론을 그대로 되살렸다(2026-11-13 사용자).
   시세결론: 시세분석에서 고른 값(경매지번 · 유사 매매가 · 평균 매매가)과 호가매물(가장 낮은 호가)의 가격 · 평당가, 체크를 푼 줄은 평균에서 뺀다.
   급매가: 평균 아래 한 줄(손으로 적는 칸 + 비고), 평당가는 적은 가격 ÷ 면적. 동일지번 · 인근 매각 줄은 뺐다. 저장 자리는 예전 그대로 */
const perPyOf = (price: number, m2: number) => (price > 0 && m2 > 0 ? Math.round(price / (m2 / PYEONG_TO_M2)) : 0);
const askMin = (sim: boolean) => {
  let best: { price: number; unit: number } | null = null;
  for (let i = 0; i < lowRowCountG(sim); i += 1) {
    const price = parseDigits(mktVal(lowKeyG(sim, i, 'saleAsk')));
    if (!price) continue;
    const unit = parseDigits(mktVal(lowKeyG(sim, i, 'unit'))) || lowUnitAutoG(sim, i);
    if (!best || price < best.price) best = { price, unit };
  }
  return best;
};
/** 손품조사1 결론 ① 줄 — 보정 기준가(중간값 | 평균) 그대로 */
const sonBaseLine = (line: (key: string, label: string, unit: number, raw: number, how: string, guide: string) => { key: string; label: string; unit: number; price: number; how: string; tag: string; guide: string }, myPy: number) => {
  const med = unitBasePick.value === 'med'; const v = cmpUnitBase.value || 0;
  return { ...line('condSale', med ? '① 유사물건 중간값' : '① 유사물건 평균', v > 0 && myPy > 0 ? Math.round(v / myPy) : 0, v, med ? '중간 평당가' : '평균 평당가', '④보정 기준가'), price: v };
};
const sonConcLines = computed(() => {
  // 저장한 값 위에 시세분석에서 방금 고른 값(저장 전)을 얹는다 — 고르면 바로 조사가격에(2026-11-15 사용자)
  const mp = { ...(auction.value?.marketPicks ?? {}), ...(sonPriceOut?.value?.picks ?? {}) } as Partial<MarketPicks>;
  const ca = askMin(false); const sa = askMin(true);
  const [lc, ls] = LOW_GROUPS.value;
  // 조사가격은 평당가 × 우리 전용평 — 평수가 다른 거래 · 호가를 그대로 옮기면 우리 집 값이 아니다(2026-11-15 사용자). 평당가가 없으면 적힌 값 그대로
  const myPy = (Number(auction.value?.buildingAreaM2) || 0) / PYEONG_TO_M2;
  const ours = (unit: number, raw: number) => (unit > 0 && myPy > 0 ? Math.round(unit * myPy) : raw);
  // guide — 구분 칸 이름 아래 안내(어디서 고르나 · 무슨 값인가, 2026-11-15 사용자)
  const line = (key: string, label: string, unit: number, raw: number, how: string, guide: string) => ({ key, label, unit, price: ours(unit, raw), how: unit > 0 && myPy > 0 ? `${how} ${Math.round(unit / 1e4).toLocaleString('ko-KR')}만 × ${myPy.toFixed(2)}평` : '', tag: '', guide });
  // 경매지번 실거래가 — 어떤 거래인지 표시(동일 평형 · 동일 층 / 동일 평형 / 평형 다름). 같은 평형이면 실거래가 그대로(평당가 반올림으로 619,999,998 처럼 몇 원 어긋나지 않게, 2026-11-15 사용자)
  // 사용자가 고른 것만(예전에 자동으로 들어간 값은 고른 게 아니라 쓰지 않는다, 2026-11-15 사용자)
  const apt = isApartment.value;   // 이름 · 안내 · 직접 고르기는 아파트만, 빌라는 예전 그대로(2026-11-15 사용자 '일단 아파트만')
  // 아파트는 사용자가 고른 것만, 빌라는 자동(같은 건물 거래가 적어서, 2026-11-15 사용자)
  const cs = !apt ? mp?.caseSale : mp?.price?.casePick ? mp?.caseSale : null; const myM2 = Number(auction.value?.buildingAreaM2) || 0;
  const csSame = !!cs && cs.areaM2 > 0 && myM2 > 0 && Math.abs(cs.areaM2 - myM2) < 0.05;
  const myFloor = Number(String(sumVal('sum.floorCurrent') || '').replace(/[^\d]/g, '')) || 0;
  const csFloor = Number(String(cs?.floor ?? '').replace(/[^\d-]/g, '')) || 0;
  const caseLine = line('caseSale', apt ? '① 경매지번 실거래가' : '경매지번 실거래가', perPyOf(cs?.price ?? 0, cs?.areaM2 ?? 0), cs?.price ?? 0, '실거래 평당가', apt ? '유사물건 리스트에서 경매지번 거래 선택' : '같은 건물 거래 중 자동 선택');
  if (cs && cs.price > 0) {
    caseLine.tag = csSame ? (myFloor && csFloor === myFloor ? '동일평형 · 동일층' : '동일평형') : '평형다름';   // '같은'이 아니라 '동일'(2026-11-15 사용자)
    // 어느 거래인지 — 날짜 · 층 · 동호(호실 목록으로 찾은 것, 여럿이면 '중 추정'). 같은 평형이면 실거래가 그대로, 다르면 평당가 × 우리 전용평
    const where = [String(cs.contractDate ?? '').slice(0, 10), csFloor ? `${csFloor}층` : '', cs.unitText ?? ''].filter(Boolean).join(' · ');
    if (csSame) { caseLine.price = cs.price; caseLine.how = `${where} 실거래 그대로`; }
    else if (caseLine.how) caseLine.how = `${where} · ${caseLine.how}`;
  }
  // ② 개별성 보정 줄 — 시세분석 ② 칸(개별성 보정 뒤 가운데 값) 그대로
  const indivLine = (key: string, label: string) => { const v = cmpUnitClamp.value; const mid = v ? Math.round((v.lo + v.hi) / 2) : 0;
    return { key, label, unit: mid > 0 && myPy > 0 ? Math.round(mid / myPy) : 0, price: mid, how: '', tag: '', guide: '시세분석 ② 매도가 예상(개별성 보정)' }; };
  // 빌라 손품조사 — 기준 줄 하나(같은 지번 또는 유사빌라, 보정 뒤) + 다른 묶음은 참고 줄(평균엔 기본으로 안 넣음) + 호가 둘(2026-12-13 사용자 시안)
  const fin = !apt ? sonFinal.value : null;
  if (fin) {
    const sameW = '동일지번'; const simW = '유사빌라';
    const nm = (b: 'same' | 'sim') => (b === 'same' ? sameW : simW);
    const other: 'same' | 'sim' = fin.basis === 'same' ? 'sim' : 'same';
    return [
      { key: 'base', label: `${nm(fin.basis)} · 보정 뒤`, unit: Math.round(fin.unit), price: fin.value, how: `${nm(fin.basis)} ${fin.n}건 평단가 중간값 × ${myPy.toFixed(2)}평${fin.value !== fin.raw ? ` · 보정 전 ${fin.raw.toLocaleString('ko-KR')}원` : ''}`, tag: '기준', guide: '시세에서 고른 기준 묶음' },
      { key: 'ref', label: `${nm(other)} 중간값`, unit: Math.round(fin.otherPy), price: fin.other, how: fin.otherN ? `${nm(other)} ${fin.otherN}건 평단가 중간값 × ${myPy.toFixed(2)}평` : '', tag: '참고', guide: '체크하면 평균에 들어간다' },
      { key: 'askCase', label: lc.label, unit: ca?.unit ?? 0, price: ca?.price ?? 0, how: '', tag: '', guide: '' },
      { key: 'askSim', label: ls.label, unit: sa?.unit ?? 0, price: sa?.price ?? 0, how: '', tag: '', guide: '' },
    ];
  }
  return [
    caseLine,
    // 아파트 — '경매지번 평균 실거래가'를 경매지번 실거래가 바로 아래(2026-11-15 사용자). 빌라는 예전 순서 · 이름
    ...(apt ? [
      // ② 경매지번 실거래가 · 개별성 보정 — 시세분석 ② 칸(개별성 보정 뒤 가운데 값) 그대로(2026-11-15 사용자)
      indivLine('caseIndiv', '② 경매지번 실거래가 · 개별성 보정'),
      // 아파트 — 경매지번 실거래가 · 경매지번 평균 · 유사물건 실거래가 · 유사물건 평균 · 호가 둘(2026-11-15 사용자). 평균은 리스트 평균을 그대로(다시 곱하지 않는다)
      { ...line('caseAvg', '경매지번 평균 실거래가', mp?.caseSalePerPy ?? 0, mp?.caseSaleAvg ?? 0, '평균 평당가', '유사물건 리스트의 경매지번 거래 평균'), ...(mp?.caseSaleAvg ? { price: mp.caseSaleAvg } : {}) },
      line('simSale', '유사물건 실거래가', perPyOf(mp?.simSale?.price ?? 0, mp?.simSale?.areaM2 ?? 0), mp?.simSale?.price ?? 0, '실거래 평당가', '유사물건 리스트에서 다른 건물 거래 선택'),
      { ...line('simAvg', '유사물건 평균 실거래가', mp?.simSalePerPy ?? 0, mp?.simSaleAvg ?? 0, '평균 평당가', '유사물건 리스트의 다른 건물 거래 평균'), ...(mp?.simSaleAvg ? { price: mp.simSaleAvg } : {}) },
    ] : [
      line('simSale', '유사물건 실거래가', perPyOf(mp?.simSale?.price ?? 0, mp?.simSale?.areaM2 ?? 0), mp?.simSale?.price ?? 0, '실거래 평당가', apt ? '유사물건 리스트에서 다른 건물 거래 선택' : ''),
      // 빌라 — ① 유사물건 평균 실거래가(= ① 매도가 예상) 바로 아래 ② 개별성 보정(2026-11-15 사용자)
      // 손품조사1(시안) — ① 은 ④보정 기준가(중간값 | 평균)를 따라간다(② 보정 전 값과 같은 숫자, 12-03). 예전 손품조사는 그대로 평균
      ...(sonBaseDefault === 'med' ? [sonBaseLine(line, myPy)] : [{ ...line('condSale', '① 유사물건 평균 실거래가', mp?.condSalePerPy ?? 0, mp?.condSaleAvg ?? 0, '평균 평당가', '유사물건 리스트 평균(① 매도가 예상)'), ...(mp?.condSaleAvg ? { price: mp.condSaleAvg } : {}) }]),
      indivLine('simIndiv', sonBaseDefault === 'med' ? '② 개별성 보정' : '② 유사물건 평균 실거래가 · 개별성 보정'),
    ]),
    { key: 'askCase', label: lc.label, unit: ca?.unit ?? 0, price: ca?.price ?? 0, how: '', tag: '', guide: apt ? '호가분석에 적은 가장 낮은 호가' : '' },   // 호가는 파는 사람이 부른 값 그대로 — 평수로 바꾸지 않는다(2026-11-15 사용자)
    { key: 'askSim', label: ls.label, unit: sa?.unit ?? 0, price: sa?.price ?? 0, how: '', tag: '', guide: apt ? '호가분석에 적은 가장 낮은 호가' : '' },   // 호가는 공식 없이 부른 값 그대로(2026-11-15 사용자)
  ];
});
// 참고 줄(ref)은 처음엔 평균에서 빠진다 — 켤 때만 '1'(2026-12-13 시안)
const sonConcOff = (key: string) => (key === 'ref' ? mktVal('son.conc.on.ref') !== '1' : mktVal(`son.conc.off.${key}`) === '1');
const toggleSonConc = (key: string) => { if (key === 'ref') setMktVal('son.conc.on.ref', sonConcOff('ref') ? '1' : ''); else setMktVal(`son.conc.off.${key}`, sonConcOff(key) ? '' : '1'); persistSoon(); };
const sonConcMean = computed(() => {
  const on = sonConcLines.value.filter((l) => !sonConcOff(l.key));
  const avg = (xs: number[]) => { const v = xs.filter((x) => x > 0); return v.length ? Math.round(v.reduce((t, x) => t + x, 0) / v.length) : 0; };
  return { unit: avg(on.map((l) => l.unit)), price: avg(on.map((l) => l.price)) };
});
const wonText = (n: number) => (n > 0 ? n.toLocaleString('ko-KR') : '-');
/** 급매가 칸 적기 — 예전 필드(urgentSalePrice 등)는 그 자리, 나머지는 mktConcValues */
const setConcOwn = (col: string, row: string, value: string) => {
  const sf = surveyForm.value as unknown as Record<string, unknown>;
  if (!sf) return;
  const legacy = MKT_CONC_LEGACY[`${col}.${row}`];
  if (legacy) sf[legacy] = value;
  else sf.mktConcValues = { ...((sf.mktConcValues as Record<string, string> | undefined) ?? {}), [`${col}.${row}`]: value };
  persistSoon();
};
// 부동산 정보 — 최소 3줄은 항상 보이게 채워 둔다 (computed 안에서 고치면 순환이 생겨 watch로 뺀다)
const emptyAgencyRow = (): AgencyRow => ({ name: '', phone: '', info: '', monthly: '', jeonse: '', real: '', urgent: '', note: '' });
watch(
  () => auction.value?.id,
  () => {
    const sf = surveyForm.value;
    if (!sf) return;
    if (!sf.agencyRows) sf.agencyRows = [];
    while (sf.agencyRows.length < AGENCY_ROW_MIN) sf.agencyRows.push(emptyAgencyRow());
    // 현장 상담표도 유선 상담표와 똑같이 빈 줄 하나를 깔아 둔다
    if (!sf.siteAgencyRows) sf.siteAgencyRows = [];
    while (sf.siteAgencyRows.length < AGENCY_ROW_MIN) sf.siteAgencyRows.push(emptyAgencyRow());
  },
  { immediate: true },
);
const agencyRows = computed<AgencyRow[]>(() => surveyForm.value.agencyRows ?? []);
// 4. 부동산 현장 상담 — 유선 정보와 별개로 현장에서 들은 내용을 적는다
const siteAgencyRows = computed<AgencyRow[]>(() => surveyForm.value.siteAgencyRows ?? []);
/** 중개업체 관리 팝업 — 상담표에서 바로 열어 업체를 더한다 (화면을 옮기지 않는다) */
const agencyBookOpen = ref(false);
const addSiteAgencyRow = async () => {
  const sf = surveyForm.value;
  if (!sf.siteAgencyRows) sf.siteAgencyRows = [];
  sf.siteAgencyRows.push({ name: '', phone: '', info: '', monthly: '', jeonse: '', real: '', urgent: '', note: '' });
  await persistSurvey();
};
const removeSiteAgencyRow = async (idx: number) => {
  surveyForm.value.siteAgencyRows?.splice(idx, 1);
  await persistSurvey();
};
const addAgencyRow = () => {
  surveyForm.value.agencyRows?.push(emptyAgencyRow());
};
/** 상담표의 마지막 줄을 지운다 (저가매물과 같은 규칙) */
const agencyRowWritten = (row?: AgencyRow) =>
  !!row && Object.values(row).some((v) => String(v ?? '').trim());
const askRemoveLast = (
  rows: AgencyRow[],
  drop: () => Promise<void> | void,
  skipKey: string,
) => {
  if (rows.length <= AGENCY_ROW_MIN) return;
  if (!agencyRowWritten(rows[rows.length - 1])) { void drop(); return; }
  askConfirm({
    title: '마지막 줄을 지울까요?',
    desc: '적어 둔 내용이 같이 사라집니다.',
    okLabel: '지우기',
    skipKey,
    run: drop,
  });
};
const removeLastAgencyRow = () => {
  const rows = surveyForm.value.agencyRows;
  if (!rows) return;
  askRemoveLast(rows, async () => { rows.splice(rows.length - 1, 1); await persistSurvey(); }, 'skip-agency-row-delete');
};
const removeLastSiteAgencyRow = () => {
  const rows = surveyForm.value.siteAgencyRows;
  if (!rows) return;
  askRemoveLast(rows, async () => { rows.splice(rows.length - 1, 1); await persistSurvey(); }, 'skip-site-agency-row-delete');
};
const removeAgencyRow = (idx: number) => {
  const rows = surveyForm.value.agencyRows;
  if (!rows || rows.length <= AGENCY_ROW_MIN) return;
  rows.splice(idx, 1);
};

const RIGHTS_CHECK_ITEMS = [
  {
    id: 'distribution',
    label: '배당요구 종기일',
    desc: '대항력 임차인인 경우 배당종기일이 지난 후 배당요구를 하는 경우가 있다.\n배당신청, 날짜까지 확인 필요. 이 경우 낙찰자 인수 이다.',
  },
  {
    id: 'landRegistry',
    label: '토지별도등기',
    desc: '토지만의 별도 등기가 있을 경우\n토지 별도등기자가 먼저 배당 받을 수 있음',
  },
  {
    id: 'wageClaim',
    label: '임금채권\n최선순위 배당',
    desc: '선순위 임차인 있을 경우, 임금채권등 최선 순위이기 때문에 선순위 임차인 낙찰자 인수 가능성 있음\n법인의 경우 임금채권 의심/근로복지공단(체당금) 최우선 변제',
  },
  {
    id: 'taxDate',
    label: '당해세\n법정기일\n법정기일 금액',
    desc: '법정기일 빠른 세금이 있는 경우 확인 필요\n확정일자 보다 법정기일이 빠를 경우 선순위 이다. (당해세)\n이 경우에는 매각 불허가 처리도 가능',
  },
];

// === 권리분석 서류 첨부 (매각물건명세서 캡처 등) ===
const rightsDocErrMsg = ref('');
const rightsDocList = computed<string[]>(() => auction.value?.rightsDocUrls ?? []);

/** AI 분석 요청 — 서류 다섯 칸. 칸마다 extraPhotos 의 한 자리(doc.*)를 쓴다
 *  (건축물대장·감정평가서는 권리를 가르는 데 쓰이지 않아 뺐다 — 손품조사 쪽에 따로 있다) */
const DOC_BOXES: Array<{ key: string; label: string; icon: string }> = [
  { key: 'doc.registry', label: '건물등기', icon: '<path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><path d="M4 17h16"/>' },
  { key: 'doc.saleSpec', label: '매물명세', icon: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 3h6v3H9zM9 11h6M9 15h4"/>' },
  { key: 'doc.survey', label: '현황조사', icon: '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="11" cy="12" r="3"/><path d="m13.2 14.2 2.3 2.3"/>' },
  { key: 'doc.household', label: '세대열람', icon: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.9-3.5 3.4-5.5 6.5-5.5s5.6 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.9.8 3 2.6 3.5 5.2"/>' },
  { key: 'doc.delivery', label: '송달내역', icon: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>' },
];
/** 화면에 세울 서류 칸 — 송달내역을 빼고 넷만 (앱은 두 칸씩 두 줄, 웹은 한 줄에 넷) */
const shownDocBoxes = computed(() => DOC_BOXES.filter((b) => b.key !== 'doc.delivery'));

/** 사진이 들어가는 칸을 전부 여기 모아 둔다 — 새 칸이 생기면 이 표에 한 줄만 더하면 된다.
 *  공통 규칙: 사진이 한 장이라도 붙어 있으면 접은 채로 열고(아래 항목이 밀려 내려가지 않게),
 *  없으면 펴 둔다(바로 붙일 수 있게). 손으로 접거나 편 뒤에는 그 선택을 지킨다.
 *  fold: 'always' 는 그 예외 — 사진이 없어도 늘 접은 채로 연다 (칸이 길어 화면을 많이 먹는 자리).
 *  fold: 'open' 은 반대 예외 — 서류가 있어도 편 채로 연다 (앱은 화살표로 접을 수 있다).
 *  scope 'card' 는 카드 통째(전체 접기/펼치기와 같이 움직임), 'block' 은 카드 안의 작은 칸. */
const PHOTO_AREAS: Array<{
  key: string;
  scope: 'card' | 'block';
  count: () => number;
  fold?: 'auto' | 'always' | 'open';
}> = [
  // 사진 칸은 모두 접은 채로 연다 — 펴 두면 아래 내용이 멀리 밀린다
  { key: 'photos', scope: 'card', count: () => propertyPhotos.value.length, fold: 'always' },        // 손품조사 · 본건사진
  { key: 'rightsPhotos', scope: 'card', count: () => rightsDocList.value.length + DOC_BOXES.reduce((n, b) => n + extraList(b.key).length, 0), fold: 'open' },   // 권리분석 · AI 분석 요청 — 앱·웹 모두 편 채로 연다(서류 다섯 칸 + 이전 서류사진)
  { key: 'site', scope: 'block', count: () => auction.value?.sitePhotos?.length ?? 0, fold: 'always' }, // 손품+현장 · 현장사진
  // 급매가 · 동일지번 매각물건 — 사진 모음이라 늘 접어 둔다
  { key: 'sameLot', scope: 'block', count: () => extraList('sameLot').length, fold: 'always' },
];
/** 그 칸에 붙어 있는 사진 장수 — 표에 없는 키는 0 */
const photoAreaCount = (key: string) => PHOTO_AREAS.find((a) => a.key === key)?.count() ?? 0;
/** 사진이 없어도 접어 두는 칸인가 */
const photoAlwaysFold = (key: string) => PHOTO_AREAS.find((a) => a.key === key)?.fold === 'always';
const PHOTO_SECTIONS = PHOTO_AREAS.filter((a) => a.scope === 'card');
const photoCollapseSetFor = ref<string | null>(null);
/* 이 감시자는 setup 이 다 끝난 뒤에 건다.
   세는 함수(count)가 아래에 선언된 값(extraList · DOC_BOXES …)을 읽기 때문에,
   setup 도중에 걸면 '선언 전에 읽었다'며 한 번 멎고 그대로 깨어나지 않았다. */
onMounted(() => watch(
  () => [auction.value?.id, ...PHOTO_SECTIONS.map((sec) => sec.count())] as const,
  () => {
    const id = auction.value?.id;
    if (!id || photoCollapseSetFor.value === id) return;
    photoCollapseSetFor.value = id;
    // 다른 물건으로 넘어왔다 — 앞 물건에서 손으로 펴 둔 기억은 버린다.
    // 안 그러면 사진이 있는데도 펴진 채로 열려 '사진 있으면 접힘' 규칙이 깨진다.
    photoFold.value = {};
    const next = { ...collapsed.value };
    // fold 'always' 인 카드는 사진이 없어도 접은 채로 연다
    // fold 'open' 은 앱·웹 모두 편 채로 연다 (앱은 화살표로 접을 수 있다)
    PHOTO_SECTIONS.forEach((sec) => {
      next[sec.key] = sec.fold !== 'open' && (sec.fold === 'always' || sec.count() > 0);
    });
    collapsed.value = next;
  },
  { immediate: true },
));
const removeRightsDocAt = async (idx: number) => {
  if (!auction.value) return;
  const [removed] = auction.value.rightsDocUrls?.splice(idx, 1) ?? [];
  await store.saveAuction(auction.value);
  await discardPastedImage(removed);
};

/** AI 가 적어 준 분석 — 없으면 빈 값.
 *  판을 올리기 전에 받아 둔 분석에는 새로 넣은 칸(표 rows 등)이 없다.
 *  그대로 그리면 화면이 통째로 멎으므로, 빠진 칸을 빈 값으로 메워서 넘긴다. */
const rightsAi = computed<RightsAi | null>(() => {
  const raw = auction.value?.rightsAi;
  if (!raw) return null;
  /** 빠진 칸을 기본값으로 메운다 */
  const fill = <T extends object>(v: T | undefined, def: T): T => ({ ...def, ...(v ?? {}) });
  return {
    ...raw,
    baseRight: fill(raw.baseRight, { kind: '', date: '', holder: '', rank: '', evidence: '' }),
    rows: raw.rows ?? [],
    takeover: fill(raw.takeover, { count: 0, items: [], summary: '' }),
    extinguish: fill(raw.extinguish, { count: 0, items: [], summary: '' }),
    risk: fill(raw.risk, { summary: '', items: [] }),
    evict: fill(raw.evict, { level: '', reason: '', strategy: '', advice: '' }),
    conclusion: fill(raw.conclusion, { verdict: '', text: '' }),
    missingDocs: raw.missingDocs ?? [],
    usedDocs: raw.usedDocs ?? [],
    askedAt: raw.askedAt ?? '',
  };
});
/** 권리 한 줄을 화면 글로 — '근저당권 2015-03-02 · 국민은행' */
const rightLine = (r: { kind: string; date: string; holder: string; reason?: string }) => [
  [r.kind, r.date].filter(Boolean).join(' '),
  r.holder,
  r.reason,
].filter(Boolean).join(' · ');

/** 금액 칸 — 숫자만 남긴다. '보증금 1억…' 처럼 말머리가 붙어 오면 떼어 낸다
 *  (건물등기 표와 같이 금액 줄에는 숫자만 선다) */
const rightsAmountText = (amount: string) =>
  (amount || '').replace(/^\s*(보증금|채권최고액|청구금액|채권액|전세금|임차보증금)\s*[:：]?\s*/, '').trim();
/** 예전에 받아 둔 분석은 금액 칸이 "149,700,000원 (전입 2022.06.07 / 확정 2022.05.20)" 꼴이다.
 *  금액 줄에는 숫자만 세우고 괄호 안의 날짜들은 아래 내용 줄로 내려보낸다
 *  (지금 프롬프트는 처음부터 갈라 적어 오지만, 이미 받아 둔 것도 같은 모양으로 보여야 한다). */
const splitRightsAmount = (raw: string) => {
  const text = rightsAmountText(raw);
  const hit = text.match(/^([^(（]*)[(（]\s*([^)）]*)[)）]\s*$/);
  if (!hit) return { amount: text, extra: [] as string[] };
  return {
    amount: hit[1].trim(),
    extra: hit[2].split(/\s*[/·,]\s*/).map((t) => t.trim()).filter(Boolean),
  };
};
/** 날짜는 건물등기와 같은 점 표기로 — AI 는 2022-06-07 로 적어 오고 건물등기는 2022.06.07 로 적는다 */
const dotYmd = (text: string) => (text || '').replace(/(\d{4})-(\d{1,2})-(\d{1,2})/g, '$1.$2.$3');
/** 말소기준이라는 네 글자만 빨갛게 칠하려고 토막을 낸다 (건물등기의 같은 규칙) */
const RIGHTS_BASE_WORD = /(말소기준권리|말소기준등기)/;
const CASE_NO_RE = /\d{4}\s*타경\s*\d+/;
/** 내용 칸 — 가운뎃점 토막을 한 줄씩 내린다.
 *  markBase 는 '이 줄이 바로 말소기준권리일 때'만 켠다. 다른 줄의 "말소기준권리보다 앞선…",
 *  "말소기준권리 이후…" 는 기준을 가리키는 설명이지 기준 그 자체가 아니다 — 칠하지 않는다. */
/** "(2026.02.23 접수)" 처럼 접수일을 다시 적은 토막 — 접수일은 같은 줄 순위 칸에 이미 서 있다.
 *  (사건번호·금액은 건물등기 표도 내용 칸에 적으므로 그대로 둔다) */
const FILED_ON = /\(?\s*\d{4}[.\-]\d{1,2}[.\-]\d{1,2}\.?\s*접수\s*\)?/g;
const notePieces = (note: string, rowDate = '') => (note || '')
  .split(/\s*·\s*/)
  .map((t) => dotYmd(t.replace(FILED_ON, '').trim()).replace(/^[-·,/\s]+|[-·,/\s]+$/g, ''))
  .filter((t) => Boolean(t) && t !== rowDate);
const rightsNoteParts = (note: string, rowDate = '') =>
  notePieces(note, rowDate).map((line) => [{ text: line, base: false }]);
/** 순위를 짧게 — "갑구 6번" → "갑(6)". 못 읽으면 적힌 그대로 */
const rankShort = (text: string) => {
  const hit = (text || '').match(/([갑을])\D*(\d+)/);
  return hit ? `${hit[1]}(${hit[2]})` : (text || '').trim();
};
/** 상세 권리 분석 표에 그대로 뿌릴 줄 — 날짜·금액·내용을 건물등기 꼴로 다듬어 둔다 */
const rightsRows = computed(() => {
  const base = rightsAi.value?.baseRight;
  const baseRank = (base?.rank ?? '').trim();
  /* 금액이 비어 온 줄은 건물등기에서 가져다 채운다 — 같은 서류를 읽은 값이라 틀릴 일이 없다.
     (강제경매개시결정의 청구금액, 근저당권의 채권최고액이 자주 빈다) */
  const regRows = registryRows.value;
  /* 경매개시결정 줄은 등기부에 따로 금액이 안 적히는 일이 잦다 — 그때는 채권합계금액을 쓴다 */
  const claim = registryClaimAmount.value;
  /* 순위번호는 적는 꼴이 제각각이다 — AI 는 "갑구 6번", 등기 PDF 는 "갑(6)". 구와 번호만 뽑아 맞춘다 */
  const rankKey = (text: string) => {
    const hit = (text || '').match(/([갑을])\D*(\d+)/);
    return hit ? `${hit[1]}${hit[2]}` : '';
  };
  /* 돈은 금액 칸에 '청구금액' 이라는 말만 적히고 숫자는 비고로 밀리는 일이 있다 — 둘 다 뒤진다 */
  const MONEY = /\d{1,3}(?:,\d{3})+/;
  const moneyIn = (...texts: string[]) => {
    const hit = texts.map((t) => (t || '').match(MONEY)?.[0]).find(Boolean);
    return hit ? `${hit}원` : '';
  };
  const amountFromRegistry = (rank: string, kind: string, date: string) => {
    const bare = (t: string) => (t || '').replace(/\s/g, '');
    const rk = rankKey(rank);
    const hit = (rk && regRows.find((x) => rankKey(x.order) === rk))
      ?? regRows.find((x) => bare(x.kind) === bare(kind) && normalizeYmd(x.date) === normalizeYmd(date))
      /* 이름이 조금 달라도(강제경매 ↔ 강제경매개시결정) 접수일이 같으면 같은 줄로 본다 */
      ?? regRows.find((x) => normalizeYmd(x.date) === normalizeYmd(date)
        && (bare(x.kind).includes(bare(kind)) || bare(kind).includes(bare(x.kind))));
    return hit ? moneyIn(hit.amount, hit.desc) : '';
  };
  return (rightsAi.value?.rows ?? []).map((r) => {
    // 어느 줄이 말소기준권리인가 — 순위번호(갑구 6번)로 맞춘다. 순위를 못 읽었으면 종류와 접수일로.
    const isBase = baseRank
      ? r.rank.trim() === baseRank
      : Boolean(base && r.kind === base.kind && r.date === base.date);
    const money = splitRightsAmount(r.amount);
    const amount = money.amount
      || amountFromRegistry(r.rank, r.kind, r.date)
      || (claim > 0 && /경매개시|강제경매|임의경매/.test(r.kind) ? `${formatMoney(claim)}원` : '');
    // 괄호에 끌려 들어온 전입·확정을 내용 줄 맨 앞에 세운다 — 건물등기와 같은 차례
    const source = [...money.extra, r.note].filter(Boolean).join(' · ');
    if (!isBase) {
      const noteLines = rightsNoteParts(source, dotYmd(r.date));
      return { ...r, rankText: rankShort(r.rank), dateText: dotYmd(r.date), amountText: amount, moneyText: amount, noteLines, webNoteLines: noteLines };
    }
    /* 말소기준권리 줄 — 앱·웹 같은 꼴. 첫 줄에 '말소기준권리'(빨강), 그 아래 줄에
       "160,855,725원 2026타경501558" (빗금 없이). 금액은 사건번호와 같은 크기·색. */
    const pieces = notePieces(source, dotYmd(r.date));
    const caseNo = pieces.find((t) => CASE_NO_RE.test(t)) ?? '';
    const rest = pieces.filter((t) => t !== caseNo && !RIGHTS_BASE_WORD.test(t));
    const tail = [amount, caseNo].filter(Boolean).join(' ');
    return {
      ...r,
      dateText: dotYmd(r.date),
      amountText: '',
      noteLines: [
        [{ text: '말소기준권리', base: true }],
        ...(tail ? [[{ text: tail, base: false }]] : []),
        ...rest.map((t) => [{ text: t, base: false }]),
      ],
      /* 웹 표는 금액이 제 칸(채권액/내용)에 선다 — 비고에는 '말소기준권리'와 사건번호만 */
      rankText: rankShort(r.rank),
      moneyText: amount,
      webNoteLines: [
        [{ text: '말소기준권리', base: true }],
        ...(caseNo ? [[{ text: caseNo, base: false }]] : []),
        ...rest.map((t) => [{ text: t, base: false }]),
      ],
    };
  });
});

/** 진단 상자 아래 한 줄 — 괄호가 나오면 그 앞에서 줄을 내린다
 *  ("선순위 임차권 (확약서 제출 확인 필요)" 처럼 길어지면 한 줄로 뭉개진다) */
const diagSumText = (text: string) => (text || '').replace(/\s*\(/g, '\n(');

/** AI 권리분석 진단 — 말소기준권리가 어떤 권리인지, 떠안는 권리와 없어지는 권리 */
const rightsDiag = computed(() => {
  const ai = rightsAi.value;
  if (!ai) return { baseRight: '', baseDate: '', takeover: [] as string[], extinguish: [] as string[] };
  const b = ai.baseRight;
  return {
    // 상자 셋을 같은 꼴로 — 윗줄은 굵은 값, 아랫줄은 한 줄 설명.
    // 말소기준권리는 '갑구 6번 강제경매개시결정' 과 그 아래 접수일.
    // 굵은 줄에는 권리 종류만, 그 아래 한 줄에 '갑구 6번 2026.02.23'
    baseRight: b.kind || b.rank,
    baseDate: [b.kind ? b.rank : '', (b.date || '').replace(/-/g, '.')].filter(Boolean).join(' '),
    takeover: ai.takeover.items.map(rightLine),
    extinguish: ai.extinguish.items.map(rightLine),
  };
});

/** 언제 받은 분석인지 — '26.10.25 14:30' */
const aiAskedAtText = computed(() => {
  const iso = rightsAi.value?.askedAt ?? '';
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${String(d.getFullYear()).slice(2)}.${p2(d.getMonth() + 1)}.${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
});

/** AI 명도 난이도 분석 */
const evictDiag = computed(() => rightsAi.value?.evict ?? { level: '', reason: '', strategy: '', advice: '' });
/** AI 권리분석 결론 — 판단과 까닭을 한 글로 */
const rightsConclusion = computed(() => {
  const c = rightsAi.value?.conclusion;
  if (!c) return '';
  return [c.verdict, c.text].filter(Boolean).join(' — ');
});
const EVICT_NOTES = [
  { key: 'reason', label: '난이도 근거' },
  { key: 'strategy', label: '대응 전략' },
  { key: 'advice', label: '투자 조언' },
] as const;

// === 항목별 사진·링크 모음 (입지조사 등) ===
const extraInput = ref<Record<string, string>>({});
const extraErr = ref<Record<string, string>>({});
const docDropKey = ref('');

// === AI 권리분석 ===
const rightsAiBusy = ref(false);
const rightsAiErr = ref('');
/** 다섯 칸에 올려 둔 서류를 Gemini 가 읽을 수 있는 꼴로 모은다 — services/rightsDocParts 한 곳(관심물건 자동분석과 같이) */
const collectDocParts = (): Promise<RightsDocPart[]> => collectRightsParts(auction.value?.extraPhotos);
/** 'AI 분석 요청' — 올려 둔 서류로 권리분석을 받아 와 물건에 적어 둔다 */
/** 분석 중 — 몇 초째인지 (대기 화면에 보여 살아 있음을 알린다) · 취소 신호 */
const rightsAiSec = ref(0);
let rightsAiTick: ReturnType<typeof setInterval> | null = null;
let rightsAiAbort: AbortController | null = null;
const cancelRightsAi = () => { rightsAiAbort?.abort(); cancelRightsAiJob(auction.value?.id ?? ''); };
/* 다른 화면에 갔다 와도 분석 중이면 그대로 이어 보인다 — 진행 상태는 화면 밖(services/rightsAiJobs)에 있다 */
const syncRightsAiJob = () => {
  const j = runningRightsAi(auction.value?.id);
  if (j && !rightsAiBusy.value) {
    rightsAiBusy.value = true; rightsAiSec.value = Math.floor((Date.now() - j.startedAt) / 1000);
    if (rightsAiTick) clearInterval(rightsAiTick);
    rightsAiTick = setInterval(() => { rightsAiSec.value = Math.floor((Date.now() - j.startedAt) / 1000); }, 1000);
  } else if (!j && rightsAiBusy.value && !rightsAiAbort) {   // 이 화면이 띄운 분석이 아니고 끝났다 — 대기 화면을 걷는다
    rightsAiBusy.value = false; if (rightsAiTick) clearInterval(rightsAiTick); rightsAiTick = null;
    const ended = auction.value?.id ? rightsAiJobs.get(auction.value.id) : undefined; if (ended?.state === 'error') rightsAiErr.value = ended.err || '';
  }
};
watch(() => [auction.value?.id, runningRightsAi(auction.value?.id)?.state, auction.value?.id ? rightsAiJobs.get(auction.value.id)?.state : ''], syncRightsAiJob, { immediate: true });
onBeforeUnmount(() => { if (rightsAiTick) clearInterval(rightsAiTick); });
/** 서류 하나 꺼내 오는 데 오래 걸리면 그 서류는 건너뛴다 — 끊긴 링크 하나에 전체가 멎지 않게 */
const withTimeout = <T,>(job: Promise<T>, ms: number, fallback: T) =>
  Promise.race([job, new Promise<T>((done) => { setTimeout(() => done(fallback), ms); })]);

/** 웹 카드 머리의 단추 — 분석한 뒤에 누르면 다시 할지 묻는다 */
const onAiHeadClick = () => {
  if (rightsAiBusy.value) return;
  if (!auction.value?.rightsAi) { void requestRightsAi(); return; }
  askConfirm({
    title: '다시 분석하겠습니까?',
    desc: '',
    okLabel: '예',
    skipKey: '',
    tone: 'calm',
    run: () => { void requestRightsAi(); },
  });
};
const requestRightsAi = async () => {
  if (rightsAiBusy.value) return;
  const target = auction.value;
  if (!target) return;
  rightsAiErr.value = '';
  rightsAiBusy.value = true;
  rightsAiSec.value = 0;
  rightsAiTick = setInterval(() => { rightsAiSec.value += 1; }, 1000);
  const job = startRightsAiJob(target.id, target.caseNumber || '');   // 화면을 떠나도 머리 띠에 진행이 보이게
  rightsAiAbort = job.abort;
  let jobErr = '';
  try {
    // 키는 로그인 계정마다 서버(userPrefs)에 있다. 이 화면은 그것을 불러온 적이 없을 수 있어
    // 먼저 한 번 불러와 본다 — 안 그러면 등록해 둔 키가 있어도 '없다'고 나온다.
    if (!isGeminiOn()) await withTimeout(loadGeminiPrefs(authStore.uid).catch(() => undefined), 10_000, undefined);
    if (!isGeminiOn()) {
      rightsAiErr.value = getGeminiKey()
        ? 'AI 자동 분석이 꺼져 있습니다 — 더보기 > AI 자동 분석에서 켜 주세요.'
        : 'AI 키가 없습니다 — 더보기 > AI 자동 분석에서 등록해 주세요.';
      return;
    }
    const t0 = performance.now();
    const parts = await withTimeout(collectDocParts(), 45_000, [] as RightsDocPart[]);
    // eslint-disable-next-line no-console
    console.log(`[AI 권리분석] 서류 준비 ${((performance.now() - t0) / 1000).toFixed(1)}초 — ${parts.map((x) => `${x.label} ${(x.base64.length * 0.75 / 1024 / 1024).toFixed(1)}MB`).join(' · ') || '없음'}`);
    if (rightsAiAbort.signal.aborted) { rightsAiErr.value = '분석을 취소했습니다.'; return; }
    if (parts.length === 0) {
      rightsAiErr.value = '분석할 서류가 없습니다 — 위 칸에 서류를 올려 주세요.';
      return;
    }
    const result = await askRightsAnalysis(getGeminiKey(), parts, buildRightsFacts(target), rightsAiAbort.signal);
    target.rightsAi = result;
    flashToast(`서류 ${parts.length}장으로 권리분석을 받았습니다.`, 'success');
    /* 저장은 뒤에서 — 망이 느리면 서버가 받았다고 답할 때까지 한참 걸려,
       그동안 대기 화면이 계속 돌며 멈춘 것처럼 보였다. 결과는 이미 화면에 섰다. */
    void store.saveAuction(target).catch((err) => {
      flashToast(`분석 결과를 저장하지 못했습니다 — ${userMessage(err, '다시 해 주세요')}`, 'error');
    });
  } catch (err) {
    rightsAiErr.value = userMessage(err, aiErrorText(err instanceof Error ? err.message : ''));   // 오류 원문(영어)은 화면에 내보내지 않는다
    jobErr = rightsAiErr.value;
  } finally {
    if (!jobErr && rightsAiErr.value) jobErr = rightsAiErr.value;   // 키 없음 · 서류 없음 · 취소
    endRightsAiJob(target.id, jobErr ? 'error' : 'done', jobErr);
    if (rightsAiTick) clearInterval(rightsAiTick);
    rightsAiTick = null;
    rightsAiAbort = null;
    rightsAiBusy.value = false;
  }
};
/** 칸에 끌어다 놓기 — 사진(PNG·JPG 등) 또는 PDF 한 개를 그 칸에 넣는다 (칸 하나에 하나) */
const onDocDrop = async (e: DragEvent, key: string) => {
  docDropKey.value = '';
  const file = [...(e.dataTransfer?.files ?? [])].find((f) => f.type.startsWith('image/') || isPdfFile(f));
  if (!file) { extraErr.value = { ...extraErr.value, [key]: 'PDF 또는 사진(PNG·JPG) 파일만 올릴 수 있습니다.' }; return; }
  if (extraList(key).length > 0) await removeExtraAt(key, 0);
  await addImageFile(file, `x:${key}`);
};
const extraList = (key: string) => auction.value?.extraPhotos?.[key] ?? [];
/** 칸에 넣은 PDF 열기 — 조각을 모아 새 창으로 */
const docPdfBusy = ref('');
const openDocPdf = async (entry: string) => {
  docPdfBusy.value = entry;
  // 팝업 차단을 피하려고 누른 순간 창부터 연다
  const win = window.open('', '_blank');
  try {
    const blob = await loadSitePdf(entry);
    if (!blob) throw new Error('PDF를 찾지 못했습니다.');
    const url = URL.createObjectURL(blob);
    if (win) win.location.href = url; else window.open(url, '_blank');
  } catch (err) {
    win?.close();
    flashToast(userMessage(err, 'PDF를 열지 못했습니다.'), 'error');
  } finally {
    docPdfBusy.value = '';
  }
};
const addExtraUrl = async (key: string) => {
  if (!auction.value) return;
  if (extraList(key).length >= PHOTO_MAX) {
    extraErr.value = { ...extraErr.value, [key]: photoFullMsg };
    return;
  }
  const url = (extraInput.value[key] ?? '').trim();
  if (!url) return;
  extraErr.value = { ...extraErr.value, [key]: '' };
  if (!auction.value.extraPhotos) auction.value.extraPhotos = {};
  const list = auction.value.extraPhotos[key] ?? [];
  if (list.includes(url)) {
    extraErr.value = { ...extraErr.value, [key]: '이미 추가된 링크입니다.' };
    return;
  }
  auction.value.extraPhotos[key] = [url, ...list];
  extraInput.value = { ...extraInput.value, [key]: '' };
  await store.saveAuction(auction.value);
};
const removeExtraAt = async (key: string, idx: number) => {
  if (!auction.value?.extraPhotos?.[key]) return;
  const [removed] = auction.value.extraPhotos[key].splice(idx, 1);
  await store.saveAuction(auction.value);
  await discardPastedImage(removed);
};

// === 실거래가 현황 사진 (아실·디스코) ===
const tradePhotoErrMsg = ref('');
const tradePhotoList = computed<string[]>(() => auction.value?.tradePhotoUrls ?? []);

// === 네이버부동산 매물 사진 (최저가) ===
const listPhotoErrMsg = ref('');
const listPhotoList = computed<string[]>(() => auction.value?.listPhotoUrls ?? []);
// === 서류 확인 체크 — 매각물건명세서 외 확인해야 할 공부들 ===
type RightsDocField = {
  id: string;
  placeholder: string;
  autoOccupancy?: boolean;
  /** 입력칸 대신 O/X를 번갈아 고르는 버튼 */
  toggleLabel?: string;
  /** 여러 개를 고르는 칸 */
  options?: string[];
};
type RightsDocItem = {
  id: string; label: string;
  task?: string;
  /** 비고 입력칸 없이 확인 문구만 두는 행 */
  noNote?: boolean;
  /** 확인 문구 옆에 작은 비고칸을 같이 두는 행 */
  inlineNote?: boolean;
  dateId?: string; datePlaceholder?: string;
  fields?: RightsDocField[];
  /** 같은 항목을 두 줄로 쓸 때의 둘째 줄 — 이름·체크는 하나로 묶인다 */
  line2?: { dateId: string; datePlaceholder: string; fields: RightsDocField[] };
  /** 줄 구성을 직접 적을 때 — 칸 종류와 순서를 마음대로 둔다 */
  lines?: RightsDocLine[];
};
// 한 줄 안의 칸 — 날짜 버튼 / 자유 입력 / 여러 개 고르기 / 하나 고르기
type RightsDocCell = {
  /** label — 적는 칸이 아니라 '무슨 날짜인지' 를 세워 두는 글자 칸 */
  kind: 'date' | 'text' | 'multi' | 'pick' | 'label';
  id: string; placeholder: string;
  options?: string[];
  autoOccupancy?: boolean;
  /** 아랫줄 마지막 칸 끝까지 늘려 쓰는 칸 */
  wide?: boolean;
};
type RightsDocLine = { cells: RightsDocCell[] };
// 현황조사일 줄 — 집행관이 문 앞에서 본 것만 고른다
const DOC_SURVEY_OPTIONS = ['폐문부재', '점유미상', '세대열람 O', '세대열람 X', '임차인점유'];   // 순서 — 폐문부재 먼저, 임차인점유 맨 밑(2026-11-21 사용자)
// 전입일자 줄 — 전입 기록에 올라 있는지만 고른다. 앱은 하나만, 웹은 여럿 고르기(전입 등재 O + 동거인O, 2026-12-13)
const DOC_MOVEIN_OPTIONS = ['전입 등재 O', '전입 등재 X', '임차인점유', '동거인O', '소유자 점유'];
const RIGHTS_DOC_ITEMS: RightsDocItem[] = [
  {
    // 줄마다 '무슨 날짜인지' 를 왼쪽에 세우고, 날짜칸은 가운데, 고르는 칸은 오른쪽.
    // 네 줄(현황조사·세대열람)이 같은 자리에 같은 종류의 칸을 두게 맞췄다.
    id: 'doc.survey', label: '집행관 현황조사',
    lines: [
      { cells: [
        { kind: 'label', id: 'doc.survey.dateLabel', placeholder: '조사일' },
        { kind: 'date', id: 'doc.survey.date', placeholder: '날짜입력' },
        { kind: 'multi', id: 'doc.survey.note', placeholder: '점유관계', options: DOC_SURVEY_OPTIONS, wide: true },
      ] },
      { cells: [
        { kind: 'label', id: 'doc.surveyTenant.dateLabel', placeholder: '전입일' },
        { kind: 'date', id: 'doc.surveyTenant.date', placeholder: '날짜입력' },
        { kind: 'pick', id: 'doc.surveyTenant.state', placeholder: '전입 등재', options: DOC_MOVEIN_OPTIONS },
        { kind: 'text', id: 'doc.surveyTenant.extra', placeholder: '세대주 입력' },
      ] },
    ],
  },
  {
    id: 'doc.residents', label: '세대열람',
    lines: [
      { cells: [
        { kind: 'label', id: 'doc.residents.issueLabel', placeholder: '발급일' },
        { kind: 'date', id: 'doc.residents.issueDate', placeholder: '날짜입력' },
      ] },
      { cells: [
        { kind: 'label', id: 'doc.residents.dateLabel', placeholder: '전입일' },
        { kind: 'date', id: 'doc.residents.date', placeholder: '날짜입력' },
        { kind: 'pick', id: 'doc.residents.cohabit', placeholder: '전입 등재', options: DOC_MOVEIN_OPTIONS },
        { kind: 'text', id: 'doc.residents.head', placeholder: '세대주 입력' },
      ] },
    ],
  },
  { id: 'doc.appraisal', label: '감정평가서', task: '감정평가요항표 4번 이용상태, 9번 공부와의 차이 확인', noNote: true },
  { id: 'doc.ledger', label: '건축물대장', task: '용도확인, 위반건축물확인', noNote: true },
  { id: 'doc.delivery', label: '문건송달 내역', task: 'LH, HUG 경매속행신청서 확인 (우선매수)', inlineNote: true },
];

// 날짜 칸이 여러 개라 '지금 고르는 칸 id'를 들고 하나의 휠 선택기를 돌려 쓴다.
// DateWheelPicker는 v-model을 쓰므로 rightsDocNotes와 이어 줄 중계 computed가 필요하다.
const docDatePickerId = ref('');
/** 날짜 짝 — 전입일은 짝 날짜보다 늦을 수 없다(현황조사 전입일 ≤ 조사일 · 세대열람 전입일 ≤ 발급일).
 *  빈 전입일 칸은 짝 날짜에서 휠을 연다(오늘에서 열려 그대로 눌러 엉뚱한 날짜가 들어가던 것) */
const DOC_DATE_LIMITS: Record<string, string> = {
  'doc.surveyTenant.date': 'doc.survey.date',
  'doc.residents.date': 'doc.residents.issueDate',
};
const docDateDefault = computed(() => {
  const lim = DOC_DATE_LIMITS[docDatePickerId.value];
  return lim ? auction.value?.rightsDocNotes?.[lim] ?? '' : '';
});
/** 짝 날짜보다 늦은 전입일 — 칸을 빨갛게 (둘 다 YYYY-MM-DD 라 글자 비교로 된다) */
const docDateWarn = (id: string) => {
  const lim = DOC_DATE_LIMITS[id];
  const v = auction.value?.rightsDocNotes?.[id] ?? ''; const max = lim ? auction.value?.rightsDocNotes?.[lim] ?? '' : '';
  return !!(v && max && v > max);
};
const docDateValue = computed({
  get: () => (docDatePickerId.value ? auction.value?.rightsDocNotes?.[docDatePickerId.value] ?? '' : ''),
  set: (value: string) => {
    if (docDatePickerId.value) void setRightsDocNote(docDatePickerId.value, value);
  },
});

// 날짜+입력칸 줄 — 둘째 줄이 있으면 같은 칸 안에 이어 그린다
const toDocCells = (dateId: string, datePlaceholder: string, fields: RightsDocField[]): RightsDocCell[] => [
  { kind: 'date', id: dateId, placeholder: datePlaceholder },
  ...fields.map((f): RightsDocCell => (f.options
    ? { kind: 'multi', id: f.id, placeholder: f.placeholder, options: f.options }
    : { kind: 'text', id: f.id, placeholder: f.placeholder, autoOccupancy: f.autoOccupancy })),
];
const docLines = (item: RightsDocItem): RightsDocLine[] => {
  if (item.lines) return item.lines;
  const first = { cells: toDocCells(item.dateId ?? '', item.datePlaceholder ?? '', item.fields ?? []) };
  if (!item.line2) return [first];
  return [first, { cells: toDocCells(item.line2.dateId, item.line2.datePlaceholder, item.line2.fields) }];
};
/** 웹 — 폭이 넓으니 두 줄을 한 줄로 잇는다 (조사일·점유관계·전입일·전입 등재·세대주가 한 줄에) */
const shownDocLines = (item: RightsDocItem): RightsDocLine[] => {
  const lines = docLines(item);
  if (!webEmbed || lines.length < 2) return lines;
  /* 첫 줄이 이름·날짜 둘뿐이면(세대열람 발급일) 빈 칸 하나를 끼워 — 다음 '전입일' 이 현황조사의 '전입일' 과 같은 자리에 선다 */
  return [{ cells: lines.flatMap((ln, li) => [
    ...ln.cells.map((c) => ({ ...c, wide: false, kind: c.kind === 'pick' ? 'multi' as const : c.kind })),   // 웹 — 전입 등재도 여럿 고르기(전입 등재 O + 동거인O 함께, 2026-12-13 사용자)
    ...(li === 0 && ln.cells.length === 2 ? [{ kind: 'label' as const, id: `${item.id}.gap`, placeholder: '' }] : []),
  ]) }];
};
/** 한 줄의 칸 폭 — 웹은 칸 종류로 정한다(이름 50 · 날짜 140 · 점유관계 넓게 · 나머지 좁게) */
const docLineColumns = (ln: RightsDocLine) => {
  /* 점유관계(여럿 고르기 · 셋 이상 들어간다)와 그 빈 자리는 넓게, 뒤의 전입 등재·세대주 칸은 좁게. 날짜 칸은 모두 같은 폭 */
  /* 2026-12-13 사용자 — 점유관계(폐문부재 …)는 조금 줄이고 전입 등재(여럿 고르기)를 넓힌다. 두 줄(현황조사 · 세대열람)이 같은 세로 칸에 서게 자리로 정한다 */
  if (webEmbed) {
    return ln.cells.map((c, i) => {
      // 2026-12-13 사용자 — 점유관계는 셋(폐문부재, 세대열람 O, 임차인점유) · 전입 등재는 둘(전입 등재 O, 동거인O)이 한 줄에 잘리지 않게. 이 줄 글자 12(사용자 고름)
      // 칸은 들어갈 글만큼 고정 — 화면이 넓어도 점유관계 · 전입 등재만 커지고 세대주가 잘리던 것(2026-12-13 사용자). 남는 자리는 세대주(이름 두 명)에
      // 늘 한 줄(사용자 '한 줄 유지') — 점유관계 · 전입 등재는 글이 다 들어가는 폭부터 시작해 자리가 남으면 조금 더(240 · 200까지), 그다음 남는 자리는 세대주
      if (i === 2) return 'minmax(192px, 240px)';   // 점유관계 — '폐문부재, 세대열람 O, 임차인점유'. 세대열람은 같은 자리 빈 칸
      if (c.kind === 'label') return '37px';
      if (c.kind === 'date') return '70px';
      return c.kind === 'multi' ? 'minmax(131px, 200px)' : 'minmax(56px, 1fr)';   // 전입 등재 — '전입 등재 O, 동거인O' · 세대주 — 남는 자리 모두(이름 두 명)
    }).join(' ');
  }
  return ln.cells[0]?.kind === 'label' ? '30px 84px 1fr 1fr' : `repeat(${ln.cells.length}, minmax(0, 1fr))`;
};
// 하나만 고르는 칸 — 고르면 바로 닫는다
const pickDocNoteOption = async (id: string, opt: string) => {
  docMultiOpen.value = '';
  await setRightsDocNote(id, opt);
};
/** 권리분석 정리의 비고가 앉을 자리. 다른 비고와 같은 칸(rightsDocNotes)에 담는다 —
 *  표 항목 id 와 겹치지 않도록 점을 찍은 이름을 쓴다. */
const RIGHTS_CONC_ID = 'rights.conclusion';
const rightsDocNote = (id: string) => auction.value?.rightsDocNotes?.[id] ?? '';
// 세대열람의 동거인 칸처럼 여러 개를 고르는 항목 — 쉼표로 이어 붙인 한 문자열로 저장
const docMultiOpen = ref('');
// 예전에 O/X 버튼으로 저장해 둔 값('O', 'X')을 지금 선택지 이름으로 바꾸고 중복을 없앤다
const DOC_LEGACY_LABELS: Record<string, string> = { O: '동거인O', '동거인 O': '동거인O', 점유자미상: '점유미상', 점유관계미상: '점유미상' };
const docNoteList = (id: string) => {
  const seen = new Set<string>();
  return rightsDocNote(id)
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean)
    .map((v) => DOC_LEGACY_LABELS[v] ?? v)
    .filter((v) => (seen.has(v) ? false : (seen.add(v), true)));
};
const toggleDocNoteOption = async (id: string, opt: string) => {
  const picked = docNoteList(id);
  const idx = picked.indexOf(opt);
  if (idx >= 0) picked.splice(idx, 1);
  else picked.push(opt);
  await setRightsDocNote(id, picked.join(', '));
};
const setRightsDocNote = (id: string, value: string) => {
  if (!auction.value) return;
  if (!auction.value.rightsDocNotes) auction.value.rightsDocNotes = {};
  auction.value.rightsDocNotes[id] = value;
  persistSoon();
};

// 자유 입력이던 칸이 선택칸으로 바뀌면서, 예전에 적어 둔 값이 목록에 없는데도 남아 있다.
// 물건을 열 때 지금 선택지에 있는 것만 남기고 정리한다.
watch(
  () => auction.value?.id,
  () => {
    const notes = auction.value?.rightsDocNotes;
    if (!notes) return;
    RIGHTS_DOC_ITEMS.forEach((item) => docLines(item).forEach((ln) => ln.cells.forEach((c) => {
      if (c.kind !== 'multi' && c.kind !== 'pick') return;
      const options = c.options;
      if (!options) return;
      const cur = notes[c.id] ?? '';
      if (!cur) return;
      const picked = cur
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean)
        .map((v) => DOC_LEGACY_LABELS[v] ?? v);
      const kept = picked.filter((v) => options.includes(v));
      if (kept.length !== picked.length) void setRightsDocNote(c.id, kept.join(', '));
    })));
  },
  { immediate: true },
);

// 점유관계는 임차인 파싱 결과로 채워 둔다 — 임차인이 없으면 '미상'
const occupancyDefault = computed(() => {
  const names = tenantCards.value.map((t) => t.name).filter(Boolean);
  return names.length > 0 ? names.join(', ') : '미상';
});

const toggleRightsCheck = async (id: string, checked: boolean) => {
  if (!auction.value) return;
  if (!auction.value.rightsChecks) auction.value.rightsChecks = {};
  auction.value.rightsChecks[id] = checked;
  await store.saveAuction(auction.value);
};

// 권리분석 테이블 6개 케이스.
// summary는 선택 목록에 작게 붙는 요약, detail은 선택 후 아래에 크게 보여줄 설명이다.
const RIGHTS_CASES = [
  { id: '1', title: '권리분석 케이스1', summary: '특수물건 3자권리인수있음, 가등기/가처분' },
  { id: '2', title: '권리분석 케이스2', summary: '기본물건 3자권리인수없음, 임차인없음' },
  { id: '3', title: '권리분석 케이스3', summary: '기본물건 3자권리인수없음, 임차인있음, 대항력없음' },
  { id: '4', title: '권리분석 케이스4', summary: '기본물건 임차인있음, 대항력없음, 우선변제' },
  { id: '5', title: '권리분석 케이스5', summary: '대항력 물건 대항력있음, 우선변제권없음' },
  { id: '6', title: '권리분석 케이스6', summary: '미배당인수 대항력있음, 우선변제권있음' },
];

const selectedRightsCase = computed(() =>
  RIGHTS_CASES.find((c) => c.id === auction.value?.rightsCaseId) ?? null,
);

// 손품조사 매뉴얼의 실사용자 표. maxPyeong은 자동 판정 경계(전용 평수 기준).
const REAL_USER_BANDS = [
  {
    id: '12',
    title: '전용 12평',
    conditions: ['교통', '인프라', '공원'],
    maxPyeong: 13.5,
  },
  {
    id: '15',
    title: '전용 15평',
    conditions: ['교통', '인프라', '유치원', '공원'],
    maxPyeong: 16.5,
  },
  {
    id: '18',
    title: '전용 18~25평',
    conditions: ['초등학교', '학원가', '인프라', '교통'],
    maxPyeong: Number.POSITIVE_INFINITY,
  },
];

// 평형대는 손으로 고른 것이 먼저, 안 골랐으면 그 물건 전용 평수 구간으로 자동으로 선다(2026-11-10, 사용자 요청).
// 아파트는 고르는 칸 없이 전용 · 공급면적을 적고, 빌라 등은 고르는 칸에 자동 구간이 선 채로 나온다(공급은 빌라엔 중요하지 않다)
const pickedRealUserBand = computed(
  () => REAL_USER_BANDS.find((b) => b.id === auction.value?.realUserBandId) ?? null,
);
const aptExclusiveM2 = computed(() => (isApartment.value ? Number(auction.value?.buildingAreaM2) || 0 : 0));
const autoRealUserBand = computed(() => {
  const py = (Number(auction.value?.buildingAreaM2) || 0) / PYEONG_TO_M2;
  return py > 0 ? REAL_USER_BANDS.find((b) => py <= b.maxPyeong) ?? null : null;
});
const selectedRealUserBand = computed(() => pickedRealUserBand.value ?? autoRealUserBand.value);

// '12~14평' 같은 평형대를 ㎡로 바꿔 선택칸 아래 · 고르는 목록에 같이 보여 준다
const bandM2Of = (title: string) => {
  const nums = title.match(/[\d.]+/g);
  if (!nums || nums.length === 0) return '';
  const toM2 = (p: string) => (Number(p) * PYEONG_TO_M2).toFixed(1);
  return nums.length >= 2 ? `${toM2(nums[0])}~${toM2(nums[1])}㎡` : `${toM2(nums[0])}㎡`;
};
const selectedRealUserBandM2 = computed(() => bandM2Of(selectedRealUserBand.value?.title ?? ''));

const bandOpen = ref(false);
/** 등수를 매길 입지조건 — 사는 가족(룸수)을 따라간다.
 *  룸수를 아직 안 골랐으면 예전처럼 평형대 기준을 그대로 쓴다. */
const rankConditions = computed(
  () => selectedRoomType.value?.conditions ?? selectedRealUserBand.value?.conditions ?? [],
);

// 룸수 — 전용면적에서 자동으로 뽑지 않고 직접 고른다.
// 같은 평수라도 방을 몇 개로 나눴느냐에 따라 들어와 사는 가족이 달라지기 때문이다.
// 오른쪽 세대구성은 여기서 고른 룸수를 그대로 따라간다.
// 입지조건도 여기에 둔다 — 혼자 사는 사람은 교통을 보고(일자리는 교통이 편하면 가까워지므로 뺐다, 2026-11-10 사용자 결정),
// 아이가 있는 집은 유치원·초등학교·학원가를 본다. 보는 것이 가족에 따라 달라진다.
const ROOM_TYPES = [
  {
    id: '1', label: '1룸',
    details: [{ who: '1인가구', kinds: ['청년', '중장년'] }],
    conditions: ['교통', '인프라', '공원'],
  },
  {
    id: '2', label: '2룸',
    details: [{ who: '1인가구', kinds: ['청년', '중장년'] }, { who: '2인가구', kinds: ['신혼', '중장년'] }],
    conditions: ['교통', '인프라', '공원'],
  },
  {
    id: '2b', label: '큰 2룸',
    details: [{ who: '2인가구', kinds: ['신혼', '중장년'] }, { who: '3인가족', kinds: ['미취학'] }],
    conditions: ['교통', '인프라', '유치원', '공원'],
  },
  {
    id: '3', label: '3룸',
    details: [{ who: '3인가족', kinds: [] }, { who: '4인가족', kinds: [] }],
    conditions: ['초등학교', '학원가', '인프라', '교통'],
  },
];
const roomOpen = ref(false);
/** 매매수요 조사 맨 위 줄 — 세대구성 · 입지조건에 나올 수 있는 글 전부(상자 폭을 가장 긴 글에 맞춰 둔다) */
/** 세대구성 글 — 누가 살지 고르게 하지 않고 다 같이 띄운다(1인가구(청년 · 중장년) · 2인가구(신혼 · 중장년), 2026-11-11 사용자) */
// 짧게 묶는다 — '1 · 2인가구(청년 · 중장년 · 신혼)', '3 · 4인가족'. 길면 실사용자 줄이 두 줄로 넘어갔다(2026-11-11)
const whoTextOf = (details: Array<{ who: string; kinds: string[] }>) => {
  if (!details.length) return '';
  const nums = details.map((d) => (d.who.match(/^(\d+)/) ?? [])[1]).filter(Boolean);
  const tail = details.every((d) => /가족$/.test(d.who)) ? '인가족' : '인가구';
  const kinds = [...new Set(details.flatMap((d) => d.kinds))];
  return `${nums.join(' · ')}${tail}${kinds.length ? `(${kinds.join(' · ')})` : ''}`;
};
const CMP_WHO_ALL = [...new Set([...ROOM_TYPES.map((r) => whoTextOf(r.details)), '룸수를 고르세요'])];
const CMP_COND_ALL = [...new Set([...ROOM_TYPES.map((r) => r.conditions.join(' · ')), '룸수를 고르세요'])];
/** 1.5룸 · 4룸은 뺐다(2026-11-11 사용자) — 예전에 고른 물건은 2룸 · 3룸으로 본다 */
const ROOM_ALIAS: Record<string, string> = { '1.5': '2', '4': '3' };
/** 손품조사1 — 방수를 고른 적 없으면 3룸으로 본다(저장은 하지 않음, 12-03 사용자 '방수는 기본 3룸') */
const sonRoomDefault = inject<string>('sonRoomDefault', appPrice ? '3' : '');   // 앱도 웹 손품조사처럼 고른 적 없으면 3룸(2026-12-13)
const selectedRoomType = computed(() => {
  const id = auction.value?.realUserRoomId || sonRoomDefault;
  return ROOM_TYPES.find((r) => r.id === (ROOM_ALIAS[id] ?? id)) ?? null;
});
const pickRoomType = async (id: string) => {
  roomOpen.value = false;
  if (!auction.value) return;
  auction.value.realUserRoomId = id;
  await store.saveAuction(auction.value);
};

// 입지조건별 등수.
// 평수마다 따로 보관한다 — 키를 조건명만으로 두면 평수를 바꿔도 겹치는 조건(교통·인프라 등)의
// 등수가 남아버린다. 다른 평수를 고르면 비어 있고, 원래 평수로 돌아오면 입력값이 살아난다.
// 등수 열쇠는 손으로 고른 구간만 — 자동 구간으로 바꾸면 예전에 적어 둔 등수가 안 보인다
const rankKey = (cond: string) => `${pickedRealUserBand.value?.id ?? ''}:${cond}`;
// 입지조건별 시설 · 도보 거리 → 등수 규칙은 services/complexCompare 한 곳(단지 입지비교와 같이 쓴다)
/** 그 조건에서 가장 가까운 한 곳까지의 거리 (m). 없으면 0 */
const nearestMeters = (cond: string) => nearestPlaceOf(nearbyEnv.value, cond)?.distanceMeters ?? 0;
/** 자동 등수 — 주변시설을 받았는데 1km 안에 없으면 3등(도보 10분 밖), 아직 못 받았거나 잴 수 없는 조건이면 빈 값(2026-11-10) */
const autoRankOf = (cond: string) => {
  const m = nearestMeters(cond);
  if (m > 0) return String(rankFromMeters(m));
  return nearbyEnv.value && cond in LOCATION_SOURCES ? '3' : '';
};
/** 자동 등수의 근거 — '버스정류장 120m · 도보 2분' */
const autoRankNote = (cond: string) => {
  const m = nearestMeters(cond);
  if (!(m > 0)) return nearbyEnv.value && cond in LOCATION_SOURCES ? '1km 안에 없음' : '';
  return `가장 가까운 곳 ${m}m · 도보 ${Math.max(1, Math.round(walkMinOf(m)))}분`;
};
const rankOf = (cond: string) => auction.value?.realUserRanks?.[rankKey(cond)] ?? '';
/** 화면·평균에 쓸 등수 — 손으로 적은 값이 있으면 그 값, 없으면 자동 */
const rankValue = (cond: string) => rankOf(cond) || autoRankOf(cond);

// ===== 웹 손품조사 — 단지 입지비교(2026-11-10 시안 그대로 · 웹 · 아파트만, 개별성 분석 아래) =====
// 같은 동의 다른 단지를 내 물건과 같은 입지조건 · 같은 규칙(도보 5분 1등 · 10분 2등 · 그 밖 3등)으로 매기고,
// 단지마다 내 전용면적과 가장 가까운 평형의 최근 12개월 평균 전세가 · 매매가를 옆에 둔다(국토부 · DB). 짐작한 값은 넣지 않는다
/** 단지 입지비교가 켜지는 곳(웹 · 아파트 · 손품조사) — 여기선 ① 실사용자 + 입지등수를 단지 입지비교에 합친다 */
const cmpOn = computed(() => webEmbed && isApartment.value && sonpumMode);
/** 단지 입지비교 — 빌라도 같은 화면(빌라는 단지가 아니라 건물마다, 2026-11-12 사용자). 글의 '단지' 자리에 넣는 이름 */
const cmpN = computed(() => (isApartment.value ? '단지' : '빌라'));
/** 비교 표 · 칸의 면적 — 아파트 '공급㎡ (전용)', 빌라 '55.14㎡ / 16.68평'(빌라 규칙, 소수는 있을 때만) */
const cmpArea = (supply: { lo: number; hi: number } | null, area: number) => {
  if (isApartment.value) return areaPair(supply, area);
  if (!(area > 0)) return '-';
  return `${Number((Math.floor(area * 100 + 1e-6) / 100).toFixed(2))}㎡ / ${Number((area / 3.305785).toFixed(2))}평`;
};
/** 매매수요 맨 위 '① 실사용자' 줄 — 아파트 · 빌라 모두(빌라도 아파트와 같은 꼴, 2026-11-12 사용자) */
const personaOn = computed(() => webEmbed && sonpumMode);
/** 빌라 전용 — '55.14㎡ / 16.68평'(빌라 규칙: ㎡ 먼저 / 평). 소수는 있을 때만(15평 · 16.7평), 2026-11-12 사용자 */
const villaExText = () => {
  const ex = Number(auction.value?.buildingAreaM2) || supMyArea.value || 0;
  if (!(ex > 0)) return '-';
  return `${Number((Math.floor(ex * 100 + 1e-6) / 100).toFixed(2))}㎡ / ${Number((ex / 3.305785).toFixed(2))}평`;
};
/** 단지 입지비교 · 맨 위 줄의 입지조건 — 룸수를 고르기 전에는 비운다(평수로 미리 채우면 룸수를 고르는 뜻이 없다, 2026-11-11 사용자).
 *  웹 · 아파트 손품조사만. 앱 · 빌라의 실사용자 표는 예전처럼 평수 구간으로 채운다 */
const cmpConds = computed(() => (cmpOn.value && !selectedRoomType.value ? [] : rankConditions.value));
/** 세대구성 — 고른 룸수(없으면 평형대)의 가족 */
const cmpWho = computed(() => whoTextOf((selectedRoomType.value?.details ?? []) as Array<{ who: string; kinds: string[] }>));
// 거르기 — 열 때마다 기본값 1km · 6개월 · 매매(2026-11-11 사용자 규칙 '이 규칙은 지켜줘'). 고른 값을 저장해 두지 않는다
type CmpRange = 'dong' | 100 | 300 | 500 | 1000 | 2000;
const cmpRange = ref<CmpRange>(1000);   // 읍면동 · 1km · 2km. 위 청라동 평균 칸은 범위와 상관없이 늘 읍면동
// 범위 단추 — 아파트 읍면동 · 1km · 2km, 빌라는 건물이 촘촘해 읍면동 · 100m · 300m · 500m · 1km(2026-11-12 사용자)
const CMP_RANGES = computed<Array<[CmpRange, string]>>(() => (isApartment.value
  ? [['dong', '읍면동'], [1000, '1km'], [2000, '2km']]
  : [[100, '100m'], [300, '300m'], [500, '500m'], [1000, '1km'], ['dong', '동전체']]));   // 빌라 — 11-12 읍면동을 뺐다가 12-03 사용자 요청으로 '동전체'(실거래분석과 같은 이름) 다시 붙임
const cmpMonths = ref<3 | 6 | 12 | 24>(6);
const CMP_PERIODS_ALL: Array<[3 | 6 | 12 | 24, string]> = [[3, '3개월'], [6, '6개월'], [12, '1년'], [24, '2년']];
/** 아래 기간 필터 — 위에서 조회한 범위 안의 단추만 */
const CMP_PERIODS_REF = computed(() => CMP_PERIODS_ALL.filter(([m]) => m <= cmpScopeYears.value * 12));   // 앱만 아래에 기간 단추(웹은 위 조회)   // 2년 뺌 — 처음 받는 1년치 안에서만 고른다(2026-11-12 사용자)
/** 평형 폭 — ±3㎡로 고정. ±1㎡로 좁혀 봤더니 같은 건물의 조금 다른 평형(정성드림빌 52.32㎡ ↔ 55.14㎡) 거래가 빠졌다 — 예외 처리 없이 ±3㎡ 하나로(2026-11-12 사용자) */
const cmpTol = ref<1 | 3 | 5 | 10>(3);
const cmpKind = ref<'매매' | '전세'>('매매');   // 강의 — 단지 비교 기본 잣대는 매매
/** 면적 · 건축 막대(2026-11-12 사용자) — null 이면 기본(면적 내 물건 ±3㎡ · 건축 전체) */
const CMP_YEAR_MIN = 1980;
const cmpYearMax = new Date().getFullYear();
/** 직접범위 칸 — 비우면 null(제한 없음). 유사도와 따로 움직인다(2026-11-12 사용자) */
const cmpAreaR = ref<[number | null, number | null]>([null, null]);
const cmpYearR = ref<[number | null, number | null]>([null, null]);
const cmpAreaDef = (): [number, number] => { const m = supMyArea.value || 0; return m > 0 ? [Math.max(10, Math.floor(m - 3)), Math.ceil(m + 3)] : [20, 150]; };
/** 기준 — 유사도(면적 ±% · 건축 ±년을 한 막대로) · 직접범위(면적 · 건축을 적는다). 시세분석 '기준'과 같다(2026-11-12 사용자) */
const cmpModeR = ref<'sim' | 'range'>('range');
const cmpSimR = ref(80);
const cmpSimCond = (sim: number) => simCond(sim, { areaM2: supMyArea.value || 0, year: Number(String(auction.value?.buildingHeader?.approvalDate || auction.value?.approvalDate || '').slice(0, 4)) || 0, floor: 0 });
const cmpSimArea = (sim: number): [number, number] => { const c = cmpSimCond(sim); return [c.mMin, c.mMax]; };
const cmpSimYear = (sim: number): [number, number] => { const c = cmpSimCond(sim); return c.yMin > 0 ? [Math.max(CMP_YEAR_MIN, c.yMin), Math.min(cmpYearMax, c.yMax)] : [CMP_YEAR_MIN, cmpYearMax]; };
const cmpArea2 = computed<[number, number]>(() => (cmpModeR.value === 'sim' ? cmpSimArea(cmpSimR.value) : [cmpAreaR.value[0] ?? 0, cmpAreaR.value[1] ?? 9999]));
const cmpYear2 = computed<[number, number]>(() => (cmpModeR.value === 'sim' ? cmpSimYear(cmpSimR.value) : [cmpYearR.value[0] ?? 0, cmpYearR.value[1] ?? 9999]));
const cmpAreaBarMax = computed(() => Math.max(150, Math.ceil((supMyArea.value || 0) * 1.5)));   // 시세분석과 같은 20~150㎡(큰 평형이면 더 넓게)
/** 층 · 엘베 거르기(시세분석과 같은 단추 — 층: 전체 · 같은 층, 엘베: 전체 · 있음 · 없음, 2026-11-12 사용자) */
const cmpFloorR = ref<'same' | null>(null);
/** 층 고르기(1 ~ 4층 · 5 = 5층 이상) — 손품조사1 필터가 넣는다(화면 계산만, 저장 안 함, 2026-12-04 사용자 '입지비교에 층이 들어가야') */
const cmpFloorLvR = ref<number | null>(null);
const cmpElevR = ref<'yes' | 'no' | null>(null);
/** 선정물건 층 — 정보요약 '2층' */
const cmpMyFloor = computed(() => Number(String(auction.value?.basicSummary?.['sum.floorCurrent'] ?? '').replace(/[^\d-]/g, '')) || 0);
/** 건물마다 엘베 수(건축물대장) — 엘베로 거를 때만 받는다. null = 대장에 없음 */
const cmpElevs = ref<Record<string, number | null>>({});
/** 건물마다 건축물대장(연식 · 세대 · 엘베 · 주차) — 목록이 받은 것을 지도 거래 상자가 같이 쓴다 */
const cmpFacts = new Map<string, PopFacts>();
const cmpMyYear = computed(() => Number(String(auction.value?.buildingHeader?.approvalDate || auction.value?.approvalDate || '').slice(0, 4)) || 0);
/** 설명 글 — '전용 52~59㎡' · 건축을 좁혔으면 '· 건축 2005~2015년' */
const cmpRangeTx = (r: [number | null, number | null], u: string) => (r[0] == null && r[1] == null ? '' : r[0] == null ? `${r[1]}${u} 이하` : r[1] == null ? `${r[0]}${u} 이상` : `${r[0]}~${r[1]}${u}`);
const cmpCondText = computed(() => {
  const fl = `${cmpFloorR.value === 'same' ? ` · 동일층(${cmpMyFloor.value}층)` : ''}${cmpElevR.value ? ` · 엘베 ${cmpElevR.value === 'yes' ? '있음' : '없음'}` : ''}`;
  if (cmpModeR.value === 'sim') return `유사도 ${cmpSimR.value}% · 전용 ${cmpArea2.value[0]}~${cmpArea2.value[1]}㎡ · 건축 ${cmpYear2.value[0]}~${cmpYear2.value[1]}년${fl}`;
  const a = cmpRangeTx(cmpAreaR.value, '㎡'); const y = cmpRangeTx(cmpYearR.value, '년');
  return `직접범위 · 전용 ${a || '전체'}${y ? ` · 건축 ${y}` : ''}${fl}`;
});
/** 리스트를 계산하나 — 조회하기를 뺐다(2026-11-12 사용자): 받아 둔 실거래 1년치로 늘 바로. 저장본과 거르기가 같으면 저장본을 보여 준다 */
const cmpQueried = ref(true);
/** 거르기 기본값(2026-11-12 사용자 확정) — 반경 1km · 6개월 · 매매 · 면적 내 물건 ±3㎡ · 건축 전체 · 층 전체 · 엘베는 빌라면 내 물건과 같게(아파트는 전체) */
type CmpFilter = SearchFilter;   // 거르기 한 벌의 꼴은 부품(components/SearchFilterBar)에 하나로
/** 기본값(2026-11-12 사용자 다시 정함) — 반경 500m(아파트는 500m 단추가 없어 1km) · 매매 · 3개월 · 엘베 전체 · 층 전체 · 기준 유사도 80%(직접범위 칸도 그 범위) */
const cmpDefaults = (): CmpFilter => ({ range: isApartment.value ? 1000 : 500, months: 3, kind: '매매', mode: 'sim', sim: 80, area: cmpSimArea(80), year: cmpSimYear(80), floor: isApartment.value ? null : 'same', elev: null });   // 직접범위 칸은 유사도 80% 범위와 같이 움직인다 · 빌라는 같은 층부터(2026-11-12 사용자)
/** 저장한 거르기 → 지금 꼴. 없으면 기본값. 예전 저장(기준 없음)은 직접범위 · 면적 비었으면 내 물건 ±3㎡ 였다 */
const cmpNormFilter = (f?: DemandFilter | null): CmpFilter => {
  if (!f) return cmpDefaults();
  const old = !f.mode;
  const area = (f.area ?? (old ? cmpAreaDef() : [null, null])) as [number | null, number | null];
  return {
    range: CMP_RANGES.value.some(([v]) => v === f.range) ? f.range : (isApartment.value ? 1000 : 500), months: f.months === 24 ? 12 : f.months ?? 3, kind: f.kind ?? '매매',
    mode: f.mode ?? 'range', sim: f.sim ?? 80, area: [...area] as [number | null, number | null], year: [...(f.year ?? [null, null])] as [number | null, number | null],
    floor: f.floor ?? null, elev: f.elev ?? null,
  };
};
/** 고르기 → 조회하기 → 초기화 한 벌(composables/useFilterDraft — 다른 화면도 같은 부품을 끼운다) */
const cmpF = useFilterDraft<CmpFilter>(
  () => ({ range: cmpRange.value, months: cmpMonths.value, kind: cmpKind.value, mode: cmpModeR.value, sim: cmpSimR.value, area: [...cmpAreaR.value] as [number | null, number | null], year: [...cmpYearR.value] as [number | null, number | null], floor: cmpFloorR.value, elev: cmpElevR.value }),
  (v) => {
    cmpRange.value = v.range as CmpRange; cmpMonths.value = (webEmbed ? cmpScopeMonths.value : v.months) as 3 | 6 | 12 | 24; cmpKind.value = v.kind === '전세' ? '전세' : '매매';
    cmpModeR.value = v.mode; cmpSimR.value = v.sim;
    cmpAreaR.value = [...v.area] as [number | null, number | null]; cmpYearR.value = [...v.year] as [number | null, number | null];
    cmpFloorR.value = v.floor; cmpElevR.value = v.elev;
  },
  cmpDefaults,
);
const cmpDraft = cmpF.draft;
const cmpDirty = cmpF.dirty;
const cmpIsDefault = cmpF.isDefault;
const cmpReset = cmpF.reset;
const cmpApply = cmpF.apply;
/** 유사도 % → 면적 · 건축 범위(부품이 기준 · 유사도 막대를 바꿀 때 쓴다) */
const cmpSimRanges = (sim: number) => ({ area: cmpSimArea(sim), year: cmpSimYear(sim) });
/** 거래 단추 옆 건수 — 지금 리스트(범위 · 기간 · 유사평형)에 든 매매 · 전세 실거래 수(시세분석 '매매 3'과 같은 꼴, 2026-11-12 사용자) */
/** 한 줄의 매매 · 전세 거래 건수 — 표 평균가 밑 'n건' */
const cmpDealN = (r: { deals: Array<{ kind: string; price: number }> }, k: '매매' | '전세') => r.deals.filter((d) => (k === '전세' ? d.kind === '전세' : d.kind !== '전세' && d.kind !== '월세') && d.price > 0).length;
const cmpKindCount = (k: '매매' | '전세' | '월세') => cmpListAll.value.reduce((n, r) => n + r.deals.filter((d) => (k === '전세' ? d.kind === '전세' : d.kind !== '전세' && d.kind !== '월세') && d.price > 0).length, 0).toLocaleString('ko-KR');
// 고른 거르기는 그 물건 문서(DB)에 남긴다 — 바꾸면 리스트 · 평균가가 달라져, 다시 열어도 같은 숫자를 보게(2026-11-11 사용자). 처음엔 위 기본값
watch(() => `${auction.value?.id ?? ''}|${auction.value?.demandSnap?.at ?? ''}`, () => {
  const id = auction.value?.id;
  if (!id) return;
  // 물건 문서가 먼저 이 브라우저 저장분(예전 저장본)으로 왔다가 서버 것(새 저장본)으로 다시 오면 그 저장본의 거르기로 맞춘다 — 물건 id 만 보면 예전 거르기로 남아 새로 계산하느라 지도가 비었다(2026-11-12)
  // 저장본이 있으면 저장본의 거르기로 연다(조회만 하고 저장하지 않은 거르기는 남기지 않는다, 2026-11-12 사용자)
  const f = auction.value?.demandSnap?.filter ?? auction.value?.demandFilter;
  const n = cmpNormFilter(f);
  cmpRange.value = n.range as CmpRange; cmpMonths.value = n.months as 3 | 6 | 12 | 24; cmpKind.value = n.kind === '전세' ? '전세' : '매매'; cmpModeR.value = n.mode; cmpSimR.value = n.sim; cmpAreaR.value = n.area; cmpYearR.value = n.year; cmpFloorR.value = n.floor; cmpElevR.value = n.elev;
}, { immediate: true });
// 거르기는 '저장하기'를 눌러야 저장본과 같이 DB 에 들어간다(바꾸는 즉시 적던 것은 뺐다, 2026-11-12 사용자)
/** 단지 열쇠 — 동 · 지번(반경 범위에선 다른 동의 같은 지번이 있다). 선정물건은 'mine' */
const cmpKeyOf = (c: { mine: boolean; umdNm: string; jibun: string }) => (c.mine ? 'mine' : `${c.umdNm}|${c.jibun}`);
/** 입지비교에 더할 경매 물건(운영진 손품조사1이 지도에 뜬 낙찰 건물을 넣는다, 2026-12-05 사용자 '경매 물건도 순위 안에') — 실거래 후보와 같은 건물이면 넣지 않는다 */
const cmpExtra = ref<CompareComplex[]>([]);
const cmpWithExtra = (list: CompareComplex[]): CompareComplex[] => {
  if (!cmpExtra.value.length) return list;
  const have = new Set(list.map((c) => (c.mine ? `mine|${c.jibun}` : cmpKeyOf(c))));
  const myJ = list.find((c) => c.mine)?.jibun ?? '';
  return [...list, ...cmpExtra.value.filter((x) => x.jibun !== myJ && !have.has(cmpKeyOf(x)))];
};
// 면적 글 — 아파트는 공급면적 먼저, 괄호 안 전용은 숫자만('83.17㎡ (59.98)' · '25.2평 (18.1)'). 단위는 손품조사 탭 줄 단추(sonAreaUnit)
// 단위는 고정카드 '↻ 평 / ↻ ㎡' 단추 하나(services/areaUnit) — 모든 탭이 같이 바뀐다
const sonAreaUnit = areaUnit;
const areaPair = (supply: { lo: number; hi: number } | null, exclusive: number, unit?: 'm2' | 'py') => aptAreaText(supply, exclusive, unit ?? areaUnit.value);
/** 단지마다 공급면적 — 건축물대장 전유공용(단지 문서 aptComplexes 에 두고 같이 쓴다). 전용이 같은 호실들의 공급 범위 */
const cmpSupply = ref<Record<string, { lo: number; hi: number } | null>>({});
// 같은 전용의 호실들 중 가장 많은 공급면적 하나(네이버 평형처럼 한 값). 공용이 안 적혀 공급 = 전용인 호실은 뺀다(옛 단지 대장에 섞여 범위가 엉뚱했다)
const cmpSupplyOf = (groups: Array<{ exclusive: number; supply: number; count: number }>, area: number) => {
  const t2 = (n: number) => Math.floor(n * 100 + 1e-6) / 100;
  const gs = groups.filter((g) => (t2(g.exclusive) === t2(area) || Math.abs(g.exclusive - area) < 0.015) && g.supply - g.exclusive > 0.5);
  const top = [...gs].sort((a, b) => b.count - a.count || a.supply - b.supply)[0];
  return top ? { lo: top.supply, hi: top.supply } : null;
};
const cmpNearby = ref<Record<string, ComplexNearby | null>>({});   // 단지 열쇠 → 좌표 · 주변시설(null = 못 찾음)
const cmpPoints = ref<Record<string, { lat: number; lng: number } | null>>({});   // 반경 범위 — 좌표만 먼저
const cmpPick = ref('');
/** 2년 — 시군구 2년치(따로 받는다, 1년은 위 단지 수요분석 것을 같이 쓴다) */
const cmpRows2y = ref<CaseTradeRow[] | null>(null);
// 2년치는 그 물건에서 한 번만 받아 둔다 — 1년 ↔ 2년을 오가도 다시 받지 않는다(받는 동안 표가 비었다 차며 아래 상자가 출렁였다, 2026-11-11)
let cmpRows2yFor = '';
watch(() => auction.value?.id, () => { cmpRows2y.value = null; cmpRows2yFor = ''; });
watch([() => auction.value?.id, cmpMonths, () => webEmbed || appLocOn.value, () => cmpQueried.value] as const, async ([id, mo, web]) => {
  const a = auction.value;
  // 저장본 검사(cmpSnapOn)는 여기서 하지 않는다 — 아래에서 선언돼 처음 부를 때 'before initialization' 오류로 2년치를 못 받았다(2026-11-12)
  if (mo !== 24 || !id || !web || !a?.address || !cmpQueried.value) return;
  if (cmpRows2yFor === id && cmpRows2y.value) return;
  cmpRows2yFor = id;
  const out = await analyzeAddress({ address: a.address, propertyType: priceKind.value, years: 2 }).catch(() => null);
  if (auction.value?.id === id && cmpMonths.value === 24) cmpRows2y.value = out?.allRows ?? [];
}, { immediate: true });
/** 위 — 받아 온 자료 범위(조회 범위): 실거래 · 낙찰 1년(조회일부터 12개월). 아래 기간 단추는 이 안에서 거르는 필터(규칙 query-is-intent, 2026-12-01 사용자) */
const cmpScopeText = computed(() => { const w = tradeWindowOf(Date.now(), cmpScopeMonths.value); const f = (d: Date) => `${String(d.getFullYear()).slice(2)}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`; return `${CMP_QMONTHS.find(([m]) => m === cmpScopeMonths.value)?.[1] ?? ''} 조회(${f(w.start)}~${f(w.end)})${cmpQueriedAt.value ? ` · ${cmpQueriedAt.value}` : ''}`; });
const cmpFrom = computed(() => { const w = tradeWindowOf(Date.now(), cmpMonths.value); return `${w.start.getFullYear()}${String(w.start.getMonth() + 1).padStart(2, '0')}${String(w.start.getDate()).padStart(2, '0')}`; });
const cmpSquash = (v: string) => String(v ?? '').replace(/\s+/g, '');
/** 범위 · 기간 · 평형 폭으로 고른 후보(반경은 아직 거리로 거르기 전) */
/** 2년치를 받는 동안엔 바로 전 목록을 그대로 둔다 — 잠깐 비었다가 다시 차며 표 · 아래 상자가 위아래로 출렁이지 않게 */
let cmpLastCandidates: CompareComplex[] = [];
const cmpCandidates = computed<CompareComplex[]>(() => {
  if (cmpMonths.value === 24 && !cmpRows2y.value && cmpLastCandidates.length) return cmpLastCandidates;
  const out = cmpCandidatesNow();
  if (out.length) cmpLastCandidates = out;
  return out;
});
/** 동 중심 좌표 — 시군구 실거래에 나온 동마다 한 번(주소 → 좌표, DB 에 남는다). 반경에 걸칠 수 있는 동만 빌라 좌표를 받는다(2026-11-12) */
const cmpDongPts = ref<Record<string, { lat: number; lng: number } | null>>({});
/** 동 중심이 반경 + 이만큼 안이면 반경에 걸칠 수 있는 동으로 본다 — 동 하나가 이보다 넓어 끝만 걸치는 일은 드물다 */
const CMP_DONG_REACH = 3000;
const cmpDongNames = computed(() => [...new Set(supAllRows.value.map((r) => cmpSquash(r.umdNm)).filter(Boolean))]);
/** 동 중심을 다 받았나 — 다 받기 전엔 선정물건 동만 */
const cmpDongReady = computed(() => cmpDongNames.value.every((d) => d in cmpDongPts.value));
/** 동 중심까지 거리(m) — 모르면 아주 멀게(뒤로) */
const cmpDongDist = (umd: string) => { const p = cmpDongPts.value[cmpSquash(umd)]; const me = cmpMePt.value; return p && me ? metersBetween(me, p) : 1e9; };
/** 반경에 걸칠 수 있는 동 — 동 중심을 못 찾은 동은 빼지 않고 넣는다(빠지는 빌라가 없게) */
const cmpNearDongs = computed<Set<string> | null>(() => {
  if (!cmpDongReady.value) return null;
  const r = typeof cmpRange.value === 'number' ? cmpRange.value : 0;
  return new Set(cmpDongNames.value.filter((d) => { const p = cmpDongPts.value[d]; const me = cmpMePt.value; return !p || !me || metersBetween(me, p) <= r + CMP_DONG_REACH; }));
});
watch(() => `${auction.value?.id}|${supRegion.value?.sigungu ?? ''}|${cmpDongNames.value.join(',')}`, async () => {
  const reg = supRegion.value; if (!reg) return;
  const todo = cmpDongNames.value.filter((d) => !(d in cmpDongPts.value));
  let i = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (i < todo.length) {
      const d = todo[i]; i += 1;
      const p = await complexPointOf(`${reg.sido} ${reg.sigungu} ${d}`).catch(() => null);
      cmpDongPts.value = { ...cmpDongPts.value, [d]: p };
    }
  }));
});
const cmpCandidatesNow = (range: CmpRange = cmpRange.value): CompareComplex[] => {
  const myArea = supMyArea.value; const myJibun = supRegion.value?.jibun || supRows.value[0]?.jibun || '';
  if (!myArea || !myJibun) return [];
  const all = cmpMonths.value === 24 ? (cmpRows2y.value ?? []) : supAllRows.value;   // 6개월 · 1년은 1년치에서 기간으로 거른다
  const dong = cmpSquash(supRegion.value?.dong ?? '');
  const src = range === 'dong' ? (dong ? all.filter((r) => cmpSquash(r.umdNm) === dong) : supDongRows.value) : all;
  const [ylo, yhi] = cmpYear2.value;
  // 같은 층 — 선정물건 층과 같은 거래만(층을 모르는 거래는 뺀다)
  const flNo = (d: { floor?: unknown }) => Number(String(d.floor ?? '').replace(/[^\d-]/g, ''));
  const lv = cmpFloorLvR.value;
  const fsrc = cmpFloorR.value === 'same' && cmpMyFloor.value ? src.filter((d) => flNo(d) === cmpMyFloor.value)
    : lv ? src.filter((d) => (lv >= 5 ? flNo(d) >= 5 : flNo(d) === lv)) : src;
  const list = complexesOf(fsrc, myArea, myJibun, cmpFrom.value, cmpTol.value, supRegion.value?.dong ?? '', { lo: cmpArea2.value[0], hi: cmpArea2.value[1] })
    .map((c) => { const y = pickBuildYear(cmpBldYears.value[`${cmpSquash(c.umdNm)}|${c.jibun}`], c.buildYear); return y && y !== c.buildYear ? { ...c, buildYear: y } : c; })   // 연식 한 규칙 — 건축물대장 먼저(2026-12-05)
    .filter((c) => c.mine || !c.buildYear || (c.buildYear >= ylo && c.buildYear <= yhi));   // 건축 막대 — 연도를 모르는 건물은 남긴다(시세분석과 같게)
  if (!list.some((c) => c.mine)) list.push({ jibun: myJibun, name: supName.value, umdNm: supRegion.value?.dong ?? '', area: myArea, jeonseAvg: 0, saleAvg: 0, deals: [], mine: true, buildYear: 0 });
  // 빌라 — 건물이 많아 주변시설을 다 찾으면 무거워진다. 거래가 많은 건물부터 50곳까지(선정물건은 늘)
  // 반경 범위에선 좌표만 먼저 받고 반경 안 건물만 주변시설을 받으니 300곳까지 — 50곳에서 자르면 면적을 넓혔을 때 반경 안 건물이 거래 많은 먼 건물에 밀려 빠졌다(2026-11-12)
  // 반경 범위 — 자르지 않는다(2026-11-12 사용자 '반경 안에 한 건이라도 있으면 나와야'). 대신 반경에 걸칠 수 있는 동(선정물건 동 + 동 중심이 가까운 동)만 남겨
  // 좌표를 받을 빌라 수를 줄이고, 가까운 동부터 받는다. 읍면동 범위(아파트)는 그 동 전체
  const near = range === 'dong' ? null : cmpNearDongs.value;
  const myDong = cmpSquash(supRegion.value?.dong ?? '');
  const inNear = (c: CompareComplex) => { const d = cmpSquash(c.umdNm); return d === myDong || (near ? near.has(d) : false); };
  const capped = range === 'dong' ? (isApartment.value ? list : [...list.filter((c) => c.mine), ...list.filter((c) => !c.mine).sort((a, b) => b.deals.length - a.deals.length).slice(0, 50)])
    : list.filter((c) => c.mine || inNear(c)).sort((a, b) => (cmpDongDist(a.umdNm) - cmpDongDist(b.umdNm)) || (b.deals.length - a.deals.length));
  // 선정물건 — 기간 안에 거래가 없어도 연식은 사용승인일로 채운다(실거래에서만 연식을 받아 '-'로 비던 것, 2026-11-12 사용자)
  const a = auction.value;
  const myYear = Number(String(a?.buildingHeader?.approvalDate || a?.approvalDate || surveyForm.value?.buildYear || '').slice(0, 4)) || 0;
  return cmpWithExtra(capped.map((c) => (c.mine ? { ...c, name: supName.value || c.name, buildYear: pickBuildYear(myYear, c.buildYear) } : c)));   // 선정물건 — 사용승인일 먼저 · 경매 물건 더함
};
// 실거래 조회 지역에 좌표가 없으면 주소 좌표로 — 비어 있으면 반경(300m 등) 안 빌라가 하나도 안 잡혀 선정물건만 남았다(2026타경501308, 2026-12-05 사용자)
const cmpMePt = computed(() => (supRegion.value?.lat ? { lat: supRegion.value.lat, lng: supRegion.value.lng } : myGeoPt.value));
/** 반경 범위면 좌표를 아는 단지 중 반경 안만 */
/** ===== 매매수요 저장본(2026-11-12 사용자) — 필터로 뽑은 리스트는 사용자 데이터라 바뀌면 안 된다.
 *  필터가 저장본과 같으면 새로 계산하지 않고 저장본(실거래 · 좌표 · 시설 거리)으로 그린다. 필터를 바꾸면 새로 계산하고, 다 받으면 자동으로 다시 저장한다. ===== */
// 비교 건물이 하나도 없는 저장본은 쓰지 않는다 — 실거래를 못 받았을 때 빈 리스트가 굳어 버리지 않게
// 비교 단지 없이 선정물건만 남은 저장본도 쓴다 — 실거래를 받아 둔 것(선정물건 거래가 있음)이면 거르기에 다른 단지가 다 빠진 것이라 선정물건이 1등(2026-11-15 사용자)
const cmpSnap = computed<DemandSnap | null>(() => { const sn = auction.value?.demandSnap; return sn?.v === 1 && (sn.rows.some((r) => !r.mine) || sn.rows.some((r) => r.mine && (r.deals?.length ?? 0) > 0)) ? sn : null; });
/** 조회하기를 누르면 저장본이 있어도 새로 받는다 — 같은 조건으로 눌러도 '조회가 안 된다'고 느끼지 않게(2026-11-12). 저장하기 · 다른 물건이면 풀린다 */
const cmpForce = ref(false);
watch(() => auction.value?.id, () => { cmpForce.value = false; });
const cmpSnapOn = computed(() => {
  const s = cmpSnap.value; if (cmpForce.value || !s) return false;
  const now = { range: cmpRange.value, months: cmpMonths.value, kind: cmpKind.value, mode: cmpModeR.value, sim: cmpSimR.value, area: cmpAreaR.value, year: cmpYearR.value, floor: cmpFloorR.value, elev: cmpElevR.value };
  return JSON.stringify(cmpNormFilter(s.filter)) === JSON.stringify(now);
});
/** 저장본 학원가 — 저장할 때의 학원가(예전 방식: 계산한 가운데 점 · 300m 수)는 쓰지 않고, 지금 기준(지도 학원 도형과 같은 100m 묶음)으로 다시 잰다(2026-12-02 사용자).
 *  줄 좌표마다 한 번 — services/academyMap(시군구 학원가는 이 브라우저 30일) */
const cmpSnapAcad = ref<Record<string, NearbyPlace[] | null>>({});
watch(() => (cmpSnapOn.value ? cmpSnap.value!.rows.map((r) => (r.point ? `${r.point.lat.toFixed(6)},${r.point.lng.toFixed(6)}` : '')).join('|') : ''), async (sig) => {
  if (!sig) return;
  const { academyZonesNear } = await import('../services/academyMap');
  for (const k of sig.split('|')) {
    if (!k || k in cmpSnapAcad.value) continue;
    const [la, ln] = k.split(',').map(Number);
    cmpSnapAcad.value = { ...cmpSnapAcad.value, [k]: null };
    const list = await academyZonesNear(la, ln, 1000).catch(() => null);
    cmpSnapAcad.value = { ...cmpSnapAcad.value, [k]: list };
  }
}, { immediate: true });
/** 상권(소상공인 주요상권) — 줄마다 좌표에서 가장 가까운 상권(가장자리까지). 파일 자료라 저장본 줄 · 새로 받은 줄 모두 그때 셈한다.
 *  값: 없음(undefined) 아직 · null 그 시도에 상권 자료 없음(수도권 밖) → 인프라 점수를 나누지 않는다 */
type CmpTz = { name: string; m: number; lat: number; lng: number };
const cmpTz = ref<Record<string, CmpTz | null>>({});
const cmpTzKey = (p: { lat: number; lng: number } | null | undefined) => (p ? `${p.lat.toFixed(6)},${p.lng.toFixed(6)}` : '');
const cmpTzFill = async (keys: string[]) => {
  const todo = keys.filter((k) => k && !(k in cmpTz.value)); if (!todo.length) return;
  const { nearestTradeZone } = await import('../services/locZones');
  const add: Record<string, CmpTz | null> = {};
  for (const k of todo) { const [lat, lng] = k.split(',').map(Number); const t = await nearestTradeZone({ lat, lng }).catch(() => null); add[k] = t ? { name: t.name, m: Math.max(1, Math.round(t.m)), lat: t.at.lat, lng: t.at.lng } : null; }
  cmpTz.value = { ...cmpTz.value, ...add };
};
const cmpSnapRows = computed(() => { const m = new Map<string, DemandSnapRow>(); if (cmpSnapOn.value) cmpSnap.value!.rows.forEach((r) => m.set(cmpKeyOf(r), r)); return m; });
/** 거래 단추로 리스트까지 거른다 — 매매면 기간 안 매매(직거래 포함)가 있는 빌라 · 단지만, 전세면 전세가 있는 곳만. 선정물건은 늘(2026-11-12 사용자) */
const cmpHasKind = (c: CompareComplex, k: '매매' | '전세') => c.deals.some((d) => (k === '전세' ? d.kind === '전세' : d.kind !== '전세' && d.kind !== '월세') && d.price > 0);
const cmpList = computed<CompareComplex[]>(() => cmpListAll.value.filter((c) => c.mine || c.auc || cmpHasKind(c, cmpKind.value)));
/** 거래 단추로 거르기 전 — 매매 · 전세 건수(거래 단추 옆 숫자)는 여기서 센다 */
const cmpListAll = computed<CompareComplex[]>(() => {
  const r = cmpRange.value; const me = cmpMePt.value;
  if (cmpSnapOn.value) return cmpWithExtra(cmpSnap.value!.rows.map((r) => ({ jibun: r.jibun, name: r.name, umdNm: r.umdNm, area: r.area, jeonseAvg: r.jeonseAvg, saleAvg: r.saleAvg, mine: r.mine, buildYear: r.buildYear, deals: r.deals as unknown as CompareComplex['deals'] })));   // 저장본에도 경매 물건을 더한다
  if (!cmpQueried.value) return [];   // 조회하기 전 — 저장본이 없으면 빈 표
  const base = r === 'dong' ? cmpCandidates.value : cmpCandidates.value.filter((c) => {
    if (c.mine) return true;
    const p = cmpPoints.value[cmpKeyOf(c)] ?? cmpNearby.value[cmpKeyOf(c)];
    return !!(p && me && metersBetween(me, p) <= r);
  });
  // 엘베 — 받은 건물만 거른다(대장에 없으면 남긴다, 시세분석과 같게). 선정물건은 늘
  const ev = cmpElevR.value;
  if (!ev) return base;
  return base.filter((c) => { if (c.mine) return true; const k = cmpKeyOf(c); if (!(k in cmpElevs.value)) return false; const e = cmpElevs.value[k]; return e == null || (ev === 'yes' ? e > 0 : e === 0); });
});
// 입지비교 건물마다 건축물대장 연식 채우기(cmpBldYears) — cmpListAll 뒤에 둔다(처음 부를 때 아직 없으면 멈춘다)
const cmpUmdCode = new Map<string, Promise<string>>();
watch(() => cmpList.value.filter((c) => !c.mine).map((c) => `${cmpSquash(c.umdNm)}|${c.jibun}`).join(','), async (sig) => {
  const r = supRegion.value; if (!r || !sig) return;
  const lots = cmpList.value.filter((x) => !x.mine && x.jibun && !(`${cmpSquash(x.umdNm)}|${x.jibun}` in cmpBldYears.value));
  if (!lots.length) return;
  const add: Record<string, number> = {};
  await Promise.all(lots.slice(0, 400).map(async (x) => {
    let p = cmpUmdCode.get(x.umdNm); if (!p) { p = bCode10Of([r.sido, r.sigungu, x.umdNm, x.jibun].filter(Boolean).join(' ')).catch(() => ''); cmpUmdCode.set(x.umdNm, p); }
    const code = await p; if (!code) return;
    const f = await bundleFacts(code, x.jibun).catch(() => undefined);
    add[`${cmpSquash(x.umdNm)}|${x.jibun}`] = f && f.year ? f.year : 0;
  }));
  cmpBldYears.value = { ...cmpBldYears.value, ...add };
}, { immediate: true });
/** 반경까지만 거른 목록 — 엘베를 받을 건물 */
const cmpListBase = computed<CompareComplex[]>(() => {
  if (cmpSnapOn.value || !cmpQueried.value) return [];
  const r = cmpRange.value; const me = cmpMePt.value;
  if (r === 'dong') return cmpCandidates.value;
  return cmpCandidates.value.filter((c) => { if (c.mine) return true; const p = cmpPoints.value[cmpKeyOf(c)] ?? cmpNearby.value[cmpKeyOf(c)]; return !!(p && me && metersBetween(me, p) <= r); });
});
/** 표 정렬 — 머리(연식 · 등수평균 · 평균 매매가 · 평균 전세가)를 누르면 그 칸으로, 다시 누르면 반대로. 시세분석 표처럼 ▲ ▼(2026-11-11) */
type CmpSortKey = 'tot' | 'avg' | 'sale' | 'jeonse' | 'year';
const cmpSortK = ref<CmpSortKey>('tot');
const cmpSortDir = ref<'asc' | 'desc'>('desc');
const cmpSortBy = (k: CmpSortKey) => {
  if (cmpSortK.value === k) cmpSortDir.value = cmpSortDir.value === 'asc' ? 'desc' : 'asc';
  else { cmpSortK.value = k; cmpSortDir.value = k === 'avg' ? 'asc' : 'desc'; }   // 등수는 작을수록 좋다 — 처음엔 낮은 순, 금액 · 연식은 큰 순
};
const cmpSortAria = (k: CmpSortKey) => (cmpSortK.value === k ? (cmpSortDir.value === 'asc' ? 'ascending' : 'descending') : undefined);
// ===== 단지 점수(2026-11-11 시안 3) — ① 입지점수(걸어서 몇 분 → 0~100) + 구역 내 개별성 점수 → 종합 · 순위, ② 선정물건 호실 예상가 =====
/** 입지조건 비중 — 세대구성에 따라(3 · 4인 가족: 초등 30 · 학원가 30 · 인프라 20 · 교통 20). 표에 없는 조건은 20 */
const CMP_LOC_W: Record<string, number> = { 초등학교: 30, 학원가: 30, 유치원: 30, 인프라: 20, 교통: 20, 공원: 20 };
/** 룸수(세대구성)마다 입지조건 비중 — 가족은 학교, 1 ~ 2인은 교통(중장년도 섞여 인프라 · 공원도 받친다), 강의 '공원은 가격 영향 작음'(2026-11-11 사용자 확정) */
const CMP_LOC_W_BY_ROOM: Record<string, Record<string, number>> = {
  '1': { 교통: 40, 인프라: 35, 공원: 25 },
  '2': { 교통: 40, 인프라: 35, 공원: 25 },
  '2b': { 교통: 30, 유치원: 30, 인프라: 25, 공원: 15 },
  '3': { 초등학교: 35, 학원가: 35, 인프라: 15, 교통: 15 },
};
const cmpLocW = (cond: string) => CMP_LOC_W_BY_ROOM[selectedRoomType.value?.id ?? '']?.[cond] ?? CMP_LOC_W[cond] ?? 20;
/** 거리 → 점수 — 걸어서 5분(400m) 이내 100점, 10분(800m) 80점, 15분(1,200m) 40점, 20분(1,600m) 넘으면 0점. 사이는 직선(도보 1분 80m, 직선거리).
 *  0분 100점이면 바로 앞 학교도 80점대라 만점이 없었다 — 10분이면 괜찮은 입지(2026-11-11 사용자) */
const cmpDistScore = (m: number) => {
  const min = walkMinOf(m);   // 직선 × 1.5 를 길 따라 걷는 거리로
  if (min <= 5) return 100;
  if (min <= 10) return 100 - (min - 5) * 4;
  if (min <= 20) return 80 - (min - 10) * 8;
  return 0;
};
/** 비율 칸 글('20~30' · '5' · '-10') → [작은 값, 큰 값] */
const rateRange = (raw: string): [number, number] => {
  const ns = String(raw ?? '').match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
  if (!ns.length) return [0, 0];
  return [Math.min(...ns), Math.max(...ns)];
};
const floorRateOr = () => { const r = indivFloorRate(); return r && Number(r) !== 0 ? r : '5'; };   // 기준층도 비교한 집과 다르면 ±5%(강의 '층 · 동 · 타입 개별 편차 약 5%')
/** 적은 비율 — 비었거나 0 이면 기본값(0% 는 '같음'과 같아 따로 둘 까닭이 없다, 2026-11-15 사용자) */
const rateTyped = (id: string) => { const v = indivValue(`${id}.rate`); return v && !/^0+(\.0*)?$/.test(v.trim()) ? v : ''; };
const rateOf = (id: string) => rateRange(rateTyped(id) || (id === 'ind.floorNum' ? floorRateOr() : rateDefaultOf(id)));
/** 구역 내 개별성 점수(0~100) — 단지끼리 잴 수 있는 항목만: 년식 · 주차수 · 엘베 · 경사 · 용적률(지하주차장 연결은 단지 내 개별성으로, 2026-11-11). 비중은 개별성 분석 '비율'(범위면 가운데).
 *  선정물건은 개별성 분석 값, 다른 단지는 년식(국토부 건축년도)만 — 건축물대장에 없는 값은 채우지 않는다 */
/** 칸별 점수(0~100)와 비중 — 점수 팝업이 칸마다 보여 준다(2026-11-11 시안) */
const cmpZoneParts = (r: { mine: boolean; buildYear: number }) => {
  const mid = (id: string) => { const [a, b] = rateOf(id); return Math.abs((a + b) / 2); };
  const parts = new Map<string, { w: number; v: number }>();
  const age = r.buildYear > 1900 ? new Date().getFullYear() - r.buildYear : null;
  if (age !== null) parts.set('ind.age', { w: mid('ind.age') || 25, v: Math.max(0, Math.min(100, 100 * (1 - (age - 5) / 35))) });
  if (r.mine) {
    const park = Number((indivParkingPerHome.value || '').replace(/[^\d.]/g, ''));
    if (park > 0) parts.set('ind.parking', { w: mid('ind.parking'), v: Math.max(0, Math.min(100, ((park - 0.5) / 0.8) * 100)) });
    const el = indivValue('ind.elevator'); if (el) parts.set('ind.elevator', { w: mid('ind.elevator'), v: el === 'O' ? 100 : 0 });
    const sl = indivValue('ind.slope'); if (sl) parts.set('ind.slope', { w: mid('ind.slope'), v: sl === 'O' ? 0 : 100 });   // 경사 있으면 감점(현장에서 고른다)
    const co = indivValue('ind.corridor'); if (co) parts.set('ind.corridor', { w: mid('ind.corridor'), v: co === '계단식' ? 100 : 0 });   // 복도식은 춥고 안전 문제로 싸다(강의)
    const far = Number(indivDisplay({ id: 'ind.far', label: '용적률', text: true, suffix: '%' } as IndivItem).replace(/[^\d.]/g, ''));
    if (far > 0) parts.set('ind.far', { w: mid('ind.far'), v: Math.max(0, Math.min(100, ((300 - far) / 100) * 100)) });
  }
  return parts;
};
/** 순위용 개별성 점수 — 모든 단지가 똑같이 가진 값(연식)만. 선정물건만 아는 주차 · 엘베 · 현관구조 · 경사 · 용적률은 참고로만 보여 준다
 *  (다른 단지는 연식뿐이라 잣대가 달라 순위가 공평하지 않았다, 2026-11-11 사용자) */
const cmpZoneScore = (r: { mine: boolean; buildYear: number }) => cmpZoneParts({ mine: false, buildYear: r.buildYear }).get('ind.age')?.v ?? null;
/** 단지 내 개별성 + / − — 비율은 크기, 방향은 고른 내용으로(2026-11-11 사용자). 1 가산 · 0 없음 · -1 감산 */
/** 단지 내(빌라는 호실) 개별성 — 시세분석에서 고른 거래 호실과 견준 것(나음 + · 같음 0 · 못함 −). 물건 문서 개별성 값 '<id>.cmp', 고르지 않으면 같음.
 *  예전엔 내 호실 하나만 보고 정한 규칙(저층 −, 남향 + 등)이라 비교한 집들이 어떤지 보지 않았다(2026-11-13 사용자). 수리는 금액이라 따로 */
const unitSign = (id: string): number => {
  if (id === 'ind.repair') return 0;
  if (id === 'ind.floorNum' && cmpFloorZero.value) return 0;   // 시세분석 '같은 층' · ±1층이면 층은 이미 담겨 있다
  return zoneCmpOf(id);
};
/** 단지 내 개별성 한 줄의 보정(%) 범위 — 방향 × 비율 크기 */
/** 비율을 어느 칸에서 읽나 — 뷰가 호수 · 강 · 공원뷰면 조망 비율(기본 20~25%) */
const rateIdOf = (id: string) => (id === 'ind.view' && indivValue('ind.view').includes(VIEW_LAKE) ? 'ind.viewLake' : id);
const unitAdj = (id: string): [number, number] => {
  const sg = unitSign(id); const [a, b] = rateOf(rateIdOf(id)).map(Math.abs) as [number, number];
  return sg > 0 ? [Math.min(a, b), Math.max(a, b)] : sg < 0 ? [-Math.max(a, b), -Math.min(a, b)] : [0, 0];
};
const UNIT_IDS = ['ind.floorNum', 'ind.direction', 'ind.type', 'ind.view', 'ind.repair', 'ind.dongPos'];   // 구조 · 일조량 뺐다(2026-11-11)
/** 호실 예상가 보정 칸 — 빌라는 구조(방 수) · 일조량도(빌라는 건물마다 달라 가격에 들어간다, 2026-11-12) */
const unitIdList = computed(() => (isApartment.value ? UNIT_IDS : ['ind.floorNum', 'ind.type', 'ind.rooms', 'ind.direction', 'ind.sunlight', 'ind.view', 'ind.repair']));
const unitAdjSum = computed<[number, number]>(() => unitIdList.value.reduce<[number, number]>((acc, id) => { const [a, b] = unitAdj(id); return [acc[0] + a, acc[1] + b]; }, [0, 0]));
const pctText = ([a, b]: [number, number]) => {
  const one = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(Math.round(n * 10) / 10)}%`;
  return a === b ? one(a) : `${one(a)} ~ ${one(b)}`;
};
/** 아파트 개별성 입력은 쓰는 표(단지 입지비교 · 호실 예상가) 안에서 바로 고른다 — 편집 단추 없이 고르면 곧바로 적는다(2026-11-11 시안).
 *  값은 개별성 분석과 같은 칸(indivValues)이라 개별성 분석 · PDF 에도 그대로 나온다. 개별성 분석은 접어 두고 비중 · 비율만 펼쳐 고친다 */
const cmpIndOpen = ref(false);
/** 단지 점수(cmpZoneScore)에 들어가는 구역 내 개별성 칸 */
const ZONE_IDS = ['ind.age', 'ind.parking', 'ind.elevator', 'ind.corridor', 'ind.slope', 'ind.far'];
const indivPicked = (item: IndivItem, opt: string) => (item.multi ? indivList(item.id).includes(opt) : indivValue(item.id) === opt);
const indivPick = (item: IndivItem, opt: string) => {
  if (item.multi) toggleIndivMulti(item.id, opt);
  else setIndivValue(item.id, indivValue(item.id) === opt ? '' : opt);
  persistSoon();
};
/** 비중 · 비율 칸 — 기본값은 흐리지 않은 회색 글(placeholder), 고친 값은 파랑. 비우면 기본값으로 돌아간다 */
/** 개별성 이름 옆 ⓘ — 비율이 어떤 수치 · 기준으로 붙는지(웹, 2026-11-15 사용자). 값은 위 기본 비율 · 층 규칙 · 수리 금액 그대로 읽는다 */
const indivTip = (item: IndivItem): TipRow[] => {
  const id = item.id; const pct = (v: string) => `${String(v).replace(/^-/, '')}%`;
  const how: TipRow = ['붙는 법', '나음 +비율 · 같음 0 · 못함 −비율, 칸마다 더해 예상 매매가에 곱한다'];
  const rate: TipRow = ['기본', pct(rateDefaultOf(id) || '5')];
  const free: TipRow = ['참고', '주관적으로 판단하는 부분이라 비율을 바꿔 써도 괜찮습니다'];
  const T: Record<string, TipRow[]> = {
    'ind.age': [['견줌', '경매빌라와 유사빌라의 준공 연월'], rate, ['제외', '시세분석에서 건축 연도 범위로 걸렀으면 0%(두 번 세지 않게)'], how, free],
    'ind.parking': [['견줌', '세대당 주차 대수(건축물대장 자동)'], rate, how, free],
    'ind.elevator': [['견줌', '승강기 있음 · 없음(건축물대장 자동)'], rate, ['제외', '시세분석에서 엘베로 걸렀으면 0%'], how, free],
    'ind.corridor': [['견줌', '계단식 · 복도식(건축물대장 공용부분 자동)'], ['의미', '복도식은 춥고 안전 문제로 싸다(강의)'], rate, how, free],
    'ind.slope': [['견줌', '언덕 · 경사 있음 · 없음(손품 · 임장)'], rate, how, free],
    'ind.mgmt': [['견줌', '외관 등급 좋음 · 양호 · 나쁨'], ['근거', '노후 · 크랙 · 누수 · 곰팡이 · 결로가 있으면 나쁜 쪽'], rate, how, free],
    'ind.inside': [['견줌', '공용부 등급 좋음 · 양호 · 나쁨'], ['근거', '청결 · 계단청소 · 보안이 있으면 좋은 쪽'], rate, how, free],
    'ind.floorNum': isApartment.value
      ? [['기준', '1층 10% · 2층 5% · 3층 · 꼭대기층 3%'], ['기본', '그 밖은 5%(층 · 동 · 타입 개별 편차, 강의)'], how, free]
      : [['엘베 없음', '4 · 5층 10% · 3층 5%'], ['엘베 있음', '5층 이상 10%'], ['그 밖', '5%(유사호실과 층이 다르면, 강의)'], how, free],
    'ind.view': [['견줌', '뻥뷰 · 단지뷰 · 벽뷰 · 호수·강·공원뷰'], rate, ['호수뷰', `${pct(rateDefaultOf('ind.viewLake') || '20~25')}(호수·강·공원뷰를 고르면)`], how, free],
    'ind.repair': [['기준', '20평대 부분수리 1,000만 · 올수리 2,000만 · 샤시 +1,000만(강의)'], ['붙는 법', '% 가 아니라 금액을 예상 매매가에 더한다'], ['참고', '집마다 수리 범위가 달라 금액을 바꿔 써도 괜찮습니다']],
  };
  const what: Record<string, string> = { 'ind.type': '타입 모양 · 베이', 'ind.rooms': '방 수 · 화장실 수', 'ind.direction': '향(동 · 서 · 남 · 북)', 'ind.sunlight': '일조량 좋음 · 보통 · 나쁨' };
  return T[id] ?? [['견줌', `${what[id] ?? item.label} — 유사호실과 비교`], rate, how, free];
};
/** 비율 · 수리 금액 칸 초기화 — 적은 값을 지워 기본값으로(웹, 줄마다 ↺, 2026-11-15 사용자) */
const resetIndivValue = (key: string) => { if (!indivValue(key)) return; setIndivValue(key, ''); persistSoon(); };
/** 표 위 점선 상자 '초기화' — 그 표의 비율(호실은 수리 금액까지)을 모두 기본값으로(2026-11-15 사용자) */
const zoneRateKeys = computed(() => ZONE_UNIT_ITEMS.value.map((it) => `${it.id}.rate`));
const unitRateKeys = computed(() => [...unitGroupsView.value.flatMap((g) => g.items.map((it) => `${it.id}.rate`)), 'ind.viewLake.rate', 'ind.repair.amt']);
const zoneResetOn = computed(() => zoneRateKeys.value.some((k) => !!indivValue(k)));
const unitResetOn = computed(() => unitRateKeys.value.some((k) => !!indivValue(k)));
const resetRates = (keys: string[]) => { let n = 0; keys.forEach((k) => { if (indivValue(k)) { setIndivValue(k, ''); n += 1; } }); if (n) persistSoon(); };
const indivRateInput = (id: string, v: string) => { setIndivValue(`${id}.rate`, v.replace(/[^\d.~\-]/g, '')); persistSoon(); };
/** 묶음 안에서 하나만 — 같은 묶음의 다른 것은 풀고 이것만(다시 누르면 해제). 다른 묶음 값은 그대로 */
const indivPickOne = (id: string, opt: string, group: string[]) => {
  const rest = indivList(id).filter((x) => !group.includes(x));
  setIndivValue(id, (indivList(id).includes(opt) ? rest : [...rest, opt]).join(', '));
  persistSoon();
};
const indivPickText = (id: string, v: string, ym = false) => { setIndivValue(id, ym ? v.replace(/[^\d-]/g, '').slice(0, 7) : v.replace(/[^\d.]/g, '')); persistSoon(); };
/** 자동 칸이 자료에 없어 비었나 — 물건을 열 때 한 번 정해 둔다(치는 동안 값이 생겨 입력칸이 글로 바뀌지 않게) */
const autoMissCache = new Map<string, boolean>();
const autoMissing = (id: string) => {
  const key = `${auction.value?.id ?? ''}|${id}`;
  if (!autoMissCache.has(key)) {
    const empty = id === 'ind.age' ? !/^\d{4}-\d{2}$/.test(indivValue('ind.age'))
      : id === 'ind.parking' ? indivParkingText.value === '-'
      : id === 'ind.floorNum' ? !sumVal('sum.floorCurrent')
      : id === 'ind.far' ? indivDisplay({ id, label: '용적률', text: true, suffix: '%' } as IndivItem) === '-'
      : !indivValue(id);
    autoMissCache.set(key, empty);
  }
  return autoMissCache.get(key)!;
};
/** 자동 칸(PDF · 건축물대장) 글 — 연식은 연월 · 연차, 주차는 세대당, 층은 '전체 중 해당' */
const indivAutoText = (item: IndivItem) => {
  if (item.id === 'ind.age') return indivValue('ind.age') ? [indivValue('ind.age'), indivAgeYears.value].filter(Boolean).join(' · ') : '-';
  if (item.id === 'ind.parking') return indivParkingText.value;
  if (item.id === 'ind.floorNum') return indivFloorText.value;
  return indivDisplay(item);
};
/** ratio — 역 노선 · 버스 · 학원가 학원 수 비율(complexCompare placeRatio, 2026-11-12 사용자 절대 기준) */
type CmpPlace = { cond: string; name: string; m: number; lat?: number; lng?: number; ic: string; color: string; src: string; ratio: number };
type CmpRow = CompareComplex & { /** 조건별 점수(100점, 입지조건 순서) */ pts?: Array<number | null>; /** 가장 가까운 상권 — 인프라 점수의 절반(1km 넘으면 0점). 자료 없는 지역은 null */ tz: (CmpTz & { ratio: number; pt: number }) | null; ranks: Array<number | null>; avg: number | null; sum: number; point: { lat: number; lng: number } | null; places: Array<CmpPlace | null>; supply: { lo: number; hi: number } | null; loc: number | null; zone: number | null; tot: number | null };
const cmpRows = computed<CmpRow[]>(() => {
  const conds = cmpConds.value;
  const rows = cmpList.value.map((c) => {
    const sr = cmpSnapRows.value.get(cmpKeyOf(c));   // 저장본 줄 — 있으면 시설 · 좌표 · 공급면적을 여기서
    const nb = sr || c.mine ? null : cmpNearby.value[cmpKeyOf(c)];
    const env = sr ? (sr.env ? true : null) : c.mine ? nearbyEnv.value : nb?.env ?? null;
    const places = conds.map((cond) => { if (sr && cond === '학원가' && sr.point) { const live = cmpSnapAcad.value[`${sr.point.lat.toFixed(6)},${sr.point.lng.toFixed(6)}`]; if (live) { const p = bestPlaceOf({ academyCluster: live } as NearbyEnvironment, cond, cmpDistScore); const ic = PLACE_ICON.academyCluster; return p ? { cond, name: p.name, m: p.distanceMeters, lat: p.lat, lng: p.lng, ic: ic?.ic ?? '📍', color: ic?.color ?? '#6b7280', src: 'academyCluster', ratio: p.ratio } : null; } } if (sr) { const q = sr.places[cond]; const qi = q ? PLACE_ICON[q.src as keyof typeof PLACE_ICON] : undefined; return q ? { cond, name: q.name, m: q.m, lat: q.lat, lng: q.lng, ic: qi?.ic ?? '📍', color: qi?.color ?? '#6b7280', src: q.src, ratio: placeRatio({ src: q.src, name: q.name, category: q.cat }) } : null; }
      // 가장 가까운 곳이 아니라 '거리 점수 × 비율'이 가장 높은 곳(역 노선 · 학원가 규모, 2026-11-12 사용자)
      const p = bestPlaceOf(env as NearbyEnvironment | null, cond, cmpDistScore); const ic = p ? PLACE_ICON[p.src] : undefined; return p ? { cond, name: p.name, m: p.distanceMeters, lat: p.lat, lng: p.lng, ic: ic?.ic ?? '📍', color: ic?.color ?? '#6b7280', src: String(p.src), ratio: p.ratio } : null; });
    // 내 물건도 다른 단지와 같은 자동 등수 — 웹 손품조사엔 등수 손입력이 없다(2026-11-12 사용자, 예전 손입력 값은 DB에서 지움)
    // 주변시설을 받았는데 1km 안에 없으면 3등(위 자동 등수와 같은 규칙)
    const ranks = conds.map((cond, i) => (c.mine && !sr ? (Number(autoRankOf(cond)) || null) : (places[i] ? rankFromMeters(places[i]!.m) : env && cond in LOCATION_SOURCES ? 3 : null)));
    const ready = env && ranks.length > 0 && ranks.every((r) => r !== null);
    const avg = ready ? ranks.reduce<number>((a, b) => a + (b ?? 0), 0) / ranks.length : null;
    const sum = places.reduce((a, p) => a + (p?.m ?? 9999), 0);
    const point = sr ? sr.point : c.mine ? cmpMePt.value : nb ? { lat: nb.lat, lng: nb.lng } : null;
    // 선정물건 — 이 호실 대장 공급면적, 없으면 다른 단지와 같게 같은 전용 호실의 공급면적(전용만 적지 않는다)
    const supply = sr ? sr.supply : c.mine ? (mySupplyM2.value ? { lo: mySupplyM2.value, hi: mySupplyM2.value } : cmpSupplyOf(complexAreas.value?.groups ?? [], c.area)) : cmpSupply.value[cmpKeyOf(c)] ?? null;
    // 입지점수 — 조건마다 거리 점수(1km 안에 없으면 0점)를 세대구성 비중으로. 주변시설을 아직 못 받았으면 null
    const lw = conds.map((cond) => cmpLocW(cond));
    const cut = (cond: string) => (c.mine && cond === '초등학교' && schoolCross.value ? SCHOOL_ROAD_CUT : 1);   // 선정물건이 큰길을 건너 초등학교에 가면 절반
    // 상권 — 인프라 칸 점수 = (병원 · 공원 · 상업지 · 시장 중 최고 + 상권) ÷ 2. 상권 점수 = 거리 점수 × 상가 수 비율, 1km 넘으면 0(2026-12-05 사용자 '상권도 점수화')
    const tz0 = point ? cmpTz.value[cmpTzKey(point)] : undefined;
    const tzRatio = tz0 ? tradeRatio(tradeCountOf(tz0.name)) : 1;
    const tz = tz0 ? { ...tz0, ratio: tzRatio, pt: tz0.m <= 1000 ? cmpDistScore(tz0.m) * tzRatio : 0 } : null;
    const condPt = (cond: string, i: number) => { const base = places[i] ? cmpDistScore(places[i]!.m) * places[i]!.ratio * cut(cond) : 0; return cond === '인프라' && tz ? (base + tz.pt) / 2 : base; };
    const loc = env && conds.length ? conds.reduce((a2, cond, i) => a2 + lw[i] * condPt(cond, i), 0) / lw.reduce((x, y) => x + y, 0) : null;
    const zone = cmpZoneScore(c);
    const tot = loc;   // 순위는 입지점수로만 — 개별성 · 종합점수는 뺐다(단지끼리 같은 잣대가 없어서, 2026-11-11 사용자)
    const pts = conds.map((cond, i) => (env ? Math.round(condPt(cond, i)) : null));   // 조건별 점수 — 웹 손품조사 입지 목록 칸(2026-12-14 사용자 '경쟁 우위가 보이게')
    return { ...c, tz, ranks, avg, sum, point, places, supply, loc, zone, tot, pts };
  });
  // 선정물건은 늘 첫 줄(2026-11-11). 나머지는 머리를 눌러 고른 칸으로(기본 등수평균 낮은 순 — 같으면 시설까지 거리 합이 짧은 순). 값이 없는 단지는 뒤로
  const val = (r: { avg: number | null; tot: number | null; saleAvg: number; jeonseAvg: number; buildYear: number }) => {
    const k = cmpSortK.value;
    const v = k === 'tot' ? r.tot : k === 'avg' ? r.avg : k === 'sale' ? r.saleAvg : k === 'jeonse' ? r.jeonseAvg : r.buildYear;
    return v && v > 0 ? v : null;
  };
  const dir = cmpSortDir.value === 'asc' ? 1 : -1;
  return rows.sort((a, b) => {
    if (a.mine !== b.mine) return Number(b.mine) - Number(a.mine);
    const va = val(a); const vb = val(b);
    if (va === null || vb === null) return (va === null ? 1 : 0) - (vb === null ? 1 : 0);
    return (va - vb) * dir || a.sum - b.sum;
  });
});
// 줄마다 가장 가까운 상권 — 좌표가 생기면 채운다(채워지면 위 점수가 다시 계산된다)
watch(() => cmpRows.value.map((r) => cmpTzKey(r.point)).join('|'), (sig) => { void cmpTzFill(sig.split('|')); }, { immediate: true });
/** 줄 · 점 고르기 — 같은 것을 다시 누르면 풀린다(풀리면 칸 줄 · 상세는 선정물건으로, 고른 표시는 없다, 2026-11-11) */
/** 선정물건 칩 — 그 줄이 우리 물건 평형(전용)일 때만. 같은 건물이라도 다른 평형 거래로 채운 줄은 선정물건이 아니다(2026-11-12 사용자) */
const cmpIsMyUnit = (r: { mine: boolean; area: number }) => r.mine && Math.abs((r.area || 0) - supMyArea.value) < 0.05;
const cmpToggle = (key: string) => { cmpPick.value = cmpPick.value === key ? '' : key; };
const cmpIsOn = (r: { mine: boolean; umdNm: string; jibun: string }) => !!cmpPick.value && cmpKeyOf(r) === cmpPick.value;
/** 종합 순위 — 선정물건 포함, 종합 점수 큰 순(정렬과 상관없이) */
const cmpRankOf = computed(() => {
  const m = new Map<string, number>();
  [...cmpRows.value].filter((r) => r.tot !== null).sort((a, b) => (b.tot ?? 0) - (a.tot ?? 0)).forEach((r, i) => m.set(cmpKeyOf(r), i + 1));
  return m;
});
const cmpScore = (v: number | null) => (v === null ? '-' : String(Math.round(v)));
const cmpPicked = computed(() => cmpRows.value.find((r) => cmpKeyOf(r) === cmpPick.value) ?? cmpRows.value.find((r) => r.mine) ?? null);
/** 고른 단지 실거래가 표 — 거래(매매 · 전세) 단추를 따라 그 거래만(매매는 직거래 포함, 2026-11-11) */
/** '3억 1,500' — 원 → 억 · 만 */
const cmpMoney = (won: number) => {
  if (!(won > 0)) return '-';
  const man = Math.round(won / 10000); const eok = Math.floor(man / 10000); const rest = man % 10000;
  return `${eok ? `${eok}억` : ''}${eok && rest ? ' ' : ''}${rest ? rest.toLocaleString('ko-KR') : ''}`;
};
// 다른 단지 좌표 · 주변시설 — 처음 여는 화면의 다른 조회가 끝나게 3초 쉬었다가. 받아 둔 단지는 이 브라우저 · DB 에서 바로 온다.
// 반경 범위면 ① 후보 좌표만 먼저(네 곳씩) → ② 반경 안 단지만 주변시설(두 곳씩). 같은 동이면 ②만
let cmpRun = 0;
const cmpAddr = (c: CompareComplex) => { const r = supRegion.value; return r ? `${r.sido} ${r.sigungu} ${c.umdNm} ${c.jibun}` : ''; };
const cmpPool = async <T,>(items: T[], n: number, run: number, fn: (x: T) => Promise<void>) => {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length && run === cmpRun) { const x = items[i]; i += 1; await fn(x).catch(() => undefined); } }));
};
watch(() => `${cmpSnapOn.value}|${cmpQueried.value}|${cmpElevR.value}|${cmpRange.value}|${cmpCandidates.value.filter((c) => !c.mine).map((c) => cmpKeyOf(c)).join(',')}|${cmpExtra.value.map((c) => cmpKeyOf(c)).join(',')}`, async () => {
  const run = ++cmpRun;
  if (cmpSnapOn.value && cmpQueried.value && cmpExtra.value.length && supRegion.value) {   // 저장본이어도 경매 물건은 좌표 · 주변시설을 받는다(저장본에 없음)
    const ex = cmpExtra.value.filter((c) => !(cmpKeyOf(c) in cmpNearby.value));
    await cmpPool(ex, 4, run, async (c) => { const nb = await complexNearbyOf(cmpAddr(c)).catch(() => null); if (run === cmpRun) { cmpNearby.value = { ...cmpNearby.value, [cmpKeyOf(c)]: nb }; if (nb) cmpPoints.value = { ...cmpPoints.value, [cmpKeyOf(c)]: { lat: nb.lat, lng: nb.lng } }; } });
    return;
  }
  if (cmpSnapOn.value || !cmpQueried.value) return;   // 저장본으로 그린다 · 조회하기 전엔 받지 않는다
  if (!cmpCandidates.value.some((c) => !c.mine)) return;
  // 처음 열 때 3초 쉬던 것은 뺐다 — 실거래 1년치를 받은 뒤에야 후보가 생겨 다른 조회와 겹치지 않는다(2026-11-12, 최대한 빨리)
  if (run !== cmpRun || !supRegion.value) return;
  if (cmpRange.value !== 'dong') {
    const need = cmpCandidates.value.filter((c) => !c.mine && !(cmpKeyOf(c) in cmpPoints.value) && !(cmpKeyOf(c) in cmpNearby.value));
    await cmpPool(need, 10, run, async (c) => { const p = await complexPointOf(cmpAddr(c)).catch(() => null); if (run === cmpRun) cmpPoints.value = { ...cmpPoints.value, [cmpKeyOf(c)]: p }; });
  }
  if (cmpElevR.value || !isApartment.value) {   // 빌라는 표에 엘베 칸이 있어 늘 받는다(2026-11-12 사용자)
    const ev = cmpListBase.value.filter((c) => !c.mine && !(cmpKeyOf(c) in cmpElevs.value));
    // 건축물대장 받기는 시장분석 건물랭킹과 같은 한 벌(services/buildingGroup) — 같은 저장소라 건물랭킹에서 본 건물은 바로 나온다
    // 받은 값은 모았다가 다 받은 뒤 한 번에 넣는다 — 한 건씩 넣으면 그때마다 표 · 지도를 다시 그려 깜빡였다(2026-12-04 사용자)
    const gotEl: Record<string, number | null> = {};
    await loadBuildingFacts(ev, cmpAddr, 6, () => run === cmpRun, (c, f) => { gotEl[cmpKeyOf(c)] = f ? f.elevator : null; cmpFacts.set(cmpKeyOf(c), f ? { year: f.year, households: f.households, elevator: f.elevator, parking: f.parking } : null); });
    if (run === cmpRun && Object.keys(gotEl).length) { cmpElevs.value = { ...cmpElevs.value, ...gotEl }; if (cmpPopKey && cmpPopKey in gotEl) cmpDrawPick(); }   // 목록이 받은 건축물대장을 지도 거래 상자도 같이 쓴다(다시 받지 않게, 2026-12-01 사용자)
  }
  const todo = cmpList.value.filter((c) => !c.mine && !(cmpKeyOf(c) in cmpNearby.value));
  await cmpPool(todo, 8, run, async (c) => { const nb = await complexNearbyOf(cmpAddr(c)).catch(() => null); if (run === cmpRun) cmpNearby.value = { ...cmpNearby.value, [cmpKeyOf(c)]: nb }; });
  // 공급면적 — 단지 문서에 있으면 바로, 없으면 건축물대장을 받아 단지 문서에 둔다(한 곳씩 — 큰 단지는 여러 쪽)
  const sup = isApartment.value ? cmpList.value.filter((c) => !c.mine && !(cmpKeyOf(c) in cmpSupply.value)) : [];   // 빌라는 공급면적을 쓰지 않는다
  await cmpPool(sup, 1, run, async (c) => {
    const ar = await getComplexAreas(cmpAddr(c)).catch(() => null);
    const v = cmpSupplyOf(ar?.groups ?? [], c.area);
    if (run === cmpRun) cmpSupply.value = { ...cmpSupply.value, [cmpKeyOf(c)]: v };
  });
});
watch(() => auction.value?.id, () => { myGeoPt.value = null; cmpFitted = ''; cmpElevs.value = {}; cmpNearby.value = {}; cmpPoints.value = {}; cmpSupply.value = {}; cmpPick.value = ''; cmpLastCandidates = []; cmpDongLast = []; });
// 지도 — 시세분석 지도와 같은 점(웹 pa-pin). 평소엔 점만, 고른 단지는 크게 + 이름표 · 도보 5분 / 10분 원 · 조건별 가장 가까운 시설
const cmpMapEl = ref<HTMLElement | null>(null);
let cmpMv: MapView | null = null; let cmpMvP: Promise<void> | null = null; let cmpFitted = '';
const cmpEsc = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
/** 범위 '읍면동' 경계 — 물건마다 한 번 */
const cmpDongShape = ref<Array<{ lat: number; lng: number }> | null>(null);
let cmpDongAsked = false;
watch(() => auction.value?.id, () => { cmpDongShape.value = null; cmpDongAsked = false; });
/** 단지 테두리(연속지적도 필지 경계) — 단지마다 한 번 받아 둔다(null 이면 받는 중이거나 없음, 2026-11-11 사용자) */
const cmpParcels = ref<Record<string, Array<{ lat: number; lng: number }> | null>>({});
// ===== 빌라 입지비교 지도 표시(services/tradeMarks 한 벌) =====
/** 말풍선을 연 건물(지도를 다시 그려도 다시 연다 · 지도를 누르면 닫는다) */
let cmpPopKey = '';
/** 건축물대장 주소 — 선정물건 주소의 동 앞부분(시도 · 시군구)에 그 건물 동 · 지번 */
const cmpAddrOf = (r: { umdNm: string; jibun: string }) => { const a = auction.value?.address ?? ''; const i = r.umdNm ? a.indexOf(r.umdNm) : -1; return `${i > 0 ? a.slice(0, i) : ''}${r.umdNm} ${r.jibun}`.trim(); };
/** 누른 건물 — 이름표(①등수 · 평단가 · 연식 · 평수, 꼬리 왼쪽 아래) + 오른쪽에 거래 상자. 맨 위에(시설 상자보다 위), 안 누르면 점만(2026-12-01 사용자) */
const cmpOpenPop = (mv: MapView, r: CmpRow): CardItem => {
  const key = cmpKeyOf(r);
  const kinds = cmpKind.value === '매매' ? ['매매', '직거래'] : ['전세'];
  const deals = r.deals.filter((d) => kinds.includes(d.kind)).map((d) => ({ ymd: d.contractDate, price: d.price, areaM2: d.areaM2 || r.area, floor: d.floor }));
  const card = bldCardHtml({ rank: cmpRankOf.value.get(key), name: r.name || r.jibun, unitMan: unitPerPy(cmpKind.value === '매매' ? r.saleAvg : r.jeonseAvg, r.area), priceWon: cmpKind.value === '매매' ? r.saleAvg : r.jeonseAvg, dealYear: cmpDealYear(r), year: r.buildYear, areaM2: r.area, on: true, mine: r.mine });
  let dir: SideDir = 'right';
  const html = (f: PopFacts) => bldComboHtml(card, bldPopHtml({ name: r.name || r.jibun, kind: `${cmpKind.value} · 전용 ${r.area}㎡`, deals, year: r.buildYear, facts: f }), dir);
  const got = cmpFacts.get(key);
  // 거래 상자는 다른 이름표를 덮지 않는 쪽으로(오른쪽 → 왼쪽 → 아래 → 위, 2026-12-01 사용자)
  const up = (x: CmpRow, p: { x: number; y: number } | null) => (p && x.mine ? { x: p.x, y: p.y - PIN_UP } : p);   // 선정물건 박스는 핀 위
  const meP = up(r, mv.toPoint(r.point!));
  const others = meP ? cmpViewRows.value.filter((x) => x.point && cmpKeyOf(x) !== key).map((x) => up(x, mv.toPoint(x.point!))).filter((x): x is { x: number; y: number } => !!x) : [];
  const el = cmpMapEl.value; dir = meP ? pickSide(meP, others, el ? { w: el.clientWidth, h: el.clientHeight } : undefined) : 'right';
  // 아직 못 받은 건물도 '불러오는 중' 없이 — 목록에 있는 연식 · 엘베를 먼저 보이고, 세대 · 주차는 받는 대로 채운다(2026-12-01 사용자)
  const first: PopFacts = got && got !== 'loading' ? got : { year: r.buildYear || undefined, elevator: cmpElevs.value[key] ?? undefined };
  if (got === undefined) {
    cmpFacts.set(key, 'loading');
    // 받으면 고른 건물 쪽만 다시(한 판이라 한 번에)
    void getBuildingFacts(cmpAddrOf(r)).then((f) => { const v: PopFacts = f ? { year: f.year, households: f.households, elevator: f.elevator, parking: f.parking } : null; cmpFacts.set(key, v); if (cmpPopKey === key) cmpDrawPick(); }).catch(() => { cmpFacts.set(key, null); if (cmpPopKey === key) cmpDrawPick(); });
  }
  return { key: `pop:${key}`, at: r.point!, html: html(first), z: 10, cls: r.mine ? 'tm-wrap tm-up' : undefined };
};
// ===== 지도는 나눠 그린다(2026-12-01 사용자 '지도 느림') — 바탕(원 · 경계 · 점 · 박스 한 판 · 동 카드) / 고른 건물(테두리 · 시설 선 · 거래 상자, tag 'pick') / 낙찰 점(tag 'auc').
// 건물을 눌러도 바탕은 그대로 두고 고른 건물 쪽만 다시 그린다. 박스는 한 판(mapView.cardLayer)에 — 하나씩 붙이면 하나마다 화면 모양 계산이 돌았다
const cmpDotH = new Map<string, { h: DotHandle; mine: boolean }>();
const cmpCardSpec = new Map<string, { r: CmpRow; click: () => void }>();
let cmpCardLayer: CardLayer | null = null; let cmpDongLayer: CardLayer | null = null; let cmpPickLayer: CardLayer | null = null; let cmpNearLayer: CardLayer | null = null;
const cmpClickOf = (key: string) => () => { cmpPopKey = key; if (cmpPick.value === key) cmpDrawPick(); else cmpPick.value = key; };
const cmpVillaMark = (mv: MapView, r: CmpRow) => {
  const key = cmpKeyOf(r); const on = cmpIsOn(r);
  const click = cmpClickOf(key);
  // 선정물건 — 빨간 핀(실거래분석과 같은 16px, 2026-12-02 사용자 '핀으로 통일' — 빨간 점은 낙찰 후 매도 점과 겹쳤다). 비교 건물은 파란 점
  if (r.mine) mv.pin(r.point!, { className: 'tm-me-wrap', html: ME_PIN_HTML, onClick: click, z: 950 });
  else if (cmpLevel.value < DONG_LEVEL) cmpDotH.set(key, { h: mv.dot(r.point!, { ...TRADE_DOT, z: on ? 900 : 20, onClick: click }), mine: false });   // 줌아웃(250m~)이면 점은 안 찍는다 — 동 · 시군구 카드만(선정물건 핀은 남김, 2026-12-05 사용자)
  // 이름표는 늘 보인다(③ 평단가 · 연식 · 평수) — 누르면 그 위에 거래 상자까지 한 덩어리로(2026-12-01 사용자)
  if (cmpLevel.value <= CMP_LV_CARD) cmpCardSpec.set(key, { r, click });
};
// 매매수요 지도 낙찰 점은 뺐다(2026-12-01 사용자 '녹색 낙찰 다 지워') — 받지도 않는다(MAP_AUC_ON)
const MAP_AUC_ON = false;
/** 낙찰 점(운영진 · 빌라, tag 'auc') — 위치를 받는 대로 이것만 다시 찍는다 */
const cmpDrawAuc = () => {
  const mv = cmpMv; if (!mv) return;
  mv.clearTag('auc');
  if (!MAP_AUC_ON || isApartment.value || !isOperator.value || cmpLevel.value > CMP_LV_MYDONG) return;
  const bld = new Set(cmpViewRows.value.filter((r) => r.point).map((r) => `${r.umdNm}|${r.jibun.replace(/\s+/g, '')}`));
  mv.tagged('auc', () => { cmpAucInRange.value.forEach(([k, v]) => { if (v) mv.dot({ lat: v.lat, lng: v.lng }, { ...TRADE_DOT, color: CMP_AUC_GREEN, dx: bld.has(k) ? 8 : 0, z: 25 }); }); });
};
/** 박스 '거래' 연도 — 고른 거래(매매 · 전세) 가운데 가장 최근 해 */
const cmpDealYear = (r: CmpRow) => lastDealYear(r.deals.filter((d) => (cmpKind.value === '매매' ? d.kind !== '전세' : d.kind === '전세')).map((d) => d.contractDate));
/** 박스 한 판 — 고른 건물 박스가 맨 위 */
const cmpSetCards = () => {
  const mv = cmpMv; if (!mv) return;
  if (!cmpCardLayer) { cmpCardLayer = mv.cardLayer(); cmpCardLayer.onClick((k) => cmpCardSpec.get(k)?.click()); }
  const list: CardItem[] = [...cmpCardSpec.entries()].map(([key, { r }]) => ({
    key, at: r.point!, z: cmpIsOn(r) ? 2 : r.mine ? 1 : 0, cls: r.mine ? 'tm-wrap tm-up' : undefined,   // 선정물건 박스는 핀 머리 위
    html: bldCardHtml({ rank: cmpRankOf.value.get(key), name: r.name || r.jibun, unitMan: unitPerPy(cmpKind.value === '매매' ? r.saleAvg : r.jeonseAvg, r.area), priceWon: cmpKind.value === '매매' ? r.saleAvg : r.jeonseAvg, dealYear: cmpDealYear(r), year: r.buildYear, areaM2: r.area, mine: r.mine }),
  }));
  cmpCardLayer.set(list);
};
/** 고른 건물이 바뀌면 — 점 앞뒤만 바꾸고 고른 건물 쪽(tag 'pick')만 다시 그린다 */
const cmpDrawPick = () => {
  const mv = cmpMv; if (!mv) return;
  if (isApartment.value) { cmpDraw(); return; }   // 아파트 말풍선은 고른 단지 꼴이 달라 통째로(예전 그대로)
  cmpDotH.forEach(({ h, mine }, k) => h.setZ(mine ? 950 : k === cmpPick.value ? 900 : 20));
  if (cmpCardSpec.size) cmpSetCards();
  mv.clearTag('pick');
  mv.tagged('pick', () => cmpDrawPickParts(mv));
};
// ===== 빌라 입지비교 — 줌 단계(랭킹지도와 같은 느낌, 2026-12-01 사용자): 가까이 점 + 이름표 → 조금 빼면 점만 → 더 빼면 내 동 평균 카드 → 더 빼면 시군구 모든 동 평균 카드 =====
const CMP_LV_CARD = 4; const CMP_LV_DOT = 5; const CMP_LV_MYDONG = 6;
const cmpLevel = ref(3);
const cmpDongs = shallowRef<SggDong[]>([]);
let cmpDongsFor = '';
/** 시군구 법정동 경계(동 카드 자리 = 경계 한가운데) — 한 번 받아 둔다 */
const cmpLoadDongs = () => {
  const rg = supRegion.value; if (!rg) return;
  const sd = REGION_GROUPS.find((g) => g.sido.startsWith(rg.sido.slice(0, 2)));
  const lawd = sd?.districts.find((d) => d.label === rg.sigungu || rg.sigungu.endsWith(d.label) || d.label.endsWith(rg.sigungu))?.lawdCode ?? '';
  if (!lawd || cmpDongsFor === lawd) return;
  cmpDongsFor = lawd;
  void dongsOfSgg(lawd).then((v) => { cmpDongs.value = v; cmpDraw(); }).catch(() => { /* 동 카드만 못 그린다 */ });
};
const ringCenter = (ring: Array<{ lat: number; lng: number }>) => { let la = 0; let ln = 0; ring.forEach((p) => { la += p.lat; ln += p.lng; }); return ring.length ? { lat: la / ring.length, lng: ln / ring.length } : null; };
/** 동마다 평균 평단가(전용 평) · 거래 수 — 시군구 1년 거래, 고른 거래(매매 · 전세) */
const cmpDongAvg = computed(() => {
  const kinds = cmpKind.value === '매매' ? ['매매', '직거래'] : ['전세'];
  const m = new Map<string, { won: number; py: number; n: number }>();
  supAllRows.value.forEach((r) => {
    if (!kinds.includes(r.kind) || !(r.price > 0) || !(r.areaM2 > 0)) return;
    const g = m.get(r.umdNm) ?? { won: 0, py: 0, n: 0 }; g.won += r.price; g.py += r.areaM2 / 3.305785; g.n += 1; m.set(r.umdNm, g);
  });
  const list = [...m.entries()].map(([dong, g]) => ({ dong, unitMan: Math.round(g.won / 1e4 / g.py), priceWon: g.n ? g.won / g.n : 0, n: g.n }));
  const rank = new Map([...list].sort((a, b) => b.unitMan - a.unitMan).map((x, i) => [x.dong, i + 1]));
  return new Map(list.map((x) => [x.dong, { ...x, rank: rank.get(x.dong) ?? 0 }]));
});
const cmpDrawDongCards = (mv: MapView, onlyMine: boolean | null) => {
  if (!cmpDongLayer) cmpDongLayer = mv.cardLayer();
  if (onlyMine === null) { cmpDongLayer.clear(); return; }
  cmpLoadDongs();
  const mine = supRegion.value?.dong ?? '';
  const list: CardItem[] = [];
  cmpDongs.value.forEach((d) => {
    if (onlyMine && d.name !== mine) return;
    const a = cmpDongAvg.value.get(d.name); const at = ringCenter(d.ring); if (!a || !at) return;
    list.push({ key: d.name, at, html: dongCardHtml({ rank: a.rank, name: d.name, unitMan: a.unitMan, priceWon: a.priceWon, n: a.n, mine: d.name === mine }), z: d.name === mine ? 1 : 0 });
  });
  cmpDongLayer.set(list);
};
/** 박스 숫자 단추(평단가 · 실거래가)를 바꾸면 다시 그린다 */
watch([tmVal, tmYear], () => { if (!isApartment.value) { cmpSetCards(); cmpDrawPick(); } });
/** 고른 건물 쪽 — 단지 테두리 · 가까운 시설 선 · 거래 상자(빌라). cmpDraw 와 cmpDrawPick 이 같이 쓴다 */
const cmpDrawPickParts = (mv: MapView) => {
  const rows = cmpViewRows.value.filter((r) => r.point); const pick = cmpPicked.value;
  const items: CardItem[] = []; const near: CardItem[] = [];
  // 단지 테두리 — 보고 있는 단지 하나만(처음엔 선정물건, 2026-11-11 사용자). 선정물건 주황 · 비교 단지 파랑. 처음 보는 단지는 받아 와서 다시 그린다
  rows.filter((r) => pick && cmpKeyOf(r) === cmpKeyOf(pick)).forEach((r) => {
    const key = cmpKeyOf(r); const sh = cmpParcels.value[key];
    if (sh) mv.polygon(sh, { color: r.mine ? '#f05a28' : '#2b4fd8', weight: 2.4, fillOpacity: 0.08 });
    else if (!(key in cmpParcels.value)) {
      cmpParcels.value = { ...cmpParcels.value, [key]: null };
      void parcelShapeOf(r.point!.lat, r.point!.lng).then((v) => { cmpParcels.value = { ...cmpParcels.value, [key]: v }; if (v && cmpPicked.value && cmpKeyOf(cmpPicked.value) === key) cmpDrawPick(); });
    }
  });
  if (pick?.point && cmpLevel.value < DONG_LEVEL) {   // 줌아웃(250m~)이면 입지 선 · 거리 상자는 걷는다(2026-12-04 사용자)
    // 도보 5분 · 10분 원은 뺐다 — 시설 직선 · 거리와 단지 테두리가 같은 걸 더 정확히 보여 준다(2026-11-11 사용자)
    // 조건별 가장 가까운 시설 — 색 상자에 거리만(이름 · 그림은 지도에 이미 있다, 2026-12-02 사용자), 단지와 선으로 잇는다
    pick.places.forEach((p, pi) => {
      if (!p?.lat || !p.lng) return;
      mv.line([pick.point!, { lat: p.lat, lng: p.lng }], { color: p.color, weight: 2, opacity: 0.7 });
      // 선 끝(시설 쪽)에 작은 원 — 선만 뚝 끊겨 보이던 끝을 마감한다(아파트 · 빌라 같은 지도, 2026-11-12 사용자)
      near.push({ key: `pd${pi}`, at: { lat: p.lat, lng: p.lng }, cls: 'cmp-dot', html: `<i class="kt-dot" style="--c:${p.color}"></i>`, size: [10, 10], z: 1, passive: true });
      near.push({ key: `pn${pi}`, at: { lat: p.lat, lng: p.lng }, cls: 'cmp-near', html: `<div class="kt-near" style="--c:${p.color}" title="${cmpEsc(p.name)}">${p.m.toLocaleString('ko-KR')}m</div>`, z: 2, passive: true });
    });
  }
  if (cmpPopKey && !isApartment.value && cmpLevel.value <= CMP_LV_CARD) { const pr = rows.find((x) => cmpKeyOf(x) === cmpPopKey); if (pr) items.push(cmpOpenPop(mv, pr)); else cmpPopKey = ''; }
  // 판 둘 — 시설 이름표는 건물 박스(30) 아래(20, 예전 z 19 · 20 그대로), 거래 상자는 맨 위(5000). 하나씩 붙이면 붙일 때마다 화면 모양 계산이 돌았다
  if (!cmpNearLayer) cmpNearLayer = mv.cardLayer(20);
  cmpNearLayer.set(near);
  if (!cmpPickLayer) { cmpPickLayer = mv.cardLayer(5000); cmpPickLayer.onClick(() => { /* 상자 안을 눌러도 닫히지 않게 */ }); }
  cmpPickLayer.set(items);
};
/** 줌아웃 지역 카드 · 동 경계 — 손품조사1 · 시세분석 지도와 같은 부품. 숫자는 매매수요 조회 기간 · 종류 · 매매만 */
const cmpRegZ = shallowRef<ReturnType<typeof createRegionZoomLayer> | null>(null);
const cmpRegLegend = computed(() => cmpRegZ.value?.legend.value ?? []);
const cmpRegSync = () => {
  const z = cmpRegZ.value; const r = supRegion.value; if (!z) return;
  z.sync(cmpLevel.value, regionCtxOf(r as (typeof r & { lawdCd5?: string }), isApartment.value ? 'apt' : 'villa', cmpScopeMonths.value));
};
watch([tmVal, cmpScopeMonths], () => { cmpRegZ.value?.dirty(); cmpRegSync(); });
const cmpDraw = () => {
  const mv = cmpMv; if (!mv) return;
  mv.clear(); cmpDotH.clear(); cmpCardSpec.clear();
  const rows = cmpViewRows.value.filter((r) => r.point);   // 받는 중엔 선정물건만 — 다 받으면 한 번에
  // 범위가 지도에서 어디까지인지 — 읍면동이면 법정동 경계, 1km 면 선정물건에서 1km 원(2026-11-11 사용자)
  const me = cmpMePt.value;
  if (me && cmpRange.value !== 'dong') mv.circle(me, cmpRange.value, { color: '#2b4fd8', weight: 1.6, dash: true, fillOpacity: 0 });
  // 읍면동 점선 경계는 범위와 상관없이 늘 — 반경 원과 같이 보면 동 경계를 넘는지 보인다(2026-11-11 사용자, 지도 공통)
  if (me) {
    if (cmpDongShape.value) mv.polygon(cmpDongShape.value, { color: '#475569', weight: 2, dash: true, fillOpacity: 0.02 });
    else if (!cmpDongAsked) { cmpDongAsked = true; void dongShapeOf(me.lat, me.lng).then((v) => { cmpDongShape.value = v; if (v) cmpDraw(); }); }
  }
  // 단지마다 말풍선 — 위 흰 칸에 단지 이름, 아래 색 띠에 평균 전세가 · 등수평균. 내 물건은 주황, 비교 단지는 파랑(2026-11-10 사용자 그림).
  // 고른 단지는 테두리를 굵게 · 맨 앞으로
  rows.forEach((r) => {
    // 빌라 — 실거래 점(파랑 · 흰 테두리) + 이름표(①등수 · 건물명 · 평단가 · 연식 · 평수), 선정물건은 빨간 핀, 누르면 거래 말풍선(2026-12-01 사용자, services/tradeMarks)
    if (!isApartment.value) { cmpVillaMark(mv, r); return; }   // 줌아웃에도 점은 남긴다(2026-12-02 시안 — 실거래분석과 같게)
    const on = cmpIsOn(r);
    const v = cmpKind.value === '매매' ? r.saleAvg : r.jeonseAvg;   // 말풍선 금액 — 고른 거래(매매 · 전세)
    const eok = v > 0 ? `${cmpKind.value} ${Number((v / 1e8).toFixed(1))}억` : `${cmpKind.value} -`;
    mv.pin(r.point!, {
      className: `cmp-bub${r.mine ? ' me' : ''}${on ? ' on' : ''}`,
      // 첫 줄 — 단지 이름 | 등수평균, 아래 띠 — 평균 전세가(2026-11-10)
      // 아래 띠 — 평균 전세가 | 연식(건축년도)
      // 이름이 길면 말줄임(…) — 마우스를 대면 전체 이름. 등수는 굵게(2026-11-11)
      html: `<div class="cb"><b><span class="nm" title="${cmpEsc(r.name || r.jibun)}">${cmpEsc(r.name || r.jibun)}</span><i></i><em>${cmpRankOf.value.get(cmpKeyOf(r)) ? `${cmpRankOf.value.get(cmpKeyOf(r))}위` : '-'}</em></b><span>${eok}${r.buildYear ? `<i></i>${r.buildYear}년` : ''}</span></div>`,
      onClick: () => { cmpToggle(cmpKeyOf(r)); },
      z: on ? 1000 : r.mine ? 500 : 10,
    });
  });
  // 조회 전(리스트 없음) — 선정물건 말풍선만 두고 반경(읍면동이면 1km)에 맞춘다
  if (me && !rows.some((r) => r.mine) && !isApartment.value) mv.pin(me, { className: 'tm-me-wrap', html: ME_PIN_HTML, z: 950, interactive: false });
  else if (me && !rows.some((r) => r.mine)) {
    const nm = cmpEsc(supName.value || '선정물건');
    mv.pin(me, { className: 'cmp-bub me', html: `<div class="cb"><b><span class="nm" title="${nm}">${nm}</span></b><span>선정물건</span></div>`, z: 500, interactive: false });
  }
  if (!isApartment.value) { cmpSetCards(); cmpDrawDongCards(mv, null); }   // 250m 부터는 공통 지역 카드(cmpRegSync)가 대신(2026-12-04 사용자 '손품조사도 같이')
  cmpRegSync();
  // 낙찰 물건 빨간 점(운영진 · 빌라, 시세분석 낙찰 점과 같은 색 · 크기) — 같은 지번에 비교 건물 점이 있으면 오른쪽으로 비켜 찍는다
  cmpDrawAuc();
  mv.tagged('pick', () => cmpDrawPickParts(mv));
  // 지도 맞추기는 범위를 바꿀 때만 — 필터(유사도 · 기간 …)로 말풍선이 바뀔 때마다 다시 맞춰 지도가 출렁였다(2026-11-12 사용자 '말풍선만 사라지면 되잖아')
  // 반경이면 그 원에, 읍면동이면 처음 그린 건물들에
  if (me && cmpRange.value !== 'dong') {
    const k = `r|${cmpRange.value}`;
    if (k !== cmpFitted) { cmpFitted = k; mv.fitRadius(me, cmpRange.value); }
  } else if (rows.length > 1 || (me && !rows.length)) {
    const k = 'dong';
    if (k !== cmpFitted) { cmpFitted = k; if (rows.length > 1) mv.fitPoints(rows.map((r) => r.point!), 40, 17, false); else if (me) mv.fitRadius(me, 1000); }
  }
};
// 지도를 만든 칸 — F5 뒤 저장본으로 바로 그리면 칸이 아직 자리를 못 잡았거나(크기 0) 화면이 다시 그려져 칸이 바뀌어,
// 지도가 빈 회색으로 남았다(2026-11-12 사용자 'F5 누르면 지도가 사라져'). 칸이 바뀌면 새로 만들고, 크기가 바뀌면 다시 잰다
let cmpMapHost: HTMLElement | null = null;
let cmpMapRO: ResizeObserver | null = null;
const cmpEnsureMap = async () => {
  await nextTick();
  const el = cmpMapEl.value;
  if (cmpMvP && el && el !== cmpMapHost) { await cmpMvP; cmpMv?.destroy(); cmpMv = null; cmpMvP = null; cmpFitted = ''; cmpMapRO?.disconnect(); }
  // 조회하기 전에도 지도는 먼저 — 선정물건 좌표만 알면 그린다(2026-11-12 사용자)
  if (!cmpMvP && el && (cmpRows.value.some((r) => r.point) || cmpMePt.value)) {
    cmpMapHost = el;
    cmpMvP = createMapView(el, { zoomControl: 'topright', kakaoTools: true, leaflet: { scrollWheelZoom: true, wheelPxPerZoomLevel: 120, zoomSnap: 0.25 } }).then((v) => { cmpMv = v; cmpRegZ.value = createRegionZoomLayer(v); cmpCardLayer = null; cmpDongLayer = null; cmpPickLayer = null; cmpNearLayer = null; if (v.native) cmpTools.value = markRaw(v.native); v.onClick(() => { if (cmpPopKey) { cmpPopKey = ''; cmpDrawPick(); } });
      const nat = v.native as { k?: { event: { addListener: (t: unknown, e: string, f: () => void) => void } }; map?: { getLevel: () => number } } | undefined;
      if (nat?.k && nat.map) { const mp = nat.map; cmpLevel.value = mp.getLevel(); nat.k.event.addListener(mp, 'zoom_changed', () => { const lv = mp.getLevel(); const band = (x: number) => (x <= CMP_LV_CARD ? 0 : x === CMP_LV_DOT ? 1 : x === CMP_LV_MYDONG ? 2 : 3); const was = band(cmpLevel.value); cmpLevel.value = lv; if (band(lv) !== was && !isApartment.value) cmpDraw(); else cmpRegSync(); }); }
    });
    if (typeof ResizeObserver !== 'undefined') {
      let w0 = 0; let h0 = 0;
      cmpMapRO = new ResizeObserver(([e]) => { const { width, height } = e.contentRect; if (width === w0 && height === h0) return; const wasZero = !w0 || !h0; w0 = width; h0 = height; if (width && height) { cmpMv?.relayout(); if (wasZero) { cmpFitted = ''; cmpDraw(); } } });
      cmpMapRO.observe(el);
    }
  }
  if (cmpMvP) { await cmpMvP; cmpDraw(); }
};
onBeforeUnmount(() => { cmpMapRO?.disconnect(); });
// 고른 건물은 빼고 — 빌라는 고른 건물이 바뀌면 그쪽만 다시 그린다(아래 watch). 아파트는 말풍선 꼴이 바뀌어 예전처럼 통째로
watch(() => `${cmpMePt.value ? 1 : 0}|${cmpRange.value}|${cmpKind.value}|${isApartment.value ? `${cmpPick.value}|${cmpPicked.value ? cmpKeyOf(cmpPicked.value) : ''}` : ''}|${cmpRows.value.map((r) => `${cmpKeyOf(r)}:${r.point ? 1 : 0}:${r.tot === null ? '' : Math.round(r.tot)}`).join(',')}`, () => { void cmpEnsureMap(); });
watch(() => (isApartment.value ? '' : `${cmpPick.value}|${cmpPicked.value ? cmpKeyOf(cmpPicked.value) : ''}|${cmpPicked.value?.places.map((p) => (p ? `${p.lat},${p.lng}` : '-')).join(';') ?? ''}`), () => { if (!isApartment.value) cmpDrawPick(); });
if (sonpumTab) watch(sonpumTab, (t) => { if (t === 'demand') void nextTick(() => { cmpMv?.relayout(); cmpFitted = ''; cmpDraw(); }); });
/** 지도 도구 막대(시세분석 지도와 같은 것 — 주변 · 로드뷰 · 거리재기 …) */
const cmpTools = shallowRef<{ k: unknown; map: unknown } | null>(null);
const cmpMePoint = computed(() => cmpRows.value.find((r) => r.mine)?.point ?? null);
/** 전체화면 — 시세분석 지도처럼. 고른 보기는 새로고침 · 다른 물건에서도 남긴다(닫아야 풀린다) */
const CMP_FS_KEY = 'son.cmp.fs';
const cmpFs = ref(webEmbed && !sonApp && (() => { try { return localStorage.getItem(CMP_FS_KEY) === '1'; } catch { return false; } })());
/** 전체화면 왼쪽 목록 접기 */
const cmpFsFold = ref(false);
const onCmpFsKey = (e: KeyboardEvent) => { if (e.key === 'Escape') cmpFs.value = false; };
watch(cmpFs, async (on) => {
  try { if (on) localStorage.setItem(CMP_FS_KEY, '1'); else localStorage.removeItem(CMP_FS_KEY); } catch { /* 이 창에서만 */ }
  document.documentElement.style.overflow = on ? 'hidden' : '';
  if (on) window.addEventListener('keydown', onCmpFsKey); else window.removeEventListener('keydown', onCmpFsKey);
  await nextTick();
  [0, 120, 400].forEach((ms) => window.setTimeout(() => { cmpMv?.relayout(); cmpFitted = ''; cmpDraw(); }, ms));
});
onBeforeUnmount(() => { window.removeEventListener('keydown', onCmpFsKey); if (cmpFs.value) document.documentElement.style.overflow = ''; });
/** 단지 입지비교 위 칸 줄 — 표에서 고른 단지(처음엔 선정물건)의 같은 평형 전세 실거래(최근 12개월)로 계산한다(2026-11-11).
 *  평균 전세가 · 중간값 · 최저 · 최고 · 평균 평당가 · 전용 / 연식 · 거래건수. 표에 없는 값도 고른 단지의 거래로 계산해 넣는다 */
/** 단지를 고르기 전(동 전체) — 리스트 단지들의 유사평형 고른 거래를 다 모아 평균 · 평당가 · 건수 · 단지 수만(중간값 · 최저 · 최고는 단지가 섞여 뜻이 없어 단지를 누를 때만, 2026-11-11 사용자) */
/** 동 전체 평균은 범위(1km) · 지도와 상관없이 늘 읍면동 단지로 — 반경으로 바꾸면 변수가 너무 커진다(2026-11-11 사용자) */
let cmpDongLast: CompareComplex[] = [];
const cmpDongList = computed<CompareComplex[]>(() => {
  if (cmpMonths.value === 24 && !cmpRows2y.value && cmpDongLast.length) return cmpDongLast;
  const out = cmpCandidatesNow('dong');
  if (out.length) cmpDongLast = out;
  return out;
});
/** 동 전체 최저 · 최고 — 예전 저장본엔 없어 받아 둔 실거래로 채운다 */
const cmpAll = computed(() => {
  const live = cmpAllLive.value;
  if (cmpSnapOn.value) { const s = cmpSnap.value!.all; return s ? { ...s, min: s.min ?? live?.min ?? 0, max: s.max ?? live?.max ?? 0 } : null; }
  return live;
});
const cmpAllLive = computed(() => {
  if (!cmpQueried.value) return null;
  const ds = cmpDongList.value.flatMap((r) => r.deals.filter((d) => (cmpKind.value === '전세' ? d.kind === '전세' : d.kind !== '전세' && d.kind !== '월세') && d.price > 0).map((d) => ({ p: d.price, py: d.areaM2 > 0 ? d.price / (d.areaM2 / 3.305785) : 0 })));
  if (!ds.length) return null;
  const pys = ds.filter((d) => d.py > 0);
  const ps = ds.map((d) => d.p);
  return { n: ds.length, avg: ds.reduce((a, d) => a + d.p, 0) / ds.length, perPy: pys.length ? pys.reduce((a, d) => a + d.py, 0) / pys.length : 0, complexes: cmpDongList.value.length, min: Math.min(...ps), max: Math.max(...ps) };
});
const cmpEst = computed(() => {
  const r = cmpPicked.value; if (!r) return null;
  const ps = r.deals.filter((d) => (cmpKind.value === '전세' ? d.kind === '전세' : d.kind !== '전세') && d.price > 0).map((d) => d.price).sort((a, b) => a - b);
  const py = r.area / 3.305785;
  const avg = ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 0;
  return { name: r.name || r.jibun, mine: r.mine, n: ps.length, avg, min: ps[0] ?? 0, max: ps[ps.length - 1] ?? 0, perPy: py > 0 ? avg / py : 0, py, year: r.buildYear };
});
/** 근거 거래 줄 — 고른 건물 · 단지의 칸 줄(평균 · 중간값 …)이 어느 거래로 계산됐나. 최근 거래 1건 + '외 n건' — 한 줄로 끝나게(2026-11-12 사용자) */
const cmpBasis = computed(() => {
  const r = cmpPicked.value; if (!cmpPick.value || !r) return null;
  const ds = r.deals.filter((d) => (cmpKind.value === '전세' ? d.kind === '전세' : d.kind !== '전세') && d.price > 0)
    .slice().sort((x, y) => String(y.contractDate).localeCompare(String(x.contractDate)));
  const fmtD = (v: string) => { const m = String(v).replace(/\D/g, '').match(/^(\d{4})(\d{2})(\d{2})/); return m ? `${m[1]}.${m[2]}.${m[3]}` : v; };
  const ar = (m: number) => `${Number((Math.floor(m * 100 + 1e-6) / 100).toFixed(2))}㎡`;
  // 그 건물 · 단지의 기간 안 같은 거래(매매 · 전세) 전부 — 유사평형(±㎡) 밖 거래가 몇 건 빠졌는지 알린다(2026-11-12 사용자)
  const sr = cmpSnapRows.value.get(cmpKeyOf(r));
  const src = cmpMonths.value === 24 ? (cmpRows2y.value ?? []) : supAllRows.value;
  const sq = (v: string) => String(v ?? '').replace(/\s+/g, '');
  const all = sr ? sr.basisAll : src.filter((d) => sq(d.jibun) === sq(r.jibun) && sq(d.umdNm) === sq(r.umdNm) && d.contractDate.replace(/\D/g, '') >= cmpFrom.value
    && (cmpKind.value === '전세' ? d.kind === '전세' : ['매매', '직거래'].includes(d.kind)) && d.price > 0).length;
  return { out: Math.max(0, all - ds.length), n: ds.length, shown: ds.slice(0, 1).map((d) => [fmtD(d.contractDate), d.floor ? `${String(d.floor).replace(/층$/, '')}층` : '', `전용 ${ar(d.areaM2)}${isApartment.value ? '' : ` / ${Number((d.areaM2 / 3.305785).toFixed(2))}평`}`, cmpMoney(d.price)]   /* 빌라는 전용 옆에 평(2026-11-12 사용자 규칙) */.filter(Boolean).join(' · ')), more: Math.max(0, ds.length - 1) };
});
/** 저장본 만들기 — 다 받았을 때(실거래 · 좌표 · 시설 · 공급면적) 지금 리스트를 통째로. 시설은 입지조건 전부(룸수를 바꿔도 다시 받지 않게) */
const cmpFetched = computed(() => {
  if (cmpSnapOn.value || !cmpQueried.value || !supLoaded.value || !supRegion.value || !nearbyEnv.value) return false;
  if (!supAllRows.value.length || (cmpMonths.value === 24 && !cmpRows2y.value?.length)) return false;   // 실거래를 못 받았으면 저장하지 않는다
  if (cmpMonths.value === 24 && !cmpRows2y.value) return false;
  if (cmpRange.value !== 'dong' && !cmpDongReady.value) return false;   // 동 중심을 다 받아야 후보가 다 나온다
  if (cmpRange.value !== 'dong' && cmpCandidates.value.some((c) => !c.mine && !(cmpKeyOf(c) in cmpPoints.value) && !(cmpKeyOf(c) in cmpNearby.value))) return false;
  if ((cmpElevR.value || !isApartment.value) && cmpListBase.value.some((c) => !c.mine && !(cmpKeyOf(c) in cmpElevs.value))) return false;
  const list = cmpList.value;
  if (list.some((c) => !c.mine && !(cmpKeyOf(c) in cmpNearby.value))) return false;
  if (isApartment.value && list.some((c) => !c.mine && !(cmpKeyOf(c) in cmpSupply.value))) return false;
  return true;
});
/** 다 받았고 비교 건물도 있다 — 저장할 수 있다 */
// 비교 건물이 없어도 선정물건 실거래를 받았으면 저장한다 — 거르기에 다른 단지가 다 빠진 것이라 선정물건 1등으로 앱에 보낸다(2026-11-15 사용자). 거래도 없으면 저장하지 않는다
const cmpLiveReady = computed(() => cmpFetched.value && cmpList.value.some((c) => !c.mine || c.deals.length > 0));
/** 조회 중 — 조회하기를 눌렀고 아직 다 받지 못했다(단추에 '조회 중…') */
const cmpLoading = computed(() => cmpQueried.value && !cmpSnapOn.value && !cmpFetched.value);
/** 받는 동안엔 리스트 · 지도 말풍선을 하나씩 붙이지 않고 선정물건만 — 다 받으면 한 번에 그린다(2026-11-12 사용자).
 *  받기가 30초 넘게 안 끝나면(시설을 못 받는 건물 등) 기다리지 않고 받은 데까지 보여 준다 */
const cmpGiveUp = ref(false);
let cmpGiveUpT = 0;
watch(cmpLoading, (on) => { window.clearTimeout(cmpGiveUpT); cmpGiveUp.value = false; if (on) cmpGiveUpT = window.setTimeout(() => { cmpGiveUp.value = true; }, 30000); }, { immediate: true });
const cmpHold = computed(() => cmpLoading.value && !cmpGiveUp.value);
/** 선정물건 말고 남은 단지(빌라)가 없을 때 안내 한 줄 — 어느 범위로 걸렀는지 · 어떻게 넓히나 */
const cmpNoOther = computed(() => {
  if (cmpHold.value || !cmpRows.value.length || cmpRows.value.some((r) => !r.mine)) return '';
  const [ylo, yhi] = cmpYear2.value; const [alo, ahi] = cmpArea2.value;
  const yr = ylo > 0 && yhi < 9999 ? `건축 ${ylo}~${yhi}년` : '';
  const ar = alo > 0 && ahi < 9999 ? `전용 ${Math.round(alo).toLocaleString('ko-KR')}~${Math.round(ahi).toLocaleString('ko-KR')}㎡` : '';
  const rng = [yr, ar].filter(Boolean).join(' · ');
  const how = !webEmbed ? '' : cmpModeR.value === 'sim' ? ' 다른 단지와 견주려면 기준을 직접범위로 바꿔 건축년도 · 면적을 넓히거나 유사도를 낮춰 보세요.' : ' 다른 단지와 견주려면 건축년도 · 면적 범위를 넓혀 보세요.';
  const me = (isApartment.value ? supName.value : '') || `선정 ${cmpN.value}`;
  // 견줄 곳이 없으면 이 지역에서 선정물건이 1등(순위 칸도 1, 2026-11-15 사용자)
  return `${rng ? `${rng} 범위에` : '이 조건에'} 비교할 ${cmpN.value}가 없어 ${me}가 이 지역 1등입니다.${how}`;
});
// 받는 동안엔 바로 전에 보여 준 리스트 · 말풍선을 그대로 둔다(지웠다 다시 그리지 않는다, 2026-11-12 사용자 '굳이 왜 지워야 되냐'). 처음이라 보여 준 게 없으면 선정물건만
let cmpShown: CmpRow[] = [];
watch(() => auction.value?.id, () => { cmpShown = []; });
const cmpViewRows = computed(() => {
  if (!cmpHold.value) { cmpShown = cmpRows.value; return cmpRows.value; }
  return cmpShown.length ? cmpShown : cmpRows.value.filter((r) => r.mine);
});
// 지도 거래 상자용 건축물대장(연식 · 세대 · 엘베 · 주차) — 지도에 그린 건물을 미리 한 번에(저장본으로 그릴 때도). 같은 공용 캐시라 대부분 바로 온다.
// 누를 때 받던 것을 없앴다(2026-12-01 사용자 '이미 있는 걸 왜 또 받아, 너무 느려')
let cmpFactsRun = 0;
/** 최근 1년(수급분석과 같은 12개월) 안 낙찰이 있는 건물('동|지번') — 운영진 · 빌라만(낙찰 자료가 마이, 2026-12-01 사용자 시안 A) */
const cmpAucLots = ref<Set<string>>(new Set());
const cmpAucDongs = new Set<string>();
/** 1년 안 낙찰 지번의 좌표 · 건수 — 지도에 빨간 점(운영진 · 빌라) */
/** 낙찰 점 색 — 초록(2026-12-01 사용자, 선정물건 빨강과 섞이지 않게) */
const CMP_AUC_GREEN = '#16a34a';
const cmpAucPts = ref<Record<string, { lat: number; lng: number; n: number } | null>>({});
/** 지금 범위(반경 · 읍면동) 안 낙찰 점만 — 비교 숫자와 같은 범위로 세고 찍는다 */
const cmpAucInRange = computed(() => {
  const r = cmpRange.value; const me = cmpMePt.value;
  const myDong = cmpCandidates.value.find((c) => c.mine)?.umdNm ?? '';
  return Object.entries(cmpAucPts.value).filter(([k, v]) => !!v && (r === 'dong' ? k.startsWith(`${myDong}|`) : !!me && metersBetween(me, v) <= r)) as [string, { lat: number; lng: number; n: number }][];
});
let cmpDrawT = 0;
const cmpDrawSoon = () => { window.clearTimeout(cmpDrawT); cmpDrawT = window.setTimeout(() => cmpDrawAuc(), 250); };
let cmpAucScope = 0;
watch(() => (MAP_AUC_ON && isOperator.value && webEmbed && !isApartment.value ? `${[...new Set(cmpViewRows.value.map((r) => r.umdNm).filter(Boolean))].join(',')}#${cmpScopeMonths.value}` : ''), async (key) => {
  const [ds] = key.split('#');
  const sido = supRegion.value?.sido ?? ''; if (!ds || !sido) return;
  // 조회 범위(1년 · 2년)가 바뀌면 낙찰 표시를 새로 — 받아 둔 동 · 점을 비운다
  if (cmpAucScope !== cmpScopeMonths.value) { cmpAucScope = cmpScopeMonths.value; cmpAucDongs.clear(); cmpAucLots.value = new Set(); cmpAucPts.value = {}; }
  // 기간 — 수급분석 거래량 · 경매비중과 같은 1년(조회일부터 12개월, tradeWindowOf)
  const w12 = tradeWindowOf(Date.now(), cmpScopeMonths.value); const d2 = w12.start;
  const from = `${d2.getFullYear()}${String(d2.getMonth() + 1).padStart(2, '0')}${String(d2.getDate()).padStart(2, '0')}`;
  for (const dong of ds.split(',')) {
    if (cmpAucDongs.has(dong)) continue; cmpAucDongs.add(dong);
    const list = await auctionsOfDong(sido, dong).catch(() => []);
    const next = new Set(cmpAucLots.value); list.filter((a) => a.lot && a.ymd >= from).forEach((a) => next.add(`${dong}|${a.lot}`));
    // 지도 점(시험 2026-12-01, 기점 restore-261201-before-auc-dots) — 지번마다 한 점, 좌표는 건물 좌표 캐시(complexPointOf)
    const lots = [...new Set(list.filter((a) => a.lot && a.ymd >= from).map((a) => a.lot))];
    void cmpPool(lots, 6, cmpRun, async (lot) => {
      const k = `${dong}|${lot}`; if (k in cmpAucPts.value) return;
      const pt = await complexPointOf(`${sido} ${supRegion.value?.sigungu ?? ''} ${dong} ${lot}`).catch(() => null);
      const n = list.filter((a) => a.lot === lot && a.ymd >= from).length;
      cmpAucPts.value = { ...cmpAucPts.value, [k]: pt ? { ...pt, n } : null }; cmpDrawSoon();
    });
    if (next.size !== cmpAucLots.value.size) { cmpAucLots.value = next; cmpDrawAuc(); }
  }
}, { immediate: true });
watch(() => (isApartment.value || !webEmbed ? '' : cmpViewRows.value.filter((r) => r.point).map((r) => cmpKeyOf(r)).join(',')), async () => {
  if (isApartment.value || !webEmbed || !supRegion.value) return;
  const run = ++cmpFactsRun;
  const need = cmpViewRows.value.filter((r) => r.point && !cmpFacts.has(cmpKeyOf(r)));
  if (!need.length) return;
  need.forEach((r) => cmpFacts.set(cmpKeyOf(r), 'loading'));
  await loadBuildingFacts(need, cmpAddr, 8, () => run === cmpFactsRun, (c, f) => {
    const k = cmpKeyOf(c);
    cmpFacts.set(k, f ? { year: f.year, households: f.households, elevator: f.elevator, parking: f.parking } : null);
    if (f && !(k in cmpElevs.value)) cmpElevs.value = { ...cmpElevs.value, [k]: f.elevator };
    if (cmpPopKey === k) cmpDrawPick();
  });
  if (run !== cmpFactsRun) need.forEach((r) => { if (cmpFacts.get(cmpKeyOf(r)) === 'loading') cmpFacts.delete(cmpKeyOf(r)); });
}, { immediate: true });
/** 리스트가 바뀔 때 보던 자리 지키기 — 필터 위치를 바뀌기 전에 재고(pre), 그린 뒤 밀렸으면(페이지가 짧아져 끌어올려진 것) 그만큼 아래를 받쳐 되돌린다 */
const cmpBarRef = ref<{ $el?: HTMLElement } | null>(null);
const cmpSpacerEl = ref<HTMLElement | null>(null);
const cmpSpacer = ref(0);
let cmpBarY0: number | null = null;
const cmpBarTop = () => { const el = cmpBarRef.value?.$el; return el && el.isConnected && el.getBoundingClientRect ? el.getBoundingClientRect().top : null; };
watch(() => cmpViewRows.value.map((r) => cmpKeyOf(r)).join(','), () => { cmpBarY0 = cmpBarTop(); }, { flush: 'pre' });
watch(() => cmpViewRows.value.map((r) => cmpKeyOf(r)).join(','), () => {
  const y0 = cmpBarY0; cmpBarY0 = null; if (y0 == null) return;
  // 브라우저가 화면을 옮기는 건 그린 다음 틀(frame)이라 그때 잰다 — 밀린 만큼 아래를 받치고 되돌린다
  requestAnimationFrame(async () => {
    const y1 = cmpBarTop(); if (y1 == null) return;
    const dy = Math.round(y1 - y0);
    if (Math.abs(dy) <= 1) return;
    if (dy > 0) { cmpSpacer.value += dy; await nextTick(); }
    window.scrollBy(0, dy);
  });
}, { flush: 'post' });
const onCmpScroll = () => { const el = cmpSpacerEl.value; if (cmpSpacer.value && el && el.getBoundingClientRect().top > window.innerHeight) cmpSpacer.value = 0; };   // 받침이 화면 밖이면 걷어도 화면이 안 움직인다
if (typeof window !== 'undefined') { window.addEventListener('scroll', onCmpScroll, { passive: true }); onBeforeUnmount(() => window.removeEventListener('scroll', onCmpScroll)); }
watch(() => auction.value?.id, () => { cmpSpacer.value = 0; });
/** 받는 진행 — 후보 건물 중 필요한 정보(좌표 · 반경 안이면 주변시설 · 빌라 엘베)를 다 받은 곳 수 */
const cmpProg = computed(() => {
  const inList = new Set(cmpListBase.value.map((c) => cmpKeyOf(c)));
  const cands = (cmpRange.value === 'dong' ? cmpListBase.value : cmpCandidates.value).filter((c) => !c.mine);
  const needElev = !!cmpElevR.value || !isApartment.value;
  const done = cands.filter((c) => {
    const k = cmpKeyOf(c);
    if (cmpRange.value !== 'dong' && !(k in cmpPoints.value) && !(k in cmpNearby.value)) return false;
    if (!inList.has(k)) return true;   // 반경 밖 — 좌표만 있으면 끝
    return k in cmpNearby.value && (!needElev || k in cmpElevs.value);
  }).length;
  return { done, total: cands.length };
});
watch(cmpHold, () => { void cmpEnsureMap(); });
/** 엘베 대수 — 선정물건은 개별성 엘베(O · X), 다른 건물은 저장본 → 건축물대장. 0 없음 · null 모름 */
const cmpElevNum = (c: { mine: boolean; umdNm: string; jibun: string }): number | null => {
  if (c.mine) { const v = indivValue('ind.elevator'); return v === 'O' ? 1 : v === 'X' ? 0 : null; }
  const sr = cmpSnapRows.value.get(cmpKeyOf(c));
  if (sr) return sr.elev ?? null;
  return cmpElevs.value[cmpKeyOf(c)] ?? null;
};
const cmpElevTx = (c: { mine: boolean; umdNm: string; jibun: string }) => { const n = cmpElevNum(c); return n == null ? '모름' : n > 0 ? '있음' : '없음'; };   // 대장에 없으면 '모름'(리스트엔 남긴다, 2026-11-12 사용자)
const cmpSnapBuild = (): DemandSnap => {
  const conds = Object.keys(LOCATION_SOURCES);
  const sq = (v: string) => String(v ?? '').replace(/\s+/g, '');
  const src = cmpMonths.value === 24 ? (cmpRows2y.value ?? []) : supAllRows.value;
  const rows: DemandSnapRow[] = cmpList.value.map((c) => {
    const key = cmpKeyOf(c);
    const env = c.mine ? nearbyEnv.value : cmpNearby.value[key]?.env ?? null;
    const row = cmpRows.value.find((r) => cmpKeyOf(r) === key);
    const places = Object.fromEntries(conds.map((cond) => { const q = env ? bestPlaceOf(env, cond, cmpDistScore) : null; return [cond, q ? { name: q.name, m: q.distanceMeters, lat: q.lat, lng: q.lng, src: String(q.src), cat: q.category ?? '' } : null]; })) as DemandSnapRow['places'];
    const basisAll = src.filter((d) => sq(d.jibun) === sq(c.jibun) && sq(d.umdNm) === sq(c.umdNm) && d.contractDate.replace(/\D/g, '') >= cmpFrom.value
      && (cmpKind.value === '전세' ? d.kind === '전세' : ['매매', '직거래'].includes(d.kind)) && d.price > 0).length;
    return {
      jibun: c.jibun, name: (c.mine ? supName.value : '') || c.name, umdNm: c.umdNm, area: c.area, jeonseAvg: c.jeonseAvg, saleAvg: c.saleAvg, mine: c.mine, buildYear: row?.buildYear ?? c.buildYear,
      deals: c.deals.map((d) => ({ kind: d.kind, price: d.price, contractDate: d.contractDate, areaM2: d.areaM2, floor: String(d.floor ?? '') })),
      point: row?.point ?? null, supply: row?.supply ?? null, env: !!env, places, basisAll, elev: cmpElevNum(c),
    };
  });
  return JSON.parse(JSON.stringify({ v: 1, at: new Date().toISOString(), filter: { range: cmpRange.value, months: cmpMonths.value, kind: cmpKind.value, area: cmpAreaR.value, year: cmpYearR.value, floor: cmpFloorR.value, elev: cmpElevR.value, mode: cmpModeR.value, sim: cmpSimR.value }, tol: cmpTol.value, rows, all: cmpAll.value })) as DemandSnap;
};
/** 저장하기 — 지금 보이는 리스트(조회한 결과)와 거르기를 물건 DB 에. 다 받았을 때만 누를 수 있다(2026-11-12 사용자) */
const cmpSaving = ref(false);
// 저장본은 물건마다 하나 — 이미 있으면 덮어쓴다고 먼저 알린다(2026-11-12 사용자)
const cmpSave = () => {
  const a = auction.value; if (!a || !cmpLiveReady.value || cmpSaving.value) return;
  const old = a.demandSnap?.v === 1 ? a.demandSnap : null;
  if (!old) { void cmpSaveNow(); return; }
  askConfirm({
    title: '기존 저장 데이터에 덮어씌우기 됩니다',
    desc: '지금 조회한 정보로 새로 저장됩니다. 덮어씌워진 데이터는 되돌릴 수 없습니다.',
    okLabel: '확인', skipKey: 'cmpSaveOverwrite', tone: 'calm', run: cmpSaveNow,
  });   // 오늘 하루 보지 않기(2026-11-12 사용자)
};
const cmpSaveNow = async () => {
  const a = auction.value; if (!a || !cmpLiveReady.value || cmpSaving.value) return;
  cmpSaving.value = true;
  try {
    const snap = cmpSnapBuild();
    a.demandSnap = snap; a.demandFilter = { ...snap.filter }; cmpForce.value = false;
    await store.saveAuction(a, { silent: true });
    flashToast('매매수요 리스트를 저장했습니다.', 'success');
  } catch { flashToast('저장하지 못했습니다. 잠시 뒤 다시 눌러 주세요.', 'error'); } finally { cmpSaving.value = false; }
};
/** 저장한 날 — 필터 '저장됨' 단추 밑에 '2026-11-12'(예전엔 검색기준 줄 끝, 2026-11-12 사용자) */
const cmpSnapDay = computed(() => (cmpSnapOn.value ? String(cmpSnap.value!.at).slice(0, 10) : ''));
/** 표 · 목록의 시설 이름 — 옆 칸이 이미 '학원가'라 '학원가 · 학원 12곳' 은 '학원 12곳' 으로만(2026-11-11) */
const cmpPlaceName = (name: string) => name.replace(/^학원가\s*·\s*/, '');
/** ② 호실 예상가 — 선정물건 단지(같은 평형)의 고른 거래 평균 × (1 + 보정 합) */
/** 점수 팝업(2026-11-11 시안) — 평가표 점수를 누르면 그 단지 계산 내역. 머리 줄을 잡고 옮겨 표와 나란히 본다. 옮긴 자리는 다음에 열어도 그대로 */
type CmpPopKind = 'loc' | 'zone' | 'tot';
const CMP_POP_TITLE: Record<CmpPopKind, string> = { loc: '입지 점수', zone: '구역 내 개별성 점수', tot: '종합 점수' };
const CMP_POP_W = 560;
const cmpPop = ref<{ kind: CmpPopKind; key: string } | null>(null);
const cmpPopPos = ref<{ x: number; y: number } | null>(null);
const cmpPopRow = computed(() => (cmpPop.value ? cmpRows.value.find((r) => cmpKeyOf(r) === cmpPop.value!.key) ?? null : null));
const cmpMineRow = computed(() => cmpRows.value.find((r) => r.mine) ?? null);
const cmpPopOpen = (kind: CmpPopKind, r: CmpRow | null, ev?: Event) => {
  if (!r) return;
  cmpPop.value = { kind, key: cmpKeyOf(r) };
  const el = ev?.currentTarget as HTMLElement | undefined;
  if (!cmpPopPos.value && el && !el.closest('.cmp-pop')) {   // 처음엔 누른 칸 옆에
    const b = el.getBoundingClientRect();
    cmpPopPos.value = { x: Math.min(window.innerWidth - CMP_POP_W - 16, Math.max(16, b.right + 12)), y: Math.max(16, Math.min(window.innerHeight - 620, b.top - 40)) };
  }
};
let cmpDrag: { dx: number; dy: number; h: number } | null = null;
const cmpPopDown = (e: PointerEvent) => {
  if ((e.target as HTMLElement).closest('button') || window.matchMedia('(max-width: 640px)').matches) return;
  const box = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect();
  cmpDrag = { dx: e.clientX - box.left, dy: e.clientY - box.top, h: box.height };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
};
const cmpPopMove = (e: PointerEvent) => {
  if (!cmpDrag) return;
  cmpPopPos.value = { x: Math.min(window.innerWidth - CMP_POP_W - 8, Math.max(8, e.clientX - cmpDrag.dx)), y: Math.min(window.innerHeight - cmpDrag.h - 8, Math.max(8, e.clientY - cmpDrag.dy)) };   // 창이 화면 아래로 잘리지 않게
};
const cmpPopUp = () => { cmpDrag = null; };
const cmpPopEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') cmpPop.value = null; };
if (typeof window !== 'undefined') { window.addEventListener('keydown', cmpPopEsc); onBeforeUnmount(() => window.removeEventListener('keydown', cmpPopEsc)); }
/** 입지 팝업 줄 — 조건 · 가장 가까운 곳 · 점수 · 비중(선정물건이 큰길을 건너면 초등학교 점수 절반) */
const cmpLocParts = (r: CmpRow) => cmpConds.value.map((cond, i) => {
  const pl = r.places[i];
  const cutBy = r.mine && cond === '초등학교' && schoolCross.value ? SCHOOL_ROAD_CUT : 1;
  return { cond, pl, score: pl ? cmpDistScore(pl.m) * pl.ratio * cutBy : 0, w: cmpLocW(cond), cut: cutBy < 1, ratio: pl?.ratio ?? 1, rlab: placeRatioLabel(pl?.src) };
});
/** 평가표 아래 '선정물건에서 직접 고를 것' — 아직 비어 있는 현장 · 수동 칸 */
const cmpTodo = computed(() => {
  const out: Array<{ label: string; kind: CmpPopKind }> = [];
  if (isApartment.value && cmpConds.value.includes('초등학교') && !indivValue('ind.schoolHug')) out.push({ label: '초품아(큰길 건넘)', kind: 'loc' });
  return out;
});
/** 매매수요 조사 단계 — 눌러서 그 상자로(이름은 각 상자 제목) */
const CMP_STEPS = [
  { no: '①', t: '실사용자', sel: '.o-persona' }, { no: '②', t: '단지입지비교', sel: '.o-est' },
  { no: '③', t: '읍면동수급', sel: '.o-demand' }, { no: '④', t: '단지수급', sel: '.o-sup' },   // 호실 예상가는 시세분석으로 옮겼다(2026-11-11)
];
const cmpGo = async (ev: Event, sel: string) => {
  const card = (ev.currentTarget as HTMLElement).closest('.adp-card');
  if (isCollapsed('demand')) { toggleSection('demand'); await nextTick(); }   // 접혀 있으면 펴고 간다
  card?.querySelector(sel)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};
/** 호실 예상가 표 줄 순서 — 자동(층) → 서류 · 도면(타입 · 구조) → 현장 확인. 묶음 이름 줄은 길기만 해서 뺐다(2026-11-11 사용자) */
const UNIT_GROUPS = [
  { title: '자동(서류)', ids: ['ind.floorNum'] },
  { title: '서류 · 도면으로', ids: ['ind.type'] },
  // 구조(방 · 화장실)는 같은 단지 같은 평형이면 다 같아 뺐다, 일조량은 향으로 따진다(강의) — '향/일조량' 한 칸(2026-11-11 사용자)
  { title: '현장 확인', ids: ['ind.direction', 'ind.dongPos', 'ind.view', 'ind.repair'] },   // 지하주차장 연결은 뺐다 — 요즘 단지는 다 연결돼 같은 단지 안 차이가 없다(2026-11-11 사용자)
];
const UNIT_GROUPS_VILLA = [
  { title: '자동(서류)', ids: ['ind.floorNum'] },
  { title: '서류 · 도면으로', ids: ['ind.type', 'ind.rooms'] },
  { title: '현장 확인', ids: ['ind.direction', 'ind.sunlight', 'ind.view', 'ind.repair'] },
];
const unitGroupsView = computed(() => (isApartment.value ? UNIT_GROUPS : UNIT_GROUPS_VILLA).map((g) => ({ title: g.title, items: g.ids.map((id) => indivGroups.value[1].items.find((it) => it.id === id)).filter((it): it is IndivItem => !!it) })).filter((g) => g.items.length));
/** 전용 평당가(원/평) — 고른 거래(매매 · 전세) 평균 ÷ 전용 평 */
const cmpPerPy = (r: { area: number; saleAvg: number; jeonseAvg: number }, kind = cmpKind.value) => {
  const p = kind === '매매' ? r.saleAvg : r.jeonseAvg; return p > 0 && r.area > 0 ? p / (r.area / 3.305785) : 0;
};
/** 전세가율(%) — 평균 전세가 ÷ 평균 매매가 */
const cmpJeonseRate = (r: { saleAvg: number; jeonseAvg: number }) => (r.saleAvg > 0 && r.jeonseAvg > 0 ? (r.jeonseAvg / r.saleAvg) * 100 : 0);
/** 호실 예상가 기준가 — 시세분석 표에서 고른 거래로 낸 예상가(손품조사 › 시세분석, 2026-11-11 사용자 시안).
 *  매매수요에서 따로 계산하던 기준가(단지 평균 · 전세가율 · 기준층 중간값)는 숫자가 갈려 없앴다 */
const sonPriceOutUp = inject<Ref<SonPriceOut | null> | null>('sonPriceOut', null);
/** 앱 — 위에서 건네주는 곳이 없으니 여기서 만들어 아래 시세분석(SonpumPricePage)이 채우게 한다(호실 예상가 기준가) */
const sonPriceOut = sonPriceOutUp ?? (appPrice ? ref<SonPriceOut | null>(null) : null);
if (!sonPriceOutUp && sonPriceOut) provide('sonPriceOut', sonPriceOut);
const unitKind = computed(() => sonPriceOut?.value?.kind ?? cmpKind.value);
const cmpFloorZero = computed(() => !!sonPriceOut?.value?.sameFloor);   // 시세분석 '같은 층' — 층은 이미 기준가에 담겨 있다
const cmpBase = computed(() => {
  const o = sonPriceOut?.value;
  if (!o || !(o.est > 0)) return { label: '시세분석 예상가', value: 0, note: '위 시세분석 표에 고른 거래가 없습니다', formula: '', med: 0, medFormula: '' };
  // 이름은 '시세분석 예상 매매가' 하나 — '기준가'는 화면에 뜻이 드러나지 않아 뺐다(2026-11-12 사용자)
  // 공식 한 줄 — '무지개마을 외 2건 평균 평당가 851만 × 전용 16.68평 = 1.42억'(고른 거래 목록 줄은 줄여 이 줄 앞에, 2026-11-12 사용자).
  // 전용 평은 소수 둘째 자리(맨 위 머리 16.7평은 반올림)
  const nm = (r: SonPriceOut['rows'][number]) => (r.same ? `${supName.value || r.name}${r.dong ? ` ${r.dong}동` : ''}` : r.name);
  const who = o.rows.length ? `${nm(o.rows[0])}${o.n > 1 ? ` 외 ${o.n - 1}건` : ''}` : `고른 ${o.n}건`;
  const per = o.kind === '월세' ? '평당 월세' : '평당가';
  // 앱 — '= 6.25억'은 바로 위 큰 숫자와 같아 빼고, 중간값은 '파크푸르지오 외 1건'으로 줄여 한 줄에(2026-11-15 사용자)
  const eq = (v: number) => (appPrice ? '' : ` = ${cmpEok(v)}`);
  const formula = o.avgPy && o.myPy ? `${who} ${o.n > 1 ? `평균 ${per}` : per} ${Math.round(o.avgPy / 1e4).toLocaleString('ko-KR')}만 × 전용 ${o.myPy.toFixed(2)}평${eq(o.est)}` : '';
  // 중간값 — 고른 거래가 2건 이상일 때 옆 칸에(평균을 한 건이 끌어내리는지 보이게, 2026-11-12 사용자)
  const med = o.n >= 2 && o.med ? o.med : 0;
  const medWho = o.medName ? `${o.medName} ${per}` : appPrice ? `${(o.medPair || '').split(' · ')[0]} 외 1건 평균 ${per}` : `가운데 2건(${o.medPair || ''}) 평균 ${per}`;
  const medFormula = med && o.medPy && o.myPy ? `${medWho} ${Math.round(o.medPy / 1e4).toLocaleString('ko-KR')}만 × 전용 ${o.myPy.toFixed(2)}평${eq(med)}` : '';
  return { label: `시세분석 예상 ${o.kind}가`, value: o.est, note: '', formula, med, medFormula };
});

// ===== 앱 손품조사 — 위 세 칸(입지순위 · 거래 회전율 · 예상 매도가) · 실거래분석 시세 · 경매결과(2026-12-13 사용자 시안 그대로) =====
// 값은 웹 손품조사와 같은 엔진 · 같은 저장 필터(물건 문서 marketPicks.price)로 계산한다. 앱엔 필터가 없다
/** 시세 엔진(아래 SonpumPricePage app) 값 묶음 — 엔진이 채운다 */
const appEng = appPrice ? ref<Record<string, any> | null>(null) : null;
if (appEng) provide('sonEngine', appEng);
// 입지비교 거르기 = 시세 저장 필터(웹 손품조사와 같은 짝 맞추기) — 반경 · 거래 · 유사도/직접범위 · 면적 · 건축 · 같은층 · 층 · 엘베, 기간은 3 · 6 · 12 · 24개월로
watch(() => { const e = appEng?.value; return e && auction.value ? `${auction.value.id}|${auction.value.demandSnap?.at ?? ''}|${JSON.stringify(e.sfDraft)}|${Number(e.viewMonths) || 0}` : ''; }, (k) => {
  const e = appEng?.value; if (!k || !e) return;
  const d = e.sfDraft as SearchFilter; const r = Number(d.range);
  cmpRange.value = (r < 0 ? 'dong' : ([100, 300, 500, 1000, 2000].includes(r) ? r : 500)) as CmpRange;
  cmpKind.value = d.kind === '전세' ? '전세' : '매매';
  cmpModeR.value = d.mode === 'range' ? 'range' : 'sim';
  cmpSimR.value = Number(d.sim) || 80;
  cmpAreaR.value = [d.area?.[0] ?? null, d.area?.[1] ?? null];
  cmpYearR.value = [d.year?.[0] ?? null, d.year?.[1] ?? null];
  cmpFloorR.value = d.floor === 'same' ? 'same' : null;
  cmpFloorLvR.value = d.floor === 'same' ? null : (Number(d.floorLv) || null);
  cmpElevR.value = d.elev === 'yes' || d.elev === 'no' ? d.elev : null;
  const vm = Number(e.viewMonths) || 12;
  const want = (vm >= 24 ? 24 : vm >= 12 ? 12 : vm >= 6 ? 6 : 3) as 3 | 6 | 12 | 24;
  if (cmpScopeMonths.value !== want || cmpMonths.value !== want) { cmpQMonths.value = want; cmpQueryRun(); }
}, { immediate: true });
// 경매 물건도 입지 순위에(운영자, 웹 손품조사와 같은 규칙) — 시세 엔진의 낙찰 건물 중 아직 안 판 것을 입지비교 후보에 더한다(2026-12-13 검증: 웹 7위 · 앱 4위로 갈렸다)
watch(() => {
  const e = appEng?.value; if (!e) return '';
  if (!isOperator.value || !e.aucOn) return '-';
  const after = e.aucAfter as Map<number, { k: string }> | undefined;
  const rows = ((e.aucRows ?? []) as Array<{ i: number; lot: string; name: string; area: number; year: number; ymd: string }>).filter((x) => x.lot && after?.get(x.i)?.k !== 'sell');
  const by = new Map<string, (typeof rows)[number]>(); rows.forEach((x) => { const w = by.get(x.lot); if (!w || x.ymd > w.ymd) by.set(x.lot, x); });
  return JSON.stringify([String(e.region?.dong ?? ''), [...by.values()].map((x) => [x.lot, x.name, x.area, x.year || 0])]);
}, (sig) => {
  if (!sig) return;
  if (sig === '-') { cmpExtra.value = []; return; }
  const [dong, list] = JSON.parse(sig) as [string, Array<[string, string, number, number]>];
  cmpExtra.value = list.map(([lot, name, area, year]) => ({ jibun: lot, name: name || lot, umdNm: dong, area, jeonseAvg: 0, saleAvg: 0, deals: [], mine: false, buildYear: year, auc: true }));
}, { immediate: true });
/** 내 빌라 입지순위 — 입지비교 종합 순위(웹 손품조사 ① 입지와 같은 셈). 계산 중이면 busy */
// ③ 거래량 — 웹 손품조사 수급과 같은 기간 · 같은 거래 줄(시군구 거래를 받아 이 동만, 계약해제 뺌)
let dmPerRun = 0;
watch(() => (appEng?.value && auction.value?.address ? `${auction.value.id}|${Math.min(24, Number(appEng.value.viewMonths) || 12)}|${appEng.value.kindF === '전세' ? 'jeonse' : 'sale'}|${priceKind.value}` : ''), async (k) => {
  const run = ++dmPerRun; if (!k) { dmPer.value = null; return; }
  const [, mo, dk] = k.split('|'); const months = Number(mo);
  const region = await resolveRegionFromAddress(auction.value!.address).catch(() => null);
  if (run !== dmPerRun || !region?.dong) return;
  const res = await fetchDongTradeDetails({ lawdCd5: region.lawdCd5, propertyType: priceKind.value, months, dealKind: dk as 'sale' | 'jeonse' }).catch(() => null);
  if (run !== dmPerRun || !res || res.error) return;
  const w = tradeWindowOf(Date.now(), months); const sq = (v: string) => String(v ?? '').replace(/\s+/g, '');
  const mine = res.rows.filter((x) => sq(x.umdNm) === sq(region.dong) && (!x.dealTime || (x.dealTime >= w.start.getTime() && x.dealTime <= w.end.getTime())));
  const ok = mine.filter((x) => x.kind !== '계약해제');
  dmPer.value = { months, total: ok.length, direct: ok.filter((x) => x.kind === '직거래').length, cancelled: mine.length - ok.length };
}, { immediate: true });
const appLocRank = computed(() => {
  const m = cmpRankOf.value; const r = m.get('mine') ?? 0;
  const busy = !supLoaded.value || cmpHold.value || cmpQBusy.value;
  return { rank: r, total: m.size, busy: busy && !r };
});
const appLocSub = computed(() => { const n = appLocRank.value.total; if (!n) return '입지비교'; const r = cmpRange.value; return `${r === 'dong' ? surveyAreaLabel.value : `반경 ${Number(r) >= 1000 ? `${Number(r) / 1000}km` : `${r}m`}`} ${n.toLocaleString('ko-KR')}곳`; });
const appLocText = computed(() => (appLocRank.value.rank ? `${appLocRank.value.rank} / ${appLocRank.value.total}등` : appLocRank.value.busy ? '계산 중' : '-'));
const appQt = (xs: number[], q: number) => { const a = xs.filter((v) => v > 0).sort((x, y) => x - y); if (!a.length) return 0; const i = (a.length - 1) * q; const lo = Math.floor(i); const hi = Math.ceil(i); return a[lo] + (a[hi] - a[lo]) * (i - lo); };
/** 시세 — 웹 손품조사 ③ 시세와 같은 셈: 고른 거래(제외 뺌) 평단가 중간값 × 내 전용평, 범위는 아래 1/4 ~ 위 1/4(4건 이상) */
const appPrice3 = computed(() => {
  const e = appEng?.value; if (!e) return null;
  const all = (e.shownRows ?? []) as Array<{ perPy: number }>; const rows = all.filter((r) => !e.isOff(r));
  const py = Number(e.myPy) || 0; const ps = rows.map((r) => r.perPy);
  const medPy = appQt(ps, 0.5);
  const mid = cmpBase.value.med > 0 ? cmpBase.value.med : medPy && py ? Math.round((medPy * py) / 1e4) * 1e4 : 0;
  const range = rows.length >= 4 && py ? [appQt(ps, 0.25) * py, appQt(ps, 0.75) * py] as [number, number] : null;
  const kind = String(e.kindF || '매매');
  return { n: rows.length, off: all.length - rows.length, py, medPy, mid, range, kind, loading: !!e.loading, label: kind === '매매' ? '예상 매도가' : `예상 ${kind}가` };
});
const appEok2 = (w: number) => `${(w / 1e8).toFixed(2)}억`;
/** 웹 손품조사 칸과 같은 꼴 — '1억 5,328만' */
const appWon = (w: number) => { const m = Math.round(w / 1e4); if (!m) return '-'; const e = Math.floor(m / 1e4); const r = m % 1e4; return e ? `${e}억${r ? ` ${r.toLocaleString('ko-KR')}만` : ''}` : `${r.toLocaleString('ko-KR')}만`; };
const appPriceText = computed(() => { const f = sonFinal.value; if (f?.value) return appWon(f.value);   // 빌라 — 웹과 같은 기준 묶음 · 보정 뒤 값(2026-12-13)
  const p = appPrice3.value; if (!p) return '-'; if (p.range) return `${appEok2(p.range[0]).replace('억', '')} ~ ${appEok2(p.range[1])}`; return p.mid ? appWon(p.mid) : p.loading ? '계산 중' : '-'; });
/** 위 세 칸 누르기 — 그 내용이 있는 탭 · 자리로 */
const appSumGo = async (k: 'loc' | 'turn' | 'price') => {
  sonSub.value = k === 'price' ? 'price' : 'demand';
  await nextTick();
  const sel = k === 'loc' ? '.o-rank-app' : k === 'turn' ? '.adp-dm-head' : '.app-price';
  document.querySelector(sel)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};
// ===== 실거래분석 › 경매결과(운영) — 웹 손품조사 시세 경매결과와 같은 목록(고른 범위 · 기간 · 조건의 낙찰, 최근 순) + 낙찰자 · 매도/보유 =====
type AppAuc = { i: number; cs: string; date: string; ymd: string; ap: number; low: number; pr: number; rate: number; fails: number; bids: number; area: number; floor: number; ho: string; lot: string; name: string };
const appWinners = ref<Record<string, string>>({});
const appAucList = computed(() => {
  const e = appEng?.value; if (!e || !isOperator.value || !e.aucOn) return [];
  const m = e.aucAfter as Map<number, { k: string; r: { price: number; contractDate: string; kind?: string; deal?: string } }>;
  const myLot = String(e.lot ?? '');
  return ((e.aucRows ?? []) as AppAuc[]).map((a) => ({ a, after: m?.get(a.i) ?? null })).sort((x, y) => y.a.ymd.localeCompare(x.a.ymd)).map(({ a, after }) => {
    const sold = after?.k === 'sell';
    // 개월 셈은 웹 손품조사 경매결과와 같다 — 매도는 낙찰 → 계약 반올림 · 수익률, 보유는 낙찰부터 지금까지 내림
    const t0 = new Date(`${a.ymd.slice(0, 4)}-${a.ymd.slice(4, 6)}-${a.ymd.slice(6, 8)}`).getTime();
    const cd = after ? after.r.contractDate.replace(/\D/g, '') : '';
    const months = sold && after ? `${Math.max(0, Math.round((new Date(`${cd.slice(0, 4)}-${cd.slice(4, 6)}-${cd.slice(6, 8)}`).getTime() - t0) / 2.63e9))}개월 · ${after.r.price >= a.pr ? '+' : '−'}${Math.abs((after.r.price / a.pr - 1) * 100).toFixed(1)}%`
      : `${Math.max(0, Math.floor((Date.now() - t0) / 2.63e9))}개월`;
    const deal = sold && after ? (after.r.kind === '직거래' || after.r.deal === '직거래' ? '직거래' : after.r.deal === '중개' ? '중개' : '') : '';
    const nm = [letterDongName(a.lot === myLot ? supName.value || a.name : a.name || a.lot), a.ho ? `${String(a.ho).replace(/호$/, '')}호` : a.floor ? `${a.floor}층` : ''].filter(Boolean).join(' ');
    return { i: a.i, cs: a.cs, nm, day: `${a.ymd.slice(2, 4)}.${a.ymd.slice(4, 6)}.${a.ymd.slice(6, 8)}`, pr: appWon(a.pr), rate: `${a.rate.toFixed(1)}%`,
      bids: `${a.bids}명`, cha: `${a.fails + 1}차`, sold, st: sold ? '매도' : after?.k === 'rent' ? '보유(전세)' : '보유', deal, months };
  });
});
// 낙찰자(1등) — 마이가 모은 사건 문서 그대로(웹 손품조사 경매결과와 같다). 운영 전용
watch(() => appAucList.value.map((x) => x.cs).filter(Boolean).join(','), async (j) => {
  const need = (j ? j.split(',') : []).filter((k) => !(k in appWinners.value)); if (!need.length) return;
  try {
    const { loadHitsByKeys } = await import('../services/agentRemote');
    const hs = await loadHitsByKeys(need);
    const m = { ...appWinners.value }; need.forEach((k) => { m[k] = m[k] ?? ''; });
    hs.forEach((h) => { if (h.winner) m[h.key] = h.winner; });
    appWinners.value = m;
  } catch { /* 못 받으면 비워 둔다 */ }
});
/** 예상가를 평균으로 낼지 중간값으로 낼지 — 두 칸 중 누른 것(물건 문서 개별성 값 'unit.base', 비우면 평균, 2026-11-12 사용자) */
const sonBaseDefault = inject<'avg' | 'med'>('sonBaseDefault', 'avg');   // 손품조사1 — 고른 적 없으면 중간값(12-03 사용자)
const unitBasePick = computed<'avg' | 'med'>(() => { const v = indivValue('unit.base'); return (v === 'med' || (!v && sonBaseDefault === 'med')) && cmpBase.value.med > 0 ? 'med' : 'avg'; });
const pickUnitBase = (v: 'avg' | 'med') => { if (unitBasePick.value === v) return; setIndivValue('unit.base', v === 'med' ? 'med' : sonBaseDefault === 'med' ? 'avg' : ''); persistSoon(); };
const cmpUnitBase = computed(() => (unitBasePick.value === 'med' ? cmpBase.value.med : cmpBase.value.value));
/** 시세분석 조건으로 이미 맞춘 개별성 — 엘베를 걸었으면 엘베, 건축 연도 범위를 걸었으면 연식은 보정 0(두 번 세지 않게, 2026-11-12 사용자) */
const zoneMatched = (id: string) => (id === 'ind.elevator' && !!sonPriceOut?.value?.elevFiltered) || (id === 'ind.age' && !!sonPriceOut?.value?.yearFiltered);
/** 빌라 개별성 — 경매빌라를 기준으로 다른 빌라와 견준 것(나음 + · 같음 0 · 못함 −). 물건 문서 개별성 값 '<id>.cmp', 고르지 않으면 같음(2026-11-13 사용자 '달랐을 때만 ±') */
const ZONE_CMP = [{ v: 'up', label: '나음', sg: 1 }, { v: 'eq', label: '같음', sg: 0 }, { v: 'down', label: '못함', sg: -1 }] as const;
/** 시세분석에서 고른 거래의 층 — 층 줄에 '비교 3 · 7 · 12층'(많으면 '3~15층 · 가운데 8층') */
const cmpFloorsText = computed(() => {
  const fs = (sonPriceOut?.value?.rows ?? []).map((r) => r.floorNo).filter((n) => n > 0).sort((a, b) => a - b);
  if (!fs.length) return '';
  if (fs.length <= 4) return `비교 ${fs.join(' · ')}층`;
  return `비교 ${fs[0]}~${fs[fs.length - 1]}층 · 가운데 ${fs[(fs.length - 1) >> 1]}층`;
});
const zoneCmpOf = (id: string) => (indivValue(`${id}.cmp`) === 'up' ? 1 : indivValue(`${id}.cmp`) === 'down' ? -1 : 0);
const pickZoneCmp = (id: string, v: string) => { setIndivValue(`${id}.cmp`, v === 'eq' ? '' : v); persistSoon(); };
/** 시세분석에서 고른 다른 단지 — K-apt 주차 · 승강기(아파트, 2026-11-15). '다른 단지와 비교'를 고를 때 옆에서 견주게 */
const kaptOthers = ref<Record<string, KaptFacts | null>>({});
const kaptOtherKeys = computed(() => {
  if (!isApartment.value || !kaptSgg.value) return [];
  const m = new Map<string, { umd: string; name: string; jibun: string }>();
  (sonPriceOut?.value?.rows ?? []).filter((r) => !r.same && r.umd).forEach((r) => m.set(`${r.umd}|${r.name}|${r.jibun ?? ''}`, { umd: r.umd!, name: r.name, jibun: r.jibun ?? '' }));
  return [...m.entries()];
});
watch(() => kaptOtherKeys.value.map(([k]) => k).join('/'), async () => {
  const sgg = kaptSgg.value;
  await Promise.all(kaptOtherKeys.value.map(async ([k, r]) => {
    if (k in kaptOthers.value) return;
    const f = await kaptFactsOf(sgg, r.umd, r.name, r.jibun);
    kaptOthers.value = { ...kaptOthers.value, [k]: f };
  }));
}, { immediate: true });
/** '다른 단지와 비교' 칸 아래 한 줄 — 주차는 세대당 대수, 엘베는 몇 곳에 있나. 모르는 단지는 뺀다 */
const kaptOtherNote = (id: string) => {
  const fs = kaptOtherKeys.value.map(([k]) => kaptOthers.value[k]).filter((f): f is KaptFacts => !!f);
  if (!fs.length) return '';
  if (id === 'ind.parking') {
    const ps = fs.map(kaptParkPerHome).filter((n) => n > 0).sort((a, b) => a - b);
    if (!ps.length) return '';
    const t = (n: number) => n.toFixed(1);
    return `다른 단지 세대당 ${ps.length > 1 && t(ps[0]) !== t(ps[ps.length - 1]) ? `${t(ps[0])}~${t(ps[ps.length - 1])}` : t(ps[0])}대`;
  }
  if (id === 'ind.elevator') {
    const on = fs.filter((f) => f.elevators > 0).length;
    return on === fs.length ? '다른 단지 승강기 모두 있음' : on === 0 ? '다른 단지 승강기 모두 없음' : `다른 단지 ${fs.length}곳 중 ${on}곳 승강기 있음`;
  }
  return '';
};
const zoneSignOf = (id: string) => (zoneMatched(id) ? 0 : zoneCmpOf(id));   // 아파트도 손품으로 다른 단지를 알 수 있어 같은 방식(2026-11-13 사용자)
const adjOf = (sg: number, id: string): [number, number] => {
  const [a, b] = rateOf(id).map(Math.abs) as [number, number];
  return sg > 0 ? [Math.min(a, b), Math.max(a, b)] : sg < 0 ? [-Math.max(a, b), -Math.min(a, b)] : [0, 0];
};
const zoneAdj = (id: string): [number, number] => adjOf(zoneSignOf(id), id);
/** 비교 단추 아래 % — 범위면 '+5~10%'처럼 짧게(좁은 칸에서 넘치지 않게) */
const cmpPct = (sg: number, id: string) => { const [a, b] = rateOf(id).map((n) => Math.round(Math.abs(n) * 10) / 10).sort((x, y) => x - y); const g = sg > 0 ? '+' : '−'; return a === b ? `${g}${a}%` : `${g}${a}~${b}%`; };
/** 구역 내(빌라는 '빌라 개별성') 칸 — 빌라는 건물외부 · 건물내부까지(빌라 개별성 표 그대로) */
const zoneIdList = computed(() => (isApartment.value ? ZONE_IDS : ['ind.age', 'ind.parking', 'ind.elevator', 'ind.corridor', 'ind.slope', 'ind.mgmt', 'ind.inside']));
const ZONE_UNIT_ITEMS = computed(() => indivGroups.value[0].items.filter((it) => zoneIdList.value.includes(it.id)));
/** 기준가가 내 단지 실거래 평균이면 구역 내 개별성은 그 값에 이미 담겨 있어 다시 붙이지 않는다(두 번 세지 않게) — 이웃 단지 값(전세가율로)일 때만 */
// 구역 내 개별성 보정은 붙이지 않는다 — 기준가 둘(단지 평균 · 이 단지 전세 ÷ 전세가율) 모두 이 단지 값이라 연식 · 주차 · 엘베 등이 이미 담겨 있다.
// 전세가율 기준가에서 +35~45%가 더 붙어 두 번 셌다(2026-11-11 사용자). 구역 내 개별성은 손품 체크리스트로만
// 구역 내 개별성 — 고른 거래가 모두 다른 단지일 때만(강의 '실거래 없을 때 시세조사 방법'). 이 단지 거래가 하나라도 있으면 이미 담겨 있다.
// 섞여 있으면 % 를 평균 전체에 붙여 이 단지 거래까지 부풀었다(+35~45%, 2026-11-11) — 섞임은 알리기만 한다
// 빌라는 섞여 있어도 연다 — % 를 다른 건물 거래 몫(zoneShare)에만 붙여 같은 건물 거래는 그대로 둔다(2026-11-13 사용자)
// 빌라는 늘 켠다 — 고른 + / − 를 예상 매매가 전체에 바로 붙인다. 같은 건물이라도 외벽이 낡은 것처럼 다른 빌라보다 못한 점은 빼야 한다(2026-11-15 사용자). 아파트는 그대로
const zoneApplied = computed(() => { if (!isApartment.value) return true; const rs = sonPriceOut?.value?.rows ?? []; return rs.some((r) => !r.same); });
/** 기준가 가운데 다른 건물 거래 몫(0~1) — 평균이면 고른 거래 평당가 합에서, 중간값이면 가운데 거래(짝수면 두 건)에서 다른 건물 평당가가 차지하는 비율 */
const zoneShare = computed(() => {
  if (!isApartment.value) return 1;   // 빌라 — 몫으로 나누지 않고 전체에
  const rs = (sonPriceOut?.value?.rows ?? []).filter((r) => (r.perPy ?? 0) > 0);
  if (!rs.length) return 1;
  const of = (xs: typeof rs) => { const t = xs.reduce((s, r) => s + (r.perPy ?? 0), 0); return t > 0 ? xs.filter((r) => !r.same).reduce((s, r) => s + (r.perPy ?? 0), 0) / t : 0; };
  if (unitBasePick.value !== 'med') return of(rs);
  const srt = [...rs].sort((a, b) => (a.perPy ?? 0) - (b.perPy ?? 0)); const k = srt.length;
  return of(k % 2 ? [srt[(k - 1) >> 1]] : [srt[k / 2 - 1], srt[k / 2]]);
});
const zoneAdjRaw = computed<[number, number]>(() => (zoneApplied.value ? zoneIdList.value.reduce<[number, number]>((acc, id) => { const [a, b] = zoneAdj(id); return [acc[0] + a, acc[1] + b]; }, [0, 0]) : [0, 0]));
const zoneAdjSum = computed<[number, number]>(() => [zoneAdjRaw.value[0] * zoneShare.value, zoneAdjRaw.value[1] * zoneShare.value]);
const totalAdj = computed<[number, number]>(() => [unitAdjSum.value[0] + zoneAdjSum.value[0], unitAdjSum.value[1] + zoneAdjSum.value[1]]);
/** 예상가 아래 한 줄 — '빌라 개별성 −10% × 다른 건물 몫 33% = −3.3%'(섞였을 때만) */
const zoneShareNote = computed(() => {
  const s = zoneShare.value; const r = zoneAdjRaw.value;
  if (!zoneApplied.value || s >= 0.999 || (r[0] === 0 && r[1] === 0)) return '';
  return `${isApartment.value ? '구역 내 개별성' : '빌라 개별성'} ${pctText(r)} × 다른 ${isApartment.value ? '단지' : '건물'} 몫 ${Math.round(s * 100)}% = ${pctText(zoneAdjSum.value)}`;
});
const cmpUnitRaw = computed<[number, number] | null>(() => {
  const b = cmpUnitBase.value; if (!(b > 0)) return null;
  const add = repairMan() * 1e4; const [lo, hi] = totalAdj.value;
  return [b * (1 + lo / 100) + add, b * (1 + hi / 100) + add];
});
// 실거래 최고 · 최저가로 자르지 않는다 — 개별성이 더 좋은 집은 지금까지 거래보다 비쌀 수 있다(2026-11-13 사용자).
// 11-11에 보정이 쌓여 12억이 넘던 것을 자르기로 막았는데, 보정이 '같음'에서 시작하는 지금은 고른 만큼만 붙는다
const cmpUnitClamp = computed(() => { const raw = cmpUnitRaw.value; return raw ? { lo: raw[0], hi: raw[1], cut: '' } : null; });
/** 보정 뒤 선정물건 예상 매매가를 물건에 남긴다(가운데 값, 원) — 낙찰가예측이 이 값을 매매가로 쓴다(2026-11-15 사용자 '보정이 안 들어간 건 시스템 문제'). 바뀔 때만 적는다 */
const cmpUnitEst = computed(() => {
  const v = cmpUnitClamp.value; if (!v) return '-';
  // 원 단위 그대로 — 아파트는 2026-11-15, 빌라도 2026-11-17 사용자
  const w = (n: number) => Math.round(n).toLocaleString('ko-KR'); return Math.round(v.lo) === Math.round(v.hi) ? `${w(v.lo)}원` : `${w(v.lo)} ~ ${w(v.hi)}원`;
});
/** 예상가 아래 계산식 한 줄 — '8.10억 × (1 − 5%) = 7.70억'(어디서 나온 숫자인지 바로 보이게, 2026-11-11 사용자) */
const cmpUnitFormula = computed(() => {
  const b = cmpUnitBase.value; if (!(b > 0)) return '';
  const p = pctText(totalAdj.value).replace(/^([+−])/, '$1 ').replace(/^0%/, '+ 0%');
  const raw = cmpUnitRaw.value; const rawTx = raw ? (Math.abs(raw[0] - raw[1]) < 5e5 ? cmpEok(raw[0]) : `${cmpEok(raw[0])}~${cmpEok(raw[1])}`) : '-';   // 자르기 전 값 — 잘렸으면 아래 줄에 따로
  return `${cmpEok(b)} × (1 ${p})${repairMan() > 0 ? ` + 수리 ${repairMan().toLocaleString('ko-KR')}만` : ''} = ${rawTx}`;
});
const unitAdjText = computed(() => (repairMan() > 0 ? `${pctText(totalAdj.value)} · 수리 ${repairText(repairMan())}` : pctText(totalAdj.value)));
const cmpEok = (w: number) => (w > 0 ? `${Math.round(w).toLocaleString('ko-KR')}원` : '-');   // 원까지 다(1.42억 아님, 2026-11-17 사용자)
const cmpPy = (w: number) => (w > 0 ? `${Math.round(w / 1e4).toLocaleString('ko-KR')}만/평` : '-');
const cmpFsGo = (r: CmpRow) => { cmpToggle(cmpKeyOf(r)); if (cmpPick.value && r.point) cmpMv?.focus(r.point, 16); };
onBeforeUnmount(() => { cmpMv?.destroy(); cmpMv = null; cmpMvP = null; });
const setRank = (cond: string, value: string) => {
  if (!auction.value) return;
  if (!auction.value.realUserRanks) auction.value.realUserRanks = {};
  auction.value.realUserRanks[rankKey(cond)] = value;
  persistSoon();
};

const pickRealUserBand = async (id: string) => {
  bandOpen.value = false;
  if (!auction.value) return;
  // 빈 값이면 '면적 선택'으로 되돌린다
  auction.value.realUserBandId = id;
  await store.saveAuction(auction.value);
};

const caseOpen = ref(false);
const pickRightsCase = async (id: string) => {
  caseOpen.value = false;
  await setRightsCase(id);
};

const setRightsCase = async (id: string) => {
  if (!auction.value) return;
  auction.value.rightsCaseId = id;
  await store.saveAuction(auction.value);
};

// 지난 회차는 결과값으로, 이번 회차는 in_progress, 남은 회차는 pending
// 배지 색만 결정한다 — 문구는 PDF '결과' 칸 표기를 그대로 쓴다
/** 법원 매각결과(services/courtNext) — 매각된 물건이면 매각가 줄을 더하고 그 뒤 예정 회차는 뺀다(2026-12-20) */
const courtSold = computed(() => { const e = store.courtEnd[auction.value?.id ?? '']; return e?.label === '매각' ? e : null; });
const bidRounds = computed(() => { const e = courtSold.value; return bidRoundsOf(auction.value).filter((r) => !e || r.date <= e.date); });

const roundTone = roundToneOf;
/** 수익분석 입찰정보 — 물건정보 기일내역의 날짜를 글자로(고친 적 없는 고정 날짜라 상자로 두지 않는다).
 *  감정가 줄은 신건(1차) 기일, 최저가 줄은 이번 회차 기일 — 입찰일이 곧 낙찰일이 되는 날이다 */
const firstRoundDate = computed(() => bidRounds.value[0]?.date ?? '');
const curRound = computed(() => bidRounds.value.find((r) => r.current));
const curRoundDate = computed(() => curRound.value?.date ?? '');
const curRoundStatus = computed(() => curRound.value?.status || '진행');
/** 감정가 줄 신건 날짜 밑 — 신건 뒤로 이번 회차 전까지 지난 회차의 차수 · 날짜 · 결과 · 최저가(2026-11-25 사용자). 이번 회차는 바로 아래 최저가 줄에 있다 */
const pastRounds = computed(() => {
  const rows = bidRounds.value;
  const cur = rows.findIndex((r) => r.current);
  return rows.slice(1, cur >= 0 ? cur : rows.length)
    .filter((r) => r.status !== '예정')
    .map((r) => ({ round: roundLabel(r.label.replace(/\s*최저가$/, '')), date: r.date, status: r.status, price: r.price }));
});


// PDF는 승계인(HUG)과 원 임차인을 각각 한 줄씩 적는다 — 실제 점유자 이름으로 합쳐 한 명으로 보여준다.
/** 이름 자리에 끼어든 낱말 — 예전에 읽어 둔 자료에는 '미배당' 같은 말이 이름으로 저장돼 있다.
 *  PDF 를 다시 읽으면 바로잡히지만, 그 전에도 틀린 이름을 사람 이름인 양 보여 주지 않는다. */
/* 이름 자리에 끼어드는 '뜻만 적힌 말' — 글자가 꼭 같을 때만 거르면
   '(양수인)' · '임차권양도인' 같은 꼴이 그대로 빠져나간다. 품고 있으면 거른다. */
const NOT_A_NAME_RE = new RegExp([
  '양수인', '양도인', '승계인', '전차인', '임차인', '임대인',
  '미배당', '매수인', '배당', '채권자', '소유자', '점유', '세대주', '신청인',
  '보증금', '순위', '해당사항', '내역', '비고', '전입', '확정', '없음', '있음', '미상',
].join('|'));
const isTenantName = (text: string) => {
  const bare = (text || '').replace(/[()[\]{}<>:：,.\s·/-]/g, '');
  return Boolean(bare) && !NOT_A_NAME_RE.test(bare);
};
/** 여럿 가운데 '사람·기관 이름인 것'을 고른다 — 뜻을 가리키는 말은 건너뛴다 */
const pickTenantName = (...candidates: Array<string | undefined>) =>
  candidates.map((c) => (c ?? '').trim()).find((c) => isTenantName(c)) ?? '';
/** 임차인 이름 — '(한국토지주택공사의 양수인)' 처럼 적혀 있으면 공사 이름을 집는다.
 *  예전에는 '임차인' 뒤 두세 글자를 그대로 집어 '양수인' 이 이름 자리로 올라왔다. */
const realTenantName = (row: { name: string; subName: string }) => pickTenantName(
  row.subName.match(/([가-힣]{2,12})\s*의\s*(?:승계인|양수인|양도인)/)?.[1],
  row.subName.match(/임차인\s*[:：]?\s*([가-힣]{2,12})/)?.[1],
  row.name,
);

type TenantCard = {
  name: string; agency: string; occupationPeriod: string;
  moveIn: string; fixed: string; distribution: string;
  deposit: string; opposition: string; analysis: string; other: string;
};

// Firestore는 undefined를 null로 저장한다. 예전에 저장된 임차인 행에는 null인 칸이 있을 수 있는데,
// 그대로 .match()/.includes()를 부르면 예외가 나서 임차인현황 카드가 통째로 안 그려진다.
const TENANT_TEXT_KEYS = [
  'name', 'subName', 'occupationPeriod', 'moveIn', 'fixed',
  'distribution', 'deposit', 'opposition', 'analysis', 'other',
] as const;
const normalizeTenantRow = (row: unknown) => {
  const source = (row ?? {}) as Record<string, unknown>;
  const out = {} as Record<(typeof TENANT_TEXT_KEYS)[number], string>;
  TENANT_TEXT_KEYS.forEach((key) => {
    const value = source[key];
    out[key] = typeof value === 'string' ? value : value == null ? '' : String(value);
  });
  return out;
};

/** PDF 에서 이름을 못 읽은 임차인 — AI 상세 권리 분석의 임차권 줄에서 권리자를 빌려 온다.
 *  보증금이 같거나 전입일이 같은 줄을 짝으로 본다 (한국토지주택공사처럼 보증기관이 양수한 경우가 많다). */
const tenantNameFromAi = (card: { deposit: string; moveIn: string }) => {
  const digits = (text: string) => (text || '').replace(/[^\d]/g, '');
  const dep = digits(card.deposit);
  const moveIn = dotYmd(card.moveIn || '');
  const hit = (rightsAi.value?.rows ?? []).find((r) => /임차권|전세권/.test(r.kind)
    && ((dep.length >= 6 && digits(r.amount).includes(dep)) || (moveIn && dotYmd(r.date) === moveIn)));
  const name = (hit?.holder ?? '').trim();
  return isTenantName(name) ? name : '';
};

const tenantCards = computed(() => {
  const merged = new Map<string, TenantCard>();
  (auction.value?.tenantInfoRows ?? []).map(normalizeTenantRow).forEach((row) => {
    const name = realTenantName(row);
    const agency = row.name === name ? '' : row.name;
    /* 이름을 못 읽은 줄끼리 한 칸으로 뭉치지 않게 — 이름이 없으면 줄 자리로 가른다 */
    const key = name || `#${merged.size}`;
    const prev = merged.get(key);
    if (!prev) {
      merged.set(key, { ...row, name, agency });
      return;
    }
    (['occupationPeriod', 'moveIn', 'fixed', 'distribution', 'deposit'] as const).forEach((key) => {
      if (!prev[key] && row[key]) prev[key] = row[key];
    });
    if (!prev.agency && agency) prev.agency = agency;
    // '없음'(대항력 없음)보다 '인수조건변경' 같은 실제 위험 표기를 우선한다
    if ((!prev.opposition || prev.opposition === '없음') && row.opposition && row.opposition !== '없음') {
      prev.opposition = row.opposition;
    }
    const mergeList = (a: string, b: string) =>
      [...new Set([...a.split(', '), ...b.split(', ')].filter(Boolean))].join(', ');
    prev.analysis = mergeList(prev.analysis, row.analysis);
    prev.other = mergeList(prev.other, row.other);
  });
  /* 이름 자리에 뜻만 적힌 낱말(양수인·미배당…)이 들어와 있으면 그대로 두지 않는다.
     PDF 에서 이름을 못 읽었어도 AI 상세 권리 분석은 그 줄의 권리자를 알고 있다 — 거기서 빌려 온다. */
  const clean = (text: string) => (isTenantName(text) ? (text || '').trim() : '');
  return [...merged.values()].map((card) => {
    const name = clean(card.name) || tenantNameFromAi(card);
    const agency = clean(card.agency);
    return { ...card, name, agency: agency === name ? '' : agency };
  });
});

// 붉은 배너 — PDF 상단 배지를 그대로 인용한다.
// saleClassification = "토지·건물 일괄매각 임차권등기/공시가 1~2억/HUG 임차권 인수조건변경"
// === 정보요약 카드 — 보기만(값은 PDF · 건축물대장에서 온 물건 자료라 편집을 뺐다, 2026-11-02) ===
const sumVal = (id: string) => auction.value?.basicSummary?.[id] ?? '';
/** 적는 즉시 들어가고, 손을 멈추면 그때 서버에 적는다 — 저장을 놓쳐 사라지는 일이 없게 */
const setSumVal = (id: string, value: string) => {
  if (!auction.value) return;
  if (!auction.value.basicSummary) auction.value.basicSummary = {};
  auction.value.basicSummary[id] = value;
  if (id === 'sum.areaUnits') auction.value.basicSummary['sum.areaUnitsAuto'] = '';   // 사람이 적었다 — 자동으로 덮지 않게
  persistSoon();
};

/** '66.11 / 20.00' — 단위는 항목 이름에 적고 값에는 숫자만 둔다 */
const areaText = summaryAreaText;
// 눈여겨볼 값(전용면적·호실·연차)은 파랗게 따로 뽑아 쓴다
const summaryApprovalDate = computed(() => sumVal('sum.approval') || '-');

// 관할법원 전화 — 다이얼러가 못 알아듣는 글자를 털어 내고 tel: 로 넘긴다
const courtTelDigits = computed(() => (sumVal('sum.courtPhone') || '').replace(/[^0-9+*#,;]/g, ''));
const canCallCourt = computed(() => courtTelDigits.value.replace(/\D/g, '').length >= 7);
const callCourt = () => {
  if (!canCallCourt.value) return;
  window.location.href = `tel:${courtTelDigits.value}`;
};
const summaryApprovalAge = computed(() => summaryApprovalAgeOf(sumVal('sum.approval')));
/** 용적률 '258.00%' — 정보요약 값(표제부)이 먼저, 없으면 단지정보 */
const summaryFarText = computed(() => {
  const n = sumVal('sum.far') || (auction.value?.aptComplexInfo?.floorRatio ?? '').replace(/[^\d.]/g, '');
  return n ? `${n}%` : '-';
});
const summaryExclusiveArea = computed(() => areaText(sumVal('sum.exclusiveArea')));
/** '주거용 전부 / 2021.05.25. ~ 2023.05.24.' — 옛 자료(슬래시 없음)도 같은 모양으로 맞춘다 */
const tenantUsagePeriod = (raw: string) => {
  const text = (raw ?? '').trim();
  if (!text) return '-';
  if (text.includes('/')) return text;
  const m = text.match(/^(.*?)\s*(\d{4}\.\d{1,2}\.\d{1,2}\.?.*)$/);
  return m && m[1].trim() ? `${m[1].trim()} / ${m[2].trim()}` : text;
};
/** 전입·확정·배당을 한 줄로 — 없는 값은 빼고 쉼표로 잇는다 */
/** 웹 — 전입·확정·배당을 늘 세 줄로. 없는 값은 '-' */
const tenantDatesLines = (t: { moveIn?: string; fixed?: string; distribution?: string }) =>
  [`전입 ${t.moveIn || '-'}`, `확정 ${t.fixed || '-'}`, `배당 ${t.distribution || '-'}`].join('\n');
const tenantDatesText = (t: { moveIn?: string; fixed?: string; distribution?: string }, sep = ', ') =>
  [
    t.moveIn ? `전입 ${t.moveIn}` : '',
    t.fixed ? `확정 ${t.fixed}` : '',
    t.distribution ? `배당 ${t.distribution}` : '',
  ].filter(Boolean).join(sep) || '-';

// 동이 없는 빌라가 많다 — 그럴 때는 '-동'을 적지 않고 호수만 남긴다
const summaryDongText = computed(() => (sumVal('sum.dong') ? `${sumVal('sum.dong')}동` : ''));
const summaryHoText = computed(() => (sumVal('sum.ho') ? `${sumVal('sum.ho')}호` : '-호'));
// 앞이 해당 물건의 층, 뒤가 그 동의 전체 층수
const summaryFloorPair = computed(() => summaryFloorPairOf(sumVal('sum.floorCurrent'), sumVal('sum.floorTotal')));
/** 정보요약 엘베(빌라) — 건축물대장 승강기 수(여러 줄이면 합), 없으면 개별성 엘베 O · X. 웹 정보요약과 같은 규칙 */
const summaryElevText = computed(() => {
  const ns = String(auction.value?.buildingHeader?.elevator ?? '').match(/\d+/g);
  if (ns) { const n = ns.reduce((a, b) => a + Number(b), 0); return n > 0 ? `있음 ${n}대` : '없음'; }
  const ox = indivValue('ind.elevator');
  return ox === 'O' ? '있음' : ox === 'X' ? '없음' : '-';
});
/** 입찰가산정의 늘 드는 비용 — 손대지 않은 물건에만 기본값을 넣어 준다.
 *  (셋 다 0 이면 아직 적지 않은 것으로 본다. 0 으로 고쳐 둔 물건은 건드리지 않는다
 *   — 그런 물건은 보통 한 칸이라도 값이 들어가 있다) */
const BID_COST_SEED = { repairCost: 10_000_000, evictionCost: 1_000_000, advertisingCost: 9_000_000 };
const seedBidCost = (a: AuctionDetail) => {
  const c = a.bidCost;
  if (!c) return false;
  const untouched = !(c.repairCost ?? 0) && !(c.evictionCost ?? 0) && !(c.advertisingCost ?? 0);
  if (!untouched) return false;
  c.repairCost = BID_COST_SEED.repairCost;
  c.evictionCost = BID_COST_SEED.evictionCost;
  c.advertisingCost = BID_COST_SEED.advertisingCost;
  return true;
};

// PDF에서 읽을 수 있는 값은 빈 칸일 때만 채운다
watch(
  () => auction.value?.id,
  () => {
    const a = auction.value;
    if (!a) return;
    // 늘 드는 비용(수리·명도·광고)을 아직 안 적었으면 기본값으로 채워 둔다
    if (seedBidCost(a)) void store.saveAuction(a, { silent: true });
    if (!a.basicSummary) a.basicSummary = {};
    const v = a.basicSummary;
    // 정보요약 빈 칸 채우기 규칙은 services/detailSummary 에 있다 (웹과 같이 쓴다)
    Object.entries(summarySeedOf(a)).forEach(([id, value]) => { if (!v[id] && value) v[id] = value; });
  },
  { immediate: true },
);
// 표제부 빈 칸(사용승인 · 세대수 · 층수 · 엘베 · 주차)은 건축물대장으로 — 검색으로 넣은 물건은 PDF 가 없어 비었다(2026-12-14, 웹과 같은 모듈)
watch(bldTitle, (t) => {
  const a = auction.value;
  if (!a || !t) return;
  if (!a.basicSummary) a.basicSummary = {};
  const v = a.basicSummary;
  Object.entries(summarySeedOf(withTitleHeader(a, t))).forEach(([id, value]) => { if (!v[id] && value) v[id] = value; });
});

// 앞의 매각구분은 상단 요약줄에 이미 있으므로 떼고 배지 부분만 쓴다.
const pdfBadgeNote = computed(() => {
  const raw = auction.value?.saleClassification ?? '';
  return raw.replace(/^\s*토지\s*[·.]?\s*건물\s*일괄매각\s*/, '').trim();
});

// 배지가 없는(옛 파서로 임포트한) 물건용 폴백 — 임차인표 칸을 조합해 만든다
const TENANT_RISK_KEYWORDS = ['미배당 보증금 매수인 인수', '순위배당 있음', '배당금 없음'];
const tenantFlags = computed(() => {
  const rows = tenantCards.value;
  if (rows.length === 0) return [] as string[];
  const isHug =
    rows.some((row) => (row.agency ?? '').includes('주택도시보증공사')) ||
    (auction.value?.creditorName ?? '').includes('주택도시보증공사');
  const hasRegistry = rows.some((row) => (row.other ?? '').includes('임차권등기자'));
  const opposition = rows.map((row) => row.opposition).find((value) => value && value !== '없음') ?? '';

  const flags: string[] = [];
  if (opposition) flags.push(isHug && hasRegistry ? `HUG 임차권 ${opposition}` : opposition);
  if (hasRegistry) flags.push('임차권등기');
  TENANT_RISK_KEYWORDS.forEach((keyword) => {
    if (rows.some((row) => (row.analysis ?? '').includes(keyword))) flags.push(keyword);
  });
  return flags;
});

const tenantWarnText = computed(() => {
  const badge = pdfBadgeNote.value;
  // 배지가 '공시가 1~2억'처럼 가격 구간뿐이면 경고가 아니므로 붉은 배너에 올리지 않는다
  const hasRisk = badge
    .split('/')
    .map((token) => token.trim())
    .some((token) => token && !/^공시가/.test(token));
  return hasRisk ? badge : tenantFlags.value.join(' / ');
});

// 원본 PDF(구글 드라이브) 열기 — 드라이브 뷰어로 바로 띄운다.
// downloadUrl은 Content-Disposition이 attachment라 열면 내려받기가 되므로 /view를 쓴다.
const pdfViewUrl = computed(() => {
  const meta = auction.value?.importMeta;
  if (meta?.pdfFileId) return `https://drive.google.com/file/d/${meta.pdfFileId}/view`;
  return meta?.pdfFolderUrl || '';
});
const pdfViewLabel = computed(() =>
  auction.value?.importMeta?.pdfFileId ? 'PDF' : '드라이브 폴더',
);
const openSourcePdf = async () => {
  const url = pdfViewUrl.value;
  if (!url) return;
  if (Capacitor.isNativePlatform()) {
    await Browser.open({ url });
    return;
  }
  window.open(url, '_blank', 'noopener');
};

// ===== 시세 기준 묶음(빌라, 2026-12-13 사용자 시안 '시세 · 보정 · 결론 흐름') =====
// 같은 지번(같은 건물) 실거래가 있으면 그 거래들의 평단가로, 없으면 유사빌라 묶음의 평단가로 — 둘 중 하나가 기준(평단가 중간값 × 내 전용평).
// 필터는 두 묶음에 같이 먹는다(시세 엔진의 목록 그대로). 기준은 자동(같은 지번 1건이라도 있으면 같은 지번), 사람이 바꾸면 물건에 남긴다(son.basis).
// 같은 지번이 기준이면 보정은 거래마다 '그 호실 ↔ 내 호실'(%, son.sameAdj.<거래>), 유사빌라가 기준이면 지금 보정(빌라 · 호실 개별성) 그대로
const sonEngRef = appEng ?? inject<Ref<Record<string, any> | null> | null>('sonEngine', null);
type SonGRow = { perPy: number; price: number; areaM2: number; floorNo: number; contractDate: string; jibun: string; name: string; same?: boolean; group?: string };
const sonMed = (xs: number[]) => { const a = xs.filter((v) => v > 0).sort((x, y) => x - y); if (!a.length) return 0; const h = (a.length - 1) / 2; return (a[Math.floor(h)] + a[Math.ceil(h)]) / 2; };
const sonGroups = computed(() => {
  const e = sonEngRef?.value; if (!e || isApartment.value) return null;
  const lot = String(e.lot ?? '');
  const all = ((e.shownRows ?? []) as SonGRow[]).filter((r) => r.perPy > 0);
  const isSame = (r: SonGRow) => !!r.same || (!!lot && r.jibun === lot);
  const live = all.filter((r) => !e.isOff(r));
  return { lot, myPy: Number(e.myPy) || 0, sameAll: all.filter(isSame), simAll: all.filter((r) => !isSame(r)), same: live.filter(isSame), sim: live.filter((r) => !isSame(r)), keyOf: (r: SonGRow) => String(e.rowKey(r)) };
});
const sonBasisPick = computed(() => String(mktVal('son.basis') || ''));
const sonBasis = computed<'same' | 'sim'>(() => { const g = sonGroups.value; const has = !!g?.same.length; const p = sonBasisPick.value; if (p === 'sim') return 'sim'; return has ? 'same' : 'sim'; });
/** 기준 바꾸기 — 자동과 같은 쪽을 고르면 저장값을 지워 다시 자동으로 */
const setSonBasis = (v: 'same' | 'sim') => { const auto = sonGroups.value?.same.length ? 'same' : 'sim'; setMktVal('son.basis', v === auto ? '' : v); persistSoon(); };
/** 같은 지번 거래 보정 % · 다른 점(층 · 복층 · 욕실 · 향) */
const sameAdjPct = (key: string) => { const n = Number(String(mktVal(`son.sameAdj.${key}`) ?? '').replace(/[^\d.-]/g, '')); return Number.isFinite(n) ? n : 0; };
const setSameAdj = (key: string, v: string) => { const t = String(v ?? '').replace(/[−–]/g, '-').replace(/[^\d.-]/g, ''); setMktVal(`son.sameAdj.${key}`, t && t !== '-' ? String(Number(t)) : ''); persistSoon(); };
const sameWhy = (key: string) => String(mktVal(`son.sameWhy.${key}`) ?? '').split(',').filter(Boolean);
const toggleSameWhy = (key: string, w: string) => { const s = new Set(sameWhy(key)); if (s.has(w)) s.delete(w); else s.add(w); setMktVal(`son.sameWhy.${key}`, [...s].join(',')); persistSoon(); };
/** 결과 — raw(보정 전) · value(보정 뒤) · unit(보정 뒤 평단가). 같은 지번: 거래마다 % 를 곱한 평단가 중간값, 유사빌라: 중간값에 지금 보정(개별성 % · 수리) */
const sonFinal = computed(() => {
  const g = sonGroups.value; if (!g || !(g.myPy > 0)) return null;
  const won10k = (w: number) => Math.round(w / 1e4) * 1e4;
  const sameRawPy = sonMed(g.same.map((r) => r.perPy)); const simRawPy = sonMed(g.sim.map((r) => r.perPy));
  if (sonBasis.value === 'same') {
    const adjPy = sonMed(g.same.map((r) => r.perPy * (1 + sameAdjPct(g.keyOf(r)) / 100)));
    return { basis: 'same' as const, n: g.same.length, rawPy: sameRawPy, raw: won10k(sameRawPy * g.myPy), unit: adjPy, value: won10k(adjPy * g.myPy), otherPy: simRawPy, other: won10k(simRawPy * g.myPy), otherN: g.sim.length };
  }
  const raw = won10k(simRawPy * g.myPy); const add = repairMan() * 1e4; const [lo, hi] = totalAdj.value;
  const value = raw > 0 ? won10k((raw * (1 + lo / 100) + add + raw * (1 + hi / 100) + add) / 2) : 0;
  return { basis: 'sim' as const, n: g.sim.length, rawPy: simRawPy, raw, unit: value > 0 ? value / g.myPy : 0, value, otherPy: sameRawPy, other: won10k(sameRawPy * g.myPy), otherN: g.same.length };
});

// 앱 실거래가 표 선정물건 줄도 같은 값(아래 SonpumPricePage 가 받는다)
if (appPrice) provide('sonFinalEst', computed(() => sonFinal.value?.value ?? 0));
watch(() => [cmpUnitClamp.value, sonFinal.value?.value] as const, ([v, fv]) => {
  if (!auction.value || (!v && !fv)) return;
  const mid = String(Math.round(fv && fv > 0 ? fv : (v!.lo + v!.hi) / 2));   // 빌라 손품조사 — 시세 기준 묶음 · 보정 뒤 값(2026-12-13)
  if (indivValue('unit.est') === mid) return;
  setIndivValue('unit.est', mid); persistSoon();
});

const goBack = () => router.back();
// ===== 손품조사1 — 보정 · 호가 · 결론 값을 결론 칸에(값만 읽는다, 'sonDetailEngine' 을 받은 화면에서만, 2026-12-03) =====
/** 손품조사1 결론 — 경매지번 실거래가 툴팁에 원래 거래(날짜 · 금액 · 면적 · 층)를 보이려고(2026-12-06 사용자) */
const sonCaseSaleRow = computed(() => ({ ...(auction.value?.marketPicks ?? {}), ...(sonPriceOut?.value?.picks ?? {}) } as Partial<MarketPicks>).caseSale ?? null);
const detailSink = inject<Ref<Record<string, unknown> | null> | null>('sonDetailEngine', null);
if (detailSink) detailSink.value = reactive({ sonCaseSaleRow, cmpUnitBase, totalAdj, cmpUnitClamp, sonConcMean, LOW_GROUPS, isOperator, repairMan, mktVal, lowKeyG, lowRowCountG, concVal,
  cmpQMonths, cmpScopeMonths, cmpMonths, cmpQueryRun, cmpQBusy, cmpRange, cmpKind, cmpModeR, cmpSimR, cmpAreaR, cmpYearR, cmpFloorR, cmpFloorLvR, cmpElevR, cmpRows, cmpRankOf, cmpKeyOf, cmpExtra, cmpConds, cmpLocW, cmpDistScore, selectedRoomType, ROOM_TYPES, whoTextOf, pickRoomType,
  ZONE_UNIT_ITEMS, unitGroupsView, INDIV_AUTO, autoMissing, indivAutoText, ZONE_GRADED, ZONE_GRADE, indivPicked, indivPick, indivPickOne, unitPickGroups, optText,
  rateTyped, indivRateNum, indivRateInput, resetIndivValue, zoneMatched, zoneCmpOf, pickZoneCmp, ZONE_CMP, rateIdOf, repairText, repairDefaultMan, indivValue, indivPickText,
  resetRates, zoneRateKeys, unitRateKeys, cmpBase, unitBasePick, pickUnitBase, cmpEok, unitAdjText, cmpUnitEst, cmpUnitFormula, cmpFloorZero, cmpFloorsText, sumVal, zoneApplied, pctText, zoneAdjSum, unitAdjSum,
  setMktVal, persistSoon, addLowRowG, removeLowRowG, removeLowRowAtG, lowUnitTextG, lowAreaShow, lowAreaSet, openAskMap, subjectBuildingName, LOW_ROW_MAX,
  sonConcLines, sonConcOff, toggleSonConc, setConcOwn, fieldVal, setExtraNote,
  sonGroups, sonBasis, setSonBasis, sonFinal, sameAdjPct, setSameAdj, sameWhy, toggleSameWhy,
  propertyPhotos, photoGridItems, courtShots, photoSrc, brokenImages, onImageError, removePropertyPhoto, pickPhotoFor, addExteriorUrl, pasteImageInto, exteriorInput, exteriorErrMsg, floorPlanErrMsg, floorPlanUploading,
  indivTip, agencyRows, AGENCY_ROW_MIN, addAgencyRow, removeAgencyRow, removeLastAgencyRow, fullAddress, openAgencyBook: () => { agencyBookOpen.value = true; } });
</script>

<template>
  <section class="adp-shell">
    <!-- 사진 칸의 '+'·AI 분석 요청 칸이 함께 쓰는 파일 고르기 — 어느 탭에서든 열리게 화면 맨 위에 둔다.
         (손품+현장 탭 안에만 있어서 권리분석 탭에서는 눌러도 열리지 않았다) 어느 자리에 넣을지는 photoPickTarget 이 들고 있다 -->
    <input ref="photoPickRef" type="file" :accept="photoPickAccept" :capture="photoPickCamera ? 'environment' : undefined" class="adp-sr" @change="onPhotoPicked" />
    <!-- 상단바 + 탭 + 물건요약은 탭과 무관하게 스크롤해도 붙어 있는다 -->
    <div ref="stickyHead" class="adp-sticky-head">
      <header class="adp-topbar">
        <button class="adp-back" type="button" aria-label="뒤로" @click="goBack"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5 8 12l7 7" /></svg></button>
        <h1 class="adp-page-title">{{ caseDash(caseLabel) || '물건상세' }}</h1>
        <span class="adp-top-right">
          <!-- 원본 PDF 단추 — 앱은 뺐다(2026-11-09, 사건번호 옆이 좁다). 웹만 -->
          <button
            v-if="pdfViewUrl && webEmbed"
            type="button"
            class="adp-pdf-btn"
            :title="auction?.importMeta?.pdfFileName || pdfViewLabel"
            @click="openSourcePdf"
          >
            <img :src="fileTextIcon" alt="" />{{ pdfViewLabel }}
          </button>
          <!-- 물건의 '단계' (관심~탈락). 입찰가산정의 '입찰 상태'와는 다른 값이다 -->
          <span class="adp-stage-wrap">
            <button
              type="button"
              :class="['adp-stage-btn', {
                hot: stageLabel === '입찰진행',
                done: stageLabel === '낙찰' || stageLabel === '매도',
                off: stageLabel === '유찰' || stageLabel === '경매취소',
              }]"
              @click.stop="stageOpen = !stageOpen"
            >
              {{ stageLabel }}<img :src="chevronDownIcon" :class="['adp-chev sm', { up: !stageOpen }]" alt="" />
            </button>
            <template v-if="stageOpen">
              <div class="adp-stage-backdrop" @click="stageOpen = false" />
              <ul class="adp-stage-list" @click.stop>
                <li
                  v-for="(opt, oi) in stageOptions"
                  :key="opt.key"
                  :class="['adp-stage-opt', {
                    on: stageIsOn(opt.key),
                    hot: opt.key === STAGE_BID_RUNNING,
                    done: opt.key === 'bid:낙찰' || opt.key === 'bid:매도',
                    sep: stageBreakBefore(oi),
                  }]"
                  @click="pickStage(opt.key)"
                >{{ opt.label }}</li>
              </ul>
            </template>
          </span>
          <!-- 앱 — 단계 단추 오른쪽 '물건카드 × N'(웹 물건상세와 같은 단추 · 목록). 고르면 그 물건으로, 보던 탭(임장조사까지) 그대로(2026-11-13 사용자) -->
          <span v-if="!webEmbed && cardPicks.length" class="adp-card-wrap">
            <button type="button" class="adp-card-btn" :aria-expanded="cardOpen" aria-haspopup="listbox" @click.stop="cardOpen = !cardOpen">물건카드 <i class="x">×</i>{{ cardPicks.length }}<img :src="chevronDownIcon" :class="['adp-chev sm', { up: !cardOpen }]" alt="" /></button>
            <template v-if="cardOpen">
              <div class="adp-stage-backdrop" @click="cardOpen = false" />
              <div class="adp-card-list" role="listbox" aria-label="관심물건" @click.stop>
                <button v-for="x in cardPicks" :key="x.id" type="button" role="option" :aria-selected="x.id === auction?.id" :class="['adp-card-opt', { on: x.id === auction?.id }]" @click="pickCard(x.id)">
                  <span class="r1"><b class="case">{{ caseDash(x.caseNo) }}</b><i class="bar" /><span class="court">{{ x.court || '–' }}</span><span class="apr">감정가 <b>{{ x.apr }}</b></span></span>
                  <span class="r2"><em>매각기일</em><b>{{ x.date }}</b><i class="bar" /><span class="addr">{{ x.addr }}<b v-if="x.bld"> {{ x.bld }}</b></span></span>
                </button>
              </div>
            </template>
          </span>
          <button type="button" class="adp-hide-btn adp-heart" aria-label="관심물건에서 빼기" @click="unfavThis">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z" /></svg>
          </button>
        </span>
      </header>

      <nav class="adp-tabs">
        <button
          v-for="tab in TABS"
          :key="tab.key"
          type="button"
          :class="['adp-tab', { active: activeTab === tab.key }]"
          @click="activeTab = tab.key"
        >{{ tab.label }}</button>
      </nav>

      <div class="adp-prop-head">
        <span class="adp-prop-kind">{{ propTypeLabel }}</span>
        <button
          v-if="webEmbed"
          type="button"
          class="adp-star-btn adp-prop-star"
          :aria-label="`중요도 ${priority}`"
          title="중요도 (1→2→3)"
          @click.stop="cyclePriority"
        >
          <svg
            v-for="n in 3"
            :key="n"
            viewBox="0 0 24 24"
            width="15"
            height="15"
            :fill="priority >= n ? '#facc15' : 'none'"
            :stroke="priority >= n ? '#eab308' : '#a8adb8'"
            stroke-width="2"
            stroke-linejoin="round"
          >
            <polygon points="12 2.6 15 9 22 9.8 17 14.5 18.3 21.4 12 18 5.7 21.4 7 14.5 2 9.8 9 9" />
          </svg>
        </button>
        <span class="adp-prop-line">
          <!-- 면적·연식을 매각구분과 한 줄로 이어 모든 탭에서 보여 준다.
               폭이 모자라면 뒤(매각구분)부터 말줄임된다 — 계속 참조하는 면적·연식이 남는다 -->
          <span class="adp-prop-sale">
            <!-- 앱 — 폰 폭엔 매각구분까지 다 안 들어가 면적이 잘렸다. 앱은 연차 · 면적만(2026-11-13) -->
            <template v-if="webEmbed">{{ saleKind }}<template v-if="headMetaLine">{{ saleKind ? ' · ' : '' }}{{ headMetaLine }}</template></template><template v-else>{{ appHeadMeta || saleKind }}</template>
          </span>
          <!-- 앱 — 아파트 면적 단위 단추(웹 고정카드 '↻ 평 / ↻ ㎡'와 같은 단추 · 같은 값, 모든 탭이 같이 바뀐다) -->
          <button v-if="!webEmbed && isApartment" type="button" class="adp-unit-btn" :aria-label="areaUnit === 'py' ? '면적을 ㎡로' : '면적을 평으로'" @click.stop="toggleAreaUnit"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 5v6h-6" /></svg>{{ areaUnit === 'py' ? '㎡' : '평' }}</button>
        </span>
        <button
          type="button"
          class="adp-prop-copy"
          aria-label="주소 복사"
          title="지번주소 복사"
          @click="copyText(jibunAddress)"
        >
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="8" y="8" width="13" height="13" rx="2" />
            <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
          </svg>주소
        </button>
        <p class="adp-prop-addr"
        >{{ headAddressParts.before
        }}<b v-if="headAddressParts.name" class="adp-addr-name">{{ headAddressParts.name }}</b
        >{{ headAddressParts.mid
        }}<b v-if="headAddressParts.unit" class="adp-addr-name">{{ headAddressParts.unit }}</b></p>
        <button
          type="button"
          class="adp-fold-all"
          :aria-label="allCollapsed ? '전체 펼치기' : '전체 접기'"
          :title="allCollapsed ? '전체 펼치기' : '전체 접기'"
          @click="toggleAllSections"
        >
          <img :src="chevronDownIcon" :class="['adp-chev', { up: allCollapsed }]" alt="" />
        </button>
      </div>
    </div>

    <div :class="['adp-body', { 'adp-tab-rights': webEmbed && activeTab === 'rights', 'is-app': !webEmbed }]">
      <template v-if="activeTab === 'basic'">
        <!-- 정보요약 — PDF 값으로 채우고 필요한 칸은 직접 고친다 -->
        <section class="adp-card">
          <header class="adp-card-head adp-survey-head" @click="toggleSection('summary')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h4"/></svg>정보요약</h2>
<!-- 앱 — 정보요약에 본건사진을 합쳤다(2026-12-14 사용자, 웹과 같게): 제목 줄에 카메라 · 사진 추가 -->
            <span v-if="!webEmbed" class="adp-head-icons">
            <button type="button" class="adp-head-icon-btn" aria-label="카메라로 찍기" @click.stop="pickPhotoFor('exterior', true)">
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3l2-3h4l2 3h3a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="3.5"/></svg>
            </button>
            <button type="button" class="adp-head-icon-btn" aria-label="사진 추가" @click.stop="pickPhotoFor('exterior')">
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
            </button>
          </span>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('summary') }]" alt="" />
          </header>
          <!-- 본건사진 + 기타사진 — 정보요약 제목 아래, 밑에 가름선(웹 물건정보와 같은 꼴) -->
          <div v-if="!webEmbed && !isCollapsed('summary')" class="adp-sum-ph">
            <div class="adp-plan-row">
              <input v-model="exteriorInput" placeholder="링크 또는 이미지 붙여넣기" title="링크는 엔터, 이미지는 붙여넣기" class="adp-input" @keydown.enter.prevent="addExteriorUrl" @paste="pasteImageInto($event, 'exterior')" />
            </div>
            <p v-if="floorPlanUploading" class="adp-sub-note">업로드 중…</p>
            <p v-if="exteriorErrMsg || floorPlanErrMsg" class="adp-plan-err">{{ exteriorErrMsg || floorPlanErrMsg }}</p>
            <PhotoGrid class="adp-pg" :items="photoGridItems" :lock-from="propertyPhotos.length" :src="photoSrc" :broken="brokenImages" alt="본건사진" @open="openLightbox" @error="onImageError" @remove="(i: number) => removePropertyPhoto(propertyPhotos[i])" @add="pickPhotoFor('exterior')" />
          </div>
          <dl v-if="!isCollapsed('summary')" class="adp-base-rows adp-sum-rows">
            <div class="adp-base-row">
              <dt>관할법원</dt>
              <dd>
                {{ sumVal('sum.court') || '-' }}<span v-if="sumVal('sum.courtDept')" class="adp-sum-dept">{{ sumVal('sum.courtDept') }}</span><a
                  v-if="sumVal('sum.courtPhone')"
                  :href="canCallCourt ? `tel:${courtTelDigits}` : undefined"
                  class="adp-tel"
                  :title="canCallCourt ? '전화 걸기' : ''"
                  @click.prevent="callCourt"
                >
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.2a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" />
                  </svg>{{ sumVal('sum.courtPhone') }}</a>
              </dd>
            </div>
            <div class="adp-base-row">
              <dt>사용승인</dt>
              <dd>
                <span class="adp-sum-hi">{{ summaryApprovalDate }}<template v-if="summaryApprovalAge"> / {{ summaryApprovalAge }}</template></span>
              </dd>
            </div>
            <!-- 아파트는 '면적 공급(전용)' 한 줄 — '83.18㎡ (59.98)'(2026-11-11 규칙), 웹은 고정카드 단추로 평. 빌라는 전용면적 그대로 -->
            <div v-if="isApartment" class="adp-base-row">
              <dt>면적<small class="adp-dt-sub">공급(전용)</small></dt>
              <dd><span class="adp-sum-hi">{{ areaPair(mySupplyM2 ? { lo: mySupplyM2, hi: mySupplyM2 } : null, aptExclusiveM2 || Number(sumVal('sum.exclusiveArea').replace(/[^\d.]/g, '')) || 0) }}</span></dd>
            </div>
            <div v-else class="adp-base-row">
              <dt>전용면적(㎡/평)</dt>
              <dd><span class="adp-sum-hi">{{ summaryExclusiveArea }}</span></dd>
            </div>
            <!-- 용적률 — 아파트만, 표제부(없으면 PDF 단지정보) -->
            <div v-if="isApartment" class="adp-base-row">
              <dt>용적률</dt>
              <dd>{{ summaryFarText }}</dd>
            </div>
            <div class="adp-base-row">
              <dt>대지면적(㎡/평)</dt>
              <dd>
                {{ areaText(sumVal('sum.landArea')) }}
              </dd>
            </div>
            <!-- 주소에 건물명이 없는 물건만 — 손으로 적어 두면 상단 주소에 같이 선다.
                 주소에 이미 이름이 있으면 적을 일이 없어 줄을 내지 않는다 -->
            <div v-if="!addrHasBuildingName" class="adp-base-row">
              <dt>건물명</dt>
              <dd>
                <b v-if="sumVal('sum.buildingName')" class="adp-addr-name">{{ sumVal('sum.buildingName') }}</b>
                <template v-else>-</template>
              </dd>
            </div>
            <div class="adp-base-row">
              <dt>동/호</dt>
              <dd>
                <template v-if="summaryDongText"><span class="adp-sum-hi">{{ summaryDongText }}</span> / </template><span class="adp-sum-hi">{{ summaryHoText }}</span>
              </dd>
            </div>
            <div class="adp-base-row">
              <dt>층</dt>
              <dd>
                {{ summaryFloorPair }}
              </dd>
            </div>
            <!-- 빌라 — 엘베(층 아래 · 세대수 위, 웹 정보요약과 같다 2026-11-12 사용자). 아파트는 늘 있어 뺀다 -->
            <div v-if="!isApartment" class="adp-base-row">
              <dt>엘베</dt>
              <dd><span v-if="summaryElevText !== '-'" class="adp-sum-hi">{{ summaryElevText }}</span><template v-else>-</template></dd>
            </div>
            <!-- 아파트는 '총 / 해당면적' 세대수를 한 줄에(2026-11-10) -->
            <div class="adp-base-row">
              <dt>{{ isApartment ? '세대수(총/해당면적)' : '세대수' }}</dt>
              <dd>
                <template v-if="isApartment">{{ sumVal('sum.units') ? `${Number(sumVal('sum.units')).toLocaleString('ko-KR')}세대` : '-' }} / {{ myAreaUnits ? `${Number(myAreaUnits).toLocaleString('ko-KR')}세대` : '-' }}</template>
                <template v-else>{{ sumVal('sum.units') ? `${Number(sumVal('sum.units')).toLocaleString('ko-KR')}세대` : '-' }}</template>
              </dd>
            </div>
            <!-- 공동주택가격 — 아파트만, 올해 1월 1일 기준(검증 조회). 아직이면 PDF 값(2026-11-10) -->
            <div v-if="isApartment" class="adp-base-row">
              <dt>공동주택가격</dt>
              <dd>
                <!-- 기준일을 왼쪽, 금액을 오른쪽에 -->
                <template v-if="officialPriceAuto"><span class="adp-na">{{ officialPriceYear }}-01-01 기준</span> {{ formatMoney(officialPriceAuto) }}원</template>
                <template v-else-if="auction?.officialPriceValue"><span class="adp-na">PDF</span> {{ formatMoney(auction.officialPriceValue) }}원</template>
                <span v-else class="adp-na">{{ officialPriceDone ? '-' : '조회 중…' }}</span>
              </dd>
            </div>
            <!-- 체납 — 아파트만, PDF 체납조사(본건) · 체납금액. 정보요약 맨 아래(2026-11-10) -->
            <div v-if="isApartment" class="adp-base-row">
              <dt>체납조사(본건)</dt>
              <dd>{{ auction?.arrearsInfo?.surveyDate || '-' }}</dd>
            </div>
            <div v-if="isApartment" class="adp-base-row">
              <dt>체납금액</dt>
              <dd>{{ auction?.arrearsInfo?.amount || '-' }}</dd>
            </div>
            <!-- 관리소번호 — PDF 단지정보, 누르면 전화 -->
            <div v-if="isApartment" class="adp-base-row">
              <dt>관리소번호</dt>
              <!-- 관할법원과 같은 전화 아이콘 -->
              <dd><a v-if="auction?.aptComplexInfo?.managementPhone" :href="`tel:${auction.aptComplexInfo.managementPhone.replace(/[^\d+]/g, '')}`" class="adp-tel" title="전화 걸기"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.2a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" /></svg>{{ auction.aptComplexInfo.managementPhone }}</a><template v-else>-</template></dd>
            </div>
          </dl>
        </section>

        <!-- 물건 기본정보 — 입찰일정 + 임차인현황 통합 카드 -->
        <section class="adp-card">
          <header class="adp-card-head" @click="toggleSection('base')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg>기본정보</h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('base') }]" alt="" />
          </header>
          <div v-if="!isCollapsed('base')">
          <dl class="adp-base-rows">
            <div class="adp-base-row"><dt>소유자</dt><dd>{{ auction?.ownerName || '-' }}</dd></div>
            <div class="adp-base-row"><dt>채무자</dt><dd>{{ auction?.debtorName || '-' }}</dd></div>
            <div class="adp-base-row"><dt>채권자</dt><dd>{{ auction?.creditorName || '-' }}</dd></div>
            <!-- 차수 줄은 뺐다 — 아래 회차별 최저가에 있다(웹과 같게, 2026-12-14 사용자) -->
          </dl>

          <dl class="adp-base-rows">
            <div class="adp-base-row">
              <dt>감정가</dt>
              <dd class="amt">{{ formatMoney(bidBaseValue) }}원</dd>
            </div>
            <div v-for="row in bidRounds" :key="row.label + row.date" class="adp-base-row round">
              <dt class="adp-base-round-dt">
                <span>{{ row.label }}</span>
                <span v-if="row.rate" class="adp-base-chip pct">{{ row.rate }}</span>
                <span v-if="row.status" :class="['adp-base-chip', roundTone(row.status)]">{{ row.status }}</span>
                <span v-if="row.date" :class="['adp-base-date', { now: roundTone(row.status) === 'st-now' }]">{{ row.date }}</span>
              </dt>
              <dd :class="['amt', { now: row.current }]">{{ formatMoney(row.price) }}원</dd>
            </div>
            <div v-if="courtSold && courtSold.sold > 0" class="adp-base-row round">
              <dt class="adp-base-round-dt">
                <span>매각가</span>
                <span v-if="bidBaseValue > 0" class="adp-base-chip pct">{{ Math.round((courtSold.sold / bidBaseValue) * 100) }}%</span>
                <span class="adp-base-chip st-sold">매각</span>
                <span class="adp-base-date">{{ courtSold.date }}</span>
              </dt>
              <dd class="amt adp-sold">{{ formatMoney(courtSold.sold) }}원</dd>
            </div>
            <div class="adp-base-row">
              <dt>보증금 (10%)</dt>
              <dd class="amt deposit">{{ formatMoney(depositAmount) }}원</dd>
            </div>
          </dl>

          </div>
        </section>

        <!-- 단지정보(아파트) — PDF 단지정보. 기본정보 바로 아래(2026-11-10) -->
        <section v-if="isApartment && auction?.aptComplexInfo" class="adp-card">
          <header class="adp-card-head" @click="toggleSection('apt')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18M5 21V7l7-4 7 4v14M10 21v-5h4v5"/></svg>단지정보</h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('apt') }]" alt="" />
          </header>
          <table v-if="!isCollapsed('apt')" class="adp-table adp-kv-table">
            <colgroup>
              <col style="width: 70px" />
              <col />
              <col style="width: 70px" />
              <col />
            </colgroup>
            <tbody>
              <tr><th>단지명</th><td colspan="3">{{ complexNameOf(auction) || '-' }}</td></tr>
              <tr><th>세대수</th><td>{{ auction.aptComplexInfo.households || '-' }}</td><th>동 수</th><td>{{ auction.aptComplexInfo.buildings || '-' }}</td></tr>
              <tr><th>사용승인일</th><td>{{ auction.aptComplexInfo.approvalDate || '-' }}</td><th>시공사</th><td>{{ auction.aptComplexInfo.contractor || '-' }}</td></tr>
              <tr><th>주차 수</th><td>{{ auction.aptComplexInfo.parkingTotal || '-' }}</td><th>세대당 주차</th><td>{{ auction.aptComplexInfo.parkingPerHouse || '-' }}</td></tr>
              <tr><th>용적률</th><td>{{ auction.aptComplexInfo.floorRatio || '-' }}</td><th>건폐율</th><td>{{ auction.aptComplexInfo.buildingCoverage || '-' }}</td></tr>
              <tr><th>최고층</th><td>{{ auction.aptComplexInfo.topFloor || '-' }}</td><th>최저층</th><td>{{ auction.aptComplexInfo.bottomFloor || '-' }}</td></tr>
              <tr><th>관리소번호</th><td colspan="3"><a v-if="auction.aptComplexInfo.managementPhone" :href="`tel:${auction.aptComplexInfo.managementPhone.replace(/[^\d+]/g, '')}`" class="adp-agency-phone">{{ auction.aptComplexInfo.managementPhone }}</a><span v-else>-</span></td></tr>
              <tr v-if="auction.aptComplexInfo.facilities"><th>편의시설</th><td colspan="3" class="wrap">{{ auction.aptComplexInfo.facilities }}</td></tr>
              <tr v-if="auction.aptComplexInfo.schools"><th>교육시설</th><td colspan="3" class="wrap">{{ auction.aptComplexInfo.schools }}</td></tr>
              <tr v-if="auction.aptComplexInfo.restPark"><th>휴식/공원</th><td colspan="3" class="wrap">{{ auction.aptComplexInfo.restPark }}</td></tr>
              <tr v-if="aptAreaRows.length"><th>면적종류<small class="adp-th-sub">공급(전용)</small></th><td colspan="3" class="wrap"><template v-for="(t, i) in aptAreaRows" :key="t.text">{{ i ? ', ' : '' }}<span :class="{ 'adp-apt-mine': t.mine }">{{ t.text }}{{ t.count ? ` ${t.count.toLocaleString('ko-KR')}세대` : '' }}<small v-if="t.mine">내 물건</small></span></template></td></tr>
              <tr v-if="auction.aptComplexInfo.evCharger"><th>전기차충전소</th><td colspan="3" class="wrap">{{ auction.aptComplexInfo.evCharger }}</td></tr>
            </tbody>
          </table>
        </section>

        <!-- 웹과 같은 차례 — 물건현황 다음 건축물정보(2026-12-12) -->
        <section class="adp-card">
          <header class="adp-card-head" @click="toggleSection('status')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="18" rx="2"/><path d="M9 2h6v4H9zM9 12h6M9 16h4"/></svg>물건현황</h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('status') }]" alt="" />
          </header>
          <table v-if="!isCollapsed('status')" class="adp-table adp-kv-table adp-kv-full">
            <colgroup>
              <col style="width: 70px" />
              <col />
            </colgroup>
            <tbody>
              <tr><th>주소</th><td>{{ fullAddress }}</td></tr>
              <!-- 웹과 같다 — PDF 금액(없으면 PDF 표기) / 공동주택가격(시세분석과 같은 브이월드 조회). 아파트도 빌라와 같이 둘 다 -->
              <tr>
                <th>공시가격</th>
                <td>
                  <template v-if="auction?.officialPriceValue">공동주택공시가 {{ formatMoney(auction?.officialPriceValue) }}원 <span class="adp-na">(PDF)</span></template>
                  <template v-else-if="officialPdfNote">{{ officialPdfNote }} <span class="adp-na">(PDF)</span></template>
                  <template v-if="auction?.officialPriceValue || officialPdfNote"> / </template>
                  <template v-if="officialPriceAuto">{{ formatMoney(officialPriceAuto) }}원 · 허그 전세 {{ formatMoney(Math.round(Number(officialPriceAuto) * 1.26)) }}원 <span class="adp-na">(× 126%)</span> <span class="adp-na">({{ officialPriceYear ? `${officialPriceYear}-01-01 기준 · ` : '' }}검증)</span></template>
                  <span v-else-if="officialPriceDone" class="adp-na">{{ PRICE_YEAR }}-01-01 기준 없음</span>
                  <span v-else class="adp-na">조회 중…</span>
                </td>
              </tr>
            </tbody>
          </table>
        </section>

        <section class="adp-card">
          <header class="adp-card-head" @click="toggleSection('bld')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16"/><path d="M9 7h2M9 11h2M9 15h2M3 21h18M16 10h3a2 2 0 0 1 2 2v9"/></svg>건축물정보</h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('bld') }]" alt="" />
          </header>
          <div v-if="!isCollapsed('bld')">
            <!-- 웹과 같다(2026-12-12) — 빈 칸은 PDF 값이 먼저, 없으면 건축물대장(bldView). 아파트 면적은 '공급(전용)' 한 줄 -->
            <template v-if="bldView.hasTitle">
              <div class="adp-subtab-row">
                <button class="adp-subtab dark active" type="button">표제부</button>
                <span v-if="bldView.fromReg" class="adp-subtab-note">빈 칸은 건축물대장</span>
              </div>
              <table class="adp-table adp-kv-table adp-kv-full">
                <colgroup>
                  <col style="width: 70px" />
                  <col />
                  <col style="width: 70px" />
                  <col />
                </colgroup>
                <tbody>
                  <tr><th>위치</th><td colspan="3">{{ bldView.h.locationDetail || fullAddress }}</td></tr>
                  <tr><th>가구</th><td>{{ bldView.h.households || '-' }}</td><template v-if="isApartment"><th>면적<small class="adp-th-sub">공급(전용)</small></th><td>{{ bldAptArea }}</td></template><template v-else><th>전용</th><td>{{ exclusiveAreaText(auction?.buildingAreaM2, auction?.buildingAreaPyeong) }}</td></template></tr>
                  <tr><th>대지</th><td>{{ bldView.h.landAreaTotal || '-' }}</td><th>건폐율</th><td>{{ bldView.h.buildingCoverage || '-' }}</td></tr>
                  <tr><th>건축</th><td>{{ bldView.h.buildingAreaTotal || '-' }}</td><th>용적률</th><td>{{ bldView.h.floorAreaRatio || '-' }}</td></tr>
                  <tr><th>연면적</th><td>{{ bldView.h.totalFloorArea || '-' }}</td><th>주용도</th><td>{{ bldView.h.mainUse || auction?.propertyType || '-' }}</td></tr>
                  <tr><th>허가일</th><td>{{ bldView.h.permitDate || '-' }}</td><th>착공일</th><td>{{ bldView.h.startDate || '-' }}</td></tr>
                  <tr><th>층수</th><td>{{ bldView.h.floors || '-' }}</td><th>승강기</th><td>{{ bldView.h.elevator || '-' }}</td></tr>
                  <tr><th>사용승인</th><td>{{ bldView.h.approvalDate || auction?.approvalDate || '-' }}</td><th>주차</th><td>{{ bldView.h.parking || '-' }}</td></tr>
                  <tr><th>구조</th><td colspan="3">{{ bldView.structure || '-' }}</td></tr>
                </tbody>
              </table>
            </template>

            <!-- 전유부 — 호별 정보 -->
            <template v-if="bldView.hasUnit">
              <div class="adp-subtab-row">
                <button class="adp-subtab dark active" type="button">전유부</button>
              </div>
              <!-- 머릿말 칸 86 → 110 — 두 줄로 꺾이던 머릿말(층수(지하/지상) 등)에 글자 두 개쯤 자리를 더 준다(2026-11-09) -->
              <table class="adp-table adp-kv-table adp-kv-full">
                <colgroup>
                  <col style="width: 110px" />
                  <col />
                  <col style="width: 110px" />
                  <col />
                </colgroup>
                <tbody>
                  <tr><th>소재지</th><td colspan="3">{{ bldView.h.unitLocation || fullAddress }}</td></tr>
                  <tr v-if="bldView.h.unitHouseholds || bldView.h.households">
                    <th>총 가구/세대/호</th><td>{{ bldView.h.unitHouseholds || bldView.h.households || '-' }}</td>
                    <th>주용도</th><td>{{ bldView.h.mainUse || auction?.propertyType || '-' }}</td>
                  </tr>
                  <!-- 아파트는 '면적 공급(전용)' 한 줄 + 공용면적, 빌라는 전용 · 공용 그대로(웹과 같다) -->
                  <tr v-if="isApartment"><th>면적<small class="adp-th-sub">공급(전용)</small></th><td>{{ bldAptArea }}</td><th>공용면적</th><td>{{ bldView.h.unitCommonArea || '-' }}</td></tr>
                  <tr v-else>
                    <th>전용면적</th><td>{{ bldView.h.unitExclusiveArea || (auction?.buildingAreaM2 ? exclusiveAreaText(auction.buildingAreaM2, auction.buildingAreaPyeong) : '-') }}</td>
                    <th>공용면적</th><td>{{ bldView.h.unitCommonArea || '-' }}</td>
                  </tr>
                  <tr>
                    <th>층</th><td>{{ bldView.h.unitFloor || '-' }}</td>
                    <th>층수(지하/지상)</th><td>{{ bldView.h.floors || '-' }}</td>
                  </tr>
                  <tr>
                    <th>사용승인일자</th><td>{{ bldView.h.approvalDate || auction?.approvalDate || '-' }}</td>
                    <th>승강기(비상/승용)</th><td>{{ bldView.h.elevator || '-' }}</td>
                  </tr>
                  <tr>
                    <th>구조</th><td>{{ bldView.h.unitStructure || bldView.structure || '-' }}</td>
                    <th>총 주차수</th><td>{{ (auction && totalParkingOf(auction)) || '-' }}</td>
                  </tr>
                </tbody>
              </table>
            </template>

            <!-- 표제부도 전유부도 없을 때 — 가지고 있는 정보만 -->
            <table v-if="!bldView.hasTitle && !bldView.hasUnit" class="adp-table adp-kv-table adp-kv-full">
              <colgroup>
                <col style="width: 70px" />
                <col />
                <col style="width: 70px" />
                <col />
              </colgroup>
              <tbody>
                <tr><th>위치</th><td colspan="3">{{ fullAddress }}</td></tr>
                <tr><template v-if="isApartment"><th>면적<small class="adp-th-sub">공급(전용)</small></th><td>{{ bldAptArea }}</td></template><template v-else><th>전용면적</th><td>{{ exclusiveAreaText(auction?.buildingAreaM2, auction?.buildingAreaPyeong) }}</td></template><th>사용승인</th><td>{{ auction?.approvalDate || '-' }}</td></tr>
                <tr><th>구조</th><td colspan="3">{{ bldView.structure || '-' }}</td></tr>
              </tbody>
            </table>

            <table v-if="(auction?.buildingHeader?.exclusiveFloorRows ?? []).length > 0" class="adp-table adp-floor-table">
              <thead><tr><th>층</th><th>면적</th><th>구조</th><th>주용도</th><th>기타용도</th></tr></thead>
              <tbody>
                <tr v-for="(r, i) in auction?.buildingHeader?.exclusiveFloorRows ?? []" :key="i">
                  <td>{{ r.floor }}</td><td>{{ r.area }}</td><td>{{ r.structure }}</td><td>{{ r.mainUse }}</td><td>{{ r.otherUse }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>


        <!-- 체납내역 — 조사일 · 금액은 정보요약 맨 아래로 옮겼다(2026-11-10). 비고가 있을 때만 따로 -->
        <section v-if="isApartment && auction?.arrearsInfo?.note" class="adp-card">
          <header class="adp-card-head" @click="toggleSection('arrears')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3z"/><path d="M12 9v4M12 17h.01"/></svg>체납내역</h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('arrears') }]" alt="" />
          </header>
          <table v-if="!isCollapsed('arrears')" class="adp-table adp-kv-table">
            <colgroup>
              <col style="width: 70px" />
              <col />
              <col style="width: 70px" />
              <col />
            </colgroup>
            <tbody>
              <tr><th>조사일</th><td>{{ auction.arrearsInfo.surveyDate || '-' }}</td><th>체납금액</th><td>{{ auction.arrearsInfo.amount || '-' }}</td></tr>
              <tr v-if="auction.arrearsInfo.note"><th>비고</th><td colspan="3" class="wrap">{{ auction.arrearsInfo.note }}</td></tr>
            </tbody>
          </table>
        </section>
        <!-- 인근 매각사례 — PDF 분석 자료(물건 등록 때 읽은 인근 매각 통계). 손품결론에서 옮겨 왔다(2026-11-02).
             앱 물건정보에서는 뺐다(2026-11-09) — 웹만 -->
        <section v-if="webEmbed" class="adp-card">
          <header class="adp-card-head" @click="toggleSection('nearBid')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></svg>인근 매각사례 <span class="adp-head-note">{{ auction?.address?.split(' ').slice(0, 3).join(' ') || '' }} {{ auction?.propertyType || '' }}</span></h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('nearBid') }]" alt="" />
          </header>
          <div v-if="!isCollapsed('nearBid')" class="adp-near-body">
            <table v-if="nearBidRowsFilled.length > 0" class="adp-table adp-cases-table">
              <thead>
                <tr>
                  <th class="c">구분</th>
                  <th class="c">평균감정가<br>평균매각가</th>
                  <th class="c">입찰인원<br>매각가율</th>
                  <th class="c">예상매각가</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(r, i) in nearBidRowsFilled" :key="i">
                  <td class="c">{{ r.saleInfo }}</td>
                  <td class="c pre"><span>{{ r.appraisal }}</span><span v-if="r.minimum" class="adp-line2">{{ r.minimum }}</span></td>
                  <td class="c pre"><span>{{ r.winning }}</span><span v-if="r.rate" class="adp-line2 b-blue">{{ r.rate }}</span></td>
                  <td class="c"><strong>{{ r.expectedWinning }}</strong></td>
                </tr>
              </tbody>
            </table>
            <p v-else class="adp-empty">매각사례 데이터 없음 — 물건 등록 때 읽은 PDF 에 인근 매각 통계가 없습니다</p>
          </div>
        </section>
      </template>

      <template v-if="activeTab === 'profit' && auction">
        <section class="adp-card">
          <!-- 제목과 날짜 줄은 화면에 붙여 둔다 — 표를 한참 내려 보다가도
               어느 안(A·B)을 보고 있는지, 진행상황이 무엇인지 늘 보여야 한다 -->
          <div ref="profitStickyEl" :class="['adp-profit-sticky', { folded: isCollapsed('profit') }]">
          <header class="adp-card-head adp-profit-head" @click="!webEmbed && toggleSection('profit')">
            <h2>
              <svg class="adp-profit-ico" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 17 9.5 10.5l4 4L21 7" /><path d="M15 7h6v6" />
              </svg>
              수익분석
            </h2>
            <span :class="['adp-auto-chip', { 'web-solo': webEmbed }]">✦ 자동계산</span>
            <!-- 몇 번째 수익분석인지 — 임장 전엔 대략, 임장완료 · 입찰 · 낙찰이면 임장 결과를 반영한 값(2026-11-03) -->
            <!-- 웹은 날짜를 머리(자동계산 오른쪽)로 올린다 — 따로 있던 날짜 줄을 걷어 아래가 위로 붙는다 -->
            <span v-if="!isCollapsed('profit')" :class="['adp-head-dates', { app: !webEmbed }]" @click.stop>
              <!-- 수익분석은 숫자만 본다 — 입찰일(= 매각기일)은 보여 주기만. 낙찰은 고정카드 단계, 잔금 · 매도 날짜는 낙찰이후 › 진행절차에서(2026-11-04) -->
              <span class="adp-pd-item ro" title="매각기일 — 물건정보의 날짜입니다">
                <em>입찰일</em>
                <span class="adp-pd-box"><svg class="adp-pd-cal" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M8 3v4M16 3v4M3 10h18" /></svg><span>{{ shortYmd(auction?.eventDate) || '-' }}</span></span>
              </span>
            </span>
            <!-- 웹 새화면 — 안 고르기(A~D안) · 초기화를 머리 줄 오른쪽 끝으로(아래 .bida-plans 가 여기로 옮겨 온다). 머리 줄은 늘 한 줄 -->
            <span v-if="webNew && !isCollapsed('profit')" id="adpPlansSlot" class="adp-head-plans" @click.stop />
            <!-- 새화면은 안 고르기 줄(＋B안…)로 늘리므로 표 −/＋ 를 뺀다. 클래식은 늘릴 곳이 이것뿐이라 남긴다 -->
            <span v-if="webEmbed && !webNew && !isCollapsed('profit')" class="adp-mkt-step adp-head-step" @click.stop>
              <span class="lab">표</span>
              <button type="button" aria-label="산정표 삭제" :disabled="profitScenarios.length <= 1" @click.stop="removeProfitScenario">−</button>
              <button type="button" aria-label="산정표 추가" :disabled="profitScenarios.length >= PROFIT_MAX" @click.stop="addProfitScenario">＋</button>
            </span>

            <img v-if="!webEmbed" :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('profit') }]" alt="" />
          </header>
          <!-- 앱 — 웹과 같은 안 고르기 줄(2026-11-09 시안 profit-mock): A~D안(체크 = 그 안으로 확정 · 하나만, 이름 = 그 안 보기, 빈 다음 칸 = 안 하나 더) · 확정필요 · 초기화 -->
          <div v-if="!isCollapsed('profit') && !webEmbed" class="bida-plans app-plans">
            <div class="bida-seg" role="tablist">
              <div
                v-for="(label, ti) in PROFIT_NAV_LABELS"
                :key="`aseg-${label}`"
                :class="['bida-plan', { on: ti === selectedPlan, add: !profitScenarios[ti] }]"
              >
                <label v-if="profitScenarios[ti]" :class="['bida-ck', { on: ti === confirmedIdx }]" :title="`${label}안으로 확정`">
                  <input type="checkbox" :checked="ti === confirmedIdx" :aria-label="`${label}안 확정`" @change="confirmPlan(ti)" />
                  <i aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10" /></svg></i>
                </label>
                <button
                  type="button"
                  role="tab"
                  class="bida-plan-name"
                  :aria-selected="ti === selectedPlan"
                  :disabled="!profitScenarios[ti] && ti !== profitScenarios.length"
                  @click="pickPlanTab(ti)"
                >{{ profitScenarios[ti] ? `${label}안` : `＋${label}` }}</button>
              </div>
            </div>
            <span :class="['bida-okname', { none: confirmedIdx < 0 }]">{{ confirmedIdx >= 0 ? `${PROFIT_NAV_LABELS[confirmedIdx]}안 확정` : '확정필요' }}</span>
            <button v-if="profitScenarios[selectedPlan]" type="button" class="adp-pd-reset" title="이 안의 대출·취득세·법무비 비중을 기본값으로" @click.stop="resetScenarioRates(profitScenarios[selectedPlan])">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 2.6-6.4" /><path d="M3 4v5h5" /></svg>초기화
            </button>
          </div>
          </div>
          <!-- 산정표 — A안·B안… 생김새가 같아 한 벌만 그리고 값만 갈아 끼운다 -->
          <template v-for="(sc, si) in profitScenarios" :key="sc.label">
          <!-- ===== 웹 입찰가산정(A안) — 위 요약 카드 넷, 아래 입찰정보 · 수익 | 비용 목록, 맨 아래 돈이 나가는 순서. 칸은 늘 열려 있고 손을 멈추면 저장 ===== -->
          <div v-if="!isCollapsed('profit') && si === selectedPlan" :id="webEmbed ? `profit-tbl-${si}` : undefined" :class="['bida', { 'app-new': !webEmbed }]">
            <!-- 안 고르기 — 있는 안은 고르고, 바로 다음 빈 칸은 눌러서 안을 하나 더 만든다. 초기화 · 삭제는 같은 줄 오른쪽 -->
            <Teleport v-if="webNew" defer to="#adpPlansSlot">
            <div class="bida-plans">
              <div class="bida-seg" role="tablist">
                <!-- 안마다 체크 상자(왼쪽 · 누르면 그 안으로 확정 · 하나만) + 이름(누르면 그 안을 본다) -->
                <div
                  v-for="(label, ti) in PROFIT_NAV_LABELS"
                  :key="`seg-${label}`"
                  :class="['bida-plan', { on: ti === selectedPlan, add: !profitScenarios[ti] }]"
                >
                  <label v-if="profitScenarios[ti]" :class="['bida-ck', { on: ti === confirmedIdx }]" :title="`${label}안으로 확정`">
                    <input type="checkbox" :checked="ti === confirmedIdx" :aria-label="`${label}안 확정`" @change="confirmPlan(ti)" />
                    <i aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10" /></svg></i>
                  </label>
                  <button
                    type="button"
                    role="tab"
                    class="bida-plan-name"
                    :aria-selected="ti === selectedPlan"
                    :disabled="!profitScenarios[ti] && ti !== profitScenarios.length"
                    @click="pickPlanTab(ti)"
                  >{{ profitScenarios[ti] ? `${label}안` : `＋ ${label}안` }}</button>
                </div>
                <!-- 상자 끝 — 지금 확정한 안 -->
                <span :class="['bida-okname', { none: confirmedIdx < 0 }]">{{ confirmedIdx >= 0 ? `${PROFIT_NAV_LABELS[confirmedIdx]}안 확정` : '확정필요' }}</span>
              </div>
              <span class="bida-acts">
                <button type="button" class="adp-pd-reset" title="이 안의 대출·취득세·법무비 비중을 기본값으로" @click.stop="resetScenarioRates(sc)">
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 2.6-6.4" /><path d="M3 4v5h5" /></svg>초기화
                </button>
                
              </span>
            </div>
            </Teleport>

            <!-- 왼쪽 입찰정보 · 비용 · 수익과 줄을 맞춰 돈이 나가는 순서를 나눈다 — 오른쪽은 세로 선으로 이어진 타임라인
                 (입찰정보 ↔ 1 입찰 당일, 비용 ↔ 2 잔금 납부일, 수익 ↔ 3 명도·수리 · 합계 · 그 다음). 빈 자리는 선이 이어 준다 -->
            <!-- 위 상자 — 매각사례처럼 A 예상 매도가 − B 필요 비용 − C 목표 수익 = 입찰가, 얇게(2026-12-12 사용자 시안) -->
            <!-- 앱 — 위 상자 1안(2026-12-13 사용자 시안 '1안으로'): 작은 상자 넷 한 줄, 목표 % 칩 · 감정가 대비 % 는 바로 아래 한 줄 -->
            <template v-if="!webEmbed">
            <div class="bq1">
              <div class="bq1-bx"><span class="k">A 매도가</span><b class="v">{{ formatMoney(scSale(sc)) }}</b></div>
              <i class="op" aria-hidden="true">−</i>
              <div class="bq1-bx"><span class="k">B 비용</span><b class="v">{{ formatMoney(scNeedCost(sc)) }}</b></div>
              <i class="op" aria-hidden="true">−</i>
              <div class="bq1-bx goal"><span class="k">C 순이익</span><input v-if="goalPick[si] === 'x'" :id="`bq-goal-${si}`" class="v in" :value="formatMoney(scAfterTaxProfit(sc))" inputmode="numeric" aria-label="목표 순이익 금액" @change="typeGoal(sc, $event, si)" /><b v-else :class="['v', { neg: scAfterTaxProfit(sc) < 0 }]">{{ formatMoney(scAfterTaxProfit(sc)) }}</b></div>
              <i class="op" aria-hidden="true">=</i>
              <div class="bq1-bx bid"><span class="k">입찰가</span><b class="v">{{ formatMoney(scBid(sc)) }}</b></div>
            </div>
            <div class="bq1-sub">
              <span class="lab">C 목표</span>
              <div class="bq-chips" role="group" aria-label="목표 수익률">
                  <button v-for="p in [5, 7, 10]" :key="p" type="button" :class="{ on: goalPick[si] === p }" :disabled="scSale(sc) <= 0" @click="pickGoal(sc, si, p)">{{ p }}%</button>
                  <button v-if="goalPick[si] !== 'x'" type="button" @click="pickGoal(sc, si, 'x')">직접</button>
                  <span v-else class="bq-pin"><input :value="goalPctShown(sc, si)" inputmode="decimal" aria-label="목표 수익률 %" :disabled="scSale(sc) <= 0" @change="typeGoalPct(sc, si, $event)" @keydown.enter="($event.target as HTMLInputElement).blur()" /><i>%</i></span>
                </div>
              <span class="pct">감정가의 {{ formatPct(scBidPct(sc)) }}</span>
              <span v-if="si === confirmedIdx && fieldDone" class="bida-ok">확정</span>
              <span v-else-if="si === confirmedIdx" class="adp-field-mark">임장 전 확정</span>
              <span v-else :class="['adp-field-mark', { on: fieldDone }]">{{ fieldDone ? '임장 반영' : '임장 전 · 대략' }}</span>
            </div>
            </template>
            <div v-else class="bida-eq">
              <div class="bq-bx">
                <span class="bq-k">A 예상 매도가</span>
                <b class="bq-v">{{ formatMoney(scSale(sc)) }}</b>   <!-- 적는 칸은 아래 수익 상자 하나만(2026-12-12 사용자) -->
                <span class="bq-r">아래 수익 칸에서 입력</span>
              </div>
              <i class="bq-op" aria-hidden="true">−</i>
              <div class="bq-bx">
                <span class="bq-k">B 필요비용</span>
                <b class="bq-v">{{ formatMoney(scNeedCost(sc)) }}</b>
                <div class="bq-foot"><span class="bq-pct">매도가의 <b>{{ scSale(sc) > 0 ? formatPct((scNeedCost(sc) / scSale(sc)) * 100) : '-' }}</b></span><span class="bq-r" :data-tip="`필요비용 ${formatMoney(scTotalCosts(sc))} + 세금 ${formatMoney(scTransferTax(sc) + scLocalTax(sc))}`">필요비용 + 세금</span></div>
              </div>
              <i class="bq-op" aria-hidden="true">−</i>
              <div class="bq-bx goal">
                <span class="bq-k">C 목표 순이익</span>
                <input v-if="goalPick[si] === 'x'" :id="`bq-goal-${si}`" class="bq-in" :value="formatMoney(scAfterTaxProfit(sc))" inputmode="numeric" aria-label="목표 순이익 금액" @change="typeGoal(sc, $event, si)" />
                <b v-else :class="['bq-v', { neg: scAfterTaxProfit(sc) < 0 }]">{{ formatMoney(scAfterTaxProfit(sc)) }}</b>
                <div class="bq-chips" role="group" aria-label="목표 수익률">
                  <button v-for="p in [5, 7, 10]" :key="p" type="button" :class="{ on: goalPick[si] === p }" :disabled="scSale(sc) <= 0" @click="pickGoal(sc, si, p)">{{ p }}%</button>
                  <button v-if="goalPick[si] !== 'x'" type="button" @click="pickGoal(sc, si, 'x')">직접</button>
                  <!-- 직접 — 칩 자리가 % 적는 칸이 된다(2026-12-13 사용자). 금액은 위 칸에도 적을 수 있다 -->
                  <span v-else class="bq-pin"><input :value="goalPctShown(sc, si)" inputmode="decimal" aria-label="목표 수익률 %" :disabled="scSale(sc) <= 0" @change="typeGoalPct(sc, si, $event)" @keydown.enter="($event.target as HTMLInputElement).blur()" /><i>%</i></span>
                </div>
              </div>
              <i class="bq-op" aria-hidden="true">=</i>
              <div class="bq-bx bid">
                <span class="bq-k">{{ sc.label }} 입찰가<!-- 칩 하나로(2026-12-12 사용자) — 확정 + 임장 다녀옴 = 확정 · 확정 + 임장 전 = 임장 전 확정(주황) · 확정 전은 임장 반영 / 임장 전 · 대략 -->
                  <span v-if="si === confirmedIdx && fieldDone" class="bida-ok" data-tip="임장을 다녀와 확정한 입찰가입니다">확정</span>
                  <span v-else-if="si === confirmedIdx" class="adp-field-mark" data-tip="임장 전에 확정했습니다 — 임장을 다녀와 다시 보세요">임장 전 확정</span>
                  <span v-else :class="['adp-field-mark', { on: fieldDone }]" :data-tip="fieldDone ? '임장을 다녀온 뒤의 수익분석입니다' : '임장 전 대략 계산입니다 — 임장을 다녀와 다시 고쳐 입찰가를 확정하세요'">{{ fieldDone ? '임장 반영' : '임장 전 · 대략' }}</span></span>
                <b class="bq-v">{{ formatMoney(scBid(sc)) }}</b>
                <div class="bq-foot"><span class="bq-pct">감정가의 <b>{{ formatPct(scBidPct(sc)) }}</b></span><span class="bq-r">{{ auction.metrics.minimumBidValue > 0 && scBid(sc) > 0 ? (scBid(sc) === auction.metrics.minimumBidValue ? '최저가와 같음' : scBid(sc) > auction.metrics.minimumBidValue ? `최저가 +${formatMoney(scBid(sc) - auction.metrics.minimumBidValue)}` : `최저가 −${formatMoney(auction.metrics.minimumBidValue - scBid(sc))} 입찰 불가`) : '' }}</span></div>
              </div>
            </div>
            <div v-if="webEmbed" class="bida-grid">
              <div class="bida-col">
                <section :class="['bida-card', { folded: profFold.profit }]"><!-- 입찰정보 · 수익은 단추 하나로 같이 접는다(2026-12-13 사용자 '하나로 합치라고') — 단추는 수익 상자에 -->
                  <h3 class="bida-h">입찰정보 <span class="bida-plan">{{ si === confirmedIdx ? '확정안' : sc.label }}</span></h3>   <!-- 보고 있는 안 이름(A안 … · 확정이면 확정안) 파랑(2026-11-17 사용자) -->
                  <!-- 입찰가 + 슬라이더가 맨 위 — 수익 상자의 예상 매도가처럼 만지는 값이 먼저(2026-11-17 사용자) -->
                  <div class="bx-row hi bid fk"><span class="bx-k"><label :for="`bida-bid-${si}`">입찰가</label></span><span class="bx-d">감정가 대비</span><span class="bx-p"><input class="bx-f pct" :value="pctShow(`bidPct-${si}`, scBidPct(sc))" inputmode="decimal" aria-label="입찰가 비중" @blur="pctDone()" @input="pctType(`bidPct-${si}`, $event); scSetBidByApprPct(sc, ($event.target as HTMLInputElement).value)" /><i>%</i></span><span class="bx-a"><FormattedNumberInput :id="`bida-bid-${si}`" v-model="sc.bid.myBidValue" class="bx-f amt big" live-group /><small v-if="scBelowMin(sc)" class="adp-bid-low" title="최저가 미만은 무효 입찰입니다">최저가미만</small></span></div>
                  <!-- 최저가 아래로는 못 내린다 — 바닥에 닿거나(슬라이더) 칸에 최저가 미만을 적으면 빨갛게, 아래 글로 알린다 -->
                  <div v-if="apprValue > 0" :class="['bx-slide', 'bid', 'fk', { low: bidFloorHit === si || scBelowMin(sc) }]">
                    <input type="range" :min="bidSlideMin" max="100" step="0.1" :value="Math.min(100, Math.max(bidSlideMin, scBidPct(sc)))" :aria-label="`${sc.label} 감정가 대비 입찰가`" @input="scSlideBid(sc, si, $event.target as HTMLInputElement)" />
                    <div v-if="scBelowMin(sc)" class="lab warn"><span>최저가미만 — 무효 입찰입니다</span></div>
                    <div v-else-if="bidFloorHit === si" class="lab warn"><span>최저가 미만으로는 내릴 수 없습니다</span></div>
                    <div v-else class="lab"><span>{{ bidSlideMin }}%</span><span v-if="auction.metrics.minimumBidValue > 0">최저가 {{ formatPct((auction.metrics.minimumBidValue / apprValue) * 100) }}</span><span>100%</span></div>   <!-- 감정가 100% 넘는 입찰은 거의 없어 막대 끝은 100%(2026-12-12 사용자) — 더 높게는 칸에 적는다 -->
                  </div>
                  <div class="bx-row was"><span class="bx-k"><span class="bx-kl">감정가</span><small v-if="firstRoundDate" class="bx-kd">신건 {{ firstRoundDate }}</small></span><span class="bx-d"></span><span class="bx-p"></span><span class="bx-a"><b class="bx-f ro">{{ formatMoney(apprValue) }}</b></span></div>
                  <!-- 지난 회차도 한 줄씩 — 이름 글자 크기는 감정가와 같게, 금액은 금액 칸 끝선에(2026-12-12 사용자) -->
                  <div v-for="(r, ri) in pastRounds" :key="`past-${ri}`" class="bx-row was"><span class="bx-k"><span class="bx-kl">최저가({{ r.round }})</span><small class="bx-kd">{{ [r.status, r.date].filter(Boolean).join(' ') }}</small></span><span class="bx-d">감정가 대비</span><span class="bx-p"><b class="bx-f pct ro">{{ apprValue > 0 && r.price ? ((r.price / apprValue) * 100).toFixed(2) : '-' }}</b><i>%</i></span><span class="bx-a"><b class="bx-f ro">{{ formatMoney(r.price) }}</b></span></div>
                  <div class="bx-row cur"><span class="bx-k"><span class="bx-kl">{{ auction.auctionRound ? `최저가(${roundLabel(auction.auctionRound)})` : '최저가' }}</span><small v-if="curRoundDate" class="bx-kd">{{ curRoundStatus }} {{ curRoundDate }}</small></span><span class="bx-d">감정가 대비</span><span class="bx-p"><b class="bx-f pct ro">{{ apprValue > 0 ? ((auction.metrics.minimumBidValue / apprValue) * 100).toFixed(2) : '-' }}</b><i>%</i></span><span class="bx-a"><b class="bx-f ro">{{ formatMoney(auction.metrics.minimumBidValue) }}</b></span></div>
                  <div class="bx-row"><span class="bx-k">보증금</span><span class="bx-d">최저가의</span><span class="bx-p"><b class="bx-f pct ro">10.00</b><i>%</i></span><span class="bx-a"><b class="bx-f ro">{{ formatMoney(bidDeposit) }}</b></span></div>
                  <div class="bx-row last"><span class="bx-k">대출(사업자)</span><span class="bx-d">입찰가 대비</span><span class="bx-p"><input class="bx-f pct" :value="pctShow(`cLoan-${si}`, scPctOfBid(sc, sc.cost.loanAmount))" inputmode="decimal" aria-label="대출 비중" @blur="pctDone()" @input="pctType(`cLoan-${si}`, $event); scSetAmountByPct(sc, 'loanAmount', ($event.target as HTMLInputElement).value)" /><i>%</i></span><span class="bx-a"><FormattedNumberInput v-model="sc.cost.loanAmount" class="bx-f amt" live-group /></span></div>
                </section>
                <section :class="['bida-card', { folded: profFold.taxr }]"><!-- 필요비용 · 개인소득세율은 단추 하나(개인소득세율 상자)로 같이(2026-12-13 사용자 '원래대로') -->
                  <div class="bida-hrow"><h3 class="bida-h">필요비용</h3></div>
                  <div class="bx-row"><span class="bx-k"><i class="bx-no">01</i>취득세</span><span class="bx-d">입찰가 대비</span><span class="bx-p"><input class="bx-f pct" :value="pctShow(`cAcq-${si}`, scAcqPct(sc))" inputmode="decimal" aria-label="취득세 비중" @blur="pctDone()" @input="pctType(`cAcq-${si}`, $event); scSetAcqPct(sc, ($event.target as HTMLInputElement).value)" /><i>%</i></span><span class="bx-a"><FormattedNumberInput v-model="sc.cost.acquisitionTaxAmount" class="bx-f amt" live-group @update:model-value="scSyncAcqRate(sc)" /></span></div>
                  <div class="bx-row"><span class="bx-k"><i class="bx-no">02</i>법무비 · 채권</span><span class="bx-d">입찰가 대비</span><span class="bx-p"><input class="bx-f pct" :value="pctShow(`cLegal-${si}`, scLegalPct(sc))" inputmode="decimal" aria-label="법무비 비중" @blur="pctDone()" @input="pctType(`cLegal-${si}`, $event); scSetLegalPct(sc, ($event.target as HTMLInputElement).value)" /><i>%</i></span><span class="bx-a"><b class="bx-f ro">{{ formatMoney(sc.cost.legalCostAmount) }}</b></span></div>
                  <div class="bx-row"><span class="bx-k"><i class="bx-no">03</i>중도상환</span><span class="bx-d">대출금 대비</span><span class="bx-p"><input class="bx-f pct" :value="pctShow(`cMid-${si}`, scRowPct(sc, RATE_ROWS[0]))" inputmode="decimal" aria-label="중도상환 비율" @blur="pctDone()" @input="pctType(`cMid-${si}`, $event); scSetRowPct(sc, RATE_ROWS[0], ($event.target as HTMLInputElement).value)" /><i>%</i></span><span class="bx-a"><FormattedNumberInput v-model="sc.cost.midRepaymentAmount" class="bx-f amt" live-group @update:model-value="scSyncRowRate(sc, RATE_ROWS[0])" /></span></div>
                  <div class="bx-row"><span class="bx-k"><i class="bx-no">04</i>이자(3개월)</span><span class="bx-d">대출금 · 연이율</span><span class="bx-p"><input class="bx-f pct" :value="pctShow(`cInt-${si}`, scRowPct(sc, RATE_ROWS[1]))" inputmode="decimal" aria-label="이자율" @blur="pctDone()" @input="pctType(`cInt-${si}`, $event); scSetRowPct(sc, RATE_ROWS[1], ($event.target as HTMLInputElement).value)" /><i>%</i></span><span class="bx-a"><FormattedNumberInput v-model="sc.cost.interestAmount" class="bx-f amt" live-group @update:model-value="scSyncRowRate(sc, RATE_ROWS[1])" /></span></div>
                  <div class="bx-row"><span class="bx-k"><i class="bx-no">05</i>매도중개료</span><span class="bx-d">매도가 대비</span><span class="bx-p"><input class="bx-f pct" :value="pctShow(`cBrk-${si}`, scRowPct(sc, RATE_ROWS[2]))" inputmode="decimal" aria-label="매도중개료율" @blur="pctDone()" @input="pctType(`cBrk-${si}`, $event); scSetRowPct(sc, RATE_ROWS[2], ($event.target as HTMLInputElement).value)" /><i>%</i></span><span class="bx-a"><b class="bx-f ro">{{ formatMoney(sc.cost.brokerageAmount) }}</b></span></div>
                  <div class="bx-row"><span class="bx-k"><i class="bx-no">06</i>미납관리비</span><span class="bx-d"></span><span class="bx-p"></span><span class="bx-a"><FormattedNumberInput v-model="sc.cost.arrearsFee" class="bx-f amt" live-group /></span></div>
                  <div class="bx-row"><span class="bx-k"><i class="bx-no">07</i>수리비</span><span class="bx-d"></span><span class="bx-p"></span><span class="bx-a"><FormattedNumberInput v-model="sc.cost.repairCost" class="bx-f amt" live-group /></span></div>
                  <div class="bx-row"><span class="bx-k"><i class="bx-no">08</i>명도비</span><span class="bx-d"></span><span class="bx-p"></span><span class="bx-a"><FormattedNumberInput v-model="sc.cost.evictionCost" class="bx-f amt" live-group /></span></div>
                  <div class="bx-row last"><span class="bx-k"><i class="bx-no">09</i>광고비</span><span class="bx-d">원천징수 3.3% 포함</span><span class="bx-p"></span><span class="bx-a"><FormattedNumberInput v-model="sc.cost.advertisingCost" class="bx-f amt" live-group /></span></div>
                  <div class="bx-row sum fk"><span class="bx-k">필요경비합계</span><span class="bx-d">매도가 대비</span><span class="bx-p"><b class="bx-sp">{{ scSale(sc) > 0 ? ((scTotalCosts(sc) / scSale(sc)) * 100).toFixed(2) : '-' }}</b><i>%</i></span><span class="bx-a"><b class="bx-f ro">{{ formatMoney(scTotalCosts(sc)) }}</b></span></div>
                </section>
                <!-- 돈이 나가는 순서는 왼쪽 단 맨 아래(비용 아래, 2026-11-17 사용자) -->
                <section :class="['bida-card', 'bida-cash', { folded: profFold.formula }]"><!-- 돈이 나가는 순서 · 계산 공식은 단추 하나(계산 공식 상자)로 같이 -->
                  <h3 class="bida-h">돈이 나가는 순서<small>언제 얼마가 필요한지 미리 준비해 두세요.</small></h3>
                  <div class="bidc-steps">
                    <div v-for="step in scCashOut(sc).steps" :key="step.no" class="bidc-step">
                      <span class="no">{{ step.no }} · {{ step.when }}</span>
                      <b>{{ cashMoney(step.amount) }}</b>
                      <span class="what">{{ step.what }}</span>
                      <span v-for="row in step.rows" :key="row.label" class="row"><em>{{ row.label }}</em>{{ cashMoney(row.amount) }}</span>
                      <span v-if="step.note" class="bidc-stepnote">{{ step.note }}</span>
                    </div>
                  </div>
                  <div class="bidc-cashsum fk"><span>필요한 내 돈 합계</span><b>{{ cashMoney(scCashOut(sc).total) }}</b></div>
                  <div v-if="scCashOut(sc).later.length" class="bidc-later boxed">
                    <span class="lab">그 다음에 나가는 돈</span>
                    <span v-for="row in scCashOut(sc).later" :key="row.label" class="row"><em>{{ row.label }}</em>{{ cashMoney(row.amount) }}</span>
                  </div>
                </section>
              </div>
              <!-- 오른쪽 — 수익 · 돈이 나가는 순서 · 개인소득세율 · 계산 공식. 왼쪽과 함께 스크롤 -->
                <div class="bida-right">
                  <!-- 수익 상자는 오른쪽 맨 위 — 입찰정보 오른쪽 · 돈이 나가는 순서 위(2026-11-17 사용자) -->
                  <section :class="['bida-card', { folded: profFold.profit }]"><button type="button" class="bida-fold" :aria-expanded="!profFold.profit" :aria-label="profFold.profit ? '펼치기' : '접기'" :data-tip="profFold.profit ? '펼치기 — 입찰정보도 같이' : '접기 — 입찰정보도 같이'" @click="toggleProfFold('profit')"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="profFold.profit ? 'm6 9 6 6 6-6' : 'm6 15 6-6 6 6'" /></svg></button>
                    <h3 class="bida-h">수익</h3>
                    <div class="bx-row hi sale fk"><span class="bx-k"><label :for="`bida-sale-${si}`">예상 매도가</label></span><span class="bx-d">감정가 대비</span><span class="bx-p"><b class="bx-f pct ro">{{ apprValue > 0 ? scSalePct(sc).toFixed(2) : '-' }}</b><i>%</i></span><span class="bx-a"><FormattedNumberInput :id="`bida-sale-${si}`" v-model="sc.sale.expectedSaleValue" class="bx-f amt big" live-group /></span></div>
                    <div v-if="apprValue > 0" class="bx-slide sale fk">
                      <input type="range" min="60" max="150" step="0.1" :value="Math.min(150, Math.max(60, scSalePct(sc)))" :aria-label="`${sc.label} 감정가 대비 예상 매도가`" @input="scSetSaleByApprPct(sc, ($event.target as HTMLInputElement).value)" />
                      <div class="lab"><span>60%</span><span>감정가 100%</span><span>150%</span></div>
                    </div>
                    <!-- 입금가(계산에 안 들어가는 메모) 줄은 뺐다(2026-12-12 사용자) — 적어 둔 값은 지우지 않고 그대로 남는다 -->
                    <div class="bx-row"><span class="bx-k">총투자금</span><span class="bx-d">입찰가 + 비용</span><span class="bx-p"></span><span class="bx-a"><b class="bx-f ro">{{ formatMoney(scTotalInvest(sc)) }}</b></span></div>
                    <div class="bx-row"><span class="bx-k">사업소득금액</span><span class="bx-d">매도가 − 입찰가 − 비용</span><span class="bx-p"></span><span class="bx-a"><b class="bx-f ro" :class="{ neg: scGain(sc) < 0 }">{{ formatMoney(scGain(sc)) }}</b></span></div>
                    <div class="bx-row wide"><span class="bx-k">사업소득세</span><span class="bx-d">세율 − 누진공제</span><span class="bx-p"><input class="bx-f pct rate" :value="scTaxRate(sc)" inputmode="decimal" aria-label="사업소득세율" @input="limitPct($event); scSetTaxRate(sc, ($event.target as HTMLInputElement).value)" /><i>%</i><em class="bx-minus">−</em><input class="bx-f ded" :value="Math.round(scTaxDeduct(sc) / 10000)" inputmode="decimal" aria-label="누진공제(만원)" @input="scSetTaxDeduct(sc, ($event.target as HTMLInputElement).value)" /><i>만</i></span><span class="bx-a"><b class="bx-f ro">{{ formatMoney(scTransferTax(sc)) }}</b></span></div>
                    <div class="bx-row"><span class="bx-k">지방세</span><span class="bx-d">소득세 대비</span><span class="bx-p"><input class="bx-f pct" :value="String(scLocalTaxRate(sc))" inputmode="decimal" aria-label="지방세율" @input="limitPct($event); scSetLocalTaxRate(sc, ($event.target as HTMLInputElement).value)" /><i>%</i></span><span class="bx-a"><b class="bx-f ro">{{ formatMoney(scLocalTax(sc)) }}</b></span></div>
                    <div class="bx-row net"><span class="bx-k">세후 순이익</span><span class="bx-d"><span :class="['rate', { neg: scAfterTaxRate(sc) < 0 }]">{{ webEmbed ? '실투자금 대비 수익률' : '투자금 대비' }} {{ formatPct(scAfterTaxRate(sc)) }}</span></span><span class="bx-p"></span><span class="bx-a"><b class="bx-f ro" :class="{ neg: scAfterTaxProfit(sc) < 0 }">{{ formatMoney(scAfterTaxProfit(sc)) }}</b></span></div>
                    <!-- 목표 순이익 줄 · 막대(실투자금 대비)는 뺐다 — 위 C 목표 순이익(매도가 대비)과 같은 일이라 헷갈렸다(2026-12-12 사용자). 투자금 대비 수익률은 위 세후 순이익 줄에 남는다 -->
                  </section>
                <!-- 개인소득세율 — 따로 있던 칸을 상자로 감싸 예상수익분석 안으로. 고른 안의 사업소득금액이 걸리는 구간을 짚어 준다 -->
                <section :class="['bida-card', 'bida-taxr', { folded: profFold.taxr }]"><button type="button" class="bida-fold" :aria-expanded="!profFold.taxr" :aria-label="profFold.taxr ? '펼치기' : '접기'" :data-tip="profFold.taxr ? '펼치기 — 필요비용도 같이' : '접기 — 필요비용도 같이'" @click="toggleProfFold('taxr')"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="profFold.taxr ? 'm6 9 6 6 6-6' : 'm6 15 6-6 6 6'" /></svg></button>
                  <h3 class="bida-h">개인소득세율<small>종합소득세</small></h3>
                  <div v-for="(t, ti) in TAX_REF" :key="t[1]" :class="['bx-row', { last: ti === TAX_REF.length - 1, cur: ti === taxRefIdx, fk: ti === taxRefIdx }]">
                    <span class="bx-k">{{ t[1] }}</span>
                    <span class="bx-d"><span v-if="ti === taxRefIdx" class="cur-chip">{{ sc.label }} 구간</span></span>
                    <span class="bx-p"><b class="bx-f pct ro">{{ t[2] }}</b><i>%</i></span>
                    <span class="bx-a"><b class="bx-f ro">{{ t[3] ? `공제 ${t[3].toLocaleString('ko-KR')}만` : '-' }}</b></span>
                  </div>
                </section>
                <!-- 계산 공식 — 지금 고른 안의 숫자로 풀어 보여 준다 -->
                <section :class="['bida-card', 'bida-formula', { folded: profFold.formula }]"><button type="button" class="bida-fold" :aria-expanded="!profFold.formula" :aria-label="profFold.formula ? '펼치기' : '접기'" :data-tip="profFold.formula ? '펼치기 — 돈이 나가는 순서도 같이' : '접기 — 돈이 나가는 순서도 같이'" @click="toggleProfFold('formula')"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="profFold.formula ? 'm6 9 6 6 6-6' : 'm6 15 6-6 6 6'" /></svg></button>
                  <h3 class="bida-h">계산 공식</h3>
                  <dl class="fk">
                    <dt>양도차익<small>사업소득금액</small></dt>
                    <dd><em>예상 매도가 − 입찰가 − 필요경비합계</em><span>{{ fmtN(scSale(sc)) }} − {{ fmtN(scBid(sc)) }} − {{ fmtN(scTotalCosts(sc)) }} = <b>{{ fmtN(scGain(sc)) }}</b></span></dd>
                    <dt>사업소득세</dt>
                    <dd><em>사업소득금액 × 세율 − 누진공제</em><span>{{ fmtN(Math.max(0, scGain(sc))) }} × {{ scTaxRate(sc) }}% − {{ fmtN(scTaxDeduct(sc)) }} = <b>{{ fmtN(scTransferTax(sc)) }}</b></span></dd>
                    <dt>지방세</dt>
                    <dd><em>사업소득세 × {{ scLocalTaxRate(sc) }}%</em><span>{{ fmtN(scTransferTax(sc)) }} × {{ scLocalTaxRate(sc) }}% = <b>{{ fmtN(scLocalTax(sc)) }}</b></span></dd>
                    <dt>세후 순이익<small>매도 수익</small></dt>
                    <dd><em>사업소득금액 − 사업소득세 − 지방세</em><span>{{ fmtN(scGain(sc)) }} − {{ fmtN(scTransferTax(sc)) }} − {{ fmtN(scLocalTax(sc)) }} = <b>{{ fmtN(scAfterTaxProfit(sc)) }}</b></span></dd>
                    <dt>실투자금</dt>
                    <dd><em>입찰가 − 대출 + 필요경비합계</em><span>{{ fmtN(scBid(sc)) }} − {{ fmtN(sc.cost.loanAmount ?? 0) }} + {{ fmtN(scTotalCosts(sc)) }} = <b>{{ fmtN(scNetInvestment(sc)) }}</b></span></dd>
                    <dt>수익률</dt>
                    <dd><em>세후 순이익 ÷ 실투자금 × 100</em><span>{{ fmtN(scAfterTaxProfit(sc)) }} ÷ {{ fmtN(scNetInvestment(sc)) }} × 100 = <b>{{ formatPct(scAfterTaxRate(sc)) }}</b></span></dd>
                  </dl>
                </section>
                </div>
            </div>
            <!-- 아래 줄 — 자동 적용 항목(두 칸 너비) -->
            <div v-if="webEmbed" class="bida-grid bida-low">
              <!-- 자동 적용 항목 — 지금 계산에 실제로 들어가는 기준만 적는다(보유주택 수 · 규제지역 취득세는 아직 계산에 없다) -->
              <section :class="['bida-auto', 'wide', { folded: profFold.auto }]"><button type="button" class="bida-fold" :aria-expanded="!profFold.auto" :aria-label="profFold.auto ? '펼치기' : '접기'" :data-tip="profFold.auto ? '펼치기' : '접기'" @click="toggleProfFold('auto')"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="profFold.auto ? 'm6 9 6 6 6-6' : 'm6 15 6-6 6 6'" /></svg></button>
                <h3 class="bida-h">자동 적용 항목</h3>
                <ul>
                  <li>취득세 · 법무비(채권) — 입찰가의 {{ fmtPctPlain(scAcqPct(sc)) }}% · {{ fmtPctPlain(scLegalPct(sc)) }}%, 입찰가가 바뀌면 따라 계산</li>
                  <li>중도상환 · 이자 — 대출금 기준, 이자는 연이율의 3개월분</li>
                  <li>사업소득세 — 매매사업자(종합소득세) 기준, 사업소득금액 구간별 세율 · 누진공제 자동</li>
                  <li>지방세 — 사업소득세의 {{ scLocalTaxRate(sc) }}%</li>
                </ul>
                <p class="todo">보유주택 수 · 규제지역에 따른 취득세, 낙찰가 구간별 인지 · 채권은 준비 중입니다</p>
              </section>
            </div>
          </div>
          <!-- 앱 — 위 상자(A − B − C = 입찰가)만 웹 꼴, 입찰정보부터 아래는 클래식 그대로(2026-12-13 사용자 '내비게이션만 바꾸고 밑에는 클래식') -->
          <table v-if="!isCollapsed('profit') && !webNew && si === selectedPlan" :id="`profit-tbl-${si}`" :class="['adp-table', 'adp-profit-table', 'v2', { alt: si > 0, 'is-dim': si !== selectedPlan }]" @pointerdown="webEmbed && (selectedPlan = si)" @focusin="webEmbed && (selectedPlan = si)">
            <thead>
              <tr><th>구분</th><th>상세</th><th class="r">비중 (%)</th><th class="r">금액</th></tr>
            </thead>
            <tbody>
              <tr>
                <td rowspan="3" class="adp-cat">입찰정보</td>
                <td>감정가</td>
                <td class="r"></td>
                <td class="r">{{ formatMoney(apprValue) }}</td>
              </tr>
              <tr>
                <td>{{ auction.auctionRound ? `${roundLabel(auction.auctionRound)}(최저가)` : '최저가' }}</td>
                <td class="r"><span class="adp-pct-wrap"><span class="adp-pct-ro">{{ apprValue > 0 ? formatPct((auction.metrics.minimumBidValue / apprValue) * 100).replace('%', '') : '' }}</span><span class="adp-pct-suf">%</span></span></td>
                <td class="r">{{ formatMoney(auction.metrics.minimumBidValue) }}</td>
              </tr>
              <tr>
                <td>보증금</td>
                <td class="r blue"><span class="adp-pct-wrap"><span class="adp-pct-ro">10</span><span class="adp-pct-suf">%</span></span></td>
                <td class="r blue">{{ formatMoney(bidDeposit) }}</td>
              </tr>
              <tr class="hi">
                <td rowspan="2" class="adp-cat"></td>
                <td><strong>입찰가</strong></td>
                <td class="r">
                  <span v-if="editingProfit" class="adp-pct-wrap"><input :value="pctShow(`scBidPctsc-${si}`, scBidPct(sc))" inputmode="decimal" class="adp-cell-input sm" @blur="pctDone()" @input="pctType(`scBidPctsc-${si}`, $event); scSetBidByApprPct(sc, ($event.target as HTMLInputElement).value)" /><span class="adp-pct-suf">%</span></span><template v-else>{{ formatPct(scBidPct(sc)) }}</template>
                </td>
                <td class="r emph">
                  <FormattedNumberInput v-if="editingProfit" v-model="sc.bid.myBidValue" class="adp-cell-input" live-group /><template v-else><strong>{{ formatMoney(scBid(sc)) }}</strong></template><small v-if="scBelowMin(sc)" class="adp-bid-low" title="최저가 미만은 무효 입찰입니다">최저가미만</small>
                </td>
              </tr>
              <tr>
                <td>대출(사업자)</td>
                <td class="r">
                  <span v-if="editingProfit" class="adp-pct-wrap"><input :value="pctShow(`scPctOfBidscsccostloanAm-${si}`, scPctOfBid(sc, sc.cost.loanAmount))" inputmode="decimal" class="adp-cell-input sm" @blur="pctDone()" @input="pctType(`scPctOfBidscsccostloanAm-${si}`, $event); scSetAmountByPct(sc, 'loanAmount', ($event.target as HTMLInputElement).value)" /><span class="adp-pct-suf">%</span></span><template v-else>{{ formatPct(scPctOfBid(sc, sc.cost.loanAmount)) }}</template>
                </td>
                <td class="r">
                  <FormattedNumberInput v-if="editingProfit" v-model="sc.cost.loanAmount" class="adp-cell-input" live-group /><template v-else>{{ formatMoney(sc.cost.loanAmount) }}</template>
                </td>
              </tr>

              <tr>
                <td rowspan="10" class="adp-cat">비용</td>
                <td><span class="adp-cost-no">①</span>취득세</td>
                <td class="r">
                  <span v-if="editingProfit" class="adp-pct-wrap"><input :value="pctShow(`scPctOfBidscsccostacquis-${si}`, scAcqPct(sc))" inputmode="decimal" class="adp-cell-input sm" @blur="pctDone()" @input="pctType(`scPctOfBidscsccostacquis-${si}`, $event); scSetAcqPct(sc, ($event.target as HTMLInputElement).value)" /><span class="adp-pct-suf">%</span></span><template v-else>{{ formatPct(scAcqPct(sc)) }}</template>
                </td>
                <td class="r">
                  <FormattedNumberInput v-if="editingProfit" v-model="sc.cost.acquisitionTaxAmount" class="adp-cell-input" live-group @update:model-value="scSyncAcqRate(sc)" /><template v-else>{{ formatMoney(sc.cost.acquisitionTaxAmount) }}</template>
                </td>
              </tr>
              <tr>
                <td><span class="adp-cost-no">②</span>법무비/채권</td>
                <td class="r">
                  <span v-if="editingProfit" class="adp-pct-wrap"><input :value="pctShow(`scPctOfBidscsccostlegalC-${si}`, scLegalPct(sc))" inputmode="decimal" class="adp-cell-input sm" @blur="pctDone()" @input="pctType(`scPctOfBidscsccostlegalC-${si}`, $event); scSetLegalPct(sc, ($event.target as HTMLInputElement).value)" /><span class="adp-pct-suf">%</span></span><template v-else>{{ formatPct(scLegalPct(sc)) }}</template>
                </td>
                <td class="r">
                  <!-- 금액은 입찰가 × % 로 따라온다 — 고치는 것은 왼쪽 % 뿐이다 -->
                  {{ formatMoney(sc.cost.legalCostAmount) }}
                </td>
              </tr>
              <tr>
                <td><span class="adp-cost-no">③</span>중도상환</td>
                <td class="r">
                  <span v-if="editingProfit" class="adp-pct-wrap"><input :value="pctShow(`scRowPctscRATEROWS0-${si}`, scRowPct(sc, RATE_ROWS[0]))" inputmode="decimal" class="adp-cell-input sm" @blur="pctDone()" @input="pctType(`scRowPctscRATEROWS0-${si}`, $event); scSetRowPct(sc, RATE_ROWS[0], ($event.target as HTMLInputElement).value)" /><span class="adp-pct-suf">%</span></span><template v-else>{{ formatPct(scRowPct(sc, RATE_ROWS[0])) }}</template>
                </td>
                <td class="r">
                  <FormattedNumberInput v-if="editingProfit" v-model="sc.cost.midRepaymentAmount" class="adp-cell-input" live-group @update:model-value="scSyncRowRate(sc, RATE_ROWS[0])" /><template v-else>{{ formatMoney(sc.cost.midRepaymentAmount) }}</template>
                </td>
              </tr>
              <tr>
                <td><span class="adp-cost-no">④</span>이자(3M)</td>
                <td class="r">
                  <span v-if="editingProfit" class="adp-pct-wrap"><input :value="pctShow(`scRowPctscRATEROWS1-${si}`, scRowPct(sc, RATE_ROWS[1]))" inputmode="decimal" class="adp-cell-input sm" @blur="pctDone()" @input="pctType(`scRowPctscRATEROWS1-${si}`, $event); scSetRowPct(sc, RATE_ROWS[1], ($event.target as HTMLInputElement).value)" /><span class="adp-pct-suf">%</span></span><template v-else>{{ formatPct(scRowPct(sc, RATE_ROWS[1])) }}</template>
                </td>
                <td class="r">
                  <FormattedNumberInput v-if="editingProfit" v-model="sc.cost.interestAmount" class="adp-cell-input" live-group @update:model-value="scSyncRowRate(sc, RATE_ROWS[1])" /><template v-else>{{ formatMoney(sc.cost.interestAmount) }}</template>
                </td>
              </tr>
              <tr>
                <td><span class="adp-cost-no">⑤</span>매도중개료</td>
                <td class="r">
                  <span v-if="editingProfit" class="adp-pct-wrap"><input :value="pctShow(`scRowPctscRATEROWS2-${si}`, scRowPct(sc, RATE_ROWS[2]))" inputmode="decimal" class="adp-cell-input sm" @blur="pctDone()" @input="pctType(`scRowPctscRATEROWS2-${si}`, $event); scSetRowPct(sc, RATE_ROWS[2], ($event.target as HTMLInputElement).value)" /><span class="adp-pct-suf">%</span></span><template v-else>{{ formatPct(scRowPct(sc, RATE_ROWS[2])) }}</template>
                </td>
                <td class="r">
                  <!-- 금액은 매도가 × % 로 따라온다 — 고치는 것은 왼쪽 % 뿐이다 -->
                  {{ formatMoney(sc.cost.brokerageAmount) }}
                </td>
              </tr>
              <tr>
                <td><span class="adp-cost-no">⑥</span>미납관리비</td>
                <td class="r"><span class="adp-pct-wrap"><span class="adp-pct-ro">-</span><span class="adp-pct-suf off">%</span></span></td>
                <td class="r">
                  <FormattedNumberInput v-if="editingProfit" v-model="sc.cost.arrearsFee" class="adp-cell-input" live-group /><template v-else>{{ sc.cost.arrearsFee > 0 ? formatMoney(sc.cost.arrearsFee) : '-' }}</template>
                </td>
              </tr>
              <tr>
                <td><span class="adp-cost-no">⑦</span>수리비</td>
                <td class="r"><span class="adp-pct-wrap"><span class="adp-pct-ro">-</span><span class="adp-pct-suf off">%</span></span></td>
                <td class="r">
                  <FormattedNumberInput v-if="editingProfit" v-model="sc.cost.repairCost" class="adp-cell-input" live-group /><template v-else>{{ sc.cost.repairCost > 0 ? formatMoney(sc.cost.repairCost) : '-' }}</template>
                </td>
              </tr>
              <tr>
                <td><span class="adp-cost-no">⑧</span>명도비</td>
                <td class="r"><span class="adp-pct-wrap"><span class="adp-pct-ro">-</span><span class="adp-pct-suf off">%</span></span></td>
                <td class="r">
                  <FormattedNumberInput v-if="editingProfit" v-model="sc.cost.evictionCost" class="adp-cell-input" live-group /><template v-else>{{ sc.cost.evictionCost > 0 ? formatMoney(sc.cost.evictionCost) : '-' }}</template>
                </td>
              </tr>
              <tr>
                <td><span class="adp-cost-no">⑨</span>광고비</td>
                <td class="r"><span class="adp-pct-wrap"><span class="adp-pct-ro">3.3</span><span class="adp-pct-suf">%</span></span></td>
                <td class="r">
                  <FormattedNumberInput v-if="editingProfit" v-model="sc.cost.advertisingCost" class="adp-cell-input" live-group /><template v-else>{{ scAdvertising(sc) > 0 ? formatMoney(scAdvertising(sc)) : '-' }}</template>
                </td>
              </tr>
              <tr class="hi">
                <!-- 이름 칸 · 비중 칸을 합쳐 공식 ①~⑨ 를 한 줄로(2026-12-13 사용자) -->
                <td colspan="2" class="adp-sum-name"><strong>필요경비합계</strong><span class="adp-formula">①+②+③+④+⑤+⑥+⑦+⑧+⑨</span></td>
                <td class="r"><strong>{{ formatMoney(scTotalCosts(sc)) }}</strong></td>
              </tr>

              <tr class="pink">
                <td rowspan="8" class="adp-cat">수익</td>
                <td><strong>예상 매도가</strong></td>
                <!-- 예비 칸 — 'B안이면 얼마'를 옆에 적어 두는 자리. 계산에는 들어가지 않는다 -->
                <td class="r adp-sale-alt">
                  <input v-if="editingProfit" :value="scSaleAlt(sc)" class="adp-cell-input note" placeholder="입금가" @input="scSetSaleAlt(sc, ($event.target as HTMLInputElement).value)" /><template v-else>{{ scSaleAlt(sc) }}</template>
                </td>
                <td class="r emph">
                  <FormattedNumberInput v-if="editingProfit" v-model="sc.sale.expectedSaleValue" class="adp-cell-input" live-group /><template v-else><strong>{{ formatMoney(scSale(sc)) }}</strong></template>
                </td>
              </tr>
              <tr>
                <td>총투자금</td>
                <td class="r adp-formula">입찰가+비용</td>
                <td class="r">{{ formatMoney(scTotalInvest(sc)) }}</td>
              </tr>
              <tr>
                <td>실투자금</td>
                <td class="r adp-formula">입찰가-대출+비용</td>
                <td class="r">{{ formatMoney(scNetInvestment(sc)) }}</td>
              </tr>
              <tr>
                <td><strong>사업소득금액</strong></td>
                <td class="r adp-formula">매도가-입찰가-비용</td>
                <td class="r" :class="scGain(sc) < 0 ? 'neg' : ''"><strong>{{ formatMoney(scGain(sc)) }}</strong></td>
              </tr>
              <tr>
                <td><strong>사업소득세</strong></td>
                <td class="r adp-formula">
                  <template v-if="editingProfit">
                    <span class="adp-pct-wrap"><input :value="scTaxRate(sc)" inputmode="decimal" class="adp-cell-input xs" @input="limitPct($event); scSetTaxRate(sc, ($event.target as HTMLInputElement).value)" /><span class="adp-pct-suf">%</span></span>
                    −
                    <span class="adp-pct-wrap"><input :value="Math.round(scTaxDeduct(sc) / 10000)" inputmode="decimal" class="adp-cell-input xs" @input="scSetTaxDeduct(sc, ($event.target as HTMLInputElement).value)" /><span class="adp-pct-suf">만</span></span>
                  </template>
                  <template v-else>과세표준 <span class="adp-bracket">{{ scBracket(sc) }}</span><span v-if="scDeductionText(sc)" class="adp-bracket"> − {{ scDeductionText(sc) }}</span></template>
                </td>
                <td class="r">
                  <strong>{{ formatMoney(scTransferTax(sc)) }}</strong>
                </td>
              </tr>
              <tr>
                <td><strong>지방세</strong></td>
                <td class="r">
                  <span v-if="editingProfit" class="adp-pct-wrap"><input :value="String(scLocalTaxRate(sc))" inputmode="decimal" class="adp-cell-input sm" @input="limitPct($event); scSetLocalTaxRate(sc, ($event.target as HTMLInputElement).value)" /><span class="adp-pct-suf">%</span></span><template v-else>{{ scLocalTaxRate(sc) }}%</template>
                </td>
                <td class="r">
                  <strong>{{ formatMoney(scLocalTax(sc)) }}</strong>
                </td>
              </tr>
              <tr class="hi">
                <td><strong>세후 순이익</strong></td>
                <!-- 여기에 목표 이익을 적으면 입찰가를 거꾸로 푼다 -->
                <td class="r adp-formula">매도가-총투자금-소득세</td>
                <td class="r emph">
                  <FormattedNumberInput v-if="editingProfit" :model-value="Math.round(scAfterTaxProfit(sc))" class="adp-cell-input" live-group @update:model-value="scSetAfterTaxProfit(sc, $event)" /><template v-else><strong :class="scAfterTaxProfit(sc) < 0 ? 'neg' : ''">{{ formatMoney(scAfterTaxProfit(sc)) }}</strong></template>
                </td>
              </tr>
              <tr class="hi">
                <td><strong>세후 수익률</strong></td>
                <td class="r adp-formula">세후이익/순투자금</td>
                <td class="r"><strong :class="scAfterTaxRate(sc) < 0 ? 'neg' : ''">{{ formatPct(scAfterTaxRate(sc)) }}</strong></td>
              </tr>
            </tbody>
          </table>

          <!-- 돈이 나가는 순서 — 위 표의 값을 '언제 얼마가 필요한가' 로 다시 묶은 것 -->
          <!-- 돈이 나가는 순서는 고른 안(위 칩) 하나만 -->
          <section v-if="!isCollapsed('profit') && si === selectedPlan && !webNew" :class="['adp-cash', { folded: profFold.cash }]"><button type="button" class="bida-fold" :aria-expanded="!profFold.cash" :aria-label="profFold.cash ? '펼치기' : '접기'" :data-tip="profFold.cash ? '펼치기' : '접기'" @click="toggleProfFold('cash')"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="profFold.cash ? 'm6 9 6 6 6-6' : 'm6 15 6-6 6 6'" /></svg></button>
            <h3>돈이 나가는 순서<small>언제 얼마가 필요한지 미리 준비해 두세요.</small></h3>
            <div v-for="step in scCashOut(sc).steps" :key="step.no" class="adp-cash-step">
              <div class="adp-cash-head">
                <i>{{ step.no }}</i>
                <span class="adp-cash-when">{{ step.when }} · {{ step.what }}</span>
                <b>{{ cashMoney(step.amount) }}</b>
              </div>
              <p v-if="step.note" class="adp-cash-note">{{ step.note }}</p>
              <div v-for="row in step.rows" :key="row.label" class="adp-cash-row">
                <span>{{ row.label }}</span><b>{{ cashMoney(row.amount) }}</b>
              </div>
            </div>

            <div class="adp-cash-total">
              <span>필요한 내 돈 합계</span><b>{{ cashMoney(scCashOut(sc).total) }}</b>
            </div>

            <template v-if="scCashOut(sc).later.length">
              <p class="adp-cash-later">그 다음에 나가는 돈</p>
              <div v-for="row in scCashOut(sc).later" :key="row.label" class="adp-cash-row big">
                <span>{{ row.label }}</span><b>{{ cashMoney(row.amount) }}</b>
              </div>
            </template>
          </section>
          <!-- 앱 — 돈이 나가는 순서 아래 개인소득세율 · 계산 공식 · 자동 적용 항목(웹 수익분석과 같은 내용, 2026-11-09) -->
          <div v-if="!isCollapsed('profit') && si === selectedPlan && !webNew" class="bida app-bida app-bida-low">
            <section :class="['bida-card', 'bida-taxr', { folded: profFold.taxr }]"><button type="button" class="bida-fold" :aria-expanded="!profFold.taxr" :aria-label="profFold.taxr ? '펼치기' : '접기'" :data-tip="profFold.taxr ? '펼치기' : '접기'" @click="toggleProfFold('taxr')"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="profFold.taxr ? 'm6 9 6 6 6-6' : 'm6 15 6-6 6 6'" /></svg></button>
              <h3 class="bida-h">개인소득세율<small>종합소득세</small></h3>
              <div v-for="(t, ti) in TAX_REF" :key="t[1]" :class="['bx-row', { last: ti === TAX_REF.length - 1, cur: ti === taxRefIdx, fk: ti === taxRefIdx }]">
                <span class="bx-k">{{ t[1] }}</span>
                <span class="bx-d"><span v-if="ti === taxRefIdx" class="cur-chip">{{ sc.label }} 구간</span></span>
                <span class="bx-p"><b class="bx-f pct ro">{{ t[2] }}</b><i>%</i></span>
                <span class="bx-a"><b class="bx-f ro">{{ t[3] ? `공제 ${t[3].toLocaleString('ko-KR')}만` : '-' }}</b></span>
              </div>
            </section>
            <section :class="['bida-card', 'bida-formula', { folded: profFold.formula }]"><button type="button" class="bida-fold" :aria-expanded="!profFold.formula" :aria-label="profFold.formula ? '펼치기' : '접기'" :data-tip="profFold.formula ? '펼치기' : '접기'" @click="toggleProfFold('formula')"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="profFold.formula ? 'm6 9 6 6 6-6' : 'm6 15 6-6 6 6'" /></svg></button>
              <h3 class="bida-h">계산 공식</h3>
              <dl class="fk">
                <dt>양도차익<small>사업소득금액</small></dt>
                <dd><em>예상 매도가 − 입찰가 − 필요경비합계</em><span>{{ fmtN(scSale(sc)) }} − {{ fmtN(scBid(sc)) }} − {{ fmtN(scTotalCosts(sc)) }} = <b>{{ fmtN(scGain(sc)) }}</b></span></dd>
                <dt>사업소득세</dt>
                <dd><em>사업소득금액 × 세율 − 누진공제</em><span>{{ fmtN(Math.max(0, scGain(sc))) }} × {{ scTaxRate(sc) }}% − {{ fmtN(scTaxDeduct(sc)) }} = <b>{{ fmtN(scTransferTax(sc)) }}</b></span></dd>
                <dt>지방세</dt>
                <dd><em>사업소득세 × {{ scLocalTaxRate(sc) }}%</em><span>{{ fmtN(scTransferTax(sc)) }} × {{ scLocalTaxRate(sc) }}% = <b>{{ fmtN(scLocalTax(sc)) }}</b></span></dd>
                <dt>세후 순이익<small>매도 수익</small></dt>
                <dd><em>사업소득금액 − 사업소득세 − 지방세</em><span>{{ fmtN(scGain(sc)) }} − {{ fmtN(scTransferTax(sc)) }} − {{ fmtN(scLocalTax(sc)) }} = <b>{{ fmtN(scAfterTaxProfit(sc)) }}</b></span></dd>
                <dt>실투자금</dt>
                <dd><em>입찰가 − 대출 + 필요경비합계</em><span>{{ fmtN(scBid(sc)) }} − {{ fmtN(sc.cost.loanAmount ?? 0) }} + {{ fmtN(scTotalCosts(sc)) }} = <b>{{ fmtN(scNetInvestment(sc)) }}</b></span></dd>
                <dt>수익률</dt>
                <dd><em>세후 순이익 ÷ 실투자금 × 100</em><span>{{ fmtN(scAfterTaxProfit(sc)) }} ÷ {{ fmtN(scNetInvestment(sc)) }} × 100 = <b>{{ formatPct(scAfterTaxRate(sc)) }}</b></span></dd>
              </dl>
            </section>
            <section :class="['bida-auto', { folded: profFold.auto }]"><button type="button" class="bida-fold" :aria-expanded="!profFold.auto" :aria-label="profFold.auto ? '펼치기' : '접기'" :data-tip="profFold.auto ? '펼치기' : '접기'" @click="toggleProfFold('auto')"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="profFold.auto ? 'm6 9 6 6 6-6' : 'm6 15 6-6 6 6'" /></svg></button>
              <h3 class="bida-h">자동 적용 항목</h3>
              <ul>
                <li>취득세 · 법무비(채권) — 입찰가의 {{ fmtPctPlain(scAcqPct(sc)) }}% · {{ fmtPctPlain(scLegalPct(sc)) }}%, 입찰가가 바뀌면 따라 계산</li>
                <li>중도상환 · 이자 — 대출금 기준, 이자는 연이율의 3개월분</li>
                <li>사업소득세 — 매매사업자(종합소득세) 기준, 사업소득금액 구간별 세율 · 누진공제 자동</li>
                <li>지방세 — 사업소득세의 {{ scLocalTaxRate(sc) }}%</li>
              </ul>
              <p class="todo">보유주택 수 · 규제지역에 따른 취득세, 낙찰가 구간별 인지 · 채권은 준비 중입니다</p>
            </section>
          </div>
          </template>
        </section>

      </template>

      <template v-if="activeTab === 'verify' && webEmbed">
        <!-- 경매사례 — 인근 매각사례. 동일지번은 손품+현장 급매가로 옮겼다 -->
        <section class="adp-card">
          <header class="adp-card-head" @click="toggleSection('cases')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M5 7h14M7 7l-4 7h8zM17 7l-4 7h8z"/></svg>경매사례</h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('cases') }]" alt="" />
          </header>
          <div v-if="!isCollapsed('cases')">
            <!-- 인근 매각사례 -->
            <div class="adp-mkt-block">
              <div class="adp-mkt-block-head">
                <span class="t">인근 매각사례 <span class="adp-head-note">{{ auction?.address?.split(' ').slice(0, 3).join(' ') || '' }} {{ auction?.propertyType || '' }}</span></span>
              </div>
              <table v-if="nearBidRows.length > 0" class="adp-table adp-cases-table">
                <colgroup>
                  <col style="width: 24%" />
                  <col />
                  <col style="width: 22%" />
                  <col style="width: 26%" />
                </colgroup>
                <thead>
                  <tr>
                    <th class="c">구분</th>
                    <th class="c">평균감정가<br>평균매각가</th>
                    <th class="c">입찰인원<br>매각가율</th>
                    <th class="c">예상매각가</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(r, i) in nearBidRows" :key="i">
                    <td class="c">{{ r.saleInfo }}</td>
                    <td class="c pre"><span>{{ r.appraisal }}</span><span v-if="r.minimum" class="adp-line2">{{ r.minimum }}</span></td>
                    <td class="c pre"><span>{{ r.winning }}</span><span v-if="r.rate" class="adp-line2 b-blue">{{ r.rate }}</span></td>
                    <td class="c"><strong>{{ r.expectedWinning }}</strong></td>
                  </tr>
                </tbody>
              </table>
              <p v-else class="adp-empty">매각사례 데이터 없음</p>
            </div>

          </div>
        </section>

        <!-- 해당물건 실거래가 — PDF 분석 자료 -->
        <section class="adp-card">
          <header class="adp-card-head" @click="toggleSection('casePrice')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17 9.5 10.5l4 4L21 7"/><path d="M15 7h6v6"/></svg>경매지번 실거래가</h2>
            <span v-if="caseTradeUpdatedAt" class="adp-update-time">UPDATE {{ caseTradeUpdatedAt }}</span>
            <button
              type="button"
              class="adp-refresh-btn"
              aria-label="실거래가 다시 읽기"
              title="필터를 풀고 실거래가를 다시 읽는다"
              @click.stop="refreshCaseTrades"
            >⟳</button>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('casePrice') }]" alt="" />
          </header>
          <div v-if="!isCollapsed('casePrice')">
            <div class="adp-trade-summary cols3">
              <div class="adp-trade-sum-card">
                <small><span class="adp-sum-key">{{ recentSaleTradeYm }}</span> 실거래가</small>
                <span class="adp-sum-value">
                  <strong>{{ formatWonSimple(recentSaleTradePrice) }}</strong>
                </span>
              </div>
              <div class="adp-trade-sum-card">
                <small>평당가</small>
                <span class="adp-sum-value">
                  <strong>{{ formatWonSimple(recentSaleTradePyeong) }}</strong>
                </span>
              </div>
              <div class="adp-trade-sum-card">
                <small>{{ tradeCountLabel }}</small>
                <span class="adp-sum-value"><strong>{{ tradeCountValue }}건</strong></span>
              </div>
            </div>

            <div class="adp-trade-filter-row">
              <div class="adp-trade-tabs">
                <button :class="['adp-trade-tab','t-all',  { active: tradeFilter === 'all' }]" @click="tradeFilter = 'all'">전체 ({{ mergedCounts.all }})</button>
                <button :class="['adp-trade-tab','t-buy',  { active: tradeFilter === '매매' }]" @click="tradeFilter = '매매'">매매 ({{ mergedCounts.매매 }})</button>
                <button :class="['adp-trade-tab','t-jeon', { active: tradeFilter === '전세' }]" @click="tradeFilter = '전세'">전세 ({{ mergedCounts.전세 }})</button>
                <button :class="['adp-trade-tab','t-wol',  { active: tradeFilter === '월세' }]" @click="tradeFilter = '월세'">월세 ({{ mergedCounts.월세 }})</button>
              </div>
            </div>
              <div class="adp-trade-selects">
                <select v-model="tradeAreaFilter" class="adp-select-sm">
                  <option value="">전체면적(㎡/평)</option>
                  <option v-for="opt in tradeAreaOptions" :key="opt" :value="opt">{{ areaTextWithPyeong(opt) }}</option>
                </select>
                <select v-model="tradeYearFilter" class="adp-select-sm">
                  <option value="">거래년도</option>
                  <option v-for="opt in tradeYearOptions" :key="opt" :value="opt">{{ opt }}</option>
                </select>
              </div>
              <div class="adp-sp-bar">
                <span class="adp-sp-lab">단지전체 (국토부) <em>최근 {{ PLACE_HISTORY_YEARS }}년</em></span>
                <strong v-if="samePlaceLoading" class="adp-sp-cnt">조회중…</strong>
                <strong v-else-if="shownTradeRows.length > 0" class="adp-sp-cnt">{{ shownTradeRows.length }}건</strong>
                <span v-if="emptyTabNote" class="adp-sp-none">{{ emptyTabNote }}</span>
                <span class="adp-sp-fill" />
                <button
                  v-if="!samePlaceLoading && samePlaceMissed > 0"
                  type="button"
                  class="adp-sp-again"
                  :title="`${samePlaceMissed}개월치를 받지 못했습니다`"
                  @click="loadSamePlaceTrades(true)"
                >다시 조회</button>
              </div>
              <p v-if="samePlaceError" class="adp-sp-err">{{ samePlaceError }}</p>
              <table v-if="shownTradeRows.length > 0" class="adp-table adp-trade-table">
                <colgroup>
                  <col style="width: 21%" /><col style="width: 20%" /><col style="width: 24%" /><col style="width: 23%" /><col style="width: 12%" />
                </colgroup>
                <thead>
                  <tr><th class="adp-trade-kind">구분</th><th>계약일</th><th>거래금액</th><th>전용(㎡/평)</th><th class="adp-trade-floor">층</th></tr>
                </thead>
                <tbody>
                  <tr v-for="(r, i) in shownTradeRows" :key="`m${i}`">
                    <td :class="['adp-trade-type', tradeTypeClass(r.kind === '직거래' ? '매매' : r.kind), { 'adp-sp-direct': r.kind === '직거래' }]">
                      <button
                        v-if="canSendTrade(r)"
                        type="button"
                        class="adp-send-btn"
                        aria-label="매매 실거래가로 보내기"
                        @click.stop="sendTradePriceToMarket(r)"
                      >
                        <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
                          <path d="m3 11 18-8-8 18-2-7z" />
                        </svg>
                      </button>
                      <button
                        v-else-if="canSendJeonse(r)"
                        type="button"
                        class="adp-send-btn"
                        aria-label="전세 실거래가로 보내기"
                        @click.stop="sendJeonseToMarket(r)"
                      >
                        <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
                          <path d="m3 11 18-8-8 18-2-7z" />
                        </svg>
                      </button>
                      <span v-else class="adp-send-gap" />
                      {{ r.kind }}
                    </td>
                    <td>{{ r.contractDate || '-' }}</td>
                    <td>{{ r.amount }}</td>
                    <td>{{ areaWithPyeong(r.areaM2) }}</td>
                    <td class="adp-trade-floor">{{ r.floor || '-' }}층</td>
                  </tr>
                </tbody>
              </table>
          </div>
        </section>

        <!-- 실거래가 조건식 분석 — 국토부 API를 조건으로 걸러 본다 -->
        <section class="adp-card">
          <header class="adp-card-head" @click="toggleSection('trades')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="7" y1="12" x2="17" y2="12"/><line x1="10" y1="18" x2="14" y2="18"/></svg>실거래가 조건분석</h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('trades') }]" alt="" />
          </header>
          <div v-if="!isCollapsed('trades')">
            <div class="adp-trade-summary cols3">
              <div class="adp-trade-sum-card">
                <small>실거래가 평균</small>
                <span class="adp-sum-value">
                  <strong>{{ formatWonSimple(publicTradeAvg) }}</strong>
                </span>
              </div>
              <div class="adp-trade-sum-card">
                <small>평당가 평균</small>
                <span class="adp-sum-value">
                  <strong>{{ formatWonSimple(publicTradePyeongAvg) }}</strong>
                </span>
              </div>
              <div class="adp-trade-sum-card">
                <small><span v-if="publicRangeNote" class="adp-sum-key">{{ publicRangeNote }}</span> 총 거래건수</small>
                <span class="adp-sum-value"><strong>{{ filteredPublicTradeRows.length }}건</strong></span>
              </div>
            </div>

            <!-- 분포 내비게이터 — 누르면 아래 조건이 그 구간으로 채워진다 -->
            <div v-if="navBaseRows.length > 0" class="adp-nav-dist">
              <div class="adp-nav-line">
                <span class="adp-nav-key">평형</span>
                <button
                  v-for="b in navPyeongBuckets"
                  :key="b.key"
                  type="button"
                  :class="['adp-nav-chip', { top: b.key === navPyeongTop, on: navActive.pyeong === b.key }]"
                  @click="pickNavPyeong(b.key)"
                >
                  <small>{{ b.label }}</small>
                  <strong>{{ b.count }}<em>건</em></strong>
                </button>
              </div>
              <div class="adp-nav-line">
                <span class="adp-nav-key">층</span>
                <button
                  v-for="b in navFloorBuckets"
                  :key="b.key"
                  type="button"
                  :class="['adp-nav-chip', { top: b.key === navFloorTop, on: navActive.floor === b.key }]"
                  @click="pickNavFloor(b.key)"
                >
                  <small>{{ b.label }}</small>
                  <strong>{{ b.count }}<em>건</em></strong>
                </button>
              </div>
              <div class="adp-nav-line">
                <span class="adp-nav-key">연식</span>
                <button
                  v-for="b in navYearBuckets"
                  :key="b.key"
                  type="button"
                  :class="['adp-nav-chip', { top: b.key === navYearTop, on: navActive.year === b.key }]"
                  @click="pickNavYear(b.key)"
                >
                  <small>{{ b.label }}</small>
                  <strong>{{ b.count }}<em>건</em></strong>
                </button>
              </div>
            </div>

              <div class="adp-pub-filter">
                <div class="adp-pub-row">
                  <label class="adp-pub-cell span2">
                    <span>기간선택</span>
                    <span class="adp-pub-months">
                      <button
                        v-for="m in [1, 3, 6, 12]"
                        :key="m"
                        type="button"
                        :class="['adp-pub-month-btn', { on: pubMonthPreset === m }]"
                        @click="setPubMonths(m)"
                      >{{ m }}개월</button>
                    </span>
                  </label>
                </div>
                <div class="adp-pub-row">
                  <label class="adp-pub-cell">
                    <span>시작일자</span>
                    <button type="button" class="adp-pub-input adp-pub-date" @click="pubDateTarget = 'start'">
                      {{ publicStartDate || '선택' }}
                    </button>
                  </label>
                  <label class="adp-pub-cell">
                    <span>종료일자</span>
                    <button type="button" class="adp-pub-input adp-pub-date" @click="pubDateTarget = 'end'">
                      {{ publicEndDate || '선택' }}
                    </button>
                  </label>
                </div>
                <div class="adp-pub-row">
                  <label class="adp-pub-cell">
                    <span>최소면적</span>
                    <span class="adp-pub-unit">
                      <input v-model="pubMinPyeong" class="adp-pub-input" inputmode="decimal" placeholder="전체" /><em>평</em>
                    </span>
                  </label>
                  <label class="adp-pub-cell">
                    <span>최대면적</span>
                    <span class="adp-pub-unit">
                      <input v-model="pubMaxPyeong" class="adp-pub-input" inputmode="decimal" placeholder="전체" /><em>평</em>
                    </span>
                  </label>
                </div>
                <div class="adp-pub-row">
                  <label class="adp-pub-cell span2 years">
                    <span>건축년도</span>
                    <input v-model="publicMinBuildYear" class="adp-pub-input" inputmode="numeric" maxlength="4" placeholder="전체" />
                    <span class="adp-pub-tilde">~</span>
                    <input v-model="publicMaxBuildYear" class="adp-pub-input" inputmode="numeric" maxlength="4" placeholder="전체" />
                  </label>
                </div>
                <div class="adp-pub-row actions">
                  <button type="button" class="adp-pub-search" :disabled="fetchingPublicTrade" @click="searchPublicTrades">
                    <span class="adp-pub-search-main">
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                        <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
                      </svg><span>{{ fetchingPublicTrade ? '조회 중…' : (webEmbed ? '조회' : '검색') }}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    class="adp-pub-reset save"
                    title="지금 조건을 이 물건에 적어 둔다"
                    @click="savePublicFilters"
                  >
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" /><path d="M17 21v-8H7v8M7 3v5h8" />
                    </svg>저장
                  </button>
                  <button
                    type="button"
                    class="adp-pub-reset"
                    title="기간·면적·건축년도를 처음 상태로. 적어 둔 조건도 지운다"
                    @click="resetPublicFilters"
                  >
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M3 12a9 9 0 1 0 2.6-6.4" /><path d="M3 4v5h5" />
                    </svg>초기화
                  </button>
                </div>
              </div>
              <p v-if="publicTradeWarning" class="adp-pub-warn">일부 기간을 못 받아 건수가 실제보다 적을 수 있습니다 — {{ publicTradeWarning }}</p>
              <div v-if="publicRealTradeRows.length > 0" class="adp-pub-result">
                <div class="adp-pub-toggle-row">
                  <span class="adp-pub-result-title">
                    <strong>
                      검색리스트
                      <small v-if="publicTradeUpdatedAt" class="adp-pub-update">UPDATE {{ publicTradeUpdatedAt }}</small>
                    </strong>
                  </span>
                  <button type="button" class="adp-pub-toggle" @click="toggleTradeList">
                    실거래 <strong>{{ filteredPublicTradeRows.length.toLocaleString('ko-KR') }}</strong>건
                    <img :src="chevronDownIcon" :class="['adp-chev sm', { up: pubTableCollapsed }]" alt="" />
                  </button>
                  <button
                    type="button"
                    class="adp-pub-direct"
                    :disabled="filteredDirectRows.length === 0"
                    @click="toggleDirectList"
                  >
                    그중 직거래 <strong>{{ filteredDirectRows.length.toLocaleString('ko-KR') }}</strong>건
                    <img :src="chevronDownIcon" :class="['adp-chev sm', { up: pubDirectCollapsed }]" alt="" />
                  </button>
                  <button
                    type="button"
                    class="adp-pub-direct"
                    :disabled="filteredCancelledRows.length === 0"
                    @click="toggleCancelledList"
                  >
                    계약해제 <strong>{{ filteredCancelledRows.length }}</strong>건
                    <img :src="chevronDownIcon" :class="['adp-chev sm', { up: pubCancelledCollapsed }]" alt="" />
                  </button>
                </div>
                <div class="adp-pub-find">
                  <svg class="adp-pub-find-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
                    <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
                  </svg>
                  <input
                    v-model="pubSearch"
                    type="search"
                    class="adp-pub-find-input"
                    placeholder="계약일·금액·면적·건축년도·층·주소 검색..."
                    aria-label="검색리스트 안에서 찾기"
                  />
                  <small v-if="pubSearch.trim()" class="adp-pub-find-count">{{ pubSearchCount }}건</small>
                  <button v-if="pubSearch" type="button" class="adp-pub-find-x" aria-label="검색어 지우기" @click="pubSearch = ''">×</button>
                </div>
                <div v-if="!pubDirectCollapsed && filteredDirectRows.length > 0" class="adp-pub-direct-list">
                  <p class="adp-pub-direct-note">시세와 동떨어진 경우가 많아 집계에서 뺐습니다.</p>
                  <table class="adp-table adp-pub-table">
                    <colgroup>
                      <col style="width: 17%" />
                      <col style="width: 19%" />
                      <col style="width: 17%" />
                      <col style="width: 13%" />
                      <col style="width: 9%" />
                      <col style="width: 25%" />
                    </colgroup>
                    <thead>
                      <tr>
                        <th>계약일</th><th>거래금액</th><th>전용㎡/평</th><th>건축</th><th>층</th><th>주소</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="(r, i) in shownDirectRows" :key="`d${i}`">
                        <td>{{ r.contractDate || '-' }}</td>
                        <td>{{ formatWonSimple(r.price) }}</td>
                        <td class="adp-area-cell">
                          <span>{{ areaWithPyeong(r.areaM2) }}</span>
                          <small v-if="normalizeHouseType(r.houseType)">{{ normalizeHouseType(r.houseType) }}</small>
                        </td>
                        <td class="adp-pub-year">
                          <span>{{ r.buildYear || '-' }}</span>
                          <small v-if="r.buildYear">{{ buildYearAge(r.buildYear) }}</small>
                        </td>
                        <td>{{ r.floor || '-' }}</td>
                        <td class="adp-pub-addr">
                          <div class="adp-pub-addr-in">
                            <span class="adp-pub-addr-txt" @mouseenter="addrEnter(rowAddress(r), $event)" @mouseleave="addrLeave()" @click.stop="toggleAddrTip(rowAddress(r), $event)">{{ rowAddress(r) }}</span>
                            <button type="button" class="adp-copy-btn" aria-label="주소 복사" @click.stop="copyAddressText(rowAddress(r))">
                              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <rect x="8" y="8" width="13" height="13" rx="2" />
                                <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
                              </svg>
                            </button>
                          </div>
                        </td>
                      </tr>
                      <tr v-if="shownDirectRows.length === 0">
                        <td colspan="6" class="adp-pub-empty-row">검색어에 맞는 거래가 없습니다.</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div v-if="!pubCancelledCollapsed && filteredCancelledRows.length > 0" class="adp-pub-direct-list">
                  <p class="adp-pub-direct-note">계약이 해제된 거래라 집계에서 뺐습니다.</p>
                  <table class="adp-table adp-pub-table">
                    <colgroup>
                      <col style="width: 17%" />
                      <col style="width: 19%" />
                      <col style="width: 17%" />
                      <col style="width: 13%" />
                      <col style="width: 9%" />
                      <col style="width: 25%" />
                    </colgroup>
                    <thead>
                      <tr>
                        <th>계약일</th><th>거래금액</th><th>전용㎡/평</th><th>건축</th><th>층</th><th>주소</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="(r, i) in shownCancelledRows" :key="`c${i}`">
                        <td>{{ r.contractDate || '-' }}</td>
                        <td>{{ formatWonSimple(r.price) }}</td>
                        <td class="adp-area-cell">
                          <span>{{ areaWithPyeong(r.areaM2) }}</span>
                          <small v-if="normalizeHouseType(r.houseType)">{{ normalizeHouseType(r.houseType) }}</small>
                        </td>
                        <td class="adp-pub-year">
                          <span>{{ r.buildYear || '-' }}</span>
                          <small v-if="r.buildYear">{{ buildYearAge(r.buildYear) }}</small>
                        </td>
                        <td>{{ r.floor || '-' }}</td>
                        <td class="adp-pub-addr">
                          <div class="adp-pub-addr-in">
                            <span class="adp-pub-addr-txt" @mouseenter="addrEnter(rowAddress(r), $event)" @mouseleave="addrLeave()" @click.stop="toggleAddrTip(rowAddress(r), $event)">{{ rowAddress(r) }}</span>
                            <button type="button" class="adp-copy-btn" aria-label="주소 복사" @click.stop="copyAddressText(rowAddress(r))">
                              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <rect x="8" y="8" width="13" height="13" rx="2" />
                                <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
                              </svg>
                            </button>
                          </div>
                        </td>
                      </tr>
                      <tr v-if="shownCancelledRows.length === 0">
                        <td colspan="6" class="adp-pub-empty-row">검색어에 맞는 거래가 없습니다.</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
              <div v-if="publicRealTradeRows.length > 0 && pubDirectCollapsed && pubCancelledCollapsed" :class="['adp-pub-table-wrap', { 'dd-open': !!activePubCol }]" @click.self="closePubColMenu">
                <table class="adp-table adp-pub-table">
                  <colgroup>
                    <col style="width: 17%" />
                    <col style="width: 19%" />
                    <col style="width: 17%" />
                    <col style="width: 13%" />
                    <col style="width: 9%" />
                    <col style="width: 25%" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th v-for="col in PUB_COLS" :key="col">
                        <div class="adp-pub-th">
                          <span>{{ PUB_COL_LABELS[col] }}</span>
                          <button type="button" :class="['adp-pub-th-btn', { active: isPubColActive(col) }]" @click="togglePubColMenu(col, $event)">▼</button>
                          <ul v-if="activePubCol === col" class="adp-pub-dd" @click.stop>
                            <li class="adp-pub-dd-actions">
                              <button type="button" @click="selectAllPubCol(col)">전체 선택</button>
                              <button type="button" @click="clearAllPubCol(col)">전체 해제</button>
                              <button type="button" class="adp-pub-dd-apply" @click="applyPubColFilter(col)">적용</button>
                            </li>
                            <li
                              v-for="v in pubColUniqueValues[col]"
                              :key="v"
                              class="adp-pub-dd-item"
                              @click="togglePubColValue(col, v)"
                            >
                              <input type="checkbox" :checked="isPubColChecked(col, v)" @click.stop="togglePubColValue(col, v)" />
                              <span>{{ v }}</span>
                            </li>
                          </ul>
                        </div>
                      </th>
                    </tr>
                  </thead>
                  <tbody v-if="!pubTableCollapsed">
                    <tr v-for="(r, i) in shownPubRows" :key="i">
                      <td>{{ r.contractDate || '-' }}</td>
                      <td>{{ formatWonSimple(r.price) }}</td>
                      <td class="adp-area-cell">
                        <span>{{ areaWithPyeong(r.areaM2) }}</span>
                        <small v-if="normalizeHouseType(r.houseType)">{{ normalizeHouseType(r.houseType) }}</small>
                      </td>
                      <td class="adp-pub-year">
                        <span>{{ r.buildYear || '-' }}</span>
                        <small v-if="r.buildYear">{{ buildYearAge(r.buildYear) }}</small>
                      </td>
                      <td>{{ r.floor || '-' }}</td>
                      <td class="adp-pub-addr">
                        <div class="adp-pub-addr-in">
                        <span class="adp-pub-addr-txt" @mouseenter="addrEnter(rowAddress(r), $event)" @mouseleave="addrLeave()" @click.stop="toggleAddrTip(rowAddress(r), $event)">{{ rowAddress(r) }}</span>
                        <button type="button" class="adp-copy-btn" aria-label="주소 복사" @click.stop="copyAddressText(rowAddress(r))">
                          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <rect x="8" y="8" width="13" height="13" rx="2" />
                            <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
                          </svg>
                        </button>
                        </div>
                      </td>
                    </tr>
                    <tr v-if="shownPubRows.length === 0">
                      <td colspan="6" class="adp-pub-empty-row">{{ pubSearch.trim() ? '검색어에 맞는 거래가 없습니다.' : '필터 조건에 맞는 거래가 없습니다.' }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <!-- '데이터 없음'은 자료가 정말 없을 때만 — 직거래를 펼쳐 표를 숨긴 경우와 섞이지 않게 조건을 따로 둔다 -->
              <p v-if="publicRealTradeRows.length === 0 && fetchingPublicTrade" class="adp-empty">주변 실거래가 조회 중…</p>
              <p v-else-if="publicRealTradeRows.length === 0" class="adp-empty">주변 실거래가 데이터 없음</p>
          </div>
        </section>
      </template>


      <template v-if="activeTab === 'rights'">
        <!-- 앱 — 서류 올리기(매각물건명세서 PDF 하나) · 권리분석 결과(요약 · 권리·세입자 · 확인할일). 웹 권리분석 결과와 같은 내용(시안 rights-mock, 2026-11-09).
             올리기 · 분석 · 저장은 아래 웹 카드와 같은 함수를 쓴다(명세서는 extraPhotos['doc.saleSpec']) -->
        <RightsPanel
          v-if="!webEmbed"
          :ai="rightsAi"
          :spec-entry="extraList('doc.saleSpec')[0] ?? ''"
          :spec-name="extraList('doc.saleSpec')[0] ? (isPdfEntry(extraList('doc.saleSpec')[0]) ? (docPdfBusy === extraList('doc.saleSpec')[0] ? '여는 중…' : pdfNameOf(extraList('doc.saleSpec')[0])) : '사진 보기') : ''"
          :spec-is-pdf="!!extraList('doc.saleSpec')[0] && isPdfEntry(extraList('doc.saleSpec')[0])"
          :busy="rightsAiBusy"
          :sec="rightsAiSec"
          :err="rightsAiErr || extraErr['doc.saleSpec'] || ''"
          :used-text="auction?.rightsAi ? `${rightsAi?.usedDocs.length ?? 0}장으로 분석 · ${aiAskedAtText}` : ''"
          @pick="pickPhotoFor('x:doc.saleSpec')"
          @drop="onDocDrop($event, 'doc.saleSpec')"
          @remove="removeExtraAt('doc.saleSpec', 0)"
          @open="isPdfEntry(extraList('doc.saleSpec')[0]) ? openDocPdf(extraList('doc.saleSpec')[0]) : openLightbox(photoSrc(extraList('doc.saleSpec')[0]))"
          @start="auction?.rightsAi ? onAiHeadClick() : requestRightsAi()"
          @cancel="cancelRightsAi"
        />
        <!-- AI 분석 요청 — 서류 다섯 칸(건물등기·매물명세·현황조사·세대열람·송달내역).
             칸을 누르면 파일을 고르고, 끌어다 놓아도 올라간다. 각 칸은 extraPhotos['doc.*'] 에 담는다.
             웹만 — 웹 권리분석 결과(selected.src.html)가 이 카드의 칸을 읽고 눌러 쓴다(화면에선 감춘다). 앱은 위 RightsPanel -->
        <section v-if="webEmbed" class="adp-card">
          <header class="adp-card-head" @click="!webEmbed && toggleSection('rightsPhotos')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M19 15l.8 1.9 1.9.8-1.9.8L19 20.4l-.8-1.9-1.9-.8 1.9-.8z"/></svg>AI 분석 요청<PhotoCountMark :n="photoAreaCount('rightsPhotos')" /></h2>
            <!-- 웹은 접기 화살표 대신 분석 단추를 머리 오른쪽에 둔다. 몇 장으로 언제 분석했는지는 그 왼쪽에 -->
            <span v-if="auction?.rightsAi && !rightsAiBusy" class="adp-ai-used">{{ rightsAi?.usedDocs.length ?? 0 }}장으로 분석 · {{ aiAskedAtText }}</span>
            <button
              v-if="webEmbed"
              type="button"
              :class="['adp-ai-start', 'adp-ai-head', { done: !!auction?.rightsAi && !rightsAiBusy }]"
              :disabled="rightsAiBusy"
              @click.stop="onAiHeadClick"
            >{{ rightsAiBusy ? '분석 중…' : (auction?.rightsAi ? 'AI 권리분석 완료' : 'AI 권리분석 시작') }}</button>
            <img v-else :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('rightsPhotos') }]" alt="" />
          </header>
          <div v-if="webEmbed || !isCollapsed('rightsPhotos')">
            <div :class="['adp-docs', { 'is-app': !webEmbed }]">
              <div v-for="b in shownDocBoxes" :key="b.key" class="adp-doc">
                <!-- 이름 줄은 두지 않는다(앱·웹) — 입력 칸 안 아이콘과 안내글('건물등기 링크 또는 이미지 Ctrl+V')이 제목 노릇을 한다 -->
                <div class="adp-plan-row adp-doc-in has-ico">
                  <!-- 이름 줄 대신 입력 칸 안 왼쪽에 서류 아이콘 -->
                  <svg class="adp-doc-in-ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" v-html="b.icon" />
                  <input
                    v-model="extraInput[b.key]"
                    :placeholder="`${b.label} 링크 또는 이미지 Ctrl+V`"
                    title="링크는 엔터, 이미지는 붙여넣기"
                    class="adp-input"
                    @keydown.enter.prevent="addExtraUrl(b.key)"
                    @paste="pasteImageInto($event, `x:${b.key}`)"
                  />
                </div>
                <div v-if="extraList(b.key).length > 0 && isPdfEntry(extraList(b.key)[0])" class="adp-doc-box has pdf" role="button" tabindex="0" :title="pdfNameOf(extraList(b.key)[0])" @click="openDocPdf(extraList(b.key)[0])" @keydown.enter.prevent="openDocPdf(extraList(b.key)[0])">
                  <b class="adp-doc-pdf-tag">PDF</b>
                  <span class="adp-doc-pdf-name">{{ docPdfBusy === extraList(b.key)[0] ? '여는 중…' : pdfNameOf(extraList(b.key)[0]) }}</span>
                  <button type="button" class="adp-doc-x" :aria-label="`${b.label} 지우기`" @click.stop="removeExtraAt(b.key, 0)">×</button>
                </div>
                <div v-else-if="extraList(b.key).length > 0" class="adp-doc-box has">
                  <a v-if="brokenImages[extraList(b.key)[0]]" class="adp-doc-link" :href="photoSrc(extraList(b.key)[0])" target="_blank" rel="noopener">🔗 링크 열기</a>
                  <img v-else :src="photoSrc(extraList(b.key)[0])" :alt="b.label" @click="openLightbox(photoSrc(extraList(b.key)[0]))" @error="onImageError(extraList(b.key)[0])" />
                  <button type="button" class="adp-doc-x" :aria-label="`${b.label} 지우기`" @click.stop="removeExtraAt(b.key, 0)">×</button>
                </div>
                <div
                  v-else
                  :class="['adp-doc-box', { over: docDropKey === b.key }]"
                  role="button"
                  tabindex="0"
                  :aria-label="`${b.label} 파일 고르기`"
                  @click="pickPhotoFor(`x:${b.key}`)"
                  @keydown.enter.prevent="pickPhotoFor(`x:${b.key}`)"
                  @dragover.prevent="docDropKey = b.key"
                  @dragleave="docDropKey = ''"
                  @drop.prevent="onDocDrop($event, b.key)"
                >
                  <span class="adp-doc-ic">📂</span>
                  <span>파일 선택 또는<br />드래그 앤 드롭</span>
                </div>
                <p v-if="extraErr[b.key]" class="adp-plan-err">{{ extraErr[b.key] }}</p>
              </div>
            </div>
            <!-- 서류를 올린 뒤 누르는 자리 — 칸 가운데에 크게 세운다 -->
            <div v-if="!webEmbed" class="adp-ai-start-row">
              <button
                type="button"
                :class="['adp-ai-start', { done: !!auction?.rightsAi && !rightsAiBusy }]"
                :disabled="rightsAiBusy || !!auction?.rightsAi"
                :title="rightsAiBusy ? '분석하고 있습니다' : (auction?.rightsAi ? '이미 분석했습니다 — 오른쪽에서 다시 받을 수 있습니다' : '올려 둔 서류로 권리분석을 받습니다')"
                @click="requestRightsAi"
              >{{ rightsAiBusy ? '분석 중…' : (auction?.rightsAi ? 'AI 권리분석 완료' : 'AI 권리분석 시작') }}</button>
              <button
                v-if="auction?.rightsAi && !rightsAiBusy"
                type="button"
                class="adp-ai-again"
                title="올려 둔 서류로 권리분석을 다시 받습니다"
                @click="requestRightsAi"
              >다시 분석하기</button>
            </div>
            <!-- 분석 상태 — 못 했으면 까닭, 했으면 무엇을 보고 언제 했는지 -->
            <p v-if="rightsAiErr" class="adp-plan-err">{{ rightsAiErr }}</p>
            <p v-else-if="rightsAiBusy" class="adp-doc-old">서류를 읽고 있습니다 — 서류가 많으면 2~3분 걸립니다.</p>
            <template v-else-if="auction?.rightsAi">
              <!-- '○장으로 분석 · 날짜' 는 카드 머리 오른쪽에 선다 (앱·웹) -->
              <p v-if="rightsAi?.missingDocs.length" class="adp-ai-missing">
                이 서류까지 올리면 더 정확해집니다 — {{ rightsAi.missingDocs.join(' · ') }}
              </p>
            </template>
            <!-- 전에 '서류사진'으로 올려 둔 사진 — 있을 때만 그대로 보인다 -->
            <template v-if="rightsDocList.length > 0">
              <p class="adp-doc-old">이전 서류사진</p>
              <PhotoGrid
                class="adp-pg"
                :items="rightsDocList"
                :src="photoSrc"
                :broken="brokenImages"
                alt="서류사진"
                @open="openLightbox"
                @error="onImageError"
                @remove="removeRightsDocAt"
                @add="pickPhotoFor('rightsDoc')"
              />
            </template>
          </div>
        </section>

        <!-- AI 권리분석 진단 — 권리분석 결과 및 안전성 진단. 말소기준권리·인수/말소 권리 수를 찾아 넣을 자리(값은 다음 단계에서 채운다).
             앱은 뺐다(2026-11-09) — 위 권리분석 결과가 대신한다 -->
        <section v-if="webEmbed" class="adp-card">
          <header class="adp-card-head" @click="toggleSection('rightsDiag')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>AI 권리분석 진단</h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('rightsDiag') }]" alt="" />
          </header>
          <div v-if="!isCollapsed('rightsDiag')">
            <!-- 상자 셋 — 모두 같은 꼴이다. 윗줄은 굵은 값, 아랫줄은 한 줄 설명
                 (말소기준권리는 접수일, 인수·소멸은 어떤 권리인지) -->
            <div class="adp-diag-boxes">
              <div class="adp-diag-box">
                <span class="adp-diag-k">말소기준권리</span>
                <b
                  :class="['adp-diag-v', 'adp-diag-name', { on: rightsDiag.baseRight }]"
                  :title="rightsAi ? [rightsAi.baseRight.holder, rightsAi.baseRight.rank, rightsAi.baseRight.evidence].filter(Boolean).join(' · ') : ''"
                >{{ rightsDiag.baseRight || '-' }}</b>
                <p v-if="rightsDiag.baseDate" class="adp-diag-sum">{{ rightsDiag.baseDate }}</p>
              </div>
              <div class="adp-diag-box">
                <span class="adp-diag-k">인수권리수</span>
                <b :class="['adp-diag-v', { on: rightsAi }]"><template v-if="rightsAi">{{ rightsAi.takeover.count }}<em class="adp-diag-unit">개</em></template><template v-else>-</template></b>
                <p v-if="rightsAi?.takeover.summary" class="adp-diag-sum">{{ diagSumText(rightsAi.takeover.summary) }}</p>
              </div>
              <div class="adp-diag-box">
                <span class="adp-diag-k">소멸권리수</span>
                <b :class="['adp-diag-v', { on: rightsAi }]"><template v-if="rightsAi">{{ rightsAi.extinguish.count }}<em class="adp-diag-unit">개</em></template><template v-else>-</template></b>
                <p v-if="rightsAi?.extinguish.summary" class="adp-diag-sum">{{ diagSumText(rightsAi.extinguish.summary) }}</p>
              </div>
              <div class="adp-diag-box">
                <span class="adp-diag-k">명도 난이도 예측</span>
                <b :class="['adp-diag-v', { on: evictDiag.level }]">{{ evictDiag.level || '-' }}</b>
              </div>
            </div>
            <!-- 상세 권리 분석 — 등기부 한 줄씩. 인수는 붉게 세운다 -->
            <template v-if="rightsRows.length">
              <p class="adp-sub-note adp-rows-cap">상세 권리 분석</p>
              <!-- 웹 — 넓은 칸이라 순위·권리 종류·권리자·채권액/내용·인수/소멸·비고를 제 칸에 하나씩 -->
              <table v-if="webEmbed" class="adp-table adp-rights-wide">
                <colgroup>
                  <col style="width: 10%" /><col style="width: 14%" /><col style="width: 18%" /><col style="width: 15%" /><col style="width: 10%" /><col />
                </colgroup>
                <thead><tr><th>순위</th><th>권리종류</th><th>권리자</th><th>채권금액</th><th>인수/소멸</th><th>비고</th></tr></thead>
                <tbody>
                  <tr v-for="(r, i) in rightsRows" :key="i" :class="r.status === '인수' ? 'tone-take' : ''">
                    <td>{{ r.rankText || '-' }}<small v-if="r.dateText" class="adp-rights-date">{{ r.dateText }}</small></td>
                    <td>{{ r.kind || '-' }}</td>
                    <td>{{ r.holder || '-' }}</td>
                    <td>{{ r.moneyText || '-' }}</td>
                    <td><b v-if="r.status === '인수'" class="adp-reg-take">인수</b><template v-else>소멸</template></td>
                    <td class="c-left">
                      <template v-if="r.webNoteLines.length">
                        <template v-for="(line, li) in r.webNoteLines" :key="li"><span
                          v-for="(pt, pi) in line"
                          :key="pi"
                          :class="{ 'adp-reg-base': pt.base }"
                        >{{ pt.text }}</span><br v-if="li < r.webNoteLines.length - 1" /></template>
                      </template>
                      <template v-else>-</template>
                    </td>
                  </tr>
                </tbody>
              </table>
              <table v-else class="adp-table adp-rights-table">
                <colgroup>
                  <col style="width: 20%" /><col /><col style="width: 22%" /><col style="width: 15%" />
                </colgroup>
                <thead><tr><th>순위</th><th>권리종류 · 내용</th><th>권리자</th><th>인수/소멸</th></tr></thead>
                <tbody>
                  <tr v-for="(r, i) in rightsRows" :key="i" :class="r.status === '인수' ? 'tone-take' : ''">
                    <td class="pre-line">{{ r.rank || '-' }}<br><small>{{ r.dateText }}</small></td>
                    <td>
                      <strong>{{ r.kind }}</strong>
                      <span v-if="r.amountText" class="b">{{ r.amountText }}</span>
                      <span v-if="r.noteLines.length" class="adp-desc adp-rows-note">
                        <template v-for="(line, li) in r.noteLines" :key="li"><span
                          v-for="(pt, pi) in line"
                          :key="pi"
                          :class="{ 'adp-reg-base': pt.base }"
                        >{{ pt.text }}</span><br v-if="li < r.noteLines.length - 1" /></template>
                      </span>
                    </td>
                    <td>{{ r.holder }}</td>
                    <td><b v-if="r.status === '인수'" class="adp-reg-take">인수</b><template v-else>소멸</template></td>
                  </tr>
                </tbody>
              </table>
            </template>

            <!-- 명도 난이도 — 상세 권리 분석과 같은 깊이의 작은 제목 아래, 근거·전략·조언 셋 -->
            <template v-if="rightsAi">
              <p class="adp-sub-note adp-rows-cap">AI 명도 난이도 분석</p>
              <!-- 웹 — 근거·전략·조언을 한 표로: 왼쪽 항목 이름, 오른쪽 내용 한 줄 (권리분석 (직접확인) 표와 같은 꼴) -->
              <table v-if="webEmbed" class="adp-table adp-rcheck-table adp-evict-table">
                <colgroup><col style="width: 140px" /><col /></colgroup>
                <tbody>
                  <tr v-for="n in EVICT_NOTES" :key="n.key">
                    <td class="adp-rcheck-label"><strong>{{ n.label }}</strong></td>
                    <td class="adp-rcheck-desc">{{ evictDiag[n.key] || '-' }}</td>
                  </tr>
                </tbody>
              </table>
              <div v-else class="adp-evict-notes">
                <div v-for="n in EVICT_NOTES" :key="n.key" class="adp-diag-box adp-evict-note">
                  <span class="adp-diag-k">{{ n.label }}</span>
                  <p :class="['adp-evict-text', { on: evictDiag[n.key] }]">{{ evictDiag[n.key] || '-' }}</p>
                </div>
              </div>
            </template>
          </div>
        </section>

        <!-- AI 리스크 분석 요약 — 걸리는 것을 한 줄씩. 없으면 카드도 서지 않는다 -->
        <section v-if="webEmbed && rightsAi && (rightsAi.risk.summary || rightsAi.risk.items.length)" class="adp-card">
          <header class="adp-card-head" @click="toggleSection('rightsRisk')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></svg>AI 리스크 분석 요약</h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('rightsRisk') }]" alt="" />
          </header>
          <div v-if="!isCollapsed('rightsRisk')" class="adp-conclude">
            <div class="adp-diag-box adp-evict-note">
              <span class="adp-diag-k">서류 및 현황 리스크</span>
              <p v-if="rightsAi.risk.summary" class="adp-evict-text on">{{ rightsAi.risk.summary }}</p>
              <ul v-if="rightsAi.risk.items.length" class="adp-diag-list take">
                <li v-for="(r, i) in rightsAi.risk.items" :key="i">{{ r }}</li>
              </ul>
            </div>
          </div>
        </section>

        <!-- AI 권리분석 결론 — 상자 하나 (값은 AI 분석 뒤 채움) -->
        <section v-if="webEmbed" class="adp-card">
          <header class="adp-card-head" @click="toggleSection('rightsConclusion')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg>AI 권리분석 결론</h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('rightsConclusion') }]" alt="" />
          </header>
          <div v-if="!isCollapsed('rightsConclusion')" class="adp-conclude">
            <div class="adp-diag-box adp-evict-note">
              <span class="adp-diag-k">결론</span>
              <p :class="['adp-evict-text', { on: rightsConclusion }]">{{ rightsConclusion || '-' }}</p>
            </div>
          </div>
        </section>

        <!-- 임차인현황 -->
        <section :class="['adp-card', { 'adp-app-o3': !webEmbed }]">
          <header class="adp-card-head" @click="toggleSection('registry')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><path d="M4 17h16"/></svg>건물등기<template v-if="webEmbed"> (직접확인)</template></h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('registry') }]" alt="" />
          </header>
          <div v-if="!isCollapsed('registry')">
            <p v-if="registryClaimAmount > 0" class="adp-sub-note">(채권합계금액 {{ formatMoney(registryClaimAmount) }}원)</p>
            <!-- 웹 — 건물등기 PDF 표와 같은 꼴: 순서 · 접수일 · 권리종류 · 권리자 · 채권금액 · 비고 · 소멸 -->
            <table v-if="webEmbed && registryRows.length > 0" class="adp-table adp-reg-pdf">
              <colgroup>
                <col style="width: 10%" /><col style="width: 14%" /><col style="width: 18%" /><col style="width: 15%" /><col style="width: 10%" /><col />
              </colgroup>
              <thead><tr><th>순서</th><th>권리종류</th><th>권리자</th><th>채권금액</th><th>인수/소멸</th><th>비고</th></tr></thead>
              <tbody>
                <tr v-for="(r, i) in registryRows" :key="i" :class="{ 'is-base': r.descParts.some((pt) => pt.base), 'tone-take': r.taken }">
                  <td>{{ r.order || '' }}<small v-if="r.date" class="adp-rights-date">{{ r.date.replace(/-/g, '.') }}</small></td>
                  <td>{{ r.kind }}</td>
                  <td>{{ r.holder }}</td>
                  <td>
                    <span v-if="regAmountParts(r.amount).label" class="c-amt-label">{{ regAmountParts(r.amount).label }}</span>
                    <span class="c-amt-num">{{ regAmountParts(r.amount).num }}</span>
                  </td>
                  <td><b v-if="r.taken" class="adp-reg-take">인수</b><template v-else>{{ r.extinct }}</template></td>
                  <td class="c-left pre-line"><span v-for="(pt, pi) in r.descParts" :key="pi" :class="{ 'adp-reg-base': pt.base }">{{ pt.text }}</span></td>
                </tr>
              </tbody>
            </table>
            <table v-else-if="registryRows.length > 0" class="adp-table adp-registry-table">
              <colgroup>
                <col style="width: 20%" /><col /><col style="width: 22%" /><col style="width: 15%" />
              </colgroup>
              <thead><tr><th>순위</th><th>권리종류 · 내용</th><th>권리자</th><th>인수/소멸</th></tr></thead>
              <tbody>
                <tr v-for="(r, i) in registryRows" :key="i" :class="[r.extinct === '소멸' ? 'tone-red' : '', { 'tone-take': r.taken }]">
                  <td class="pre-line">{{ r.order || '-' }}<br><small>{{ r.date.replace(/-/g, '.') }}</small></td>
                  <td>
                    <strong>{{ r.kind }}</strong>
                    <span v-if="r.amount" class="b">{{ r.amount }}</span>
                    <span v-if="r.desc" class="adp-desc pre-line"><span v-for="(pt, pi) in r.descParts" :key="pi" :class="{ 'adp-reg-base': pt.base }">{{ pt.text }}</span></span>
                  </td>
                  <td>{{ r.holder }}</td>
                  <td><b v-if="r.taken" class="adp-reg-take">인수</b><template v-else>{{ r.extinct }}</template></td>
                </tr>
              </tbody>
            </table>
            <p v-if="registryRows.some((r) => r.taken)" class="adp-base-note adp-reg-take-note">
              <b>인수</b> = 말소기준({{ tenantBaseDate }})보다 앞서 낙찰자가 떠안는 권리 — 앱이 날짜로 계산한 값입니다. 등기부로 꼭 확인하세요.
            </p>
            <p v-else-if="registryRows.length === 0" class="adp-empty">건물등기 정보 없음</p>
            <p v-if="registryWarning" class="adp-warn-banner">{{ registryWarning }}</p>

          </div>
        </section>

        <section :class="['adp-card', { 'adp-app-o4': !webEmbed }]">
          <header class="adp-card-head" @click="toggleSection('tenant')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/></svg>임차인현황<template v-if="webEmbed"> (직접확인)</template></h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('tenant') }]" alt="" />
          </header>
          <div v-if="!isCollapsed('tenant')">
          <p class="adp-base-note adp-tn-base">말소기준 <b class="adp-tn-date">{{ tenantBaseDate }}</b> · 배당종기 <b class="adp-tn-date">{{ tenantDistDate }}</b> · 소액기준 <b class="adp-tn-date">{{ tenantSmallDate }}</b></p>

          <!-- 임차인이 여럿이면 한 사람씩 제 상자에 담는다 — 한 통에 이어 붙이면 어느 줄이 누구 것인지 헷갈린다 -->
          <div
            :class="['adp-tn-box', { 'is-many': tenantCards.length > 1, 'is-web': webEmbed }]"
            :style="webEmbed ? { '--tn-cols': Math.min(Math.max(tenantCards.length, 3), 5) } : undefined"
          >
          <template v-if="tenantCards.length > 0">
            <section v-for="(tenant, i) in tenantCards" :key="i" class="adp-tn-one">
              <dl class="adp-base-rows adp-base-tenant">
                <div class="adp-base-row">
                  <dt>임차인<template v-if="tenantCards.length > 1"> {{ i + 1 }}</template></dt>
                  <dd><strong>{{ tenant.name || '-' }}</strong><span v-if="tenant.agency"> / {{ tenant.agency }}</span></dd>
                </div>
                <div class="adp-base-row">
                  <dt>보증금</dt>
                  <dd class="amt">{{ tenant.deposit || '-' }}</dd>
                </div>
                <div class="adp-base-row">
                  <dt>점유/기간</dt>
                  <dd class="adp-tn-dates">{{ tenantUsagePeriod(tenant.occupationPeriod) }}</dd>
                </div>
                <div class="adp-base-row">
                  <dt>전입 확정 배당</dt>
                  <dd :class="['adp-tn-dates', { 'pre-line': webEmbed }]">{{ webEmbed ? tenantDatesLines(tenant) : tenantDatesText(tenant) }}</dd>
                </div>
              </dl>
            </section>
          </template>
          <!-- 웹 — 임차인이 없으면 글 대신 빈 상자 하나 (칸 이름만, 값은 '-') -->
          <section v-else-if="webEmbed" class="adp-tn-one is-blank">
            <dl class="adp-base-rows adp-base-tenant">
              <div class="adp-base-row"><dt>임차인</dt><dd>-</dd></div>
              <div class="adp-base-row"><dt>보증금</dt><dd>-</dd></div>
              <div class="adp-base-row"><dt>점유/기간</dt><dd>-</dd></div>
              <div class="adp-base-row"><dt>전입 확정 배당</dt><dd class="adp-tn-dates pre-line">{{ tenantDatesLines({}) }}</dd></div>
            </dl>
          </section>
          <p v-else class="adp-empty">임차인 정보 없음</p>

          <p v-if="tenantWarnText" class="adp-base-warn">
            <img :src="alertIcon" alt="" class="adp-base-mini" />{{ tenantWarnText }}
          </p>

          <!-- PDF 임차인 현황의 '기타사항' 원문 -->
          <div v-if="tenantOtherNotes" class="adp-base-more">
            <button type="button" class="adp-note-toggle" @click="tenantNotesOpen = !tenantNotesOpen">
              <span>기타사항</span>
              <img :src="chevronDownIcon" :class="['adp-chev sm', { up: tenantNotesOpen }]" alt="" />
            </button>
            <p v-if="tenantNotesOpen" class="adp-base-note pre">{{ tenantOtherNotes }}</p>
          </div>
          </div>
          </div>
        </section>
        <!-- 앱 — 권리분석(직접확인)을 AI 분석(RightsPanel)보다 위에(order: -1, 2026-12-12 사용자). 웹 차례는 그대로 -->
        <section :class="['adp-card', { 'adp-app-o1': !webEmbed }]">
          <header class="adp-card-head" @click="toggleSection('rightsCheck')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 11 2 2 4-4"/></svg>권리분석 (직접확인)</h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('rightsCheck') }]" alt="" />
          </header>
          <div v-if="!isCollapsed('rightsCheck')">
            <table class="adp-table adp-rcheck-table">
              <colgroup>
                <col :style="{ width: webEmbed ? '140px' : '104px' }" />
                <col />
                <col style="width: 40px" />
              </colgroup>
              <tbody>
                <tr>
                  <td class="adp-rcheck-label"><strong>매각물건명세서</strong></td>
                  <td class="adp-rcheck-desc" colspan="2">
                    <!-- 기본 select는 펼친 목록과 닫힌 표시의 글자를 다르게 둘 수 없어 직접 만든다 -->
                    <div class="adp-rcase-dd">
                      <button type="button" :class="['adp-rcase-select', { picked: selectedRightsCase }]" @click="caseOpen = !caseOpen">
                        <span>{{ selectedRightsCase ? selectedRightsCase.title : '권리분석 케이스 선택' }}</span>
                        <span class="adp-rcase-caret">{{ caseOpen ? '▴' : '▾' }}</span>
                      </button>
                      <template v-if="caseOpen">
                        <div class="adp-rcase-backdrop" @click="caseOpen = false" />
                        <ul class="adp-rcase-list">
                          <li class="adp-rcase-item" @click="pickRightsCase('')">
                            <strong>권리분석 케이스 선택</strong>
                          </li>
                          <li
                            v-for="c in RIGHTS_CASES"
                            :key="c.id"
                            :class="['adp-rcase-item', { on: c.id === auction?.rightsCaseId }]"
                            @click="pickRightsCase(c.id)"
                          >
                            <strong>{{ c.title }}</strong>
                            <small>{{ c.summary }}</small>
                          </li>
                        </ul>
                      </template>
                    </div>
                    <p v-if="selectedRightsCase" class="adp-rcase-banner">{{ selectedRightsCase.summary }}</p>
                  </td>
                </tr>
                <tr v-for="item in RIGHTS_CHECK_ITEMS" :key="item.id">
                  <td class="adp-rcheck-label"><strong>{{ item.label }}</strong></td>
                  <td class="adp-rcheck-desc">{{ item.desc }}</td>
                  <td class="adp-rcheck-cell">
                    <input
                      type="checkbox"
                      class="adp-rcheck-box"
                      :checked="!!auction?.rightsChecks?.[item.id]"
                      @change="toggleRightsCheck(item.id, ($event.target as HTMLInputElement).checked)"
                    />
                  </td>
                </tr>
              </tbody>
            </table>

            <table class="adp-table adp-rcheck-table adp-rdoc-table">
              <colgroup>
                <col :style="{ width: webEmbed ? '140px' : '104px' }" />
                <col style="width: 30%" />
                <col />
                <col style="width: 40px" />
              </colgroup>
              <tbody>
                <tr v-for="item in RIGHTS_DOC_ITEMS" :key="item.id">
                  <td class="adp-rcheck-label"><strong>{{ item.label }}</strong></td>
                  <template v-if="item.dateId || item.lines">
                    <td class="adp-rdoc-note-cell" colspan="2">
                      <div
                        v-for="(ln, li) in shownDocLines(item)"
                        :key="li"
                        class="adp-rdoc-survey"
                        :style="{ gridTemplateColumns: docLineColumns(ln) }"
                      >
                        <template v-for="c in ln.cells" :key="c.id">
                          <span v-if="c.kind === 'label'" class="adp-rdoc-label">{{ c.placeholder }}</span>
                          <div v-else-if="c.wide && (c.kind === 'multi' || c.kind === 'pick')" class="adp-agency-multi adp-rdoc-multi wide">
                            <button
                              type="button"
                              class="adp-rdoc-input adp-agency-trigger"
                              @click="docMultiOpen = docMultiOpen === c.id ? '' : c.id"
                            >
                              <span :class="['txt', { ph: !rightsDocNote(c.id) }]">{{ docNoteList(c.id).map((x) => x.replace(/ /g, '\u00a0')).join(', ') || c.placeholder }}</span>
                              <span class="caret">▾</span>
                            </button>
                            <template v-if="docMultiOpen === c.id">
                              <div class="adp-agency-backdrop" @click="docMultiOpen = ''" />
                              <ul class="adp-agency-options">
                                <li
                                  v-for="opt in c.options"
                                  :key="opt"
                                  :class="['adp-agency-option', { on: docNoteList(c.id).includes(opt) }]"
                                  @click="c.kind === 'pick' ? pickDocNoteOption(c.id, opt) : toggleDocNoteOption(c.id, opt)"
                                >
                                  <span>{{ opt }}</span>
                                  <span v-if="docNoteList(c.id).includes(opt)" class="ck">✓</span>
                                </li>
                              </ul>
                            </template>
                          </div>
                          <button
                            v-else-if="c.kind === 'date'"
                            type="button"
                            :class="['adp-rdoc-input', 'adp-date-btn', 'date', { warn: docDateWarn(c.id) }]"
                            :title="docDateWarn(c.id) ? (c.id === 'doc.residents.date' ? '전입일이 발급일보다 늦습니다 — 날짜를 확인해 주세요' : '전입일이 조사일보다 늦습니다 — 날짜를 확인해 주세요') : undefined"
                            @click="docDatePickerId = c.id"
                          >
                            <!-- 웹은 연도 두 자리(26-05-11) — 한 줄 규칙, 남는 폭은 점유관계 칸에(2026-12-13) -->
                            <span :class="{ ph: !rightsDocNote(c.id) }">{{ rightsDocNote(c.id) ? (webEmbed ? String(rightsDocNote(c.id)).replace(/^20(\d\d)-/, '$1-') : rightsDocNote(c.id)) : c.placeholder }}</span>
                            <span class="adp-date-caret">▾</span>
                          </button>
                          <div v-else-if="c.kind === 'multi' || c.kind === 'pick'" class="adp-agency-multi adp-rdoc-multi">
                            <button
                              type="button"
                              class="adp-rdoc-input adp-agency-trigger"
                              @click="docMultiOpen = docMultiOpen === c.id ? '' : c.id"
                            >
                              <span :class="['txt', { ph: !rightsDocNote(c.id) }]">{{ docNoteList(c.id).map((x) => x.replace(/ /g, '\u00a0')).join(', ') || c.placeholder }}</span>
                              <span class="caret">▾</span>
                            </button>
                            <template v-if="docMultiOpen === c.id">
                              <div class="adp-agency-backdrop" @click="docMultiOpen = ''" />
                              <ul class="adp-agency-options">
                                <li
                                  v-for="opt in c.options"
                                  :key="opt"
                                  :class="['adp-agency-option', { on: docNoteList(c.id).includes(opt) }]"
                                  @click="c.kind === 'pick' ? pickDocNoteOption(c.id, opt) : toggleDocNoteOption(c.id, opt)"
                                >
                                  <span>{{ opt }}</span>
                                  <span v-if="docNoteList(c.id).includes(opt)" class="ck">✓</span>
                                </li>
                              </ul>
                            </template>
                          </div>
                          <input
                            v-else
                            class="adp-rdoc-input"
                            :placeholder="c.placeholder"
                            :value="rightsDocNote(c.id) || (c.autoOccupancy ? occupancyDefault : '')"
                            @input="setRightsDocNote(c.id, ($event.target as HTMLInputElement).value)"
                          />
                        </template>
                      </div>
                    </td>
                  </template>
                  <template v-else-if="item.noNote">
                    <td class="adp-rdoc-task-cell" colspan="2">
                      <span class="adp-rdoc-task">{{ item.task }}</span>
                    </td>
                  </template>
                  <template v-else-if="item.inlineNote">
                    <td class="adp-rdoc-note-cell" colspan="2">
                      <div class="adp-rdoc-survey">
                        <span class="adp-rdoc-task inline">{{ item.task }}</span>
                        <input
                          class="adp-rdoc-input"
                          placeholder="비고"
                          :value="rightsDocNote(item.id)"
                          @input="setRightsDocNote(item.id, ($event.target as HTMLInputElement).value)"
                        />
                      </div>
                    </td>
                  </template>
                  <template v-else>
                    <td class="adp-rdoc-task-cell">
                      <span class="adp-rdoc-task">{{ item.task }}</span>
                    </td>
                    <td class="adp-rdoc-note-cell">
                      <input
                        class="adp-rdoc-input"
                        placeholder="비고"
                        :value="rightsDocNote(item.id)"
                        @input="setRightsDocNote(item.id, ($event.target as HTMLInputElement).value)"
                      />
                    </td>
                  </template>
                  <td class="adp-rcheck-cell">
                    <input
                      type="checkbox"
                      class="adp-rcheck-box"
                      :checked="!!auction?.rightsChecks?.[item.id]"
                      @change="toggleRightsCheck(item.id, ($event.target as HTMLInputElement).checked)"
                    />
                  </td>
                </tr>
              </tbody>
            </table>
            <!-- 웹 — 권리분석 정리를 이 카드 맨 아래로 합친다(따로 있던 정리 카드는 웹에서 그리지 않는다) -->
            <div v-if="webEmbed" class="adp-rconc-body in-check">
              <p class="adp-rconc-h">권리분석 정리</p>
              <textarea
                class="adp-rconc-note"
                rows="4"
                placeholder="비고"
                :value="rightsDocNote(RIGHTS_CONC_ID)"
                @input="setRightsDocNote(RIGHTS_CONC_ID, ($event.target as HTMLTextAreaElement).value)"
              />
            </div>
          </div>
        </section>

        <!-- 권리분석 정리 — 앱은 권리분석 (직접확인) 바로 아래(adp-app-first, 2026-12-12 사용자).
             위의 표들을 보고 내린 판단을 한곳에 적어 둔다.
             표에 칸을 늘리는 대신 따로 둔 까닭은, 어느 한 항목이 아니라
             전부를 보고 쓰는 글이기 때문이다. -->
        <section v-if="!webEmbed" class="adp-card adp-app-o2">
          <header class="adp-card-head" @click="toggleSection('rightsConc')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3 7-7" /><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9" /></svg>권리분석 정리</h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('rightsConc') }]" alt="" />
          </header>
          <div v-if="!isCollapsed('rightsConc')" class="adp-rconc-body">
            <textarea
              class="adp-rconc-note"
              rows="4"
              placeholder="비고"
              :value="rightsDocNote(RIGHTS_CONC_ID)"
              @input="setRightsDocNote(RIGHTS_CONC_ID, ($event.target as HTMLTextAreaElement).value)"
            />
          </div>
        </section>

      </template>

      <!-- 본건사진 — 전경 + 평면도. 앱은 탭 위에 늘(권리분석의 서류 올리기처럼, 2026-11-13 사용자) -->
      <!-- 앱 — 임장조사에도 같은 카드를 현장조사(현장사진) 위에 둔다. 같은 사진 목록이라 손품조사와 저절로 맞는다(2026-12-12 사용자). 웹은 손품조사에만 -->
      <section v-if="auction && (activeTab === 'survey' || (!webEmbed && activeTab === 'field'))" class="adp-card">
        <header class="adp-card-head" @click="toggleSection('photos')">
          <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3l2-3h4l2 3h3a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="3.5"/></svg>본건사진 + 기타사진<PhotoCountMark :n="photoAreaCount('photos')" /></h2>
          <!-- 앱 — 제목 줄 오른쪽에 카메라 · 사진 추가 아이콘(웹 현장사진과 같은 꼴, 2026-12-12 사용자) -->
          <span v-if="!webEmbed" class="adp-head-icons">
            <button type="button" class="adp-head-icon-btn" aria-label="카메라로 찍기" @click.stop="pickPhotoFor('exterior', true)">
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3l2-3h4l2 3h3a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="3.5"/></svg>
            </button>
            <button type="button" class="adp-head-icon-btn" aria-label="사진 추가" @click.stop="pickPhotoFor('exterior')">
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
            </button>
          </span>
          <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('photos') }]" alt="" />
        </header>
        <div v-if="!isCollapsed('photos')">
          <div class="adp-plan-row">
            <input
              v-model="exteriorInput"
              placeholder="링크 또는 이미지 붙여넣기"
              title="링크는 엔터, 이미지는 붙여넣기"
              class="adp-input"
              @keydown.enter.prevent="addExteriorUrl"
              @paste="pasteImageInto($event, 'exterior')"
            />
          </div>
          <p v-if="floorPlanUploading" class="adp-sub-note">업로드 중…</p>
          <p v-if="exteriorErrMsg || floorPlanErrMsg" class="adp-plan-err">{{ exteriorErrMsg || floorPlanErrMsg }}</p>
          <PhotoGrid
            class="adp-pg"
            :items="photoGridItems"
            :lock-from="propertyPhotos.length"
            :src="photoSrc"
            :broken="brokenImages"
            alt="본건사진"
            @open="openLightbox"
            @error="onImageError"
            @remove="(i: number) => removePropertyPhoto(propertyPhotos[i])"
            @add="pickPhotoFor('exterior')"
          />
        </div>
      </section>
      <template v-if="activeTab === 'survey' && auction">




        <!-- 앱 — 손품조사 하위 탭(권리분석 '요약 · 권리·세입자 · 확인할일'과 같은 꼴, 2026-11-13 사용자). 매각분석은 운영자만. 고른 탭은 다른 물건 · 다시 열어도 그대로.
             카드는 v-show 로 숨긴다 — 탭을 오가도 받아 둔 시세 · 리스트를 다시 받지 않게 -->
        <!-- 탭 줄은 흰 상자 윗부분 — 아래 고른 카드와 한 상자로 붙는다(탭 아래 선, 권리분석 결과 상자처럼) -->
        <div v-if="appPrice" class="adp-son-head">
          <div class="rp-tabs adp-son-tabs" role="tablist">
            <button v-for="[k, t] in sonSubTabs" :key="k" type="button" role="tab" :aria-selected="sonSub === k" :class="{ on: sonSub === k }" @click="sonSub = k">{{ t }}<span v-if="k === 'sale'" class="adp-op-chip">운영</span></button>
          </div>
          <!-- 앱 — 세 칸 요약(입지순위 · 거래 회전율 · 예상 매도가)은 탭 줄 바로 아래 — 두 탭이 같이 본다, 누르면 그 내용으로(2026-12-13 사용자) -->
          <div class="adp-son-sum" role="group" aria-label="손품조사 요약">
            <button type="button" :class="['tile', 'blue', { on: sonSub === 'demand' }]" @click="appSumGo('loc')"><span class="k">입지순위</span><span class="v">{{ appLocText }}</span><span class="s">{{ appLocSub }}</span></button>
            <button type="button" :class="['tile', { ok: dmTurnover >= 3, no: dmTurnover > 0 && dmTurnover < 3 }]" @click="appSumGo('turn')"><span class="k">거래 회전율</span><span class="v">{{ dmTurnover > 0 ? `연 ${dmRateText(dmTurnover)}%` : '-' }}</span><span class="s">{{ dmTurnover > 0 ? (dmTurnover >= 3 ? '합격선 3% ✓' : '합격선 3% 미달') : '합격선 3%' }}</span></button>
            <button type="button" :class="['tile', { on: sonSub === 'price' }]" @click="appSumGo('price')"><span class="k">{{ appPrice3?.label ?? '예상 매도가' }}</span><span class="v">{{ appPriceText }}</span><span class="s">{{ sonFinal?.value ? `${sonFinal.basis === 'same' ? '동일지번' : '유사빌라'} ${sonFinal.n.toLocaleString('ko-KR')}건` : appPrice3?.n ? `거래 ${appPrice3.n.toLocaleString('ko-KR')}건 계산` : '웹 시세와 같은 셈' }}</span></button>
          </div>
        </div>
        <!-- 매매수요 — 동단위 수요·공급 (빌라) -->
        <section v-show="!appPrice || sonSub === 'demand'" :class="['adp-card', { 'son-under': appPrice }]">
          <!-- 앱 — '매매수요 조사' 제목 줄 · 접기는 뺐다(위 탭이 '매매수요', 2026-12-13 사용자) -->
          <header v-if="!appPrice" class="adp-card-head adp-survey-head" @click="!(webEmbed && sonpumMode) && toggleSection('demand')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21V10M9 21V4M15 21v-7M21 21v-11"/></svg>매매수요 조사</h2>
            <!-- 단계 — 제목 옆(세로 길이를 아낀다, 2026-11-11 사용자). 눌러도 카드가 접히지 않게 -->
            <nav v-if="cmpOn" class="cmp-steps" aria-label="매매수요 조사 단계" @click.stop><button v-for="st in CMP_STEPS" :key="st.no" type="button" @click="cmpGo($event, st.sel)"><b>{{ st.no }}</b>{{ st.t }}</button></nav>
            <!-- 웹 손품조사 — 접기 대신 조회(시세분석과 같은 자리 · 같은 꼴: 기간 단추 + [조회], 2026-12-01 사용자) -->
            <div v-if="webEmbed && sonpumMode" class="dm-qbar" @click.stop>
              <span class="dm-qseg"><button v-for="[m, t] in CMP_QMONTHS" :key="m" type="button" :class="{ on: cmpQMonths === m }" @click="cmpQMonths = m">{{ t }}</button></span>
              <button type="button" :class="['dm-qgo', { dirty: cmpQMonths !== cmpScopeMonths }]" :disabled="cmpQBusy || !supLoaded" @click="cmpQueryRun">{{ cmpQBusy || !supLoaded ? '조회 중…' : '조회' }}</button>
            </div>
            <img v-else :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('demand') }]" alt="" />
          </header>
          <!-- 웹 · 아파트 손품조사(cmpOn) — 보이는 순서: 실사용자 → 전세 칸 줄 → 단지 입지비교 → 입지/개별성 → 지역 수요분석 → 단지 수요분석(2026-11-11).
               테두리 규칙이 앞뒤 형제(+)를 보므로 마크업 순서는 그대로 두고 flex order 로만 바꾼다 -->
          <div v-if="(webEmbed && sonpumMode) || appPrice || !isCollapsed('demand')" :class="['adp-dm-body', { 'cmp-order': personaOn }]">
            <!-- 1. 수요분석 — 손품분석에서는 지역분석 수요분석(수요분석 상자 · 동 표)이 대신한다(slot 'son-demand') -->
            <!-- 매매수요 조사 맨 위 — 선정물건 면적 · 룸수 · 세대구성 · 입지조건(웹 · 아파트, 2026-11-11). 룸수를 고르면 아래 단지 입지비교 조건 · 등수가 같이 바뀐다 -->
              <div v-if="personaOn" class="cmp-persona top o-persona">
                <!-- 이름 + '누구한테 팔까?'(이 집을 살 · 살 사람이 누구인지 정하는 줄). 아이콘은 흰 카드 제목(본건사진 · 매매수요 조사)에만 쓴다 -->
                <b class="ttl"><span class="cmp-no">①</span>실사용자<small>내가 고른 경매 물건은 누구한테 팔릴까?</small></b>
                <div class="inner">
                <!-- 칸마다 이름 + 회색 상자(값), 칸 사이 세로 칸막이. 룸수만 고르는 칸(고른 것은 검정 굵게) — 글 크기 14로 같게(2026-11-11) -->
                <!-- ㎡ · 평 두 글을 겹쳐 두고 지금 단위만 보인다 — 평 / ㎡ 단추를 눌러도 상자 폭이 그대로(2026-11-11) -->
                <span v-if="isApartment" class="grp"><span class="k">면적<small>공급(전용)</small></span><span class="val stack"><span v-for="u in (['m2', 'py'] as const)" :key="u" :class="{ on: (sonAreaUnit ?? 'm2') === u }" :aria-hidden="(sonAreaUnit ?? 'm2') !== u">{{ areaPair(mySupplyM2 ? { lo: mySupplyM2, hi: mySupplyM2 } : null, aptExclusiveM2 || supMyArea, u) }}</span></span></span>
                <!-- 빌라 — 전용면적(빌라는 공급을 쓰지 않는다). ㎡ · 평 두 글을 겹쳐 두고 지금 단위만 -->
                <span v-else class="grp"><span class="k">전용<small>(㎡/평)</small></span><span class="val">{{ villaExText() }}</span></span>
                <i class="sep" aria-hidden="true" />
                <span class="grp"><span class="k">룸수</span><span class="pa-seg" role="radiogroup" aria-label="룸수"><button v-for="r in ROOM_TYPES" :key="r.id" type="button" role="radio" :class="{ on: selectedRoomType?.id === r.id }" :aria-checked="selectedRoomType?.id === r.id" :data-t="r.label" @click="pickRoomType(selectedRoomType?.id === r.id ? '' : r.id)">{{ r.label }}</button></span></span>
                <i class="sep" aria-hidden="true" />
                <!-- 값 상자는 나올 수 있는 글 중 가장 긴 것만큼 미리 넓혀 둔다 — 룸수를 바꿀 때 상자가 덜컹거리지 않게(2026-11-11) -->
                <span class="grp"><span class="k">세대구성</span><span class="val stack"><span v-for="t in CMP_WHO_ALL" :key="t" :class="{ on: t === (cmpWho || '룸수를 고르세요'), ph: t === '룸수를 고르세요' }" :aria-hidden="t !== (cmpWho || '룸수를 고르세요')">{{ t }}</span></span></span>
                <i class="sep" aria-hidden="true" />
                <span class="grp"><span class="k">입지조건</span><span class="val stack"><span v-for="t in CMP_COND_ALL" :key="t" :class="{ on: t === (cmpConds.join(' · ') || '룸수를 고르세요'), ph: t === '룸수를 고르세요' }" :aria-hidden="t !== (cmpConds.join(' · ') || '룸수를 고르세요')">{{ t }}</span></span></span>
                </div>
              </div>
            <!-- 지역 수요분석(손품조사가 slot 으로 넣는다) — 순서를 정하려고 이 화면의 상자로 감싼다(slot 내용엔 이 화면 스타일이 닿지 않는다) -->
            <!-- 앱 — 실사용자 + 입지등수를 매매수요 조사 맨 위 ① 로(웹 '① 실사용자 누구한테 팔까?'와 같은 이름, 2026-11-12 사용자) -->
            <!-- ① 실사용자 + 입지등수 — 웹 · 아파트 손품조사에선 아래 단지 입지비교에 합쳤다(룸수 · 세대구성 · 등수 고치기, 2026-11-11 시안) -->
            <!-- 빌라 손품조사(personaOn)는 입지등수 표를 뺐다 — 빌라 입지비교의 입지점수 · 순위가 대신한다(2026-11-12 사용자) -->
            <!-- 앱 ① — 고르는 칸 없이 웹 손품조사에서 정한 그대로(룸수 · 세대구성 · 입지조건) + 내 빌라 입지등수(2026-12-13 사용자 시안) -->
            <div v-if="appPrice" class="adp-dm-block boxed o-rank o-rank-app">
              <div class="adp-dm-sub"><span class="cmp-no">①</span>실사용자<small class="adp-ru-q">누구한테 팔까?</small></div>
              <table class="adp-table adp-ruser-table tight app-ru">
                <colgroup><col style="width: 27%" /><col style="width: 24%" /><col style="width: 27%" /><col style="width: 22%" /></colgroup>
                <thead><tr><th>{{ isApartment ? '면적' : '전용면적' }}</th><th>세대구성</th><th>입지조건</th><th>입지등수</th></tr></thead>
                <tbody><tr>
                  <td class="adp-ruser-cell vmid"><template v-if="isApartment"><span class="ru-l">{{ areaPair(mySupplyM2 ? { lo: mySupplyM2, hi: mySupplyM2 } : null, aptExclusiveM2 || supMyArea, 'm2') }}</span></template><template v-else><span class="ru-l">{{ villaExText().split(' / ')[0] }}</span><span class="ru-l sub">{{ villaExText().split(' / ')[1] ?? '' }}</span></template></td>
                  <td class="adp-ruser-cell vmid"><span class="ru-l">{{ selectedRoomType?.label ?? '-' }}</span><span class="ru-l sub">{{ selectedRoomType ? whoTextOf(selectedRoomType.details) : '' }}</span></td>
                  <td class="adp-ruser-cell vmid"><span v-for="c in rankConditions" :key="c" class="ru-l">{{ c }}</span></td>
                  <td class="adp-ruser-cell vmid center"><b :class="['ru-rank', { busy: !appLocRank.rank }]">{{ appLocText }}</b></td>
                </tr></tbody>
              </table>
            </div>
            <div v-if="!cmpOn && !personaOn && !appPrice" class="adp-dm-block boxed o-rank">
            <div class="adp-dm-sub"><template v-if="personaOn">입지등수</template><template v-else><span class="cmp-no">①</span>실사용자<small class="adp-ru-q">누구한테 팔까?</small></template> <span class="adp-note-wrap"><button type="button" class="adp-note-btn" aria-label="설명" @mouseenter="noteEnter('rank', $event)" @mouseleave="noteLeave()" @click.stop="toggleNote('rank', $event)"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.6v.6" /></svg></button><span v-if="noteTip === 'rank'" class="adp-note-bubble rows" :style="noteStyle" @click.stop="noteTip = ''"><span v-for="(r, ri) in noteRows('rank')" :key="ri"><b :class="{ act: tipAct(r[0]) }">{{ tipLabel(r[0]) }}</b>{{ r[1] }}</span></span></span><span v-if="webEmbed" class="adp-rank-hint">기본 입지등수는 입지조건의 거리값에 따라 자동으로 산출됩니다.</span></div>
            <table :class="['adp-table adp-ruser-table', { tight: !webEmbed }]">
              <!-- 웹 손품조사 — 면적 · 룸수 · 세대구성은 맨 위 '① 실사용자' 줄에 있어 여기선 입지조건 · 등수만(2026-11-12) -->
              <colgroup v-if="webEmbed && personaOn">
              <col style="width: 40%" /><col style="width: 30%" /><col style="width: 30%" />
              </colgroup>
              <colgroup v-else-if="webEmbed">
              <col style="width: 24%" /><col style="width: 18%" /><col style="width: 24%" /><col style="width: 20%" /><col style="width: 14%" />
              </colgroup>
              <!-- 아파트는 '전용 59.98㎡ / 18.1평' 두 줄이 들어가게 첫 칸을 넓히고 세대구성을 줄인다(2026-11-10) -->
              <!-- 폰 폭(표 327px)에서 '입지등수' · '등수평균' 머리와 면적 두 줄이 다 들어가게 잰 비율(2026-11-10). 칸 안쪽 여백은 2px -->
              <colgroup v-else-if="isApartment">
              <col style="width: 42%" /><col style="width: 19%" /><col style="width: 21%" /><col style="width: 18%" />
              </colgroup>
              <colgroup v-else>
              <col style="width: 36%" /><col style="width: 23%" /><col style="width: 23%" /><col style="width: 18%" />
              </colgroup>
              <thead>
              <tr>
                <th v-if="!personaOn">{{ isApartment ? '면적 공급(전용)' : '전용면적' }}</th>
                <th v-if="webEmbed && !personaOn">룸수</th>
                <th v-if="!personaOn">세대구성</th>
                <th>입지조건</th>
                <th>입지등수</th>
              </tr>
              </thead>
              <tbody>
              <tr>
                <td v-if="!personaOn" class="adp-ruser-cell vmid">
                <!-- 아파트 — 고르지 않고 이 물건의 전용 · 공급면적을 위아래로 적는다(머리 '면적(전용/공급)', 2026-11-10). 입지조건은 전용 평수 구간으로 자동 -->
                <!-- 아파트 면적 — '공급㎡ (전용)' 한 줄 + 아래 평(2026-11-11 규칙) -->
                <div v-if="isApartment" class="adp-ruser-area">
                  <span>{{ areaPair(mySupplyM2 ? { lo: mySupplyM2, hi: mySupplyM2 } : null, aptExclusiveM2, 'm2') }}</span>
                  <span>{{ areaPair(mySupplyM2 ? { lo: mySupplyM2, hi: mySupplyM2 } : null, aptExclusiveM2, 'py') }}</span>
                </div>
                <div v-else class="adp-rcase-dd">
                  <button type="button" class="adp-rcase-select adp-ruser-select" @click="bandOpen = !bandOpen">
                    <span class="adp-ruser-pick">
                      <span class="band">{{ selectedRealUserBand ? selectedRealUserBand.title : '면적 선택' }}</span>
                      <span v-if="selectedRealUserBandM2" class="rooms">{{ selectedRealUserBandM2 }}</span>
                    </span>
                    <span class="adp-rcase-caret">{{ bandOpen ? '▴' : '▾' }}</span>
                  </button>
                  <template v-if="bandOpen">
                    <div class="adp-rcase-backdrop" @click="bandOpen = false" />
                    <ul class="adp-rcase-list adp-ruser-list">
                      <li
                        :class="['adp-rcase-item', { on: !pickedRealUserBand }]"
                        @click="pickRealUserBand('')"
                      >
                        <strong>면적 선택</strong>
                      </li>
                      <li
                        v-for="b in REAL_USER_BANDS"
                        :key="b.id"
                        :class="['adp-rcase-item', { on: b.id === pickedRealUserBand?.id }]"
                        @click="pickRealUserBand(b.id)"
                      >
                        <strong>{{ b.title }}</strong><span class="adp-ruser-m2">{{ bandM2Of(b.title) }}</span>
                      </li>
                    </ul>
                  </template>
                </div>
                <div v-if="!webEmbed" class="adp-rcase-dd adp-ruser-room">
                  <button type="button" class="adp-rcase-select adp-ruser-select room" @click="roomOpen = !roomOpen">
                    <span class="adp-ruser-pick">
                      <span class="band">{{ selectedRoomType ? selectedRoomType.label : '룸수 선택' }}</span>
                    </span>
                    <span class="adp-rcase-caret">{{ roomOpen ? '▴' : '▾' }}</span>
                  </button>
                  <template v-if="roomOpen">
                    <div class="adp-rcase-backdrop" @click="roomOpen = false" />
                    <ul class="adp-rcase-list adp-ruser-list">
                      <li
                        :class="['adp-rcase-item', { on: !selectedRoomType }]"
                        @click="pickRoomType('')"
                      >
                        <strong>룸수 선택</strong>
                      </li>
                      <li
                        v-for="r in ROOM_TYPES"
                        :key="r.id"
                        :class="['adp-rcase-item', { on: r.id === selectedRoomType?.id }]"
                        @click="pickRoomType(r.id)"
                      >
                        <strong>{{ r.label }}</strong>
                        <small>{{ r.details.map((d) => d.who).join(' · ') }}</small>
                      </li>
                    </ul>
                  </template>
                </div>
                </td>
                <!-- 웹 — 룸수는 제 칸에 (전용면적 바로 옆) -->
                <td v-if="webEmbed && !personaOn" class="adp-ruser-cell vmid">
                <div class="adp-rcase-dd adp-ruser-room">
                  <button type="button" class="adp-rcase-select adp-ruser-select room" @click="roomOpen = !roomOpen">
                    <span class="adp-ruser-pick">
                      <span class="band">{{ selectedRoomType ? selectedRoomType.label : '룸수 선택' }}</span>
                    </span>
                    <span class="adp-rcase-caret">{{ roomOpen ? '▴' : '▾' }}</span>
                  </button>
                  <template v-if="roomOpen">
                    <div class="adp-rcase-backdrop" @click="roomOpen = false" />
                    <ul class="adp-rcase-list adp-ruser-list">
                      <li
                        :class="['adp-rcase-item', { on: !selectedRoomType }]"
                        @click="pickRoomType('')"
                      >
                        <strong>룸수 선택</strong>
                      </li>
                      <li
                        v-for="r in ROOM_TYPES"
                        :key="r.id"
                        :class="['adp-rcase-item', { on: r.id === selectedRoomType?.id }]"
                        @click="pickRoomType(r.id)"
                      >
                        <strong>{{ r.label }}</strong>
                        <small>{{ r.details.map((d) => d.who).join(' · ') }}</small>
                      </li>
                    </ul>
                  </template>
                </div>
                </td>
                <td v-if="!personaOn" class="adp-ruser-cell">
                <div v-for="d in selectedRoomType?.details ?? []" :key="d.who" class="adp-ruser-line">
                  <strong>{{ d.who }}</strong>
                  <span v-for="k in d.kinds" :key="k" class="kind">{{ k }}</span>
                </div>
                </td>
                <!-- 입지조건 이름과 등수 입력을 열로 나눠 줄을 맞춘다 -->
                <td class="adp-ruser-cell">
                <div v-for="c in rankConditions" :key="c" class="adp-ruser-cond-row">
                  <span class="adp-ruser-cond-name">{{ c }}</span>
                </div>
                <!-- 입지조건은 많아야 네 줄 — 룸수를 바꿔도 표 높이가 그대로이게 빈 줄로 네 줄을 채운다(2026-11-12 사용자) -->
                <div v-for="i in Math.max(0, 4 - rankConditions.length)" :key="`pad-${i}`" class="adp-ruser-cond-row" aria-hidden="true"><span class="adp-ruser-cond-name">&nbsp;</span></div>
                </td>
                <td class="adp-ruser-cell center">
                <div v-for="c in rankConditions" :key="c" class="adp-ruser-cond-row center">
                  <input
                    :class="['adp-ruser-rank', { typed: !!rankOf(c), app: !webEmbed }]"
                    inputmode="numeric"
                    placeholder="입력"
                    :title="autoRankNote(c)"
                    :value="rankValue(c)"
                    @input="setRank(c, ($event.target as HTMLInputElement).value)"
                  />
                </div>
                <div v-for="i in Math.max(0, 4 - rankConditions.length)" :key="`pad-${i}`" class="adp-ruser-cond-row center" aria-hidden="true"><input class="adp-ruser-rank" style="visibility: hidden" tabindex="-1" disabled /></div>
                </td>
              </tr>
              </tbody>
            </table>

            </div>

            <!-- 앱 ② 입지비교 리스트는 뺐다 — 순위는 위 ① 입지등수 · 맨 위 칸(2026-12-13 사용자) -->
            <div v-if="sonpumMode" class="o-demand"><slot name="son-demand" /></div>
            <template v-if="!sonpumMode">
            <div class="adp-dm-head">
              <!-- 웹 '읍면동 수급분석 검암동 · 이 동네는 내놓으면 얼마나 빨리 팔릴까?'와 같은 이름(2026-11-12 사용자). 번호는 위 ① 실사용자 다음 -->
              <strong class="adp-dm-title adp-dm-title-sm"><span class="cmp-no">③</span>읍면동 수급분석<span class="adp-dm-area adp-dm-area-gap">{{ surveyAreaLabel }}</span></strong>
              <small class="adp-dm-q">이 동네는 내놓으면 얼마나 빨리 팔릴까?</small>
            </div>

            <!-- ① 기준수치 — 이름 칸에 대면 설명이 뜬다(칸이 작아 아이콘만으로는 누르기 어렵다) -->
            <div class="adp-dm-block">
              <div class="adp-dm-rowwrap">
              <div class="adp-mkt-cells c3 adp-dm-table dm-input">
                <div :class="['cell split', { lit: dmLit('deal') }]" @mouseenter="dmLitEnter('deal')" @mouseleave="dmLitLeave()" @click="dmLitTap('deal')">
                  <div class="cell-head">
                    <small>거래량</small>
                    <button
                      v-if="deal12mState !== 'fresh'"
                      type="button"
                      :class="['adp-fetch-warn', { stale: deal12mState === 'stale' }]"
                      :title="deal12mState === 'stale' ? '받아오지 못해 예전에 받아 둔 값을 보여 줍니다 — 눌러서 다시 받기' : '받아오지 못했습니다 — 눌러서 다시 받기'"
                      :aria-label="deal12mState === 'stale' ? '예전 값 — 다시 받기' : '받아오지 못함 — 다시 받기'"
                      @click.stop="fetchDeal12mCount()"
                    >!</button>
                    <button
                      type="button"
                      class="adp-dm-info"
                      aria-label="설명"
                      @mouseenter="tipEnter('deal')"
                      @mouseleave="tipLeave()"
                      @click.stop="dmTip = dmTip === 'deal' ? '' : 'deal'"
                    >
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.6v.6" />
                      </svg>
                    </button>
                  </div>
                  <div class="cell-body">
                    <!-- 12개월 거래량은 국토부 실거래 자동값만 — 손으로 적지 않는다(고치기 중에도 글로만) -->
                    <strong class="hi-blue adp-dm-two"><em class="adp-dm-pre">{{ dmPerLabel }}</em><span class="num">{{ dmIntText(dmPerTotal) }}</span><em class="adp-dm-bar">|</em><em class="adp-dm-pre">월</em><span class="num">{{ dmOneText(dmMonthly) }}</span></strong>
                  </div>
                </div>
                <div :class="['cell split', { lit: dmLit('units') }]" @mouseenter="dmLitEnter('units')" @mouseleave="dmLitLeave()" @click="dmLitTap('units')">
                  <div class="cell-head">
                    <small>총 세대수</small>
                    <button
                      v-if="unitsState !== 'fresh'"
                      type="button"
                      :class="['adp-fetch-warn', { stale: unitsState === 'stale' }]"
                      :title="unitsState === 'stale' ? '받아오지 못해 예전에 받아 둔 값을 보여 줍니다 — 눌러서 다시 받기' : '받아오지 못했습니다 — 눌러서 다시 받기'"
                      :aria-label="unitsState === 'stale' ? '예전 값 — 다시 받기' : '받아오지 못함 — 다시 받기'"
                      @click.stop="fetchDongUnits()"
                    >!</button>
                    <button
                      type="button"
                      class="adp-dm-info"
                      aria-label="설명"
                      @mouseenter="tipEnter('units')"
                      @mouseleave="tipLeave()"
                      @click.stop="dmTip = dmTip === 'units' ? '' : 'units'"
                    >
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.6v.6" /></svg>
                    </button>
                  </div>
                  <div class="cell-body">
                    <!-- 총 세대수는 건축물대장 자동값만 — 손으로 적지 않는다(고치기 중에도 글로만) -->
                    <strong class="hi-blue"><span class="num">{{ dmIntText(dmUnits) }}</span></strong>
                  </div>
                </div>
                <!-- 거래 회전율 — 총 매물수와 자리 바꿈(2026-12-13 사용자) -->
                <div :class="['cell split calc', { lit: dmLit('turn') }]" @mouseenter="dmLitEnter('turn')" @mouseleave="dmLitLeave()" @click="dmLitTap('turn')">
                  <div class="cell-head">
                    <small>거래 회전율</small>
                    <button
                      type="button"
                      class="adp-dm-info"
                      aria-label="설명"
                      @mouseenter="tipEnter('turn')"
                      @mouseleave="tipLeave()"
                      @click.stop="dmTip = dmTip === 'turn' ? '' : 'turn'"
                    >
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.6v.6" />
                      </svg>
                    </button>
                    <em v-if="webEmbed" class="adp-dm-plain">{{ DEMAND_PLAIN.turnover }}</em>
                  </div>
                  <div class="cell-body">
                    <strong class="hi-blue"><em class="adp-dm-pre">연</em><span class="num">{{ dmRateText(dmTurnover) }}</span><em>%</em></strong>
                  </div>
                </div>
              </div>
              <p v-if="dmTip && DM_ROW1.includes(dmTip)" :class="['adp-dm-bubble', { 'is-web': webEmbed, flip: dmIsFlip(dmTip) }]" :style="dmArrowStyle(dmTip)" @click="dmTip = ''">
                <span v-for="(row, ri) in dmTipData[dmTip].rows" :key="ri" :class="{ good: row[0] === '적정' }"><b :class="{ act: tipAct(row[0]) }">{{ tipLabel(row[0]) }}</b>{{ row[1] }}</span>
              </p>
              </div>
            </div>

            <!-- ② 지표 — 이름 칸에 대면 계산식이 뜬다 -->
            <div class="adp-dm-block">
              <div class="adp-dm-rowwrap">
              <!-- 종합 칸은 뺐다 — 웹(2026-11-02) · 앱 머리 줄 종합(2026-11-09). 지표 4칸만 -->
              <div :class="['adp-mkt-cells', 'c4', 'adp-dm-table', 'dm-result']">
                <!-- 웹 읍면동 수급분석과 같은 순서 — 거래 회전율 · 매물율 · 매물 소화율 · 매물 소화기간(2026-11-13 사용자) -->
                <!-- 총 매물수 — 거래 회전율과 자리 바꿈(2026-12-13 사용자, 앱 · 웹) -->
                <div :class="['cell split', { lit: dmLit('listings') }]" @mouseenter="dmLitEnter('listings')" @mouseleave="dmLitLeave()" @click="dmLitTap('listings')">
                  <div class="cell-head">
                    <!-- 옆 칸 이름(총 세대수)과 같은 글자 요소(small) — 단추로 두면 웹의 단추 글자 규칙을 받아 모양이 달라졌다. 누르면 네이버 매물 -->
                    <small :class="['adp-dm-link', { app: !webEmbed }]" role="button" tabindex="0" @click.stop="openListingLookup" @keydown.enter.stop="openListingLookup">총 매물수<svg class="adp-dm-link-ico" viewBox="0 0 12 12" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2.5h5.5V8" /><path d="M9.5 2.5 2.5 9.5" /></svg></small>
                    <button
                      type="button"
                      class="adp-dm-info"
                      aria-label="설명"
                      @mouseenter="tipEnter('listings')"
                      @mouseleave="tipLeave()"
                      @click.stop="dmTip = dmTip === 'listings' ? '' : 'listings'"
                    >
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.6v.6" /></svg>
                    </button>
                  </div>
                  <div class="cell-body">
                    <!-- 손으로 넣는 칸은 총 매물수 하나 — 편집 단추 없이 늘 입력칸, 넣으면 곧바로 저장(persistSoon) -->
                    <span class="adp-dm-pair">
                      <input class="adp-mkt-input dm-val" inputmode="numeric" :value="dmListings > 0 ? dmListings.toLocaleString('ko-KR') : ''" placeholder="입력" @input="setListingsVal(($event.target as HTMLInputElement).value)" />
                    </span>
                  </div>
                </div>
                <div :class="['cell split calc', { lit: dmLit('burden') }]" @mouseenter="dmLitEnter('burden')" @mouseleave="dmLitLeave()" @click="dmLitTap('burden')">
                  <div class="cell-head">
                    <small>매물율</small>
                    <button
                      type="button"
                      class="adp-dm-info"
                      aria-label="설명"
                      @mouseenter="tipEnter('burden')"
                      @mouseleave="tipLeave()"
                      @click.stop="dmTip = dmTip === 'burden' ? '' : 'burden'"
                    >
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.6v.6" />
                      </svg>
                    </button>
                    <em v-if="webEmbed" class="adp-dm-plain">{{ DEMAND_PLAIN.burden }}</em>
                  </div>
                  <div class="cell-body">
                    <strong class="hi-blue"><span class="num">{{ dmRateText(dmBurden) }}</span><em>%</em></strong>
                  </div>
                </div>
                <div :class="['cell split calc', { lit: dmLit('absorb') }]" @mouseenter="dmLitEnter('absorb')" @mouseleave="dmLitLeave()" @click="dmLitTap('absorb')">
                  <div class="cell-head">
                    <small>매물 소화율</small>
                    <button
                      type="button"
                      class="adp-dm-info"
                      aria-label="설명"
                      @mouseenter="tipEnter('absorb')"
                      @mouseleave="tipLeave()"
                      @click.stop="dmTip = dmTip === 'absorb' ? '' : 'absorb'"
                    >
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.6v.6" />
                      </svg>
                    </button>
                    <em v-if="webEmbed" class="adp-dm-plain">{{ DEMAND_PLAIN.absorb }}</em>
                  </div>
                  <div class="cell-body">
                    <strong class="hi-blue"><em class="adp-dm-pre">연</em><span class="num">{{ dmRateText(dmAbsorb) }}</span><em>%</em></strong>
                  </div>
                </div>
                <div :class="['cell split calc', { lit: dmLit('clear') }]" @mouseenter="dmLitEnter('clear')" @mouseleave="dmLitLeave()" @click="dmLitTap('clear')">
                  <div class="cell-head">
                    <small>매물 소화기간</small>
                    <button
                      type="button"
                      class="adp-dm-info"
                      aria-label="설명"
                      @mouseenter="tipEnter('clear')"
                      @mouseleave="tipLeave()"
                      @click.stop="dmTip = dmTip === 'clear' ? '' : 'clear'"
                    >
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.6v.6" />
                      </svg>
                    </button>
                    <em v-if="webEmbed" class="adp-dm-plain">{{ DEMAND_PLAIN.clear }}</em>
                  </div>
                  <div class="cell-body">
                    <strong class="hi-blue adp-dm-clear"><template v-for="(part, pi) in dmClearParts" :key="pi"><span :class="['num', { 'adp-dm-slash': part[0] === '/', 'adp-dm-gap': pi > 0 && part[0] !== '/' && !!dmClearParts[pi - 1][1] }]">{{ part[0] }}</span><em v-if="part[1]">{{ part[1] }}</em></template></strong>
                  </div>
                </div>
              </div>
              <p v-if="dmTip && !DM_ROW1.includes(dmTip) && !DM_ROW3.includes(dmTip)" :class="['adp-dm-bubble', { 'is-web': webEmbed, flip: dmIsFlip(dmTip) }]" :style="dmArrowStyle(dmTip)" @click="dmTip = ''">
                <span v-for="(row, ri) in dmTipData[dmTip].rows" :key="ri" :class="{ good: row[0] === '적정' }"><b :class="{ act: tipAct(row[0]) }">{{ tipLabel(row[0]) }}</b>{{ row[1] }}</span>
              </p>
              </div>
              <!-- 결론 — 웹 읍면동 수급분석의 결론 상자와 같은 판단 · 같은 꼴(demandOpinionOf, 2026-11-13 사용자). 총 매물수를 넣어야 나온다 -->
              <div class="sup-opinion dm-app-opinion">
                <template v-if="dmOpinion"><b>{{ dmOpinion.title }}</b><span>{{ dmOpinion.text }}</span></template>
                <span v-else class="wait">총 매물수를 넣으면 결론이 나옵니다.</span>
              </div>
            </div>

            </template>

            <!-- 웹 단지 수요분석 — 단지 수급(2026-11-10 시험, 웹만). 위 동 수요분석 표 바로 아래에 붙여 둘을 한 묶음으로(입지/개별성 위). 위 수요분석(AdminRegionDemandPage)의 ① 기초수치 · ② 수요지표와 같은 틀 · 글자 · 칸 크기 -->
            <!-- 아파트만 — 빌라는 단지 개념이 없다 -->
            <section v-if="(webEmbed || appPrice) && isApartment" :class="['adp-dm-block', 'boxed', 'sup-dm', 'o-sup', { app: appPrice }]">
              <!-- 제목 '수요분석' 왼쪽, 단지 이름은 오른쪽에 알약 없이 파란 글(2026-11-11 사용자) -->
              <p class="sup-scope"><span class="cmp-no">④</span>단지 수급분석<span class="area">{{ supName || '단지' }}</span><small class="cmp-q">이 단지는 내놓으면 얼마나 빨리 팔릴까?</small></p>
              <div class="sup-row">
                <div :class="['sup-cell', { lit: supLit('deal') }]" @mouseenter="supLitKey = 'deal'" @mouseleave="supLitKey = ''">
                  <div class="sup-h"><InfoTip :rows="SUP_TIPS.deal" under="box">{{ supAreaUnits ? '거래량(해당평형)' : '거래량' }}</InfoTip></div>
                  <!-- 이 단지(같은 지번) 국토부 매매 자동값 — 정상 + 직거래, 계약해제 제외, 조회일부터 12개월 -->
                  <!-- 연(단지 전체 12개월) | 해당평형(이 평형) — 위 수요분석 총 거래량 '연 | 월'과 같은 꼴. 지표는 해당 평형으로 계산 -->
                  <div class="sup-b"><b v-if="!supLoaded" class="wait">받는 중</b><b v-else-if="supAreaUnits"><em class="sup-pre">단지 총 연</em>{{ supDeals.length.toLocaleString('ko-KR') }}<em class="sup-u">건</em><em class="sup-bar">|</em><em class="sup-pre">연</em>{{ supDealCount.toLocaleString('ko-KR') }}<em class="sup-u">건</em><em class="sup-bar">|</em><em class="sup-pre">월</em>{{ (supDealCount / 12).toFixed(1) }}<em class="sup-u">건</em></b>
                    <b v-else><em class="sup-pre">연</em>{{ supDeals.length.toLocaleString('ko-KR') }}<em class="sup-u">건</em><em class="sup-bar">|</em><em class="sup-pre">월</em>{{ (supDeals.length / 12).toFixed(1) }}<em class="sup-u">건</em></b></div>
                </div>
                <div :class="['sup-cell', { lit: supLit('units') }]" @mouseenter="supLitKey = 'units'" @mouseleave="supLitKey = ''">
                  <div class="sup-h"><InfoTip :rows="SUP_TIPS.units" under="box">총 세대수</InfoTip></div>
                  <!-- 자동값(PDF 단지정보 · 건축물대장) — 손으로 적지 않는다 -->
                  <div class="sup-b"><b><template v-if="supHouseholds">{{ supHouseholds.toLocaleString('ko-KR') }}<em class="sup-u">세대</em></template><template v-else>-</template></b></div>
                </div>
                <div :class="['sup-cell', { lit: supLit('areaUnits') }]" @mouseenter="supLitKey = 'areaUnits'" @mouseleave="supLitKey = ''">
                  <div class="sup-h"><InfoTip :rows="SUP_TIPS.areaUnits" under="box">해당평형 세대수</InfoTip></div>
                  <!-- 자동값 — 이 호실과 전용면적이 같은 세대(건축물대장) -->
                  <div class="sup-b"><b><template v-if="supAreaUnits">{{ supAreaUnits.toLocaleString('ko-KR') }}<em class="sup-u">세대</em></template><template v-else>-</template></b></div>
                </div>
                <div :class="['sup-cell', { lit: supLit('listings') }]" @mouseenter="supLitKey = 'listings'" @mouseleave="supLitKey = ''">
                  <div class="sup-h"><InfoTip :rows="SUP_TIPS.listings" under="box">현재 매물수</InfoTip></div>
                  <!-- 위 총 매물수의 '네이버매물'과 같은 단추 — 이 단지를 가운데 둔 네이버 부동산 매매 지도 -->
                  <div class="sup-b"><input class="sup-in" inputmode="numeric" placeholder="입력" aria-label="현재 매물수" :value="supListings ? supListings.toLocaleString('ko-KR') : ''" @change="setSupVal('sup.listings', ($event.target as HTMLInputElement).value)" /><button type="button" class="sup-nv" :title="`${supName || '이 단지'} — 네이버 부동산 매매 매물`" @click="openSupNaver">네이버매물<svg viewBox="0 0 12 12" width="8" height="8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2.5h5.5V8" /><path d="M9.5 2.5 2.5 9.5" /></svg></button></div>
                </div>
              </div>
              <div class="sup-row">
                <div v-for="c in supStats" :key="c.id" :class="['sup-cell', { lit: supLit(c.id) }]" @mouseenter="supLitKey = c.id" @mouseleave="supLitKey = ''">
                  <!-- ⓘ — 위 동 수요분석과 같은 말풍선(services/demandGrade) -->
                  <div class="sup-h"><InfoTip :rows="supTip(c.id)" under="box">{{ c.label }}</InfoTip><em class="sup-plain">{{ c.plain }}</em></div>
                  <div class="sup-b"><b><UnitText :text="c.value" /><em class="sup-bar">|</em><span class="sup-pass">{{ demandPassText(c.id, true, true) }}</span></b></div>
                </div>
              </div>
              <!-- 종합 의견 — 위 동 수요분석과 같은 상자 -->
              <div class="sup-opinion">
                <template v-if="supOpinion"><b>{{ supOpinion.title }}</b><span>{{ supOpinion.text }}</span></template>
                <span v-else class="wait">현재 매물수(해당평형)를 넣으면 종합 의견이 나옵니다.</span>
              </div>
              <!-- 기준 줄 · 한 줄짜리 상세표는 뺐다 — 위 칸과 같은 숫자의 반복(2026-11-11 사용자) -->
            </section>

            <!-- 빌라 손품조사는 개별성을 시세분석 › 선정물건 호실 예상가로 옮겼다(2026-11-12 사용자) -->
            <div v-if="!cmpOn && !personaOn && !appPrice" class="adp-dm-head sec2 o-indh">
              <strong class="adp-dm-title">{{ personaOn ? '개별성' : `${sonpumMode ? '' : '2. '}입지/개별성` }}<small v-if="!personaOn">(구역내등수)</small></strong>
            </div>


            <!-- ② 개별성 분석 (웹 · 아파트 손품조사는 ①) -->
            <!-- 아파트 손품조사는 입력을 단지 입지비교 · 호실 예상가 표와 점수 팝업으로 옮겨 이 카드를 없앤다(2026-11-11 시안) -->
            <!-- 앱 — 입지/개별성(구역내등수) 제목과 개별성 분석 표 둘은 뺐다(호실 예상가 상자의 개별성 표가 대신, 2026-11-13 사용자) -->
            <div v-if="!cmpOn && !personaOn && !appPrice" class="adp-dm-block boxed o-ind">
            <div class="adp-dm-sub">
              {{ cmpOn ? '①' : personaOn ? '' : '②' }} 개별성 분석 <span class="adp-note-wrap"><button type="button" class="adp-note-btn" aria-label="설명" @mouseenter="noteEnter('indiv', $event)" @mouseleave="noteLeave()" @click.stop="toggleNote('indiv', $event)"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.6v.6" /></svg></button><span v-if="noteTip === 'indiv'" class="adp-note-bubble" :style="noteStyle" @click.stop="noteTip = ''">해당 경매물건 분석 → 유사 빌라 비교 (호갱, 네부, 감평서)</span></span>
              <span v-if="cmpOn && !cmpIndOpen" class="cmp-ind-fold-note">아파트는 단지 입지비교 · 호실 예상가 표에서 바로 고릅니다</span>
              <button v-if="!editingSurvey.individuality && (!cmpOn || cmpIndOpen)" class="adp-edit-btn" type="button" @click.stop="editingSurvey.individuality = true"><svg class="adp-edit-ico" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>편집</button>
              <button v-else-if="editingSurvey.individuality" class="adp-edit-btn save" type="button" @click.stop="saveSurveyAndClose('individuality')">완료</button>
              <!-- 아파트 손품조사는 입력을 아래 두 표로 옮겨 접어 둔다 — 펼치면 비중 · 비율을 고친다(2026-11-11) -->
              <button v-if="cmpOn" type="button" class="adp-photo-fold" :aria-label="cmpIndOpen ? '접기' : '펼치기'" @click.stop="cmpIndOpen = !cmpIndOpen"><img :src="chevronDownIcon" :class="['adp-chev', { up: !cmpIndOpen }]" alt="" /></button>
            </div>
          <div v-show="!cmpOn || cmpIndOpen" class="adp-ind-body">
            <!-- 빌라 개별성 · 호실 개별성 — 넓으면 나란히, 좁으면 위아래 -->
            <div class="adp-ind-pair">
            <table v-for="(g, gi) in indivGroups" :key="g.title" class="adp-table adp-ind-table">
              <colgroup>
                <col style="width: 96px" /><col /><col style="width: 68px" />
              </colgroup>
              <!-- 칸 이름 줄 — '빌라 개별성 · 호실 개별성' 제목 줄은 없애고 구분 · 내용 · 비율로 (앱·웹).
                   thead 라 표 공통 규칙으로 위 모서리가 둥글다 -->
              <!-- 아파트 구역 내 개별성의 % 는 단지 점수 비중(가격을 바꾸지 않는다) — '비중', 단지 내 개별성은 가격 보정 '비율'(2026-11-11) -->
              <thead><tr class="adp-ind-head"><th>구분</th><th>내용</th><th>{{ isApartment && gi === 0 ? '비중' : '비율' }}</th></tr></thead>
              <tbody>
                <tr v-for="item in g.items" :key="item.id">
                  <th :class="['adp-ind-label', { survey: item.survey, auto: INDIV_AUTO.has(item.id) }]" :title="INDIV_AUTO.has(item.id) ? 'PDF · 건축물대장에서 자동으로 채우는 항목' : undefined">{{ item.label }}</th>
                  <td class="adp-ind-ctl">
                    <div :class="['row', { left: indivEditing && (item.yearMonth || item.half) }]">
                      <template v-if="item.yearMonth">
                        <button
                          v-if="indivEditing"
                          type="button"
                          class="adp-ind-input adp-ind-year"
                          @click="indivAgeOpen = true"
                        >{{ indivValue('ind.age') || '연월 선택' }}</button>
                        <strong v-else>{{ indivValue('ind.age') || '-' }}</strong>
                        <span v-if="indivAgeYears" class="adp-ind-years">/ {{ indivAgeYears }}</span>
                      </template>
                      <template v-else-if="item.custom === 'units'">
                        <span v-if="indivEditing" class="adp-sum-pair units">
                          <input class="adp-ind-input" inputmode="numeric" :value="sumVal('sum.units')" placeholder="세대수" @input="setSumVal('sum.units', ($event.target as HTMLInputElement).value)" />세대 /
                          <input class="adp-ind-input" inputmode="numeric" :value="sumVal('sum.areaUnits')" placeholder="해당면적" @input="setSumVal('sum.areaUnits', ($event.target as HTMLInputElement).value)" />세대
                        </span>
                        <strong v-else>{{ indivUnitsText }}</strong>
                      </template>
                      <template v-else-if="item.custom === 'dong'">
                        <span v-if="indivEditing" class="adp-sum-pair">
                          총<input class="adp-ind-input" inputmode="numeric" :value="indivValue('ind.dongTotal')" placeholder="0" @input="setIndivValue('ind.dongTotal', ($event.target as HTMLInputElement).value)" />개동 /
                          입지조건<input class="adp-ind-input" :value="indivValue('ind.dongNote')" placeholder="500m내" @input="setIndivValue('ind.dongNote', ($event.target as HTMLInputElement).value)" />
                        </span>
                        <strong v-else>{{ indivDongText }}</strong>
                      </template>
                      <template v-else-if="item.custom === 'floor'">
                        <span v-if="indivEditing" class="adp-sum-pair">
                          <input class="adp-ind-input" inputmode="numeric" :value="sumVal('sum.floorTotal')" placeholder="전체" @input="setSumVal('sum.floorTotal', ($event.target as HTMLInputElement).value)" />층 중
                          <input class="adp-ind-input" inputmode="numeric" :value="sumVal('sum.floorCurrent')" placeholder="해당" @input="setSumVal('sum.floorCurrent', ($event.target as HTMLInputElement).value)" />층
                        </span>
                        <strong v-else>{{ indivFloorText }}</strong>
                      </template>
                      <template v-else-if="item.combo">
                        <strong v-if="!indivEditing">{{ indivValue(item.id) || '-' }}</strong>
                        <div v-else class="adp-agency-multi adp-ind-multi">
                          <button
                            type="button"
                            class="adp-ind-input adp-agency-trigger"
                            @click="indivMultiOpen = indivMultiOpen === item.id ? '' : item.id"
                          >
                            <span :class="['txt', { ph: !indivValue(item.id) }]">{{ indivValue(item.id) || '선택' }}</span>
                            <span class="caret">▾</span>
                          </button>
                          <template v-if="indivMultiOpen === item.id">
                            <div class="adp-agency-backdrop" @click="indivMultiOpen = ''" />
                            <ul class="adp-agency-options">
                              <li
                                v-for="opt in item.options"
                                :key="opt"
                                :class="['adp-agency-option', { on: indivValue(item.id) === opt }]"
                                @click="pickIndivCombo(item.id, opt)"
                              >
                                <span>{{ opt }}</span>
                                <span v-if="indivValue(item.id) === opt" class="ck">✓</span>
                              </li>
                              <li class="adp-ind-combo-custom">
                                <input
                                  v-model="indivComboText"
                                  placeholder="직접 입력"
                                  @keydown.enter.prevent="applyIndivCombo(item.id)"
                                />
                                <button type="button" @click="applyIndivCombo(item.id)">확인</button>
                              </li>
                            </ul>
                          </template>
                        </div>
                      </template>
                      <template v-else-if="indivEditing">
                        <span v-if="item.text && item.suffix" class="adp-ind-suffix">
                          <input
                            class="adp-ind-input"
                            inputmode="decimal"
                            :value="indivValue(item.id).replace(/[^\d.]/g, '')"
                            placeholder="0"
                            @input="setIndivValue(item.id, ($event.target as HTMLInputElement).value.replace(/[^\d.]/g, ''))"
                          />{{ item.suffix }}
                        </span>
                        <input
                          v-else-if="item.text"
                          :class="['adp-ind-input', { half: item.half }]"
                          :value="indivValue(item.id)"
                          placeholder="입력"
                          @input="setIndivValue(item.id, ($event.target as HTMLInputElement).value)"
                        />
                        <div v-else-if="item.multi" class="adp-agency-multi adp-ind-multi">
                          <button
                            type="button"
                            class="adp-ind-input adp-agency-trigger"
                            @click="indivMultiOpen = indivMultiOpen === item.id ? '' : item.id"
                          >
                            <span :class="['txt', { ph: !indivValue(item.id) }]">{{ indivValue(item.id) || '선택' }}</span>
                            <span class="caret">▾</span>
                          </button>
                          <template v-if="indivMultiOpen === item.id">
                            <div class="adp-agency-backdrop" @click="indivMultiOpen = ''" />
                            <ul class="adp-agency-options">
                              <li
                                v-for="opt in item.options"
                                :key="opt"
                                :class="['adp-agency-option', { on: indivList(item.id).includes(opt) }]"
                                @click="toggleIndivMulti(item.id, opt)"
                              >
                                <span>{{ opt }}</span>
                                <span v-if="indivList(item.id).includes(opt)" class="ck">✓</span>
                              </li>
                            </ul>
                          </template>
                        </div>
                        <!-- 선택지가 셋 이하면 콤보 대신 버튼으로 바로 고른다 (다시 누르면 해제) -->
                        <span v-else-if="(item.options?.length ?? 0) <= 3" class="adp-ind-toggles">
                          <button
                            v-for="opt in item.options"
                            :key="opt"
                            type="button"
                            :class="['adp-toggle-btn', { active: indivValue(item.id) === opt }]"
                            @click="setIndivValue(item.id, indivValue(item.id) === opt ? '' : opt)"
                          >{{ opt }}</button>
                        </span>
                        <select
                          v-else
                          class="adp-ind-input"
                          :value="indivValue(item.id)"
                          @input="setIndivValue(item.id, ($event.target as HTMLSelectElement).value)"
                        >
                          <option value="">선택</option>
                          <option v-for="opt in item.options" :key="opt" :value="opt">{{ opt }}</option>
                        </select>
                        <template v-if="item.sub">
                          <div v-if="item.sub.combo" class="adp-agency-multi adp-ind-multi">
                            <button
                              type="button"
                              class="adp-ind-input adp-agency-trigger"
                              @click="indivMultiOpen = indivMultiOpen === item.sub!.id ? '' : item.sub!.id"
                            >
                              <span :class="['txt', { ph: !indivValue(item.sub.id) }]">{{ indivValue(item.sub.id) || item.sub.label }}</span>
                              <span class="caret">▾</span>
                            </button>
                            <template v-if="indivMultiOpen === item.sub.id">
                              <div class="adp-agency-backdrop" @click="indivMultiOpen = ''" />
                              <ul class="adp-agency-options">
                                <li
                                  v-for="opt in item.sub.options"
                                  :key="opt"
                                  :class="['adp-agency-option', { on: indivValue(item.sub!.id) === opt }]"
                                  @click="pickIndivCombo(item.sub!.id, opt)"
                                >
                                  <span>{{ opt }}</span>
                                  <span v-if="indivValue(item.sub!.id) === opt" class="ck">✓</span>
                                </li>
                                <li class="adp-ind-combo-custom">
                                  <input
                                    v-model="indivComboText"
                                    placeholder="직접 입력"
                                    @keydown.enter.prevent="applyIndivCombo(item.sub!.id)"
                                  />
                                  <button type="button" @click="applyIndivCombo(item.sub!.id)">확인</button>
                                </li>
                              </ul>
                            </template>
                          </div>
                          <select
                            v-else
                            class="adp-ind-input"
                            :value="indivValue(item.sub.id)"
                            @input="setIndivValue(item.sub!.id, ($event.target as HTMLSelectElement).value)"
                          >
                            <option value="">{{ item.sub.label }}</option>
                            <option v-for="opt in item.sub.options" :key="opt" :value="opt">{{ opt }}</option>
                          </select>
                        </template>
                      </template>
                      <template v-else>
                        <strong v-if="item.id === 'ind.parking'">{{ indivParkingText }}</strong>
                        <template v-else>
                          <strong>{{ indivDisplay(item) }}</strong>
                          <strong v-if="item.sub">/ {{ indivValue(item.sub.id) || '-' }}</strong>
                        </template>
                      </template>
                      <span v-if="item.id === 'ind.parking' && indivEditing && indivParkingPerHome" class="adp-ind-years">/ {{ indivParkingPerHome }}</span>
                    </div>
                  </td>
                  <td class="adp-ind-rate">
                    <span v-if="indivEditing" class="adp-ind-rate-row">
                      <input
                        class="adp-ind-input rate"
                        :value="indivValue(`${item.id}.rate`)"
                        :placeholder="indivRateNum(item)"
                        @input="setIndivValue(`${item.id}.rate`, ($event.target as HTMLInputElement).value.replace('%', '').trim())"
                      />%
                    </span>
                    <!-- 단지 내 개별성(층 ~ 수리유무)은 고른 내용에 따라 + / − 를 붙인다(2026-11-11). 나머지는 비율 그대로 -->
                    <span v-else-if="UNIT_IDS.includes(item.id) && unitSign(item.id) !== 0" :class="['adp-ind-adj', unitSign(item.id) > 0 ? 'up' : 'down']">{{ pctText(unitAdj(item.id)) }}</span>
                    <span v-else>{{ indivRateOf(item) }}</span>
                  </td>
                </tr>
              </tbody>
            </table>
            </div>
            <!-- 개별성 적용가 줄은 뺐다 — 웹(2026-11-06) · 앱(2026-11-09) -->
          </div>
          </div>

            <!-- 고른 단지 전세 칸 줄 — 시세분석 결론 칸 줄과 같은 꼴(2026-11-11). 아래 표 · 지도에서 고른 단지(처음엔 선정물건)의 같은 평형 전세 -->
            <section v-if="webEmbed && sonpumMode" class="adp-dm-block boxed cmp-box cmp-est-box o-est">
              <div class="cmp-est-h"><h3><span class="cmp-no">②</span>{{ cmpN }} 입지비교<span class="cmp-scope-chip">{{ [sonApp ? '' : supRegion?.sigungu, supRegion?.dong].filter(Boolean).join(' ') || surveyAreaLabel }}<template v-if="cmpPick && cmpPicked"> · {{ cmpPicked.name || cmpPicked.jibun }}</template></span><span class="cmp-q">{{ isApartment ? '내가 선정한 아파트 단지는 몇 등일까?' : '내가 선정한 빌라는 주변 유사 빌라 중 몇 등일까?' }}</span></h3>
                <span class="cmp-est-desc"><svg class="cmp-flt" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h18l-7 8.5V19l-4 2v-8.5z" /></svg><span class="cmp-desc-hi">필터 기준 검색</span><span class="cmp-scope">{{ cmpScopeText }}</span></span>
              </div>
              <div :class="['cmp-est', { bare: !isApartment }]">
                <!-- 내비게이터(위 여섯 칸) — 빌라는 뺐다: 동 전체로 계산해 리스트와 숫자가 달랐다(2026-11-12 사용자). 아파트는 그대로 -->
                <div v-if="isApartment" class="cmp-tiles">
                  <!-- 단지를 고르기 전엔 동 전체(평균 · 최저 · 최고 · 평당가 · 단지 수 · 건수), 고르면 그 단지(평균 · 최저 · 최고 · 평당가 · 면적 · 건수). 칸 자리는 그대로 — 흔들리지 않게 -->
                  <template v-if="cmpPick">
                  <!-- 단지를 고르면 그 단지 '같은 평형(전용면적이 같은 거래)'만의 평균 — 단지 전체로 읽히지 않게 면적을 적는다(2026-11-11 사용자) -->
                  <div class="cmp-tile key"><span class="k">해당평형 평균 {{ cmpKind }}가</span><span class="v">{{ cmpEst ? cmpEok(cmpEst.avg) : '-' }}</span></div>
                  <div class="cmp-tile"><span class="k">최저가</span><span class="v">{{ cmpEst ? cmpEok(cmpEst.min) : '-' }}</span></div>
                  <div class="cmp-tile"><span class="k">최고가</span><span class="v">{{ cmpEst ? cmpEok(cmpEst.max) : '-' }}</span></div>
                  <div class="cmp-tile"><span class="k">평균 평당가</span><span class="v">{{ cmpEst ? cmpPy(cmpEst.perPy) : '-' }}</span></div>
                  <div class="cmp-tile"><span class="k">{{ isApartment ? '면적 공급(전용)' : '전용(㎡/평)' }} / 연식</span><span class="v sm">{{ cmpPicked ? cmpArea(cmpPicked.supply, cmpPicked.area) : '-' }}</span><span class="s">{{ cmpEst?.year ? `${cmpEst.year}년식` : '-' }}</span></div>
                  <div class="cmp-tile"><span class="k">{{ cmpKind }} 거래건수</span><span class="v">{{ cmpEst?.n ?? 0 }}건</span></div>
                  </template>
                  <template v-else>
                  <div class="cmp-tile key"><span class="k">평균 {{ cmpKind }}가 · {{ supRegion?.dong || '동 전체' }}</span><span class="v">{{ cmpAll ? cmpEok(cmpAll.avg) : '-' }}</span></div>
                  <!-- 고르기 전 최저 · 최고는 동 전체(평균과 같은 거래), 중간값은 뺐다(2026-11-12 사용자) -->
                  <div class="cmp-tile"><span class="k">최저가</span><span class="v">{{ cmpAll?.min ? cmpEok(cmpAll.min) : '-' }}</span></div>
                  <div class="cmp-tile"><span class="k">최고가</span><span class="v">{{ cmpAll?.max ? cmpEok(cmpAll.max) : '-' }}</span></div>
                  <div class="cmp-tile"><span class="k">평균 평당가</span><span class="v">{{ cmpAll ? cmpPy(cmpAll.perPy) : '-' }}</span></div>
                  <div class="cmp-tile"><span class="k">{{ cmpN }} 수</span><span class="v">{{ cmpAll?.complexes ?? 0 }}곳</span></div>
                  <div class="cmp-tile"><span class="k">{{ cmpKind }} 거래건수</span><span class="v">{{ cmpAll?.n ?? 0 }}건</span></div>
                  </template>
                </div>
                <!-- 근거 거래 한 줄 — 건물 · 단지를 고르면 칸 줄이 어느 거래로 계산됐는지. 고르기 전엔 안내만(자리를 늘 두어 지도가 위아래로 출렁이지 않게) -->
                <p class="cmp-basis"><template v-if="cmpBasis"><b class="k">근거</b><template v-if="cmpBasis.n"><span v-for="(t, i) in cmpBasis.shown" :key="i" class="d"><i v-if="i" class="sep">|</i>{{ t }}</span><span v-if="cmpBasis.more" class="more">외 {{ cmpBasis.more }}건</span></template><span v-else class="d">기간 안 {{ cmpKind }} 거래없음</span><span class="cmp-basis-nt">{{ cmpCondText }} 거래만 셌습니다{{ cmpBasis.out ? ` · 다른 평형 ${cmpBasis.out}건은 빠졌습니다` : '' }}</span></template><span v-else class="hint">{{ sonApp ? '리스트' : '리스트나 지도' }}에서 {{ cmpN }}를 선택하세요</span></p>
              </div>
                          <!-- 칸 줄과 지도 · 표는 한 상자(2026-11-11) -->
              <div class="cmp-gap" />


              <!-- 지도 — 시세분석 지도와 같은 도구 막대(주변 · 로드뷰 …) · 전체화면. 전체화면이면 body 로 옮겨 화면을 채우고 오른쪽에 단지 목록 -->
              <div v-if="!sonApp" class="cmp-map-slot">
              <Teleport to="body" :disabled="!cmpFs">
              <div :class="['cmp-map', { fs: cmpFs }]">
                <!-- 전체화면 위 파란 띠(닫기 · 제목)는 걷었다 — 닫기는 오른쪽 위 도구 막대, 제목 · 사건 · 동은 왼쪽 목록 머리로(2026-12-03 사용자) -->
                <!-- 지도 칸 — 도구 막대 · 전체화면 단추는 이 칸 안에(전체화면에서 오른쪽 목록과 겹치지 않게) -->
                <div class="cmp-map-box">
                  <div ref="cmpMapEl" class="cmp-map-in" />
                  <KakaoMapTools v-if="cmpTools" :k="cmpTools.k" :map="cmpTools.map" :boxes="!isApartment" :near="cmpMePoint" :fs="cmpFs ? 'on' : 'off'" @fs="cmpFs = !cmpFs" />
                  <TmBoxOpts v-if="!isApartment" class="tmo" />
                  <div v-if="cmpRegLegend.length" class="reg-lg" aria-label="동 색 범례"><b>{{ tmVal === 'price' ? '매매가 중간값' : '전용단가 중간값' }}</b><span v-for="l in cmpRegLegend" :key="l.t"><i :style="{ background: l.c }" />{{ l.t }}</span></div>
                  <!-- 전체화면 단추는 오른쪽 도구 막대 ＋ 위로(2026-12-02 사용자) -->
                  <!-- 범례 — 시세분석 지도처럼 왼쪽 아래(2026-11-11) -->
                  <div :class="['cmp-map-legend', { villa: !isApartment }]" data-dk-skip><span><svg v-if="!isApartment" class="leg-pin" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M12 22s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12Z" fill="#e03131" stroke="#fff" stroke-width="1.5" /><circle cx="12" cy="10" r="2.6" fill="#fff" /></svg><i v-else class="dot me" />선정물건</span><span><i class="dot" />{{ isApartment ? `비교 ${cmpN}` : '유사빌라' }}</span><span v-if="cmpRange !== 'dong'"><i class="ring dash blue" />반경 {{ (cmpRange as number) >= 1000 ? `${(cmpRange as number) / 1000}km` : `${cmpRange}m` }}</span></div>
                  <p v-if="!cmpRows.some((r) => r.point)" class="cmp-wait">{{ supLoaded ? `${cmpN} 위치를 찾는 중입니다…` : '실거래를 받는 중입니다…' }}</p>
                </div>
                <aside v-if="cmpFs" class="cmp-fs-list">
                  <!-- 접기 — 지도를 넓게 보게 목록을 접는다(머리 줄만 남김, 2026-11-11 사용자) -->
                  <div class="cmp-fs-lh"><b>{{ cmpN }} 입지비교<small>{{ [caseDash(auction?.caseNumber), [supRegion?.sigungu, supRegion?.dong].filter(Boolean).join(' ')].filter(Boolean).join(' · ') }}</small></b><span class="cmp-fs-n">{{ cmpHold ? `받는 중 ${cmpProg.done.toLocaleString('ko-KR')} / ${cmpProg.total.toLocaleString('ko-KR')}` : `${cmpRows.length}곳` }}</span><button type="button" class="cmp-fs-fold" :aria-label="cmpFsFold ? '목록 펼치기' : '목록 접기'" :aria-expanded="!cmpFsFold" @click="cmpFsFold = !cmpFsFold"><img :src="chevronDownIcon" :class="['adp-chev', { up: !cmpFsFold }]" alt="" /></button></div>
                  <!-- 전체화면 거르기 — 왼쪽 창 머리 아래(목록 바로 위, 접어도 남는다). 밖과 같은 부품(필터 기본 부품 세트)을 좁은 꼴로 — 엘베 · 층 · 기준까지 같은 값(2026-11-12 사용자) -->
                  <SearchFilterBar v-model:draft="cmpDraft" compact :range-options="CMP_RANGES" :period-options="CMP_PERIODS_REF" :hide="webEmbed ? ['period'] : []" :kind-count="cmpKindCount" :base-area="supMyArea" :base-year="cmpMyYear" :area-max="cmpAreaBarMax" :year-min="CMP_YEAR_MIN" :year-max="cmpYearMax" :sim-range="cmpSimRanges" :is-default="cmpIsDefault" :can-save="cmpLiveReady" :loading="cmpLoading" :saving="cmpSaving" :saved="cmpSnapOn && !cmpDirty" :saved-day="cmpSnapDay" @apply="cmpApply" @reset="cmpReset" @save="cmpSave" />
                  <template v-if="!cmpFsFold">
                  <!-- 단지 줄을 테두리 상자 하나로 묶고 위에 회색 머리(단지 · 평균 ○○가) — 줄마다 '평균 ○○가'를 적지 않는다(2026-11-11 사용자) -->
                  <div class="cmp-fs-rows">
                  <div class="cmp-fs-rh"><span>{{ cmpN }}</span><span>평균 {{ cmpKind }}가</span></div>
                  <button v-for="r in cmpViewRows" :key="cmpKeyOf(r)" type="button" :class="['cmp-fs-row', { on: cmpIsOn(r), mine: r.mine }]" @click="cmpFsGo(r)">
                    <span class="nm"><span class="nm-line"><b class="nmt">{{ r.name || r.jibun }}</b><span v-if="cmpIsMyUnit(r)" class="cmp-tag">선정물건</span><span v-else-if="r.mine" class="cmp-tag same">{{ isApartment ? '동일단지' : '동일빌라' }}</span></span><small>입지 {{ cmpScore(r.tot) }}{{ cmpRankOf.get(cmpKeyOf(r)) ? ` · ${cmpRankOf.get(cmpKeyOf(r))}위` : '' }} · {{ cmpArea(r.supply, r.area) }}{{ r.buildYear ? ` · ${r.buildYear}년` : '' }}</small></span>
                    <!-- 금액은 이름 줄 높이, 그 아래 종합 줄 높이에 거래건수(2026-11-11 사용자) -->
                    <span class="pr">{{ cmpMoney(cmpKind === '매매' ? r.saleAvg : r.jeonseAvg) }}<small>{{ r.deals.filter((d) => (cmpKind === '전세' ? d.kind === '전세' : d.kind !== '전세' && d.kind !== '월세')).length }}건</small></span>
                  </button>
                  </div>
                  <!-- 보고 있는 단지의 입지 · 구역 내 개별성 — 탭 없이 위아래로 한눈에(단지 4~5곳이라 높이가 된다, 2026-11-11 사용자) -->
                  <!-- 한 상자 — 제목은 보고 있는 단지 이름 + 종합점수 · 순위, 안에 입지 · 구역 내 개별성(2026-11-11 사용자) -->
                  <div v-if="cmpPicked" class="cmp-fs-places">
                    <p class="cmp-fs-pt"><b>{{ cmpPicked.name || cmpPicked.jibun }}</b><span v-if="cmpIsMyUnit(cmpPicked)" class="cmp-tag">선정물건</span><span v-else-if="cmpPicked.mine" class="cmp-tag same">{{ isApartment ? '동일단지' : '동일빌라' }}</span><em v-if="cmpRankOf.get(cmpKeyOf(cmpPicked))">입지 <b>{{ cmpRankOf.get(cmpKeyOf(cmpPicked)) }}위</b> / {{ cmpRankOf.size }}곳</em></p>
                    <div class="cmp-fs-sec">
                    <p class="cmp-fs-ph"><b>입지</b><em>입지점수 <b>{{ cmpScore(cmpPicked.loc) }}</b> / 100</em></p>
                    <span v-for="x in cmpLocParts(cmpPicked)" :key="x.cond"><i>{{ x.pl?.ic ?? '·' }}</i><span class="c">{{ x.cond }}</span><b>{{ x.pl ? `${cmpPlaceName(x.pl.name)} ${x.pl.m.toLocaleString('ko-KR')}m` : '1km 안에 없음' }}</b><em class="sc">{{ Math.round(x.score) }}점</em></span>
                    </div>
                  </div>
                  </template>
                </aside>
              </div>
              </Teleport>
              </div>
              <p v-if="!cmpConds.length" class="cmp-noroom">매매수요 조사 맨 위에서 <b>룸수</b>를 고르면 세대구성에 맞는 입지조건과 {{ cmpN }}별 입지등수가 나옵니다.</p>
              <!-- 검색 거르기 — 지도와 빌라 · 단지 리스트 사이(2026-11-12 사용자). 부품 하나(components/SearchFilterBar, '필터 기본 부품 세트' 2026-11-12). 다른 화면은 이 부품을 그대로 끼우고 hide 로 뺄 항목만 끈다 -->
              <SearchFilterBar ref="cmpBarRef" v-model:draft="cmpDraft" :compact="sonApp" :range-options="CMP_RANGES" :period-options="CMP_PERIODS_REF" :hide="webEmbed ? ['period'] : []" :kind-count="cmpKindCount" :base-area="supMyArea" :base-year="cmpMyYear" :area-max="cmpAreaBarMax" :year-min="CMP_YEAR_MIN" :year-max="cmpYearMax" :sim-range="cmpSimRanges" :is-default="cmpIsDefault" :can-save="cmpLiveReady" :loading="cmpLoading" :saving="cmpSaving" :saved="cmpSnapOn && !cmpDirty" :saved-day="cmpSnapDay" @apply="cmpApply" @reset="cmpReset" @save="cmpSave" />
              <div class="son-demand sup-tbl">
                <div class="adm-table-wrap">
                  <table class="adm-table cmp-tbl">
                    <colgroup><col style="width: 200px" /></colgroup>
                    <thead><tr>
                      <th>{{ cmpN }} 리스트<small>{{ isApartment ? '(공급(전용))' : '(전용 ㎡/평)' }}</small></th>
                      <th :aria-sort="cmpSortAria('tot')" @click="cmpSortBy('tot')">입지점수<i :class="['sdir', { on: cmpSortK === 'tot' }]" aria-hidden="true">{{ cmpSortK === 'tot' && cmpSortDir === 'asc' ? '▲' : '▼' }}</i><small>100점 · 거리</small></th><th>순위<small>입지</small></th><th :aria-sort="cmpSortAria('year')" @click="cmpSortBy('year')">연식<i :class="['sdir', { on: cmpSortK === 'year' }]" aria-hidden="true">{{ cmpSortK === 'year' && cmpSortDir === 'asc' ? '▲' : '▼' }}</i><small>(건축년도)</small></th><th v-if="!isApartment">엘베<small>(건축물대장)</small></th><th :aria-sort="cmpSortAria('sale')" @click="cmpSortBy('sale')">평균 매매가<i :class="['sdir', { on: cmpSortK === 'sale' }]" aria-hidden="true">{{ cmpSortK === 'sale' && cmpSortDir === 'asc' ? '▲' : '▼' }}</i><small>(최근 {{ cmpMonths }}개월)</small></th><th :aria-sort="cmpSortAria('jeonse')" @click="cmpSortBy('jeonse')">평균 전세가<i :class="['sdir', { on: cmpSortK === 'jeonse' }]" aria-hidden="true">{{ cmpSortK === 'jeonse' && cmpSortDir === 'asc' ? '▲' : '▼' }}</i><small>(최근 {{ cmpMonths }}개월)</small></th><th>전용 평당가<small>({{ cmpKind }})</small></th><th>전세가율<small>전세 ÷ 매매</small></th>
                    </tr></thead>
                    <tbody>
                      <tr v-for="r in cmpViewRows" :key="cmpKeyOf(r)" :class="['cmp-row', { mine: r.mine, on: cmpIsOn(r) }]" tabindex="0" @click="cmpToggle(cmpKeyOf(r))" @keydown.enter="cmpToggle(cmpKeyOf(r))">
                        <td class="nm" :data-tip="r.name || r.jibun" data-tip-pos="left"><span class="cmp-nm-line"><span class="cmp-nm">{{ r.name || r.jibun }}</span><span v-if="cmpIsMyUnit(r)" class="cmp-tag">선정물건</span><span v-else-if="r.mine" class="cmp-tag same">{{ isApartment ? '동일단지' : '동일빌라' }}</span></span><small class="sup-tbl-sub">{{ cmpArea(r.supply, r.area) }}</small></td>
                        <!-- 점수를 누르면 계산 내역 팝업(조건별 등수 칸은 팝업으로, 2026-11-11 시안) -->
                        <td class="n"><button type="button" class="cmp-sc" :aria-label="`${r.name || r.jibun} 입지 점수 계산 보기`" @click.stop="cmpPopOpen('loc', r, $event)">{{ cmpScore(r.loc) }}<i class="cmp-sc-arr" aria-hidden="true">›</i></button></td>
                        <td class="n"><span v-if="cmpRankOf.get(cmpKeyOf(r))" :class="['cmp-rk', { r1: cmpRankOf.get(cmpKeyOf(r)) === 1 }]">{{ cmpRankOf.get(cmpKeyOf(r)) }}</span><template v-else>-</template></td>
                        <!-- 연식은 시세 묶음 앞(순위 묶음 · 시세 묶음으로 나눈다, 2026-11-11) -->
                        <td class="n">{{ r.buildYear ? `${r.buildYear}년` : '모름' }}<small v-if="r.buildYear" class="sup-tbl-sub">{{ new Date().getFullYear() - r.buildYear + 1 }}년차</small></td>
                        <!-- 엘베 — 빌라만, 연식 옆(2026-11-12 사용자) -->
                        <td v-if="!isApartment" class="n">{{ cmpElevTx(r) }}</td>
                        <!-- 고른 거래 쪽 평균을 굵게. 중간값은 고른 거래(매매 · 전세)의 가운데 값 -->
                        <!-- 가격 밑에 그 평균을 낸 거래 건수(2026-11-12 사용자) -->
                        <td class="n amt"><b v-if="cmpKind === '매매'">{{ cmpMoney(r.saleAvg) }}</b><template v-else>{{ cmpMoney(r.saleAvg) }}</template><small v-if="cmpDealN(r, '매매')" class="sup-tbl-sub">{{ cmpDealN(r, '매매') }}건</small></td>
                        <td class="n amt"><b v-if="cmpKind === '전세'">{{ cmpMoney(r.jeonseAvg) }}</b><template v-else>{{ cmpMoney(r.jeonseAvg) }}</template><small v-if="cmpDealN(r, '전세')" class="sup-tbl-sub">{{ cmpDealN(r, '전세') }}건</small></td>
                        <!-- 입지 순위대로 전용 평당가가 늘어선다 · 비슷한 연식은 전세가율이 비슷하다(강의 2026-11-11) -->
                        <td class="n">{{ cmpPerPy(r) > 0 ? `${Math.round(cmpPerPy(r) / 1e4).toLocaleString('ko-KR')}만` : '-' }}</td>
                        <td class="n">{{ cmpJeonseRate(r) > 0 ? `${Math.round(cmpJeonseRate(r))}%` : '-' }}</td>
                      </tr>
                      <tr v-if="cmpHold"><td :colspan="isApartment ? 8 : 9" class="cmp-dim">{{ cmpN }} 정보를 받는 중입니다 · {{ cmpProg.done.toLocaleString('ko-KR') }} / {{ cmpProg.total.toLocaleString('ko-KR') }}곳 — 다 받으면 한 번에 보여 드립니다</td></tr>
                      <tr v-else-if="!cmpRows.length"><td :colspan="isApartment ? 8 : 9" class="cmp-dim">{{ supLoaded ? `범위 안에 견줄 ${cmpN} 거래가 없습니다.` : '실거래를 받는 중입니다…' }}</td></tr>
                    </tbody>
                  </table>
                </div>
              </div>
              <!-- 비교할 단지(빌라)가 하나도 없을 때 — 표가 고장 난 줄 알았다(안산파크푸르지오 유사도 80% · 건축 2013~2023 에 구축 단지가 모두 빠짐, 2026-11-15 사용자) -->
              <p v-if="webEmbed && cmpNoOther" class="cmp-noroom cmp-none">{{ cmpNoOther }}</p>
              <!-- 밑 받침 — 필터를 보다가 리스트가 줄면 페이지가 짧아져 브라우저가 화면을 끌어올렸다. 줄어든 만큼 잠깐 받쳐 두고, 화면 밖으로 나가면 걷는다(2026-11-12 사용자) -->
              <div v-if="cmpSpacer" class="cmp-spacer" :style="{ height: `${cmpSpacer}px` }" aria-hidden="true" ref="cmpSpacerEl" />
              <!-- 선정물건에서 직접 고를 것 — 비어 있는 현장 · 수동 칸만. 누르면 그 점수 팝업(2026-11-11 시안) -->
              <div v-if="cmpTodo.length" class="cmp-todo"><b>선정물건에서 직접 고를 것 {{ cmpTodo.length }}개</b><span>{{ cmpTodo.map((t) => t.label).join(' · ') }}</span>
                <button v-if="cmpTodo.some((t) => t.kind === 'zone')" type="button" @click="cmpPopOpen('zone', cmpMineRow, $event)">개별성에서고르기</button>
                <button v-if="cmpTodo.some((t) => t.kind === 'loc')" type="button" @click="cmpPopOpen('loc', cmpMineRow, $event)">입지에서고르기</button>
              </div>
              <!-- 보고 있는 단지 거래 표는 뺐다 — 거래 하나하나는 가격(시세분석) 몫, 매매수요는 단지 리스트 평균으로 등수만 본다(2026-11-11 사용자) -->
              <!-- 점수 팝업 — 머리 줄을 잡고 옮긴다. 폰에서는 아래에서 올라오는 창(2026-11-11 시안) -->
            </section>
              <!-- 점수 창 — 웹 평가표 · 앱 ② 입지비교 같이 쓴다(앱은 아래에서 올라오는 창, 2026-11-14 사용자) -->
              <Teleport to="body">
                <div v-if="!webEmbed && cmpPop && cmpPopRow" class="cmp-pop-dim" aria-hidden="true" @click="cmpPop = null" />
                <div v-if="cmpPop && cmpPopRow && (!sonpumTab || sonpumTab === 'demand')" class="cmp-pop" role="dialog" aria-modal="false" :aria-label="`입지 창 ${cmpPopRow.name || cmpPopRow.jibun} ${CMP_POP_TITLE[cmpPop.kind]}`" :style="cmpPopPos ? { left: `${cmpPopPos.x}px`, top: `${cmpPopPos.y}px` } : {}">
                  <div class="cmp-pop-h" @pointerdown="cmpPopDown" @pointermove="cmpPopMove" @pointerup="cmpPopUp" @pointercancel="cmpPopUp"><span class="grip" aria-hidden="true">⋮⋮</span><h4><span class="cmp-pop-k">입지 창</span>{{ cmpPopRow.name || cmpPopRow.jibun }}<span v-if="cmpIsMyUnit(cmpPopRow)" class="cmp-tag">선정물건</span><span v-else-if="cmpPopRow.mine" class="cmp-tag same">{{ isApartment ? '동일단지' : '동일빌라' }}</span></h4><button type="button" aria-label="닫기" @click="cmpPop = null">×</button></div>
                  <div class="cmp-pop-b">
                    <template v-if="cmpPop">
                      <div class="son-demand sup-tbl"><div class="adm-table-wrap"><table class="adm-table cmp-tbl">
                        <colgroup><col style="width: 15%" /><col /><col style="width: 22%" /><col style="width: 13%" /><col style="width: 11%" /></colgroup>
                        <thead><tr><th>조건</th><th>가장 가까운 곳</th><th>직선거리 · 도보</th><th>점수</th><th>비중</th></tr></thead>
                        <tbody>
                          <tr v-for="x in cmpLocParts(cmpPopRow)" :key="x.cond">
                            <td>{{ x.cond }}</td>
                            <td class="lft cmp-place"><template v-if="x.pl"><span class="cmp-ic">{{ x.pl.ic }}</span>{{ cmpPlaceName(x.pl.name) }}<small v-if="x.ratio < 1" class="cmp-ratio">{{ x.rlab }} {{ Math.round(x.ratio * 100) }}%</small></template><template v-else>1km 안에 없음</template>
                              <!-- 초품아 — 선정물건만, 큰길을 건너면 초등학교 거리 점수 절반 -->
                              <span v-if="isApartment && cmpPopRow.mine && x.cond === '초등학교'" class="cmp-hug"><span class="cmp-ind-seg" role="group" aria-label="초등학교 가는 길 큰길"><button v-for="[v, t] in [['O', '큰길안건넘'], ['X', '큰길건넘']]" :key="v" type="button" :data-t="t" :class="{ on: indivValue('ind.schoolHug') === v }" :aria-pressed="indivValue('ind.schoolHug') === v" @click="indivPick(SCHOOL_HUG_ITEM, v)">{{ t }}</button></span></span></td>
                            <td class="n">{{ x.pl ? `${x.pl.m.toLocaleString('ko-KR')}m · ${Math.max(1, Math.round(walkMinOf(x.pl.m)))}분` : '-' }}</td>
                            <td class="n"><b>{{ Math.round(x.score) }}</b><small v-if="x.cut" class="cmp-auto">절반</small></td>
                            <td class="n">{{ x.w }}</td>
                          </tr>
                        </tbody>
                      </table></div></div>
                      <p class="cmp-formula">입지조건까지 거리가 가까울수록 선호도가 높습니다.<br>걸어서 5분 이내 100점 · 10분 80점 · 15분 40점 · 20분 넘으면 0점(직선거리 × {{ WALK_DETOUR }}를 길 따라 걷는 거리로, 분당 {{ WALK_M_PER_MIN }}m). 역은 노선, 학원가는 학원 수 비율을 곱합니다. 조건 점수 × 비중 ÷ 비중 합<template v-if="cmpPopRow.mine"> · 큰길을 건너면 초등학교 점수 절반</template><br>입지 점수 <b>{{ cmpScore(cmpPopRow.loc) }}</b> / 100</p>
                    </template>
                  </div>
                </div>
              </Teleport>

          </div>
        </section>

        <!-- 손품분석에서는 여기까지(본건사진 · 수요분석 · 입지/개별성) — 아래 카드들은 손품조사에서만 -->
        <!-- 실거래가 조사 — 손품분석에서는 이 카드의 네이버 매물조사만 시세조사 탭 아래(#sonNaverSlot)로 옮겨 보인다 -->
        <Teleport defer to="#sonNaverSlot" :disabled="!sonpumMode">
        <section v-show="!appPrice || sonSub === 'price'" :class="['adp-card', { 'son-under': appPrice }]">
          <!-- 앱 — '시세분석' 제목 줄 · 접기는 뺐다(위 탭이 '실거래분석', 2026-12-13 사용자) -->
          <header v-if="!sonpumMode && !appPrice" class="adp-card-head adp-survey-head" @click="toggleSection('survPrice')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.6 13.4 12 22l-9-9V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><path d="M7.5 7.5h.01"/></svg>시세분석</h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('survPrice') }]" alt="" />
          </header>
          <div v-if="sonpumMode || appPrice || !isCollapsed('survPrice')" :class="['adp-mkt-body', { 'app-price': appPrice || sonApp }]">
            <!-- 앱 — 웹 시세분석 그대로(기간 조회 · 매도가 예상 · 지도(접힘) · 거르기 · 근거 유사물건) -->
            <!-- 앱 실거래분석 — 웹 손품조사 시세 결과 그대로(필터 없이 저장 필터로): 시세 → 실거래(아래 엔진 목록) → 경매결과(운영), 2026-12-13 사용자 시안 -->
            <SonpumPricePage v-if="appPrice && auction" :key="auction.id" :auction="auction" :kind="priceKind" app />
            <div v-if="appPrice && isOperator && appEng?.aucOn" class="son-auc">
              <div class="spt-h"><b>경매결과</b><span class="adp-op-chip">운영</span><small>낙찰 {{ appAucList.length.toLocaleString('ko-KR') }}건 · 위 시세 조건</small></div>
              <p v-if="appEng.aucReady === false" class="adp-sub-note">낙찰 자료를 불러오는 중입니다…</p>
              <p v-else-if="!appAucList.length" class="adp-sub-note">조건에 맞는 낙찰이 없습니다.</p>
              <div v-for="x in appAucList" :key="x.i" class="sa-row">
                <div class="sa-1"><b class="sa-nm">{{ x.nm }}</b><b class="sa-pr">{{ x.pr }}</b></div>
                <div class="sa-2"><span class="sa-l">{{ x.day }} · {{ x.rate }} · {{ x.cha }} · 응찰 {{ x.bids }}</span><span class="sa-r"><span v-if="appWinners[x.cs]" class="sa-win">{{ appWinners[x.cs] }}</span><span class="sa-mo">{{ x.months }}</span><span :class="['sa-st', x.sold ? 's' : 'h']">{{ x.st }}</span><span v-if="x.deal" :class="['sa-dk', { d: x.deal === '직거래' }]">{{ x.deal }}</span></span></div>
                <div class="sa-3">{{ x.cs }}</div>
              </div>
            </div>
            <div :id="appPrice ? 'appUnitSlot' : undefined" :class="{ 'app-unit': appPrice }">
            <!-- 선정물건 호실 예상가 — 시세분석 탭(#sonUnitSlot)으로 옮겨 그린다(2026-11-11 사용자 시안). 기준가 = 시세분석 예상가, × (1 + 개별성 보정) + 수리 금액 -->
            <!-- 앱 — 이 자리(시세분석 카드 안 #appUnitSlot)에 그대로 그린다, 웹과 같은 내용 · 같은 계산(2026-11-13 사용자). 웹은 시세분석 탭(#sonUnitSlot)으로 옮긴다 -->
            <!-- 앱은 뺐다 — 보정 · 빌라/호실 개별성 · 선정물건 예상 매매가(2026-12-13 사용자 '실거래분석에서 보정 빼') -->
            <Teleport v-if="webEmbed && sonpumMode" defer to="#sonUnitSlot">
            <section class="adp-dm-block boxed cmp-box o-unit">
              <div class="cmp-est-h unit-h"><span class="unit-tag">보정</span><h3>선정물건 호실 예상가<span v-if="cmpMineRow" class="cmp-scope-chip">{{ cmpArea(cmpMineRow.supply, cmpMineRow.area) }}</span></h3><small class="cmp-q">{{ isApartment ? '같은 단지 안에서 내 호실의 가치는?' : '비슷한 빌라들 사이에서 내 호실의 가치는?' }}</small></div>
              <div :class="['cmp-bases', { one: !cmpBase.med }]" role="radiogroup" aria-label="예상가 기준"><button type="button" role="radio" :aria-checked="unitBasePick === 'avg'" :class="['cmp-base', { on: unitBasePick === 'avg' }]" @click="pickUnitBase('avg')"><span class="k">{{ cmpBase.label }}</span><span class="v">{{ cmpEok(cmpBase.value) }}</span><small v-if="cmpBase.note">{{ cmpBase.note }}</small><small v-if="cmpBase.formula" class="cmp-base-f">{{ cmpBase.formula }}</small></button>
                <!-- 중간값 — 두 칸 중 누른 것으로 아래 예상가를 낸다(처음엔 평균, 2026-11-12 사용자) -->
                <button v-if="cmpBase.med" type="button" role="radio" :aria-checked="unitBasePick === 'med'" :class="['cmp-base', { on: unitBasePick === 'med' }]" @click="pickUnitBase('med')"><span class="k">중간값</span><span class="v">{{ cmpEok(cmpBase.med) }}</span><small class="cmp-base-f">{{ cmpBase.medFormula }}</small></button></div>
              <!-- 구역 내 · 단지 내 개별성 — 가로로 나란히(좁으면 위아래, 2026-11-11 사용자) -->
              <!-- 구역 내 개별성 — 위 표가 모두 이 단지 거래면 접어 둔다(이미 담겨 있다). 다른 단지 거래가 섞이면 열려 % 로 보정 -->
              <div class="cmp-two pair">
                <!-- 안내는 표마다 위에 한 칸씩 — 옆 표로 넘어가지 않게(2026-11-13 사용자). 좁으면 안내 · 표 순서로 -->
                <div :class="['cmp-zone-off', 'cmp-guide', 'g-zone', { 'cmp-zone-guide': zoneApplied }]"><b>{{ isApartment ? '구역 내 개별성' : '빌라 개별성' }}</b><span v-if="zoneApplied">{{ isApartment ? '이 단지가 다른 단지보다' : '해당 경매빌라가 유사빌라보다' }} 나으면 +, 못하면 −</span><span v-else>고른 거래가 모두 이 단지라 꺼짐</span><button v-if="webEmbed" type="button" class="cmp-guide-reset" :disabled="!zoneResetOn" @click="resetRates(zoneRateKeys)">초기화</button></div>
                <div class="cmp-zone-off cmp-zone-guide cmp-guide g-unit"><b>{{ isApartment ? '단지 내 개별성' : '호실 개별성' }}</b><span>{{ isApartment ? '내 호실이' : '해당 경매호실이' }} 유사호실보다 나으면 +, 못하면 −</span><button v-if="webEmbed" type="button" class="cmp-guide-reset" :disabled="!unitResetOn" @click="resetRates(unitRateKeys)">초기화</button></div>
                <!-- 표는 늘 보인다 — 다른 단지(건물) 거래가 없으면 흐리게 막는다(2026-11-13 사용자) -->
                <div :class="['son-demand', 'sup-tbl', 'cmp-zone-wrap', 't-zone', { off: !zoneApplied }]" :inert="!zoneApplied || undefined" :aria-disabled="!zoneApplied || undefined"><div class="adm-table-wrap"><table class="adm-table cmp-tbl cmp-tbl-zone">
                  <colgroup><col style="width: 15%" /><col /><col style="width: 17%" /><col style="width: 29%" /></colgroup>
                  <thead><tr><th>{{ isApartment ? '구역 내 개별성' : '빌라 개별성' }}</th><th>{{ isApartment ? '이 단지' : '경매빌라' }}</th><th>비율</th><th>{{ isApartment ? '다른 단지와 비교' : '유사빌라와 비교' }}</th></tr></thead>
                  <tbody>
                    <!-- 구역 내 개별성 — 단지 자체(연식 · 주차 · 엘베 · 현관구조 · 경사 · 용적률). 기준가가 단지 평균이면 이미 담겨 있어 0(2026-11-11 사용자) -->
                    <tr v-for="item in ZONE_UNIT_ITEMS" :key="item.id"><td :class="['cmp-ind-nm', { auto: INDIV_AUTO.has(item.id) }]"><InfoTip v-if="webEmbed" :rows="indivTip(item)" align="start">{{ item.label }}</InfoTip><template v-else>{{ item.label }}</template></td>
                      <td class="lft cmp-ind-ct">
                        <template v-if="INDIV_AUTO.has(item.id) && !autoMissing(item.id)"><b>{{ indivAutoText(item) }}</b><small class="cmp-auto">자동</small></template>
                        <span v-else-if="item.options && ZONE_GRADED.has(item.id)" class="cmp-type-pick"><span class="cmp-ind-seg" role="radiogroup" :aria-label="`${item.label} 등급`"><button v-for="opt in ZONE_GRADE" :key="opt" type="button" role="radio" :data-t="opt" :class="{ on: indivPicked(item, opt) }" :aria-checked="indivPicked(item, opt)" @click="indivPickOne(item.id, opt, ZONE_GRADE)">{{ opt }}</button></span><span class="cmp-ind-seg" role="group" :aria-label="`${item.label} 근거`"><button v-for="opt in item.options.filter((o) => !ZONE_GRADE.includes(o))" :key="opt" type="button" :data-t="opt" :class="{ on: indivPicked(item, opt) }" :aria-pressed="indivPicked(item, opt)" @click="indivPick(item, opt)">{{ opt }}</button></span></span>
                        <span v-else-if="item.options" class="cmp-ind-seg" role="group" :aria-label="item.label"><button v-for="opt in item.options" :key="opt" type="button" :data-t="optText(item.id, opt)" :class="{ on: indivPicked(item, opt) }" :aria-pressed="indivPicked(item, opt)" @click="indivPick(item, opt)">{{ optText(item.id, opt) }}</button></span>
                        <b v-else>{{ indivAutoText(item) }}</b>
                      </td>
                      <td class="n"><span class="cmp-rate-in"><input inputmode="decimal" :value="rateTyped(item.id)" :placeholder="indivRateNum(item)" :aria-label="`${item.label} 비율`" @input="indivRateInput(item.id, ($event.target as HTMLInputElement).value)" />%<button v-if="webEmbed" type="button" :class="['cmp-rate-reset', { on: !!rateTyped(item.id) }]" :tabindex="rateTyped(item.id) ? 0 : -1" :aria-label="`${item.label} 기본값으로`" :data-tip="rateTyped(item.id) ? '기본값으로' : undefined" @click="resetIndivValue(`${item.id}.rate`)"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg></button></span></td>
                      <td class="cmp-zone-cmp-td"><span v-if="zoneMatched(item.id)" class="cmp-zone-match">시세분석 조건으로 맞춤 · 0%</span><span v-else class="cmp-ind-seg cmp-zone-cmp" role="radiogroup" :aria-label="`${item.label} — ${isApartment ? '이 단지가 다른 단지보다' : '경매빌라가 다른 빌라보다'}`"><button v-for="c in ZONE_CMP" :key="c.v" type="button" role="radio" :aria-checked="zoneCmpOf(item.id) === c.sg" :class="[c.v, { on: zoneCmpOf(item.id) === c.sg }]"  @click="pickZoneCmp(item.id, c.v)"><span class="k">{{ c.label }}</span><small v-if="c.sg">{{ cmpPct(c.sg, item.id) }}</small></button></span><small v-if="isApartment && !zoneMatched(item.id) && kaptOtherNote(item.id)" class="cmp-kapt">{{ kaptOtherNote(item.id) }}</small></td></tr>
                  </tbody>
                </table></div></div>
                <div class="son-demand sup-tbl t-unit"><div class="adm-table-wrap"><table class="adm-table cmp-tbl cmp-tbl-zone">
                  <colgroup><col style="width: 15%" /><col /><col style="width: 17%" /><col style="width: 29%" /></colgroup>
                  <thead><tr><th>{{ isApartment ? '단지 내 개별성' : '호실 개별성' }}</th><th>{{ isApartment ? '내 호실' : '경매호실' }}</th><th>비율</th><th>비교한 호실과 비교</th></tr></thead>
                  <tbody>
                    <template v-for="g in unitGroupsView" :key="g.title">
                    <tr v-for="item in g.items" :key="item.id"><td :class="['cmp-ind-nm', { auto: INDIV_AUTO.has(item.id) }]"><InfoTip v-if="webEmbed" :rows="indivTip(item)" align="start">{{ item.label }}</InfoTip><template v-else>{{ item.label }}</template></td>
                        <td class="lft cmp-ind-ct">
                          <!-- 자동 칸은 공식 자료 값 그대로(고치지 않는다). 자료에 없어 비었을 때만 직접 넣는다(2026-11-11 사용자) -->
                          <template v-if="INDIV_AUTO.has(item.id) && !autoMissing(item.id)"><b>{{ indivAutoText(item) }}</b><small class="cmp-auto">자동</small><small v-if="item.id === 'ind.floorNum' && cmpFloorsText" class="cmp-floors">{{ cmpFloorsText }}</small></template>
                          <template v-else-if="INDIV_AUTO.has(item.id)"><span v-if="item.id === 'ind.floorNum'" class="cmp-ind-in"><input inputmode="numeric" :value="sumVal('sum.floorTotal')" placeholder="전체" aria-label="전체 층" @input="setSumVal('sum.floorTotal', ($event.target as HTMLInputElement).value.replace(/[^\d]/g, '')); persistSoon()" />층 중<input inputmode="numeric" :value="sumVal('sum.floorCurrent')" placeholder="해당" aria-label="해당 층" @input="setSumVal('sum.floorCurrent', ($event.target as HTMLInputElement).value.replace(/[^\d]/g, '')); persistSoon()" />층</span><span v-else-if="item.options" class="cmp-ind-seg" role="group" :aria-label="item.label"><button v-for="opt in item.options" :key="opt" type="button" :data-t="optText(item.id, opt)" :class="{ on: indivPicked(item, opt) }" :aria-pressed="indivPicked(item, opt)" @click="indivPick(item, opt)">{{ optText(item.id, opt) }}</button></span><span v-else class="cmp-ind-in"><input :inputmode="item.yearMonth ? 'text' : 'decimal'" :value="indivValue(item.id)" :placeholder="item.yearMonth ? '2004-05' : item.id === 'ind.parking' ? '총 주차대수' : '0'" :aria-label="item.label" @input="indivPickText(item.id, ($event.target as HTMLInputElement).value, !!item.yearMonth)" />{{ item.yearMonth ? '' : item.id === 'ind.parking' ? '대' : item.suffix ?? '' }}</span><small class="cmp-auto">자료에 없어 직접 넣습니다</small></template>
                          <span v-else-if="unitPickGroups[item.id]" class="cmp-type-pick"><span v-for="grp in unitPickGroups[item.id]" :key="grp.label" class="cmp-ind-seg" role="radiogroup" :aria-label="grp.label"><button v-for="opt in grp.opts" :key="opt" type="button" role="radio" :data-t="opt" :class="{ on: indivPicked(item, opt) }" :aria-checked="indivPicked(item, opt)" @click="indivPickOne(item.id, opt, grp.opts)">{{ opt }}</button></span></span>
                          <span v-else class="cmp-ind-seg" role="group" :aria-label="item.label"><button v-for="opt in item.options" :key="opt" type="button" :data-t="optText(item.id, opt)" :class="{ on: indivPicked(item, opt) }" :aria-pressed="indivPicked(item, opt)" @click="indivPick(item, opt)">{{ optText(item.id, opt) }}</button></span>
                        </td>
                        <!-- 수리는 금액(만 원) — 고른 수리에 따른 기본 금액, 적으면 그 금액 -->
                        <td v-if="item.id === 'ind.repair'" class="n"><span class="cmp-rate-in"><input inputmode="numeric" :class="{ typed: !!indivValue('ind.repair.amt') }" :value="indivValue('ind.repair.amt') ? Number(indivValue('ind.repair.amt')).toLocaleString('ko-KR') : ''" :placeholder="repairDefaultMan().toLocaleString('ko-KR')" aria-label="수리 금액" @input="indivPickText('ind.repair.amt', ($event.target as HTMLInputElement).value)" />만<button v-if="webEmbed" type="button" :class="['cmp-rate-reset', { on: !!indivValue('ind.repair.amt') }]" :tabindex="indivValue('ind.repair.amt') ? 0 : -1" :aria-label="`${'수리 금액'} 기본값으로`" :data-tip="indivValue('ind.repair.amt') ? '기본값으로' : undefined" @click="resetIndivValue('ind.repair.amt')"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg></button></span></td>
                        <td v-else class="n"><span class="cmp-rate-in"><input inputmode="decimal" :value="rateTyped(rateIdOf(item.id))" :placeholder="indivRateNum({ ...item, id: rateIdOf(item.id) })" :aria-label="`${item.label} 비율`" @input="indivRateInput(rateIdOf(item.id), ($event.target as HTMLInputElement).value)" />%<button v-if="webEmbed" type="button" :class="['cmp-rate-reset', { on: !!rateTyped(rateIdOf(item.id)) }]" :tabindex="rateTyped(rateIdOf(item.id)) ? 0 : -1" :aria-label="`${item.label} 기본값으로`" :data-tip="rateTyped(rateIdOf(item.id)) ? '기본값으로' : undefined" @click="resetIndivValue(`${rateIdOf(item.id)}.rate`)"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg></button></span></td>
                        <td v-if="item.id === 'ind.repair'" :class="['n', 'adp-ind-adj', repairMan() > 0 ? 'up' : 'zero']">{{ repairText(repairMan()) }}</td>
                        <td v-else class="cmp-zone-cmp-td"><span v-if="item.id === 'ind.floorNum' && cmpFloorZero" class="cmp-zone-match">시세분석 조건으로 맞춤 · 0%</span><span v-else class="cmp-ind-seg cmp-zone-cmp" role="radiogroup" :aria-label="`${item.label} — 내 호실이 비교한 호실보다`"><button v-for="c in ZONE_CMP" :key="c.v" type="button" role="radio" :aria-checked="zoneCmpOf(item.id) === c.sg" :class="[c.v, { on: zoneCmpOf(item.id) === c.sg }]" @click="pickZoneCmp(item.id, c.v)"><span class="k">{{ c.label }}</span><small v-if="c.sg">{{ cmpPct(c.sg, rateIdOf(item.id)) }}</small></button></span></td></tr>
                    </template>
                    <tr class="cmp-sum"><td>합계</td><td /><td /><td :class="['n', 'adp-ind-adj', totalAdj[1] > 0 || repairMan() > 0 ? 'up' : totalAdj[0] < 0 ? 'down' : 'zero']"><b>{{ unitAdjText }}</b></td></tr>
                  </tbody>
                </table></div></div>
                <p class="cmp-ind-note"><template v-if="isApartment">왼쪽 내용 칸은 기록이고, 점수는 비교 단추로만 붙습니다. 비율은 기본값이 들어가 있고 눌러서 바꿀 수 있습니다. 층 · 타입 · 향 · 뷰 · 동 위치는 시세분석에서 고른 거래 호실과 비교해 고르세요. 내 호실이 나으면 +, 못하면 −, 같으면 0%입니다. 향 · 뷰 · 동 위치는 현장에서 직접 보고 고르는 것이 가장 정확합니다. 수리는 20평대 기준 금액입니다.</template><template v-else>왼쪽 내용 칸은 기록이고, 점수는 비교 단추로만 붙습니다. 비율은 기본값이 들어가 있고 눌러서 바꿀 수 있습니다. 층 · 타입 · 구조 · 향 · 일조량 · 뷰는 시세분석에서 고른 거래 호실과 비교해 고르세요. 경매호실이 나으면 +, 못하면 −, 같으면 0%입니다. 층 비율은 엘베가 없으면 4 · 5층 10% · 3층 5%, 엘베가 있으면 5층 10%이고 나머지는 5%입니다.</template></p>
              </div>
              <div class="cmp-est">
                <!-- 기준가 칸은 뺐다 — 위 기준가 카드와 같은 값이라 겹친다(2026-11-11 사용자) -->
                <div class="cmp-tiles two">
                  <div class="cmp-tile"><span class="k">보정</span><span class="v">{{ unitAdjText }}</span></div>
                  <div class="cmp-tile key est2"><span class="k">{{ webEmbed ? '② 매도가 예상 · 개별성 보정' : `② 선정물건 예상 ${unitKind}가` }}</span><span class="v">{{ cmpUnitEst }}</span><span v-if="cmpUnitFormula" class="s cut">{{ cmpUnitFormula }}</span><span v-if="zoneShareNote" class="s cut">{{ zoneShareNote }}</span><span v-if="cmpUnitClamp?.cut" class="s cut">{{ cmpUnitClamp.cut }}</span></div>
                </div>
              </div>
            </section>
            </Teleport>
            </div>
            <template v-if="!sonpumMode && !appPrice">
            <div class="adp-dm-head">
              <strong class="adp-dm-title">1. 실거래가 조사 <span class="adp-note-wrap"><button type="button" class="adp-note-btn" aria-label="설명" @mouseenter="noteEnter('deal', $event)" @mouseleave="noteLeave()" @click.stop="toggleNote('deal', $event)"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.6v.6" /></svg></button><span v-if="noteTip === 'deal'" class="adp-note-bubble" :style="noteStyle" @click.stop="noteTip = ''">유사 입지·개별성 필터 적용</span></span></strong>
              <button v-if="!editingSurvey.deal" class="adp-edit-btn" type="button" @click.stop="editingSurvey.deal = true"><svg class="adp-edit-ico" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>편집</button>
              <button v-else class="adp-edit-btn save" type="button" @click.stop="saveSurveyAndClose('deal')">완료</button>
            </div>



            <!-- ① 실거래가 — 예전 '평단가' 블록을 이 줄에 합쳤다 (실거래가 옆이 평단가) -->
            <div class="adp-mkt-block">
              <div class="adp-mkt-block-head">
                <span class="t">① <span :class="['mode', { sim: mktMode('d') === '유사물건' }]">{{ mktModeLabel('d', '경매지번', '유사물건') }}</span> 실거래가<em class="adp-mkt-auto">(매매·전세)</em><span class="adp-note-wrap"><button type="button" class="adp-note-btn adp-send-mark" aria-label="이 값이 어디서 오는지" @mouseenter="noteEnter('recv', $event)" @mouseleave="noteLeave()" @click.stop="toggleNote('recv', $event)"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="m3 11 18-8-8 18-2-7z" /></svg></button><span v-if="noteTip === 'recv'" class="adp-note-bubble rows" :style="noteStyle" @click.stop="noteTip = ''"><span v-for="(r, ri) in noteRows('recv')" :key="ri"><b :class="{ act: tipAct(r[0]) }">{{ tipLabel(r[0]) }}</b>{{ r[1] }}</span></span></span></span>
                <!-- 경매물건 / 유사물건 — 둘 다 회색, 고른 쪽만 파랗게 -->
                <span class="adp-mkt-modes">
                  <button
                    v-for="m in MKT_MODES"
                    :key="m"
                    type="button"
                    :class="['adp-mkt-mode', { on: mktMode('d') === m }]"
                    :aria-pressed="mktMode('d') === m"
                    @click="setMktMode('d', m)"
                  >{{ m }}</button>
                </span>
              </div>
              <div class="adp-mkt-cells c4 adp-dm-table center-y">
                <div :class="['cell', { lit: mktLit('area') }]" @mouseenter="litEnter('area')" @mouseleave="litLeave()" @click="litTap('area')">
                  <small>전용면적</small>
                  <span v-if="mktCaseEditable" class="adp-mkt-unit">
                    <input class="adp-mkt-input" inputmode="decimal" :value="mktAreaNum(mk('d', 'area'))" placeholder="0" @input="setMktVal(mk('d', 'area'), ($event.target as HTMLInputElement).value)" />㎡
                  </span>
                  <strong v-else class="adp-mkt-area1">{{ mktAreaText(mk('d', 'area')) }}</strong>
                </div>
                <div :class="['cell', { lit: mktLit('date') }]" @mouseenter="litEnter('date')" @mouseleave="litLeave()" @click="litTap('date')">
                  <small>거래일자 / 층</small>
                  <template v-if="mktCaseEditable">
                    <button
                      type="button"
                      class="adp-mkt-input adp-mkt-ym"
                      @click="mktDealYmKey = mk('d', 'year')"
                    >{{ mktVal(mk('d', 'year')) || '연월일' }}</button>
                    <input class="adp-mkt-input adp-mkt-floor" :value="mktVal(mk('d', 'floor'))" :placeholder="(mktMode('d') === MKT_MODES[0] ? subjectFloor : '') || '층'" @input="setMktVal(mk('d', 'floor'), ($event.target as HTMLInputElement).value)" />
                  </template>
                  <strong v-else class="adp-mkt-area1">{{ mktDealDateFloorText }}</strong>
                </div>
                <div :class="['cell', { lit: mktLit('real') }]" @mouseenter="litEnter('real')" @mouseleave="litLeave()" @click="litTap('real')">
                  <small>매매 실거래가</small>
                  <FormattedNumberInput v-if="mktCaseEditable" :model-value="mktVal(mk('d', 'real'))" mode="string" class="adp-mkt-input" placeholder="0" @update:model-value="setMktVal(mk('d', 'real'), $event)" />
                  <strong v-else class="hi">{{ mktMoney(mk('d', 'real')) }}</strong>
                </div>
                <div :class="['cell calc', { lit: mktLit('unit') }]" @mouseenter="litEnter('unit')" @mouseleave="litLeave()" @click="litTap('unit')">
                  <small>매매 평당가</small>
                  <strong class="hi">{{ mktUnitFromRealText }}</strong>
                </div>
              </div>
              <!-- 전세 줄 — 매매 줄과 같은 네 칸. 단지전체 표의 전세 옆 비행기가 여기로 들어온다 -->
              <div class="adp-mkt-cells c4 adp-dm-table center-y">
                <div :class="['cell', { lit: mktLit('jArea') }]" @mouseenter="litEnter('jArea')" @mouseleave="litLeave()" @click="litTap('jArea')">
                  <small>전용면적</small>
                  <span v-if="mktCaseEditable" class="adp-mkt-unit">
                    <input class="adp-mkt-input" inputmode="decimal" :value="mktAreaNum(mk('d', 'jArea'))" placeholder="0" @input="setMktVal(mk('d', 'jArea'), ($event.target as HTMLInputElement).value)" />㎡
                  </span>
                  <strong v-else class="adp-mkt-area1">{{ mktAreaText(mk('d', 'jArea')) }}</strong>
                </div>
                <div :class="['cell', { lit: mktLit('jDate') }]" @mouseenter="litEnter('jDate')" @mouseleave="litLeave()" @click="litTap('jDate')">
                  <small>거래일자 / 층</small>
                  <template v-if="mktCaseEditable">
                    <button
                      type="button"
                      class="adp-mkt-input adp-mkt-ym"
                      @click="mktDealYmKey = mk('d', 'jYear')"
                    >{{ mktVal(mk('d', 'jYear')) || '연월일' }}</button>
                    <input class="adp-mkt-input adp-mkt-floor" :value="mktVal(mk('d', 'jFloor'))" :placeholder="(mktMode('d') === MKT_MODES[0] ? subjectFloor : '') || '층'" @input="setMktVal(mk('d', 'jFloor'), ($event.target as HTMLInputElement).value)" />
                  </template>
                  <strong v-else class="adp-mkt-area1">{{ mktJeonseDateFloorText }}</strong>
                </div>
                <div :class="['cell', { lit: mktLit('jReal') }]" @mouseenter="litEnter('jReal')" @mouseleave="litLeave()" @click="litTap('jReal')">
                  <small>전세 실거래가</small>
                  <FormattedNumberInput v-if="mktCaseEditable" :model-value="mktVal(mk('d', 'jReal'))" mode="string" class="adp-mkt-input" placeholder="0" @update:model-value="setMktVal(mk('d', 'jReal'), $event)" />
                  <strong v-else class="hi">{{ mktMoney(mk('d', 'jReal')) }}</strong>
                </div>
                <!-- 전세가율은 세 번째 표로 옮겼다 — 그 자리에 전세 평당가를 둔다 -->
                <div class="cell calc">
                  <small>전세 평당가</small>
                  <strong class="hi">{{ mktJeonseUnitText }}</strong>
                </div>
              </div>
              <div class="adp-mkt-cells c4 adp-dm-table">
                <div :class="['cell', { lit: mktLit('pub') }]" @mouseenter="litEnter('pub')" @mouseleave="litLeave()" @click="litTap('pub')">
                  <small><button type="button" class="adp-dm-link" @click.stop="openOfficialPriceSite">공동주택가</button><span class="adp-note-wrap"><button type="button" class="adp-note-btn" aria-label="설명" @mouseenter="noteEnter('pubPrice', $event)" @mouseleave="noteLeave()" @click.stop="toggleNote('pubPrice', $event)"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.6v.6" /></svg></button><span v-if="noteTip === 'pubPrice'" class="adp-note-bubble rows" :style="noteStyle" @click.stop="noteTip = ''"><span v-for="(r, ri) in noteRows('pubPrice')" :key="ri"><b :class="{ act: tipAct(r[0]) }">{{ tipLabel(r[0]) }}</b>{{ r[1] }}</span></span></span><button
                    v-if="officialPriceState !== 'fresh'"
                    type="button"
                    class="adp-fetch-warn"
                    title="받아오지 못했습니다 — 눌러서 다시 받기"
                    aria-label="받아오지 못함 — 다시 받기"
                    @click.stop="fetchOfficialPrice()"
                  >!</button></small>
                  <FormattedNumberInput v-if="mktCaseEditable" :model-value="mktVal(mk('d', 'pub'))" mode="string" class="adp-mkt-input" :placeholder="officialPriceUsable > 0 ? officialPriceUsable.toLocaleString('ko-KR') : '0'" @update:model-value="setMktVal(mk('d', 'pub'), $event)" />
                  <strong v-else class="hi">{{ mktPubText }}</strong>
                </div>
                <div :class="['cell calc', { lit: mktLit('jeonse') }]" @mouseenter="litEnter('jeonse')" @mouseleave="litLeave()" @click="litTap('jeonse')">
                  <small class="adp-mkt-rate">
                    전세가
                    <template v-if="editingSurvey.deal">
                      <input class="adp-mkt-rate-input" inputmode="numeric" :value="mktVal(mk('d', 'rate'))" placeholder="126" @input="setMktVal(mk('d', 'rate'), ($event.target as HTMLInputElement).value)" />%
                    </template>
                    <template v-else>{{ mktJeonseRate }}%</template>
                    <span class="adp-note-wrap"><button type="button" class="adp-note-btn" aria-label="설명" @mouseenter="noteEnter('jeonseRate', $event)" @mouseleave="noteLeave()" @click.stop="toggleNote('jeonseRate', $event)"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.6v.6" /></svg></button><span v-if="noteTip === 'jeonseRate'" class="adp-note-bubble rows" :style="noteStyle" @click.stop="noteTip = ''"><span v-for="(r, ri) in noteRows('jeonseRate')" :key="ri"><b :class="{ act: tipAct(r[0]) }">{{ tipLabel(r[0]) }}</b>{{ r[1] }}</span></span></span>
                  </small>
                  <strong>{{ mktJeonseFromPub }}</strong>
                </div>
                <div :class="['cell calc', { lit: mktLit('saleRatio') }]" @mouseenter="litEnter('saleRatio')" @mouseleave="litLeave()" @click="litTap('saleRatio')">
                  <small>전세가율 / 갭<span class="adp-note-wrap"><button type="button" class="adp-note-btn" aria-label="설명" @mouseenter="noteEnter('jeonseRatio', $event)" @mouseleave="noteLeave()" @click.stop="toggleNote('jeonseRatio', $event)"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.6v.6" /></svg></button><span v-if="noteTip === 'jeonseRatio'" class="adp-note-bubble rows" :style="noteStyle" @click.stop="noteTip = ''"><span v-for="(r, ri) in noteRows('jeonseRatio')" :key="ri"><b :class="{ act: tipAct(r[0]) }">{{ tipLabel(r[0]) }}</b>{{ r[1] }}</span></span></span></small>
                  <strong class="adp-mkt-gap-wrap">{{ mktJeonseToSale }}<em v-if="mktGapText" class="adp-mkt-gap"> / {{ mktGapText }}</em></strong>
                </div>
                <div :class="['cell calc', { lit: mktLit('pubRatio') }]" @mouseenter="litEnter('pubRatio')" @mouseleave="litLeave()" @click="litTap('pubRatio')">
                  <small>공시대비율<span class="adp-note-wrap"><button type="button" class="adp-note-btn" aria-label="설명" @mouseenter="noteEnter('pubRatio', $event)" @mouseleave="noteLeave()" @click.stop="toggleNote('pubRatio', $event)"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.6v.6" /></svg></button><span v-if="noteTip === 'pubRatio'" class="adp-note-bubble rows" :style="noteStyle" @click.stop="noteTip = ''"><span v-for="(r, ri) in noteRows('pubRatio')" :key="ri"><b :class="{ act: tipAct(r[0]) }">{{ tipLabel(r[0]) }}</b>{{ r[1] }}</span></span></span></small>
                  <strong>{{ mktCaseRatio }}</strong>
                </div>
              </div>
            </div>

            <div class="adp-mkt-block">
              <div class="adp-mkt-block-head wrapy">
                <span class="t">② 실거래가 조건분석<em class="adp-mkt-auto">(자동입력)</em></span>
                <!-- 가격정보 탭에서 조회한 지역·건수와 조회 시각을 같이 보여 준다 -->
                <small class="adp-mkt-region">
                  <span class="adp-tab-dot" /> {{ publicRealTradeSigungu || '주변' }} {{ publicRealTradeDong || '실거래가' }} ({{ filteredPublicTradeRows.length }}건)
                </small>
              </div>
              <!-- 웹은 폭이 넓어 면적범위를 한 줄로, 사용승인·거래기간은 칸을 나눈다 -->
              <div :class="['adp-mkt-cells', webEmbed ? 'c4' : 'c3', 'adp-dm-table', 'center-y']">
                <div class="cell calc">
                  <small>전용면적범위</small>
                  <span :class="['adp-mkt-range2', { oneline: webEmbed }]">{{ webEmbed ? mktAreaRangeText.replace(/\s*\n\s*/g, ' ') : mktAreaRangeText }}</span>
                </div>
                <template v-if="webEmbed">
                  <div class="cell calc">
                    <small>거래기간</small>
                    <span class="adp-mkt-range2">{{ mktPeriodText }}</span>
                  </div>
                  <div class="cell calc">
                    <small>사용승인</small>
                    <span class="adp-mkt-range2">{{ mktApprovalAgeText }}</span>
                  </div>
                </template>
                <div v-else class="cell calc">
                  <small>사용승인 / 거래기간</small>
                  <span class="adp-mkt-range2">{{ mktApprovalText }}<br />{{ mktPeriodText }}</span>
                </div>
                <div class="cell calc">
                  <small>국토부 실거래 평균</small>
                  <strong class="hi">{{ mktSaleAvgText }}</strong>
                </div>
              </div>
            </div>

            </template>
            <!-- 네이버 매물조사 — 손품분석은 시세분석 ④ 호가분석 탭(#sonAskSlot)으로 옮겨 보인다 -->
            <Teleport :key="`ask-${!!sonAskReady}`" defer to="#sonAskSlot" :disabled="!sonpumMode || !sonAskReady">
            <div v-if="!sonpumMode && !appPrice" class="adp-dm-head sec2">
              <strong class="adp-dm-title">2. 네이버 매물조사 <span class="adp-note-wrap"><button type="button" class="adp-note-btn" aria-label="설명" @mouseenter="noteEnter('cheap', $event)" @mouseleave="noteLeave()" @click.stop="toggleNote('cheap', $event)"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 7.6v.6" /></svg></button><span v-if="noteTip === 'cheap'" class="adp-note-bubble" :style="noteStyle" @click.stop="noteTip = ''">유사 입지·개별성 필터 적용 (네부)</span></span></strong>
              <button v-if="!editingSurvey.listing" class="adp-edit-btn" type="button" @click.stop="editingSurvey.listing = true"><svg class="adp-edit-ico" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>편집</button>
              <button v-else class="adp-edit-btn save" type="button" @click.stop="saveSurveyAndClose('listing')">완료</button>
            </div>

            <template v-if="!sonpumMode && !appPrice">
            <!-- ① 해당 빌라 저가 매물 — 줄을 늘려 가며 적는다 -->
            <div class="adp-mkt-block">
              <div class="adp-mkt-block-head">
                <span class="t">① <span :class="['mode', { sim: mktMode('c') === '유사물건' }]">{{ mktModeLabel('c', '경매빌라', '유사빌라') }}</span> 매물호가</span>
                <span v-if="editingSurvey.listing" class="adp-mkt-step">
                  <span class="lab">행</span>
                  <button type="button" aria-label="행 삭제" :disabled="lowRowCount <= 1" @click="removeLowRow">−</button>
                  <button type="button" aria-label="행 추가" :disabled="lowRowCount >= LOW_ROW_MAX" @click="addLowRow">＋</button>
                </span>
                <!-- 경매물건 / 유사물건 — 둘 다 회색, 고른 쪽만 파랗게 -->
                <span class="adp-mkt-modes">
                  <button
                    v-for="m in MKT_MODES"
                    :key="m"
                    type="button"
                    :class="['adp-mkt-mode', { on: mktMode('c') === m }]"
                    :aria-pressed="mktMode('c') === m"
                    @click="setMktMode('c', m)"
                  >{{ m }}</button>
                </span>
              </div>
              <template v-for="i in lowRowCount" :key="`low-${i}`">
                <div class="adp-mkt-cells c4 adp-dm-table">
                  <div class="cell">
                    <small>전용면적</small>
                    <span v-if="editingSurvey.listing" class="adp-mkt-unit">
                      <input class="adp-mkt-input" inputmode="decimal" :value="mktAreaNum(lowKey(i - 1, 'area'))" placeholder="0" @input="setMktVal(lowKey(i - 1, 'area'), ($event.target as HTMLInputElement).value)" />㎡
                    </span>
                    <strong v-else class="adp-mkt-area1">{{ mktAreaText(lowKey(i - 1, 'area')) }}</strong>
                  </div>
                  <div class="cell">
                    <small>주소</small>
                    <input v-if="editingSurvey.listing" class="adp-mkt-input" :value="mktVal(lowKey(i - 1, 'addr'))" :placeholder="lowAddrAuto ? (subjectHasDong ? '동 · 층 · 호' : '층 · 호') : `${lowKindWord}명 · 층 · 호`" @input="setMktVal(lowKey(i - 1, 'addr'), ($event.target as HTMLInputElement).value)" />
                    <strong v-else :class="['adp-mkt-area1', 'adp-mkt-addr2', { typed: lowAddrTyped(i - 1) }]">{{ lowAddrText(i - 1) }}</strong>
                  </div>
                  <div class="cell">
                    <small>평당가</small>
                    <FormattedNumberInput v-if="editingSurvey.listing" :model-value="mktVal(lowKey(i - 1, 'unit'))" mode="string" class="adp-mkt-input" :placeholder="lowUnitAuto(i - 1) > 0 ? lowUnitAuto(i - 1).toLocaleString('ko-KR') : '0'" @update:model-value="setMktVal(lowKey(i - 1, 'unit'), $event)" />
                    <strong v-else :class="{ typed: lowUnitTyped(i - 1) }">{{ lowUnitText(i - 1) }}</strong>
                  </div>
                  <div class="cell">
                    <small>매매호가 (저가)</small>
                    <FormattedNumberInput v-if="editingSurvey.listing" :model-value="mktVal(lowKey(i - 1, 'saleAsk'))" mode="string" class="adp-mkt-input" placeholder="0" @update:model-value="setMktVal(lowKey(i - 1, 'saleAsk'), $event)" />
                    <strong v-else class="hi">{{ mktMoney(lowKey(i - 1, 'saleAsk')) }}</strong>
                  </div>
                  <div class="cell adp-mkt-wide">
                    <input v-if="editingSurvey.listing" class="adp-mkt-input" :value="mktVal(lowKey(i - 1, 'note'))" placeholder="비고" @input="setMktVal(lowKey(i - 1, 'note'), ($event.target as HTMLInputElement).value)" />
                    <strong v-else :class="{ filled: !!mktVal(lowKey(i - 1, 'note')) }">{{ mktVal(lowKey(i - 1, 'note')) || '비고' }}</strong>
                  </div>
                </div>
              </template>
            </div>
            </template>
            <template v-else>
            <!-- 손품분석 — 경매빌라 · 유사빌라 매물호가를 알약 없이 둘 다 펼친다(저장 자리는 알약과 같다) -->
            <!-- 경매빌라 · 유사빌라 매물호가를 상자 하나에 -->
            <div class="adp-mkt-block son-lowcase">
            <template v-for="g in LOW_GROUPS" :key="g.label">
              <div class="adp-mkt-block-head">
                <span class="t">{{ g.label }}</span>
                <span class="son-ask-note">호가분석은 수동 입력하세요</span>
                <span v-if="editingSurvey.listing" class="adp-mkt-step">
                  <span class="lab">행</span>
                  <button type="button" aria-label="행 삭제" :disabled="lowRowCountG(g.sim) <= 1" @click="removeLowRowG(g.sim)">−</button>
                  <button type="button" aria-label="행 추가" :disabled="lowRowCountG(g.sim) >= LOW_ROW_MAX" @click="addLowRowG(g.sim)">＋</button>
                </span>
              </div>
              <template v-for="i in lowRowCountG(g.sim)" :key="`low-${g.sim}-${i}`">
                <div class="adp-mkt-cells c4 adp-dm-table">
                  <div class="cell">
                    <small>매매호가 (저가)</small>
                    <FormattedNumberInput v-if="editingSurvey.listing" :model-value="mktVal(lowKeyG(g.sim, i - 1, 'saleAsk'))" mode="string" class="adp-mkt-input" placeholder="호가 입력" @update:model-value="setMktVal(lowKeyG(g.sim, i - 1, 'saleAsk'), $event)" />
                    <strong v-else class="hi">{{ mktMoney(lowKeyG(g.sim, i - 1, 'saleAsk')) }}</strong>
                  </div>
                  <div class="cell">
                    <small>평당가</small>
                    <strong :class="['son-auto', { 'son-auto-empty': lowUnitTextG(g.sim, i - 1) === '-' }]" title="매매호가 ÷ 전용면적(평)으로 자동 계산합니다">{{ lowUnitTextG(g.sim, i - 1) === '-' ? '자동 입력' : lowUnitTextG(g.sim, i - 1) }}</strong>
                  </div>
                  <div class="cell">
                    <small v-if="appPrice && isApartment">면적<em class="son-area-sub">공급(전용)</em></small>
                    <small v-else>전용면적</small>
                    <!-- 앱 아파트 — 위 공급 · 아래 전용, 평 단추로 둘 다 바뀐다(평일 땐 칸을 떠날 때 ㎡ 로 바꿔 적는다, 2026-11-15 사용자) -->
                    <span v-if="editingSurvey.listing && appPrice && isApartment" class="son-area2">
                      <span class="adp-mkt-unit"><input class="adp-mkt-input" inputmode="decimal" :value="lowAreaShow(g.sim, i - 1, 'supply')" placeholder="공급" :aria-label="`${g.label} 공급면적`" @input="areaUnit === 'm2' && lowAreaSet(g.sim, i - 1, 'supply', $event)" @change="areaUnit === 'py' && lowAreaSet(g.sim, i - 1, 'supply', $event)" />{{ areaUnit === 'py' ? '평' : '㎡' }}</span>
                      <span class="adp-mkt-unit ex"><input :class="['adp-mkt-input', { need: !!mktVal(lowKeyG(g.sim, i - 1, 'saleAsk')) && !mktAreaNum(lowKeyG(g.sim, i - 1, 'area')) }]" inputmode="decimal" :value="lowAreaShow(g.sim, i - 1, 'area')" placeholder="전용" :aria-label="`${g.label} 전용면적`" @input="areaUnit === 'm2' && lowAreaSet(g.sim, i - 1, 'area', $event)" @change="areaUnit === 'py' && lowAreaSet(g.sim, i - 1, 'area', $event)" />{{ areaUnit === 'py' ? '평' : '㎡' }}</span>
                    </span>
                    <span v-else-if="editingSurvey.listing" class="adp-mkt-unit">
                      <input :class="['adp-mkt-input', { need: !!mktVal(lowKeyG(g.sim, i - 1, 'saleAsk')) && !mktAreaNum(lowKeyG(g.sim, i - 1, 'area')) }]" inputmode="decimal" :value="mktAreaNum(lowKeyG(g.sim, i - 1, 'area'))" placeholder="면적 입력" @input="setMktVal(lowKeyG(g.sim, i - 1, 'area'), ($event.target as HTMLInputElement).value)" />㎡
                    </span>
                    <strong v-else class="adp-mkt-area1">{{ mktAreaText(lowKeyG(g.sim, i - 1, 'area')) }}</strong>
                  </div>
                  <div class="cell">
                    <small>주소</small>
                    <!-- 앱 — 두 줄: 위 단지명(경매아파트는 이 물건 단지, 유사는 적는 칸) · 아래 동층호(2026-11-15 사용자) -->
                    <span v-if="editingSurvey.listing && appPrice" class="son-addr-field two"><em v-if="!g.sim" class="son-addr-head" :title="subjectBuildingName">{{ subjectBuildingName || '-' }}</em><input v-else class="adp-mkt-input" :value="mktVal(lowKeyG(g.sim, i - 1, 'name'))" :placeholder="`${lowKindWord}명 입력`" @input="setMktVal(lowKeyG(g.sim, i - 1, 'name'), ($event.target as HTMLInputElement).value)" /><input class="adp-mkt-input" :value="mktVal(lowKeyG(g.sim, i - 1, 'addr'))" :placeholder="!g.sim ? (subjectHasDong ? '동층호 입력' : '층호 입력') : '동층호 입력'" @input="setMktVal(lowKeyG(g.sim, i - 1, 'addr'), ($event.target as HTMLInputElement).value)" /></span>
                    <span v-else-if="editingSurvey.listing" class="son-addr-field"><em v-if="g.sim && mktVal(lowKeyG(g.sim, i - 1, 'name'))" class="son-addr-head">{{ mktVal(lowKeyG(g.sim, i - 1, 'name')) }}</em><em v-if="!g.sim && subjectBuildingName && !webEmbed" class="son-addr-head" :title="subjectBuildingName">{{ subjectBuildingName }}</em><input class="adp-mkt-input" :value="mktVal(lowKeyG(g.sim, i - 1, 'addr'))" :placeholder="webEmbed ? `${lowKindWord}명 1동 1층 101호` : !g.sim ? (subjectHasDong ? '동층호 입력' : '층호 입력') : `${lowKindWord}명 · 층 · 호 입력`" @input="setMktVal(lowKeyG(g.sim, i - 1, 'addr'), ($event.target as HTMLInputElement).value)" /></span>
                    <strong v-else :class="['adp-mkt-area1', 'adp-mkt-addr2', { typed: lowAddrTypedG(g.sim, i - 1) }]">{{ lowAddrTextG(g.sim, i - 1) }}</strong>
                    <span class="son-row-links">
                      <button type="button" class="son-map-go planet" aria-label="부동산플래닛" title="부동산플래닛에서 이 줄 주소 보기 — 동 · 지번을 복사해 둡니다" @click.stop="openAskMap(g.sim, 'planet', i - 1)">P</button>
                      <button type="button" class="son-map-go naver" aria-label="네이버 부동산" title="네이버 부동산 지도에서 이 줄 주소 보기" @click.stop="openAskMap(g.sim, 'naver', i - 1)">N</button>
                    </span>
                  </div>
                  <div class="cell adp-mkt-wide">
                    <input v-if="editingSurvey.listing" class="adp-mkt-input" :value="mktVal(lowKeyG(g.sim, i - 1, 'note'))" placeholder="비고 입력" @input="setMktVal(lowKeyG(g.sim, i - 1, 'note'), ($event.target as HTMLInputElement).value)" />
                    <strong v-else :class="{ filled: !!mktVal(lowKeyG(g.sim, i - 1, 'note')) }">{{ mktVal(lowKeyG(g.sim, i - 1, 'note')) || '비고' }}</strong>
                  </div>
                </div>
              </template>
            </template>
            </div>
            <!-- 손품결론 — 운영자만. 호가매물 바로 아래(손품조사 ④ 호가분석). 예전 손품결론의 시세결론 + 평균 아래 급매가(2026-11-13 사용자) -->
            <div v-if="sonpumMode && isOperator" class="adp-mkt-block son-conc-block">
              <!-- '손품결론' 글은 빼고 그 자리에 '시세결론'(2026-11-15 사용자) -->
              <div class="adp-mkt-block-head"><span class="t">시세결론</span><span class="adm-chip">운영</span></div>
              <table class="adp-table adp-mkt-table fit adp-dm-tbl adp-conc-table bold-price conc-vert">
                <thead><tr><th class="adp-conc-corner">구분</th><th>조사가격</th><th>평당가</th></tr></thead>
                <tbody>
                  <tr v-for="l in sonConcLines" :key="l.key">
                    <th :class="['adp-conc-side', { off: sonConcOff(l.key) }]"><label class="adp-conc-pick inline"><input type="checkbox" :checked="!sonConcOff(l.key)" @change="toggleSonConc(l.key)" /></label>{{ l.label }}<em v-if="l.tag" :class="['adp-conc-tag', { diff: l.tag === '평형다름' }]">{{ l.tag }}</em><small v-if="l.guide" class="adp-conc-guide">{{ l.guide }}</small></th>
                    <td :class="['num', { off: sonConcOff(l.key) }]"><span class="adp-conc-v">{{ wonText(l.price) }}</span><small v-if="l.how" class="adp-conc-how">{{ l.how }}</small></td>
                    <td :class="['num', { off: sonConcOff(l.key) }]"><span class="adp-conc-v">{{ wonText(l.unit) }}</span></td>
                  </tr>
                  <tr>
                    <th class="adp-conc-side mid big">평균</th>
                    <td class="num mean"><span class="adp-conc-v">{{ wonText(sonConcMean.price) }}</span></td>
                    <td class="num mean"><span class="adp-conc-v">{{ wonText(sonConcMean.unit) }}</span></td>
                  </tr>
                  <!-- 급매가 — 평균 바로 아래 한 줄(따로 있던 급매가결론 표를 줄였다, 2026-11-13 사용자). 손으로 적는 칸, 평당가는 적은 가격 ÷ 면적 -->
                  <tr>
                    <th class="adp-conc-side mid big red">급매가</th>
                    <td class="num">
                      <FormattedNumberInput v-if="editingSurvey.listing" :model-value="concVal('urgent', 'price')" mode="string" class="adp-mkt-input" placeholder="가격" @update:model-value="setConcOwn('urgent', 'price', String($event ?? ''))" />
                      <span v-else class="adp-conc-v hi red">{{ wonText(concPriceValue('urgent')) }}</span>
                    </td>
                    <td class="num"><span class="adp-conc-v">{{ wonText(parseDigits(concVal('urgent', 'unit'))) }}</span></td>
                  </tr>
                  <tr>
                    <td class="adp-conc-note" colspan="3">
                      <input v-if="editingSurvey.listing" class="adp-mkt-input" placeholder="비고" :value="fieldVal('fs.urgentSale.note')" @input="setExtraNote('urgentSale', ($event.target as HTMLInputElement).value)" />
                      <span v-else :class="{ filled: !!fieldVal('fs.urgentSale.note') }">{{ fieldVal('fs.urgentSale.note') || '비고' }}</span>
                    </td>
                  </tr>
                </tbody>
              </table>
              <p class="son-conc-tip">체크를 풀면 그 줄은 평균에서 빠집니다. 빈 칸(-)은 평균에 넣지 않습니다. 급매가는 평균에 들지 않습니다.</p>
            </div>
            </template>
            </Teleport>



            <template v-if="!sonpumMode && !appPrice">
            <!-- 3. 동일지번 매각물건 — 같은 번지에서 전에 팔린 물건. 값을 가늠하는 바로 옆 사례다 -->
            <div class="adp-dm-head sec2">
              <strong class="adp-dm-title">3. 동일지번 매각물건<PhotoCountMark :n="photoAreaCount('sameLot')" /> <span class="adp-dm-addr">{{ lotWithBuildingAddress }}</span></strong>
              <button type="button" class="adp-photo-fold" :aria-label="photoFolded('sameLot') ? '펼치기' : '접기'" @click.stop="togglePhotoFold('sameLot')"><img :src="chevronDownIcon" :class="['adp-chev', { up: photoFolded('sameLot') }]" alt="" /></button>
            </div>
            <div class="adp-sub-block noline">
              <div v-if="!photoFolded('sameLot')" class="adp-plan-row">
                <input
                  :value="extraInput.sameLot ?? ''"
                  placeholder="링크 또는 이미지 붙여넣기"
                  class="adp-input"
                  @input="extraInput = { ...extraInput, sameLot: ($event.target as HTMLInputElement).value }"
                  @keydown.enter.prevent="addExtraUrl('sameLot')"
                  @paste="pasteImageInto($event, 'x:sameLot')"
                />
                <button type="button" class="adp-icn-btn" @click="addExtraUrl('sameLot')">+</button>
              </div>
              <p v-if="extraErr.sameLot && !photoFolded('sameLot')" class="adp-plan-err">{{ extraErr.sameLot }}</p>
              <PhotoGrid
                v-if="!photoFolded('sameLot')"
                class="adp-pg"
                :items="extraList('sameLot')"
                :src="photoSrc"
                :broken="brokenImages"
                alt="동일지번 매각물건"
                @open="openLightbox"
                @error="onImageError"
                @remove="(i: number) => removeExtraAt('sameLot', i)"
                @add="pickPhotoFor('x:sameLot')"
              />
              <div v-if="!photoFolded('sameLot')" class="adp-photo-note">
                <input
                  class="adp-fs-input"
                  placeholder="비고"
                  :value="fieldVal('fs.sameLot.note')"
                  @input="setExtraNote('sameLot', ($event.target as HTMLInputElement).value)"
                />
              </div>
            </div>

            </template>
            <!-- 4. 부동산 유선 상담 — 한 업체를 두 줄로 나눠 가로 스크롤 없이 담는다. 손품조사(웹)에도 다시(2026-11-17 사용자 — 임장 전 부동산 시세 문의 상자, 호가 상자 아래) -->
            <div :class="['adp-dm-head', sonpumMode ? 'son-agency-head' : 'sec2']">
              <strong class="adp-dm-title"><template v-if="sonpumMode"><svg class="son-h-ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.3 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z" /></svg>부동산 유선상담</template><template v-else>4. 부동산 유선 상담</template></strong>
              <button type="button" class="adp-mkt-addrow agency-book" title="업체정보 — 평가 · 협의 보기 · 고치기" @click="agencyBookOpen = true">업체정보</button>
              <span class="adp-mkt-step">
                <span class="lab">행</span>
                <button type="button" aria-label="행 삭제" :disabled="agencyRows.length <= AGENCY_ROW_MIN" @click="removeLastAgencyRow">−</button>
                <button type="button" aria-label="행 추가" @click="addAgencyRow">＋</button>
              </span>
            </div>
            <div class="adp-sub-block noline">
              <AgencyTable :rows="agencyRows" :min-rows="AGENCY_ROW_MIN" :hide-note="sonpumMode" :near-addr="fullAddress" @change="persistSoon" @remove="removeAgencyRow" />
            </div>
          </div>
        </section>
        </Teleport>
        <!-- 앱 매각분석 — 운영자만(웹 손품조사 › 매각분석 탭처럼 '운영' 칩, 2026-11-13 사용자). 시세분석 카드 아래 같은 꼴 · 같은 접기 -->
        <!-- 앱 매각분석 탭은 뺐다(2026-12-13 사용자 '매각 분석 삭제. 앱에') — 웹 매각분석은 그대로 -->
        <!-- 손품결론 카드는 뺐다(2026-11-02) — 실거래가 예상은 손품조사 › 가격분석, 인근 매각사례는 물건정보 탭 -->
        <!-- 손품분석(웹) — 임장 결과로 수익분석 다시 보기는 시세 아래에 그대로 -->
        <!-- 임장을 다녀온 뒤 할 일 — 임장 결과로 수익분석을 다시 본다(손품 → 대략 수익 → 임장 → 수익 확정, 2026-11-03). 웹은 임장조사 탭 아래 제 단추를 쓴다 -->
        <button v-if="sonpumMode" type="button" class="adp-field-next" @click="activeTab = 'profit'">임장 결과로 수익분석 다시 보기 →</button>
      </template>
      <!-- 임장조사 — 앱은 수익분석 오른쪽 다섯째 탭(2026-11-09). 웹은 손품+현장 탭 아래 그대로 -->
      <template v-if="auction && !sonpumMode && (webEmbed ? activeTab === 'survey' : activeTab === 'field')">

        <!-- 현장사진 — 본건사진 아래 · 현장조사 위에 따로 카드(앱 · 웹, 2026-12-13 사용자 '본건사진처럼 하나'). 사진이 들어오면 접힌 상태가 기본 -->
        <!-- 앱에서는 뺐다(2026-12-19 사용자 '앱의 현장사진 항목은 지워') — 웹(손품조사 안 화면)은 그대로. 저장된 사진(sitePhotos)은 지우지 않는다 -->
        <section v-if="webEmbed" class="adp-card">
          <header class="adp-card-head" @click="togglePhotoFold('site')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3l2-3h4l2 3h3a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="3.5"/></svg>현장사진<PhotoCountMark :n="photoAreaCount('site')" /></h2>
            <!-- 큰 단추 대신 제목 줄 오른쪽에 작은 아이콘 단추 둘 (카메라 · 사진 추가) — 본건사진과 같은 꼴 -->
            <span class="adp-head-icons">
              <button type="button" class="adp-head-icon-btn" title="카메라로 찍기" aria-label="카메라로 찍기" @click.stop="cameraInputRef?.click()">
                <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3l2-3h4l2 3h3a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="3.5"/></svg>
              </button>
              <button type="button" class="adp-head-icon-btn" title="사진 추가" aria-label="사진 추가" @click.stop="galleryInputRef?.click()">
                <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
              </button>
            </span>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: photoFolded('site') }]" alt="" />
          </header>
          <!-- 파일 고르는 칸은 접혀 있어도 둔다 — 머리줄 단추가 접힌 채로도 쓸 수 있게 -->
          <input ref="cameraInputRef" type="file" accept="image/*" capture="environment" class="adp-sr" @change="onCameraChange" />
          <input ref="galleryInputRef" type="file" accept="image/*" multiple class="adp-sr" @change="onGalleryChange" />
          <div v-if="!photoFolded('site')">
            <p v-if="photoUploading" class="adp-sub-note">사진 업로드 중…</p>
            <p v-if="photoError" class="adp-plan-err">{{ photoError }}</p>
            <PhotoGrid
              class="adp-pg"
              :items="auction?.sitePhotos ?? []"
              :src="photoSrc"
              alt="현장사진"
              @open="openLightbox"
              @error="onImageError"
              @remove="removePhoto"
              @add="galleryInputRef?.click()"
            />
          </div>
        </section>

        <section class="adp-card">
          <header class="adp-card-head adp-survey-head" @click="toggleSection('survField')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.8V20a1 1 0 0 0 1 1h5"/><circle cx="16.5" cy="16.5" r="3.5"/><path d="m21 21-2-2"/></svg><span class="adp-head-red">{{ webEmbed ? '현장조사' : '탐문' }}</span></h2>
            <!-- 앱 — 제목은 '탐문', 채움은 접기 왼쪽(안쪽 '탐문' 줄은 뺐다, 2026-12-13 사용자) -->
            <span v-if="!webEmbed" class="fs-tot fs-tot-head">채움 <b>{{ fsAllCount.f }}</b>/{{ fsAllCount.n }}</span>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('survField') }]" alt="" />
          </header>
          <div v-if="!isCollapsed('survField')" class="adp-survey-body">
            <!-- 1. 입지확인 · 2. 건물/호실 개별성 확인 — 앱에서도 뺐다(2026-12-12 사용자, 웹은 12-07에 뺐다) -->

            <!-- 3. 탐문 — 앱은 위 카드 제목이 '탐문'이라 이 줄을 뺐다 -->
            <div v-if="webEmbed" class="adp-dm-head sec2 fs-head">
              <strong class="adp-dm-title"><svg v-if="webEmbed" class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>탐문</strong>
              <span class="fs-tot">채움 <b>{{ fsAllCount.f }}</b>/{{ fsAllCount.n }}</span>
            </div>
            <!-- 맨 위 '주의' 한 줄은 뺐다(2026-12-13 사용자) — 나쁜 쪽은 줄 이름 빨강 · 점으로만 -->
            <!-- ①②③ 묶음 — 앱은 틀 없이(display: contents) 그대로, 웹은 가로로 나란히 -->
            <div class="adp-fs-sections">
            <!-- 앱도 웹과 같은 탐문(2026-12-13 사용자) — 다섯 묶음 · O·X 한 쌍 · 채운 수. 자전거보관은 앱에서 뺀 그대로 -->
            <div v-for="sec in (webEmbed ? FIELD_SECTIONS_WEB : FIELD_SECTIONS_APP)" :key="sec.title" class="adp-fs-section">
              <!-- 웹 — 제목 오른쪽 채운 수(다 채우면 초록). 막대는 뺐다(2026-12-13 사용자) -->
              <div :class="['adp-fs-title', 'fs-bh', { full: fsSecCount(sec).f === fsSecCount(sec).n }]"><span class="t">{{ sec.title }}</span><span class="fs-cnt"><b>{{ fsSecCount(sec).f }}</b>/{{ fsSecCount(sec).n }}</span></div>
              <!-- 입찰자 현황조사 — 고르는 칸 하나뿐이라 줄 틀을 쓰지 않는다 -->
              <template v-if="sec.special === 'report'">
            <div class="adp-survey-row">
              <span class="lbl"><i class="fs-dot" aria-hidden="true" />현황조사</span>
              <div class="adp-multi-wrap">
                <button
                  type="button"
                  class="adp-multi-trigger"
                  @click="surveyReportOpen = !surveyReportOpen"
                >
                  <span v-if="surveyForm.surveyReport.length === 0" class="adp-multi-placeholder">선택</span>
                  <!-- 고른 것은 알약이 아니라 다른 줄처럼 쉼표로 이은 글 한 줄(2026-11-17 사용자). 빼기는 목록에서 다시 누르면 된다 -->
                  <span v-else class="adp-multi-text">{{ surveyForm.surveyReport.join(', ') }}</span>
                  <span class="adp-multi-caret">▾</span>
                </button>
                <div v-if="surveyReportOpen" class="adp-multi-panel" @click.stop>
                  <ul class="adp-multi-list">
                    <li
                      :class="['adp-multi-item', { selected: surveyForm.surveyReport.length === 0 }]"
                      @click="surveyForm.surveyReport.splice(0); persistSurvey()"
                    >
                      <span>선택</span>
                    </li>
                    <li
                      v-for="opt in SURVEY_REPORT_OPTIONS"
                      :key="opt"
                      :class="['adp-multi-item', { selected: surveyForm.surveyReport.includes(opt) }]"
                      @click="toggleSurveyReportOption(opt)"
                    >
                      <span>{{ opt }}</span>
                      <span v-if="surveyForm.surveyReport.includes(opt)" class="adp-multi-check">✓</span>
                    </li>
                  </ul>
                  <div class="adp-multi-custom">
                    <input
                      v-model="surveyReportCustom"
                      class="adp-multi-custom-input"
                      placeholder="직접 입력"
                      @keydown.enter.prevent="addSurveyReportCustom"
                    />
                    <button type="button" class="adp-multi-custom-btn" @click="addSurveyReportCustom">추가</button>
                  </div>
                </div>
              </div>
            </div>
              </template>
                            <template v-for="item in sec.items" :key="item.id">
              <div :class="['adp-fs-row', fsTone(item) ? `fs-${fsTone(item)}` : '']" :data-fs-row="item.id">
                <span :class="['lbl', { long: item.label.length > 7 }]"><i class="fs-dot" aria-hidden="true" />{{ item.label }}</span>
                <!-- 글로 적는 칸만 폭을 다 쓴다. 선택 버튼은 아래 CSS로 오른쪽 끝에 모은다 -->
                <span :class="['ctl', { wide: item.text }]">
                  <!-- 웹 현장조사 — 고르는 단추(펼치는 목록 없이). 다시 누르면 해제 -->
                  <!-- O · X(사용 · 방치) 한 쌍 — 고른 쪽이 뜻에 맞는 색(좋음 초록 · 나쁨 빨강 · 그 밖 파랑, 시안 2026-12-13) -->
                  <span v-if="item.choice && item.choice.tones" class="adp-fs-toggles chips"><span class="fs-ox" role="group" :aria-label="item.label">
                    <button
                      v-for="(v, vi) in item.choice.opts"
                      :key="v"
                      type="button"
                      :class="{ on: choicePicked(item.choice) === v, [`t-${item.choice.tones[vi]}`]: true }"
                      :aria-pressed="choicePicked(item.choice) === v"
                      @click="setChoice(item.choice, v)"
                    >{{ item.choice.labels?.[vi] ?? v }}</button>
                  </span><button
                    v-for="w in (item.who?.options ?? [])"
                    :key="w"
                    type="button"
                    :class="['adp-toggle-btn', 'who', { active: fieldVal(item.who!.id) === w }]"
                    @click="setFieldValNow(item.who!.id, fieldVal(item.who!.id) === w ? '' : w)"
                  >{{ w }}</button></span>
                  <span v-else-if="item.choice" class="adp-fs-toggles chips">
                    <button
                      v-for="(v, vi) in item.choice.opts"
                      :key="v"
                      type="button"
                      :class="['adp-toggle-btn', { one: (item.choice.labels?.[vi] ?? v).length === 1, active: choicePicked(item.choice) === v }]"
                      @click="setChoice(item.choice, v)"
                    >{{ item.choice.labels?.[vi] ?? v }}</button>
                  </span>
                  <span v-else-if="item.indiv && item.indiv.badv && item.indiv.goodv" class="adp-fs-toggles chips"><span class="fs-ox" role="group" :aria-label="item.label">
                    <button
                      v-for="v in item.indiv.groups.flat()"
                      :key="v"
                      type="button"
                      :class="{ on: fsIndivOn(item.indiv, v), 't-b': item.indiv.badv.includes(v), 't-g': item.indiv.goodv.includes(v) }"
                      :aria-pressed="fsIndivOn(item.indiv, v)"
                      @click="fsIndivPick(item.indiv, v)"
                    >{{ item.indiv.labels?.[v] ?? v }}</button>
                  </span></span>
                  <span v-else-if="item.indiv" class="adp-fs-toggles chips">
                    <template v-for="(g, gi) in item.indiv.groups" :key="gi">
                      <i v-if="gi" class="fs-sep" aria-hidden="true" />
                      <button
                        v-for="v in g"
                        :key="v"
                        type="button"
                        :class="['adp-toggle-btn', { one: v.length === 1, active: fsIndivOn(item.indiv, v), bad: fsIndivOn(item.indiv, v) && !!item.indiv.badv?.includes(v) }]"
                        @click="fsIndivPick(item.indiv, v)"
                      >{{ item.indiv.labels?.[v] ?? v }}</button>
                    </template>
                  </span>
                  <template v-else-if="item.text">
                    <span class="adp-fs-unit">
                      <span v-if="item.keys" class="adp-fs-keys" role="group" :aria-label="`${item.label} 기호`"><button
                        v-for="k in item.keys"
                        :key="k"
                        type="button"
                        class="adp-fs-key"
                        :aria-label="`${FS_KEY_NAME[k]} 넣기`"
                        :data-tip="FS_KEY_NAME[k]"
                        @mousedown.prevent
                        @click="fsKeyIns(item.id, k, $event)"
                      ><svg v-if="k === 'bell'" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></svg><svg v-else-if="k === 'key'" viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="12" r="4" /><path d="M12 12h9M18 12v3M15.5 12v2.5" /></svg><b v-else>{{ k }}</b></button></span>
                      <input class="adp-fs-input" :inputmode="item.keys ? 'numeric' : undefined" :placeholder="item.placeholder" :value="fieldVal(item.id)" @input="setFieldValNow(item.id, ($event.target as HTMLInputElement).value)" />{{ item.suffix }}
                    </span>
                  </template>
                  <template v-else>
                    <!-- 선택지가 셋 이하면 버튼으로 바로 고른다 (다시 누르면 해제) -->
                    <span v-if="(item.options?.length ?? 0) <= 3" class="adp-fs-toggles">
                      <!-- 누구에게 들었나 — 확인 여부(O/X)와는 따로 고른다 -->
                      <button
                        v-for="w in (item.who?.options ?? [])"
                        :key="w"
                        type="button"
                        :class="['adp-toggle-btn', 'who', { active: fieldVal(item.who!.id) === w }]"
                        @click="setFieldValNow(item.who!.id, fieldVal(item.who!.id) === w ? '' : w)"
                      >{{ w }}</button>
                      <button
                        v-for="opt in (isOxRow(item) ? [] : (item.options ?? []))"
                        :key="opt"
                        type="button"
                        :class="['adp-toggle-btn', { active: fieldVal(item.id) === opt, one: opt.length === 1 }]"
                        @click="setFieldValNow(item.id, fieldVal(item.id) === opt ? '' : opt)"
                      >{{ opt }}</button>
                    </span>
                    <select
                      v-else
                      class="adp-fs-input"
                      :value="fieldVal(item.id)"
                      @input="setFieldValNow(item.id, ($event.target as HTMLSelectElement).value)"
                    >
                      <option value="">선택</option>
                      <option v-for="opt in item.options" :key="opt" :value="opt">{{ opt }}</option>
                    </select>
                  </template>
                </span>
                <span v-if="item.extra" class="ext">
                  <!-- 금액칸도 글자를 받는다. 숫자만 적으면 쉼표가 붙고,
                       '미납 3개월' 처럼 적으면 적은 그대로 남는다 -->
                  <input
                    v-if="item.extra.money"
                    class="adp-fs-input"
                    :placeholder="item.extra.placeholder"
                    :value="fieldVal(item.extra.id)"
                    @input="setFieldMoneyText(item.extra!.id, $event.target as HTMLInputElement)"
                  />
                  <input
                    v-else
                    class="adp-fs-input"
                    :placeholder="item.extra.placeholder"
                    :value="fieldVal(item.extra.id)"
                    @input="setFieldValNow(item.extra!.id, ($event.target as HTMLInputElement).value)"
                  />
                </span>
                <!-- 비고 — 미납관리비의 연락처 칸과 같은 자리에 둬서 한 줄로 끝낸다 -->
                <span v-else-if="item.noteOptions" class="ext">
                  <div class="adp-agency-multi adp-fs-multi">
                    <button
                      type="button"
                      class="adp-fs-input note adp-agency-trigger"
                      @click.stop="fsPickOpen = fsPickOpen === item.id ? '' : item.id"
                    >
                      <span :class="['txt', { ph: fieldPickList(item.id, item.noteOptions).length === 0 }]">{{ fieldPickList(item.id, item.noteOptions).join(', ') || '선택' }}</span>
                      <span class="caret">▾</span>
                    </button>
                    <template v-if="fsPickOpen === item.id">
                      <div class="adp-agency-backdrop" @click="fsPickOpen = ''" />
                      <ul class="adp-agency-options">
                        <li
                          v-for="opt in item.noteOptions"
                          :key="opt"
                          :class="['adp-agency-option', { on: fieldPickList(item.id, item.noteOptions).includes(opt) }]"
                          @click="toggleFieldPick(item.id, opt, item.noteOptions)"
                        >
                          <span>{{ opt }}</span>
                          <span v-if="fieldPickList(item.id, item.noteOptions).includes(opt)" class="ck">✓</span>
                        </li>
                      </ul>
                    </template>
                  </div>
                </span>
                <span v-else-if="item.note" class="ext">
                  <input
                    class="adp-fs-input note"
                    placeholder="선택"
                    :value="fieldVal(fieldNoteId(item.id))"
                    @input="setFieldValNow(fieldNoteId(item.id), ($event.target as HTMLInputElement).value)"
                  />
                </span>
              </div>
              </template>
            </div>
            </div>

            <!-- 4. 부동산 현장 상담 — 현장에서 들은 내용을 업체별로 적는다 -->
            <div class="adp-dm-head sec2">
              <strong class="adp-dm-title"><svg v-if="webEmbed" class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/></svg>{{ webEmbed ? '' : '4. ' }}부동산 현장 상담</strong>
              <button type="button" class="adp-mkt-addrow agency-book" title="업체정보 — 평가 · 협의 보기 · 고치기" @click="agencyBookOpen = true">업체정보</button>
              <span class="adp-mkt-step">
                <span class="lab">행</span>
                <button type="button" aria-label="행 삭제" :disabled="siteAgencyRows.length <= AGENCY_ROW_MIN" @click="removeLastSiteAgencyRow">−</button>
                <button type="button" aria-label="행 추가" @click="addSiteAgencyRow">＋</button>
              </span>
            </div>
            <AgencyTable :rows="siteAgencyRows" :near-addr="fullAddress" @change="persistSoon" @remove="removeSiteAgencyRow" />
          </div>
        </section>




        <!-- 현장 체크리스트 — 앱은 뺐다(2026-11-09) -->
        <section v-if="webEmbed" class="adp-card">
          <header class="adp-card-head" @click="toggleSection('checklist')">
            <h2><svg class="adp-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 7 2 2 4-4M3 17l2 2 4-4M13 8h8M13 18h8"/></svg>체크리스트</h2>
            <img :src="chevronDownIcon" :class="['adp-chev', { up: isCollapsed('checklist') }]" alt="" />
          </header>
          <table v-if="!isCollapsed('checklist')" class="adp-table adp-rcheck-table adp-cl-table">
            <colgroup>
              <col style="width: 126px" />
              <col />
              <col style="width: 40px" />
            </colgroup>
            <tbody>
              <tr v-for="item in FIELD_CHECKLIST" :key="item.id">
                <td class="adp-rcheck-label"><strong>{{ item.label }}</strong></td>
                <td class="adp-rcheck-desc">{{ item.desc }}</td>
                <td class="adp-rcheck-cell">
                  <input
                    type="checkbox"
                    class="adp-rcheck-box"
                    :checked="isChecklistOn(item.id)"
                    @change="toggleChecklist(item.id)"
                  />
                </td>
              </tr>
              <tr class="adp-cl-sub"><th colspan="3">건물외부상태</th></tr>
              <tr v-for="item in FIELD_EXTERIOR_CHECKS" :key="item.id">
                <td class="adp-rcheck-desc" colspan="2">{{ item.desc }}</td>
                <td class="adp-rcheck-cell">
                  <input
                    type="checkbox"
                    class="adp-rcheck-box"
                    :checked="isChecklistOn(item.id)"
                    @change="toggleChecklist(item.id)"
                  />
                </td>
              </tr>
              <tr class="adp-cl-sub"><th colspan="3">건물내부상태</th></tr>
              <tr v-for="item in FIELD_INTERIOR_CHECKS" :key="item.id">
                <td class="adp-rcheck-desc" colspan="2">{{ item.desc }}</td>
                <td class="adp-rcheck-cell">
                  <input
                    type="checkbox"
                    class="adp-rcheck-box"
                    :checked="isChecklistOn(item.id)"
                    @change="toggleChecklist(item.id)"
                  />
                </td>
              </tr>
              <tr class="adp-cl-sub"><th colspan="3">건물관리 운영</th></tr>
              <tr v-for="item in FIELD_MANAGE_CHECKS" :key="item.id">
                <td class="adp-rcheck-desc" colspan="2">{{ item.desc }}</td>
                <td class="adp-rcheck-cell">
                  <input
                    type="checkbox"
                    class="adp-rcheck-box"
                    :checked="isChecklistOn(item.id)"
                    @change="toggleChecklist(item.id)"
                  />
                </td>
              </tr>
              <tr class="adp-cl-sub"><th colspan="3">안전과 주거환경</th></tr>
              <tr v-for="item in FIELD_SAFETY_CHECKS" :key="item.id">
                <td class="adp-rcheck-desc" colspan="2">{{ item.desc }}</td>
                <td class="adp-rcheck-cell">
                  <input
                    type="checkbox"
                    class="adp-rcheck-box"
                    :checked="isChecklistOn(item.id)"
                    @change="toggleChecklist(item.id)"
                  />
                </td>
              </tr>
              <tr class="adp-cl-sub"><th colspan="3">쾌적과 편의</th></tr>
              <tr v-for="item in FIELD_COMFORT_CHECKS" :key="item.id">
                <td class="adp-rcheck-desc" colspan="2">{{ item.desc }}</td>
                <td class="adp-rcheck-cell">
                  <input
                    type="checkbox"
                    class="adp-rcheck-box"
                    :checked="isChecklistOn(item.id)"
                    @change="toggleChecklist(item.id)"
                  />
                </td>
              </tr>
            </tbody>
          </table>
        </section>


        <!-- 임장을 다녀온 뒤 할 일 — 임장 결과로 수익분석을 다시 본다(손품 → 대략 수익 → 임장 → 수익 확정, 2026-11-03). 웹은 임장조사 탭 아래 제 단추를 쓴다 -->
        <button type="button" class="adp-field-next" @click="activeTab = 'profit'">임장 결과로 수익분석 다시 보기 →</button>
      </template>
    </div>

    <span v-if="addrTip" class="adp-note-bubble" :style="webEmbed ? { top: `${addrTipTop}px`, left: `${addrTipLeft}px`, right: 'auto', width: 'max-content', maxWidth: '360px', textAlign: 'left' } : { top: `${addrTipTop}px` }" @click.stop="addrTip = ''">{{ addrTip }}</span>

    <!-- 손품분석은 이 화면이 숨은 탭(수요분석) 자리에 있어 창 · 알림이 같이 숨었다 — 화면 맨 위(body)로 꺼낸다 -->
    <Teleport to="body" :disabled="!sonpumMode"><AppConfirm :box="confirmBox" @close="confirmBox = null" /></Teleport>

    <Teleport to="body" :disabled="!sonpumMode"><AgencyBookModal :open="agencyBookOpen" info :pin="[...agencyRows, ...siteAgencyRows].map((r) => r.name ?? '')" @close="agencyBookOpen = false" /></Teleport>
    <AppMobileBottomNav active="watchlist" />
    <Teleport to="body" :disabled="!sonpumMode"><AppToast :visible="!!copiedMsg" :text="copiedMsg" :tone="copiedTone" /></Teleport>

    <DateWheelPicker
      v-model="mktDealYmValue"
      :open="mktDealYmKey !== ''"
      @close="mktDealYmKey = ''"
    />

    <DateWheelPicker
      v-model="profitDateValue"
      :open="profitDateTarget !== ''"
      @close="profitDateTarget = ''"
    />

    <DateWheelPicker
      v-model="pubDateValue"
      :open="pubDateTarget !== ''"
      @close="pubDateTarget = ''"
    />

    <DateWheelPicker
      v-model="indivAgeValue"
      month-only
      :open="indivAgeOpen"
      @close="indivAgeOpen = false"
    />

    <DateWheelPicker
      v-model="docDateValue"
      :open="!!docDatePickerId"
      :default-value="docDateDefault"
      @close="docDatePickerId = ''"
    />

    <!-- AI 분석 중 — 화면을 덮어 다른 손놀림을 막고, 돌아가는 바퀴로 살아 있음을 보인다 -->
    <!-- 웹만 — 앱은 권리분석 결과 칸에 단계 목록이 서고 취소도 그 위에 있다 -->
    <div v-if="rightsAiBusy && webEmbed" class="adp-ai-wait" role="status" aria-live="polite">
      <div class="adp-ai-wait-card">
        <span class="adp-spin" aria-hidden="true">
          <i
            v-for="n in 12"
            :key="n"
            :style="{ transform: `rotate(${n * 30}deg) translateY(-12px)`, animationDelay: `${(n - 12) * 0.083}s` }"
          />
        </span>
        <b>AI가 권리분석을 하고 있습니다</b>
        <span>서류가 많으면 2~3분 걸립니다 · {{ rightsAiSec }}초</span>
        <button type="button" class="adp-ai-wait-cancel" @click="cancelRightsAi">취소</button>
      </div>
    </div>

    <div v-if="lightboxUrl && lightboxPlan" ref="planHost" class="adp-lightbox" />
    <div v-else-if="lightboxUrl" class="adp-lightbox">
      <button type="button" class="adp-lightbox-close" aria-label="닫기" @click="closeLightbox">×</button>
      <div
        class="adp-lightbox-stage"
        @click.self="lbStageClick"
        @pointerdown="lbDown"
        @pointermove="lbMove"
        @pointerup="lbUp"
        @pointercancel="lbUp"
        @wheel.prevent="lbWheel"
      >
        <img
          :src="lightboxUrl"
          alt="이미지"
          class="adp-lightbox-img"
          :style="{ transform: `translate(${lbX}px, ${lbY}px) scale(${lbScale})` }"
        />
      </div>
      <div class="adp-lightbox-tools">
        <button type="button" aria-label="축소" @click="lbZoom(-1)">−</button>
        <span>{{ Math.round(lbScale * 100) }}%</span>
        <button type="button" aria-label="확대" @click="lbZoom(1)">＋</button>
        <button type="button" class="reset" @click="resetLightboxZoom">원래대로</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.adp-dt-sub { margin-left: 4px; font-size: 11.5px; font-weight: 400; color: #6b7280; }   /* 정보요약 '면적 공급(전용)' */
.adp-th-sub { display: block; font-size: 11.5px; font-weight: 400; color: #6b7280; }   /* 표 머리 아래 작은 글 — '면적종류' 밑 '공급(전용)' */

.adp-shell {
  display: flex; flex-direction: column;
  min-height: 100vh; background: #dcdee3;
  padding-bottom: 76px;
}

/* 스크롤해도 고정 — 페이지 본문(.adp-body)이 이 아래로 지나간다.
   z-index는 표 안의 드롭다운(50)보다 위, 하단 내비(200)·라이트박스(1000)보다 아래. */
.adp-sticky-head {
  position: sticky; top: 0; z-index: 60;
  background: #fff;
  box-shadow: 0 2px 6px rgba(17, 24, 39, 0.06);
  /* 아래 본문과의 회색 틈을 고정줄이 직접 들고 있는다. 본문 쪽 여백으로 두면
     그 틈으로 표가 흘러 지나가 보인다 — 예상수익분석처럼 붙는 칸이 있을 때 */
  border-bottom: 6px solid #dcdee3;
}

.adp-topbar {
  display: flex; align-items: center; gap: 8px;
  padding: 8px 4px 7px;
  background: #fff;
  /* 제목줄과 아래 탭을 구분하는 선 — 모든 탭에서 같이 보인다 */
  border-bottom: 1px solid #e5e7eb;
}
.adp-back {
  width: 32px; height: 32px;
  border: none; background: transparent; cursor: pointer;
  font-size: 24px; color: #111827; line-height: 1; padding: 0;
}
.adp-page-title {
  flex: 1 1 auto; min-width: 0; margin: 0;
  font-size: 20px; font-weight: 800; color: #111827;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
/* 사건번호 앞 '경매' — 짙은 남색 계열 */
/* 단계 변경·숨기기는 '이 물건 전체'에 대한 동작이라 상단바 오른쪽에 둔다 */
.adp-top-right { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; flex: 0 0 auto; }
.adp-stage-wrap { position: relative; }
/* 선정물건의 단계 알약(.wlp-phase.phase-active)과 같은 모양·색을 쓴다 */
.adp-stage-btn {
  display: inline-flex; align-items: center; gap: 2px;
  box-sizing: border-box; height: 26px; padding: 0 6px 0 14px;
  /* 알약 대신 PDF·보관·휴지통 단추와 같은 둥근 네모(8) · 같은 높이(26) */
  border: 1.5px solid #6b85f0; border-radius: 8px; background: #dce5ff;
  font-size: 11px; font-weight: 700; color: #3850c2; line-height: 1.4;
  white-space: nowrap; cursor: pointer;
}
.adp-stage-backdrop { position: fixed; inset: 0; z-index: 70; }
.adp-stage-list {
  position: absolute; top: calc(100% + 4px); right: 0; z-index: 80;
  list-style: none; margin: 0; padding: 4px; min-width: 92px;
  background: #fff; border: 1px solid #e5e7eb; border-radius: 10px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18);
}
.adp-stage-opt {
  padding: 8px 10px; border-radius: 7px; cursor: pointer;
  font-size: 12.5px; color: #374151; white-space: nowrap;
}
.adp-stage-opt.on { color: #3850c2; font-weight: 800; background: #f2f5ff; }
/* 입찰진행 — 마지막 단계라 빨간 글씨로 눈에 띄게 */
.adp-stage-opt.hot { color: #c22e2e; font-weight: 800; }
.adp-stage-opt.done { color: #2a3f8f; font-weight: 800; }
/* 켜가 바뀌는 자리 — 가는 선 하나로 묶음을 가른다 */
.adp-stage-opt.sep { border-top: 1px solid #eef1f6; margin-top: 3px; padding-top: 8px; }
.adp-stage-opt.hot.on { background: #fdeeee; }
.adp-stage-btn.hot { border-color: #ef6b6b; background: #ffdede; color: #c22e2e; }
/* 낙찰·매도는 끝난 일이라 파랑, 유찰·취소는 담담한 회색 */
.adp-stage-btn.done { border-color: #6b85f0; background: #dce5ff; color: #2a3f8f; }
.adp-stage-btn.off { border-color: #d5dbe6; background: #eef0f4; color: #6b7280; }
/* 숨기기 — 아이콘 PNG가 흰색 단색이라 보이지 않아 선 그림(SVG)으로 직접 그린다 */
.adp-hide-btn {
  display: inline-flex; align-items: center; justify-content: center;
  box-sizing: border-box; width: 30px; height: 26px;
  border: 1px solid #d5dbe6; border-radius: 8px; background: #fff;
  color: #6b7280; cursor: pointer;
}
.adp-hide-btn:active { background: #f3f4f6; }
.adp-hide-btn.adp-heart { padding: 0; color: #e5484d; } .adp-heart svg { flex: 0 0 18px; }   /* 관심물건에서 빼기 — 카드 하트와 같은 색 */

.adp-tabs {
  display: grid; grid-template-columns: repeat(5, minmax(0, 1fr));
  background: #fff;
}
.adp-tab {
  /* 다섯 탭 모두 한 줄로 — 접히지 않게 글자를 줄이고 자간을 좁힌다 */
  overflow: hidden; white-space: nowrap; line-height: 1.25;
  border: none; background: transparent; padding: 9px 0;
  font-size: 15.3px; font-weight: 700; color: #111827;
  cursor: pointer;
  /* 밑줄은 선택된 칸에만 — ::after 막대로 그려 끝이 꺾이지 않는다 */
  position: relative; border-bottom: none; padding-bottom: 14px;
  min-width: 0;
  letter-spacing: -0.8px;
  text-align: center;
}
/* 선택 — 글자는 검정 그대로, 아래에 곧은 막대 하나 */
.adp-tab.active { color: #111827; }
.adp-tab.active::after {
  content: '';
  position: absolute; left: 8%; right: 8%; bottom: 0;
  height: 3px; background: #2a5fbf; border-radius: 2px;
}

/* '손품+현장조사'가 가장 길다 — 좁은 화면에서 잘리지 않게 글자를 줄인다 */
@media (max-width: 360px) {
  .adp-tab { font-size: 14px; }
}

.adp-prop-head {
  background: #f1f3f7; padding: 7px 4px;
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 2px 8px;
  position: relative;
}
.adp-prop-kind {
  background: #e0eaff; color: #2b6df3;
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 12px; font-weight: 800;
  /* 칩 + 주소가 윗줄, 면적·연식·매각구분이 아랫줄 */
  grid-column: 1; grid-row: 1; align-self: center;
}
.adp-prop-line {
  /* 윗줄 — 칩 옆에 매각구분·면적·연식 */
  grid-column: 2; grid-row: 1; min-width: 0;
  display: flex; align-items: baseline; gap: 8px; justify-content: space-between;
}
.adp-prop-case {
  font-size: 14px; font-weight: 800; color: #111827;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0;
}
.adp-prop-sale {
  font-size: 13px; font-weight: 400; line-height: 1.25; color: #2b6df3; white-space: nowrap;
  min-width: 0; overflow: hidden; text-overflow: ellipsis;
}
/* 주소 복사 — 다세대 칩 바로 아래 빈칸. 주소와 줄을 나눠 둬야
   주소가 길어져도 서로 밀어내지 않는다 */
.adp-prop-copy {
  grid-column: 1; grid-row: 2; justify-self: center; align-self: center;
  display: inline-flex; align-items: center; gap: 3px;
  border: 1px solid #c7d7f7; border-radius: 999px; background: #fff;
  padding: 2px 8px 2px 6px; font: inherit; font-size: 10.5px; font-weight: 700;
  color: #2b6df3; line-height: 1.4; cursor: pointer; white-space: nowrap;
}
.adp-prop-copy:active { background: #eaf1ff; }
/* 주소는 둘째 줄 — 오른쪽 PDF 버튼과 같은 줄에 놓는다 */
/* 긴 주소는 자르지 않고 옆으로 밀어 본다 — 잘리면 물건정보까지 내려가야 끝을 읽는다.
   손가락으로 쓸면 끝까지 따라온다. 줄바꿈은 안 한다 (상단 카드 높이가 흔들리면 안 된다) */
.adp-prop-addr {
  grid-column: 2; grid-row: 2; min-width: 0; margin: 0; font-size: 13px; font-weight: 400; color: #111827; line-height: 1.25;
  white-space: nowrap; letter-spacing: -0.4px;
  overflow-x: auto; overflow-y: hidden; text-overflow: clip;
  -webkit-overflow-scrolling: touch; scrollbar-width: none; overscroll-behavior-x: contain;
}
.adp-prop-addr::-webkit-scrollbar { display: none; }

/* 손으로 적어 둔 건물명 — 주소 안에서도, 정보요약에서도 같은 파랑으로 */
.adp-addr-name { color: #2b6df3; font-weight: 700; }

.adp-pdf-btn {
  display: inline-flex; align-items: center; gap: 4px; flex: 0 0 auto;
  border: 1px solid #c7d7f7; border-radius: 8px;
  background: #fff; color: #2b6df3;
  box-sizing: border-box; height: 26px;
  padding: 0 7px; font-size: 10.5px; font-weight: 700; line-height: 1;
  white-space: nowrap; cursor: pointer;
}
.adp-pdf-btn img { width: 11px; height: 11px; object-fit: contain; }
.adp-pdf-btn:active { background: #f2f6ff; }
/* 중요도 별 — 접기 버튼과 같은 열(3)의 윗줄. 둘 다 오른쪽 끝에 붙어 끝선이 맞는다 */
.adp-prop-star {
  grid-column: 3; grid-row: 1; justify-self: end; align-self: center;
  margin-left: 0; height: 22px;
}
.adp-fold-all {
  grid-column: 3; grid-row: 2; justify-self: end; align-self: center;
  border: 1px solid #e3e8f0; background: #fff; border-radius: 8px;
  width: 34px; height: 26px; padding: 0; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
}
.adp-fold-all:active { background: #f2f6ff; }
.adp-fold-all .adp-chev { width: 16px; height: 16px; }
.adp-prop-road { display: block; font-size: 11.5px; color: #6b7280; margin-top: 2px; }

/* 서류 다섯 칸 — 칸 수에 맞춰 다섯으로 나눈다 (일곱이던 때의 칸 폭을 그대로 두면 칸이 좁고 글이 잘린다) */
.adp-docs { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; padding: 2px 0 6px; }
@media (max-width: 700px) { .adp-docs { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
/* 앱 — 송달내역을 뺀 네 칸을 두 칸씩 두 줄로 */
.adp-docs.is-app { grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (max-width: 460px) {
  .adp-docs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  /* 폰은 칸이 좁고 낮다 — 폴더 그림을 줄이고 글씨 두 줄을 촘촘히 */
  .adp-doc-box:not(.has) { gap: 2px; padding: 0 2px; font-size: 10px; white-space: nowrap; letter-spacing: -0.3px; overflow: hidden; }
  .adp-doc-box:not(.has) .adp-doc-ic { font-size: 13px; }
  .adp-doc-box { line-height: 1.25; font-size: 11px; }
}
.adp-doc { min-width: 0; }
.adp-doc-label { margin: 0 0 5px; display: flex; align-items: center; gap: 4px; font-size: 14px; font-weight: 800; color: #374151; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.adp-doc-label svg { flex: 0 0 auto; color: #2a5fbf; }
.adp-doc-box {
  /* 높이는 예전(3:4)의 3분의 1 — 넓이 9 : 높이 4 */
  position: relative; box-sizing: border-box; aspect-ratio: 9 / 4; width: 100%;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
  border: 1.5px dashed #d1d5db; border-radius: 10px; background: #fafbfc;
  font-size: 12px; line-height: 1.4; color: #9ca3af; text-align: center; cursor: pointer;
  transition: border-color .15s, background .15s, color .15s;
}
.adp-doc-box:hover, .adp-doc-box.over { border-color: #2b6df3; background: #eef4ff; color: #2b6df3; }
.adp-doc-box.has { border-style: solid; border-color: #e5e7eb; background: #fff; padding: 0; overflow: hidden; cursor: zoom-in; }
.adp-doc-box.has img { width: 100%; height: 100%; object-fit: cover; }
/* PDF 를 넣은 칸 — PDF 표 · 파일 이름 (누르면 연다) */
.adp-doc-box.has.pdf { gap: 3px; padding: 6px 28px 6px 8px; cursor: pointer; }
.adp-doc-pdf-tag { padding: 1px 6px; border-radius: 4px; background: #fee2e2; color: #dc2626; font-size: 11px; font-weight: 800; }
.adp-doc-pdf-name { max-width: 100%; font-size: 12px; color: #374151; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; word-break: break-all; }
/* 폴더 그림 — 평소엔 회색, 마우스를 올리면 원래 색 (물건등록 파싱 상자와 같다) */
.adp-doc-box:not(.has) { flex-direction: row; gap: 6px; text-align: left; } /* 폴더 그림은 글씨 왼쪽 */
.adp-doc-ic { font-size: 20px; line-height: 1; filter: grayscale(1); opacity: .55; transition: filter .15s, opacity .15s; }
.adp-doc-box:hover .adp-doc-ic, .adp-doc-box.over .adp-doc-ic { filter: none; opacity: 1; }
.adp-doc-x { position: absolute; top: 4px; right: 4px; width: 22px; height: 22px; padding: 0; border: none; border-radius: 50%; background: rgba(17, 24, 39, .65); color: #fff; font-size: 14px; line-height: 22px; cursor: pointer; }
.adp-doc-in { position: relative; margin-bottom: 5px; padding: 0; }
.adp-doc-in .adp-input { width: 100%; min-width: 0; box-sizing: border-box; height: 30px; padding: 0 8px; font-size: 12px; text-overflow: ellipsis; }
/* 안내 글씨는 아래 칸의 '파일 선택 또는 드래그 앤 드롭'과 같은 회색 · 12 */
.adp-doc-in .adp-input::placeholder { color: #9ca3af; opacity: 1; }
.adp-doc-link { font-size: 12px; font-weight: 700; color: #2563eb; text-decoration: none; }
/* 진단 상자 넷 — 아래로 가름선을 그어 상세 권리 분석과 갈라 둔다 */
.adp-diag-boxes {
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px;
  padding: 2px 0 12px; border-bottom: 1px solid #eef0f5;
}
@media (max-width: 720px) { .adp-diag-boxes { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.adp-diag-box {
  /* 가로는 가운데, 세로는 위로 붙인다 — 네 칸의 제목·값·설명 줄이 서로 맞는다 */
  display: flex; flex-direction: column; align-items: center; justify-content: flex-start; gap: 6px;
  min-height: 92px; padding: 10px 6px; box-sizing: border-box;
  border: 1px solid #e3e8f0; border-radius: 10px; background: #f8fafc; text-align: center;
}
.adp-diag-k { font-size: 12.5px; font-weight: 400; color: #6b7280; white-space: nowrap; }
.adp-diag-v { font-size: 20px; font-weight: 800; color: #9ca3af; line-height: 1.1; }
.adp-diag-v.on { color: #2b6df3; } /* 값이 채워진 진단 칸 — 말소기준권리 · 인수·소멸 권리수 · 예측 난이도 모두 우리 파랑 */
/* AI 명도 난이도 분석 — 왼쪽 예측 난이도 한 칸(높이를 오른쪽에 맞춤) · 오른쪽 세 칸은 위아래로 */
.adp-evict { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: 8px; padding: 2px 0 6px; }
/* 경매지번 실거래가 옆 표시 — 동일 평형(파랑) · 평형 다름(주황), 2026-11-15 사용자 */
.adp-conc-tag { display: inline-block; margin-left: 6px; padding: 1px 6px; border-radius: 4px; background: #eaf1ff; color: #2b6df3; font-style: normal; font-size: 12px; font-weight: 700; vertical-align: middle; white-space: nowrap; }
.adp-conc-guide { display: block; margin-top: 2px; padding-left: 22px; font-size: 12px; font-weight: 400; color: #6b7280; white-space: normal; }   /* 구분 칸 안내 — 어디서 고르나(2026-11-15 사용자) */
:root[data-theme="dark"] .adp-conc-guide { color: #8b95a8; }
.adp-conc-tag.diff { background: #fff1e6; color: #e8590c; }
.adp-conc-how { display: block; margin-top: 2px; font-size: 12px !important; font-weight: 400; line-height: 1.3; color: #6b7280; }   /* 조사가격 계산 — 평당가 × 선정물건 면적(2026-11-15 사용자) */
:root[data-theme="dark"] .adp-conc-how { color: #8b95a8; }
.adp-conclude { padding: 2px 0 6px; }
.adp-conclude .adp-evict-note { min-height: 78px; }
.adp-evict-notes { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.adp-evict-note { min-height: 0; align-items: flex-start; justify-content: flex-start; gap: 4px; text-align: left; padding: 10px 12px; }
.adp-evict-text { margin: 0; font-size: 12.5px; line-height: 1.5; color: #9ca3af; white-space: pre-line; word-break: keep-all; }
.adp-evict-text.on { color: #111827; }
/* 말소기준권리는 권리 이름이라 숫자보다 작게, 길면 줄을 바꾼다 */
.adp-diag-name { font-size: 16px; line-height: 1.3; word-break: keep-all; }
/* 웹 — 넓은 칸이라 말소기준권리 이름도 다른 세 칸 값과 같은 20 (줄간격은 그대로 1.3) */
.adp-tab-rights .adp-diag-name { font-size: 20px; }
/* 진단 값 뒤 단위('개') — 앱은 값과 같은 글자, 웹은 손품조사 수요공급의 단위(연·%)처럼 작은 회색 */
.adp-diag-unit { font-style: normal; }
.adp-tab-rights .adp-diag-unit { margin-left: 2px; font-size: 14px; font-weight: 700; color: #6b7280; }
/* 개수 아래 권리 이름 — 글씨는 상자 이름(인수권리수 · 말소권리수)과 같은 크기 */
.adp-diag-list { margin: 0; padding: 0; list-style: none; font-size: 12.5px; line-height: 1.45; color: #6b7280; word-break: keep-all; }
.adp-diag-list.take { color: #dc2626; }
.adp-doc-old { margin: 10px 0 4px; font-size: 12px; font-weight: 700; color: #9ca3af; }
/* AI 분석 요청 단추 — 카드 머리의 펼침 화살표 왼쪽에 선다 */
.adp-ai-go {
  flex: 0 0 auto; margin-left: auto;
  border: 1px solid #c7d7f7; border-radius: 6px; background: #eef3fd;
  padding: 0 10px; height: 26px; line-height: 1;
  font-family: inherit; font-size: 11.5px; font-weight: 800; color: #2b6df3; cursor: pointer;
}
.adp-ai-go:disabled { opacity: 0.55; cursor: default; }
.adp-ai-go:active { opacity: 0.6; }
/* 모자란 서류 알림 — 다그치지 않게 한 발 물린 빛깔로 */
.adp-ai-missing {
  margin: 2px 0 4px; padding: 7px 9px;
  border: 1px solid #f0c98a; border-radius: 6px; background: #fff8ec;
  font-size: 11.5px; font-weight: 600; color: #8a5a00; line-height: 1.45;
}
.adp-body { flex: 1 1 auto; padding: 0 5px 12px; display: flex; flex-direction: column; gap: 8px; }
.adp-body.is-app > .adp-app-first { order: -1; }   /* 앱 — 탭 맨 위로 올리는 카드 */
/* 앱 권리분석 차례(2026-12-13 사용자) — 직접확인 → 정리 → 건물등기 → 임차인현황 → AI 권리분석 */
.adp-body.is-app > .adp-app-o1 { order: -4; }
.adp-body.is-app > .adp-app-o2 { order: -3; }
.adp-body.is-app > .adp-app-o3 { order: -2; }
.adp-body.is-app > .adp-app-o4 { order: -1; }

/* 내용이 카드 좌우 끝에 붙지 않게 여백을 준다 */
/* 모서리를 둥글게 — overflow:hidden 은 쓰지 않는다(카드 밖으로 펼쳐지는
   드롭다운·날짜 휠피커가 잘려 버린다). 대신 아래쪽에 여백을 줘서
   내용이 둥근 모서리 바깥으로 삐져나오지 않게 한다 */
.adp-card { background: #fff; padding: 0 8px 6px; border-radius: 8px; }
/* ===== 물건 기본정보 카드 ===== */

.adp-base-rows { margin: 0; }
.adp-base-row {
  /* minmax(0,1fr) — 값이 길어도 칸 안에서 줄바꿈되게(1fr 단독이면 min-content 아래로 안 줄어듦) */
  display: grid; grid-template-columns: 84px minmax(0, 1fr);
  align-items: center; gap: 8px;
  /* 글자 크기는 그대로 두고 위아래 여백만 줄인다 — 한 화면에 더 담되
     줄끼리 붙어 보이지 않을 만큼은 남긴다 (7 → 6px, 최소높이 36 → 34px) */
  padding: 6px 0;
  border-bottom: 1px solid #f1f3f7;
  min-height: 34px;
}
.adp-base-rows > .adp-base-row:last-child { border-bottom: 0; }
.adp-base-row dt { margin: 0; font-size: 13.5px; color: #6b7280; font-weight: 600; }
.adp-base-row dd {
  margin: 0; min-width: 0;
  font-size: 14px; color: #111827; font-weight: 600;
  text-align: right; line-height: 1.35; word-break: break-word;
}
.adp-base-row dd.link { color: #2563eb; font-weight: 700; }
.adp-base-row dd.amt { font-variant-numeric: tabular-nums; white-space: nowrap; }
/* 진행 중인 회차만 색으로 구분 — 크기·굵기는 다른 행과 같게 */
.adp-base-row dd.amt.now { color: #2563eb; }
/* 입찰 때 실제로 들고 가야 할 돈 — 눈에 띄게 */
.adp-base-row dd.amt.deposit { color: #dc2626; }
.adp-base-mini {
  width: 15px; height: 15px; object-fit: contain;
  display: inline-block; vertical-align: -3px; margin-right: 4px; opacity: 0.65;
}

/* 회차 행 — 라벨+배지가 왼쪽을 채우고 금액은 오른쪽에 붙는다 */
.adp-base-row.round { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.adp-base-row.round dt { flex: 1 1 auto; min-width: 0; }
.adp-base-row.round dd { flex: 0 0 auto; }

.adp-base-round {
  padding: 5px 14px; border-radius: 999px;
  background: #2563eb; color: #fff; font-size: 12.5px; font-weight: 800;
}

.adp-base-sub {
  margin: 0; padding: 16px 0 2px;
  font-size: 13px; font-weight: 800; color: #9ca3af;
  border-top: 1px solid #eef0f4;
}

.adp-base-round-dt { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
/* '1차'가 '2차'보다 미세하게 좁아 배지가 2px 어긋난다 — 라벨 폭도 고정 */
.adp-base-round-dt > span:first-child { min-width: 60px; }
.adp-base-chip {
  padding: 3px 9px; border-radius: 999px;
  background: #f3f4f6; color: #6b7280;
  font-size: 11px; font-weight: 700; letter-spacing: -0.2px;
  text-align: center;
}
/* '100%'가 '70%'보다 넓어 뒤따르는 배지·날짜가 행마다 어긋난다 — 폭을 고정해 세로로 맞춘다.
   좌우 여백을 줄여 '100%'도 고정폭 안에 들어오게 한다 (안 그러면 그 행만 다시 밀린다) */
.adp-base-chip.pct { min-width: 46px; padding-left: 5px; padding-right: 5px; }
.adp-base-row.round .adp-base-chip:not(.pct) { min-width: 38px; }
.adp-base-row .amt.adp-sold { color: #e03131; font-weight: 700; }
.adp-base-chip.st-now { background: #e0eaff; color: #2563eb; }
.adp-base-chip.st-failed { background: #fee2e2; color: #b91c1c; }
.adp-base-chip.st-sold { background: #dcfce7; color: #15803d; }
.adp-base-date { font-size: 11.5px; color: #9ca3af; font-weight: 600; }
/* '진행' 칩이 있는 줄은 날짜도 같은 파랑으로 */
.adp-base-date.now { color: #2563eb; }

.adp-base-note { margin: 6px 0 2px; font-size: 12px; color: #9ca3af; line-height: 1.55; }
.adp-base-note.pre { white-space: pre-line; color: #6b7280; }

/* 임차인 네 줄 + 경고 + 기타사항을 한 묶음으로 */
.adp-tn-box {
  border: 1px solid #e5e7eb; border-radius: 8px;
  padding: 2px 10px 7px; margin-top: 5px; background: #fff;
}
.adp-tn-base { margin: 0 0 4px; }
.adp-base-tenant .adp-base-row { padding: 4px 0; min-height: 0; }
.adp-tn-box .adp-base-warn { margin: 5px 0 0; }
.adp-tn-box .adp-base-more { margin-top: 5px; }
.adp-tn-box .adp-note-toggle { padding-top: 4px; padding-bottom: 4px; }
.adp-tn-box > .adp-base-warn:last-child,
.adp-tn-box > .adp-base-more:last-child { margin-bottom: 0; }
/* 임차인 한 사람 = 상자 하나. 한 사람뿐이면 바깥 상자가 그 몫을 해 테두리를 겹치지 않는다
   (몇 번째 사람인지는 '임차인 1·2·3' 으로 칸 이름에 붙는다) */
.adp-tn-one + .adp-tn-one { margin-top: 7px; }
.adp-tn-box.is-many { border: 0; padding: 0; background: transparent; }
.adp-tn-box.is-many .adp-tn-one {
  border: 1px solid #e5e7eb; border-radius: 8px; padding: 2px 10px 7px; background: #fff;
}
.adp-tn-box.is-many > .adp-base-warn, .adp-tn-box.is-many > .adp-base-more { padding: 0 2px; }
/* 웹 — 임차인 상자를 가로로 나란히. 경고·기타사항·빈 글은 한 줄을 통째로 쓴다 */
.adp-tn-box.is-web {
  /* 기본 세 칸, 임차인이 넷·다섯이면 그만큼, 여섯부터는 다섯 칸씩 아래 줄로. 빈 칸은 비워 둔다 */
  display: grid; grid-template-columns: repeat(var(--tn-cols, 3), minmax(0, 1fr)); gap: 8px; align-items: stretch;
  border: 0; padding: 0; background: transparent;
}
.adp-tn-box.is-web > :not(.adp-tn-one) { grid-column: 1 / -1; }
.adp-tn-box.is-web .adp-tn-dates.pre-line { white-space: pre-line; }
/* 웹 — 임차인 상자의 검은 값(이름·보증금·기간·날짜)은 굵게 쓰지 않는다 */
.adp-tn-box.is-web .adp-base-row :is(dd, dd strong, dd span) { font-weight: 400; }
.adp-tn-box.is-web .adp-tn-one {
  margin: 0; border: 1px solid #e5e7eb; border-radius: 8px; padding: 2px 10px 7px; background: #fff;
}
.adp-case-table { table-layout: fixed; }
.adp-case-table td { vertical-align: middle; word-break: keep-all; }
.adp-case-table .adp-pill { display: inline-block; white-space: nowrap; }
.adp-base-row.quad {
  /* 4번째 칸은 "보: 159,000,000원" / "전입: 2021-05-25"이 한 줄에 들어가야 해 조금 넓게 */
  grid-template-columns: 52px minmax(0, 1fr) auto minmax(0, 1.3fr);
  gap: 6px; align-items: start;
}
.adp-base-row.quad dt { padding-top: 2px; font-size: 12.5px; white-space: nowrap; }
.adp-base-row .quad-l2 { padding-left: 8px; border-left: 1px solid #eef0f4; }
.adp-base-row .quad-v { font-size: 12.5px; line-height: 1.5; }
.adp-base-row .quad-v.nowrap { white-space: nowrap; }
.adp-base-row .quad-v strong { display: block; font-size: 14px; font-weight: 800; }
.adp-base-row .quad-v small { display: block; font-size: 11px; color: #9ca3af; font-weight: 600; margin-top: 1px; }
.adp-base-row .quad-v.stack span,
.adp-base-row dd.stack span { display: block; font-size: 12.5px; white-space: nowrap; }

.adp-base-warn {
  margin: 12px 0 0; padding: 12px 14px;
  background: #fef2f2; border-radius: 8px;
  font-size: 13px; font-weight: 700; color: #dc2626; line-height: 1.5;
}

.adp-base-more { margin-top: 10px; }
.adp-note-toggle {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  width: 100%; padding: 9px 0;
  border: 0; border-top: 1px solid #f1f3f7; background: transparent;
  font-size: 13px; font-weight: 700; color: #374151; cursor: pointer;
}
.adp-chev.sm { width: 16px; height: 16px; }
.adp-base-more-btn {
  border: 1px solid #e5e7eb; background: #fff; border-radius: 8px;
  padding: 7px 12px; font-size: 12px; font-weight: 700; color: #6b7280; cursor: pointer;
}

.adp-card-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 9px 0 8px; cursor: pointer;
  /* 탭마다 머리줄 높이가 달라져 첫 카드가 위아래로 흔들리던 것을 막는다 */
  min-height: 44px; box-sizing: border-box;
}
.adp-card-head h2 {
  /* 물건상세 카드 제목은 모든 탭 16 (웹 물건정보 카드와 같다) */
  margin: 0; font-size: var(--title-fs, 16px); font-weight: 800; color: #111827;
  display: inline-flex; align-items: center; gap: 5px; min-width: 0;
}
/* 카드 제목 앞 아이콘 */
/* 아이콘은 밝기를 한 단계 낮춘 파랑 — 제목 옆에서 튀지 않게 */
.adp-h2-ico { flex: 0 0 auto; color: #2a5fbf; }
.adp-chev { width: 22px; height: 22px; object-fit: contain; transition: transform 0.2s; }
.adp-chev.up { transform: rotate(180deg); }

/* 표 공통 — 카드와 같은 라운드(8px).
   overflow:hidden 은 쓰지 않는다(표 안에서 바깥으로 펼쳐지는 드롭다운이 잘린다).
   대신 네 모서리 칸에 각각 radius 를 줘서 배경이 모서리를 따라 깎이게 한다.
   radius 가 먹으려면 border-collapse 가 separate 여야 한다 — 칸에는 가로선만
   있어서(세로선 없음) 선이 겹쳐 두꺼워질 일은 없다. */
.adp-table {
  width: 100%;
  border-collapse: separate; border-spacing: 0;
  font-size: 12.5px;
  background: #fff;
  border: 1px solid #e5e7eb; border-radius: 8px;
}
/* 머리줄이 있으면 thead 첫 줄, 없으면 tbody 첫 줄이 위 모서리다.
   표 대부분이 <colgroup>으로 시작해서 :first-child 로는 tbody 를 못 잡는다 */
/* 칸 모서리는 표 바깥 모서리(8)에서 테두리 두께(1)를 뺀 7 — 같은 8 로 깎으면 모서리에 흰 틈이 생겨 줄이 두 겹처럼 보였다 */
.adp-table > thead > tr:first-child > th:first-child { border-top-left-radius: 7px; }
.adp-table > thead > tr:first-child > th:last-child { border-top-right-radius: 7px; }
.adp-table:not(:has(> thead)) > tbody:first-of-type > tr:first-child > :first-child { border-top-left-radius: 7px; }
.adp-table:not(:has(> thead)) > tbody:first-of-type > tr:first-child > :last-child { border-top-right-radius: 7px; }
.adp-table > tbody:last-of-type > tr:last-child > :first-child { border-bottom-left-radius: 7px; }
.adp-table > tbody:last-of-type > tr:last-child > :last-child { border-bottom-right-radius: 7px; }
/* 왼쪽 칸이 여러 줄을 묶으면(rowspan, 예: 물건현황 '공시가격') 아래 모서리는 그 칸이 맡는다 */
.adp-table > tbody:last-of-type > tr:nth-last-child(2) > [rowspan="2"]:first-child,
.adp-table > tbody:last-of-type > tr:nth-last-child(3) > [rowspan="3"]:first-child,
.adp-table > tbody:last-of-type > tr:nth-last-child(4) > [rowspan="4"]:first-child { border-bottom-left-radius: 7px; border-bottom: 0; }
/* 산정표처럼 왼쪽 묶음 칸(rowspan)이 길게 이어지는 표 — 마지막 묶음 칸이 아래 모서리를 맡는다 */
.adp-profit-table tbody tr:has(> .adp-cat):not(:has(~ tr > .adp-cat)) > .adp-cat { border-bottom-left-radius: 7px; border-bottom: 0; }
/* 마지막 줄 밑선은 표 테두리와 겹치니 지운다 */
.adp-table > tbody:last-of-type > tr:last-child > td,
.adp-table > tbody:last-of-type > tr:last-child > th { border-bottom: 0; }
.adp-table th, .adp-table td { padding: 10px 8px; border-bottom: 1px solid #e5e7eb; text-align: left; vertical-align: top; color: #111827; }
.adp-table thead th { background: #f9fafb; font-weight: 700; color: #374151; border-bottom: 1px solid #d1d5db; }
.adp-table .r { text-align: right; }
.adp-table .pre { white-space: pre-line; }

.adp-schedule-table .deposit td { background: #fafafa; }
.adp-rate { color: #2b6df3; font-weight: 700; }
.adp-schedule-table strong { font-size: 16px; font-weight: 800; }

.adp-kv {
  display: grid; grid-template-columns: 80px 1fr 80px 1fr;
  margin: 0; padding: 4px 0; border-top: 1px solid #e5e7eb;
}
.adp-kv > div { display: contents; }
.adp-kv dt { padding: 9px 8px; background: #f3f4f6; font-size: 12px; font-weight: 700; color: #374151; border-bottom: 1px solid #e5e7eb; }
.adp-kv dd { margin: 0; padding: 9px 8px; font-size: 12.5px; color: #111827; border-bottom: 1px solid #e5e7eb; }

.adp-info-table {
  width: 100%; border-collapse: collapse; margin-top: 8px;
  border-top: 1px solid #d1d5db; border-bottom: 1px solid #d1d5db;
  table-layout: fixed;
}
.adp-info-table th, .adp-info-table td {
  padding: 8px 8px; font-size: 11.5px; vertical-align: middle;
  border-bottom: 1px solid #e5e7eb;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  line-height: 1.3;
}
.adp-info-table tr:last-child th,
.adp-info-table tr:last-child td { border-bottom: none; }
.adp-info-table th {
  background: #f3f4f6; color: #1f2937; font-weight: 700;
  text-align: left; font-size: 11.5px;
}
.adp-info-table td { color: #111827; font-weight: 600; }
.adp-info-table strong { font-weight: 800; }

.adp-sub-note { margin: 4px 4px 8px; font-size: 12px; color: #6b7280; }

.adp-warn-banner { margin: 10px 0 0; padding: 10px 12px; background: #fef2f2; border-radius: 8px; font-size: 12px; color: #991b1b; line-height: 1.55; white-space: pre-line; }

.adp-table .tone-red td { background: #fef2f2; }
/* 받아오지 못한 값 표시 — 숫자가 없는 까닭을 알리고, 누르면 다시 받는다.
   (예전에는 못 받아온 것과 '값이 0' 인 것이 똑같이 '-' 로 보였다) */
.adp-fetch-warn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 15px; height: 15px; margin-left: 3px; padding: 0;
  border: 1px solid #f0b7b7; border-radius: 50%; background: #fff2f2;
  font-size: 10px; font-weight: 900; line-height: 1; color: #c62828; cursor: pointer;
  vertical-align: middle;
}
/* 예전에 받아 둔 값으로 버티는 중 — 빨강보다 한 발 물린다 */
.adp-fetch-warn.stale { border-color: #f0c98a; background: #fff8ec; color: #b26a00; }
.adp-fetch-warn:active { opacity: 0.55; }

/* 진단 상자 아래 한 줄 요약 — 자세한 것은 아래 표가 들고 있다 */
/* 진단 상자 아래 한 줄 — 네 칸 모두 같은 진회색. 괄호 앞에서 줄이 내려간다 */
.adp-diag-sum {
  margin: 4px 0 0; font-size: 11.5px; font-weight: 700; color: #374151;
  line-height: 1.4; word-break: keep-all; white-space: pre-line;
}
/* 상세 권리 분석 표 */
/* 웹 — 여섯 칸을 한 줄씩. 머리줄은 옅은 바탕, 줄 사이는 가는 선 */
.adp-rights-wide { table-layout: fixed; }
/* 칸마다 글을 가운데에 — 채권액·인수/소멸은 좁히고 남는 폭은 비고에 준다 */
.adp-rights-wide th, .adp-rights-wide td { font-size: 13px; padding: 12px 8px; word-break: keep-all; vertical-align: middle; text-align: center; }
.adp-rights-wide th { font-weight: 800; color: #374151; background: #f6f7f9; }
.adp-rights-wide td { color: #374151; }
/* 비고 — 건물등기 표와 같이 왼쪽 정렬, 두세 글자만큼 들여 쓴다 */
.adp-rights-wide td.c-left { text-align: left; padding-left: 40px; }
/* 접수일 — 굵기·색은 다른 칸 값과 똑같이 */
.adp-rights-wide .adp-rights-date { display: block; margin-top: 2px; font-size: 13px; font-weight: 400; color: #374151; }
/* 시작점은 카드 제목의 글자(아이콘 15 + 틈 5 뒤)와 맞춘다 — 앱·웹 같다 */
/* 글자는 손품+현장 '1. ○○동 수요공급' 제목과 같은 15 (앱. 웹은 아래 .adp-tab-rights 에서 14) */
.adp-rows-cap { margin: 12px 0 5px 20px; font-size: 15px; font-weight: 800; color: #374151; }
/* 카드 안 작은 제목(상세 권리 분석 · AI 명도 난이도 분석) — 서류 칸 이름과 같은 14 */
/* 시작점은 카드 제목의 글자(아이콘 15 + 틈 5 뒤)와 맞춘다 */
.adp-tab-rights .adp-rows-cap { font-size: 16px; margin-left: 20px; }
/* 건물등기 표와 글자 크기·여백을 똑같이 — 두 표가 나란히 읽혀야 한다 */
.adp-rights-table { table-layout: fixed; }
.adp-rights-table th, .adp-rights-table td { font-size: 11px; padding: 8px 6px; word-break: keep-all; vertical-align: top; }
.adp-rights-table td small { font-size: 10px; color: #9ca3af; font-weight: 600; }
.adp-rights-table .adp-rows-note { color: #6b7280; }

/* AI 분석 중 — 화면 전체를 덮는다. 누를 곳이 없으니 기다리는 동안 손이 멎는다 */
.adp-ai-wait {
  position: fixed; inset: 0; z-index: 1200; display: grid; place-items: center;
  background: rgba(15, 23, 42, 0.45); backdrop-filter: blur(2px); cursor: wait;
}
.adp-ai-wait-card {
  display: flex; flex-direction: column; align-items: center; gap: 9px;
  min-width: 250px; padding: 26px 30px; border-radius: 16px; background: #fff;
  box-shadow: 0 20px 50px rgba(15, 23, 42, 0.3); text-align: center;
}
.adp-ai-wait-card b { font-size: 14.5px; font-weight: 800; color: #111827; letter-spacing: -0.3px; }
.adp-ai-wait-card span { font-size: 12.5px; color: #6b7280; }
.adp-ai-wait-cancel {
  margin-top: 4px; height: 34px; padding: 0 22px; border: 1px solid #d8dee9; border-radius: 8px;
  background: #fff; color: #374151; font-size: 13px; font-weight: 700; cursor: pointer;
}
.adp-ai-wait-cancel:hover { background: #f3f4f6; }
/* 해바퀴 — 열두 살이 차례로 옅어지며 돈다 */
.adp-spin { position: relative; width: 32px; height: 32px; margin-bottom: 2px; }
.adp-spin i {
  position: absolute; left: 50%; top: 50%; width: 3px; height: 9px;
  margin: -4.5px 0 0 -1.5px; border-radius: 2px; background: #2b6df3;
  animation: adp-spin-fade 1s linear infinite;
}
@keyframes adp-spin-fade { 0% { opacity: 1; } 100% { opacity: 0.12; } }

/* AI 분석 시작 — 서류 칸 아래 가운데에 선다 */
.adp-ai-start-row { display: flex; justify-content: center; align-items: center; gap: 8px; padding: 12px 0 4px; }
.adp-ai-start, .adp-ai-again {
  /* 둘은 같은 크기로 나란히 선다 */
  display: inline-flex; align-items: center; justify-content: center;
  flex: 0 0 auto; width: 180px; height: 44px; padding: 0;
  border-radius: 10px; font-size: 14px; font-weight: 800; letter-spacing: -0.3px; cursor: pointer;
  box-sizing: border-box;
}
.adp-ai-start {
  border: 0; background: #2b6df3; color: #fff;
  box-shadow: 0 4px 12px rgba(43, 109, 243, 0.28); transition: background 0.15s;
}
.adp-ai-start:hover:not(:disabled) { background: #1f5fe0; }
.adp-ai-start:disabled { background: #9db9ef; cursor: default; box-shadow: none; }
/* 이미 분석한 뒤 — 눌러도 할 일이 없으니 회색으로 가라앉힌다 */
.adp-ai-start.done { background: #9ca3af; cursor: default; box-shadow: none; }
.adp-ai-start.done.adp-ai-head { cursor: pointer; }
/* 웹 카드 머리 — 분석 단추 왼쪽의 '○장으로 분석 · 날짜' */
.adp-ai-used { margin-left: auto; margin-right: 8px; font-size: 12px; font-weight: 400; color: #9ca3af; white-space: nowrap; }
.adp-ai-used + .adp-chev { margin-left: 0; }
.adp-tab-rights .adp-ai-used { margin-right: 10px; font-size: 14px; }
.adp-ai-used + .adp-ai-head { margin-left: 0; }
.adp-doc-in.has-ico { position: relative; }
/* 아이콘은 입력 칸의 세로 가운데에 — 줄(.adp-plan-row)이 위 4 · 아래 8 여백을 가져 50% 로 잡으면 2px 내려앉는다.
   입력 칸이 차지하는 띠(위 4 ~ 아래 8)를 잡고 그 안에서 가운데로 */
.adp-doc-in-ico { position: absolute; left: 10px; top: 4px; bottom: 8px; margin: auto 0; color: #6b7280; pointer-events: none; }
.adp-doc-in.has-ico .adp-input { padding-left: 32px; }
/* 노란 알림 글은 굵게 쓰지 않는다 (앱·웹) */
.adp-ai-missing { font-weight: 400; }
.adp-ai-start.done.adp-ai-head:hover { background: #8b93a1; }
/* 웹 카드 머리 오른쪽 — 머리 높이에 맞춰 작게 */
.adp-ai-head { margin-left: auto; width: auto; height: 34px; padding: 0 16px; font-size: 14px; box-shadow: none; }
.adp-ai-again {
  border: 1px solid #c7d7f7; background: #eef3fd; color: #2a5fbf; transition: background 0.15s;
}
.adp-ai-again:hover { background: #dfe9fb; }

/* 인수되는 권리 — 낙찰자가 떠안는 줄. 소멸(회색)과 반대로 붉게 세운다 */
.adp-reg-take { color: #c62828; font-weight: 800; }
tr.tone-take { background: #fff5f5; }
.adp-reg-take-note { color: #6b7280; }
.adp-reg-take-note b { color: #c62828; }
/* 말소기준등기 — 이 줄을 기준으로 인수와 소멸이 갈린다. 한눈에 찾게 새빨갛게 */
.adp-registry-table .adp-reg-base, .adp-rights-table .adp-reg-base { color: #ff0000; font-weight: 800; }
.adp-table .tone-blue td { background: #eff6ff; }
.adp-table .b { display: block; font-size: 13px; font-weight: 800; color: #111827; }
.adp-table .pre-line { white-space: pre-line; }
.adp-registry-table { table-layout: fixed; }
/* 웹 건물등기 — 칸 나눔은 PDF 표, 인수/소멸은 비고 앞. 비고만 왼쪽, 나머지는 가운데 */
.adp-reg-pdf { table-layout: fixed; }
.adp-reg-pdf th, .adp-reg-pdf td {
  font-size: 13px; padding: 12px 8px; text-align: center; vertical-align: middle;
  word-break: keep-all; color: #374151;
}
.adp-reg-pdf th { font-weight: 800; background: #f6f7f9; }
/* 비고 — 인수/소멸 칸에 붙어 보이지 않게 두세 글자만큼 띄운다 */
.adp-reg-pdf td.c-left { text-align: left; padding-left: 40px; }
.adp-reg-pdf .c-amt-label { display: block; }
.adp-reg-pdf .adp-rights-date { display: block; margin-top: 2px; font-size: 13px; font-weight: 400; color: #374151; }
.adp-registry-table th, .adp-registry-table td { font-size: 11px; padding: 8px 6px; word-break: keep-all; vertical-align: top; }
.adp-major-table { table-layout: fixed; }
.adp-major-table th, .adp-major-table td { font-size: 11.5px; padding: 8px 6px; vertical-align: top; }
.adp-major-table .nw { white-space: nowrap; }
.adp-table .adp-desc { display: block; margin-top: 2px; font-size: 11.5px; color: #6b7280; white-space: pre-line; }
.adp-table td.red, .adp-table td .red { color: #dc2626; font-weight: 700; }

.adp-pill { display: inline-block; border: 1px solid #d1d5db; border-radius: 6px; padding: 4px 10px; font-size: 12px; color: #111827; }

.adp-tenant-table { table-layout: fixed; }
.adp-tenant-table th, .adp-tenant-table td { font-size: 11px; padding: 8px 6px; word-break: keep-all; }
.adp-tenant-table .adp-sub-name { display: block; font-size: 10.5px; color: #6b7280; font-weight: 500; margin-top: 2px; }
.adp-tenant-dates { display: flex; flex-direction: column; gap: 2px; font-size: 10.5px; }
.adp-opp-cell { writing-mode: horizontal-tb; }
.adp-tenant-table .adp-opp-cell .red { color: #dc2626; font-weight: 700; line-height: 1.3; word-break: break-word; }
.adp-tenant-sub > th {
  background: #f9fafb; font-size: 11px; font-weight: 700; color: #374151;
  width: 26%;
}
.adp-tenant-sub-cell { font-size: 10.5px; color: #374151; line-height: 1.5; }
.adp-tenant-sub-cell span { display: block; }
.adp-tenant-sub-cell .red-strong { color: #dc2626; font-weight: 600; }

.adp-plan-row { display: flex; gap: 6px; padding: 4px 0 8px; }
.adp-plan-preview {
  position: relative; padding: 4px 0 8px;
  border-radius: 8px; background: #f9fafb;
}
/* 권리분석 서류 사진 — 한 줄에 넷, 정사각형 */
.adp-doc-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; padding: 2px 12px 10px; }
.adp-doc-cell {
  position: relative; aspect-ratio: 1 / 1; min-width: 0;
  border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden; background: #f3f4f6;
}
.adp-doc-img { width: 100%; height: 100%; object-fit: cover; display: block; cursor: zoom-in; }
.adp-doc-del {
  position: absolute; top: 3px; right: 3px;
  width: 18px; height: 18px; padding: 0; border: none; border-radius: 50%;
  background: rgba(17, 24, 39, 0.55); color: #fff;
  font-size: 12px; line-height: 1; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
}
.adp-doc-bad {
  position: absolute; left: 3px; bottom: 3px;
  width: 16px; height: 16px; border-radius: 50%;
  background: #dc2626; color: #fff; font-size: 11px; font-weight: 800;
  display: inline-flex; align-items: center; justify-content: center;
}
.adp-plan-img {
  /* 큰 이미지를 붙여넣어도 미리보기가 화면을 점령하지 않게 높이를 제한한다.
     전체 크기는 눌러서 라이트박스로 본다. */
  width: 100%; max-width: 100%; height: auto;
  max-height: 420px; object-fit: contain;
  border-radius: 8px; display: block; background: #fff;
  border: 1px solid #e5e7eb;
  cursor: zoom-in;
}
.adp-photo-thumb img { cursor: zoom-in; }

.adp-lightbox {
  position: fixed; inset: 0; z-index: 1000;
  background: rgba(0, 0, 0, 0.92);
  display: flex; align-items: center; justify-content: center;
  padding: 16px;
}
.adp-lightbox-stage {
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  overflow: hidden; touch-action: none;
}
.adp-lightbox-img {
  max-width: 100%; max-height: 100%; object-fit: contain;
  border-radius: 6px;
  transform-origin: center center; will-change: transform;
  user-select: none; -webkit-user-drag: none;
}
/* 확대/축소 도구 — 손가락이 안 되는 곳에서도 쓸 수 있게 */
.adp-lightbox-tools {
  position: absolute; left: 50%; bottom: 18px; transform: translateX(-50%);
  display: inline-flex; align-items: center; gap: 6px; z-index: 2;
  background: rgba(255, 255, 255, 0.14); border-radius: 999px; padding: 5px 8px;
}
.adp-lightbox-tools button {
  min-width: 34px; height: 30px; border-radius: 999px;
  border: none; background: rgba(255, 255, 255, 0.18); color: #fff;
  font-size: 16px; font-weight: 800; line-height: 1; cursor: pointer;
}
.adp-lightbox-tools button.reset { font-size: 12px; padding: 0 10px; }
.adp-lightbox-tools button:active { background: rgba(255, 255, 255, 0.34); }
.adp-lightbox-tools span { min-width: 46px; text-align: center; font-size: 12px; font-weight: 700; color: #fff; }
.adp-lightbox-close {
  position: absolute; top: 16px; right: 16px; z-index: 3;
  width: 40px; height: 40px; border-radius: 50%;
  border: none; background: rgba(255, 255, 255, 0.15); color: #fff;
  /* 글꼴 기준선 때문에 × 가 아래로 쏠려 보이던 것을 flex로 정확히 가운데 둔다 */
  display: flex; align-items: center; justify-content: center;
  font-size: 24px; line-height: 1; padding: 0; cursor: pointer;
}
.adp-lightbox-close:hover { background: rgba(255, 255, 255, 0.3); }
.adp-plan-del {
  position: absolute; top: 10px; right: 10px; z-index: 2;
  width: 26px; height: 26px; border-radius: 50%;
  border: none; background: rgba(17, 24, 39, 0.7); color: #fff;
  font-size: 16px; line-height: 1; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
  padding: 0;
}
.adp-plan-del:hover { background: #dc2626; }
.adp-plan-err {
  margin: 6px 4px 0; padding: 8px 12px;
  font-size: 11.5px; color: #dc2626;
  background: #fef2f2; border-radius: 6px;
}
.adp-input { flex: 1 1 auto; min-width: 0; border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px 12px; font-size: 12.5px; background: #f9fafb; color: #111827; outline: none; }
.adp-input::placeholder { color: #b6bcc7; opacity: 1; }
.adp-icn-btn { flex: 0 0 auto; width: 40px; height: 40px; border: 1px solid #e5e7eb; background: #fff; border-radius: 8px; font-size: 18px; color: #6b7280; cursor: pointer; }

.adp-photo-actions { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; padding: 4px 0 8px; }
.adp-photo-actions.two { grid-template-columns: 1fr 1fr; }
.adp-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.adp-photo-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; padding: 8px 0; }
.adp-photo-thumb { position: relative; aspect-ratio: 1; border-radius: 8px; overflow: hidden; background: #f3f4f6; }
.adp-photo-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.adp-photo-del {
  position: absolute; top: 4px; right: 4px;
  width: 22px; height: 22px; border-radius: 50%;
  border: none; background: rgba(17, 24, 39, 0.7); color: #fff;
  font-size: 14px; line-height: 1; cursor: pointer;
}
.adp-photo-del:hover { background: #dc2626; }
.adp-photo-btn { border: none; border-radius: 8px; padding: 12px 8px; color: #fff; font-size: 13px; font-weight: 800; cursor: pointer; }
.adp-photo-btn.red { background: #f87171; }
/* 카드 머리줄 오른쪽 작은 아이콘 단추 (웹 현장사진 — 카메라 · 사진 추가) */
.adp-head-icons { margin-left: auto; margin-right: 8px; display: inline-flex; gap: 6px; }
.adp-head-icon-btn {
  width: 32px; height: 32px; padding: 0; display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid #d5dbe6; border-radius: 8px; background: #fff; color: #2b6df3; cursor: pointer;
}
.adp-head-icon-btn:hover { background: #eef3fd; border-color: #c7d7f7; }
.adp-photo-btn.blue { background: #2b6df3; }
.adp-photo-btn.green { background: #14b8a6; }

.adp-subtab-row { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 4px; }
/* 표제부 옆 '빈 칸은 건축물대장' — 웹 it-subnote 와 같은 자리(오른쪽 끝, 회색 작은 글) */
.adp-subtab-note { grid-column: 2 / -1; justify-self: end; align-self: center; font-size: 12px; color: #9ca3af; white-space: nowrap; }
.adp-subtab { border: 1px solid #e5e7eb; background: #fff; color: #6b7280; padding: 10px 4px; font-size: 12.5px; font-weight: 700; cursor: pointer; border-radius: 8px 8px 0 0; border-bottom: none; }
.adp-subtab.active { color: #111827; }
.adp-subtab.dark.active { background: #111827; color: #fff; border-color: #111827; }
.adp-unit-pick { display: flex; justify-content: flex-end; padding: 6px 4px; }
.adp-select-sm { border: 1px solid #e5e7eb; border-radius: 6px; padding: 4px 8px; font-size: 12px; background: #fff; }

.adp-kv-table { table-layout: fixed; }
.adp-kv-table th { background: #f3f4f6; font-weight: 700; color: #374151; white-space: nowrap; }
.adp-kv-table th, .adp-kv-table td { font-size: 11px; padding: 7px 6px; line-height: 1.3; }
.adp-kv-table td { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.adp-kv-table td.wrap { white-space: normal; overflow: visible; text-overflow: clip; line-height: 1.45; }
/* 물건현황 · 건축물정보 — 웹처럼 줄을 바꿔 다 보이게(… 자르지 않음, 2026-12-12) */
.adp-kv-full td { white-space: normal; overflow: visible; text-overflow: clip; overflow-wrap: anywhere; line-height: 1.45; }

.adp-refresh-btn {
  border: none; background: transparent; color: #9ca3af;
  width: 24px; height: 24px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 15px; font-weight: 700; cursor: pointer;
  margin-right: 4px;
}
.adp-refresh-btn:active { color: #4b5563; }
.adp-refresh-btn:disabled { opacity: 0.5; }

.adp-profit-head { gap: 6px; cursor: pointer; }
.adp-profit-head h2 { display: inline-flex; align-items: center; gap: 5px; }
.adp-profit-ico { color: #2a5fbf; flex: 0 0 auto; }
.adp-field-mark { flex: 0 0 auto; border-radius: 999px; padding: 3px 8px; font-size: 10px; font-weight: 700; white-space: nowrap; background: #fff4e5; color: #b45309; }
.adp-field-mark.on { background: #e8f6ee; color: #15803d; }
.adp-field-next { display: block; margin: 4px 0 8px auto; height: 36px; padding: 0 14px; border: 1px solid #c9d4ea; border-radius: 10px; background: #fff; color: #2b6df3; font-size: 13px; font-weight: 800; cursor: pointer; }
.adp-auto-chip {
  flex: 0 0 auto;
  background: #f1f3f7; color: #4b5563;
  border-radius: 999px; padding: 3px 8px;
  font-size: 10px; font-weight: 700; white-space: nowrap;
}
.adp-profit-head .adp-head-note {
  margin-left: 0; font-size: 10.5px;
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
/* 수정 버튼 — 테두리만 있는 알약형 */
.adp-profit-head .adp-edit-btn { margin-left: auto; }
/* 낙찰일 · 매도일 */
/* 날짜 둘 + 진행상황 + 표 스텝퍼를 한 줄에 — 줄이 내려가면 그만큼 빈 자리가
   생겨 표가 한참 밀린다. 글자('낙찰'·'매도')와 칸을 줄여 한 줄에 맞춘다 */
.adp-profit-dates {
  /* 날짜가 셋(낙찰일·잔금기한·매도일)으로 늘어 폭이 좁은 화면에서는 줄이 내려간다.
     표 스텝퍼는 margin-left:auto 로 어느 줄에 서든 오른쪽 끝에 붙는다 */
  display: flex; align-items: center; gap: 4px; flex-wrap: wrap; row-gap: 10px;
  padding: 10px 0 12px; border-bottom: 1px solid #eef1f6; margin-bottom: 10px;
}
/* 제목 + 날짜 줄을 통째로 화면에 붙인다. 붙는 자리는 상단 고정줄 바로 아래 —
   그 높이(--adp-head-h)는 주소가 한 줄이냐 두 줄이냐로 달라져 재서 받는다.
   카드의 좌우 여백(8px)을 뚫어야 흰 바탕이 끝까지 가서 표가 비쳐 보이지 않는다 */
.adp-profit-sticky {
  position: sticky; top: var(--adp-head-h, 162px); z-index: 30;
  background: #fff;
  /* 카드 좌우 안쪽 여백(8px)을 뚫어야 흰 바탕이 끝까지 가서 표가 비쳐 보이지 않는다 */
  margin: 0 -8px; padding: 0 8px;
}
/* 위쪽 회색 틈은 남겨 둔다 — 그래야 요약 카드와 경계가 보인다.
   그 6px 은 상단 고정줄이 제 아래 테두리로 들고 있으므로(.adp-sticky-head),
   카드는 제자리에서 시작하면서도 붙을 자리까지 올라갈 거리가 0 이 된다 */
/* 붙어 있는 동안에만 그림자 — 어디까지가 고정인지 눈에 보인다 */
/* 고정 묶음은 카드 위 모서리를 따라 둥글게, 카드를 접었을 때는 아래 그림자 줄 없이 네 모서리 모두 둥글게 */
.adp-profit-sticky { border-radius: 8px 8px 0 0; }
.adp-profit-sticky.folded { border-radius: 8px; }
.adp-profit-sticky.folded::after { display: none; }
.adp-profit-sticky::after {
  content: ''; position: absolute; left: 0; right: 0; bottom: -6px; height: 6px;
  background: linear-gradient(rgba(17, 24, 39, 0.05), rgba(17, 24, 39, 0));
  pointer-events: none;
}
.adp-pd-item {
  border: none; background: transparent; padding: 0; cursor: pointer; margin-right: 8px;
  /* 글자는 칸 한가운데에 — baseline 으로 두니 '낙찰'이 칸보다 아래로 처졌다 */
  display: inline-flex; align-items: center; gap: 3px; flex: 0 0 auto;
}
.adp-pd-item em { font-style: normal; font-size: 12px; font-weight: 500; color: #111827; white-space: nowrap; }
.adp-pd-box {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  border: 1px solid #e5e7eb; border-radius: 8px;
  padding: 4px 8px; background: #fff;
  /* 값이 있든 없든 칸 크기가 흔들리지 않게 폭을 고정한다.
     날짜 둘·표 스텝퍼·별이 한 줄에 서야 해서 칸을 좁게 잡았다 */
  width: 92px; box-sizing: border-box; padding: 6px 6px; gap: 4px;
}
.adp-pd-box span { font-size: 12px; font-weight: 400; color: #111827; white-space: nowrap; }
/* 아직 안 고른 칸의 '날짜입력' 은 안내 글이라 회색으로 */
.adp-pd-box span.ph { color: #9ca3af; }
/* 잔금 예정일 — 어림한 날짜라 파란 글로 적은 날짜와 나눈다 */
.adp-pd-box span.exp { color: #2b6df3; }
.adp-pd-cal { color: #9ca3af; flex: 0 0 auto; }
/* 입찰일이 매각기일과 다를 때 — 입찰일 칸 테두리를 빨갛게, 매도일 칸 오른쪽에 안내 글(굵게 하지 않는다) */
.adp-pd-item.bad .adp-pd-box { border-color: #dc2626; }
.adp-pd-warn { display: inline-flex; align-items: center; gap: 4px; flex: 0 0 auto; font-size: 12px; font-weight: 400; color: #dc2626; white-space: nowrap; }
.adp-pd-warn svg { flex: 0 0 auto; }
/* 비중을 기본값으로 — 날짜 옆에 작게 */
.adp-pd-reset {
  display: inline-flex; align-items: center; gap: 3px;
  border: 1px solid #d7dce6; border-radius: 999px; background: #fff;
  padding: 3px 9px 3px 7px; font-family: inherit; font-size: 10.5px; font-weight: 700;
  color: #4b5563; line-height: 1.3; cursor: pointer; white-space: nowrap; flex: 0 0 auto;
}
.adp-pd-reset:active { background: #f3f4f6; }
.adp-pd-sep { color: #d1d5db; }
/* 초기화와 별을 한 묶음으로 — 줄이 내려가도 둘이 같이 내려간다 */
.adp-pd-tail { display: inline-flex; align-items: center; gap: 4px; flex: 0 0 auto; margin-left: auto; }
.adp-profit-dates .adp-star-btn { margin-left: 0; }
/* 날짜 줄에 같이 서는 진행상황 박스 — 표 스텝퍼 바로 왼쪽에 붙는다
   (바깥 .adp-pd-tail 이 이미 오른쪽으로 밀어 두므로 여기서 또 밀면 안 된다) */
.adp-profit-dates .adp-bid-status { margin-left: 0; padding: 4px 4px 4px 6px; font-size: 11px; }
/* 중요도 별 — 선정물건 목록의 별과 같은 모양 */
/* 중요도 — 작은 별 3개를 순서대로 채운다 */
.adp-star-btn {
  margin-left: auto;
  flex: 0 0 auto;
  border: none; background: transparent; padding: 0; cursor: pointer;
  height: 30px;
  display: inline-flex; align-items: center; gap: 1px;
}
/* 입찰 상태 — 고른 값에 따라 색이 바뀌는 알약형 선택 */
.adp-bid-status {
  margin-left: auto;
  border: none; border-radius: 999px;
  padding: 6px 12px; font-family: inherit; font-size: 12px; font-weight: 800;
  cursor: pointer; outline: none;
  text-align: center; text-align-last: center;
  background: #f3f4f6; color: #111827;
}
.adp-bid-status.none { font-weight: 400; }
.adp-bid-status.hot { background: #fde2e2; color: #d23f3f; }
.adp-bid-status.calm { background: #eef0f4; color: #111827; }
.adp-pill-blue { background: #e0eaff; color: #2b6df3; border-radius: 999px; padding: 4px 10px; font-size: 11.5px; font-weight: 700; }
/* 선정물건 리스트의 '숨긴 N건' 버튼과 같은 사각 형태 — 높이 26px, 라운드 8px */
.adp-edit-btn {
  box-sizing: border-box; height: 26px;
  display: inline-flex; align-items: center; justify-content: center;
  background: #fff; color: #2b6df3;
  border: 1px solid #c7d7f7; border-radius: 8px;
  gap: 4px;
  padding: 0 10px; font-size: 12px; font-weight: 700; line-height: 1;
  white-space: nowrap; cursor: pointer;
}
.adp-edit-ico { flex: 0 0 auto; }
.adp-edit-btn.save { background: #fff; color: #16a34a; border-color: #86efac; }
.adp-cell-input {
  width: 100%; max-width: 110px;
  border: 1px solid #cbd5e1; border-radius: 4px;
  padding: 4px 6px; font-size: 12px; text-align: right;
  background: #fff; color: #111827; outline: none;
}
.adp-cell-input.sm { max-width: 64px; }
/* 과세표준 줄에 세율·공제 둘이 같이 서야 해서 한 칸 더 좁은 입력칸 */
.adp-cell-input.xs { max-width: 44px; padding: 4px 4px; }
/* 매도가 옆 자유 입력칸 — 숫자가 아니라 메모라 왼쪽부터 쓴다 */
.adp-cell-input.note { text-align: left; }
.adp-cell-input::placeholder { color: #9ca3af; }
.adp-cell-input:focus { border-color: #2b6df3; }
/* %는 직접 숫자만 입력한다 — 스피너 화살표를 쓰지 않는다 */
.adp-cell-input::-webkit-outer-spin-button,
.adp-cell-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
.adp-cell-input[type='number'] { -moz-appearance: textfield; appearance: textfield; }
.adp-pct-wrap { display: inline-flex; align-items: center; gap: 2px; }
.adp-pct-suf { font-size: 11px; color: #6b7280; }

.adp-profit-table thead th { background: #1f3a72; color: #fff; border-bottom: none; }
.adp-profit-table .adp-cat { background: #f3f4f6; font-weight: 700; color: #111827; text-align: center; vertical-align: middle; }
.adp-profit-table .hi td, .adp-profit-table .hi-cell { background: #fefae0; font-weight: 700; }
/* 구분 칸은 강조줄이라도 회색 그대로 */
.adp-profit-table .hi td.adp-cat { background: #f3f4f6; }
.adp-profit-table .hi td.adp-formula { font-weight: 500; }
/* 예상 매도가 줄 */
.adp-profit-table .pink td { background: #fdeef0; }
.adp-profit-table .pink td.adp-cat { background: #f3f4f6; }
.adp-profit-table.v2 tr.pink td.emph { background: #fdeef0; }
/* 입찰가에도 같은 빨간 테두리 — 다만 바탕은 그 줄(강조줄)의 노란색 그대로 둔다 */
.adp-profit-table.v2 tr.hi td.emph { background: #fefae0; }
/* 누진세율 구간 */
.adp-profit-table .adp-formula .adp-bracket { color: #111827; font-weight: 500; }
.adp-profit-table .neg { color: #dc2626; }
.adp-profit-table td.blue, .adp-profit-table td.blue strong { color: #2b6df3; font-weight: 800; }
.adp-cost-no { color: #6b7280; font-weight: 700; margin-right: 4px; }
.adp-profit-table .adp-formula { font-size: 11px; color: #64748b; font-weight: 500; }
.adp-profit-table.v2 td.emph { background: #fff9e6; border: 0; outline: 2px solid #ef4444; outline-offset: -2px; }   /* 빨간 테두리는 칸 안쪽 선으로 — 테두리가 칸을 좁혀 입력칸 금액이 잘리고 일의 자리가 2px 어긋났다(2026-12-13) */
/* 일의 자리 맞춤(2026-12-13 사용자) — 상자 없는 금액 · % 도 상자 안 숫자와 같은 세로줄. 입력칸 글 끝 = 칸 끝 − 테두리 1 − 안쪽 6 */
.adp-profit-table.v2 tbody td.r:last-child:not(:has(input)) { padding-right: 12px; }
.is-app .adp-profit-table.v2 tbody tr > td.r:last-child:not(:has(input)) { padding-right: 23px; }   /* 앱은 끝 칸 안쪽이 16 — 16 + 입력칸 테두리 1 + 안쪽 6 */
.adp-profit-table .adp-pct-ro { padding-right: 7px; }
.adp-profit-table .adp-pct-suf.off { visibility: hidden; }
.adp-profit-table td.adp-sum-name .adp-formula { display: block; margin-top: 2px; font-size: 11px; letter-spacing: -0.3px; white-space: nowrap; }   /* 이름 아래 한 줄 — 이름과 한 줄에 두면 표가 화면보다 넓어졌다 */
.adp-profit-table.v2 td { font-size: 12.5px; }
/* 칸마다 위아래 빈 자리가 넓어 표가 쓸데없이 길었다. 글자 크기는 그대로 두고
   여백만 줄인다. 좌우도 같이 줄여 '명도비' 같은 말이 두 줄로 꺾이지 않게 한다. */
/* 줄이 스물 넘는 표다 — 글자는 그대로 두고 위아래 여백만 줄인다 (줄 33 → 31px) */
.adp-profit-table th, .adp-profit-table td { padding: 6px 5px; }
.adp-profit-table .adp-cat { padding: 6px 2px; }
/* 상세 칸은 꺾지 않는다 — '매도중개료'가 두 줄로 갈라지면서 그 줄만 키가
   두 배가 됐다. 숫자·공식 칸(.r)은 그대로 둔다.
   구분 칸(.adp-cat)은 여러 줄을 묶는 칸이라 꺾여도 표가 길어지지 않는다 —
   여기서 폭을 양보해야 표가 화면 밖으로 밀려나지 않는다. */
.adp-profit-table td:not(.r):not(.adp-cat) { white-space: nowrap; }
/* 머리줄까지 꺾이면 표 위가 두 줄이 된다 — '구분' 두 글자는 붙여 둔다 */
.adp-profit-table thead th { white-space: nowrap; }
/* 바로 아래 개인소득세율 표도 같은 간격으로 — 두 표의 줄 높이가 다르면 따로 논다 */
.adp-tax-ref th, .adp-tax-ref td { padding: 7px 5px; }
/* 표에 테두리 1px 이 있어 width:100% 만으로는 머리줄보다 2px 넓게 선다.
   초기화 버튼의 끝점을 표 모서리에 맞추려면 테두리까지 폭에 넣어야 한다 */
.adp-profit-table { box-sizing: border-box; }
/* 표 머리줄 — 이름(A안·B안)은 왼쪽, 초기화는 오른쪽 끝.
   좌우 여백을 0으로 둬서 초기화의 끝점이 표의 오른쪽 모서리와 맞는다 */
.adp-profit-head-row {
  display: flex; align-items: center; gap: 8px;
  margin: 12px 0 4px; min-height: 24px;
}
.adp-profit-head-row .adp-pd-reset { margin-left: auto; }
/* A·B·C 입찰가 줄 — 한 줄에 셋까지 서고, 더 늘면 옆으로 민다 */
.adp-profit-nav { display: flex; gap: 5px; padding: 0 0 8px; margin-top: -4px; }
.adp-profit-chip {
  flex: 1 1 0; min-width: 0;
  /* 낙찰 비중은 위에 작게, 입찰가는 아래에 크게 — 둘을 같이 봐야 견준다 */
  display: inline-flex; flex-direction: column; align-items: center; justify-content: center; gap: 0;
  box-sizing: border-box; padding: 3px 7px;
  border: 1px solid #d7dce6; border-radius: 8px; background: #fff;
  font-family: inherit; color: #111827; white-space: nowrap; cursor: pointer;
}
.adp-profit-chip small {
  display: inline-flex; align-items: center; gap: 3px;
  font-size: 9.5px; font-weight: 700; color: #6b7280; line-height: 1.2;
}
.adp-profit-chip strong { font-size: 12px; font-weight: 800; line-height: 1.3; }
.adp-profit-chip em {
  font-style: normal; font-size: 10px; font-weight: 800; color: #2b6df3;
}
.adp-profit-chip:active { background: #eef4ff; }
.adp-profit-chip { position: relative; cursor: pointer; }
/* 칩 맨 위 큰 이름 — 'A안' */
.adp-chip-plan { font-size: 14px; font-weight: 800; color: #111827; line-height: 1.3; }
/* 칩 — 왼쪽 'A안' · 오른쪽 비중 / 입찰가 (앱·웹 같은 배치, 크기는 웹이 크다) */
.adp-profit-chip:has(.adp-chip-vals) { flex-direction: row; justify-content: center; gap: 6px; padding: 4px 6px; }
/* 앱은 칸이 좁아 자리가 모자라면 '/ 70%' 가 아랫줄로 내려간다 */
.adp-chip-vals { display: inline-flex; flex-direction: row; flex-wrap: wrap; align-items: baseline; gap: 0 3px; min-width: 0; white-space: nowrap; }
.adp-chip-vals small { font-size: 9.5px; font-weight: 700; }
.adp-chip-vals strong { font-size: 12px; font-weight: 800; }
/* 고른 안 — 파랗게 눌린 칩 */
.adp-profit-chip.on { border-color: #2b6df3; background: #2b6df3; }
.adp-profit-chip.on :is(.adp-chip-plan, small, strong) { color: #fff; }
.adp-profit-chip.empty .adp-chip-plan { color: #c3c9d4; }
/* 표 삭제 — 초기화 오른쪽 정사각 휴지통. 높이는 초기화 단추와 같다 */
.adp-profit-head-row .adp-pd-reset { height: 26px; box-sizing: border-box; }
.adp-profit-head-row .adp-pd-del { margin-left: 4px; width: 26px; padding: 0; justify-content: center; }
.adp-profit-head-row .adp-pd-del svg { width: 15px; height: 15px; }
.adp-profit-head-row .adp-pd-del:hover { color: #dc2626; border-color: #f3c4c4; }
/* 아직 만들지 않은 안 — 자리는 지키되 흐리게 */
.adp-profit-chip.empty {
  border-style: dashed; color: #c3c9d4; background: #fcfcfd; cursor: default;
}
.adp-profit-chip.empty em { color: #c3c9d4; }
/* 표 이름 옆의 비고 — 어떤 셈인지 한 줄로 적어 둔다 */
.adp-profit-note {
  flex: 1 1 auto; min-width: 0; box-sizing: border-box; height: 24px;
  border: 1px solid #e3e8f0; border-radius: 6px; background: #fff;
  padding: 2px 7px; font-family: inherit; font-size: 11.5px; color: #e0574a; font-weight: 400;
}
.adp-profit-note:focus { outline: none; border-color: #2b6df3; }
.adp-profit-note::placeholder { color: #9ca3af; }
/* 산정표가 둘 이상일 때만 붙는 이름(A안·B안) */
.adp-profit-label { font-size: 12.5px; font-weight: 800; color: #1f3a72; }
/* 고르지 않은 안의 표 — 글자까지 모두 흑백으로 (고른 안만 색이 산다) (앱·웹) */
.adp-profit-head-row.is-dim, .adp-profit-table.is-dim { filter: grayscale(1); opacity: 0.75; transition: filter 0.2s, opacity 0.2s; }
/* 앱 — 표 이름 'A안' 을 크게(20), 초기화 · 표 삭제는 알약 대신 모서리 둥근 사각형으로 같은 높이 */
.is-app .adp-profit-label { font-size: 20px; line-height: 1.2; }
.is-app .adp-profit-head-row .adp-pd-reset { border-radius: 6px; height: 28px; }
.is-app .adp-profit-head-row .adp-pd-del { width: 28px; }
/* 앱 — 산정표 칸 좌우 여백을 넉넉히, 구분(회색) 칸도 넓게 */
.is-app .adp-profit-table th, .is-app .adp-profit-table td { padding-left: 9px; padding-right: 9px; }
.is-app .adp-profit-table .adp-cat { padding-left: 8px; padding-right: 8px; min-width: 64px; word-break: keep-all; }
/* 앱 — 머리줄(구분 · 상세 · 비중 · 금액)은 가운데, 금액 칸 오른쪽은 글자 한두 개만큼 띄운다 */
.is-app .adp-profit-table thead th { text-align: center; }
.is-app .adp-profit-table tr > :last-child { padding-right: 16px; }
/* 앱 — 비고 칸 높이를 초기화 · 표 삭제 단추(28)와 같게 */
.is-app .adp-profit-head-row .adp-profit-note { height: 28px; }
/* 긴 공식(①+②+…)은 줄을 바꿔 표가 화면 밖으로 넘치지 않게 */
.is-app .adp-profit-table .adp-formula { white-space: normal; word-break: break-all; }
.adp-profit-table.alt { border-color: #d7def0; }
/* 예비 매도가 — 본 매도가 옆에 흐리게 선다. 계산에 안 들어가는 값이라 눈을 끌 필요가 없다 */
.adp-profit-table td.adp-sale-alt { color: #9ca3af; font-weight: 600; }
.adp-profit-table td.adp-sale-alt .adp-cell-input { color: #6b7280; }

.adp-tax-ref thead th { background: #1f3a72; color: #fff; }
.adp-tax-ref td:last-child { color: #374151; font-weight: 400; }

.adp-mini-summary .adp-table { border-top: none; }
.adp-mini-summary th { background: #f3f4f6; width: 70px; }

.adp-empty { margin: 12px 4px; padding: 24px 12px; text-align: center; color: #9ca3af; font-size: 12.5px; background: #fafafa; border: 1px dashed #e5e7eb; border-radius: 8px; }
.adp-empty.sm { padding: 12px 8px; font-size: 11.5px; margin: 6px 0; }
/* 한 줄짜리 — 아직 아무것도 없을 때 자리만 알려 준다 */
.adp-empty.one { padding: 9px 10px; margin: 6px 4px 10px; font-size: 11.5px; }

.adp-subblock-divider { margin-top: 14px; padding-top: 10px; border-top: 1px dashed #e5e7eb; }
.adp-subblock-divider.first { margin-top: 4px; padding-top: 0; border-top: none; }
.adp-loc2-radius { font-size: 10.5px; color: #9ca3af; font-weight: 600; margin-left: 4px; }
.adp-subblock-title img.adp-loc2-info-icon { width: 16px; height: 16px; }
.adp-subblock-title {
  margin: 0 0 6px; font-size: 13px; font-weight: 800; color: #374151; letter-spacing: -0.2px;
}
.adp-table-sm th, .adp-table-sm td { font-size: 10.5px; padding: 6px 5px; line-height: 1.35; }
.adp-table-sm .adp-pill { font-size: 10px; padding: 2px 6px; }

/* 권리분석 케이스 선택 */
/* 실사용자 */

.adp-ruser-table { width: 100%; table-layout: fixed; }
.adp-ruser-table th {
  background: #1e3a5f; color: #fff; border-color: #1e3a5f;
  font-size: 12px; font-weight: 800; padding: 9px 4px; text-align: center;
  word-break: keep-all;
}
.adp-ruser-cell { padding: 8px 4px; vertical-align: middle; font-size: 12.5px; word-break: keep-all; }
.adp-ruser-cell.center { text-align: center; font-weight: 700; }
/* .adp-table td 의 vertical-align: top 을 덮어 모든 칸을 세로 가운데로 */
.adp-ruser-table td,
.adp-ruser-table th,
.adp-ruser-table td.vmid { vertical-align: middle; }
.adp-ruser-sum { display: block; font-size: 30px; font-weight: 800; color: #e0574a; line-height: 1.2; }
.adp-ruser-line { line-height: 1.5; text-align: center; }
.adp-ruser-line + .adp-ruser-line { margin-top: 6px; }
/* '전용 18~25평'이 가장 길다 — 캐럿까지 칸 안에 들어오도록 */
.adp-ruser-select { padding: 6px 3px; font-size: 10px; gap: 2px; min-height: 50px; }
/* 평형대와 룸 표시를 위아래 두 줄로 나눠 보여 준다 */
.adp-ruser-select > span:first-child {
  flex: 1 1 auto; min-width: 0; line-height: 1.25; text-align: center;
}
.adp-ruser-pick { display: flex; flex-direction: column; align-items: center; gap: 1px; }
.adp-ruser-pick .band { font-size: 13.5px; font-weight: 800; color: #111827; white-space: nowrap; }
.adp-ruser-pick .rooms { font-size: 11.5px; font-weight: 700; color: #4b5563; white-space: nowrap; }
/* 평형대 칸 바로 아래에 룸수 고르는 칸 */
.adp-ruser-room { margin-top: 5px; }
.adp-ruser-select.room { min-height: 32px; }
.adp-ruser-select.room .band { font-size: 12.5px; }
.adp-ruser-select .adp-rcase-caret { flex: none; }
.adp-ruser-list { min-width: 190px; }
/* 평형대·룸 표시를 또렷한 검은 글씨로 */
.adp-ruser-list .adp-rcase-item strong,
.adp-ruser-list .adp-rcase-item small { color: #111827; }
/* 입지조건 한 줄 + 등수 입력 */
.adp-ruser-cond-row { display: flex; align-items: center; gap: 4px; height: 26px; }
.adp-ruser-cond-row.center { justify-content: center; }
.adp-ruser-cond-row + .adp-ruser-cond-row { margin-top: 6px; }
.adp-ruser-cond-name { flex: 1 1 auto; min-width: 0; font-weight: 700; color: #111827; font-size: 12.5px; white-space: nowrap; text-align: center; }
.adp-ruser-rank {
  flex: 0 0 28px; width: 28px; box-sizing: border-box; min-width: 0;
  border: 1px solid #d1d5db; border-radius: 6px;
  padding: 4px 2px; font-size: 12px; font-weight: 800; text-align: center;
  color: #111827; font-family: inherit; background: #fff;
}
/* 손으로 적은 등수는 파랗게 — 거리로 매긴 자동값(검정)과 한눈에 가른다 */
.adp-ruser-rank.typed { color: #2b6df3; border-color: #b9cdf7; }
/* 앱 — 등수가 없을 때 '입력' 안내는 굵기 없이 작게(2026-11-15 사용자) */
.adp-ruser-rank.app::placeholder { font-weight: 400; font-size: 10px; color: #9ca3af; }
/* 손으로 적은 값을 지우고 자동값으로 — 되돌릴 게 있을 때만 뜬다 */
/* 줄 오른쪽 끝 — 아래 평균등수 칸과 같은 쪽에 선다 */
/* 웹 — 입지등수 제목 옆 안내글(굵기 없음 · 회색). 초기화 단추는 오른쪽 그대로 */
.adp-rank-hint { font-size: 12px; font-weight: 400; color: #6b7280; }
.adp-rank-reset {
  margin-left: auto;
  display: inline-flex; align-items: center; gap: 3px;
  border: 1px solid #b9cdf7; border-radius: 999px; background: #fff;
  padding: 2px 8px 2px 6px; font-family: inherit; font-size: 10.5px; font-weight: 700;
  color: #2b6df3; line-height: 1.4; cursor: pointer; white-space: nowrap;
}
.adp-rank-reset:active { background: #eaf1ff; }
/* 되돌릴 게 없을 때 — 자리는 지키되 눌리지 않는다는 걸 회색으로 알린다 */
.adp-rank-reset.off { border-color: #e3e8f0; color: #9ca3af; cursor: default; }

/* 권리분석 탭 — 첨부 / 케이스 배너 / 서류 확인 */
.adp-rcase-banner {
  margin: 8px 0 0; padding: 9px 10px;
  background: #eaf1ff; border-radius: 8px;
  font-size: 12.5px; font-weight: 700; color: #1d4ed8; line-height: 1.5; letter-spacing: -0.2px; word-break: keep-all;   /* 앱 — 케이스 설명이 한 줄에 들게(2026-11-14 사용자) */
}
.adp-rdoc-task { display: block; font-weight: 700; color: #111827; font-size: 11.5px; line-height: 1.4; }
.adp-rdoc-task-cell, .adp-rdoc-note-cell { vertical-align: middle; padding: 8px 5px; }
.adp-rdoc-input {
  display: block; width: 100%;
  border: 1px solid #d1d5db; border-radius: 7px;
  padding: 6px 8px; font: inherit; font-size: 11.5px;
  color: #111827; background: #fff;
}
/* 짝 날짜보다 늦은 전입일 — 날짜를 빨갛게 */
.adp-rdoc-input.adp-date-btn.warn { border-color: #f3a5a5; }
/* 최저가 미만 입찰가 표시 (BUG-0003) */
.adp-bid-low { display: inline-block; margin-left: 6px; padding: 0 6px; border-radius: 4px; background: #fdecec; color: #dc2626; font-size: 12px; font-weight: 700; line-height: 18px; white-space: nowrap; vertical-align: middle; }
.adp-rdoc-input.adp-date-btn.warn > span:first-child { color: #dc2626; }
.adp-rdoc-input.adp-date-btn {
  display: flex; align-items: center; justify-content: space-between; gap: 4px;
  cursor: pointer; text-align: left;
}
.adp-rdoc-input .ph { color: #9ca3af; }
/* 적는 칸이 아니라 '무슨 날짜인지' 를 세워 두는 글자 칸 — 옆 칸과 높이만 맞춘다 */
.adp-rdoc-label {
  display: flex; align-items: center; height: 30px; padding: 0 1px;
  font-size: 10.5px; font-weight: 700; color: #4b5563; white-space: nowrap;
  letter-spacing: -0.5px;
}
/* 한 항목을 두 줄로 쓸 때 줄 사이 간격 */
.adp-rdoc-survey + .adp-rdoc-survey { margin-top: 4px; }
/* 현황조사서·세대열람·문건송달 행 — 세 칸을 정확히 3등분해 행마다 같은 자리에 오게 한다.
   (flex는 칸 종류에 따라 폭이 조금씩 달라져 그리드로 고정한다) */
.adp-rdoc-survey {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: center; gap: 3px;
}
.adp-rdoc-survey > * { min-width: 0; }
.adp-rdoc-survey .adp-rdoc-input {
  width: 100%; height: 30px; padding: 0 4px; font-size: 10.5px;
  display: flex; align-items: center; line-height: 1;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
/* input은 flex 정렬이 통하지 않아 줄 높이로 가운데를 맞춘다 */
.adp-rdoc-survey input.adp-rdoc-input { display: block; line-height: 28px; }
.adp-rdoc-survey .adp-date-btn > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.adp-rdoc-survey .adp-date-caret { flex: 0 0 auto; }
/* 날짜칸은 글자 길이가 정해져 있다 — 안쪽 여백을 줄여 폭을 아끼고
   남는 자리를 옆의 고르는 칸·적는 칸에 넘긴다 */
.adp-rdoc-survey .adp-date-btn { padding: 0 2px; gap: 2px; font-size: 10.5px; letter-spacing: -0.3px; }
/* 세 박스의 글자는 한 크기로 — 칸마다 달라 보이면 같은 줄로 읽히지 않는다 */
.adp-rdoc-survey .adp-rdoc-input,
.adp-rdoc-survey .adp-agency-trigger .txt { font-size: 10.5px; }
/* 문건송달 내역 — 확인 문구를 한 줄 쓰고 비고는 그 아래 줄에 길게 둔다 */
.adp-rdoc-task.inline { grid-column: 1 / -1; min-width: 0; align-self: center; white-space: normal; }
.adp-rdoc-task.inline + .adp-rdoc-input { grid-column: 1 / -1; margin-top: 4px; }
.adp-rdoc-input:focus { border-color: #2b6df3; outline: none; }
/* 편집 중이 아닐 때는 입력칸을 눌러도 바뀌지 않게 하고 테두리만 옅게 둔다 */
.adp-rdoc-multi { min-width: 0; }
/* 아랫줄 마지막 칸 끝까지 늘려 쓰는 칸 */
.adp-rdoc-multi.wide { grid-column: 3 / -1; }
.adp-rdoc-multi .adp-agency-trigger { width: 100%; font-size: 10.5px; }
/* 화살표를 옆 날짜칸과 같은 크기로 */
.adp-rdoc-multi .adp-agency-trigger .caret { font-size: 15px; color: #6b7280; line-height: 1; }
.adp-rdoc-table .adp-rcheck-desc { vertical-align: top; }
/* 권리 케이스 표는 분홍, 서류 확인 표는 파랑으로 구분 — 둘 사이를 띄워 구분이 더 분명하게 */
.adp-rdoc-table { margin-top: 10px; }
.adp-rdoc-table .adp-rcheck-label { background: #e3edfb; }
/* 웹 AI 명도 난이도 분석 표 — 항목 칸은 리스크 요약 상자와 같은 옅은 회청색, 항목 글자는 회색 */
.adp-evict-table .adp-rcheck-label { background: #f8fafc; color: #6b7280; }

.adp-rcase-dd { position: relative; }
.adp-rcase-select {
  width: 100%; box-sizing: border-box;
  border: 1px solid #d1d5db; border-radius: 8px;
  padding: 9px 10px; font-size: 12.5px; font-weight: 700; color: #111827;
  background: #fff; cursor: pointer; text-align: left;
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
}
/* 케이스를 고르고 나면 붉게 — 펼친 목록의 글자는 검은색 그대로 */
.adp-rcase-select.picked { color: #e0574a; border-color: #f0d4d0; }
.adp-rcase-caret { color: #6b7280; font-size: 15px; line-height: 1; }
/* 목록 밖을 눌러 닫기 위한 투명 레이어 */
/* 권리분석 정리 — 한 줄짜리 비고와 달리 여러 줄을 적는 자리다 */
.adp-rconc-body { padding: 8px 10px 10px; }
/* 권리분석 정리 — 적어 둔 판단은 빨갛게. 표의 숫자 사이에서 '내가 쓴 글'이 바로 집힌다 */
.adp-rconc-note {
  display: block; width: 100%; box-sizing: border-box; resize: vertical; min-height: 72px;
  border: 1px solid #e3e8f0; border-radius: 8px; background: #fff;
  padding: 7px 9px; font-family: inherit; font-size: 12px; line-height: 1.6; color: #e0574a;
}
.adp-rconc-note:focus { outline: none; border-color: #2b6df3; }
.adp-rconc-note::placeholder { color: #e0574a; opacity: 0.5; }
.adp-rcase-backdrop { position: fixed; inset: 0; z-index: 40; }
.adp-rcase-list {
  position: absolute; z-index: 41; left: 0; right: 0; top: calc(100% + 4px);
  margin: 0; padding: 4px 0; list-style: none;
  background: #fff; border: 1px solid #d1d5db; border-radius: 8px;
  box-shadow: 0 8px 20px rgba(15, 23, 42, 0.16);
  max-height: 320px; overflow: auto;
}
.adp-rcase-item {
  padding: 9px 12px; cursor: pointer;
  display: flex; flex-direction: column; gap: 2px;
}
.adp-rcase-item + .adp-rcase-item { border-top: 1px solid #f1f5f9; }
.adp-rcase-item strong { font-size: 12.5px; font-weight: 800; color: #111827; }
.adp-rcase-item small { font-size: 11px; color: #111827; line-height: 1.45; }
.adp-rcase-item.on { background: #eef4ff; }
.adp-rcase-item.on strong { color: #1d4ed8; }
.adp-rcase-item:active { background: #f3f4f6; }
.adp-rcase-summary {
  margin: 8px 0 0; padding: 8px 10px;
  background: #eef4ff; border: 1px solid #c7d7f7; border-radius: 8px;
  font-size: 13px; font-weight: 800; color: #1d4ed8; line-height: 1.5;
}

.adp-rcheck-table { table-layout: fixed; }
.adp-rcheck-table td { font-size: 11.5px; padding: 10px 8px; vertical-align: middle; line-height: 1.45; }
/* 현장 체크리스트 — 항목명을 한 줄로 두고 줄 높이를 낮춘다 */
.adp-cl-table td { padding: 6px 8px; line-height: 1.3; }
.adp-cl-table .adp-rcheck-label strong { white-space: nowrap; font-size: 12.5px; letter-spacing: -0.3px; }
.adp-cl-table .adp-rcheck-desc { font-size: 13px; }
.adp-cl-sub th {
  background: #eef2f7; font-size: 13px; font-weight: 800; color: #111827;
  text-align: left; padding: 7px 8px;
}
/* 임차인현황 머리줄 — 기준 이름은 회색, 날짜만 파랗게 */
.adp-base-note .adp-tn-date { font-weight: 400; color: #2b6df3; }
/* 네 항목을 한 줄씩, 다른 탭의 ①②③ 목차와 같은 모양으로 */
/* '전입 확정 배당'이 한 줄에 들어가게 이름 칸을 넓힌다 */
.adp-base-tenant .adp-base-row { grid-template-columns: 110px minmax(0, 1fr); }
.adp-base-tenant .adp-base-row dt { font-size: 12.5px; white-space: nowrap; letter-spacing: -0.2px; }
.adp-base-tenant .adp-base-row dd,
.adp-base-tenant .adp-base-row dd strong,
.adp-base-tenant .adp-base-row dd span { font-size: 12.5px; }
/* 임차인 이름도 아래 칸(보증금·점유/기간)과 같은 글자로 — 혼자 굵어 더 커 보였다 */
.adp-base-tenant .adp-base-row dd strong { font-weight: 600; }
.adp-base-row dd.adp-tn-dates { font-size: 12.5px; }
.adp-rcheck-label { background: #fde7e7; text-align: center; color: #111827; font-weight: 700; }
.adp-rcheck-label strong { font-size: 12px; white-space: pre-line; }
.adp-rcheck-desc { color: #4b5563; white-space: pre-line; }
.adp-rcheck-cell { text-align: center; }
/* 웹 권리분석 — 폭이 넓으니 항목 이름은 한 줄, 설명은 줄을 이어 붙여 짧게.
   현황조사·세대열람 줄은 칸 사이를 띄우고 날짜가 다 보이게 */
.adp-tab-rights .adp-rcheck-label strong { white-space: pre-line; }
/* 항목 이름은 카드 제목 글자(아이콘 뒤 'A'·'권')와 같은 세로줄에서 시작한다 */
.adp-tab-rights .adp-rcheck-table td.adp-rcheck-label { text-align: left; padding-left: 19px; }
.adp-tab-rights .adp-rcheck-desc { white-space: normal; }
.adp-tab-rights .adp-rdoc-survey { gap: 8px; }
.adp-tab-rights .adp-rdoc-survey + .adp-rdoc-survey { margin-top: 8px; }
.adp-tab-rights .adp-rdoc-survey .adp-rdoc-input { height: 34px; padding: 0 10px; }
.adp-tab-rights .adp-rdoc-survey .adp-date-btn { padding: 0 10px; gap: 6px; letter-spacing: 0; }
.adp-tab-rights .adp-rdoc-label { white-space: nowrap; text-align: left; }
/* 한 줄로 이은 줄 — 두 번째 이름(전입일) 앞은 조금 더 띄워 묶음이 갈라져 보이게 */
.adp-tab-rights .adp-rdoc-survey > .adp-rdoc-label:not(:first-child) { padding-left: 6px; }
/* 웹 — 리스크 요약·결론 글이 두 줄로 넘어가도 빡빡해 보이지 않게 줄 사이를 띄운다 */
.adp-tab-rights .adp-conclude .adp-evict-text,
.adp-tab-rights .adp-conclude .adp-diag-list { line-height: 1.8; }
.adp-tab-rights .adp-conclude .adp-evict-text + .adp-diag-list { margin-top: 4px; }
/* 체크 마킹 — 기본 체크박스를 직접 그려 모서리를 둥글게(4px) 만든다 */
.adp-rcheck-box {
  appearance: none; -webkit-appearance: none;
  box-sizing: border-box; position: relative; margin: 0;
  width: 22px; height: 22px; cursor: pointer;
  border: 2px solid #b6bcc7;
  border-radius: 4px;
  background: #fff;
  transition: background-color 0.12s, border-color 0.12s;
}
.adp-rcheck-box:checked { background: #dc2626; border-color: #dc2626; }
.adp-rcheck-box:checked::after {
  content: '';
  position: absolute; left: 6px; top: 2.5px;
  width: 5px; height: 10px;
  border: solid #fff; border-width: 0 2.5px 2.5px 0;
  transform: rotate(45deg);
}
.adp-rcheck-box:disabled { opacity: 0.45; cursor: default; }

/* 손품조사 */
.adp-survey-head { gap: 8px; }
/* 현장에서 적는 카드라 제목을 파랗게 구분한다 */
.adp-card-head h2.adp-head-blue { color: #2b6df3; }
.adp-card-head h2.adp-head-blue .adp-h2-ico { color: #2a5fbf; }
.adp-survey-head h2 { flex: 1 1 auto; min-width: 0; display: inline-flex; align-items: center; gap: 5px; }
/* 제목 옆 안내문구가 길면 다음 줄로 내린다 */
.adp-survey-head h2.adp-head-wrap { flex-wrap: wrap; row-gap: 2px; }
.adp-survey-note-inline.below { flex: 0 0 100%; margin-left: 0; }
.adp-survey-head .adp-edit-btn { flex: 0 0 auto; }
.adp-survey-head .adp-chev { flex: 0 0 auto; }
.adp-survey-head h2 .q { font-size: 11px; color: #9ca3af; border: 1px solid #d1d5db; border-radius: 50%; width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center; }
.adp-survey-note-inline { font-size: 11px; color: #2b6df3; font-weight: 500; margin-left: 6px; }
/* 세대 구성 — 인원은 굵게 한 줄, 유형은 그 아래로 한 줄씩 */
.adp-ruser-line { display: flex; flex-direction: column; align-items: center; gap: 1px; }
.adp-ruser-line strong { font-weight: 800; color: #111827; font-size: 13px; }
.adp-ruser-line .kind { font-weight: 400; color: #4b5563; font-size: 12px; }
/* 제목 옆 안내 — 글자 대신 ⓘ 로 접어 둔다 (굵게 하지 않는다) */
.adp-note-wrap { position: static; display: inline-flex; align-items: center; margin-left: 4px; vertical-align: -2px; }
.adp-note-btn {
  border: none; background: transparent; padding: 0; cursor: pointer;
  color: #2b6df3; display: inline-flex; align-items: center;
}
/* 라벨 + 사실 꼴 말풍선 — 지표결과(.adp-dm-bubble)와 같은 모양 */
.adp-note-bubble.rows { text-align: left; }
/* flex 로 둬야 한 줄짜리 값이든 여러 줄짜리 값이든 값 칸에 맞춰 선다.
   inline-block 이면 둘째 줄이 이름 칸 밑으로 흘러내린다 */
.adp-note-bubble.rows span { display: flex; align-items: baseline; gap: 6px; }
.adp-note-bubble.rows b {
  flex: 0 0 52px;
  font-weight: 800; color: #9db9ef;
}
.adp-note-bubble {
  /* 화면 기준으로 좌우를 잡는다 — 가장자리 칸에서 글이 잘리던 것을 막는다 */
  position: fixed; left: 10px; right: 10px; width: auto; text-align: center;
  z-index: 60;
  background: rgba(17, 24, 39, 0.92); color: #fff; border-radius: 10px; padding: 7px 10px;
  font-size: 12px; font-weight: 400; line-height: 1.5; letter-spacing: 0; cursor: pointer;
  /* 공식과 뜻을 줄을 나눠 적는다 */
  white-space: pre-line;
}
/* 제목 옆 회색 안내 */
.adp-head-note { font-size: 11.5px; color: #111827; font-weight: 400; margin-left: 6px; }
.adp-region-pills { display: inline-flex; gap: 4px; margin-left: 6px; vertical-align: middle; }
.adp-region-pill {
  border: 1px solid #d5dbe6; background: #fff; color: #4b5563;
  border-radius: 999px; padding: 2px 9px; font-size: 10.5px; font-weight: 700; cursor: pointer;
}
.adp-region-pill.on { border-color: #2b6df3; background: #eaf1ff; color: #2b6df3; }
/* 지역 기준 버튼은 제목·안내문구 아랫줄에 놓는다 */
.adp-region-pills.below { flex: 0 0 100%; margin-left: 0; margin-top: 2px; }
/* 통합 카드 안의 하위 블록 (입지등수사진 / 거래율 / 매물적체 / 매매수요 결론) */
.adp-sub-block { border-top: 1px solid #eef1f6; margin-top: 12px; padding-top: 10px; }
/* 바로 위 제목에 이어지는 블록은 구분선을 빼 한 묶음으로 보이게 한다 */
.adp-sub-block.noline { border-top: none; margin-top: 0; padding-top: 0; }
.adp-sub-head { display: flex; align-items: center; gap: 8px; padding: 0 2px 2px; }
.adp-sub-head h3 {
  margin: 0; flex: 1 1 auto; min-width: 0; font-size: 15px; font-weight: 800; color: #111827;
  display: inline-flex; align-items: center; flex-wrap: wrap; gap: 4px;
}
.adp-sub-head .adp-edit-btn { flex: 0 0 auto; }
.adp-sub-head.first { padding-top: 2px; }
.adp-sub-head h3.red { color: #e0574a; }
/* 카드 제목만 붉게 — 그 안의 표 제목(시세 결론·급매가 결론)은 검은 글씨다 */
.adp-head-red { color: inherit; }   /* 현장조사 제목 — 다른 카드 제목과 같은 색(2026-11-13 사용자, 예전 빨강) */
/* 결론표 비고 줄 — 칸 구분 없이 통으로 */
.adp-conc-table .adp-conc-note { text-align: left; padding: 4px 5px; }
.adp-conc-table .adp-conc-note > span { font-size: 11px; font-weight: 400; color: #9ca3af; }
.adp-conc-table .adp-conc-note > .adp-mkt-input { width: 100%; text-align: left; }
/* 손품결론 카드 — 빈 자리를 줄여 한 화면에 더 담는다 */
.adp-conc-card .adp-sub-block { margin-top: 7px; padding-top: 7px; }
.adp-conc-card .adp-sub-block:first-child { margin-top: 2px; padding-top: 2px; border-top: none; }
.adp-conc-card .adp-sub-head { padding-bottom: 1px; }
.adp-conc-card .adp-sub-head h3 { font-size: 14px; }
.adp-conc-card .adp-conc-table { margin-top: 2px; }
/* 손품결론 — 큰 묶음 제목과 그 아래 설명 한 줄 */
.adp-conc-title { font-size: 16.5px; }
.adp-conc-sub { margin: 0 0 4px; padding: 0 2px; font-size: 12.5px; color: #6b7280; font-weight: 600; }
.adp-conc-row { display: flex; align-items: center; gap: 8px; padding: 8px 0 4px; }
.adp-conc-label { flex: 0 0 auto; font-size: 13px; font-weight: 700; color: #374151; white-space: nowrap; }
.adp-conc-row .adp-fs-input { flex: 1 1 auto; height: 34px; }

/* 시세조사 및 급매가 조사 — 가로 스크롤 되는 표 3개 */
/* 개별성 분석 표 — 상세구분 / 현황 / 가격율 세 칸 */
/* 시세 및 급매가 결론 표 — 머리글 아래 면적 / 평당가 / 가격 세 줄 */
.adp-conc-table th { white-space: pre-line; }
/* 눕힌 결론표(시세 결론) — 출처 여섯이 줄로 내려오고, 값 칸 셋이 머리에 선다.
   가로로 세우면 한 칸이 60px 밖에 안 돼 숫자가 꺾였다. */
.adp-conc-table.conc-vert { table-layout: fixed; }
.adp-conc-table.conc-vert th.adp-conc-corner,
.adp-conc-table.conc-vert th.adp-conc-side {
  /* '실거래가 조건분석 평균'이 꽉 차 보여 한 뼘 늘렸다 */
  width: 38%; text-align: left; white-space: nowrap; padding: 4px 6px;
}
/* 글자는 본래보다 15% 키운다 — 눕힌 표는 칸이 넓어 작게 쓸 까닭이 없다 */
.adp-mkt-table.adp-conc-table.conc-vert th.adp-conc-side {
  font-size: 12px; font-weight: 700; color: #374151; background: #f9fafb;
}
/* 머리글 넷(구분·면적·평당가·가격)은 한 가지 색으로 — '구분'만 흐리면 따로 논다 */
.adp-mkt-table.adp-conc-table.conc-vert thead th,
.adp-mkt-table.adp-conc-table.conc-vert th.adp-conc-corner {
  font-size: 13.5px; font-weight: 700; color: #374151;
}
/* '구분'·'평균', 그리고 급매가 결론의 줄 이름은 칸 한가운데 —
   짧아서 왼쪽에 붙여 두면 넓은 칸 안에서 떠 보인다 */
.adp-conc-table.conc-vert th.adp-conc-corner,
.adp-conc-table.conc-vert th.adp-conc-side.mid { text-align: center; }
/* 두 표의 결론 줄('평균'·'급매가')은 같은 크기로 — 같은 무게의 자리다 */
.adp-mkt-table.adp-conc-table.conc-vert th.adp-conc-side.big { font-size: 13.5px; }
/* 면적은 두 줄(범위)로 설 때가 있어 가운데가 보기 좋다.
   눕히기 전의 '둘째·셋째 줄은 오른쪽' 규칙이 아직 살아 있어 한 겹 더 눌러 둔다 */
.adp-mkt-table.adp-conc-table.conc-vert tbody tr td.num.area { text-align: center; }
/* 급매가 줄은 이름까지 빨갛게 — 표에서 결론을 적는 자리다 */
.adp-mkt-table.adp-conc-table.conc-vert th.adp-conc-side.red { color: #e0574a; font-weight: 800; }
.adp-mkt-table.adp-conc-table.conc-vert tbody td .adp-conc-v { font-size: 13.2px; }
.adp-mkt-table.adp-conc-table.conc-vert tbody td .adp-conc-area { font-size: 11px; }
.adp-conc-table.conc-vert .adp-mkt-input { font-size: 13.2px; }
/* 급매가 칸 — 숫자를 오른쪽에, 일의 자리를 위 조사가격 숫자와 같은 세로줄에(칸 안 여백 3 + 테두리 1 만큼 오른쪽으로 넓힌다, 2026-11-15 사용자) */
.adp-conc-table.conc-vert td.num .adp-mkt-input { box-sizing: border-box; display: block; width: calc(100% + 4px); margin-right: -4px; text-align: right; }
/* 평균에서 뺀 줄은 이름까지 흐리게 — 표 전체가 같은 신호를 쓴다 */
.adp-conc-table.conc-vert th.adp-conc-side.off { opacity: 0.45; }
/* 줄 이름 왼쪽의 체크 — 머리줄과 달리 이름과 한 줄에 선다 */
.adp-conc-table .adp-conc-pick.inline {
  display: inline-block; line-height: 0; margin: 0 4px 0 0; vertical-align: -1px;
}
/* 면적 — 조건분석 평균은 '25.16 / 7.61평 ~ 84.87 / 25.67평' 처럼 범위다.
   물결 뒤에서 줄을 바꿔 두 면적을 위아래로 세운다 (한 줄로 두면 칸을 넘는다) */
.adp-conc-table.conc-vert .adp-conc-area { white-space: pre-line; line-height: 1.35; }
/* 값은 줄마다 끝자리를 맞춘다 — 첫 줄만 가운데로 서던 것을 바로잡는다 */
.adp-conc-table.conc-vert tbody td.num { text-align: right; }

.adp-conc-table th small { display: block; font-size: 9.5px; font-weight: 600; color: #6b7280; }
/* 손으로 적은 값은 파랗게 — 계산해 낸 값(검정)과 한눈에 가른다.
   .hi 가 색을 잡고 있어 선택자를 한 단계 좁혀야 이긴다 */
.adp-conc-table .adp-conc-v.typed,
.adp-conc-table .adp-conc-v.hi.typed { color: #2b6df3; }
/* 평균에서 뺀 칸 — 숫자는 남기되 흐리게 해서 '이건 안 셌다' 가 보이게 한다 */
.adp-conc-table th.off, .adp-conc-table td.off { opacity: 0.45; }
/* 머리줄의 체크 — 이름 왼쪽에 작게 */
.adp-conc-pick { display: block; line-height: 0; margin-bottom: 2px; }
.adp-conc-pick input { width: 13px; height: 13px; margin: 0; accent-color: #2b6df3; }
/* 평균 칸 — 여러 칸을 모아 낸 값이라 금액처럼 파랗게, 굵게 세운다 */
.adp-conc-table td.mean .adp-conc-v { color: #2b6df3; font-weight: 800; }
/* 손품결론(운영자만, 손품조사 ④ 호가분석 아래) — 상자 안 표 제목 15 · 800, 아이콘 없음 */
.son-conc-block .son-conc-h { margin: 12px 0 6px; font-size: 15px; font-weight: 800; color: #111827; }
.son-conc-block .adp-mkt-block-head + .son-conc-h { margin-top: 4px; }
.son-conc-block .son-conc-tip { margin: 6px 0 4px; font-size: 12px; color: #6b7280; }
/* 시세 결론의 마지막 '가격' 줄 — 견주는 표의 결론이라 줄 전체를 굵게 */
.adp-conc-table.bold-price .adp-conc-v.hi { font-weight: 800; }
.adp-conc-table .adp-conc-v { font-size: 10.5px; font-weight: 400; color: #111827; white-space: nowrap; }
.adp-conc-table .adp-conc-v.red { color: #e0574a; }
.adp-conc-table .adp-conc-v small { font-size: 9.5px; font-weight: 600; color: #9ca3af; margin-left: 1px; }
.adp-conc-table .adp-mkt-input { width: 100%; }
.adp-conc-table .adp-conc-v.pre { white-space: pre-line; line-height: 1.3; }
/* 면적 칸 — ㎡ 줄과 평 줄 두 칸 */
.adp-conc-unit { display: flex; align-items: center; justify-content: flex-end; gap: 2px; font-size: 10px; color: #6b7280; }
.adp-conc-unit + .adp-conc-unit { margin-top: 3px; }
.adp-conc-unit .adp-mkt-input { width: auto; flex: 1 1 0; min-width: 0; }
.adp-ind-body { padding: 3px 0 10px; container-type: inline-size; }
.adp-ind-pair { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; }
/* 칸이 넉넉하면(560 이상) 빌라 · 호실 개별성을 나란히 — 웹 넓은 화면 */
@container (min-width: 560px) {
  .adp-ind-pair { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; align-items: start; }
  /* 나란히 서면 칸이 반으로 준다 — 이름 칸을 줄여 가운데(값 · 버튼) 칸에 몰아 준다 */
  .adp-ind-pair .adp-ind-table col:first-child { width: 74px !important; }
  .adp-ind-pair .adp-ind-table col:last-child { width: 62px !important; }
  .adp-ind-pair .adp-ind-toggles .adp-toggle-btn { padding-left: 6px; padding-right: 6px; }
  /* 나란히 서면 두 표 모두 아래 모서리를 펴서 그 밑 적용가 줄에 붙인다 */
  .adp-ind-pair .adp-ind-table { border-bottom: 0; border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
  .adp-ind-pair .adp-ind-table > tbody:last-of-type > tr:last-child > * { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
}
.adp-ind-table { width: 100%; table-layout: fixed; } /* 모서리 8 은 공통 .adp-table(separate) 이 맡는다 — collapse 로 덮지 않는다 */
.adp-ind-table th, .adp-ind-table td {
  /* 줄이 많은 표다 — 글자는 그대로 두고 위아래 여백만 줄인다 (7 → 5px). 칸 선은 위 · 왼쪽만(겹쳐 두꺼워지지 않게) */
  border: 0; border-top: 1px solid #e5e7eb; border-left: 1px solid #e5e7eb; padding: 5px 6px; font-size: 13px; color: #111827;
  text-align: center; vertical-align: middle; word-break: keep-all;
}
.adp-ind-table tr > :first-child { border-left: 0; }
.adp-ind-table > thead > tr:first-child > *,
.adp-ind-table > tfoot > tr:first-child > * { border-top: 0; }
/* 좁아서 위아래로 쌓일 때(앱) — 두 표 사이를 띄운다. 두 표 모두 네 모서리 둥글게(개별성 적용가 줄을 뺀 뒤 2026-11-09) */
.adp-ind-pair { row-gap: 12px; }
/* 그룹 머리줄 (구역내 / 단지내 개별성) */
.adp-ind-head th {
  background: #f3f6fb; font-weight: 700; font-size: 12.5px; color: #6b7280; text-align: center;
}
.adp-ind-group th {
  background: #eef2f7; font-weight: 800; font-size: 12.5px; text-align: left;
  letter-spacing: -0.2px; padding: 5px 8px;
}
.adp-ind-label { background: #fafbfc; font-weight: 700; font-size: 12.5px; line-height: 1.25; }
/* 항목 이름(연식~건물내부 · 층~수리유무)은 회색 — 값이 먼저 눈에 들어오게 */
.adp-ind-pair .adp-ind-label { color: #6b7280; }
/* PDF · 건축물대장에서 자동으로 채우는 항목(년식 · 주차수 · 엘베 · 현관구조 · 층)은 이름 글자를 블루그레이로(살짝 티만) — 앱 · 웹 */
.adp-ind-pair .adp-ind-label.auto { color: #5f7a99; }
/* 앱 편집 상태 — 칸마다 제각각이던 글자(10 · 10.5 · 11 · 11.5 · 12.5)를 12 하나로 */
.adp-ind-table :is(.adp-ind-input, .adp-ind-year, .adp-agency-trigger, .adp-toggle-btn, .adp-ind-years, .adp-sum-pair) { font-size: 12px; }
.adp-ind-ctl .row { display: flex; align-items: center; justify-content: center; gap: 4px; }
/* '현황' 칸 글자는 한 가지 크기로 못 박는다 — 값도 꼬리말도 같은 13px (년식·주차수 기준) */
.adp-ind-ctl .row strong,
.adp-ind-ctl .row .adp-sum-pair,
.adp-ind-ctl .row > span { font-size: 13px; font-weight: 400; } /* 내용 값은 보통 굵기 — 굵게 하니 표가 무거웠다 */
.adp-ind-ctl .row strong.hi { color: #2b6df3; font-weight: 800; } /* 개별성 적용가만 굵게 */
.adp-ind-ctl .note {
  flex: 1 1 0; min-width: 0; text-align: left; font-size: 10.5px; color: #9ca3af; line-height: 1.2;
}
.adp-ind-input {
  flex: 1 1 0; min-width: 0; height: 26px; border: 1px solid #e3e8f0; border-radius: 6px;
  padding: 2px 4px; font-size: 12.5px; color: #111827; background: #fff; text-align: center;
}
.adp-ind-input:focus { outline: none; border-color: #2b6df3; }
.adp-ind-input.sm { flex: 0 0 auto; width: 110px; }
/* 년식·주차수 입력칸은 현황 칸의 절반만 쓰고 왼쪽에 붙인다 */
.adp-ind-ctl .row.left { justify-content: flex-start; }
.adp-ind-year, .adp-ind-input.half { flex: 0 0 50%; width: auto; min-width: 0; text-align: left; }
.adp-ind-year { cursor: pointer; justify-content: flex-start; font-size: 10.5px; }
.adp-ind-year:disabled { background: #fff; color: #111827; border-color: #eceff4; opacity: 1; cursor: default; }
.adp-ind-years { flex: 0 0 auto; font-size: 13px; font-weight: 800; color: #2b6df3; white-space: nowrap; }
/* 개별성 표의 입력칸·선택칸 글자는 모두 가운데로 */
.adp-ind-ctl .adp-ind-input,
.adp-ind-ctl .adp-ind-year,
.adp-ind-ctl .adp-ind-input.half { text-align: center; }
.adp-ind-ctl .adp-ind-year { justify-content: center; }
.adp-ind-ctl .adp-agency-trigger .txt { flex: 1 1 auto; min-width: 0; text-align: center; }
.adp-ind-ctl .adp-agency-trigger .caret { margin-left: 0; }
.adp-ind-rate { font-size: 12.5px; font-weight: 400; color: #4b5563; background: #fafbfc; padding: 4px 3px; }
.adp-ind-multi { flex: 1 1 auto; min-width: 0; }
/* 선택지 셋 이하 — 콤보 대신 알약 버튼으로 고른다 */
.adp-ind-toggles { display: flex; flex: 1 1 auto; flex-wrap: nowrap; gap: 4px; justify-content: center; min-width: 0; }
.adp-ind-toggles .adp-toggle-btn { padding: 4px 8px; font-size: 11px; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.adp-ind-combo-custom { display: flex; gap: 4px; padding: 5px 4px 2px; border-top: 1px solid #eef1f6; margin-top: 3px; }
.adp-ind-combo-custom input {
  flex: 1 1 auto; min-width: 0; border: 1px solid #e3e8f0; border-radius: 6px;
  padding: 4px 5px; font-size: 10.5px; color: #111827; background: #fff;
}
.adp-ind-combo-custom input:focus { outline: none; border-color: #2b6df3; }
.adp-ind-combo-custom button {
  flex: 0 0 auto; border: 1px solid #d5dbe6; background: #fff; color: #4b5563;
  border-radius: 6px; padding: 2px 8px; font-size: 10.5px; font-weight: 700; cursor: pointer;
}
.adp-ind-multi .adp-agency-trigger { height: 26px; }
/* 다중 선택 칸의 화살표를 옆 select와 같은 꺾쇠 모양·크기로 맞춘다 */
.adp-ind-multi .adp-agency-trigger .caret {
  font-size: 0; width: 12px; height: 12px; flex: 0 0 12px;
  background: no-repeat center / 12px 12px
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E");
}
.adp-ind-rate-row { display: flex; align-items: center; justify-content: center; gap: 1px; font-size: 10px; font-weight: 400; }
.adp-ind-input.rate { flex: 1 1 auto; min-width: 0; height: 24px; padding: 2px 2px; font-size: 10px; font-weight: 400; }
.adp-ind-table tfoot th, .adp-ind-table tfoot td { background: #f7f9fc; }
/* 예상 매매가와 글자 크기를 맞춘다 */
.adp-ind-table tfoot .adp-ind-ctl strong.hi { color: #2b6df3; font-size: 13px; }
.adp-ind-ctl .row .sign { flex: 0 0 auto; font-size: 10px; color: #6b7280; font-weight: 700; }

.adp-mkt-body { padding: 2px 0 8px; }
/* 매매수요 — 동단위 수요·공급 */
.adp-dm-body { padding: 2px 0 8px; }
.adp-dm-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 1px 2px 5px; }
/* 블록끼리의 사이도 같은 눈금으로 */
.adp-mkt-block + .adp-mkt-block, .adp-dm-block + .adp-dm-block { margin-top: 8px; }
/* 카드 제목 > 큰 단락(1./3.) > 항목(①②③) 순으로 한 단계씩 작게 */
.adp-dm-title { font-size: 15px; font-weight: 800; color: #111827; }
.adp-dm-title small { font-size: 12px; font-weight: 700; color: #4b5563; }
/* 급매가의 ①②③ 블록처럼 네모로 묶는다 */
.adp-dm-block { border: 1px solid #e5e7eb; border-radius: 8px; background: #fff; padding: 6px 10px 7px; }
/* 기간 표기만 파랗게 — 어느 기간 거래량인지 눈에 들어오게 */
.adp-dm-mon { color: #2b6df3; }
/* 수요공급 — 숫자 뒤 단위(건·%·개월)는 값보다 뒤로 물러나게 회색 */
.adp-dm-block .adp-mkt-cells .cell strong.hi-blue em { color: #6b7280; }
/* 자동으로 채워지는 값이라는 표시 */
.adp-dm-info {
  border: none; background: transparent; padding: 0; cursor: pointer;
  color: #2b6df3; display: inline-flex; align-items: center; vertical-align: -2px;
}
/* 말풍선 — 브라우저 기본 툴팁 대신 직접 그린다 (눌렀을 때만) */
.adp-dm-rowwrap { position: relative; }
.adp-dm-bubble {
  position: absolute; left: 2px; right: 2px; top: calc(100% + 6px); z-index: 40;
  margin: 0; padding: 8px 10px;
  background: rgba(17, 24, 39, 0.92); color: #fff; border-radius: 10px;
  font-size: 12px; font-weight: 400; line-height: 1.5; cursor: pointer;
}
/* 줄이 넘치면 둘째 줄도 값 칸에 맞춰 서야 한다 —
   inline-block 이면 이름 칸 밑으로 흘러내린다 */
.adp-dm-bubble span { display: flex; align-items: baseline; gap: 6px; }
/* 사용자가 직접 해야 하는 일(이동·찾기)은 초록 — '적합'과 같은 색 */
.adp-dm-bubble b.act, .adp-note-bubble.rows b.act { color: #4ade80; }
.adp-dm-bubble b {
  flex: 0 0 32px;
  font-weight: 800; color: #9db9ef;
}
/* '적정' 줄은 한눈에 찾을 수 있게 초록으로 */
.adp-dm-bubble span.good { color: #86efac; }
.adp-dm-bubble span.good b { color: #4ade80; }
.adp-dm-bubble::before {
  content: ''; position: absolute; top: -5px; left: var(--arrow, 12%);
  border-left: 6px solid transparent; border-right: 6px solid transparent;
  border-bottom: 6px solid rgba(17, 24, 39, 0.92);
}
/* 웹 — 표가 넓어 줄 끝까지 늘이면 한 줄이 너무 길다. ⓘ 칸 아래에 작게(최대 380) 띄우고,
   오른쪽 칸(flip)은 오른쪽 끝을 맞춰 화면 밖으로 나가지 않게 한다. 꼬리는 ⓘ 칸 자리(--arrow)를 가리킨다 */
.adp-dm-bubble.is-web { right: auto; width: max-content; max-width: 380px; left: max(2px, calc(var(--arrow, 12%) - 24px)); }
.adp-dm-bubble.is-web::before { left: 18px; }
.adp-dm-bubble.is-web.flip { left: auto; right: max(2px, calc(100% - var(--arrow, 88%) - 24px)); }
.adp-dm-bubble.is-web.flip::before { left: auto; right: 18px; }
/* 사진 카드 제목 옆 장수 표시(.adp-photo-mark) 꼴은 PhotoCountMark 부품 안에 — 웹 정보요약 사진 상자도 같은 칩(2026-12-13) */
/* 조사 대상 동 이름 — 제목 안에서 눈에 띄게 */
.adp-dm-area { color: #2b6df3; }
.adp-prop-line:has(.adp-unit-btn) .adp-prop-sale { font-size: min(12px, 2.95vw); letter-spacing: -0.3px; }   /* 앱 아파트 — 단위 단추가 들어가 좁다, 면적이 잘리지 않게 */
.adp-unit-btn { flex: none; align-self: center; display: inline-flex; align-items: center; gap: 2px; height: 22px; margin-left: 6px; padding: 0 7px; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; color: #111827; font: inherit; font-size: 11.5px; white-space: nowrap; cursor: pointer; }   /* 고정카드 면적 단위 — 웹 .ih-unit 과 같은 꼴 */
.adp-card-wrap { position: relative; display: inline-flex; }
.adp-card-btn { display: inline-flex; align-items: center; gap: 1px; box-sizing: border-box; height: 26px; padding: 0 4px 0 8px; border: 1.5px solid #dde3ee; border-radius: 8px; background: #fff; color: #111827; font: inherit; font-size: 11px; font-weight: 700; line-height: 1.4; white-space: nowrap; cursor: pointer; }   /* 단계 단추와 같은 높이 · 글 크기 */
.adp-topbar:has(.adp-card-wrap) .adp-page-title { font-size: min(16px, 3.9vw); letter-spacing: -0.4px; }   /* 물건카드 단추가 들어가 좁다 — 사건번호가 잘리지 않게 */
.adp-topbar:has(.adp-card-wrap) .adp-top-right { gap: 4px; }
.adp-card-btn[aria-expanded="true"] { border-color: #2b6df3; }
.adp-card-btn .x { margin-left: 2px; font-style: normal; font-weight: 400; color: #9ca3af; }
.adp-card-list { position: fixed; left: 12px; right: 12px; top: 56px; z-index: 80; max-height: 60vh; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; padding: 6px; border: 1px solid #e3e8f0; border-radius: 12px; background: #fff; box-shadow: 0 10px 28px rgba(17, 24, 39, .16); }
.adp-card-opt { display: grid; gap: 4px; width: 100%; padding: 8px 10px; border: 1px solid #e3e8f0; border-radius: 10px; background: #fff; font: inherit; text-align: left; cursor: pointer; }
.adp-card-opt.on { border-color: #2b6df3; background: #eef4ff; }
.adp-card-opt :is(.r1, .r2) { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 12.5px; color: #111827; }
.adp-card-opt .bar { flex: none; width: 1px; height: 11px; background: #e3e8f0; }
.adp-card-opt .case { color: #2b6df3; font-weight: 700; white-space: nowrap; }
.adp-card-opt .court { white-space: nowrap; }
.adp-card-opt .apr { margin-left: auto; color: #6b7280; white-space: nowrap; }
.adp-card-opt .apr b { color: #111827; }
.adp-card-opt em { font-style: normal; color: #6b7280; white-space: nowrap; }
.adp-card-opt .r2 > b { white-space: nowrap; }
.adp-card-opt .addr { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sale-head { display: flex; align-items: center; gap: 4px; margin: 4px 0 10px; font-size: 12px; color: #2b6df3; line-height: 1.45; }
.sale-head svg { flex: none; }
.sale-head-t { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 11px; letter-spacing: -0.3px; }   /* 한 줄로(2026-11-14 사용자) */
.sale-title { flex-wrap: wrap; row-gap: 2px; }   /* 제목 · 지역이 길면 기준 시각이 아래 줄 오른쪽으로 — 제목을 누르지 않는다 */
.sale-title h2 { flex: 0 1 auto; white-space: nowrap; }
/* 앱 — 운영 칩을 빼고 '매각분석 성포동 아파트'와 '웹 기준 …'을 한 줄에, 기준은 오른쪽 끝(2026-11-15 사용자). 좁으면 지역이 줄임표 */
.sale-title.one { flex-wrap: nowrap; }
.sale-title.one h2 { min-width: 0; overflow: hidden; }
.sale-title.one .sale-region { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.sale-title.one .sale-at { flex: 0 0 auto; margin-left: auto; padding-left: 8px; }
.sale-region { margin-left: 6px; font-size: 12px; font-weight: 400; color: #2b6df3; white-space: nowrap; }   /* 운영 칩 오른쪽 — 지역 · 종류 */
.sale-at { margin-left: auto; font-size: 11.5px; font-weight: 400; color: #9ca3af; white-space: nowrap; }   /* 매각분석 제목 줄 오른쪽 끝 */
.sale-bids { display: grid; gap: 6px; padding: 10px; border-radius: 10px; background: #f7f8fb; }
.sale-my { display: flex; justify-content: space-between; align-items: baseline; padding: 8px 10px; border-radius: 8px; background: #fff; border: 1px solid #e8ecf3; font-size: 12.5px; color: #4b5563; }   /* 아래 입찰가 상자와 같은 테두리 · 같은 양끝 */
.sale-my b { font-size: 15px; color: #111827; }
.sale-bid { display: grid; grid-template-columns: 1fr auto; align-items: baseline; gap: 0 8px; padding: 8px 10px; border-radius: 8px; background: #fff; border: 1px solid #e8ecf3; }
.sale-bid .k { font-size: 12px; color: #6b7280; }
.sale-bid .v { font-size: 16px; font-weight: 800; color: #e03e3e; font-variant-numeric: tabular-nums; }
.sale-bid small { grid-column: 1 / -1; font-size: 11px; color: #9ca3af; }
.sale-metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin-top: 10px; }
.sale-metrics .m { display: flex; justify-content: space-between; align-items: baseline; padding: 7px 10px; border: 1px solid #e8ecf3; border-radius: 8px; font-size: 12px; color: #6b7280; }
.sale-metrics .m b { font-size: 13.5px; color: #111827; font-variant-numeric: tabular-nums; }
.sale-metrics .m.key { background: #eef4ff; border-color: #cfdcf8; }
.sale-metrics .m.key b { color: #2b6df3; }
.sale-list-h { display: flex; align-items: center; gap: 6px; margin: 14px 0 8px; padding-top: 14px; border-top: 1px solid #e5e7eb; font-size: 13.5px; }
.sale-list-h small { font-size: 12px; color: #6b7280; }
.pa-tag-like { padding: 2px 6px; border-radius: 5px; background: #eef1f8; color: #2b4fd8; font-size: 11px; font-weight: 800; }
.sale-tbl { border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden; }
.sale-tbl table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
.sale-tbl th { padding: 7px 3px; background: #f3f5f9; color: #374151; font-weight: 700; }
.sale-tbl td { padding: 7px 3px; border-top: 1px solid #eef1f6; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sale-tbl td.l { text-align: left; padding-left: 8px; }
.sale-tbl td.l .a { display: block; overflow: hidden; text-overflow: ellipsis; }
.sale-tbl td.l small { display: block; font-size: 10.5px; color: #9ca3af; }
.sale-tbl td.hi { color: #e03e3e; font-weight: 700; }
.sale-tbl td.lo { color: #2b6df3; }
.sale-tbl td.empty { padding: 16px; color: #9ca3af; white-space: normal; }
.adp-sum-ph { margin: 0 0 6px; padding: 0 0 12px; border-bottom: 1px solid #e3e8f0; }   /* 앱 정보요약 안 사진 — 아래 가름선 */
.adp-son-sum { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin: 0; padding: 12px 4px 4px; }   /* 탭 줄 아래 — 두 탭 같이 */   /* 앱 손품조사 위 세 칸(2026-12-13 시안) */
.adp-son-sum .tile { display: grid; gap: 3px; min-width: 0; padding: 8px 9px; border: 1px solid #e3e8f0; border-radius: 12px; background: #fff; font-family: inherit; text-align: left; cursor: pointer; }
.adp-son-sum .tile .k { font-size: 12px; font-weight: 700; color: #6b7280; }
.adp-son-sum .tile .v { font-size: 16px; font-weight: 800; color: #111827; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.adp-son-sum .tile .s { font-size: 11px; color: #9aa3b2; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.adp-son-sum .tile.blue { border-color: #b9cdfb; background: #eef4ff; } .adp-son-sum .tile.blue .v { color: #2b6df3; }
.adp-son-sum .tile.ok { border-color: #a6e3bd; background: #e8f7ee; } .adp-son-sum .tile.ok .v { color: #16a34a; }
.adp-son-sum .tile.no .v { color: #e03131; }
.adp-son-sum .tile.on { box-shadow: 0 0 0 2px #2b6df3 inset; }
/* 앱 ① 실사용자 — 고르는 칸 없이 글로만, 입지등수는 파랑 굵게 */
.app-ru .ru-l { display: block; font-size: 13px; line-height: 1.45; color: #111827; }
.app-ru .ru-l.sub { font-size: 12px; color: #6b7280; }
.app-ru .ru-rank { display: block; font-size: 15px; font-weight: 800; color: #2b6df3; white-space: nowrap; } .app-ru .ru-rank.busy { color: #9aa3b2; font-size: 13px; font-weight: 700; }
/* 앱 실거래분석 — 시세 · 경매결과 상자(웹 손품조사 시세 결과와 같은 값) */
.son-auc { margin: 12px 0; padding: 12px; border: 1px solid #e3e8f0; border-radius: 12px; background: #fff; }
.spt-h { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; margin: 0 0 8px; }
.spt-h b { font-size: 15px; font-weight: 800; color: #111827; } .spt-h small { font-size: 12px; color: #6b7280; } .spt-h .adp-op-chip { margin-left: 0; align-self: center; }
.app-price :deep(.zone-est) { display: none; }
.app-price :deep(.pa > .zone-est + .zone) { margin-top: 0 !important; padding-top: 0 !important; border-top: 0 !important; }   /* 숨긴 결론 칸 자리 선 · 틈 없게 */
.app-price :deep(.map-title .pa-tag) { flex: none; white-space: nowrap; }   /* '근거' 두 줄로 꺾이지 않게 */   /* 앱 — 엔진 결론 칸 대신 위 '시세' 상자(웹 손품조사와 같은 셈) */
.sa-row { padding: 8px 0; border-top: 1px solid #eef1f5; } .spt-h + .sa-row { border-top: 0; }
.sa-1, .sa-2 { display: flex; align-items: center; gap: 8px; min-width: 0; }
.sa-nm { flex: 1 1 auto; min-width: 0; font-size: 13px; font-weight: 700; color: #111827; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sa-pr { flex: none; font-size: 14px; font-weight: 800; color: #e03131; font-variant-numeric: tabular-nums; }
.sa-2 { margin-top: 3px; font-size: 12px; color: #6b7280; } .sa-l { flex: 1 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sa-r { flex: none; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.sa-win { font-weight: 700; color: #374151; } .sa-mo { color: #374151; }
.sa-st { height: 18px; padding: 0 5px; border-radius: 4px; font-weight: 700; display: inline-flex; align-items: center; } .sa-st.s { background: #fdecec; color: #e03131; } .sa-st.h { background: #fff4d6; color: #b7791f; }
.sa-dk { height: 18px; padding: 0 3px; border-radius: 4px; background: #eef1f5; color: #4b5563; display: inline-flex; align-items: center; } .sa-dk.d { background: #fff4d6; color: #92400e; }
.sa-3 { margin-top: 2px; font-size: 12px; color: #9aa3b2; }
.adp-son-head { margin: 0 0 -8px; padding: 10px 8px 0; border-radius: 8px 8px 0 0; background: #fff; }   /* 탭 줄 — 아래 카드와 한 흰 상자(위 둥근 모서리, 몸통과 사이 틈 8 을 메운다) */
.adp-card.son-under { border-radius: 0 0 8px 8px; }
.adp-son-tabs { display: flex; gap: 4px; margin: 0; border-bottom: 1px solid #d6dbe6; }   /* 앱 손품조사 하위 탭 — 권리분석 결과 탭(.rp-tabs)과 같은 꼴 */
.adp-son-tabs button { flex: 1; display: inline-flex; align-items: center; justify-content: center; padding: 7px 0; border: 0; border-radius: 8px 8px 0 0; background: #e6eaf2; font-family: inherit; font-size: 12.5px; font-weight: 700; color: #6b7280; cursor: pointer; }
.adp-son-tabs button.on { background: #fff; color: #2b6df3; box-shadow: inset 0 1px 0 #d6dbe6, inset 1px 0 0 #d6dbe6, inset -1px 0 0 #d6dbe6; margin-bottom: -1px; }
.adp-op-chip { display: inline-flex; align-items: center; height: 18px; margin-left: 6px; padding: 0 6px; border-radius: 5px; background: #fff1e6; color: #e8590c; font-size: 11px; font-weight: 700; }   /* 운영자만 보이는 카드 — 웹 '운영' 칩과 같은 주황 */
.adp-dm-area-gap { margin-left: 6px; }
.adp-dm-title.adp-dm-title-sm { font-size: 13px; }   /* ③ 제목 — 위 ① · ② 상자 제목(13 · 800)과 같은 크기, 동 이름까지 */
.sup-opinion.dm-app-opinion { margin-top: 10px; padding: 12px 14px; }
.sup-opinion.dm-app-opinion b { font-size: 13px; }   /* 결론 — 위 상자 제목(13)과 같은 크기 */
.sup-opinion.dm-app-opinion b::before { font-size: 11px; }
.sup-opinion.dm-app-opinion > span { font-size: 12.5px; line-height: 1.55; color: #111827; }
.sup-opinion.dm-app-opinion .wait { color: #9ca3af; }
.o-loc .sup-tbl { margin-top: 8px; }
/* ② 제목 — 이름 · 동 이름(파랑) · 물음 순. 물음은 ① '누구한테 팔까?'와 같은 꼴(adp-ru-q, 12.5)(2026-11-13 사용자) */
.o-loc-h .o-loc-t, .o-loc-h .adp-dm-area { flex: none; }
.o-loc-h .o-loc-q { margin-left: 0; }
.o-loc .app-loc :is(th, td) { padding-left: 4px; padding-right: 4px; }   /* 폰 폭 네 칸 */
.adp-dm-q { min-width: 0; font-size: 12.5px; font-weight: 400; color: #6b7280; white-space: nowrap; letter-spacing: -0.4px; }   /* 물음 — 검암동 바로 옆 한 줄(2026-11-12 사용자) */
:is(.o-rank:first-child, .o-loc) + .adp-dm-head:has(.adp-dm-q) { flex-wrap: nowrap; gap: 6px; }
:is(.o-rank:first-child, .o-loc) + .adp-dm-head:has(.adp-dm-q) .adp-dm-title { flex: none; white-space: nowrap; }
/* 제목 옆 주소 — 제목만큼 크면 어느 쪽이 제목인지 흐려진다.
   급매가 ① 블록 제목(13px)에 맞추고 굵기는 뺀다 */
.adp-dm-addr { font-size: 13px; font-weight: 500; color: #2b6df3; }
/* 세대수 조회 바로가기 — 라벨 옆 작은 돋보기 */
/* 누르면 밖으로 나가는 이름 — 밑줄 하나로 알린다.
   돋보기 한 단추가 설명과 이동을 겸하던 것을 갈랐다. 폰에는 '올려놓기'가 없어
   누르면 무조건 이동이라, 설명은 영영 볼 수 없었다. */
.adp-dm-link {
  border: none; background: transparent; padding: 0; cursor: pointer;
  font-family: inherit; font-size: 12px; font-weight: 700; color: #6b7280;
  line-height: 1.2; text-align: center;
}
/* 옆 칸 이름(총 세대수)과 같은 모양 — 밑줄 없이, 누를 수 있다는 것만 마우스를 대면 파랗게 */
.adp-mkt-cells .cell small.adp-dm-link { cursor: pointer; display: inline-flex; align-items: center; gap: 2px; }
/* 누르면 네이버 매물로 간다는 표시 — 밑줄 대신 작은 ↗ */
.adp-dm-link-ico { flex: 0 0 auto; }
.adp-mkt-cells .cell small.adp-dm-link:hover, .adp-mkt-cells .cell small.adp-dm-link:active { color: #2b6df3; }
/* 앱 — 링크는 밑줄로 알아보게(2026-11-09 사용자 요청). 웹은 그대로 */
.adp-mkt-cells .cell small.adp-dm-link.app { text-decoration: underline; text-underline-offset: 2px; }
.adp-dm-block + .adp-dm-block { margin-top: 10px; }
.adp-dm-block.boxed + .adp-dm-block.boxed { margin-top: 10px; }
.adp-dm-head.sec2 { margin-top: 7px; padding-top: 6px; border-top: 1px solid #eef1f6; }
/* 매매수요 — 단락(1. 수요공급 · 2. 입지/개별성)마다 제목과 그 아래 블록들을 큰 상자 하나로 묶는다 (앱·웹).
   블록마다 있던 상자는 없애고, 제목 줄이 위 테두리 · 블록이 옆 테두리 · 마지막 블록이 아래 테두리를 맡는다 */
.adp-dm-body > .adp-dm-head:first-child,
.adp-dm-body > .adp-dm-head.sec2 {
  border: 1px solid #e5e7eb; border-bottom: 0; border-radius: 8px 8px 0 0;
  padding: 10px 10px 4px; background: #fff;
}
.adp-dm-body > .adp-dm-head.sec2 { margin-top: 12px; }
/* 앱 — 맨 위 ① 실사용자 상자는 혼자 온전한 상자, 그 아래 '1. 수요분석' 제목 줄이 새 단락의 위 테두리(2026-11-12) */
.adp-dm-body > .adp-dm-block.boxed.o-rank:first-child, .adp-dm-body > .adp-dm-block.boxed.o-loc { border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px 10px 12px; }
.adp-dm-body > .adp-dm-block.boxed.o-rank + .adp-dm-block.boxed.o-loc { margin-top: 12px; }
.adp-dm-body > :is(.o-rank:first-child, .o-loc) + .adp-dm-head { margin-top: 12px; border: 1px solid #e5e7eb; border-bottom: 0; border-radius: 8px 8px 0 0; padding: 10px 10px 4px 12px; background: #fff; }   /* 왼쪽 12 — 번호(②)가 위 ① 과 같은 x */
.adp-dm-body > .adp-dm-block,
.adp-dm-body > .adp-dm-block.boxed {
  border: 1px solid #e5e7eb; border-top: 0; border-bottom: 0; border-radius: 0;
  margin-top: 0; padding: 8px 10px 4px;
}
.adp-dm-body > .adp-dm-block + .adp-dm-block,
.adp-dm-body > .adp-dm-block.boxed + .adp-dm-block.boxed { margin-top: 0; }
/* 단락의 마지막 블록 — 다음이 새 단락 제목이거나 더 없을 때 */
.adp-dm-body > .adp-dm-block:has(+ .adp-dm-head),
.adp-dm-body > .adp-dm-block:last-child {
  border-bottom: 1px solid #e5e7eb; border-radius: 0 0 8px 8px; padding-bottom: 12px;
}
/* 단락 제목 줄의 버튼은 오른쪽 끝에 붙인다 */
.adp-dm-head .adp-mkt-addrow,
.adp-dm-head .adp-edit-btn { margin-left: auto; }
/* 수요공급 숫자 — 칸 가운데에 두되, 숫자 상자를 같은 폭으로 잡아 끝자리를 맞춘다 */
.adp-dm-block .adp-mkt-cells .cell strong { width: auto; text-align: center; }
/* 숫자 앞에 붙는 기간 표시 — 소진기간의 Y·M 과 같은 꼴, 색만 회색 */
.adp-mkt-cells .cell strong.hi-blue em.adp-dm-pre {
  color: #6b7280; font-size: 11px; margin: 0 3px 0 0;
}
/* 두 값을 한 칸에 담는 거래량 — 한 줄을 지키고, 숫자 최소폭 규칙을 푼다 */
.adp-mkt-cells .cell strong.adp-dm-two { white-space: nowrap; letter-spacing: -0.5px; }
/* 12개월 거래량 | 월평균 거래량 — 가운데 막대로 두 값을 가른다.
   앞선 규칙이 strong 안의 em 을 11px로 줄여 막대가 아래로 처져 보였다.
   숫자와 같은 크기로 돌려 밑줄이 맞게 한다 */
.adp-mkt-cells .cell strong.hi-blue em.adp-dm-bar,
.adp-dm-bar {
  font-style: normal; font-size: inherit; font-weight: 400;
  color: #c3cbd8; margin: 0 7px; line-height: 1;
}
.adp-dm-block .adp-mkt-cells .cell strong .num {
  display: inline-block; min-width: 56px; text-align: right;
}
/* 단위 글자 폭이 '개/세대/건'으로 달라 가운데 정렬하면 숫자 끝이 어긋난다.
   단위도 같은 폭으로 잡아 블록끼리 끝자리가 정확히 맞게 한다 */
.adp-dm-block .adp-mkt-cells .cell strong em {
  display: inline-block; min-width: 26px; text-align: left; margin-left: 2px;
}
/* 단위 폭 맞추기(26px)는 한 값짜리 칸을 위한 것 —
   거래량처럼 두 값을 담는 칸에서는 '연·월·막대'가 그만큼씩 벌어져 칸을 넘친다 */
.adp-dm-block .adp-mkt-cells .cell strong.adp-dm-two em { min-width: 0; }
/* 앞붙임(연·월)과 막대의 여백은 여기서 못 박는다 — 위 규칙에 지워지지 않게 */
.adp-dm-block .adp-mkt-cells .cell strong em.adp-dm-pre { margin: 0 3px 0 0; }
.adp-dm-block .adp-mkt-cells .cell strong em.adp-dm-bar { margin: 0 7px; }
.adp-dm-block .adp-mkt-cells .cell .adp-mkt-input { text-align: right; }
.adp-dm-block .adp-dm-result { width: 100%; justify-content: center; }
.adp-dm-block .adp-dm-result > em { display: inline-block; min-width: 14px; text-align: left; }
.adp-dm-block .adp-dm-judge { flex: 0 0 34px; text-align: right; }
/* 웹 단지 시장분석 — 수요분석(AdminRegionDemandPage .adm-nav-scope · .dm-*)과 같은 값 */
.sup-dm { padding: 14px 16px 12px; margin-top: 10px; }   /* 위 동 수요분석 상자와 띄운다 */
/* 단지 수요분석은 따로 된 상자 — 위 동 수요분석 상자(.adm-supply)와 같은 테두리 · 둥글기, 사이를 띄운다(2026-11-10).
   매매수요 단락 상자(제목 줄 · 옆 테두리로 이어 붙이는 .adp-dm-body > .adp-dm-block 규칙)에 묶이지 않게 */
.adp-dm-body > .adp-dm-block.boxed.sup-dm,
.adp-dm-body > .adp-dm-block.boxed.sup-dm:has(+ .adp-dm-head) {
  margin-top: 10px; border: 1px solid #e3e8f0; border-radius: 10px; padding: 14px 14px 14px; background: #fff;
}
.sup-scope { margin: 0 0 14px; font-size: 15px; font-weight: 800; color: #111827; }   /* 위 "○○동 수요분석"(웹에서 15px)과 같게 */
.sup-scope .area { margin-left: 8px; color: #2b6df3; white-space: nowrap; }   /* 단지 이름 — 알약 없이 파란 글, 제목과 같은 크기(2026-11-11 사용자) */
.sup-tbl td.nm.ell { max-width: 0; }
.sup-tbl td.nm .sup-nm { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }   /* 긴 단지 이름은 …(마우스를 대면 전체 이름) */
.sup-head { margin: 0 0 8px 2px; font-size: 14px; font-weight: 700; color: #111827; }
.sup-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 16px; }
.sup-cell { min-width: 0; border: 1px solid #e3e8f0; border-radius: 8px; background: #fff; transition: background .12s, border-color .12s; }
.sup-cell.lit { background: #fff5f5; border-color: #f6d5d5; }   /* 위 수요분석 .dm-cell.lit 와 같은 색 */
.sup-cell.lit .sup-h { background: #ffecec; border-bottom-color: #f6d5d5; }
.sup-h { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; padding: 8px 6px; border-bottom: 1px solid #e3e8f0; border-radius: 8px 8px 0 0; background: #f3f6fb; font-size: 14px; color: #6b7280; white-space: nowrap; }
.sup-plain { flex: 0 0 100%; margin-top: 2px; font-style: normal; font-size: 12px; color: #9ca3af; text-align: center; }
.sup-b { display: flex; justify-content: center; align-items: center; padding: 14px 6px; }
.sup-b b { font-size: 18px; font-weight: 800; color: #2b6df3; white-space: nowrap; display: inline-flex; align-items: baseline; }   /* 작은 글자(연 · 해당평형 · 건 · 세대)의 아랫면을 숫자 아랫면에 맞춘다 */
.sup-pre { margin-right: 3px; font-style: normal; font-size: 12px; font-weight: 700; color: #6b7280; }   /* YmCount '연 · 월'과 같은 꼴 */
.sup-paren { margin-left: 2px; font-style: normal; font-size: 12px; font-weight: 700; color: #6b7280; }   /* '연 6(해당평형)' — 단위와 같은 꼴 */
.sup-bar { margin: 0 7px; font-style: normal; font-weight: 400; color: #c3c9d4; }
.sup-gd { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 50%; font-size: 13px; font-weight: 800; line-height: 1; }   /* 위 수요분석 등급 동그라미와 같은 꼴 */
.sup-gd.g-A { background: #fde2e2; color: #c22e2e; }
.sup-gd.g-B { background: #cfdeff; color: #1d4ed8; }
.sup-gd.g-C { background: #e5e7eb; color: #111827; }
.sup-fit { margin-left: 3px; font-size: 12px; font-weight: 800; color: #1f7a45; }
.sup-fit.bad { color: #c22e2e; }
/* 단지 종합 의견 — 위 동 수요분석 .dm-opinion 과 같은 꼴 */
.sup-opinion { display: grid; gap: 6px; margin: 4px 0 0; padding: 16px 20px; border: 1px solid #bfd3fb; border-radius: 12px; background: #eef4ff; }   /* 결론 — 위 동 수급분석과 같은 연파랑 상자(2026-11-11 사용자) */
.sup-opinion b { display: flex; align-items: center; gap: 8px; font-size: 17px; font-weight: 800; color: #1e3a8a; }
.sup-opinion b::before { content: '결론'; padding: 2px 8px; border-radius: 4px; background: #2b6df3; color: #fff; font-size: 12px; font-weight: 700; }
.sup-opinion span { font-size: 14px; color: #111827; }   /* 의견 글은 검정(2026-11-10) */
.sup-opinion .wait { color: #9ca3af; }
/* 다크 모드 — 결론 상자가 하얗게 튀지 않게(2026-11-11 사용자) */
:root[data-theme="dark"] .sup-opinion { background: rgba(43, 109, 243, .14); border-color: rgba(96, 140, 255, .45); }
:root[data-theme="dark"] .sup-opinion b { color: #c7d7fe; }
:root[data-theme="dark"] .sup-opinion span { color: #e5e7eb; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .sup-opinion { background: rgba(43, 109, 243, .14); border-color: rgba(96, 140, 255, .45); }
  :root:not([data-theme="light"]) .sup-opinion b { color: #c7d7fe; }
  :root:not([data-theme="light"]) .sup-opinion span { color: #e5e7eb; }
}
/* 면적 · 룸수 · 세대구성 · 입지조건 줄 — 단지 입지비교 머리(예전 ① 실사용자 + 입지등수에서 옮김). 이름(회색) + 회색 상자 값(검정 굵게), 칸 사이 세로 칸막이 */
.cmp-persona { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin: 0 0 12px; padding: 8px 12px; border: 1px solid #dde3ee; border-radius: 8px; background: #fff; font-size: 14px; }
.cmp-persona .grp { display: inline-flex; align-items: center; gap: 8px; }
.cmp-persona .ttl { flex: 0 0 100%; display: inline-flex; align-items: center; gap: 6px; font-size: 15px; font-weight: 800; color: #111827; }   /* 단지 입지비교 · 지역 수요분석 제목과 같은 15 · 800 */   /* 줄 이름 — 면적 위(2026-11-11) */
.cmp-persona .ttl small { margin-left: 2px; font-size: 12.5px; font-weight: 400; color: #6b7280; }
/* 면적 ~ 자동값으로 — 안쪽 상자 하나로 묶는다 */
.cmp-persona .inner { flex: 0 0 100%; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 8px 12px; border: 1px solid #dde3ee; border-radius: 8px; background: #fff; }
/* 웹 · 아파트 손품조사 보이는 순서(마크업 순서는 그대로) */
.adp-dm-body.cmp-order { display: flex; flex-direction: column; }
.adp-dm-body.cmp-order > * { order: 10; }
.adp-dm-body.cmp-order > .o-persona { order: 1; }
.adp-dm-body.cmp-order > :is(.o-persona, .o-est, .o-unit, .o-demand, .o-sup) { scroll-margin-top: 140px; }
.adp-dm-body.cmp-order > .o-est { order: 2; }
.adp-dm-body.cmp-order > .o-unit { order: 3; }
.adp-dm-body.cmp-order > .adp-dm-block.cmp-box.o-unit { margin-top: 10px !important; }   /* 위 단지 입지비교와 띄운다(웹 ':has(.dm-result) 0 !important' 에 덮였다) */
.cmp-gap { height: 18px; }   /* 한 상자 안 — 칸 줄과 지도 사이(2026-11-11) */
.adp-dm-body.cmp-order > .o-indh { order: 4; }
.adp-dm-body.cmp-order > .o-rank { order: 4; }   /* 빌라 — 입지/개별성 제목 바로 아래 입지등수 표 */
.adp-dm-body.cmp-order > .o-ind { order: 5; }
.adp-dm-body.cmp-order > .o-demand { order: 6; margin-top: 10px; }
.adp-dm-body.cmp-order > .o-sup { order: 7; }
.cmp-persona.top { margin: 4px 0 10px; padding: 10px 14px; border-color: #e3e8f0; border-radius: 10px; background: #f7f9fc; }   /* 매매수요 조사 맨 위 — 바깥 상자(옅은 바탕) 안에 이름 줄 + 안쪽 상자 */
.cmp-persona .k { font-size: 14px; font-weight: 700; color: #6b7280; white-space: nowrap; }
.cmp-persona .k small { margin-left: 2px; font-size: 12px; font-weight: 400; }
.cmp-persona .val { display: inline-flex; align-items: center; height: 32px; padding: 0 12px; border-radius: 6px; background: #f3f5f9; font-size: 14px; font-weight: 700; color: #111827; white-space: nowrap; }
.cmp-persona .sep { width: 1px; height: 22px; background: #dde3ee; }
.cmp-persona .val.stack { display: inline-grid; justify-items: center; }
.cmp-noroom.cmp-none { margin: 8px 0 0; }
.cmp-noroom { margin: 0 0 8px; padding: 10px 12px; border: 1px dashed #dde3ee; border-radius: 8px; background: #f7f9fc; font-size: 13px; color: #6b7280; }
.cmp-noroom b { color: #111827; }
.cmp-persona .val.stack > span { grid-area: 1 / 1; visibility: hidden; }
.cmp-persona .val.stack > span.on { visibility: visible; }
.cmp-persona .val.stack > span.ph { font-weight: 400; color: #9ca3af; }   /* 안내 글 — 고르기 전 자리 글은 굵기 없이 흐린 회색(입력칸 안내 글 규칙) */
.cmp-persona .pa-seg { display: inline-flex; gap: 4px; background: #f3f5f9; border-radius: 6px; padding: 3px; height: 32px; box-sizing: border-box; align-items: center; }
.cmp-persona .pa-seg button { border: none; background: transparent; border-radius: 5px; height: 26px; padding: 0 11px; font: inherit; font-size: 14px; font-weight: 400; color: #6b7280; cursor: pointer; white-space: nowrap; }
.cmp-persona .pa-seg button.on { background: #fff; color: #2b6df3; font-weight: 700; box-shadow: inset 0 0 0 1px #2b6df3; }   /* 고른 룸수 — 시세분석 고르기 단추와 같은 파랑(2026-11-11 사용자, 검정에서 되돌림) */
input.cmp-rk.in { padding: 0; font: inherit; font-weight: 700; text-align: center; border-color: #2b6df3; background: #fff; }
input.cmp-rk.in.typed { background: #fff8e6; border-color: #d97706; color: #b45309; }   /* 손으로 고친 등수 */
/* 단지 입지비교 거르기 — 시세분석 조건 줄(.pa-lab · .pa-seg · .kindF) 값 그대로(2026-11-11) */
/* 상자 안에 다 들어가게 — 글 · 눈금 · 막대 · 동그라미를 작게(2026-11-12 사용자). 시세분석 유사도 막대는 그대로 */
.cmp-fixed { margin-left: auto; align-self: center; font-size: 12px; color: #6b7280; }   /* 필터 줄 오른쪽 빈자리 — 위 설명 줄과 같은 꼴(깔때기 + 파란 글, 2026-11-11 사용자) */
/* 고르면 굵어져도 폭이 그대로 — 굵은 글 폭을 보이지 않게 미리 잡아 둔다(data-t), 단추를 눌러도 줄이 흔들리지 않게(2026-11-11) */
/* 시세분석 결론 칸 줄 — SonpumPricePage .zone-h · .pa-tag · .est · .tiles · .tile 값 그대로(2026-11-11) */
.cmp-persona .pa-seg button { display: inline-flex; flex-direction: column; align-items: center; justify-content: center; }
.cmp-persona .pa-seg button::after { content: attr(data-t); height: 0; overflow: hidden; visibility: hidden; font-weight: 700; pointer-events: none; }   /* 실사용자 줄 단추 — 굵은 글 폭 예약(검색 거르기 부품에도 같은 규칙) */
.cmp-est-h { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
.cmp-scope-chip { display: inline-flex; align-items: center; margin-left: 8px; color: #2b6df3; font-size: 12.5px; font-weight: 700; line-height: 1.4; white-space: nowrap; }   /* 지역 — 알약은 빼고 파란 글만(2026-11-11 사용자) */
.cmp-q { margin-left: 8px; font-size: 12.5px;   /* h3 안은 span — 웹의 'h3 > small 은 14' 규칙에 걸려 '누구한테 팔까?'보다 커졌다(2026-11-11) */
   font-weight: 400; color: #6b7280; }   /* '누구한테 팔까?'와 같은 꼴의 물음 */
.cmp-est-h h3 { display: inline-flex; align-items: center; margin: 0; font-size: 15px; font-weight: 800; color: #111827; }
.cmp-est-tag { font-size: 13px; font-weight: 700; color: #2b4fd8; background: #eef2ff; border-radius: 5px; padding: 3px 8px; }
.cmp-desc-hi { color: #2563eb; }   /* 필터 설명 중 기간 · 평형 · 매매/전세 — 파란 글(2026-11-11 사용자) */
.cmp-est-desc { margin-left: auto; padding-right: 14px; font-size: 12px; color: #6b7280; text-align: right; }   /* 오른쪽 — 아래 마지막 칸(거래건수) 오른쪽 선에 맞춘다(2026-11-11) */
.cmp-est { background: #f7f8fb; border-radius: 10px; padding: 14px; }
.cmp-est.bare { background: none; padding: 0; }   /* 빌라 — 칸 줄이 없어 회색 바탕은 빈 띠였다. 바탕 · 여백을 빼고 근거 줄만(2026-11-17 사용자) */
.cmp-est.bare .cmp-basis { margin-top: 0; }
.cmp-est.bare + .cmp-gap { height: 12px; }   /* 근거 줄 위(제목 아래 12) · 아래(지도 위)를 같은 12로 */
.cmp-tiles { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 10px; }   /* 중간값 빼고 여섯 칸(2026-11-12 사용자) */
@media (max-width: 1000px) { .cmp-tiles { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
.cmp-tile { background: #fff; border-radius: 10px; padding: 13px 8px; text-align: center; display: grid; gap: 5px; box-shadow: 0 1px 2px rgba(17, 24, 39, .04); min-width: 0; }
.cmp-tile .k { font-size: 13px; color: #6b7280; }
.cmp-tile .v { font-size: 19px; font-weight: 700; color: #2b3a67; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.cmp-tile .v.sm { font-size: clamp(12.5px, 1.15vw, 15px); }
.cmp-tile .s { margin-top: -3px; font-size: 12px; color: #6b7280; }   /* 면적 아래 연식 — 한 줄에 다 넣으면 잘렸다 */
.cmp-tile.key { background: #5aae6e; box-shadow: 0 0 0 2px #4b9a5e inset; }
.cmp-tile.key .k { color: #eaf6ee; }
.cmp-tile.key .v { color: #fff; font-size: 23px; }
.cmp-tile.key .s { color: #fff; }   /* 초록 칸 아래 면적 — 회색은 안 보여 흰 글(2026-11-11 사용자) */
.cmp-tile .cap { justify-self: center; font-size: 11px; color: #fff; background: rgba(0, 0, 0, .18); border-radius: 999px; padding: 1px 8px; }
/* 단지 입지비교 — 단지 수요분석과 같은 상자 · 표(sup-*), 지도는 시세분석 지도 점(웹 pa-pin) */
.adp-dm-body > .adp-dm-block.boxed.cmp-box { margin-top: 10px; border: 1px solid #e3e8f0; border-radius: 10px; padding: 14px; background: #fff; }
.adp-dm-body > .adp-dm-block:has(+ .cmp-box) { border-bottom: 1px solid #e5e7eb; border-radius: 0 0 8px 8px; padding-bottom: 12px; }   /* 개별성 분석이 단락 끝 — 아래 테두리 */
.cmp-sub { margin-left: 6px; font-size: 12px; font-weight: 400; color: #6b7280; }
.cmp-sub.cmp-sub0 { margin-left: 0; }   /* 단지 입지비교가 입지/개별성 위로 올라가 번호(②)는 뺐다 — 제목은 위 칩 줄 */
.reg-lg { position: absolute; left: 12px; bottom: 48px; z-index: 900; display: flex; flex-direction: column; gap: 3px; padding: 8px 10px; background: rgba(255,255,255,.96); border: 1px solid #e3e8f0; border-radius: 8px; font-size: 12px; color: #374151; font-variant-numeric: tabular-nums; box-shadow: 0 2px 6px rgba(15,23,42,.12); }   /* 동 색 범례 — 손품조사1 과 같은 꼴(2026-12-04) */
.reg-lg b { font-size: 12px; font-weight: 700; color: #111827; margin-bottom: 2px; }
.reg-lg span { display: flex; align-items: center; gap: 6px; }
.reg-lg i { width: 14px; height: 10px; border-radius: 3px; border: 1px solid rgba(15,23,42,.12); }
.cmp-map { position: relative; z-index: 0; isolation: isolate; border: 1px solid #e3e8f0; border-radius: 10px; overflow: hidden; background: #eef2f6; }   /* 지도 안 z-index 를 이 상자에 가둔다(시세분석 .map 과 같게) */
.cmp-map-in { height: 620px; }   /* 시세분석 지도(SonpumPricePage .map-in)와 같은 높이 · 둥글기(2026-11-10) */
.cmp-map-slot { margin: 0 0 6px; }   /* 좌우를 위 실사용자 안쪽 상자 · 칸 줄 · 아래 표와 같은 선에 맞춘다(2026-11-11, 예전엔 -8px 로 시세분석 지도 폭에 맞췄다) */
/* 지도 범례 공통(2026-12-12 사용자) — 아래 끝은 왼쪽 판 아래 끝(바닥 12)과 같은 선, 가로는 판이 가리지 않은 지도 칸 한가운데 */
.cmp-map-legend { position: absolute; left: 50%; transform: translateX(-50%); bottom: 12px; z-index: 500; display: flex; align-items: center; gap: 10px; padding: 6px 10px; border-radius: 8px; background: rgba(0, 0, 0, .62); font-size: 12px; color: #fff; }   /* 시세분석 지도 범례(.pa.mk-v .map .legend)와 같은 꼴 — 검정 가까운 투명 바탕 · 흰 글(2026-12-01 사용자 '시세분석 디자인으로') */
.cmp-map-legend, .cmp-map-legend span { color: #fff !important; }   /* 어두운 화면 공통 글색 규칙보다 세게 */   /* 시세분석 지도 .legend 와 같은 자리 · 꼴 */
.cmp-map-legend span { display: inline-flex; align-items: center; gap: 5px; }
.cmp-map-legend .dot { box-sizing: content-box; width: 7px; height: 7px; border: 1px solid #fff; border-radius: 50%; background: #2b4fd8; }   /* 색 7 + 흰 테두리 바깥 — 시세분석 범례 점과 같다 */
.cmp-map-legend.villa .dot { background: #2b6df3; } .cmp-map-legend.villa .dot.me { background: #e03131; }   /* 빌라 — 지도 점 색(실거래 파랑 · 선정물건 빨강) 그대로 */
.cmp-map-legend .dot.me { background: #f05a28; }
.cmp-map-legend .ring { width: 14px; height: 0; border-top: 2px solid #cbd5e1 !important; }   /* 어두운 바탕 — 읍면동 경계(지도 회색)를 밝은 회색으로 */
.cmp-map-legend .ring.dash { border-top-style: dashed !important; }
.cmp-map-legend .ring.blue { border-top-color: #8fb0ff !important; }   /* 어두운 화면 공통 테두리색 규칙보다 세게 */   /* 반경 원 — 파랑, 읍면동 경계 — 회색 */
.cmp-map.fs .cmp-map-legend { left: 50%; bottom: 12px; font-size: 13px; }   /* 12-12 지도 범례 공통 — 가로 한가운데 · 바닥 12 */   /* 전체화면 — 왼쪽 끝 아래(목록 밑, 2026-11-11 사용자) */   /* 전체화면 — 떠 있는 왼쪽 목록 옆으로 */
.cmp-wait { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; font-size: 13px; color: #6b7280; pointer-events: none; }
.cmp-map :deep(.cmp-bub) { position: relative; cursor: pointer; }
.cmp-map :deep(.cmp-bub .cb) { position: absolute; left: -10px; bottom: 9px; display: grid; min-width: 78px; border: 1.5px solid #2b4fd8; border-radius: 4px; background: #fff; box-shadow: 0 2px 6px rgba(17, 24, 39, .22); text-align: center; white-space: nowrap; overflow: visible; }
.cmp-map :deep(.cmp-bub .cb b) { display: flex; align-items: center; justify-content: center; padding: 3px 8px 2px; font-size: 12px; font-weight: 400; color: #18213a; }
.cmp-map :deep(.cmp-bub .cb b .nm) { max-width: 6em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }   /* 긴 단지 이름은 …(안산파크푸르지오 → 안산파크푸…) */
.cmp-map :deep(.cmp-bub .cb b em) { font-style: normal; font-weight: 700; }   /* 등수만 굵게 */
.cmp-map :deep(.cmp-bub .cb b i) { width: 1px; height: 10px; margin: 0 6px; background: #c3c9d4; }   /* 이름 | 등수 세로 칸막이 */
.cmp-map :deep(.cmp-bub .cb > span) { display: flex; align-items: center; justify-content: center; }
.cmp-map :deep(.cmp-bub .cb > span i) { width: 1px; height: 10px; margin: 0 6px; background: rgba(255, 255, 255, .55); }   /* 전세 | 연식 */   /* 말풍선 글은 모두 굵기 없음(2026-11-10) */
.cmp-map :deep(.cmp-bub .cb > span) { padding: 2px 8px 3px; background: #2b4fd8; color: #fff; font-size: 11.5px; font-weight: 400; }   /* 아래 띠(전세 · 등수) 굵기 없음(2026-11-10) */
.cmp-map :deep(.cmp-bub .cb::after) { content: ''; position: absolute; left: 4px; bottom: -9px; border: 5px solid transparent; border-top: 5px solid #2b4fd8; border-left: 5px solid #2b4fd8; }   /* 말풍선 꼬리 — 왼쪽 아래, 끝이 단지 위치 */
.cmp-map :deep(.cmp-bub.me .cb) { border-color: #f05a28; }
.cmp-map :deep(.cmp-bub.me .cb > span) { background: #f05a28; }
.cmp-map :deep(.cmp-bub.me .cb::after) { border-top-color: #f05a28; border-left-color: #f05a28; }
.cmp-map :deep(.cmp-bub.on .cb) { border-width: 2.5px; box-shadow: 0 0 0 3px rgba(43, 79, 216, .22), 0 3px 10px rgba(17, 24, 39, .3); }
.cmp-map :deep(.cmp-bub.me.on .cb) { box-shadow: 0 0 0 3px rgba(240, 90, 40, .25), 0 3px 10px rgba(17, 24, 39, .3); }
.cmp-map :deep(.cmp-bub.on .cb b) { font-size: 13px; }
.cmp-map :deep(.cmp-near) { position: relative; }
.cmp-map :deep(.cmp-dot .kt-dot) { display: block; width: 10px; height: 10px; box-sizing: border-box; border-radius: 50%; background: var(--c); border: 2px solid #fff; box-shadow: 0 0 0 1px rgba(15, 23, 42, .25); }   /* 직선 끝 원 */
.cmp-map :deep(.cmp-near .kt-near) { position: absolute; left: 0; bottom: 4px; transform: translateX(-50%); font-weight: 400; }   /* 시설 상자 글도 굵기 없음 */
.fs-btn { position: absolute; left: 10px; top: 10px; z-index: 500; display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px; border: 0; border-radius: 8px; background: #fff; box-shadow: 0 2px 8px rgba(17, 24, 39, .18); font: inherit; font-size: 12.5px; font-weight: 400; color: #111827; cursor: pointer; }   /* 굵기 없음 — 다른 화면 전체화면 단추와 같게(2026-11-11) */
.fs-btn:hover { color: #2b6df3; }
/* 전체화면 — 시세분석 전체화면과 같은 꼴: 남색 위 띠(52) · 지도가 아래를 꽉 채우고 · 왼쪽에 흰 상자(모서리 12 · 그림자)가 떠 있다(2026-11-11) */
.cmp-map.fs { position: fixed; inset: 0; z-index: 2000; border: 0; border-radius: 0; display: grid; grid-template-columns: 456px minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); background: #fff; }   /* 위 띠 없음(2026-12-03) */
.cmp-map-box { position: relative; isolation: isolate; }   /* 지도 도구 막대 · 전체화면 단추 · 범례의 기준 — 전체화면에서도 위 남색 띠 아래부터(시세분석처럼) */
.cmp-map.fs .cmp-map-box { grid-column: 1 / -1; grid-row: 1; min-height: 0; }
.cmp-map.fs .cmp-map-in { height: 100%; }
.cmp-map.fs .tmo { left: 468px; top: 12px; z-index: 600; }   /* 숫자 · 연도 상자 — 전체화면에선 떠 있는 왼쪽 목록(456px) 뒤에 깔려 안 보였다. 목록 바로 오른쪽 · 맨 앞(2026-12-03 사용자) */
.cmp-fs-list > * { min-width: 0; }   /* 긴 이름 · 표가 창을 옆으로 밀지 않게 */
.cmp-fs-list { overflow-x: hidden !important; scrollbar-gutter: stable; grid-column: 1; grid-row: 1; position: relative; z-index: 2; align-self: start; max-height: calc(100% - 24px); margin: 12px 0 12px 12px; overflow-y: auto; padding: 10px 10px 14px; display: grid; gap: 6px; align-content: start; background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; box-shadow: 0 6px 20px rgba(17, 24, 39, .14); }
.cmp-fs-lh { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 2px 4px 4px; }
.cmp-fs-lh > b { font-size: 15px; font-weight: 800; color: #111827; }   /* 전체화면 왼쪽 목록 — 글을 한 단계씩 키움(상자 제목 15 · 800, 2026-11-11 사용자) */
.cmp-fs-fold { display: inline-grid; place-items: center; width: 30px; height: 30px; flex: 0 0 auto; border: 1px solid #dde3ee; border-radius: 8px; background: #fff; cursor: pointer; }   /* 라운드 상자 + V 화살표 */
.cmp-fs-fold:hover { background: #f7f9fc; }
.cmp-fs-fold .adp-chev { width: 16px; height: 16px; }
.cmp-fs-lh small { margin-left: 6px; font-size: 13px; font-weight: 400; color: #6b7280; }
.cmp-fs-lh > b { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cmp-fs-n { margin-left: auto; font-size: 13px; color: #6b7280; white-space: nowrap; }   /* 몇 곳 — 제목 오른쪽, 접기 단추 앞 */
/* 단지 줄 — 시세분석 전체화면 유사물건 목록(.fs-it)과 같은 크기 · 굵기 */
.cmp-fs-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid #e5e7eb; border-radius: 9px; background: #f7f9fc; font: inherit; text-align: left; cursor: pointer; }
.cmp-fs-row:hover { border-color: #c7d0e2; }
.cmp-fs-row .nm { display: grid; gap: 2px; min-width: 0; font-size: 15px; font-weight: 700; color: #111827; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cmp-fs-row .nm .nmt { font-weight: 800; color: #111827; overflow: hidden; text-overflow: ellipsis; }   /* 단지 이름 굵게(2026-11-11 사용자) */
.cmp-fs-row .nm small { font-size: 13px; font-weight: 400; color: #6b7280; }
.cmp-fs-row .nm-line { display: flex; align-items: center; gap: 6px; min-width: 0; }   /* 단지 이름 오른쪽에 선정물건 칩(2026-11-11 사용자) */
.cmp-fs-row .nm .cmp-tag { flex: 0 0 auto; }   /* 칩이 줄 폭으로 늘지 않게 */
.cmp-fs-rows { display: grid; gap: 6px; padding: 8px; border: 1px solid #e5e7eb; border-radius: 10px; }   /* 단지 줄 묶음 */
.cmp-fs-rh { display: flex; justify-content: space-between; padding: 0 12px; font-size: 12px; color: #9ca3af; }   /* 묶음 머리 — 작은 회색 */
.cmp-fs-row .pr small { margin-top: 2px; font-size: 13px; font-weight: 400; color: #6b7280; }
.cmp-fs-row { align-items: stretch; }
.cmp-fs-row .pr { align-self: stretch; align-content: space-between; display: grid; justify-items: end; font-size: 15px; font-weight: 800; color: #111827; white-space: nowrap; }
.cmp-fs-row.mine { background: #fff5f5; box-shadow: inset 0 -2px 0 #f3c9c9; }
.cmp-fs-row.on { border-color: #2b4fd8; background: #eef2ff; box-shadow: none; }   /* 시세분석 전체화면 .fs-it.on 과 같게 */
.cmp-fs-places { display: grid; gap: 8px; padding: 10px 12px; border: 1px solid #e5e7eb; border-radius: 9px; background: #fff; font-size: 13px; color: #6b7280; }
.cmp-fs-sec { display: grid; gap: 8px; padding: 10px 12px; border: 1px solid #e5e7eb; border-radius: 9px; background: #f7f9fc; }   /* 입지 · 구역 내 개별성 — 위 단지 줄(.cmp-fs-row)과 같은 바탕 + 테두리(2026-11-11 사용자) */
.cmp-fs-sec > span { display: grid; grid-template-columns: 20px 4.6em minmax(0, 1fr) auto; align-items: center; gap: 6px; }
.cmp-fs-sec > span.z { grid-template-columns: 6.4em minmax(0, 1fr) auto; }   /* 개별성 — 아이콘 없이 이름 · 값 · 점수 */
.cmp-fs-places .sc { font-style: normal; font-size: 13px; color: #111827; }
.cmp-fs-pt { display: flex; align-items: center; gap: 0; margin: 0 0 4px; padding-bottom: 8px; border-bottom: 1px solid #eef1f6; }
.cmp-fs-places .cmp-fs-pt > b { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 15px; font-weight: 800; color: #111827; }
.cmp-fs-pt em { margin-left: auto; padding-left: 8px; font-style: normal; font-size: 12.5px; color: #6b7280; white-space: nowrap; }
.cmp-fs-pt em b { font-size: 15px; font-weight: 800; color: #111827; }
.cmp-fs-ph { display: flex; align-items: baseline; gap: 6px; margin: 0 0 2px; }
.cmp-fs-ph > b { font-size: 14px; font-weight: 800; color: #111827; }
.cmp-fs-ph small { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: #9ca3af; }
.cmp-fs-ph em { margin-left: auto; font-style: normal; font-size: 12.5px; color: #6b7280; white-space: nowrap; }
.cmp-fs-ph em b { font-size: 15px; font-weight: 800; color: #111827; }
.cmp-fs-pick { justify-self: start; height: 24px; padding: 0 9px; border: 1px solid #c7d2fe; border-radius: 6px; background: #fff; font: inherit; font-size: 12.5px; color: #2b6df3; cursor: pointer; }   /* 비어 있는 칸 — 눌러 입지 · 개별성 창에서 고른다(하이픈 대신, 2026-11-11 사용자) */
.cmp-fs-pn { font-size: 12px; color: #9ca3af; }   /* 아이콘 · 조건 · 시설 이름 시작점을 세로로 맞춘다(2026-11-11 사용자) */
.cmp-fs-places b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cmp-fs-places b { font-weight: 400; color: #111827; }
.cmp-fs-places i { font-style: normal; }
.cmp-fs-places .cmp-rk { margin-left: auto; width: 24px; height: 24px; font-style: normal; font-size: 13px; }
.cmp-est-desc .cmp-scope { margin-left: 8px; padding-left: 8px; border-left: 1px solid #d7deea; color: #4b5563; font-weight: 600; }   /* 받아 온 범위(위 조회 값) */
.dm-qbar { margin-left: auto; display: flex; align-items: center; gap: 8px; }   /* 매매수요 조사 머리 오른쪽 — 시세분석 조회 줄과 같은 자리 · 꼴 */
.dm-qseg { display: inline-flex; gap: 4px; height: 32px; box-sizing: border-box; padding: 3px; border-radius: 6px; background: #f3f5f9; }
.dm-qseg button { height: 26px !important; min-height: 0 !important; padding: 0 14px !important; border: 1px solid transparent; border-radius: 5px; background: transparent; font: inherit; font-size: 14px; font-weight: 600; color: #4b5563; cursor: pointer; }
.dm-qseg button.on { background: #fff; color: #2b6df3; border-color: #2b6df3; font-weight: 700; }
.dm-qgo:hover:not(:disabled) { background: #16305f; } .dm-qgo:active:not(:disabled) { transform: translateY(1px); background: #122850; }   /* 마우스 올림 · 누름이 보이게 */
.dm-qgo:disabled { opacity: .6; cursor: default; } .dm-qgo.dirty { background: #2b6df3; } .dm-qgo.dirty:hover:not(:disabled) { background: #1f5ad8; }
.dm-qseg button:hover:not(.on) { background: #e8edf5; color: #1f2a44; }   /* 고른 기간이 조회한 것과 다르면 파랑(눌러야 반영) — 시세분석 조회 단추와 같다 */
.dm-qgo { width: 136px; height: 32px !important; min-height: 0 !important; border: 0; border-radius: 6px; background: #1f3a72; color: #fff; font: inherit; font-size: 14px; font-weight: 700; cursor: pointer; }
.cmp-map-legend .leg-auc { display: inline-block; box-sizing: content-box; width: 7px; height: 7px; border: 1px solid #fff; border-radius: 50%; background: #16a34a; }
/* 묶음 — 비교(주)와 그 범위 낙찰(하위)을 한 캡슐로(시세분석 범례 lg-main · lg-sub 와 같은 값) */
.cmp-map-legend .lg-main { padding: 3px 10px 3px 9px; margin-right: -10px; border-radius: 7px 0 0 7px; background: rgba(0, 0, 0, .45); font-weight: 700; }
.cmp-map-legend .lg-sub { display: inline-flex; align-items: center; gap: 9px; padding: 3px 9px 3px 10px; border-radius: 0 7px 7px 0; background: rgba(255, 255, 255, .11); border: 1px solid rgba(255, 255, 255, .24); border-left-width: 2px; }
.cmp-map-legend .lg-sub, .cmp-map-legend .lg-sub span { color: rgba(255, 255, 255, .85) !important; }
.cmp-map-legend .leg-pin { flex: none; margin-right: 0; vertical-align: -2px; }   /* 빌라 — 선정물건은 지도와 같은 빨간 핀(2026-12-01) */
.cmp-legend { margin: 0 2px 12px; font-size: 12px; color: #9ca3af; }
.cmp-ic { margin-right: 6px; }
.sup-tbl .adm-table td.cmp-place { white-space: normal; word-break: keep-all; }   /* 긴 시설 이름은 잘리지 않고 줄을 바꾼다 */
/* 구분 칩 — 시세분석 표 구분(.kind · .kind.j · .kind.m)과 같은 칩: 매매 남색 · 전세 노랑 · 월세 초록(2026-11-11) */
.cmp-kind { font-size: 12px; border-radius: 4px; padding: 1px 6px; background: #eef2ff; color: #2b3a67; }
.cmp-kind.j { background: #fdf3e1; color: #b7791f; }
.cmp-kind.m { background: #eef7f1; color: #22a55a; }
/* 입지 창 — 비율(노선 · 학원 수)은 시설 이름 밑 작은 줄(점수 칸을 넘지 않게, 2026-11-12 사용자) */
.cmp-base-f { display: block; margin-top: 2px; color: #2b6df3 !important; }
.app-price .cmp-base-f, #appUnitSlot .cmp-base-f { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 11px; letter-spacing: -0.3px; }   /* 앱 — 공식 한 줄(2026-11-15 사용자) */   /* 호실 예상가 기준가 공식 줄 — 파랑(2026-11-12 사용자) */
.cmp-est > .son-demand.sup-tbl, .o-est .son-demand.sup-tbl { overflow-anchor: none; }   /* 리스트 줄이 바뀌어도 브라우저가 스크롤을 옮기지 않게(스크롤 고정점 끔) */
.cmp-place .cmp-ratio { display: block; margin-top: 1px; font-size: 12px; font-weight: 400; color: #6b7280; }
.cmp-tbl th[aria-sort], .cmp-tbl th:has(> .sdir) { cursor: pointer; white-space: nowrap; }
.cmp-tbl .sdir { margin-left: 3px; font-style: normal; font-size: 10px; color: #c3c9d4; }   /* 정렬 삼각형 — 시세분석 표와 같은 꼴 */
.cmp-tbl .sdir.on { color: #2b4fd8; }
.cmp-tiles.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.adp-ind-adj.up { color: #c22e2e; font-weight: 700; }
.adp-ind-adj.down { color: #1d4ed8; font-weight: 700; }
.adp-ind-adj.zero { color: #9ca3af; }
.sup-tbl .adm-table tbody tr.cmp-sum td { background: #f7f9fc; font-weight: 700; }
.o-unit .cmp-two { margin-bottom: 12px; grid-template-columns: minmax(0, 1fr); }
.o-unit .cmp-two.pair { grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: stretch; }   /* 구역 내 · 단지 내 나란히 */
/* 나란한 두 표(빌라 개별성 · 호실 개별성) 아랫단을 맞춘다 — 짧은 쪽 표가 줄 높이를 나눠 늘어 아래 끝이 같다(2026-11-12 사용자) */
.o-unit .cmp-two.pair > .sup-tbl { display: flex; flex-direction: column; }
.o-unit .cmp-two.pair > .sup-tbl > .adm-table-wrap { flex: 1 1 auto; display: flex; }
.o-unit .cmp-two.pair > .sup-tbl > .adm-table-wrap > table { flex: 1 1 auto; height: 100%; }
.o-unit .cmp-two.pair > .cmp-ind-note { grid-column: 1 / -1; }
.o-unit .cmp-two.solo > .cmp-ind-note { grid-column: 1 / -1; }   /* 이 단지 거래가 있으면 단지 내 개별성만 */
.cmp-zone-off { display: flex; gap: 10px; align-items: baseline; margin-bottom: 12px; padding: 10px 14px; border: 1px dashed #cbd5e1; border-radius: 8px; background: #fafbfc; font-size: 12px; color: #6b7280; }   /* 구역 내 개별성 접힘 — 이 단지 거래만 쓸 때 */
/* 시세분석 탭에 옮겨 그린 호실 예상가 — 위 시세분석 흰 상자(.pa)와 같은 테두리 · 둥글기 · 여백 · 제목 꼴(2026-11-11 사용자 '박스 라인 맞추고') */
:is(#sonUnitSlot, #appUnitSlot) .o-unit { margin: 10px 0 0 !important; padding: 18px 22px 24px !important; background: #fff !important; border: 1px solid #e8ecf3 !important; border-radius: 12px !important; box-shadow: none !important; display: grid; gap: 14px; }
:is(#sonUnitSlot, #appUnitSlot) .o-unit > * { margin-top: 0 !important; margin-bottom: 0 !important; }
:is(#sonUnitSlot, #appUnitSlot) .unit-h { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
:is(#sonUnitSlot, #appUnitSlot) .unit-h h3 { margin: 0; font-size: 15px; font-weight: 800; color: #111827; }
:is(#sonUnitSlot, #appUnitSlot) .unit-tag { font-size: 13px; font-weight: 700; color: #2b4fd8; background: #eef2ff; border-radius: 5px; padding: 3px 8px; }   /* 시세분석 '결론 · 입력' 표와 같은 꼴 */
/* 앱 — 폰 폭: 상자 안쪽 여백 줄이고, 개별성 표는 옆으로 밀어 본다(고르는 단추가 잘리지 않게) */
#appUnitSlot .o-unit { padding: 14px 12px 16px !important; }
/* 개별성 표 — 옆으로 밀지 않고 폰 폭에 꽉(2026-11-13 사용자). 칸 폭 이름 54 · 내용 나머지 · 비율 46 · 비교 104px — 비교(나음 · 같음 · 못함)를 지키고 내용 단추는 줄마다 2~3개로 접힌다(2026-11-14 사용자) */
#appUnitSlot .sup-tbl .adm-table { width: 100%; min-width: 0; table-layout: fixed; }
#appUnitSlot .sup-tbl .adm-table col:nth-child(1) { width: 54px !important; }
#appUnitSlot .sup-tbl .adm-table th:first-child { letter-spacing: -0.3px; }
#appUnitSlot .sup-tbl .adm-table col:nth-child(3) { width: 46px !important; }
#appUnitSlot .sup-tbl .adm-table col:nth-child(4) { width: 104px !important; }
#appUnitSlot .sup-tbl .adm-table :is(th, td) { padding: 6px 3px !important; font-size: 11.5px !important; white-space: normal; word-break: keep-all; }
#appUnitSlot .sup-tbl .adm-table td.lft { padding-left: 5px !important; }
#appUnitSlot .cmp-ind-seg { gap: 2px; padding: 2px; }
#appUnitSlot .cmp-ind-seg button { height: 22px; padding: 0 5px; font-size: 11.5px; }
#appUnitSlot td.cmp-ind-ct :is(.cmp-ind-seg, .cmp-type-pick) { max-width: 100%; box-sizing: border-box; }
#appUnitSlot .cmp-type-pick { gap: 4px; }
#appUnitSlot .cmp-ind-seg.cmp-zone-cmp button { height: auto; padding: 3px 0; }
#appUnitSlot .cmp-zone-cmp button small { font-size: 11px; }
#appUnitSlot .cmp-zone-match { font-size: 11.5px; }
#appUnitSlot .cmp-rate-in { display: flex; align-items: center; width: 100%; gap: 1px; font-size: 9.5px; color: #6b7280; }   /* 단위 % · 만은 작게(2026-11-14 사용자) */   /* 비율 입력칸 — 칸 폭 끝까지(단위 % · 만 자리만 남기고) */
#appUnitSlot .cmp-rate-in input { flex: 1 1 0; width: auto; min-width: 0; height: 24px; padding: 0 4px; font-size: 11.5px; }
#appUnitSlot .cmp-ind-in input { width: 34px; height: 24px; padding: 0 3px; font-size: 11.5px; }
#appUnitSlot .cmp-auto { display: none; }
#appUnitSlot .adp-ind-adj small { display: block; font-size: 10px; }
#appUnitSlot .cmp-two { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
.cmp-zone-match { display: block; font-size: 12px; color: #9ca3af; }   /* 보정 0 — 시세분석에서 이미 같은 조건으로 걸렀다 */
.cmp-kapt { display: block; margin-top: 4px; font-size: 12px; color: var(--text-sub, #6b7280); text-align: center; white-space: normal; }   /* 다른 단지 K-apt 주차 · 승강기(2026-11-15) */
.cmp-th-hint { display: block; font-weight: 400; font-size: 12px; color: #2563eb; white-space: normal; }   /* '내용' 아래 줄 — 옆 칸과 겹치지 않게 */   /* 내용 머리 옆 파란 안내(2026-11-11 사용자) */
/* 빌라 개별성 — 나음 +% · 같음 · 못함 −% (2026-11-13). 좁은 칸에서도 넘치지 않게 세 칸 같은 폭, 이름 위 · % 아래 두 줄 */
.cmp-ind-seg.cmp-zone-cmp { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 2px; width: 100%; box-sizing: border-box; }
.cmp-ind-seg.cmp-zone-cmp button { height: auto; min-height: 34px; padding: 3px 2px; display: grid; justify-items: center; align-content: center; gap: 1px; font-size: 12px; line-height: 1.2; }
.cmp-ind-seg.cmp-zone-cmp button::after { display: none; }
.cmp-zone-cmp button .k { font-weight: 700; }
.cmp-zone-cmp button:not(.on) .k { font-weight: 400; }
.cmp-zone-cmp button small { font-size: 12px; font-weight: 400; white-space: nowrap; }
.cmp-tbl-zone :is(th, td) { padding-left: 6px; padding-right: 6px; }
.cmp-tbl-zone .cmp-rate-in { display: flex; width: 100%; gap: 2px; }
.cmp-tbl-zone .cmp-rate-in input { flex: 1 1 0; width: auto; min-width: 0; padding: 0 3px; font-size: 12px; }   /* '20~30'도 다 보이게(2026-11-13) */
.cmp-tbl-zone td.cmp-ind-ct .cmp-ind-seg button { padding: 0 6px; font-size: 12px; }
.cmp-tbl-zone .cmp-zone-match { white-space: normal; text-align: center; }
.cmp-zone-cmp button.up.on { color: #c22e2e; box-shadow: inset 0 0 0 1px #c22e2e; }
.cmp-zone-cmp button.down.on { color: #1d4ed8; box-shadow: inset 0 0 0 1px #1d4ed8; }
.cmp-zone-off.cmp-zone-guide { color: #374151; }
.cmp-guide-reset { flex: none; margin-left: auto; align-self: center; height: 24px; padding: 0 9px; border: 1px solid #d5dbe5; border-radius: 6px; background: #fff; color: #374151; font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap; }   /* 점선 상자 오른쪽 끝 — 그 표 비율 모두 기본값으로 */
.cmp-guide-reset:hover:not(:disabled) { border-color: #2b6df3; color: #2b6df3; }
.cmp-guide-reset:disabled { color: #b3bac6; cursor: default; }
:root[data-theme="dark"] .cmp-guide-reset { background: transparent; border-color: rgba(255, 255, 255, .2); color: #cfd6e2; }
:root[data-theme="dark"] .cmp-guide-reset:disabled { color: #5b6579; }
.cmp-floors { display: block; margin-top: 2px; font-size: 12px; color: #6b7280; }   /* 층 줄 — 비교한 거래 층 */
.cmp-two > .cmp-guide { margin: 0; align-items: flex-start; }   /* 표마다 위 안내 — 두 칸 같은 높이(같은 줄) */
.cmp-two > .cmp-guide b { white-space: nowrap; }
.cmp-two > .g-zone { order: 1; } .cmp-two > .g-unit { order: 2; } .cmp-two > .t-zone { order: 3; } .cmp-two > .t-unit { order: 4; } .cmp-two > .cmp-ind-note { order: 5; }
@media (max-width: 1100px) { .cmp-two > .t-zone { order: 2; } .cmp-two > .g-unit { order: 3; } }
#appUnitSlot .cmp-two > .t-zone { order: 2; } #appUnitSlot .cmp-two > .g-unit { order: 3; }
.cmp-zone-wrap.off { opacity: .45; user-select: none; }   /* 구역 내 · 빌라 개별성 — 다른 단지(건물) 거래가 없으면 보여만 준다 */
.cmp-zone-off.warn { border-color: #f59e0b; background: #fffbeb; color: #92400e; }
.cmp-zone-off b { flex: 0 0 auto; font-size: 14px; font-weight: 800; color: #6b7280; }   /* 기준가 층 거르기 — 같은층 · ±1층 · 전체 */
:root[data-theme="dark"] .cmp-zone-off { background: transparent; border-color: rgba(255, 255, 255, .18); color: #9ca3af; }
:root[data-theme="dark"] .cmp-zone-off.warn { background: rgba(245, 158, 11, .12); border-color: rgba(245, 158, 11, .5); color: #fcd34d; }
:root[data-theme="dark"] .cmp-th-hint { color: #93b4ff; }
@media (max-width: 1100px) { .o-unit .cmp-two.pair { grid-template-columns: minmax(0, 1fr); } }
.cmp-tbl tr.cmp-zone-note td { font-size: 12px; color: #9ca3af; text-align: left; }
/* 개별성 입력을 쓰는 표 안에서 — 자동 칸은 이름 블루그레이 + '자동', 수동 칸은 고르기 단추(시세분석 단추 꼴 · 굵은 폭 미리 잡기, 2026-11-11) */
.cmp-ind-tbl { margin-top: 0; }
.cmp-tbl td.cmp-ind-nm { font-weight: 800; color: #111827; white-space: nowrap; }
.cmp-tbl td.cmp-ind-nm.auto { color: #64748b; }
.cmp-tbl td.cmp-ind-ct { text-align: left; white-space: normal; }
.cmp-ind-ct > b { font-weight: 700; color: #111827; }
.cmp-auto { margin-left: 6px; font-size: 12px; font-weight: 400; color: #94a3b8; }
.cmp-ind-seg { display: inline-flex; flex-wrap: wrap; gap: 4px; background: #f3f5f9; border-radius: 6px; padding: 3px; }
.cmp-ind-seg button { display: inline-grid; align-content: center; border: none; background: transparent; border-radius: 5px; height: 26px; padding: 0 10px; font: inherit; font-size: 13px; font-weight: 400; color: #6b7280; cursor: pointer; white-space: nowrap; }
.cmp-ind-seg button::after { content: attr(data-t); height: 0; overflow: hidden; visibility: hidden; font-weight: 700; pointer-events: none; }
.cmp-ind-seg button.on { background: #fff; color: #2b6df3; font-weight: 700; box-shadow: inset 0 0 0 1px #2b6df3; }
.cmp-type-pick { display: inline-flex; flex-wrap: wrap; gap: 8px; }   /* 모양 하나 · 베이 하나 */
.cmp-ind-in { display: inline-flex; align-items: center; gap: 4px; }
.cmp-ind-in input { width: 84px; margin: 0 2px; height: 28px; box-sizing: border-box; padding: 0 8px; border: 1px solid #d7dde8; border-radius: 6px; font: inherit; font-size: 13px; font-weight: 700; text-align: right; color: #111827; background: #fff; }
.cmp-rate-in { display: inline-flex; align-items: center; gap: 2px; }
.cmp-rate-in input { width: 68px; height: 26px; box-sizing: border-box; padding: 0 6px; border: 1px solid #e3e8f0; border-radius: 6px; font: inherit; font-size: 13px; font-weight: 400; text-align: right; color: #374151; background: #fff; }   /* 기본값 · 고친 값 같은 색 — 기본값도 강의 값이라 구분할 까닭이 없다(2026-11-11 사용자) */
.cmp-rate-in input::placeholder { color: #374151; font-weight: 400; opacity: 1; }
/* 초기화 ↺ — 기본값과 다를 때만 보인다. 자리는 늘 잡아 두어 칸이 흔들리지 않게(2026-11-15) */
.cmp-rate-reset { flex: none; display: inline-grid; place-items: center; width: 18px; height: 18px; margin-left: 1px; padding: 0; border: 0; border-radius: 4px; background: none; color: #9ca3af; cursor: pointer; visibility: hidden; }
.cmp-rate-reset.on { visibility: visible; }
.cmp-rate-reset:hover { color: #2b6df3; background: rgba(43, 109, 243, .08); }
.cmp-ind-note { margin: 8px 2px 0; font-size: 12.5px; color: #6b7280; line-height: 1.6; }
.cmp-hug { display: inline-flex; align-items: center; gap: 6px; margin-left: 10px; vertical-align: middle; }
/* 단계 · 번호(2026-11-11 시안) */
.cmp-steps { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 auto 0 14px; cursor: default; }   /* 카드 제목 바로 옆(접기 화살표는 오른쪽 끝 그대로) */
.cmp-steps button { display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 10px; border: 0; border-radius: 6px; background: #f3f5f9; font: inherit; font-size: 13px; color: #374151; cursor: pointer; }
.cmp-steps button b { color: #2b6df3; font-weight: 800; }
.cmp-steps button:hover { background: #eef2ff; }
.cmp-no { margin-right: 4px; color: #111827; }
.adp-ru-q { margin-left: 6px; font-size: 12.5px; font-weight: 400; color: #6b7280; }   /* 앱 ① 실사용자 옆 물음 — 웹 '누구한테 팔까?'와 같은 꼴 */   /* 상자 제목 번호 — 제목과 같은 검정(2026-11-11 사용자) */
.adp-card-head > h2:has(+ .cmp-steps) { flex-grow: 0; }   /* 제목이 늘어나 단계 단추를 오른쪽 끝으로 밀던 것 — 제목 바로 옆에 */
/* 평가표 점수 — 누르면 팝업 */
.cmp-sc { border: 0; background: none; padding: 2px 6px; border-radius: 5px; font: inherit; font-size: 13px; color: #111827; cursor: pointer; text-decoration: underline dotted #9ca3af; text-underline-offset: 3px; }
.cmp-sc.big { font-weight: 800; }
.cmp-sc-arr { margin-left: 2px; font-style: normal; font-weight: 400; color: #9ca3af; }   /* 누르면 근거가 열린다는 표시(2026-11-14 사용자) */
.cmp-pop-dim { position: fixed; inset: 0; z-index: 2999; background: rgba(17, 24, 39, .35); }   /* 앱 — 바깥을 누르면 닫힌다 */
.cmp-sc:hover, .cmp-sc:focus-visible { background: #eef2ff; color: #2b6df3; outline: none; }
.cmp-flt { flex: 0 0 auto; margin-right: 4px; vertical-align: -1px; color: var(--text, #111827); }   /* 필터로 고른 조건을 적은 설명 앞 — 깔때기(2026-11-11 사용자 규칙) */
.cmp-guide { margin: 10px 2px 0; padding: 9px 12px; border-radius: 8px; background: #f7f8fb; font-size: 12.5px; line-height: 1.6; color: #4b5563; }
.cmp-todo { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 10px; padding: 10px 12px; border-radius: 8px; background: #f7f8fb; font-size: 13px; color: #374151; }
.cmp-todo b { font-weight: 800; color: #111827; }
.cmp-todo button { height: 26px; padding: 0 10px; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; font: inherit; font-size: 13px; color: #2b6df3; cursor: pointer; }
.cmp-back { margin-left: auto; height: 26px; padding: 0 10px; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; font: inherit; font-size: 13px; font-weight: 400; color: #2b6df3; cursor: pointer; }
.cmp-tbl tr.cmp-grp td small { margin-left: 8px; font-weight: 400; color: #9ca3af; }
.cmp-deals .cmp-tbl th small.inl, .cmp-tbl th small.inl { display: inline !important; margin-left: 2px; }   /* 말머리 한 줄 — 보고 있는 단지 표 */
.cmp-tile.off .v { font-size: 12.5px; font-weight: 400; color: #9ca3af; }   /* 동 전체일 때 비워 둔 칸 */
.cmp-tile.key .s.cut { font-size: 12px; font-weight: 400; color: rgba(255, 255, 255, .9); }
/* ② 매도가 예상(개별성 보정 뒤) — 초록(① 매도가 예상) 다음 흐린 노랑으로 구분(2026-11-15 사용자) */
.cmp-tile.key.est2 { background: #fdf6d6; box-shadow: 0 0 0 1.5px #ecd77e inset; }
.cmp-tile.key.est2 .k { color: #7a5d00; }
.cmp-tile.key.est2 .v { color: #3f3200; }
.cmp-tile.key.est2 .s, .cmp-tile.key.est2 .s.cut { color: #6b5a1e; }
:root[data-theme="dark"] .cmp-tile.key.est2 { background: rgba(234, 179, 8, .14); box-shadow: 0 0 0 1.5px rgba(234, 179, 8, .45) inset; }
:root[data-theme="dark"] .cmp-tile.key.est2 .k, :root[data-theme="dark"] .cmp-tile.key.est2 .s, :root[data-theme="dark"] .cmp-tile.key.est2 .s.cut { color: #f5d77a; }
:root[data-theme="dark"] .cmp-tile.key.est2 .v { color: #fde68a; }
.cmp-two.one { grid-template-columns: minmax(0, 1fr); }
.cmp-deals td.two small { display: block; font-size: 12px; color: #6b7280; }   /* 공시가 아래 매매가율 · 전세 아래 갭 — 시세분석 표와 같게 */
.cmp-deals td.two small.neg { color: #dc2626; }
.cmp-acts { display: inline-flex; gap: 4px; }
.cmp-acts .ab { width: 24px; height: 24px; padding: 0; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; font: inherit; font-size: 12px; font-weight: 800; cursor: pointer; }
.cmp-acts .ab.n { color: #03c75a; }
.cmp-acts .ab.p { color: #2b6df3; }
/* 점수 팝업 */
.cmp-pop { position: fixed; z-index: 3000; left: 50%; top: 120px; width: min(560px, calc(100vw - 32px)); display: grid; grid-template-rows: auto auto;   /* 안쪽 스크롤 없이 내용만큼 높이(2026-11-11 사용자) */ background: #fff; border: 1px solid #e3e8f0; border-radius: 12px; box-shadow: 0 12px 32px rgba(17, 24, 39, .18); font-family: inherit; font-size: 13px; color: #111827; }
.cmp-pop-h { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid #e3e8f0; cursor: grab; touch-action: none; user-select: none; }
.cmp-pop-h:active { cursor: grabbing; }
.cmp-pop-k { margin-right: 8px; font-size: 12.5px; font-weight: 400; color: #6b7280; }   /* 창 이름(2026-11-11 사용자) */
.cmp-pop-h .grip { color: #9ca3af; letter-spacing: -2px; }
.cmp-pop-h h4 { flex: 1; min-width: 0; margin: 0; font-size: 14px; font-weight: 800; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cmp-pop-h > button { border: 0; background: none; padding: 0 4px; font-size: 18px; line-height: 1; color: #6b7280; cursor: pointer; }
.cmp-pop-b { padding: 12px; display: grid; gap: 10px; align-content: start; }
.cmp-pop-b > .cmp-ind-seg { justify-self: start; display: grid; grid-template-columns: repeat(2, 1fr); }   /* 탭 세 칸 같은 폭 */
.cmp-pop-b > .cmp-ind-seg button { justify-content: center; text-align: center; }
.cmp-pop .cmp-tbl :is(th, td) { padding: 6px 8px; font-size: 12.5px; }
.cmp-pop .cmp-ind-ct .cmp-auto { display: block; margin: 3px 0 0; }   /* 좁은 창 — '자동 · 직접 넣습니다'는 값 아래 줄로 */
.cmp-pop .cmp-ind-seg { flex-wrap: nowrap; }
.cmp-use { font-size: 12px; color: #9ca3af; }
.cmp-use.on { color: #111827; font-weight: 700; }
.cmp-ref-t { margin-left: 4px; font-size: 11.5px; color: #9ca3af; font-weight: 400; }
.cmp-formula { margin: 0; padding: 8px 10px; border-radius: 8px; background: #f7f8fb; font-size: 12.5px; color: #6b7280; line-height: 1.6; }
.cmp-formula b { font-size: 15px; font-weight: 800; color: #111827; }
@media (max-width: 640px) { .cmp-pop .cmp-tbl :is(th, td) { padding-left: 4px; padding-right: 4px; } .cmp-pop .cmp-tbl th { white-space: normal; word-break: keep-all; line-height: 1.3; } }   /* 폰 — 머리 글이 옆 칸과 겹치지 않게 두 줄로 */
@media (max-width: 640px) { .cmp-pop { left: 0 !important; right: 0; top: auto !important; bottom: 0; width: 100%; max-height: 85vh; overflow-y: auto; border-radius: 12px 12px 0 0; padding-bottom: env(safe-area-inset-bottom); } }
/* 기준가 카드 · 표 묶음 줄 */
.cmp-bases { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 12px; }
.cmp-bases.one { grid-template-columns: minmax(0, 1fr); }
.cmp-bases .cmp-base { cursor: pointer; }   /* 평균 · 중간값 중 고른다(2026-11-12) */
.cmp-bases .cmp-base:not(.on):hover { border-color: #b8c7e8; }
.cmp-bases.one .cmp-base { cursor: default; }
.cmp-base { display: grid; gap: 3px; padding: 10px 12px; border: 1px solid #e3e8f0; border-radius: 8px; background: #fff; font: inherit; text-align: left; color: #111827; cursor: pointer; }
.cmp-base .k { font-size: 12.5px; color: #6b7280; }
.cmp-base .v { font-size: 16px; font-weight: 800; }
.cmp-base small { font-size: 12px; color: #9ca3af; }
.cmp-base.on { border-color: #2b6df3; box-shadow: inset 0 0 0 1px #2b6df3; }
.cmp-base:disabled { cursor: default; background: #fafbfc; }
.cmp-base:disabled .v { color: #9ca3af; }
.cmp-tbl tr.cmp-grp td { background: #f7f9fc; text-align: left; font-size: 12.5px; font-weight: 700; color: #6b7280; }
@media (max-width: 640px) { .cmp-bases { grid-template-columns: 1fr; } }
.cmp-ref { margin-top: 10px; display: grid; gap: 6px; padding: 10px 12px; background: #f7f8fb; border-radius: 8px; }
.cmp-ref p { margin: 0; display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px; font-size: 13px; color: #374151; }
.cmp-ref .lab { min-width: 150px; font-weight: 700; color: #111827; }
.cmp-ref b { font-size: 15px; font-weight: 800; color: #111827; }
.cmp-ref small { font-size: 12px; color: #6b7280; }
.cmp-ind-fold-note { font-size: 12.5px; font-weight: 400; color: #6b7280; }
.adp-dm-sub > .adp-edit-btn + .adp-photo-fold { margin-left: 6px; }
.cmp-nm-line { display: flex; align-items: center; min-width: 0; }
.cmp-nm { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }   /* 긴 단지 이름은 칸을 넘으면 …(마우스를 대면 전체 이름) */
.cmp-tbl td.nm { max-width: 0; text-align: center; }   /* 단지 평가표 단지 이름 가로 가운데(2026-11-11) */
.cmp-tbl td.nm .cmp-nm-line { justify-content: center; }
.cmp-row { cursor: pointer; }
.sup-tbl .adm-table tbody tr.cmp-row:hover td { background: #f7f9fc; }
.sup-tbl .adm-table tbody tr.cmp-row.mine td { background: #fff5f5; box-shadow: inset 0 -2px 0 #f3c9c9; }
.sup-tbl .adm-table tbody tr.cmp-row.on td { background: #eef2ff; box-shadow: none; }
.sup-tbl .adm-table tbody tr.cmp-row.on td:first-child { box-shadow: inset 3px 0 0 #2b6df3; }
.sup-tbl .adm-table tbody tr.cmp-row.mine.on td:first-child { box-shadow: inset 3px 0 0 #2b6df3, inset 0 -2px 0 #f3c9c9; }   /* 선정물건을 고르면 첫 칸도 빨간 아래 줄 — 파란 막대가 덮어 첫 칸만 비었다(2026-11-12 사용자) */   /* 고른 줄 왼쪽 파란 막대 — 매각분석 표와 같게(2026-11-12) */   /* 고른 줄 연파랑 — 시세분석과 같게 */
.cmp-tag { display: inline-block; flex: 0 0 auto; margin-left: 6px; padding: 1px 4px; border-radius: 3px; background: #e03e3e; color: #fff; font-size: 8.5px; font-weight: 400; vertical-align: 2px; }
.cmp-basis { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin: 8px 0 0; padding: 8px 12px; border-radius: 8px; background: #eef2ff; font-size: 13px; color: #4b5563; min-height: 36px; box-sizing: border-box; }   /* 근거 거래 줄(2026-11-12 시안) */
.cmp-basis .k { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 4px; background: #2b6df3; color: #fff; font-size: 12px; font-weight: 500; white-space: nowrap; }   /* 근거 칩(2026-11-12 사용자) */ .cmp-basis .d { font-variant-numeric: tabular-nums; } .cmp-basis .sep { font-style: normal; color: #9ca3af; margin-right: 10px; } .cmp-basis .more, .cmp-basis .hint { color: #6b7280; } .cmp-basis .cmp-basis-nt { margin-left: auto; font-size: 12px; color: #6b7280; }
:root[data-theme="dark"] .cmp-basis { background: rgba(91, 140, 255, .14); color: #b5bfd0; } :root[data-theme="dark"] .cmp-basis .k { background: #3d6fe0; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .cmp-basis { background: rgba(91, 140, 255, .14); color: #b5bfd0; } :root:not([data-theme="light"]) .cmp-basis .k { background: #3d6fe0; } }
.cmp-tag.same { background: #3b6fd8; }   /* 같은 건물 · 다른 평형 거래로 채운 줄 — 선정물건(빨강)과 구분 */   /* 선정물건 — 시세분석 표 첫 줄 .kind.me 와 같은 네모 칩(모서리 3) */
.cmp-rk { display: inline-flex; width: 24px; height: 24px; align-items: center; justify-content: center; border: 1px solid #e3e8f0; border-radius: 6px; font-weight: 700; color: #111827; }
.cmp-rk.r1 { color: #2b6df3; border-color: #b9cdf8; }
.cmp-avg { font-size: 15px; font-weight: 800; color: #e03e3e; }
.cmp-dim { color: #9ca3af; }
.cmp-pick { margin-top: 16px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.cmp-chip { display: inline-flex; align-items: center; color: #2b6df3;   /* 고른 단지 이름 — 알약은 빼고 파란 글만(2026-11-11 사용자) */
  font-size: 14px; font-weight: 800; white-space: nowrap; }
.cmp-two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
.cmp-two .sup-tbl { margin-top: 0; }
.cmp-more { display: block; width: 100%; height: 34px; margin-top: 6px; border: 1px solid #e3e8f0; border-radius: 8px; background: #fff; font: inherit; font-size: 13px; color: #374151; cursor: pointer; }
.cmp-more:hover { background: #f7f9fc; }
.sup-tbl .adm-table td.lft { text-align: left; }
/* 단지 표 — 위 동 수요분석 표(AdminRegionDemandPage .adm-table)를 그대로 옮김 */
.sup-tbl { margin-top: 0; }
.sup-tbl-head { margin-top: 14px; }
.sup-tbl .adm-table-wrap { background: #fff; border: 1px solid #e8ecf3; border-radius: 14px; overflow: hidden; }
.sup-tbl .adm-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.sup-tbl .adm-table th, .sup-tbl .adm-table td {
  border-bottom: 1px solid #eef1f6; border-right: 1px solid #eef1f6;
  padding: 10px 12px; font-size: 12.5px; text-align: center; white-space: nowrap;
}
.sup-tbl .adm-table th:last-child, .sup-tbl .adm-table td:last-child { border-right: none; }
.sup-tbl .adm-table thead th { background: #f7f9fc; color: #374151; font-weight: 700; }
.sup-tbl .adm-table thead tr.grp th { background: #eef2f7; font-size: 12px; font-weight: 800; color: #1f3a72; }
/* 손으로 적는 칸은 파랗게 — 엑셀에서 쓰던 표시 그대로 */
/* 손으로 적는 칸(총 매물수) 머리 — 아래 입력 칸과 같은 흐린 파랑 */
.sup-tbl .adm-table thead th.in, .sup-tbl .adm-table thead tr.grp th.in { background: #f7faff; color: #1b3f8f; }
.sup-tbl .adm-table th small { display: block; font-size: 10px; font-weight: 600; color: #9ca3af; }
.sup-tbl .adm-table thead th.in small { color: #4b6cb7; }
.sup-tbl .adm-table tbody tr:last-child td { border-bottom: none; }
.sup-tbl .adm-table tbody tr:hover td { background: #fafbfe; }
.sup-tbl .adm-table td.gu { font-weight: 700; color: #374151; white-space: nowrap; }
.sup-tbl .adm-table td.nm { font-weight: 800; white-space: nowrap; }
/* 웹 — 동 이름 옆 '네이버 매물 ↗' (그 동만 보기 · 매매 · 종류 필터로 연다) */
.sup-tbl .adm-table td.n { font-variant-numeric: tabular-nums; }
.sup-tbl .adm-table td.n.strong { font-weight: 800; }
.sup-tbl .adm-table td.in { background: #f7faff; padding: 6px 8px; }
/* 웹 — 세대수 칸도 매물수 칸과 같은 연하늘(입력칸 여백은 그대로) */
.sup-tbl .adm-table td.in-tint { background: #f7faff; }
/* 웹 — 회전율 칸은 매물수 칸(연파랑)처럼 연분홍으로 칠해 눈에 띄게 */
.sup-tbl .adm-table thead th.turn { background: #fff5f5; color: #b42318; }
.sup-tbl .adm-table thead th.turn small { color: #d9534f; }
.sup-tbl .adm-table td.turn { background: #fff5f5; }
/* 총 거래량 — 연 | 월 두 값을 가운데 막대로 가른다 (손품+현장과 같은 꼴) */
.sup-tbl .adm-table td.deal { white-space: nowrap; letter-spacing: -0.3px; font-size: 11.5px; }
.sup-tbl .adm-table td em.pre { font-style: normal; font-size: 10.5px; font-weight: 600; color: #6b7280; margin-right: 3px; }
.sup-tbl .adm-table td.deal em.bar { font-style: normal; font-weight: 400; color: #c3cbd8; margin: 0 3px; }
/* 숫자 자리를 못 박는다 — 연은 세 자리, 월은 두 자리.
   앞붙임(연·월)은 제자리에 서고 숫자는 그 안에서 오른쪽에 붙어,
   줄이 달라도 끝자리가 세로로 맞는다. 소수점 아래는 뒤로 흘린다 */
.sup-tbl .adm-table td.deal { padding-left: 6px; padding-right: 6px; font-variant-numeric: tabular-nums; }
.sup-tbl .adm-table td.deal .grp { display: inline-block; }
.sup-tbl .adm-table td.deal .grp i { display: inline-block; font-style: normal; text-align: right; }
.sup-tbl .adm-table td.deal .grp.y i { min-width: 3ch; }
.sup-tbl .adm-table td.deal .grp.m i { min-width: 2ch; }
/* 소수점 아래 자리도 폭을 잡아 둔다 — 없는 줄과 있는 줄의 전체 너비가
   달라지면 가운데 정렬 때문에 끝선이 어긋난다 */
.sup-tbl .adm-table td.deal b { display: inline-block; width: 11px; text-align: left; font-weight: inherit; }
/* 매물 소화기간 — '96개월 / 8년' 한 줄로(해 환산이 아래로 떨어지지 않게) */
.sup-tbl .adm-table td.clear { line-height: 1.25; white-space: nowrap; }
.sup-tbl .adm-table td.clear em { font-style: normal; font-size: 10.5px; font-weight: 600; color: #6b7280; margin-left: 1px; }
.sup-tbl .adm-table td.clear small { font-size: inherit; font-weight: inherit; color: inherit; }
/* 줄끼리 끝자리를 맞춘다 — 값을 같은 폭 상자에 담아 오른쪽으로 붙인다.
   상자째로는 칸 가운데에 서므로 머리글과도 어긋나 보이지 않는다 */
.sup-tbl .adm-table td .v { display: inline-block; text-align: right; }
/* 금액 칸 이름은 'amt' — 'price' 로 쓰면 웹 선정목록 카드의 .price(바탕 · 둥근 상자)가 덮여 상자가 한 겹 더 생긴다 */
.sup-tbl .adm-table td.amt .v { min-width: 84px; }
.sup-tbl .adm-table td.area .v { min-width: 36px; }
.sup-tbl .adm-table td.age .v { min-width: 22px; }
.sup-tbl .adm-table td.rate .v { min-width: 44px; }
.sup-tbl .adm-table td.clear .v { min-width: 26px; }
.sup-tbl .adm-table td.clear small { width: 54px; margin: 0 auto; text-align: right; }
.sup-tbl .adm-cell {
  width: 100%; box-sizing: border-box; height: 30px;
  border: 1px solid #cfdcf6; border-radius: 7px; background: #fff;
  padding: 0 8px; font-family: inherit; font-size: 12.5px; color: #1b3f8f;
  font-weight: 700; text-align: right;
}
.sup-tbl .adm-cell:focus { outline: none; border-color: #2b6df3; }
.sup-tbl .adm-table td.units { text-align: right; color: #111827; font-weight: 600; }
.sup-tbl-sub { display: block; font-size: 12px; font-weight: 400; color: #6b7280; }
.sup-pass { font-size: 12px; font-weight: 700; color: #6b7280; white-space: nowrap; }   /* 합격선 글 — 등급 대신(위 수요분석 .pass 와 같은 꼴) */
.sup-u { margin-left: 2px; font-style: normal; font-size: 12px; font-weight: 700; color: #6b7280; }   /* UnitText 단위와 같은 꼴('세대'는 UnitText 단위 목록에 없다) */
.sup-b b.wait { font-size: 14px; font-weight: 400; color: #9ca3af; }
.sup-in { width: 110px; height: 34px; box-sizing: border-box; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; padding: 0 10px; text-align: right; font-family: inherit; font-size: 18px; font-weight: 800; color: #2b6df3; }
.sup-in:focus { outline: none; border-color: #2b6df3; }
.sup-nv { display: inline-flex; align-items: center; gap: 2px; height: 20px; margin-left: 6px; padding: 0 6px; border: 1px solid #dde3ee; border-radius: 999px; background: #fff; color: #6b7280; font-family: inherit; font-size: 12px; font-weight: 400; vertical-align: middle; cursor: pointer; } /* 링크일 뿐이라 작게 · 회색 · 굵기 없이(웹 글자 하한 12) */   /* 위 수요분석 '네이버매물'(.nv-btn)과 같은 꼴 */
.sup-nv:hover { border-color: #2b6df3; color: #2b6df3; }
.sup-in::placeholder { color: #aebbd6; font-size: 14px; font-weight: 400; }
/* 앱 ④ 단지 수급분석 — 폰 폭: 칸 둘씩 두 줄, 글 · 숫자 작게, 합격선은 숫자 아래 줄(웹 꼴 그대로면 글이 겹쳤다, 2026-11-15 사용자) */
.o-sup.app { padding: 12px; }
/* 제목 — ③ 읍면동 수급분석과 같은 글자(13 · 800) · 번호 뒤 간격(4px) · 왼쪽 선(2026-11-15 사용자) */
.o-sup.app .sup-scope { margin: 0 0 10px -2px; font-size: 13px; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0; }
.o-sup.app .sup-scope .area { margin-left: 6px; }
.o-sup.app .sup-scope .cmp-q { margin-top: 2px; }
/* 거래량 — '단지 총 연 34 | 연 6 | 월 0.5' 숫자만, '건'은 뺀다(2026-11-15 사용자) */
.o-sup.app .sup-scope + .sup-row .sup-cell:first-child .sup-u { display: none; }
.o-sup.app .sup-scope .cmp-q { flex: 1 0 100%; font-size: 12px; font-weight: 400; color: #6b7280; }
.o-sup.app .sup-row { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 10px; }
.o-sup.app .sup-h { padding: 6px 4px; font-size: 12px; white-space: nowrap; }
.o-sup.app .sup-plain { font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.o-sup.app .sup-b { padding: 10px 4px; flex-wrap: wrap; gap: 4px; }
.o-sup.app .sup-b b { font-size: 15px; flex-wrap: wrap; justify-content: center; row-gap: 2px; }
.o-sup.app .sup-b b .sup-bar { margin: 0 4px; }
.o-sup.app .sup-row + .sup-row .sup-b b .sup-bar { display: none; }
.o-sup.app .sup-row + .sup-row .sup-b b .sup-pass { flex: 0 0 100%; text-align: center; font-size: 11px; }
.o-sup.app .sup-pre, .o-sup.app .sup-u { font-size: 11px; }
.o-sup.app .sup-in { width: 80px; height: 30px; font-size: 15px; padding: 0 8px; }
.o-sup.app .sup-in::placeholder { font-size: 12px; }
.o-sup.app .sup-nv { margin-left: 0; }
.o-sup.app .sup-opinion { padding: 12px 14px; }
.o-sup.app .sup-opinion b { font-size: 13px; }
.o-sup.app .sup-opinion b::before { font-size: 11px; }
.o-sup.app .sup-opinion span { font-size: 12.5px; line-height: 1.55; }
.sup-note { margin: -6px 2px 0; font-size: 12px; color: #6b7280; line-height: 1.6; }
.adp-dm-sub { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 3px 2px 2px; font-size: 13px; font-weight: 800; color: #111827; }
.adp-dm-sub .adp-edit-btn { margin-left: auto; }
.adp-dm-result em { font-size: 11px; font-style: normal; font-weight: 700; color: #4b5563; }
.adp-dm-block-head { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; margin-bottom: 5px; padding: 0 2px; }
/* 소제목 줄의 접기 화살표는 오른쪽 끝에 */
.adp-dm-sub > .adp-photo-fold { margin-left: auto; }
/* ① 입지조사와 같은 뎁스 — 크기·굵기를 맞춘다 */
.adp-dm-block-head .t { font-size: 13px; font-weight: 800; color: #111827; }
.adp-dm-block-head small { font-size: 11px; color: #2b6df3; font-weight: 500; }
.adp-dm-pair { display: flex; align-items: center; justify-content: center; gap: 3px; width: 100%; font-size: 11px; font-weight: 700; color: #4b5563; }
.adp-dm-pair .adp-mkt-input { flex: 1 1 0; min-width: 0; }
/* ① 기초수치 세 칸 — 값을 칸 가운데에(웹과 같게). 숫자 · 단위 최소폭(끝자리 맞춤)을 풀고 입력칸 글도 가운데 */
.adp-dm-block .dm-input .cell strong .num,
.adp-dm-block .dm-input .cell strong em { min-width: 0; }
.adp-dm-block .dm-input .cell .adp-mkt-input { text-align: center; }
/* 값 칸이 칸 높이를 다 채워 세로 가운데에 — 입력칸이 있는 총 매물수 칸이 더 높아, 옆 두 칸 숫자가 위로 떠 보였다 */
.adp-dm-block .dm-input .cell.split .cell-body { flex: 1 1 auto; }
/* 총 매물수 입력칸 — 옆 칸 값(총 세대수 등)과 같은 글꼴 · 크기 · 굵기 · 파랑 */
.adp-dm-pair .adp-mkt-input.dm-val { font-family: inherit; font-size: 13px; font-weight: 700; color: #2b6df3; }
/* 입력칸은 칸 폭을 다 쓰지 않고 숫자 몇 자리 들어갈 만큼만, 가운데 */
.adp-dm-block .dm-input .adp-dm-pair:has(.dm-val) { flex: 0 0 auto; justify-content: center; }
.adp-dm-pair .adp-mkt-input.dm-val { flex: 0 0 auto; width: 76px; min-width: 0; }
.adp-dm-std {
  width: 34px; border: 1px solid #e3e8f0; border-radius: 5px; background: #fff;
  padding: 1px 3px; font-size: 10px; font-weight: 700; color: #374151; text-align: center;
}
.adp-dm-std:focus { outline: none; border-color: #2b6df3; }
.adp-dm-result { display: flex; align-items: baseline; justify-content: center; gap: 4px; width: 100%; }
/* 값 글자를 블록 제목(13px)과 같은 크기로 — 18px 는 한 화면에 모이면 복잡하다 */
.adp-mkt-cells .cell strong.hi-blue { color: #2b6df3; font-size: 13px; }
.adp-mkt-cells .cell strong.hi-blue em { font-size: 11px; font-style: normal; font-weight: 700; color: #111827; margin-left: 3px; }
.adp-mkt-cells .cell strong.hi-blue small.sub { font-size: 10.5px; font-weight: 700; color: #6b7280; margin-left: 3px; }
.adp-dm-judge { font-size: 11px; font-weight: 800; color: #e0574a; white-space: nowrap; }
.adp-dm-judge.bad { color: #e0574a; }
.adp-mkt-body > .adp-sub-block:first-child { border-top: none; margin-top: 0; padding-top: 0; }
/* 시세조사 본문 — 표 대신 항목별 카드로 쪼개 가로 스크롤을 없앴다 */
/* 세로 간격 눈금: 블록 안쪽 8px · 줄 사이 7px · 묶음 사이 8px (화면 전체 공통) */
.adp-mkt-block { border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px 10px; background: #fff; }
.adp-mkt-block + .adp-mkt-block { margin-top: 8px; }
.adp-mkt-block-head { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; min-width: 0; flex-wrap: nowrap; }
.adp-mkt-block-head .t { font-size: 13px; font-weight: 800; color: #111827; }
/* '(자동입력)' 은 제목이 아니라 덧말 — 굵기를 빼고 바로 붙여 쓴다 */
.adp-mkt-block-head .t .adp-mkt-auto { font-style: normal; font-weight: 400; color: #6b7280; }
.adp-mkt-block-head small { font-size: 11px; color: #2b6df3; font-weight: 500; }
.adp-mkt-region { display: inline-flex; align-items: center; gap: 4px; flex: 0 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #16a085 !important; font-weight: 700 !important; }
.adp-mkt-block-head .adp-update-time { margin-left: auto; font-size: 10.5px; color: #6b7280; white-space: nowrap; }
/* 경매물건 / 유사물건 — 두 단추. 둘 다 회색, 고른 쪽만 파랗게 */
.adp-mkt-modes { margin-left: auto; flex: 0 0 auto; display: inline-flex; gap: 4px; }
.adp-mkt-mode {
  flex: 0 0 auto;
  border: 1px solid #d1d5db; background: #f3f4f6; color: #6b7280;
  border-radius: 999px; padding: 2px 10px; font-size: 10.5px; font-weight: 700; cursor: pointer; white-space: nowrap;
}
.adp-mkt-mode.on { border-color: #2b6df3; background: #eaf1ff; color: #2b6df3; }
/* 행 묶음 바로 뒤에 올 때는 붙여 둔다 (둘 다 auto 면 사이가 벌어진다) */
.adp-mkt-block-head .adp-mkt-step + .adp-mkt-modes { margin-left: 5px; }
/* 제목의 '경매지번/경매빌라/유사물건' 글자는 고른 단추와 같은 파랑 */
.adp-mkt-block-head .t .mode,
.adp-mkt-block-head .t .mode.sim { color: #2b6df3; }
.adp-mkt-mode:active { opacity: 0.7; }
.adp-mkt-block .adp-mkt-cells + .adp-mkt-cells { margin-top: 6px; }
/* 테두리 없이 쓸 때도 블록 안 제목과 같은 들여쓰기를 준다 */
.adp-mkt-block-head.bare { padding: 0 10px; }
.adp-mkt-block-head.wrapy { flex-wrap: wrap; }
/* 조건식 분석의 지역·건수는 줄 오른쪽 끝에 맞춘다 */
.adp-mkt-block-head.wrapy .adp-mkt-region { margin-left: auto; }
.adp-mkt-block-head.wrapy .adp-mkt-region { overflow: visible; }
.adp-mkt-cells { display: grid; gap: 6px; }
/* 한 블록에 줄이 두 개일 때 위아래 줄 사이를 띄운다 */
.adp-mkt-cells + .adp-mkt-cells { margin-top: 8px; }
.adp-mkt-cells.c1 { grid-template-columns: minmax(0, 1fr); }
.adp-mkt-cells.c2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.adp-mkt-cells.c3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.adp-mkt-cells.c4 { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; }
/* 웹 지표결과 — 오른쪽에 '종합' 칸을 하나 더 */
.adp-mkt-cells.c4 .cell small { letter-spacing: -0.4px; }
/* 이름 칸과 값 칸을 선으로 가른다 — 이름 칸 전체가 설명을 띄우는 영역 */
.adp-mkt-cells .cell.split { padding: 0; gap: 0; overflow: hidden; }
.adp-mkt-cells .cell.split .cell-head {
  width: 100%; box-sizing: border-box;
  display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 3px;
  /* 라벨이 한 줄이든 두 줄이든 네 칸의 머리 높이를 같게 — 줄이 들쭉날쭉하지 않게 */
  min-height: 38px;
  padding: 5px 3px; border-bottom: 1px solid #e3e8f0;
}
/* 수요지표 이름 밑 쉬운 말(얼마나 잘 팔리나 …) — 웹만(앱은 칸이 좁다), 한 줄 아래 작고 흐리게 */
.adp-dm-plain { flex: 0 0 100%; font-style: normal; font-size: 12px; font-weight: 400; color: #9ca3af; line-height: 1.25; text-align: center; word-break: keep-all; }
.adp-mkt-cells .cell.split .cell-body {
  width: 100%; box-sizing: border-box;
  display: flex; align-items: center; justify-content: center;
  padding: 5px 3px;
}
.adp-mkt-cells .cell.split.calc .cell-head { border-bottom-color: #dcdfe5; }
.adp-dm-block .adp-mkt-cells.c4 .cell strong .num { min-width: 0; }
/* 자릿수 고정(min-width 56px)보다 뒤에 와야 이긴다 — 선택자를 한 단계 더 좁힌다 */
.adp-dm-block .adp-mkt-cells .cell strong.adp-dm-two span.num { min-width: 0; }

.adp-dm-block .adp-mkt-cells.c4 .cell strong em { min-width: 0; }
.adp-mkt-cells.c4 .adp-mkt-input { width: 100%; min-width: 0; }
/* 등급 뱃지 */
.adp-dm-grade {
  display: inline-flex; align-items: center; justify-content: center;
  flex: 0 0 auto; line-height: 1;
  width: 22px; height: 22px; border-radius: 50%; padding: 0;
  font-size: 13px; font-weight: 800; color: #6b7280; background: #eef1f6;
}
/* 등급 옆 적합 여부 — 부적합만 빨갛게 */
.adp-dm-fit { margin-left: 3px; font-size: 12px; font-weight: 800; color: #1f7a45; white-space: nowrap; }
.adp-dm-fit.bad { color: #c22e2e; }
/* 종합등급 — ③ 제목줄 오른쪽, 아래 3·4번째 칸과 같은 자리에 선다
   (칸 폭 = (전체-12)/4, 두 칸 + 가운데 간격 = 50% - 2px) */
.adp-dm-arrow { color: #9ca3af; font-size: 15px; line-height: 1; }
/* 표를 지표결과와 같은 모양으로 — 머리줄만 색, 나머지는 흰색에 선만 */
.adp-table.adp-dm-tbl {
  border: 1px solid #e3e8f0; border-radius: 8px; overflow: hidden;
  border-collapse: separate; border-spacing: 0; background: #fff;
}
.adp-table.adp-dm-tbl th {
  background: #f3f6fb; border-bottom: 1px solid #e3e8f0; border-left: 1px solid #e3e8f0;
  font-size: 12px; font-weight: 700; color: #6b7280; padding: 6px 4px; text-align: center;
}
.adp-table.adp-dm-tbl td {
  background: #fff; border-left: 1px solid #e3e8f0; padding: 7px 4px; text-align: center;
}
.adp-table.adp-dm-tbl th:first-child,
.adp-table.adp-dm-tbl td:first-child { border-left: none; }
/* 사진 블록의 펼치기·접기 — 카드 머리의 화살표와 같은 모양 */
.adp-photo-fold { margin-left: auto; border: none; background: transparent; padding: 0 2px; cursor: pointer; display: inline-flex; }
.adp-photo-fold .adp-chev { width: 16px; height: 16px; }
/* 등급 동그라미 — 같은 칸의 'strong { width:auto }' 규칙에 눌려 타원이 되던 것을 못 박는다 */
.adp-dm-block .adp-mkt-cells .cell strong.adp-dm-grade {
  flex: 0 0 auto; width: 22px; height: 22px; border-radius: 50%;
  align-items: center; justify-content: center; text-align: center; line-height: 1;
}
/* 지표결과를 한 장의 표로 — 칸마다 상자를 두지 않고 선만 긋는다.
   첫 줄(이름)만 옅은 색을 깔아 머리줄로 읽히게 한다 */
.adp-mkt-cells.adp-dm-table {
  gap: 0; border: 1px solid #e3e8f0; border-radius: 8px; overflow: hidden; background: #fff;
}
.adp-mkt-cells.adp-dm-table .cell {
  background: transparent; border: none; border-left: 1px solid #e3e8f0; border-radius: 0;
}
.adp-mkt-cells.adp-dm-table .cell:first-child { border-left: none; }
/* 표 마지막 줄을 통으로 쓰는 칸 (저가매물 비고) */
.adp-mkt-cells .cell.adp-mkt-wide { grid-column: 1 / -1; border-left: none; }
.adp-mkt-cells.adp-dm-table .cell.adp-mkt-wide { border-top: 1px solid #e3e8f0; }
.adp-mkt-cells.adp-dm-table .cell.adp-mkt-wide > strong {
  color: #9ca3af; font-weight: 400; font-size: 11.5px; letter-spacing: -0.3px;
}
.adp-mkt-cells.adp-dm-table .cell.adp-mkt-wide > .adp-mkt-input { width: 100%; margin: 5px 6px; }
.adp-mkt-cells.adp-dm-table .cell .cell-head { background: #f3f6fb; }
/* 표의 둘째·셋째 줄은 흰색 — 색은 머리줄에만 */
.adp-mkt-cells.adp-dm-table .cell,
.adp-mkt-cells.adp-dm-table .cell .cell-body,
.adp-mkt-cells.adp-dm-table .cell .cell-grade { background: #fff; }
/* 머리칸이 따로 없는 칸(실거래가 조사 등) — small 을 머리줄로, strong 을 값줄로 */
.adp-mkt-cells.adp-dm-table .cell { padding: 0; gap: 0; }
.adp-mkt-cells.adp-dm-table .cell > small {
  width: 100%; box-sizing: border-box; padding: 6px 4px;
  background: #f3f6fb; border-bottom: 1px solid #e3e8f0;
}
.adp-mkt-cells.adp-dm-table .cell > strong,
.adp-mkt-cells.adp-dm-table .cell > span,
.adp-mkt-cells.adp-dm-table .cell > .adp-mkt-unit { padding: 7px 4px; }
.adp-mkt-cells.adp-dm-table .cell .cell-body { padding: 7px 3px; }
/* 면적은 ㎡ 와 평을 줄 나눠 적는다 */
.adp-mkt-cells .cell strong { white-space: pre-line; }
/* 칸 아래쪽 등급 줄 — 값 밑에 선을 긋고 등급·적합여부를 담는다 */
.adp-mkt-cells .cell.split .cell-grade {
  width: 100%; box-sizing: border-box;
  display: flex; align-items: center; justify-content: center; gap: 5px;
  padding: 7px 3px; border-top: 1px solid #e3e8f0;
}
.adp-dm-total { margin-left: auto; }
.adp-dm-total .lab { font-size: 12px; font-weight: 800; color: #111827; }
/* ③ 제목줄 — 상자를 없애고 제목 옆에 바로 등급·적합여부를 붙인다 */
.adp-dm-total {
  display: flex; align-items: center; gap: 6px;
  background: transparent; border: none; padding: 0;
}
.adp-dm-total .lab {
  display: inline-flex; align-items: center; gap: 3px;
  font-size: 13px; font-weight: 800; color: #111827; flex: 0 0 auto;
}
/* 옛 상자 시절 규격(21×28)이 남아 동그라미를 찌그러뜨렸다 — 칸 안쪽 등급과 같은 정원으로 */
.adp-dm-total .adp-dm-grade { width: 22px; height: 22px; min-width: 0; border-radius: 50%; font-size: 13px; }
.adp-dm-total .adp-dm-fit { font-size: 12px; }
.adp-dm-grade.g-good { background: #fde2e2; color: #c22e2e; }   /* A */
.adp-dm-grade.g-ok2  { background: #cfdeff; color: #1d4ed8; }   /* B */
.adp-dm-grade.g-ok   { background: #e5e7eb; color: #111827; }   /* C */
.adp-dm-grade.g-warn { background: #e5e7eb; color: #111827; }

.adp-ind-suffix { display: inline-flex; align-items: center; gap: 2px; flex: 1 1 auto; min-width: 0; font-size: 11px; font-weight: 700; color: #4b5563; }
.adp-ind-suffix .adp-ind-input { flex: 1 1 auto; min-width: 0; }
/* 정보요약 — 항목명이 길어 라벨 칸을 조금 넓히고 한 줄로 고정한다 */
.adp-sum-rows .adp-base-row { grid-template-columns: 112px minmax(0, 1fr); }
.adp-sum-rows .adp-base-row dt { white-space: nowrap; font-size: 13px; }
/* 정보요약 — 기본정보와 같은 줄 모양을 쓰고 입력칸만 따로 둔다 */
.adp-sum-pair { display: inline-flex; align-items: center; justify-content: flex-end; gap: 3px; }
/* 개별성 표의 여러 칸 입력줄 — inline-flex면 내용 폭만큼 커져 표 밖으로 넘친다.
   칸 폭에 맞춰 줄어들게 하고 뒤에 붙는 단위 글자가 잘리지 않게 한다 */
.adp-ind-ctl .adp-sum-pair {
  display: flex; flex: 1 1 0; width: 100%; min-width: 0;
  justify-content: flex-start; gap: 3px;
  font-size: 11px; font-weight: 700; color: #4b5563; white-space: nowrap;
}
.adp-ind-ctl .adp-sum-pair .adp-ind-input { flex: 1 1 0; min-width: 0; padding: 2px; font-size: 11.5px; }
.adp-ind-ctl .adp-sum-pair.units .adp-ind-input { max-width: 84px; }
.adp-sum-input {
  width: 74px; min-width: 0; height: 26px; border: 1px solid #e3e8f0; border-radius: 6px;
  padding: 0 6px; font-size: 11.5px; color: #111827; background: #fff; text-align: right;
}
.adp-sum-input.dept { max-width: 86px; }
/* 법원 전화번호 — 같은 줄 오른쪽 */
.adp-tel {
  margin-left: 6px; color: #2b6df3; font-weight: 700; text-decoration: none;
  display: inline-flex; align-items: center; gap: 3px; cursor: pointer;
}
.adp-sum-input.tel { max-width: 104px; }
/* 법원명 옆 담당계 */
.adp-sum-dept { margin-left: 5px; color: #4b5563; }
.adp-sum-input.wide { width: 120px; }
/* 정보요약에서 눈여겨볼 값 */
.adp-sum-hi { color: #2b6df3; font-weight: 800; }
.adp-sum-input:focus { outline: none; border-color: #2b6df3; }
/* 면적 단위 전환 — 편집 버튼과 같은 사각 형태·높이 */
.adp-mkt-unit-btn {
  margin-left: auto; box-sizing: border-box; height: 26px;
  display: inline-flex; align-items: center; justify-content: center; gap: 3px;
  border: 1px solid #c7d7f7; background: #fff; color: #2b6df3;
  border-radius: 8px; padding: 0 9px; font-size: 11.5px; font-weight: 800;
  line-height: 1; white-space: nowrap; cursor: pointer;
}
.adp-mkt-unit-btn:active { background: #eaf1ff; }
.adp-mkt-ym { cursor: pointer; text-align: center; justify-content: center; }
.adp-mkt-ym:disabled { background: #fff; color: #111827; border-color: #e3e8f0; opacity: 1; cursor: default; }
.adp-mkt-unit { display: flex; align-items: center; justify-content: center; gap: 2px; width: 100%; font-size: 9.5px; font-weight: 700; color: #4b5563; }
.adp-mkt-unit .adp-mkt-input { flex: 1 1 auto; min-width: 0; }
.adp-mkt-cells .cell {
  display: flex; flex-direction: column; align-items: center; gap: 3px; min-width: 0;
  background: #f7f9fc; border: 1px solid #eef1f6; border-radius: 8px; padding: 6px 4px;
}
.adp-mkt-cells .cell.calc { background: #f3f4f6; }
/* 거래일자 아래 층 입력 — 날짜 버튼과 폭을 맞춘다 */
.adp-mkt-cells .cell .adp-mkt-floor { width: 100%; }
/* 사용승인 / 거래기간 — 두 줄이라 글자를 줄이고 볼드를 뺀다 */
/* 공동주택가 머리글 옆 기준연도 — 칸이 좁아 줄이 넘어가지 않게 붙여 둔다 */
.adp-mkt-cells .cell small:has(.adp-pub-year),
.adp-mkt-cells .cell small.has-year { white-space: nowrap; letter-spacing: -0.4px; }
.adp-mkt-cells .cell small .adp-pub-year { font-style: normal; font-weight: 700; font-size: 0.92em; color: #2b6df3; }
/* 전용면적을 한 칸에 한 줄로 — 글자를 조금 줄이고 줄바꿈을 막는다 */
.adp-mkt-cells .cell strong.adp-mkt-area1 {
  font-size: 11.5px; white-space: nowrap; letter-spacing: -0.3px;
}
/* 저가매물 주소 — 빌라명이 길면 한 줄에 안 들어간다. 두 줄까지 내려 쓴다 */
.adp-mkt-cells .cell strong.adp-mkt-addr2 {
  white-space: normal; word-break: keep-all; overflow-wrap: anywhere;
  line-height: 1.25; text-align: center;
}
/* 매물 소화기간의 '/' — 앞뒤를 한 칸씩 띄운다 */
/* 매물 소화기간 — '91M / 7Y 7M'.
   숫자·단위는 붙이고, 슬래시 앞뒤와 '7Y' 다음에만 한 칸 띄운다 */
.adp-dm-block .adp-mkt-cells .cell strong .num.adp-dm-slash { min-width: 0; margin: 0 5px; font-weight: 400; color: #c3cbd8; } /* 소진기간 '111M / 9Y 3M' 의 빗금은 회색 — 숫자만 파랑 */
/* 소진기간 · 연월의 단위 글자(Y · M · 연 · 월)는 회색 */
.adp-dm-block .adp-mkt-cells .cell strong.hi-blue em { color: #6b7280 !important; }
.adp-dm-block .adp-mkt-cells .cell strong .num.adp-dm-gap { margin-left: 5px; }
.adp-dm-block .adp-mkt-cells .cell strong.adp-dm-clear .num { min-width: 0; }
.adp-dm-block .adp-mkt-cells .cell strong.adp-dm-clear em { min-width: 0; margin-left: 0; }
.adp-mkt-range2 {
  font-size: 12.6px; font-weight: 600; line-height: 1.35; color: #111827; text-align: center;
  white-space: pre-line; letter-spacing: -0.4px;
}
.adp-mkt-range2.oneline { white-space: nowrap; }
.adp-mkt-twoym { display: flex; gap: 3px; width: 100%; }
.adp-mkt-twoym .adp-mkt-ym { flex: 1 1 0; min-width: 0; font-size: 10px; }
.adp-mkt-cells .cell .adp-mkt-twoym + .adp-mkt-input { width: 100%; margin-top: 3px; font-size: 10.5px; }
/* 표로 묶인 줄에서는 계산 칸도 흰색 — 색은 머리줄에만 */
.adp-mkt-cells.adp-dm-table .cell.calc { background: #fff; }
/* 짚은 칸과 그 값을 만든 칸 — 칸을 통째로 묶어 보여 준다.
   색은 연분홍(#fff5f5 · 머리 #ffecec) — 수요분석 회전율 칸과 같은 색.
   calc 칸과 머리글이 각자 바탕을 잡고 있어 선택자를 한 단계씩 좁혀야 이긴다 */
.adp-mkt-cells .cell.lit,
.adp-mkt-cells.adp-dm-table .cell.calc.lit { background: #fff5f5; }
/* 머리줄·값줄이 각자 바탕을 잡고 있어 한 단계씩 좁혀 덮는다 */
.adp-mkt-cells.adp-dm-table .cell.lit > small,
.adp-mkt-cells.adp-dm-table .cell.lit .cell-head { background: #ffecec; }
.adp-mkt-cells.adp-dm-table .cell.lit .cell-body,
.adp-mkt-cells.adp-dm-table .cell.lit .cell-grade { background: #fff5f5; }
/* 줄 수가 다른 칸이 섞여 있으면 값이 위로 붙는다 — 가로·세로 모두 가운데로 */
.adp-mkt-cells.center-y .cell > strong,
.adp-mkt-cells.center-y .cell > span { flex: 1 1 auto; display: flex; align-items: center; justify-content: center; }
.adp-mkt-cells .cell small {
  font-size: 12px; color: #6b7280; font-weight: 700; text-align: center; line-height: 1.2;
  /* 두 줄이 될 때 글자 중간이 아니라 낱말 사이에서 끊기게 */
  word-break: keep-all; overflow-wrap: break-word;
}
.adp-mkt-cells .cell strong {
  font-size: 14px; font-weight: 800; color: #111827;
  /* 크기가 다른 글자(연·월·%·Y·M)가 숫자와 같은 밑줄에 서게 한다 */
  display: inline-flex; align-items: baseline; justify-content: center;
}
.adp-mkt-cells .cell strong.hi { color: #111827; }
/* 전세가율 옆 갭 — 줄이 내려가지 않게 작게 붙인다 */
.adp-mkt-gap-wrap { white-space: nowrap; }
.adp-mkt-gap { font-style: normal; font-size: 0.72em; font-weight: 700; color: #6b7280; letter-spacing: -0.4px; }
/* 손으로 적은 값은 파랗게 — 계산해 낸 값(검정)과 한눈에 가른다 */
.adp-mkt-cells .cell strong.typed { color: #2b6df3; }
.adp-mkt-cells .cell .adp-mkt-input { text-align: center; height: 26px; }
.adp-mkt-rate { display: inline-flex; align-items: center; justify-content: center; gap: 1px; }
.adp-mkt-rate-input {
  width: 34px; border: 1px solid #e3e8f0; border-radius: 5px; background: #fff;
  padding: 1px 3px; font-size: 10px; font-weight: 700; color: #374151; text-align: center;
}
.adp-mkt-rate-input:focus { outline: none; border-color: #2b6df3; }
.adp-mkt-table { width: 100%; border-collapse: collapse; }
/* 결론 표는 칸이 적어 스크롤 없이 화면 폭에 맞춘다 */
.adp-mkt-table.fit { min-width: 0; table-layout: fixed; }
.adp-mkt-table.fit th, .adp-mkt-table.fit td { padding: 6px 3px; font-size: 11px; }
.adp-mkt-table.fit .adp-mkt-input { min-width: 0; padding: 4px 3px; font-size: 11px; }
.adp-mkt-table th, .adp-mkt-table td {
  border: 1px solid #e5e7eb; padding: 6px 5px; font-size: 10.5px;
  color: #111827; text-align: center; vertical-align: middle; word-break: keep-all;
}
.adp-mkt-table thead th { background: #f3f4f6; font-weight: 700; line-height: 1.25; }
/* 앱 손품+현장 — 수요조사부터 4. 부동산 현장 상담까지 표 줄이 빡빡해 복잡해 보였다. 칸 위아래 · 블록 사이를 넓힌다.
   웹은 따로 정한 값(--tbl-py 등)이 있어 :not(.app-detail *) 로 앱에만 */
.adp-mkt-cells.adp-dm-table:not(.app-detail *) .cell > small,
.adp-mkt-cells.adp-dm-table:not(.app-detail *) .cell .cell-head { padding-top: 9px; padding-bottom: 9px; }
.adp-mkt-cells.adp-dm-table:not(.app-detail *) .cell > :is(strong, span, .adp-mkt-unit),
.adp-mkt-cells.adp-dm-table:not(.app-detail *) .cell :is(.cell-body, .cell-grade) { padding-top: 11px; padding-bottom: 11px; }
.adp-table.adp-dm-tbl:not(.app-detail *) th { padding-top: 9px; padding-bottom: 9px; }
.adp-table.adp-dm-tbl:not(.app-detail *) td { padding-top: 11px; padding-bottom: 11px; }
.adp-ruser-table:not(.app-detail *) .adp-ruser-cell { padding-top: 12px; padding-bottom: 12px; }
.adp-mkt-block:not(.app-detail *) + .adp-mkt-block { margin-top: 14px; }
.adp-dm-body:not(.app-detail *) > .adp-dm-head:not(:first-child) { margin-top: 10px; }
.adp-mkt-table th small { display: block; font-size: 9px; color: #6b7280; font-weight: 600; }
.adp-mkt-table th.rh { background: #f3f4f6; font-weight: 700; width: 92px; line-height: 1.25; }
.adp-mkt-table th.red, .adp-mkt-table td.red { color: #e0574a; font-weight: 800; }
.adp-mkt-table strong.red { color: #e0574a; font-weight: 800; }
.adp-mkt-table td.num { text-align: right; }
/* 결론표는 표이므로 값도 머리글처럼 가운데로 */
.adp-mkt-table.adp-conc-table td.num { text-align: center; }
/* 평당가와 가격은 자릿수를 눈으로 맞춰야 한다 — 끝자리를 오른쪽에 건다 */
.adp-mkt-table.adp-conc-table tbody tr:nth-child(2) td.num,
.adp-mkt-table.adp-conc-table tbody tr:nth-child(3) td.num { text-align: right; }
/* 면적은 한 줄로 — 칸이 좁으면 글자를 줄인다 */
/* 칸이 여섯이라 좁다 — 면적은 글자를 줄인다.
   조건분석 평균 칸만 범위라 두 줄이 되므로 '\n' 을 살린다 */
.adp-conc-table .adp-conc-area {
  font-size: 9.5px; letter-spacing: -0.6px;
  white-space: pre-line; line-height: 1.3;
}
/* 머리글의 줄바꿈(\n)을 그대로 살린다 */
.adp-mkt-table.adp-conc-table thead th { white-space: pre-line; font-size: 9.5px; letter-spacing: -0.4px; }
.adp-mkt-table.adp-conc-table td { padding: 6px 3px; }
.adp-mkt-table.adp-conc-table .adp-conc-unit { justify-content: center; }
.adp-mkt-table.adp-conc-table .adp-mkt-input { text-align: center; }
/* 비고만은 왼쪽에서 시작한다 — 위의 '가운데' 규칙에 끌려가 글이 한가운데
   떠 있었다. 숫자 칸과 달리 글을 적는 자리다 */
.adp-mkt-table.adp-conc-table .adp-conc-note,
.adp-mkt-table.adp-conc-table .adp-conc-note > .adp-mkt-input,
.adp-mkt-table.adp-conc-table .adp-conc-note > span { text-align: left; }
.adp-mkt-table.adp-conc-table .adp-conc-note { padding-left: 9px; }

/* 급매가 결론만 글자를 한 단 키운다 (약 30%).
   여기는 칸이 셋뿐이라 자리가 남고, 들여다보며 값을 정하는 표다.
   위의 시세 결론은 칸이 여섯이라 같이 키우면 숫자가 겹친다. */
.adp-conc-table.conc-urgent thead th { font-size: 12.5px; }
.adp-conc-table.conc-urgent th small { font-size: 12.5px; }
.adp-conc-table.conc-urgent .adp-conc-v { font-size: 13.5px; }
.adp-conc-table.conc-urgent .adp-conc-v small { font-size: 12.5px; }
.adp-conc-table.conc-urgent .adp-conc-area { font-size: 12.5px; }
.adp-conc-table.conc-urgent .adp-conc-unit { font-size: 13px; }
.adp-conc-table.conc-urgent .adp-mkt-input { font-size: 13.5px; }
.adp-conc-table.conc-urgent .adp-conc-note > span { font-size: 13.5px; }
.adp-mkt-table td.calc { background: #fafbfc; color: #6b7280; }
.adp-mkt-table td strong.hi { color: #2b6df3; font-weight: 800; }
.adp-mkt-input {
  width: 100%; min-width: 54px; border: 1px solid #e3e8f0; border-radius: 5px;
  padding: 4px 5px; font-size: 12.5px; text-align: right; color: #111827; background: #fff;
}
.adp-mkt-input:focus { outline: none; border-color: #2b6df3; }
.adp-mkt-stack { display: flex; flex-direction: column; gap: 1px; }
.adp-mkt-stack em { font-style: normal; }
/* 행 추가·삭제 — 한 묶음으로 붙여 둔다 */
.adp-mkt-step {
  display: inline-flex; align-items: center; gap: 2px; margin-left: auto;
  border: 1px solid #d5dbe6; border-radius: 999px; background: #fff; padding: 1px 4px 1px 7px;
}
.adp-mkt-step .lab { font-size: 11px; font-weight: 700; color: #6b7280; margin-right: 1px; }
.adp-mkt-step button {
  border: none; background: transparent; cursor: pointer;
  width: 20px; height: 20px; padding: 0; line-height: 1;
  font-size: 14px; font-weight: 800; color: #2b6df3;
}
.adp-mkt-step button:disabled { color: #d1d5db; cursor: default; }

.adp-mkt-addrow.agency-book { margin-left: auto; color: #2b6df3; border-color: #c7d7f8; }
.adp-mkt-addrow.agency-book + .adp-mkt-step { margin-left: 6px; }
.adp-mkt-addrow {
  flex: 0 0 auto; border: 1px solid #d5dbe6; background: #fff; color: #4b5563;
  border-radius: 6px; padding: 3px 9px; font-size: 11px; font-weight: 700; cursor: pointer;
}

.adp-mkt-input.left { text-align: left; }

/* 본건사진 비고 */
.adp-photo-note { padding: 0 0 4px; }
/* 사진 칸과 비고 사이는 한 뼘 띄운다 — 붙여 두면 비고가 사진에 딸린 글처럼 읽힌다.
   사진 자리는 모두 .adp-pg 한 벌을 쓰므로 이 한 줄이 전부에 걸린다 */
.adp-pg + .adp-photo-note { margin-top: 12px; }
.adp-pg { margin-bottom: 2px; }
/* 첨부 입력칸 바로 아래 오는 비고는 위 여백을 줄여 한 덩어리로 보이게 한다 */
.adp-plan-row + .adp-photo-note,
.adp-plan-preview + .adp-photo-note { margin-top: -6px; }
.adp-sub-head + .adp-photo-note { padding-top: 4px; }
/* 거래율·매물적체 칸과 좌우 폭을 맞추고 위 여백을 줄인다 */
.adp-deal-grid + .adp-photo-note { margin-top: -8px; padding: 0 12px 10px; }
.adp-photo-note .adp-fs-input { width: 100%; height: 34px; }
/* 손품+현장의 비고는 모두 빨갛게 — 숫자 사이에서 '내가 적어 둔 말'이 바로 집혀야 한다.
   색만으로 충분해서 굵게는 쓰지 않는다. 안내문구는 그대로 회색이다. */
.adp-photo-note .adp-fs-input { color: var(--text, #111827); font-weight: 400; }
.adp-photo-note .adp-fs-input::placeholder { color: #9ca3af; font-weight: 400; }
.adp-mkt-cells.adp-dm-table .cell.adp-mkt-wide > .adp-mkt-input { color: #e0574a; font-weight: 400; }
.adp-mkt-cells.adp-dm-table .cell.adp-mkt-wide > .adp-mkt-input::placeholder { color: #9ca3af; font-weight: 400; }
.adp-mkt-cells.adp-dm-table .cell.adp-mkt-wide > strong.filled { color: #e0574a; font-weight: 400; }
.adp-conc-table .adp-conc-note > .adp-mkt-input { color: #e0574a; font-weight: 400; }
.adp-conc-table .adp-conc-note > .adp-mkt-input::placeholder { color: #9ca3af; font-weight: 400; }
.adp-conc-table .adp-conc-note > span.filled { color: #e0574a; font-weight: 400; }
/* 현장조사 항목 줄 */
.adp-fs-section { padding-top: 5px; margin-top: 5px; border-top: 1px solid #eef1f6; }
.adp-fs-title { font-size: 14px; font-weight: 800; color: #111827; margin-bottom: 6px; }

/* 항목 제목은 매매수요의 '① 동단위 거래회전율'과 같은 크기·간격 */
.adp-survey-body .adp-fs-title { font-size: 14px; font-weight: 800; color: #111827; margin-bottom: 2px; }
/* 급매가의 ①②③④ 블록처럼 네모로 묶는다 */
/* 현장조사는 단락이 많아 여백이 쌓이면 한 화면에 몇 줄 못 담는다.
   글자는 그대로 두고 테두리 안쪽과 단락 사이만 줄인다 */
.adp-survey-body .adp-fs-section {
  border: 1px solid #e5e7eb; border-radius: 8px; background: #fff;
  padding: 5px 9px 5px; margin-top: 0;
}
/* 1·2번 줄 — 제목 · 설명 · 오른쪽 값(등수/체크)을 한 줄에 */
/* 제목·설명·값이 한 줄에 들어가도록 줄바꿈을 막는다 */
.adp-dm-head.tight { padding: 4px 2px 8px; flex-wrap: nowrap; }
.adp-dm-head.tight .adp-dm-memo { flex: 0 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.adp-fs-rank { margin-left: auto; font-size: 17px; font-weight: 800; color: var(--text, #111827); line-height: 1.2; }
/* 두 줄의 설명 글자가 같은 자리에서 시작하도록 제목 칸 폭을 맞춘다 */
.adp-dm-head.tight .adp-dm-title { flex: 0 0 auto; white-space: nowrap; }
.adp-dm-memo { font-size: 11.5px; font-weight: 600; color: #9ca3af; }
.adp-dm-check { margin-left: auto; flex: 0 0 auto; }
.adp-fs-row {
  display: grid; grid-template-columns: 88px minmax(0, 1fr) auto;
  align-items: center; gap: 5px; padding: 2px 0;
}
/* 선택 버튼은 항상 맨 오른쪽 칸에 둬서 '건물/호실 개별성 확인'의 체크와 끝이 맞는다.
   옆칸 입력(연락처·금액)은 그 왼쪽으로 간다 */
/* 버튼이 3번 칸, 입력칸이 2번 칸인데 DOM 순서가 반대라 그대로 두면
   입력칸이 다음 줄로 밀린다. 둘 다 1행으로 못 박아 한 줄에 둔다 */
.adp-fs-row .ctl { grid-column: 3; grid-row: 1; }
.adp-fs-row .ext { grid-column: 2; grid-row: 1; }
.adp-fs-row .ctl.wide { grid-row: 1; }
.adp-fs-row .lbl { font-size: 13px; color: #6b7280; font-weight: 600; white-space: nowrap; }
/* 긴 이름은 두 줄로 내려 쓴다 — 한 줄로 두면 잘린다.
   pre-line 이라 이름에 넣어 둔 '\n' 자리에서 끊긴다 */
.adp-fs-row .lbl.long { white-space: pre-line; font-size: 12px; line-height: 1.25; word-break: keep-all; }
/* ⑤ 입찰자 현황조사 — 현황조사부터 임차인차량까지 이름은 모두 왼쪽 같은 선(2026-12-13 사용자). 두 줄 이름(전기가스수도 사용현황)도 가운데가 아니라 왼쪽 */
.adp-fs-section :is(.adp-fs-row, .adp-survey-row) > .lbl { text-align: left; justify-self: start; }
.adp-body.is-app .adp-fs-section :is(.adp-fs-row, .adp-survey-row) > .lbl { position: relative; padding-left: 9px; }   /* 앱 — 점은 이름 왼쪽 바깥, 두 줄 이름도 같은 선 */
.adp-body.is-app .adp-fs-section :is(.adp-fs-row, .adp-survey-row) > .lbl .fs-dot { position: absolute; left: 0; top: 50%; width: 5px; height: 5px; margin: -2.5px 0 0; border-radius: 50%; }

/* 현장조사 칸 안의 값은 굵게 쓰지 않는다 (앱·웹) */
.adp-fs-row .ctl, .adp-fs-row .ext { min-width: 0; font-size: 13px; font-weight: 400; color: #111827; text-align: right; }
.adp-fs-toggles .adp-toggle-btn { font-weight: 400; }
/* 옆칸이 없는 항목(기타·수리상태 등)은 남은 폭을 모두 쓴다 */
.adp-fs-row .ctl.wide { grid-column: 2 / -1; }
/* ===== 앱 탐문 — 웹과 같은 꼴(2026-12-13 사용자): O·X 한 쌍 뜻 색 · 묶음 채운 수 · 이름 앞 점 ===== */
.adp-body.is-app { --fs-good: #15803d; --fs-good-line: #86c79a; --fs-good-soft: #effaf2; --fs-bad: #dc2626; --fs-bad-line: #f0a3a3; --fs-bad-soft: #fff3f3; }
.adp-body.is-app .adp-dm-head.sec2.fs-head { border-top: 0; margin-top: 2px; }   /* 앱 — 현장조사 머리 밑 선과 겹쳐 흐린 선이 두 줄이었다(2026-12-13 사용자) */
.adp-body.is-app .adp-dm-head .fs-tot { margin-left: auto; font-size: 12px; color: #6b7280; font-variant-numeric: tabular-nums; white-space: nowrap; }
.adp-body.is-app .adp-dm-head .fs-tot b { color: #111827; font-weight: 700; }
.fs-tot-head { margin: 0 8px 0 auto; font-size: 12px; color: #6b7280; font-variant-numeric: tabular-nums; white-space: nowrap; } .fs-tot-head b { color: #111827; font-weight: 700; }   /* 앱 탐문 카드 머리 — 채움은 접기 단추 왼쪽 */
.adp-body.is-app .adp-fs-row { grid-template-columns: 104px minmax(0, 1fr) auto; }   /* 이름 칸 88 → 104 — '필로티천장누수'가 단추에 붙었다 */
/* 앱 ⑤ 현황조사 줄 — 이름 칸 · 고르는 칸 시작을 아래 줄(우편함 …)과 같게(2026-12-13 사용자 '폐문부재 공실만 왼쪽으로 튀어나와') */
.adp-body.is-app .adp-fs-section .adp-survey-row { grid-template-columns: 104px minmax(0, 1fr) 82px; gap: 5px; }   /* 오른쪽 82 = 아래 줄 체크 칸(.adp-fs-toggles 82) — 고르는 칸 끝도 우편함 칸과 같은 선 */
.adp-body.is-app .adp-fs-section .adp-survey-row > .adp-fs-check { justify-self: end; }
.adp-body.is-app .adp-fs-title.fs-bh { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; padding-bottom: 6px; margin-bottom: 4px; border-bottom: 1px solid #e5e7eb; }   /* 묶음 제목 밑 가름선 — 웹과 같게(2026-12-13 사용자) */
.adp-body.is-app .fs-bh .fs-cnt { font-size: 12px; font-weight: 400; color: #6b7280; font-variant-numeric: tabular-nums; }
.adp-body.is-app .fs-bh .fs-cnt b { color: #111827; font-weight: 700; }
.adp-body.is-app .fs-bh.full .fs-cnt b { color: var(--fs-good); }
.adp-body.is-app .adp-fs-row .lbl .fs-dot { display: inline-block; width: 5px; height: 5px; margin-right: 4px; border-radius: 50%; background: transparent; vertical-align: middle; }
.adp-body.is-app .adp-fs-row.fs-b .lbl { color: var(--fs-bad); }
.adp-body.is-app .adp-fs-row.fs-b .lbl .fs-dot { background: var(--fs-bad); }
.adp-body.is-app .adp-fs-row.fs-g .lbl .fs-dot { background: var(--fs-good); }
/* 단추 줄(O·X · 칩)은 이름 옆부터 왼쪽 맞춤으로 끝까지 — 넘치면 다음 줄로 */
.adp-body.is-app .adp-fs-row:has(.adp-fs-toggles.chips) > .ctl { grid-column: 2 / -1; display: flex; justify-content: flex-start; text-align: left; }
.adp-body.is-app .adp-fs-toggles.chips { display: flex; flex-wrap: wrap; justify-content: flex-start; gap: 5px; }
.adp-body.is-app .adp-fs-toggles.chips .adp-toggle-btn:not(.one) { padding: 0 10px; width: auto; min-width: 0; }
.adp-body.is-app .fs-ox { display: inline-grid; grid-template-columns: 44px 44px; height: 28px; border: 1px solid #e3e8f0; border-radius: 999px; overflow: hidden; background: #fff; }
.adp-body.is-app .fs-ox button { height: 100%; margin: 0; padding: 0; border: 0; background: transparent; font: inherit; font-size: 13px; font-weight: 600; color: #6b7280; cursor: pointer; }
.adp-body.is-app .fs-ox button + button { border-left: 1px solid #e3e8f0; }
/* 앱 ⑤ — 체크 칸을 뺐다(2026-12-13). 누구에게 단추는 작게(누수 O·X + 셋이 한 줄), 미납관리비는 O · X | 금액 | 동대표 한 줄 */
.adp-body.is-app .adp-fs-section .adp-toggle-btn.who { padding: 0 7px !important; font-size: 12px !important; min-width: 0 !important; }
.adp-body.is-app .adp-fs-section:has(.adp-survey-row) .fs-ox { grid-template-columns: 40px 40px; }   /* 누수 O·X + 임차인 · 입주민 · 동대표가 한 줄 */
.adp-body.is-app .adp-fs-section:has(.adp-survey-row) .adp-fs-row:not(:has(.adp-toggle-btn.who)) { grid-template-columns: 104px minmax(0, 1fr) !important; }   /* 우편함 · 전기가스수도 · 임차인차량 — 끝까지 */
.adp-body.is-app .adp-fs-section:has(.adp-survey-row) .adp-fs-row:not(:has(.adp-toggle-btn.who)) > .ctl:not(:has(button, input, select)) { display: none !important; }
.adp-body.is-app .adp-fs-section:has(.adp-survey-row) .adp-fs-row:not(:has(.adp-toggle-btn.who)) > .ext { grid-column: 2 !important; width: auto !important; }
.adp-body.is-app .adp-fs-section:has(.adp-survey-row) .adp-fs-row:not(:has(.adp-toggle-btn.who)) > .ext > :is(.adp-fs-input, .adp-fs-multi) { width: 100% !important; max-width: none !important; }
.adp-body.is-app .adp-fs-row[data-fs-row="fs.mailMaintOx"] { grid-template-columns: 104px auto minmax(0, 1fr) auto !important; }
.adp-body.is-app .adp-fs-row[data-fs-row="fs.mailMaintOx"] > .ctl, .adp-body.is-app .adp-fs-row[data-fs-row="fs.mailMaintOx"] > .ctl > .adp-fs-toggles { display: contents !important; }
.adp-body.is-app .adp-fs-row[data-fs-row="fs.mailMaintOx"] .fs-ox { grid-column: 2; grid-row: 1; }
.adp-body.is-app .adp-fs-row[data-fs-row="fs.mailMaintOx"] > .ext { grid-column: 3 !important; grid-row: 1 !important; min-width: 0; }
.adp-body.is-app .adp-fs-row[data-fs-row="fs.mailMaintOx"] .adp-toggle-btn.who { grid-column: 4; grid-row: 1; }
.adp-body.is-app .fs-ox button:first-child { border-radius: 999px 0 0 999px; }
.adp-body.is-app .fs-ox button:last-child { border-radius: 0 999px 999px 0; }
.adp-body.is-app .fs-ox button.on.t-g { background: var(--fs-good-soft); color: var(--fs-good); box-shadow: inset 0 0 0 1px var(--fs-good-line); }
.adp-body.is-app .fs-ox button.on.t-b { background: var(--fs-bad-soft); color: var(--fs-bad); box-shadow: inset 0 0 0 1px var(--fs-bad-line); }
.adp-body.is-app .fs-ox button.on.t-n { background: #eef4ff; color: #2b6df3; box-shadow: inset 0 0 0 1px #2b6df3; }
.adp-body.is-app .adp-fs-toggles .fs-sep { display: inline-block; width: 1px; height: 16px; background: #e3e8f0; margin: 0 1px; align-self: center; }
.adp-body.is-app .adp-fs-toggles .adp-toggle-btn.active.bad { border-color: var(--fs-bad-line); background: var(--fs-bad-soft); color: var(--fs-bad); }
/* 옆칸에 붙는 비고 — 손품+현장의 다른 비고와 같은 규칙:
   적은 글씨만 빨갛고 안내문구는 회색 */
/* 글자 크기는 다른 칸(금액·연락처)과 같게 둔다 — 줄마다 들쭉날쭉해 보였다 */
.adp-fs-input.note { font-weight: 400; color: var(--text, #111827); text-align: left; }   /* 현장조사 적은 값 — 빨강 대신 기본 글색(2026-11-13 사용자) */
.adp-fs-input.note::placeholder { color: #9ca3af; font-weight: 400; }
.adp-fs-input {
  width: 100%; min-width: 0; height: 28px; border: 1px solid #e3e8f0; border-radius: 6px;
  padding: 0 6px; font-size: 12.5px; color: #111827; background: #fff;
}
.adp-fs-input:focus { outline: none; border-color: #2b6df3; }
/* ①②③ 묶음 틀 — 앱에서는 없는 것과 같다(웹만 가로 배치) */
.adp-fs-sections { display: contents; }
/* ③ 입찰자 현황조사 맨 위 고르는 줄 — 아래 줄들(.adp-fs-row)과 같은 틀 · 같은 글자 · 같은 칸 높이로 (앱 · 웹) */
.adp-fs-section .adp-survey-row {
  display: grid; grid-template-columns: 88px minmax(0, 1fr) 82px; gap: 5px;
  border-bottom: 0; padding: 4px 0;
}
/* 이름이 길어 '전기가스수도 사용현황' 처럼 두 줄로 (웹은 칸이 넓어 한 줄) */
.adp-fs-section .adp-survey-row .lbl { min-width: 0; font-size: 12px; line-height: 1.25; color: #6b7280; font-weight: 600; white-space: pre-line; word-break: keep-all; }
.adp-fs-section .adp-survey-row .adp-multi-trigger {
  min-height: 28px; padding: 3px 24px 3px 6px; border: 1px solid #e3e8f0; border-radius: 6px;
}
.adp-fs-section .adp-survey-row .adp-multi-placeholder { font-size: 12.5px; }
.adp-fs-section .adp-survey-row .adp-fs-check { grid-column: 3; justify-self: end; margin: 2px 3px 2px 0; }
.adp-fs-section .adp-survey-row > .adp-multi-wrap { grid-column: 2 / -1; }   /* 체크 칸을 뺐으니 고르는 칸이 끝까지(2026-12-13) */
/* 현장조사 칸 글자 — 비고 고르기 · 입력칸 · 금액칸 모두 12.5 로 (줄마다 11.5 · 12.5 가 섞여 있었다) */
.adp-fs-row .adp-fs-input, .adp-fs-row .adp-fs-input.note.adp-agency-trigger .txt { font-size: 12.5px; }
/* 탐문·우편물 줄의 입력칸 글자는 모두 왼쪽 정렬로 통일 */
.adp-fs-row .adp-fs-input { text-align: left; padding-left: 8px; }
/* 빈칸 안내 글자는 '점유관계'의 '선택'과 같은 회색으로 */
.adp-survey-body input::placeholder,
.adp-survey-body textarea::placeholder { color: #9ca3af; opacity: 1; }
.adp-fs-unit { display: flex; align-items: center; justify-content: flex-end; gap: 3px; width: 100%; }
.adp-fs-unit .adp-fs-input { flex: 1 1 auto; min-width: 0; }
/* 비번 기호 단추 — 칸 앞 작은 네모(종 · 열쇠 · 샵 · 별), 칸 높이와 같게 */
.adp-fs-keys { display: inline-flex; gap: 3px; flex: 0 0 auto; align-self: stretch; margin-right: 3px; }
.adp-fs-key { display: inline-grid; place-items: center; width: 28px; height: auto; min-height: 28px; box-sizing: border-box; padding: 0; border: 1px solid #e3e8f0; border-radius: 6px; background: #fff; color: #4b5563; cursor: pointer; }
.adp-fs-key svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.adp-fs-key b { font-size: 15px; font-weight: 700; line-height: 1; }
.adp-fs-key:hover { border-color: #2b6df3; color: #2b6df3; }
.adp-fs-key:active { background: #eef4ff; }
.adp-fs-key:focus-visible { outline: 2px solid #2b6df3; outline-offset: 1px; }
/* 선택 버튼은 줄바꿈 없이 한 줄에 둔다 */
/* 고르는 단추가 한 개인 줄(미납관리비)과 두 개인 줄(전기·수도·가스)이 섞여 있어
   옆 입력칸의 폭이 줄마다 달랐다 — 최소 폭을 맞춰 칸 끝을 나란히 세운다.
   셋인 줄(자전거상태·누수)은 이보다 넓어지므로 그대로 둔다 */
.adp-fs-toggles {
  display: flex; flex-wrap: nowrap; gap: 4px; justify-content: flex-end; min-width: 82px;
}
/* 'O'·'X'처럼 한 글자인 버튼이 납작해지지 않게 최소 크기를 준다 */
.adp-fs-toggles .adp-toggle-btn {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 28px; height: 26px; padding: 0 9px; font-size: 10.5px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
/* 고르는 비고 — 글칸과 같은 높이·글자로 맞춘다 */
.adp-fs-row .adp-fs-multi { width: 100%; }
.adp-fs-row .adp-fs-input.note.adp-agency-trigger {
  display: flex; align-items: center; justify-content: space-between; gap: 3px;
  height: 28px; cursor: pointer; text-align: left;
}
.adp-fs-row .adp-fs-input.note.adp-agency-trigger .txt {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.adp-fs-row .adp-fs-input.note.adp-agency-trigger .txt.ph { color: #9ca3af; }
.adp-fs-row .adp-fs-input.note.adp-agency-trigger .caret { flex: 0 0 auto; color: #9ca3af; font-size: 9px; }
/* 확인 체크 — 모양은 권리분석의 체크(.adp-rcheck-box)를 그대로 쓴다.
   빈 네모였다가 누르면 빨갛게 차고 흰 ✓ 가 뜬다. 앱에 체크 모양은 하나뿐이어야
   한다 — 여기서는 단추 자리에 들어가므로 자리만 잡아 준다 */
.adp-fs-toggles .adp-fs-check { flex: 0 0 22px; margin: 2px 3px 2px 0; }
/* 누구에게 들었나 — 한 줄에 단추가 넷이라 조금 작게 */
.adp-fs-toggles .adp-toggle-btn.who { padding: 0 6px; font-size: 10px; letter-spacing: -0.3px; }
/* 'O'·'X'처럼 한 글자인 단추는 정원으로 — 가로세로가 다르면 찌그러져 보인다.
   '교체'·'동대표'처럼 글자가 긴 단추는 알약 모양 그대로 둔다 */
.adp-fs-toggles .adp-toggle-btn.one {
  flex: 0 0 26px; width: 26px; min-width: 26px; height: 26px;
  padding: 0; border-radius: 50%;
}
.adp-fs-multi { flex: 1 1 auto; min-width: 0; }
.adp-fs-multi .adp-agency-trigger { height: 28px; }
.adp-agency-multi { position: relative; }
.adp-agency-trigger {
  display: flex; align-items: center; justify-content: space-between; gap: 3px;
  width: 100%; cursor: pointer; font-size: 11.5px;
}
.adp-agency-trigger .txt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.adp-agency-trigger .txt.ph { color: #9ca3af; font-weight: 400; }
.adp-agency-trigger .caret { flex: 0 0 auto; color: #9ca3af; font-size: 9px; }
.adp-agency-backdrop { position: fixed; inset: 0; z-index: 30; }
.adp-agency-options {
  position: absolute; top: calc(100% + 3px); left: 0; right: 0; z-index: 31;
  margin: 0; padding: 4px; list-style: none; min-width: 92px;
  background: #fff; border: 1px solid #e3e8f0; border-radius: 8px; box-shadow: 0 6px 16px rgba(17, 24, 39, 0.12);
}
.adp-agency-option {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 6px 7px; border-radius: 6px; font-size: 11px; color: #374151; cursor: pointer;
}
.adp-agency-option.on { background: #eaf1ff; color: #2b6df3; font-weight: 700; }
.adp-agency-option .ck { font-size: 10px; }
.adp-agency-del {
  flex: 0 0 26px; align-self: flex-end; border: 1px solid #f0d4d0; background: #fdecea; color: #e0574a;
  border-radius: 6px; height: 26px; padding: 0; line-height: 24px; font-size: 14px; cursor: pointer;
}
.adp-demand-row { display: flex; align-items: center; gap: 8px; padding: 10px 12px 14px; }
.adp-demand-btn {
  flex: 0 0 auto; border: 1px solid #d5dbe6; background: #fff; color: #6b7280;
  border-radius: 8px; padding: 7px 12px; font-size: 12px; font-weight: 800; cursor: pointer; white-space: nowrap;
}
.adp-demand-btn.yes { border-color: #2b6df3; background: #eaf1ff; color: #2b6df3; }
.adp-demand-btn.no { border-color: #e0574a; background: #fdecea; color: #e0574a; }
.adp-demand-note {
  flex: 1 1 auto; min-width: 0; border: 1px solid #e3e8f0; border-radius: 8px;
  padding: 7px 9px; font-size: 12px; color: #111827; background: #fff;
}
.adp-demand-note:focus { outline: none; border-color: #2b6df3; }
/* 좌우 여백은 매매수요·급매가 카드와 같게 0으로 두고, 안쪽 요소에서 2px만 준다 */
.adp-survey-body { padding: 4px 0 12px; display: flex; flex-direction: column; gap: 8px; border-top: 1px solid #f1f5f9; }
/* 줄 사이 여백은 여기 한곳에서만 정한다 — 머리줄 margin 과 flex gap 이 겹쳐 쌓이지 않게 */
/* 1·2번 줄은 네모 상자 밖에 있어, 그 안에 선 탐문 줄보다 오른쪽으로 10px 더
   나가 있었다(상자 테두리 1px + 안쪽 여백 9px). 그만큼 들여 끝을 맞춘다 */
.adp-survey-body .adp-dm-head.tight { padding: 2px 12px 2px 2px; }
.adp-survey-body .adp-dm-head.sec2 { margin-top: 2px; padding-top: 8px; padding-bottom: 4px; }
.adp-survey-body .adp-survey-row { padding: 5px 0; }
/* 현장조사 항목 줄(②탐문·③공과금·④수리상태) — 여기가 위의 .adp-fs-row 보다
   세서 실제로 쓰이는 값이다. 칸 높이 28 + 위아래 4 = 한 줄 36px */
.adp-survey-body .adp-fs-row { padding: 4px 0; }
.adp-survey-body .adp-survey-block { padding: 8px 10px; }

.adp-survey-block { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 6px 9px; }
.adp-survey-block-head { display: flex; align-items: center; gap: 4px; font-size: 12.5px; color: #2b6df3; margin-bottom: 4px; }
.adp-survey-block-head .i { width: 16px; height: 16px; border-radius: 50%; background: #e0eaff; color: #2b6df3; display: inline-flex; align-items: center; justify-content: center; font-size: 10px; }
.adp-survey-note { margin: 0; font-size: 12px; color: #6b7280; }
.adp-survey-row { display: flex; align-items: center; gap: 8px; padding: 3px 0; border-bottom: 1px solid #f1f5f9; }
.adp-survey-row.sub { padding: 4px 0; border-bottom-color: #f9fafb; }
.adp-survey-row .lbl { flex: 0 0 auto; font-size: 12px; color: #374151; font-weight: 600; min-width: 88px; }
.adp-survey-input {
  flex: 1 1 auto; min-width: 0;
  border: 1px solid #e5e7eb; border-radius: 8px; padding: 7px 10px; font-size: 12px;
  background: #fff; color: #111827; outline: none;
}
.adp-survey-input.flex { flex: 1 1 auto; }
.adp-survey-input.narrow { flex: 0 0 auto; max-width: 60px; text-align: center; }
/* 층수·세대/주차처럼 한 줄에 입력이 둘인 칸 */
.adp-survey-input.ind2.half { flex: 1 1 0; min-width: 0; max-width: 104px; }
.adp-survey-input:focus { border-color: #2b6df3; }
.adp-survey-area {
  width: 100%; border: 1px solid #e5e7eb; border-radius: 8px;
  padding: 6px 9px; font-size: 12px; background: #fff; color: #111827; outline: none;
  font-family: inherit; resize: vertical;
}
.adp-survey-pill { display: inline-block; padding: 4px 10px; border-radius: 999px; background: #f3f4f6; font-size: 12px; font-weight: 700; color: #374151; }
.adp-survey-pill.orange { background: #fff7ed; color: #ea580c; }

.adp-multi-wrap { position: relative; flex: 1 1 auto; min-width: 0; }
.adp-multi-trigger {
  width: 100%; min-height: 36px; padding: 6px 28px 6px 8px;
  border: 1.5px solid #2b6df3; border-radius: 8px; background: #fff;
  display: flex; flex-wrap: wrap; align-items: center; gap: 4px;
  cursor: pointer; text-align: left; position: relative;
}
.adp-multi-placeholder { font-size: 12px; font-weight: 400; color: #9ca3af; }
/* 아직 고르지 않은 선택 상자의 '선택' 글자도 같은 회색으로 */
.adp-survey-body select.adp-fs-input.ph { color: #9ca3af; }
.adp-multi-chip {
  display: inline-flex; align-items: center; gap: 3px;
  padding: 3px 8px; border-radius: 999px; background: #f3f4f6;
  font-size: 11.5px; font-weight: 700; color: #374151;
}
.adp-multi-chip em { font-style: normal; color: #9ca3af; font-size: 12px; }
.adp-multi-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; color: #111827; }   /* 입찰자 현황조사 — 고른 것 글 한 줄(다른 줄의 '단전 X, 단수 X' 꼴) */
/* 현황조사 비고 — 고른 말 아래에서 남은 폭을 다 쓴다 */
.adp-survey-note { flex: 1 1 auto; min-width: 0; display: flex; }
.adp-survey-note .adp-fs-input { width: 100%; }

/* 현장조사의 기본 select를 '입찰자 현황조사서' 상자와 똑같이 맞춘다
   (크기·테두리·시작 위치·▾ 화살표) */
.adp-survey-body select.adp-fs-input {
  appearance: none; -webkit-appearance: none;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'><path d='M2.5 4.5l3.5 3.5 3.5-3.5z' fill='%236b7280'/></svg>");
  background-repeat: no-repeat;
  background-position: right 8px center;
}
.adp-survey-row select.adp-fs-input {
  flex: 1 1 auto; min-width: 0;
  height: 36px; min-height: 36px;
  padding: 6px 28px 6px 8px;
  border: 1.5px solid #2b6df3; border-radius: 8px;
  font-size: 12px; color: #111827; background-color: #fff;
}
.adp-multi-caret {
  position: absolute; right: 8px; top: 50%; transform: translateY(-50%);
  font-size: 14px; line-height: 1; color: #6b7280;
}
.adp-multi-view { display: inline-flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.adp-multi-panel {
  position: absolute; left: 0; right: 0; top: calc(100% + 4px);
  z-index: 30;
  background: #fff; border: 1px solid #e5e7eb; border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.08);
  padding: 6px;
}
.adp-multi-list { list-style: none; margin: 0; padding: 0; max-height: 220px; overflow-y: auto; }
.adp-multi-item {
  display: flex; align-items: center; justify-content: space-between;
  padding: 8px 10px; border-radius: 8px; cursor: pointer;
  font-size: 13px; color: #111827;
}
.adp-multi-item:hover { background: #f3f4f6; }
.adp-multi-item.selected { background: #f9fafb; font-weight: 600; }
.adp-multi-check { color: #6b7280; font-size: 14px; }
.adp-multi-custom { display: flex; gap: 6px; padding: 6px 4px 4px; border-top: 1px solid #f1f5f9; margin-top: 4px; }
.adp-multi-custom-input {
  flex: 1 1 auto; min-width: 0;
  border: 1px solid #e5e7eb; border-radius: 8px; padding: 6px 10px;
  font-size: 12px; outline: none;
}
.adp-multi-custom-input:focus { border-color: #2b6df3; }
.adp-multi-custom-btn {
  flex: 0 0 auto; border: none; background: #2b6df3; color: #fff;
  border-radius: 8px; padding: 6px 12px; font-size: 12px; font-weight: 700; cursor: pointer;
}
.adp-survey-subblock { background: #f3f6fc; border: 1px solid #e0eaff; border-radius: 8px; padding: 10px 12px; }
.adp-subblock-head { font-size: 12.5px; color: #2b6df3; font-weight: 700; margin-bottom: 6px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.adp-arrears-total {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 3px 10px; border-radius: 999px;
  background: #fef2f2; color: #dc2626;
  font-size: 11px; font-weight: 800; letter-spacing: -0.2px;
}
.adp-arrears-total.none { background: #f3f4f6; color: #6b7280; }

.adp-toggle-group {
  display: inline-flex; gap: 6px; flex: 1 1 auto; min-width: 0; justify-content: flex-end;
}
.adp-toggle-btn {
  border: 1px solid #e5e7eb; background: #fff;
  border-radius: 999px; padding: 5px 12px;
  font-size: 12px; font-weight: 700; color: #374151; cursor: pointer;
  white-space: nowrap;
}
.adp-toggle-btn.active { background: #2b6df3; border-color: #2b6df3; color: #fff; }

.adp-loc-row1 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; padding: 8px; background: #f3f4f6; border-radius: 8px; }
.adp-loc-row1 .cell { display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 0; }
.adp-loc-row1 .cell small { font-size: 11px; color: #6b7280; font-weight: 600; }
.adp-loc-row1 .cell strong { font-size: 12px; color: #111827; font-weight: 700; }
.adp-loc-row1 .cell .adp-survey-input { width: 100%; min-width: 0; padding: 6px 8px; font-size: 11.5px; }
.adp-loc-grade { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.adp-loc-grade .g-cell { background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px 6px; display: flex; flex-direction: column; align-items: center; gap: 4px; }
.adp-loc-grade .g-cell small { font-size: 11px; color: #6b7280; font-weight: 600; }
.adp-loc-grade .g-cell strong { font-size: 18px; font-weight: 900; color: #111827; line-height: 1; }
.adp-loc-grade .g-cell strong em { font-size: 11px; font-style: normal; color: #6b7280; margin-left: 2px; }
.adp-info-banner { background: #eff6ff; border: 1px solid #dbeafe; border-radius: 8px; padding: 10px 12px; font-size: 11.5px; color: #1e40af; line-height: 1.5; }
.adp-info-banner strong { color: #2b6df3; }
.adp-loc-icon-row { display: flex; flex-direction: column; gap: 6px; }
.adp-loc-icon-row .ir { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px 12px; display: flex; align-items: center; gap: 8px; font-size: 12px; }
.adp-loc-icon-row .ir .ic { font-size: 14px; }
.adp-loc-icon-row .ir .lbl { color: #6b7280; min-width: 50px; }

.adp-deal-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; padding: 10px 12px 14px; }
.adp-deal-grid .cell {
  display: flex; flex-direction: column; align-items: center; gap: 4px;
  padding: 8px 4px; background: #eff6ff; border-radius: 8px;
  min-width: 0;
}
.adp-deal-grid .cell small { font-size: 12.5px; color: #6b7280; font-weight: 600; text-align: center; line-height: 1.2; }
.adp-deal-grid .cell strong { font-size: 15px; font-weight: 800; color: #111827; }
.adp-deal-grid .cell strong.hi-blue { color: #2b6df3; font-size: 16px; }
.adp-deal-grid .cell strong.hi-blue.low { color: #e0574a; }
.adp-deal-rate-row { display: flex; align-items: center; justify-content: center; gap: 4px; }
.adp-deal-judge { font-size: 11px; font-weight: 800; color: #2b6df3; white-space: nowrap; }
.adp-deal-judge.bad { color: #e0574a; }
.adp-deal-grid .cell .adp-survey-input {
  width: 100%; min-width: 0; padding: 5px 6px;
  font-size: 12px; text-align: center;
}

.adp-loc2-body { padding: 6px 14px 16px; display: flex; flex-direction: column; gap: 14px; }
.adp-loc2-toprow {
  display: flex; align-items: flex-end; justify-content: space-between;
  border-bottom: 1px solid #e5e7eb; padding-bottom: 10px;
}
.adp-loc2-target { display: flex; flex-direction: column; gap: 4px; flex: 1 1 auto; min-width: 0; }
.adp-loc2-target small { font-size: 11.5px; color: #6b7280; }
.adp-loc2-target strong { font-size: 16px; font-weight: 700; color: #111827; }
.adp-loc2-grade { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
.adp-loc2-grade small { font-size: 11.5px; color: #6b7280; }
.adp-loc2-grade-pill {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 36px; padding: 3px 12px; border-radius: 999px;
  background: #fef3c7; color: #92400e; font-size: 13px; font-weight: 800;
}
.adp-loc2-input {
  border: 1px solid #d1d5db; border-radius: 8px; padding: 6px 10px;
  font-size: 13px; color: #111827; outline: none; background: #fff;
  width: 100%; min-width: 0;
}
.adp-loc2-input.grade { width: 80px; }
.adp-loc2-input:focus { border-color: #2b6df3; }

.adp-loc2-info-list { display: flex; flex-direction: column; gap: 8px; }
.adp-loc2-info {
  background: #f3f4f6; border-radius: 12px;
  padding: 10px 14px; display: flex; flex-direction: column; gap: 4px;
}
.adp-loc2-info-head { font-size: 13px; font-weight: 700; color: #111827; display: inline-flex; align-items: center; gap: 6px; }
.adp-loc2-info-icon { width: 18px; height: 18px; object-fit: contain; flex: 0 0 auto; filter: brightness(0) saturate(100%) invert(13%) sepia(8%) saturate(0%) hue-rotate(180deg) brightness(95%) contrast(95%); }
.adp-loc2-info-val { font-size: 12.5px; color: #6b7280; }
.adp-loc2-info-input {
  border: 1px solid #d1d5db; border-radius: 8px; padding: 6px 10px;
  font-size: 12.5px; outline: none; background: #fff; color: #111827;
}

.adp-loc2-num-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; }
.adp-loc2-num { display: flex; flex-direction: column; gap: 4px; }
.adp-loc2-num small { font-size: 11.5px; color: #6b7280; }
.adp-loc2-num-row { display: inline-flex; align-items: center; gap: 4px; }
.adp-loc2-num-row .suf { font-size: 12px; color: #6b7280; flex: 0 0 auto; }

.adp-loc2-bar-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.adp-loc2-bar-cell { display: flex; flex-direction: column; gap: 6px; }
.adp-loc2-bar-head { display: flex; align-items: baseline; justify-content: space-between; font-size: 12.5px; color: #6b7280; }
.adp-loc2-bar-head strong { font-size: 14px; font-weight: 800; }
.adp-loc2-bar-head strong.green { color: #16a34a; }
.adp-loc2-bar-head strong.red { color: #dc2626; }
.adp-loc2-bar { width: 100%; height: 8px; background: #e5e7eb; border-radius: 999px; overflow: hidden; }
.adp-loc2-bar-fill { display: block; height: 100%; border-radius: 999px; }
.adp-loc2-bar-fill.green { background: #16a34a; }
.adp-loc2-bar-fill.red { background: #dc2626; }
.adp-loc2-bar-foot { font-size: 11px; color: #9ca3af; }

.adp-loc2-price-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; }
.adp-loc2-price-card {
  background: #f3f4f6; border-radius: 8px; padding: 10px 6px;
  display: flex; flex-direction: column; align-items: center; gap: 4px;
}
.adp-loc2-price-card small { font-size: 11px; color: #6b7280; }
.adp-loc2-price-card strong { font-size: 14px; font-weight: 800; color: #111827; }
/* 실거래가 아래 거래일·건물명·층 */
.adp-trade-meta-view {
  font-size: 10.5px; color: #6b7280; line-height: 1.45; text-align: center;
  word-break: keep-all;
}
/* 실거래가 상세(거래일·건물명·층).
   .adp-trade-meta는 이미 다른 곳에서 쓰는 이름이라 별도 클래스를 쓴다.
   날짜는 네이티브 컨트롤이라 폭이 잘 늘지 않아 한 줄을 통째로 준다. */
.adp-rt-detail-grid {
  display: grid; grid-template-columns: 1fr 0.55fr; gap: 8px;
  margin-top: 8px;
}
.adp-trade-date { grid-column: 1 / -1; }
.adp-date-btn {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  text-align: left; cursor: pointer; font-family: inherit;
}
.adp-date-btn .ph { color: #9ca3af; }
.adp-date-caret { color: #6b7280; font-size: 15px; line-height: 1; }

.adp-ind2-body { padding: 4px 14px 14px; }
.adp-ind2-title {
  font-size: 14px; font-weight: 800; color: #2b6df3;
  padding: 8px 0; border-bottom: 1px solid #e5e7eb; margin-bottom: 4px;
}
.adp-ind2-row {
  display: flex; align-items: center; justify-content: space-between;
  padding: 12px 0; border-bottom: 1px solid #f1f5f9; gap: 8px;
}
.adp-ind2-row:last-child { border-bottom: none; }
.adp-ind2-row > .lbl { flex: 0 0 auto; font-size: 13px; color: #374151; font-weight: 500; }
.adp-ind2-row > .ctl {
  display: inline-flex; align-items: center; gap: 6px;
  flex: 1 1 auto; min-width: 0; justify-content: flex-end; flex-wrap: wrap;
}
.adp-ind2-row > .ctl.chips { gap: 8px; }
.adp-ind2-row > .ctl > strong { font-size: 13px; font-weight: 700; color: #111827; }
.adp-ind2-row > .ctl > .suf { font-size: 12px; color: #6b7280; }
.adp-survey-input.ind2 {
  flex: 0 0 auto; width: 160px; min-width: 0;
}
.adp-survey-input.ind2-sm {
  flex: 0 0 auto; width: 120px; min-width: 0;
}
.adp-ind2-pill {
  border: 1px solid #e5e7eb; background: #f9fafb;
  border-radius: 999px; padding: 5px 12px;
  font-size: 11.5px; font-weight: 700; color: #6b7280; cursor: pointer;
  white-space: nowrap;
}
.adp-ind2-pill.active { background: #2b6df3; border-color: #2b6df3; color: #fff; }
.adp-ind2-pill.done.active { background: #2b6df3; border-color: #2b6df3; color: #fff; }
.adp-ind2-pill.done { background: #e5e7eb; color: #6b7280; }

.adp-dir-wrap { position: relative; display: inline-block; }
.adp-dir-trigger {
  display: inline-flex; align-items: center; gap: 4px;
  border: 1px solid #d1d5db; background: #fff;
  border-radius: 8px; padding: 6px 10px;
  font-size: 13px; color: #111827; cursor: pointer; min-width: 90px;
}
.adp-dir-value { flex: 1 1 auto; text-align: left; }
.adp-dir-value.placeholder { color: #9ca3af; }
.adp-dir-caret { font-size: 13px; line-height: 1; color: #6b7280; flex: 0 0 auto; }
.adp-dir-panel {
  position: absolute; top: calc(100% + 4px); right: 0; z-index: 30;
  list-style: none; margin: 0; padding: 4px;
  background: #fff; border: 1px solid #e5e7eb; border-radius: 8px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
  min-width: 110px;
}
.adp-dir-item {
  display: flex; align-items: center; gap: 8px;
  padding: 8px 10px; cursor: pointer;
  font-size: 13px; color: #111827; border-radius: 6px;
}
.adp-dir-item:hover { background: #f3f4f6; }
.adp-dir-check {
  width: 18px; height: 18px; flex: 0 0 auto;
  border: 1.5px solid #d1d5db; border-radius: 4px;
  display: inline-flex; align-items: center; justify-content: center;
  color: #2b6df3; font-size: 12px; font-weight: 800;
}
.adp-dir-item.selected .adp-dir-check { background: #2b6df3; border-color: #2b6df3; color: #fff; }

.adp-ind-grid { padding: 12px; display: flex; flex-direction: column; gap: 12px; }
.adp-ind-section { display: grid; grid-template-columns: 64px 1fr; gap: 8px; align-items: stretch; }
.adp-ind-side {
  background: #f3f4f6; border-radius: 8px;
  display: flex; align-items: center; justify-content: center;
  font-size: 12px; font-weight: 700; color: #374151;
  text-align: center; line-height: 1.4;
}
.adp-ind-rows { display: flex; flex-direction: column; gap: 6px; border-bottom: 1px solid #e5e7eb; padding-bottom: 6px; }
.adp-ind-rows .row { display: flex; align-items: center; gap: 6px; padding: 6px 0; border-bottom: 1px solid #f1f5f9; flex-wrap: wrap; }
.adp-ind-rows .row:last-child { border-bottom: none; }
.adp-ind-rows .row .lbl { flex: 0 0 auto; font-size: 11.5px; color: #6b7280; min-width: 76px; }
.adp-ind-rows .row .suf { font-size: 11.5px; color: #6b7280; }
.adp-ind-rows .row strong { font-size: 12px; font-weight: 700; color: #111827; }

.adp-toggle { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
.adp-toggle input { display: none; }
.adp-toggle .on { background: #e0eaff; color: #2b6df3; padding: 4px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 700; }
.adp-toggle .off { background: #f3f4f6; color: #6b7280; padding: 4px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 700; }
.adp-ind-btn {
  border: none; border-radius: 8px;
  padding: 6px 16px; font-size: 12px; font-weight: 700; color: #fff; cursor: pointer;
  background: #94a3b8;
}
.adp-ind-btn.on { background: #2b6df3; }
.adp-na { color: #9ca3af; font-size: 12px; }
.adp-admin-text { margin: 8px 4px; padding: 12px; font-size: 12px; color: #374151; line-height: 1.6; background: #f9fafb; border-radius: 8px; white-space: pre-line; }

.adp-agency-phone { color: #2b6df3; text-decoration: none; font-weight: 700; }
/* 정보요약 값은 모두 까만색 한 가지 — 파란 강조 · 회색 기준일 · 전화 링크까지(2026-11-10, 사용자 결정) */
.adp-sum-rows dd, .adp-sum-rows dd * { color: #111827 !important; }
/* 굵기도 한 가지 — 값은 모두 굵게(700), 강조 · 부서 · 전화까지 같게(아파트 · 빌라, 2026-11-10) */
.adp-sum-rows dd, .adp-sum-rows dd * { font-weight: 700 !important; }
/* 실사용자 표 — 아파트 전용 · 공급면적 두 줄(고르는 칸 대신) */
.adp-ruser-table.tight th, .adp-ruser-table.tight td { padding-left: 4px; padding-right: 4px; }   /* 앱 — 좁은 폭에 네 칸(등수평균 뺌, 2026-11-12) */
.adp-ruser-table.tight td:first-child { padding-left: 10px; padding-right: 10px; }   /* 전용 · 룸수 고르는 상자 — 양옆 칸 선에 닿지 않게 같은 간격 */
.adp-ruser-area { display: grid; justify-items: center; align-content: center; gap: 4px; font-size: 12.5px; font-weight: 700; color: #111827; white-space: nowrap; text-align: center; }   /* 룸수(3룸) 글자와 같은 크기, 칸 가운데 */
/* 줄 앞 '전용' · '공급' — 좁은 칸에 들어가게 작고 옅게 */
.adp-ruser-area em { margin-right: 3px; font-style: normal; font-size: 11px; font-weight: 600; color: #6b7280; }
/* 면적 선택 목록 — 평형 옆 ㎡ */
.adp-ruser-m2 { margin-left: 6px; font-size: 12px; color: #6b7280; }
/* 단지정보 면적 종류 — 내 물건 평형(공급면적) */
.adp-apt-mine { color: #2b6df3; font-weight: 700; }
.adp-apt-mine small { margin-left: 3px; padding: 0 4px; border-radius: 4px; background: #eef3ff; font-size: 10px; font-weight: 700; }
.adp-agency-phone:active { color: #1e40af; }

.adp-table .b-blue { color: #2b6df3; font-weight: 700; }

.adp-table .c { text-align: center; }
.adp-cases-table { table-layout: fixed; }
.adp-cases-table th, .adp-cases-table td { font-size: 11px; padding: 8px 4px; vertical-align: middle; }
.adp-cases-table thead th { background: #f9fafb; font-weight: 700; line-height: 1.3; }
.adp-cases-table .pre { white-space: pre-line; line-height: 1.5; }
.adp-cases-table .pre span { display: block; }
.adp-cases-table .adp-line2 { margin-top: 2px; }

.adp-trade-filter-row {
  display: flex; align-items: center; gap: 8px;
  margin: 8px 0 6px;
}
.adp-trade-tabs { flex: 1 1 auto; display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
.adp-trade-tab {
  border: none; border-radius: 6px;
  padding: 7px 6px; font-size: 12px; font-weight: 700; cursor: pointer;
  transition: background 0.15s, color 0.15s, box-shadow 0.15s;
}
/* 비활성 — 연한 배경 + 해당 색 글씨로 흐리게 */
.adp-trade-tab.t-all { background: #e4f4fd; color: #4bbbe8; }
.adp-trade-tab.t-buy { background: #e6ecfd; color: #6690f5; }
.adp-trade-tab.t-jeon { background: #e4f7ea; color: #4cc471; }
.adp-trade-tab.t-wol { background: #fdeee3; color: #f79351; }
/* 선택 — 진한 배경 + 흰 글씨 */
.adp-trade-tab.active { color: #fff; font-weight: 800; box-shadow: 0 1px 4px rgba(17, 24, 39, 0.22); }
.adp-trade-tab.t-all.active { background: #0284c7; }
.adp-trade-tab.t-buy.active { background: #1d4ed8; }
.adp-trade-tab.t-jeon.active { background: #15803d; }
.adp-trade-tab.t-wol.active { background: #c2410c; }
.adp-trade-refresh {
  flex: 0 0 auto; width: 38px; height: 32px;
  border: 1px solid #e5e7eb; background: #fff; border-radius: 6px;
  font-size: 16px; color: #2b6df3; cursor: pointer;
}

/* 단지 전체 조회 줄 — PDF 표와 섞이지 않게 위에 띄워 둔다 */
.adp-sp-bar {
  display: flex; align-items: center; gap: 6px;
  margin: 8px 0 6px; padding-top: 8px; border-top: 1px dashed #e3e8f0;
}
.adp-sp-lab { font-size: 12px; font-weight: 800; color: #111827; flex: 0 0 auto; }
.adp-sp-lab em { font-style: normal; font-size: 10.5px; font-weight: 400; color: #6b7280; margin-left: 3px; }
.adp-sp-lab i { font-style: normal; font-size: 10.5px; font-weight: 400; color: #9ca3af; margin-left: 2px; }
/* 건수는 '최근 2년' 바로 옆에 붙인다 — 오른쪽 끝에 떨어뜨리면 무엇의 수인지 멀어진다 */
.adp-sp-cnt { margin-left: 5px; font-size: 12px; font-weight: 800; color: #2b6df3; }
.adp-sp-fill { flex: 1 1 auto; }
/* 전세 거래가 아예 없는 단지 — 전세가율을 못 내니 찾아 헤매기 전에 알려 준다 */
.adp-sp-none { margin-left: 6px; font-size: 11px; font-weight: 700; color: #2b6df3; white-space: nowrap; }
.adp-sp-err { margin: 0 0 6px; font-size: 11px; color: #9a6400; }
.adp-sp-again {
  margin-left: 6px; border: 1px solid #c7d7f7; border-radius: 6px; background: #eef3fd;
  padding: 2px 8px; font-size: 10.5px; font-weight: 700; color: #2b6df3; cursor: pointer;
}
.adp-sp-direct { color: #c22e2e !important; }
/* 그 줄을 ② 경매물건 실거래가로 보낸다 — 구분(매매) 바로 옆,
   받는 쪽 제목에도 같은 초록 비행기를 달아 둘이 한 쌍임을 보인다 */
/* 구분 칸 맨 앞 — 매매든 전세든 같은 자리에서 누르게 하고, 글자는 오른쪽으로 민다 */
.adp-send-btn {
  border: none; background: transparent; padding: 0 4px 0 0; cursor: pointer;
  line-height: 0; vertical-align: -2px;
}
.adp-send-btn svg { fill: #16a34a; }
.adp-send-btn:active svg { fill: #0f7a33; }
.adp-send-mark { margin-left: 3px; padding: 0; line-height: 0; vertical-align: -2px; }
.adp-send-mark svg { fill: #16a34a; }
/* 층은 표 오른쪽 끝에 붙지 않게 안쪽으로 당겨 둔다 */
.adp-trade-table th.adp-trade-floor,
.adp-trade-table td.adp-trade-floor { text-align: center; padding-right: 0; }
.adp-trade-selects { display: flex; gap: 6px; margin-bottom: 4px; }
.adp-trade-selects .adp-select-sm { flex: 1 1 auto; padding: 6px 8px; }

.adp-trade-table { table-layout: fixed; }
.adp-trade-table th, .adp-trade-table td { font-size: 11.5px; padding: 8px 4px; }

.adp-trade-meta-row {
  /* 제목 · 전용면적 · 사용승인을 한 줄에 고르게 벌려 둔다 */
  display: flex; align-items: baseline; justify-content: space-between; gap: 6px;
  margin: 4px 0 8px; padding: 0 2px 8px;
  border-bottom: 1px solid #e5e7eb;
}
.adp-trade-meta {
  display: inline-flex; align-items: baseline; gap: 5px; min-width: 0;
  white-space: nowrap; overflow: hidden;
}
.adp-trade-meta small { font-size: 10px; color: #9ca3af; font-weight: 500; flex: 0 0 auto; }
.adp-trade-meta strong {
  font-size: 11px; font-weight: 800; color: #2b6df3; letter-spacing: -0.4px;
  flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis;
}

.adp-trade-summary {
  display: grid; grid-template-columns: 1fr 1fr; gap: 8px;
  margin: 8px 0;
}
.adp-trade-summary.cols3 { grid-template-columns: repeat(3, 1fr); gap: 6px; }
.adp-trade-summary.cols3 .adp-trade-sum-card { padding: 9px 6px; }
.adp-trade-summary.cols3 .adp-trade-sum-card small { font-size: 11px; text-align: center; line-height: 1.3; }
.adp-trade-summary.cols3 .adp-trade-sum-card strong { font-size: 14.3px; }
.adp-trade-sum-card {
  background: #f3f6fc; border: 1px solid #e0eaff;
  border-radius: 8px; padding: 10px 12px;
  display: flex; flex-direction: column; gap: 4px; align-items: center;
}
.adp-update-time { margin-left: auto; margin-right: 8px; font-size: 11px; color: #6b7280; }
.adp-sum-value { display: inline-flex; align-items: center; gap: 4px; }
.adp-trade-price { display: inline-flex; align-items: center; gap: 4px; }
.adp-copy-btn {
  border: none; background: transparent; color: #6b7280; padding: 2px; cursor: pointer;
  display: inline-flex; align-items: center; flex: 0 0 auto;
}
.adp-copy-btn:active { color: #2b6df3; }
/* td 에 직접 display:flex 를 주면 '표의 칸'이 아니게 돼 줄이 어긋난다 — 안쪽 div 에 준다 */
.adp-pub-addr-in { display: flex; align-items: center; gap: 3px; min-width: 0; }
.adp-pub-addr-in > span { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.adp-pub-addr-txt { cursor: pointer; }
.adp-pub-row { flex-wrap: nowrap; }
.adp-pub-cell.narrow { flex: 1 1 0; min-width: 0; }
.adp-pub-cell.narrow .adp-pub-input { min-width: 0; padding: 5px 2px; font-size: 10.5px; }
.adp-pub-date { cursor: pointer; text-align: center; font-weight: 400; }
.adp-pub-months { display: inline-flex; flex: 0 0 auto; gap: 3px; margin-left: 4px; align-self: flex-end; }
.adp-pub-month-btn {
  border: 1px solid #d5dbe6; background: #fff; color: #4b5563; white-space: nowrap;
  border-radius: 999px; padding: 4px 6px; font-size: 10px; font-weight: 700; cursor: pointer;
}
.adp-pub-month-btn.on { border-color: #2b6df3; background: #eaf1ff; color: #2b6df3; }
.adp-trade-meta-title { font-size: 11.5px; font-weight: 800; color: #111827; white-space: nowrap; }
.adp-trade-sum-card small { font-size: 11px; color: #6b7280; font-weight: 600; }
.adp-trade-sum-card strong { font-size: 15px; font-weight: 800; color: #111827; }
.adp-sum-key { color: #2b6df3; font-weight: 800; }
/* 기간 선택 — 최소면적 입력 시작점부터 최대면적 끝까지 4등분 */
.adp-pub-cell.span2 { grid-column: 1 / -1; justify-content: flex-start; }
/* 라벨 폭을 최소면적과 똑같이 고정해야 버튼 시작점이 입력칸과 맞는다 */
.adp-pub-cell.span2 > span { flex: 0 0 50px; width: 50px; white-space: nowrap; font-size: 11px; }
.adp-pub-cell.span2 .adp-pub-months {
  margin-left: 0; align-self: center;
  flex: 1 1 auto; min-width: 0;
  display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px;
}
.adp-pub-cell.span2 .adp-pub-month-btn { padding: 6px 2px; text-align: center; }
/* 건축년도 — 두 드롭박스를 같은 폭으로 벌리고 물결을 그 사이 한가운데 둔다 */
.adp-pub-cell.span2.years .adp-pub-input { flex: 1 1 0; min-width: 0; }
.adp-pub-cell.span2.years > .adp-pub-tilde { flex: 0 0 auto; padding: 0; width: 20px; text-align: center; }
/* 검색이 주인공 — 초기화는 옆에 작게 붙인다 */
.adp-pub-row.actions { display: grid; grid-template-columns: 1fr auto auto; gap: 6px; }
.adp-pub-reset.save { border-color: #c7d7f7; color: #2b6df3; }
.adp-pub-reset {
  display: inline-flex; align-items: center; justify-content: center; gap: 3px;
  box-sizing: border-box; padding: 0 11px;
  border: 1px solid #d7dce6; border-radius: 8px; background: #fff;
  font-family: inherit; font-size: 11.5px; font-weight: 700; color: #4b5563;
  white-space: nowrap; cursor: pointer;
}
.adp-pub-reset:active { background: #f3f4f6; }
/* 분포 내비게이터 — 평형·층·연식 분포를 보여 주고 누르면 그 구간으로 걸러 준다 */
.adp-nav-dist {
  margin: 8px 2px 2px; padding: 8px 8px 6px;
  background: #f7f9fc; border: 1px solid #eef1f6; border-radius: 8px;
  display: flex; flex-direction: column; gap: 5px;
}
.adp-nav-line { display: flex; align-items: center; gap: 3px; }
.adp-nav-key {
  flex: 0 0 24px; font-size: 10.5px; font-weight: 600; color: #374151; text-align: center;
}
/* 칸 생김새는 선정물건 상단 상태카드와 같은 규격을 쓴다 — 라벨 위, 숫자 아래 */
.adp-nav-chip {
  flex: 1 1 0; min-width: 0;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
  box-sizing: border-box; min-height: 38px; padding: 4px 2px;
  border: 1px solid #e8ebf1; border-radius: 8px; background: #fff;
  cursor: pointer; overflow: hidden;
}
/* 라벨 색·굵기는 조건식 패널의 '기간선택 / 시작일자' 라벨과 같은 값을 쓴다 */
.adp-nav-chip small {
  font-size: 9.5px; font-weight: 600; color: #374151;
  white-space: nowrap; line-height: 1;
}
.adp-nav-chip strong {
  font-size: 13px; font-weight: 800; color: #111827;
  white-space: nowrap; line-height: 1;
}
.adp-nav-chip strong em { font-style: normal; font-size: 9px; font-weight: 400; color: #6b7280; margin-left: 1px; }
/* 가장 많은 구간 — 박스는 다른 칸과 똑같이 두고 숫자 색으로만 표시한다.
   배경까지 칠하면 '선택된 칸'과 헷갈린다. */
.adp-nav-chip.top strong { color: #2b6df3; }
/* 지금 걸러 보는 구간 */
.adp-nav-chip.on { border-color: #2b6df3; background: #eaf1ff; box-shadow: 0 0 0 1.5px rgba(43, 109, 243, 0.2); }
.adp-nav-chip.on strong { color: #2b6df3; }

/* 건축연도 — 연도 아래에 연차를 작게 */
.adp-pub-year { line-height: 1.25; }
.adp-pub-year small { display: block; font-size: 9px; font-weight: 400; color: #2b6df3; }
/* 전용면적 칸 — 숫자 폭을 고정해 줄을 맞춘다 */
/* 전용면적 — 숫자 폭을 고정해 줄을 맞추고, 아래에 다세대/연립을 작게 */
.adp-area-cell { font-variant-numeric: tabular-nums; white-space: nowrap; line-height: 1.25; }
.adp-area-cell small { display: block; font-size: 9px; font-weight: 400; color: #111827; }
.adp-pub-warn {
  margin: 6px 2px 0; padding: 7px 9px; border-radius: 8px;
  background: #fef2f2; border: 1px solid #fcdcdc;
  font-size: 11px; font-weight: 400; color: #b91c1c; line-height: 1.45;
}
/* 검색 버튼 — 돋보기+검색은 가운데, 안내는 그 아랫줄 가운데 */
/* '검색' 글자가 버튼 가운데에 오고 돋보기는 그 왼쪽에 매달린다 */
.adp-pub-search-main { position: relative; display: inline-block; line-height: 1.2; }
.adp-pub-search-main svg {
  position: absolute; right: calc(100% + 6px); top: 50%; transform: translateY(-50%);
}
.adp-pub-search-note {
  font-size: 9px; font-weight: 400; line-height: 1;
  color: rgba(255, 255, 255, 0.85); white-space: nowrap;
}
/* 결과 표 접기 줄 */
.adp-pub-result { margin: 12px 2px 8px; }
/* 좁은 화면에서는 제목이 한 줄을 다 쓰고 건수 칩들이 아랫줄로 내려간다 —
   한 줄에 욱여넣으면 '검색리스트'와 '정상거래'가 세로로 쪼개져 칩을 덮었다 */
.adp-pub-toggle-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.adp-pub-result-title {
  flex: 1 1 100%; min-width: 0; overflow: hidden;
  display: flex; flex-direction: column; gap: 2px;
}
.adp-pub-result-title > strong {
  font-size: 13px; font-weight: 800; color: #111827;
  display: flex; align-items: baseline; gap: 5px; min-width: 0; overflow: hidden;
  white-space: nowrap;
}
/* UPDATE 는 제목 줄의 오른쪽 끝 — 아래 계약해제 칸의 오른쪽 모서리와 맞는다 */
.adp-pub-update { flex: 0 1 auto; min-width: 0; margin-left: auto; padding-right: 2px; }
/* 표 안에서 찾기 — 선정물건리스트의 검색창과 같은 모양을 카드 폭에 맞춰 줄였다 */
.adp-pub-find {
  display: flex; align-items: center; gap: 6px;
  margin-top: 8px; padding: 0 9px;
  box-sizing: border-box; height: 30px;
  border: 1px solid #d5dbe6; border-radius: 8px; background: #fff;
}
.adp-pub-find-ico { width: 14px; height: 14px; flex: none; color: #9ca3af; }
.adp-pub-find-input {
  flex: 1 1 auto; min-width: 0;
  border: none; outline: none; background: transparent;
  font-size: 11.5px; font-weight: 400; color: #111827;
}
.adp-pub-find-input::placeholder { color: #aab2c0; }
/* 돋보기 검색칸의 기본 'x' 는 모양을 못 고쳐 지우고 우리 것을 쓴다 */
.adp-pub-find-input::-webkit-search-cancel-button { display: none; }
.adp-pub-find-count { flex: none; font-size: 10.5px; font-weight: 700; color: #2a5fbf; white-space: nowrap; }
.adp-pub-find-x {
  flex: none; width: 18px; height: 18px; padding: 0;
  border: none; border-radius: 50%; background: #eef1f6;
  font-size: 13px; line-height: 1; color: #6b7280; cursor: pointer;
}
/* 목록을 펼쳤을 때 표 위에 붙는 한 줄 안내 */
.adp-pub-list-note { margin: 0 2px 6px; font-size: 10.5px; font-weight: 400; color: #6b7280; }
/* 제외한 직거래 건수 — 실거래 박스와 같은 규격 */
.adp-pub-direct {
  display: inline-flex; align-items: center; justify-content: center; gap: 3px;
  flex: 1 1 auto; min-width: 0;
  box-sizing: border-box; height: 26px; padding: 0 10px;
  border: 1px solid #f0d2d2; border-radius: 8px; background: #fff;
  font-size: 11.5px; font-weight: 400; color: #b45309; line-height: 1; white-space: nowrap;
  cursor: pointer;
}
.adp-pub-direct strong { font-weight: 800; color: #b45309; }
.adp-pub-update { font-size: 9.5px; font-weight: 400; color: #9ca3af; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* 직거래 목록 */
.adp-pub-direct-list { margin-top: 8px; }
.adp-pub-direct-note { margin: 0 2px 6px; font-size: 10.5px; font-weight: 400; color: #b45309; }
.adp-pub-direct:disabled { opacity: 0.5; cursor: default; }
.adp-pub-toggle {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  flex: 1 1 auto; min-width: 0;
  box-sizing: border-box; height: 26px; padding: 0 10px;
  border: 1px solid #d5dbe6; border-radius: 8px; background: #f5f7fb;
  font-size: 11.5px; font-weight: 400; color: #4b5563; line-height: 1;
  white-space: nowrap; cursor: pointer;
}
.adp-pub-toggle strong { font-weight: 800; color: #111827; }
.adp-chev.sm { width: 15px; height: 15px; }
.adp-pub-search {
  border: none; border-radius: 8px; background: #1d4ed8; color: #fff;
  padding: 9px 10px; font-size: 14px; font-weight: 800; cursor: pointer;
  display: inline-flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
}
.adp-pub-search:disabled { opacity: 0.6; }
.adp-pub-search:active { background: #1e40af; }

.adp-trade-head-meta {
  margin-left: auto; margin-right: 6px; min-width: 0;
  display: flex; flex-wrap: wrap; justify-content: flex-end;
  align-items: baseline; gap: 2px 7px;
  font-size: 10.5px; line-height: 1.35; text-align: right;
}
.adp-trade-head-meta.row {
  margin-left: 2px; margin-right: 0; justify-content: flex-start;
  text-align: left; font-size: 13.8px; padding: 3px 0 4px;
}
.adp-hm-pair { display: inline-flex; align-items: baseline; gap: 3px; white-space: nowrap; }
.adp-trade-head-meta small { color: #6b7280; font-weight: 400; }
.adp-trade-head-meta strong { color: #2b6df3; font-weight: 800; }
.adp-trade-type { font-weight: 500; }
/* 비행기가 붙는 줄과 안 붙는 줄(월세)의 글자가 같은 자리에 서게 — 빈 줄도 같은 폭을 비운다 */
.adp-send-gap { display: inline-block; width: 17px; padding-right: 4px; }
/* 머리줄 '구분'도 비행기 자리만큼 밀어 아래 매매·전세 글자와 한 줄로 세운다 */
.adp-trade-table th.adp-trade-kind { padding-left: 25px; }
.adp-trade-type.tt-buy { color: #2b6df3; }
.adp-trade-type.tt-jeon { color: #16a34a; }
.adp-trade-type.tt-wol { color: #ea580c; }

.adp-pub-filter {
  background: #fafafa; border: 1px solid #e5e7eb; border-radius: 8px;
  padding: 10px; margin: 6px 0 8px;
  display: flex; flex-direction: column; gap: 6px;
}
.adp-pub-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; align-items: center; }
.adp-pub-cell {
  display: flex; align-items: center; gap: 6px; min-width: 0;
  font-size: 11.5px; color: #374151; font-weight: 600;
}
.adp-pub-cell.wide { grid-column: 1 / 2; }
.adp-pub-cell > span { flex: 0 0 auto; min-width: 50px; font-size: 11px; }
.adp-pub-input {
  flex: 1 1 auto; min-width: 0;
  border: 1px solid #e5e7eb; border-radius: 999px;
  padding: 6px 10px; font-size: 12px; color: #111827;
  background: #fff; outline: none;
}
.adp-pub-input.small { flex: 0 0 auto; width: 84px; max-width: 84px; }
/* 면적 입력칸 옆 '평' — 칸 안에 붙여 둔다.
   '.adp-pub-cell > span' 보다 자세히 적어야 폭 규칙을 덮어쓸 수 있다 */
.adp-pub-cell > .adp-pub-unit {
  display: flex; align-items: center; gap: 3px;
  flex: 1 1 0; min-width: 0;
}
.adp-pub-unit .adp-pub-input { flex: 1 1 0; width: 100%; min-width: 0; }
.adp-pub-unit > em { flex: 0 0 auto; min-width: 0; font-style: normal; font-size: 11px; font-weight: 700; color: #6b7280; }
/* 최소/최대면적·건축년도 드롭다운 — 선택값을 칸 가운데에 */
select.adp-pub-input { text-align: center; text-align-last: center; }
select.adp-pub-input option { text-align: center; }
.adp-pub-cell.wide > .adp-pub-tilde { padding: 0 6px; }
.adp-pub-cell.wide { justify-content: flex-start; }
/* 시작일·종료일·기간 버튼은 한 줄에 */
.adp-pub-row.dates { display: flex; flex-wrap: nowrap; align-items: center; gap: 5px; }
.adp-pub-row.dates .adp-pub-cell { flex: 1 1 0; min-width: 0; gap: 3px; }
.adp-pub-row.dates .adp-pub-cell > span { min-width: 0; font-size: 11px; }
.adp-pub-row.dates .adp-pub-input { min-width: 0; padding: 5px 2px; font-size: 10.5px; }
.adp-pub-input:focus { border-color: #2b6df3; }
.adp-pub-tilde { flex: 0 0 auto; padding: 0 4px; color: #6b7280; }
.adp-pub-reset {
  border: 1px solid #d1d5db; background: #fff;
  border-radius: 8px; padding: 6px 12px;
  font-size: 11.5px; font-weight: 700; color: #374151; cursor: pointer;
  white-space: nowrap;
}

.adp-pub-table-wrap { position: relative; }
/* 표를 접은 채 머리글 드롭다운을 열면 목록이 카드 밖으로 나가 잘려 보인다 — 열려 있는 동안만 자리를 만든다 */
.adp-pub-table-wrap.dd-open { min-height: 400px; }
.adp-pub-table { table-layout: fixed; }
.adp-pub-table th, .adp-pub-table td { font-size: 11px; padding: 8px 4px; vertical-align: middle; text-align: left; }
.adp-pub-table th { font-size: 10.5px; }
/* 머리글과 값은 칸마다 같은 들여쓰기를 쓴다 — 서로 다르면 줄이 어긋나 보인다 */
.adp-pub-table th:nth-child(4), .adp-pub-table td:nth-child(4) { padding-left: 9px; }
.adp-pub-table th:nth-child(5), .adp-pub-table td:nth-child(5) { padding-left: 3px; }
.adp-pub-table th:nth-child(6), .adp-pub-table td:nth-child(6) { padding-left: 12px; }
/* 머리글 글자만 자른다. th 를 자르면 드롭다운 목록까지 함께 잘려 안 보인다 */
.adp-pub-table th { overflow: visible; }
.adp-pub-th { max-width: 100%; min-width: 0; }
.adp-pub-th > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.adp-pub-th { position: relative; display: inline-flex; align-items: center; gap: 1px; white-space: nowrap; }
.adp-pub-th > span { white-space: nowrap; }
.adp-pub-th-btn {
  border: none; background: transparent; cursor: pointer;
  font-size: 8px; color: #9ca3af; padding: 1px 1px;
}
.adp-pub-th-btn.active { color: #2b6df3; }
.adp-pub-dd {
  position: absolute; top: 100%; left: 0;
  z-index: 50;
  list-style: none; margin: 4px 0 0; padding: 0;
  background: #fff; border: 1px solid #e5e7eb; border-radius: 8px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18);
  width: 100%; min-width: 200px; max-width: 90vw; max-height: 380px;
  overflow-y: auto;
}
/* For right-side columns, anchor the dropdown to the right edge so it stays inside the table */
.adp-pub-table th:nth-child(n+4) .adp-pub-dd { left: auto; right: 0; }
.adp-pub-dd-actions {
  position: sticky; top: 0;
  display: flex; flex-wrap: wrap; gap: 6px;
  padding: 6px;
  background: #fff;
  border-bottom: 1px solid #e5e7eb;
  z-index: 1;
}
.adp-pub-dd-actions button {
  flex: 1 1 auto;
  border: 1px solid #e5e7eb; background: #f9fafb; border-radius: 6px;
  padding: 8px 6px; font-size: 12px; color: #374151; cursor: pointer;
  white-space: nowrap;
}
.adp-pub-dd-actions .adp-pub-dd-apply {
  background: #2b6df3; border-color: #2b6df3; color: #fff; font-weight: 700;
}
.adp-pub-dd-item {
  display: flex; align-items: center; gap: 6px;
  padding: 6px 8px; cursor: pointer;
  font-size: 11.5px; color: #111827;
}
.adp-pub-dd-item:hover { background: #f3f6fc; }
.adp-pub-dd-item input[type="checkbox"] { flex: 0 0 auto; }
.adp-pub-empty-row { text-align: center; color: #9ca3af; font-size: 12px; padding: 24px 8px; }
/* 돈이 나가는 순서 — 표의 값을 '언제 얼마' 로 다시 묶어 보여 주는 칸 */
.adp-cash {
  margin-top: 14px; padding: 16px 14px 18px;
  border: 1px solid var(--line); border-radius: 12px;
  background: color-mix(in srgb, var(--bg-card) 94%, var(--bg-soft));
}
.adp-cash h3 {
  margin: 0 0 14px; display: flex; flex-direction: column; gap: 4px;
  font-size: 14px; font-weight: 800; color: var(--text-primary);
}
.adp-cash h3 small { font-size: 11px; font-weight: 500; color: var(--text-muted); }
.adp-cash-step + .adp-cash-step { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--line); }
.adp-cash-head { display: flex; align-items: flex-start; gap: 8px; }
.adp-cash-head i {
  flex: none; width: 16px; height: 16px; margin-top: 1px; border-radius: 4px;
  background: var(--text-primary); color: var(--bg-card);
  font-style: normal; font-size: 10px; font-weight: 800;
  display: inline-flex; align-items: center; justify-content: center;
}
.adp-cash-when {
  flex: 1 1 auto; min-width: 0; font-size: 12.5px; font-weight: 700;
  color: var(--text-primary); word-break: keep-all;
}
.adp-cash-head b { flex: none; font-size: 13px; font-weight: 800; color: var(--text-primary); }
.adp-cash-note { margin: 4px 0 0 24px; font-size: 11px; color: var(--text-muted); }
.adp-cash-row {
  display: flex; align-items: baseline; gap: 10px; margin: 7px 0 0 24px;
  font-size: 11.5px; color: var(--text-secondary);
}
.adp-cash-row span { flex: 1 1 auto; min-width: 0; word-break: keep-all; }
.adp-cash-row b { flex: none; font-weight: 600; color: var(--text-primary); }
.adp-cash-row.big { margin-left: 0; font-size: 12.5px; font-weight: 700; }
.adp-cash-row.big b { font-weight: 800; }
.adp-cash-total {
  display: flex; align-items: baseline; gap: 10px;
  margin-top: 16px; padding-top: 14px; border-top: 1.5px solid var(--text-primary);
  font-size: 13px; font-weight: 800; color: var(--text-primary);
}
.adp-cash-total span { flex: 1 1 auto; }
.adp-cash-total b { color: #e8650f; font-size: 14px; }
.adp-cash-later {
  margin: 18px 0 10px; font-size: 11px; color: var(--text-muted);
}

/* 웹 권리분석 탭 — 글자는 14 아래로 내려가지 않는다 (웹만, 앱은 그대로).
   카드 제목 16 · 카드 안 작은 제목 14 는 위에서 정한다. ▾ 같은 기호는 글이 아니라 그대로 둔다 */
.adp-tab-rights :is(
  .adp-doc-box, .adp-doc-pdf-tag, .adp-ai-missing, .adp-base-row .quad-v small, .adp-diag-sum,
  .adp-rights-table th, .adp-rights-table td, .adp-rights-table td small,
  .adp-registry-table th, .adp-registry-table td, .adp-table .adp-desc, .adp-plan-err,
  .adp-empty.sm, .adp-empty.one, .adp-rdoc-task, .adp-rdoc-input, .adp-rdoc-label,
  .adp-rdoc-survey .adp-rdoc-input, .adp-rdoc-survey .adp-date-btn, .adp-rdoc-survey .adp-agency-trigger .txt,
  .adp-rdoc-multi .adp-agency-trigger, .adp-rcase-item small, .adp-rcheck-table td,
  .adp-agency-trigger, .adp-agency-option, .adp-toggle .on,
  .adp-doc-in .adp-input, .adp-diag-k, .adp-evict-text, .adp-tn-date, .adp-doc-old, .adp-pill, .adp-desc, .adp-diag-list
) { font-size: 14px; }
/* 웹 권리분석 탭 글자 단계 — 카드 제목 16 · 카드 안 작은 제목 16 · 그 밖의 글은 모두 14 (14 아래는 없다) */
.adp-tab-rights :is(
  .adp-table, .adp-table .b, .adp-registry-table th, .adp-registry-table td,
  .adp-base-row dt, .adp-base-row dd, .adp-base-row.quad dt, .adp-base-row .quad-v, .adp-base-row .quad-v strong,
  .adp-base-row dd.stack span, .adp-base-tenant .adp-base-row dt, .adp-base-tenant .adp-base-row dd span,
  .adp-base-row dd.adp-tn-dates, .adp-base-warn, .adp-note-toggle, .adp-empty,
  .adp-rcheck-table td, .adp-rcheck-label strong, .adp-cl-table .adp-rcheck-label strong, .adp-cl-table .adp-rcheck-desc,
  .adp-rcase-banner, .adp-rcase-select, .adp-rcase-item strong,
  .adp-rdoc-input, .adp-rdoc-survey .adp-rdoc-input, .adp-rdoc-survey .adp-date-btn,
  .adp-rdoc-survey .adp-agency-trigger .txt, .adp-rdoc-multi .adp-agency-trigger, .adp-agency-trigger, .adp-agency-option,
  .adp-rights-wide th, .adp-rights-wide td, .adp-rights-date, .adp-reg-pdf th, .adp-reg-pdf td,
  .adp-base-row dd strong, .adp-base-tenant .adp-base-row dd strong
) { font-size: 14px; }
.adp-tab-rights :is(
  .adp-base-note, .adp-sub-note:not(.adp-rows-cap), .adp-warn-banner, .adp-table .adp-desc,
  .adp-base-row .quad-v small, .adp-rcase-item small, .adp-rdoc-label, .adp-rdoc-task, .adp-empty.sm, .adp-empty.one
) { font-size: 14px; }
/* ===== 웹 입찰가산정 새화면(D안) — 왼쪽 입력 · 오른쪽 안 탭 + 남색 계산판 ===== */
/* 웹 머리 줄 — 제목 바로 옆 자동계산, 이어서 날짜. 오른쪽 끝으로는 표 −/＋ · 새화면/클래식이 밀려 간다 */
.adp-head-step, .adp-view-seg { margin-left: auto; }
.adp-head-step + .adp-view-seg { margin-left: 0; }
.adp-view-seg ~ .adp-edit-btn { margin-left: 8px; }
.adp-profit-head:has(.adp-head-dates) { justify-content: flex-start; }   /* 웹 — 오른쪽 단추가 빠져 칩 · 날짜가 양끝으로 벌어지지 않게 제목 옆에 모은다 */
.adp-head-dates { display: inline-flex; align-items: center; gap: 14px; margin-left: 10px; }
.adp-head-dates .adp-pd-item { cursor: pointer; }
.adp-pd-item.ro, .adp-pd-item.ro .adp-pd-box { cursor: default; }   /* 입찰일 — 보여 주기만 */
/* 웹 — 안 고르기(A~D안) · 초기화는 머리 줄 오른쪽 끝. 머리 줄은 줄바꿈 없이 한 줄 */
.adp-profit-head:has(.adp-head-plans) { flex-wrap: nowrap; white-space: nowrap; }
.adp-head-plans { margin-left: auto; display: inline-flex; align-items: center; flex: none; }
.adp-head-plans .bida-acts { margin-left: 0; }
.adp-head-step { margin-right: 8px; }
/* (새화면/클래식 바꾸기 단추는 뺐다) */
.adp-view-seg { display: inline-flex; gap: 3px; padding: 3px; margin-right: 6px; border-radius: 9px; background: #e3e8f1; }
.adp-view-seg button { height: 28px; padding: 0 12px; border: 0; border-radius: 7px; background: transparent; font-family: inherit; font-size: 13px; font-weight: 600; color: #4b5563; cursor: pointer; }
.adp-view-seg button.on { background: #fff; color: #1f2a44; font-weight: 800; box-shadow: 0 1px 2px rgba(15, 23, 42, .12); }
/* 웹 입찰가산정 A안 — 요약 카드 넷 + 묶음 목록 */
.bida { display: flex; flex-direction: column; gap: 12px; margin-top: 12px; font-variant-numeric: tabular-nums; }   /* 숫자 폭을 고르게 — 끌어서 값이 바뀌어도 칸이 들썩이지 않게 */
.bida-kpi .sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }   /* 설명은 한 줄 — 두 줄로 꺾이면 카드 높이가 오르내렸다 */
.bida-sum { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
/* 웹 위 상자 — A − B − C = 입찰가(2026-12-12 사용자 시안). 얇게 · 글자 조금 작게, 입찰가만 파랑 */
.bida-eq { display: grid; grid-template-columns: minmax(0, 1fr) 18px minmax(0, 1fr) 18px minmax(0, 1.15fr) 18px minmax(0, 1.2fr); align-items: stretch; }
.bida-eq .bq-op { display: flex; align-items: center; justify-content: center; font-style: normal; font-size: 18px; font-weight: 700; color: #9aa3b2; }
.bida-eq .bq-bx { display: grid; gap: 4px; align-content: start; min-width: 0; padding: 10px 14px; background: #fff; border: 1px solid #e5e9f2; border-radius: 12px; }
.bida-eq .bq-k { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 700; color: #4b5563; white-space: nowrap; }
.bida-eq .bq-v { font-size: 19px; font-weight: 800; text-align: right; color: #111827; font-variant-numeric: tabular-nums; line-height: 30px; white-space: nowrap; }
.bida-eq .bq-v.neg { color: #d64545; }
.bida-eq .bq-r { font-size: 12px; color: #9aa3b2; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bida-eq :is(input.bq-in, .bq-in input) { width: 100%; height: 30px; box-sizing: border-box; padding: 0 10px; border: 1px solid #9db8f5; border-radius: 7px; text-align: right; font: inherit; font-size: 19px !important; font-weight: 800; color: #111827; background: #fff; font-variant-numeric: tabular-nums; }   /* 매도가 칸 글도 옆 상자 금액(19)과 같게(2026-12-12 사용자) */
:is(.bida-eq, .bq1-sub) .bq-chips { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; }   /* 네 칸 같은 폭 — % 적는 칸(안쪽 여백)이 넓어지지 않게(2026-12-13) */
:is(.bida-eq, .bq1-sub) .bq-chips button { flex: 1 1 0; min-width: 0; height: 24px; padding: 0; border: 1px solid #e3e7ee; border-radius: 999px; background: #fff; color: #374151; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
:is(.bida-eq, .bq1-sub) .bq-chips button.on { border-color: #2b6df3; background: #eef4ff; color: #2b6df3; }
:is(.bida-eq, .bq1-sub) .bq-chips button:disabled { opacity: .45; cursor: default; }
:is(.bida-eq, .bq1-sub) .bq-chips .bq-pin { flex: 1 1 0; min-width: 0; font-size: 12px; font-weight: 600; display: flex; align-items: center; gap: 1px; height: 24px; box-sizing: border-box; padding: 0 6px 0 2px; border: 1px solid #2b6df3; border-radius: 999px; background: #eef4ff; }   /* 직접 — % 적는 칸. 폭 · 글자는 옆 칩과 같게 */
:is(.bida-eq, .bq1-sub) .bq-chips .bq-pin input { flex: 1 1 0; min-width: 0; width: 0; height: 100%; padding: 0; border: 0; background: transparent; outline: none; text-align: right; font: inherit; font-size: 12px; font-weight: 600; color: #2b6df3; }
:is(.bida-eq, .bq1-sub) .bq-chips .bq-pin i { font-style: normal; font-size: 12px; font-weight: 600; color: #2b6df3; }
.bida-eq .bq-bx.bid { background: #eef4ff; border-color: #9db8f5; }
/* C 목표 순이익 — 중요해서 연한 장밋빛(수익 상자 예상 매도가 줄과 같은 #fff6f4 바탕), 글은 차분한 붉은 갈색(2026-12-12 사용자 '너무 빨간색 말고') */
.bida-eq .bq-bx.goal { background: #fff6f4; border-color: #f3c9bf; }
.bida-eq .bq-bx.goal .bq-k { color: #b4472f; }
.bida-eq .bq-bx.goal .bq-v:not(.neg) { color: #a63d28; }
:is(.bida-eq .bq-bx.goal, .bq1-sub) .bq-chips button { border-color: #f1d3cb; }
:is(.bida-eq .bq-bx.goal, .bq1-sub) .bq-chips button.on { border-color: #d9654c; background: #fff; color: #b4472f; }
.bida-eq .bq-bx.goal input.bq-in { border-color: #e9a594; }
.bida-eq .bq-bx.bid .bq-k { color: #2b6df3; }
.bida-eq .bq-vrow { display: flex; align-items: center; justify-content: flex-end; gap: 10px; min-width: 0; }
.bida-eq .bq-bx.bid .bq-v { font-size: 21px; color: #2b6df3; }
.bida-eq .bq-foot { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; min-width: 0; }   /* 금액 아래 한 줄 — 왼쪽 % · 오른쪽 설명(2026-12-12 사용자) */
.bida-eq .bq-foot .bq-r { min-width: 0; }
.bida-eq .bq-bar { align-self: stretch; width: 1px; background: #d6dbe4; }
.bida-eq .bq-bx.bid .bq-bar { background: #9db8f5; }
.bida-eq .bq-bx:not(.bid) .bq-pct b { color: #374151; }
.bida-eq .bq-pct { font-size: 12px; color: #6b7280; white-space: nowrap; font-variant-numeric: tabular-nums; }
.bida-eq .bq-pct b { font-weight: 700; color: #2b6df3; }
.bida-kpi { display: flex; flex-direction: column; gap: 6px; min-width: 0; padding: 20px 22px; background: #fff; border: 1px solid #e5e9f2; border-radius: 14px; }
.bida-kpi .lab, .bida-kpi .sub { font-size: 14px; color: #4b5563; }
.bida-kpi strong { font-size: 26px; font-weight: 800; letter-spacing: -0.5px; color: #111827; white-space: nowrap; }
.bida-kpi strong small { margin-left: 4px; font-size: 15px; font-weight: 700; }
.bida-h .bida-plan { margin-left: 6px; color: #2b6df3; font-weight: 800; }   /* 입찰정보 제목 옆 안 이름 */
.bida-kpi.k-bid { background: #f5f8ff; border-color: #dbe5fa; }    /* 내비게이터 세 칸 — 살짝 다른 색(입찰가 파랑 · 매도가 초록 · 실투자금 주황, 2026-11-13 사용자) */
.bida-kpi.k-sale { background: #f4fbf7; border-color: #d4ecdd; }
.bida-kpi.k-cash { background: #fffaf3; border-color: #f2e3cb; }
.bida-kpi.navy { background: #1f2a44; border-color: #1f2a44; }
.bida-kpi.navy .lab { color: #c9d3ea; }
.bida-kpi.navy strong { color: #fff; }
.bida-kpi.navy strong.neg { color: #ff9b9b; }
.bida-kpi .sub.rate { color: #9fe0b8; font-weight: 700; }
.bida-kpi .sub.rate.neg { color: #ff9b9b; }
.bida-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; align-items: start; }
.bida-col { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.bida-card { min-width: 0; padding: 20px 24px; background: #fff; border: 1px solid #e5e9f2; border-radius: 14px; }
/* 접기 — 상자 오른쪽 위 단추, 나란한 두 상자를 같이. 접으면 맨 위 줄(· 막대) · 합계 줄만 남는다(2026-12-12 사용자) */
.bida-card { position: relative; }
.bida-fold { position: absolute; top: 14px; right: 12px; z-index: 2; width: 26px; height: 26px; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: 1px solid #e3e7ee; border-radius: 7px; background: #fff; color: #6b7280; cursor: pointer; }
.bida-fold:hover { background: #f3f5f9; color: #111827; }
.bida-card.folded > :not(.bida-h, .bida-hrow, .bida-fold, .fk) { display: none !important; }
.bida-card.folded > .bx-row.fk:not(.sum) { border-bottom: 0; }   /* 접힌 상자 끝 줄 밑선만 뺀다 — 노란 합계 상자는 테두리라 그대로(2026-12-12 아래 테두리가 빠졌다) */
.bida-formula.folded dl.fk > :not(:nth-last-child(-n + 2)) { display: none !important; }
.bida-auto { position: relative; }
.bida-auto.folded > :not(.bida-h, .bida-fold) { display: none !important; }   /* 자동 적용 항목은 접으면 제목만 */
.bida-auto.folded > .bida-h, .bida-card.folded > .bida-h:nth-last-child(1) { margin-bottom: 0; }
.bida-h { padding-right: 34px; }   /* 오른쪽 위 접기 단추 자리 */
/* 앱(폰) — 웹과 같은 꼴을 한 줄로(2026-12-13 사용자 '웹을 기본으로 앱에') */
.bida.app-new .bida-grid { grid-template-columns: minmax(0, 1fr); }
.bida.app-new { margin-bottom: 12px; }
/* 앱 위 상자 1안 — 넷 한 줄(시안 그대로: 상자 꼴 · 색은 웹과 같게, 금액 12 · 입찰가 13) */
.bq1 { display: grid; grid-template-columns: minmax(0, 1fr) 10px minmax(0, 1fr) 10px minmax(0, 1fr) 10px minmax(0, 1.15fr); align-items: stretch; }
.bq1 .op { display: flex; align-items: center; justify-content: center; font-style: normal; font-size: 12px; font-weight: 700; color: #9aa3b2; }
.bq1-bx { display: grid; gap: 2px; align-content: start; min-width: 0; padding: 6px 5px; background: #fff; border: 1px solid #e5e9f2; border-radius: 8px; }
.bq1-bx .k { font-size: 11px; font-weight: 700; color: #4b5563; white-space: nowrap; }
.bq1-bx .v { font-size: 12px; font-weight: 800; letter-spacing: -0.3px; text-align: right; color: #111827; white-space: nowrap; }
.bq1-bx .v.neg { color: #d64545; }
.bq1-bx input.v { width: 100%; min-width: 0; box-sizing: border-box; height: 20px; padding: 0 3px; border: 1px solid #e9a594; border-radius: 5px; background: #fff; font-family: inherit; }
.bq1-bx.goal { background: #fff6f4; border-color: #f3c9bf; } .bq1-bx.goal .k { color: #b4472f; } .bq1-bx.goal .v:not(.neg) { color: #a63d28; }
.bq1-bx.bid { background: #eef4ff; border-color: #9db8f5; } .bq1-bx.bid .k, .bq1-bx.bid .v { color: #2b6df3; } .bq1-bx.bid .v { font-size: 13px; }
.bq1-sub { display: flex; align-items: center; gap: 6px; margin-top: 6px; }
.bq1-sub .lab { font-size: 11px; font-weight: 700; color: #b4472f; white-space: nowrap; }
.bq1-sub .bq-chips { flex: 1 1 auto; min-width: 0; }
.bq1-sub .pct { font-size: 11px; color: #6b7280; white-space: nowrap; }
.bq1-sub :is(.adp-field-mark, .bida-ok) { flex: 0 0 auto; white-space: nowrap; }   /* 위 네 칸 상자와 아래 클래식 표 사이 틈(2026-12-13 사용자 '너무 바싹') */
.adp-cash { position: relative; }
.adp-cash > h3 { padding-right: 34px; }
.adp-cash > .bida-fold { top: 10px; right: 8px; }
.adp-cash.folded > :not(h3, .bida-fold, .adp-cash-total) { display: none !important; }   /* 접으면 제목 · 필요한 내 돈 합계만 */
.app-bida-low .bida-fold { top: 10px; right: 8px; }
.bida.app-new .bida-card { padding: 14px 12px; border-radius: 12px; }
.bida.app-new .bida-auto { padding: 14px 12px; }
.bida.app-new .bida-fold { top: 10px; right: 8px; }
.bida.app-new .bx-row { grid-template-columns: auto minmax(0, 1fr) 60px 114px; column-gap: 6px; min-height: 40px; font-size: 13px; }
.bida.app-new .bx-row .bx-f, .bida.app-new .bx-row :deep(.bx-f) { font-size: 14px !important; padding: 0 6px; }
.bida.app-new .bx-f.pct { width: 52px; }
.bida.app-new .bx-k .bx-kd { display: block; margin: 1px 0 0; font-size: 11px; }   /* 신건 · 진행 날짜는 이름 아래 줄 — 한 줄에 두면 금액이 칸 밖으로 밀렸다 */
.bida.app-new .bx-row.wide { grid-template-columns: auto 0 minmax(0, 1fr) 114px; }
.bida.app-new .bx-row.wide .bx-d { visibility: hidden; }   /* 사업소득세 — 세율 · 공제 두 칸이 설명 자리까지 쓴다 */
.bida.app-new .bida-h small { display: block; margin: 3px 0 0; font-size: 12px; }
.bida.app-new .bida-cash .bidc-step { grid-template-columns: 92px 1fr auto; padding: 10px 8px; }   /* 계산 공식은 맨 아래 수익률만 */
.bida-h { margin: 0 0 8px; font-size: var(--title-fs, 16px); font-weight: 800; color: #111827; }
.bida-h small { margin-left: 10px; font-size: 14px; font-weight: 400; color: #6b7280; }
.bida-hrow { display: flex; align-items: baseline; margin-bottom: 8px; }
.bida-hrow .bida-h { margin: 0; }
.bida-hrow .hint { margin-left: auto; font-size: 14px; color: #6b7280; }
/* % 칸은 오른쪽 금액 칸(200) 바로 왼쪽 한 세로줄 — 입찰정보 · 수익 · 비용 모두 같은 자리 */
@media (max-width: 1100px) {
  .bida-sum { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .bida-grid { grid-template-columns: 1fr; }
}
/* 입찰정보 · 수익 · 비용 줄 — 클래식 표처럼 항목 | 설명(오른쪽 맞춤) | 비중 | 금액 네 칸. 고치는 칸은 모두 같은 상자, 보기만 하는 값은 상자 없이 같은 자리.
   비중 칸은 금액 칸에 붙여(오른쪽 맞춤 · 84) 설명이 넓게 쓴다 — 감정가 · 최저가 줄 이름 옆에 기일이 들어간다. 세율 − 공제 줄만 넓게(.wide) */
.bx-row { display: grid; grid-template-columns: auto minmax(0, 1fr) 84px 132px; align-items: center; column-gap: 10px; min-height: 44px; border-bottom: 1px solid #f0f2f7; font-size: 14px; color: #111827; }
.bx-row.last { border-bottom: 0; }
/* 감정가 · 지난 회차는 흐리게(굵기 없이 회색), 이번 회차 최저가만 파랑 — 어느 값으로 입찰하는지 헷갈리지 않게(2026-12-12 사용자) */
.bx-row.was .bx-f.ro { font-weight: 400 !important; color: #9aa3b2 !important; }
.bx-row.cur .bx-f.ro { color: #2b6df3 !important; }
.bx-row.was .bx-k, .bx-row.was .bx-kd { color: #9aa3b2 !important; }
.bx-row.cur .bx-kl { font-weight: 700; color: #111827; }   /* 마지막(이번) 차수 이름도 선명하게 */
.bx-k { white-space: nowrap; color: #374151; }
.bx-k label { cursor: pointer; }
.bx-no { display: inline-block; width: 24px; font-style: normal; font-size: 12px; font-weight: 700; color: #9aa3b2; }
.bx-d { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: right; font-size: 12px; color: #9aa3b2; }
.bx-p { display: inline-flex; align-items: center; gap: 3px; justify-self: end; white-space: nowrap; }
.bx-row.wide { grid-template-columns: auto minmax(0, 1fr) 162px 132px; }
.bx-k .bx-kl { display: inline-block; min-width: 5.6em; }   /* 감정가 · 최저가(N차) 이름 폭을 같게 — 신건 · 진행 날짜가 한 세로줄에서 시작한다 */
.bx-k .bx-kd { margin-left: 8px; font-size: 12px; font-weight: 400; color: #6b7280; }   /* 감정가 · 최저가 줄의 기일(신건 · 진행) */
.bx-k .bx-past { display: grid; gap: 2px; margin: 4px 0 6px; }   /* 감정가 줄 밑 지난 회차 — 차수 이름 폭을 위 줄과 같게, 날짜가 신건 날짜와 한 세로줄 */
.bx-k .bx-past small { font-size: 12px; color: #6b7280; }
.bx-k .bx-past .bx-kl { min-width: 78.4px; margin-right: 8px; }   /* 위 줄 이름 칸(5.6em × 14px)과 같은 폭 */
.bx-k .bx-past b { margin-left: 8px; font-weight: 600; color: #374151; }
.bx-p i { font-style: normal; font-size: 12px; color: #6b7280; }
.bx-minus { font-style: normal; margin: 0; color: #6b7280; }
.bx-a { min-width: 0; text-align: right; }
.bida .bx-f, .bida :deep(.bx-f) { box-sizing: border-box; height: 30px; padding: 0 9px; border: 1px solid #dfe4ec; border-radius: 6px; background: #fff; font-family: inherit; font-size: 16px; font-weight: 600; color: #111827; text-align: right; }   /* 웹 입력칸은 16 으로 고정돼 있다 — 보기만 하는 값도 16 으로 맞춘다 */
.bida .bx-f:focus, .bida :deep(.bx-f:focus) { outline: none; border-color: #2b6df3; box-shadow: 0 0 0 2px rgba(43, 109, 243, .12); }
.bida .bx-f.pct { width: 64px; }
.bida .bx-f.ded { width: 58px; padding: 0 6px; }
.bida .bx-f.pct.rate { width: 52px; }   /* 세율은 정수 — 공제 칸이 같은 줄에 들어가게 좁힌다 */
.bida :deep(.bx-f.amt), .bida .bx-f.amt { width: 100%; }
.bida .bx-f.ro { display: inline-flex; align-items: center; justify-content: flex-end; border-color: transparent; background: transparent; font-weight: 600; }
.bida .bx-f.ro.neg { color: #d64545; }
.bx-row.hi { margin: 0 -12px; padding: 0 12px; border-bottom: 1px solid transparent; border-radius: 8px; }
.bx-row.hi .bx-k { font-weight: 800; color: #1f2a44; }
.bx-row.hi.bid { background: #fff6f4; }   /* 입찰가 줄도 예상 매도가 줄과 같은 빨강 꼴(2026-11-17 사용자) */
.bx-row.hi.bid .bx-k { color: #9a3412; }
.bx-row.hi.sale { background: #fff6f4; }
.bx-row.hi.sale .bx-k { color: #9a3412; }
.bida :deep(.bx-f.amt.big) { height: 34px; font-size: 16px; font-weight: 800; color: #1f2a44; }
.bx-row.hi.sale :deep(.bx-f.amt.big), .bx-row.hi.bid :deep(.bx-f.amt.big), .bx-row.hi.goal :deep(.bx-f.amt.big) { color: #9a3412; }
.bx-row.hi.goal { background: #fff6f4; }   /* 목표 순이익도 예상 매도가 줄과 같은 빨강 굵은 꼴(2026-12-01 사용자) */
.bx-row.hi.goal .bx-k { color: #9a3412; }
.bx-slide.goal input[type='range'] { accent-color: #c2410c; }
.bx-slide { box-sizing: border-box; height: 88px; display: flex; flex-direction: column; justify-content: center; gap: 8px; padding: 0; border-bottom: 1px solid #f0f2f7; }   /* 줄 두 칸(44 × 2) — 아래 줄들이 한 칸 격자에 그대로 놓인다 */
.bx-slide input[type='range'] { width: 100%; margin: 0; accent-color: #2b6df3; cursor: pointer; }
.bx-slide.sale input[type='range'], .bx-slide.bid input[type='range'] { accent-color: #c2410c; }
.bx-slide.low input[type='range'] { accent-color: #d64545; }   /* 최저가 바닥 · 최저가 미만 */
.bx-slide .lab.warn { justify-content: center; color: #d64545; font-weight: 600; }
.bx-slide .lab { display: flex; justify-content: space-between; margin-top: 0; font-size: 12px; color: #6b7280; }
.bx-row.net { border-bottom: 1px solid #f0f2f7; }   /* 세후 순이익도 흰 바탕 한 줄 — 수익률 칩만 붙인다 */
.bx-row.net .bx-k { font-weight: 800; }
.bx-row.net .rate { padding: 2px 8px; border-radius: 6px; background: #e7f6ee; font-size: 12px; font-weight: 700; color: #1f7a4a; }
.bx-row.net .rate.neg { background: #fdecec; color: #c0392b; }
.bx-row.net .bx-f.ro { font-weight: 800; }
.bx-row.net { border-bottom: 0; }   /* 세후 순이익 밑 선은 뺀다 — 수익 상자 끝이 바로 붙게(2026-12-12 사용자) */
.bx-row.net .bx-d { grid-column: 2 / 4; } .bx-row.net .bx-p { display: none; }   /* '실투자금 대비 수익률' 칩이 잘리지 않게 % 칸 자리까지 쓴다(2026-12-12) */
.bx-row.goal { border-bottom: 0; }
.bx-row.sum { box-sizing: border-box; max-width: 100%; min-height: 48px; margin: 8px 0 0; padding: 0 0 0 11px; border: 1px solid #f3e1a6; border-radius: 8px; background: #fffaeb; }
.bx-row.sum .bx-k { font-weight: 800; color: #854d0e; }
.bx-row.sum .bx-d { color: #a16207; }
.bx-row.sum .bx-f.ro { font-size: 16px; font-weight: 800; color: #854d0e; }   /* 개인소득세율 숫자(16)와 같은 크기 — 17 이면 좁은 칸에서 노란 상자 테두리가 잘렸다(2026-12-12 사용자) */
/* 필요경비합계 · 필요한 내 돈 합계 상자 — 좌우 끝을 위 줄(광고비 칸 끝)과 같은 선에(2026-12-12 사용자). 매도가 대비 % 는 위 % 칸과 같은 세로줄에 작게 */
.bx-row.sum .bx-sp { font-size: 12px; font-weight: 600; color: #a16207; font-variant-numeric: tabular-nums; }
.bida-taxr .bx-row { min-height: 34px; }
.bida-right .bida-taxr { display: flex; flex-direction: column; }
.bida-right .bida-taxr .bx-row { flex: 1 1 auto; }   /* 참고표는 촘촘히 — 옆 입찰정보 상자 높이에 가깝게 */
.bida-taxr .bx-row.cur { margin: 0 -12px; padding: 0 12px; border-radius: 8px; background: #f5f8ff; }
.bida-taxr .bx-row.cur .bx-k, .bida-taxr .bx-row.cur .bx-f.ro { font-weight: 800; color: #1f2a44; }
.bida-taxr .cur-chip { padding: 2px 8px; border-radius: 6px; background: #2b6df3; font-size: 12px; font-weight: 700; color: #fff; }
.bida-formula dl { margin: 0; display: grid; grid-template-columns: 96px minmax(0, 1fr); column-gap: 12px; }
.bida-formula dt, .bida-formula dd { padding: 7px 0; border-bottom: 1px solid #f0f2f7; }
.bida-formula dt:nth-last-of-type(1), .bida-formula dd:last-child { border-bottom: 0; }
.bida-formula dt { font-size: 14px; font-weight: 700; color: #374151; }
.bida-formula dt small { display: block; margin-top: 2px; font-size: 12px; font-weight: 400; color: #9aa3b2; }
.bida-formula dd { margin: 0; display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.bida-formula dd em { font-style: normal; font-size: 13px; color: #6b7280; }
.bida-formula dd span { font-size: 13px; color: #374151; overflow-wrap: anywhere; }
.bida-formula dd b { font-weight: 800; color: #1f2a44; }
.bida-auto.wide { grid-column: 1 / -1; }
.bida-low { align-items: start; }   /* 맨 아래 두 칸 다 */
.bida-auto { padding: 16px 20px; border: 1px solid #e3e8f0; border-radius: 14px; background: #f7f9fc; }
.bida-auto .bida-h { margin-bottom: 8px; font-size: 15px; }
.bida-auto ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; font-size: 13px; color: #4b5563; }
.bida-auto .todo { margin: 10px 0 0; font-size: 12px; color: #9aa3b2; }
.bida-right { align-self: start; min-width: 0; }   /* 따라오지 않는다 — 왼쪽과 함께 스크롤(따라오면 보기 불편했다) */
.bida-cash .bidc-step { grid-template-columns: 110px 1fr auto; row-gap: 3px; padding: 10px 16px; }   /* 반 폭 — 때 칸을 줄이고 위아래도 촘촘히 */
.bida-cash .bidc-later.boxed { margin-top: 12px; }
/* 필요한 내 돈 합계 — 왼쪽 필요경비합계 줄과 같은 크기(높이 48 · 글 14 / 금액 17 · 모서리 8 · 양옆 -12) */
.bida-cash .bidc-cashsum { min-height: 48px; box-sizing: border-box; margin: 12px 0 0; padding: 0 11px; border: 1px solid #fed7aa; border-radius: 8px; }
.bida-cash .bidc-cashsum span { font-size: 14px; }
.bida-cash .bidc-cashsum b { font-size: 16px; }   /* 필요경비합계 금액(16)과 같게 */
/* 단계 사이는 촘촘히 — 남는 높이는 아래 계산 공식이 채운다 */
.bida-cash .bidc-steps { gap: 8px; }
.bida-cash .bidc-step > b:not(#_) { font-size: 15px; font-weight: 700; }
.bida-cash .bidc-step .row { white-space: nowrap; gap: 8px; } .bida-cash .bidc-step .row em { white-space: normal; min-width: 0; }   /* 금액이 '원' 앞에서 꺾이지 않게 — 긴 이름만 줄바꿈 */   /* 단계 금액은 작게 — 이름(15)과 같은 크기, 합계만 크게(2026-12-12 사용자) */
.bida-right .bida-formula { display: flex; flex-direction: column; }
.bida-right .bida-formula dl { flex: 1 1 auto; align-content: space-between; }
.bida-right { display: flex; flex-direction: column; gap: 12px; }
.bida-low { align-items: stretch; }
.bida-low > .bida-auto { align-self: start; }
.bida-plans { display: flex; align-items: center; gap: 10px; }
.bida-seg { display: inline-flex; gap: 4px; padding: 4px; border-radius: 10px; background: #e3e8f1; }
.bida-seg { align-items: center; }
.bida-seg .bida-plan { display: inline-flex; align-items: center; gap: 0; padding-left: 8px; border-radius: 8px; }
.bida-seg .bida-plan.add { padding-left: 0; }
.bida-seg .bida-plan.on { background: #fff; box-shadow: 0 1px 2px rgba(15, 23, 42, .12); }
.bida-plan-name { height: 34px; padding: 0 16px 0 6px; border: 0; border-radius: 8px; background: transparent; font-family: inherit; font-size: 14px; font-weight: 600; color: #4b5563; cursor: pointer; }
.bida-plan.on .bida-plan-name { color: #1f2a44; font-weight: 800; }
.bida-plan.add .bida-plan-name { padding-left: 16px; color: #9aa3b2; }
.bida-plan-name:disabled { cursor: default; opacity: .5; }
/* 확정 체크 상자 — 체크한 안 하나가 확정 */
.bida-ck { position: relative; display: inline-grid; place-items: center; width: 22px; height: 22px; cursor: pointer; }
.bida-ck input { position: absolute; inset: 0; margin: 0; opacity: 0; cursor: pointer; }
.bida-ck i { display: inline-grid; place-items: center; width: 16px; height: 16px; border: 1.5px solid #b9c2d0; border-radius: 4px; background: #fff; pointer-events: none; }
.bida-ck i svg { width: 10px; height: 10px; color: #fff; opacity: 0; }
.bida-ck:hover i { border-color: #1f7a4a; }
.bida-ck.on i { border-color: #1f7a4a; background: #1f7a4a; }
.bida-ck.on i svg { opacity: 1; }
.bida-ck input:focus-visible + i { box-shadow: 0 0 0 3px rgba(31, 122, 74, .25); }
.bida-okname { min-width: 4.6em; padding: 0 12px 0 10px; font-size: 13px; font-weight: 800; color: #1f7a4a; white-space: nowrap; text-align: center; }   /* 확정 전에도 자리를 지켜 상자 폭이 바뀌지 않게 */
.bida-okname.none { color: #98a2b3; font-weight: 600; }
.bida-ok { margin-left: 6px; padding: 1px 6px; border-radius: 5px; background: #1f7a4a; font-size: 11px; font-weight: 800; color: #fff; vertical-align: 1px; }
.bida-acts { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; }
/* 돈이 나가는 순서(새화면) */
.bidc-steps { display: grid; grid-template-columns: 1fr; gap: 10px; }   /* 단계마다 한 줄 — 이름이 길어 세 칸이면 금액이 꺾였다 */
.bidc-step { display: grid; grid-template-columns: 170px 1fr auto; column-gap: 16px; row-gap: 6px; align-items: baseline; padding: 14px 18px; border: 1px solid #e5e9f2; border-radius: 10px; }
.bidc-step > .row, .bidc-step > .bidc-stepnote { grid-column: 2 / -1; }
.bidc-step .no { grid-column: 1; grid-row: 1; font-size: 14px; font-weight: 800; color: #2b6df3; }
.bidc-step > b { grid-column: 3; grid-row: 1; font-size: 18px; font-weight: 800; color: #111827; text-align: right; }
.bidc-step .what { grid-column: 2; grid-row: 1; font-size: 15px; font-weight: 700; color: #374151; }
.bidc-step .row, .bidc-later .row { display: flex; font-size: 14px; color: #6b7280; }
.bidc-step .row em, .bidc-later .row em { font-style: normal; margin-right: auto; }
.bidc-stepnote { font-size: 14px; color: #9ca3af; }
.bidc-cashsum { display: flex; align-items: center; margin-top: 12px; padding: 14px 18px; border-radius: 10px; background: #fff7ed; }
.bidc-cashsum span { font-size: 15px; font-weight: 800; color: #9a3412; }
.bidc-cashsum b { margin-left: auto; font-size: 18px; font-weight: 800; color: #c2410c; }
.bidc-later { display: flex; flex-direction: column; gap: 6px; margin-top: 12px; }
.bidc-later .lab { font-size: 14px; font-weight: 700; color: #374151; }
.bidc-later.boxed { position: relative; padding: 14px 18px; border: 1px solid #e5e9f2; border-radius: 10px; background: #fff; }   /* 위 단계 카드와 같은 꼴 */
.bidc-later.boxed .lab { color: #2b6df3; font-weight: 800; }

/* ===== 앱 손품+현장 › 시세조사 — 시세분석 아래 참고 호가매물 둘. 웹 손품조사(#sonAskSlot)와 같은 꼴: 제목 · 곁글 한 줄,
   매매호가 · 평당가 · 전용면적 · 주소를 가로 한 줄(폭만 폰에 맞춤), 아래 비고 한 줄(2026-11-09) ===== */
.app-price { display: flex; flex-direction: column; gap: 10px; }
.app-price .son-lowcase { background: #fff; border: 1px solid #e8ecf3; border-radius: 12px; padding: 12px 10px; }
.app-price .son-lowcase .adp-mkt-block-head { display: flex; align-items: center; flex-wrap: nowrap; gap: 4px; margin: 0 0 8px; }
.app-price .son-lowcase .adp-mkt-step { transform: scale(.88); transform-origin: right center; }
.app-price .son-lowcase .adp-mkt-block-head .t { flex: 0 0 auto; display: inline-flex; align-items: center; font-size: 13px; font-weight: 800; color: #111827; white-space: nowrap; }
.app-price .son-lowcase .adp-mkt-block-head .t::before { content: "참고"; display: inline-flex; align-items: center; height: 20px; margin-right: 4px; padding: 0 5px; border-radius: 5px; background: #eef1f8; color: #374151; font-size: 10.5px; font-weight: 800; }
.app-price .son-ask-note { flex: 1 1 auto; min-width: 0; font-size: 10.5px; letter-spacing: -0.3px; font-weight: 400; color: #6b7280; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.app-price .son-lowcase .adp-mkt-step { flex: 0 0 auto; margin-left: auto; }
.app-price .son-lowcase .adp-mkt-cells + .adp-mkt-block-head { margin-top: 14px; }
/* 가로 한 줄 넷 — 주소 칸을 가장 넓게(웹 .9 · .75 · .75 · 2.4 를 폰 폭에 맞춰) */
.app-price .son-lowcase .adp-mkt-cells.c4 { grid-template-columns: minmax(0, 1.05fr) minmax(0, .95fr) minmax(0, .85fr) minmax(0, 1.45fr); gap: 0; }
.app-price .son-lowcase .adp-mkt-cells .cell { display: flex; flex-direction: column; justify-content: flex-start; min-width: 0; }
.app-price .son-lowcase .adp-mkt-cells .cell > small { font-size: 11px; font-weight: 700; color: #374151; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.app-price .son-lowcase .adp-mkt-cells .cell > :not(small):not(.son-row-links) { box-sizing: border-box; height: 36px; margin: 0; }
.app-price .son-lowcase .adp-mkt-cells .adp-mkt-input { width: 100%; min-width: 0; height: 36px; margin: 0; padding: 0 4px; border: 0; border-radius: 0; background: transparent; box-shadow: none; text-align: center; font-size: 12px; color: #111827; }
.app-price .son-lowcase .adp-mkt-cells .adp-mkt-input:focus { outline: none; box-shadow: inset 0 0 0 2px #2b6df3; }
.app-price .son-lowcase .adp-mkt-cells .adp-mkt-input::placeholder { font-size: 11.5px; color: #9aa3b2; }
.app-price .son-auto { display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 400; color: #111827; white-space: nowrap; overflow: hidden; }
.app-price .son-auto.son-auto-empty { color: #9aa3b2; }
.app-price .son-lowcase .adp-mkt-unit { display: flex; align-items: center; gap: 2px; padding-right: 4px; font-size: 11px; }
.app-price .son-lowcase .adp-mkt-unit .adp-mkt-input { flex: 1; }
.app-price .son-addr-field { display: flex; align-items: center; gap: 2px; padding-left: 4px; min-width: 0; }
.app-price .son-addr-field .adp-mkt-input { flex: 1; text-align: left; }
.app-price .son-addr-head { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-style: normal; font-size: 12px; color: #111827; }
.app-price .son-addr-head + .adp-mkt-input { flex: 0 0 52px; width: 52px; }
/* 앱 두 줄 칸 — 면적(위 공급 · 아래 전용) · 주소(위 단지명 · 아래 동층호). 칸 높이 32 × 2(2026-11-15 사용자) */
.app-price .son-lowcase .adp-mkt-cells .cell > :is(.son-area2, .son-addr-field.two) { height: 64px; display: flex; flex-direction: column; align-items: stretch; justify-content: center; gap: 0; }
.app-price .son-area2 > .adp-mkt-unit { flex: 0 0 32px; height: 32px; padding: 0 4px 0 0; }
.app-price .son-area2 > .adp-mkt-unit.ex, .app-price .son-addr-field.two > * + * { border-top: 1px dashed #e5e7eb; }
.app-price .son-lowcase .adp-mkt-cells :is(.son-area2, .son-addr-field.two) .adp-mkt-input { height: 32px; }
.app-price .son-addr-field.two { padding-left: 0; }
.app-price .son-addr-field.two > .son-addr-head { flex: 0 0 32px; display: flex; align-items: center; padding: 0 6px; }
.app-price .son-addr-field.two > .adp-mkt-input { flex: 0 0 32px; width: 100%; padding-left: 6px; }
.app-price .son-lowcase .adp-mkt-cells:has(.son-area2, .son-addr-field.two) .cell > :not(small):not(.son-row-links) { height: 64px; }   /* 한 줄 칸도 두 줄 칸 높이에 맞춰 가운데 */
/* 앱 아파트 — 면적 칸을 조금 넓혀 '면적 공급(전용)' 머리가 잘리지 않게 */
.app-price .son-lowcase .adp-mkt-cells.c4:has(.son-area2) { grid-template-columns: minmax(0, 1fr) minmax(0, .9fr) minmax(0, 1.05fr) minmax(0, 1.35fr); }
.app-price .son-area-sub { font-style: normal; font-size: 9px; font-weight: 600; color: #6b7280; margin-left: 2px; }
.app-price .son-lowcase .adp-mkt-cells .cell.adp-mkt-wide .adp-mkt-input { text-align: left; padding-left: 10px; }
/* P · N — '주소' 머리 칸 오른쪽(값 줄 높이가 다른 칸과 같게) */
.app-price .son-lowcase .adp-mkt-cells .cell:has(.son-row-links) { position: relative; }
.app-price .son-row-links { position: absolute; top: 7px; right: 4px; display: inline-flex; align-items: center; gap: 2px; height: 18px; }   /* 주소 머리 칸 안 오른쪽 끝(줄마다 하나) */
.app-price .son-lowcase .adp-mkt-cells .cell:has(.son-row-links) > small { padding-right: 44px; }   /* '주소'는 아이콘 왼쪽 남는 자리 가운데 */
.app-price .son-lowcase .adp-mkt-cells .cell > strong { display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 400; color: #111827; white-space: nowrap; overflow: hidden; }
.app-price .son-lowcase .adp-mkt-cells .cell > strong.hi { font-weight: 700; }
.app-price .son-lowcase .adp-mkt-cells .cell > strong.son-auto-empty { color: #9aa3b2; }

.app-price .son-map-go { display: inline-flex; align-items: center; justify-content: center; width: 20px; min-width: 20px; height: 18px; min-height: 0; margin: 0; padding: 0; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; font-family: inherit; font-size: 11px; font-weight: 800; line-height: 1; cursor: pointer; }
.app-price .son-map-go.naver { color: #03a94d; }
.app-price .son-map-go.planet { color: #2f5bea; }
/* 앱 손품+현장 — 여러 개 고르는 목록에서 고른 줄(파란 바탕)이 붙어 있으면 한 덩어리로 겹쳐 보였다.
   줄마다 사이를 띄우고 파란 상자 높이를 줄인다(2026-11-09) */
.adp-body.is-app :is(.adp-fs-multi, .adp-ind-multi) .adp-agency-options { display: grid; gap: 3px; }
.adp-body.is-app :is(.adp-fs-multi, .adp-ind-multi) .adp-agency-option { padding: 3px 7px; min-height: 0; line-height: 1.35; }
.adp-body.is-app .adp-survey-row .adp-multi-list { display: grid; gap: 3px; }
.adp-body.is-app .adp-survey-row .adp-multi-item { padding: 5px 10px; }

/* ===== 앱 수익분석 — 웹 꼴(시안 profit-mock, 2026-11-09): 안 고르기 줄 · 요약 넷(2×2) · 클래식 표 · 돈이 나가는 순서 · 세율 · 공식 · 자동 적용 ===== */
.app-plans { display: flex; align-items: center; gap: 6px; margin: 0; padding-bottom: 10px; }   /* 머리 줄 바로 아래로 올리고 아래 틈을 둔다(고정 띠 아래 선에 붙지 않게). margin 은 고정 묶음 밖으로 새어 상자가 띠 끝에 칼처럼 잘렸다 → padding(2026-11-14 사용자) */
.app-plans .bida-seg { flex: 1 1 auto; min-width: 0; display: flex; gap: 2px; padding: 3px; }
.app-plans .bida-seg .bida-plan { flex: 1 1 0; min-width: 0; justify-content: center; padding-left: 4px; }
.app-plans .bida-seg .bida-plan.add { padding-left: 0; }
.app-plans .bida-plan-name { height: 26px; padding: 0 4px; font-size: 12.5px; white-space: nowrap; }
.app-plans .bida-plan.add .bida-plan-name { padding-left: 4px; }
.app-plans .bida-ck { width: 18px; height: 18px; flex: 0 0 auto; }
.app-plans .bida-ck i { width: 14px; height: 14px; }
.app-plans .bida-okname { flex: 0 0 auto; font-size: 11px; font-weight: 700; color: #1f7a4a; white-space: nowrap; }
.app-plans .bida-okname.none { color: #9aa3b2; font-weight: 400; }
.app-plans .adp-pd-reset { flex: 0 0 auto; }
.adp-profit-head .adp-head-dates.app ~ .adp-chev { margin-left: auto; }   /* 접기 화살표는 늘 오른쪽 끝(2026-11-09) */
.app-bida { gap: 8px; margin: 8px 0; }
.app-bida .bida-sum { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.app-bida .bida-kpi { gap: 2px; padding: 9px 10px; border-radius: 10px; }
.app-bida .bida-kpi .lab, .app-bida .bida-kpi .sub { font-size: 11px; }
.app-bida .bida-kpi strong { font-size: 16px; letter-spacing: -0.3px; }
.app-bida .bida-kpi strong small { margin-left: 2px; font-size: 11px; }
.app-bida .bida-kpi .bida-ok { margin-left: 4px; }
.app-bida .bida-card { padding: 12px; border-radius: 12px; }
.app-bida .bida-h { font-size: 15px; }
.app-bida .bida-h small { margin-left: 6px; font-size: 11px; font-weight: 400; color: #9aa3b2; }
.app-bida .bx-row { grid-template-columns: minmax(0, 1fr) auto 42px 86px; column-gap: 6px; min-height: 32px; font-size: 12.5px; }
.app-bida .bida-taxr .bx-row.cur { margin: 0 -6px; padding: 0 6px; }
.app-bida .bx-f.ro { font-size: 12.5px; font-weight: 600; white-space: nowrap; }
.app-bida .bx-f.pct { font-size: 13px; }
.app-bida .bida-taxr .bx-row.cur .bx-f.ro { font-weight: 800; }
.app-bida .bida-taxr .cur-chip { font-size: 10.5px; padding: 1px 6px; }
.app-bida .bida-formula dl { grid-template-columns: 72px minmax(0, 1fr); column-gap: 8px; }
.app-bida .bida-formula dt { font-size: 12.5px; }
.app-bida .bida-formula dt small { font-size: 10.5px; }
.app-bida .bida-formula dd em, .app-bida .bida-formula dd span { font-size: 11.5px; }
.app-bida .bida-auto { padding: 12px; border-radius: 12px; }
.app-bida .bida-auto ul { margin: 0; padding-left: 16px; font-size: 12px; line-height: 1.7; color: #374151; }
.app-bida .bida-auto .todo { margin: 4px 0 0; font-size: 11px; color: #9aa3b2; }
</style>
