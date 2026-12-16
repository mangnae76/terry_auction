<script setup lang="ts">
import { userMessage } from '../services/userMessage';
// 실거래가 조건 분석 (해당 읍면동) — 관리자 도구.
//
// 시군구 12개월치를 한 번 받아 두고, 읍면동·기간·면적·연식은 받아 둔 줄
// 안에서 추린다. 조건을 바꿀 때마다 다시 부르면 하루 한도만 깎아먹는다.
import { dealCountTip } from '../services/tipRows';
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/authStore';
import { REGION_GROUPS, districtsOf, type DistrictOption } from '../services/regionCodes';
import { fetchDongTradeDetails, fetchDongTradeStats, tradeWindowOf, type DongTradeDetailRow } from '../services/publicDataApi';
import { openNaverSpot, openPlanetSpot } from '../services/naverListing';
import { readyTradeSidos } from '../services/jobStatus';
import { areaUnit } from '../services/areaUnit';
import { bundleFacts, getBuildingFacts } from '../services/buildingFacts';
import { dongsOfSgg } from '../services/zoning';
import { loadUserPrefs, saveUserPrefs } from '../services/userPrefsRepository';
import ColumnFilterPanel from '../components/ColumnFilterPanel.vue';
import AppToast from '../components/AppToast.vue';
import SnapChip from '../components/SnapChip.vue';
import UnitText from '../components/UnitText.vue';
import YmCount from '../components/YmCount.vue';
import InfoTip from '../components/InfoTip.vue';
import AdminRegionDemandPage from './AdminRegionDemandPage.vue';
import SonpumPricePage from './SonpumPricePage.vue';
import { lookupAddress } from '../services/addressLookup';
import { isAdminEmail } from '../services/accessControl';
import { PERIODS as PRICE_PERIODS, periodText, unitLabelOf } from '../services/priceAnalysis';
import { fetchApartUnits, type ApartUnit } from '../services/vworldApi';
import { runLimited } from '../utils/runLimited';
import type { AuctionDetail } from '../types/auction';
import DotStackChart, { type DotView } from '../components/DotStackChart.vue';
import BubbleMatrix from '../components/BubbleMatrix.vue';
import TradeTimeline from '../components/TradeTimeline.vue';
import { CHART_ICONS } from '../services/chartIcons';
import DongQuadrant from '../components/DongQuadrant.vue';
import { avgUnitPriceOf, medianOf, PYEONG_M2 } from '../services/dongQuadrant';
import { useScreenSnapshot } from '../composables/useScreenSnapshot';
import { aucsForMatch, auctionsOfDong, auctionStatsOfDongs, matchAllAfter, type AucRec } from '../services/auctionNear';
import { aucShareOf, type AucShare } from '../services/aucShare';
import { cacheKey, readCacheEntry, writeCache } from '../services/marketCache';
import { peekDongUnitCount } from '../services/dongUnits';
import { useAuctionStore } from '../stores/auctionStore';
import { useColumnFilters, type ColumnDef } from '../composables/useColumnFilters';

type Kind = 'villa' | 'apt' | 'officetel';
/** 랭킹분석만 '전체'(세 종류 합) — 다른 화면엔 없다(2026-12-06 사용자) */
type KindSel = Kind | 'all';
const REAL_KINDS: Kind[] = ['villa', 'apt', 'officetel'];
const realKind = (k: KindSel): Kind => (k === 'all' ? 'villa' : k);
/** 종류가 '전체'면 세 종류를 따로 받아 합친다 — 자료 · 셈은 종류 하나일 때와 같다 */
const fetchDetailsSel = async (p: Omit<Parameters<typeof fetchDongTradeDetails>[0], 'propertyType'> & { propertyType: KindSel }) => {
  if (p.propertyType !== 'all') return fetchDongTradeDetails({ ...p, propertyType: p.propertyType });
  const rs = await Promise.all(REAL_KINDS.map((t) => fetchDongTradeDetails({ ...p, propertyType: t })));
  const errs = [...new Set(rs.map((r) => r.error).filter((v): v is string => !!v))];
  return {
    rows: rs.flatMap((r) => r.rows).sort((a, b) => b.dealTime - a.dealTime),
    dongNames: [...new Set(rs.flatMap((r) => r.dongNames))].sort((a, b) => a.localeCompare(b, 'ko')),
    periodFrom: rs[0].periodFrom, periodTo: rs[0].periodTo,
    error: errs.length ? errs.join(' / ') : undefined,
  };
};
const KINDS: Array<{ key: Kind; label: string }> = [
  { key: 'villa', label: '연립다세대' },
  { key: 'apt', label: '아파트' },
  { key: 'officetel', label: '오피스텔' },
];
const KINDS_SEL: Array<{ key: KindSel; label: string }> = [{ key: 'all', label: '전체' }, ...KINDS];

const router = useRouter();
/** 웹 시장분석 › 지역분석에 띄웠는가 — 웹(shared.entry.js)이 넣어 준다. 분석 도구에서는 false */
const webEmbed = inject<boolean>('webEmbed', false);
const auth = useAuthStore();

// 시도 → 시군구 → 읍면동 차례로 좁힌다. 여기는 한 시군구씩만 받는다 —
// 줄 단위로 다 들고 있어야 해서 시도 전체는 너무 무겁다.
const sido = ref('');
const districtCode = ref('');
const kind = ref<KindSel>('villa');
const dong = ref('');

const districts = computed<DistrictOption[]>(() => districtsOf(sido.value));
const district = computed<DistrictOption | null>(
  () => districts.value.find((d) => d.lawdCode === districtCode.value) ?? null,
);
let restoring = false;
watch(sido, () => { if (!restoring) districtCode.value = ''; });

// 읍면동 목록 — 표를 받기 전에도 고를 수 있어야 한다.
// 시군구를 고르면 최근 석 달치를 먼저 받아 동 이름을 채운다 (국토부 호출 3번).
// 한 번 받은 시군구는 들고 있다가 다시 고르면 그대로 쓴다.
const dongPeek = ref<Record<string, string[]>>({});
const dongPeeking = ref(false);
const peekKey = computed(() => (districtCode.value ? `${districtCode.value}|${kind.value}` : ''));
const peekDongs = async () => {
  const key = peekKey.value;
  if (!key || dongPeek.value[key]) return;
  dongPeeking.value = true;
  try {
    const ks = kind.value === 'all' ? REAL_KINDS : [kind.value];
    const rs = await Promise.all(ks.map((t) => fetchDongTradeStats({ lawdCd5: districtCode.value, propertyType: t, months: 3 })));
    dongPeek.value = { ...dongPeek.value, [key]: [...new Set(rs.flatMap((res) => res.rows.map((r) => r.umdNm)))] };
  } catch {
    // 못 받아도 그만 — 표를 받고 나면 그때 목록이 찬다
  } finally {
    dongPeeking.value = false;
  }
};
watch([districtCode, kind], () => { if (!restoring) dong.value = ''; peekDongs(); });
const dongOptions = computed(() => {
  const peeked = dongPeek.value[peekKey.value] ?? [];
  return Array.from(new Set([...dongNames.value, ...peeked])).sort((a, b) => a.localeCompare(b, 'ko'));
});

const loading = ref(false);
const errorMsg = ref('');
const notice = ref('');
const all = ref<DongTradeDetailRow[]>([]);
const dongNames = ref<string[]>([]);
const period = ref({ from: '', to: '' });
const loadedLabel = ref('');

// ===== 검색조건 =====
const PERIODS = [1, 3, 6, 12];
const WEB_PERIODS_BASE = [3, 6, 12]; // 웹은 위 고르는 줄에서 — 1개월은 뺀다
/** 웹 — 매매 / 전세 (전세는 전월세 자료에서 월세 없는 것, 값은 보증금). 바꾸면 '조회' 로 다시 받는다 */
const DEAL_KINDS = [{ key: 'sale', label: '매매' }, { key: 'jeonse', label: '전세' }] as const;
const dealKind = ref<'sale' | 'jeonse'>('sale');
// 웹 조회 필터 — 엘베 · 층(2026-12-07 사용자, 손품조사 필터와 같은 선택지). 고른 값(Pick)은 [조회]를 눌러야 결과에 걸린다(Applied)
const fltElevPick = ref<'' | 'yes' | 'no'>('');
const fltFloorPick = ref(0);   // 0 전체 · 1~4 그 층 · 5 = 5층 이상 · -1 = 같은층(마지막으로 고른 선정물건의 층)
const fltElev = ref<'' | 'yes' | 'no'>('');
const fltFloor = ref(0);
/** 면적 필터(2026-12-07 사용자 '유형 옆에 면적 — 직접범위로 전용 · 건축') — 적는 값은 고른 단위(평 · ㎡) 그대로, 걸 때 평으로 바꿔 둔다 */
const fltRngPick = ref({ a0: '', a1: '', y0: '', y1: '' });
const fltRng = ref({ a0: 0, a1: 0, y0: 0, y1: 0 });   // 걸린 값 — 면적은 평
const rngNum = (v: string) => { const n = Number(String(v).replace(/[^0-9.]/g, '')); return Number.isFinite(n) && n > 0 ? n : 0; };
const rngOn = computed(() => { const f = fltRng.value; return !!(f.a0 || f.a1 || f.y0 || f.y1); });
/** 건물 엘베 수 — 건축물대장 동 묶음에서(동 하나에 한 번 읽기). 열쇠 '동이름|지번', 묶음에 없으면 null(모름) */
const elevMap = ref<Record<string, number | null>>({});
let elevRun = 0;
const loadElev = async () => {
  const run = ++elevRun;
  const code = districtCode.value;
  if (!code || !fltElev.value) return;
  const dongs = await dongsOfSgg(code).catch(() => []);
  const codeOf = new Map(dongs.map((d) => [d.name, d.code.length === 8 ? `${d.code}00` : d.code]));   // 읍면동 코드 8자리 → 법정동 10자리(동은 끝 00)
  const next: Record<string, number | null> = { ...elevMap.value };
  const seen = new Set<string>();
  for (const r of all.value) {
    const key = `${r.umdNm}|${r.jibun}`;
    if (seen.has(key) || key in next) continue;
    seen.add(key);
    const b10 = codeOf.get(r.umdNm);
    const f = b10 && r.jibun ? await bundleFacts(b10, r.jibun).catch(() => undefined) : undefined;
    next[key] = f && typeof f.elevator === 'number' ? f.elevator : null;
    if (run !== elevRun) return;
  }
  elevMap.value = next;
};
/** 같은층의 기준 — 지역 조회라 기준 물건이 없으니, 마지막으로 고른 선정물건('son.pick')의 층을 쓴다(2026-12-07 사용자 '같은층도 넣어줘'). 층을 모르면 같은층 단추를 내지 않는다 */
const baseAuction = computed(() => { let id = ''; try { id = localStorage.getItem('son.pick') || ''; } catch { /* 그만 */ } return useAuctionStore().auctions.find((a) => a.id === id) ?? null; });
const baseFloor = computed(() => { const a = baseAuction.value as (Record<string, unknown> | null); if (!a) return 0; const t = [a.floor, a.address, a.detailAddress, a.unit, a.buildingName].map((v) => String(v ?? '')).join(' ');   // 층 칸 → 주소의 'N층' → 호수 앞자리(201호 = 2층, 손품조사와 같은 셈)
  const f = String(a.floor ?? '').match(/\d+/) || t.match(/(\d+)\s*층/); if (f) return Number(f[1] ?? f[0]); const h = t.match(/(\d{3,4})\s*호/); return h ? Math.floor(Number(h[1]) / 100) : 0; });
const passExtra = (r: { umdNm: string; jibun: string; floorNum: number; pyeong?: number; buildYear?: number }) => {
  { const f = fltRng.value; const py = Number(r.pyeong) || 0; const yr = Number(r.buildYear) || 0;
    if (f.a0 && py < f.a0) return false; if (f.a1 && py > f.a1) return false;
    if (f.y0 && (!yr || yr < f.y0)) return false; if (f.y1 && (!yr || yr > f.y1)) return false; }
  if (fltFloor.value === -1) { if (baseFloor.value && r.floorNum !== baseFloor.value) return false; }
  else if (fltFloor.value && !(fltFloor.value === 5 ? r.floorNum >= 5 : r.floorNum === fltFloor.value)) return false;
  if (fltElev.value) { const e = elevMap.value[`${r.umdNm}|${r.jibun}`]; if (e == null) return false; if (fltElev.value === 'yes' ? !(e > 0) : e !== 0) return false; }
  return true;
};
const applyFlt = () => { fltElev.value = fltElevPick.value; fltFloor.value = fltFloorPick.value; const p = fltRngPick.value; const k = areaUnit.value === 'py' ? 1 : 1 / 3.305785; fltRng.value = { a0: rngNum(p.a0) * k, a1: rngNum(p.a1) * k, y0: rngNum(p.y0), y1: rngNum(p.y1) }; };
/** 초기화(웹) — 필터(거래 · 기간 · 유형 · 엘베 · 층)를 처음 값으로 돌리고 바로 다시 조회한다. 지역(시도 · 시군구 · 읍면동)은 그대로 */
const resetWebFlt = () => {
  dealKind.value = 'sale'; kind.value = 'villa'; applyPeriod(12);
  fltElevPick.value = ''; fltFloorPick.value = 0; fltRngPick.value = { a0: '', a1: '', y0: '', y1: '' };
  void nextTick(() => { const b = barEl.value?.querySelector<HTMLButtonElement>('.adm-load'); if (b && !b.disabled) b.click(); else applyFlt(); });
};
/** 웹 조회(2026-12-07 사용자 '안 될 땐 메시지를, 다 되면 조회되었습니다') — 고르지 않은 칸이 있으면 이유를 알리고, 같은 조건을 또 누르면 '이미 조회', 끝나면 '조회되었습니다' */
let lastWebKey = '';
let wantDone = false;
const webKeyNow = () => JSON.stringify([props.rankMode ? listView.value : 'dong', sido.value, districtCode.value, dong.value, kind.value, dealKind.value, periodMonths.value, fltElevPick.value, fltFloorPick.value, fltRngPick.value, areaUnit.value]);
const webQuery = () => {
  if (!sido.value) { toast('시도를 선택하세요.', 'info'); return; }
  const sidoOnly = noDongPick.value || (sidoAllOk.value && !districtCode.value);   // 거래랭킹 · 랭킹지도는 시도만으로 된다
  if (!sidoOnly && !district.value) { toast('시군구를 선택하세요.', 'info'); return; }
  const key = webKeyNow();
  if (key === lastWebKey && !errorMsg.value) { toast('이미 조회되었습니다.', 'info'); return; }
  lastWebKey = key; wantDone = true; applyFlt();
  if (props.rankMode) runRankQuery(); else void load();
  window.setTimeout(() => { if (wantDone && !loading.value && !rankLoading.value) { wantDone = false; toast(errorMsg.value ? '조회하지 못했습니다.' : '조회되었습니다.', errorMsg.value ? 'error' : 'success'); } }, 400);   // 저장된 자료라 바로 끝난 경우
};
const onBarClick = (e: MouseEvent) => { if ((e.target as HTMLElement).closest('.adm-load')) applyFlt(); };
/** 지금 화면에 받아 둔 자료가 매매인지 전세인지 — 이름표(평균 거래가 / 평균 전세가)를 맞춘다 */
const loadedDeal = ref<'sale' | 'jeonse'>('sale');
const periodMonths = ref(12);
const dateFrom = ref('');
const dateTo = ref('');
const areaMin = ref('');   // 평
const areaMax = ref('');
const yearMin = ref('');
const yearMax = ref('');
const listQuery = ref('');
/** 웹 — 결과 보기: 표(지역별 분석 · 검색리스트) / 막대그래프(지역별 분포) */
/** 웹 시장분석 › 랭킹분석 — 같은 화면을 랭킹 탭(랭킹지도 · 거래랭킹)만으로 띄운다.
 *  시장분석 › 손품조사(sonMode) — 같은 화면을 수요분석 · 시세분석 탭만으로(검색창은 지역분석과 똑같다). 지역분석은 그 넷을 뺀 탭 */
const props = defineProps<{ rankMode?: boolean; sonMode?: boolean }>();
// '전체'는 랭킹분석만 — 같은 저장본(조건 · 화면 되살리기)을 쓰는 다른 화면에 들어오면 연립다세대로
// 실거래분석에도 '전체'(2026-12-07 사용자). 시세분석(sonMode)은 종류 하나로만 계산하므로 거기서는 연립다세대로
watch(kind, (k) => { if (k === 'all' && props.sonMode) kind.value = 'villa'; }, { immediate: true, flush: 'sync' });
// 시세예측 › 시세분석 — 위 고르는 줄 자리에 전체 주소 · 종류 · 조회, 아래는 손품조사 시세분석(지도 · 유사물건 · 예상 가격)을 그 주소로.
// 마지막 조회는 이 브라우저에 남겨 새로고침해도 그대로
const PRICE_Q_KEY = 'son.market.priceQ';
const priceQ = ref<{ address: string; kind: Kind; months?: number; at?: number } | null>((() => { try { return JSON.parse(localStorage.getItem(PRICE_Q_KEY) || 'null'); } catch { return null; } })());
const priceAddr = ref(priceQ.value?.address ?? '');
const priceKind = ref<Kind>(priceQ.value?.kind ?? 'villa');
const priceMonths = ref<number>(priceQ.value?.months ?? 12);
const runPrice = () => {
  const address = priceAddr.value.trim();
  if (!address) return;
  priceQ.value = { address, kind: priceKind.value, months: priceMonths.value, at: Date.now() };   // at — 같은 조건도 조회를 누르면 다시 받는다
  try { localStorage.setItem(PRICE_Q_KEY, JSON.stringify(priceQ.value)); } catch { /* 그만 */ }
  priceTouched = true;
};
/** 로그인 뒤 내 설정 DB 값이 들어오면(services/uiPrefSync) 시세분석 마지막 조회 · 거래랭킹 기간 · 새 건물 빼기를 다시 읽는다 — 이 창에서 이미 조회했으면 그대로 */
let priceTouched = false;
const onUiPrefs = () => {
  try {
    if (!priceTouched) {
      const q = JSON.parse(localStorage.getItem(PRICE_Q_KEY) || 'null') as typeof priceQ.value;
      if (q?.address && q.address !== priceQ.value?.address) { priceQ.value = q; priceAddr.value = q.address; priceKind.value = q.kind ?? 'villa'; priceMonths.value = q.months ?? 12; }
    }
    bldNoNew.value = localStorage.getItem(BLD_NEW_KEY) === '1';
    if (props.rankMode && webEmbed) { const m = Number(localStorage.getItem(RANK_PERIOD_KEY)); if ([3, 6, 12, 24].includes(m) && m !== periodMonths.value) applyPeriod(m); }
  } catch { /* 이 브라우저 값 그대로 */ }
};
onMounted(() => window.addEventListener('ui-prefs:loaded', onUiPrefs));
onBeforeUnmount(() => window.removeEventListener('ui-prefs:loaded', onUiPrefs));
const priceAuction = computed(() => (priceQ.value ? ({ id: `market-price:${priceQ.value.kind}:${priceQ.value.address}:${priceQ.value.months ?? 12}:${priceQ.value.at ?? 0}`, address: priceQ.value.address } as AuctionDetail) : null));
// ===== 시세예측 — 물건으로(주소 검색) · 지역으로(시 · 도 / 시 · 군 · 구 / 읍 · 면 · 동), 2026-11-29 시안 v7(docs/시세예측-v7-대조표.md) =====
const SON_PICK_KEY = 'son.market.mode';
const sonPick = ref<'item' | 'region'>((() => { try { return localStorage.getItem(SON_PICK_KEY) === 'item' ? 'item' : 'region'; } catch { return 'region'; } })());   // 처음엔 지역으로
watch(sonPick, (v) => { try { localStorage.setItem(SON_PICK_KEY, v); } catch { /* 그만 */ } });
/** 지역으로 시세분석 — 고른 동 전체(기준 물건 없음). 마지막 조회는 이 브라우저에 */
const REGION_Q_KEY = 'son.market.regionQ';
const regionQ = ref<{ address: string; kind: Kind; months: number; at: number; dong: string } | null>((() => { try { return JSON.parse(localStorage.getItem(REGION_Q_KEY) || 'null'); } catch { return null; } })());
const regionAuction = computed(() => (regionQ.value ? ({ id: `market-dong:${regionQ.value.kind}:${regionQ.value.address}:${regionQ.value.months}:${regionQ.value.at}`, address: regionQ.value.address } as AuctionDetail) : null));
/** 조회 줄 종류 · 기간 — 두 길이 같은 값을 쓴다(바꾸면 둘 다) */
/** 수요분석은 늘 시 · 도 / 시 · 군 · 구 / 읍 · 면 · 동(동 단위라 물건으로 · 지역으로가 필요 없다, 2026-11-29 사용자) */
const barRegion = computed(() => listView.value === 'supply' || sonPick.value === 'region');
const uniKind = computed<Kind>({ get: () => (!barRegion.value ? priceKind.value : realKind(kind.value)), set: (v) => { priceKind.value = v; kind.value = v; } });
const uniMonths = computed<number>({ get: () => (!barRegion.value ? priceMonths.value : periodMonths.value), set: (m) => { priceMonths.value = m; applyPeriod(m); } });
const uniBusy = ref(false);
const uniDisabled = computed(() => (!barRegion.value ? !priceAddr.value.trim() : (loading.value || !district.value)));
/** 조회 — 물건으로: 시세분석은 그 주소, 수요분석은 그 주소의 동. 지역으로: 고른 동(시세분석은 동 전체) */
const runUni = async () => {
  if (!barRegion.value) {
    runPrice();
    if (listView.value === 'supply') {
      uniBusy.value = true;
      try {
        const hit = await lookupAddress(priceAddr.value.trim(), { withPrice: false });
        const r = hit.region;
        if (r?.lawdCd5) {
          const g = REGION_GROUPS.find((x) => x.districts.some((d) => d.lawdCode === r.lawdCd5));
          if (g) { sido.value = g.sido; await nextTick(); districtCode.value = r.lawdCd5; await nextTick(); if (r.dong) dong.value = r.dong; }
          await load();
        }
      } finally { uniBusy.value = false; }
    }
    return;
  }
  if (!district.value) return;
  // 동을 안 골라도 시군구 전체로(2026-12-05 사용자 '시군구만 선택해서도 데이터 보이게')
  regionQ.value = { address: [sido.value, district.value.label, dong.value].filter(Boolean).join(' '), kind: realKind(kind.value), months: periodMonths.value, at: Date.now(), dong: dong.value || '' };
  try { localStorage.setItem(REGION_Q_KEY, JSON.stringify(regionQ.value)); } catch { /* 그만 */ }
  // 어느 탭에서 조회하든 수요분석 자료도 같은 조건으로 — 실거래분석에서 2년으로 조회해도 수요분석은 1년 314건 그대로였다(2026-11-30 사용자: 조회가 의도)
  await load();
};
/** 낙찰사례 탭(운영 전용, 2026-11-29 시안 v7) — 운영진만 */
const isOps = computed(() => isAdminEmail(auth.email));
/** 수요분석 거래(매매 · 전세) — 누르면 바로 다시 조회. 조회 전엔 단추만 바뀌고 숫자는 앞 거래 그대로라 매매인데 전세 건수가 보였다(2026-11-29) */
const pickDeal = (k: 'sale' | 'jeonse') => {
  dealKind.value = k;
  if (district.value && !loading.value && k !== loadedDeal.value) void runUni();
};
/** 수요분석 경매비중 칸을 누르면 — 같은 동 낙찰사례 탭으로(지역으로, 대조표 6-3) */
const goAuc = () => {
  sonPick.value = 'region';
  if (district.value && dong.value && regionQ.value?.dong !== dong.value) {
    regionQ.value = { address: [sido.value, district.value.label, dong.value].filter(Boolean).join(' '), kind: realKind(kind.value), months: periodMonths.value, at: Date.now(), dong: dong.value };
    try { localStorage.setItem(REGION_Q_KEY, JSON.stringify(regionQ.value)); } catch { /* 그만 */ }
  }
  listView.value = 'auc';
  window.scrollTo({ top: 0, behavior: 'smooth' });
};
const listView = ref<'map' | 'top' | 'bld' | 'supply' | 'table' | 'dist' | 'detail' | 'deals' | 'case' | 'auc'>(props.rankMode ? 'top' : props.sonMode ? 'supply' : 'table');   // 랭킹지도 탭은 지웠다(2026-12-05 사용자) — 랭킹분석은 거래랭킹부터
// 웹 — 맨 앞 '지도' 탭(예전 시장분석 › 거래랭킹). 조회할 때마다 mapRun 이 늘어 지도도 같은 조건으로 받는다
const mapRun = ref(0);

// 웹 — 보던 안 탭을 이 브라우저에 남겨 새로고침해도 그 탭으로(지역분석 · 랭킹분석 따로). 아래 예전 주소 표시가 있으면 그쪽이 이긴다
const VIEW_KEY = `adm.view.${props.rankMode ? 'rank' : props.sonMode ? 'son' : 'dong'}`;
const VIEWS_OF_MODE: string[] = props.rankMode ? ['top', 'bld'] : props.sonMode ? ['supply', 'case', 'auc'] : ['table', 'dist', 'detail', 'deals'];
if (webEmbed) {
  // 유사매물 탭은 뺐다 — 유사물건 찾기는 시세조사 안에서. 그 탭에 있던 사람은 시세조사로
  try { const raw = localStorage.getItem(VIEW_KEY); const v = raw === 'sim' ? 'case' : raw; if (v && VIEWS_OF_MODE.includes(v)) listView.value = v as typeof listView.value; } catch { /* 그만 */ }
}
watch(listView, (v) => { if (webEmbed && VIEWS_OF_MODE.includes(v)) { try { localStorage.setItem(VIEW_KEY, v); } catch { /* 그만 */ } } });
try { if (props.rankMode && sessionStorage.getItem('adm.dong.openMap') === '1') { sessionStorage.removeItem('adm.dong.openMap'); listView.value = 'top'; } } catch { /* 그만 */ }   // 예전 '랭킹지도' 주소 — 거래랭킹으로
// 예전 시장분석 › 경매지번 분석 주소로 오면 경매지번 탭으로
try { if (props.sonMode && sessionStorage.getItem('adm.dong.openCase') === '1') { sessionStorage.removeItem('adm.dong.openCase'); listView.value = 'case'; } } catch { /* 그만 */ }
// 웹 — 고르는 줄 · 탭 줄을 위에 붙여 둔다(CSS sticky). 탭 줄은 고르는 줄 높이만큼 아래에 붙어야 해서 그 높이를 --bar-h 로 흘려 준다
const barEl = ref<HTMLElement | null>(null);
let barObserver: ResizeObserver | null = null;
onMounted(() => {
  if (!webEmbed || !barEl.value) return;
  const host = barEl.value.closest('.app-market') as HTMLElement | null;
  // 경매지번 탭에선 고르는 줄이 감춰지고 경매지번 주소 줄(admTopBarSlot)이 그 자리에 선다 — 보이는 줄의 높이를 쓴다
  const caseBar = () => document.querySelector<HTMLElement>('#admTopBarSlot > .adm-bar');
  const apply = () => {
    const h = Math.max(...[barEl.value, caseBar()].map((el) => (el ? el.getBoundingClientRect().height : 0)));
    if (host) host.style.setProperty('--bar-h', `${Math.round(h)}px`);
  };
  apply();
  barObserver = new ResizeObserver(apply);
  barObserver.observe(barEl.value);
  watch(listView, () => { void nextTick(() => requestAnimationFrame(() => { const el = caseBar(); if (el) barObserver?.observe(el); apply(); })); }, { immediate: true });
});
onBeforeUnmount(() => { barObserver?.disconnect(); });
// 웹 경로 표시에 지금 탭 이름을 알린다 — '홈 › 시장분석 › 실거래분석 › 수요공급'
const TAB_LABEL: Record<string, string> = { map: '랭킹지도', top: '거래랭킹', bld: '건물랭킹', supply: '수요분석', table: '지역별분석', dist: '종류분포', detail: '상세분포', deals: '거래상세', case: '실거래분석', auc: '낙찰분석' };
const tellTab = () => {
  if (!webEmbed) return;
  const label = TAB_LABEL[listView.value];
  window.dispatchEvent(new CustomEvent('adm:tab', { detail: { trail: [props.sonMode ? '매도가분석' : '거래분석', label] } }));
};
watch([listView, dong], tellTab);
onMounted(tellTab);
/** '수요공급' 탭에 넘길 조건 — token 이 바뀌면 그 탭이 다시 받는다(조회 · 되살림 때) */
const supplyToken = ref(0);
/** 수요공급 탭을 한 번이라도 열었나 — 열고 나면 계속 띄워 둔다 */
const supplySeen = ref(false);
watch(listView, (v) => { if (v === 'supply') supplySeen.value = true; }, { immediate: true });
/** 수요분석이 쓰는 기간 — 단추가 아니라 실제로 받아 온 기간(조회를 누른 때의 기간). 단추만 바꾸고 아직 받기 전엔 앞 기간 그대로라
 *  1년치 자료에 2년 기간이 섞여 '연 157건' · 보유추정 261 같은 엉뚱한 숫자가 잠깐 보였다(2026-11-30 사용자) */
const supplyMonths = ref(12);
const supplyRows = computed(() => { const w = tradeWindowOf(asOf.value, supplyMonths.value); const f = w.start.getTime(); const t = w.end.getTime(); return all.value.filter((r) => !r.dealTime || (r.dealTime >= f && r.dealTime <= t)); });
const supplyEmbed = computed(() => ({
  sido: sido.value, districtCode: districtCode.value, dong: dong.value, kind: realKind(kind.value),
  dealKind: loadedDeal.value, months: supplyMonths.value, token: supplyToken.value,
  // 수요분석은 따로 국토부에 묻지 않고 이 화면이 받아 둔 같은 거래 · 같은 기준일로 센다(숫자가 하나로)
  rows: supplyRows.value, asOf: asOf.value, label: loadedLabel.value,
}));
// ===== 웹 '거래상세' — 월별 평균가 추이 + 개별 거래 목록 (조건검색 · 검색어를 따른다, 계약해제 제외) =====
const dealBase = computed(() => searched.value.filter((r) => r.kind !== '계약해제'));
type DealKey = 'umdNm' | 'name' | 'areaM2' | 'floorNum' | 'buildYear' | 'dealTime' | 'priceWon';
const DEAL_COLS: Array<{ key: DealKey; label: string; align: string }> = [
  { key: 'umdNm', label: '동', align: 'c' }, { key: 'name', label: '건물명', align: 'l' },
  { key: 'areaM2', label: '면적 ㎡ / 평', align: 'r' }, { key: 'floorNum', label: '층', align: 'r' },
  { key: 'buildYear', label: '건축년도', align: 'r' }, { key: 'dealTime', label: '계약일', align: 'c' },
  { key: 'priceWon', label: '거래금액', align: 'r' },
];
const dealSort = ref<DealKey>('dealTime');
const dealDesc = ref(true);
const toggleDealSort = (k: DealKey) => {
  if (dealSort.value === k) dealDesc.value = !dealDesc.value;
  else { dealSort.value = k; dealDesc.value = k !== 'umdNm' && k !== 'name'; }
};
const dealRows = computed(() => {
  const k = dealSort.value;
  const base = dealMonth.value ? dealBase.value.filter((r) => r.contractDate.startsWith(dealMonth.value)) : dealBase.value;
  return [...base].sort((a, b) => {
    const d = typeof a[k] === 'string' ? String(a[k]).localeCompare(String(b[k]), 'ko') : Number(a[k]) - Number(b[k]);
    return dealDesc.value ? -d : d;
  });
});
// 쪽 나누기 — 한 쪽 50줄(한 번에 그리는 줄이 적어 가볍다), 쪽 번호는 다섯 개씩 보인다
const DEAL_PAGE_SIZE = 50;
const dealPage = ref(1);
const dealPages = computed(() => Math.max(1, Math.ceil(dealRows.value.length / DEAL_PAGE_SIZE)));
const dealPageRows = computed(() => dealRows.value.slice((dealPage.value - 1) * DEAL_PAGE_SIZE, dealPage.value * DEAL_PAGE_SIZE));
const dealPageNums = computed(() => {
  const first = Math.floor((dealPage.value - 1) / 5) * 5 + 1;
  return Array.from({ length: Math.min(5, dealPages.value - first + 1) }, (_, i) => first + i);
});

// 거래 타임라인(TradeTimeline)에서 고른 달 — 'YYYY.MM'. 고르면 아래 개별 거래 목록이 그 달로 좁혀진다
const dealMonth = ref('');

// ===== 웹 '상세분포' — 동 × 구간 거래건수 표 =====
type DetailKind = 'price' | 'area' | 'age' | 'floor';
const DETAIL_KINDS: Array<{ key: DetailKind; label: string; icon: string }> = [
  { key: 'price', label: '금액대', icon: CHART_ICONS.price },
  { key: 'area', label: '전용면적', icon: CHART_ICONS.area },
  { key: 'age', label: '건축연식', icon: CHART_ICONS.age },
  { key: 'floor', label: '층수', icon: CHART_ICONS.floor },
];
const detailKind = ref<DetailKind>('price');
// 상세분포의 면적은 ㎡ 구간(국민주택 85㎡ 기준이 보이게) — 평은 설명 줄에 ≈ 로
const m2 = (r: DongTradeDetailRow) => r.areaM2;
const DETAIL_AREA_BUCKETS: Bucket[] = [
  { label: '~30㎡', alt: '~9평', test: (r) => m2(r) > 0 && m2(r) <= 30 },
  { label: '30~50㎡', alt: '9~15평', test: (r) => m2(r) > 30 && m2(r) <= 50 },
  { label: '50~70㎡', alt: '15~21평', test: (r) => m2(r) > 50 && m2(r) <= 70 },
  { label: '70~85㎡', alt: '21~26평', test: (r) => m2(r) > 70 && m2(r) <= 85 },
  { label: '85~100㎡', alt: '26~30평', test: (r) => m2(r) > 85 && m2(r) <= 100 },
  { label: '100㎡~', alt: '30평~', test: (r) => m2(r) > 100 },
];
// 상세분포의 건축연식 — 20~30년을 한 칸으로 (표가 넓어지지 않게 여섯 칸)
// (AGE_BUCKETS 는 아래에서 정한다 — 여기서 펼쳐 쓰면 정하기 전이라 멎는다. 나이 셈 age 는 함수라 괜찮다)
const DETAIL_AGE_BUCKETS: Bucket[] = [
  { label: '~5년', test: (r) => age(r) >= 0 && age(r) <= 5 },
  { label: '5~10년', test: (r) => age(r) > 5 && age(r) <= 10 },
  { label: '10~15년', test: (r) => age(r) > 10 && age(r) <= 15 },
  { label: '15~20년', test: (r) => age(r) > 15 && age(r) <= 20 },
  { label: '20~30년', test: (r) => age(r) > 20 && age(r) <= 30 },
  { label: '30년~', test: (r) => age(r) > 30 },
];
// 상세분포의 층 — 지하(지층 · 반지하 포함) · 1 · 2 · 3 · 4 · 5층~
const hasFloor = (r: DongTradeDetailRow) => r.floor.trim() !== '';
const DETAIL_FLOOR_BUCKETS: Bucket[] = [
  { label: '지하', test: (r) => hasFloor(r) && r.floorNum <= 0 },
  { label: '1층', test: (r) => r.floorNum === 1 },
  { label: '2층', test: (r) => r.floorNum === 2 },
  { label: '3층', test: (r) => r.floorNum === 3 },
  { label: '4층', test: (r) => r.floorNum === 4 },
  { label: '5층~', test: (r) => r.floorNum >= 5 },
];
const detailBuckets = computed<Bucket[]>(() => ({
  price: WEB_PRICE_BUCKETS,
  // 면적 — 웹은 평 · ㎡ 중 하나(유형분포 토글과 같은 설정 areaUnit), 앱은 ㎡
  area: webEmbed && areaUnit.value === 'py' ? DETAIL_AREA_BUCKETS.map((b) => ({ ...b, label: b.alt ?? b.label })) : DETAIL_AREA_BUCKETS,
  age: DETAIL_AGE_BUCKETS, floor: DETAIL_FLOOR_BUCKETS,
}[detailKind.value]));
/** 층별 평균 평당가 — 전체 평균과 견줘 어느 층을 더 쳐주는지. 건수는 정상 + 직거래, 평당가는 정상거래만
 *  (위 요약 평 단가 · 동 사분면 평균선과 같은 셈 — services/dongQuadrant) */
const floorSummary = computed(() => {
  const avgUnit = avgUnitPriceOf;
  const all = detailBase.value;
  const total = avgUnit(all);
  const cols = DETAIL_FLOOR_BUCKETS.map((b) => {
    const list = all.filter(b.test);
    const unit = avgUnit(list);
    return { label: b.label, count: list.length, unit, diff: total > 0 && unit > 0 ? ((unit - total) / total) * 100 : null };
  });
  return { cols, total: { count: all.length, unit: total } };
});
const manText = (won: number) => (won > 0 ? `${Math.round(won / 10000).toLocaleString('ko-KR')}만` : '—');
const pctText = (v: number | null) => (v === null ? '—' : `${v > 0 ? '+' : ''}${Math.round(v * 10) / 10}%`);
/** 표 위 설명 줄 — 면적은 ㎡ 구간이 몇 평쯤인지 함께(웹은 제목만) */
const detailCaption = computed(() => {
  if (detailKind.value === 'area') return webEmbed ? `동별 전용면적(${areaUnit.value === 'py' ? '평' : '㎡'}) 거래건수 분포` : '동별 면적(㎡) 거래건수 분포 — ~30㎡ ≈ 9평 이하 · 30~50㎡ ≈ 9~15평 · 50~70㎡ ≈ 15~21평 · 70~85㎡ ≈ 21~26평 · 85~100㎡ ≈ 26~30평 · 100㎡~ ≈ 30평 이상';
  return `동별 ${DETAIL_KINDS.find((k) => k.key === detailKind.value)?.label ?? ''} 거래건수 분포`;
});
/** 셀 건수 — 실제로 이뤄진 거래(정상 + 직거래). 계약해제는 없던 거래라 뺀다 */
const detailBase = computed(() => filtered.value.filter((r) => r.kind !== '계약해제'));
/** 상세분포 숫자 표 — 기본은 접고 버블 판만 */
const detailShowTable = ref(false);
const detailSort = ref<'name' | 'total' | number>('total');
const detailDesc = ref(true);
const toggleDetailSort = (k: 'name' | 'total' | number) => {
  if (detailSort.value === k) detailDesc.value = !detailDesc.value;
  else { detailSort.value = k; detailDesc.value = k !== 'name'; }
};
const detailRows = computed(() => {
  const by = new Map<string, DongTradeDetailRow[]>();
  detailBase.value.forEach((r) => { if (r.umdNm) by.set(r.umdNm, [...(by.get(r.umdNm) ?? []), r]); });
  const rows = Array.from(by.entries()).map(([name, list]) => {
    const cells = detailBuckets.value.map((b) => list.filter(b.test).length);
    return { name, cells, total: cells.reduce((a, n) => a + n, 0) };
  });
  const k = detailSort.value;
  return rows.sort((a, b) => {
    const d = k === 'name' ? a.name.localeCompare(b.name, 'ko') : k === 'total' ? a.total - b.total : a.cells[k] - b.cells[k];
    return detailDesc.value ? -d : d;
  });
});
/** 칸 색 — 한 색(파랑)의 옅음 → 짙음. 표에서 가장 많은 칸 대비 */
const detailMax = computed(() => Math.max(1, ...detailRows.value.flatMap((r) => r.cells)));
const heatStyle = (n: number) => (n > 0 ? { background: `rgba(43, 109, 243, ${(0.08 + 0.42 * (n / detailMax.value)).toFixed(3)})` } : {});

// 탭을 바꿔도 탭 줄은 화면의 같은 자리에 — 아래 내용 높이가 달라 화면이 튀지 않게 바꾸기 전 자리를 기억해 되돌린다.
let tabTopBefore: number | null = null;
watch(listView, () => {
  tabTopBefore = document.querySelector('.adm-view-tabs')?.getBoundingClientRect().top ?? null;
}, { flush: 'pre' });
watch(listView, async () => {
  await nextTick();
  const now = document.querySelector('.adm-view-tabs')?.getBoundingClientRect().top;
  if (tabTopBefore !== null && now !== undefined) window.scrollBy(0, now - tabTopBefore);
  tabTopBefore = null;
}, { flush: 'post' });
/** 유형분포 그림 — 점 쌓기(기본) / 막대 / 도넛. '유형분포' 탭을 한 번 더 누르면 차례로 바뀐다 */
const distChart = ref<'dots' | 'bar' | 'pie'>('dots');
const onDistTab = () => {
  if (webEmbed && !districtCode.value && listView.value !== 'dist') toast('시군구를 선택하세요.', 'info');
  if (listView.value === 'dist') distChart.value = distChart.value === 'dots' ? 'bar' : distChart.value === 'bar' ? 'pie' : 'dots';
  else listView.value = 'dist';
};
// 도넛 — 반지름 · 둘레. 색은 많은 조각부터 빨 · 주 · 노 · 초 · 파 · 남 · 보(눈이 편한 부드러운 무지개)
const DONUT_R = 56;
const DONUT_C = 2 * Math.PI * DONUT_R;
const DONUT_RAINBOW = ['#ec7272', '#f3a15a', '#f1cd5b', '#6cc38f', '#5b95ea', '#6670c9', '#a07fd4', '#c3cad6']; // 여덟째(구간 여덟까지)는 회색
/** 구간마다 색 — 건수가 많은 차례로 무지개 색을 준다(같으면 앞 구간 먼저) */
const donutColors = (cells: Array<{ count: number }>) => {
  const order = cells.map((_, i) => i).sort((a, b) => cells[b].count - cells[a].count || a - b);
  const out: string[] = [];
  order.forEach((ci, rank) => { out[ci] = DONUT_RAINBOW[Math.min(rank, DONUT_RAINBOW.length - 1)]; });
  return out;
};
const DONUT_GAP = 2;
/** 조각마다 시작 자리 · 길이 (둘레 기준). 조각 사이 2px 틈 */
const donutSegs = (cells: Array<{ label: string; count: number; pct: number }>) => {
  const total = cells.reduce((a, c) => a + c.count, 0);
  let at = 0;
  return cells.map((c) => {
    const full = total > 0 ? (c.count / total) * DONUT_C : 0;
    const seg = { label: c.label, count: c.count, pct: c.pct, start: at, len: Math.max(0, full - (full > DONUT_GAP ? DONUT_GAP : 0)) };
    at += full;
    return seg;
  });
};

/** 조회 기준 시각 — 국토부에 물은 때. 모든 셈(요약 · 동별 표 · 수요분석 · 분포 · 거래상세)이 이 날 기준 N개월(12개월 = 365일)로 센다.
 *  저장된 자료를 다음 날 열어도 기준은 그대로라 숫자가 바뀌지 않는다 — 새 날짜로 보려면 다시 조회한다 */
const asOf = ref(Date.now());
/** 한국 시간 그대로 YYYY-MM-DD (toISOString 은 UTC 라 오전 9시 전에 하루가 밀린다) */
const localIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const applyPeriod = (m: number) => {
  periodMonths.value = m;
  const w = tradeWindowOf(asOf.value, m);
  dateFrom.value = localIso(w.start);
  dateTo.value = localIso(w.end);
};
applyPeriod(12);
// 시세예측(손품) — 지역으로 마지막 조회 기간으로 단추를 되살린다. 2년으로 조회하고 새로 열면 실거래분석은 2년치(627건)인데 단추는 1년에 불이 들어왔다(2026-11-30 사용자)
if (props.sonMode && [3, 6, 12, 24].includes(Number(regionQ.value?.months))) applyPeriod(Number(regionQ.value!.months));
watch(asOf, () => applyPeriod(periodMonths.value));

const resetFilters = () => {
  applyPeriod(12);
  clearColFilters();
  areaMin.value = ''; areaMax.value = '';
  yearMin.value = ''; yearMax.value = '';
  listQuery.value = '';
};

// 조건은 사용자별로 남긴다 — 늘 같은 조건으로 보는 일이 많다
const prefsLoaded = ref(false);
const savedMsg = ref('');
const savedTone = ref<'info' | 'success' | 'error'>('success');
const toast = (text: string, tone: 'info' | 'success' | 'error' = 'success') => {
  savedTone.value = tone;
  savedMsg.value = text;
  window.setTimeout(() => { if (savedMsg.value === text) savedMsg.value = ''; }, 1800);
};
const saveFilters = async () => {
  if (!auth.uid) { toast('로그인한 뒤에 저장됩니다.', 'error'); return; }
  await saveUserPrefs(auth.uid, {
    adminDongFilter: {
      sido: sido.value,
      districtCode: districtCode.value,
      kind: kind.value,
      dong: dong.value,
      periodMonths: periodMonths.value,
      areaMin: areaMin.value,
      areaMax: areaMax.value,
      yearMin: yearMin.value,
      yearMax: yearMax.value,
    },
  });
  toast('검색조건을 저장했습니다.');
};
// ===== 웹 — 마지막으로 받은 자료를 이 브라우저에 남겨 새로고침해도 요약 · 지역별 분석 · 유형분포가 그대로 (composables/useScreenSnapshot) =====
type Snapshot = {
  sido: string; districtCode: string; kind: KindSel; dong: string; dealKind: 'sale' | 'jeonse';
  rows: DongTradeDetailRow[]; dongNames: string[]; period: { from: string; to: string }; months?: number;
  loadedLabel: string;
  /** 조회 기준 시각 — 예전 저장본에는 없어서 savedAt 으로 갈음한다 */
  asOf?: number; savedAt?: number;
};
const snap = useScreenSnapshot<Snapshot>('adm.dong.snapshot.v1');
const saveSnapshot = () => {
  if (!webEmbed) return;
  void snap.save({
    sido: sido.value, districtCode: districtCode.value, kind: kind.value, dong: dong.value, dealKind: loadedDeal.value,
    rows: all.value, dongNames: dongNames.value, period: period.value, loadedLabel: loadedLabel.value, asOf: asOf.value, months: supplyMonths.value,
  });
};
const restoreSnapshot = async () => {
  if (!webEmbed) return;
  const s = await snap.restore();
  if (!s || !Array.isArray(s.rows) || s.rows.length === 0) { snap.state.value = null; return; }
  restoring = true;
  sido.value = s.sido; districtCode.value = s.districtCode; kind.value = s.kind; dong.value = s.dong;
  dealKind.value = s.dealKind; loadedDeal.value = s.dealKind;
  all.value = s.rows; dongNames.value = s.dongNames; period.value = s.period; loadedLabel.value = s.loadedLabel;
  asOf.value = s.asOf ?? s.savedAt ?? Date.now();
  supplyMonths.value = [3, 6, 12, 24].includes(Number(s.months)) ? Number(s.months) : 12;
  // 거래랭킹도 되살린 조건으로 받는다 — 빠뜨리면 조회를 다시 누르기 전까지 세 목록이 비어 있었다
  if (s.districtCode) lastQuery.value = { lawd: s.districtCode, kind: s.kind, deal: s.dealKind ?? 'sale' };
  await nextTick();
  restoring = false;
  supplyToken.value += 1;
  // 랭킹지도도 되살린 조건으로 — 조회를 눌러야만 받던 탓에 저장된 화면에서는 지도가 비어 있었다
  mapRun.value += 1;
};
// 동을 바꿔 보면 그 동도 남긴다 — 새로고침해도 보던 동으로
watch(dong, (v) => {
  if (!webEmbed || restoring) return;
  void snap.patch({ dong: v }, (x) => x.districtCode === districtCode.value);
});
const snapChip = snap.chip;

/** 랭킹분석은 처음 들어오면 빈 조건(시도선택 · 시군구 전체 · 읍면동 선택)에서 시작한다 — 다른 화면(시세분석 등)에서 고른 지역은 끌어오지 않는다(2026-12-01 사용자).
 *  다만 랭킹분석에서 한 번 조회했으면 그 조건을 이 브라우저에 남겨 F5 · 다시 들어와도 목록이 그대로(같은 날, 사용자: '유저가 한번 해놨는데 사라지면 안 되지') */

/** 웹 — 실거래분석 · 랭킹분석 합침(2026-12-07): 다른 틀의 탭을 누르면 고른 지역 · 종류 · 거래 · 기간을 들고 넘어간다('adm.carry'). 웹이 'adm:mode' 를 받아 그 틀로 다시 띄운다 */
const CARRY_KEY = 'adm.carry';
type Carry = { sido: string; districtCode: string; dong: string; kind: KindSel; deal: 'sale' | 'jeonse'; months: number };
const goView = (v: 'top' | 'bld' | 'table' | 'dist' | 'detail' | 'deals') => {
  /* 거래랭킹 말고는 시군구가 있어야 보인다 — 비었으면 탭을 누를 때 알린다(2026-12-12 사용자). 다른 틀로 넘어가는 실거래 탭은 넘어간 쪽(applyCarry)이 알린다 */
  if (webEmbed && v !== 'top' && !districtCode.value && (VIEWS_OF_MODE.includes(v) || v === 'bld')) toast('시군구를 선택하세요.', 'info');
  if (VIEWS_OF_MODE.includes(v)) { listView.value = v; return; }
  const toRank = v === 'top' || v === 'bld';
  try {
    localStorage.setItem(`adm.view.${toRank ? 'rank' : 'dong'}`, v);
    sessionStorage.setItem(CARRY_KEY, JSON.stringify({ sido: sido.value, districtCode: districtCode.value, dong: dong.value, kind: kind.value, deal: dealKind.value, months: periodMonths.value } satisfies Carry));
  } catch { /* 이 창에서만 */ }
  window.dispatchEvent(new CustomEvent('adm:mode', { detail: { k: toRank ? 'rank' : 'dong' } }));
};
const takeCarry = (): Carry | null => { try { const raw = sessionStorage.getItem(CARRY_KEY); if (!raw) return null; sessionStorage.removeItem(CARRY_KEY); const c = JSON.parse(raw) as Carry; return c && typeof c.sido === 'string' ? c : null; } catch { return null; } };
const freshStart = !!props.rankMode && webEmbed;
const RANK_LAST_KEY = 'adm.rank.last';
type RankLast = { sido: string; districtCode: string; dong: string; kind: KindSel; deal: 'sale' | 'jeonse' };
const saveRankLast = () => {
  if (!freshStart) return;
  try { localStorage.setItem(RANK_LAST_KEY, JSON.stringify({ sido: sido.value, districtCode: districtCode.value, dong: dong.value, kind: kind.value, deal: dealKind.value } satisfies RankLast)); } catch { /* 그만 */ }
};
/** 랭킹분석 [조회] — 탭에 맞는 조회를 하고 조건을 남긴다 */
const runRankQuery = () => {
  saveRankLast();
  if (noDongPick.value) runRankTop();
  else if (sidoAllOk.value && !districtCode.value) runMapAll();
  else void load();
};
/** 남긴 조건으로 세 탭(랭킹지도 · 거래랭킹 · 건물랭킹)을 다시 채운다 */
const restoreRankLast = async () => {
  let q: RankLast | null = null;
  try { q = JSON.parse(localStorage.getItem(RANK_LAST_KEY) || 'null') as RankLast | null; } catch { q = null; }
  if (!q || !q.sido) return;
  restoring = true;
  // 시도만 되살린다 — 시군구는 '시군구 전체', 읍면동은 비워서(2026-12-01 사용자: 들어갈 때마다 지난 서해구가 잡혀 있었다)
  // 건물랭킹은 시군구가 있어야 보인다 — 그 탭에서 새로고침하면 시군구도 되살린다(실거래분석과 합친 뒤, 2026-12-07). 거래랭킹은 예전대로 시군구 전체
  sido.value = q.sido; districtCode.value = webEmbed && listView.value === 'bld' ? (q.districtCode || '') : ''; dong.value = '';
  if (q.kind) kind.value = q.kind;
  if (q.deal) dealKind.value = q.deal;
  await nextTick();
  restoring = false;
  if (readySido.value.includes(q.sido)) runRankTop();
  if (districtCode.value) await load(); else runMapAll();
};
/** 다른 틀에서 들고 온 지역으로 바로 조회 — 저장해 둔 조건 · 마지막 자료보다 우선 */
const applyCarry = async (c: Carry) => {
  restoring = true;
  sido.value = c.sido || ''; districtCode.value = c.districtCode || ''; dong.value = props.rankMode ? '' : (c.dong || '');
  if (c.kind) kind.value = c.kind; if (c.deal) dealKind.value = c.deal; if ([3, 6, 12, 24].includes(Number(c.months))) applyPeriod(Number(c.months));
  await nextTick();
  restoring = false; prefsLoaded.value = true;
  if (!sido.value) return;
  if (props.rankMode) { saveRankLast(); if (readySido.value.includes(sido.value)) runRankTop(); if (districtCode.value) await load(); else runMapAll(); }
  else if (districtCode.value) await load();
  else toast('시군구를 선택하세요.', 'info');   // 거래랭킹(시도 전체)에서 넘어오면 시군구가 비어 있다 — 빈 화면으로 두지 않고 알린다
};
onMounted(async () => {
  { const c = webEmbed && !props.sonMode ? takeCarry() : null; if (c) { await applyCarry(c); return; } }
  if (!auth.uid) { prefsLoaded.value = true; if (!freshStart) await restoreSnapshot(); else await restoreRankLast(); return; }
  const prefs = await loadUserPrefs(auth.uid);
  const f = prefs?.adminDongFilter;
  if (f) {
    restoring = true;
    if (!freshStart) {
      sido.value = f.sido || '';
      districtCode.value = f.districtCode || '';
      dong.value = f.dong || '';
    }
    kind.value = (f.kind as KindSel) || kind.value;
    applyPeriod(f.periodMonths || 12);
    // 웹은 면적 · 건축년도 칸이 없다 — 예전에 저장한 값이 보이지 않게 걸러 내지 않도록 웹에선 안 불러온다
    if (!webEmbed) {
      areaMin.value = f.areaMin ?? ''; areaMax.value = f.areaMax ?? '';
      yearMin.value = f.yearMin ?? ''; yearMax.value = f.yearMax ?? '';
    }
    await nextTick();
    restoring = false;
  }
  if (props.rankMode && webEmbed) {
    try { const m = Number(localStorage.getItem(RANK_PERIOD_KEY)); if ([3, 6, 12, 24].includes(m)) applyPeriod(m); } catch { /* 그만 */ }
  }
  // 시세예측 — 가장 최근 조회(지역으로 조회 조건, 실거래분석 · 낙찰분석 · 수요분석 모두 조회 때 적는다)의 기간이 우선.
  // 내 설정 DB 의 기간은 수요분석 조회 때만 바뀌어, 실거래분석에서 2년으로 조회해도 다음에 열면 1년으로 덮었다(2026-11-30 사용자)
  if (props.sonMode && [3, 6, 12, 24].includes(Number(regionQ.value?.months))) applyPeriod(Number(regionQ.value!.months));
  prefsLoaded.value = true;
  if (!freshStart) await restoreSnapshot(); // 마지막으로 본 자료가 있으면 그게 우선
  else await restoreRankLast();   // 랭킹분석 — 여기서 한 번 조회한 조건이 있으면 그대로
  if (props.sonMode) void sonGoto();   // 거래랭킹에서 동을 눌러 왔으면 그 동으로(되살린 자료보다 우선)
});

// ===== 랭킹분석 › 거래랭킹 — 1년 거래건수(정상 + 직거래)를 전년 같은 12개월과 견준다. 24개월을 받는다(겹치는 12개월은 저장본) =====
/** lawd 가 비면 시도 전체(거래랭킹 TOP 20 — 시군구 '전체', 2026-12-01) */
const lastQuery = ref<{ lawd: string; kind: KindSel; deal: 'sale' | 'jeonse'; sido?: string } | null>(null);
/** 거래랭킹의 범위 — 이름(제목에 쓴다) + 받을 시군구들.
 *  지금은 조회한 시군구 하나만. 시도 전체 · 전국으로 넓힐 때는 parts 에 그 시군구들을 담고 label 을 '서울특별시' · '전국' 으로 —
 *  받기 · 세기 · 줄 세우기 · 표 제목 · 네이버 링크 · 매물 수 저장은 모두 이 범위를 따르므로 다른 곳은 고치지 않는다 */
type RankScope = { label: string; parts: Array<{ lawd: string; sido: string; gu: string }> };
const rankScope = computed<RankScope | null>(() => {
  const q = lastQuery.value;
  if (!q) return null;
  if (!q.lawd) {   // 시도 전체 — 그 시도의 모든 시군구
    const s = q.sido ?? sido.value; if (!s) return null;
    return { label: `${s} 전체`, parts: districtsOf(s).map((d) => ({ lawd: d.lawdCode, sido: s, gu: d.label })) };
  }
  const sidoName = REGION_GROUPS.find((g) => districtsOf(g.sido).some((d) => d.lawdCode === q.lawd))?.sido ?? sido.value;
  const gu = districtsOf(sidoName).find((d) => d.lawdCode === q.lawd)?.label ?? '';
  return { label: gu || sidoName, parts: [{ lawd: q.lawd, sido: sidoName, gu }] };
});
type RankDeal = DongTradeDetailRow & { sido: string; gu: string };
const rankRows = ref<RankDeal[]>([]);
const rankLoading = ref(false);
// 조회가 끝나면 알림(웹) — rankLoading 이 정의된 뒤에 둔다(앞에 두면 화면이 뜨지 않는다)
watch([loading, rankLoading], ([a, b], [pa, pb]) => { if (wantDone && (pa || pb) && !a && !b) { wantDone = false; toast(errorMsg.value ? '조회하지 못했습니다.' : '조회되었습니다.', errorMsg.value ? 'error' : 'success'); } });
const rankErr = ref('');
let rankKey = '';
const loadRank = async () => {
  const q = lastQuery.value;
  const scope = rankScope.value;
  if (props.rankMode && listView.value === 'top') { void loadRankTop(); return; }   // TOP 20 은 따로(동별 묶음 · 공용 캐시)
  if (!props.rankMode || !q || !scope || !(listView.value === 'top' || listView.value === 'bld' || periodMonths.value > 12)) return;   // 건물랭킹 · 24개월 요약도 24개월 자료를 쓴다
  const key = `${scope.parts.map((x) => x.lawd).join(',')}|${q.kind}|${q.deal}|${asOf.value}`;
  if (key === rankKey) return;
  rankKey = key; rankErr.value = ''; rankNoData.value = '';
  // 받아 둔 시도만 — 다른 시도는 국토부에 새로 받지 않고 안내만(2026-12-01 사용자 '안 나오는 데는 받지 마')
  if (listView.value === 'top' && !readySido.value.includes(scope.parts[0]?.sido ?? '')) { rankRows.value = []; rankNoData.value = `${scope.parts[0]?.sido ?? ''} 실거래 자료가 아직 없습니다 — 받아 둔 지역(서울 · 인천 · 경기)만 나옵니다`; return; }
  rankLoading.value = true;
  try {
    // 시군구마다 차례로(한꺼번에 부르면 한도에 걸린다) — 줄마다 시도 · 시군구를 붙여 둔다(동 이름은 시군구마다 겹친다)
    const all: RankDeal[] = [];
    const errs = new Set<string>();
    for (const part of scope.parts) {
      const res = await fetchDetailsSel({ lawdCd5: part.lawd, propertyType: q.kind, months: 24, dealKind: q.deal });
      if (key !== rankKey) return;
      res.rows.forEach((r) => all.push({ ...r, sido: part.sido, gu: part.gu }));
      if (res.error) errs.add(res.error);
    }
    rankRows.value = all;
    if (errs.size) rankErr.value = [...errs].join(' · ');
  } catch (e) { rankErr.value = userMessage(e, '전년 자료를 받지 못했습니다'); } finally { if (key === rankKey) rankLoading.value = false; }
};
watch([listView, lastQuery, asOf, periodMonths], () => { void loadRank(); });
/** 거래랭킹 TOP 20 — 동별로 묶은 값(거래 · 전년 · 금액 합 · 평 합)을 그날 공용 캐시(rankDongDay)에. 그날 두 번째부터는 바로(20초 → 1초 안, 2026-12-01 사용자)
 *  처음 한 번은 시군구들을 동시에 4곳씩 읽는다(대부분 저장본 읽기 — 차례로 읽어 20초가 걸렸다) */
const rankAgg = ref<RankRow[] | null>(null);
let rankTopKey = '';
/** TOP 20 조회 조건 — 이 탭에서 [조회]를 눌렀을 때만(들어오자마자 예전에 본 시군구 하나로 7곳만 나오던 것, 2026-12-01 사용자) */
const rankTopQ = ref<{ lawd: string; kind: KindSel; deal: 'sale' | 'jeonse'; sido: string; at: number; months?: number } | null>(null);
/** 거래랭킹 기간 — 조회할 때의 기간(3 · 6 · 12 · 24개월, 2026-12-02 사용자). 이전 같은 기간과 견준다 — 2년은 자료가 3년치라 견줄 이전 2년이 없다 */
const rkN = computed(() => rankTopQ.value?.months ?? 12);
const rkPrevOk = computed(() => rkN.value <= 12);
const rkCurLab = computed(() => `최근 ${periodText(rkN.value)}`);
const rkPrevLab = computed(() => (rkN.value === 12 ? '전년' : `이전 ${periodText(rkN.value)}`));
const rankTopScope = computed<RankScope | null>(() => {
  const q = rankTopQ.value; if (!q) return null;
  if (!q.lawd) return { label: `${q.sido} 전체`, parts: districtsOf(q.sido).map((d) => ({ lawd: d.lawdCode, sido: q.sido, gu: d.label })) };
  const gu = districtsOf(q.sido).find((d) => d.lawdCode === q.lawd)?.label ?? '';
  return { label: gu || q.sido, parts: [{ lawd: q.lawd, sido: q.sido, gu }] };
});
const loadRankTop = async () => {
  const q = rankTopQ.value; const scope = rankTopScope.value;
  if (!q || !scope) return;
  const day = (() => { const d = new Date(q.at); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; })();
  const key = cacheKey('rk1', scope.parts.length > 1 ? `${scope.parts[0].sido}-all` : scope.parts[0].lawd, q.kind, q.deal, day, `m${q.months ?? 12}`);
  if (key === rankTopKey && rankAgg.value) return;
  rankTopKey = key; rankErr.value = ''; rankNoData.value = ''; rankAgg.value = null;
  if (!readySido.value.includes(scope.parts[0]?.sido ?? '')) { rankNoData.value = `${scope.parts[0]?.sido ?? ''} 실거래 자료가 아직 없습니다 — 받아 둔 지역(서울 · 인천 · 경기)만 나옵니다`; return; }
  rankLoading.value = true;
  try {
    const hit = await readCacheEntry<RankRow[]>('rankDongDay', key, 36 * 3600 * 1000).catch(() => null);
    if (key !== rankTopKey) return;
    if (hit?.value?.length) { rankAgg.value = hit.value; return; }
    const all: RankDeal[] = []; const errs = new Set<string>();
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(4, scope.parts.length) }, async () => {
      while (i < scope.parts.length) {
        const part = scope.parts[i]; i += 1;
        const res = await fetchDetailsSel({ lawdCd5: part.lawd, propertyType: q.kind, months: 24, dealKind: q.deal }).catch((e) => ({ rows: [], error: userMessage(e, '못 받음') } as { rows: DongTradeDetailRow[]; error?: string }));
        res.rows.forEach((r) => all.push({ ...r, sido: part.sido, gu: part.gu }));
        if (res.error) errs.add(res.error);
      }
    }));
    if (key !== rankTopKey) return;
    const agg = aggByDong(all, q.at, q.months ?? 12);
    rankAgg.value = agg;
    if (errs.size) rankErr.value = [...errs].join(' · ');
    else void writeCache('rankDongDay', key, agg);   // 덜 받은 날은 적지 않는다
  } finally { if (key === rankTopKey) rankLoading.value = false; }
};
/** 거래랭킹 탭 — 읍면동 칸을 뺀다 */
const noDongPick = computed(() => !!props.rankMode && listView.value === 'top');
/** 시군구를 비워 두고 시도 전체로 조회할 수 있는 탭 — 거래랭킹 · 랭킹지도(2026-12-01 사용자) */
const sidoAllOk = computed(() => !!props.rankMode && (listView.value === 'top' || listView.value === 'map'));
/** 랭킹지도 시도 전체 — 받아 둔 시도만(나머지는 안내, 국토부에 새로 받지 않는다) */
const runMapAll = () => {
  if (!sido.value) return;
  if (!readySido.value.includes(sido.value)) { notice.value = `${sido.value} 실거래 자료가 아직 없습니다 — 받아 둔 지역(서울 · 인천 · 경기)만 나옵니다`; return; }
  notice.value = ''; dong.value = ''; mapRun.value += 1;
};
const RANK_MIN = 5;
/** 실거래를 받아 둔 시도 — 거래랭킹 TOP 20 은 이 시도만 계산한다 */
const RANK_READY_SIDO = ['서울특별시', '인천광역시', '경기도'];   // 서울 · 경기도 다 받았다(2026-12-06 사용자)
/** 실거래를 받아 둔 시도 — 처음엔 위 셋, DB 에 쌓인 시도가 더 있으면 저절로 더해진다(웹 · 하루 한 번 확인). 못 받는 시도는 고르는 칸에서 회색 */
const readySido = ref<string[]>([...RANK_READY_SIDO]);
if (webEmbed) void readyTradeSidos(REGION_GROUPS).then((l) => { if (l.length) readySido.value = [...new Set([...RANK_READY_SIDO, ...l])]; }).catch(() => { /* 그대로 */ });
const rankNoData = ref('');
/** ps · pys — 최근 1년 정상 · 직거래 금액 합 · 평 합(평균가 · 평균 평형) */
type RankRow = { id: string; name: string; sido: string; gu: string; cur: number; prev: number; pct: number | null; ps: number; pys: number };
/** 동마다 이번 1년 · 전년 1년 거래건수(계약해제 제외) */
/** months — 이번 기간(최근 N개월)과 그 앞 같은 길이. 2년이면 앞 2년 자료가 없어(3년치만) 견주지 않는다(prev 0) */
const aggByDong = (rows: RankDeal[], at: number = asOf.value, months = 12): RankRow[] => {
  const s12 = tradeWindowOf(at, months).start.getTime();
  const s24 = months <= 12 ? tradeWindowOf(at, months * 2).start.getTime() : Infinity;
  const m = new Map<string, RankRow>();
  rows.forEach((r) => {
    if (r.kind === '계약해제' || !r.umdNm || !r.dealTime) return;
    const id = `${r.sido}|${r.gu}|${r.umdNm}`;
    const e = m.get(id) ?? { id, name: r.umdNm, sido: r.sido, gu: r.gu, cur: 0, prev: 0, pct: null, ps: 0, pys: 0 };
    if (r.dealTime >= s12) { e.cur += 1; e.ps += r.priceWon > 0 ? r.priceWon : 0; e.pys += r.pyeong > 0 ? r.pyeong : 0; } else if (r.dealTime >= s24) e.prev += 1;
    m.set(id, e);
  });
  return [...m.values()].map((v) => ({ ...v, pct: v.prev > 0 ? ((v.cur - v.prev) / v.prev) * 100 : null }));
};
/** 랭킹에도 층 필터(전체 · 같은층 · 층 선택)가 걸린다 — 거래랭킹 · 건물랭킹 모두(2026-12-07 사용자) */
const rankRowsF = computed(() => (fltFloor.value || rngOn.value ? rankRows.value.filter((r) => passExtra(r)) : rankRows.value));
const rankByDong = computed<RankRow[]>(() => aggByDong(rankRowsF.value));
/** 웹 랭킹분석 › 건물랭킹 — 조회한 기간 · 종류의 실거래를 건물(동 + 지번)로 묶어 많이 팔린 순(2026-11-08).
 *  이름은 비거나 표기가 달라 지번으로 묶고 이름은 가장 많이 쓰인 것으로 보인다. 읍면동을 고르면 그 동만, 계약해제는 뺀다 */
type BldRow = { rank?: number; id: string; name: string; umd: string; jibun: string; addr: string; deals: DongTradeDetailRow[]; n: number; direct: number; trend: number | null; avg: number; perPy: number; last: string; aMin: number; aMax: number; year: number };
/** 건물랭킹 자료 — 24개월까지 고를 수 있어 거래랭킹이 받는 24개월 자료(rankRows)를 쓴다. 아직 못 받았으면 조회한 자료(12개월) */
const bldSrc = computed<DongTradeDetailRow[]>(() => (rankRows.value.length ? rankRowsF.value : fltFloor.value || rngOn.value ? all.value.filter((r) => passExtra(r)) : all.value));
/** 신축 빼기 — 준공 2년 안 된 건물(분양 직후 첫 거래가 몰려 위로 올라온다)은 빼고 본다. 이 브라우저에 남긴다 */
const BLD_NEW_KEY = 'adm.bld.noNew';
const bldNoNew = ref((() => { try { return localStorage.getItem(BLD_NEW_KEY) === '1'; } catch { return false; } })());
watch(bldNoNew, (v) => { try { localStorage.setItem(BLD_NEW_KEY, v ? '1' : '0'); } catch { /* 그만 */ } });
const bldRankAll = computed<BldRow[]>(() => {
  const m = new Map<string, DongTradeDetailRow[]>();
  const newFrom = new Date().getFullYear() - 1;   // 올해 · 지난해 준공 = 신축(thisYear 는 아래에서 선언돼 여기서 쓰면 처음 그릴 때 멈췄다)
  bldSrc.value.forEach((r) => {
    if (r.kind === '계약해제' || !r.jibun || !inWindow(r)) return;
    if (bldNoNew.value && r.buildYear >= newFrom) return;
    if (dong.value && r.umdNm !== dong.value) return;
    const id = `${r.umdNm}|${r.jibun}`;
    const l = m.get(id); if (l) l.push(r); else m.set(id, [r]);
  });
  const out = [...m.entries()].map(([id, l]) => {
    const names = new Map<string, number>(); l.forEach((r) => { const t = (r.name || '').trim(); if (t) names.set(t, (names.get(t) ?? 0) + 1); });
    const name = [...names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
    const priced = l.filter((r) => r.priceWon > 0);
    const avg = priced.length ? priced.reduce((t, r) => t + r.priceWon, 0) / priced.length : 0;
    const pyRows = priced.filter((r) => r.pyeong > 0);
    const perPy = pyRows.length ? pyRows.reduce((t, r) => t + r.priceWon / r.pyeong, 0) / pyRows.length : 0;
    const areas = l.map((r) => r.areaM2).filter((a) => a > 0);
    /* 주소 — 시도 · 시군구까지(거래랭킹 자료는 줄마다 시도 · 시군구가 붙어 있다, 아니면 지금 고른 지역) */
    const f = l[0] as DongTradeDetailRow & { sido?: string; gu?: string };
    const addr = [f.sido || sido.value, f.gu || district.value?.label || '', l[0].umdNm, l[0].jibun].filter(Boolean).join(' ');
    const deals = [...l].sort((a, b) => b.contractDate.localeCompare(a.contractDate));
    /* 직거래 건수 · 가격 흐름(최근 3건 평당가 평균 ÷ 전체 평당가 평균 − 1) */
    const direct = l.filter((r) => r.kind === '직거래').length;
    const py = (r: DongTradeDetailRow) => (r.priceWon > 0 && r.pyeong > 0 ? r.priceWon / r.pyeong : 0);
    const pys = deals.map(py).filter((v) => v > 0);
    const recent = pys.slice(0, 3); const avgAll = pys.length ? pys.reduce((t, v) => t + v, 0) / pys.length : 0;
    const trend = pys.length >= 4 && avgAll > 0 ? (recent.reduce((t, v) => t + v, 0) / recent.length) / avgAll - 1 : null;
    return { id, name, umd: l[0].umdNm, jibun: l[0].jibun, addr, deals, n: l.length, direct, trend, avg, perPy, last: l.map((r) => r.contractDate).sort().slice(-1)[0] ?? '',
      aMin: areas.length ? Math.min(...areas) : 0, aMax: areas.length ? Math.max(...areas) : 0, year: l.find((r) => r.buildYear > 0)?.buildYear ?? 0 };
  });
  return out.sort((a, b) => (b.n - a.n) || b.last.localeCompare(a.last)).map((b, i) => ({ ...b, rank: i + 1 }));
});
/** 건물랭킹 검색(2026-12-13 사용자) — 건물명 · 동 · 지번. 글이 있으면 30위 밖 건물까지 찾고, 순위 숫자는 그대로 */
const bldQ = ref('');
const bldRank = computed<BldRow[]>(() => {
  const q = bldQ.value.replace(/\s+/g, '');
  if (!q) return bldRankAll.value.slice(0, 30);
  return bldRankAll.value.filter((b) => `${b.name}${b.umd}${b.jibun}`.replace(/\s+/g, '').includes(q)).slice(0, 30);   // 30곳까지 — 건물마다 대장 · 경매 자료를 받으니 늘리지 않는다
});
/** 머리글 정렬 — 누르면 내림차순 ▼ → 오름차순 ▲(2026-11-08). 순위 숫자는 많이 팔린 순 그대로 */
type BldSortKey = 'rank' | 'name' | 'addr' | 'year' | 'area' | 'elev' | 'hh' | 'n' | 'avg' | 'perPy' | 'jr' | 'sale' | 'saleRate' | 'last';
const bldSort = ref<{ k: BldSortKey; desc: boolean }>({ k: 'rank', desc: false });
const bldSortBy = (k: BldSortKey) => { bldSort.value = bldSort.value.k === k ? { k, desc: !bldSort.value.desc } : { k, desc: !['rank', 'name', 'addr'].includes(k) }; };
const bldArrow = (k: BldSortKey) => (bldSort.value.k === k ? (bldSort.value.desc ? '▼' : '▲') : '▼');
const bldView = computed<BldRow[]>(() => {
  const { k, desc } = bldSort.value;
  const val = (b: BldRow): number | string => (k === 'rank' ? b.rank ?? 0 : k === 'name' ? b.name : k === 'addr' ? `${b.umd} ${b.jibun}` : k === 'year' ? b.year
    : k === 'area' ? b.aMin : k === 'elev' ? (bldElev.value[b.id] ?? -1) : k === 'hh' ? (bldHh.value[b.id] ? b.n / bldHh.value[b.id] : -1) : k === 'n' ? b.n : k === 'avg' ? b.avg : k === 'perPy' ? b.perPy
      : k === 'jr' ? (bldJRate.value[b.id] ?? -1) : k === 'sale' ? (saleOf(b) ? saleOf(b)!.n / b.n : -1) : k === 'saleRate' ? (saleOf(b)?.rate || -1) : b.last);
  return [...bldRank.value].sort((a, b) => { const x = val(a); const y = val(b); const c = typeof x === 'string' ? x.localeCompare(String(y), 'ko') : x - (y as number); return desc ? -c : c; });
});
const bldTotal = computed(() => {
  const ids = new Set<string>(); bldSrc.value.forEach((r) => { if (r.kind !== '계약해제' && r.jibun && inWindow(r) && (!dong.value || r.umdNm === dong.value) && !(bldNoNew.value && r.buildYear >= new Date().getFullYear() - 1)) ids.add(`${r.umdNm}|${r.jibun}`); });
  return ids.size;
});
/** 위 기간 단추 — 건물랭킹에서만 24개월까지. 다른 탭으로 가면 12개월로 돌린다(그 탭 자료는 12개월까지) */
/* 랭킹분석 — 랭킹지도 · 건물랭킹은 24개월까지. 거래랭킹은 '최근 1년 대 전년'이라 기간이 뜻이 없어 24개월은 뺀다(2026-11-08) */
// 거래랭킹도 2년까지(2026-12-02 사용자) — 2년은 이전 기간과 견주지 않는다
// 실거래분석도 2년까지(2026-12-07 사용자 '1년 옆에 2년') — 조회는 고른 기간만큼 받는다(load 의 months)
const WEB_PERIODS = computed(() => [...WEB_PERIODS_BASE, 24]);
/* 랭킹분석 기간은 이 브라우저에 남겨 새로고침해도 그대로(24개월은 건물랭킹에서만, 2026-11-08) */
const RANK_PERIOD_KEY = 'adm.rank.period';
watch(periodMonths, (m) => { if (props.rankMode && webEmbed) { try { localStorage.setItem(RANK_PERIOD_KEY, String(m)); } catch { /* 그만 */ } } });
/** 주소 복사 — 누르면 '복사됨'이 1.5초 보인다 */
const bldCopied = ref('');
const copyBldAddr = async (b: BldRow) => {
  try { await navigator.clipboard.writeText(b.addr); } catch { const ta = document.createElement('textarea'); ta.value = b.addr; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch { /* 그만 */ } ta.remove(); }
  bldCopied.value = b.id; window.setTimeout(() => { if (bldCopied.value === b.id) bldCopied.value = ''; }, 1500);
};
/** 건물마다 엘베 — 건축물대장(30일 저장)에서. 순위가 바뀌면 새로 오른 건물만 3곳씩 찾는다. undefined 찾는 중 · null 모름 · 숫자 승강기 수 */
const bldElev = ref<Record<string, number | null>>({});
const bldHh = ref<Record<string, number>>({});   // 세대수(건축물대장)
let bldElevRun = 0;
watch([bldRank, listView], async ([list]) => {   // 건물랭킹 탭을 열 때도
  if (!webEmbed || listView.value !== 'bld') return;
  const run = ++bldElevRun;
  const todo = list.filter((b) => !(b.id in bldElev.value));
  for (let i = 0; i < todo.length; i += 3) {
    const part = todo.slice(i, i + 3);
    const got = await Promise.all(part.map((b) => getBuildingFacts(b.addr).catch(() => null)));
    if (run !== bldElevRun) return;
    const next = { ...bldElev.value };
    const hh = { ...bldHh.value };
    part.forEach((b, k) => { const f = got[k]; next[b.id] = f && typeof f.elevator === 'number' ? f.elevator : null; if (f && f.households) hh[b.id] = f.households; });
    bldElev.value = next; bldHh.value = hh;
  }
}, { immediate: true });
const bldAreaText = (lo: number, hi: number) => { if (!lo) return '-'; const u = areaUnit.value === 'py'; const f = (v: number) => (u ? v / 3.3058 : v).toFixed(1); return `${lo === hi ? f(lo) : `${f(lo)}~${f(hi)}`}${u ? '평' : '㎡'}`; };
const elevText = (id: string) => { const e = bldElev.value[id]; return e === undefined ? '' : e === null ? '모름' : e > 0 ? '있음' : '없음'; };   // 머리글 '엘베' 아래라 짧게
const elevCls = (id: string) => { const e = bldElev.value[id]; return e === undefined ? '' : e === null ? 'u' : e > 0 ? 'y' : 'n'; };
/** 전세가율 — 같은 건물 전세 보증금 평균 ÷ 매매 평균. 매매로 조회했을 때만, 전세 24개월을 따로 받는다 */
const bldJeonse = ref<DongTradeDetailRow[]>([]);
let bldJKey = '';
watch([listView, lastQuery, asOf], async () => {
  const q = lastQuery.value; const scope = rankScope.value;
  if (!webEmbed || !props.rankMode || listView.value !== 'bld' || !q || !scope || q.deal !== 'sale') return;
  const key = `${scope.parts.map((x) => x.lawd).join(',')}|${q.kind}|${asOf.value}`;
  if (key === bldJKey) return;
  bldJKey = key; const out: DongTradeDetailRow[] = [];
  for (const part of scope.parts) {
    try { const res = await fetchDetailsSel({ lawdCd5: part.lawd, propertyType: q.kind, months: 24, dealKind: 'jeonse' }); if (key !== bldJKey) return; out.push(...res.rows); } catch { /* 이 구는 건너뛴다 */ }
  }
  bldJeonse.value = out;
}, { immediate: true });
const bldJRate = computed<Record<string, number>>(() => {
  const by = new Map<string, number[]>();
  bldJeonse.value.forEach((r) => { if (r.kind === '계약해제' || !(r.priceWon > 0) || !inWindow(r)) return; const id = `${r.umdNm}|${r.jibun}`; const l = by.get(id); if (l) l.push(r.priceWon); else by.set(id, [r.priceWon]); });
  const out: Record<string, number> = {};
  bldRank.value.forEach((b) => { const l = by.get(b.id); if (l && l.length && b.avg > 0) out[b.id] = (l.reduce((t, v) => t + v, 0) / l.length) / b.avg; });
  return out;
});
/** 경매 매각사례 — 웹(운영자)이 모아 둔 매각물건에서 같은 지번 건수 · 평균 매각가율. 운영자가 아니면 칸이 없다 */
const saleCaseIndex = inject<null | (() => Promise<Map<string, { n: number; rate: number }> | null>)>('saleCaseIndex', null);
/** 건물랭킹 경매 칸(운영) — 위에서 고른 기간 안 낙찰 건수 · 그중 기간 안 매도 · 매각가율(2026-12-01 사용자: 거래건수와 같은 기간으로 견주게).
 *  매도는 시세분석 · 수요분석과 같은 셈(auctionNear.matchAllAfter — 낙찰 뒤 2년 안 같은 호수 매매, 거래 한 건은 낙찰 한 건에만) */
const bldAucOn = computed(() => !!saleCaseIndex && webEmbed && listView.value === 'bld');
/** 동 이름 → 그 동 낙찰 전부(마이 자료) */
const bldAucByDong = shallowRef<Map<string, AucRec[]>>(new Map());
/** '동|지번' → 호실 목록(공동주택가격) — 실거래 호수 맞추기 */
const bldAucUnits = shallowRef<Record<string, ApartUnit[]>>({});
const ymdOf = (iso: string) => iso.replace(/\D/g, '');
let bldAucSeq = 0;
watch(() => [bldAucOn.value, sido.value, [...new Set(bldRank.value.map((b) => b.umd))].join(','), dateFrom.value, dateTo.value, loadedDeal.value] as const, async ([on, sd, dongs, from]) => {
  const seq = ++bldAucSeq;
  if (!on || !dongs) return;
  const need = dongs.split(',').filter((d) => d && !bldAucByDong.value.has(d));
  if (need.length) {
    const got = new Map(bldAucByDong.value);
    await Promise.all(need.map(async (d) => { got.set(d, await auctionsOfDong(sd, d).catch(() => [] as AucRec[])); }));
    if (seq !== bldAucSeq) return;
    bldAucByDong.value = got;
  }
  if (loadedDeal.value !== 'sale') return;
  // 낙찰 뒤 이 건물 매매가 있는 지번만 호실 목록을 받는다(요청을 줄이려고)
  const f = ymdOf(from);
  const lots = bldRank.value.filter((b) => {
    const k = `${b.umd}|${b.jibun}`; if (k in bldAucUnits.value) return false;
    const aucs = (bldAucByDong.value.get(b.umd) ?? []).filter((a) => a.lot === b.jibun && a.ho && a.ymd >= f);
    return aucs.some((a) => b.deals.some((r) => ymdOf(r.contractDate) > a.ymd));
  });
  if (!lots.length) return;
  const got: Record<string, ApartUnit[]> = {};
  const b10Of = new Map<string, string>();
  await runLimited(lots, 8, async (b) => {
    let b10 = b10Of.get(b.umd);
    if (b10 === undefined) {
      const a0 = (bldAucByDong.value.get(b.umd) ?? []).find((a) => a.lot === b.jibun);
      b10 = a0 ? ((await lookupAddress(a0.addr, { withPrice: false }).catch(() => null))?.region?.bCode10 ?? '') : '';
      b10Of.set(b.umd, b10);
    }
    got[`${b.umd}|${b.jibun}`] = b10 ? await fetchApartUnits(b10, b.jibun).catch(() => [] as ApartUnit[]) : [];
  }, () => seq !== bldAucSeq);
  if (seq === bldAucSeq) bldAucUnits.value = { ...bldAucUnits.value, ...got };
}, { immediate: true });
type BldAuc = { n: number; sold: number | null; wait: boolean; rate: number };
const bldAucStat = computed(() => {
  const out: Record<string, BldAuc> = {};
  if (!bldAucOn.value) return out;
  const f = ymdOf(dateFrom.value); const t = ymdOf(dateTo.value) || '99999999';
  const sale = loadedDeal.value === 'sale';
  bldRank.value.forEach((b) => {
    const lotAll = (bldAucByDong.value.get(b.umd) ?? []).filter((a) => a.lot === b.jibun);
    const inWin = lotAll.filter((a) => a.ymd >= f && a.ymd <= t);
    if (!inWin.length) return;
    const rates = inWin.map((a) => a.rate).filter((x) => x > 0);
    const rate = rates.length ? rates.reduce((x, y) => x + y, 0) / rates.length : 0;
    if (!sale) { out[b.id] = { n: inWin.length, sold: null, wait: false, rate }; return; }
    const k = `${b.umd}|${b.jibun}`;
    const needUnits = inWin.some((a) => a.ho && b.deals.some((r) => ymdOf(r.contractDate) > a.ymd));
    if (needUnits && !(k in bldAucUnits.value)) { out[b.id] = { n: inWin.length, sold: null, wait: true, rate }; return; }
    const units = bldAucUnits.value[k] ?? [];
    const hit = matchAllAfter(aucsForMatch(lotAll, f), b.deals, (r) => unitLabelOf(units, r.areaM2, r.floorNum), (r) => [r.contractDate, r.priceWon, r.floorNum, Math.round(r.areaM2 * 100)].join('|'));
    out[b.id] = { n: inWin.length, sold: inWin.filter((a) => hit.has(a.i)).length, wait: false, rate };
  });
  return out;
});
const saleOf = (b: BldRow): BldAuc | null => bldAucStat.value[b.id] ?? null;
const pct = (v: number) => `${Math.round(v * 100)}%`;
/** 건물 거래 목록 팝업 — 줄 · 화살표를 누르면 그 건물의 거래를 최근 순으로(계약일 · 층 · 전용 ㎡/평 · 거래가 · 평당가 · 구분) */
const bldOpen = ref<BldRow | null>(null);
const bldKindName = computed(() => (kind.value === 'apt' ? 'apt' : kind.value === 'officetel' ? 'officetel' : 'villa') as 'apt' | 'officetel' | 'villa');
const bldNaver = (b: BldRow) => { void openNaverSpot(`${b.addr}${b.name ? ` ${b.name}` : ''}`, bldKindName.value); };
const bldPlanetOk = ref('');
const bldPlanet = (b: BldRow) => { void openPlanetSpot(`${b.umd} ${b.jibun}`).then(() => { bldPlanetOk.value = b.id; window.setTimeout(() => { if (bldPlanetOk.value === b.id) bldPlanetOk.value = ''; }, 900); }); };
const onBldKey = (e: KeyboardEvent) => { if (e.key === 'Escape') bldOpen.value = null; };
watch(bldOpen, (v) => { if (v) window.addEventListener('keydown', onBldKey); else window.removeEventListener('keydown', onBldKey); });
onBeforeUnmount(() => window.removeEventListener('keydown', onBldKey));
const bldWon = (w: number) => { if (!(w > 0)) return '-'; const e = Math.floor(w / 1e8); const mm = Math.round((w % 1e8) / 1e4); return e ? `${e}억${mm ? ` ${mm.toLocaleString('ko-KR')}만` : ''}` : `${mm.toLocaleString('ko-KR')}만`; };
// ===== 거래랭킹 TOP 20(2026-12-01 사용자 · 시안 rank_mock) — 시도 전체 또는 시군구 안 동네, 최근 1년 고정 =====
type RankSort = 'cur' | 'up' | 'down' | 'auc' | 'rate' | 'clear';
const RANK_SORTS: Array<{ key: RankSort; label: string; ops?: boolean }> = [
  { key: 'cur', label: '거래량순' }, { key: 'up', label: '거래급증' }, { key: 'down', label: '거래급감' },
  { key: 'auc', label: '경매비중 낮은순', ops: true }, { key: 'rate', label: '낙찰가율 낮은순', ops: true }, { key: 'clear', label: '매물소화 짧은순' },
];
const rankSort = ref<RankSort>('cur');
/** 정렬이 걸린 표 칸 — 머리 파랑 + ▼/▲, 칸 전체 옅은 파랑(정렬 단추가 많아 헷갈렸다 — 2026-12-01 사용자) */
type RankCol = 'cur' | 'pct' | 'auc' | 'rate' | 'clear';
const RANK_COL_OF: Record<RankSort, RankCol> = { cur: 'cur', up: 'pct', down: 'pct', auc: 'auc', rate: 'rate', clear: 'clear' };
const rkOn = (c: RankCol) => RANK_COL_OF[rankSort.value] === c;
/** 화살표 — 큰 값이 위(▼) · 작은 값이 위(▲) */
const rkArrow = computed(() => (['cur', 'up'].includes(rankSort.value) ? '▼' : '▲'));
/** 머리를 눌러도 정렬 — 증감은 급증 ↔ 급감을 오간다 */
const rkHeadSort = (c: RankCol) => { rankSort.value = c === 'pct' ? (rankSort.value === 'up' ? 'down' : 'up') : c; };
/** 매물수 기본 — 동마다 아직 안 적었으면 이 값(사용자가 칸에서 바꾼다, 수요분석 총 매물수와 같은 저장 칸) */
const RANK_LISTINGS_DEFAULT = 100;
const rankManual = ref<Record<string, { units?: number; listings?: number }>>({});
const rankManualKey = (r: RankRow) => `${rankTopQ.value?.kind ?? kind.value}|${r.gu}|${r.name}`;
watch(() => auth.uid, async (uid) => { if (!uid) return; const p = await loadUserPrefs(uid).catch(() => null); rankManual.value = { ...(p?.adminRegionManual ?? {}) }; }, { immediate: true });
/** 매물수 고치기 — 저장 직전에 다시 읽어 합친다(수요분석이 같은 칸을 쓴다) */
const setRankListings = async (r: RankRow, raw: string) => {
  const n = Number(String(raw).replace(/[^\d]/g, ''));
  const k = rankManualKey(r);
  const apply = (m: Record<string, { units?: number; listings?: number }>) => ({ ...m, [k]: { ...(m[k] ?? {}), listings: n > 0 ? n : undefined } });
  rankManual.value = apply(rankManual.value);
  if (!auth.uid) return;
  const p = await loadUserPrefs(auth.uid).catch(() => null);
  await saveUserPrefs(auth.uid, { adminRegionManual: apply({ ...(p?.adminRegionManual ?? {}) }) });
};
const rankListings = (r: RankRow) => rankManual.value[rankManualKey(r)]?.listings ?? null;
/** 경매비중 등급(2026-12-07 사용자 '양호 · 주의 · 위험 써 놓자') — 인천 동별 1년 분포로 잡은 선: 15% 아래 양호(아래쪽 30%) · 40% 이상 위험(위쪽 20%). 기간을 바꿔도 같은 선에 댄다 */
const AUC_OK = 15; const AUC_BAD = 40;
const aucLv = (raw: number) => { const pct = Math.round(raw * 10) / 10; return aucLvOf(pct); };   // 화면에 보이는 값(소수 한 자리)으로 등급을 매긴다 — 14.96 이 '15.0% 양호'로 보이지 않게
const aucLvOf = (pct: number) => (pct < AUC_OK ? { t: '양호', c: 'ok' } : pct >= AUC_BAD ? { t: '위험', c: 'bad' } : { t: '주의', c: 'warn' });
/** 낙찰 — 운영 · 빌라만. 마이가 모은 매각물건 중 그 동 최근 1년 낙찰(경매비중 = 낙찰 건수 ÷ 총 거래건수, 낙찰가율 = 가운데 값) */
const rankAuc = ref<Record<string, { n: number; rate: number | null }>>({});
let rankAucJob = 0;
watch([() => rankAgg.value, () => auth.email], async () => {
  const job = ++rankAucJob; rankAuc.value = {};
  if (!isAdminEmail(auth.email) || listView.value !== 'top' || (rankTopQ.value?.kind ?? 'villa') !== 'villa') return;
  const s = tradeWindowOf(rankTopQ.value?.at ?? asOf.value, rkN.value).start; const from = `${s.getFullYear()}${String(s.getMonth() + 1).padStart(2, '0')}${String(s.getDate()).padStart(2, '0')}`;
  const out: Record<string, { n: number; rate: number | null }> = {};
  // 시도마다 한 번에 센다(동마다 따로 세면 경기도 800여 동에서 한참 걸렸다)
  const bySido = new Map<string, RankRow[]>(); (rankAgg.value ?? []).forEach((r) => { if (r.cur <= 0) return; const l = bySido.get(r.sido); if (l) l.push(r); else bySido.set(r.sido, [r]); });
  for (const [sd, rows] of bySido) {
    const st = await auctionStatsOfDongs(sd, rows.map((r) => r.name), from).catch(() => new Map<string, { n: number; rates: number[] }>());
    if (job !== rankAucJob) return;
    rows.forEach((r) => { const v = st.get(r.name); if (v) out[r.id] = { n: v.n, rate: medianOf(v.rates) || null }; });
  }
  rankAuc.value = out;
});
/** 회전율 — 1년 거래 ÷ 총 세대수. 세대수는 받아 둔 동만(여기서 새로 받지 않는다) */
const rankUnits = ref<Record<string, number>>({});
/** 선정물건이 있는 동 — 내 물건 주소에 그 동 이름이 든 곳 */
const auctionStore = useAuctionStore();
const rankSelDongs = computed(() => new Set(auctionStore.auctions.map((a) => String(a.address ?? '')).filter(Boolean)));
const rankHasSel = (r: RankRow) => { for (const a of rankSelDongs.value) if ((a.includes(` ${r.name} `) || a.endsWith(` ${r.name}`)) && a.startsWith(r.sido.slice(0, 2))) return true; return false; };
type RankView = RankRow & { no: number; avg: number; py: number; aucN: number | null; aucPct: number | null; rate: number | null; listings: number; listingsSet: boolean; clear: number | null; turn: number | null; sel: boolean };
const rankAll = computed<RankView[]>(() => {
  const base = (rankAgg.value ?? []).filter((r) => r.cur > 0);
  const order = [...base].sort((a, b) => (b.cur - a.cur) || a.name.localeCompare(b.name, 'ko'));
  const noOf = new Map(order.map((r, i) => [r.id, i + 1]));
  return base.map((r) => {
    const au = rankAuc.value[r.id]; const ls = rankListings(r); const listings = ls ?? RANK_LISTINGS_DEFAULT; const units = rankUnits.value[r.id];
    return {
      ...r, no: noOf.get(r.id) ?? 0, avg: r.cur ? r.ps / r.cur : 0, py: r.cur ? r.pys / r.cur : 0,
      aucN: au ? au.n : null, aucPct: au ? (au.n / r.cur) * 100 : null, rate: au ? au.rate : null,
      listings, listingsSet: ls != null, clear: r.cur > 0 ? listings / (r.cur / rkN.value) : null,   // 월 거래 = 기간 거래 ÷ 기간 개월
      turn: units && units > 0 ? ((r.cur * 12) / rkN.value / units) * 100 : null, sel: rankHasSel(r),   // 회전율은 1년 기준(기간 거래를 1년으로 늘려)
    };
  });
});
/** 정렬한 TOP 20 — 값이 없는 동은 맨 아래, 급증 · 급감은 전년 RANK_MIN 건 이상만 */
const rankTop = computed<RankView[]>(() => {
  const k = rankSort.value; const last = (v: number | null, asc: boolean) => (v == null ? (asc ? Infinity : -Infinity) : v);
  let list = rankAll.value;
  if (k === 'up' || k === 'down') list = list.filter((r) => r.pct !== null && r.prev >= RANK_MIN);
  const by: Record<RankSort, (a: RankView, b: RankView) => number> = {
    cur: (a, b) => a.no - b.no,
    up: (a, b) => (b.pct! - a.pct!) || (b.cur - a.cur),
    down: (a, b) => (a.pct! - b.pct!) || (b.prev - a.prev),
    auc: (a, b) => (last(a.aucPct, true) - last(b.aucPct, true)) || (a.no - b.no),
    rate: (a, b) => (last(a.rate, true) - last(b.rate, true)) || (a.no - b.no),
    clear: (a, b) => (last(a.clear, true) - last(b.clear, true)) || (a.no - b.no),
  };
  return [...list].sort(by[k]).slice(0, 20);
});
/** 경매비중 아래 '낙찰 N → 매도 · 보유' — 보이는 TOP 20 중 낙찰이 있는 동만, 수요분석 경매비중과 같은 셈 · 같은 하루 공용 캐시(2026-12-01 사용자) */
const rankShare = ref<Record<string, AucShare | null>>({});
let rankShareJob = 0;
watch(() => [rankTop.value.map((r) => r.id).join(','), Object.keys(rankAuc.value).length] as const, async () => {
  const job = ++rankShareJob;
  const q = rankTopQ.value; if (!q || !isAdminEmail(auth.email) || (q.kind ?? 'villa') !== 'villa' || q.deal !== 'sale') return;
  const todo = rankTop.value.filter((r) => rankAuc.value[r.id]?.n && !(r.id in rankShare.value));
  await runLimited(todo, 3, async (r) => {
    const lawd = districtsOf(r.sido).find((d) => d.label === r.gu)?.lawdCode; if (!lawd) return;
    const v = await aucShareOf({ sido: r.sido, lawd, dong: r.name, kind: 'villa', months: 12, at: q.at }).catch(() => null);
    if (job === rankShareJob) rankShare.value = { ...rankShare.value, [r.id]: v };
  }, () => job !== rankShareJob);
});
watch(rankTopQ, () => { rankShare.value = {}; });
watch(rankTop, async (rows) => {
  const k = rankTopQ.value?.kind ?? kind.value; const need = rows.filter((r) => !(r.id in rankUnits.value));
  if (!need.length) return;
  const unitsOf = async (addr: string) => {
    if (k !== 'all') return peekDongUnitCount(addr, k).catch(() => undefined);
    const v = await Promise.all(REAL_KINDS.map((t) => peekDongUnitCount(addr, t).catch(() => undefined)));   // 전체 — 세 종류 세대수 합
    return v.some((x) => x === undefined) ? undefined : v.reduce<number>((a, x) => a + (x ?? 0), 0);
  };
  const got = await Promise.all(need.map((r) => unitsOf(`${r.sido} ${r.gu} ${r.name}`)));
  const add: Record<string, number> = {}; need.forEach((r, i) => { add[r.id] = got[i] ?? -1; });
  rankUnits.value = { ...rankUnits.value, ...add };
});
/** 줄을 누르면 그 동 시세분석(지역으로)으로 — 시세분석은 되살린 마지막 자료보다 이 동을 먼저 조회한다(sonGoto) */
const goRankSon = (r: RankRow) => {
  const lawd = districtsOf(r.sido).find((d) => d.label === r.gu)?.lawdCode ?? '';
  try { sessionStorage.setItem(SON_GOTO_KEY, JSON.stringify({ sido: r.sido, lawd, dong: r.name, kind: realKind(rankTopQ.value?.kind ?? kind.value), deal: rankTopQ.value?.deal ?? 'sale' })); } catch { /* 그만 */ }
  window.dispatchEvent(new Event('adm:son-goto'));
  try {
    localStorage.setItem('son.market.mode', 'region');
    localStorage.setItem(REGION_Q_KEY, JSON.stringify({ address: `${r.sido} ${r.gu} ${r.name}`, kind: realKind(rankTopQ.value?.kind ?? kind.value), months: 12, at: Date.now(), dong: r.name }));
  } catch { /* 그만 */ }
  window.location.hash = '#/market/son';
};
const SON_GOTO_KEY = 'adm.son.goto';
/** 시세분석 — 거래랭킹에서 넘겨준 동(지역으로 · 1년)으로 조회. 화면이 이미 떠 있으면 신호(adm:son-goto)로 */
const sonGoto = async () => {
  let g: { sido: string; lawd: string; dong: string; kind: Kind; deal: 'sale' | 'jeonse' } | null = null;
  try { g = JSON.parse(sessionStorage.getItem(SON_GOTO_KEY) || 'null'); sessionStorage.removeItem(SON_GOTO_KEY); } catch { g = null; }
  if (!g || !g.sido || !g.lawd || !g.dong) return;
  restoring = true;
  sonPick.value = 'region'; listView.value = 'supply';
  sido.value = g.sido; await nextTick(); districtCode.value = g.lawd; await nextTick(); dong.value = g.dong;
  kind.value = g.kind; dealKind.value = g.deal; applyPeriod(12);
  await nextTick(); restoring = false;
  await runUni();
};
const onSonGoto = () => { if (props.sonMode) window.setTimeout(() => { void sonGoto(); }, 50); };
onMounted(() => window.addEventListener('adm:son-goto', onSonGoto));
onBeforeUnmount(() => window.removeEventListener('adm:son-goto', onSonGoto));
/** 평균가 — 한 단위(만)로 일의 자리를 맞춘다(1.14억 · 8,888만처럼 단위가 섞이면 세로로 안 맞았다) */
/** 증감 — 글자 없이 %(보합은 회색 · 화살표 없음) — % 소수점이 세로로 맞게 */
const rkPct = (p: number | null) => (p === null ? '신규' : Math.abs(p) < 3 ? `${p > 0 ? '+' : ''}${p.toFixed(1)}%` : `${p > 0 ? '▲ +' : '▼ '}${p.toFixed(1)}%`);
/** 숫자 칸 맞춤 — 칸마다 오른쪽 맞춤 + 가장 넓은 값이 칸 가운데, 머리말도 같은 오른쪽 선(실거래분석 표와 같은 방식) */
const rk20Tbl = ref<HTMLTableElement | null>(null);
/** 표 맞춤(2026-12-01 사용자) — 칸마다 내용(머리 글 · 값) 폭을 재고, 남는 폭을 모든 칸에 똑같이 나눠 칸 사이를 고르게.
 *  숫자 칸은 오른쪽 끝(단위 상자 끝)을 머리 글 끝과 같은 선에, 동네는 왼쪽, 순위는 가운데 */
const rkAlign = () => {
  const t = rk20Tbl.value; if (!t) return;
  const ths = [...t.querySelectorAll('thead th')] as HTMLElement[];
  const rows = [...t.querySelectorAll('tbody tr')].filter((tr) => tr.children.length > 2) as HTMLElement[];
  if (!ths.length) return;
  const rg = document.createRange();
  // 글자만 잰다 — 블록(b · small)을 통째로 재면 칸 폭 전체가 잡혔다. 글 조각 · 단위 상자 · 칩 · 입력칸의 왼쪽 끝 ~ 오른쪽 끝
  const wOf = (el: Element) => {
    let l = Infinity; let r = -Infinity;
    const add = (q: DOMRect) => { if (q.width > 0) { l = Math.min(l, q.left); r = Math.max(r, q.right); } };
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) { if (!n.textContent?.trim()) continue; if ((n.parentElement?.closest('i') && n.parentElement.closest('th'))) continue; rg.selectNodeContents(n); for (const q of rg.getClientRects()) add(q); }
    el.querySelectorAll('.u, .rk20-sel, .rk20-ops, input').forEach((e) => add(e.getBoundingClientRect()));
    return r > l ? r - l : 0;
  };
  const mw = ths.map((th, ci) => {
    let w = wOf(th.querySelector('.h') ?? th);
    rows.forEach((tr) => { const td = tr.children[ci]; if (td) w = Math.max(w, wOf(td)); });
    return Math.ceil(w);
  });
  const avail = (t.parentElement?.clientWidth ?? t.clientWidth) - 2;
  const sum = mw.reduce((a, b) => a + b, 0);
  const gap = Math.max(20, Math.floor((avail - sum) / ths.length));
  const widths = mw.map((w) => w + gap);
  const total = widths.reduce((a, b) => a + b, 0);
  if (total < avail) widths[widths.length - 1] += avail - total;   // 반올림 나머지는 끝 칸에
  t.style.tableLayout = 'fixed'; t.style.width = `${Math.max(avail, total)}px`; t.style.minWidth = '0';
  const half = `${Math.floor(gap / 2)}px`;
  const place = (el: HTMLElement, align: string, inputPad = 0) => {
    el.style.textAlign = align;
    el.style.paddingLeft = align === 'left' ? half : '0';
    el.style.paddingRight = align === 'right' ? `${Math.floor(gap / 2) + inputPad}px` : '0';
  };
  ths.forEach((th, ci) => {
    th.style.width = `${widths[ci]}px`;
    const td0 = rows[0]?.children[ci] as HTMLElement | undefined;
    const align = ci === 0 ? 'center' : th.classList.contains('l') ? 'left' : 'right';
    // 매물수 — 칸 안 숫자는 입력칸 오른쪽 안쪽 여백(8 + 테두리 1)만큼 들어가 있다 — 머리도 그만큼 들인다
    place(th, align, td0?.querySelector('input') ? 9 : 0);
    rows.forEach((tr) => { const td = tr.children[ci] as HTMLElement | undefined; if (td) place(td, align); });
  });
};
watch([rankTop, isOps], () => { void nextTick(() => window.setTimeout(rkAlign, 30)); });
onMounted(() => window.addEventListener('resize', rkAlign));
onBeforeUnmount(() => window.removeEventListener('resize', rkAlign));
/** 거래랭킹 조회 — 시도만 골라도(시군구 '전체') */
const runRankTop = () => {
  if (!sido.value) return;
  rankTopQ.value = { lawd: districtCode.value || '', kind: kind.value, deal: webEmbed ? dealKind.value : 'sale', sido: sido.value, at: Date.now(), months: periodMonths.value };
};
watch(rankTopQ, () => { if (props.rankMode && listView.value === 'top') void loadRankTop(); });
/** 증감 — ±3% 안은 보합 */
const rankTone = (p: number | null) => (p === null ? 'new' : Math.abs(p) < 3 ? 'flat' : p > 0 ? 'up' : 'down');
const rankPctLabel = (p: number | null) => (p === null ? '신규' : Math.abs(p) < 3 ? `${p > 0 ? '+' : ''}${p.toFixed(1)}% 보합` : rankPctText(p));
const rankPctText = (p: number | null) => (p === null ? '신규' : `${p > 0 ? '▲ +' : '▼ '}${p.toFixed(1)}%`);

// ===== 불러오기 =====
const load = async () => {
  const d = district.value;
  if (loading.value || !d) return;
  errorMsg.value = ''; notice.value = '';
  loading.value = true;
  try {
    const askedAt = Date.now();
    const res = await fetchDetailsSel({
      lawdCd5: d.lawdCode,
      propertyType: kind.value,
      // 고른 기간만큼(2년이면 24개월) — 늘 12개월만 받아 2년을 고르면 1년치를 2년으로 나눠 '연 157건'이 됐다(2026-11-30 사용자)
      months: Math.max(12, periodMonths.value),
      dealKind: webEmbed ? dealKind.value : 'sale',
    });
    asOf.value = askedAt;
    supplyMonths.value = periodMonths.value;
    all.value = res.rows;
    lastQuery.value = { lawd: d.lawdCode, kind: kind.value, deal: webEmbed ? dealKind.value : 'sale' };
    mapRun.value += 1;
    dongNames.value = res.dongNames;
    period.value = { from: res.periodFrom, to: res.periodTo };
    loadedLabel.value = `${sido.value} ${d.label}`;
    loadedDeal.value = webEmbed ? dealKind.value : 'sale';
    // 고르지 않았으면 고르지 않은 채로 둔다 — 첫 동을 멋대로 집으면
    // 시군구 전체를 보려던 뜻이 꺾인다
    if (dong.value && !res.dongNames.includes(dong.value)) dong.value = '';
    if (res.error) notice.value = res.error;
    if (res.rows.length === 0 && !res.error) notice.value = '그 기간에 거래가 없습니다.';
    if (res.rows.length > 0) { saveSnapshot(); supplyToken.value += 1; }
  } catch (err) {
    errorMsg.value = userMessage(err);
  } finally {
    loading.value = false;
  }
};
// 종류를 바꾸면 받아 둔 줄이 더는 맞지 않는다
watch(kind, () => { if (district.value && !restoring) void load(); });

// ===== 거르기 =====
const toNum = (v: string) => {
  const n = Number(String(v).replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const inWindow = (r: DongTradeDetailRow) => {
  if (!r.dealTime) return true;
  const from = dateFrom.value ? new Date(`${dateFrom.value}T00:00:00`).getTime() : 0;
  const to = dateTo.value ? new Date(`${dateTo.value}T23:59:59`).getTime() : Infinity;
  return r.dealTime >= from && r.dealTime <= to;
};
/** 기간 · 면적 · 연식 거르기(읍면동은 빼고) — 동 사분면은 동을 골라도 모든 동을 그린다 */
const passCond = (r: DongTradeDetailRow) => {
  const aMin = toNum(areaMin.value);
  const aMax = toNum(areaMax.value);
  const yMin = toNum(yearMin.value);
  const yMax = toNum(yearMax.value);
  if (!inWindow(r)) return false;
  if (aMin && r.pyeong < aMin) return false;
  if (aMax && r.pyeong > aMax) return false;
  if (yMin && (!r.buildYear || r.buildYear < yMin)) return false;
  if (yMax && (!r.buildYear || r.buildYear > yMax)) return false;
  if (!passExtra(r)) return false;
  return true;
};
const quadRows = computed(() => all.value.filter((r) => r.kind !== '계약해제' && passCond(r)));
const filtered = computed(() => {
  const target = dong.value;
  const aMin = toNum(areaMin.value);
  const aMax = toNum(areaMax.value);
  const yMin = toNum(yearMin.value);
  const yMax = toNum(yearMax.value);
  return all.value.filter((r) => {
    if (target && r.umdNm !== target) return false;
    if (!inWindow(r)) return false;
    if (aMin && r.pyeong < aMin) return false;
    if (aMax && r.pyeong > aMax) return false;
    if (yMin && (!r.buildYear || r.buildYear < yMin)) return false;
    if (yMax && (!r.buildYear || r.buildYear > yMax)) return false;
    if (!passExtra(r)) return false;
    return true;
  });
});
watch([all, fltElev, districtCode], () => { if (webEmbed && fltElev.value) void loadElev(); });
/** 지표와 분포는 정상거래만 센다 — 직거래·해제는 시세가 아니다 */
const normals = computed(() => filtered.value.filter((r) => r.kind === '정상거래'));
/** 웹 분포 — 총 거래건수와 같은 셈(정상거래 + 직거래, 계약해제 제외) */
const dealsCounted = computed(() => filtered.value.filter((r) => r.kind !== '계약해제'));
const counts = computed(() => ({
  정상거래: filtered.value.filter((r) => r.kind === '정상거래').length,
  직거래: filtered.value.filter((r) => r.kind === '직거래').length,
  계약해제: filtered.value.filter((r) => r.kind === '계약해제').length,
}));

const avgPrice = computed(() => {
  const list = normals.value.filter((r) => r.priceWon > 0);
  if (list.length === 0) return 0;
  return Math.round(list.reduce((s, r) => s + r.priceWon, 0) / list.length);
});
/** 평당가 평균 — 위 요약 평 단가 · 동 사분면 평균선과 같은 셈(services/dongQuadrant) */
const avgUnitPrice = computed(() => Math.round(avgUnitPriceOf(normals.value)));

// ===== 분포 =====
type Bucket = { label: string; alt?: string; test: (r: DongTradeDetailRow) => boolean };
const AREA_BUCKETS: Bucket[] = [
  { label: '~10평', test: (r) => r.pyeong > 0 && r.pyeong < 10 },
  { label: '10~15평', test: (r) => r.pyeong >= 10 && r.pyeong < 15 },
  { label: '15~20평', test: (r) => r.pyeong >= 15 && r.pyeong < 20 },
  { label: '20~25평', test: (r) => r.pyeong >= 20 && r.pyeong < 25 },
  { label: '25평~', test: (r) => r.pyeong >= 25 },
];
const EOK = 100_000_000;
const PRICE_BUCKETS: Bucket[] = [
  { label: '~5천', test: (r) => r.priceWon > 0 && r.priceWon < 0.5 * EOK },
  { label: '~1억', test: (r) => r.priceWon >= 0.5 * EOK && r.priceWon < 1 * EOK },
  { label: '~1억5천', test: (r) => r.priceWon >= 1 * EOK && r.priceWon < 1.5 * EOK },
  { label: '~2억', test: (r) => r.priceWon >= 1.5 * EOK && r.priceWon < 2 * EOK },
  { label: '~3억', test: (r) => r.priceWon >= 2 * EOK && r.priceWon < 3 * EOK },
  { label: '3억~', test: (r) => r.priceWon >= 3 * EOK },
];
const thisYear = new Date().getFullYear();
const age = (r: DongTradeDetailRow) => (r.buildYear > 0 ? thisYear - r.buildYear + 1 : -1);
const AGE_BUCKETS: Bucket[] = [
  { label: '~5년', test: (r) => age(r) >= 0 && age(r) <= 5 },
  { label: '5~10년', test: (r) => age(r) > 5 && age(r) <= 10 },
  { label: '10~15년', test: (r) => age(r) > 10 && age(r) <= 15 },
  { label: '15~20년', test: (r) => age(r) > 15 && age(r) <= 20 },
  { label: '20~25년', test: (r) => age(r) > 20 && age(r) <= 25 },
  { label: '25년~', test: (r) => age(r) > 25 },
];
const FLOOR_BUCKETS: Bucket[] = [
  { label: 'B1~1층', test: (r) => r.floorNum <= 1 },
  { label: '2층', test: (r) => r.floorNum === 2 },
  { label: '3층', test: (r) => r.floorNum === 3 },
  { label: '4층', test: (r) => r.floorNum === 4 },
  { label: '5층~', test: (r) => r.floorNum >= 5 },
];
// 웹 — 구간을 더 잘게(앱은 그대로). 면적은 평으로 보이고 토글로 ㎡(alt), 25~30평 · 30평~ / 3~5억 · 5~10억 · 10억~ / 25~30년 · 30년~
const WEB_AREA_BUCKETS: Bucket[] = [
  { label: '~10평', alt: '~33㎡', test: (r) => r.pyeong > 0 && r.pyeong < 10 },
  { label: '10~15평', alt: '33~50㎡', test: (r) => r.pyeong >= 10 && r.pyeong < 15 },
  { label: '15~20평', alt: '50~66㎡', test: (r) => r.pyeong >= 15 && r.pyeong < 20 },
  { label: '20~25평', alt: '66~83㎡', test: (r) => r.pyeong >= 20 && r.pyeong < 25 },
  { label: '25~30평', alt: '83~99㎡', test: (r) => r.pyeong >= 25 && r.pyeong < 30 },
  { label: '30평~', alt: '99㎡~', test: (r) => r.pyeong >= 30 },
];
/** 웹 전용면적별 분포 — 평(기본) · ㎡ 중 하나만 보인다(둘을 같이 적으니 어지러웠다) */
// 평 · ㎡ — 손품조사 · 시세분석과 같은 공통 설정(services/areaUnit, 2026-12-07 사용자 '필터 평 · ㎡ 에 맞춰 면적 들어가는 곳 다'). 조회 카드 단추 · 유형분포 토글 · 요약 · 표 · 건물랭킹이 같이 따른다
const WEB_PRICE_BUCKETS: Bucket[] = [
  ...PRICE_BUCKETS.slice(0, 5),
  { label: '3~5억', test: (r) => r.priceWon >= 3 * EOK && r.priceWon < 5 * EOK },
  { label: '5~10억', test: (r) => r.priceWon >= 5 * EOK && r.priceWon < 10 * EOK },
  { label: '10억~', test: (r) => r.priceWon >= 10 * EOK },
];
const WEB_AGE_BUCKETS: Bucket[] = [
  ...AGE_BUCKETS.slice(0, 5),
  { label: '25~30년', test: (r) => age(r) > 25 && age(r) <= 30 },
  { label: '30년~', test: (r) => age(r) > 30 },
];
const distribute = (buckets: Bucket[]) => {
  const base = webEmbed ? dealsCounted.value : normals.value;
  const total = base.length;
  return buckets.map((b) => {
    const count = base.filter(b.test).length;
    return { label: b.label, count, pct: total > 0 ? (count / total) * 100 : 0 };
  });
};
/** 점 쌓기 — 유형분포 네 가지를 한 그림에서 단추로 바꿔 본다(같은 구간 · 같은 거래) */
const DOT_VIEWS = computed<DotView[]>(() => [
  // 상세분포 단추와 같은 이름 · 차례 · 아이콘(금액대 · 전용면적 · 건축연식 · 층수)
  { key: 'price', title: '금액대', icon: CHART_ICONS.price, buckets: WEB_PRICE_BUCKETS },
  { key: 'area', title: '전용면적', icon: CHART_ICONS.area, buckets: WEB_AREA_BUCKETS.map((b) => ({ ...b, label: areaUnit.value === 'm2' ? b.alt ?? b.label : b.label })) },
  { key: 'age', title: '건축연식', icon: CHART_ICONS.age, buckets: WEB_AGE_BUCKETS },
  { key: 'floor', title: '층수', icon: CHART_ICONS.floor, buckets: FLOOR_BUCKETS },
]);
const DISTS = computed(() => [
  // 웹은 '…별 분포' 로 이름을 맞춘다 (앱은 그대로)
  { title: webEmbed ? '전용면적별 분포' : '전용면적 분포', unit: webEmbed ? '' : '㎡/평', areaToggle: webEmbed,
    cells: distribute(webEmbed ? WEB_AREA_BUCKETS.map((b) => ({ ...b, label: areaUnit.value === 'm2' ? b.alt ?? b.label : b.label })) : AREA_BUCKETS) },
  { title: webEmbed ? '금액대별 분포' : '금액분포', unit: '', areaToggle: false, cells: distribute(webEmbed ? WEB_PRICE_BUCKETS : PRICE_BUCKETS) },
  { title: webEmbed ? '건축연식별 분포' : '건축연식', unit: '', areaToggle: false, cells: distribute(webEmbed ? WEB_AGE_BUCKETS : AGE_BUCKETS) },
  { title: webEmbed ? '층별 분포' : '층', unit: '', areaToggle: false, cells: distribute(FLOOR_BUCKETS) },
]);

// ===== 검색리스트 =====
// 칸마다 값 목록을 띄워 하나씩 걸러낸다 (composables/useColumnFilters).
// 경매지번 화면과 같은 engine 을 쓴다 — 고칠 일이 생기면 한 곳만 고친다.
const COLS: Array<ColumnDef<DongTradeDetailRow>> = [
  { key: 'date', label: '계약년월일', text: (r) => r.contractDate || '-', order: (r) => r.dealTime },
  { key: 'price', label: '거래금액', text: (r) => won(r.priceWon), order: (r) => r.priceWon },
  { key: 'area', label: '전용 ㎡ / 평', text: (r) => `${r.areaM2.toFixed(2)} / ${r.pyeong.toFixed(2)}`, order: (r) => r.areaM2 },
  { key: 'year', label: '건축연도', text: (r) => (r.buildYear ? String(r.buildYear) : '-'), order: (r) => r.buildYear },
  { key: 'age', label: '건축년차', text: (r) => (r.buildYear ? `${thisYear - r.buildYear + 1}년` : '-'), order: (r) => -(r.buildYear || 0) },
  { key: 'unit', label: '평당가', text: (r) => (r.pyeong > 0 ? won(Math.round(r.priceWon / r.pyeong)) : '-'), order: (r) => (r.pyeong > 0 ? r.priceWon / r.pyeong : 0) },
  { key: 'floor', label: '층', text: (r) => r.floor || '-', order: (r) => r.floorNum },
  { key: 'kind', label: '구분', text: (r) => r.kind, order: (r) => (r.kind === '정상거래' ? 2 : r.kind === '직거래' ? 1 : 0) },
];

/** 돋보기 검색 — 칸 거르기 앞에 한 번 좁힌다 */
const searched = computed(() => {
  const q = listQuery.value.trim();
  if (!q) return filtered.value;
  const needle = q.replace(/\s+/g, '').toLowerCase();
  return filtered.value.filter((r) => [
    r.contractDate, String(r.priceWon), r.areaM2.toFixed(2), r.pyeong.toFixed(2),
    String(r.buildYear), r.floor, r.umdNm, r.name, r.jibun, r.houseType,
  ].join('').replace(/\s+/g, '').toLowerCase().includes(needle));
});
const colFilter = useColumnFilters<DongTradeDetailRow>(searched, COLS);
const listRows = computed(() => colFilter.rows.value);
// 거래상세 — 조건 · 검색 · 정렬이 바뀌면 첫 쪽으로 (searched 를 정한 뒤라야 지켜볼 수 있다)
watch([dealBase, dealSort, dealDesc], () => { dealPage.value = 1; });
// 조건이 바뀌면 고른 달은 푼다(searched 를 정한 뒤라야 지켜볼 수 있다)
watch(dealBase, () => { dealMonth.value = ''; });
watch(dealMonth, () => { dealPage.value = 1; });

// ===== 웹 — 시군구까지만 골랐을 때(읍면동 '전체') 검색리스트는 동별 요약 표 =====
// 정상거래만 센다(검색조건의 기간 · 면적 · 연식 거르기를 거친 것). 거래가 없는 동도 0건으로 남긴다
type DongSum = { name: string; count: number; avg: number; median: number; min: number; max: number; area: number; perM2: number; /** 정상거래 수 — 0 인데 건수가 있으면 직거래뿐 */ normals: number };
const dongSums = computed<DongSum[]>(() => {
  const by = new Map<string, DongTradeDetailRow[]>();
  normals.value.forEach((r) => { if (r.umdNm) by.set(r.umdNm, [...(by.get(r.umdNm) ?? []), r]); });
  dongOptions.value.forEach((n) => { if (!by.has(n)) by.set(n, []); });
  return Array.from(by.entries()).map(([name, list]) => {
    const prices = list.map((r) => r.priceWon).filter((v) => v > 0).sort((a, b) => a - b);
    const n = prices.length;
    const areas = list.map((r) => r.areaM2).filter((v) => v > 0);
    const avgOf = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    return {
      name,
      // 거래건수는 총 거래건수 셈과 같게 정상 + 직거래 (값들은 정상거래만으로)
      count: list.length + filtered.value.filter((r) => r.kind === '직거래' && r.umdNm === name).length,
      avg: avgOf(prices),
      median: medianOf(prices),
      min: n ? prices[0] : 0,
      max: n ? prices[n - 1] : 0,
      area: avgOf(areas),
      perM2: avgUnitPriceOf(list) / PYEONG_M2,   // 동 사분면 · 위 요약과 같은 셈
      normals: list.length,
    };
  });
});
const sumSortKey = ref<keyof DongSum>('count');
const sumSortDesc = ref(true);
const toggleSumSort = (k: keyof DongSum) => {
  if (sumSortKey.value === k) sumSortDesc.value = !sumSortDesc.value;
  else { sumSortKey.value = k; sumSortDesc.value = k !== 'name'; }
};
const dongSumRows = computed(() => [...dongSums.value].sort((a, b) => {
  const k = sumSortKey.value;
  const d = k === 'name' ? String(a.name).localeCompare(String(b.name), 'ko') : Number(a[k]) - Number(b[k]);
  return sumSortDesc.value ? -d : d;
}));
const SUM_COLS: Array<{ key: keyof DongSum; label: string }> = [
  { key: 'name', label: '동/지역' }, { key: 'count', label: '총 거래건수' }, { key: 'avg', label: '평균가' },
  { key: 'median', label: '중간가' }, { key: 'min', label: '최저가' }, { key: 'max', label: '최고가' },
  { key: 'area', label: '평균면적' }, { key: 'perM2', label: '평 단가 / ㎡ 단가' },
];
/** '48.1㎡ / 14.6평' */
const uPy = () => areaUnit.value === 'py';
const areaText = (m2: number) => (webEmbed ? (uPy() ? `${(m2 / 3.305785).toFixed(1)}평` : `${m2.toFixed(1)}㎡`) : `${m2.toFixed(1)}㎡ / ${(m2 / 3.305785).toFixed(1)}평`);
/** 전용면적 한 칸(소수 둘째) — 웹은 고른 단위 하나 */
const areaCell = (m2: number, py: number) => (!(m2 > 0) ? '—' : webEmbed ? (uPy() ? `${py.toFixed(2)}평` : `${m2.toFixed(2)}㎡`) : `${m2.toFixed(1)}㎡ / ${py.toFixed(1)}평`);
/** 단가 — perPy = 평당 원. 웹은 '평 783만' 또는 '㎡ 237만' 하나 */
const unitPriceText = (perPy: number) => { const man = (w: number) => Math.round(w / 10000).toLocaleString('ko-KR'); return webEmbed ? (uPy() ? `${man(perPy)}만` : `${man(perPy / 3.305785)}만`) :   /* 단위는 머리글(평 단가 · ㎡ 단가)에 있어 값에는 다시 적지 않는다 */ `평 ${man(perPy)}만 / ㎡ ${man(perPy / 3.305785)}만`; };
/** 머리글 — 단위가 들어간 이름은 고른 단위로 */
const unitLabel = (label: string) => (!webEmbed ? label : label === '평 단가 / ㎡ 단가' ? (uPy() ? '평 단가' : '㎡ 단가') : label === '평당가' ? (uPy() ? '평당가' : '㎡당가') : label === '평당가 평균' ? (uPy() ? '평당가 평균' : '㎡당가 평균') : label === '면적 ㎡ / 평' || label === '전용 ㎡ / 평' ? `전용 ${uPy() ? '평' : '㎡'}` : label === '평균 평당가' ? (uPy() ? '평균 평당가' : '평균 ㎡당가') : label);
/** 한 건의 단가(원) — 평당 또는 ㎡당 */
const rowUnitWon = (r: { priceWon: number; pyeong: number; areaM2: number }) => { const d = webEmbed && !uPy() ? r.areaM2 : r.pyeong; return d > 0 ? Math.round(r.priceWon / d) : 0; };
/** '1.61억' · '9,563만' · '—' */
const eokMan = (v: number) => {
  if (!(v > 0)) return '—';
  if (v >= 100000000) return `${(Math.round(v / 1000000) / 100).toFixed(2)}억`;
  return `${Math.round(v / 10000).toLocaleString('ko-KR')}만`;
};
// 웹 — 시군구까지만 골랐을 때 위 요약은 시군구 전체 한 줄(기간은 아래 검색조건에서 고른다)
// ===== 총 거래건수 = 정상 + 직거래 (계약해제 제외) — 앱 · 웹 모든 '총 거래건수' 가 같은 셈 =====
/** 고른 기간(조회일 기준 3 · 6 · 12개월)에 든 거래 — 동 · 면적 · 연식 거르기 전. 요약 상자 · 수요분석이 이것으로 센다 */
/* 건물랭킹 24개월 — 위 요약 상자도 24개월 자료(rankRows)로 센다(조회 자료는 12개월까지라, 2026-11-08) */
const windowRows = computed(() => (props.rankMode && periodMonths.value > 12 && rankRows.value.length ? rankRows.value : all.value).filter((r) => inWindow(r) && passExtra(r)));   // 엘베 · 층 필터도 총 거래건수에 같이 걸린다(한 화면 숫자는 같은 범위)
/** 총 거래건수의 범위 — 읍면동을 고르면 그 동만(수요분석과 같게) */
const windowScoped = computed(() => (dong.value ? windowRows.value.filter((r) => r.umdNm === dong.value) : windowRows.value));
const kindCount = (k: DongTradeDetailRow['kind'], rows = windowScoped.value) => rows.filter((r) => r.kind === k).length;
const yearTotal = computed(() => kindCount('정상거래') + kindCount('직거래'));
const totalTip = computed(() => {
  return dealCountTip({
    normal: kindCount('정상거래'), direct: kindCount('직거래'), cancel: kindCount('계약해제'),
    months: periodMonths.value, from: dateFrom.value, to: dateTo.value,
  });
});
const guNav = computed(() => {
  const prices = normals.value.map((r) => r.priceWon).filter((v) => v > 0);
  const areas = normals.value.map((r) => r.areaM2).filter((v) => v > 0);
  // 평 단가 — 동 사분면 평균선 · 동만 고른 평당가 평균과 같은 셈(services/dongQuadrant). ㎡ 단가는 ÷ 3.305785
  const unit = avgUnitPriceOf(normals.value);
  const avgOf = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  return [
    // 총 거래건수 — 받아 둔 12개월의 정상 + 직거래(계약해제는 없던 거래라 뺀다)를 연 | 월(월평균)로, 밑에 나눠 적는다
    { label: '총 거래건수', value: '', ym: { year: (yearTotal.value * 12) / periodMonths.value, month: yearTotal.value / periodMonths.value }, tip: totalTip.value }, // 정상 · 직거래 · 해제는 ⓘ 말풍선에만
    { label: loadedDeal.value === 'jeonse' ? '평균 전세가' : '평균 거래가', value: eokMan(avgOf(prices)) },
    { label: '최저가', value: eokMan(prices.length ? Math.min(...prices) : 0) },
    { label: '최고가', value: eokMan(prices.length ? Math.max(...prices) : 0) },
    { label: '평균면적', value: areas.length ? areaText(avgOf(areas)) : '—' },
    // 랭킹지도 통계정보와 같은 꼴 — '평 783만 / ㎡ 237만'
    { label: unitLabel('평 단가 / ㎡ 단가'), value: unit > 0 ? unitPriceText(unit) : '—' },
  ];
});
/** 읍면동을 고르면 위 요약 상자는 셋 — 거래상세 숫자(조건검색까지 거른 것)와 같은 값 */
/** 거래랭킹에서 고른 동 — 위 요약 상자가 그 동 내용(전년 동기 · 증감 포함)으로 바뀐다. 다시 누르면 시군구 전체로 */
const rankPick = computed(() => (props.rankMode && listView.value === 'top' && dong.value
  ? rankByDong.value.find((r) => r.name === dong.value && r.gu === (rankScope.value?.parts[0]?.gu ?? r.gu)) ?? null : null));
const dongNav = computed(() => [
  // 총 거래건수 — 동 '전체'와 같은 꼴(연 | 월 · ⓘ 셈)로, 그 동의 정상 + 직거래(계약해제 제외)
  { label: '총 거래건수', value: '', ym: { year: (yearTotal.value * 12) / periodMonths.value, month: yearTotal.value / periodMonths.value }, tip: totalTip.value },
  ...(rankPick.value ? [
    { label: '전년 동기', value: `${rankPick.value.prev.toLocaleString('ko-KR')}건`, ym: null, tip: null },
    { label: '증감', value: rankPctLabel(rankPick.value.pct), ym: null, tip: null, tone: rankTone(rankPick.value.pct) },
  ] : []),
  { label: '실거래가 평균', value: won(avgPrice.value), suffix: '원', ym: null, tip: null },
  { label: unitLabel('평당가 평균'), value: won(webEmbed && !uPy() ? Math.round(avgUnitPrice.value / 3.305785) : avgUnitPrice.value), suffix: '원', ym: null, tip: null },
]);
const navBoxes = computed(() => (dong.value ? dongNav.value : guNav.value));
const clearColFilters = () => { colFilter.clearAll(); };

const won = (n: number) => (n > 0 ? n.toLocaleString('ko-KR') : '-');
const ymd = (v: string) => (v.length === 6 ? `${v.slice(0, 4)}.${v.slice(4)}` : v);
const addressOf = (r: DongTradeDetailRow) =>
  [loadedLabel.value, r.umdNm, r.jibun, r.name].filter(Boolean).join(' ');

/** 주소 복사 — 누른 줄만 잠깐 표시를 바꾼다 */
const copiedKey = ref('');
let copyTimer = 0;
const copyAddress = async (key: string, text: string) => {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // 권한이 없으면 옛 방식으로 — 보이지 않는 칸에 담아 복사한다
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    try { document.execCommand('copy'); } catch { /* 그래도 안 되면 그만 */ }
    document.body.removeChild(el);
  }
  copiedKey.value = key;
  window.clearTimeout(copyTimer);
  copyTimer = window.setTimeout(() => { copiedKey.value = ''; }, 1400);
};

const downloadCsv = () => {
  if (listRows.value.length === 0) return;
  const head = ['계약년월일', '거래금액', '종류', '전용㎡', '전용평', '건축연도', '건축년차', '층', '구분', '주소'];
  const body = listRows.value.map((r) => [
    r.contractDate, r.priceWon, r.houseType, r.areaM2.toFixed(2), r.pyeong.toFixed(2),
    r.buildYear || '', r.buildYear ? thisYear - r.buildYear + 1 : '', r.floor, r.kind, addressOf(r),
  ]);
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [head, ...body].map((l) => l.map(esc).join(',')).join('\n');
  const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `실거래_${loadedLabel.value}_${dong.value || '전체'}_${dateFrom.value}~${dateTo.value}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
};
</script>

<template>
  <section class="adm-shell">
    <header class="adm-top">
      <div class="adm-top-in">
        <button type="button" class="adm-back" aria-label="뒤로" @click="router.push('/admin')">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5 8 12l7 7" /></svg>
        </button>
        <div class="adm-title">
          <h1>실거래가 조건 분석 <em>해당 읍 · 면 · 동</em></h1>
          <p>해당 읍면동에 세부 개별성을 걸러 비교 데이터를 알아본다.</p>
        </div>
        <button type="button" class="adm-csv" :disabled="listRows.length === 0" @click="downloadCsv">엑셀 내려받기</button>
      </div>
    </header>

    <div class="adm-body">
      <!-- 지역 -->
      <!-- 경매지번 탭에서는 이 줄 대신 경매지번의 주소 줄이 이 자리(admTopBarSlot)에 온다 -->
      <div id="admTopBarSlot" class="app-market adm-topbar-slot" data-k="case">
        <div v-if="webEmbed && props.sonMode" class="adm-bar son-price-bar son-uni">
          <span v-if="listView !== 'supply'" class="sx-mode son-mode" role="group" aria-label="조회 기준"><button type="button" :class="{ on: sonPick === 'item' }" :aria-pressed="sonPick === 'item'" @click="sonPick = 'item'">물건으로</button><button type="button" :class="{ on: sonPick === 'region' }" :aria-pressed="sonPick === 'region'" @click="sonPick = 'region'">지역으로</button></span>
          <label v-if="!barRegion" class="adm-f grow">
            <small>주소 입력 <em>시·도부터 지번·호수까지</em></small>
            <input v-model="priceAddr" class="adm-input wide" placeholder="예) 인천광역시 서구 검암동 670-4 203호" @keyup.enter="runUni" />
          </label>
          <template v-else>
            <label class="adm-f son-sel">
              <small>시 · 도</small>
              <select v-model="sido" :class="['adm-input', { ph: !sido }]">
                <option value="">시도선택</option>
                <option v-for="g in REGION_GROUPS" :key="g.sido" :value="g.sido">{{ g.sido }}</option>
              </select>
            </label>
            <label class="adm-f son-sel">
              <small>시 · 군 · 구</small>
              <select v-model="districtCode" :class="['adm-input', { ph: !districtCode }]" :disabled="!sido">
                <option value="">시군구 선택</option>
                <option v-for="d in districts" :key="d.lawdCode" :value="d.lawdCode">{{ d.label }}</option>
              </select>
            </label>
            <label class="adm-f son-sel">
              <small>읍 · 면 · 동</small>
              <select v-model="dong" :class="['adm-input', { ph: !dong }]" :disabled="dongOptions.length === 0">
                <option value="">{{ dongPeeking ? '불러오는 중…' : '읍면동 선택' }}</option>
                <option v-for="d in dongOptions" :key="d" :value="d">{{ d }}</option>
              </select>
            </label>
          </template>
          <!-- 수요분석 — 거래(매매 · 전세)는 원래대로 이 탭에만(종류 · 기간 · 조회 자리는 그대로) -->
          <label v-if="listView === 'supply'" class="adm-f son-deal">
            <small>거래</small>
            <div class="adm-seg">
              <button v-for="k in DEAL_KINDS" :key="k.key" type="button" :class="['adm-seg-btn', { on: dealKind === k.key }]" @click="pickDeal(k.key)">{{ k.label }}</button>
            </div>
          </label>
          <label class="adm-f son-kind">
            <small>종류</small>
            <div class="adm-seg kinds">
              <button v-for="k in KINDS" :key="k.key" type="button" :class="['adm-seg-btn', { on: uniKind === k.key }]" @click="uniKind = k.key">{{ k.label }}</button>
            </div>
          </label>
          <label class="adm-f son-per">
            <small>기간</small>
            <div class="adm-seg">
              <button v-for="m in PRICE_PERIODS" :key="m" type="button" :class="['adm-seg-btn', { on: uniMonths === m }]" @click="uniMonths = m">{{ periodText(m) }}</button>
            </div>
          </label>
          <button type="button" class="adm-load" :disabled="uniDisabled || uniBusy" @click="runUni">
            <template v-if="(loading || uniBusy) && barRegion">조회 중<span class="adm-dots" aria-hidden="true"><i /><i /><i /></span></template>
            <template v-else>조회</template>
          </button>
        </div>
      </div>
      <div v-show="listView !== 'case' && !props.sonMode" ref="barEl" :class="['adm-bar', { 'no-dong': noDongPick }]" @click.capture="onBarClick">
        <label class="adm-f">
          <small>시 · 도</small>
          <select v-model="sido" :class="['adm-input', 'narrow', { ph: !sido }]">
            <option value="">{{ webEmbed ? '시도선택' : '전국' }}</option>
            <option v-for="g in REGION_GROUPS" :key="g.sido" :value="g.sido" :disabled="webEmbed && !readySido.includes(g.sido)">{{ g.sido }}{{ webEmbed && !readySido.includes(g.sido) ? ' · 준비 중' : '' }}</option>
          </select>
        </label>
        <label class="adm-f">
          <small>시 · 군 · 구</small>
          <select v-model="districtCode" :class="['adm-input', 'narrow', { ph: !districtCode }]" :disabled="!sido">
            <option value="">{{ sidoAllOk ? '시군구 전체' : webEmbed ? '시군구 선택' : '선택' }}</option>
            <option v-for="d in districts" :key="d.lawdCode" :value="d.lawdCode">{{ d.label }}</option>
          </select>
        </label>
        <!-- 거래랭킹은 시군구 안 모든 동을 줄 세우니 읍면동은 고르지 않는다 — 칸을 빼고 시도 · 시군구 칸을 넓힌다 -->
        <label v-if="!noDongPick" class="adm-f">
          <small>읍 · 면 · 동</small>
          <select v-model="dong" :class="['adm-input', 'narrow', { ph: !dong }]" :disabled="dongOptions.length === 0">
            <option value="">{{ dongPeeking ? '불러오는 중…' : (webEmbed ? '읍면동 선택' : '전체') }}</option>
            <option v-for="d in dongOptions" :key="d" :value="d">{{ d }}</option>
          </select>
        </label>
        <!-- 거래(매매 · 전세)가 종류 앞(2026-12-07 사용자) · 종류 칸은 모두 같은 폭(.kinds) -->
        <label v-if="webEmbed" class="adm-f">
          <small>거래</small>
          <div class="adm-seg">
            <button v-for="k in DEAL_KINDS" :key="k.key" type="button" :class="['adm-seg-btn', { on: dealKind === k.key }]" @click="dealKind = k.key">{{ k.label }}</button>
          </div>
        </label>
        <label class="adm-f">
          <small>종류</small>
          <div class="adm-seg kinds">
            <button v-for="k in (props.sonMode ? KINDS : KINDS_SEL)" :key="k.key" type="button" :class="['adm-seg-btn', { on: kind === k.key }]" @click="kind = k.key">{{ k.label }}</button>
          </div>
        </label>
        <!-- 웹 — 기간은 검색조건 대신 여기서 (3 · 6 · 12개월) -->
        <!-- 거래랭킹도 기간(3개월 · 6개월 · 1년 · 2년)을 고른다(2026-12-02 사용자 — 예전엔 1년 고정이라 숨겼다) -->
        <label v-if="webEmbed" class="adm-f">
          <small>기간</small>
          <div class="adm-seg">
            <button v-for="m in WEB_PERIODS" :key="m" type="button" :class="['adm-seg-btn', { on: periodMonths === m }]" @click="applyPeriod(m)">{{ periodText(m) }}</button>
          </div>
        </label>
        <label v-if="webEmbed && !props.rankMode" class="adm-f">
          <small>엘베</small>
          <div class="adm-seg">
            <button v-for="o in ([['', '전체'], ['yes', '있음'], ['no', '없음']] as const)" :key="o[0]" type="button" :class="['adm-seg-btn', { on: fltElevPick === o[0] }]" @click="fltElevPick = o[0]">{{ o[1] }}</button>
          </div>
        </label>
        <!-- 웹 — 엑셀 내려받기는 뺐다 (매매 · 전세 · 기간이 들어오며 고르는 줄이 좁아서) -->
        <span v-if="webEmbed" class="adm-unit" role="group" aria-label="면적 단위"><button type="button" :class="{ on: areaUnit === 'py' }" @click="areaUnit = 'py'">평</button><button type="button" :class="{ on: areaUnit === 'm2' }" @click="areaUnit = 'm2'">㎡</button></span>
        <button v-if="webEmbed" type="button" class="adm-reset" @click="resetWebFlt">초기화</button>
        <button type="button" class="adm-load" :disabled="webEmbed ? (loading || rankLoading) : noDongPick ? (!sido || rankLoading) : (sidoAllOk && !district) ? !sido : (loading || !district)" @click="webEmbed ? webQuery() : noDongPick ? runRankTop() : (sidoAllOk && !district) ? runMapAll() : load()">
          <template v-if="loading && webEmbed">조회 중<span class="adm-dots" aria-hidden="true"><i /><i /><i /></span></template>
          <template v-else>{{ loading ? '불러오는 중…' : (webEmbed ? '조회' : '데이터 로드') }}</template>
        </button>
      </div>

      <p v-if="errorMsg" class="adm-msg err">{{ errorMsg }}</p>
      <p v-else-if="notice" class="adm-msg warn">{{ notice }}</p>

      <!-- 웹 — 탭 줄(요약 상자 위, 탭을 바꿔도 제자리) + 오른쪽에 경로(홈 › 시장분석 › 지역분석 › 탭). 경로는 웹의 경로 표시를 이 자리(#admCrumbSlot)로 옮겨 쓴다 -->
      <div v-if="webEmbed" class="adm-list-head adm-tabs-top">
        <!-- 웹 — 실거래분석 · 랭킹분석을 한 화면으로(2026-12-07 사용자 '합쳐줘'): 탭 여섯 개를 한 줄에. 랭킹 두 탭과 나머지 네 탭은 조회 방식이 달라(시도만 / 시군구까지) 화면 틀은 둘 그대로 두고, 다른 쪽 탭을 누르면 고른 지역을 들고 그 틀로 넘어간다 -->
        <nav v-if="webEmbed && !props.sonMode" class="adm-view-tabs" role="tablist">
              <button type="button" role="tab" :aria-selected="listView === 'top'" :class="{ on: listView === 'top' }" @click="goView('top')">거래랭킹</button>
              <button type="button" role="tab" :aria-selected="listView === 'bld'" :class="{ on: listView === 'bld' }" @click="goView('bld')">건물랭킹</button>
              <button type="button" role="tab" :aria-selected="listView === 'table'" :class="{ on: listView === 'table' }" @click="goView('table')">지역별분석</button>
              <button type="button" role="tab" :aria-selected="listView === 'dist'" :class="{ on: listView === 'dist' }" @click="props.rankMode ? goView('dist') : onDistTab()">종류분포</button>
              <button type="button" role="tab" :aria-selected="listView === 'detail'" :class="{ on: listView === 'detail' }" @click="goView('detail')">상세분포</button>
              <button type="button" role="tab" :aria-selected="listView === 'deals'" :class="{ on: listView === 'deals' }" @click="goView('deals')">거래상세</button>
            </nav>
        <nav v-else-if="props.rankMode" class="adm-view-tabs" role="tablist">
              <button type="button" role="tab" :aria-selected="listView === 'top'" :class="{ on: listView === 'top' }" @click="listView = 'top'">거래랭킹</button>
              <button type="button" role="tab" :aria-selected="listView === 'bld'" :class="{ on: listView === 'bld' }" @click="listView = 'bld'">건물랭킹</button>
            </nav>
        <nav v-else-if="props.sonMode && (all.length > 0 || listView === 'case' || listView === 'auc')" class="adm-view-tabs" role="tablist">
              <button v-if="props.sonMode" type="button" role="tab" :aria-selected="listView === 'supply'" :class="{ on: listView === 'supply' }" @click="listView = 'supply'">수요분석</button>
              <!-- 경매지번 — 시장분석 › 경매지번 분석 화면을 그대로(주소 줄 · 종류 · 기간 · 내비 · 표 · 저장). 주소 줄은 위 고르는 줄 자리에 -->
              <button v-if="props.sonMode" type="button" role="tab" :aria-selected="listView === 'case'" :class="{ on: listView === 'case' }" @click="listView = 'case'">실거래분석</button>
              <button v-if="props.sonMode && isOps" type="button" role="tab" :aria-selected="listView === 'auc'" :class="{ on: listView === 'auc' }" @click="listView = 'auc'">낙찰분석<span class="adm-chip son-op">운영</span></button>
              <template v-if="!props.sonMode">
              <button type="button" role="tab" :aria-selected="listView === 'table'" :class="{ on: listView === 'table' }" @click="listView = 'table'">지역별분석</button>
              <button type="button" role="tab" :aria-selected="listView === 'dist'" :class="{ on: listView === 'dist' }" @click="onDistTab">종류분포<span class="adm-view-kind" :title="distChart === 'dots' ? '점 쌓기 — 한 번 더 누르면 막대' : distChart === 'bar' ? '막대 — 한 번 더 누르면 도넛' : '도넛 — 한 번 더 누르면 점 쌓기'" :aria-label="distChart === 'dots' ? '점 쌓기' : distChart === 'bar' ? '막대' : '도넛'">
                <svg v-if="distChart === 'dots'" viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><circle cx="3" cy="13" r="1.6" /><circle cx="3" cy="9" r="1.6" /><circle cx="8" cy="13" r="1.6" /><circle cx="8" cy="9" r="1.6" /><circle cx="8" cy="5" r="1.6" /><circle cx="13" cy="13" r="1.6" /></svg>
                <svg v-else-if="distChart === 'bar'" viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><rect x="1.5" y="8" width="3" height="6.5" rx="1" /><rect x="6.5" y="3" width="3" height="11.5" rx="1" /><rect x="11.5" y="6" width="3" height="8.5" rx="1" /></svg>
                <svg v-else viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="3"><circle cx="8" cy="8" r="5.5" stroke-opacity=".35" /><path d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5" /></svg>
              </span></button>
              <button type="button" role="tab" :aria-selected="listView === 'detail'" :class="{ on: listView === 'detail' }" @click="listView = 'detail'">상세분포</button>
              <button type="button" role="tab" :aria-selected="listView === 'deals'" :class="{ on: listView === 'deals' }" @click="listView = 'deals'">거래상세</button>
              </template>
            </nav>
        <div id="admCrumbSlot" class="adm-crumb-slot" />
      </div>
      <!-- 시세분석 — 위 옛 줄(안내 포함)을 숨겨서, 못 받은 달 안내를 탭 아래에 따로(2026-11-29) -->
      <p v-if="props.sonMode && listView === 'supply' && notice" class="adm-msg warn son-warn">{{ notice }}</p>

      <!-- 지도 — 지역분석의 조건(지역 · 종류 · 매매 · 기간)으로 거래량 랭킹 지도. 지도에서 동을 누르면 위 읍면동도 따라온다 -->
      <!-- 랭킹지도 탭은 지웠다(2026-12-05 사용자) -->
      <!-- 시세분석 — 선정물건 손품조사의 시세분석(지도 · 유사물건 · 예상 가격)을 위 주소 줄로 찾은 주소에. 선정물건에 없는 주소도 본다 -->
      <template v-if="webEmbed && listView === 'auc' && isOps">
        <div v-if="sonPick === 'region'" class="son-price"><SonpumPricePage v-if="regionAuction && regionQ && regionQ.kind === 'villa'" :key="`auc:${regionAuction.id}`" :auction="regionAuction" kind="villa" :months="regionQ.months" loose dong-only auc-tab /><p v-else class="son-msg">{{ kind !== 'villa' ? '낙찰분석은 연립다세대만 됩니다.' : '위 칸에서 시 · 도 / 시 · 군 · 구 / 읍 · 면 · 동을 고르고 조회를 눌러 주세요.' }}</p></div>
        <div v-else class="son-price"><SonpumPricePage v-if="priceAuction && priceQ && priceQ.kind === 'villa'" :key="`auc:${priceAuction.id}`" :auction="priceAuction" kind="villa" :months="priceQ.months ?? 12" loose auc-tab /><p v-else class="son-msg">{{ priceKind !== 'villa' ? '낙찰분석은 연립다세대만 됩니다.' : '위 칸에 주소를 적고 조회를 눌러 주세요.' }}</p></div>
      </template>
      <div v-if="webEmbed && listView === 'case' && sonPick === 'region'" class="son-price"><SonpumPricePage v-if="regionAuction && regionQ" :key="regionAuction.id" :auction="regionAuction" :kind="regionQ.kind" :months="regionQ.months" loose dong-only /><p v-else class="son-msg">위 칸에서 시 · 도 / 시 · 군 · 구 / 읍 · 면 · 동을 고르고 조회를 눌러 주세요.</p></div>
      <div v-if="webEmbed && listView === 'case' && sonPick === 'item'" class="son-price"><SonpumPricePage v-if="priceAuction && priceQ" :key="priceAuction.id" :auction="priceAuction" :kind="priceQ.kind" :months="priceQ.months ?? 12" loose /><p v-else class="son-msg">위 칸에 전체 주소를 넣고 종류를 고른 뒤 조회를 누르세요.</p></div>
      <!-- 웹 '수요공급' 탭 — 수요공급 화면(세대수 · 매물수 입력, 회전율 · 소화율 · 부담률 · 소진기간, 요약 상자 7개)을 그대로. 조건은 위 고르는 줄 -->
      <!-- 수요공급은 한 번 띄우면 계속 들고 있다(v-show) — 탭을 오갈 때마다 새로 띄우면 비었다가 차며 깜빡였다 -->
      <!-- 흰 카드(.dm-card) 안에 수요분석 상자 — 손품분석 수요조사와 같은 짜임(웹 CSS 가 같은 규칙을 씌운다) -->
      <!-- 실거래분석 · 낙찰분석 탭으로 가도 지우지 않는다 — 전엔 아래 묶음(v-if, 실거래분석이면 사라짐) 안에 있어 돌아올 때마다 새로 띄워 세대수까지 다시 받았다(2026-11-30 사용자) -->
      <div v-if="webEmbed && supplySeen && all.length > 0" v-show="listView === 'supply'" class="dm-card">
        <AdminRegionDemandPage :embed="supplyEmbed" :chip="snapChip" :auc-share="!!props.sonMode && isOps" class="adm-supply" @go-auc="goAuc" />
      </div>
      <!-- 거래랭킹 말고는 시군구를 골라야 보인다 — 빈 화면 대신 한 줄(2026-12-12 사용자) -->
      <p v-if="webEmbed && !props.sonMode && !loading && all.length === 0 && !districtCode && !['top', 'supply', 'map', 'case'].includes(listView)" class="adm-msg adm-pick-hint">시군구를 선택하세요</p>
      <!-- 거래랭킹 TOP 20 은 시도 전체로도 조회해 아래 자료(all)가 없어도 보인다 -->
      <template v-if="(all.length > 0 || (props.rankMode && listView === 'top')) && listView !== 'map' && listView !== 'case'">
        <!-- 웹 — 위 요약 상자 틀은 하나. 읍면동을 고르면 안의 상자만 셋(총 거래건수 · 실거래가 평균 · 평당가 평균)으로 -->
        <section v-if="webEmbed && listView !== 'supply' && listView !== 'top'" class="adm-gunav">
          <div class="adm-gunav-head">
            <strong>{{ loadedLabel }}<template v-if="dong">{{ ` · ${dong}` }}</template><template v-if="loadedDeal === 'jeonse'">{{ ' 전세' }}</template></strong>
            <SnapChip :chip="snapChip" />
          </div>
          <!-- 상자는 줄 폭을 꽉 채워 고르게(상자 수가 여섯이든 셋이든) -->
          <div class="adm-gunav-row">
            <div v-for="c in navBoxes" :key="c.label" class="adm-gunav-box"><small><InfoTip v-if="c.tip" :rows="c.tip">{{ c.label }}</InfoTip><template v-else>{{ c.label }}</template></small><b :class="'tone' in c ? `t-${c.tone}` : ''"><YmCount v-if="c.ym" :year="c.ym.year" :month="c.ym.month" :lead="periodMonths === 24 ? '2년' : undefined" :lead-n="periodMonths === 24 ? yearTotal : undefined" /><UnitText v-else :text="c.value" :suffix="'suffix' in c ? c.suffix : undefined" /></b></div>
          </div>
        </section>
        <div v-else-if="!webEmbed" class="adm-sum">
          <strong>{{ loadedLabel }} {{ dong || '전체' }}</strong>
          <SnapChip v-if="webEmbed" :chip="snapChip" />
          <span v-if="district" class="code">{{ district.lawdCode }}</span>
          <span>{{ ymd(period.from) }} ~ {{ ymd(period.to) }} 받아 둠</span>
        </div>

        <!-- 요약 -->
        <div v-if="!webEmbed" :class="['adm-kpis', { 'is-web': webEmbed }]">
          <div class="adm-kpi"><small>실거래가 평균</small><strong>{{ won(avgPrice) }}</strong></div>
          <div class="adm-kpi"><small>평당가 평균</small><strong>{{ won(avgUnitPrice) }}</strong></div>
          <!-- 앱도 같은 셈 — 정상 + 직거래(계약해제 제외) -->
          <div class="adm-kpi blue"><small><InfoTip :rows="totalTip">총 거래건수</InfoTip></small><strong>{{ (kindCount('정상거래', filtered) + kindCount('직거래', filtered)).toLocaleString('ko-KR') }}건</strong></div>
        </div>

        <!-- 분포 (앱) -->
        <div v-if="!webEmbed" class="adm-dists">
          <div v-for="d in DISTS" :key="d.title" class="adm-dist">
            <div class="adm-dist-head">{{ d.title }} <em v-if="d.unit">{{ d.unit }}</em><small>건 / %</small></div>
            <div class="adm-dist-cells">
              <div v-for="c in d.cells" :key="c.label" :class="['adm-dist-cell', { top: c.count > 0 && c.count === Math.max(...d.cells.map(x => x.count)) }]">
                <small>{{ c.label }}</small>
                <strong>{{ c.count }}<em>건</em></strong>
                <span>{{ c.pct.toFixed(0) }}%</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 검색조건 — 분석 도구에서만. 웹은 거래상세 탭의 개별 거래 목록 밑 한 줄만 쓴다 -->
        <div v-if="!webEmbed" class="adm-cond">
          <div class="adm-cond-head">{{ webEmbed ? '조건검색' : '검색조건' }}</div>
          <div class="adm-cond-body">
            <label v-if="!webEmbed" class="adm-f">
              <small>기간선택</small>
              <div class="adm-seg">
                <button v-for="m in PERIODS" :key="m" type="button" :class="['adm-seg-btn', { on: periodMonths === m }]" @click="applyPeriod(m)">{{ m }}개월</button>
              </div>
            </label>
            <label class="adm-f">
              <small>시작일자</small>
              <input v-model="dateFrom" type="date" class="adm-input narrow" />
            </label>
            <label class="adm-f">
              <small>종료일자</small>
              <input v-model="dateTo" type="date" class="adm-input narrow" />
            </label>
            <label class="adm-f">
              <small>최소~최대 면적 <em>평</em></small>
              <span class="adm-pair">
                <input v-model="areaMin" class="adm-input tiny" inputmode="decimal" placeholder="최소" />
                <em>~</em>
                <input v-model="areaMax" class="adm-input tiny" inputmode="decimal" placeholder="최대" />
              </span>
            </label>
            <label class="adm-f">
              <small>건축년도</small>
              <span class="adm-pair">
                <input v-model="yearMin" class="adm-input tiny" inputmode="numeric" placeholder="1990" />
                <em>~</em>
                <input v-model="yearMax" class="adm-input tiny" inputmode="numeric" placeholder="2026" />
              </span>
            </label>
            <div class="adm-cond-btns">
              <button type="button" class="adm-ghost" @click="saveFilters">저장</button>
              <button type="button" class="adm-ghost" @click="resetFilters">초기화</button>
            </div>
          </div>
        </div>

        <!-- 검색리스트 -->
        <div v-if="!webEmbed || colFilter.activeCount.value > 0" class="adm-list-head">
          <strong v-if="!webEmbed">검색리스트</strong>
          <!-- 웹 — 결과를 두 가지로 본다: 지역별 분석(표) · 지역별 분포(막대그래프) -->
          <span v-if="!webEmbed" class="tag ok">정상거래 {{ counts.정상거래 }}</span>
          <span v-if="!webEmbed" class="tag">직거래 {{ counts.직거래 }}</span>
          <span v-if="!webEmbed" class="tag">계약해제 {{ counts.계약해제 }}</span>
          <button v-if="colFilter.activeCount.value > 0" type="button" class="adm-flt-clear" @click="clearColFilters">
            걸러내기 {{ colFilter.activeCount.value }}칸 해제
          </button>
          <span v-if="!webEmbed" class="adm-search">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" /></svg>
            <input v-model="listQuery" class="adm-input search" placeholder="주소 · 금액 · 층 등으로 검색" />
          </span>
        </div>

        <!-- 웹 '거래상세' 탭 — 월별 평균가 추이(선 그래프) + 개별 거래 목록. 조건검색(기간 · 면적 · 연식 · 검색어)을 그대로 따른다 -->
        <template v-if="webEmbed && listView === 'supply'" />
        <!-- 랭킹분석 › 건물랭킹 — 많이 팔린 건물 순위(막대 · 건수 · 평균가 · 평당가 · 최근 거래) -->
        <section v-else-if="webEmbed && listView === 'bld'" :class="['adm-bld', { sale: !!saleCaseIndex }]">
          <header><strong>건물랭킹</strong><span class="adm-search in-cond bld-q"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" /></svg><input v-model="bldQ" :class="['adm-input', 'search', { filled: !!bldQ }]" placeholder="건물명 · 동 · 지번 입력" /></span><label class="nonew"><input v-model="bldNoNew" type="checkbox">신축빼기(준공 2년 안)</label><small class="cond"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4-2v-4z" /></svg>{{ loadedLabel }}<template v-if="dong">{{ ` ${dong}` }}</template> · 최근 {{ periodMonths }}개월 · 많이 팔린 순 · 건물 {{ bldTotal.toLocaleString('ko-KR') }}곳 중 {{ bldRank.length }}곳</small></header>
          <p v-if="rankLoading && periodMonths > 12" class="adm-msg">24개월 거래를 받는 중입니다…</p>
          <p v-else-if="!bldRank.length" class="adm-msg">{{ bldQ ? `'${bldQ}' 건물이 없습니다.` : '이 조건으로 팔린 건물이 없습니다.' }}</p>
          <div v-if="bldRank.length" class="adm-bld-row adm-bld-head">
            <button v-for="h in ([['rank', '순위', ''], ['name', '건물명', ''], ['addr', '주소', ''], ['year', '연식', ''], ['area', '전용', ''], ['elev', '엘베', ''], ['hh', '회전율', 'r'], ['n', '거래건수', 'r'], ['avg', '평균가', 'r'], ['perPy', unitLabel('평당가'), 'r'], ['jr', '전세가율', 'r'], ...(saleCaseIndex ? [['sale', '경매비중', 'r'], ['saleRate', '매각가율', 'r']] : []), ['last', '최근 거래', 'r']] as Array<[BldSortKey, string, string]>)" :key="h[1]" type="button" :class="['sh', h[2], { on: bldSort.k === h[0] }]" @click="bldSortBy(h[0])">{{ h[1] }}<i>{{ bldArrow(h[0]) }}</i></button>
            <span class="c">바로가기</span>
          </div>
          <ol v-if="bldRank.length" class="adm-bld-list">
            <li v-for="(b, i) in bldView" :key="b.id" class="adm-bld-row" :style="{ '--i': i }" role="button" tabindex="0" :aria-label="`${b.name || b.addr} 거래 ${b.n}건 보기`" @click="bldOpen = b" @keydown.enter="bldOpen = b">
              <span :class="['no', { top: (b.rank ?? 99) <= 3 }]">{{ b.rank }}</span>
              <!-- 한 줄로 — 이름 · 주소(동 지번) · 연식 · ㎡ / 평 · 엘베, 칸마다 세로 정렬. 주소 복사는 오른쪽 N · P 옆 아이콘(시세분석 표와 같은 꼴, 2026-11-08) -->
              <span class="nm"><b>{{ b.name || '이름 없음' }}</b></span>
              <span class="ad">{{ b.umd }} {{ b.jibun }}</span>
              <!-- 연식 — 두 줄로: 위 준공 해, 아래 작게 년차 -->
              <span class="num2 yr"><b>{{ b.year ? `${b.year}년` : '-' }}</b><small v-if="b.year">{{ thisYear - b.year + 1 }}년차</small></span>
              <!-- 전용 — 건수 · 평균가 칸처럼 두 줄로: 위 ㎡, 아래 작게 평 -->
              <span class="num2 ar"><b>{{ bldAreaText(b.aMin, b.aMax) }}</b></span>
              <span class="evc"><em v-if="elevText(b.id)" :class="['ev', elevCls(b.id)]">{{ elevText(b.id) }}</em></span>
              <!-- 회전율 = 거래 ÷ 세대수(건축물대장), 아래 작게 세대수 -->
              <span class="num2"><b>{{ bldHh[b.id] ? pct(b.n / bldHh[b.id]) : '-' }}</b><small>{{ bldHh[b.id] ? `${bldHh[b.id].toLocaleString('ko-KR')}세대` : '' }}</small></span>
              <!-- 건수, 아래 작게 직거래 건수(절반 넘으면 빨갛게) -->
              <span class="num2"><b>{{ b.n.toLocaleString('ko-KR') }}건</b><small v-if="b.direct" :class="{ warn: b.direct * 2 >= b.n }">직거래 {{ b.direct.toLocaleString('ko-KR') }}건 포함</small></span>
              <!-- 평균가, 아래 작게 가격 흐름(최근 3건 평당가 ÷ 전체) -->
              <span class="num2"><b>{{ bldWon(b.avg) }}</b><small v-if="b.trend !== null" :class="b.trend >= 0.03 ? 'up' : b.trend <= -0.03 ? 'down' : ''">{{ b.trend >= 0.03 ? '▲' : b.trend <= -0.03 ? '▼' : '' }} 최근 {{ b.trend >= 0 ? '+' : '' }}{{ (b.trend * 100).toFixed(1) }}%</small></span>
              <span class="num2"><b>{{ bldWon(webEmbed && areaUnit === 'm2' ? b.perPy / 3.3058 : b.perPy) }}</b></span>
              <span class="num2"><b>{{ bldJRate[b.id] ? pct(bldJRate[b.id]) : '-' }}</b></span>
              <!-- 경매비중(운영) — 기간 안 낙찰 건수 ÷ 거래건수(거래랭킹과 같은 셈, 2026-12-01 사용자), 아래 작게 낙찰 건수 · 그중 기간 안 매도(시세분석과 같은 셈). 매각가율은 다음 칸 -->
              <span v-if="saleCaseIndex" class="num2"><b>{{ saleOf(b) ? `${((saleOf(b)!.n / b.n) * 100).toFixed(1)}%` : '-' }}</b><small v-if="saleOf(b)">낙찰 {{ saleOf(b)!.n }}건<template v-if="saleOf(b)!.wait"> · 계산 중</template><template v-else-if="saleOf(b)!.sold !== null"> · 매도 {{ saleOf(b)!.sold }}건</template></small></span>
              <span v-if="saleCaseIndex" class="num2"><b>{{ saleOf(b)?.rate ? `${saleOf(b)!.rate.toFixed(1)}%` : '-' }}</b></span>
              <span class="num2"><b>{{ b.last.slice(2) }}</b></span>
              <span class="go">
                <button type="button" class="ab n" title="네이버 부동산에서 이 건물 보기" aria-label="네이버 부동산에서 보기" @click.stop="bldNaver(b)">N</button>
                <button type="button" :class="['ab p', { ok: bldPlanetOk === b.id }]" :title="`부동산플래닛에서 보기 — 「${b.umd} ${b.jibun}」를 복사해 두고 지도를 엽니다`" aria-label="부동산플래닛에서 보기" @click.stop="bldPlanet(b)">P</button>
                <button type="button" :class="['ab', { ok: bldCopied === b.id }]" :title="`주소 복사 — ${b.addr}`" aria-label="주소 복사" @click.stop="copyBldAddr(b)"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg></button>
              </span>
            </li>
          </ol>
          <!-- 건물 거래 목록 팝업 -->
          <div v-if="bldOpen" class="adm-bld-pop" role="dialog" aria-modal="true" :aria-label="`${bldOpen.name || bldOpen.addr} 거래 목록`" @click.self="bldOpen = null">
            <div class="box">
              <header>
                <div class="t"><strong>{{ bldOpen.name || '이름 없음' }}</strong><small>{{ bldOpen.addr }}<template v-if="bldOpen.year"> · {{ bldOpen.year }}년</template><template v-if="elevText(bldOpen.id)"> · {{ elevText(bldOpen.id) }}</template> · 최근 {{ periodMonths }}개월 {{ bldOpen.n.toLocaleString('ko-KR') }}건</small></div>
                <button type="button" class="x" aria-label="닫기" @click="bldOpen = null">×</button>
              </header>
              <div class="sum"><span>평균 <b>{{ bldWon(bldOpen.avg) }}</b></span><span>{{ webEmbed && areaUnit === 'm2' ? '㎡당' : '평당' }} <b>{{ bldWon(webEmbed && areaUnit === 'm2' ? bldOpen.perPy / 3.3058 : bldOpen.perPy) }}</b></span><span>최근 <b>{{ bldOpen.last }}</b></span></div>
              <div class="tbl"><table>
                <thead><tr><th>계약일</th><th>층</th><th>전용</th><th>거래가</th><th>{{ unitLabel('평당가') }}</th><th>구분</th></tr></thead>
                <tbody>
                  <tr v-for="(d, k) in bldOpen.deals" :key="k">
                    <td>{{ d.contractDate }}</td>
                    <td>{{ d.floor ? `${d.floor}층` : '-' }}</td>
                    <td>{{ d.areaM2 ? areaCell(d.areaM2, d.areaM2 / 3.3058) : '-' }}</td>
                    <td>{{ d.priceWon > 0 ? `${d.priceWon.toLocaleString('ko-KR')}원` : '-' }}</td>
                    <td>{{ d.priceWon > 0 && d.pyeong > 0 ? bldWon(rowUnitWon(d)) : '-' }}</td>
                    <td>{{ d.kind === '직거래' ? '직거래' : '중개' }}</td>
                  </tr>
                </tbody>
              </table></div>
            </div>
          </div>
        </section>
        <!-- 랭킹분석 › 거래랭킹 — 세 목록(급증 · 급감 · 거래량) 나란히. 1년 = 조회일 기준 12개월, 전년 = 그 앞 12개월 -->
        <!-- 거래랭킹 TOP 20(2026-12-01 시안 그대로) — 시도 전체 또는 시군구 안 동네, 최근 1년 고정. 정렬을 바꿔도 순위 동그라미는 거래량 순위 -->
        <div v-else-if="webEmbed && listView === 'top'" class="rk20">
          <p v-if="rankNoData" class="adm-msg">{{ rankNoData }}</p>
          <p v-else-if="rankLoading" class="adm-msg">{{ rkCurLab }}{{ rkPrevOk ? ` · ${rkPrevLab}` : '' }} 거래를 읽는 중입니다…</p>
          <p v-else-if="!rankTopQ" class="adm-msg">시도를 고른 뒤 조회해 주세요 — 시군구를 비우면 시도 전체, 고르면 그 구 안 동네 TOP 20 입니다.</p>
          <p v-else-if="rankErr" class="adm-msg warn">{{ rankErr }}</p>
          <section v-if="!rankNoData && !rankLoading && rankTopQ" class="rk20-card">
            <header class="rk20-head">
              <strong><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3" /></svg>거래량 TOP 20 동네</strong>
              <small>{{ rankTopScope?.label }} · {{ KINDS_SEL.find((k) => k.key === rankTopQ!.kind)?.label }} {{ rankTopQ.deal === 'jeonse' ? '전세' : '매매' }} 최근 1년 · 동 {{ rankAll.length.toLocaleString('ko-KR') }}곳 중</small>
            </header>
            <div class="rk20-sort" role="tablist">
              <span class="lab">정렬</span>
              <div class="adm-seg">
                <template v-for="o in RANK_SORTS" :key="o.key">
                  <button v-if="!o.ops || isOps" type="button" :class="['adm-seg-btn', { on: rankSort === o.key }]" @click="rankSort = o.key">{{ o.label }}<em v-if="o.ops" class="rk20-ops">운영</em></button>
                </template>
              </div>
            </div>
            <div class="rk20-wrap">
              <table ref="rk20Tbl" class="rk20-tbl">
                <thead>
                  <tr>
                    <th>순위</th><th class="l">동네</th>
                    <th :class="['n', 'srt', { on: rkOn('cur') }]" @click="rkHeadSort('cur')"><span class="h">{{ rkCurLab }} 거래</span><i>{{ rkOn('cur') ? rkArrow : '▼' }}</i></th>
                    <th :class="['n', 'srt', { on: rkOn('pct') }]" @click="rkHeadSort('pct')"><span class="h">증감({{ rkPrevOk ? `${rkPrevLab} 대비` : '비교 없음' }})</span><i>{{ rkOn('pct') ? rkArrow : '▼' }}</i></th>
                    <th class="n">평균가 · 평형</th>
                    <th v-if="isOps" :class="['n', 'srt', { on: rkOn('auc') }]" @click="rkHeadSort('auc')"><span class="h">경매비중<em class="rk20-ops">운영</em></span><i>{{ rkOn('auc') ? rkArrow : '▲' }}</i></th>
                    <th v-if="isOps" :class="['n', 'srt', { on: rkOn('rate') }]" @click="rkHeadSort('rate')"><span class="h">낙찰가율<em class="rk20-ops">운영</em></span><i>{{ rkOn('rate') ? rkArrow : '▲' }}</i></th>
                    <th class="n">매물수</th>
                    <th :class="['n', 'srt', { on: rkOn('clear') }]" @click="rkHeadSort('clear')"><span class="h">매물소화</span><i>{{ rkOn('clear') ? rkArrow : '▲' }}</i></th>
                    <th class="n">회전율</th><th />
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(r, i) in rankTop" :key="r.id" class="rk-in" :style="{ '--i': i }" @click="goRankSon(r)">
                    <td class="c rk20-no">{{ r.no }}</td>
                    <td class="l"><b>{{ r.name }}</b><span v-if="r.sel" class="rk20-sel">선정물건</span><small>{{ r.gu }}</small></td>
                    <td :class="['r', { on: rkOn('cur') }]"><b>{{ r.cur.toLocaleString('ko-KR') }}<span class="u">건</span></b><small v-if="rkPrevOk">{{ rkPrevLab }} {{ r.prev.toLocaleString('ko-KR') }}<span class="u">건</span></small></td>
                    <td :class="['r', { on: rkOn('pct') }]"><span v-if="r.prev >= RANK_MIN && r.pct !== null" :class="['rk20-pct', rankTone(r.pct)]">{{ rkPct(r.pct).replace('%', '') }}<span class="u">%</span></span><span v-else-if="!rkPrevOk" class="na" title="실거래는 3년치만 있어 이전 2년과 견줄 수 없습니다">—</span><span v-else-if="r.prev" class="rk20-pct flat">{{ rkPrevLab }} {{ r.prev }}<span class="u">건</span></span><span v-else class="rk20-pct flat">신규</span></td>
                    <td class="r"><template v-if="r.avg > 0"><b class="n">{{ Math.round(r.avg / 1e4).toLocaleString('ko-KR') }}<span class="u">만</span></b><small>{{ r.py.toFixed(1) }}<span class="u">평</span></small></template><span v-else class="na">—</span></td>
                    <td v-if="isOps" :class="['r', { on: rkOn('auc') }]"><template v-if="r.aucPct !== null"><span class="auc-row"><em class="auc-f">({{ (r.aucN ?? 0).toLocaleString('ko-KR') }} ÷ {{ r.cur.toLocaleString('ko-KR') }})</em><b class="n">{{ r.aucPct.toFixed(1) }}<span class="u">%</span></b><i :class="['auc-lv', aucLv(r.aucPct).c]">{{ aucLv(r.aucPct).t }}</i></span><small v-if="rankShare[r.id]">낙찰 {{ r.aucN }} → 매도 {{ rankShare[r.id]!.sold }} · 보유추정 {{ Math.max(0, (r.aucN ?? 0) - rankShare[r.id]!.sold) }}<span class="u">건</span></small><small v-else>낙찰 {{ r.aucN }}<span class="u">건</span> · 계산 중</small></template><span v-else class="na">—</span></td>
                    <td v-if="isOps" :class="['r', { on: rkOn('rate') }]"><b v-if="r.rate !== null" class="n">{{ r.rate.toFixed(1) }}<span class="u">%</span></b><span v-else class="na">—</span></td>
                    <td class="r" @click.stop><input :class="['rk20-lis', { def: !r.listingsSet }]" inputmode="numeric" :value="r.listings.toLocaleString('ko-KR')" :aria-label="`${r.name} 매물수`" @change="(e) => setRankListings(r, (e.target as HTMLInputElement).value)" /></td>
                    <td :class="['r', { on: rkOn('clear') }]"><b v-if="r.clear !== null" :class="['n', { slow: r.clear > 12 }]">{{ r.clear.toFixed(1) }}개월</b><span v-else class="na">—</span></td>
                    <td class="r"><b v-if="r.turn !== null" class="n">{{ r.turn.toFixed(1) }}<span class="u">%</span></b><span v-else class="na">—</span></td>
                    <td class="r go">시세분석 ›</td>
                  </tr>
                  <tr v-if="!rankTop.length"><td :colspan="isOps ? 11 : 9" class="empty">{{ rankSort === 'up' || rankSort === 'down' ? `전년 ${RANK_MIN}건 이상인 동이 없습니다` : '거래가 없습니다' }}</td></tr>
                </tbody>
              </table>
            </div>
            <div class="rk20-notes">
              <p>※ {{ rkCurLab }} = 조회일 기준 {{ rkN }}개월{{ rkPrevOk ? `, ${rkPrevLab} = 그 앞 ${rkN}개월` : ' — 실거래가 3년치라 이전 2년과는 견주지 않습니다' }}(총 거래건수 — 정상 + 직거래, 계약해제 제외). 급증 · 급감은 전년 {{ RANK_MIN }}건 이상인 동만 견줍니다.</p>
              <p>※ 매물소화 = 매물수 ÷ 월 거래({{ rkCurLab }} 거래 ÷ {{ rkN }}), 12개월 넘으면 빨강. 매물수는 칸에서 고칩니다(수요분석 총 매물수와 같은 값 · 아직 안 적은 동은 {{ RANK_LISTINGS_DEFAULT }}). 회전율 = 1년 거래(기간 거래를 1년으로 늘린 값) ÷ 총 세대수(세대수를 받아 둔 동만).</p>
              <p v-if="isOps">※ 경매비중 = {{ rkCurLab }} 낙찰 건수 ÷ {{ rkCurLab }} 총 거래건수 · {{ AUC_OK }}% 아래 양호 · {{ AUC_BAD }}% 이상 위험(인천 동별 1년 분포 기준). 아래 줄 '낙찰 → 매도 · 보유추정'은 그 낙찰 가운데 같은 기간에 판 집(같은 호수 매매) · 아직 안 판 집(전세를 준 집 포함) — 수요분석 경매비중과 같은 셈(마이가 모은 빌라 낙찰 · 모은 동네만). 낙찰가율 = 그 낙찰들의 가운데 값.</p>
            </div>
          </section>
        </div>
        <div v-else-if="webEmbed && listView === 'deals'" class="adm-deals">
          <!-- 거래 타임라인 — 점 = 거래 한 건, 월별 중간값 선 · 월별 거래량 막대, 재생. 달을 누르면 아래 목록이 그 달로 -->
          <TradeTimeline v-model="dealMonth" :rows="dealBase" />
          <!-- 제목 · 건수(왼쪽) · 검색칸(오른쪽) 한 줄. 저장 · 초기화는 뺐다 — 거르던 칸(기간 · 면적 · 건축년도)이 없어져 할 일이 없었다 -->
          <div class="adm-inline-cond">
            <strong class="adm-deal-title">개별 거래 목록<template v-if="dealMonth"> · {{ dealMonth.slice(0, 4) }}년 {{ Number(dealMonth.slice(5, 7)) }}월</template></strong>
            <span class="adm-deal-count">총 거래건수 <b>{{ dealRows.length.toLocaleString('ko-KR') }}건</b></span>
            <button v-if="dealMonth" type="button" class="adm-deal-all" @click="dealMonth = ''">전체 보기</button>
            <label class="adm-inbox grow">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" /></svg>
              <input v-model="listQuery" placeholder="건물명 · 동으로 검색" />
            </label>
          </div>
          <div class="adm-table-wrap">
            <table class="adm-table adm-dongsum adm-deals-table">
              <thead>
                <tr>
                  <th v-for="c in DEAL_COLS" :key="c.key" :class="c.align"><button type="button" class="adm-sort" @click="toggleDealSort(c.key)">{{ unitLabel(c.label) }}<i :class="{ on: dealSort === c.key }">{{ dealSort === c.key ? (dealDesc ? '↓' : '↑') : '⇅' }}</i></button></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(r, i) in dealPageRows" :key="i">
                  <td class="c"><button type="button" class="adm-dong-link" @click="dong = r.umdNm">{{ r.umdNm }}</button></td>
                  <td class="l">{{ r.name || '—' }}</td>
                  <td class="r">{{ areaCell(r.areaM2, r.pyeong) }}</td>
                  <td class="r">{{ r.floor || '—' }}</td>
                  <td class="r">{{ r.buildYear || '—' }}</td>
                  <td class="c">{{ r.contractDate || '—' }}</td>
                  <td class="r strong"><span class="adm-price-cell"><small v-if="r.kind === '직거래'" class="adm-direct-tag">직거래</small><span class="amt">{{ eokMan(r.priceWon) }}</span></span></td>
                </tr>
              </tbody>
            </table>
          </div>
          <!-- 쪽 나누기 — 한 쪽 50줄, 쪽 번호는 다섯 개씩 -->
          <nav v-if="dealPages > 1" class="adm-pager" aria-label="쪽 넘기기">
            <button type="button" :disabled="dealPage === 1" aria-label="처음 쪽" @click="dealPage = 1">«</button>
            <button type="button" :disabled="dealPage === 1" aria-label="앞 쪽" @click="dealPage -= 1">‹</button>
            <button v-for="n in dealPageNums" :key="n" type="button" :class="{ on: n === dealPage }" :aria-current="n === dealPage ? 'page' : undefined" @click="dealPage = n">{{ n.toLocaleString('ko-KR') }}</button>
            <button type="button" :disabled="dealPage === dealPages" aria-label="다음 쪽" @click="dealPage += 1">›</button>
            <button type="button" :disabled="dealPage === dealPages" aria-label="끝 쪽" @click="dealPage = dealPages">»</button>
            <span class="adm-pager-info">{{ dealPage.toLocaleString('ko-KR') }} / {{ dealPages.toLocaleString('ko-KR') }}쪽</span>
          </nav>
        </div>
        <!-- 웹 '상세분포' 탭 — 동마다 구간별 거래건수(정상 + 직거래, 계약해제 제외). 칸이 진할수록 많다. 머리글을 누르면 정렬 -->
        <div v-else-if="webEmbed && listView === 'detail'" class="adm-detail">
          <!-- 제목은 맨 위 — 동 사분면 · 유형분포 · 거래 타임라인과 같은 자리 -->
          <p :class="['adm-detail-cap', { 'is-title': webEmbed }]"><template v-if="webEmbed"><strong>{{ detailCaption }} <em>(원 = 동 × 구간 · 정상 + 직거래)</em></strong></template><template v-else>{{ detailCaption }}</template><button v-if="webEmbed && detailKind === 'area'" type="button" class="adm-unit-tg" :aria-label="`면적 단위 바꾸기 — 지금 ${areaUnit === 'py' ? '평' : '㎡'}`" @click="areaUnit = areaUnit === 'py' ? 'm2' : 'py'"><span :class="{ on: areaUnit === 'py' }">평</span><span :class="{ on: areaUnit === 'm2' }">㎡</span></button></p>
          <nav class="adm-detail-kinds" role="tablist">
            <button v-for="k in DETAIL_KINDS" :key="k.key" type="button" role="tab" :aria-selected="detailKind === k.key" :class="{ on: detailKind === k.key }" @click="detailKind = k.key">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="k.icon" /></svg>{{ k.label }}
            </button>
          </nav>
          <!-- 층수 — 위에 층별 평균 평당가 표(전체 대비 %), 아래에 동별 표 -->
          <template v-if="detailKind === 'floor'">
            <p class="adm-detail-cap">층별 평균 평당가 — 전체 평균과 견줘 어느 층을 더 쳐주는지 봅니다 (지하 = 지층 · 반지하 포함)</p>
            <div class="adm-table-wrap">
              <table class="adm-table adm-dongsum adm-floorsum">
                <thead>
                  <tr><th class="c">구분</th><th v-for="c in floorSummary.cols" :key="c.label" class="c">{{ c.label }}</th><th class="c">전체</th></tr>
                </thead>
                <tbody>
                  <tr><td class="c">거래건수</td><td v-for="c in floorSummary.cols" :key="c.label" class="c">{{ c.count.toLocaleString('ko-KR') }}</td><td class="c strong">{{ floorSummary.total.count.toLocaleString('ko-KR') }}</td></tr>
                  <tr><td class="c">{{ unitLabel('평균 평당가') }}</td><td v-for="c in floorSummary.cols" :key="c.label" class="c">{{ manText(webEmbed && areaUnit === 'm2' ? c.unit / 3.305785 : c.unit) }}</td><td class="c strong">{{ manText(webEmbed && areaUnit === 'm2' ? floorSummary.total.unit / 3.305785 : floorSummary.total.unit) }}</td></tr>
                  <tr><td class="c">평균 대비</td><td v-for="c in floorSummary.cols" :key="c.label" :class="['c', 'pct', { up: (c.diff ?? 0) > 0, down: (c.diff ?? 0) < 0 }]">{{ pctText(c.diff) }}</td><td class="c">—</td></tr>
                </tbody>
              </table>
            </div>
          </template>
          <!-- 동 × 구간을 원으로(크기 = 건수, 색 = 평균 평당가). 숫자 표는 '숫자 보기'로 편다 -->
          <BubbleMatrix :rows="detailBase" :unit-name="DETAIL_KINDS.find((k) => k.key === detailKind)?.label ?? ''" :buckets="detailBuckets" :dongs="detailRows.map((r) => r.name)" @pick-dong="(d: string) => { dong = d; }" />
          <button type="button" class="adm-detail-numtg" @click="detailShowTable = !detailShowTable">{{ detailShowTable ? '숫자 표 접기' : '숫자 보기' }}</button>
          <template v-if="detailShowTable">
          <div class="adm-table-wrap">
            <table class="adm-table adm-dongsum adm-heat">
              <thead>
                <tr>
                  <th class="c"><button type="button" class="adm-sort" @click="toggleDetailSort('name')">동<i :class="{ on: detailSort === 'name' }">{{ detailSort === 'name' ? (detailDesc ? '↓' : '↑') : '⇅' }}</i></button></th>
                  <th v-for="(b, bi) in detailBuckets" :key="b.label" class="c"><button type="button" class="adm-sort" @click="toggleDetailSort(bi)"><span class="adm-heat-h">{{ b.label }}</span><i :class="{ on: detailSort === bi }">{{ detailSort === bi ? (detailDesc ? '↓' : '↑') : '⇅' }}</i></button></th>
                  <th class="c"><button type="button" class="adm-sort" @click="toggleDetailSort('total')">합계<i :class="{ on: detailSort === 'total' }">{{ detailSort === 'total' ? (detailDesc ? '↓' : '↑') : '⇅' }}</i></button></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in detailRows" :key="r.name">
                  <td class="c"><button type="button" class="adm-dong-link" @click="dong = r.name">{{ r.name }}</button></td>
                  <td v-for="(n, ci) in r.cells" :key="ci" class="r" :style="heatStyle(n)" :title="`${r.name} · ${detailBuckets[ci].label} ${n.toLocaleString('ko-KR')}건`">{{ n > 0 ? n.toLocaleString('ko-KR') : '—' }}</td>
                  <td class="r strong">{{ r.total.toLocaleString('ko-KR') }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          </template>
        </div>
        <!-- 웹 '지역별 분포' 탭 — 지역별 분석 표 자리에 전용면적 · 금액 · 건축연식 · 층 분포 막대그래프 (검색조건으로 거른 거래 기준) -->
        <DotStackChart v-else-if="webEmbed && listView === 'dist' && distChart === 'dots'" :rows="dealsCounted" :views="DOT_VIEWS" class="adm-dotstack" />
        <div v-else-if="webEmbed && listView === 'dist'" class="adm-dists is-web">
          <div v-for="d in DISTS" :key="d.title" class="adm-dist">
            <div class="adm-dist-head">{{ d.title }} <em v-if="d.unit">{{ d.unit }}</em>
              <button v-if="d.areaToggle" type="button" class="adm-unit-tg" :aria-label="`면적 단위 바꾸기 — 지금 ${areaUnit === 'py' ? '평' : '㎡'}`" @click="areaUnit = areaUnit === 'py' ? 'm2' : 'py'">
                <span :class="{ on: areaUnit === 'py' }">평</span><span :class="{ on: areaUnit === 'm2' }">㎡</span>
              </button>
              <small>건수 · %</small></div>
            <!-- 웹 — 막대그래프. 막대 높이는 그 분포에서 가장 많은 칸 대비, 위에 건수 · 밑에 구간 · % -->
            <div v-if="distChart === 'bar'" class="adm-bars" role="img" :aria-label="`${d.title} 막대그래프`">
              <div
                v-for="c in d.cells"
                :key="c.label"
                :class="['adm-bar-col', { top: c.count > 0 && c.count === Math.max(...d.cells.map(x => x.count)) }]"
                :title="`${c.label} — ${c.count}건 (${c.pct.toFixed(1)}%)`"
              >
                <b>{{ c.count }}</b>
                <span class="adm-bar-track"><i :style="{ height: `${(c.count / Math.max(1, ...d.cells.map(x => x.count))) * 100}%` }" /></span>
                <small :class="{ two: c.label.includes(' / ') }">{{ c.label }}</small>
                <em>{{ c.pct.toFixed(0) }}%</em>
              </div>
            </div>
            <!-- 도넛 — 많은 조각부터 빨주노초파남보. 조각 사이 2px 흰 틈 -->
            <div v-else class="adm-donut-wrap">
              <svg class="adm-donut" viewBox="0 0 160 160" role="img" :aria-label="`${d.title} 도넛 분포도`">
                <circle cx="80" cy="80" :r="DONUT_R" fill="none" stroke="#f1f4f9" stroke-width="28" />
                <circle
                  v-for="(seg, si) in donutSegs(d.cells)"
                  :key="seg.label"
                  cx="80" cy="80" :r="DONUT_R" fill="none"
                  :stroke="donutColors(d.cells)[si]" stroke-width="28"
                  :stroke-dasharray="`${seg.len} ${DONUT_C - seg.len}`"
                  :stroke-dashoffset="-seg.start"
                  transform="rotate(-90 80 80)"
                  class="adm-donut-seg"
                ><title>{{ seg.label }} — {{ seg.count }}건 ({{ seg.pct.toFixed(1) }}%)</title></circle>
                <!-- 숫자와 '건' 은 같은 바닥선(글자 밑면)에 — 가운데 맞춤이면 작은 '건' 이 떠 보인다 -->
                <text x="80" y="86" text-anchor="middle" class="adm-donut-total">{{ d.cells.reduce((a, c) => a + c.count, 0).toLocaleString('ko-KR') }}<tspan class="adm-donut-unit">건</tspan></text>
              </svg>
              <ul class="adm-donut-legend">
                <li v-for="(c, ci) in d.cells" :key="c.label">
                  <i :style="{ background: donutColors(d.cells)[ci] }" />
                  <span>{{ c.label }}</span>
                  <b>{{ c.count }}</b>
                  <em>{{ c.pct.toFixed(0) }}%</em>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <!-- 웹 지역별분석 — 늘 동별 요약 표(읍면동을 골라도 개별 거래 목록으로 바뀌지 않는다 · 읍면동을 고르면 그 동 한 줄만).
             개별 거래는 거래상세 탭에서 본다 -->
        <div v-else-if="webEmbed" class="adm-sum-wrap">
          <!-- 동 사분면 — 거래건수 × 평균 평당가, 원을 누르면 그 동으로. 아래 표는 그대로 -->
          <DongQuadrant v-if="listView === 'table'" :rows="quadRows" :selected="dong" @pick-dong="(d: string) => { dong = d; }" />
        <div class="adm-table-wrap">
          <table class="adm-table adm-dongsum">
            <thead>
              <tr>
                <th v-for="c in SUM_COLS" :key="c.key"  class="c">
                  <button type="button" class="adm-sort" @click="toggleSumSort(c.key)">
                    {{ unitLabel(c.label) }}<i :class="{ on: sumSortKey === c.key }">{{ sumSortKey === c.key ? (sumSortDesc ? '↓' : '↑') : '⇅' }}</i>
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="d in (dong ? dongSumRows.filter((x) => x.name === dong) : dongSumRows)" :key="d.name">
                <td class="c"><button type="button" class="adm-dong-link" :title="dong === d.name ? '다시 누르면 전체 동으로' : '이 동만 보기'" @click="dong = dong === d.name ? '' : d.name">{{ d.name }}</button></td>
                <td class="r">{{ d.count.toLocaleString('ko-KR') }}건</td>
                <!-- 직거래뿐인 동 — 건수는 있는데 시세로 쓸 정상거래가 없다(동 사분면에도 찍지 않는다) -->
                <td v-if="d.count > 0 && d.normals === 0" class="r dim" :title="`직거래 ${d.count.toLocaleString('ko-KR')}건뿐 — 가격 · 면적 · 단가는 정상거래로만 계산합니다`">직거래만</td>
                <td v-else class="r strong">{{ eokMan(d.avg) }}</td>
                <td class="r">{{ eokMan(d.median) }}</td>
                <td class="r">{{ eokMan(d.min) }}</td>
                <td class="r">{{ eokMan(d.max) }}</td>
                <td class="r">{{ d.area > 0 ? areaText(d.area) : '—' }}</td>
                <!-- 요약 상자 · 랭킹지도와 같은 꼴 — '평 783만 / ㎡ 237만' -->
                <td class="r"><UnitText v-if="d.perM2 > 0" :text="unitPriceText(d.perM2 * 3.305785)" /><template v-else>—</template></td>
              </tr>
            </tbody>
          </table>
        </div>
        </div>
        <div v-else class="adm-table-wrap">
          <table class="adm-table">
            <thead>
              <tr>
                <th v-for="c in COLS" :key="c.key">
                  <span class="th-in">
                    {{ unitLabel(c.label) }}
                    <button
                      type="button"
                      class="adm-flt"
                      :class="{ on: colFilter.isActive(c.key), open: colFilter.openKey.value === c.key }"
                      :aria-label="`${c.label} 걸러내기`"
                      @click.stop="colFilter.open(c.key, $event)"
                    ><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h18l-7 8v6l-4 2v-8L3 5Z" /></svg></button>
                  </span>
                </th>
                <th>주소</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(r, i) in listRows.slice(0, 300)" :key="`${r.contractDate}-${r.name}-${i}`" :class="r.kind !== '정상거래' ? 'off' : ''">
                <td>{{ r.contractDate }}</td>
                <td class="n strong amt"><span class="v">{{ won(r.priceWon) }}</span></td>
                <td class="n area">
                  <span class="v">{{ webEmbed ? areaCell(r.areaM2, r.pyeong) : `${r.areaM2.toFixed(2)} / ${r.pyeong.toFixed(2)}` }}</span>
                  <small v-if="r.houseType">{{ r.houseType }}</small>
                </td>
                <td class="n">{{ r.buildYear || '-' }}</td>
                <td class="n age"><span class="v">{{ r.buildYear ? `${thisYear - r.buildYear + 1}년` : '-' }}</span></td>
                <td class="n unit"><span class="v">{{ r.pyeong > 0 ? won(rowUnitWon(r)) : '-' }}</span></td>
                <td class="n">{{ r.floor || '-' }}</td>
                <td><span :class="['kind', r.kind === '정상거래' ? 'ok' : 'no']">{{ r.kind }}</span></td>
                <td class="addr">
                  <span class="t">{{ addressOf(r) }}</span>
                  <button
                    type="button"
                    class="adm-copy"
                    :class="{ done: copiedKey === `${r.contractDate}-${r.name}-${i}` }"
                    :aria-label="`주소 복사: ${addressOf(r)}`"
                    @click="copyAddress(`${r.contractDate}-${r.name}-${i}`, addressOf(r))"
                  >
                    <svg v-if="copiedKey === `${r.contractDate}-${r.name}-${i}`" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
                    <svg v-else viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!webEmbed && listRows.length > 300" class="adm-foot">앞의 300줄만 보여 줍니다 — 전체 {{ listRows.length.toLocaleString('ko-KR') }}줄은 엑셀로 내려받으세요.</p>
        <p v-else-if="listRows.length === 0" class="adm-foot">조건에 맞는 거래가 없습니다.</p>
      </template>
    </div>

    <ColumnFilterPanel :ctl="colFilter" />
    <AppToast :visible="!!savedMsg" :text="savedMsg" :tone="savedTone" />
  </section>
</template>

<style scoped>
.adm-shell { min-height: 100vh; background: #f5f7fb; color: #111827; display: flex; flex-direction: column; }
.adm-top { position: sticky; top: 0; z-index: 20; background: rgba(255,255,255,0.9); backdrop-filter: saturate(160%) blur(10px); border-bottom: 1px solid #e8ecf3; }
.adm-top-in { max-width: 1680px; margin: 0 auto; padding: 12px 28px; display: flex; align-items: center; gap: 14px; }
.adm-back {
  border: 1px solid #dde3ee; background: #fff; border-radius: 9px;
  width: 32px; height: 32px; padding: 0;
  display: flex; align-items: center; justify-content: center;
  line-height: 0; color: #374151; cursor: pointer;
}
.adm-back:hover { border-color: #b9cdf7; color: #2b6df3; }
.adm-title h1 { margin: 0; font-size: 17px; font-weight: 800; letter-spacing: -0.3px; display: flex; align-items: baseline; gap: 7px; }
.adm-title h1 em { font-style: normal; font-size: 11.5px; font-weight: 700; color: #9ca3af; }
.adm-title p { margin: 2px 0 0; font-size: 12px; color: #9ca3af; }
.adm-csv { margin-left: auto; border: 1px solid #c7d7f8; background: #fff; border-radius: 9px; padding: 8px 14px; font-family: inherit; font-size: 12.5px; font-weight: 700; color: #2b6df3; cursor: pointer; }
.adm-csv:disabled { border-color: #e5e7eb; color: #c3c9d4; cursor: default; }

.adm-body { flex: 1 1 auto; width: 100%; max-width: 1680px; margin: 0 auto; padding: 24px 28px 60px; }

.adm-bar { display: flex; align-items: flex-end; gap: 14px; flex-wrap: wrap; background: #fff; border: 1px solid #e8ecf3; border-radius: 14px; padding: 16px 18px; }
.adm-f { display: flex; flex-direction: column; gap: 6px; }
.adm-f small { font-size: 11px; font-weight: 700; color: #6b7280; display: flex; align-items: baseline; gap: 4px; }
.adm-f small em { font-style: normal; color: #aeb8ca; font-weight: 600; }
.adm-input { width: 240px; box-sizing: border-box; height: 36px; border: 1px solid #dde3ee; border-radius: 9px; background: #fff; padding: 0 11px; font-family: inherit; font-size: 13.5px; color: #111827; }
.adm-input.narrow { width: 160px; }
.adm-input.tiny { width: 92px; }
.adm-search { position: relative; display: block; margin-left: auto; }
.adm-search > svg { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: #9ca3af; pointer-events: none; }
.adm-input.search { width: 280px; padding-left: 30px; }
.adm-search.in-cond { margin-left: 0; }
.adm-bld > header .bld-q .adm-input.search { width: 220px; height: 32px; }   /* 건물랭킹 검색 — 제목 옆(2026-12-13) */
.adm-input.search.filled { border-color: #2b6df3; }   /* 글이 있으면 파란 테두리(포커스가 빠져도) */
.adm-input:focus { outline: none; border-color: #2b6df3; }
.adm-pair { display: inline-flex; align-items: center; gap: 6px; }
.adm-pair em { font-style: normal; color: #9ca3af; }
.adm-seg { display: inline-flex; gap: 4px; background: #f3f5f9; border-radius: 9px; padding: 3px; }
.adm-seg-btn { border: none; background: transparent; border-radius: 7px; padding: 7px 13px; font-family: inherit; font-size: 12.5px; font-weight: 700; color: #6b7280; cursor: pointer; white-space: nowrap; }
.adm-seg-btn.on { background: #fff; color: #1f3a72; box-shadow: 0 1px 3px rgba(17,24,39,0.1); }
.adm-load { margin-left: auto; height: 36px; padding: 0 20px; border: none; border-radius: 9px; background: #1f3a72; color: #fff; font-family: inherit; font-size: 13px; font-weight: 800; cursor: pointer; }
.adm-load:hover { background: #16305f; }
.adm-dots { display: inline-flex; gap: 3px; margin-left: 4px; vertical-align: middle; }
.adm-dots i { width: 4px; height: 4px; border-radius: 50%; background: currentColor; animation: admDot 1s infinite ease-in-out; }
.adm-dots i:nth-child(2) { animation-delay: .15s; } .adm-dots i:nth-child(3) { animation-delay: .3s; }
@keyframes admDot { 0%, 80%, 100% { opacity: .25; } 40% { opacity: 1; } }
.adm-load:disabled { background: #aeb8ca; cursor: default; }
.adm-ghost { border: 1px solid #dde3ee; background: #fff; border-radius: 9px; height: 36px; padding: 0 16px; font-family: inherit; font-size: 12.5px; font-weight: 700; color: #374151; cursor: pointer; }
.adm-ghost:hover { border-color: #b9cdf7; color: #2b6df3; }

.adm-msg { margin: 14px 0 0; padding: 11px 14px; border-radius: 10px; font-size: 12.5px; font-weight: 600; }
.adm-msg.err { background: #fef2f2; color: #b91c1c; }
.adm-msg.warn { background: #fffbeb; color: #92400e; }

.adm-bld { background: #fff; border: 1px solid #e3e8f0; border-radius: 8px; padding: 16px 18px; display: grid; gap: 10px; }
.adm-bld > header { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.adm-bld > header small.cond { margin-left: auto; display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; } .adm-bld > header small.cond svg { flex: 0 0 auto; }
.adm-bld > header strong { font-size: 16px; font-weight: 800; color: #111827; }
.adm-bld > header small { font-size: 13px; color: #6b7280; }
.adm-bld-list { list-style: none; margin: 0; padding: 0; display: grid; }
.adm-bld-row { display: grid; grid-template-columns: var(--bld-cols, 36px 180px 88px 48px 90px 36px 50px 88px 88px 56px 60px 64px 74px); justify-content: space-between; align-items: center; column-gap: 12px; row-gap: 0; padding: 8px 4px; border-top: 1px solid #eef1f6; font-size: 13.5px; color: #111827; }
.adm-bld-row:first-child { border-top: 0; }
.adm-bld-row .no { width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; background: #eef1f6; color: #4b5563; font-size: 12px; font-weight: 800; }
.adm-bld-row .no.top { background: #2b6df3; color: #fff; }
.adm-bld-row .nm { display: flex; align-items: center; min-width: 0; } .adm-bld-row .nm b { font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.adm-bld-row .nm .cp { flex: 0 0 auto; }
.adm-bld-row :is(.ad, .yr) { font-size: 12.5px; color: #4b5563; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.adm-bld-row .nm small { font-size: 12px; color: #6b7280; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.adm-bld-row .nm .cp { display: inline-flex; align-items: center; gap: 3px; height: 18px; margin-right: 6px; padding: 0 7px; border: 1px solid #c9d6f5; border-radius: 999px; background: #eef3ff; color: #2b6df3; font: inherit; font-size: 12px; font-weight: 700; cursor: pointer; vertical-align: 1px; }   /* 고정카드 '주소' 알약과 같은 꼴 — 작게 */
.adm-bld-row .nm .cp:hover { border-color: #2b6df3; color: #2b6df3; }
.adm-bld-row .nm .cp.done { border-color: #16a34a; color: #16a34a; }
.adm-bld-row .ar { font-size: 12.5px; color: #374151; white-space: nowrap; font-variant-numeric: tabular-nums; }
.adm-bld-row .evc { display: flex; } .adm-bld-row .evc .ev { margin-left: 0; }
.adm-bld-head { cursor: default !important; padding-top: 6px; padding-bottom: 6px; background: #f7f9fc; border-radius: 6px; font-size: 12px; font-weight: 700; color: #6b7280; }
.adm-bld-head:hover { background: #f7f9fc !important; } .adm-bld-head .r { text-align: right; justify-content: flex-end; } .adm-bld-head .c { text-align: center; }
/* 칸 너비는 머리글 · 내용 중 넓은 쪽에 맞추고(건물명은 180px, 넘으면 … ) 남는 자리는 칸 사이에 고르게 나눈다 — 건물명과 주소 사이만 벌어지지 않게 */
.adm-bld.sale .adm-bld-row { --bld-cols: 36px 180px 88px 48px 90px 36px 50px 88px 88px 56px 60px 112px 64px 64px 74px; }
.adm-bld-row .num2 { display: grid; justify-items: end; line-height: 1.25; font-variant-numeric: tabular-nums; white-space: nowrap; }
.adm-bld-row .num2 b { font-weight: 700; } .adm-bld-row .num2 small { font-size: 11.5px; color: #9ca3af; }
/* 연식 · 전용도 건수 칸과 같은 두 줄 꼴 */
.adm-bld-row .num2:is(.yr, .ar) { font-size: inherit; color: inherit; }
.adm-bld-row .num2 small.warn { color: #d97706; } .adm-bld-row .num2 small.up { color: #dc2626; } .adm-bld-row .num2 small.down { color: #2b6df3; }
.adm-bld > header .nonew { display: inline-flex; align-items: center; gap: 5px; font-size: 13px; color: #374151; cursor: pointer; }
.adm-bld > header .nonew input { width: 14px; height: 14px; accent-color: #2b6df3; }
.adm-bld-head .sh { display: inline-flex; align-items: center; gap: 3px; padding: 0; border: 0; background: none; font: inherit; color: inherit; cursor: pointer; white-space: nowrap; }
.adm-bld-head .sh i { font-style: normal; font-size: 10px; color: #c3cad6; }
.adm-bld-head .sh.on { color: #111827; } .adm-bld-head .sh.on i { color: #2b6df3; }
.adm-bld-head .sh:hover { color: #2b6df3; }
/* 머리글 · 칸 정렬 — 건물명만 왼쪽, 나머지는 머리글과 내용 모두 가운데(2026-11-08) */
.adm-bld-head > * { justify-self: center; text-align: center; }
.adm-bld-head > .sh:nth-child(2) { justify-self: start; }
.adm-bld-list .adm-bld-row > :not(.nm) { justify-self: center; text-align: center; }
.adm-bld-list .adm-bld-row .num2 { justify-items: center; }
.adm-bld-list .adm-bld-row .evc { justify-content: center; }
.adm-bld-row .nm .ev, .adm-bld-row .evc .ev { margin-left: 0; padding: 1px 6px; border-radius: 5px; font-style: normal; font-size: 12px; font-weight: 700; vertical-align: 1px; }
.adm-bld-row .ev.y { background: #e8f6ee; color: #15803d; } .adm-bld-row .ev.n { background: #fdeeee; color: #dc2626; } .adm-bld-row .ev.u { background: #f3f5f9; color: #6b7280; }
.adm-bld-row { cursor: pointer; } .adm-bld-row:hover { background: #f7f9fc; }
.adm-bld-row .go { display: inline-flex; align-items: center; justify-content: center; gap: 4px; color: #9ca3af; }
.adm-bld-row:hover .go .arw { color: #2b6df3; }
.adm-bld .ab { width: 22px; height: 22px; border: 1px solid #dde3ee; border-radius: 5px; background: #fff; color: #6b7280; display: inline-grid; place-items: center; font-size: 11px; font-weight: 800; cursor: pointer; padding: 0; }
.adm-bld .ab.p { color: #2f6be0; } .adm-bld .ab.n { color: #03a94d; } .adm-bld .ab:hover { border-color: #2b6df3; }
.adm-bld .ab.ok { background: #e8f6ee; border-color: #16a34a; color: #16a34a; }
.adm-bld-pop { position: fixed; inset: 0; z-index: 1000; background: rgba(15, 23, 42, .45); display: grid; place-items: center; padding: 24px 16px; }
.adm-bld-pop .box { width: min(860px, 100%); max-height: min(80vh, 760px); display: flex; flex-direction: column; background: #fff; border-radius: 12px; box-shadow: 0 20px 50px rgba(15, 23, 42, .25); overflow: hidden; }
.adm-bld-pop header { display: flex; align-items: flex-start; gap: 12px; padding: 16px 18px 10px; border-bottom: 1px solid #eef1f6; }
.adm-bld-pop header .t { display: grid; gap: 2px; min-width: 0; flex: 1; } .adm-bld-pop header strong { font-size: 17px; font-weight: 800; color: #111827; }
.adm-bld-pop header small { font-size: 13px; color: #6b7280; }
.adm-bld-pop .x { width: 30px; height: 30px; border: 0; border-radius: 6px; background: #f3f5f9; color: #4b5563; font-size: 18px; cursor: pointer; }
.adm-bld-pop .sum { display: flex; gap: 18px; padding: 10px 18px; font-size: 13px; color: #6b7280; } .adm-bld-pop .sum b { color: #111827; margin-left: 4px; }
.adm-bld-pop .tbl { overflow: auto; padding: 0 18px 16px; }
.adm-bld-pop table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 13px; font-variant-numeric: tabular-nums; }   /* 여섯 칸 같은 너비 · 머리글과 내용 모두 가운데 — 칸 사이가 고르다 */
.adm-bld-pop th { position: sticky; top: 0; background: #f7f9fc; color: #374151; font-weight: 700; padding: 8px 10px; text-align: center; border-bottom: 1px solid #e5e7eb; }
.adm-bld-pop td { padding: 8px 10px; text-align: center; border-bottom: 1px solid #eef1f6; color: #111827; white-space: nowrap; }
.adm-bld-row .bar { height: 6px; border-radius: 5px; background: #eef1f6; overflow: hidden; } .adm-bld-row .bar i { display: block; height: 100%; border-radius: 5px; background: #2b6df3; }
.adm-bld-row .cnt { text-align: right; color: #6b7280; } .adm-bld-row .cnt b { font-size: 15px; color: #111827; margin-right: 2px; }
.adm-bld-row .mny, .adm-bld-row .dt { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; } .adm-bld-row :is(.mny, .dt) small { font-size: 12px; color: #9ca3af; margin-right: 6px; }
@media (max-width: 900px) { .adm-bld-row { grid-template-columns: 26px minmax(0, 1fr) 56px; } .adm-bld-row :is(.ad, .yr, .ar, .evc, .bar, .mny, .dt, .go) { display: none; } }
/* ===== 거래랭킹 TOP 20(2026-12-01 시안) ===== */
.rk20 { display: grid; gap: 10px; margin-top: 12px; }   /* 탭 줄과 띄움 — 건물랭킹(요약 상자)과 같은 12 */
.rk20-card { background: #fff; border: 1px solid #e3e8f0; border-radius: 12px; padding: 18px 22px; }
.rk20-head strong { display: flex; align-items: center; gap: 7px; font-size: 16px; font-weight: 800; color: #111827; }
.rk20-head small { display: block; margin-top: 4px; font-size: 13px; color: #6b7280; }
.rk20-sort { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
.rk20-sort .lab { font-size: 13px; color: #6b7280; }
.rk20-sort .adm-seg-btn { white-space: nowrap; }
.rk20-ops { margin-left: 4px; padding: 0 5px; border-radius: 4px; background: #fff1e6; color: #c2410c; font-size: 11px; font-weight: 700; font-style: normal; }
.rk20-sort + .rk20-wrap { margin-top: 12px; }
.rk20-wrap { overflow-x: auto; border: 1px solid #e3e8f0; border-radius: 8px; }
.rk20-tbl { width: 100%; min-width: 1060px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.rk20-tbl th { padding: 9px 12px; background: #f7f9fc; border-bottom: 1px solid #e3e8f0; font-size: 13px; font-weight: 700; color: #374151; white-space: nowrap; text-align: center; }
.rk20-tbl th.l { text-align: left; }
/* 정렬이 걸린 칸 — 머리 파랑 글 + ▼/▲(안 걸린 칸은 흐린 화살표로 자리만), 칸 전체 옅은 파랑 바탕 */
.rk20-tbl th.srt { cursor: pointer; user-select: none; }
.rk20-tbl th.srt:hover { color: #2b6df3; }
.rk20-tbl th.srt { position: relative; }
/* 화살표는 흐름 밖 — 머리 글 끝이 아래 숫자 끝과 같은 선(화살표는 그 뒤 여백에) */
.rk20-tbl th.srt i { position: absolute; margin-left: 3px; font-style: normal; font-size: 10px; color: #c3cad6; }
.rk20-tbl th.srt.on { background: #e8f0fe; color: #2b6df3; box-shadow: inset 0 -2px 0 #2b6df3; }
.rk20-tbl th.srt.on i { color: #2b6df3; }
.rk20-tbl td.on { background: #f5f8ff; }
.rk20-tbl td { padding: 9px 12px; border-bottom: 1px solid #f0f2f7; white-space: nowrap; font-size: 14px; }
.rk20-tbl tbody tr:last-child td { border-bottom: 0; }
.rk20-tbl tbody tr { cursor: pointer; }
.rk20-tbl tbody tr:hover { background: #f7faff; }
.rk20-tbl td.c { text-align: center; } .rk20-tbl td.r { text-align: right; } .rk20-tbl td.l { text-align: left; }
.rk20-tbl td small { display: block; margin-top: 1px; font-size: 12px; color: #6b7280; }
.rk20-tbl td.r b { display: block; }
/* 단위(건 · 만 · 평 · %)는 같은 폭 상자 — 위아래 줄 글 크기가 달라도 일의 자리가 세로로 맞는다 */
.rk20-tbl .u { display: inline-block; width: 16px; text-align: left; padding-left: 1px; }
.rk20-tbl td.l b { font-size: 15px; font-weight: 700; }
.rk20-tbl b.n { font-weight: 700; }
.rk20-tbl b.n.good { color: #16a34a; }
.rk20-tbl .auc-row { display: flex; align-items: center; justify-content: flex-end; }   /* 칩은 % 오른쪽 같은 줄(2026-12-07 사용자) */
.rk20-tbl .auc-row > b.n { display: inline; }
.rk20-tbl .auc-f { margin-right: 6px; font-style: normal; font-size: 12px; font-weight: 400; color: #6b7280; font-variant-numeric: tabular-nums; white-space: nowrap; }   /* 계산식 (낙찰 ÷ 거래) — % 왼쪽(2026-12-07 사용자) */
.rk20-tbl .auc-lv { display: inline-block; flex: none; width: 30px; margin-left: 5px; border-radius: 4px; font-style: normal; font-size: 12px; font-weight: 700; line-height: 18px; text-align: center; vertical-align: 1px; }
.rk20-tbl .auc-lv.ok { background: #e8f7ee; color: #15803d; } .rk20-tbl .auc-lv.warn { background: #fff1e6; color: #c2410c; } .rk20-tbl .auc-lv.bad { background: #fdecec; color: #dc2626; }
.rk20-tbl b.n.slow { color: #e03131; }
.rk20-tbl .na { color: #c0c6d2; }
.rk20-tbl td.go { color: #2b6df3; font-size: 13px; }
.rk20-tbl td.empty { padding: 40px 0; text-align: center; color: #6b7280; }
.rk20-tbl td.rk20-no { width: 48px; font-size: 14px; font-weight: 800; color: #1f3a72; }
.rk20-sel { display: inline-block; margin-left: 6px; padding: 0 4px; border: 1px solid #e03131; border-radius: 3px; color: #e03131; font-size: 11px; font-weight: 700; vertical-align: 2px; }
.rk20-tbl td.r b { font-size: 15px; }
.rk20-pct { font-weight: 600; }
.rk20-pct.up { color: #e03131; } .rk20-pct.down { color: #2b6df3; } .rk20-pct.flat, .rk20-pct.new { color: #6b7280; }
.rk20-lis { width: 76px; height: 30px; padding: 0 8px; border: 1px solid #dfe4ec; border-radius: 6px; text-align: right; font: inherit; font-variant-numeric: tabular-nums; }
.rk20-lis.def { color: #9aa3b2; }
.rk20-lis:focus { outline: none; border-color: #2b6df3; }
.rk20-notes { margin-top: 10px; font-size: 12.5px; color: #6b7280; line-height: 1.7; }
.rk20-notes p { margin: 0; }
.adm-rank3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; align-items: stretch; } /* 세 카드 높이 · 아래 끝선 같게(안내 줄이 접혀도) */
.adm-rank3 > .adm-msg { grid-column: 1 / -1; }
.adm-rank-card { background: #fff; border: 1px solid #e3e8f0; border-radius: 8px; padding: 16px 18px 8px; min-width: 0; }
.adm-rank-card header { margin-bottom: 10px; }
.adm-rank-card header strong { display: flex; align-items: center; gap: 6px; font-size: var(--title-fs, 16px); font-weight: 800; color: #111827; }
.adm-rank-card header small { display: block; margin-top: 4px; font-size: 12px; color: #6b7280; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } /* 한 줄로 — 접히면 그 카드만 표가 밀렸다 */
/* 거래랭킹 움직임 — 줄이 위에서부터 차례로 미끄러져 들어오고(카드마다 조금씩 늦게), 최근 1년 칸 뒤 막대가 자란다 */
.rk-in { animation: rkIn .45s cubic-bezier(.2, .8, .2, 1) both; animation-delay: calc(var(--g, 0) * 120ms + var(--i, 0) * 55ms); }
@keyframes rkIn { from { opacity: 0; transform: translateX(-14px); } to { opacity: 1; transform: none; } }
.rk-cell { position: relative; }
.rk-bar { position: absolute; left: 0; top: 50%; height: 70%; transform: translateY(-50%) scaleX(0); transform-origin: left center; border-radius: 6px; background: #eef3ff; z-index: 0; animation: rkBar .8s cubic-bezier(.2, .8, .2, 1) forwards; animation-delay: calc(var(--g, 0) * 120ms + var(--i, 0) * 55ms + 150ms); }
.rk-cell .cnt2 { position: relative; z-index: 1; }
@keyframes rkBar { to { transform: translateY(-50%) scaleX(1); } }
@media (prefers-reduced-motion: reduce) { .rk-in, .rk-bar { animation: none; } .rk-bar { transform: translateY(-50%); } }
.adm-rank-tbl { width: 100%; table-layout: fixed; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.adm-rank-tbl th { padding: 6px 4px; border-bottom: 1px solid #e3e8f0; font-size: 12px; font-weight: 600; color: #6b7280; text-align: center; }
.adm-rank-tbl td { padding: 8px 4px; border-bottom: 1px solid #f1f4f9; text-align: center; vertical-align: middle; color: #111827; white-space: nowrap; }
.adm-rank-tbl :is(th, td).l { text-align: left; }
.adm-rank-tbl :is(th, td).r { text-align: right; }
.adm-rank-tbl :is(th, td).c { text-align: center; }
.adm-rank-tbl td.no { width: 28px; font-size: 13px; color: #6b7280; }
.adm-rank-tbl td b { display: block; font-size: 14px; font-weight: 600; }
.adm-rank-tbl td small { display: block; margin-top: 2px; font-size: 12px; color: #9ca3af; }
.adm-rank-tbl td em { font-style: normal; font-size: 12px; font-weight: 700; color: #6b7280; margin-left: 1px; }
.adm-rank3 tr.pick { cursor: pointer; }
.adm-rank3 tr.pick:hover td { background: #f7f9fc; }
.adm-rank3 tr.pick.on td { background: #eef4ff; }
.adm-rank-tbl .cnt2 { display: inline-grid; grid-template-columns: auto auto auto; column-gap: 4px; row-gap: 2px; align-items: baseline; }
.adm-rank-tbl .cnt2 i { font-style: normal; font-size: 13px; color: #9ca3af; text-align: right; }
.adm-rank-tbl .cnt2 b { display: block; font-size: 14px; font-weight: 700; color: #111827; text-align: right; }
.adm-rank-tbl .cnt2 b.pv { font-weight: 400; color: #6b7280; }
.adm-rank-tbl .cnt2 em { margin-left: 0; }
.adm-rank-tbl td.empty { padding: 8px 4px; height: 38px; text-align: center; color: #9ca3af; }
.adm-rank-tbl tr.pad td { color: transparent; }
/* 증감 알약 — 우리 등급 색 그대로: 늘면 연빨강 바탕 ▲ · 줄면 연파랑 바탕 ▼ · 전년 없음은 회색 */
.adm-rank-pct { display: inline-block; min-width: 76px; padding: 3px 8px; border-radius: 999px; font-size: 13px; font-weight: 700; text-align: center; }
.adm-rank-pct.up { background: #fde2e2; color: #c22e2e; }
.adm-rank-pct.down { background: #dbe7ff; color: #1d4ed8; }
.adm-rank-pct.new { background: #eef1f6; color: #4b5563; }
.adm-rank-notes { grid-column: 1 / -1; padding: 0 2px; } /* 상자 없이 바닥에 흐린 회색 글로 */
.adm-rank-notes p { margin: 0; font-size: 12px; line-height: 1.6; color: #9ca3af; }
.adm-rank-notes p + p { margin-top: 2px; }
.adm-rank-notes b { font-weight: 400; color: inherit; }
.adm-rank-pct.flat { background: #f3f4f6; color: #6b7280; }

.adm-deal-title { padding-left: 20px; font-size: var(--title-fs, 16px); font-weight: 800; color: #111827; white-space: nowrap; }
.adm-deal-count { margin-right: auto; white-space: nowrap; font-size: 14px; color: #6b7280; }
.adm-deal-count b { color: #111827; font-weight: 700; }
.adm-deal-all { height: 30px; padding: 0 12px; border: 1px solid #dde3ee; border-radius: 8px; background: #fff; font-family: inherit; font-size: 13px; font-weight: 700; color: #2b6df3; cursor: pointer; }
.adm-detail-numtg { align-self: flex-start; height: 34px; margin: 4px 0 8px; padding: 0 14px; border: 1px solid #dde3ee; border-radius: 8px; background: #fff; font-family: inherit; font-size: 13px; font-weight: 700; color: #2b6df3; cursor: pointer; }
.adm-gunav { margin: 18px 0 14px; padding: 16px 18px 18px; border-radius: 10px; background: #f5f7fa; }
.adm-gunav-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.adm-gunav-head strong { font-size: 18px; font-weight: 800; color: #2b6df3; }
/* 상자 수(여섯 · 셋)만큼 줄 폭을 꽉 채워 고르게 나눈다 — 일곱 몫으로 두니 오른쪽이 비었다 */
.adm-gunav-row { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 12px; }
.adm-gunav-box { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 16px 4px; border-radius: 8px; background: #fff; }
.adm-gunav-box small { font-size: 14px; color: #6b7280; white-space: nowrap; }
.adm-gunav-box b.t-up { color: #c22e2e; }
.adm-gunav-box b.t-down { color: #1d4ed8; }
.adm-gunav-box b.t-flat, .adm-gunav-box b.t-new { color: #4b5563; }
.adm-gunav-box b { font-size: 18px; font-weight: 800; color: #2b6df3; white-space: nowrap; text-align: center; }
.adm-sum { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin: 18px 2px 12px; font-size: 12.5px; color: #6b7280; font-weight: 600; }
.adm-sum strong { font-size: 14.5px; font-weight: 800; color: #111827; }
.adm-sum .code { font-size: 11px; font-weight: 700; color: #6b7280; background: #eef1f6; border-radius: 999px; padding: 2px 8px; }

/* 요약 셋 */
.adm-kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px; }
/* 웹 — 총 거래건수를 맨 왼쪽으로 (실거래가 평균 · 평당가 평균 순) */
.adm-kpis.is-web .adm-kpi.blue { order: -1; }
.adm-kpi { background: #fff; border: 1px solid #e8ecf3; border-radius: 12px; padding: 14px 16px; display: flex; flex-direction: column; gap: 5px; }
.adm-kpi small { font-size: 11.5px; font-weight: 700; color: #6b7280; display: flex; align-items: baseline; gap: 5px; }
.adm-kpi small em { font-style: normal; font-size: 10px; color: #aeb8ca; }
.adm-kpi strong { font-size: 21px; font-weight: 800; letter-spacing: -0.5px; font-variant-numeric: tabular-nums; }
.adm-kpi.blue strong { color: #2b6df3; }

/* 분포 */
.adm-dists { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: 16px; }
@media (min-width: 1360px) { .adm-dists { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
.adm-dist { background: #fff; border: 1px solid #e8ecf3; border-radius: 12px; padding: 12px 14px 14px; }
.adm-dist-head { font-size: 12.5px; font-weight: 800; color: #1f3a72; margin-bottom: 9px; display: flex; align-items: baseline; gap: 5px; }
.adm-dist-head em { font-style: normal; font-size: 10.5px; font-weight: 600; color: #9ca3af; }
.adm-dist-head small { margin-left: auto; font-size: 10px; font-weight: 600; color: #c3c9d4; }
.adm-dist-cells { display: flex; gap: 5px; }
.adm-dist-cell { flex: 1 1 0; min-width: 0; border: 1px solid #eef1f6; border-radius: 8px; padding: 7px 4px; text-align: center; display: flex; flex-direction: column; gap: 2px; }
.adm-dist-cell small { font-size: 10px; font-weight: 700; color: #9ca3af; white-space: nowrap; }
.adm-dist-cell strong { font-size: 14px; font-weight: 800; font-variant-numeric: tabular-nums; }
.adm-dist-cell strong em { font-style: normal; font-size: 9.5px; font-weight: 600; color: #c3c9d4; margin-left: 1px; }
.adm-dist-cell span { font-size: 10px; font-weight: 600; color: #aeb8ca; }
/* 가장 많은 칸만 짚어 준다 — 어디에 몰려 있는지가 한눈에 보여야 한다 */
.adm-dist-cell.top { background: #eef4ff; border-color: #c7d7f8; }
/* 웹 — 분포 막대그래프 (한 묶음 한 색, 가장 많은 칸만 진하게) */
.adm-dists.is-web { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.adm-dists.is-web .adm-dist { padding: 16px 20px 14px; }
.adm-dists.is-web .adm-dist-head { font-size: var(--title-fs, 16px); margin-bottom: 12px; }
/* 전용면적별 분포 — 평 · ㎡ 토글(제목 옆 작은 알약, 고른 쪽만 채운다) */
.adm-unit-tg { align-self: center; display: inline-flex; gap: 2px; margin-left: 6px; padding: 2px; border: 1px solid #dde3ee; border-radius: 999px; background: #f3f5f9; cursor: pointer; }
.adm-unit-tg span { min-width: 26px; height: 20px; padding: 0 6px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: #6b7280; }
.adm-unit-tg span.on { background: #1f3a72; color: #fff; }
.adm-dists.is-web .adm-dist-head :is(em, small) { font-size: 14px; }
.adm-bars { display: flex; align-items: stretch; gap: 8px; height: 190px; padding: 4px 2px 0; }
.adm-bar-col { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 4px; cursor: default; }
.adm-bar-col b { font-size: 14px; font-weight: 800; color: #374151; font-variant-numeric: tabular-nums; }
.adm-bar-track { flex: 1 1 auto; width: 100%; max-width: 44px; display: flex; align-items: flex-end; border-bottom: 1px solid #d1d5db; }
.adm-bar-track i { display: block; width: 100%; min-height: 2px; background: #a9c3f7; border-radius: 4px 4px 0 0; transition: background .15s; }
.adm-bar-col.top .adm-bar-track i, .adm-bar-col:hover .adm-bar-track i { background: #2b6df3; }
.adm-bar-col.top b { color: #2b6df3; }
.adm-bar-col small { font-size: 14px; font-weight: 600; color: #4b5563; white-space: nowrap; }
.adm-bar-col small.two { white-space: normal; text-align: center; line-height: 1.3; font-size: 13px; word-break: keep-all; } /* '33~50㎡ / 10~15평' 은 두 줄로 */
.adm-bar-col em { font-style: normal; font-size: 14px; color: #9ca3af; }
/* 유형분포 바로 옆 아이콘 — 지금 모양(막대 · 도넛) */
.adm-deals { display: flex; flex-direction: column; gap: 12px; }
.adm-trend { background: #fff; border: 1px solid #e8ecf3; border-radius: 12px; padding: 16px 20px 10px; }
.adm-trend-title { margin: 0 0 8px; font-size: var(--title-fs, 16px); font-weight: 800; color: #1f3a72; }
.adm-trend-title em { font-style: normal; font-size: 14px; font-weight: 600; color: #9ca3af; }
.adm-trend-svg { width: 100%; height: auto; display: block; }
.adm-trend-svg .grid { stroke: #eef1f6; stroke-width: 1; }
.adm-trend-svg .ax { font-size: 13px; fill: #6b7280; }
.adm-trend-svg .area { fill: rgba(43, 109, 243, 0.08); }
.adm-trend-svg .line { fill: none; stroke: #2b6df3; stroke-width: 2; stroke-linejoin: round; }
.adm-trend-svg .dot { fill: #fff; stroke: #2b6df3; stroke-width: 2; }
.adm-trend-svg .hit { fill: transparent; cursor: default; }
.adm-trend-svg .hover-line { stroke: #c7d7f8; stroke-width: 1; opacity: 0; }
.adm-trend-svg .pt:hover .hover-line { opacity: 1; }
.adm-trend-svg .pt:hover .dot { fill: #2b6df3; }
.adm-pick-hint { padding: 48px 0; text-align: center; font-size: 15px; color: #6b7280; }
.adm-trend-empty { margin: 8px 0; font-size: 14px; color: #6b7280; }
.adm-deals-head { display: flex; align-items: center; gap: 10px; margin: 4px 2px 0; }
.adm-deals-head strong { font-size: var(--title-fs, 16px); font-weight: 800; color: #111827; }
.adm-deals-head > span:not(.adm-search) { font-size: 14px; color: #6b7280; }
.adm-deals-table td.l { text-align: left; }
/* 거래상세 — 조건검색 한 줄 (상자 없이, 칸 이름은 칸 안 왼쪽 회색) */
.adm-inline-cond { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.adm-inbox {
  display: inline-flex; align-items: center; gap: 6px; height: 40px; padding: 0 10px;
  border: 1px solid #e3e8f0; border-radius: 8px; background: #fff; color: #9ca3af;
}
.adm-inbox:focus-within { border-color: #2b6df3; }
.adm-inbox em { font-style: normal; font-size: 14px; font-weight: 600; color: #9ca3af; white-space: nowrap; }
.adm-inbox i { font-style: normal; color: #c3c9d4; }
.adm-inbox input { border: 0; outline: none; background: transparent; font: inherit; font-size: 15px; color: #111827; min-width: 0; padding: 0; }
.adm-inbox input[type='date'] { width: 130px; }
.adm-inbox input.num { width: 56px; text-align: center; }
.adm-inbox.grow { flex: 1 1 200px; }
/* 거래상세 · 유사매물 — 날짜 · 면적 · 연식 칸을 뺀 뒤 검색칸이 줄 끝까지 늘어났다 — 예전 크기(360)로 오른쪽에 */
.adm-deals .adm-inline-cond { justify-content: flex-end; }
.adm-deals .adm-inline-cond .adm-inbox.grow { flex: 0 0 360px; }
.adm-inbox.grow input { flex: 1 1 auto; }
.adm-inline-cond .adm-ghost { height: 40px; }
.adm-pager { display: flex; align-items: center; justify-content: center; gap: 6px; margin: 6px 0 4px; }
.adm-pager button { min-width: 36px; height: 36px; padding: 0 10px; border: 1px solid #e3e8f0; border-radius: 8px; background: #fff; font-size: 14px; font-weight: 700; color: #4b5563; cursor: pointer; }
.adm-pager button.on { background: #2b6df3; border-color: #2b6df3; color: #fff; }
.adm-pager button:disabled { opacity: .4; cursor: default; }
.adm-pager-info { margin-left: 8px; font-size: 14px; color: #6b7280; }
/* 거래금액 칸 — 직거래 표시는 칸 왼쪽, 금액은 오른쪽 끝(금액 자리가 줄마다 같다) */
.adm-price-cell { display: flex; align-items: center; gap: 8px; }
.adm-price-cell .amt { margin-left: auto; }
.adm-direct-tag { font-size: 12px; font-weight: 700; color: #0f9d7a; }
.adm-detail { display: flex; flex-direction: column; gap: 10px; }
.adm-detail-kinds { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; max-width: 640px; } /* 네 단추 같은 폭 — 유형분포 단추(.dsc-kinds)와 같은 크기 */
.adm-detail-kinds button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 40px; padding: 0 14px; border: 1px solid #e3e8f0; border-radius: 8px; background: #fff; font-size: 15px; font-weight: 700; color: #4b5563; cursor: pointer; }
.adm-detail-kinds button.on { border-color: #2b6df3; color: #2b6df3; background: #eef4ff; }
.adm-detail-cap { display: flex; align-items: center; margin: 4px 2px 0; padding-left: 20px; font-size: 14px; color: #6b7280; }
/* 웹 — 다른 탭 제목(거래 타임라인 · 동 사분면 · 유형 분포)과 같은 꼴: 16 굵게 + 괄호 설명 13 */
.adm-detail-cap.is-title strong { font-size: var(--title-fs, 16px); font-weight: 800; color: #111827; }
.adm-detail-cap.is-title strong em { font-style: normal; font-size: 13px; font-weight: 500; color: #6b7280; }
.adm-heat td.r { font-variant-numeric: tabular-nums; }
/* 가격대 · 면적 · 연식 · 층수를 오가도 동 · 합계 칸은 제자리 — 첫 칸 · 끝 칸 폭을 못 박고 가운데 구간 칸이 나머지를 고르게 나눈다 */
.adm-heat th:first-child, .adm-heat td:first-child, .adm-floorsum th:first-child, .adm-floorsum td:first-child { width: 120px; }
.adm-heat th:last-child, .adm-heat td:last-child, .adm-floorsum th:last-child, .adm-floorsum td:last-child { width: 110px; }
.adm-floorsum td { font-variant-numeric: tabular-nums; }
.adm-floorsum td.pct { font-weight: 800; }
.adm-floorsum td.pct.up { color: #2b6df3; }
.adm-floorsum td.pct.down { color: #d64545; }
.adm-heat-h { white-space: normal; word-break: keep-all; line-height: 1.3; }
.adm-view-kind { display: inline-flex; vertical-align: -2px; margin-left: 3px; color: #9ca3af; }
.adm-view-tabs button.on .adm-view-kind { color: #2b6df3; }
/* 도넛 분포도 — 왼쪽 도넛, 오른쪽 범례(구간 · 건수 · %) */
.adm-donut-wrap { display: flex; align-items: center; gap: 24px; height: 190px; padding: 4px 8px 0; }
.adm-donut { width: 170px; height: 170px; flex: 0 0 auto; }
.adm-donut-seg { transition: opacity .15s; }
.adm-donut:hover .adm-donut-seg { opacity: .55; }
.adm-donut .adm-donut-seg:hover { opacity: 1; }
.adm-donut-total { font-size: 16px; font-weight: 800; fill: #111827; } /* 가운데 한 줄 '1,232건' */
.adm-donut-unit { font-size: 13px; font-weight: 600; fill: #6b7280; }
.adm-donut-legend { list-style: none; margin: 0; padding: 0; flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.adm-donut-legend li { display: grid; grid-template-columns: 12px minmax(0, 1fr) auto 44px; align-items: center; gap: 8px; font-size: 14px; }
.adm-donut-legend i { width: 12px; height: 12px; border-radius: 3px; }
.adm-donut-legend span { color: #374151; white-space: nowrap; }
.adm-donut-legend b { font-weight: 800; color: #111827; font-variant-numeric: tabular-nums; text-align: right; }
.adm-donut-legend em { font-style: normal; color: #9ca3af; text-align: right; }
.adm-dist-cell.top strong { color: #2b6df3; }

/* 검색조건 */
.adm-cond { background: #fff; border: 1px solid #e8ecf3; border-radius: 14px; margin-bottom: 16px; overflow: hidden; }
.adm-cond-head { background: #f7f9fc; border-bottom: 1px solid #eef1f6; padding: 9px 18px; font-size: 12.5px; font-weight: 800; color: #1f3a72; }
.adm-cond-body { display: flex; align-items: flex-end; gap: 14px; flex-wrap: wrap; padding: 16px 18px; }
.adm-cond-btns { margin-left: auto; display: flex; gap: 8px; }
.adm-saved { margin: 0; padding: 0 18px 12px; font-size: 12px; color: #0f9d7a; font-weight: 700; }

/* 리스트 */
.adm-list-head { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; margin: 0 2px 10px; }
.adm-list-head strong { font-size: 14.5px; font-weight: 800; }
/* 웹 — 결과 보기 탭(밑줄은 ::after 막대) */
.adm-tabs-top { margin-top: 18px; margin-bottom: 0; display: flex; align-items: center; gap: 12px; } /* 아래 여백은 0 — 요약 상자(지역분석 · 수요공급)가 같은 18px 로 떨어져 탭을 바꿔도 틀이 제자리 */
.adm-crumb-slot { margin-left: auto; }
.adm-view-tabs { display: flex; gap: 40px; padding-left: 28px; } /* 글자 두 개쯤 안으로, 탭 사이는 넉넉히 */
.adm-view-tabs button { position: relative; border: 0; background: none; padding: 6px 0 8px; font-size: 16px; font-weight: 700; color: #6b7280; cursor: pointer; border-radius: 0; }
.adm-view-tabs button.on { color: #2b6df3; font-weight: 800; }
/* 밑줄은 늘 깔아 두고 고른 탭만 펼친다 — 하위 탭과 같은 '쭉 펴지는' 움직임 (밑줄은 탭 줄 아래 선 바로 위에 2px) */
.adm-view-tabs button::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: #2b6df3; transform: scaleX(0); transition: transform .2s ease; }
.adm-view-tabs button.on::after { transform: scaleX(1); }
.adm-view-tabs button { display: inline-flex; align-items: center; }
.adm-list-head .tag { font-size: 11.5px; font-weight: 700; color: #6b7280; background: #eef1f6; border-radius: 999px; padding: 4px 10px; }
.adm-list-head .tag.ok { background: #e8f7f1; color: #0f9d7a; }

.adm-table-wrap { background: #fff; border: 1px solid #e8ecf3; border-radius: 14px; overflow: hidden; }
.adm-table { width: 100%; border-collapse: collapse; }
.adm-table th, .adm-table td { border-bottom: 1px solid #eef1f6; border-right: 1px solid #eef1f6; padding: 9px 12px; font-size: 12.5px; text-align: center; white-space: nowrap; }
.adm-table th:last-child, .adm-table td:last-child { border-right: none; }
.adm-table thead th { background: #f7f9fc; color: #374151; font-weight: 700; }
.adm-table tbody tr:last-child td { border-bottom: none; }
.adm-table tbody tr:hover td { background: #fafbfe; }
/* 직거래·해제는 지표에서 뺀 줄이라 흐리게 — 그래도 목록에는 남긴다 */
.adm-table tbody tr.off td { color: #aeb8ca; background: #fcfcfd; }
.adm-table td.n { font-variant-numeric: tabular-nums; }
.adm-table td.n.strong { font-weight: 800; }
.adm-table td.addr { text-align: left; color: #6b7280; }
/* 주소 끝의 복사 단추 — 줄에 손을 얹었을 때만 또렷해진다 */
.adm-table td.addr .t { vertical-align: middle; }
.adm-copy {
  vertical-align: middle; margin-left: 6px; padding: 0;
  width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid #d8dfea; border-radius: 6px; background: #fff;
  color: #5b6474; cursor: pointer; opacity: 0.92; transition: opacity 0.12s, color 0.12s;
}
.adm-table tbody tr:hover .adm-copy { opacity: 1; }
.adm-copy:hover { border-color: #b9cdf7; color: #2b6df3; }
.adm-copy.done { opacity: 1; border-color: #9ee0c6; color: #0f9d7a; }
/* 전용면적 아래의 연립·다세대 */
.adm-table td.area small { display: block; font-size: 10.5px; font-weight: 600; color: #6b7280; }
/* 줄끼리 끝자리를 맞춘다 — 값을 같은 폭 상자에 담아 오른쪽에 붙인다 */
.adm-table td .v { display: inline-block; text-align: right; }
.adm-table td.amt .v { min-width: 96px; }
.adm-table td.unit .v { min-width: 74px; }
.adm-table td.age .v { min-width: 34px; }
.kind { font-size: 10.5px; font-weight: 700; border-radius: 999px; padding: 2px 8px; }
.kind.ok { background: #e8f7f1; color: #0f9d7a; }
.kind.no { background: #f3f4f6; color: #9ca3af; }

.adm-foot { margin: 12px 2px 0; font-size: 11.5px; color: #9ca3af; }

@media (max-width: 900px) {
  .adm-top-in, .adm-body { padding-left: 16px; padding-right: 16px; }
  .adm-kpis { grid-template-columns: minmax(0, 1fr); }
  .adm-input, .adm-input.narrow, .adm-input.search { width: 100%; }
  .adm-f { flex: 1 1 100%; }
  .adm-load, .adm-cond-btns { margin-left: 0; }
}

/* 웹 · 동별 요약 표 — 칸 이름을 누르면 그 칸으로 줄 세우기 */
.adm-dongsum th, .adm-dongsum td { padding: 14px 16px; font-size: 14px; }
.adm-dongsum th { color: #2f6b45; font-weight: 800; background: #f3f8f4; }
.adm-dongsum .l { text-align: left; }
.adm-dongsum .c { text-align: center; }
/* 칸 너비를 고르게 — 칸 이름은 가운데, ㎡당 평균가(맨 오른쪽)는 끝에 붙지 않게 안쪽으로 띄운다 */
.adm-dongsum { table-layout: fixed; width: 100%; }
.adm-dongsum th { text-align: center; }
.adm-dongsum :is(th, td):last-child { padding-right: 32px; }
.adm-dongsum .r { text-align: right; }
.adm-dongsum td.strong { font-weight: 800; color: #111827; }
.adm-dongsum td.dim { font-size: 12px; color: #9ca3af; cursor: help; }   /* 직거래만 — 값이 없는 까닭 */
.adm-sort { border: 0; background: none; padding: 0; font: inherit; color: inherit; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
.adm-sort i { font-style: normal; font-size: 12px; color: #9ca3af; }
.adm-sort i.on { color: #2f6b45; }
.adm-dong-link { border: 0; background: none; padding: 0; font: inherit; font-weight: 700; color: #111827; cursor: pointer; }
.adm-dong-link:hover { color: #2b6df3; text-decoration: underline; }
/* 시세예측 › 시세분석 — 상자 위치는 수요분석 흰 카드(.dm-card, 탭 줄에서 12)와 같게 */
.son-price { margin-top: 12px; }
/* 주소 줄 — 주소 칸이 남는 폭을 다 쓰고, 종류 · 기간 · 조회는 제 폭만큼 12 간격으로 */
.son-price-bar { flex-wrap: nowrap !important; gap: 12px !important; }
.son-price-bar > .adm-f.grow { flex: 1 1 auto !important; min-width: 0; }
.son-price-bar > .adm-f.grow > .adm-input { width: 100% !important; max-width: none !important; box-sizing: border-box; }
.son-price-bar > .adm-f:not(.grow), .son-price-bar > .adm-load { flex: none !important; }
/* 시세예측 조회 줄(2026-11-29 시안 v7) — 물건으로 · 지역으로 단추, 왼쪽 묶음(주소 칸 또는 시 · 도 / 시 · 군 · 구 / 읍 · 면 · 동 세 칸)이 남는 폭을 같이 쓰고,
   종류 · 기간 · 조회는 두 길 · 세 탭 모두 오른쪽 끝 같은 자리 · 같은 크기 */
.son-uni > .son-mode { flex: none; }
.son-uni > .adm-f.son-sel { flex: 1 1 0 !important; min-width: 0 !important; width: auto !important; }
.son-uni > .adm-f.son-sel > .adm-input { width: 100% !important; min-width: 0 !important; max-width: none !important; box-sizing: border-box; }
.son-uni > .adm-f.son-kind { margin-left: auto; }
.son-uni > .adm-f.son-deal { flex: none; margin-left: auto; }
.son-uni > .adm-f.son-deal + .adm-f.son-kind { margin-left: 0; }
.son-uni > .adm-load { width: 120px; }
/* 시세예측 › 시세분석 — 아직 조회 전 안내 */
.son-msg { margin: 0; padding: 40px 16px; text-align: center; font-size: 14px; color: #6b7280; background: var(--surface, #fff); border: 1px solid var(--card-line, #e5e7eb); border-radius: 12px; }
</style>
