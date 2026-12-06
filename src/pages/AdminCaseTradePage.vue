<script setup lang="ts">
import { userMessage } from '../services/userMessage';
// 경매지번 공동주택가 및 실거래가 (관리자 도구).
//
// 주소 한 줄이면 끝난다 — 주소에 국토부 열쇠(법정동코드 앞 5자리)와
// 브이월드 열쇠(10자리+지번)가 같이 들어 있어, 공동주택가와 그 지번의
// 매매·전세·월세를 한 번에 모은다. 호수는 공동주택가에만 쓰이고
// 실거래 맞추기에서는 빠진다 (국토부 거래 자료에 동·호가 없다).
//
// 셈과 조회는 services/caseTradeAnalysis.ts 에 있다 — 이 화면은 보여 주기만 한다.
import UnitText from '../components/UnitText.vue';
import InfoTip from '../components/InfoTip.vue';
import { JEONSE_RATIO_TIP, PUB_RATIO_TIP, pubPriceTip } from '../services/tipRows';
import { computed, inject, nextTick, onMounted, ref, watch, type Ref } from 'vue';
import { useScreenSnapshot } from '../composables/useScreenSnapshot';
import SnapChip from '../components/SnapChip.vue';
import { useRouter } from 'vue-router';
import { REGION_GROUPS, districtsOf, type DistrictOption } from '../services/regionCodes';
import { analyzeAddress, floorOfHo, matchRange, pickCaseTrade, type CasePropertyType, type CaseTradeRow, type TradeRange } from '../services/caseTradeAnalysis';
import TradeRangeFilter from '../components/TradeRangeFilter.vue';
import { tradeWindowOf } from '../services/publicDataApi';
import { priceUnitText, shortPlaceName } from '../services/addressLookup';
import ColumnFilterPanel from '../components/ColumnFilterPanel.vue';
import FormattedNumberInput from '../components/FormattedNumberInput.vue';
import { openNaverSpot, openPlanetSpot } from '../services/naverListing';
import { useAuctionStore } from '../stores/auctionStore';
import { UPDATE_PREFIX, updateStamp } from '../services/updateStamp';
import type { MarketPickRow, MarketPicks } from '../types/auction';
import AppToast from '../components/AppToast.vue';
import AppConfirm from '../components/AppConfirm.vue';
import { skipsToday, type ConfirmBox } from '../services/confirmBox';
import { useAuthStore } from '../stores/authStore';
import { loadUserPrefs, saveUserPrefs } from '../services/userPrefsRepository';
import {
  addSnapshot, listSnapshots, removeSnapshot, updateSnapshot, type CaseSnapshot,
} from '../services/adminSnapshots';
import { useColumnFilters, type ColumnDef } from '../composables/useColumnFilters';
import type { ApartPrice } from '../services/vworldApi';
import type { ResolvedRegion } from '../services/regionResolver';

const KINDS: Array<{ key: CasePropertyType; label: string }> = [
  { key: 'villa', label: '연립다세대' },
  { key: 'apt', label: '아파트' },
  { key: 'officetel', label: '오피스텔' },
];
const YEARS = [1, 2, 3];   // 실거래는 3년치만 남긴다(2026-12-01 사용자 '전부 3년')
const PYEONG = 3.305785;

/** inDong — 지역분석 › 경매지번 탭 안에 붙어 쓴다(주소 줄은 지역분석 고르는 줄 자리로, 경로는 지역분석 탭 줄에) */
/** preset — 손품분석처럼 물건이 주소 · 종류를 주면 위 주소 줄 없이 바로 조회한다(저장본도 쓰지 않는다) */
const props = withDefaults(defineProps<{ inDong?: boolean; preset?: { address: string; kind: CasePropertyType; id?: string } | null }>(), { inDong: false, preset: null });
const inDong = computed(() => props.inDong);
const router = useRouter();
/** 웹에 떴는가 — 웹은 지역분석과 같은 틀(띠 위 고르는 줄 → 제목 · 단추 줄 + 오른쪽 경로)로 보인다 */
const webEmbed = inject<boolean>('webEmbed', false);
const auth = useAuthStore();

// ===== 주소 한 줄 =====
const address = ref('');
const kind = ref<CasePropertyType>('villa');
// 시세조사는 3년 — 실거래를 3년치만 남겨서(2026-12-01, 예전 웹 4년 · 앱 10년)
const years = ref(3);

const loading = ref(false);
const errorMsg = ref('');
const notice = ref('');

const region = ref<ResolvedRegion | null>(null);
const lot = ref('');
const ho = ref('');
const buildingDong = ref('');
const price = ref<ApartPrice | null>(null);
const rows = ref<CaseTradeRow[]>([]);
/** 같은 동 모든 거래 — 유사물건 표 · 조건분석 평균이 여기서 거른다 */
const dongRows = ref<CaseTradeRow[]>([]);
/** 웹 실거래가 조사 — 경매물건(그 건물) / 유사물건(같은 동 다른 건물). 손품조사 알약 두 개와 같다 */
const MODES = ['경매물건', '유사물건'] as const;
type CaseMode = typeof MODES[number];
const mode = ref<CaseMode>('경매물건');
/** 스냅샷에서 되살린 값 — 표를 다시 받기 전까지 이 값으로 선다 */
const restoredSale = ref<CaseTradeRow | null>(null);
const restoredJeonse = ref<CaseTradeRow | null>(null);
const restoredSpot = ref('');
const scanned = ref(0);
/** 공부상 전용면적 — 공시가격 자료의 그 호실 줄에서 온다 */
const baseArea = ref(0);
const missed = ref(0);
const priceUnit = computed(() => priceUnitText(price.value));

// 직접 고르기 — 카카오가 엉뚱한 구를 집었을 때만 편다
// (인천 서구 → 서해구·검단구처럼 갈린 지역이 있다)
const manualOpen = ref(false);
const ovSido = ref('');
const ovDistrictCode = ref('');
const ovDong = ref('');
const ovLot = ref('');
const ovDistricts = computed<DistrictOption[]>(() => districtsOf(ovSido.value));

/** 해석 결과 한 줄 — 어디를 보고 있는지 */
const spotChip = computed(() => {
  const r = region.value;
  if (!r && !ovDistrictCode.value) return '';
  const d = ovDistrictCode.value
    ? ovDistricts.value.find((x) => x.lawdCode === ovDistrictCode.value)?.label
    : r?.sigungu;
  // 카카오는 시도를 '인천'처럼 줄여 준다 — 우리 표의 이름으로 펴서 적는다
  const code = ovDistrictCode.value || r?.lawdCd5 || '';
  const full = REGION_GROUPS.find((g) => g.districts.some((x) => x.lawdCode === code))?.sido;
  // 끝 칸은 '프리스틴 106동 402호' 처럼 — 단지 이름은 공시가격 자료에서 온다
  const unit = [
    shortPlaceName(price.value?.name) || shortName.value,
    buildingDong.value ? `${buildingDong.value}동` : (price.value?.dong ? `${price.value.dong.replace(/동$/, '')}동` : ''),
    ho.value ? `${ho.value}호` : '',
  ].filter(Boolean).join(' ');
  return [ovSido.value || full || r?.sido, d, ovDong.value || r?.dong, ovLot.value || lot.value, unit]
    .filter(Boolean).join(' · ');
});

const callCount = computed(() => years.value * 12 * 2);
/** 화면 머리의 칩 — 되살린 스냅샷이면 저장해 둔 글을 그대로 쓴다 */
const chipText = computed(() => restoredSpot.value || spotChip.value);

/** 마지막으로 받은 주소 — 같은 주소로 칸만 벗어날 때는 다시 받지 않는다 */
const lastRunAddress = ref('');
const pickKind = (k: CasePropertyType) => {
  if (kind.value === k) return;
  kind.value = k;
  // 웹도 조회 단추로 받는다(2026-11-02) — 물건분석(preset)은 물건이 바뀔 때 저절로 받는다
};
const run = async () => {
  const text = address.value.trim();
  if (!text || loading.value) return;
  lastRunAddress.value = text;
  loading.value = true;
  errorMsg.value = '';
  notice.value = '';
  try {
    const res = await analyzeAddress(
      { address: text, propertyType: kind.value, years: years.value },
      {
        lawdCd5: ovDistrictCode.value || undefined,
        umdNm: ovDong.value || undefined,
        lot: ovLot.value || undefined,
      },
    );
    restoredSpot.value = '';
    snapLabel.value = '';
    snapId.value = '';
    region.value = res.region;
    lot.value = res.parts.lot;
    ho.value = res.parts.ho;
    buildingDong.value = res.parts.buildingDong;
    price.value = res.price;
    rows.value = res.rows;
    dongRows.value = res.dongRows;
    scanned.value = res.scanned;
    missed.value = res.missedMonths;
    baseArea.value = res.baseAreaM2;
    // 평형으로 저절로 좁히지 않는다 — 받은 그대로 다 펴 두고 사람이 고른다.
    // 기준 전용면적은 칩에만 적어 둔다
    areaFilter.value = '';
    areaNote.value = '';
    // 표는 전체로 펴 두되 아무것도 집어 두지 않는다 — 고르는 건 사람 몫
    tab.value = 'all';
    modeView.value = { 경매물건: freshView(), 유사물건: freshView() };
    await nextTick();
    const sv = webEmbed ? readView() : null;
    pickNone();
    // 그 건물 거래가 하나도 없으면 유사물건부터 펴 둔다
    mode.value = sv?.mode && MODES.includes(sv.mode) ? sv.mode : (pickCaseTrade(res.rows, ['매매', '직거래', '전세'], 0) ? MODES[0] : MODES[1]);
    if (sv) {
      modeView.value[MODES[0]].tab = savedTab(sv, MODES[0]);
      modeView.value[MODES[1]].tab = savedTab(sv, MODES[1]);
      tab.value = modeView.value[mode.value].tab;
    }
    tool.value = sv?.tool && ['case', 'sim', 'cond', 'ask'].includes(sv.tool) ? sv.tool : (mode.value === MODES[1] ? 'sim' : 'case');
    resetSim();
    if (res.rows.length === 0) notice.value = '그 지번의 실거래가 없습니다 — 기간을 늘리거나 직접 고르기로 지번을 고쳐 보세요.';
    else if (res.missedMonths > 0) notice.value = `${res.missedMonths}개월치를 받지 못했습니다 — 다시 누르면 채워집니다.`;
    if (!res.price) {
      notice.value = notice.value || '공동주택가 자료가 없습니다 — 공동주택이 아니거나 아직 고시 전입니다.';
    }
    if (!props.preset) void loadLocalAsk();
    if (props.preset) {
      restorePresetPicks(); restorePicksFromAuction(); presetRunAt.value = Date.now();
      // 조회가 끝나면 한 번 적는다 — 고르지 않고 열어만 봐도 ③ 평균 · 보증보험이 물건에 남아 손품결론이 읽는다
      void nextTick(() => nextTick(() => savePicksToAuction()));
    }
  } catch (err) {
    errorMsg.value = userMessage(err);
  } finally {
    loading.value = false;
  }
};

// ===== 거르기 =====
const areaFilter = ref('');
const areaNote = ref('');
const yearFilter = ref('');
const tab = ref<'all' | '매매' | '전세' | '월세'>('매매');
const resetFilters = () => {
  if (webEmbed) {
    // 웹 — 지금 보는 쪽만 처음으로(경매물건은 자동 판단으로, 유사물건은 조건 기본값으로)
    tab.value = 'all';
    areaFilter.value = ''; yearFilter.value = '';
    if (mode.value === MODES[1]) resetSim(); else clearPicks();
    colFilter.clearAll();
    return;
  }
  areaFilter.value = ''; yearFilter.value = ''; tab.value = '매매';
  clearPicks();
  colFilter.clearAll();
};

/** 고른 알약(경매물건 · 유사물건)과 알약마다 고른 표 탭(전체 · 매매 · 전세 · 월세)은 물건 · 화면과 상관없이 늘 그대로 —
 *  다른 탭 · 다른 물건 · 새 창으로 들어와도 마지막에 고른 대로 연다(브라우저에 남긴다) */
const VIEW_KEY = 'caseTrade.view';
type SavedView = { mode: CaseMode; tabs: Partial<Record<CaseMode, string>>; tool?: Tool };
const readView = (): SavedView | null => { try { return JSON.parse(localStorage.getItem(VIEW_KEY) || 'null'); } catch { return null; } };
const writeView = () => {
  if (!webEmbed || loading.value) return;
  const tabs = { ...(readView()?.tabs ?? {}), [mode.value]: tab.value };
  try { localStorage.setItem(VIEW_KEY, JSON.stringify({ mode: mode.value, tabs, tool: tool.value })); } catch { /* 기억만 못 한다 */ }
};
const TABS = ['all', '매매', '전세', '월세'] as const;
const savedTab = (v: SavedView | null, m: CaseMode): typeof tab.value => {
  const t = v?.tabs?.[m];
  return (TABS as readonly string[]).includes(t ?? '') ? (t as typeof tab.value) : 'all';
};
/** 경매물건 · 유사물건 알약 — 알약마다 표 탭(전체 · 매매 · 전세 · 월세) · 면적 · 거래년도를 따로 기억한다.
 *  유사물건에서 전세를 펴 두고 경매물건에 다녀와도 전세 그대로 (예전엔 알약을 누를 때마다 전체로 돌아갔다) */
type ModeView = { tab: typeof tab.value; areaFilter: string; yearFilter: string };
const freshView = (): ModeView => ({ tab: 'all', areaFilter: '', yearFilter: '' });
const modeView = ref<Record<CaseMode, ModeView>>({ 경매물건: freshView(), 유사물건: freshView() });
const switchMode = (m: CaseMode) => {
  if (m === mode.value) return;
  modeView.value[mode.value] = { tab: tab.value, areaFilter: areaFilter.value, yearFilter: yearFilter.value };
  const v = modeView.value[m];
  mode.value = m; tab.value = v.tab; areaFilter.value = v.areaFilter; yearFilter.value = v.yearFilter;
  colFilter.clearAll();
};

/** 웹 도구 탭 — ① 경매지번 · ② 유사물건 · ③ 조건분석. 거르기 · 리스트 틀은 하나, 값은 탭마다 따로(①② 는 알약 기억 modeView, ③ 은 condF).
 *  고른 결과는 탭 밖 '시세종합' 표에 모여 탭을 바꿔도 다 보인다 */
type Tool = 'case' | 'sim' | 'cond' | 'ask';
const TOOLS: { key: Tool; label: string; desc: string }[] = [
  { key: 'case', label: '① 경매지번', desc: '경매물건과 같은 건물의 실거래가에서 매매 · 전세를 고릅니다 — 같은 건물 · 같은 평형 거래를 먼저 참고합니다' },
  { key: 'sim', label: '② 유사물건', desc: '경매지번에 거래가 없을 때 대신 유사물건을 찾습니다 — 면적 · 연식 · 기간 등 경매물건과 비슷한 조건을 고려해 매매 · 전세를 고릅니다' },
  { key: 'cond', label: '③ 조건분석', desc: '동 전체에서 경매물건과 비슷한 조건의 매매 · 전세 평균가입니다 — 기간 · 면적 · 건축년도 등으로 유사 조건을 정합니다' },
  { key: 'ask', label: '④ 호가분석', desc: '네이버 부동산 등에서 본 매물 호가를 직접 적습니다 — 실거래가 아니라 부르는 값이라 평균 · 전세가율에는 넣지 않습니다' },
];
const tool = ref<Tool>('case');
/** ④ 호가분석은 손품분석에만 — 값이 물건의 손품조사(매물호가)에 있다 */
/** ④ 호가분석 — 선정물건은 물건의 손품조사 칸(옮겨 그림), 시장분석(물건 없음)은 이 화면 안 칸(주소마다 이 브라우저에 남김) */
const toolList = computed(() => TOOLS);
const sonAskReady = inject<Ref<boolean> | null>('sonAskReady', null);
const askSlotRef = (el: unknown) => { if (sonAskReady) sonAskReady.value = !!el; };
const toolDesc = computed(() => TOOLS.find((t) => t.key === tool.value)?.desc ?? '');
const pickTool = (t: Tool) => {
  tool.value = t;
  if (t === 'case') switchMode(MODES[0]);
  else if (t === 'sim') switchMode(MODES[1]);
};

// ===== ① 유사물건 — 고른 줄. 거르기는 경매물건과 같은 면적 · 거래년도(가격정보 경매지번 표와 같은 소팅) =====
const simSale = ref('');
const simJeonse = ref('');
const ymdText = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** 기본 거르기 — 기간선택 12개월(조회일부터, tradeWindowOf) · 면적 · 건축년도 전체 */
const defaultRange = (): TradeRange => {
  const w = tradeWindowOf(Date.now(), 12);
  return { months: 12, from: ymdText(w.start), to: ymdText(w.end), areaMin: '', areaMax: '', buildMin: '', buildMax: '' };
};
/** 유사물건 거르기 — 실거래가 조건분석과 같은 칸(TradeRangeFilter), 값은 따로 */
const simF = ref<TradeRange>(defaultRange());
const resetSim = () => {
  areaFilter.value = ''; yearFilter.value = '';
  simF.value = defaultRange();
  simSale.value = ''; simJeonse.value = '';
};
const COLS: Array<ColumnDef<CaseTradeRow>> = [
  { key: 'kind', label: '구분', text: (r) => r.kind },
  { key: 'date', label: '계약일', text: (r) => r.contractDate || '-', order: (r) => Number(r.contractDate.replace(/\D/g, '')) || 0 },
  { key: 'amount', label: '거래금액', text: (r) => r.amount, order: (r) => r.price },
  { key: 'area', label: '전용(㎡/평)', text: (r) => areaText(r.areaM2), order: (r) => r.areaM2 },
  { key: 'build', label: '건축년도', text: (r) => (r.buildYear ? String(r.buildYear) : '-'), order: (r) => r.buildYear ?? 0 },
  { key: 'floor', label: '층', text: (r) => r.floor || '-', order: (r) => Number(String(r.floor).replace(/[^\d-]/g, '')) || 0 },
  { key: 'place', label: '주소', text: (r) => [r.umdNm, r.jibun, r.name].filter(Boolean).join(' ') },
];

// ===== ② 실거래가 조건분석 — 유사물건과 같은 거르기 칸, 값은 따로 =====
const condF = ref<TradeRange>(defaultRange());
const resetCond = () => { condF.value = defaultRange(); condColFilter.clearAll(); };
/** 조건에 맞는 같은 동 매매(정상거래 · 직거래, 계약해제는 받을 때 이미 뺐다) */
const condRangeSales = computed(() => dongRows.value.filter((r) => (
  (r.kind === '매매' || r.kind === '직거래') && r.price > 0 && matchRange(r, condF.value)
)));
/** 표 머리글(구분 ~ 층) ▽ 고르기까지 건 줄 — 평균 · 네 칸이 이걸 따른다(손품조사 조건분석과 같다) */
const condColFilter = useColumnFilters<CaseTradeRow>(condRangeSales, COLS.filter((c) => c.key !== 'place'));
const condSales = computed(() => condColFilter.rows.value);
/** 실거래 리스트 검색 — 표 줄만 좁힌다(평균 · 칸은 거르기 결과 그대로). 앱 가격정보 '검색리스트 안에서 찾기'와 같은 항목.
 *  ① 경매물건 · 유사물건 리스트, ② 조건분석 리스트가 같은 규칙을 쓴다 */
const squashQ = (v: string) => v.replace(/[\s,]/g, '');
const findRows = (list: CaseTradeRow[], query: string) => {
  const q = squashQ(query.trim());
  if (!q) return list;
  return list.filter((r) => squashQ([r.contractDate, r.amount, String(r.price), areaText(r.areaM2), buildText(r.buildYear), r.floor ? `${r.floor}층` : '', r.umdNm, r.jibun, r.name].join(' ')).includes(q));
};
const condQuery = ref('');
/** ③ 리스트에 보일 쪽 — 매매(머리글 ▽ 고르기 포함) 또는 전세(같은 거르기) */
const condKind = ref<'매매' | '전세'>('매매');
const condFound = computed(() => findRows(condSales.value, condQuery.value));
const condShown = computed(() => (condKind.value === '전세' ? findRows(condJeonse.value, condQuery.value) : condFound.value));
const caseQuery = ref('');
const caseFound = computed(() => (webEmbed ? findRows(tableRows.value, caseQuery.value) : tableRows.value));
/** ③ 전세 평균 — 매매와 같은 거르기(condF)를 건 같은 동 전세. 두 평균으로 동네 전세가율 · 갭을 낸다.
 *  갱신 계약이 섞여 실제 시세보다 조금 낮게 나올 수 있다 */
const condJeonse = computed(() => dongRows.value.filter((r) => r.kind === '전세' && r.price > 0 && matchRange(r, condF.value)));
const condJeonseAvg = computed(() => (condJeonse.value.length ? condJeonse.value.reduce((t, r) => t + r.price, 0) / condJeonse.value.length : 0));
const avgPerPy = (list: CaseTradeRow[], avg: number) => {
  const xs = list.filter((r) => r.areaM2 > 0);
  return xs.length && avg > 0 ? avg / (xs.reduce((t, r) => t + r.areaM2, 0) / xs.length / PYEONG) : 0;
};
const condJeonsePerPyeong = computed(() => avgPerPy(condJeonse.value, condJeonseAvg.value));
/** ③ 평당가 — 평균 금액 ÷ 평균 전용평(걸러진 매매 전체) */
const condPerPyeong = computed(() => {
  const list = condSales.value.filter((r) => r.areaM2 > 0);
  if (!list.length || condAvg.value <= 0) return 0;
  const py = list.reduce((t, r) => t + r.areaM2, 0) / list.length / PYEONG;
  return condAvg.value / py;
});
const condAvg = computed(() => (condSales.value.length ? condSales.value.reduce((t, r) => t + r.price, 0) / condSales.value.length : 0));
/** 손품조사 조건분석과 같은 글 — 면적은 걸러진 매매의 실제 최소~최대, 사용승인은 건축년도 범위 + 몇 년차 */
/** 시작 · 끝 두 줄(손품조사 앱 칸과 같이) — 한 줄이면 칸을 넘친다 */
const condAreaPair = computed<[string, string] | null>(() => {
  const a = condSales.value.map((r) => r.areaM2).filter((v) => v > 0);
  if (!a.length) return null;
  const pair = (m2: number) => `${m2.toFixed(2)}㎡ / ${(m2 / PYEONG).toFixed(2)}평`;
  return [pair(Math.min(...a)), pair(Math.max(...a))];
});
const condPeriodText = computed(() => {
  const sd = (v: string) => (v ? v.slice(2, 7).replace(/-/g, '.') : '');
  const f = sd(condF.value.from); const t = sd(condF.value.to);
  return f || t ? `${f}~${t}` : '-';
});
/** 표 건축년도 — '2014 / 13년차'(사용승인 칸과 같은 셈: 올해 − 건축년도 + 1). 국토부 실거래에는 월이 없다 */
const buildText = (y?: number) => (y && y > 1800 ? `${y} / ${Math.max(1, new Date().getFullYear() - y + 1)}년차` : '-');
const condApprovalText = computed(() => {
  const ys = condSales.value.map((r) => r.buildYear ?? 0).filter((v) => v > 1800);
  if (!ys.length) return '-';
  const min = Math.min(...ys); const max = Math.max(...ys);
  const yy = (y: number) => String(y % 100).padStart(2, '0');
  const thisYear = new Date().getFullYear();
  const age = (y: number) => Math.max(1, thisYear - y + 1);
  return `${yy(min)}.01~${yy(max)}.12 / ${min === max ? `${age(min)}년차` : `${age(max)}~${age(min)}년차`}`;
});
const condAvgPerPy = computed(() => {
  const list = condSales.value.filter((r) => r.areaM2 > 0);
  return list.length ? list.reduce((t, r) => t + r.price / (r.areaM2 / PYEONG), 0) / list.length : 0;
});
/** 지금 보고 있는 평형이 공부상 면적과 같은가 — 칩에 적어 둔다 */
/** '49.74㎡ / 15.05평' — 표와 같은 표기로 */
const m2py = (m2: number) => (m2 > 0 ? `${m2.toFixed(2)}㎡ / ${(m2 / PYEONG).toFixed(2)}평` : '');
const areaChip = computed(() => {
  if (!(baseArea.value > 0)) return '';
  const base = m2py(baseArea.value);
  const same = areaFilter.value && Math.abs(Number(areaFilter.value) - baseArea.value) <= 0.1;
  return same
    ? `기준 전용 ${base} · 공시가격 자료`
    : `공부상 전용 ${base} — ${areaFilter.value ? m2py(Number(areaFilter.value)) : '전체 면적 상태'}`;
});

/** 웹 — 지금 리스트의 바탕(경매물건은 그 지번, 유사물건은 같은 동) */
const baseList = computed(() => (webEmbed && mode.value === MODES[1] ? dongRows.value : rows.value));
/** 유사물건은 면적 가짓수가 수백이라 '12평대'처럼 평 단위로 묶는다 */
const simBucket = (m2: number) => `py${Math.floor(m2 / PYEONG)}`;
const areaOptions = computed(() => {
  const set = new Set<string>();
  if (webEmbed && mode.value === MODES[1]) {
    dongRows.value.forEach((r) => { if (r.areaM2 > 0) set.add(simBucket(r.areaM2)); });
    return [...set].sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
  }
  rows.value.forEach((r) => { if (r.areaM2 > 0) set.add(String(r.areaM2)); });
  return [...set].sort((a, b) => Number(a) - Number(b));
});
const yearOptions = computed(() => {
  const set = new Set<string>();
  baseList.value.forEach((r) => { const y = r.contractDate.slice(0, 4); if (y) set.add(y); });
  return [...set].sort().reverse();
});
/** 면적·연도만 거른 줄 — 요약과 탭 건수가 이걸 본다 */
const byAreaYear = computed(() => baseList.value.filter((r) => {
  if (webEmbed && mode.value === MODES[1]) return matchRange(r, simF.value);
  if (areaFilter.value) {
    if (areaFilter.value.startsWith('py')) { if (simBucket(r.areaM2) !== areaFilter.value) return false; }
    else if (String(r.areaM2) !== areaFilter.value) return false;
  }
  if (yearFilter.value && r.contractDate.slice(0, 4) !== yearFilter.value) return false;
  return true;
}));
// 표의 칸마다 값 목록으로 한 번 더 추린다 (실거래가 조건 분석과 같은 방식).
// 위 지표는 걸러낸 결과를 따르지 않는다 — 지표의 기준은 줄을 눌러 고른다.

const shown = computed(() => byAreaYear.value.filter((r) => (
  tab.value === 'all' || r.kind === tab.value || (tab.value === '매매' && r.kind === '직거래')
)));
const colFilter = useColumnFilters<CaseTradeRow>(shown, COLS);
const tableRows = computed(() => colFilter.rows.value);

const counts = computed(() => {
  const list = byAreaYear.value;
  const by = (t: string) => list.filter((r) => r.kind === t || (t === '매매' && r.kind === '직거래')).length;
  return { all: list.length, 매매: by('매매'), 전세: by('전세'), 월세: by('월세') };
});
const countLabel = computed(() => (tab.value === 'all' ? '전체' : tab.value));

const won = (n: number) => (n > 0 ? Math.round(n).toLocaleString('ko-KR') : '-');

const matchedNames = computed(() => Array.from(new Set(rows.value.map((r) => r.name).filter(Boolean))));
/** 요약 줄에 쓸 짧은 이름 — 공시가격 자료의 단지명이 먼저,
 *  없으면 국토부 신고 이름을 쓴다. 표의 '단지' 칸은 원문 그대로 둔다 */
const shortName = computed(() => (
  shortPlaceName(price.value?.name) || shortPlaceName(matchedNames.value[0]) || ''
));

// 기준 거래 고르기 — 비워 두면 '가장 최근 정상 거래'.
// 줄을 누르면 그 거래가 기준이 되고, 위 지표가 그 값으로 다시 선다.
const rowKey = (r: CaseTradeRow) => `${r.kind}|${r.contractDate}|${r.price}|${r.areaM2}|${r.floor}`;
/** 웹 실거래 리스트 접기 — ① 경매물건 · 유사물건 표, ② 조건분석 표 (가격정보 검색리스트 접기와 같은 일) */
/** 시세분석 카드 접기 — 접으면 제목 줄만 남는다 */
const siseOpen = ref(true);
const listOpen1 = ref(true);
const listOpen2 = ref(true);
const pickedSale = ref('');
const pickedJeonse = ref('');
/** 아무것도 집지 않은 자리 — 지표는 사람이 고른 줄로만 선다 */
const pickNone = () => {
  pickedSale.value = ''; pickedJeonse.value = '';
  restoredSale.value = null; restoredJeonse.value = null;
};
const isSaleKind = (k: string) => k === '매매' || k === '직거래' || k === '계약해제';
const pickRow = (r: CaseTradeRow) => {
  const key = rowKey(r);
  if (webEmbed && mode.value === MODES[1]) {
    if (isSaleKind(r.kind) && r.kind !== '계약해제') simSale.value = simSale.value === key ? '' : key;
    else if (r.kind === '전세') simJeonse.value = simJeonse.value === key ? '' : key;
    return;
  }
  // 표에서 고르면 되살려 둔 값은 물러난다
  if (isSaleKind(r.kind)) {
    restoredSale.value = null;
    pickedSale.value = pickedSale.value === key ? '' : key;
  } else if (r.kind === '전세') {
    restoredJeonse.value = null;
    pickedJeonse.value = pickedJeonse.value === key ? '' : key;
  }
};
const clearPicks = () => { pickNone(); };

const isPicked = (r: CaseTradeRow) => rowKey(r) === pickedSale.value || rowKey(r) === pickedJeonse.value;

/** 기준 매매 — 표에서 고른 줄만. 고르기 전에는 비어 있다 */
/** 경매물건 자동 판단 — 그 건물에서 이 호실과 같은 평형, 없으면 가장 가까운 평형의 최근 거래.
 *  웹은 같은 평형 · 같은 층(호수에서 셈)을 맨 앞에 둔다. 앱은 아직 층을 보지 않는다 */
const caseFloor = computed(() => (webEmbed ? floorOfHo(ho.value) : 0));
const autoSale = computed(() => pickCaseTrade(rows.value, ['매매', '직거래'], baseArea.value, caseFloor.value));
const autoJeonse = computed(() => pickCaseTrade(rows.value, ['전세'], baseArea.value, caseFloor.value));
const recentSale = computed(() => {
  if (webEmbed && mode.value === MODES[1]) return dongRows.value.find((r) => rowKey(r) === simSale.value) ?? null;
  return rows.value.find((r) => rowKey(r) === pickedSale.value) ?? restoredSale.value ?? (webEmbed ? autoSale.value : null);
});
const recentPrice = computed(() => recentSale.value?.price ?? 0);
/** 전세도 매매와 같은 꼴로 — 보증금·평당 보증금·건수 */
const jeonsePriceReal = computed(() => recentJeonse.value?.price ?? 0);
/** 전세 실거래가가 공동주택가의 몇 %인가 — 보증보험 기준(126%)과 견준다 */
const jeonseVsPubText = computed(() => {
  const pub = pubValue.value;
  const j = jeonsePriceReal.value;
  return pub > 0 && j > 0 ? `공동주택가 × ${((j / pub) * 100).toFixed(0)}%` : '';
});
/** 고른 줄을 한 줄로 적는다 — 계약일 · 전용 · 층.
 *  공동주택가 칸의 '106동 402호 전용 49.74㎡' 와 견주라고 둔다 */
const rowFace = (r: CaseTradeRow | null) => {
  if (!r) return '';
  const area = r.areaM2 > 0 ? `${r.areaM2.toFixed(2)}㎡ / ${(r.areaM2 / PYEONG).toFixed(2)}평` : '';
  const floor = r.floor ? `${r.floor}층` : '';
  return [r.contractDate, area, floor].filter(Boolean).join(' · ');
};
/** 웹 시세종합 표 칸 — 거래일자/층 · 평당가 */
const tradeWhen = (r: CaseTradeRow | null) => (r ? [r.contractDate.replace(/\./g, '-'), r.floor ? `${r.floor}층` : ''].filter(Boolean).join(' / ') : '-');
const perPyeong = (r: CaseTradeRow | null) => (r && r.areaM2 > 0 && r.price > 0 ? r.price / (r.areaM2 / PYEONG) : 0);
/** 기준 전세 — 표에서 고른 줄만 */
const recentJeonse = computed(() => {
  if (webEmbed && mode.value === MODES[1]) return dongRows.value.find((r) => rowKey(r) === simJeonse.value) ?? null;
  return rows.value.find((r) => rowKey(r) === pickedJeonse.value) ?? restoredJeonse.value ?? (webEmbed ? autoJeonse.value : null);
});
/** ④ 보증보험 전세가와 견줄 매매가 — ① 경매지번 → ② 유사 → ③ 평균 순으로 있는 것 */
const hugBase = computed<{ price: number; label: string } | null>(() => {
  if (caseSaleRow.value) return { price: caseSaleRow.value.price, label: '① 경매지번 매매가' };
  if (simSaleRow.value) return { price: simSaleRow.value.price, label: '② 유사 매매가' };
  if (condAvg.value > 0) return { price: condAvg.value, label: '③ 평균 매매가' };
  return null;
});
const hugTip = computed(() => [
  ['공식', `경매물건 공동주택가 × ${jeonseRate.value}%`] as [string, string],
  ['의미', 'HUG 전세보증보험에 들 수 있는 전세 상한'] as [string, string],
  ['비교', '전세가율 / 갭은 ① → ② → ③ 순으로 있는 매매가와 견줍니다'] as [string, string],
]);
/** ④ 평당가 — 보증보험 전세가 ÷ 경매물건 전용평 */
const hugPerPyeong = computed(() => (jeonsePrice.value > 0 && baseArea.value > 0 ? jeonsePrice.value / (baseArea.value / PYEONG) : 0));
/** ④ 호가 — 물건의 손품조사 매물호가(경매빌라 mkt.c.* · 유사빌라 mkt.c.sim.*)에서 가장 낮은 호가 줄. 평균 · 전세가율에는 넣지 않는다 */
type AskPick = { price: number; areaM2: number; unit: number; addr: string; count: number };
const askAuction = computed(() => (props.preset?.id ? auctionStore.auctions.find((x) => x.id === props.preset?.id) : undefined));
const askOf = (sim: boolean): AskPick | null => {
  const mv = askAuction.value?.surveyForm?.mktValues ?? {};
  const key = (i: number, f: string) => `mkt.c.${sim ? 'sim.' : ''}${i === 0 ? f : `${f}${i}`}`;
  const digits = (v: unknown) => Number(String(v ?? '').replace(/[^\d]/g, '')) || 0;
  const n = Math.min(10, Math.max(1, Number(mv[sim ? 'mkt.c.sim.rowCount' : 'mkt.c.rowCount'] || (sim ? mv['mkt.c.rowCount'] : '')) || 1));
  let best: Omit<AskPick, 'count'> | null = null; let count = 0;
  for (let i = 0; i < n; i += 1) {
    const price = digits(mv[key(i, 'saleAsk')]);
    if (!price) continue;
    count += 1;
    const typedArea = Number(String(mv[key(i, 'area')] ?? '').replace(/[^\d.]/g, '')) || 0;
    const areaM2 = typedArea || (!sim ? (askAuction.value?.buildingAreaM2 ?? 0) : 0);
    const unit = digits(mv[key(i, 'unit')]) || (areaM2 > 0 ? Math.round(price / (areaM2 / PYEONG)) : 0);
    const addr = String(mv[key(i, 'addr')] ?? '').trim();
    if (!best || price < best.price) best = { price, areaM2, unit, addr };
  }
  return best ? { ...best, count } : null;
};
// ===== 시장분석 ④ 호가분석 — 물건이 없어 주소마다 계정(userPrefs.caseTradeAsk)에 적어 둔다(네이버 등에서 본 가장 낮은 호가 몇 줄) =====
// 예전에는 이 브라우저(localStorage)에만 적었다 — 계정에 없는 주소면 그 값을 읽어 한 번 옮겨 담는다
type AskLocalRow = { ask: string; area: string; addr: string; note: string };
type AskGroupKey = 'case' | 'sim';
/** 호가매물 두 묶음 — 고른 종류(빌라 · 아파트 · 오피스텔)를 따라 이름이 바뀐다(2026-11-12 사용자) */
const askKindWord = computed(() => (kind.value === 'apt' ? '아파트' : kind.value === 'officetel' ? '오피스텔' : '빌라'));
const ASK_GROUPS = computed<{ key: AskGroupKey; label: string }[]>(() => [{ key: 'case', label: `경매${askKindWord.value} 호가매물` }, { key: 'sim', label: `유사${askKindWord.value} 호가매물` }]);
const blankAsk = (): AskLocalRow => ({ ask: '', area: '', addr: '', note: '' });
const localAsk = ref<Record<AskGroupKey, AskLocalRow[]>>({ case: [blankAsk()], sim: [blankAsk()] });
const askLocalKey = () => `caseTrade.ask.${kind.value}.${lastRunAddress.value.replace(/\s+/g, '')}`;
/** 계정 문서의 맵 열쇠 — 점 · 빗금은 필드 경로로 읽히지 않게 바꾼다 */
const askCloudKey = () => `${kind.value}|${lastRunAddress.value.replace(/\s+/g, '')}`.replace(/[./]/g, '_');
let askCloud: Promise<Record<string, { case: unknown[]; sim: unknown[] }>> | null = null;
let askCloudUid = '';
const askCloudAll = () => {
  if (!askCloud || askCloudUid !== auth.uid) { askCloudUid = auth.uid; askCloud = (auth.uid ? loadUserPrefs(auth.uid) : Promise.resolve(null)).then((p) => ({ ...(p?.caseTradeAsk ?? {}) })); }
  return askCloud;
};
let askLoading = false;
let askTimer = 0;
const loadLocalAsk = async () => {
  const lk = askLocalKey(); const ck = askCloudKey();
  askLoading = true;
  const all = await askCloudAll();
  let v = all[ck] as Record<AskGroupKey, AskLocalRow[]> | undefined | null;
  const fromLocal = !v;
  if (fromLocal) { try { v = JSON.parse(localStorage.getItem(lk) || 'null'); } catch { v = null; } }
  if (askCloudKey() !== ck) { askLoading = false; return; }   // 기다리는 사이 다른 주소를 조회했다
  localAsk.value = v && Array.isArray(v.case) && Array.isArray(v.sim) ? v : { case: [blankAsk()], sim: [blankAsk()] };
  void nextTick(() => { askLoading = false; if (fromLocal && v) saveAsk(); });
};
const saveAsk = () => {
  if (props.preset || !lastRunAddress.value || !auth.uid) return;
  const lk = askLocalKey(); const ck = askCloudKey(); const uid = auth.uid;
  const v = JSON.parse(JSON.stringify(localAsk.value)) as { case: unknown[]; sim: unknown[] };
  window.clearTimeout(askTimer);
  askTimer = window.setTimeout(() => {
    void askCloudAll().then((all) => { all[ck] = v; });
    void saveUserPrefs(uid, { caseTradeAsk: { [ck]: v } }).then((ok) => { if (ok) { try { localStorage.removeItem(lk); } catch { /* 그만 */ } } });
  }, 800);
};
watch(localAsk, () => { if (!askLoading) saveAsk(); }, { deep: true });
const askDigits = (v: string) => Number(String(v ?? '').replace(/[^\d]/g, '')) || 0;
const askAreaOf = (g: AskGroupKey, r: AskLocalRow) => Number(String(r.area ?? '').replace(/[^\d.]/g, '')) || (g === 'case' ? baseArea.value : 0);
const askUnitOf = (g: AskGroupKey, r: AskLocalRow) => { const p = askDigits(r.ask); const a = askAreaOf(g, r); return p > 0 && a > 0 ? Math.round(p / (a / PYEONG)) : 0; };
const addAskRow = (g: AskGroupKey) => { if (localAsk.value[g].length < 10) localAsk.value[g].push(blankAsk()); };
const removeAskRow = (g: AskGroupKey) => { if (localAsk.value[g].length > 1) localAsk.value[g].pop(); };
const localAskPick = (g: AskGroupKey): AskPick | null => {
  const rs = localAsk.value[g].filter((r) => askDigits(r.ask) > 0);
  if (!rs.length) return null;
  const best = rs.reduce((a, b) => (askDigits(b.ask) < askDigits(a.ask) ? b : a));
  return { price: askDigits(best.ask), areaM2: askAreaOf(g, best), unit: askUnitOf(g, best), addr: best.addr.trim(), count: rs.length };
};
/** ④ 지도 단추 — 경매빌라는 검색한 주소, 유사빌라는 그 줄에 적은 주소(동을 앞에) */
const openAskLocal = (g: AskGroupKey, r: AskLocalRow, site: 'planet' | 'naver') => {
  const dongName = region.value?.dong ?? '';
  const typed = r.addr.trim();
  if (site === 'naver') {
    const full = g === 'case' ? lastRunAddress.value : typed ? `${region.value?.sido ?? ''} ${region.value?.sigungu ?? ''} ${dongName} ${typed}` : '';
    if (full.trim()) void openNaverSpot(full, kind.value);
    return;
  }
  const q = g === 'case' ? [dongName, lot.value].filter(Boolean).join(' ') : (typed && dongName && !typed.includes(dongName) ? `${dongName} ${typed}` : typed || dongName);
  void openPlanetSpot(q).then((ok) => (ok ? flash(`복사했습니다 — 부동산플래닛 검색칸에 붙여넣으세요(${q})`) : flash(`부동산플래닛 검색칸에 '${q}'를 넣으세요`, 'info')));
};
const askLines = computed(() => [
  { key: 'ac', label: '④ 경매빌라 호가', row: props.preset ? askOf(false) : localAskPick('case') },
  { key: 'as', label: '④ 유사빌라 호가', row: props.preset ? askOf(true) : localAskPick('sim') },
]);
/** 웹 '시세종합' 표 — ① 경매지번 매매 · 전세, ② 유사 매매 · 전세. 알약(도구 탭)과 상관없이 각자 고른 값.
 *  전세가율 / 갭은 같은 출처의 매매와 전세끼리만 계산한다(① 끼리 · ② 끼리) */
const caseSaleRow = computed(() => rows.value.find((r) => rowKey(r) === pickedSale.value) ?? restoredSale.value ?? autoSale.value);
const caseJeonseRow = computed(() => rows.value.find((r) => rowKey(r) === pickedJeonse.value) ?? restoredJeonse.value ?? autoJeonse.value);
/** 물건에 남겨 둔 유사 줄 — 다시 받은 국토부 자료에 그 줄이 없어도(달이 바뀌어 빠짐 등) 남긴 내용으로 보인다 */
const simSavedSale = ref<CaseTradeRow | null>(null);
const simSavedJeonse = ref<CaseTradeRow | null>(null);
const savedIf = (saved: CaseTradeRow | null, key: string) => (saved && key && rowKey(saved) === key ? saved : null);
const simSaleRow = computed(() => dongRows.value.find((r) => rowKey(r) === simSale.value) ?? savedIf(simSavedSale.value, simSale.value));
const simJeonseRow = computed(() => dongRows.value.find((r) => rowKey(r) === simJeonse.value) ?? savedIf(simSavedJeonse.value, simJeonse.value));
const pct = (a: number, b: number) => (a > 0 && b > 0 ? `${Math.round((a / b) * 100)}%` : '-');
const pairText = (sale: CaseTradeRow | null, jeonse: CaseTradeRow | null) => (sale && jeonse
  ? `${pct(jeonse.price, sale.price)} / ${(sale.price - jeonse.price).toLocaleString('ko-KR')}`
  : '-');
/** 시세종합 표 전용 칸 — 단위는 머리글(㎡/평)에만, 칸 안은 숫자만 */
const bare = (t: string) => t.replace(/[㎡평]/g, '');
const placeOf = (r: CaseTradeRow) => [r.umdNm, r.jibun, r.name].filter(Boolean).join(' ');
const resultLines = computed(() => [
  { key: 'cs', tool: 'case' as Tool, label: '① 경매지번 매매가', kind: 'sale', row: caseSaleRow.value, empty: '데이터 없음', note: '② 유사물건에서 고르세요', pair: pairText(caseSaleRow.value, caseJeonseRow.value) },
  { key: 'cj', tool: 'case' as Tool, label: '① 경매지번 전세가', kind: 'jeonse', row: caseJeonseRow.value, empty: '데이터 없음', note: '② 유사물건에서 고르세요', pair: null },
  { key: 'ss', tool: 'sim' as Tool, label: '② 유사 매매가', kind: 'sale', row: simSaleRow.value, empty: '고르기 전', note: '② 리스트에서 매매를 고르세요', pair: pairText(simSaleRow.value, simJeonseRow.value) },
  { key: 'sj', tool: 'sim' as Tool, label: '② 유사 전세가', kind: 'jeonse', row: simJeonseRow.value, empty: '고르기 전', note: '② 리스트에서 전세를 고르세요', pair: null },
]);
/** 표에서 파랑 · 초록으로 칠할 줄 — 위 칸에 지금 들어가 있는 거래(자동 판단 포함) */
const saleKeyNow = computed(() => (recentSale.value ? rowKey(recentSale.value) : ''));
const jeonseKeyNow = computed(() => (recentJeonse.value ? rowKey(recentJeonse.value) : ''));
const condTip = computed(() => [
  ['공식', '조건에 맞는 같은 동 매매가 합 ÷ 건수'] as [string, string],
  ['건수', `매매 ${condSales.value.length.toLocaleString('ko-KR')}건 (직거래 포함 · 계약해제 제외)`] as [string, string],
  ['평당', condAvgPerPy.value > 0 ? `평균 ${won(condAvgPerPy.value)}원` : '-'] as [string, string],
  ['조건', '이 상자 아래의 면적 · 건축년도 · 계약일'] as [string, string],
]);
const condJeonseTip = computed(() => [
  ['공식', '매매와 같은 조건의 같은 동 전세 보증금 합 ÷ 건수'] as [string, string],
  ['건수', `전세 ${condJeonse.value.length.toLocaleString('ko-KR')}건`] as [string, string],
  ['주의', '갱신 계약(시세보다 낮은 재계약)이 섞여 실제 시세보다 조금 낮게 나올 수 있습니다'] as [string, string],
]);
const pubTip = computed(() => pubPriceTip({ year: price.value?.year, unit: priceUnit.value }));
/** 고른 줄인지 저절로 잡힌 줄인지 — 요약 칸에 적어 둔다 */


// 손품+현장 가격정보의 셋째 표와 같은 셈이다.
//   전세가 = 공동주택가 × 비율(기본 126%)
//   전세가율 = 전세가 ÷ 매매 실거래가,  갭 = 매매 실거래가 − 전세가
//   공시대비율 = 매매 실거래가 ÷ 공동주택가
const JEONSE_RATE = 126;
// 공동주택가는 공시된 값 그대로 쓴다 — 고칠 자리가 아니다
const pubValue = computed(() => price.value?.price ?? 0);
const rateText = ref(String(JEONSE_RATE));
const jeonseRate = computed(() => {
  // 웹은 HUG 보증보험 기준 126% 고정 — 사람마다 바꿀 값이 아니다(정책이 바뀌면 JEONSE_RATE 한 곳만)
  if (webEmbed) return JEONSE_RATE;
  const r = Number(rateText.value.replace(/[^\d.]/g, ''));
  return Number.isFinite(r) && r > 0 ? r : JEONSE_RATE;
});
const jeonsePrice = computed(() => (pubValue.value > 0
  ? Math.round((pubValue.value * jeonseRate.value) / 100) : 0));
const saleReal = computed(() => recentPrice.value);
const jeonseRatioText = computed(() => (jeonsePrice.value > 0 && saleReal.value > 0
  ? `${((jeonsePrice.value / saleReal.value) * 100).toFixed(0)}%` : '-'));
const gapText = computed(() => (jeonsePrice.value > 0 && saleReal.value > 0
  ? Math.round(saleReal.value - jeonsePrice.value).toLocaleString('ko-KR') : ''));
const pubRatioText = computed(() => (pubValue.value > 0 && saleReal.value > 0
  ? `${((saleReal.value / pubValue.value) * 100).toFixed(0)}%` : '-'));
/** 보증보험 기준 전세가율 (공동주택가 × 비율 ÷ 매매) */
const jeonseRatioNum = computed(() => (jeonsePrice.value > 0 && saleReal.value > 0
  ? (jeonsePrice.value / saleReal.value) * 100 : 0));
/** 실거래 기준 전세가율 — 추정(공동주택가 × 비율)이 현실과 얼마나 벌어지는지 */
const realJeonseRatioText = computed(() => {
  const j = recentJeonse.value?.price ?? 0;
  return j > 0 && saleReal.value > 0 ? `${((j / saleReal.value) * 100).toFixed(0)}%` : '-';
});
/** 두 거래의 시점 차 (개월) — 몇 해씩 벌어지면 견주는 뜻이 옅어진다 */
const pairGapMonths = computed(() => {
  const j = recentJeonse.value?.contractDate ?? '';
  const sdate = recentSale.value?.contractDate ?? '';
  if (!j || !sdate) return 0;
  const n = (v: string) => Number(v.slice(0, 4)) * 12 + Number(v.slice(5, 7));
  return Math.abs(n(j) - n(sdate));
});
/** 실거래 기준 갭 = 매매 − 전세. 음수면 전세가 매매를 넘었다는 뜻이다 */
const realGapValue = computed(() => (
  jeonsePriceReal.value > 0 && saleReal.value > 0 ? saleReal.value - jeonsePriceReal.value : 0
));
const realGapText = computed(() => {
  const g = realGapValue.value;
  if (g === 0) return '';
  return `${g < 0 ? '-' : ''}${Math.abs(Math.round(g)).toLocaleString('ko-KR')}`;
});
const realRatioNum = computed(() => {
  const j = recentJeonse.value?.price ?? 0;
  return j > 0 && saleReal.value > 0 ? (j / saleReal.value) * 100 : 0;
});
/** 실거래 전세가율이 뜻하는 바 — 보증금을 돌려받을 수 있는 자리인가 */
const realRatioSign = computed(() => {
  const n = realRatioNum.value;
  if (!(n > 0)) return null;
  if (n >= 90) return { tone: 'bad', text: '▲ 깡통전세 위험 — 보증금이 매매가에 닿는다' };
  if (n >= 80) return { tone: 'warn', text: '▲ 높음 — 값이 빠지면 역전세' };
  if (n >= 60) return { tone: 'ok', text: '보통 — 흔한 범위' };
  return { tone: 'low', text: '▼ 낮음 — 전세 끼고 들어가도 갭이 크다' };
});
/** 전세와 매매가 몇 해씩 벌어져 있으면 그 사실을 먼저 알린다 */
const pairGapNote = computed(() => {
  const m = pairGapMonths.value;
  if (!(m >= 24)) return '';
  const y = Math.floor(m / 12);
  return `※ 전세와 매매가 ${y}년 차 — 시세가 아니라 시점 차일 수 있다`;
});
/** 보증보험 기준과 실거래가 얼마나 벌어졌나 */
const jeonseGapSign = computed(() => {
  const a = jeonseRatioNum.value;
  const b = realRatioNum.value;
  if (!(a > 0) || !(b > 0)) return null;
  const diff = Math.round(a - b);
  if (Math.abs(diff) < 3) return { tone: 'ok', text: '≈ 실거래와 비슷' };
  return diff > 0
    ? { tone: 'warn', text: `▲ 실거래보다 ${diff}%p 높음 — 보증 한도만큼은 못 받는 중` }
    : { tone: 'low', text: `▼ 실거래보다 ${-diff}%p 낮음 — 시장이 더 세게 간다` };
});

/** 숫자가 뜻하는 바는 말풍선으로 — 칸에는 값과 공식만 둔다 */
const tip = ref<'gap' | 'real' | ''>('');
const toggleTip = (k: 'gap' | 'real') => { tip.value = tip.value === k ? '' : k; };
// 마우스를 얹으면 뜨고 떼면 닫힌다. 말풍선 쪽으로 옮겨 가는 동안은
// 닫지 않으려고 조금 기다린다
let tipTimer = 0;
const tipEnter = (k: 'gap' | 'real') => {
  window.clearTimeout(tipTimer);
  tip.value = k;
};
const tipLeave = () => {
  window.clearTimeout(tipTimer);
  tipTimer = window.setTimeout(() => { tip.value = ''; }, 160);
};
const realTipLines = computed(() => {
  const lines: string[] = [];
  const r = recentJeonse.value;
  if (r) lines.push(`${r.contractDate} 전세 ${won(r.price)}`);
  if (realRatioSign.value) lines.push(realRatioSign.value.text);
  if (pairGapNote.value) lines.push(pairGapNote.value);
  if (lines.length === 0) lines.push('비교할 전세 거래가 없습니다.');
  return lines;
});
const gapTipLines = computed(() => {
  const lines: string[] = [];
  if (jeonseGapSign.value) lines.push(jeonseGapSign.value.text);
  lines.push('보증보험 전세가율은 공동주택가로 계산한 추정값입니다.');
  lines.push('실거래 전세가율과 벌어질수록 시장과 공시가의 차가 크다는 뜻입니다.');
  return lines;
});

const areaText = (m2: number) => (m2 > 0 ? `${m2.toFixed(2)} / ${(m2 / PYEONG).toFixed(2)}` : '-');
const areaOptText = (opt: string) => {
  // 평대 묶음도 ㎡ / 평 으로 — '39.67~42.98㎡ / 12평대'
  if (opt.startsWith('py')) { const py = Number(opt.slice(2)); return `${(py * PYEONG).toFixed(2)}~${((py + 1) * PYEONG).toFixed(2)}㎡ / ${py}평대`; }
  const m2 = Number(opt);
  return m2 > 0 ? `${m2.toFixed(2)}㎡ / ${(m2 / PYEONG).toFixed(2)}평` : opt;
};
const kindClass = (k: string) => {
  if (k === '직거래' || k === '계약해제') return 'tt-off';
  return k === '전세' ? 'tt-jeon' : k === '월세' ? 'tt-wol' : 'tt-buy';
};
/** 시세로 쓰면 안 되는 줄 — 흐리게 적는다 */
const isOff = (k: string) => k === '직거래' || k === '계약해제';

// ===== 스냅샷 =====
// 그때 본 숫자를 그대로 남긴다. 표는 담지 않는다 — 기준 두 줄만 있으면 지표가 선다.
const snapOpen = ref(false);
const snapList = ref<CaseSnapshot[]>([]);
const snapBusy = ref(false);
const snapMsg = ref('');
/** 지금 열어 둔 스냅샷 — 덮어쓰기를 누를 때 쓴다 */
const snapId = ref('');

const canSave = computed(() => !!(price.value || recentSale.value || recentJeonse.value));
const snapTone = ref<'info' | 'success' | 'error'>('success');
/** 표 한 줄의 주소 — 시 · 구까지 붙여 그대로 검색창에 넣을 수 있게 */
const fullAddr = (r: CaseTradeRow, withName = true) => {
  const code = ovDistrictCode.value || region.value?.lawdCd5 || '';
  const sido = ovSido.value || REGION_GROUPS.find((g) => g.districts.some((x) => x.lawdCode === code))?.sido || region.value?.sido || '';
  const gu = (ovDistrictCode.value ? ovDistricts.value.find((x) => x.lawdCode === ovDistrictCode.value)?.label : region.value?.sigungu) || '';
  return [sido, gu, r.umdNm, r.jibun, withName ? r.name : ''].filter(Boolean).join(' ');
};
/** 주소 옆 지도 단추 — 같은 입지인지(값이 비슷할 자리인지) 지도로 본다.
 *  아파트 · 오피스텔은 네이버 부동산(그 자리 지도), 빌라는 부동산플래닛(건물 화면이 열린다).
 *  부동산플래닛은 주소로 건물을 바로 여는 주소 꼴이 없어 '동 지번'을 복사해 두고 지도를 연다 — 검색칸에 붙여넣으면 그 건물 */
const mapSite = computed<'naver' | 'planet'>(() => (kind.value === 'villa' ? 'planet' : 'naver'));
const openAddr = (r: CaseTradeRow) => {
  if (mapSite.value === 'naver') { void openNaverSpot(fullAddr(r, !r.jibun), kind.value); return; }
  const q = [r.umdNm, r.jibun || r.name].filter(Boolean).join(' ');
  void openPlanetSpot(q).then((ok) => (ok ? flash(`복사했습니다 — 부동산플래닛 검색칸에 붙여넣으세요(${q})`) : flash(`부동산플래닛 검색칸에 '${q}'를 넣으세요`, 'info')));
};
const copyAddr = async (r: CaseTradeRow) => {
  const text = fullAddr(r);
  try { await navigator.clipboard.writeText(text); flash(`복사했습니다 — ${text}`); } catch { flash('복사하지 못했습니다.', 'error'); }
};
const flash = (text: string, tone: 'info' | 'success' | 'error' = 'success') => {
  snapTone.value = tone;
  snapMsg.value = text;
  window.setTimeout(() => { if (snapMsg.value === text) snapMsg.value = ''; }, 1800);
};

/** 저장해 둔 이름 — 덮어쓸 때 그대로 쓴다 */
const snapLabel = ref('');
/** 이름을 묻는 작은 창 */
const savePrompt = ref(false);
const saveName = ref('');
const defaultName = () => chipText.value || address.value.trim();
const askSave = () => {
  if (!canSave.value) { flash('저장할 내용이 없습니다 — 먼저 분석하세요.', 'error'); return; }
  saveName.value = snapLabel.value || defaultName();
  savePrompt.value = true;
};

const collectSnapshot = (): CaseSnapshot => ({
  uid: auth.uid ?? '',
  label: (snapLabel.value || defaultName()).trim(),
  memo: '',
  savedAt: Date.now(),
  address: address.value.trim(),
  kind: kind.value,
  years: years.value,
  spot: chipText.value,
  baseAreaM2: baseArea.value,
  price: price.value,
  rate: jeonseRate.value,
  sale: recentSale.value,
  jeonse: recentJeonse.value,
});

const snapErr = ref('');
const loadSnapList = async () => {
  snapErr.value = '';
  if (!auth.uid) { snapList.value = []; snapErr.value = '로그인한 뒤에 보입니다.'; return; }
  snapBusy.value = true;
  try {
    snapList.value = await listSnapshots(auth.uid);
  } catch (err) {
    // 까닭을 창에 남긴다 — 잠깐 떴다 사라지면 무엇이 잘못됐는지 알 수가 없다
    snapErr.value = userMessage(err);
    console.warn('[adminSnapshots] 목록 실패:', err);
  } finally {
    snapBusy.value = false;
  }
};
const openSnapPanel = async () => {
  snapOpen.value = true;
  await loadSnapList();
};

const saveSnap = async (overwrite = false) => {
  savePrompt.value = false;
  if (!auth.uid) { flash('로그인한 뒤에 저장됩니다.', 'error'); return; }
  if (!canSave.value) { flash('저장할 내용이 없습니다 — 먼저 분석하세요.', 'error'); return; }
  snapBusy.value = true;
  try {
    const body = collectSnapshot();
    if (overwrite && snapId.value) {
      await updateSnapshot(snapId.value, body);
      flash('덮어썼습니다.');
    } else {
      snapId.value = await addSnapshot(body);
      flash('저장했습니다.');
    }
    if (snapOpen.value) await loadSnapList();
  } catch (err) {
    flash(userMessage(err), 'error');
  } finally {
    snapBusy.value = false;
  }
};

/** 저장해 둔 값을 화면에 되돌린다 — 표는 '분석'을 눌러야 다시 찬다 */
const openSnap = (snap: CaseSnapshot) => {
  snapId.value = snap.id ?? '';
  snapLabel.value = snap.label ?? '';
  address.value = snap.address ?? '';
  kind.value = snap.kind ?? 'villa';
  years.value = Math.min(3, snap.years ?? 3);
  baseArea.value = snap.baseAreaM2 ?? 0;
  price.value = snap.price ?? null;
  rateText.value = String(snap.rate ?? 126);
  restoredSale.value = snap.sale ?? null;
  restoredJeonse.value = snap.jeonse ?? null;
  restoredSpot.value = snap.spot ?? '';
  rows.value = [];
  scanned.value = 0;
  pickedSale.value = ''; pickedJeonse.value = '';
  areaFilter.value = ''; yearFilter.value = ''; tab.value = 'all';
  errorMsg.value = '';
  notice.value = '저장해 둔 값입니다 — 최신 자료로 보려면 분석을 누르세요.';
  snapOpen.value = false;
};

// ===== 웹 — 마지막으로 본 화면을 이 브라우저(IndexedDB)에 남겨, 다른 화면에 갔다 오거나 새로고침해도 그대로 (composables/useScreenSnapshot) =====
type ScreenSnap = {
  address: string; kind: CasePropertyType; years: number;
  region: ResolvedRegion | null; lot: string; ho: string; buildingDong: string;
  price: ApartPrice | null; rows: CaseTradeRow[]; dongRows?: CaseTradeRow[]; mode?: CaseMode;
  condF?: TradeRange; simF?: TradeRange;
  sim?: { sale: string; jeonse: string };
  scanned: number; missed: number; baseArea: number;
  areaFilter: string; areaNote: string; yearFilter: string; tab: 'all' | '매매' | '전세' | '월세';
  pickedSale: string; pickedJeonse: string; rateText: string;
  snapId: string; snapLabel: string; restoredSale: CaseTradeRow | null; restoredJeonse: CaseTradeRow | null; restoredSpot: string;
  notice: string; ovSido: string; ovDistrictCode: string; ovDong: string; ovLot: string;
};
const screen = useScreenSnapshot<ScreenSnap>('adm.case.snapshot.v1');
/** 손품분석은 화면 저장을 쓰지 않아 칩이 없었다 — 조회가 끝난 시각으로 같은 꼴(UPDATE …, 초록)을 만든다 */
const presetRunAt = ref(0);
const screenChip = computed(() => (props.preset
  ? (presetRunAt.value ? { tone: 'ok', text: `${UPDATE_PREFIX}${updateStamp(presetRunAt.value)}` } : null)
  : screen.chip.value));
let restoringScreen = false;
const collectScreen = (): ScreenSnap => ({
  address: address.value, kind: kind.value, years: years.value,
  region: region.value, lot: lot.value, ho: ho.value, buildingDong: buildingDong.value,
  price: price.value, rows: rows.value, dongRows: dongRows.value, mode: mode.value,
  condF: condF.value, simF: simF.value,
  sim: { sale: simSale.value, jeonse: simJeonse.value },
  scanned: scanned.value, missed: missed.value, baseArea: baseArea.value,
  areaFilter: areaFilter.value, areaNote: areaNote.value, yearFilter: yearFilter.value, tab: tab.value,
  pickedSale: pickedSale.value, pickedJeonse: pickedJeonse.value, rateText: rateText.value,
  snapId: snapId.value, snapLabel: snapLabel.value, restoredSale: restoredSale.value, restoredJeonse: restoredJeonse.value, restoredSpot: restoredSpot.value,
  notice: notice.value, ovSido: ovSido.value, ovDistrictCode: ovDistrictCode.value, ovDong: ovDong.value, ovLot: ovLot.value,
});
let screenTimer = 0;
const saveScreen = () => {
  if (!webEmbed || restoringScreen || props.preset) return;
  // 아무것도 안 본 빈 화면은 남기지 않는다 — 앞서 남긴 것을 지우지 않게
  if (!rows.value.length && !price.value && !restoredSale.value && !restoredJeonse.value) return;
  window.clearTimeout(screenTimer);
  screenTimer = window.setTimeout(() => { void screen.save(collectScreen()); }, 300);
};
// 분석 결과 · 고른 기준 줄 · 거르기가 바뀌면 남긴다
watch([rows, price, pickedSale, pickedJeonse, areaFilter, yearFilter, tab, rateText, restoredSale, restoredJeonse, mode, simSale, simJeonse, simF, condF], saveScreen, { deep: true });
// 손품분석 — 고른 줄 · 거르기를 물건마다 기억한다. 화면을 다시 띄워도(탭 오가기 · 웹 다시 그리기) 다시 조회한 뒤 되살린다
type PresetPicks = { modeView?: Record<CaseMode, ModeView>; areaFilter?: string; yearFilter?: string; mode: CaseMode; tab: typeof tab.value; simF: TradeRange; condF: TradeRange; simSale: string; simJeonse: string; pickedSale: string; pickedJeonse: string };
// 물건 문서(sonView)에 남긴다 — 예전에 이 브라우저(localStorage)에만 적은 값은 물건에 없을 때 읽어 한 번 옮겨 담는다
const presetKey = () => (props.preset ? `son.case.${props.preset.kind}.${props.preset.address}` : '');
let sonTimer = 0;
let lastSonJson = '';
const savePresetPicks = () => {
  if (!props.preset || loading.value || !rows.value.length && !dongRows.value.length) return;
  const v: PresetPicks = { modeView: modeView.value, areaFilter: areaFilter.value, yearFilter: yearFilter.value, mode: mode.value, tab: tab.value, simF: simF.value, condF: condF.value, simSale: simSale.value, simJeonse: simJeonse.value, pickedSale: pickedSale.value, pickedJeonse: pickedJeonse.value };
  const id = props.preset.id; const lk = presetKey();
  if (!id) { try { localStorage.setItem(lk, JSON.stringify(v)); } catch { /* 기억만 못 한다 */ } return; }   // 물건이 없는 조회
  const json = JSON.stringify(v);
  if (json === lastSonJson) return;
  window.clearTimeout(sonTimer);
  sonTimer = window.setTimeout(() => {
    const a = auctionStore.auctions.find((x) => x.id === id);
    if (!a) return;
    lastSonJson = json;
    auctionStore.saveAuction({ ...a, sonView: JSON.parse(json) as Record<string, unknown> })
      .then(() => { try { localStorage.removeItem(lk); } catch { /* 그만 */ } })
      .catch(() => { lastSonJson = ''; });
  }, 800);
};
const restorePresetPicks = () => {
  const id = props.preset?.id;
  let v = (id ? auctionStore.auctions.find((x) => x.id === id)?.sonView : undefined) as PresetPicks | undefined | null;
  if (v) lastSonJson = JSON.stringify(v);
  else { try { v = JSON.parse(localStorage.getItem(presetKey()) || 'null'); } catch { v = null; } }
  if (!v) return;
  // 알약 · 표 탭은 물건과 상관없는 기억(readView)을 따른다 — 여기서는 그 물건의 면적 · 연도 · 거르기 · 고른 줄만
  if (v.modeView) { modeView.value[MODES[0]].areaFilter = v.modeView[MODES[0]]?.areaFilter ?? ''; modeView.value[MODES[0]].yearFilter = v.modeView[MODES[0]]?.yearFilter ?? ''; modeView.value[MODES[1]].areaFilter = v.modeView[MODES[1]]?.areaFilter ?? ''; modeView.value[MODES[1]].yearFilter = v.modeView[MODES[1]]?.yearFilter ?? ''; }
  if (v.mode === mode.value) { areaFilter.value = v.areaFilter ?? ''; yearFilter.value = v.yearFilter ?? ''; }
  simF.value = v.simF; condF.value = v.condF;
  simSale.value = v.simSale; simJeonse.value = v.simJeonse; pickedSale.value = v.pickedSale; pickedJeonse.value = v.pickedJeonse;
};
// ===== 고른 값은 물건 문서(Firestore)에 — 브라우저를 지워도 · 다른 기기 · 앱에서도 같게 =====
const auctionStore = useAuctionStore();
const toPick = (r: CaseTradeRow | null): MarketPickRow | null => (r ? {
  kind: r.kind, contractDate: r.contractDate, amount: r.amount, price: r.price, areaM2: r.areaM2, floor: r.floor,
  umdNm: r.umdNm, name: r.name, jibun: r.jibun, ...(r.buildYear ? { buildYear: r.buildYear } : {}),
} : null);
const fromPick = (p: MarketPickRow | null | undefined): CaseTradeRow | null => (p ? { ...p, kind: p.kind as CaseTradeRow['kind'] } : null);
const collectPicks = (): Omit<MarketPicks, 'savedAt'> => ({
  caseSale: toPick(caseSaleRow.value), caseJeonse: toPick(caseJeonseRow.value),
  caseManual: { sale: !!pickedSale.value || !!restoredSale.value, jeonse: !!pickedJeonse.value || !!restoredJeonse.value },
  simSale: toPick(simSaleRow.value), simJeonse: toPick(simJeonseRow.value),
  simRange: { ...simF.value }, condRange: { ...condF.value },
  condSaleAvg: Math.round(condAvg.value), condSalePerPy: Math.round(condPerPyeong.value), condJeonseAvg: Math.round(condJeonseAvg.value),
  pubPrice: pubValue.value, hugJeonse: jeonsePrice.value,
});
let picksRestoring = false;
let lastPicksJson = '';
let picksTimer = 0;
const savePicksToAuction = () => {
  const id = props.preset?.id;
  if (!webEmbed || !id || loading.value || picksRestoring || (!rows.value.length && !dongRows.value.length)) return;
  const body = collectPicks();
  const json = JSON.stringify(body);
  if (json === lastPicksJson) return;
  window.clearTimeout(picksTimer);
  picksTimer = window.setTimeout(() => {
    const a = auctionStore.auctions.find((x) => x.id === id);
    if (!a) return;
    lastPicksJson = json;
    void auctionStore.saveAuction({ ...a, marketPicks: { ...body, savedAt: Date.now() } }).catch(() => { lastPicksJson = ''; });
  }, 800);
};
/** 조회가 끝난 뒤 — 물건에 남긴 고른 값 · 거르기를 되살린다(브라우저 기억보다 앞선다) */
const restorePicksFromAuction = () => {
  const id = props.preset?.id;
  const mp = id ? auctionStore.auctions.find((x) => x.id === id)?.marketPicks : undefined;
  if (!mp) return;
  picksRestoring = true;
  if (mp.simRange) simF.value = { ...mp.simRange };
  if (mp.condRange) condF.value = { ...mp.condRange };
  const back = (p: MarketPickRow | null | undefined) => { const r = fromPick(p); return r ? rowKey(r) : ''; };
  simSavedSale.value = fromPick(mp.simSale); simSale.value = back(mp.simSale);
  simSavedJeonse.value = fromPick(mp.simJeonse); simJeonse.value = back(mp.simJeonse);
  // ① 은 손으로 고른 것만 되살린다 — 고른 줄이 지금 자료에 있으면 그 줄을, 없으면 남긴 내용을
  const caseBack = (p: MarketPickRow | null | undefined, manual: boolean, setKey: (k: string) => void, setSaved: (r: CaseTradeRow | null) => void) => {
    if (!manual || !p) return;
    const r = fromPick(p)!;
    if (rows.value.some((x) => rowKey(x) === rowKey(r))) setKey(rowKey(r)); else setSaved(r);
  };
  caseBack(mp.caseSale, mp.caseManual?.sale, (k) => { pickedSale.value = k; }, (r) => { restoredSale.value = r; });
  caseBack(mp.caseJeonse, mp.caseManual?.jeonse, (k) => { pickedJeonse.value = k; }, (r) => { restoredJeonse.value = r; });
  // 남긴 값과 견준다 — 다르면(새 칸이 생겼거나 평균이 달라졌으면) 아래에서 한 번 적는다
  const { savedAt: _at, ...stored } = mp;
  lastPicksJson = JSON.stringify(stored);
  void nextTick(() => { picksRestoring = false; });
};
watch([pickedSale, pickedJeonse, restoredSale, restoredJeonse, simSale, simJeonse, simF, condF, condAvg, condJeonseAvg, pubValue], savePicksToAuction, { deep: true });
watch([mode, tab, tool], writeView);
watch([mode, tab, modeView, areaFilter, yearFilter, simF, condF, simSale, simJeonse, pickedSale, pickedJeonse], savePresetPicks, { deep: true });
// 물건이 준 주소 · 종류 — 바뀔 때마다 바로 조회
watch(() => props.preset && `${props.preset.address}|${props.preset.kind}`, (v) => {
  if (!v || !props.preset) return;
  address.value = props.preset.address; kind.value = props.preset.kind;
  void run();
}, { immediate: true });
onMounted(async () => {
  if (!webEmbed || props.preset) return;
  const s = await screen.restore();
  if (!s) return;
  restoringScreen = true;
  address.value = s.address ?? ''; kind.value = s.kind ?? 'villa'; years.value = Math.min(3, s.years ?? 3);
  region.value = s.region ?? null; lot.value = s.lot ?? ''; ho.value = s.ho ?? ''; buildingDong.value = s.buildingDong ?? '';
  price.value = s.price ?? null; // 예전 저장본에 남은 계약해제 줄은 뺀다(없던 거래)
  rows.value = (s.rows ?? []).filter((r) => r.kind !== '계약해제'); dongRows.value = (s.dongRows ?? []).filter((r) => r.kind !== '계약해제'); mode.value = s.mode ?? MODES[0];
  if (s.condF) condF.value = s.condF;
  if (s.simF) simF.value = s.simF;
  if (s.sim) { simSale.value = s.sim.sale ?? ''; simJeonse.value = s.sim.jeonse ?? ''; }
  scanned.value = s.scanned ?? 0; missed.value = s.missed ?? 0; baseArea.value = s.baseArea ?? 0;
  ovSido.value = s.ovSido ?? ''; ovDistrictCode.value = s.ovDistrictCode ?? ''; ovDong.value = s.ovDong ?? ''; ovLot.value = s.ovLot ?? '';
  snapId.value = s.snapId ?? ''; snapLabel.value = s.snapLabel ?? '';
  restoredSale.value = s.restoredSale ?? null; restoredJeonse.value = s.restoredJeonse ?? null; restoredSpot.value = s.restoredSpot ?? '';
  rateText.value = s.rateText ?? rateText.value;
  lastRunAddress.value = (s.address ?? '').trim();
  areaFilter.value = s.areaFilter ?? ''; areaNote.value = s.areaNote ?? ''; yearFilter.value = s.yearFilter ?? ''; tab.value = s.tab ?? 'all';
  await nextTick();
  // 표를 다시 그린 뒤에 고른 줄을 되돌린다(표가 바뀌며 고른 것을 비우는 일이 있어도 덮는다)
  pickedSale.value = s.pickedSale ?? ''; pickedJeonse.value = s.pickedJeonse ?? '';
  notice.value = s.notice ?? '';
  await nextTick();
  restoringScreen = false;
  // 같은 동 거래가 없는 예전 저장본(4년 · 유사물건 이전) — 사람이 다시 누르지 않게 저절로 한 번 받는다
  if (address.value.trim() && (!s.dongRows?.length || s.years !== years.value)) void run();
});

/** 창에서 이름을 적고 저장 */
const confirmSave = async () => {
  snapLabel.value = saveName.value.trim() || defaultName();
  snapId.value = '';           // 새로 하나 남긴다
  await saveSnap(false);
};

const confirmBox = ref<ConfirmBox | null>(null);
const askDeleteSnap = (snap: CaseSnapshot) => {
  if (!snap.id) return;
  if (skipsToday('adminSnap.removeSkip')) { void deleteSnap(snap); return; }
  confirmBox.value = {
    title: '저장한 분석 지우기',
    desc: `${snap.label || snap.address}\n지우면 되돌릴 수 없습니다.`,
    okLabel: '지우기',
    skipKey: 'adminSnap.removeSkip',
    run: () => { void deleteSnap(snap); },
  };
};

const deleteSnap = async (snap: CaseSnapshot) => {
  if (!snap.id) return;
  snapBusy.value = true;
  try {
    await removeSnapshot(snap.id);
    if (snapId.value === snap.id) snapId.value = '';
    await loadSnapList();
    flash('지웠습니다.');
  } catch (err) {
    flash(userMessage(err), 'error');
  } finally {
    snapBusy.value = false;
  }
};

const snapWhen = (ms: number) => {
  if (!(ms > 0)) return '';
  const d = new Date(ms);
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p2(d.getMonth() + 1)}.${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
};

const downloadCsv = () => {
  if (tableRows.value.length === 0) return;
  const head = ['구분', '계약일', '거래금액', '전용㎡', '전용평', '층', '읍면동', '지번', '단지명'];
  const body = tableRows.value.map((r) => [
    r.kind, r.contractDate, r.amount,
    r.areaM2.toFixed(2), (r.areaM2 / PYEONG).toFixed(2), r.floor, r.umdNm, r.jibun, r.name,
  ]);
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [head, ...body].map((l) => l.map(esc).join(',')).join('\n');
  const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `경매지번_${spotChip.value.replace(/\s·\s/g, '_') || '실거래'}.csv`;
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
          <h1>경매지번 공동주택가 및 실거래가 <em>지번 · 단지</em></h1>
          <p>주소를 입력하여 공동주택가와 실거래가 데이터를 분석한다.</p>
        </div>
        <div class="adm-acts">
          <button type="button" class="adm-csv adm-save" :disabled="!canSave || snapBusy" @click="askSave">저장하기</button>
          <button v-if="snapId" type="button" class="adm-csv adm-save" :disabled="!canSave || snapBusy" @click="saveSnap(true)">덮어쓰기</button>
          <button type="button" class="adm-csv" @click="openSnapPanel">저장 목록</button>
          <button type="button" class="adm-csv" :disabled="tableRows.length === 0" @click="downloadCsv">엑셀 내려받기</button>
        </div>
      </div>
    </header>

    <div class="adm-body" @click="tip = ''">
      <!-- 주소 한 줄 -->
      <!-- 지역분석 › 경매지번 탭 안에 붙어 쓸 때는 이 줄을 지역분석의 고르는 줄 자리로 옮긴다 -->
      <Teleport v-if="!preset" defer to="#admTopBarSlot" :disabled="!inDong">
      <div class="adm-bar">
        <label class="adm-f grow">
          <small>주소 입력 <em>시·도부터 지번·호수까지</em></small>
          <input
            v-model="address"
            class="adm-input wide"
            placeholder="예) 인천광역시 서구 검암동 670-4 203호"
            @keyup.enter="run"
          />
        </label>
        <label class="adm-f">
          <small>종류</small>
          <div class="adm-seg kinds">
            <button v-for="k in KINDS" :key="k.key" type="button" :class="['adm-seg-btn', { on: kind === k.key }]" @click="pickKind(k.key)">{{ k.label }}</button>
          </div>
        </label>
        <label v-if="!webEmbed" class="adm-f">
          <small>실거래 기간</small>
          <div class="adm-seg">
            <button v-for="y in YEARS" :key="y" type="button" :class="['adm-seg-btn', { on: years === y }]" @click="years = y">{{ y }}년</button>
          </div>
        </label>
        <!-- 주소를 적고 단추(또는 Enter)로 받는다 — 웹은 '조회', 앱은 '분석'. 칸을 벗어나거나 종류만 바꿔서는 받지 않는다 -->
        <button type="button" class="adm-load" :disabled="loading || !address.trim()" @click="run">
          {{ webEmbed ? (loading ? '조회 중…' : '조회') : (loading ? '분석 중…' : '분석') }}
        </button>
      </div>
      </Teleport>

      <!-- 웹 — 제목 줄부터 표까지 흰 상자 하나로 감싼다(.adm-case-card) -->
      <div :class="['adm-case-card', { folded: webEmbed && !siseOpen }]">
      <!-- 손품분석 — 손품조사 카드 제목처럼 '시세조사'(아이콘) 아래에 실거래가 조사(아이콘 없음) -->
      <!-- 시세분석 제목(손품분석 · 지역분석) — 오른쪽 끝 꺾쇠로 카드를 접고 편다 -->
      <div v-if="webEmbed" class="adm-sise-head"><svg class="adm-h-ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.6 13.4 12 22l-9-9V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><path d="M7.5 7.5h.01"/></svg>시세분석<SnapChip :chip="screenChip" class="sise-chip" /><button type="button" class="sise-fold" :aria-expanded="siseOpen" :aria-label="siseOpen ? '시세분석 접기' : '시세분석 펼치기'" :title="siseOpen ? '접기' : '펼치기'" @click="siseOpen = !siseOpen"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" :class="{ up: siseOpen }" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></button></div>
      <!-- 웹 — 지역분석의 탭 줄 자리: 왼쪽에 화면 이름 · 저장 단추, 오른쪽에 경로(#admCrumbSlot 로 웹 경로를 옮겨 온다) -->
      <!-- 손품분석은 제목도 경로도 없어 이 줄을 띄우지 않는다(빈 줄이 남아 표가 내려앉았다) -->
      <!-- 경로 줄은 지역분석 밖에서 쓸 때만 — UPDATE 칩은 제목 줄(접기 왼쪽)로 올렸다(빈 줄이 남아 표가 내려앉았다) -->
      <div v-if="webEmbed && !preset && !inDong" class="adm-list-head adm-tabs-top adm-case-row">
        <div id="admCrumbSlot" class="adm-crumb-slot" />
      </div>

      <div class="adm-print-only">
        <h2>경매지번 공동주택가 및 실거래가</h2>
      </div>

      <div class="adm-chip-row">
        <span v-if="chipText" class="adm-chip">{{ chipText }}</span>
        <span v-else class="adm-chip dim">주소를 적고 분석을 누르세요 — 국토부 호출 {{ callCount }}번 ({{ years }}년치 매매·전월세)</span>
        <span v-if="areaChip" class="adm-chip area" :class="{ off: !areaFilter }">{{ areaChip }}</span>
        <button type="button" class="adm-chip-btn" @click="manualOpen = !manualOpen">
          {{ manualOpen ? '직접 입력 닫기' : '직접 입력' }}
        </button>
      </div>

      <!-- 카카오가 틀렸을 때만 — 지역·지번을 손으로 고친다 -->
      <div v-if="manualOpen" class="adm-bar manual">
        <label class="adm-f">
          <small>시 · 도</small>
          <select v-model="ovSido" class="adm-input narrow">
            <option value="">주소대로</option>
            <option v-for="g in REGION_GROUPS" :key="g.sido" :value="g.sido">{{ g.sido }}</option>
          </select>
        </label>
        <label class="adm-f">
          <small>시 · 군 · 구</small>
          <select v-model="ovDistrictCode" class="adm-input narrow" :disabled="!ovSido">
            <option value="">주소대로</option>
            <option v-for="d in ovDistricts" :key="d.lawdCode" :value="d.lawdCode">{{ d.label }}</option>
          </select>
        </label>
        <label class="adm-f">
          <small>읍 · 면 · 동</small>
          <input v-model="ovDong" class="adm-input narrow" placeholder="주소대로" />
        </label>
        <label class="adm-f">
          <small>지번 <em>또는 비워 두기</em></small>
          <input v-model="ovLot" class="adm-input narrow" placeholder="주소대로" />
        </label>
        <button type="button" class="adm-load" :disabled="loading || !address.trim()" @click="run">다시 분석</button>
      </div>

      <p v-if="errorMsg" class="adm-msg err">{{ errorMsg }}</p>
      <p v-else-if="notice" class="adm-msg warn">{{ notice }}</p>
      <p v-if="areaNote" class="adm-msg warn">{{ areaNote }}</p>

      <template v-if="canSave">
        <!-- 세 칸 · 세 줄 한 판 — 기준 → 시세 → 추정 전세 → 실제 전세 순.
             맨 왼쪽은 공동주택가 하나(아래는 비움), 오른쪽 세 칸은 줄마다 가격 · 비율 · 평당가:
             매매(실거래가 · 공시대비율) / 보증보험 전세(전세가 · 전세가율/갭) / 실거래 전세(실거래가 · 전세가율/갭) -->
        <!-- 웹 — 손품조사 시세조사의 실거래가 조사와 같은 12칸: 매매 줄 · 전세 줄(전용면적 · 거래일자/층 · 실거래가 · 평당가) · 공시 줄 -->
        <!-- 손품조사 실거래가 조사와 같은 짜임 — 작은 제목 아래 '경매지번 실거래가' 묶음 상자 하나에 12칸 -->
        <!-- 웹 — 시세종합 표 하나: ① 경매지번 매매 · 전세, ② 유사 매매 · 전세, ③ 조건 평균. 고르는 도구는 아래 탭(①②③)이고, 결과는 탭을 바꿔도 여기 다 남는다 -->
        <section v-if="webEmbed" class="adm-case-block res">
          <div class="res-head">
            <strong class="list-title">시세종합</strong>
            <span class="res-pub"><InfoTip :rows="pubTip">{{ preset ? '경매물건' : '검색 주소' }} 공동주택가</InfoTip><b><UnitText :text="won(pubValue)" suffix="원" /></b><em v-if="price">{{ price.year }}.01.01 기준</em></span>
            <span class="res-hint">표의 셀을 선택하면 분석 영역으로 넘어갑니다</span>
          </div>
          <div class="adm-table-wrap">
            <table class="adm-table res-table">
              <thead>
                <tr><th>구분</th><th>실거래가</th><th>평당가</th><th><InfoTip :rows="JEONSE_RATIO_TIP">전세가율 / 갭</InfoTip></th><th><InfoTip :rows="PUB_RATIO_TIP">공시대비율</InfoTip></th><th>전용(㎡/평)</th><th>거래일자 / 층</th><th>위치 / 기타</th></tr>
              </thead>
              <tbody>
                <!-- 칸 순서는 중요한 것부터 — 금액 · 평당가 · 전세가율/갭 · 공시대비율, 그다음 전용 · 거래일자 · 위치 -->
                <tr v-for="l in resultLines" :key="l.key" :class="[`res-${l.kind}`, l.kind === 'sale' ? 'pt' : 'pb', { has: !!l.row, cur: tool === l.tool }]" @click="pickTool(l.tool)">
                  <td class="res-name"><i :class="['res-dot', l.kind]" />{{ l.label }}</td>
                  <td class="n res-amt"><template v-if="l.row">{{ won(l.row.price) }}</template><span v-else class="res-empty">{{ l.empty }}</span></td>
                  <td class="n">{{ l.row ? won(perPyeong(l.row)) : '-' }}</td>
                  <td v-if="l.pair !== null" rowspan="2" class="n res-pair">{{ l.pair }}</td>
                  <td class="n">{{ l.kind === 'sale' ? pct(l.row?.price ?? 0, pubValue) : '-' }}</td>
                  <td class="n">{{ l.row ? areaText(l.row.areaM2) : '-' }}</td>
                  <td class="n">{{ l.row ? tradeWhen(l.row) : '-' }}</td>
                  <td v-if="l.row" class="res-place">{{ placeOf(l.row) }}</td>
                  <td v-else class="res-place res-note">{{ l.note }}</td>
                </tr>
                <!-- ③ 평균 매매 · 전세 — 같은 거르기(condF). 전세가율/갭은 두 평균으로, 전용 범위 · 거래기간은 두 줄이 같은 조건이라 한 칸 -->
                <tr :class="['res-avg', 'pt', { has: condAvg > 0, cur: tool === 'cond' }]" @click="pickTool('cond')">
                  <td class="res-name"><i class="res-dot avg" /><InfoTip :rows="condTip">③ 평균 매매가</InfoTip></td>
                  <td class="n res-amt"><template v-if="condAvg > 0">{{ won(condAvg) }}</template><span v-else class="res-empty">데이터 없음</span></td>
                  <td class="n">{{ won(condPerPyeong) }}</td>
                  <td rowspan="2" class="n res-pair">{{ condAvg > 0 && condJeonseAvg > 0 ? `${pct(condJeonseAvg, condAvg)} / ${Math.round(condAvg - condJeonseAvg).toLocaleString('ko-KR')}` : '-' }}</td>
                  <td class="n">{{ pct(condAvg, pubValue) }}</td>
                  <td rowspan="2" class="n res-pair res-span"><span v-if="condAreaPair" class="res-rng"><span>{{ bare(condAreaPair[0]) }} ~</span><span>{{ bare(condAreaPair[1]) }}</span></span><template v-else>-</template></td>
                  <td rowspan="2" class="n res-pair res-span">{{ condPeriodText }}</td>
                  <td class="res-place">{{ region?.dong || '같은 동' }} 매매 {{ condSales.length.toLocaleString('ko-KR') }}건 · 사용승인 {{ condApprovalText.replace(' / ', ' · 연식 ') }}</td>
                </tr>
                <tr :class="['res-avg', 'pb', { has: condJeonseAvg > 0, cur: tool === 'cond' }]" @click="pickTool('cond')">
                  <td class="res-name"><i class="res-dot avg" /><InfoTip :rows="condJeonseTip">③ 평균 전세가</InfoTip></td>
                  <td class="n res-amt"><template v-if="condJeonseAvg > 0">{{ won(condJeonseAvg) }}</template><span v-else class="res-empty">데이터 없음</span></td>
                  <td class="n">{{ won(condJeonsePerPyeong) }}</td>
                  <td class="n">-</td>
                  <td class="res-place">{{ region?.dong || '같은 동' }} 전세 {{ condJeonse.length.toLocaleString('ko-KR') }}건 · 매매와 동일 조건</td>
                </tr>
                <!-- ④ 호가 — 손품조사 매물호가의 가장 낮은 값(직접 적은 값). 실거래가 아니라 점은 주황, 전세가율은 비운다 -->
                <tr v-for="a in askLines" :key="a.key" :class="['res-ask', a.key === 'ac' ? 'pt' : 'pb', { has: !!a.row, cur: tool === 'ask' }]" @click="pickTool('ask')">
                  <td class="res-name"><i class="res-dot ask" />{{ a.label }}</td>
                  <td class="n res-amt"><template v-if="a.row">{{ won(a.row.price) }}</template><span v-else class="res-empty">적은 호가없음</span></td>
                  <td class="n">{{ a.row ? won(a.row.unit) : '-' }}</td>
                  <td class="n res-pair">-</td>
                  <td class="n">{{ a.row ? pct(a.row.price, pubValue) : '-' }}</td>
                  <td class="n">{{ a.row && a.row.areaM2 > 0 ? areaText(a.row.areaM2) : '-' }}</td>
                  <td class="n">호가</td>
                  <td v-if="a.row" class="res-place">{{ a.row.addr || '-' }} · 최저 호가 · {{ a.row.count }}건 중</td>
                  <td v-else class="res-place res-note">④ 호가분석에서 적으세요</td>
                </tr>
                <!-- ⑤ 보증보험 전세가 — 경매물건 공동주택가 × 126%. 전세가율/갭은 있는 매매가(① → ② → ③ 평균)와 견준다 -->
                <tr :class="['res-hug', { has: jeonsePrice > 0 }]">
                  <td class="res-name"><i class="res-dot" /><InfoTip :rows="hugTip">{{ preset ? '⑤' : '④' }} 보증보험 전세가</InfoTip></td>
                  <!-- 금액 아래에 근거인 공동주택가를 작게 — 이 값 × 126% 가 위 금액이다 -->
                  <td class="n res-amt"><template v-if="jeonsePrice > 0">{{ won(jeonsePrice) }}<span v-if="pubValue > 0" class="res-sub">공동주택가 {{ won(pubValue) }}</span></template><span v-else class="res-empty">데이터 없음</span></td>
                  <td class="n">{{ won(hugPerPyeong) }}</td>
                  <td class="n res-pair">{{ hugBase ? `${pct(jeonsePrice, hugBase.price)} / ${Math.round(hugBase.price - jeonsePrice).toLocaleString('ko-KR')}` : '-' }}</td>
                  <td class="n">-</td>
                  <td class="n">{{ baseArea > 0 ? areaText(baseArea) : '-' }}</td>
                  <td class="n">{{ price ? `${price.year}.01.01 기준` : '-' }}</td>
                  <td class="res-place">공동주택가 × {{ jeonseRate }}%<template v-if="hugBase"> · 전세가율은 {{ hugBase.label }} 기준</template></td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <div v-else class="adm-kpis grid4 case-grid">
          <div class="adm-kpi green">
            <small>
              공동주택가
              <em v-if="price">{{ price.year }}.01.01 기준</em>
              <template v-if="price && priceUnit"><i class="adm-bar2">|</i><em>{{ priceUnit }}</em></template>
            </small>
            <strong><UnitText :text="won(pubValue)" suffix="원" /></strong>
          </div>

          <div class="adm-kpi">
            <small>보증보험 전세가 <em><input v-model="rateText" class="adm-rate-input" inputmode="numeric" placeholder="126" />%</em></small>
            <strong><UnitText :text="won(jeonsePrice)" suffix="원" /></strong>
            <span class="adm-kpi-sub">공동주택가 × {{ jeonseRate }}%</span>
          </div>
          <div class="adm-kpi tipbox">
            <small>
              보증보험 전세가율 / 갭
              <button
                v-if="jeonseGapSign"
                type="button"
                :class="['adm-tip-btn', jeonseGapSign.tone]"
                aria-label="뜻풀이"
                @mouseenter="tipEnter('gap')"
                @mouseleave="tipLeave()"
                @click.stop="toggleTip('gap')"
              >!</button>
            </small>
            <strong><UnitText :text="jeonseRatioText" /><em v-if="gapText" class="adm-gap"> / <UnitText :text="gapText" suffix="원" /></em></strong>
            <span class="adm-kpi-sub">보증보험 전세가 ÷ 매매 실거래가</span>
            <div
              v-if="tip === 'gap'"
              class="adm-tip"
              @mouseenter="tipEnter('gap')"
              @mouseleave="tipLeave()"
              @click.stop
            >
              <p v-for="(t, i) in gapTipLines" :key="i">{{ t }}</p>
            </div>
          </div>

          <div class="adm-kpi"><small>전세 실거래가 <span v-if="recentJeonse" class="adm-kpi-from pick">선택</span> <em v-if="recentJeonse">{{ rowFace(recentJeonse) }}</em></small><strong><UnitText :text="won(jeonsePriceReal)" suffix="원" /></strong><span v-if="!recentJeonse" class="adm-kpi-sub ask">리스트에서 실거래를 선택하세요</span><span v-if="jeonseVsPubText" class="adm-kpi-sub">{{ jeonseVsPubText }}</span></div>
          <div class="adm-kpi tipbox">
            <small>
              실거래 전세가율 / 갭
              <button
                v-if="realRatioSign"
                type="button"
                :class="['adm-tip-btn', realRatioSign.tone]"
                aria-label="뜻풀이"
                @mouseenter="tipEnter('real')"
                @mouseleave="tipLeave()"
                @click.stop="toggleTip('real')"
              >!</button>
            </small>
            <strong :class="{ over: realRatioNum > 100 }">
              <UnitText :text="realJeonseRatioText" /><em v-if="realGapText" :class="['adm-gap', { neg: realGapValue < 0 }]"> / <UnitText :text="realGapText" suffix="원" /></em>
            </strong>
            <span class="adm-kpi-sub">전세 실거래가 ÷ 매매 실거래가</span>
            <div
              v-if="tip === 'real'"
              class="adm-tip"
              @mouseenter="tipEnter('real')"
              @mouseleave="tipLeave()"
              @click.stop
            >
              <p v-for="(t, i) in realTipLines" :key="i">{{ t }}</p>
            </div>
          </div>

          <div class="adm-kpi"><small>매매 실거래가 <span v-if="recentSale" class="adm-kpi-from pick">선택</span> <em v-if="recentSale">{{ rowFace(recentSale) }}</em></small><strong><UnitText :text="won(recentPrice)" suffix="원" /></strong><span v-if="!recentSale" class="adm-kpi-sub ask">리스트에서 실거래를 선택하세요</span></div>
          <div class="adm-kpi">
            <small>공시대비율</small>
            <strong><UnitText :text="pubRatioText" /></strong>
            <span class="adm-kpi-sub">매매 실거래가 ÷ 공동주택가</span>
          </div>
        </div>

        <!-- 웹 도구 탭 — 상자 탭 ①②③, 옆에 지금 탭이 무엇을 왜 하는지 빨간 글 -->
        <div v-if="webEmbed && (rows.length > 0 || dongRows.length > 0)" class="tool-bar">
          <nav class="adm-view-tabs tool-tabs" role="tablist" aria-label="시세 도구">
            <button v-for="t in toolList" :key="t.key" type="button" role="tab" :class="{ on: tool === t.key }" :aria-selected="tool === t.key" @click="pickTool(t.key)">{{ t.label }}</button>
          </nav>
          <p class="tool-desc">{{ toolDesc }}</p>
        </div>
        <!-- 탭 · 거르기 — 웹은 도구 탭 ① · ② 아래 상자(.adm-case-tail) -->
        <template v-if="(rows.length > 0 || (webEmbed && dongRows.length > 0)) && (!webEmbed || (tool !== 'cond' && tool !== 'ask'))">
        <div class="adm-case-tail">
        <!-- 웹 — 가격정보 경매지번 표와 같은 두 줄: 위 전체 · 매매 · 전세 · 월세(상자 끝까지), 아래 면적 · 거래년도 · 초기화 -->
        <div :class="['adm-tabs', { 'two-row': webEmbed }]">
          <button :class="['adm-tab', 't-all', { on: tab === 'all' }]" @click="tab = 'all'">전체 ({{ counts.all }})</button>
          <button :class="['adm-tab', 't-buy', { on: tab === '매매' }]" @click="tab = '매매'">매매 ({{ counts.매매 }})</button>
          <button :class="['adm-tab', 't-jeon', { on: tab === '전세' }]" @click="tab = '전세'">전세 ({{ counts.전세 }})</button>
          <button :class="['adm-tab', 't-wol', { on: tab === '월세' }]" @click="tab = '월세'">월세 ({{ counts.월세 }})</button>
          <span v-if="!webEmbed" class="adm-tab-fill" />
          <button v-if="!webEmbed && colFilter.activeCount.value > 0" type="button" class="adm-flt-clear" @click="colFilter.clearAll()">
            걸러내기 {{ colFilter.activeCount.value }}칸 해제
          </button>
          <!-- 웹은 초기화가 고른 줄까지 푼다 — 선택 풀기는 앱 관리자 화면에만 -->
          <button v-if="!webEmbed && (pickedSale || pickedJeonse)" type="button" class="adm-ghost pick" @click="clearPicks">선택 풀기</button>
          <template v-if="!webEmbed">
            <select v-model="areaFilter" class="adm-input narrow">
              <option value="">전체면적(㎡/평)</option>
              <option v-for="o in areaOptions" :key="o" :value="o">{{ areaOptText(o) }}</option>
            </select>
            <select v-model="yearFilter" class="adm-input narrow">
              <option value="">거래년도</option>
              <option v-for="o in yearOptions" :key="o" :value="o">{{ o }}</option>
            </select>
            <button type="button" class="adm-ghost" @click="resetFilters">초기화</button>
          </template>
        </div>
        <!-- 유사물건 — 예전 가격정보 조건분석과 같은 거르기 칸(기간선택 · 시작~종료일자 · 면적 · 건축년도) -->
        <TradeRangeFilter v-if="webEmbed && mode === MODES[1]" v-model="simF" :month-choices="[3, 6, 12]" class="adm-trf">
          <button type="button" class="adm-ghost" @click="resetFilters">초기화</button>
        </TradeRangeFilter>
        <div v-else-if="webEmbed" class="adm-sel-row">
          <select v-model="areaFilter" class="adm-input">
            <option value="">전체면적(㎡/평)</option>
            <option v-for="o in areaOptions" :key="o" :value="o">{{ areaOptText(o) }}</option>
          </select>
          <select v-model="yearFilter" class="adm-input">
            <option value="">거래년도</option>
            <option v-for="o in yearOptions" :key="o" :value="o">{{ o }}</option>
          </select>
          <button v-if="colFilter.activeCount.value > 0" type="button" class="adm-flt-clear" @click="colFilter.clearAll()">걸러내기 {{ colFilter.activeCount.value }}칸 해제</button>
          <button type="button" class="adm-ghost" @click="resetFilters">초기화</button>
        </div>

        <div class="adm-sum under">
          <strong v-if="webEmbed" class="list-title">실거래 리스트</strong>
          <span v-if="webEmbed && mode === MODES[1]">
            최근 {{ years }}년 · {{ region?.dong || '같은 동' }} {{ dongRows.length.toLocaleString('ko-KR') }}건 중 조건 {{ byAreaYear.length.toLocaleString('ko-KR') }}건
          </span>
          <span v-else>
            최근 {{ years }}년 · 이 지번 {{ rows.length.toLocaleString('ko-KR') }}건<template v-if="areaFilter"> 중 전용 {{ areaFilter }}㎡ {{ byAreaYear.length.toLocaleString('ko-KR') }}건</template>
          </span>
          <span class="dim">시군구 전체 {{ scanned.toLocaleString('ko-KR') }}건에서 추림</span>
          <span v-if="missed > 0" class="dim">{{ missed }}개월치 못 받음</span>
          <template v-if="webEmbed"><div class="list-find">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input v-model="caseQuery" type="search" placeholder="계약일 · 금액 · 면적 · 건축년도 · 층 · 주소 검색" aria-label="실거래 리스트 안에서 찾기" />
            <small v-if="caseQuery.trim()">{{ caseFound.length.toLocaleString('ko-KR') }}건</small>
            <button v-if="caseQuery" type="button" aria-label="검색어 지우기" @click="caseQuery = ''">×</button>
          </div></template>
          <!-- 웹은 위 머리줄(엑셀 단추)이 숨겨져 '엑셀로 내려받으세요' 안내만 남았다 — 리스트 머리에 단추를 둔다 (BUG-0006) -->
          <button v-if="webEmbed" type="button" class="adm-csv list-csv" :disabled="tableRows.length === 0" @click="downloadCsv">엑셀 내려받기</button>
          <template v-if="webEmbed"><button type="button" class="list-fold" :aria-expanded="listOpen1" :aria-label="listOpen1 ? '실거래 리스트 접기' : '실거래 리스트 펼치기'" :title="listOpen1 ? '접기' : '펼치기'" @click="listOpen1 = !listOpen1"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" :class="{ up: listOpen1 }" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></button></template>
        </div>

        <div v-show="!webEmbed || listOpen1" class="adm-table-wrap">
          <table class="adm-table">
            <thead>
              <tr>
                <th v-for="c in COLS" :key="c.key">
                  <span class="th-in">
                    {{ c.label }}
                    <button
                      type="button"
                      class="adm-flt"
                      :class="{ on: colFilter.isActive(c.key), open: colFilter.openKey.value === c.key }"
                      :aria-label="`${c.label} 걸러내기`"
                      @click.stop="colFilter.open(c.key, $event)"
                    >
                      <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h18l-7 8v6l-4 2v-8L3 5Z" /></svg>
                    </button>
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(r, i) in caseFound.slice(0, 300)"
                :key="`${r.contractDate}-${r.floor}-${i}`"
                :class="{ off: isOff(r.kind), picked: isPicked(r), 'picked-sale': webEmbed ? rowKey(r) === saleKeyNow : rowKey(r) === pickedSale, 'picked-jeonse': webEmbed ? rowKey(r) === jeonseKeyNow : rowKey(r) === pickedJeonse }"
                @click="pickRow(r)"
              >
                <td class="kd"><svg v-if="webEmbed && (rowKey(r) === saleKeyNow || rowKey(r) === jeonseKeyNow)" class="pick-v" viewBox="0 0 16 16" aria-label="선택"><path d="M3 8.5l3.2 3L13 4.5" /></svg><span :class="['kind', kindClass(r.kind)]">{{ r.kind }}</span></td>
                <td>{{ r.contractDate }}</td>
                <td class="n strong amt"><span class="v">{{ r.amount }}</span></td>
                <td class="n area"><span class="v">{{ areaText(r.areaM2) }}</span></td>
                <td class="n build">{{ buildText(r.buildYear) }}</td>
                <td class="n floor"><span class="v">{{ r.floor || '-' }}</span></td>
                <td class="addr">
                  <span class="addr-in">
                    <span class="addr-t">{{ [r.umdNm, r.jibun, r.name].filter(Boolean).join(' ') }}</span>
                    <button v-if="webEmbed" type="button" :class="['adm-copy', 'map-go', mapSite]" :aria-label="mapSite === 'naver' ? '네이버 부동산 지도' : '부동산플래닛'" :title="mapSite === 'naver' ? '네이버 부동산 지도에서 이 자리 보기(매매 · 전세)' : '부동산플래닛에서 이 건물 보기 — 주소를 복사해 둡니다'" @click.stop="openAddr(r)">{{ mapSite === 'naver' ? 'N' : 'P' }}</button>
                    <button type="button" class="adm-copy" aria-label="주소 복사" title="주소 복사" @click.stop="copyAddr(r)">
                      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>
                    </button>
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="(!webEmbed || listOpen1) && tableRows.length > 300" class="adm-foot">앞의 300줄만 보여 줍니다 — 전체 {{ tableRows.length.toLocaleString('ko-KR') }}줄은 엑셀로 내려받으세요.</p>
        <p v-else-if="(!webEmbed || listOpen1) && tableRows.length === 0" class="adm-foot">{{ countLabel }} 데이터 없음</p>
        </div>
        </template>
        <!-- ② 실거래가 조건분석 그룹 — 자기 조건(면적 · 건축년도 · 계약일)과 그 조건의 같은 동 매매 리스트. ① 고르기와 필터를 같이 쓰지 않는다 -->
        <!-- ③ 조건분석 — 같은 동 조건 매매 평균. 평균 · 면적범위 · 사용승인 · 거래기간은 위 시세종합 표 ③ 줄에 -->
        <section v-if="webEmbed && dongRows.length > 0 && tool === 'cond'" class="adm-case-tail cond">
          <!-- 매매 · 전세 — 위 시세종합 ③ 평균 매매가 · 평균 전세가가 어떤 거래로 나왔는지 본다(거르기는 같다) -->
          <div class="adm-tabs two-row cond-kinds">
            <button :class="['adm-tab', 't-buy', { on: condKind === '매매' }]" @click="condKind = '매매'">매매 ({{ condSales.length.toLocaleString('ko-KR') }})</button>
            <button :class="['adm-tab', 't-jeon', { on: condKind === '전세' }]" @click="condKind = '전세'">전세 ({{ condJeonse.length.toLocaleString('ko-KR') }})</button>
          </div>
          <TradeRangeFilter v-model="condF" :month-choices="[3, 6, 12]" class="adm-trf">
            <button type="button" class="adm-ghost" @click="resetCond">초기화</button>
          </TradeRangeFilter>
          <div class="adm-sum under">
            <strong class="list-title">실거래 리스트</strong>
            <span v-if="condKind === '전세'">{{ region?.dong || '같은 동' }} 전세 {{ condJeonse.length.toLocaleString('ko-KR') }}건 · 매매와 동일 조건</span>
            <span v-else>{{ region?.dong || '같은 동' }} 매매 {{ condSales.length.toLocaleString('ko-KR') }}건 = 정상거래 {{ condSales.filter((r) => r.kind === '매매').length.toLocaleString('ko-KR') }}건 + 직거래 {{ condSales.filter((r) => r.kind === '직거래').length.toLocaleString('ko-KR') }}건 · 계약해제 제외</span>
            <div class="list-find">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
              <input v-model="condQuery" type="search" placeholder="계약일 · 금액 · 면적 · 건축년도 · 층 · 주소 검색" aria-label="실거래 리스트 안에서 찾기" />
              <small v-if="condQuery.trim()">{{ condShown.length.toLocaleString('ko-KR') }}건</small>
              <button v-if="condQuery" type="button" aria-label="검색어 지우기" @click="condQuery = ''">×</button>
            </div>
            <button type="button" class="list-fold" :aria-expanded="listOpen2" :aria-label="listOpen2 ? '실거래 리스트 접기' : '실거래 리스트 펼치기'" :title="listOpen2 ? '접기' : '펼치기'" @click="listOpen2 = !listOpen2"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" :class="{ up: listOpen2 }" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></button>
          </div>
          <div v-show="listOpen2" class="adm-table-wrap">
            <table class="adm-table">
              <thead>
                <tr>
                  <th v-for="c in COLS" :key="c.key">
                    <span class="th-in">
                      {{ c.label }}
                      <button
                        v-if="c.key !== 'place' && condKind === '매매'"
                        type="button"
                        class="adm-flt"
                        :class="{ on: condColFilter.isActive(c.key), open: condColFilter.openKey.value === c.key }"
                        :aria-label="`${c.label} 걸러내기`"
                        @click.stop="condColFilter.open(c.key, $event)"
                      >
                        <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h18l-7 8v6l-4 2v-8L3 5Z" /></svg>
                      </button>
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(r, i) in condShown.slice(0, 300)" :key="`c-${r.contractDate}-${r.floor}-${i}`">
                  <td><span :class="['kind', kindClass(r.kind)]">{{ r.kind }}</span></td>
                  <td>{{ r.contractDate }}</td>
                  <td class="n strong amt"><span class="v">{{ r.amount }}</span></td>
                  <td class="n area"><span class="v">{{ areaText(r.areaM2) }}</span></td>
                  <td class="n build">{{ buildText(r.buildYear) }}</td>
                  <td class="n floor"><span class="v">{{ r.floor || '-' }}</span></td>
                  <td class="addr">
                    <span class="addr-in">
                      <span class="addr-t">{{ [r.umdNm, r.jibun, r.name].filter(Boolean).join(' ') }}</span>
                      <button v-if="webEmbed" type="button" :class="['adm-copy', 'map-go', mapSite]" :aria-label="mapSite === 'naver' ? '네이버 부동산 지도' : '부동산플래닛'" :title="mapSite === 'naver' ? '네이버 부동산 지도에서 이 자리 보기(매매 · 전세)' : '부동산플래닛에서 이 건물 보기 — 주소를 복사해 둡니다'" @click.stop="openAddr(r)">{{ mapSite === 'naver' ? 'N' : 'P' }}</button>
                    <button type="button" class="adm-copy" aria-label="주소 복사" title="주소 복사" @click.stop="copyAddr(r)">
                        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>
                      </button>
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-if="listOpen2 && condKind === '매매' && condSales.length > 300" class="adm-foot">앞의 300줄만 보여 줍니다 — 평균은 {{ condSales.length.toLocaleString('ko-KR') }}건 전체로 계산합니다.</p>
        </section>
        <!-- ④ 호가분석 — 손품조사 화면이 네이버 매물조사(매물호가)를 여기로 옮겨 그린다. 자리는 늘 두고(v-show) 탭일 때만 보인다 -->
        <div v-if="webEmbed && preset" v-show="tool === 'ask'" id="sonAskSlot" :ref="askSlotRef" class="adm-case-tail ask-tail app-detail tab-survey son-detail" />
        <!-- ④ 호가분석(시장분석 — 물건 없음) — 선정물건 ④ 와 같은 짜임. 칸이 곧 입력칸, 평당가는 호가 ÷ 면적으로 자동 -->
        <section v-if="webEmbed && !preset && tool === 'ask'" class="adm-case-tail ask-local">
          <div v-for="g in ASK_GROUPS" :key="g.key" class="al-group">
            <div class="al-head">
              <span class="t">{{ g.label }}</span>
              <span class="al-note">호가분석은 수동 입력하세요</span>
              <span class="al-step"><span class="lab">행</span><button type="button" aria-label="행 삭제" :disabled="localAsk[g.key].length <= 1" @click="removeAskRow(g.key)">−</button><button type="button" aria-label="행 추가" :disabled="localAsk[g.key].length >= 10" @click="addAskRow(g.key)">＋</button></span>
            </div>
            <div v-for="(r, i) in localAsk[g.key]" :key="`${g.key}-${i}`" class="al-table">
              <div class="al-row al-th"><span>매매호가 (저가)</span><span>평당가</span><span>전용면적</span><span>주소</span></div>
              <div class="al-row">
                <span class="al-cell"><FormattedNumberInput v-model="r.ask" mode="string" class="al-in" align="center" placeholder="호가 입력" /></span>
                <span :class="['al-cell', 'al-auto', { 'al-none': !askUnitOf(g.key, r) }]">{{ askUnitOf(g.key, r) ? askUnitOf(g.key, r).toLocaleString('ko-KR') : '자동 입력' }}</span>
                <span class="al-cell al-area"><input v-model="r.area" :class="['al-in', { need: !!r.ask && !askAreaOf(g.key, r), 'al-base': g.key === 'case' && baseArea > 0 }]" inputmode="decimal" :placeholder="g.key === 'case' && baseArea > 0 ? String(baseArea) : '면적 입력'" /><em>㎡</em></span>
                <span class="al-cell al-addr"><input v-model="r.addr" class="al-in" :placeholder="g.key === 'case' ? '동층호 입력' : `${askKindWord}명 · 층 · 호 입력`" /><span class="al-links"><button type="button" class="adm-copy map-go planet" aria-label="부동산플래닛" @click="openAskLocal(g.key, r, 'planet')">P</button><button type="button" class="adm-copy map-go naver" aria-label="네이버 부동산" @click="openAskLocal(g.key, r, 'naver')">N</button></span></span>
              </div>
              <div class="al-row al-wide"><input v-model="r.note" class="al-in" placeholder="비고 입력" /></div>
            </div>
          </div>
        </section>
      </template>
      </div>
    </div>

    <ColumnFilterPanel :ctl="colFilter" />
    <ColumnFilterPanel :ctl="condColFilter" />
    <AppToast :visible="!!snapMsg" :text="snapMsg" :tone="snapTone" />
    <AppConfirm :box="confirmBox" @close="confirmBox = null" />

    <Teleport to="body">
      <div v-if="savePrompt" class="adm-snap-veil" @click="savePrompt = false"></div>
      <div v-if="savePrompt" class="adm-save-ask" @click.stop>
        <strong>저장 이름</strong>
        <input
          v-model="saveName"
          class="adm-input"
          placeholder="이름 (비우면 주소로)"
          @keyup.enter="confirmSave"
        />
        <div class="acts">
          <button type="button" class="ghost" @click="savePrompt = false">취소</button>
          <button type="button" class="go" :disabled="snapBusy" @click="confirmSave">저장</button>
        </div>
      </div>

      <div v-if="snapOpen" class="adm-snap-veil" @click="snapOpen = false"></div>
      <div v-if="snapOpen" class="adm-snap-panel" @click.stop>
        <header>
          <strong>저장 목록</strong>
          <span>{{ snapList.length }}건</span>
          <button type="button" @click="snapOpen = false">닫기</button>
        </header>
        <p v-if="snapErr" class="adm-snap-empty err">{{ snapErr }}</p>
        <p v-else-if="snapBusy" class="adm-snap-empty">불러오는 중…</p>
        <p v-else-if="snapList.length === 0" class="adm-snap-empty">저장해 둔 분석이 없습니다.</p>
        <ul v-else>
          <li v-for="snap in snapList" :key="snap.id">
            <button type="button" class="pick" @click="openSnap(snap)">
              <b>{{ snap.label || snap.address }}</b>
              <span>{{ snap.spot }}</span>
              <em>{{ snapWhen(snap.savedAt) }} · 최근 {{ snap.years }}년<template v-if="snap.memo"> · {{ snap.memo }}</template></em>
            </button>
            <button type="button" class="del" aria-label="지우기" @click="askDeleteSnap(snap)">×</button>
          </li>
        </ul>
      </div>
    </Teleport>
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
.adm-acts { margin-left: auto; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.adm-acts .adm-csv { margin-left: 0; }
.adm-print-only { display: none; }
.adm-print-only h2 { margin: 0 0 4px; font-size: 16px; font-weight: 800; }
.adm-print-only p { margin: 0 0 8px; font-size: 12px; color: #374151; }

.adm-body { flex: 1 1 auto; width: 100%; max-width: 1680px; margin: 0 auto; padding: 24px 28px 60px; }
.adm-bar { display: flex; align-items: flex-end; gap: 14px; flex-wrap: wrap; background: #fff; border: 1px solid #e8ecf3; border-radius: 14px; padding: 16px 18px; }
.adm-bar.manual { margin-top: 10px; background: #fbfcff; border-style: dashed; }
.adm-f { display: flex; flex-direction: column; gap: 6px; }
.adm-f.grow { flex: 1 1 auto; }
.adm-f small { font-size: 11px; font-weight: 700; color: #6b7280; display: flex; align-items: baseline; gap: 4px; }
.adm-f small em { font-style: normal; color: #aeb8ca; font-weight: 600; }
.adm-input { width: 240px; box-sizing: border-box; height: 36px; border: 1px solid #dde3ee; border-radius: 9px; background: #fff; padding: 0 11px; font-family: inherit; font-size: 13.5px; color: #111827; }
.adm-input.narrow { width: 160px; }
.adm-input.wide { width: 100%; min-width: 320px; }
.adm-input:focus { outline: none; border-color: #2b6df3; }
.adm-seg { display: inline-flex; gap: 4px; background: #f3f5f9; border-radius: 9px; padding: 3px; }
.adm-seg-btn { border: none; background: transparent; border-radius: 7px; padding: 7px 13px; font-family: inherit; font-size: 12.5px; font-weight: 700; color: #6b7280; cursor: pointer; white-space: nowrap; }
.adm-seg-btn.on { background: #fff; color: #1f3a72; box-shadow: 0 1px 3px rgba(17,24,39,0.1); }
.adm-load { height: 36px; padding: 0 20px; border: none; border-radius: 9px; background: #1f3a72; color: #fff; font-family: inherit; font-size: 13px; font-weight: 800; cursor: pointer; }
.adm-load:hover { background: #16305f; }
.adm-load:disabled { background: #aeb8ca; cursor: default; }
.adm-ghost { border: 1px solid #dde3ee; background: #fff; border-radius: 9px; height: 36px; padding: 0 16px; font-family: inherit; font-size: 12.5px; font-weight: 700; color: #374151; cursor: pointer; }
.adm-ghost:hover { border-color: #b9cdf7; color: #2b6df3; }

/* 아래 칸들과 너무 붙어 있어 한 칸 띄운다 */
.adm-chip-row { margin: 12px 2px 20px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.adm-chip { background: #eef3ff; border-radius: 999px; padding: 5px 12px; font-size: 12px; font-weight: 700; color: #1f3a72; }
.adm-chip.dim { background: #f3f5f9; color: #9ca3af; font-weight: 600; }
.adm-chip.area { background: #f1fbf7; color: #0f7a5e; }
/* 공부상 평형이 아닌 것을 보고 있을 때 — 눈에 띄게 둔다 */
.adm-chip.area.off { background: #fff4e5; color: #9a5b00; }
.adm-chip-btn { border: 1px solid #dde3ee; border-radius: 999px; background: #fff; padding: 5px 11px; font-family: inherit; font-size: 11.5px; font-weight: 700; color: #6b7280; cursor: pointer; }
.adm-chip-btn:hover { border-color: #b9cdf7; color: #2b6df3; }

.adm-msg { margin: 14px 0 0; padding: 11px 14px; border-radius: 10px; font-size: 12.5px; font-weight: 600; }
.adm-msg.err { background: #fdecea; color: #c0392b; }
.adm-msg.warn { background: #fff8e8; color: #8a6400; }

.adm-sum { margin: 18px 0 12px; padding-left: 2px; display: flex; align-items: baseline; gap: 14px; flex-wrap: wrap; font-size: 12.5px; color: #6b7280; }
.adm-sum strong { font-size: 15px; font-weight: 800; color: #111827; }
.adm-sum .dim { color: #9ca3af; }
.adm-sum .list-title { font-size: 15px; font-weight: 800; color: #111827; }
/* 실거래 리스트 접기 — 제목 줄 오른쪽 끝, 글자 없이 꺾쇠만(앱 가격정보 검색리스트와 같은 꼴) */
.adm-sum .list-fold { flex: none; align-self: center; margin-left: auto; display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; padding: 0; border: 1px solid #dde3ee; border-radius: 8px; background: #fff; color: #4b5563; cursor: pointer; }
.adm-sum:has(.list-find) { align-items: center; flex-wrap: nowrap; }
.list-find { flex: 1 1 260px; max-width: 420px; margin-left: auto; display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 12px; border: 1px solid #dde3ee; border-radius: 8px; background: #fff; color: #9ca3af; }
.list-find:focus-within { border-color: #2b6df3; }
.adm-sum .list-find ~ .list-fold { margin-left: 0; }
/* 웹 리스트 머리의 엑셀 단추 (BUG-0006) */
.adm-sum .list-csv { flex: none; align-self: center; height: 30px; padding: 0 12px; border: 1px solid #dde3ee; border-radius: 8px; background: #fff; color: #374151; font: inherit; font-size: 13px; font-weight: 600; white-space: nowrap; cursor: pointer; }
.adm-sum .list-csv:hover:not(:disabled) { border-color: #2b6df3; color: #2b6df3; }
.adm-sum .list-csv:disabled { opacity: .5; cursor: default; }
.adm-sum .list-find ~ .list-csv { margin-left: 0; }
.list-find input { flex: 1; min-width: 0; border: 0; outline: none; background: transparent; font-family: inherit; font-size: 14px; color: #111827; }
.list-find input::placeholder { color: #9aa3b2; }
.list-find input::-webkit-search-cancel-button { display: none; }
.list-find small { flex: none; font-size: 13px; font-weight: 700; color: #2b6df3; }
.list-find button { flex: none; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 50%; background: #eef1f6; font-size: 15px; line-height: 1; color: #6b7280; cursor: pointer; }
.adm-sum .list-fold:hover { border-color: #2b6df3; color: #2b6df3; }
.list-fold svg { transition: transform .2s; }
.list-fold svg.up { transform: rotate(180deg); }
/* 표 바로 위 — 이 표가 어느 자료에서 나왔는지.
   '전체' 알약의 글자 시작선에 맞춘다 (테두리 1 + 안여백 14) */
.adm-sum.under { margin: 0 0 8px; padding-left: 15px; font-size: 12px; }

.adm-kpis { display: grid; gap: 12px; }
/* 세 줄이 같은 네 칸 틀을 쓴다 — 줄이 달라도 세로로 맞아떨어진다 */
.adm-kpis.grid4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.adm-kpis.grid4.nextrow { margin-top: 12px; }
/* 웹 12칸 — 네 칸 세 줄, 줄 사이 12 */
.adm-kpis.case12 + .adm-kpis.case12 { margin-top: 12px; }
.adm-kpis.case12 .adm-kpi strong { line-height: 28px; }
/* 칸 이름 — 11.5 는 작아 보였다 */
.adm-kpis.case12 .adm-kpi small { font-size: 13px; }
.adm-kpis.case12 .adm-kpi strong.ask { font-size: 14px; font-weight: 600; letter-spacing: 0; color: #2b6df3; }
/* 말풍선(InfoTip under=box)이 칸 바로 아래에 뜨도록 칸을 기준 상자로 */
.adm-kpis.case12 .adm-kpi { position: relative; }
.adm-kpis.case12 .adm-kpi.green .adm-kpi-sub { padding-left: 0; }
/* 경매지번 실거래가 묶음 — 손품조사 .adp-mkt-block 처럼 얇은 테두리 상자, 맨 위에 이름 */
.adm-case-block { border: 1px solid #e5e7eb; border-radius: 10px; padding: 14px 16px 16px; background: #fff; }
.adm-case-block-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 12px; font-size: 15px; font-weight: 800; color: #111827; }
.adm-case-block.cond { margin-top: 16px; }
/* 제목 앞 아이콘 — 손품조사 카드 제목 아이콘과 같은 크기 · 색 */
.adm-sise-head { display: flex; align-items: center; padding: 14px 4px 4px; font-size: var(--title-fs, 16px); font-weight: 800; color: #111827; }
.adm-h-ico { flex: none; margin-right: 6px; vertical-align: -2px; color: #2b6df3; }
.adm-case-block.cond .cond-bar { margin: 16px 0 10px; }
/* 범위 글은 길어 한 단계 작게 */
.adm-kpis.case12 .adm-kpi strong.rng { font-size: 16px; }
/* 전용면적범위 — 한 줄로(시작 ~ 끝). 칸을 넘치지 않게 한 단계 더 작게 */
.adm-kpis.case12 .adm-kpi strong.rng.one { font-size: 15px; white-space: nowrap; letter-spacing: -0.3px; }
.rng-sep { font-style: normal; margin: 0 6px; color: #6b7280; }
/* 경매물건 / 유사물건 알약 — 고른 쪽만 파랗게 */
.adm-mode-pills { display: inline-flex; gap: 6px; }
.adm-mode-pill { height: 30px; padding: 0 14px; border: 1px solid #dde3ee; border-radius: 999px; background: #fff; font-family: inherit; font-size: 13px; font-weight: 700; color: #6b7280; cursor: pointer; }
.adm-mode-pill.on { border-color: #2b6df3; background: #eef3ff; color: #2b6df3; }
/* 유사물건 조건 — 시작 ~ 끝 */
.adm-rng { display: inline-flex; align-items: center; gap: 4px; height: 40px; padding: 0 10px; border: 1px solid #dde3ee; border-radius: 8px; background: #fff; font-size: 13px; color: #9aa3b2; box-sizing: border-box; }
.adm-rng small { font-size: 13px; font-weight: 700; color: #374151; margin-right: 4px; }
.adm-rng-in { width: 52px; height: 28px; border: 1px solid #e3e8f0; border-radius: 6px; padding: 0 6px; font-family: inherit; font-size: 13px; color: #111827; text-align: right; box-sizing: border-box; }
.adm-rng-in.date { width: 128px; text-align: left; }
.adm-rng-in:focus { outline: none; border-color: #2b6df3; }
/* 주소 칸 — 글은 왼쪽, 복사 단추는 칸 끝 */
.addr-in { display: flex; align-items: center; gap: 8px; }
.addr-t { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.adm-copy.map-go { font-size: 12px; font-weight: 800; line-height: 1; }
.adm-copy.map-go.naver { color: #03a94d; }   /* 네이버 초록 */
.adm-copy.map-go.planet { color: #2f5bea; }   /* 부동산플래닛 파랑 */
.adm-copy.map-go.naver:hover { border-color: #03a94d; }
.adm-copy.map-go.planet:hover { border-color: #2f5bea; }
.adm-copy { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 22px; padding: 0; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; color: #6b7280; cursor: pointer; }
.adm-copy:hover { border-color: #2b6df3; color: #2b6df3; }
.adm-case-block-head em { font-style: normal; font-size: 13px; font-weight: 400; color: #6b7280; margin-left: 2px; }
/* 세 칸으로 판 폭을 다 쓴다 — 오른쪽 끝을 아래 표 끝선에 */
.adm-kpis.case-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); grid-template-rows: auto auto auto; }
/* 상자 차례(템플릿): 1 공동주택가 · 2 보증보험 전세가 · 3 보증보험 전세가율/갭 · 4 전세 실거래가 · 5 실거래 전세가율/갭 · 6 매매 실거래가 · 7 공시대비율
   1열은 공시 · 매매(그 아래 공시대비율 = 매매 ÷ 공시), 2열은 전세가(추정 위 · 실제 아래), 3열은 전세가율/갭(추정 위 · 실제 아래) */
.adm-kpis.case-grid > :nth-child(1) { grid-column: 1; grid-row: 1; }  /* 공동주택가 */
.adm-kpis.case-grid > :nth-child(2) { grid-column: 2; grid-row: 1; }  /* 보증보험 전세가 */
.adm-kpis.case-grid > :nth-child(3) { grid-column: 3; grid-row: 1; }  /* 보증보험 전세가율 / 갭 */
.adm-kpis.case-grid > :nth-child(6) { grid-column: 1; grid-row: 2; }  /* 매매 실거래가 */
.adm-kpis.case-grid > :nth-child(4) { grid-column: 2; grid-row: 2; }  /* 전세 실거래가 */
.adm-kpis.case-grid > :nth-child(5) { grid-column: 3; grid-row: 2; }  /* 실거래 전세가율 / 갭 */
.adm-kpis.case-grid > :nth-child(7) { grid-column: 1; grid-row: 3; }  /* 공시대비율 */

.adm-kpi { background: #fff; border: 1px solid #e8ecf3; border-radius: 14px; padding: 14px 16px; display: flex; flex-direction: column; gap: 6px; }
.adm-kpi small { font-size: 11.5px; font-weight: 700; color: #6b7280; display: flex; align-items: baseline; gap: 4px; }
.adm-kpi small em { font-style: normal; color: #2b6df3; }
/* 제목 줄에서 두 가지를 가르는 막대 */
.adm-kpi small .adm-bar2 { font-style: normal; color: #c3cbd8; margin: 0 2px; }
/* 제목 줄이 길어져도 칸을 넘지 않게 — 넘치면 줄을 내린다 */
.adm-kpi small { flex-wrap: wrap; row-gap: 2px; }
.adm-kpi strong { font-size: 20px; font-weight: 800; letter-spacing: -0.4px; }
.adm-kpi.blue { background: #f4f8ff; border-color: #dbe6ff; }
.adm-kpi.green { background: #f1fbf7; border-color: #cdeee1; }
.adm-kpi.green2 { background: #f1fbf7; border-color: #cdeee1; }
.adm-kpi-sub { font-size: 11.5px; font-weight: 700; color: #6b7280; }
/* 아직 고르지 않았을 때 — 무엇을 해야 하는지 파랗게 적는다 */
.adm-kpi-sub.ask { color: #2b6df3; }
/* 호수·전용 줄을 입력칸 글자 시작점에 맞춘다 (테두리 1 + 안여백 9) */
.adm-kpi.green .adm-kpi-sub { padding-left: 10px; color: #2b6df3; }
.adm-kpi-input {
  width: 100%; box-sizing: border-box; height: 30px;
  border: 1px solid #dde3ee; border-radius: 8px; background: #fff; padding: 0 9px;
  font-family: inherit; font-size: 19px; font-weight: 800; letter-spacing: -0.4px; color: #111827;
}
.adm-kpi-input:focus { outline: none; border-color: #2b6df3; }
.adm-rate-input {
  width: 34px; border: 1px solid #dde3ee; border-radius: 5px; background: #fff;
  padding: 1px 3px; font-family: inherit; font-size: 11px; font-weight: 700; color: #2b6df3; text-align: right;
}
.adm-rate-input:focus { outline: none; border-color: #2b6df3; }
.adm-gap { font-style: normal; font-size: 13px; font-weight: 700; color: #6b7280; }
/* 전세가 매매를 넘어선 자리 — 숫자부터 붉게 해 위험을 바로 알린다 */
.adm-gap.neg { color: #d0342c; }
.adm-kpi strong.over { color: #d0342c; }
/* 뜻풀이는 말풍선으로 — 칸에는 값과 공식만 둔다 */
.adm-kpi.tipbox { position: relative; }
.adm-tip-btn {
  width: 15px; height: 15px; padding: 0; border-radius: 50%;
  display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid currentColor; background: #fff;
  font-family: inherit; font-size: 10px; font-weight: 800; line-height: 1; cursor: pointer;
}
.adm-tip-btn.bad { color: #d0342c; background: #fdecea; }
.adm-tip-btn.warn { color: #b4740f; background: #fff6e8; }
.adm-tip-btn.ok { color: #6b7280; background: #f3f5f9; }
.adm-tip-btn.low { color: #2b6df3; background: #eef3ff; }
.adm-tip {
  position: absolute; z-index: 40; left: 12px; right: 12px; top: 100%;
  background: #1f2937; color: #f3f4f6; border-radius: 10px; padding: 9px 11px;
  box-shadow: 0 10px 24px rgba(17, 24, 39, 0.22);
}
.adm-tip p { margin: 0 0 4px; font-size: 11.5px; font-weight: 600; line-height: 1.5; }
.adm-tip p:last-child { margin-bottom: 0; }

.adm-tabs { margin: 16px 0 10px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.adm-tab { border: 1px solid #e3e8f0; background: #fff; border-radius: 999px; padding: 7px 14px; font-family: inherit; font-size: 12.5px; font-weight: 700; color: #6b7280; cursor: pointer; }
.adm-tab.on { border-color: #1f3a72; background: #1f3a72; color: #fff; }
.adm-tab.t-buy.on { border-color: #2b6df3; background: #2b6df3; }
.adm-tab.t-jeon.on { border-color: #0f9d7a; background: #0f9d7a; }
.adm-tab.t-wol.on { border-color: #e08a1e; background: #e08a1e; }
.adm-tab-fill { flex: 1 1 auto; }

.adm-table-wrap { background: #fff; border: 1px solid #e8ecf3; border-radius: 14px; overflow: hidden; }
.adm-table { width: 100%; border-collapse: collapse; }
.adm-table th, .adm-table td { border-bottom: 1px solid #eef1f6; border-right: 1px solid #eef1f6; padding: 9px 12px; font-size: 12.5px; text-align: center; white-space: nowrap; }
.adm-table th:last-child, .adm-table td:last-child { border-right: none; }
.adm-table thead th { background: #f7f9fc; color: #374151; font-weight: 700; }
.adm-table tbody tr:last-child td { border-bottom: none; }
.adm-table tbody tr:hover td { background: #fafbfe; }
.adm-table td.n { font-variant-numeric: tabular-nums; }
.adm-table td.n.strong { font-weight: 800; }
.adm-table td.addr { text-align: left; color: #6b7280; }
/* 줄끼리 끝자리를 맞춘다 — 값을 같은 폭 상자에 담아 오른쪽에 붙인다 */
.adm-table td .v { display: inline-block; text-align: right; }
.adm-table td.amt .v { min-width: 150px; }
.adm-table td.area .v { min-width: 92px; }
.adm-table td.floor .v { min-width: 24px; }
.kind { display: inline-block; border-radius: 999px; padding: 3px 9px; font-size: 11px; font-weight: 800; }
.kind.tt-buy { background: #eaf1ff; color: #2b6df3; }
.kind.tt-jeon { background: #e8f7f1; color: #0f9d7a; }
.kind.tt-wol { background: #fff3e2; color: #b4740f; }
.kind.tt-off { background: #eef1f6; color: #8b93a1; }
/* 직거래·계약해제는 시세가 아니다 — 줄째로 흐리게 */
.adm-table tbody tr.off td { color: #aab2c0; }
/* 지금 기준으로 쓰고 있는 줄 — 연한 붉은색으로 칠한다 */
.adm-table tbody tr.picked td { background: #fff0f3; }
.adm-table tbody tr.picked:hover td { background: #ffe6ec; }
/* 고른 매매 줄은 파랑 · 전세 줄은 초록(위 알약 색) — 위 12칸의 그 줄도 같은 색으로 찬다 */
.adm-table tbody tr.picked-sale td { background: #eef4ff; }
.adm-table tbody tr.picked-sale:hover td { background: #e3edff; }
.adm-table tbody tr.picked-jeonse td { background: #ebf8f3; }
.adm-table tbody tr.picked-jeonse:hover td { background: #dff3eb; }
/* 웹 — 줄 색은 더 옅게 하고, 구분 칸 앞 V 표시로 '고른 줄'을 또렷하게 */
.adm-case-in .adm-table tbody tr.picked-sale td { background: #f6f9ff; }
.adm-case-in .adm-table tbody tr.picked-sale:hover td { background: #eef4ff; }
.adm-case-in .adm-table tbody tr.picked-jeonse td { background: #f4fbf8; }
.adm-case-in .adm-table tbody tr.picked-jeonse:hover td { background: #ebf8f3; }
.adm-table td.kd { position: relative; }
.pick-v { position: absolute; left: 6px; top: 50%; width: 16px; height: 16px; transform: translateY(-50%); fill: none; stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round; }
tr.picked-sale .pick-v { stroke: #2b6df3; }
tr.picked-jeonse .pick-v { stroke: #16a34a; }
.adm-kpis.case12.on-sale .adm-kpi { background: #eef4ff; border-color: #d3e1fd; }
.adm-kpis.case12.on-jeonse .adm-kpi { background: #ebf8f3; border-color: #c9eadc; }
.adm-table tbody tr { cursor: pointer; }
.adm-kpi-from {
  font-size: 10.5px; font-weight: 800; color: #6b7280;
  background: #f3f5f9; border-radius: 999px; padding: 2px 8px;
}
/* 표에서 고른 줄과 같은 색 — 어느 거래를 보고 있는지 한눈에 */
.adm-kpi-from.pick { background: #fff0f3; color: #c2185b; }
.adm-ghost.pick { border-color: #f3c6d1; color: #c2185b; }
.adm-foot { margin: 10px 2px 0; font-size: 11.5px; color: #9ca3af; }

@media (max-width: 1100px) { .adm-kpis.grid4 { grid-template-columns: repeat(2, minmax(0, 1fr)); } .adm-kpis.case-grid > * { grid-column: auto !important; grid-row: auto !important; } }
@media (max-width: 760px) {
  .adm-top-in, .adm-body { padding-left: 14px; padding-right: 14px; }
  .adm-f { flex: 1 1 100%; }
  .adm-input, .adm-input.narrow, .adm-input.wide { width: 100%; min-width: 0; }
  .adm-kpis.grid4 { grid-template-columns: minmax(0, 1fr); }
}
</style>

<style>
/* 저장 목록 창 — body 로 옮겨 가므로 scoped 를 쓰지 않는다 */
.adm-snap-veil { position: fixed; inset: 0; z-index: 9998; background: rgba(17, 24, 39, 0.18); }
.adm-snap-panel {
  position: fixed; z-index: 9999; right: 28px; top: 70px; width: 420px; max-height: 76vh;
  background: #fff; border: 1px solid #dfe5ef; border-radius: 14px;
  box-shadow: 0 18px 40px rgba(17, 24, 39, 0.2);
  display: flex; flex-direction: column; overflow: hidden; font-family: inherit; color: #111827;
}
.adm-snap-panel header {
  display: flex; align-items: baseline; gap: 8px; padding: 12px 14px; border-bottom: 1px solid #eef1f6;
}
.adm-snap-panel header strong { font-size: 14px; font-weight: 800; }
.adm-snap-panel header span { font-size: 11.5px; font-weight: 700; color: #9ca3af; }
.adm-snap-panel header button {
  margin-left: auto; border: 1px solid #e3e8f0; border-radius: 8px; background: #fff;
  padding: 4px 10px; font-family: inherit; font-size: 11.5px; font-weight: 700; color: #6b7280; cursor: pointer;
}
.adm-snap-panel ul { list-style: none; margin: 0; padding: 6px; overflow: auto; }
.adm-snap-panel li { display: flex; align-items: stretch; gap: 6px; }
.adm-snap-panel li + li { border-top: 1px solid #f3f5f9; }
.adm-snap-panel .pick {
  flex: 1 1 auto; text-align: left; border: none; background: transparent; cursor: pointer;
  padding: 9px 10px; border-radius: 9px; display: flex; flex-direction: column; gap: 3px; font-family: inherit;
}
.adm-snap-panel .pick:hover { background: #f5f8ff; }
.adm-snap-panel .pick b { font-size: 12.5px; font-weight: 800; color: #111827; }
.adm-snap-panel .pick span { font-size: 11.5px; font-weight: 700; color: #2b6df3; }
.adm-snap-panel .pick em { font-style: normal; font-size: 11px; color: #9ca3af; }
.adm-snap-panel .del {
  flex: 0 0 30px; border: none; background: transparent; color: #c3c9d4; cursor: pointer;
  font-size: 16px; line-height: 1;
}
.adm-snap-panel .del:hover { color: #d0342c; }
.adm-snap-empty { margin: 16px; text-align: center; font-size: 12px; color: #9ca3af; }
.adm-snap-empty.err { color: #c0392b; }
/* 이름을 묻는 작은 창 */
.adm-save-ask {
  position: fixed; z-index: 9999; left: 50%; top: 22vh; transform: translateX(-50%);
  width: 360px; background: #fff; border: 1px solid #dfe5ef; border-radius: 14px;
  box-shadow: 0 18px 40px rgba(17, 24, 39, 0.2);
  padding: 16px; display: flex; flex-direction: column; gap: 10px; font-family: inherit;
}
.adm-save-ask strong { font-size: 13.5px; font-weight: 800; color: #111827; }
.adm-save-ask .adm-input { width: 100%; }
.adm-save-ask .acts { display: flex; gap: 8px; }
.adm-save-ask .acts button {
  flex: 1 1 0; border-radius: 9px; padding: 8px 0;
  font-family: inherit; font-size: 12.5px; font-weight: 700; cursor: pointer;
}
.adm-save-ask .ghost { border: 1px solid #e3e8f0; background: #fff; color: #6b7280; }
.adm-save-ask .go { border: 1px solid #2b6df3; background: #2b6df3; color: #fff; }   /* 웹 저장 단추 통일 — 파랑(2026-11-12 사용자) */
.adm-save-ask .go:hover:not(:disabled) { background: #1f5ad6; border-color: #1f5ad6; }
.adm-acts .adm-csv.adm-save { border-color: #2b6df3; background: #2b6df3; color: #fff; }
.adm-acts .adm-csv.adm-save:hover:not(:disabled) { background: #1f5ad6; border-color: #1f5ad6; }
.adm-acts .adm-csv.adm-save:disabled { border-color: #d5dbe6; background: #fff; color: #9ca3af; cursor: default; }

/* 인쇄 — 고르고 적는 자리는 빼고 숫자만 남긴다 */
@media print {
  .adm-top, .adm-bar, .adm-tabs, .adm-acts, .adm-chip-btn,
  .adm-snap-veil, .adm-snap-panel, .adm-flt, .adm-flt-panel, .adm-flt-veil { display: none !important; }
  .adm-print-only { display: block !important; }
  .adm-shell { background: #fff; }
  .adm-body { padding: 0; max-width: none; }
  .adm-kpi, .adm-table-wrap { break-inside: avoid; box-shadow: none; }
}
/* 시장분석 ④ 호가분석 — 선정물건 ④(손품조사 칸)와 같은 짜임 */
.ask-local { padding-top: 12px !important; }
.al-group + .al-group { margin-top: 16px; }
.al-head { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; }
.al-head .t { font-size: 15px; font-weight: 800; color: #111827; }
.al-note { font-size: 13px; color: #6b7280; }
.al-step { margin-left: auto; display: inline-flex; align-items: center; gap: 2px; height: 26px; padding: 0 6px 0 10px; border: 1px solid #dde3ee; border-radius: 999px; background: #fff; }
.al-step .lab { font-size: 13px; font-weight: 700; color: #374151; margin-right: 4px; }
.al-step button { width: 20px; height: 20px; padding: 0; border: 0; background: none; font-size: 15px; color: #2b6df3; cursor: pointer; }
.al-step button:disabled { color: #c3c9d4; cursor: default; }
.al-table { border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden; background: #fff; }
.al-table + .al-table { margin-top: 8px; }
.al-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
.al-row > * + * { border-left: 1px solid #e5e7eb; }
.al-th > span { display: flex; align-items: center; justify-content: center; height: 30px; background: #f3f6fb; font-size: 14px; font-weight: 700; color: #374151; border-bottom: 1px solid #e5e7eb; }
.al-cell { position: relative; display: flex; align-items: center; justify-content: center; height: 46px; font-size: 14px; color: #111827; }
.al-auto.al-none { color: #9aa3b2; }
.al-wide { grid-template-columns: 1fr; border-top: 1px solid #e5e7eb; }
.al-in, .al-cell input { box-sizing: border-box; width: 100%; height: 46px; padding: 0 12px; border: 0; border-radius: 0; background: transparent; font-family: inherit; font-size: 14px; color: #111827; text-align: center; }
.al-in:focus, .al-cell input:focus { outline: none; box-shadow: inset 0 0 0 2px #2b6df3; }
.al-in::placeholder { color: #9aa3b2; }
.al-in.need::placeholder { color: #dc2626; }
.al-in.al-base::placeholder { color: #111827; }   /* 경매빌라 전용면적 — 검색한 물건 면적이 기본값이라 값처럼 검정(선정물건 ④ 와 같게) */
.al-area em { position: absolute; right: 12px; font-style: normal; font-size: 13px; color: #6b7280; pointer-events: none; }
.al-addr .al-in { text-align: left; padding-right: 72px; }
.al-wide .al-in { text-align: left; padding-left: 14px; }
.al-links { position: absolute; right: 8px; display: inline-flex; gap: 4px; }
</style>
