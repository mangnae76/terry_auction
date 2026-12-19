<script setup lang="ts">
import { courtPillName } from '../utils/auctionSummary';
import { bidUnsetOf } from '../services/confirmedPlan';
import { weekdayLabel } from '../stores/scheduleStore';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { propTypeMark } from '../utils/propertyType';
import { useAuctionStore } from '../stores/auctionStore';
import { useAuthStore } from '../stores/authStore';
import { loadUserPrefs } from '../services/userPrefsRepository';
import type { AuctionDetail, AuctionStatus } from '../types/auction';
import AppMobileHeader from '../components/AppMobileHeader.vue';
import AppMobileBottomNav from '../components/AppMobileBottomNav.vue';
import AppToast from '../components/AppToast.vue';
import AppConfirm from '../components/AppConfirm.vue';
import { ddayText } from '../utils/auctionDates';
import { skipsToday, type ConfirmBox } from '../services/confirmBox';
import { COURT_ST, courtNowOf, type CourtSt } from '../services/courtNext';
import { courtThumbUrl } from '../services/courtDetail';
import { FAV_REMOVE_ASK, favHasWork } from '../services/favRemove';
import { addressParts } from '../utils/addressName';
import { bidStageOf, hasBidResult as hasBidResultShared } from '../utils/stageLabel';
import searchIcon from '../assets/icones/searchs (1).png';
import chevronDownIcon from '../assets/icones/chevron-down (1).png';
import filesIcon from '../assets/icones/files (1).png';
import calendarDaysIcon from '../assets/icones/calendar-days (1).png';

const store = useAuctionStore();
const authStore = useAuthStore();
const route = useRoute();
const router = useRouter();
/** 카드에 보여 줄 주소 — 주소에 건물명이 없는 물건은 정보요약에 적어 둔 이름을 끼워 준다 */
/** 카드 주소를 토막내 색을 입힌다 — 건물명과 호수가 파랗다 (물건상세와 같은 규칙) */
const cardAddressParts = (item: AuctionDetail) =>
  addressParts(item.address ?? '', item.basicSummary?.['sum.buildingName']);

const listCollapsed = ref(false);
const statsCollapsed = ref(false); // 기본은 펴 둔다 — 단계별 건수가 먼저 보여야 한다
// 상태 카드 6개와 아래 필터 줄을 한 번에 접는다 (접을 때 열린 드롭다운도 닫는다)
const toggleStats = () => {
  statsCollapsed.value = !statsCollapsed.value;
  if (statsCollapsed.value) filterOpen.value = '';
};
const searchQuery = ref('');

// 목록에서는 '인천지방법원'처럼 긴 이름 대신 '인천법원'으로 짧게 보여 준다.
// 지원이 붙은 곳('인천지방법원 부천지원')은 지원 이름을 쓴다.
/** '2026-11-12' → '26-11-12' — 카드 줄이 좁아 앞 두 자리를 뗀다 */
/** 적지 않은 값은 하이픈으로 — 아이콘만 덩그러니 남으면 무슨 칸인지 알 수 없다 */
const DASH = '-';
const shortYmd = (raw?: string) => {
  const t = (raw ?? '').trim();
  if (!t) return DASH;
  return /^\d{4}[-./]/.test(t) ? t.slice(2).replace(/[-/]/g, '.') : t;   // 날짜는 점(26.12.15) — 하이픈 아님(2026-12-13 사용자)
};

const shortCourt = (raw?: string) => {
  const name = (raw ?? '').trim();
  if (!name) return DASH;
  const branch = name.match(/([가-힣]+)\s*지원\s*$/);
  if (branch) return `${branch[1]}법원`;
  const m = name.match(/^(.*?)(?:지방|가정|행정|회생)?법원/);
  return m?.[1] ? `${m[1]}법원` : name;
};

const formatWon = (value: number) => {
  if (!Number.isFinite(value) || value <= 0) return '0';
  return Math.round(value).toLocaleString('ko-KR');
};

// 정렬 — 날짜순(기본, 입찰일이 빠른 것부터) / 임장순(임장경로에서 계산한 동선 순서)
const SORT_MODE_KEY = 'wlp.sortMode';
const readSortMode = (): 'reg' | 'route' => {
  try {
    return localStorage.getItem(SORT_MODE_KEY) === 'route' ? 'route' : 'reg';
  } catch {
    return 'reg';
  }
};
const sortMode = ref<'reg' | 'route'>(readSortMode());
// 로그인 뒤 내 설정 DB 값이 들어오면 다시 읽는다(다른 기기에서 고른 정렬) — services/uiPrefSync
const onUiPrefs = () => { const m = readSortMode(); if (m !== sortMode.value) sortMode.value = m; };
window.addEventListener('ui-prefs:loaded', onUiPrefs);
onBeforeUnmount(() => window.removeEventListener('ui-prefs:loaded', onUiPrefs));
// 다른 화면에 갔다 와도 고른 정렬이 유지되게 기기에 적고, 내 설정 DB 에도 맞춘다
watch(sortMode, (mode) => {
  try { localStorage.setItem(SORT_MODE_KEY, mode); } catch { /* 저장 못 해도 화면은 그대로 동작한다 */ }
});
const normAddr = (address: string | undefined) => (address ?? '').replace(/\s+/g, '');
/** 입찰진행 — 단계는 '입찰'이고 입찰상태가 '진행'인 물건 */
const isBidRunning = (item: AuctionDetail) =>
  item.status === '입찰' && (item.bidStatus ?? '').replace(/^입찰/, '') === '진행';
/** 결과가 난 물건 — 낙찰·유찰·취소·매도. 흐름 띠는 '아직 할 일'만 세므로 여기서 뺀다
 *  (목록에는 그대로 남아 카드에 제 상태를 적는다) */
const hasBidResult = hasBidResultShared;
const routeOrder = ref<string[]>([]);
const loadRouteOrder = async () => {
  const prefs = await loadUserPrefs(authStore.uid);
  const draft = prefs?.fieldTripDraft as { orderedStops?: Array<{ address?: string }> } | null | undefined;
  routeOrder.value = (draft?.orderedStops ?? []).map((stop) => normAddr(stop.address)).filter(Boolean);
};
const toggleSortMode = async () => {
  sortMode.value = sortMode.value === 'reg' ? 'route' : 'reg';
  if (sortMode.value === 'route') await loadRouteOrder();
};
onMounted(() => { void loadRouteOrder(); });
watch(() => authStore.uid, () => { void loadRouteOrder(); });

/** 위 탭(진행 · 예정 · 매각 · 종국 · 진행외)만 뺀 나머지 거르기를 다 지난 물건 — 탭 숫자와 목록이 늘 맞는다 */
const tabPool = computed<AuctionDetail[]>(() => {
  const base = store.filteredAuctions
    .filter((item) => !item.id.startsWith('onbid-') && !gone.value.has(item.id))
    .filter((item) => inStgFilter(item, stgFilter.value))
    .filter((item) => !bday.value || String(item.eventDate ?? '').slice(0, 10) === bday.value)
    .filter((item) => {
      if (store.activeStatus !== '입찰') return true;
      return !isBidRunning(item) && !hasBidResult(item);
    });
  const q = searchQuery.value.replace(/\s+/g, '').toLowerCase();
  return !q
    ? base
    : base.filter((item) => {
      const haystack = `${item.caseNumber ?? ''}${item.address ?? ''}${item.courtName ?? ''}`
        .replace(/\s+/g, '')
        .toLowerCase();
      return haystack.includes(q);
    });
});
const displayedAuctions = computed<AuctionDetail[]>(() => {
  const found = tabPool.value.filter((item) => !saleTab.value || saleStOf(item) === saleTab.value);
  // 입찰일이 지난 물건은 어떤 정렬이든 목록 맨 아래로 내린다 — 오늘 볼 것이 위에 있어야 한다
  const dateKey = (raw: string | undefined) => {
    const digits = (raw ?? '').replace(/\D/g, '');
    return digits.length >= 8 ? digits.slice(0, 8) : '99999999';
  };
  const byDate = (a: AuctionDetail, b: AuctionDetail) =>
    dateKey(a.eventDate).localeCompare(dateKey(b.eventDate));
  const pastRank = (item: AuctionDetail) => (bidPassed(item) ? 1 : 0);
  if (sortMode.value !== 'route' || routeOrder.value.length === 0) {
    // 입찰일정순 — 입찰일이 빠른 물건부터, 날짜가 없으면 뒤로
    return [...found].sort((a, b) => pastRank(a) - pastRank(b) || byDate(a, b));
  }
  // 동선에 없는 물건은 뒤로 보내고, 그 안에서는 원래 순서를 지킨다.
  // 지난 물건은 동선 번호와 무관하게 맨 아래, 그 안에서만 날짜순으로 선다.
  const rank = new Map(routeOrder.value.map((address, i) => [address, i]));
  return [...found].sort((a, b) => {
    const past = pastRank(a) - pastRank(b);
    if (past !== 0) return past;
    if (pastRank(a) === 1) return byDate(a, b);
    return (rank.get(normAddr(a.address)) ?? Infinity) - (rank.get(normAddr(b.address)) ?? Infinity);
  });
});

// 입찰일이 지난 물건은 목록에 날짜를 띄우지 않는다
const todayKey = (() => {
  const d = new Date();
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
})();
const bidPassed = (item: AuctionDetail) => {
  const digits = (item.eventDate ?? '').replace(/\D/g, '');
  return digits.length >= 8 && digits.slice(0, 8) < todayKey;
};

/** 매각된 물건의 매각가(법원 매각결과) — 아직이거나 모르면 0 */
const soldOf = (item: AuctionDetail) => (store.courtEnd[item.id]?.label === '매각' ? store.courtEnd[item.id].sold : 0);
/** 감정가 대비 — '(75%)' */
const ofAppr = (item: AuctionDetail, v: number) => (v > 0 && item.metrics.appraisalValue > 0 ? `(${Math.round((v / item.metrics.appraisalValue) * 100)}%)` : '');

/* ===== 위 탭 — 전체 · 진행 · 예정 · 매각 · 종국 · 진행외(2026-12-20 사용자). 나누는 규칙은 services/courtNext 한곳 ===== */
const saleStOf = (item: AuctionDetail): CourtSt => (store.courtNow[item.id] ?? courtNowOf(item, [], [], todayIso())).st;
const SALE_TAB_KEY = 'wlp.saleTab';
const readSaleTab = (): CourtSt | '' => {
  try { const v = localStorage.getItem(SALE_TAB_KEY) as CourtSt; return COURT_ST.includes(v) ? v : ''; } catch { return ''; }
};
const saleTab = ref<CourtSt | ''>(readSaleTab());
const pickSaleTab = (v: CourtSt | '') => {
  saleTab.value = v;
  try { localStorage.setItem(SALE_TAB_KEY, v); } catch { /* 저장 못 해도 화면은 그대로 동작한다 */ }
};
const saleTabs = computed<Array<{ key: CourtSt | ''; label: string; n: number }>>(() => {
  const n: Record<string, number> = {};
  tabPool.value.forEach((item) => { const k = saleStOf(item); n[k] = (n[k] ?? 0) + 1; });
  return [{ key: '', label: '전체', n: tabPool.value.length }, ...COURT_ST.map((k) => ({ key: k, label: k, n: n[k] ?? 0 }))];
});

/** 카드 사진 — 법원 사진 하나(웹 카드와 같은 주소). 실패하면 8초 · 1분 뒤 두 번 더 묻고, 그래도 없으면 '사진 없음' */
const photoOf = (item: AuctionDetail) => { const c = store.courtNow[item.id]; return c?.doc ? courtThumbUrl(c.doc, c.pn, c.shop) : ''; };
const onPhotoError = (evt: Event) => {
  const im = evt.target as HTMLImageElement; const n = Number(im.dataset.r || 0);
  im.style.visibility = 'hidden';
  if (n >= 2) return;
  im.dataset.r = String(n + 1);
  const src = im.src.replace(/&r=\d$/, '');
  window.setTimeout(() => { if (im.isConnected) im.src = `${src}&r=${n + 1}`; }, n ? 60000 : 8000);
};
const onPhotoLoad = (evt: Event) => { (evt.target as HTMLImageElement).style.visibility = ''; };

const goDetail = (id: string) => {
  router.push(`/auctions/${id}`);
};

// 확인창은 한 벌로 쓴다 — 브라우저 기본 confirm 에는 체크상자를 넣을 수 없어 직접 만들었다.
// '오늘 하루 보지 않기'는 종류마다 따로 기억한다(하나를 꺼도 다른 것은 그대로 뜬다).
const confirmBox = ref<ConfirmBox | null>(null);
const askConfirm = (box: ConfirmBox) => {
  if (skipsToday(box.skipKey)) { void box.run(); return; }
  confirmBox.value = box;
};

// 관심물건에서 빼기 — 빨간 하트 하나(2026-12-20 사용자 '하트 누르면 되니까 쓰레기통도 필요 없겠지'). 보관 · 휴지통 · 별 · 골라서 지우기는 뺐다.
// 화면에서 먼저 빼고 저장은 뒤에서 — 저장이 실패하면 되살리고 알린다(웹 unfavItem 과 같다)
const gone = ref<Set<string>>(new Set());
const unfav = (item: AuctionDetail, evt: MouseEvent) => {
  evt.stopPropagation();
  const out = async () => {
    gone.value = new Set([...gone.value, item.id]);
    flashToast('관심물건에서 뺐습니다.', 'success');
    const ok = await store.purgeAuctions([item.id]).then((r) => r.failed.length === 0, () => false);
    if (ok) return;
    gone.value = new Set([...gone.value].filter((id) => id !== item.id));
    flashToast('빼지 못했습니다. 잠시 뒤 다시 해 주세요.', 'error');
  };
  if (favHasWork(item)) askConfirm({ ...FAV_REMOVE_ASK, run: out });
  else void out();
};

// 복사 알림 — 앱 공통 토스트(AppToast)로 띄운다
const toastText = ref('');
const toastTone = ref<'info' | 'success' | 'error'>('success');
const flashToast = (text: string, tone: 'info' | 'success' | 'error' = 'success') => {
  toastTone.value = tone;
  toastText.value = text;
  window.setTimeout(() => { toastText.value = ''; }, 1600);
};
const copyItem = async (item: AuctionDetail, evt: MouseEvent) => {
  evt.stopPropagation();
  try {
    await navigator.clipboard.writeText(item.address);
    flashToast('주소가 복사되었습니다.', 'success');
  } catch {
    flashToast('복사에 실패했습니다.', 'error');
  }
};

/* 하단 필터 — 기본 select는 화면 아래쪽에서 목록이 가려져, 위로 펼쳐지는 목록을 직접 만든다 */
type FilterKey = '' | 'court' | 'type' | 'stg';
const filterOpen = ref<FilterKey>('');
const PROPERTY_TYPE_OPTIONS = ['연립·다세대', '아파트', '다가구', '상가'];
// 드롭다운 옵션 앞에 붙는 작은 그림 — 24x24 좌표의 path만 모아 둔다 ('' 는 '전체')
const TYPE_ICON_PATHS: Record<string, string[]> = {
  '': ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
  아파트: ['M4 21V4h11v17', 'M15 21V10h5v11', 'M3 21h18', 'M7 8h2', 'M11 8h1', 'M7 13h2', 'M11 13h1', 'M7 17h2', 'M11 17h1'],
  '연립·다세대': ['M3 21V9l6-4 6 4v12', 'M15 21V12h5v9', 'M3 21h18', 'M6 12h2', 'M11 12h1', 'M6 16h2', 'M11 16h1'],
  다가구: ['M3 10.5 12 4l9 6.5', 'M5 9.5V21h14V9.5', 'M9.5 21v-6h5v6'],
  상가: ['M3 9h18l-2-5H5L3 9z', 'M5 9v12h14V9', 'M9 21v-6h6v6'],
};
const typeIcon = (opt: string) => TYPE_ICON_PATHS[opt] ?? [];
const toggleFilter = (key: FilterKey) => {
  filterOpen.value = filterOpen.value === key ? '' : key;
};
// 다른 칸(유형 · 법원 · 단계)을 고르면 날짜는 풀린다 — 날짜로 굳지 않게(2026-12-13 사용자)
const pickCourt = (v: string) => { store.setCourt(v); bday.value = ''; filterOpen.value = ''; };
const pickType = (v: string) => { store.setPropertyType(v); bday.value = ''; filterOpen.value = ''; };

// 단계에서 '탈락'을 없앤 뒤 남아 있는 옛 물건들 — 조용히 감추지 않고 알린 뒤 옮긴다
const legacyFailed = computed(() =>
  store.auctions.filter((item) => item.status === '보류' && !item.hidden),
);
const moveLegacyFailedToTrash = async () => {
  const targets = legacyFailed.value;
  if (targets.length === 0) return;
  askConfirm({
    title: `탈락 ${targets.length}건을 휴지통으로 옮기겠습니까?`,
    desc: '휴지통에서 되살릴 수 있습니다. 단계와 적어 둔 내용은 그대로 돌아옵니다.',
    okLabel: '옮기기',
    skipKey: 'wlp.skip.legacyFailed',
    run: async () => {
      await store.hideAuctions(targets.map((item) => item.id));
      flashToast(`${targets.length}건을 휴지통으로 옮겼습니다.`, 'success');
    },
  });
};

/* ===== 웹과 통일(2026-12-13 사용자 시안) — 단계 거르기, 카드 아래 칸, 날짜 달력. 카드의 단계 칩은 뺐다(2026-12-20 사용자) — 바꾸는 것은 물건상세 위 단계 단추 ===== */
/** 낙찰 — 입찰상태가 낙찰 · 매도(웹 stgWon 과 같다) */
const isWon = (item: AuctionDetail) => ['낙찰', '매도'].includes(bidStageOf(item));
/** 단계 거르기 — 전체 · 임장예정 · 임장완료 · 낙찰(거르기 줄의 단계 칸) */
type StgFilter = '' | 'plan' | 'done' | 'won';
const stgFilter = ref<StgFilter>('');
const inStgFilter = (item: AuctionDetail, f: StgFilter) => (f === '' ? true
  : f === 'won' ? isWon(item) : !isWon(item) && item.status === (f === 'plan' ? '임장예정' : '임장완료'));
const STG_FILTERS: Array<[StgFilter, string]> = [['', '전체'], ['plan', '임장예정'], ['done', '임장완료'], ['won', '낙찰']];
const stgText = computed(() => (stgFilter.value ? STG_FILTERS.find(([k]) => k === stgFilter.value)?.[1] : '단계'));
const pickStgFilter = (f: StgFilter) => {
  store.setFilter('전체');
  bday.value = '';
  stgFilter.value = f;
  filterOpen.value = '';
};

/** 카드 아래 여섯 칸 — 누르면 그 물건의 그 화면(웹 사건 카드 '목록 › 권리 › 손품 › 임장 › 입찰 › 낙찰이후', 목록 카드라 첫 칸은 물건) */
const CARD_STEPS: Array<[string, string]> = [['basic', '물건정보'], ['rights', '권리분석'], ['survey', '손품조사'], ['profit', '수익분석'], ['field', '임장조사']];   // 물건 화면 탭 이름 · 차례 그대로(2026-12-13 사용자)   // 앱 탭 이름대로 '수익분석', 낙찰이후는 아래 메인 메뉴에 있어 뺐다(2026-12-13 사용자)
const goStep = (item: AuctionDetail, key: string) => {
  if (key === 'postwin') { void router.push({ path: '/post-win', query: { item: item.id } }); return; }
  void router.push({ path: `/auctions/${item.id}`, query: { tab: key } });
};
/** 임장 옆 점 — 웹과 같다(임장예정 파랑 · 임장완료 초록, 그 밖은 자리만) */
const fieldDot = (item: AuctionDetail) => (item.status === '임장완료' ? 'done' : item.status === '임장예정' ? 'plan' : 'off');

/** 날짜 — 필터 줄 끝 단추 → 작은 달력(매각기일 있는 날 점), 누르면 그날 물건만 · 다시 누르면 풀림(웹 관심물건 날짜 칸과 같다) */
const bday = ref('');
const bdayOpen = ref(false);
const bdayMonth = ref<Date | null>(null);
const bdayPos = ref({ left: 0, top: 0 });
const pad2 = (n: number) => String(n).padStart(2, '0');
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const bdayBase = computed(() => bdayMonth.value ?? (bday.value ? new Date(`${bday.value}T00:00:00`) : new Date()));
const bdayMarks = computed(() => new Set(store.auctions.filter((x) => !x.id.startsWith('onbid-')).map((x) => String(x.eventDate ?? '').slice(0, 10)).filter(Boolean)));
const bdayCells = computed(() => {
  const y = bdayBase.value.getFullYear(); const m = bdayBase.value.getMonth();
  const start = new Date(y, m, 1).getDay(); const days = new Date(y, m + 1, 0).getDate();
  const out: Array<{ d: number; key: string; wd: number } | null> = [];
  for (let i = 0; i < start; i += 1) out.push(null);
  for (let d = 1; d <= days; d += 1) out.push({ d, key: `${y}-${pad2(m + 1)}-${pad2(d)}`, wd: (start + d - 1) % 7 });
  while (out.length < 42) out.push(null);   // 늘 6줄 — 달마다 높이가 바뀌지 않게
  return out;
});
const bdayChipText = computed(() => (bday.value ? `${bday.value.slice(5).replace('-', '.')}(${weekdayLabel(bday.value)})` : '입찰일'));   // 이름은 입찰일(2026-12-13 사용자)
const toggleBday = (evt: MouseEvent) => {
  if (bdayOpen.value) { bdayOpen.value = false; return; }
  const box = (evt.currentTarget as HTMLElement).getBoundingClientRect();
  const width = 300;
  bdayPos.value = { left: Math.max(8, Math.min(box.right - width, window.innerWidth - width - 8)), top: box.bottom + 6 };
  bdayMonth.value = null;
  bdayOpen.value = true;
};
const moveBday = (n: number) => { const b = bdayBase.value; bdayMonth.value = new Date(b.getFullYear(), b.getMonth() + n, 1); };
const pickBday = (key: string) => { bday.value = key && bday.value !== key ? key : ''; bdayOpen.value = false; };

watch(
  () => [route.name, route.query.status] as const,
  ([name, status]) => {
    if (name !== 'auction-watchlist') return;
    store.resetListFilters();
    stgFilter.value = '';
    // 더보기 > 마이페이지에서 ?status=… 로 들어오면 그 단계만 걸러 준다(임장예정 · 임장완료는 위 필터 넷으로)
    if (typeof status === 'string' && status) {
      saleTab.value = '';   // 그 단계 물건이 모두 보이게 — 적어 둔 탭은 그대로 둔다
      if (status === '임장예정' || status === '임장완료') stgFilter.value = status === '임장예정' ? 'plan' : 'done';
      else store.setFilter(status as AuctionStatus | '전체');
    }
  },
  { immediate: true },
);
</script>

<template>
  <section class="wlp-shell">
    <div class="wlp-fixed-top">
      <AppMobileHeader />

      <div class="wlp-search-row">
        <img :src="searchIcon" alt="" class="wlp-search-icon" />
        <input
          v-model="searchQuery"
          type="search"
          class="wlp-search-input"
          placeholder="관심물건 리스트의 주소, 사건명 검색"
          aria-label="관심물건 리스트의 주소, 사건명 검색"
        />
        <button
          type="button"
          class="wlp-search-chev-btn"
          :aria-expanded="!statsCollapsed"
          aria-label="상태 카드·필터 접기"
          @click="toggleStats"
        >
          <img :src="chevronDownIcon" alt="" :class="['wlp-search-chev', { up: statsCollapsed }]" />
        </button>
      </div>

      <div v-if="!statsCollapsed" class="wlp-filter-bar">
        <div class="wlp-filter-cell">
          <button
            type="button"
            :class="['wlp-filter-btn', { on: !!store.selectedPropertyType }]"
            @click="toggleFilter('type')"
          >
            <svg class="wlp-filter-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path v-for="(d, i) in typeIcon(store.selectedPropertyType)" :key="i" :d="d" />
            </svg>
            <span class="wlp-filter-txt">{{ store.selectedPropertyType || '종류' }}</span>
          </button>
          <template v-if="filterOpen === 'type'">
            <div class="wlp-filter-backdrop" @click="filterOpen = ''" />
            <ul class="wlp-filter-pop">
              <li
                :class="['wlp-filter-opt', { on: !store.selectedPropertyType }]"
                @click="pickType('')"
              >
                <svg class="wlp-opt-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path v-for="(d, i) in typeIcon('')" :key="i" :d="d" />
                </svg>
                <span>전체</span>
              </li>
              <li
                v-for="opt in PROPERTY_TYPE_OPTIONS"
                :key="opt"
                :class="['wlp-filter-opt', { on: store.selectedPropertyType === opt }]"
                @click="pickType(opt)"
              >
                <svg class="wlp-opt-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path v-for="(d, i) in typeIcon(opt)" :key="i" :d="d" />
                </svg>
                <span>{{ opt }}</span>
              </li>
            </ul>
          </template>
        </div>
        <div class="wlp-filter-cell">
          <button
            type="button"
            :class="['wlp-filter-btn', { on: store.selectedCourt !== '전체' }]"
            @click="toggleFilter('court')"
          >
            <svg class="wlp-filter-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M3 21h18M12 3 3 9h18L12 3ZM6 9v9M10 9v9M14 9v9M18 9v9" />
            </svg>
            <span class="wlp-filter-txt">{{ store.selectedCourt === '전체' ? '법원' : courtPillName(store.selectedCourt) }}</span>
          </button>
          <template v-if="filterOpen === 'court'">
            <div class="wlp-filter-backdrop" @click="filterOpen = ''" />
            <ul class="wlp-filter-pop">
              <li
                v-for="opt in store.courtOptions"
                :key="opt"
                :class="['wlp-filter-opt', { on: store.selectedCourt === opt }]"
                @click="pickCourt(opt)"
              >{{ opt === '전체' ? '전체' : shortCourt(opt) }}</li>
            </ul>
          </template>
        </div>
        <div class="wlp-filter-cell">
          <button type="button" :class="['wlp-filter-btn', { on: !!stgFilter }]" @click="toggleFilter('stg')">
            <svg class="wlp-filter-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" /></svg>
            <span class="wlp-filter-txt">{{ stgText }}</span>
          </button>
          <template v-if="filterOpen === 'stg'">
            <div class="wlp-filter-backdrop" @click="filterOpen = ''" />
            <ul class="wlp-filter-pop">
              <li v-for="[k, t] in STG_FILTERS" :key="k" :class="['wlp-filter-opt', { on: stgFilter === k }]" @click="pickStgFilter(k)">{{ t }}</li>
            </ul>
          </template>
        </div>
        <div class="wlp-filter-cell sort">
          <button
            type="button"
            :class="['wlp-sort-btn', { on: sortMode === 'route' }]"
            :title="sortMode === 'route' ? '임장순 (누르면 날짜순)' : '날짜순 (누르면 임장순)'"
            :aria-label="sortMode === 'route' ? '정렬: 임장순. 누르면 날짜순으로 바뀝니다' : '정렬: 날짜순. 누르면 임장순으로 바뀝니다'"
            @click="toggleSortMode"
          >
            <svg class="wlp-sort-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <!-- 임장순은 길 위의 핀, 날짜순은 큰 것부터 줄 세운 모양 -->
              <template v-if="sortMode === 'route'">
                <path d="M12 22s6.5-5.4 6.5-10.5a6.5 6.5 0 1 0-13 0C5.5 16.6 12 22 12 22Z" />
                <circle cx="12" cy="11" r="2.3" />
              </template>
              <template v-else>
                <path d="M4 6h11M4 12h7M4 18h4" />
                <path d="M18.5 4v15M18.5 19l-2.5-2.6M18.5 19l2.5-2.6" />
              </template>
            </svg>
            <span>{{ sortMode === 'route' ? '임장순' : '날짜순' }}</span>
          </button>
        </div>
        <button type="button" :class="['wlp-bday-btn', { on: !!bday }]" :aria-expanded="bdayOpen" aria-label="입찰일 달력" @click.stop="toggleBday">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M8 3v4M16 3v4M3 10h18" /></svg>{{ bdayChipText }}
        </button>
      </div>

      <!-- 탭 — 전체 · 진행 · 예정 · 매각 · 종국 · 진행외(2026-12-20 사용자). 숫자는 위 거르기까지 지난 건수 -->
      <div v-if="!statsCollapsed" class="wlp-sale-tabs" role="tablist" aria-label="매각 상태">
        <button v-for="t in saleTabs" :key="t.key" type="button" role="tab" :aria-selected="saleTab === t.key" :class="{ on: saleTab === t.key }" @click="pickSaleTab(t.key)">{{ t.label }}<em>{{ t.n }}</em></button>
      </div>

      <p v-if="legacyFailed.length > 0" class="wlp-legacy-note">
        단계에서 <strong>탈락</strong>을 없앴습니다 — 남아 있는 {{ legacyFailed.length }}건
        <button type="button" @click="moveLegacyFailedToTrash">휴지통으로 옮기기</button>
      </p>
    </div>

    <button type="button" class="wlp-fab" @click="router.push('/auctions/import')">
      <span class="wlp-fab-plus">+</span> 관심물건등록
    </button>

    <div class="wlp-list-scroll">
      <p v-if="store.storageWarning" class="wlp-warning">{{ store.storageWarning }}</p>
      <article
        v-for="item in displayedAuctions"
        :key="item.id"
        :class="['wlp-card', { 'wlp-card-compact': listCollapsed }]"
        @click="goDetail(item.id)"
      >
        <div class="wlp-card-top">
          <div class="wlp-card-meta">
            <span class="wlp-meta-date">
              <img :src="calendarDaysIcon" alt="" class="wlp-meta-date-icon" />
              {{ shortYmd(item.eventDate) }}<span v-if="item.eventDate && weekdayLabel(item.eventDate)" class="wlp-meta-dow">({{ weekdayLabel(item.eventDate) }})</span>
            </span>
            <span class="wlp-meta-court">{{ shortCourt(item.courtName) }}</span>
            <span class="wlp-meta-case">{{ item.caseNumber || DASH }}</span>
            <!-- 매각기일 D-day — 사건번호 바로 옆(웹 목록과 같은 글) -->
            <em v-if="ddayText(item.eventDate)" :class="['wlp-meta-dday', { sold: store.courtEnd[item.id]?.label === '매각' }]">{{ store.courtEnd[item.id]?.label || ddayText(item.eventDate) }}</em>
          </div>
          <div class="wlp-card-actions">
            <button type="button" class="wlp-card-icon" aria-label="주소복사" title="주소복사" @click="copyItem(item, $event)">
              <img :src="filesIcon" alt="" />
            </button>
            <button type="button" class="wlp-card-icon wlp-card-heart" aria-label="관심물건에서 빼기" @click="unfav(item, $event)">
              <svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z" /></svg>
            </button>
          </div>
        </div>

        <h3 v-if="!listCollapsed" class="wlp-address">
          <span v-if="propTypeMark(item.propertyType)" class="wlp-type-mark">{{ propTypeMark(item.propertyType) }}</span><span>{{ cardAddressParts(item).before
        }}<b v-if="cardAddressParts(item).name" class="wlp-addr-name">{{ cardAddressParts(item).name }}</b
        >{{ cardAddressParts(item).mid
        }}<b v-if="cardAddressParts(item).unit" class="wlp-addr-name">{{ cardAddressParts(item).unit }}</b></span>
        </h3>

        <!-- 사진(왼쪽) + 값(오른쪽 끝 맞춤) — 2026-12-20 사용자 '앱도 사진을 넣고' -->
        <div v-if="!listCollapsed" class="wlp-body">
          <div class="wlp-photo">
            <span>사진 없음</span>
            <img v-if="photoOf(item)" :key="photoOf(item)" :src="photoOf(item)" alt="" loading="lazy" decoding="async" @error="onPhotoError" @load="onPhotoLoad" />
          </div>
          <ul class="wlp-vals">
            <li><span>감정가</span><b v-if="item.metrics.appraisalValue > 0">{{ formatWon(item.metrics.appraisalValue) }}<i>원</i></b><b v-else class="none">{{ DASH }}</b></li>
            <li><span>{{ item.auctionRound ? `${item.auctionRound} ` : '' }}최저가 <small>{{ ofAppr(item, item.metrics.minimumBidValue) }}</small></span><b v-if="item.metrics.minimumBidValue > 0">{{ formatWon(item.metrics.minimumBidValue) }}<i>원</i></b><b v-else class="none">{{ DASH }}</b></li>
            <!-- 등록 때 최저가 기본값 그대로(손대지 않음)면 '산정 전' — 정한 값처럼 보이지 않게(2026-12-14 사용자) -->
            <li class="mine"><span>입찰가</span><b v-if="bidUnsetOf(item)" class="none">산정 전</b><b v-else-if="item.metrics.myBidValue > 0">{{ formatWon(item.metrics.myBidValue) }}<i>원</i></b><b v-else class="none">{{ DASH }}</b></li>
            <li v-if="soldOf(item) > 0" class="sold"><span>매각가 <small>{{ ofAppr(item, soldOf(item)) }}</small></span><b>{{ formatWon(soldOf(item)) }}<i>원</i></b></li>
          </ul>
        </div>

        <!-- 여섯 칸 — 누르면 그 물건의 그 화면. 임장 옆 점은 임장예정 파랑 · 임장완료 초록(웹과 같다) -->
        <nav v-if="!listCollapsed" class="wlp-nav6" aria-label="이 물건 화면" @click.stop>
          <template v-for="([k, t], i) in CARD_STEPS" :key="k"><span v-if="i > 0" class="wlp-nav-sep" aria-hidden="true">›</span><button type="button" @click.stop="goStep(item, k)">{{ t }}<i v-if="k === 'field'" :class="['wlp-dot', fieldDot(item)]" /></button></template>
        </nav>
      </article>

      <p v-if="displayedAuctions.length === 0 && !store.loading" class="wlp-empty">
        표시할 물건이 없습니다.
      </p>
    </div>

    <!-- 날짜 달력 — 카드 밖(글 위)에 뜬다 -->
    <Teleport to="body">
      <template v-if="bdayOpen">
        <div class="wlp-bid-backdrop" @click.stop="bdayOpen = false" />
        <div class="wlp-bday-pop" role="dialog" aria-label="입찰일 달력" :style="{ left: `${bdayPos.left}px`, top: `${bdayPos.top}px` }" @click.stop>
          <div class="wlp-bday-h">
            <button type="button" aria-label="이전 달" @click="moveBday(-1)">‹</button>
            <b>{{ bdayBase.getFullYear() }}년 {{ bdayBase.getMonth() + 1 }}월</b>
            <button type="button" aria-label="다음 달" @click="moveBday(1)">›</button>
            <button type="button" class="all" @click="pickBday('')">전체보기</button>
          </div>
          <div class="wlp-bday-g">
            <span v-for="(w, i) in ['일', '월', '화', '수', '목', '금', '토']" :key="w" :class="['w', { sun: i === 0, sat: i === 6 }]">{{ w }}</span>
            <template v-for="(c, i) in bdayCells" :key="i">
              <span v-if="!c" class="d" />
              <button
                v-else
                type="button"
                :class="['d', { sun: c.wd === 0, sat: c.wd === 6, m: bdayMarks.has(c.key), sel: bday === c.key, today: c.key === todayIso() }]"
                :disabled="!bdayMarks.has(c.key)"
                @click="pickBday(c.key)"
              >{{ c.d }}</button>
            </template>
          </div>
          <div class="wlp-bday-k"><span><b />입찰일</span><span><i />오늘</span></div>
        </div>
      </template>
    </Teleport>
    <AppConfirm :box="confirmBox" @close="confirmBox = null" />

    <AppMobileBottomNav active="watchlist" />
    <AppToast :visible="!!toastText" :text="toastText" :tone="toastTone" />
  </section>
</template>

<style scoped>
.wlp-shell {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  /* 아래쪽(카드 목록) 바탕 — 물건정보 본문(.adp-shell)과 같은 값 */
  background: #dcdee3;
  overflow: hidden;
  z-index: 100;
}

.wlp-fixed-top {
  flex: 0 0 auto;
  /* 위쪽 — 물건정보 고정 카드(.adp-prop-head)와 같은 값 */
  background: #f1f3f7;
}

/* ===== Top header (blue) ===== */
.wlp-header {
  background: linear-gradient(135deg, #2b6df3 0%, #1f53d6 100%);
  color: #fff;
  padding: 14px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.wlp-brand {
  display: flex;
  align-items: center;
  gap: 10px;
}
.wlp-brand-logo {
  width: 36px;
  height: 36px;
  border-radius: 8px;
  object-fit: contain;
  background: #fff;
  padding: 4px;
}
.wlp-brand-text {
  display: flex;
  flex-direction: column;
  line-height: 1.05;
}
.wlp-brand-text strong {
  font-size: 17px;
  font-weight: 800;
  letter-spacing: 0.4px;
}
.wlp-brand-text span {
  font-size: 11px;
  font-weight: 600;
  opacity: 0.85;
  letter-spacing: 1.2px;
}
.wlp-header-icons {
  display: flex;
  align-items: center;
  gap: 6px;
}
.wlp-icon-btn {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: transparent;
  border: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  color: #fff;
}
.wlp-icon-btn svg { width: 28px; height: 28px; }
.wlp-icon-btn:active {
  background: rgba(255, 255, 255, 0.15);
}

/* ===== Search row ===== */
.wlp-search-row {
  background: #fff;
  margin: 0 0 4px;
  border: none;
  border-bottom: 1px solid #cbd5e1;
  border-radius: 0;
  padding: 8px 14px;
  display: flex;
  align-items: center;
  gap: 10px;
}
.wlp-search-icon { width: 20px; height: 20px; object-fit: contain; flex-shrink: 0; }
.wlp-search-input {
  flex: 1 1 auto;
  border: none;
  outline: none;
  background: transparent;
  font-size: 15px;
  color: #111827;
  min-width: 0;
}
.wlp-search-input::placeholder { color: #9ca3af; }
.wlp-search-chev-btn {
  border: none; background: transparent; cursor: pointer; padding: 4px;
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.wlp-search-chev { width: 16px; height: 16px; object-fit: contain; opacity: 0.7; flex-shrink: 0; transition: transform 0.2s ease; }
.wlp-search-chev.up { transform: rotate(180deg); }

.wlp-collapse {
  /* 왼쪽 끝 — 법원 드롭박스 시작점과 같은 선에 둔다 */
  margin-left: -2px;
  border: none;
  background: transparent;
  cursor: pointer;
  color: #6b7280;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px;
}
.wlp-chev {
  font-size: 18px;
  display: inline-block;
  transition: transform 0.2s ease;
}
.wlp-chev.up { transform: rotate(180deg); }

/* ===== Stats grid (outline cards) ===== */
/* 여섯 칸을 한 줄에 — 390px에서 칸당 약 59px이라 글자·아이콘을 그 폭에 맞춘다 */
/* 단계 띠 — 한 줄에 쭉 늘어놓고 넘치면 가로로 민다 */
.wlp-steps {
  display: flex; align-items: center; justify-content: space-between; gap: 0;
  padding: 2px 5px 9px;   /* 좌우 5px — 필터 줄·카드와 같은 선 */
  overflow: hidden;
}
.wlp-steps::-webkit-scrollbar { display: none; }
.wlp-step {
  flex: 0 1 auto;
  min-width: 0;
  border: none; background: transparent; border-radius: 6px;
  padding: 5px 4px;
  font-family: inherit; font-size: 11.5px; font-weight: 400; line-height: 1.45;
  letter-spacing: -0.5px; white-space: nowrap; cursor: pointer;
  transition: background-color 0.15s, color 0.15s;
}
.wlp-step em { font-style: normal; font-weight: 400; opacity: 0.95; }
.wlp-step.on em { opacity: 0.85; }
/* 고른 단계는 알약으로 채운다 — 글자색이 흰색으로 뒤집힌다.
   흰색은 단계별 색 규칙과 자릿수가 같아 밀리므로 .st-*.on 쪽에 같이 적는다 */
/* 단계가 이어진다는 표시 — 카드의 단계 화살표(▶ 10px)와 같은 모양에 절반 크기 */
.wlp-step-arrow { flex: 0 0 auto; color: #9ca3af; font-size: 4px; margin: 0 -1px; }
/* 웹과 통일(2026-12-13) — 단계 필터 넷 + 줄 끝 날짜 단추 */
.wlp-steps4 { justify-content: flex-start; gap: 6px; }
.wlp-steps4 .wlp-step { padding: 5px 9px; }   /* 넷뿐이라 알약 안쪽을 넓힌다 — 전체 · 낙찰이 빡빡했다(2026-12-13 사용자) */
.wlp-bday-btn { margin-left: auto; display: inline-flex; align-items: center; gap: 3px; box-sizing: border-box; height: 30px; padding: 0 8px; border: 1px solid #e3e8f0; border-radius: 7px; background: #fff; color: #6b7280; font: inherit; font-size: 11.5px; font-weight: 600; letter-spacing: -0.3px; white-space: nowrap; cursor: pointer; }
.wlp-bday-btn.on { border-color: #2b6df3; background: #eef4ff; color: #2b6df3; font-weight: 700; }
.wlp-bday-pop { position: fixed; z-index: 1201; width: 300px; box-sizing: border-box; padding: 10px 12px; background: #fff; border: 1px solid #e3e8f0; border-radius: 12px; box-shadow: 0 10px 28px rgba(15, 23, 42, .2); }
.wlp-bday-h { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.wlp-bday-h b { font-size: 14px; font-weight: 800; color: #111827; }
.wlp-bday-h button { width: 28px; height: 28px; border: 1px solid #e3e8f0; border-radius: 7px; background: #fff; color: #6b7280; font: inherit; font-size: 15px; cursor: pointer; }
.wlp-bday-h button.all { width: auto; margin-left: auto; padding: 0 9px; font-size: 12px; font-weight: 600; }
.wlp-bday-g { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 2px; text-align: center; }
.wlp-bday-g .w { height: 22px; line-height: 22px; font-size: 11px; font-weight: 700; color: #6b7280; }
.wlp-bday-g .d { position: relative; height: 34px; padding: 0; border: 0; border-radius: 8px; background: transparent; color: #111827; font: inherit; font-size: 13px; }
.wlp-bday-g .sun { color: #e03131; } .wlp-bday-g .sat { color: #2b6df3; }
.wlp-bday-g .d:disabled { cursor: default; }
.wlp-bday-g .d.m { background: #f3f6fb; font-weight: 700; cursor: pointer; }
.wlp-bday-g .d.m::after { content: ''; position: absolute; left: 50%; bottom: 3px; width: 5px; height: 5px; margin-left: -2.5px; border-radius: 50%; background: #2b6df3; }
.wlp-bday-g .d.sel { background: #2b6df3; color: #fff; }
.wlp-bday-g .d.sel::after { background: #fff; }
.wlp-bday-g .d.today { box-shadow: inset 0 0 0 1.5px #f07900; }
.wlp-bday-k { display: flex; gap: 12px; margin-top: 6px; font-size: 11px; color: #6b7280; }
.wlp-bday-k b { display: inline-block; width: 6px; height: 6px; margin-right: 4px; border-radius: 50%; background: #2b6df3; vertical-align: 1px; }
.wlp-bday-k i { display: inline-block; width: 7px; height: 7px; margin-right: 4px; border: 1.5px solid #f07900; border-radius: 50%; vertical-align: 0; }
/* 카드 단계 칩(웹 목록 카드와 같은 색) · 메뉴 */
.wlp-address { display: flex; align-items: center; gap: 6px; }
.wlp-address > span:not(.wlp-type-mark) { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.wlp-stg { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 3px; height: 22px; padding: 0 7px; border: 0; border-radius: 6px; background: #f1f3f7; color: #6b7280; font: inherit; font-size: 11px; font-weight: 700; letter-spacing: -0.2px; cursor: pointer; }
.wlp-stg::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.wlp-stg i { font-style: normal; font-size: 8px; opacity: .7; margin-left: auto; }
.wlp-stg { box-sizing: border-box; width: 70px; justify-content: flex-start; }   /* 단계 칩 폭 하나 — '임장예정 ▾'에 맞춰 세로줄 맞춤(2026-12-14 사용자) */
.wlp-stg.plan { background: #eef4ff; color: #2b6df3; }
.wlp-stg.done, .wlp-stg.won { background: #e7f6ee; color: #16a34a; }
.wlp-stg.bid { background: #fff7e6; color: #c08a00; }
.wlp-stg-menu { position: fixed; z-index: 1201; width: 132px; margin: 0; padding: 4px; list-style: none; background: #fff; border: 1px solid #e3e8f0; border-radius: 10px; box-shadow: 0 8px 20px rgba(15, 23, 42, .16); }
.wlp-stg-opt { display: flex; align-items: center; gap: 7px; padding: 8px; border-radius: 6px; font-size: 13px; font-weight: 600; color: #111827; cursor: pointer; }
.wlp-stg-opt i { width: 6px; height: 6px; border-radius: 50%; background: #9aa3b2; }
.wlp-stg-opt.plan i { background: #2b6df3; } .wlp-stg-opt.done i, .wlp-stg-opt.won i { background: #16a34a; }
.wlp-stg-opt.on { background: #eef4ff; }
.wlp-stg-opt b { margin-left: auto; color: #2b6df3; }
/* 여섯 칸 — 웹 사건 카드 단계 탭과 같은 차례 */
.wlp-nav6 { display: flex; justify-content: space-between; align-items: center; margin-top: 8px; padding-top: 6px; border-top: 1px solid #eef1f6; }
.wlp-nav6 button { position: relative; display: inline-flex; align-items: center; gap: 2px; height: 26px; padding: 0 3px; border: 0; border-radius: 6px; background: transparent; color: #374151; font: inherit; font-size: 12.5px; font-weight: 600; white-space: nowrap; cursor: pointer; }
.wlp-nav-sep { color: #c2c8d2; font-size: 13px; }   /* 칸 사이 가운데(사용자 '각 사이의 중앙') */
.wlp-nav6 button:active { background: #eef4ff; color: #2b6df3; }
.wlp-dot { width: 5px; height: 5px; border-radius: 50%; }
.wlp-dot.plan { background: #2b6df3; } .wlp-dot.done { background: #16a34a; } .wlp-dot.off { background: transparent; }

.wlp-step.st-all { color: #64748b; }
.wlp-step.st-all.on { background: #64748b; color: #fff; }
/* 그외 — 흐름에서 내려간 물건. 전체와 한 쌍으로 보이게 같은 회색 계열 */
.wlp-step.st-other { color: #7c8695; }
.wlp-step.st-other.on { background: #7c8695; color: #fff; }
.wlp-step.st-desk { color: #2563eb; }
.wlp-step.st-desk.on { background: #2563eb; color: #fff; }
.wlp-step.st-plan { color: #16a34a; }
.wlp-step.st-plan.on { background: #16a34a; color: #fff; }
.wlp-step.st-visited { color: #15803d; }
.wlp-step.st-visited.on { background: #15803d; color: #fff; }
.wlp-step.st-bid { color: #dda40c; }
.wlp-step.st-bid.on { background: #ca8a04; color: #fff; }
.wlp-step.st-running { color: #dc2626; }
.wlp-step.st-running.on { background: #dc2626; color: #fff; }
@media (max-width: 374px) {
  .wlp-step { font-size: 10.8px; padding: 5px 3px; letter-spacing: -0.7px; }
}
/* ===== List title ===== */
/* '탈락' 단계를 없앤 뒤 남은 물건 안내 — 한 번 옮기면 사라진다 */
.wlp-legacy-note {
  margin: 0 12px 6px; padding: 7px 10px;
  background: #fff7ed; border: 1px solid #fde4c7; border-radius: 8px;
  font-size: 11px; font-weight: 400; color: #b45309; line-height: 1.45;
}
.wlp-legacy-note strong { font-weight: 800; }
/* 손품 일괄 이동 — 안내가 아니라 동작이라 파란 계열로 구분 */
.wlp-legacy-note.plan { background: #f2f7ff; border-color: #c7d7f7; color: #2b6df3; }
.wlp-legacy-note.plan button { border-color: #c7d7f7; color: #2b6df3; }
.wlp-legacy-note button {
  margin-left: 6px; border: 1px solid #f0c694; border-radius: 7px; background: #fff;
  padding: 3px 8px; font-size: 11px; font-weight: 700; color: #b45309; cursor: pointer;
}
.wlp-list-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px 4px;
  font-size: 14px;
  font-weight: 800;
  color: #111827;
}
.wlp-list-title-left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
}
.wlp-list-title-text {
  display: inline-flex; align-items: center; gap: 4px;
  min-width: 0; overflow: hidden; text-overflow: ellipsis;
  font-size: 13.5px; font-weight: 800; color: #111827; white-space: nowrap;
}
/* 하단 메뉴와 같은 별 — PNG를 마스크로 찍어 색만 입힌다 */
.wlp-list-title-ico {
  width: 14px; height: 14px; flex-shrink: 0; display: block;
  background-color: #2a5fbf;
  -webkit-mask: var(--i) center/contain no-repeat;
  mask: var(--i) center/contain no-repeat;
}
.wlp-list-title-drive { width: 20px; height: 20px; object-fit: contain; display: block; }
/* 제목 옆 남은 폭을 네 버튼이 균등 분할한다.
   폭이 모자라면 버튼이 아니라 제목이 먼저 줄어들어 카드 밖으로 밀려나지 않는다. */
.wlp-list-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  margin-left: auto;
}
.wlp-list-actions > * { min-width: 0; }
/* 떠 있는 + 물건등록 — 최초판(a4e8b7b)의 왼쪽 아래 좌표 그대로 */
.wlp-fab {
  position: absolute;
  left: 14px;
  bottom: 116px;
  background: #2b6df3;
  color: #fff;
  border: none;
  border-radius: 999px;
  padding: 11px 18px;
  font-size: 13px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  box-shadow: 0 4px 12px rgba(43, 109, 243, 0.35);
  cursor: pointer;
  z-index: 5;
}
.wlp-fab-plus { font-size: 16px; line-height: 1; font-weight: 900; }
.wlp-restore-btn:disabled { opacity: 0.45; cursor: default; }
/* 드롭다운은 사건번호만 보여 준다 — 자세한 카드는 휴지통 화면으로 */
.wlp-hidden-more {
  width: 100%; margin-top: 4px; padding: 7px 8px;
  border: none; border-top: 1px solid #eef0f5; background: transparent;
  display: flex; align-items: center; justify-content: center; gap: 4px;
  font-size: 11.5px; font-weight: 700; color: #2b6df3; cursor: pointer;
}
.wlp-hidden-more .arr { font-size: 13px; line-height: 1; }
.wlp-hidden-more:active { background: #f6f8fc; }
.wlp-hidden-empty { margin: 0; padding: 18px 8px; text-align: center; font-size: 11.5px; color: #9ca3af; }
/* 정렬 전환 — 날짜순 / 임장순 */
/* 기본(날짜순)은 초록, 임장순으로 바꾸면 파랑 */
.wlp-sort-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 3px;
  box-sizing: border-box; height: 26px;
  border: 1px solid #daefe3; background: #eefaf2; border-radius: 8px;
  padding: 0 8px; font-size: 12px; font-weight: 400; line-height: 1; color: #15803d;
  cursor: pointer; white-space: nowrap;
}
.wlp-sort-btn.on { border-color: #d2e2fb; background: #eaf1ff; color: #2b6df3; }
/* 필터 줄에 놓인 정렬 버튼 — 옆 칸들과 높이·폭을 맞춘다 */
.wlp-filter-cell .wlp-sort-btn { width: 100%; height: 30px; padding: 5px 6px; gap: 2px; line-height: 1.35; }
/* 필터 줄 상자 높이 하나 — 전체 · 법원 · 날짜순 · 보관함 · 휴지통 · 고르기 · 입찰일 모두 30(2026-12-14 사용자 '세로 폭 맞춰') */
.wlp-filter-btn { box-sizing: border-box; height: 30px; }
/* 그림은 글자와 같은 색을 따라간다 (날짜순 초록 → 임장순 파랑) */
.wlp-sort-ico { flex: 0 0 auto; width: 13px; height: 13px; }
/* 누르면 바뀌는 칸이라는 표시 — 오른쪽에 맞바꿈 화살표를 둔다.
   옆 칸들이 펼침 화살표(▼)를 다는 자리와 같아서 '누를 수 있다'가 바로 읽힌다 */
.wlp-filter-cell .wlp-sort-btn {
  position: relative;
  padding-right: 21px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='10' viewBox='0 0 12 10'%3E%3Cpath d='M1 3h9M7.6 0.6 10.4 3 7.6 5.4' fill='none' stroke='%2315803d' stroke-width='1.3' stroke-linecap='round' stroke-linejoin='round'/%3E%3Cpath d='M11 7H2M4.4 4.6 1.6 7 4.4 9.4' fill='none' stroke='%2315803d' stroke-width='1.3' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 6px center;
}
.wlp-filter-cell .wlp-sort-btn.on {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='10' viewBox='0 0 12 10'%3E%3Cpath d='M1 3h9M7.6 0.6 10.4 3 7.6 5.4' fill='none' stroke='%232b6df3' stroke-width='1.3' stroke-linecap='round' stroke-linejoin='round'/%3E%3Cpath d='M11 7H2M4.4 4.6 1.6 7 4.4 9.4' fill='none' stroke='%232b6df3' stroke-width='1.3' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
}
/* 고르기 — 전체삭제와 같은 크기의 네모 단추 */
.wlp-pick-btn {
  display: inline-flex; align-items: center; justify-content: center;
  box-sizing: border-box; height: 30px; width: 28px;
  border: 1px solid #d5dbe6; background: #fff; border-radius: 8px;
  padding: 0; line-height: 1; color: #4b5563; cursor: pointer;
}
.wlp-pick-btn svg { width: 15px; height: 15px; }
.wlp-pick-btn.on { background: #2b6df3; border-color: #2b6df3; color: #fff; }
.wlp-pick-btn:disabled { opacity: 0.35; cursor: default; }
.wlp-pick-btn:active { opacity: 0.55; }
/* 고르기 띠 — 보관함·휴지통 목록의 머리줄과 같은 꼴 */
.wlp-pickbar {
  display: flex; gap: 6px; margin: 0 5px 8px;
  padding: 7px 8px; border: 1px solid #e3e8f0; border-radius: 8px; background: #f7f9fc;
}
.wlp-pickbar button {
  flex: 1 1 0; min-width: 0; white-space: nowrap;
  border: 1px solid #d5dbe6; background: #fff; border-radius: 6px;
  padding: 0 6px; height: 30px; line-height: 1;
  display: inline-flex; align-items: center; justify-content: center;
  font-family: inherit; font-size: 11px; font-weight: 700; color: #374151; cursor: pointer;
}
.wlp-pickbar button.box { background: #fff; border-color: #d5dbe6; color: #374151; }
.wlp-pickbar button.purge { background: #fff; border-color: #f0d2d2; color: #d14343; }
.wlp-pickbar button:disabled { opacity: 0.45; cursor: default; }
/* 고른 카드 — 파란 테두리로 바로 보이게 */
.wlp-card-picked { border-color: #2b6df3 !important; background: #f3f7ff; }
.wlp-card-check { flex: 0 0 auto; width: 16px; height: 16px; margin: 1px 2px 0 0; accent-color: #2b6df3; }

/* 숨긴 물건 드롭다운 */
.wlp-hidden-note { position: relative; display: flex; min-width: 0; }
/* 보관함 × 7 — 숨긴 물건 수 */
.wlp-restore-ico { width: 15px; height: 15px; object-fit: contain; display: block; flex: 0 0 auto; }
.wlp-restore-x { font-style: normal; font-size: 9px; color: #9ca3af; margin: 0 0 0 1px; }
.wlp-hidden-backdrop { position: fixed; inset: 0; z-index: 40; background: rgba(15, 23, 42, 0.45); }
/* 보관함 — 버튼 아래 드롭다운이면 화면 밖으로 밀려나서 가운데 팝업으로 띄운다 */
.wlp-hidden-panel {
  position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%);
  z-index: 50;
  width: min(92vw, 420px);
  max-height: 76vh;
  display: flex; flex-direction: column;
  background: #fff; border: 1px solid #e5e7eb; border-radius: 12px;
  box-shadow: 0 16px 40px rgba(15, 23, 42, 0.28);
  overflow: hidden;
}
.wlp-hidden-title {
  display: flex; align-items: center; gap: 6px; margin: 0;
  padding: 11px 12px; border-bottom: 1px solid #eef1f6;
  font-size: 14px; font-weight: 800; color: #111827;
}
.wlp-hidden-title .x { font-weight: 400; color: #9ca3af; }
.wlp-hidden-title .close {
  margin-left: auto; border: none; background: transparent; cursor: pointer;
  font-size: 22px; line-height: 1; color: #6b7280; padding: 0 2px;
}
/* 사건번호는 굵게, 주소는 아랫줄에 회색으로 — 좁아서 못 보던 것을 다 보여 준다 */
.wlp-hidden-texts { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 auto; }
.wlp-hidden-texts .case { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; color: #111827; }
/* 단계 태그 — 더보기 > 보관함 화면(.trs-stage)과 같은 모양.
   오른쪽 끝에 붙여 '완전삭제' 버튼 끝과 줄을 맞춘다 */
.wlp-hidden-tag {
  flex: 0 0 auto; margin-left: auto; font-style: normal;
  border: 1px solid #6b85f0; background: #dce5ff; color: #3850c2;
  border-radius: 5px; padding: 2px 7px;
  font-size: 9.5px; font-weight: 700; white-space: nowrap;
}
.wlp-hidden-tag.tone-bidding { border-color: #ef6b6b; background: #ffdede; color: #c22e2e; font-weight: 800; }
.wlp-hidden-texts .addr { font-size: 11.5px; font-weight: 400; color: #6b7280; line-height: 1.3; }
/* 휴지통·보관함 목록에서는 건물명·호수를 따로 칠하지 않는다 — 한 줄이 짧아
   가운데만 파랗게 도드라지면 되레 읽기 어렵다 (카드와 물건상세에서는 그대로 파랗다) */
.wlp-hidden-item .addr .wlp-addr-name,
.wlp-hidden-texts .addr .wlp-addr-name { color: inherit; font-weight: inherit; }
.wlp-hidden-head {
  display: flex; gap: 6px; margin: 0; padding: 8px 12px; flex: 0 0 auto;
  border-bottom: 1px solid #eef1f6; background: #fafafa;
}
.wlp-hidden-head button {
  flex: 1 1 0; min-width: 0; white-space: nowrap; border: 1px solid #d5dbe6; background: #fff;
  border-radius: 6px; padding: 0 6px; height: 30px; line-height: 1;
  display: inline-flex; align-items: center; justify-content: center;
  font-family: inherit; font-size: 11px; font-weight: 700; color: #374151; cursor: pointer;
}
.wlp-hidden-head button.apply { background: #2b6df3; border-color: #2b6df3; color: #fff; }
.wlp-hidden-head button.purge { background: #fff; border-color: #f0d2d2; color: #d14343; }
.wlp-hidden-head button.apply:disabled { opacity: 0.45; }
.wlp-hidden-list { list-style: none; margin: 0; padding: 0; flex: 1 1 auto; overflow-y: auto; }
.wlp-hidden-item {
  position: relative;
  display: flex; align-items: flex-start; gap: 8px;
  padding: 9px 12px; border-bottom: 1px solid #f1f3f7; cursor: pointer;
}
.wlp-hidden-item input { margin-top: 2px; flex: 0 0 auto; }
/* 주소 말풍선 — 임장경로 목록과 같은 모양. 드롭다운 밖으로 나와야 해서 화면 기준으로 띄운다 */
.wlp-addr-bubble {
  position: fixed; z-index: 9999;
  /* 주소는 접지 않고 한 줄로 길게 */
  white-space: nowrap; max-width: none;
  background: #111827; color: #fff;
  font-size: 12px; font-weight: 600; line-height: 1.45;
  padding: 7px 10px; border-radius: 8px;
  box-shadow: 0 6px 16px rgba(15, 23, 42, 0.28);
  pointer-events: none;
}
.wlp-addr-bubble::before {
  content: '';
  position: absolute; top: -5px; left: 16px;
  border-left: 5px solid transparent;
  border-right: 5px solid transparent;
  border-bottom: 5px solid #111827;
}

.wlp-hidden-item:last-child { border-bottom: none; }
.wlp-hidden-item .addr {
  flex: 1 1 auto; min-width: 0; font-size: 11.5px; color: #111827;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}

/* 제목 옆에 붙는 '숨긴 물건 N건 · 복원' */
.wlp-hidden-note {
  display: inline-flex; align-items: center;
  margin-left: 0; white-space: nowrap;
}
/* 정렬 버튼(임장경로순)과 같은 크기·글자 */
/* 보관함 — 필터 줄에 들어가며 옆 상자와 같은 규격을 쓴다 */
.wlp-restore-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 3px;
  box-sizing: border-box; height: 30px;
  border: 1px solid #e5e7eb; background: #fff; border-radius: 8px;
  padding: 0 5px; font-size: 12px; font-weight: 400; line-height: 1; color: #111827;
  cursor: pointer; white-space: nowrap;
}
.wlp-restore-btn:active { opacity: 0.55; }
.wlp-list-title-btn {
  border: none; background: transparent; padding: 2px;
  cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
}

/* ===== Scrollable list ===== */
.wlp-list-scroll {
  flex: 1 1 auto;
  overflow-y: auto;
  /* 좌우 5px · 위 8px — 물건정보 본문(.adp-body)과 같은 여백 */
  padding: 8px 5px 220px;
  -webkit-overflow-scrolling: touch;
}
.wlp-warning {
  background: #fef2f2;
  color: #b91c1c;
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 12px;
  margin: 0 0 8px;
}
.wlp-empty {
  text-align: center;
  color: #9ca3af;
  padding: 40px 0;
  font-size: 14px;
}

/* ===== Card ===== */
.wlp-card {
  background: #fff;
  border-radius: 10px;
  padding: 8px;
  /* 줄 간격을 margin 제각각이 아니라 gap 하나로 — 모든 카드가 같은 간격이 된다 */
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 8px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06);
  border: 1px solid #eef0f5;
  cursor: pointer;
  position: relative;
}
.wlp-card-compact {
  padding: 6px 10px;
}
.wlp-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
/* 첫 줄은 무슨 일이 있어도 한 줄 — 줄바꿈을 허용하면 사건번호가 내려가
   카드마다 높이가 달라진다. 좁으면 법원 → 사건번호 차례로 줄임표로 접는다 */
.wlp-card-meta {
  display: flex;
  align-items: center;
  /* 날짜·법원·사건번호 사이는 여백으로 가른다. 날짜에 요일이 붙어 길어져 법원 · 사건번호가 잘렸다 — 글자 · 여백을 조금 줄였다(2026-11-15 사용자, 앱) */
  gap: 4px;
  font-size: 11px;
  letter-spacing: -0.2px;
  color: #4b5563;
  flex-wrap: nowrap;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
}
.wlp-meta-date { color: #111827; font-weight: 700; display: inline-flex; align-items: center; gap: 4px; flex: 0 0 auto; }
/* 법원이 먼저 양보하고(shrink 3), 사건번호는 되도록 지킨다 */
.wlp-price-none { color: #9ca3af; }
.wlp-meta-court { flex: 0 3 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wlp-meta-case { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wlp-meta-date-icon { width: 12px; height: 12px; object-fit: contain; flex-shrink: 0; }
.wlp-meta-dow { margin-left: -4px; }   /* 요일은 날짜에 붙여 쓴다(26.12.15(화), 2026-12-13 사용자) */
.wlp-meta-dday { flex: 0 0 auto; font-style: normal; font-weight: 700; color: #2b6df3; white-space: nowrap; }
.wlp-meta-sep { color: #cbd5e1; flex: 0 0 auto; }
.wlp-card-actions {
  display: inline-flex;
  gap: 3px;   /* 1 → 3 · 아이콘 칸 21 → 24 · 그림 14 → 16 — 아이콘이 작고 서로 붙어 잘못 눌림, D-day 옆 빈자리로 넓힘(2026-12-12 사용자, 앱) */
  align-items: center;
  flex-shrink: 0;
  margin-left: auto;
}
.wlp-card-icon {
  width: 24px;
  height: 30px;
  border: none;
  background: transparent;
  cursor: pointer;
  color: #6b7280;
  display: inline-flex !important;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  padding: 0;
  flex-shrink: 0;
}
.wlp-card-icon img { width: 16px; height: 16px; object-fit: contain; display: block; }
.wlp-card-icon svg { width: 16px; height: 16px; display: block; }
.wlp-card-icon:active { background: #f1f5f9; }
.wlp-card-close { color: #6b7280; }
.wlp-card-heart { width: 28px; color: #e5484d; }   /* 웹 카드 빨간 하트와 같은 색 */
.wlp-card-heart svg { width: 18px; height: 18px; }

.wlp-type-mark {
  display: inline-flex; align-items: center; justify-content: center;
  width: 18px; height: 18px; border-radius: 50%;
  background: #2b6df3; color: #fff;
  font-size: 11px; font-weight: 800; line-height: 1;
  vertical-align: middle;
}
/* 이 알약은 다른 화면으로 넘어간다는 신호 — 선택된 칸에서만 파랗게 */
.wlp-phase-go { margin-left: 4px; font-size: 9px; color: #9ca3af; vertical-align: 1px; }
.wlp-phase-go.on { color: #2b6df3; }

/* 손으로 적어 둔 건물명 — 물건상세 상단 주소와 같은 파랑 */
.wlp-addr-name { color: #2b6df3; font-weight: 800; }
.wlp-address {
  font-size: 12px;   /* 13 → 12 · 자간 조금 — 단지 이름 · 호까지 한 줄에(안산파크푸르지오 잘림, 2026-11-15 사용자, 앱) */
  letter-spacing: -0.45px;
  font-weight: 800;
  color: #111827;
  margin: 0;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 사진 + 값 — 값은 오른쪽 끝에서 '원' 까지 세로로 맞춘다 */
.wlp-body { display: flex; gap: 10px; align-items: stretch; }
.wlp-photo { position: relative; flex: 0 0 104px; min-height: 76px; overflow: hidden; border-radius: 8px; background: #e4e8ef; }
.wlp-photo span { position: absolute; inset: 0; display: grid; place-items: center; font-size: 11px; color: #71717a; }
.wlp-photo img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.wlp-vals { flex: 1 1 auto; min-width: 0; margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; justify-content: space-around; gap: 3px; }
.wlp-vals li { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 12px; line-height: 1.4; color: #6b7280; white-space: nowrap; }
.wlp-vals small { font-size: 11px; color: #6b7280; }
.wlp-vals b { font-size: 13.5px; font-weight: 800; color: #111827; font-variant-numeric: tabular-nums; }
.wlp-vals b i { font-style: normal; font-size: 11px; font-weight: 400; color: #6b7280; margin-left: 1px; }
.wlp-vals .mine b { color: #1d4ed8; }
.wlp-vals b.none { color: #9ca3af; font-weight: 600; font-size: 12px; }   /* '산정 전' — 값처럼 보이지 않게 흐리게 */
.wlp-vals .sold b, .wlp-meta-dday.sold { color: #e03131; }

.wlp-phase-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  flex-wrap: nowrap;
}
.wlp-phase-row .wlp-phase {
  flex: 1 1 0;
  text-align: center;
  padding: 2px 6px;
}
.wlp-phase {
  border: 1.5px solid #cbd5e1;
  background: #fff;
  color: #6b7280;
  border-radius: 999px;
  /* 알약이 다섯 개라 한 단계 작게 — 390px에서 잘리지 않는 치수 */
  padding: 2px 8px;
  font-size: 10px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  line-height: 1.4;
}
.wlp-phase.phase-active {
  border-color: #6b85f0;
  background: #dce5ff;
  color: #3850c2;
}
/* 마지막 알약의 화살표 — 오른쪽 안쪽에 들여 붙인다.
   글자는 알약 한가운데 그대로 — 화살표는 자리를 차지하지 않게 띄워 둔다 */
.wlp-phase-caret {
  position: absolute; right: 6px; top: 50%; transform: translateY(-50%);
  font-style: normal; font-size: 18px; line-height: 1; opacity: 0.85;
}
.wlp-phase-row .wlp-phase:has(.wlp-phase-caret) { position: relative; }

/* 마지막 알약의 메뉴 — 알약 바로 아래, 글 위에 뜬다 */
.wlp-bid-backdrop { position: fixed; inset: 0; z-index: 120; }
.wlp-bid-menu {
  position: fixed; z-index: 121;
  margin: 0; padding: 4px 0; list-style: none; width: 156px;
  background: #fff; border: 1px solid #d1d5db; border-radius: 9px;
  box-shadow: 0 8px 20px rgba(15, 23, 42, 0.16);
}
.wlp-bid-opt {
  padding: 8px 12px; font-size: 12.5px; font-weight: 700; color: #374151;
  cursor: pointer; white-space: nowrap;
}
.wlp-bid-opt:hover { background: #f5f8ff; }
.wlp-bid-opt.on { color: #3850c2; background: #f2f5ff; }
.wlp-bid-opt.hot { color: #c22e2e; }
.wlp-bid-opt.done { color: #2a3f8f; }
.wlp-bid-opt.back { color: #9ca3af; font-weight: 600; }
/* 켜가 바뀌는 자리에 가는 선 하나 */
.wlp-bid-opt.sep { border-top: 1px solid #eef1f6; margin-top: 3px; padding-top: 9px; }

/* 입찰진행 — 옆의 파란 알약(#6b85f0 / #dce5ff / #3850c2)과 같은 농도 구조의 빨강 */
.wlp-phase.phase-bidding {
  border-color: #ef6b6b;
  background: #ffdede;
  color: #c22e2e;
  font-weight: 800;
}
/* 입찰대기·입찰포기 — 회색 알약에 테두리가 보이게 */
.wlp-phase.phase-closed {
  border-color: #cbd5e1; background: #f3f4f6; color: #6b7280; font-weight: 700;
}
.wlp-phase-arrow {
  font-size: 10px;
  color: #cbd5e1;
  flex-shrink: 0;
}
.wlp-phase-arrow.swap { color: #94a3b8; }

/* ===== 매각 상태 탭 ===== */
.wlp-sale-tabs { display: grid; grid-template-columns: repeat(6, auto); justify-content: space-between; margin: 2px 0 0; padding: 0 10px; background: #fff; border-top: 1px solid #e3e8f0; border-bottom: 1px solid #cbd5e1; }
.wlp-sale-tabs button { position: relative; display: inline-flex; align-items: center; justify-content: center; height: 38px; padding: 0 4px; border: 0; border-radius: 0; background: none; color: #6b7280; font: inherit; font-size: 14px; font-weight: 600; white-space: nowrap; cursor: pointer; }
.wlp-sale-tabs em { margin-left: 4px; font-style: normal; font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
.wlp-sale-tabs button.on { color: #2b6df3; }
.wlp-sale-tabs button.on::after { content: ''; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; background: #2b6df3; }

/* ===== Floating + 물건등록 ===== */
/* 관심물건 등록 — 목록 제목 자리에 둔다 */
.wlp-add-btn {
  background: #2b6df3;
  color: #fff;
  border: none;
  /* 전체삭제 버튼과 같은 실루엣 — 높이 26px, 라운드 8px */
  border-radius: 8px;
  box-sizing: border-box;
  height: 26px;
  padding: 0 12px;
  font-size: 12px;
  font-weight: 400;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  white-space: nowrap;
  box-shadow: 0 2px 6px rgba(43, 109, 243, 0.3);
  cursor: pointer;
  z-index: 5;
}

/* ===== Filter bar ===== */
/* 상단 상태 카드 바로 아래로 올린 필터 줄 */
.wlp-filter-bar {
  display: flex;
  align-items: center;
  /* 물건종류 · 법원 · 정렬 · 보관함 · 전체삭제 — 앞 셋이 남는 폭을 나눠 갖는다 */
  background: transparent;
  padding: 3px 5px 4px;   /* 좌우 5px — 아래 카드와 같은 선에 세운다 */
  gap: 5px;   /* 7 → 5 — 물건종류 · 법원 칸에 글이 두세 자는 보이게(2026-11-15 사용자) */
}
.wlp-filter-cell {
  position: relative;
  display: flex;
  flex: 1 1 0;
  min-width: 0;
}
/* 아이콘만 든 칸은 늘어나지 않는다 */
.wlp-filter-cell.fixed { flex: 0 0 auto; }
/* 정렬(날짜순 · 임장순)은 글 폭만 — 남는 폭은 물건종류 · 법원 칸에(글이 두세 자는 보이게, 2026-11-15 사용자) */
.wlp-filter-cell.sort { flex: 0 0 auto; }
.wlp-filter-cell.fixed .wlp-hidden-note { display: flex; }
/* 위로 펼쳐지는 필터 */
.wlp-filter-backdrop { position: fixed; inset: 0; z-index: 40; }
.wlp-filter-pop {
  position: absolute; top: calc(100% + 6px); left: 0; z-index: 50;
  min-width: 100%; max-width: 62vw; max-height: 240px; overflow-y: auto;
  list-style: none; margin: 0; padding: 4px;
  background: #fff; border: 1px solid #e5e7eb; border-radius: 10px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
}
.wlp-filter-opt {
  display: flex; align-items: center; gap: 7px;
  padding: 9px 10px; border-radius: 7px; cursor: pointer;
  font-size: 12.5px; color: #374151; white-space: nowrap;
}
.wlp-opt-ico { flex: 0 0 auto; width: 14px; height: 14px; color: #9ca3af; }
/* 고른 줄은 그림도 같이 물든다 */
.wlp-filter-opt.on .wlp-opt-ico { color: currentColor; }
.wlp-filter-opt.on { color: #2a5fbf; }

/* 바로 아래 자식만 — 안쪽 팝업의 체크박스까지 상자로 그려지면 안 된다 */
.wlp-filter-btn,
.wlp-filter-cell > select,
.wlp-filter-cell > input {
  width: 100%;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 5px 6px;
  font-size: 12px;
  font-weight: 400;
  line-height: 1.35;
  font-family: inherit;
  background: #fff;
  color: #111827;
  appearance: none;
  -webkit-appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath fill='%236b7280' d='M5 6L0 0h10z'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 5px center;
  padding-right: 15px;
}
.wlp-filter-btn {
  display: flex; align-items: center; gap: 5px;
  text-align: left; cursor: pointer; font-weight: 400;
  overflow: hidden;
}
/* 무엇으로 걸러지고 있는지 한눈에 — 고른 칸만 파랗게 띄운다 */
.wlp-filter-btn.on,
.wlp-filter-date input.on {
  border-color: #2a5fbf;
  background-color: #eef3ff;
  color: #2a5fbf;
}
.wlp-filter-btn.on {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath fill='%232a5fbf' d='M5 6L0 0h10z'/%3E%3C/svg%3E");
}
.wlp-filter-btn.on .wlp-filter-ico,
.wlp-filter-ico.on { color: #2a5fbf; }
/* 글자만 줄임표로 자른다 — 아이콘은 줄어들지 않게 */
.wlp-filter-txt { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wlp-filter-ico { flex: 0 0 auto; width: 13px; height: 13px; color: #9ca3af; }
.wlp-filter-date input {
  background-image: none;
  padding-right: 8px;
  padding-left: 28px;   /* 겹쳐 둔 달력 아이콘 자리 */
}
/* input 안에는 아이콘을 넣을 수 없어 칸 위에 얹는다 */
.wlp-filter-date .wlp-filter-ico {
  position: absolute; left: 10px; top: 50%; transform: translateY(-50%);
  pointer-events: none; z-index: 1;
}
/* 날짜 글자는 input 안쪽 pseudo 요소가 그린다 — 옆 칸과 같은 크기로 못 박는다 */
.wlp-filter-date input.on::-webkit-datetime-edit,
.wlp-filter-date input.on::-webkit-datetime-edit-fields-wrapper,
.wlp-filter-date input.on::-webkit-datetime-edit-text,
.wlp-filter-date input.on::-webkit-datetime-edit-year-field,
.wlp-filter-date input.on::-webkit-datetime-edit-month-field,
.wlp-filter-date input.on::-webkit-datetime-edit-day-field {
  color: #2a5fbf;
}
.wlp-filter-date input::-webkit-datetime-edit,
.wlp-filter-date input::-webkit-datetime-edit-fields-wrapper,
.wlp-filter-date input::-webkit-datetime-edit-text,
.wlp-filter-date input::-webkit-datetime-edit-year-field,
.wlp-filter-date input::-webkit-datetime-edit-month-field,
.wlp-filter-date input::-webkit-datetime-edit-day-field {
  font-size: 12px;
  font-weight: 400;
  font-family: inherit;
  color: #111827;
}
/* 날짜가 비었을 때 브라우저가 그리는 '연도-월-일'을 통째로 감춘다 — 우리 '입찰일'과 겹치지 않게.
   이 글자는 color가 아니라 내부 pseudo 요소로 그려져서 opacity로 지워야 한다 */
.wlp-filter-date input.empty { color: transparent; }
.wlp-filter-date input.empty::-webkit-datetime-edit { opacity: 0; }
.wlp-filter-date input.empty::-webkit-datetime-edit-fields-wrapper { opacity: 0; }
/* 옆 칸(법원·지역·물건종류)의 글자와 같은 크기·색 */
.wlp-filter-placeholder {
  position: absolute;
  left: 28px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 12px;
  font-weight: 400;
  line-height: 1.35;
  font-family: inherit;
  color: #111827;
  pointer-events: none;
  padding: 0;
}
/* 왼쪽에 달력 그림을 두었으니 브라우저가 오른쪽에 그리는 것은 치운다.
   (지워도 칸 아무 데나 누르면 달력이 열린다 — openDatePicker가 받는다) */
.wlp-filter-date input::-webkit-calendar-picker-indicator {
  display: none;
  -webkit-appearance: none;
}

/* ===== Bottom nav ===== */
.wlp-bottom-nav {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  background: #fff;
  border-top: 1px solid #eef0f5;
  padding: 6px 0 max(6px, env(safe-area-inset-bottom));
  z-index: 4;
}
.wlp-nav-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  border: none;
  background: transparent;
  font-size: 11px;
  color: #6b7280;
  cursor: pointer;
  padding: 4px 0;
}
.wlp-nav-icon {
  font-size: 18px;
  line-height: 1;
}
.wlp-nav-item.active {
  color: #2b6df3;
  font-weight: 800;
}

@media (max-width: 640px) {
  .wlp-collapse { padding: 2px; }
  .wlp-chev { font-size: 13px; }
  .wlp-list-title {
    padding: 4px 12px 6px;
    font-size: 13px;
  }
  .wlp-search-row { padding: 8px 10px; }
}
/* 360 폭 폰(앱) — 맨 끝에 둬야 위 기본 규칙을 덮는다(2026-11-15 사용자 '잘리지 않을 정도로 · 좁으면 요일 · D-day 빼도') */
@media (max-width: 374px) {
  .wlp-card-meta { gap: 4px; }
  .wlp-meta-dow, .wlp-meta-dday { display: none; }
  .wlp-meta-date-icon { width: 11px; height: 11px; }
  .wlp-address { font-size: 11px; letter-spacing: -0.6px; }
}
/* 폰 폭(앱) — 거르기 줄: 보관함 · 휴지통의 '×'를 빼고 여백을 줄여 물건종류 · 법원 칸에 글이 두세 자 보이게(2026-11-15 사용자) */
@media (max-width: 430px) {
  .wlp-filter-bar { gap: 4px; }
  .wlp-restore-btn { gap: 2px; padding: 0 4px; }
  .wlp-restore-x { display: none; }
  .wlp-filter-cell .wlp-sort-btn { padding: 5px 17px 5px 4px; font-size: 11.5px; background-position: right 4px center; }
}
</style>
