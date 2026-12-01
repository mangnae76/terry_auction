<script setup lang="ts">
import { userMessage } from '../services/userMessage';
import { dealCountTip } from '../services/tipRows';
import SnapChip from '../components/SnapChip.vue';
import InfoTip from '../components/InfoTip.vue';
import UnitText from '../components/UnitText.vue';
import YmCount from '../components/YmCount.vue';
import { useScreenSnapshot } from '../composables/useScreenSnapshot';
import { createMapView, type AreaHandle, type LatLng, type MapView, type PinHandle } from '../services/mapView';
import { dongShapeOf } from '../services/zoning';
import { computed, inject, markRaw, nextTick, onMounted, ref, shallowRef, watch } from 'vue';
import KakaoMapTools from '../components/KakaoMapTools.vue';
import { useRouter } from 'vue-router';
import {
  fetchTradeVolumeStats,
  histAdd,
  histMedian,
  tradeWindowOf,
  type PropertyType,
  type TradeVolumeStat,
} from '../services/publicDataApi';
import { geocodeAddress } from '../services/routeOptimizer';
import { REGION_GROUPS as regionGroups, type DistrictOption } from '../services/regionCodes';


type RankedRow = TradeVolumeStat & {
  rank: number;
  share: number;
  /** 그 동네 매매 평균가 (원) — 금액이 적혀 온 거래만으로 센다 */
  avgPrice: number;
  lat?: number;
  lng?: number;
};

// 차례는 다른 분석 화면(KINDS)과 같게 — 연립다세대 · 아파트 · 오피스텔
const propertyOptions: Array<{ value: PropertyType; label: string }> = [
  { value: 'villa', label: '연립다세대' },
  { value: 'apt', label: '아파트' },
  { value: 'officetel', label: '오피스텔' },
];

const periodOptions = [1, 3, 6, 12];
/** 억·만 단위로 짧게 — '3억 2,500만' */
const shortWon = (won: number): string => {
  if (!Number.isFinite(won) || won <= 0) return '-';
  const eok = Math.floor(won / 100000000);
  const man = Math.round((won % 100000000) / 10000);
  // 억 자리도 천 단위마다 쉼표 — '1,234억 5,678만'
  if (eok > 0) return man > 0 ? `${eok.toLocaleString('ko-KR')}억 ${man.toLocaleString('ko-KR')}만` : `${eok.toLocaleString('ko-KR')}억`;
  return `${man.toLocaleString('ko-KR')}만`;
};
/** 웹 시장분석 › 거래량 랭킹에 띄웠는가 — 웹(shared.entry.js)이 넣어 준다. 분석 도구에서는 false */
const webEmbed = inject<boolean>('webEmbed', false);
/** 웹 지역분석 › 지도 탭에 들어갈 때 — 고르는 칸은 지역분석 것을 쓰고, 조회(run)가 늘 때마다 같은 조건으로 받아 그린다.
 *  지도에서 동을 누르면 pick-dong 으로 지역분석에 알린다 */
/** from · to — 지역분석의 조회 기간(YYYY-MM-DD). 주면 지도도 같은 날짜 범위로 센다 */
type EmbedFilter = { sido: string; district: string; dong: string; kind: PropertyType; deal: 'sale' | 'rent'; months: number; from?: string; to?: string };
/** chip — 지역분석에 붙어 쓸 때 지역분석의 저장 칩(저장된 자료 · 방금 받아 저장)을 받아 그대로 보인다 */
const props = defineProps<{ embed?: EmbedFilter | null; run?: number; chip?: { tone: string; text: string } | null }>();
const emit = defineEmits<{ (e: 'pick-dong', dong: string): void }>();
/** 고르는 칸을 옮겨 넣을 왼쪽 판 자리 — 화면마다 다른 이름을 써서, 같은 화면이 둘 떠도 칸이 한 판에 두 벌 들어가지 않게 */
const filterSlotId = `tsp-filter-slot-${Math.random().toString(36).slice(2, 8)}`;
const router = useRouter();
const selectedSido = ref('');
const selectedDistrict = ref('');
const selectedPropertyType = ref<PropertyType>('villa');
/** 기간은 고르고 들어가게 둔다 — 빈 값이면 아직 안 골랐다는 뜻이다 */
const selectedPeriod = ref(0);
/** 랭킹은 늘 다섯 줄 — 고르는 메뉴를 두지 않는다.
 *  더 아래가 궁금하면 읍·면·동을 골라 그 동이 몇 등인지 바로 본다. */
const TOP_N = 5;
const progress = ref<{ done: number; total: number } | null>(null);
const loading = ref(false);
const message = ref('');
const rows = ref<TradeVolumeStat[]>([]);
const totalCount = ref(0);
const sourceSummary = ref('');
const lastLoadedLabel = ref('');
const lastLoadedAt = ref('');
const selectedRegion = ref<string | null>(null);
/** 읍·면·동 — 고르면 그 동에 눈을 맞춘다. 통계 정보도 그 동 것으로 바뀐다 */
const selectedDong = ref('');
/** 검색 전에도 고를 수 있게, 시군구를 고르면 석 달치를 미리 훑어 이름만 모아 둔다 */
const peekDongs = ref<string[]>([]);
const peeking = ref(false);
const dongOptions = computed(() => (rows.value.length > 0 ? rows.value.map((r) => r.region) : peekDongs.value));
const geocodedCoords = ref<Map<string, { lat: number; lng: number }>>(new Map());

// 지도 — 카카오맵(못 열면 브이월드). services/mapView 한 벌로 그린다
let mv: MapView | null = null;
let mvP: Promise<void> | null = null;
const markerByRegion = new Map<string, { pin: PinHandle; at: LatLng }>();

const ALL_DISTRICTS: DistrictOption = { label: '전체', lawdCode: 'ALL' };

// 전국 훑기는 쓰지 않는다 — 시·도를 고르는 것으로 시작한다
const sidoOptions = computed(() => regionGroups.map((g) => g.sido));
const baseDistricts = computed(
  () => regionGroups.find((item) => item.sido === selectedSido.value)?.districts ?? [],
);
const districtOptions = computed<DistrictOption[]>(() =>
  (selectedSido.value ? [ALL_DISTRICTS, ...baseDistricts.value] : []),
);
const isAllDistricts = computed(() => selectedDistrict.value === ALL_DISTRICTS.label);
const selectedDistrictOption = computed(
  () =>
    districtOptions.value.find((item) => item.label === selectedDistrict.value) ??
    districtOptions.value[0],
);
const selectedLawdCode = computed(() => selectedDistrictOption.value?.lawdCode ?? '');
const selectedKeyword = computed(() =>
  [selectedSido.value, selectedDistrict.value].filter(Boolean).join(' '),
);

const allRankedRows = computed<RankedRow[]>(() => {
  const sum = rows.value.reduce((acc, r) => acc + r.count, 0);
  return rows.value.map((row, idx) => {
    const coord = geocodedCoords.value.get(row.region);
    return {
      ...row,
      rank: idx + 1,
      share: sum > 0 ? (row.count / sum) * 100 : 0,
      avgPrice: row.priceCount > 0 ? row.priceSum / row.priceCount : 0,
      lat: coord?.lat,
      lng: coord?.lng,
    };
  });
});

const countText = (row: RankedRow) => Math.round(rankMotion ? (shownCount.value[row.region] ?? row.count) : row.count).toLocaleString();

/** 통계 정보 — 동을 고르면 그 동 것만, 아니면 받아 온 동을 통째로 센다 */
const statRows = computed(() => (
  selectedRegion.value ? rows.value.filter((r) => r.region === selectedRegion.value) : rows.value
));
const statTotalCount = computed(() => statRows.value.reduce((acc, r) => acc + r.count, 0));
// 총 거래건수 = 정상 + 직거래(계약해제는 없던 거래라 뺀다) — 지역분석 · 수요분석과 같은 셈, ⓘ 에 셈을 적는다
const statDirect = computed(() => statRows.value.reduce((acc, r) => acc + (r.directCount ?? 0), 0));
const statCancel = computed(() => statRows.value.reduce((acc, r) => acc + (r.cancelCount ?? 0), 0));
const statMonths = computed(() => Number(selectedPeriod.value) || 12);
/** 이번 조회의 계약일 범위 — ⓘ 설명에 적는다 */
const statWindow = ref<{ from: string; to: string } | null>(null);
const statTip = computed(() => {
  return dealCountTip({
    normal: statTotalCount.value - statDirect.value, direct: statDirect.value, cancel: statCancel.value,
    months: statMonths.value, from: statWindow.value?.from, to: statWindow.value?.to,
  });
});
const statPriceSum = computed(() => statRows.value.reduce((acc, r) => acc + r.priceSum, 0));
const statPriceCount = computed(() => statRows.value.reduce((acc, r) => acc + r.priceCount, 0));
const statAvgPrice = computed(() => (statPriceCount.value > 0 ? statPriceSum.value / statPriceCount.value : 0));
/** 평당 단가(원/평) — 금액과 전용면적이 다 있는 거래로. ㎡ 단가는 ÷ 3.305785 */
const statUnitSum = computed(() => statRows.value.reduce((acc, r) => acc + (r.unitSum ?? 0), 0));
const statUnitCount = computed(() => statRows.value.reduce((acc, r) => acc + (r.unitCount ?? 0), 0));
const statUnitPrice = computed(() => (statUnitCount.value > 0 ? statUnitSum.value / statUnitCount.value : 0));
const unitOf = (r: TradeVolumeStat) => ((r.unitCount ?? 0) > 0 ? (r.unitSum ?? 0) / (r.unitCount ?? 1) : 0);
/** '1,234만' — 단가는 만 원 단위로 */
const manWon = (won: number) => (won > 0 ? `${Math.round(won / 10000).toLocaleString('ko-KR')}만` : '-');
/** 지금 보고 있는 범위 — '인천광역시 서해구' */
const scopeTitle = computed(() => (
  selectedRegion.value
    ? `${selectedKeyword.value} ${selectedRegion.value}`
    : (selectedKeyword.value || '지역을 고르세요')
));
/** 받아 온 기간 — '최근 1개월' */
const periodText = computed(() => (selectedPeriod.value ? `최근 ${selectedPeriod.value}개월` : ''));
/** 매매 / 전월세 — 웹에서만 고른다(분석 도구는 늘 매매) */
const selectedDealKind = ref<'sale' | 'rent'>('sale');
const DEAL_KINDS = [{ value: 'sale', label: '매매' }, { value: 'rent', label: '전월세' }] as const;
const dealKindLabel = computed(() => (selectedDealKind.value === 'rent' ? '전월세' : '매매'));
/** 평균 금액 이름 — 전월세는 보증금 평균 */
const avgLabel = computed(() => (selectedDealKind.value === 'rent' ? '보증금 평균' : '매매 평균가'));
/** 웹 판 — 검색 아래 결과 줄: 고른 시도 · 시군구 · 읍면동, 그 아래 '최근 12개월 · 연립다세대' */
const pickedPlaceText = computed(() => (
  [selectedSido.value, selectedDistrict.value, selectedDong.value].filter(Boolean).join(' ') || '지역을 고르세요'
));
const kindLabel = computed(
  () => propertyOptions.find((o) => o.value === selectedPropertyType.value)?.label ?? '전체',
);

/** from ~ to(YYYY-MM-DD)가 걸친 달 — 늦은 달부터 */
const monthsBetween = (from: string, to: string): string[] => {
  const list: string[] = [];
  const d = new Date(`${to.slice(0, 7)}-01T00:00:00`);
  const end = new Date(`${from.slice(0, 7)}-01T00:00:00`);
  while (d >= end && list.length < 60) {
    list.push(`${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`);
    d.setMonth(d.getMonth() - 1);
  }
  return list;
};
const buildDealYmdList = (months: number): string[] => {
  const list: string[] = [];
  const base = new Date();
  base.setMonth(base.getMonth() - 1); // previous month as baseline (current month often incomplete)
  for (let i = 0; i < months; i += 1) {
    const d = new Date(base);
    d.setMonth(base.getMonth() - i);
    list.push(
      `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`,
    );
  }
  return list;
};

/** 저장해 둔 화면을 되살리는 중 — 고르는 칸이 바뀌어도 서로 비우지 않는다 */
let restoring = false;
watch(
  () => selectedSido.value,
  () => {
    if (restoring) return;
    selectedDistrict.value = districtOptions.value[0]?.label ?? '';
  },
);
// 메뉴에서 동을 고르면 지도와 통계가 따라오고, 지도에서 누르면 메뉴가 따라온다
watch(selectedDong, (dong) => {
  if (!dong) { selectedRegion.value = null; return; }
  if (selectedRegion.value !== dong) focusRegion(dong);
});
watch(selectedRegion, (region) => { selectedDong.value = region ?? ''; });

// 지역을 바꾸면 고른 동은 푼다. 시군구를 고르면 동 이름을 미리 훑어 둔다
watch(() => `${selectedSido.value}|${selectedDistrict.value}`, async () => {
  if (restoring) return;
  selectedDong.value = '';
  selectedRegion.value = null;
  peekDongs.value = [];
  const district = selectedDistrictOption.value;
  if (!selectedSido.value || !selectedDistrict.value || isAllDistricts.value || !district) return;
  peeking.value = true;
  try {
    const result = await fetchTradeVolumeStats({
      keyword: selectedKeyword.value,
      lawdCode: district.lawdCode,
      dealYmdList: buildDealYmdList(3),
      propertyType: selectedPropertyType.value,
    });
    if (district.lawdCode !== selectedDistrictOption.value?.lawdCode) return;
    peekDongs.value = result.rows.map((r) => r.region);
  } catch {
    peekDongs.value = [];
  } finally {
    peeking.value = false;
  }
});

/** 등수 색 — 다섯 줄만 세우므로 색상환을 큼직하게 건너뛴다.
 *  빨강 → 노랑 → 초록 → 파랑 → 보라. 이웃한 등수가 한눈에 갈린다. */
const RANK_HUES = [0, 45, 135, 215, 285];
const hueOf = (rank: number) => RANK_HUES[(rank - 1) % RANK_HUES.length];
/** 노랑 언저리는 어둡게 깔면 흙빛이 된다 — 색은 그대로 두고 글씨를 검게 쓴다 */
const isPaleHue = (h: number) => h >= 35 && h <= 80;
const paletteColors = (rank: number): [string, string] => {
  // 여섯 등부터는 색을 빼 담담하게 — 지도에 다 찍되 앞 다섯이 먼저 눈에 들어와야 한다
  if (rank > TOP_N) return webEmbed ? ['hsl(215 24% 80%)', 'hsl(215 20% 66%)'] : ['hsl(215 16% 66%)', 'hsl(215 18% 52%)'];
  const h = hueOf(rank);
  // 웹은 채도를 낮춰 차분하게 — 검정 쪽(밝기를 낮춤)이 아니라 흰색 쪽으로 빼야 탁하지 않다. 빨강·노랑·초록·파랑·보라의 차례는 그대로
  if (webEmbed) return [`hsl(${h} 78% 80%)`, `hsl(${h} 66% ${isPaleHue(h) ? 66 : 64}%)`];
  return [`hsl(${h} 88% 58%)`, `hsl(${h} 82% ${isPaleHue(h) ? 50 : 45}%)`];
};
/** 노랑 바탕에서만 글씨를 검게 — 나머지는 흰 글씨가 읽힌다 */
/** 웹은 색을 흰 쪽으로 밝혀 초록 · 연회색 바탕에서도 흰 글씨가 묻힌다 — 그때도 검은 글씨 */
const isLightBadge = (rank: number) => (rank > TOP_N
  ? webEmbed
  : isPaleHue(hueOf(rank)) || (webEmbed && hueOf(rank) >= 100 && hueOf(rank) <= 170));

/** 웹 — 지도 알약에 보일 값 하나: 거래건수 · 평균가 · 평당가 (통계 정보 위 단추로 고른다) */
type PinMetric = 'count' | 'avg' | 'unit';
const pinMetric = ref<PinMetric>('unit');   // 지도는 평당가가 기본(색 진하기 · 큰 글씨) — 2026-12-01 사용자
/** 지도 카드(2026-12-01 사용자) — 위 띠: 순위 · 이름, 큰 글씨: 고른 값(기본 평당가), (아래 줄 바꿈: 큰 글씨 거래건수 · 흰 줄 고른 값). 평 배지는 뺐다(2026-12-01 사용자).
    띠 색은 고른 값의 다섯 단계(진할수록 높다) */
const cardHtml = (o: { rank?: number; name: string; u: { count: number; ps?: number; pc?: number; us?: number; uc?: number}; top?: boolean }) => {
  const v = zoomVal(o.u);
  // 카드 띠는 모두 남색 하나(1등 색으로 통일 — 2026-12-01 사용자). 단계 색은 지도 바닥에만
  const bg = '#1e3a8a';
  const fg = '#fff';
  // 위 띠 큰 글씨는 거래건수, 흰 줄은 고른 값(기본 평당가 · 거래건수를 고르면 평당가) — 2026-12-01 사용자 '위치 바꾸자'
  const big = `${o.u.count.toLocaleString('ko-KR')}건`;
  const unitV = (o.u.uc ?? 0) > 0 ? (o.u.us ?? 0) / (o.u.uc ?? 1) : 0;
  const sub = pinMetric.value === 'avg' ? shortWon(v) : `평 ${manWon(pinMetric.value === 'unit' ? v : unitV)}`;
  return `<div class="trade-map-pin card${o.top ? ' top' : ''}" style="--c:${bg};--t:${fg}">`
    + `<div class="cd-h">${o.rank ? `<i>${o.rank}</i>` : ''}<b>${o.name}</b></div>`
    + `<div class="cd-v">${big}</div><div class="cd-n">${sub}</div></div>`;
};
/** 카드 이름 — 시군구 전체로 조회했을 때 앞의 구 이름은 뗀다(동 이름만) */
const shortName = (region: string) => { const g = guOf(region); return g && region.startsWith(`${g} `) ? region.slice(g.length + 1) : region; };
const makePin = (row: RankedRow) => { const rk = webEmbed ? unitRank.value.get(row.region) : row.rank; return cardHtml({ rank: rk, name: shortName(row.region), u: { count: row.count, ps: row.priceSum, pc: row.priceCount, us: row.unitSum, uc: row.unitCount}, top: !!rk && rk <= TOP_N }); };


/* 지난번에 담은 범위 — 다시 열 때 처음부터 그 범위로 연다. 넓은 기본 화면(줌 11)으로 띄웠다가 동들에 맞춰 확대하면
   '크게 → 툭 줌인'으로 튀고, 지도 조각도 두 번 받아 느렸다(2026-11-03) */
const FIT_KEY = 'tsp.lastFit';
const loadLastFit = (): LatLng[] | null => {
  try { const v = JSON.parse(sessionStorage.getItem(FIT_KEY) || 'null'); return Array.isArray(v) && v.length === 2 ? v : null; } catch { return null; }
};
const saveLastFit = (pts: LatLng[]) => {
  const lats = pts.map((p) => p.lat); const lngs = pts.map((p) => p.lng);
  try { sessionStorage.setItem(FIT_KEY, JSON.stringify([{ lat: Math.min(...lats), lng: Math.min(...lngs) }, { lat: Math.max(...lats), lng: Math.max(...lngs) }])); } catch { /* 그만 */ }
};
/** 지도는 다 그려진 뒤에만 보인다 — 칸 크기 다시 재기 → 동들 범위 맞추기 → 그 범위 지도 조각 다 받기 → 알약까지 올린 뒤 한 번에.
    (지난 범위로 먼저 보여 주면 이번 범위로 다시 맞출 때 툭 튀었다.) 5초가 지나도 덜 되면 그냥 보인다 */
const mapReady = ref(false);
const kTools = shallowRef<{ k: unknown; map: unknown } | null>(null);
let firstFit = true;
const revealMap = () => { mapReady.value = true; };
const ensureMap = async () => {
  await nextTick();
  if (!mvP) {
    const container = document.getElementById('trade-map');
    if (!container) return;
    const last = loadLastFit();   // 감춘 채 지난 범위로 먼저 가 둔다 — 같은 곳이면 그 조각을 다시 받지 않는다
    window.setTimeout(revealMap, 5000);   // 자료가 끝내 안 오면 — 빈 지도라도 보인다
    // 확대·축소 단추는 오른쪽으로 — 왼쪽은 통계 판이 덮는다
    // 웹은 확대 단계를 잘게(0.25) — 동들을 다 담되 한 단계씩 뚝 멀어지지 않게(브이월드일 때)
    // 카카오맵이면 물건분석 가격분석과 같은 지도 도구 막대(로드뷰 · 지적도 · 재기 · 검색 · 학교 · 인쇄)를 붙인다(2026-11-03)
    mvP = createMapView(container, { center: { lat: 37.48, lng: 126.68 }, zoom: 11, zoomControl: 'topright', kakaoTools: true, leaflet: { zoomSnap: webEmbed ? 0.25 : 1 } })
      .then((v) => {
        mv = v; if (v.native) kTools.value = markRaw(v.native); if (last) v.fitPoints(last, webEmbed ? 12 : 40, 14, false);
        // 멀리 보기는 한국 전체까지만(카카오 13단계) — 더 빼면 지도 조각이 없는 빈 바다 · 흰 칸이 보였다(2026-12-01 사용자)
        if (v.native) (v.native.map as unknown as { setMaxLevel: (n: number) => void }).setMaxLevel(MAX_LEVEL);
        if (v.native) { const nat = v.native as unknown as { k: { event: { addListener: (m: unknown, e: string, f: () => void) => void } }; map: { getLevel: () => number } }; nat.k.event.addListener(nat.map, 'zoom_changed', () => { mapLevel.value = nat.map.getLevel(); }); mapLevel.value = nat.map.getLevel(); keepInTiles(v.native); }
      });
  }
  await mvP;
};

/** 오래 두는 동 경계(모양 열쇠 → 손잡이 · 지금 모양새) */
const areaByKey = new Map<string, { h: AreaHandle; sig: string }>();
/** 경계 점 줄이기(더글러스-포커, 약 8m) — 점이 수천 개인 동이 있어 만들 때 · 움직일 때 무거웠다 */
const simplify = (pts: LatLng[], tol = 0.00008): LatLng[] => {
  if (pts.length < 8) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = 1; keep[pts.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!; const A = pts[a]; const B = pts[b];
    const dx = B.lng - A.lng; const dy = B.lat - A.lat; const len = Math.hypot(dx, dy) || 1e-12;
    let far = -1; let fd = 0;
    for (let i = a + 1; i < b; i += 1) { const d = Math.abs(dy * (pts[i].lng - A.lng) - dx * (pts[i].lat - A.lat)) / len; if (d > fd) { fd = d; far = i; } }
    if (far > 0 && fd > tol) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  const out = pts.filter((_, i) => keep[i]);
  return out.length >= 3 ? out : pts;
};
/** 단계 · 들어간 시군구 · 지표가 바뀔 때 — 한 박자 모아 한 번만 그린다(휠로 여러 단계를 넘기면 단계마다 그렸다) */
let redrawT = 0;
const redraw = () => { window.clearTimeout(redrawT); redrawT = window.setTimeout(() => { void drawMap(false); }, 90); };
const drawMap = async (fit = true) => {
  await ensureMap();
  const v = mv;
  if (!v) return;
  v.clear();
  markerByRegion.clear();
  const drawnShapes = new Set<string>();
  const dropAreas = () => { areaByKey.forEach((a, k) => { if (!drawnShapes.has(k)) { a.h.remove(); areaByKey.delete(k); } }); };

  const plotted: LatLng[] = [];
  // 확대 단계에 따라 묶어 그린다(2026-12-01 사용자, 참고 지도와 같은 단계) — 멀리 시도, 중간 시군구, 가까이 읍면동(군의 리는 면으로 묶음).
  // 경계는 동(읍면동) 모양을 그 묶음 값 색으로 채운다 — 같은 경계(군의 리 → 면)는 한 번만
  const mode = zoomUnit.value;
  allRankedRows.value.forEach((row) => {
    if (row.lat == null || row.lng == null) return;
    const at = { lat: row.lat, lng: row.lng };
    const unit = zoomUnits.value.get(unitKeyOf(row.region, mode));
    const shape = dongShapes.value[row.region];
    if (shape && shape.length >= 3) {
      const sk = `${shape[0].lat.toFixed(5)},${shape[0].lng.toFixed(5)},${shape.length}`;
      if (!drawnShapes.has(sk)) {
        drawnShapes.add(sk);
        // 경계는 한 번 만들어 두고 색 · 굵기만 바꾼다 — 단계가 바뀔 때마다 111개를 지우고 새로 만들어 버벅였다(2026-12-01)
        const st = { color: unit ? zoomFill(zoomVal(unit)) : FILL_COLORS[0], weight: mode === 'dong' ? 1 : 0.4, fillOpacity: mode === 'dong' ? 0.6 : 0.7 };
        const sig = `${st.color}|${st.weight}|${st.fillOpacity}`;
        const a = areaByKey.get(sk);
        if (!a) areaByKey.set(sk, { h: v.area(simplify(shape), st), sig });
        else if (a.sig !== sig) { a.h.style(st); a.sig = sig; }
      }
    }
    plotted.push(at);
    // 읍면동 단위에서 리로 묶이지 않은 동은 순위 알약 — 누르면 왼쪽 판이 그 동 것으로 바뀐다
    if (mode !== 'dong' || !unit || unit.merged) return;
    const pin = v.pin(at, {
      className: 'trade-map-marker-wrap',
      html: makePin(row),
      size: [120, 64],
      z: 10,
      onClick: () => { selectedRegion.value = selectedRegion.value === row.region ? null : row.region; },
    });
    markerByRegion.set(row.region, { pin, at });
  });
  // 묶음 이름표 — 동 좌표 가운데, 누르면 그 묶음 범위로 확대(→ 한 단계 아래로 바뀐다)
  {
    zoomUnits.value.forEach((u) => {
      if (!u.pts.length || (mode === 'dong' && !u.merged)) return;
      const at = { lat: u.pts.reduce((a, p) => a + p.lat, 0) / u.pts.length, lng: u.pts.reduce((a, p) => a + p.lng, 0) / u.pts.length };
      v.pin(at, { className: 'trade-map-marker-wrap', html: cardHtml({ rank: unitRank.value.get(u.key), name: mode === 'dong' ? shortName(u.key) : u.key, u }), size: [120, 64], z: 10, onClick: () => { if (mode === 'gu') focusGu.value = u.key; drillTo(u.pts, mode); } });
    });
  }
  dropAreas();   // 이번 조회에 없는 동 경계는 지운다
  void loadShapes();   // 경계를 아직 안 받은 동만 받아 다시 그린다

  if (plotted.length > 0) {
    // 웹 — 동들을 꽉 차게(여백 줄임) 담는다. 처음 한 번은 움직임 없이 바로(감춰 둔 채 맞추고 보인다)
    const first = firstFit; firstFit = false;
    if (first) v.relayout();   // 감춰 둔 사이 칸 크기가 정해졌다 — 처음 잰 크기로 맞추면 나중에 다시 재며 밀렸다
    if (fit || first) { v.fitPoints(plotted, webEmbed ? 12 : 40, 14, first ? false : undefined); saveLastFit(plotted); }
    if (first && !mapReady.value) {
      // 알약은 위에서 다 올렸다 — 이 범위의 지도 조각을 다 받으면 한 번에 보인다(조각이 하나씩 차오르는 모습을 보이지 않는다)
      markSelectedPin();
      await Promise.race([v.tilesReady(), new Promise((r) => window.setTimeout(r, 2500))]);
      revealMap();
    }
  } else if (!mapReady.value && rows.value.length === 0) revealMap();   // 거래가 없으면 빈 지도 — 좌표를 찾는 중이면 계속 감춘다
  markSelectedPin();
};

// 값만 바꿔 그린다 — 지도 위치 · 확대는 그대로
watch(pinMetric, () => { redraw(); });
/** 웹 — 고른 알약은 커지며 파란 테두리가 퍼지고 맨 앞으로, 나머지 알약은 흐리게 */
const markSelectedPin = () => {
  if (!webEmbed) return;
  const sel = selectedRegion.value;
  markerByRegion.forEach((m, region) => {
    const el = m.pin.el()?.querySelector('.trade-map-pin');
    if (!el) return;
    el.classList.toggle('sel', region === sel);
    el.classList.toggle('dim', !!sel && region !== sel);
    m.pin.setZ(region === sel ? 1000 : 10);
  });
};
watch(selectedRegion, () => { void nextTick(markSelectedPin); });

const focusRegion = (region: string) => {
  selectedRegion.value = region;
  const marker = markerByRegion.get(region);
  if (!marker || !mv) return;
  mv.focus(marker.at, 13);
};
// ===== 확대 단계별 묶음(2026-12-01) — 멀리 시도 → 시군구 → 가까이 읍면동(참고 지도: 1km 막대까지 읍면동 · 2~8km 시군구 · 10km~ 시도) =====
/** 멀리 보기는 한국 전체까지만(카카오 13단계) — 더 빼면 지도 조각이 없는 빈 바다 · 흰 칸이 보였다 */
const MAX_LEVEL = 13;
/** 지도 조각이 있는 범위(카카오) — 이 밖이 화면에 들어오면 빈 바다 · 흰 칸이 보인다 */
const TILE_BOX = { s: 31.5, w: 117.0, n: 43.5, e: 137.0 };
/** 줌아웃은 지도 끝이 안 보이는 데까지만(2026-12-01 사용자: 큰 화면에선 13단계도 끝이 보였다).
 *  확대 단계가 바뀌거나 창 크기가 바뀌면 보이는 범위를 재서, 끝이 보이면 한 단계 당기고 그 단계를 최대로 묶는다.
 *  끌어서 끝이 보이면 범위 안으로 되돌린다 */
const keepInTiles = (native: unknown) => {
  type LL = { getLat: () => number; getLng: () => number };
  const nat = native as { k: { event: { addListener: (m: unknown, e: string, f: () => void) => void }; LatLng: new (a: number, b: number) => unknown }; map: { getLevel: () => number; setLevel: (n: number) => void; setMaxLevel: (n: number) => void; getBounds: () => { getSouthWest: () => LL; getNorthEast: () => LL }; getCenter: () => LL; setCenter: (c: unknown) => void } };
  const out = () => { const b = nat.map.getBounds(); const sw = b.getSouthWest(); const ne = b.getNorthEast(); return { sw, ne, bad: sw.getLat() < TILE_BOX.s || sw.getLng() < TILE_BOX.w || ne.getLat() > TILE_BOX.n || ne.getLng() > TILE_BOX.e }; };
  let busy = false;
  const check = () => {
    if (busy) return; busy = true;
    try {
      let o = out();
      // 보이는 폭 · 높이가 조각 범위보다 크면 — 당긴다(그 단계를 최대로)
      while (o.bad && (o.ne.getLng() - o.sw.getLng() > TILE_BOX.e - TILE_BOX.w || o.ne.getLat() - o.sw.getLat() > TILE_BOX.n - TILE_BOX.s) && nat.map.getLevel() > 6) {
        const lv = nat.map.getLevel() - 1; nat.map.setMaxLevel(lv); nat.map.setLevel(lv); o = out();
      }
      // 범위 밖으로 끌렸으면 — 가운데를 안으로
      if (o.bad) {
        const c = nat.map.getCenter(); const hw = (o.ne.getLng() - o.sw.getLng()) / 2; const hh = (o.ne.getLat() - o.sw.getLat()) / 2;
        const lat = Math.min(TILE_BOX.n - hh, Math.max(TILE_BOX.s + hh, c.getLat())); const lng = Math.min(TILE_BOX.e - hw, Math.max(TILE_BOX.w + hw, c.getLng()));
        if (Math.abs(lat - c.getLat()) > 1e-6 || Math.abs(lng - c.getLng()) > 1e-6) nat.map.setCenter(new nat.k.LatLng(lat, lng));
      }
    } finally { busy = false; }
  };
  nat.k.event.addListener(nat.map, 'idle', check);
  window.addEventListener('resize', () => { nat.map.setMaxLevel(MAX_LEVEL); window.setTimeout(check, 200); });
  window.setTimeout(check, 300);
};
/** 카카오 확대 단계(숫자가 클수록 멀리) — 이 단계 이상이면 그 단위로 묶는다 */
const SIDO_LEVEL = 10;
const GU_LEVEL = 7;
const mapLevel = ref(0);
type ZoomUnitKind = 'sido' | 'gu' | 'dong';
const zoomUnit = computed<ZoomUnitKind>(() => (mapLevel.value >= SIDO_LEVEL ? 'sido' : mapLevel.value >= GU_LEVEL ? 'gu' : 'dong'));
const guOf = (region: string) => (isAllDistricts.value ? baseDistricts.value.find((d) => region.startsWith(`${d.label} `))?.label ?? '' : selectedDistrict.value);
/** 군의 리 → 그 면(마지막 낱말이 '…리'면 뗀다) */
const emdOf = (region: string) => { const t = region.split(' '); return t.length >= 2 && /리$/.test(t[t.length - 1]) ? t.slice(0, -1).join(' ') : region; };
const unitKeyOf = (region: string, kind: ZoomUnitKind) => (kind === 'sido' ? selectedSido.value : kind === 'gu' ? (guOf(region) || region) : emdOf(region));
type V2Unit = { key: string; count: number; ps: number; pc: number; us: number; uc: number; pts: LatLng[]; rows: number; merged: boolean; yh: Record<string, number> };
const zoomUnits = computed(() => {
  const kind = zoomUnit.value;
  const m = new Map<string, V2Unit>();
  allRankedRows.value.forEach((r) => {
    const k = unitKeyOf(r.region, kind);
    const u = m.get(k) ?? { key: k, count: 0, ps: 0, pc: 0, us: 0, uc: 0, pts: [], rows: 0, merged: false, yh: {} };
    u.yh = histAdd(u.yh, r.yearHist);
    u.count += r.count; u.ps += r.priceSum; u.pc += r.priceCount; u.us += r.unitSum ?? 0; u.uc += r.unitCount ?? 0; u.rows += 1;
    if (k !== r.region) u.merged = true;
    if (r.lat != null && r.lng != null) u.pts.push({ lat: r.lat, lng: r.lng });
    m.set(k, u);
  });
  return m;
});
/** 지도와 같이 가는 왼쪽 거래랭킹(2026-12-01 사용자) — 지금 지도 단위(시도 · 시군구 · 읍면동)로 묶어 거래건수 순.
 *  시군구 카드(또는 왼쪽 줄)를 눌러 들어가면 그 시군구 안 동만(focusGu). 휠로 확대 · 축소하면 그 단계 전체 */
const focusGu = ref('');
watch(zoomUnit, (m) => { if (m !== 'dong') focusGu.value = ''; });
const listRows = computed<RankedRow[]>(() => {
  if (!webEmbed) return allRankedRows.value;
  let us = [...zoomUnits.value.values()];
  if (zoomUnit.value === 'dong' && focusGu.value) us = us.filter((u) => guOf(u.key) === focusGu.value);
  us.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key, 'ko'));
  const sum = us.reduce((a, u) => a + u.count, 0);
  return us.map((u, i) => ({
    region: u.key, count: u.count, sources: [], priceSum: u.ps, priceCount: u.pc, unitSum: u.us, unitCount: u.uc, yearHist: u.yh,
    rank: i + 1, share: sum > 0 ? (u.count / sum) * 100 : 0, avgPrice: u.pc > 0 ? u.ps / u.pc : 0,
  }));
});
/** 지도 카드 순위 = 왼쪽 목록 순위(시도 카드는 순위 없음 · 들어간 시군구 밖 동도 없음) */
const unitRank = computed(() => new Map(zoomUnit.value === 'sido' ? [] : listRows.value.map((r) => [r.region, r.rank] as [string, number])));
/** 묶음 안으로 — 그 범위로 맞추고, 맞춘 뒤에도 같은 단위가 보이면 한 단계 안쪽 단위가 보이게 더 다가간다(강화군 · 인천 전체처럼 넓은 곳) */
const drillTo = (pts: LatLng[], kind: ZoomUnitKind) => {
  if (!mv || !pts.length) return;
  mv.fitPoints(pts, 40, 14);
  const nat = kTools.value?.map as unknown as { getLevel: () => number; setLevel: (n: number) => void } | undefined;
  const cap = kind === 'sido' ? SIDO_LEVEL - 1 : kind === 'gu' ? GU_LEVEL - 1 : 0;
  if (!nat || !cap) return;
  const fix = () => { if (nat.getLevel() > cap) nat.setLevel(cap); };
  fix(); window.setTimeout(fix, 350);
};
/** 왼쪽 줄 누르기 — 동(읍면동)은 그 동을 고르고, 묶음(시도 · 시군구 · 리를 묶은 면)은 지도 카드를 누른 것처럼 안으로 */
const pickListRow = (row: RankedRow) => {
  const kind = zoomUnit.value; const u = zoomUnits.value.get(row.region);
  if (!webEmbed || (kind === 'dong' && u && !u.merged)) { focusRegion(row.region); return; }
  if (kind === 'gu') focusGu.value = row.region;
  if (u) drillTo(u.pts, kind);
};
// 왼쪽 목록 다섯 줄 — listRows(아래 지도 단위) 뒤에 둔다(앞에 두면 처음 그릴 때 '초기화 전 접근'으로 멈췄다)
const rankedRows = computed<RankedRow[]>(() => listRows.value.slice(0, TOP_N));

const topCount = computed(() => rankedRows.value[0]?.count ?? 0);
// 웹 — 순위 목록 움직임: 건수가 0(또는 앞 값)에서 새 값까지 올라간다. 순위가 바뀌면 줄이 제자리로 미끄러진다(TransitionGroup)
const shownCount = ref<Record<string, number>>({});
const rankMotion = webEmbed && !(typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
let countRaf = 0;
watch(rankedRows, (rows) => {
  if (!rankMotion) return;
  const from = { ...shownCount.value }; const t0 = performance.now(); const DUR = 900;
  cancelAnimationFrame(countRaf);
  const step = (now: number) => {
    const k = Math.min(1, (now - t0) / DUR); const e = 1 - Math.pow(1 - k, 3);
    const next: Record<string, number> = {};
    rows.forEach((r) => { const a = from[r.region] ?? 0; next[r.region] = a + (r.count - a) * e; });
    shownCount.value = next;
    if (k < 1) countRaf = requestAnimationFrame(step);
  };
  countRaf = requestAnimationFrame(step);
}, { immediate: true });
const zoomVal = (u: { count: number; ps?: number; pc?: number; us?: number; uc?: number }) => (pinMetric.value === 'avg' ? ((u.pc ?? 0) > 0 ? (u.ps ?? 0) / (u.pc ?? 1) : 0) : pinMetric.value === 'unit' ? ((u.uc ?? 0) > 0 ? (u.us ?? 0) / (u.uc ?? 1) : 0) : u.count);
/** 지금 보이는 단위의 값으로 다섯 단계 — 같은 수가 되도록 나눈다(묶음이 하나뿐이면 한 색) */
const zoomBins = computed(() => {
  const vals = [...zoomUnits.value.values()].map(zoomVal).filter((v) => v > 0).sort((a, b) => a - b);
  if (vals.length < 2) return [] as number[];
  return [1, 2, 3, 4].map((i) => vals[Math.min(vals.length - 1, Math.floor((vals.length * i) / 5))]);
});
const zoomColorIdx = (v: number) => { const b = zoomBins.value; if (!b.length) return 3; let i = 0; while (i < b.length && v >= b[i]) i += 1; return Math.min(i, 4); };
/** 지도 바닥(경계 채움)은 채도를 뺀 같은 다섯 단계 — 카드 띠보다 차분하게(2026-12-01 사용자) */
const FILL_COLORS = ['#e4e9f1', '#bcc8da', '#93a5c0', '#6b80a3', '#465a7d'];
const zoomFill = (v: number) => FILL_COLORS[zoomColorIdx(v)];
const v2Fmt = (v: number) => (pinMetric.value === 'count' ? `${Math.round(v).toLocaleString('ko-KR')}건` : pinMetric.value === 'unit' ? `평${manWon(v)}` : shortWon(v));
const ZOOM_UNIT_NAME: Record<ZoomUnitKind, string> = { sido: '시도', gu: '시군구', dong: '읍면동' };
const zoomLegend = computed(() => {
  const b = zoomBins.value;
  if (!b.length) { const one = [...zoomUnits.value.values()][0]; return one ? [{ c: FILL_COLORS[3], t: v2Fmt(zoomVal(one)) }] : []; }
  const edges = [0, ...b];
  // 같은 값 경계가 겹치면(작은 수) 한 줄로
  return FILL_COLORS.map((c, i) => ({ c, t: i === 0 ? `~${v2Fmt(edges[1])}` : `${v2Fmt(edges[i])}~` })).filter((l, i, a) => i === 0 || l.t !== a[i - 1].t);
});
watch(zoomUnit, () => { redraw(); });
watch(focusGu, () => { redraw(); });
watch(rows, () => { focusGu.value = ''; });   // 새로 조회하면 들어간 시군구를 푼다
/** 동 경계(동마다 한 번, 받는 대로 모아 다시 그린다) — 카카오 지도 위에 VWorld 경계 좌표만 받아 그린다(지도는 카카오 그대로) */
const dongShapes = ref<Record<string, LatLng[] | null>>({});
let shapeJob = 0;
const loadShapes = async () => {
  const job = ++shapeJob;
  const todo = allRankedRows.value.filter((r) => r.lat != null && r.lng != null && !(r.region in dongShapes.value));
  if (!todo.length) return;
  const got: Record<string, LatLng[] | null> = {};
  await runWithConcurrency(todo, 6, async (r) => { got[r.region] = await dongShapeOf(r.lat!, r.lng!).catch(() => null); });
  if (job !== shapeJob) return;
  dongShapes.value = { ...dongShapes.value, ...got };
  await drawMap(false);
  if (selectedRegion.value) void drawSelShape(selectedRegion.value);
};
/** 고른 동의 경계선 — 실거래분석과 같은 VWorld 읍면동 경계 · 같은 파란 선(2026-12-01 사용자 '선택했을 때'). 고른 동 하나만, 다시 그려도 남게 따로 둔다 */
type KShape = { setMap: (m: unknown) => void };
let selShape: KShape | null = null;
const drawSelShape = async (region: string | null) => {
  (selShape as KShape | null)?.setMap(null); selShape = null;
  const marker = region ? markerByRegion.get(region) : null;
  if (!region || !marker || !mv?.native) return;
  const pts = await dongShapeOf(marker.at.lat, marker.at.lng).catch(() => null);
  if (!pts || selectedRegion.value !== region || !mv?.native) return;
  (selShape as KShape | null)?.setMap(null);
  const { k, map } = mv.native as unknown as { k: { Polygon: new (o: Record<string, unknown>) => KShape; LatLng: new (a: number, b: number) => unknown }; map: unknown };
  selShape = new k.Polygon({ path: pts.map((q) => new k.LatLng(q.lat, q.lng)), strokeWeight: 3, strokeColor: '#111827', strokeOpacity: 0.95, fillColor: '#2b4fd8', fillOpacity: 0, zIndex: 2 });   // 고른 동 — 진한 테두리만(색은 아래 채움 그대로)
  selShape.setMap(map);
};
watch(selectedRegion, (r) => { void drawSelShape(r); });

const regionGeocodeQuery = new Map<string, string>();

/* 동 좌표를 한꺼번에 찾고 지도는 한 번만 다시 그린다 — 동 하나 찾을 때마다 다시 그리고 범위를 다시 맞춰
   지도가 여러 번 툭툭 움직였다(2026-11-03). 찾아 둔 좌표는 기억해 두어(geocodeAddress) 다시 들어오면 바로 나온다 */
const geocodeRegions = async () => {
  const todo = rows.value.filter((row) => !geocodedCoords.value.has(row.region));
  if (!todo.length) return;
  const found = await runWithConcurrency(todo, 6, async (row) => {
    try {
      const point = await geocodeAddress(regionGeocodeQuery.get(row.region) ?? row.region);
      return point ? { region: row.region, at: { lat: point.lat, lng: point.lng } } : null;
    } catch { return null; }   // 하나 못 찾아도 나머지는 그린다
  });
  const next = new Map(geocodedCoords.value);
  found.forEach((f) => { if (f) next.set(f.region, f.at); });
  geocodedCoords.value = next;
  await drawMap();
};

const runWithConcurrency = async <T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
  onDone?: (done: number, total: number) => void,
): Promise<R[]> => {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  let completed = 0;
  const runOne = async (): Promise<void> => {
    while (cursor < items.length) {
      const myIdx = cursor;
      cursor += 1;
      results[myIdx] = await worker(items[myIdx], myIdx);
      completed += 1;
      onDone?.(completed, items.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => runOne()));
  return results;
};

const loadStats = async () => {
  if (!selectedSido.value || !selectedDistrict.value) {
    message.value = webEmbed ? '시·도와 시·군·구를 고른 뒤 조회해 주세요.' : '시·도와 시·군·구를 고른 뒤 검색해 주세요.';
    return;
  }
  if (!selectedPeriod.value) {
    message.value = '기간을 골라 주세요.';
    return;
  }
  loading.value = true;
  message.value = '';
  regionGeocodeQuery.clear();
  progress.value = null;
  try {
    // 기간은 늘 '조회일부터 N개월(계약일)' — 국토부 엑셀과 같은 기준(지역분석 · 수요분석과 같다).
    // 지역분석에 붙어 쓸 때는 지역분석의 범위를 그대로, 혼자 쓸 때는 오늘로 계산한다. 그 범위가 걸친 달을 모두 받고 날짜로 거른다
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const own = tradeWindowOf(Date.now(), Number(selectedPeriod.value) || 12);
    const win = props.embed?.from && props.embed?.to ? { from: props.embed.from, to: props.embed.to } : { from: iso(own.start), to: iso(own.end) };
    statWindow.value = win;
    const dealYmdList = monthsBetween(win.from, win.to);

    type Target = { sido: string; district: DistrictOption };
    const targets: Target[] = isAllDistricts.value
      ? baseDistricts.value.map((d) => ({ sido: selectedSido.value, district: d }))
      : [{ sido: selectedSido.value, district: selectedDistrictOption.value! }];

    // 시군구를 '전체'로 두면 그 시도의 구마다 한 번씩 부른다 — 어디까지 왔는지 알린다
    const many = targets.length > 1;
    if (many) {
      progress.value = { done: 0, total: targets.length };
    }

    const perDistrict = await runWithConcurrency(
      targets,
      many ? 4 : 6,
      async (target) => {
        try {
          const result = await fetchTradeVolumeStats({
            keyword: [target.sido, target.district.label].filter(Boolean).join(' '),
            lawdCode: target.district.lawdCode,
            dealYmd: dealYmdList[0],
            dealYmdList,
            propertyType: selectedPropertyType.value,
            dealKind: selectedDealKind.value,
            ...(win ? { dateFrom: win.from, dateTo: win.to } : {}),
          });
          return { target, result };
        } catch (error) {
          return { target, error };
        }
      },
      (done, total) => {
        if (many) progress.value = { done, total };
      },
    );

    const merged = new Map<string, TradeVolumeStat>();
    const sourceSet = new Set<string>();
    const warnings: string[] = [];
    let aggregateCount = 0;

    perDistrict.forEach((entry) => {
      if ('error' in entry && entry.error) {
        const msg = userMessage(entry.error);
        warnings.push(`${entry.target.district.label}: ${msg}`);
        return;
      }
      const { target, result } = entry as { target: Target; result: Awaited<ReturnType<typeof fetchTradeVolumeStats>> };
      aggregateCount += result.totalCount;
      result.sources.forEach((s) => sourceSet.add(s));
      if (result.errors && result.errors.length > 0) {
        const errMsgs = result.errors.map((e) => `${e.source}(${userMessage(e, '받지 못함')})`).join(', ');
        warnings.push(`${target.district.label}: ${errMsgs}`);
      } else if (result.warning) {
        warnings.push(`${target.district.label}: ${result.warning}`);
      }

      // 동 level aggregation (single 시/도)
      result.rows.forEach((row) => {
        const displayRegion = isAllDistricts.value
          ? `${target.district.label} ${row.region}`
          : row.region;
        regionGeocodeQuery.set(
          displayRegion,
          [target.sido, target.district.label, row.region].filter(Boolean).join(' '),
        );
        const existing = merged.get(displayRegion);
        if (existing) {
          existing.count += row.count;
          existing.priceSum += row.priceSum;
          existing.priceCount += row.priceCount;
          existing.unitSum = (existing.unitSum ?? 0) + (row.unitSum ?? 0);
          existing.unitCount = (existing.unitCount ?? 0) + (row.unitCount ?? 0);
          existing.directCount = (existing.directCount ?? 0) + (row.directCount ?? 0);
          existing.cancelCount = (existing.cancelCount ?? 0) + (row.cancelCount ?? 0);
          existing.yearHist = histAdd(existing.yearHist, row.yearHist);
          existing.pyHist = histAdd(existing.pyHist, row.pyHist);
          row.sources.forEach((s) => {
            if (!existing.sources.includes(s)) existing.sources.push(s);
          });
        } else {
          merged.set(displayRegion, {
            region: displayRegion,
            count: row.count,
            sources: [...row.sources],
            priceSum: row.priceSum,
            priceCount: row.priceCount,
            unitSum: row.unitSum ?? 0,
            unitCount: row.unitCount ?? 0,
            directCount: row.directCount ?? 0,
            cancelCount: row.cancelCount ?? 0,
            yearHist: histAdd(undefined, row.yearHist),
            pyHist: histAdd(undefined, row.pyHist),
          });
        }
      });
    });

    rows.value = [...merged.values()].sort(
      (a, b) => b.count - a.count || a.region.localeCompare(b.region, 'ko'),
    );
    totalCount.value = aggregateCount;
    sourceSummary.value = [...sourceSet].join(', ');
    const periodLabel = `${dealYmdList[dealYmdList.length - 1]}~${dealYmdList[0]}`;
    lastLoadedLabel.value = `${selectedKeyword.value || selectedLawdCode.value} · ${periodLabel}`;
    lastLoadedAt.value = new Date().toLocaleTimeString('ko-KR', {
      hour: '2-digit',
      minute: '2-digit',
    });
    selectedRegion.value = null;
    geocodedCoords.value = new Map();
    const unit = '동(洞)';
    if (rows.value.length === 0) {
      message.value = warnings[0] || '해당 조건의 실거래 건수가 없습니다.';
    } else if (warnings.length > 0) {
      message.value = `${rows.value.length}개 ${unit} 집계 완료 (일부 실패: ${warnings.slice(0, 2).join(' | ')})`;
    } else {
      message.value = `${rows.value.length}개 ${unit}의 실거래 건수를 집계했습니다.`;
    }
    await drawMap();
    saveSnapshot();
    void geocodeRegions().then(() => { if (webEmbed) void snap.patch({ coords: Array.from(geocodedCoords.value.entries()) }); });
  } catch (error) {
    rows.value = [];
    totalCount.value = 0;
    sourceSummary.value = '';
    message.value = userMessage(error, '실거래 통계를 불러오지 못했습니다.');
  } finally {
    loading.value = false;
    progress.value = null;
  }
};

// ===== 웹 — 마지막으로 받은 자료를 이 브라우저에 남겨 나갔다 와도 그대로 (composables/useScreenSnapshot) =====
type Snapshot = {
  sido: string; district: string; dong: string; propertyType: PropertyType; period: number; dealKind: 'sale' | 'rent';
  rows: TradeVolumeStat[]; totalCount: number; sourceSummary: string; lastLoadedLabel: string; message: string;
  queries: Array<[string, string]>; coords: Array<[string, { lat: number; lng: number }]>;
};
const snap = useScreenSnapshot<Snapshot>('adm.ranking.snapshot.v1');
const saveSnapshot = () => {
  if (!webEmbed || props.embed || rows.value.length === 0) return;
  void snap.save({
    sido: selectedSido.value, district: selectedDistrict.value, dong: selectedDong.value,
    propertyType: selectedPropertyType.value, period: selectedPeriod.value, dealKind: selectedDealKind.value,
    rows: rows.value, totalCount: totalCount.value, sourceSummary: sourceSummary.value,
    lastLoadedLabel: lastLoadedLabel.value, message: message.value,
    queries: Array.from(regionGeocodeQuery.entries()), coords: Array.from(geocodedCoords.value.entries()),
  });
};
const restoreSnapshot = async () => {
  if (!webEmbed) return;
  const s = await snap.restore();
  if (!s || !Array.isArray(s.rows) || s.rows.length === 0) { snap.state.value = null; return; }
  restoring = true;
  selectedSido.value = s.sido; selectedDistrict.value = s.district;
  selectedPropertyType.value = s.propertyType; selectedPeriod.value = s.period; selectedDealKind.value = s.dealKind;
  rows.value = s.rows; totalCount.value = s.totalCount; sourceSummary.value = s.sourceSummary;
  lastLoadedLabel.value = s.lastLoadedLabel; message.value = s.message;
  regionGeocodeQuery.clear(); (s.queries ?? []).forEach(([k, v]) => regionGeocodeQuery.set(k, v));
  geocodedCoords.value = new Map(s.coords ?? []);
  await nextTick();
  restoring = false;
  await drawMap();
  void geocodeRegions(); // 좌표가 빠진 동만 다시 찾는다
  if (s.dong) selectedDong.value = s.dong;
};
// 동을 바꿔 보면 그것도 남긴다
watch(selectedDong, (v) => { if (webEmbed && !props.embed && !restoring && rows.value.length > 0) void snap.patch({ dong: v }); });

// ===== 지역분석 › 지도 탭 — 지역분석의 조건으로 받아 그린다(받은 달은 서버에 모아 둔 것을 쓴다) =====
const syncEmbed = async () => {
  const e = props.embed;
  if (!e || !e.sido || !e.district) return;
  restoring = true;
  selectedSido.value = e.sido;
  await nextTick();
  selectedDistrict.value = e.district;
  selectedPropertyType.value = e.kind;
  selectedDealKind.value = e.deal;
  selectedPeriod.value = e.months || 12;
  await nextTick();
  restoring = false;
  await loadStats();
  selectedDong.value = e.dong || '';
};
watch(() => props.run, (v) => { if (props.embed && v) void syncEmbed(); });
watch(() => props.embed?.months, (m, old) => { if (props.embed && props.run && m && m !== old) void syncEmbed(); });
watch(() => props.embed?.dong, (d) => { if (props.embed && (d ?? '') !== selectedDong.value) selectedDong.value = d ?? ''; });
watch(selectedDong, (v) => { if (props.embed && !restoring) emit('pick-dong', v || ''); });

// 처음에는 아무것도 부르지 않는다 — 지역과 기간을 고르고 검색을 눌러야 받는다 (웹은 저장해 둔 화면부터)
onMounted(async () => {
  await ensureMap();
  if (props.embed) { if (props.run) await syncEmbed(); return; }
  await restoreSnapshot();
});
</script>

<template>
  <!-- 틀은 분석 도구의 '실거래 분석'과 같은 것을 쓴다 — 같은 자료를 눈으로 보는 화면이다 -->
  <section :class="['adm-shell', { 'tsp-in-dong': !!embed }]">
    <header class="adm-top">
      <div class="adm-top-in">
        <button type="button" class="adm-back" aria-label="뒤로" @click="router.push('/admin')">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5 8 12l7 7" /></svg>
        </button>
        <div class="adm-title">
          <h1>지역별 거래량 랭킹</h1>
          <p>지도와 함께 지역별 거래량 랭킹을 본다.</p>
        </div>
      </div>
    </header>

    <div class="adm-body tsp-body">
      <div class="tsp-filter">
        <!-- 웹 — 고르는 칸 묶음을 왼쪽 판 맨 위(통계 정보 위)로 옮긴다. 분석 도구에서는 제자리 -->
        <Teleport defer :to="`#${filterSlotId}`" :disabled="!webEmbed">
          <!-- 분석 도구의 '실거래 분석'과 같은 차례로 좁힌다 — 시도 → 시군구 → 읍면동 → 종류.
               다만 여기는 '데이터 로드'가 아니라 전처럼 검색이다 -->
          <div class="tsp-bar">
            <label class="tsp-f">
              <small>시 · 도</small>
              <select :class="['tsp-select', { ph: !selectedSido }]" v-model="selectedSido">
                <option value="">{{ webEmbed ? '시도선택' : '선택' }}</option>
                <option v-for="sido in sidoOptions" :key="sido" :value="sido">{{ sido }}</option>
              </select>
            </label>
            <label class="tsp-f">
              <small>시 · 군 · 구</small>
              <select :class="['tsp-select', { ph: !selectedDistrict }]" v-model="selectedDistrict" :disabled="!selectedSido">
                <option value="">{{ webEmbed ? '시군구 선택' : '선택' }}</option>
                <option v-for="district in districtOptions" :key="district.lawdCode" :value="district.label">
                  {{ district.label }}
                </option>
              </select>
            </label>
            <label class="tsp-f">
              <small>읍 · 면 · 동</small>
              <select :class="['tsp-select', { ph: !selectedDong }]" v-model="selectedDong" :disabled="dongOptions.length === 0">
                <option value="">{{ peeking ? '불러오는 중…' : (webEmbed ? '읍면동 선택' : '전체') }}</option>
                <option v-for="d in dongOptions" :key="d" :value="d">{{ d }}</option>
              </select>
            </label>
            <label class="tsp-f">
              <small>종류</small>
              <div class="tsp-seg">
                <button
                  v-for="opt in propertyOptions"
                  :key="opt.value"
                  type="button"
                  :class="['tsp-seg-btn', { on: selectedPropertyType === opt.value }]"
                  @click="selectedPropertyType = opt.value"
                >{{ opt.label }}</button>
              </div>
            </label>
            <!-- 웹 — 기간 옆에서 매매 / 전월세를 고른다 -->
            <label v-if="webEmbed" class="tsp-f tsp-f-deal">
              <small>거래</small>
              <div class="tsp-seg">
                <button
                  v-for="opt in DEAL_KINDS"
                  :key="opt.value"
                  type="button"
                  :class="['tsp-seg-btn', { on: selectedDealKind === opt.value }]"
                  @click="selectedDealKind = opt.value"
                >{{ opt.label }}</button>
              </div>
            </label>
            <label class="tsp-f tsp-f-period">
              <small>기간</small>
              <select :class="['tsp-select', { ph: !selectedPeriod }]" v-model.number="selectedPeriod">
                <option :value="0">{{ webEmbed ? '기간선택' : '선택' }}</option>
                <option v-for="m in (webEmbed ? periodOptions.filter((x) => x !== 1) : periodOptions)" :key="m" :value="m">{{ m }}개월</option>
              </select>
            </label>
            <button
              type="button"
              class="tsp-search-btn"
              :disabled="loading || !selectedSido || !selectedDistrict || !selectedPeriod"
              @click="loadStats"
            >
              {{ loading ? (webEmbed ? '조회 중…' : '검색 중…') : (webEmbed ? '조회' : '검색') }}
            </button>
          </div>
          <p v-if="progress" class="tsp-note">불러오는 중 {{ progress.done }} / {{ progress.total }}</p>
          <!-- 검색이 비거나 실패했을 때 이유를 바로 보여 준다 -->
          <p v-if="message" :class="['tsp-note', { warn: rows.length === 0 }]">{{ message }}</p>
        </Teleport>
      </div>

      <!-- 지도를 바탕에 깔고, 통계와 랭킹은 그 위 왼쪽 판에 얹는다 -->
      <section class="tsp-stage">
        <!-- 감추기는 style 로 — class 를 묶으면 Vue 가 Leaflet 이 붙인 class(leaflet-container …)를 지운다 -->
        <div id="trade-map" class="tsp-map" :style="{ opacity: mapReady ? 1 : 0 }" />
        <div v-if="zoomLegend.length" class="tsp-v2legend"><b>{{ ZOOM_UNIT_NAME[zoomUnit] }} · {{ pinMetric === 'avg' ? '매매평균가' : pinMetric === 'unit' ? '평당가' : '거래건수' }}</b><span v-for="l in zoomLegend" :key="l.c"><i :style="{ background: l.c }" />{{ l.t }}</span><small>줄이면 시군구 · 시도로 묶어요</small></div>
        <KakaoMapTools v-if="kTools && mapReady" :k="kTools.k" :map="kTools.map" />

        <aside class="tsp-panel">
          <!-- 웹 판 — 제목·안내 → 고르는 칸 → 고른 결과 → 통계 정보 → 동별 랭킹 (사이마다 가름선) -->
          <header v-if="webEmbed" class="tsp-web-head">
            <strong>지역별 랭킹지도</strong>
            <small>지도와 함께 지역별 거래량 랭킹 등을 봅니다.</small>
          </header>
          <div v-if="webEmbed" :id="filterSlotId" class="tsp-filter-slot" />
          <div v-if="webEmbed" class="tsp-web-picked">
            <!-- 저장 칩(UPDATE)은 아래 거래랭킹 상자 밑 오른쪽으로 옮겼다 -->
            <strong class="tsp-picked-title">{{ pickedPlaceText }}</strong>
            <small v-if="periodText || kindLabel">{{ [periodText, kindLabel, dealKindLabel, rows.length > 0 ? `집계 동 ${selectedRegion ? 1 : rows.length.toLocaleString('ko-KR')}곳` : ''].filter(Boolean).join(' · ') }}</small>
          </div>
          <header v-if="!webEmbed" class="tsp-panel-head">
            <strong>{{ scopeTitle }}</strong>
            <small v-if="lastLoadedLabel">{{ periodText }} · {{ kindLabel }}</small>
            <small v-else>지역과 기간을 고르고 {{ webEmbed ? '조회' : '검색' }}를 누르세요</small>
          </header>

          <!-- 웹 — 지도 알약에 무엇을 보일지 하나씩 고른다 -->
          <div v-if="webEmbed" class="tsp-metric" role="tablist">
            <button type="button" :class="{ on: pinMetric === 'count' }" @click="pinMetric = 'count'">거래건수</button>
            <button type="button" :class="{ on: pinMetric === 'avg' }" @click="pinMetric = 'avg'">{{ avgLabel.replace(/\s/g, '') }}</button>
            <button type="button" :class="{ on: pinMetric === 'unit' }" @click="pinMetric = 'unit'">평당가</button>
          </div>
          <section class="tsp-stat">
            <h3>통계정보</h3>
            <!-- 웹 — 첫 줄 거래 건수 · 거래 총액, 둘째 줄 평균가 · 평당 단가 (집계 동은 위 결과 줄에) -->
            <div v-if="webEmbed" class="tsp-stat-grid">
              <div><dt><InfoTip :rows="statTip">총 거래건수</InfoTip></dt><dd><YmCount :year="(statTotalCount * 12) / statMonths" :month="statTotalCount / statMonths" :lead="webEmbed && statMonths === 24 ? '2년' : undefined" :lead-n="webEmbed && statMonths === 24 ? statTotalCount : undefined" /></dd></div>
              <div><dt>거래총액</dt><dd><UnitText :text="shortWon(statPriceSum)" /></dd></div>
              <div><dt>{{ avgLabel }}</dt><dd><UnitText :text="shortWon(statAvgPrice)" /></dd></div>
              <div><dt>평 단가 / ㎡ 단가</dt><dd><em class="tsp-unit-pre">평</em><UnitText :text="manWon(statUnitPrice)" /><em class="tsp-unit-bar">/</em><em class="tsp-unit-pre">㎡</em><UnitText :text="manWon(statUnitPrice / 3.305785)" /></dd></div>
            </div>
            <div v-else class="tsp-stat-grid">
              <div><dt><InfoTip :rows="statTip">총 거래건수</InfoTip></dt><dd><YmCount :year="(statTotalCount * 12) / statMonths" :month="statTotalCount / statMonths" :lead="webEmbed && statMonths === 24 ? '2년' : undefined" :lead-n="webEmbed && statMonths === 24 ? statTotalCount : undefined" /></dd></div>
              <div><dt>{{ avgLabel }}</dt><dd>{{ shortWon(statAvgPrice) }}</dd></div>
              <div><dt>거래총액</dt><dd>{{ shortWon(statPriceSum) }}</dd></div>
              <div><dt>집계 동</dt><dd>{{ selectedRegion ? '1곳' : `${rows.length}곳` }}</dd></div>
            </div>
          </section>

          <section class="tsp-rank">
            <h3>{{ webEmbed ? '거래랭킹' : '동별 거래 랭킹' }}
              <small v-if="listRows.length > 0"><template v-if="webEmbed">{{ ZOOM_UNIT_NAME[zoomUnit] }}{{ focusGu ? ` · ${focusGu}` : '' }} · </template>{{ rankedRows.length }} / {{ listRows.length }}</small>
            </h3>
            <p v-if="rankedRows.length === 0" class="tsp-empty">조회 결과가 여기에 표시됩니다.</p>
            <!-- 웹 — 줄이 차례로 올라오고, 순위가 바뀌면 줄이 미끄러져 자리를 바꾼다(기간 · 매매/전세를 바꿀 때 레이스처럼) -->
            <TransitionGroup v-else tag="ol" :name="rankMotion ? 'tsp-rk' : 'tsp-rk-off'" class="tsp-rank-list" :class="{ anim: rankMotion }" appear>
              <li
                v-for="(row, idx) in rankedRows"
                :key="row.region"
                :class="['tsp-rank-row', { active: selectedRegion === row.region }]"
                :style="{ '--i': idx }"
                @click="pickListRow(row)"
              >
                <span
                  class="tsp-rank-badge"
                  :style="{ background: paletteColors(row.rank)[1], color: isLightBadge(row.rank) ? '#1e293b' : '#fff' }"
                >{{ row.rank }}</span>
                <div class="tsp-rank-main">
                  <div class="tsp-rank-top">
                    <strong class="tsp-rank-name">{{ row.region }}</strong>
                    <strong class="tsp-rank-count">{{ countText(row) }}건</strong>
                  </div>
                  <div class="tsp-rank-bot">
                    <div class="tsp-rank-bar">
                      <span
                        class="tsp-rank-fill"
                        :style="{ width: `${topCount > 0 ? (row.count / topCount) * 100 : 0}%`, background: paletteColors(row.rank)[1] }"
                      />
                    </div>
                    <small class="tsp-rank-pct">{{ row.share.toFixed(1) }}%</small>
                  </div>
                  <small class="tsp-rank-avg">{{ avgLabel }} {{ shortWon(row.avgPrice) }}<template v-if="webEmbed"> / 평당 {{ manWon(unitOf(row)) }}<template v-if="histMedian(row.yearHist)"> / 연식 {{ histMedian(row.yearHist) }}년</template></template></small>
                </div>
              </li>
            </TransitionGroup>
            <!-- 웹 — 저장 칩(UPDATE)은 거래랭킹 상자 아래 오른쪽 끝 -->
            <div v-if="webEmbed" class="tsp-rank-foot"><SnapChip :chip="embed ? (chip ?? null) : snap.chip.value" /></div>
          </section>
        </aside>
      </section>
    </div>

  </section>
</template>

<style scoped>
/* 분석 도구와 같은 틀 (AdminRegionDemandPage 와 같은 값) */
.adm-shell { min-height: 100vh; background: #f5f7fb; color: #111827; display: flex; flex-direction: column; }
.adm-top {
  position: sticky; top: 0; z-index: 20;
  background: rgba(255, 255, 255, 0.9);
  backdrop-filter: saturate(160%) blur(10px);
  border-bottom: 1px solid #e8ecf3;
}
.adm-top-in { max-width: 1680px; margin: 0 auto; padding: 12px 28px; display: flex; align-items: center; gap: 14px; }
.adm-back {
  border: 1px solid #dde3ee; background: #fff; border-radius: 9px;
  width: 32px; height: 32px; padding: 0;
  display: flex; align-items: center; justify-content: center;
  line-height: 0; color: #374151; cursor: pointer;
}
.adm-back:hover { border-color: #b9cdf7; color: #2b6df3; }
.adm-title h1 {
  margin: 0; font-size: 17px; font-weight: 800; letter-spacing: -0.3px;
  display: flex; align-items: baseline; gap: 7px;
}
.adm-title h1 em { font-style: normal; font-size: 11.5px; font-weight: 700; color: #9ca3af; }
.adm-title p { margin: 2px 0 0; font-size: 12px; color: #9ca3af; }
.adm-body { flex: 1 1 auto; width: 100%; max-width: 1680px; margin: 0 auto; padding: 24px 28px 60px; }



.tsp-body { display: flex; flex-direction: column; gap: 16px; }

.tsp-card { background: #fff; border: 1px solid #e8ecf3; border-radius: 14px; overflow: hidden; }
.tsp-card-head { display: flex; align-items: baseline; justify-content: space-between; padding: 16px 16px 12px; }
.tsp-card-head h2 { margin: 0; font-size: 15.3px; font-weight: 800; color: #111827; }
.tsp-card-sub { font-size: 12px; color: #9ca3af; font-weight: 500; }

.tsp-filter {
  display: flex; flex-direction: column; gap: 10px;
  background: #fff; border: 1px solid #e8ecf3; border-radius: 14px; padding: 16px 18px;
}
/* 조건 줄 — 분석 도구(.adm-bar)와 같은 짜임. 칸마다 이름을 머리에 달고,
   남는 폭은 고르게 나눠 갖는다. 좁은 화면에서는 두 칸씩 접힌다 */
.tsp-bar { display: flex; align-items: flex-end; gap: 14px; flex-wrap: wrap; }
.tsp-f { display: flex; flex-direction: column; gap: 6px; flex: 1 1 160px; min-width: 0; }
.tsp-f small { font-size: 11px; font-weight: 700; color: #6b7280; }
.tsp-seg { display: flex; gap: 4px; background: #f3f5f9; border-radius: 9px; padding: 3px; align-items: center; height: 36px; }
.tsp-seg-btn {
  flex: 1 1 0; border: none; background: transparent; border-radius: 7px;
  padding: 7px 6px; font-family: inherit; font-size: 12.5px; font-weight: 700;
  color: #6b7280; cursor: pointer; white-space: nowrap;
}
.tsp-seg-btn.on { background: #fff; color: #1f3a72; box-shadow: 0 1px 3px rgba(17, 24, 39, 0.1); }
.tsp-bar .tsp-search-btn { margin-left: auto; flex: 0 0 auto; }
/* 평균 매매가 — 동네 이름과 건수 사이에 담담하게 */
.tsp-rank-avg { margin-left: 6px; font-size: 11.5px; font-weight: 700; color: #6b7280; white-space: nowrap; }
.tsp-filter-row { display: grid; gap: 10px; }
.tsp-filter-row.two { grid-template-columns: 1fr 1fr; }
.tsp-filter-row.three { grid-template-columns: 1fr 1fr 1fr; }
.tsp-select {
  width: 100%; height: 36px; padding: 0 11px; font-size: 13.5px;
  border: 1px solid #dde3ee; border-radius: 9px; background: #fff; color: #111827;
  -webkit-appearance: none; appearance: none;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'><path d='M1 1l5 5 5-5' stroke='%239ca3af' stroke-width='1.6' fill='none' stroke-linecap='round' stroke-linejoin='round'/></svg>");
  background-repeat: no-repeat; background-position: right 14px center;
  padding-right: 36px;
}
.tsp-select:disabled { background-color: #f9fafb; color: #9ca3af; }
.tsp-search-btn {
  height: 36px; padding: 0 20px;
  border: none; border-radius: 9px; background: #1f3a72; color: #fff;
  font-family: inherit; font-size: 13px; font-weight: 800; cursor: pointer;
}
.tsp-search-btn:hover { background: #16305f; }
.tsp-search-btn:disabled { background: #aeb8ca; cursor: default; }
.tsp-note { margin: 0; font-size: 13px; color: #6b7280; line-height: 1.45; }
.tsp-note.warn { color: #b45309; }

.tsp-kpi-grid { display: grid; grid-template-columns: 1fr 1fr 1fr 1fr; gap: 8px; }
.tsp-kpi {
  background: #fff; border: 1px solid #eef0f5; border-radius: 12px;
  padding: 12px 8px; display: flex; flex-direction: column; gap: 6px; align-items: center;
  min-width: 0;
}
.tsp-kpi small { font-size: 11px; color: #9ca3af; font-weight: 500; letter-spacing: -0.2px; }
.tsp-kpi strong {
  font-size: 22px; font-weight: 900; color: #111827; line-height: 1; letter-spacing: -0.6px;
  display: inline-flex; align-items: baseline;
}
.tsp-kpi strong em {
  font-style: normal; font-size: 11px; font-weight: 700; color: #6b7280; margin-left: 2px;
}
.tsp-kpi strong.t-name {
  font-size: 13px; font-weight: 800; max-width: 100%;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.tsp-kpi .t-sub { font-size: 10.5px; color: #6b7280; font-weight: 600; }
.tsp-kpi .kpi-suffix { font-size: 10px; color: #2b6df3; font-weight: 700; margin-left: 2px; }

.tsp-rank-list { list-style: none; margin: 0; padding: 4px 0 12px; }
.tsp-rank-row {
  display: flex; align-items: center; gap: 12px;
  padding: 12px 16px;
  cursor: pointer;
}
.tsp-rank-row.active { background: #eff6ff; }
.tsp-rank-badge {
  width: 30px; height: 30px; border-radius: 50%;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 13px; font-weight: 800; flex-shrink: 0;
}
.tsp-rank-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.tsp-rank-top { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.tsp-rank-name {
  font-size: 15px; font-weight: 700; color: #111827;
  flex: 1 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.tsp-rank-count { font-size: 15px; font-weight: 800; color: #111827; flex-shrink: 0; }
.tsp-rank-bot { display: flex; align-items: center; gap: 10px; }
.tsp-rank-bar {
  flex: 1 1 auto; background: #eef0f5; height: 8px; border-radius: 999px; overflow: hidden;
}
.tsp-rank-fill { display: block; height: 100%; border-radius: 999px; transition: width 0.3s; }
/* 웹 순위 움직임 — 줄이 아래에서 차례로 올라오고, 동그라미가 톡 튀고, 막대가 왼쪽부터 찬다. 순위가 바뀌면 줄이 미끄러진다 */
.tsp-rank-list { position: relative; }
.tsp-rk-enter-from { opacity: 0; transform: translateY(16px); }
.tsp-rk-enter-active { transition: opacity .45s ease, transform .5s cubic-bezier(.2, .8, .2, 1); transition-delay: calc(var(--i, 0) * 55ms); }
.tsp-rk-move { transition: transform .65s cubic-bezier(.2, .8, .2, 1); }
.tsp-rk-leave-active { position: absolute; left: 0; right: 0; transition: opacity .25s ease; }
.tsp-rk-leave-to { opacity: 0; }
.tsp-rank-list.anim .tsp-rank-badge { animation: tspPop .5s cubic-bezier(.3, 1.6, .5, 1) both; animation-delay: calc(var(--i, 0) * 55ms + 120ms); }
.tsp-rank-list.anim .tsp-rank-fill { animation: tspFill .9s cubic-bezier(.2, .8, .2, 1) both; animation-delay: calc(var(--i, 0) * 55ms + 180ms); }
@keyframes tspPop { 0% { transform: scale(0); } 70% { transform: scale(1.18); } 100% { transform: scale(1); } }
@keyframes tspFill { from { width: 0; } }
.tsp-rank-pct { font-size: 12px; color: #9ca3af; font-weight: 500; flex-shrink: 0; min-width: 42px; text-align: right; }

.tsp-empty { margin: 12px 14px 16px; padding: 30px 14px; text-align: center; color: #9ca3af; font-size: 13px; background: #fafafa; border: 1px dashed #e5e7eb; border-radius: 10px; }

/* 지도를 바탕에 깔고 그 위 왼쪽에 판을 얹는다 — 지도만 보고도 읽히게 */
.tsp-stage {
  position: relative; border-radius: 14px; overflow: hidden;
  border: 1px solid #e8ecf3; background: #fff;
  height: calc(100vh - 230px); min-height: 560px;
}
.tsp-map { width: 100%; height: 100%; }
.tsp-panel {
  position: absolute; z-index: 600; top: 14px; left: 14px; bottom: 14px; width: 328px;
  display: flex; flex-direction: column; gap: 12px; overflow-y: auto;
  background: rgba(255, 255, 255, 0.96);
  border: 1px solid #e3e8f0; border-radius: 14px; padding: 16px 16px 18px;
  box-shadow: 0 10px 30px rgba(17, 24, 39, 0.14);
}
.tsp-panel-head strong { display: block; font-size: var(--title-fs, 16px); font-weight: 800; letter-spacing: -0.3px; }
/* 조건 요약과 통계 이름표는 앱이 쓰는 파랑으로 — 값(검정)과 한눈에 갈린다 */
.tsp-panel-head small { display: block; margin-top: 3px; font-size: 11.5px; color: #2b6df3; font-weight: 700; }
.tsp-panel h3 {
  margin: 0 0 8px; font-size: 12.5px; font-weight: 800; color: #374151;
  display: flex; align-items: baseline; gap: 6px;
}
.tsp-panel h3 small { margin-left: auto; font-size: 11px; font-weight: 700; color: #9ca3af; }
/* 지도 값 고르기 — 통계 정보 위 세 단추(같은 폭) */
.tsp-metric { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; padding: 4px; margin: 0 0 12px; background: #f1f4f9; border-radius: 8px; }
.tsp-metric button { height: 32px; border: 0; border-radius: 6px; background: transparent; color: #6b7280; font-size: 14px; font-weight: 600; cursor: pointer; }
.tsp-metric button.on { background: #fff; color: #1f2a44; box-shadow: 0 1px 2px rgba(15, 23, 42, .1); }
/* 통계 정보 — 네 칸짜리 작은 표 */
.tsp-stat-grid {
  display: grid; grid-template-columns: 1fr 1fr;
  border: 1px solid #e8ecf3; border-radius: 10px; overflow: hidden; background: #e8ecf3; gap: 1px;
}
.tsp-stat-grid > div { background: #fff; padding: 9px 10px; min-width: 0; }
.tsp-picked-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.tsp-rank-foot { display: flex; justify-content: flex-end; margin-top: 8px; }
/* '평 817만 / ㎡ 247만' — 평 · ㎡ 는 작은 회색 머리글자 */
.tsp-unit-pre { font-style: normal; font-size: 0.8em; font-weight: 600; color: #6b7280; margin-right: 3px; }
/* 웹 — 단위는 UnitText 와 같은 12px · 700 · 회색 */
.tsp-stat-grid .tsp-unit-pre { font-size: 12px; font-weight: 700; }
.tsp-unit-bar { font-style: normal; font-weight: 400; color: #c3c9d4; margin: 0 6px; }
.tsp-stat-grid dt { font-size: 10.5px; font-weight: 700; color: #2b6df3; }
.tsp-stat-grid dd { margin: 2px 0 0; font-size: 13.5px; font-weight: 800; color: #111827; white-space: nowrap; }
.tsp-rank .tsp-rank-list { padding: 0; }
.tsp-rank .tsp-empty { margin: 0; padding: 18px 0; text-align: center; font-size: 12px; color: #9ca3af; }
/* 지도 표시 — 등수·동 이름·평균가를 한 알약에 담는다 */
/* 첫 범위를 맞추기 전 — 넓은 기본 화면이 보였다가 툭 확대되지 않게 감춰 두고, 맞추면 살짝 나타난다 */
.tsp-map { transition: opacity .18s ease; }
:global(.trade-map-pin) {
  display: inline-flex; align-items: center; gap: 5px; white-space: nowrap;
  padding: 3px 9px 3px 3px; border-radius: 999px; border: 2px solid #fff;
  box-shadow: 0 2px 7px rgba(15, 23, 42, 0.32); line-height: 1;
}
:global(.trade-map-pin i) {
  flex: 0 0 auto; width: 17px; height: 17px; border-radius: 50%;
  background: rgba(255, 255, 255, 0.92); color: #111827;
  display: inline-flex; align-items: center; justify-content: center;
  font-style: normal; font-size: 10.5px; font-weight: 800;
}
:global(.trade-map-pin b) { font-size: 11px; font-weight: 800; }
/* 웹 — 고른 알약(.sel)은 커지고 파란 테두리가 한 번 퍼진다, 나머지(.dim)는 흐리게 */
:global(.trade-map-pin) { transition: transform .25s cubic-bezier(.3, 1.4, .5, 1), opacity .2s, box-shadow .2s, filter .2s; }
:global(.trade-map-pin.sel) { transform: scale(1.22); box-shadow: 0 0 0 3px #fff, 0 0 0 6px rgba(43, 109, 243, .7), 0 10px 22px rgba(17, 24, 39, .3); animation: tmPinRing 1.2s ease-out 1; }
:global(.trade-map-pin.dim) { opacity: .8; filter: saturate(.75); }   /* 너무 흐리면 다른 동이 안 보였다 */
@keyframes tmPinRing { 0% { box-shadow: 0 0 0 3px #fff, 0 0 0 6px rgba(43, 109, 243, .7), 0 0 0 6px rgba(43, 109, 243, .5); } 100% { box-shadow: 0 0 0 3px #fff, 0 0 0 6px rgba(43, 109, 243, .7), 0 0 0 22px rgba(43, 109, 243, 0); } }
:global(.trade-map-pin span) { font-size: 10.5px; font-weight: 700; opacity: 0.92; }
/* 앞 다섯은 한 치수 크게 — 지도에서 먼저 눈에 들어와야 한다 */
:global(.trade-map-pin.top) { padding: 4px 11px 4px 4px; }
:global(.trade-map-pin.top i) { width: 19px; height: 19px; font-size: 11.5px; }
:global(.trade-map-pin.top b) { font-size: 12.5px; }
:global(.trade-map-pin.top span) { font-size: 11.5px; }

/* 지도 카드 — 위 띠(순위 · 이름 + 큰 값)는 단계 색, 아래 흰 줄은 거래건수 */
:global(.trade-map-pin.card) { position: relative; display: inline-flex; flex-direction: column; align-items: stretch; gap: 0; padding: 0; border-radius: 9px; border: 2px solid var(--c); background: #fff; color: #111827; min-width: 74px; overflow: visible; }
:global(.trade-map-pin.card .cd-h) { display: flex; align-items: center; justify-content: center; gap: 4px; padding: 4px 8px 0; background: var(--c); color: var(--t); border-radius: 6px 6px 0 0; }
:global(.trade-map-pin.card .cd-h i) { width: 16px; height: 16px; font-size: 10px; background: #fff; color: #1e3a8a; }
:global(.trade-map-pin.card .cd-h b) { font-size: 11px; font-weight: 800; }
:global(.trade-map-pin.card .cd-v) { padding: 2px 8px 4px; background: var(--c); color: var(--t); font-size: 13px; font-weight: 800; text-align: center; font-variant-numeric: tabular-nums; }
:global(.trade-map-pin.card .cd-n) { padding: 3px 8px; font-size: 11px; font-weight: 700; text-align: center; color: #111827; font-variant-numeric: tabular-nums; border-radius: 0 0 7px 7px; }
:global(.trade-map-pin.card.top .cd-h b) { font-size: 12px; }
:global(.trade-map-pin.card.top .cd-v) { font-size: 14px; }

@media (max-width: 900px) {
  .tsp-stage { height: auto; min-height: 0; border: none; background: transparent; display: flex; flex-direction: column-reverse; gap: 12px; }
  .tsp-map { height: 360px; border: 1px solid #e8ecf3; border-radius: 14px; }
  .tsp-panel { position: static; width: auto; box-shadow: none; }
}

.tsp-v2legend { position: absolute; right: 64px; bottom: 16px; z-index: 5; display: grid; gap: 4px; padding: 10px 12px; background: rgba(255, 255, 255, .95); border: 1px solid #e3e8f0; border-radius: 10px; font-size: 12px; color: #374151; box-shadow: 0 4px 14px rgba(0, 0, 0, .12); }
.tsp-v2legend b { font-size: 12.5px; color: #111827; }
.tsp-v2legend span { display: flex; align-items: center; gap: 6px; font-variant-numeric: tabular-nums; }
.tsp-v2legend i { width: 18px; height: 10px; border-radius: 2px; display: inline-block; }
.tsp-v2legend small { color: #9aa3b2; font-size: 12px; }
</style>
