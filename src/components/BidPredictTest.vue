<script setup lang="ts">
/**
 * 시장분석 › 매각분석 › 낙찰가예측(운영) — 낙찰가 예측 시험대.
 * 기일 목록 파일(그날 결과) + 붙여넣은 '사건번호 주소 조회수' + 공용 매각 자료로
 * 사건마다 예상 낙찰가 · 입찰가별 낙찰확률을 내고, 결과가 있는 사건은 맞혀본 차이를 보인다.
 * 조회수 규칙은 늘 '그 사건을 뺀 나머지'로 배운다(자기 결과로 자기를 맞히지 않게).
 */
import InfoTip from './InfoTip.vue';
import type { TipRow } from '../services/tipRows';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useAuctionStore } from '../stores/auctionStore';
import { getBuildingFacts } from '../services/buildingFacts';
import { kakaoBuildingName } from '../services/addressSearch';
import { lookupAddress } from '../services/addressLookup';
import type { BuildingFacts } from '../services/publicDataApi';
import { buildingAgeOf } from '../utils/buildingAge';
import { addressWithName, buildingNameOf } from '../utils/addressName';
import { loadAgentDatasetCachedMeta, loadCal as loadCalNums, loadDayLists, loadDayListsRange, loadHits, loadHitsIn, loadHitsByNext, loadHitsByKeys, loadBidSnap, saveBidSnap, watchAgentStatus, type AgentStatus, type CalRow, type DayListRow, type HitDoc } from '../services/agentRemote';
import { withConfirmedPlan } from '../services/confirmedPlan';
import { distToTable, tableToDist, snapPath, SNAP_VER, type DistTable } from '../services/bidSnap';
import { breakEvenBidOf } from '../services/profitMath';
import { resolveRegionFromAddress } from '../services/regionResolver';
import { loadCourtDay, type CourtDayDoc } from '../services/courtDay';
import {
  BAND_NAMES, bandOf, caseKey, caseLabel, lotOf as lotParts, dongOf, fitPriceModel, fitRoundModel, fitViewModel, parseViewLines, predictRound, priceDist, roundOfRatio, roundsOf, similarBands, soldOf, viewBands,
  type BidTarget, type DayRow, type Round, type ViewPair,
} from '../services/bidPredict';

type Sold = NonNullable<ReturnType<typeof soldOf>>;
const STORE_KEY = 'bidtest.v1';
const recs = shallowRef<Sold[]>([]);
const recsInfo = ref('매각 자료를 읽는 중');
const dayRows = ref<DayRow[]>([]);
const dayName = ref('');
const dayDate = ref('');
const viewsText = ref('');
const pick = ref('');
/** 상세 상자 낙찰확률 슬라이더(50~100, 1%) — 칸은 50 · 60 · 70(추천) · 80 · 90 · 100, 사건을 바꾸면 70으로(2026-11-18 사용자 시안 A).
 * 100까지 늘린 까닭 — 남들이 80% 넘는 확률값으로 써서 감정가 70%를 넘기는 사건에 닿지 못하면 늘 패찰(2026-11-19 사용자). 시험 90% → 88~94% 이김 */
const qPct = ref(70);
/** DB에 들어 있는 목록 — 평소엔 접어 둔다(2026-11-18 사용자) */
const dbOpen = ref(false);
watch(pick, () => { qPct.value = 70; });
const Q_CELLS = [0.5, 0.6, 0.7, 0.8, 0.9, 1];
/* 띠 칸 금액은 manN(만원 단위, 쉼표 유지) — 칸이 눈금 한 칸 폭이라 원 단위 열한 자리가 안 들어갔다(2026-12-10 사용자 '스트링 사이즈 줄여'). 정확한 원은 아래 입찰가 칸 */
const Q_SPAN = 50;   // 슬라이더 50 ~ 100
const Q_VALS = Array.from({ length: Q_SPAN + 1 }, (_, i) => (50 + i) / 100);   // 값 상자 폭 — 51개 값을 겹쳐 가장 넓은 폭
/* 줄을 눌러도 화면을 굴리지 않는다 — 상세가 표 위에 있어 굴리면 위로 튀었다(2026-11-17 사용자) */
/** 표에 올릴 동(주소에 이 글이 있는 줄만, 비우면 전부) */
const dongFilter = ref('');   /* 왼쪽 지역 상자(시도 · 시군구 · 읍면동)는 뺐다(2026-12-11 사용자) — 그날 조회수를 받은 사건 전체로 예측, 동은 표 위 동 상자로 거른다 */
/** DB 기일 목록(계마다 + CSV)을 사건번호로 합친 것 — 조회수는 수집한 날짜별 */
type DbRow = DayRow & { views: Record<string, number>; from: string };
const dbRows = shallowRef<DbRow[]>([]);
/** 그 매각기일 계마다 건수 · 종류별 건수(마이가 모은 기일 목록 — 그날 그 법원 전체) */
const dayDepts = ref<Array<{ court: string; dept: string; n: number; kinds: Record<string, number>; stats: Record<string, number>; keys: string[] }>>([]);
const dbInfo = ref('');
/* 유형 — 연립다세대(연립 + 다세대 + 도생) · 아파트 · 오피스텔, 앱 · 웹 같은 이름(2026-12-10 사용자 '규칙대로') */
const KIND_GRP = ['연립다세대', '아파트', '오피스텔'];   /* 매각사례와 같은 순서 */
const kindGrp = (k: string) => (/연립|다세대|도시형|빌라/.test(k) ? '연립다세대' : /아파트/.test(k) ? '아파트' : /오피스텔/.test(k) ? '오피스텔' : k || '기타');   /* 도생은 연립다세대(정한 규칙 — 매각사례 agKindGroup 과 같다) */
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const plusDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/* 마이 명령(법원 · 기간 · 기일목록받기 · 조회수받기 · 다시시작 · 대기 · 중지)은 시장분석 › MyAgent으로 옮겼다(2026-12-04 시안 v2). 여기는 분석만.
 * 마이 상태는 조회수 받기가 끝났을 때 다시 읽으려고만 지켜본다 */
const agent = ref<AgentStatus | null>(null);
let stopAgent: (() => void) | null = null;
onMounted(() => { stopAgent = watchAgentStatus('', (st) => { agent.value = st; }, () => { agent.value = null; }); });
onBeforeUnmount(() => { stopAgent?.(); });
/** 고른 줄 풀기 — 표 줄 · 아래 자세히 상자 밖을 누르면 고른 색을 지운다(다시 누른 줄도 풀린다, 2026-11-15 사용자) */
const unpick = (e: MouseEvent) => { const t = e.target as Element | null; if (pick.value && t && !t.closest?.('.bpt-day .bpt-tbl.fixed tbody tr, .bpt-detail')) pick.value = ''; if (regOpen.value && t && !t.closest?.('.bpt-cal-reg')) regOpen.value = false; };
onMounted(() => document.addEventListener('mousedown', unpick));
onBeforeUnmount(() => document.removeEventListener('mousedown', unpick));
/* 운영자 시험용 — 화면이 쓰는 자료를 그대로 꺼내 화면 밖에서 여러 방식을 견줘 본다(읽기만, 2026-11-15) */
onMounted(() => { (window as unknown as Record<string, unknown>).__bptData = () => JSON.parse(JSON.stringify({ recs: recs.value, hitDocs: hitDocs.value, facts: extFacts.value, dbRows: dbRows.value })); });
/* 도로명 주소(탱크옥션 사건 일부 — 검암동 500건 중 83건)는 지번 주소로 바꿔 쓴다. 건물명 · 엘베 · 대장 · 동 거르기가 모두 동 · 지번으로 묶이기 때문(2026-11-16).
 * 카카오 주소 변환(이 브라우저에 저장), 못 바꾸면 그대로. 원래 주소는 복사용으로 남긴다 */
const rawAddr = new Map<string, string>();
const jibunMemo = new Map<string, string>();
const toJibun = async (a: string): Promise<string> => {
  if (!a || lotParts(a).dong) return a;
  const hit = jibunMemo.get(a); if (hit !== undefined) return hit;
  const road = a.replace(/\s*\(.*$/, '').split(',')[0].trim();
  const unit = (a.split(',')[1] ?? '').replace(/\s*\(.*$/, '').trim();
  const name = a.match(/\([^,()]*,\s*([^()]+)\)/)?.[1]?.trim() ?? '';
  let out = a;
  try { const r = await resolveRegionFromAddress(road); if (r?.dong && r.jibun) out = [r.sido, r.sigungu, r.dong, r.jibun, name, unit].filter(Boolean).join(' '); } catch { /* 그대로 */ }
  jibunMemo.set(a, out); if (out !== a) rawAddr.set(out, a);
  return out;
};
const withJibun = async <T extends { addr: string }>(xs: T[]): Promise<T[]> => {
  const out = [...xs];
  for (let i = 0; i < out.length; i += 6) await Promise.all(out.slice(i, i + 6).map(async (x, j) => { const a = await toJibun(x.addr); if (a !== x.addr) out[i + j] = { ...x, addr: a }; }));
  return out;
};
/* ===== 미리 계산 한 장(2026-12-12 사용자 '탱크옥션처럼 계산 끝낸 결과만') — 집 PC 가 이 화면과 같은 코드로 날마다 계산해 bidPredict/snap/{날짜} 에 둔다.
 * 있으면 사건 차트(25MB) · 매각 자료(9MB) · 건축물대장 · 주소 변환을 받지 않고 그 한 장으로 그린다. 동을 고르거나 채점하기 · 엘베자료를 누르면 예전처럼 직접 계산 ===== */
type SnapPred = { b: DistTable; a: DistTable | null; pb: number[]; pa: number[] | null; p0: number | null; simN: number; loose: boolean; vmN: number; expBids: number | null };
type Snap = { v: number; day: string; at: string; items: Item[]; preds: Array<[string, SnapPred]>; sell: Array<[string, { pSold: number; pi: number[]; expBids: number }]>;
  month: { m: string; out: Array<[string, number]>; bins: number[][]; outC: Array<[string, Array<[string, number]>]> }; cap: Array<[number, number]>;
  meta: Record<string, [string, string, string, string]>; lots: Record<string, [number | null, number | null, string]>; jibun: Record<string, string> };
const snap = shallowRef<Snap | null>(null);
const snapState = ref<'wait' | 'on' | 'off'>('wait');
const fullWanted = ref(false);   /* 채점하기 · 엘베자료 · 집 PC 계산기 — 원자료를 받아 직접 계산 */
const snapMemo = new Map<string, Promise<Snap | null>>();
const snapFor = (day: string): Promise<Snap | null> => {
  if (!day) return Promise.resolve(null);
  let p = snapMemo.get(day);
  if (!p) { p = loadBidSnap<Snap>(snapPath(day)).then((x) => (x && x.v === SNAP_VER && x.day === day ? x : null)); snapMemo.set(day, p); }
  return p;
};
const snapOn = computed(() => !!snap.value && snap.value.day === dayDate.value && !dongFilter.value.trim() && !fullWanted.value && !parseViewLines(viewsText.value).length);
/** 원자료가 필요한가 — 한 장을 찾아본 뒤 없거나 못 쓰는 경우만 */
const needFull = computed(() => snapState.value !== 'wait' && !snapOn.value);
const snapAt = computed(() => (snapOn.value && snap.value ? new Date(snap.value.at) : null));
watch(dayDate, async (d) => {
  snapState.value = 'wait';
  const x = await snapFor(d); if (d !== dayDate.value) return;
  snap.value = x;
  if (x) {
    Object.entries(x.jibun ?? {}).forEach(([a, j]) => { jibunMemo.set(a, j); if (j !== a) rawAddr.set(j, a); });
    const pe: Record<string, number | null> = {}; const py: Record<string, number | null> = {}; const pn: Record<string, string> = {};
    Object.entries(x.lots ?? {}).forEach(([k, [e, y, n]]) => { pe[k] = e; py[k] = y; if (n) pn[k] = n; });
    elevs.value = { ...elevs.value, ...pe }; bldYears.value = { ...bldYears.value, ...py }; bldNames.value = { ...bldNames.value, ...pn };
  }
  snapState.value = x ? 'on' : 'off';
}, { immediate: true });
/** 그 매각기일의 DB 목록 읽기 */
const loadDb = async () => {
  if (!dayDate.value) { dbRows.value = []; dbInfo.value = ''; dayDepts.value = []; return; }
  try {
    { const x = await snapFor(dayDate.value); if (x) Object.entries(x.jibun ?? {}).forEach(([a, j]) => jibunMemo.set(a, j)); }   /* 한 장의 주소 변환을 먼저 — 카카오를 수백 번 부르지 않게 */
    const docs = (await loadDayLists(dayDate.value)).filter((d) => regOkCourt(d.court || ''));   /* 법원 상자에서 고른 지역의 계만(인천만 켜면 수원 9계는 빠진다, 2026-12-11 사용자) */
    /* 법원 물건이 기본(2026-12-15 사용자 '나머지는 다 법원에서, 마이는 응찰자와 조회수만') — 마이(탱크) 줄은 같은 사건에 조회수 · 응찰자수 · 2등가만 붙인다. 법원에 없는 사건은 마이 줄 그대로 */
    const cdocs = (await loadCourtDay(dayDate.value).catch(() => [] as CourtDayDoc[])).filter((d) => regOkCourt(d.court || ''));
    const m = new Map<string, DbRow>();
    const empty = (key: string): DbRow => ({ key, kind: '', addr: '', area: null, appr: 0, min: 0, sold: 0, second: 0, bids: 0, status: '', date: '', views: {}, from: '' });
    const label = (prev: string, add: string) => (prev ? (prev.split(' · ').includes(add) ? prev : `${prev} · ${add}`) : add);
    const pickN = (a: number | undefined, b: number) => (a && a > 0 ? a : b);
    /* 법원마다 따로 — 다른 법원의 같은 사건번호(예: 2026-4612 서울남부 · 의정부고양)가 한 줄로 섞이지 않게(2026-12-15). 법원 모르는 CSV 줄만 번호로 찾는다 */
    const at = (court: string, key: string) => m.get(`${court}|${key}`);
    const look = (court: string, key: string) => {
      const alt = [key, key.replace(/\(1\)$/, ''), `${key}(1)`];
      if (court) { for (const k of alt) { const o = at(court, k); if (o) return { mk: `${court}|${o.key}`, o }; } return null; }
      for (const [mk, o] of m) if (alt.includes(o.key)) return { mk, o };
      return null;
    };
    const putCourt = (court: string, r: DayListRow & { date?: string }) => { m.set(`${court}|${r.key}`, { ...empty(r.key), kind: r.kind || '', addr: r.addr || '', area: r.area ?? null, appr: r.appr || 0, min: r.min || 0, sold: r.sold || 0, status: r.status || '', date: String(r.date ?? ''), from: '법원' }); };
    const put = (court: string, r: DayListRow, csv: boolean) => {
      const hit = look(court, r.key); const o = hit?.o; const key = hit ? hit.mk : `${court}|${r.key}`;
      const base: DbRow = o ?? empty(r.key);
      const from = label(base.from, csv ? 'CSV' : 'MyAgent');
      if (o && o.from.startsWith('법원')) {   /* 법원 줄 — 탱크 값은 법원에 없는 칸만 */
        m.set(key, { ...base, sold: pickN(base.sold, r.sold || 0), second: pickN(r.second, base.second), bids: pickN(r.bids, base.bids), views: { ...base.views, ...(r.views ?? {}) }, from });
        return;
      }
      m.set(key, { ...base, kind: base.kind || r.kind || '', addr: base.addr || r.addr || '', area: base.area ?? r.area ?? null, appr: pickN(r.appr, base.appr), min: csv && base.min ? base.min : pickN(r.min, base.min),
        sold: pickN(r.sold, base.sold), second: pickN(r.second, base.second), bids: pickN(r.bids, base.bids), status: base.status || r.status || '', date: base.date || String((r as { date?: string }).date ?? ''), views: { ...base.views, ...(r.views ?? {}) }, from });
    };
    cdocs.forEach((d) => d.rows.forEach((r) => putCourt(d.court, r)));
    docs.filter((d) => d.by === 'agent').forEach((d) => d.rows.forEach((r) => put(d.court || '', r, false)));
    docs.filter((d) => d.by !== 'agent').forEach((d) => d.rows.forEach((r) => put('', r, true)));
    dbRows.value = await withJibun([...m.values()]);
    /* 계마다 — 법원 계가 먼저, 법원에 없는 계만 마이 기일목록으로 */
    const groups = new Map<string, { court: string; dept: string; rows: DayListRow[] }>();
    cdocs.forEach((d) => groups.set(`${d.court}|${d.dept}`, { court: d.court, dept: d.dept, rows: d.rows }));
    docs.filter((d) => d.by === 'agent').forEach((d) => { const k = `${d.court}|${d.dept}`; if (!groups.has(k)) groups.set(k, { court: d.court, dept: d.dept, rows: d.rows }); });
    dayDepts.value = [...groups.values()].map((d) => {
      const kinds: Record<string, number> = {}; const stats: Record<string, number> = {};
      d.rows.forEach((r) => { const k = kindGrp(r.kind || ''); kinds[k] = (kinds[k] ?? 0) + 1; const s = statOfRow(r); stats[s] = (stats[s] ?? 0) + 1; });
      return { court: d.court, dept: d.dept, n: d.rows.length, kinds, stats, keys: d.rows.map((r) => r.key) };
    }).sort((a, b) => (parseInt(a.dept, 10) || 0) - (parseInt(b.dept, 10) || 0));
    deptDay.value = dayDate.value;
    // 매각기일 옆 한 줄 — '인천-본원 5계 · 8계 370건'(계마다 문서 하나, 건수는 겹친 사건 뺀 합)
    const gl = [...groups.values()]; const courts = [...new Set(gl.map((d) => d.court).filter(Boolean))]; const depts = gl.filter((d) => d.dept).map((d) => d.dept.replace(/^경매/, ''));
    dbInfo.value = gl.length || docs.length ? `${courts.join(' · ')} ${depts.length ? depts.join(' · ') : 'CSV'} ${m.size.toLocaleString('ko-KR')}건` : '기일목록 없음';
  } catch { dbInfo.value = '기일목록을 읽지 못했습니다'; }
};
watch(dayDate, () => { void loadDb(); }, { immediate: true });
/** 기일 목록 한 줄의 그날 현황 — 매각 · 유찰(다음 기일로 넘어감) · 입찰 전 · 그 밖(취하 · 변경 …) */
function statOfRow(r: DayListRow & { date?: string }): string {
  const s = String(r.status || '');
  /* 탱크 현황 이름 그대로 — 신건 · 유찰 · 변경 · 취하 · 기각 · 미진행 · 매각('입찰 전' 대신, 2026-12-11 사용자) */
  if (s.includes('매각')) return '매각';
  if (/변경/.test(s)) return '변경'; if (/취하/.test(s)) return '취하'; if (/기각/.test(s)) return '기각'; if (/정지|미진행|연기|불허/.test(s)) return '미진행';
  const upcoming = dayDate.value >= todayIso();
  if (s.includes('유찰')) return upcoming || (r.date && dayDate.value && r.date > dayDate.value) ? '유찰' : '미진행';   /* 지난 날 — 다음 기일로 넘어갔으면 유찰, 아니면 미진행 */
  if (s.includes('신건')) return upcoming ? '신건' : r.date && dayDate.value && r.date > dayDate.value ? '유찰' : '미진행';
  return s.replace(/\s.*$/, '') || '기타';
}

/** 그 동 사건별 날짜별 조회수(마이가 차트에서 모은 것) → 회차표 */
const hitDocs = shallowRef<HitDoc[]>([]);
const hitDay = ref('');
const deptDay = ref('');   /* 기일목록(dayDepts)을 다 읽은 날 — 차트 빈칸(사건번호로 더 받기)은 그날 목록으로 센다 */   /* 차트를 다 받은 날(집 PC 계산기가 기다리는 신호) */
const hitInfo = ref('');
const hitRange = ref('');   // 조회수가 있는 첫날 ~ 끝날
/** '검암동 주택 사건 500건' 말풍선 — 조회수수집이 사건마다 같이 받아 오는 것 */
/** 두 상자 제목 옆 ⓘ — 쓰는 자료 · 규칙(2026-12-04 사용자) */
const LIST_TIP: TipRow[] = [
  ['기일목록', '매일 아침 7시 · 다음 기일(토 · 일 건너뜀) · 서울 · 인천 · 경기 16개 법원 · 계별 사건 목록'],
  ['조회수', '같은 때 · 그날 주택 사건 전부의 날짜별 조회수 차트 · 오늘 받은 사건은 다시 안 받음'],
  ['기일 없는 법원', '건너뜀 · 다음 기일은 그 전날 아침에'],
  ['결과', '평일 저녁 6시 그날 기일 결과(낙찰 · 유찰 · 응찰 · 낙찰가)를 조회수 차트에 · 매각사례는 다음 날 아침 10시'],
  ['범위', '시도 · 시군구 · 읍면동 · 고른 범위 안 사건만'],
];
const CAL_TIP: TipRow[] = [
  ['숫자', '탱크 달력 숫자 · 날짜 · 법원 · 계별 물건 수'],
  ['받는 때', '매일 아침 7시 · 이번 달 · 다음 달 통째로 다시 읽어 덮어씀'],
  ['괄호', '고른 범위 안 물건 수 · 그날 기일목록 받은 날만'],
  ['경쟁↓', '응찰확률 30%↓ · 예상응찰 1명↓ · 조회수 차트 있는 사건만'],
  ['빨간 날', '그달 물건 많은 날 3일'],
];
const HIT_TIP: TipRow[] = [['사건', '사건번호 · 주소 · 유형 · 면적 · 감정가'], ['결과', '낙찰가 · 응찰자수 · 2등 가격 · 유찰 횟수'], ['기일', '회차마다 날짜 · 결과, 다음 매각기일'], ['조회수', '날마다 조회수 · 유효조회수(그날 하루치)']];
const loadHitDocs = async () => {
  const dong = dongFilter.value.trim();
  const region = !dong && (selSgg.value || selSido.value);
  if (!/(동|가|읍|면|리)$/.test(dong) && !region) {
    /* 지역 없음 — 그날 조회수를 받은 사건 + 그 동들의 지난 차트 전부(마이가 기일 전날 법원 단위로 받은 것, 2026-12-11) */
    if (!dayDate.value) { hitDocs.value = []; hitInfo.value = ''; hitRange.value = ''; return; }
    { const x = await snapFor(dayDate.value); if (x && !fullWanted.value && !parseViewLines(viewsText.value).length) { hitDocs.value = []; hitDay.value = ''; hitInfo.value = ''; hitRange.value = ''; return; } }   /* 한 장이 있으면 차트를 받지 않는다 */
    try { const d0 = dayDate.value; for (let i = 0; i < 60 && deptDay.value !== d0; i++) await new Promise((r) => setTimeout(r, 250));   /* 날을 바꾼 직후엔 기일목록이 앞 날 것이라 빠진 사건 수가 틀렸다(12-11 이 145 ↔ 77, 2026-12-12) */
      const byNext = await loadHitsByNext(d0); const have = new Set(byNext.map((h) => h.key)); const miss = dayDepts.value.flatMap((d) => d.keys).filter((k) => !have.has(k)); const day = miss.length ? [...byNext, ...await loadHitsByKeys(miss)] : byNext;   /* 결과가 들어와 next 가 바뀐 그날 사건도(2026-12-11) */ const more = await loadHitsIn([...new Set(day.map((h) => h.dong).filter(Boolean))]);
      const m = new Map<string, HitDoc>(); [...more, ...day].forEach((h) => m.set(h.tid, h)); if (d0 === dayDate.value) { hitDocs.value = await withJibun([...m.values()]); hitDay.value = d0; }
    } catch { hitDocs.value = []; }
    hitInfo.value = ''; hitRange.value = ''; return;
  }
  // 기간 = 조회수가 있는 날만(차트 끝의 다음 기일 날짜는 뺀다)
  try {
    let docs: HitDoc[];
    if (dong) docs = await loadHits(dong);
    else {
      /* 범위(시군구 · 시도) — 그 범위 동들의 차트 + 고른 날 사건 전부(MyAgent 가 기일 전날 법원 단위로 받은 것) 중 범위 안(2026-12-04 사용자) */
      const g = regTree.value.get(selSido.value); const dongs = selSgg.value ? [...(g?.get(selSgg.value) ?? [])] : [...(g?.values() ?? [])].flatMap((x) => [...x]);
      const [a, b] = await Promise.all([loadHitsIn(dongs), dayDate.value ? loadHitsByNext(dayDate.value) : Promise.resolve([] as HitDoc[])]);
      const m = new Map<string, HitDoc>(); [...a, ...b.filter((h) => inRegion(h.addr))].forEach((h) => m.set(h.tid, h)); docs = [...m.values()];
    }
    hitDocs.value = await withJibun(docs);
    const ds = hitDocs.value.flatMap((h) => h.hd.filter((_, i) => (h.hc[i] ?? 0) > 0)).map((d) => d.replace(/\D/g, '')).filter((d) => d.length === 8 && d <= todayIso().replace(/\D/g, '')).sort();
    const lab = regionLabel.value; const dot = (d: string) => `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6, 8)}`;
    hitInfo.value = hitDocs.value.length ? `${lab} 주택 사건 ${hitDocs.value.length.toLocaleString('ko-KR')}건 · 날짜별 조회수` : `${lab} 사건 조회수가 아직 없습니다`;
    hitRange.value = ds.length ? `${dot(ds[0])} ~ ${dot(ds[ds.length - 1])}` : '';
  } catch { hitInfo.value = '사건 차트를 읽지 못했습니다'; hitRange.value = ''; }
};
watch(() => agent.value?.message, (m, o) => { if (m && m !== o && m.startsWith('조회수 수집 끝')) void loadHitDocs(); });
watch(fullWanted, (v) => { if (v) void loadHitDocs(); });
const hitRounds = computed<Round[]>(() => hitDocs.value.flatMap((h) => roundsOf(h)));
/** 다가오는 기일을 며칠 앞서 모았으면(전날까지 안 닿음) 그 날수 — 배울 때도 매각 그 날수 앞 값으로 맞춘다 */
/** 그날 조회수를 며칠 전까지 셀지 — 날마다 다르다. 달력 칸도 그 날의 값으로 센다(고른 날이 바뀌어도 다른 날 숫자가 안 흔들리게, 2026-12-04) */
const leadOf = (day: string) => {
  const up = hitRounds.value.filter((r) => r.date === day).map((r) => r.upTo).filter(Boolean).sort().pop();
  if (!up || !day) return 0;
  return Math.max(0, Math.round((new Date(`${day}T00:00:00Z`).getTime() - new Date(`${up}T00:00:00Z`).getTime()) / 864e5) - 1);
};
const leadDays = computed(() => leadOf(dayDate.value));
const roundsAt = computed<Round[]>(() => (leadDays.value ? hitDocs.value.flatMap((h) => roundsOf(h, undefined, leadDays.value)) : hitRounds.value));
/** 매각 · 유찰 확률은 유효조회수(그날 본 사람 수)로 — 6월 ~ 11-12 시험에서 확률 오차(Brier) 0.1236 → 0.1176. 응찰 인원 · 낙찰가는 조회수 그대로(유효조회수로 바꾸면 낙찰가가 7.19 → 7.55% 로 나빠졌다, 2026-11-15) */
const effOf = (h: HitDoc) => ({ ...h, hc: h.he });
const roundsAtE = computed<Round[]>(() => hitDocs.value.flatMap((h) => roundsOf(effOf(h), undefined, leadDays.value || 0)));
/** 이 매각기일 회차 — 붙여넣은 글이 없고 차트 자료가 있으면 이것으로 맞힌다 */
const dayRounds = computed(() => (parseViewLines(viewsText.value).length ? [] : roundsAt.value.filter((r) => r.date === dayDate.value)));
const useHits = computed(() => snapOn.value || dayRounds.value.length > 0);   /* 그날 사건의 조회수 차트가 있으면(동 · 범위 모두) 차트로 */
/** 그날 이전 회차로만 배운 규칙(누적 조회수 + 마지막 7일 + 회차) */
/** 조회 기간 — 예측에 쓰는 과거 사례를 고른 날 기준 최근 N개월로(0 = 있는 만큼 전부). 기본 1년(2026-12-04 사용자) */
const winM = ref(24);   /* 기간 고르기는 뺐다 — 받아 둔 2년치 전부, 최근일수록 무겁게(가격 180일 · 인원 60일 반감)라 따로 자를 까닭이 없다(2026-12-10 사용자) */
const winFrom = computed(() => { if (!winM.value || !dayDate.value) return ''; const d = new Date(`${dayDate.value}T00:00:00`); d.setMonth(d.getMonth() - winM.value); const z = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; });
const inWin = (date: string) => !winFrom.value || String(date).replace(/\./g, '-').slice(0, 10) >= winFrom.value;
const roundsWin = computed(() => roundsAt.value.filter((r) => inWin(r.date)));
const roundsWinE = computed(() => roundsAtE.value.filter((r) => inWin(r.date)));
const roundModel = computed(() => (useHits.value ? fitRoundModel(roundsWin.value, dayDate.value, extReady.value ? xfRound : undefined) : null));
const roundModelE = computed(() => (useHits.value ? fitRoundModel(roundsWinE.value, dayDate.value) : null));   // 덧붙임 없이 — 시험에서 확률 오차 0.1176 → 0.1131   // 시세 · 입지 자료가 있으면 같이(6월 ~ 11-12 시험에서 낙찰가 7.6% → 7.2%)

try {
  const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null') as { dayRows?: DayRow[]; dayName?: string; dayDate?: string; viewsText?: string; pick?: string } | null;
  if (s) { dayRows.value = s.dayRows ?? []; dayName.value = s.dayName ?? ''; dayDate.value = s.dayDate ?? '';  pick.value = s.pick ?? ''; }
} catch { /* 그만 */ }
/* 기억해 둔 매각기일이 지난 날이면 — 오늘 이후 기일목록이 있는 가장 가까운 날로 연다. 지난 날(목록이 지워진 날)로 열려 필터가 다 비어 '안 된다'처럼 보였다(2026-12-10 사용자) */
const initDayP = (async () => {
  const t = todayIso();   /* 처음은 늘 오늘(없으면 다음 기일) — 예전에 고른 날을 남기지 않는다(2026-12-11 사용자 '오늘 날짜를 알려주게') */
  try {
    const end = new Date(Date.now() + 35 * 864e5).toISOString().slice(0, 10);
    let ds = [...new Set((await loadDayListsRange(t, end)).map((d) => d.date))].filter(Boolean).sort();
    if (!ds.length) { const from = new Date(Date.now() - 35 * 864e5).toISOString().slice(0, 10); ds = [...new Set((await loadDayListsRange(from, t)).map((d) => d.date))].filter(Boolean).sort().reverse(); }   // 앞으로 것이 없으면(마이가 아직 못 받음) 가장 최근 날
    if (ds.length) dayDate.value = ds[0];
  } catch { /* 그대로 */ }
})();
watch([dayRows, dayName, dayDate, viewsText, pick, dongFilter], () => {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ dayRows: dayRows.value, dayName: dayName.value, dayDate: dayDate.value, viewsText: viewsText.value, pick: pick.value, dong: dongFilter.value })); } catch { /* 그만 */ }
});

let recsBusy = false; let recsTry = 0; let recsErr = '';
const loadRecs = async () => {
  if (recsBusy || recs.value.length) return; recsBusy = true;
  try {
    const { recs: raw, meta } = await loadAgentDatasetCachedMeta();   /* 이 브라우저에 같은 판이 있으면 바로(지역 칸이 몇 초 비어 '안 눌린다'였다, 2026-12-10) */
    recs.value = raw.map(soldOf).filter((r): r is Sold => !!r);
    const at = meta?.updatedAt?.toMillis?.();
    recsInfo.value = `공용 매각 자료 ${recs.value.length.toLocaleString('ko-KR')}건${at ? ` · ${new Date(at).toLocaleDateString('ko-KR')} 기준` : ''}`;
  } catch (e) { recsInfo.value = '매각 자료를 읽지 못했습니다. 운영자 계정인지 확인해 주세요.'; recsErr = String((e as Error)?.message ?? e).slice(0, 160); if (recsTry < 5) { recsTry += 1; setTimeout(() => { void loadRecs(); }, 4000); } }   /* 로그인 확인 전에 불러 막힐 수 있어 몇 번 더 */
  finally { recsBusy = false; }
};
watch(needFull, (v) => { if (v) void loadRecs(); }, { immediate: true });   /* 한 장이 있으면 매각 자료 13,000건을 받지 않는다 */

/* 기일목록 파일 칸은 뺐다(2026-12-04 사용자 '필요 없잖아') — 기일목록은 MyAgent가 DB 에 넣는다 */

const won = (n: number) => Math.round(n).toLocaleString('ko-KR');
const man = (n: number) => { const m = Math.round(n / 1e4); const e = Math.floor(m / 1e4); const r = m % 1e4; return e ? `${e}억${r ? ` ${r.toLocaleString('ko-KR')}만` : ''}` : `${r.toLocaleString('ko-KR')}만`; };
/** 만 단위만 — '9,660만' · '10,607만'(억으로 끊지 않아 끝자리가 세로로 맞는다) */
const manN = (n: number) => `${Math.round(n / 1e4).toLocaleString('ko-KR')}만`;
/* ===== 채권자 · 허그(주택도시보증공사) — 검암동 500건 중 374건이 허그 채권(2026-11-16). 허그는 보증금 채권으로 입찰해 낙찰가가 사람 수와 상관없이 정해지는 편.
 * 예상 낙찰가를 허그 기준(같은 차수 허그 매각 낙찰가÷감정가 중앙값)으로 옮기던 것은 뺐다(2026-11-17 사용자) — 모든 사건 일반 방식. 허그는 칩으로만 ===== */
const credOf = computed(() => (snapOn.value ? new Map(Object.entries(snap.value!.meta).map(([k, v]) => [k, v[0]])) : new Map(hitDocs.value.map((h) => [h.key, h.creditor]))));
const isHug = (key: string) => /주택도시보증/.test(credOf.value.get(key) ?? '');
/** 허그가 직접 낙찰 — 탱크는 낙찰자를 가림 글자로 준다. '주○○○○○○○'(여덟 자)이고 채권자가 허그면 주택도시보증공사로 본다(2026-11-17 사용자 — 칩은 실제 낙찰가에만) */
const winOf = computed(() => (snapOn.value ? new Map(Object.entries(snap.value!.meta).filter(([, v]) => v[1]).map(([k, v]) => [k, v[1]])) : new Map(hitDocs.value.map((h) => [h.key, h.winner]))));
/** 신건 날짜(1차 매각기일, 없으면 최초진행일) — 감정가 밑 '신건 26.09.07'. 감정 시점이 오래돼 감정가가 높게 잡힌 물건을 가려 보려고(2026-11-19 사용자) */
const firstSaleOf = computed(() => snapOn.value ? new Map(Object.entries(snap.value!.meta).filter(([, v]) => v[2]).map(([k, v]) => [k, v[2]])) : new Map(hitDocs.value.map((h) => [h.key, (h.ev.find((e) => e.l === '1차 매각기일') ?? h.ev.find((e) => e.l === '최초진행일'))?.d ?? ''])));
const ymdDot = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(2, 4)}.${d.slice(5, 7)}.${d.slice(8)}` : '');
/** LH(한국토지주택공사)도 허그와 같다 — 공공 매입이라 경쟁 상대가 아니고 실질 낙찰가는 2등(2026-12-11 사용자) */
const isLhName = (w: string) => /한국토지주택공사|^LH$|^한○{7}$/.test(w);
const lhWon = (key: string) => isLhName(winOf.value.get(key) ?? '');
const hugWon = (key: string) => { const w = winOf.value.get(key) ?? ''; return /주택도시보증/.test(w) || (/^주○{7}$/.test(w) && isHug(key)) || isLhName(w); };
/* ===== 실질 낙찰가(2026-11-19 사용자) — 허그 · 실거주자는 우리 경쟁 상대가 아니다. 허그가 1등이면 2등(일반 입찰자) 가격, 허그 혼자면 최저가, 아니면 1등가.
 * 예상 낙찰가 · 입찰가별 낙찰확률은 이 값으로 배우고, 이김 판정 · 채점 · 차이도 이 값으로(6/1~11/19 매각 143건 시험: 낙찰확률 어긋남 6.2 → 1.1%p) ===== */
/* 학습 · 채점 모두 1등가(2026-12-11 사용자 '학습도 1등가로') — 예전에는 허그 · LH 낙찰을 2등가(없으면 최저가)로 바꿔 배웠다 */
const realOfHit = (_key: string, sold: number, _bids: number, _second: number, _min: number) => sold;
const realByDay = computed(() => { const m = new Map<string, number>(); hitRounds.value.forEach((r) => { if (r.result === 'sold' && r.bids > 0 && hugWon(r.key)) m.set(`${r.key}|${r.date}`, realOfHit(r.key, r.sold, r.bids, r.second, r.min)); }); return m; });
/** 가격식을 배울 매각 자료 — 허그 낙찰 줄은 실질가로 바꾸고 응찰자에서 허그를 뺀다 */
const recsReal = computed<Sold[]>(() => { const m = realByDay.value; if (!m.size) return recs.value; return recs.value.map((x) => { const v = m.get(`${x.key}|${x.d}`); return v == null || v === x.sold ? x : { ...x, sold: v, mx: v / x.min, bids: Math.max(1, (x.bids ?? 1) - 1) }; }); });
const realOf = (it: { key: string; result: { sold: number; bids: number; second: number } | null; target: { min: number } | null }) => (it.result ? realOfHit(it.key, it.result.sold, it.result.bids, it.result.second, it.target?.min ?? 0) : 0);
/** 채권자 허그 사건 — 허그가 가져간 비율(최근 30일 같은 차수 매각) · 마지막 허그 낙찰가율. 알고 있을 정보만, 값에는 넣지 않는다(2026-11-19 사용자) */
const hugNote = (it: Item) => {
  if (!isHug(it.key) || !it.target) return '';
  const day = dayDate.value || todayIso(); const from = plusDays(day, -30); const rd = it.target.round;
  const sold = hitRounds.value.filter((r) => r.result === 'sold' && r.bids > 0 && r.round === rd && r.date < day && isHug(r.key));
  const near = sold.filter((r) => r.date >= from); const won = near.filter((r) => hugWon(r.key)).length;
  const last = sold.filter((r) => hugWon(r.key)).sort((a, b) => a.date.localeCompare(b.date)).pop();
  if (!near.length && !last) return '';
  return `최근 30일 ${rd + 1}차 매각 ${near.length}건 중 ${won}건 허그 낙찰${near.length ? `(${pct(won / near.length)})` : ''}${last ? ` · 마지막 허그 낙찰 감정가 ${apprPct(last.sold, last.appr)}(${last.date.slice(5).replace('-', '.')})` : ''}`;
};
const LH_WON_TIP = 'LH 낙찰 · 한국토지주택공사 — 허그처럼 공공 매입이라 경쟁 상대가 아닙니다, 실질 낙찰가는 2등(응찰 1명이면 2등 없음)';
const HUG_WON_TIP = '허그 낙찰 · 낙찰자 주○○○○○○○(주택도시보증공사) — 채권자인 허그가 보증금 채권으로 직접 받았습니다';
/** 채권자 짧게 — '주택도시보증공사' → 허그, '서울보증보험(주)' → 서울보증보험 */
const credShort = (key: string) => { const c = credOf.value.get(key) ?? ''; return !c ? '' : /주택도시보증/.test(c) ? '허그' : c.replace(/\(주\)|주식회사|㈜/g, '').trim().slice(0, 7); };
const pct = (x: number) => `${Math.round(x * 100)}%`;
/** 주소 복사 — 지도 · 로드뷰에서 입지 · 개별성을 볼 때 붙여 넣으려고(2026-11-14 사용자). 괄호 안 도로명 등은 뺀 지번 주소 */
const copiedKey = ref('');
let copyTimer: ReturnType<typeof setTimeout> | null = null;
/** 표에 보일 주소 — 동부터('검암동 523-2 시크릿가든4차 4층402호'). 시 · 구는 빼고, 복사 단추는 전체 주소 */
const shortAddr = (a: string) => { const m = a.match(/[가-힣0-9]+(?:동|가|읍|면|리)\s+(?:산\s*)?\d/); return m && m.index ? a.slice(m.index) : a; };
/** 표 주소 — 주소에 건물명이 없으면 건축물대장 건물명(없으면 같은 지번 다른 사건 주소의 이름)을 끼운다('검암동 634-7 ○○빌라 2층202호'). 복사는 원래 주소 그대로 */
/** 지번마다 다른 사건 주소에 적힌 건물명 — 대장에 이름이 없는 필지(검암동 129곳 중 100곳)를 채운다 */
const nameByLot = computed(() => { const m = new Map<string, string>(); [...hitDocs.value.map((h) => h.addr), ...recs.value.map((r) => r.addr)].forEach((a) => { const n = buildingNameOf(a); if (!n) return; const l = lotParts(a); const k = `${l.dong} ${l.jibun}`; if (!m.has(k)) m.set(k, n); }); return m; });
/* 이름 출처 — ① 동 단위로 받은 대장(extFacts) ② 줄마다 엘베 · 연식을 채우며 읽은 대장, 대장에 이름이 없으면 카카오 주소 검색(bldNames, 2026-11-19 — '검암동 614-3 3층301호'처럼 빠졌다) ③ 같은 지번 다른 사건 주소 */
const nameOfAddr = (a: string) => { const l = lotParts(a); const k = `${l.dong} ${l.jibun}`; return extFacts.value[k]?.name || bldNames.value[lotOf(a)] || nameByLot.value.get(k); };
/** 건물명을 끼운 주소 — 사건별 예측 표 · 내비게이터 · 어디로 갈까가 모두 이 함수를 쓴다(2026-11-19 사용자 — 내비게이터만 '모드니에'가 빠졌다) */
const fullAddr = (a: string) => addressWithName(a, nameOfAddr(a));
const tblAddr = (a: string) => shortAddr(fullAddr(a));
/** 표 주소 두 줄 — 지번까지 윗줄, 건물명 · 동호수는 아랫줄(2026-11-16 사용자). 지번이 없으면 한 줄 */
const addrLines = (a: string): [string, string] => {
  const parts = tblAddr(a).split(/\s+/).filter(Boolean);
  let last = -1; parts.forEach((t, i) => { if (/^\d+(-\d+)?,?$/.test(t)) last = i; });
  if (last < 0) return [parts.join(' '), ''];
  return [parts.slice(0, last + 1).join(' ').replace(/,$/, ''), parts.slice(last + 1).join(' ')];
};
const copyAddr = async (it: { key: string; addr: string }) => {
  const text = (rawAddr.get(it.addr) ?? it.addr).replace(/\s*\(.*$/, '').replace(/\s*외\s*\d+필지\s*$/, '').trim();
  try { await navigator.clipboard.writeText(text); }
  catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch { /* 그만 */ } ta.remove(); }
  copiedKey.value = it.key; if (copyTimer) clearTimeout(copyTimer); copyTimer = setTimeout(() => { copiedKey.value = ''; }, 1500);
};
/** 엘베 — 건축물대장 승강기 수(매각사례 표와 같은 출처). 표에 보이는 줄의 지번만, 한 번 받은 건 이 화면에 남긴다 */
const elevs = ref<Record<string, number | null>>({});
/** 연식 — 매각사례에 같은 지번 기록이 없으면 건축물대장 사용승인 해 */
const bldYears = ref<Record<string, number | null>>({});
/** 지번(lotOf)마다 건축물대장 건물명 — 엘베 · 연식과 같이 읽는다. 빈 글 = 대장에 이름 없음 */
const bldNames = ref<Record<string, string>>({});
const yearShow = (it: Item) => it.target?.year || bldYears.value[lotOf(it.addr)] || null;
const lotOf = (addr: string) => addr.replace(/\s*\(.*$/, '').replace(/\s*외\s*\d+필지.*$/, '').match(/^(.*?(?:동|가|읍|면|리)\s+(?:산\s*)?\d+(?:-\d+)?)/)?.[1]?.replace(/\s+/g, ' ') ?? '';
const elevOf = (addr: string): number | null | undefined => { const k = lotOf(addr); return k ? elevs.value[k] : null; };
let elevBusy = false;
const fillElevs = async () => {
  if (elevBusy) return; elevBusy = true;
  try {
    const want = [...new Set(shownItems.value.map((it) => lotOf(it.addr)).filter((k) => k && !(k in elevs.value)))].slice(0, 400);
    /* 받은 값은 12곳마다 한 번에 넣는다 — 한 곳마다 넣으면 표 전체를 다시 그려 0.07초씩 수백 번 멈췄다(2026-12-04) */
    const pe: Record<string, number | null> = {}; const py: Record<string, number | null> = {}; const pn: Record<string, string> = {};
    const flush = () => { if (!Object.keys(pe).length) return; elevs.value = { ...elevs.value, ...pe }; bldYears.value = { ...bldYears.value, ...py }; bldNames.value = { ...bldNames.value, ...pn }; Object.keys(pe).forEach((k) => { delete pe[k]; delete py[k]; delete pn[k]; }); };
    for (let i = 0; i < want.length; i += 3) {
      await Promise.all(want.slice(i, i + 3).map(async (k) => { const f = await getBuildingFacts(k); pe[k] = f ? f.elevator : null; py[k] = f?.year ?? null; const nm = String(f?.name ?? '').trim() || await kakaoBuildingName(k) || await lookupAddress(k).then((r) => String(r.price?.name ?? '').trim()).catch(() => ''); pn[k] = nm; }));   /* 대장에 이름이 없으면 카카오 주소 검색의 건물명, 그래도 없으면 공동주택가격 단지명(2026-11-20) */
      if ((i / 3) % 4 === 3) flush();
    }
    flush();
  } finally { elevBusy = false; }
  if (shownItems.value.some((it) => { const k = lotOf(it.addr); return k && !(k in elevs.value); })) void fillElevs();
};
/** 차이 금액 — '+4,660,000' · '−1,020,000' */
const signWon = (x: number) => `${x >= 0 ? '+' : '−'}${won(Math.abs(x))}`;
/** 감정가 대비 % — 최저가 · 예상 낙찰가 · 실제 낙찰가 아랫줄(차이 칸과 같은 꼴) */
const apprPct = (v: number, appr: number) => `${(v / appr * 100).toFixed(1)}%`;   /* 늘 소수 한 자리 — % 소수점 세로 맞춤(52% → 52.0%, 2026-12-11) */
const sgn = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%`;

/** DB 를 먼저, 없으면 이 브라우저에 읽어 둔 파일 */
const dayMap = computed(() => { const m = new Map<string, DayRow & { views?: Record<string, number> }>(dayRows.value.map((d) => [d.key, d])); dbRows.value.forEach((d) => m.set(d.key, { ...(m.get(d.key) ?? {}), ...d, bids: d.bids || m.get(d.key)?.bids || 0, second: d.second || m.get(d.key)?.second || 0 })); return m; });
/** 매각기일 전날까지 가장 늦게 모은 조회수(없으면 당일 값, 그것도 없으면 없음) */
const nextDayOf = computed(() => (dayDate.value ? plusDays(dayDate.value, 1) : ''));
const viewOf = (v: Record<string, number> | undefined) => {
  const ks = Object.keys(v ?? {}).sort(); const before = ks.filter((k) => k < dayDate.value); const same = ks.filter((k) => k === dayDate.value);
  /* 법원 기일목록은 매각 다음 날 아침에 받는다(MyAgent 매일 7시) — 전날 · 당일 값이 없으면 다음 날 아침 값(당일 조회 조금 섞임) */
  const nd = nextDayOf.value; const next = ks.filter((k) => k > dayDate.value && k <= nd);   /* 날짜 셈은 한 번만(줄마다 하면 몇백 ms) */
  const k = before[before.length - 1] ?? same[0] ?? next[0];
  return k ? { n: v![k], at: k } : null;
};
/** 표에 올릴 줄 — 붙여넣은 글이 있으면 그것, 없으면 DB 목록(동선택)에서 조회수 있는 것 */
const baseLines = computed(() => {
  const pasted = parseViewLines(viewsText.value);
  if (pasted.length) return pasted.map((l) => ({ ...l, viewAt: '붙여넣기' }));
  return dbRows.value.filter((d) => inRegion(d.addr)).map((d) => { const v = viewOf(d.views); return v ? { key: d.key, addr: d.addr, views: v.n, viewAt: v.at } : null; })
    .filter((x): x is { key: string; addr: string; views: number; viewAt: string } => !!x);
});
const soldMap = computed(() => { const m = new Map<string, Sold>(); recs.value.forEach((r) => { const o = m.get(r.key); if (!o || o.d < r.d) m.set(r.key, r); }); return m; });
/** 같은 지번 다른 호실의 건축연도(기일 목록엔 연식이 없다) */
const yearOfAddr = (addr: string) => {
  const m = addr.match(/([가-힣0-9]+(?:동|가|읍|면|리))\s+(\d+(?:-\d+)?)/); if (!m) return null;
  const tok = `${m[1]} ${m[2]}`; const hit = recs.value.find((r) => r.year && r.addr.replace(/\s+/g, ' ').includes(tok));
  return hit?.year ?? null;
};

type Item = { key: string; addr: string; views: number; viewAt: string; target: BidTarget | null; result: { sold: number; bids: number; second: number } | null; failed: boolean; src: string };
const itemsRaw = computed<Item[]>(() => useHits.value ? dayRounds.value.map((r) => ({
  key: r.key, addr: r.addr, views: r.views, viewAt: r.upTo, src: '차트', failed: r.result === 'fail',
  target: { round: r.round, appr: r.appr, min: r.min, area: r.area, year: yearOfAddr(r.addr), floor: Number(r.addr.match(/(\d+)층/)?.[1] ?? 0) || null, date: r.date, dong: dongOf(r.addr) },
  result: r.result === 'sold' ? { sold: r.sold, bids: r.bids, second: r.second } : r.result === 'fail' ? { sold: 0, bids: 0, second: 0 } : null,
})) : baseLines.value.map((l) => {
  const d = dayMap.value.get(l.key); const s = soldMap.value.get(l.key);
  if (d) {
    const floor = Number(d.addr.match(/(\d+)층/)?.[1] ?? 0) || null; const year = yearOfAddr(d.addr);
    if (d.status.includes('매각')) {
      return { key: l.key, addr: l.addr || d.addr, views: l.views, viewAt: l.viewAt, src: '기일 목록', failed: false,
        target: { round: roundOfRatio(d.min / d.appr), appr: d.appr, min: d.min, area: d.area, year, floor, date: d.date || dayDate.value, dong: dongOf(d.addr) },
        result: { sold: d.sold, bids: d.bids, second: d.second } };
    }
    const n = Number(d.status.match(/유찰\s*(\d+)/)?.[1] ?? 0);
    // 입찰일자가 이 매각기일보다 뒤 = 그날 유찰돼 다음 기일로 넘어간 것(최저가 칸은 다음 기일 값). 같거나 없으면 아직 입찰 전
    const failedHere = !!d.date && d.date > dayDate.value;
    if (!failedHere) {
      return { key: l.key, addr: l.addr || d.addr, views: l.views, viewAt: l.viewAt, src: '기일 목록', failed: false,
        target: { round: n, appr: d.appr, min: d.min, area: d.area, year, floor, date: dayDate.value, dong: dongOf(d.addr) }, result: null };
    }
    const round = Math.max(0, n - 1); const min = Math.round(d.appr * 0.7 ** round / 1000) * 1000;   // 그날 최저가
    return { key: l.key, addr: l.addr || d.addr, views: l.views, viewAt: l.viewAt, src: '기일 목록', failed: true,
      target: { round, appr: d.appr, min, area: d.area, year, floor, date: dayDate.value, dong: dongOf(d.addr) }, result: { sold: 0, bids: 0, second: 0 } };
  }
  if (s) {
    return { key: l.key, addr: l.addr || s.addr, views: l.views, viewAt: l.viewAt, src: '매각 자료', failed: false,
      target: { round: s.round, appr: s.appr, min: s.min, area: s.area, year: s.year, floor: s.floor, date: s.d, dong: s.dong }, result: s.bids != null ? { sold: s.sold, bids: s.bids, second: 0 } : null };
  }
  return { key: l.key, addr: l.addr, views: l.views, viewAt: l.viewAt, src: '', failed: false, target: null, result: null };
}));
/** 매각됐는데 기일목록 · 차트에 응찰자 수가 비면 모은 매각사례(같은 사건)의 실제 응찰자 수로(2026-12-04 사용자 — 503385 '모름') */
const fillBids = (it: Item): Item => (it.result && it.result.sold > 0 && !it.result.bids ? { ...it, result: { ...it.result, bids: Number(soldMap.value.get(it.key)?.bids) || 0 } } : it);
const items = computed<Item[]>(() => (snapOn.value ? snap.value!.items : itemsRaw.value.map(fillBids)));

/** 기일 목록 한 줄 → 표 줄(조회수 · 예측 없이 사건 · 차수 · 최저가 · 결과만). 다른 동은 날짜별 조회수를 아직 안 모았다 */
const dayItem = (d: DayRow): Item => {
  const floor = Number(d.addr.match(/(\d+)층/)?.[1] ?? 0) || null; const base = { key: d.key, addr: d.addr, views: 0, viewAt: '', src: '기일 목록' };
  if (d.status.includes('매각')) return { ...base, failed: false, target: { round: roundOfRatio(d.min / d.appr), appr: d.appr, min: d.min, area: d.area, year: null, floor, date: dayDate.value, dong: dongOf(d.addr) }, result: { sold: d.sold, bids: d.bids, second: d.second } };
  const n = Number(d.status.match(/유찰\s*(\d+)/)?.[1] ?? 0); const failedHere = !!d.date && d.date > dayDate.value;
  if (!failedHere) return { ...base, failed: false, target: d.appr ? { round: n, appr: d.appr, min: d.min, area: d.area, year: null, floor, date: dayDate.value, dong: dongOf(d.addr) } : null, result: null };
  const round = Math.max(0, n - 1);
  return { ...base, failed: true, target: { round, appr: d.appr, min: Math.round(d.appr * 0.7 ** round / 1000) * 1000, area: d.area, year: null, floor, date: dayDate.value, dong: dongOf(d.addr) }, result: { sold: 0, bids: 0, second: 0 } };
};
/** 사건별 예측 접기 — 이 브라우저에 남긴다(2026-12-04 사용자) */
const dayFold = ref((() => { try { return localStorage.getItem('ta.bp.dayfold') === '1'; } catch { return false; } })());
watch(dayFold, (v) => { try { localStorage.setItem('ta.bp.dayfold', v ? '1' : '0'); } catch { /* 이 창에서만 */ } });
/** 예측에 쓰는 자료 상자 접기 — 처음엔 접어 둔다 */
const srcFold = ref((() => { try { return localStorage.getItem('ta.bp.srcfold') !== '0'; } catch { return true; } })());
watch(srcFold, (v) => { try { localStorage.setItem('ta.bp.srcfold', v ? '1' : '0'); } catch { /* 이 창에서만 */ } });
/** 어디로 갈까 접기 — 이 브라우저에 남긴다(2026-12-04 사용자) */
/** 지역 고르기 — 모은 매각사례 주소에서 시도 · 시군구 · 읍면동 나무를 만든다(2026-12-04 사용자 '시군구 읍면동 선택') */
const regTree = computed(() => {
  const t = new Map<string, Map<string, Set<string>>>();
  recs.value.forEach((x) => {
    const w = String(x.addr || '').trim().split(/\s+/); const d = x.dong || dongOf(x.addr); if (w.length < 3 || !d || !/^[가-힣]/.test(d)) return;   /* '102동' 같은 아파트 동 번호는 읍면동이 아니다 */
    const sido = SIDO_FULL[w[0]] ?? w[0]; const sgg = /시$/.test(w[1]) && /구$/.test(w[2]) ? `${w[1]} ${w[2]}` : w[1];
    if (!t.has(sido)) t.set(sido, new Map()); const g = t.get(sido)!; if (!g.has(sgg)) g.set(sgg, new Set()); g.get(sgg)!.add(d);
  });
  return t;
});
const ko = (a: string, b: string) => a.localeCompare(b, 'ko');
/* 시도 이름 하나로 — 자료에 '인천' · '인천광역시'가 섞여 두 번 나왔다 */
const SIDO_FULL: Record<string, string> = { 서울: '서울특별시', 인천: '인천광역시', 경기: '경기도', 부산: '부산광역시', 대구: '대구광역시', 광주: '광주광역시', 대전: '대전광역시', 울산: '울산광역시', 세종: '세종특별자치시', 강원: '강원특별자치도', 강원도: '강원특별자치도', 충북: '충청북도', 충남: '충청남도', 전북: '전북특별자치도', 전라북도: '전북특별자치도', 전남: '전라남도', 경북: '경상북도', 경남: '경상남도', 제주: '제주특별자치도' };
const SIDO_FIRST = ['서울특별시', '인천광역시', '경기도'];
const selSido = ref(''); const selSgg = ref('');
/* 처음엔 지금 동(dongFilter)이 있는 시도 · 시군구로 맞춘다 */
watch([regTree, dongFilter], () => {
  if (selSido.value && selSgg.value && regTree.value.get(selSido.value)?.get(selSgg.value)?.has(dongFilter.value)) return;
  for (const [sd, g] of regTree.value) for (const [sg, ds] of g) if (ds.has(dongFilter.value)) { selSido.value = sd; selSgg.value = sg; return; }
}, { immediate: true });
const sidoOpts = computed(() => [...regTree.value.keys()].sort((a, b) => { const x = SIDO_FIRST.indexOf(a); const y = SIDO_FIRST.indexOf(b); return x >= 0 || y >= 0 ? (x < 0 ? 99 : x) - (y < 0 ? 99 : y) : ko(a, b); }));   /* 서울 · 인천 · 경기 먼저 */
const sggOpts = computed(() => [...(regTree.value.get(selSido.value)?.keys() ?? [])].sort(ko));
const dongOptsSel = computed(() => [...(regTree.value.get(selSido.value)?.get(selSgg.value) ?? [])].sort(ko));
watch(selSido, (v, o) => { if (o && v !== o) { selSgg.value = ''; dongFilter.value = ''; } });
watch(selSgg, (v, o) => { if (o && v !== o && !regTree.value.get(selSido.value)?.get(v)?.has(dongFilter.value)) dongFilter.value = ''; });
/** 고른 범위(시도 · 시군구 · 읍면동) 안의 주소인가 — 읍면동 '전체'면 시군구까지, 시군구 '전체'면 시도까지(2026-12-04 사용자) */
const regionLabel = computed(() => dongFilter.value.trim() || selSgg.value || selSido.value || '');
const inRegion = (addr: string) => {
  const w = String(addr || '').trim().split(/\s+/); if (!w[0]) return false;
  const pad = ` ${w.join(' ')} `;
  if (selSido.value) { const sd = SIDO_FULL[w[0]] ?? w[0]; if (/(시|도)$/.test(sd) && sd !== selSido.value) return false; }
  /* 시군구 — 주소에 그 이름이 있거나, 그 시군구의 동이면(서구 → 서해구 · 검단구처럼 이름이 바뀐 곳) */
  if (selSgg.value && !pad.includes(` ${selSgg.value} `)) { const ds = regTree.value.get(selSido.value)?.get(selSgg.value); if (!ds || !w.some((t) => ds.has(t))) return false; }
  const dg = dongFilter.value.trim(); if (dg && !w.includes(dg)) return false;
  return true;
};
/* 조회수 차트 불러오기 — 동이면 그 동, 범위면 범위 동들 + 그날 사건(selSgg · inRegion 뒤에 둬야 한다) */
watch([dongFilter, selSgg, selSido], () => { void loadHitDocs(); }, { immediate: true });
watch(dayDate, () => { if (!dongFilter.value.trim()) void loadHitDocs(); });
watch(() => dayDepts.value.map((d) => d.keys.length).join(','), () => { if (!dongFilter.value.trim() && dayDate.value) void loadHitDocs(); });   /* 기일목록이 늦게 오면 그 사건 차트도 다시 */
/** 표에 올릴 줄 — 처음은 보고 있는 동(예측 있음), '모든동'이면 그날 기일 목록 전부(그 동 밖은 예측 칸 —) */
const fDong = ref(dongFilter.value.trim());   // '' = 모든동
watch(dongFilter, (v) => { fDong.value = v.trim(); });
const allDayItems = computed<Item[]>(() => {
  const have = new Set(items.value.map((it) => it.key));
  return [...items.value, ...dbRows.value.filter((d) => !have.has(d.key)).map((d) => fillBids(dayItem(d)))];
});
/* 범위(동 안 고름)면 차트 있는 사건 + 그날 기일목록의 범위 안 사건 전부(차트 없는 줄은 예측 칸 —) */
const listItems = computed<Item[]>(() => (!dongFilter.value.trim() && useHits.value ? allDayItems.value.filter((it) => inRegion(it.addr) && (!fDong.value || dongOf(it.addr) === fDong.value) && (!regLimited.value || !!deptOf(it.key)))   /* 고른 법원 밖 사건은 빼기 */
  : fDong.value === dongFilter.value.trim() ? items.value : allDayItems.value.filter((it) => !fDong.value || dongOf(it.addr) === fDong.value)));   /* 고른 동 사건 조회수가 없는 날에도 표 위 동 상자대로(2026-12-11 사용자 '청라동을 골랐는데 표가 그대로') */
/** 동 드롭다운 — 그날 목록(고른 계)에 있는 동과 건수, 많은 순 */
const dongOpts = computed(() => {
  const o = new Map<string, number>(); allDayItems.value.filter((it) => !fDept.value || deptOf(it.key) === fDept.value).forEach((it) => { const d = dongOf(it.addr) || '동 모름'; o.set(d, (o.get(d) ?? 0) + 1); });
  const me = dongFilter.value.trim(); if (me && !o.has(me)) o.set(me, 0);
  return [...o.entries()].sort((a, b) => (a[0] === me ? -1 : b[0] === me ? 1 : b[1] - a[1]));
});

const pairs = computed<ViewPair[]>(() => items.value.filter((it) => it.result && it.views >= 0 && it.result.bids >= 0 && (it.failed || it.result.bids > 0)).map((it) => ({ key: it.key, views: it.views, bids: it.result!.bids })));

type Pred = { before: ReturnType<typeof priceDist>; after: ReturnType<typeof priceDist> | null; piBefore: number[]; piAfter: number[] | null; p0: number | null; simN: number; loose: boolean; vmN: number; expBids: number | null };
/** 차트 모드 — 응찰확률 · 예상응찰(신건도) */
const sellMap = computed(() => {
  if (snapOn.value) return new Map(snap.value!.sell);
  const m = new Map<string, { pSold: number; pi: number[]; expBids: number }>(); const rm = roundModel.value;
  const rmE = roundModelE.value; const eOf = new Map(roundsAtE.value.filter((r) => r.date === dayDate.value).map((r) => [r.key, r]));
  if (rm) dayRounds.value.forEach((r) => { const p = predictRound(rm, r); const re = eOf.get(r.key); m.set(r.key, rmE && re ? { ...p, pSold: predictRound(rmE, re).pSold } : p); });
  return m;
});
/* 그날 다른 동 사건 — 동을 골라도 마이가 기일 전날 받은 그날 사건 조회수로 응찰확률 · 예상응찰을 낸다(2026-12-11 사용자 '오늘 건 왜 안 나와' — 검암동을 고르면 256건 중 2건만 나왔다).
   고른 동 사건은 위(sellMap · 건축물대장 덧붙임) 그대로, 나머지는 범위 보기와 같은 셈(덧붙임 없이). 예상 낙찰가 · 경쟁↓ 는 고른 동만 */
const dayHitDocs = shallowRef<HitDoc[]>([]);
watch([dayDate, dongFilter], async ([d, dg]) => {
  if (!d || !String(dg).trim()) { dayHitDocs.value = []; return; }
  try { const xs = await loadHitsByNext(d); const more = await loadHitsIn([...new Set(xs.map((h) => h.dong).filter((x) => x && x !== String(dg).trim()))]); if (dayDate.value === d) dayHitDocs.value = [...xs, ...more]; } catch { dayHitDocs.value = []; }   /* 그날 사건 + 그 동들의 지난 차트 전부로 배운다(그날 사건만이면 0% 로 쏠렸다) */
}, { immediate: true });
const daySellMap = computed(() => {
  const m = new Map<string, { pSold: number; expBids: number }>(); const day = dayDate.value;
  if (!day || !dayHitDocs.value.length) return m;
  const docs = new Map<string, HitDoc>(); [...hitDocs.value, ...dayHitDocs.value].forEach((h) => docs.set(h.tid, h)); const all = [...docs.values()];
  const up = all.flatMap((h) => roundsOf(h)).filter((r) => r.date === day).map((r) => r.upTo).filter(Boolean).sort().pop();
  const lead = up ? Math.max(0, Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${up}T00:00:00Z`)) / 864e5) - 1) : 0;
  const rs = all.flatMap((h) => roundsOf(h, undefined, lead)).filter((r) => inWin(r.date));
  const rsE = all.flatMap((h) => roundsOf(effOf(h), undefined, lead)).filter((r) => inWin(r.date));
  const mm = fitRoundModel(rs, day); if (!mm) return m; const mE = fitRoundModel(rsE, day);
  const eOf = new Map(rsE.filter((r) => r.date === day).map((r) => [r.key, r]));
  rs.filter((r) => r.date === day).forEach((r) => { const p = predictRound(mm, r); const re = eOf.get(r.key); m.set(r.key, { pSold: mE && re ? predictRound(mE, re).pSold : p.pSold, expBids: p.expBids }); });
  return m;
});
/* ===== 범위 예측용 — 지난 법원 기일목록(그날 전 누적 조회수 → 실제 응찰 · 유찰)으로 응찰을 배운다. 조회기간 안, 고른 날 전만 ===== */
const histDocs = shallowRef<Awaited<ReturnType<typeof loadDayListsRange>>>([]);
watch([dayDate, winM, needFull], async () => {
  if (!dayDate.value || !needFull.value) { histDocs.value = []; return; }   /* 한 장이 있으면 지난 기일목록 2년치를 받지 않는다 */
  try { histDocs.value = (await loadDayListsRange(winFrom.value || '2000-01-01', plusDays(dayDate.value, -1))).filter((d) => d.by === 'agent'); } catch { histDocs.value = []; }
}, { immediate: true });
type HistPair = ViewPair & { d: string };
const histPairs = computed<HistPair[]>(() => {
  const out: HistPair[] = []; const seen = new Set<string>();
  histDocs.value.forEach((doc) => { const lim = plusDays(doc.date, 1); doc.rows.forEach((r) => {
    const st = String(r.status ?? ''); const sold = st.includes('매각') && (r.bids ?? 0) > 0; const fail = /유찰/.test(st);
    if (!sold && !fail) return; const k = `${r.key}|${doc.date}`; if (seen.has(k)) return; seen.add(k);
    const vs = r.views ?? {}; const vk = Object.keys(vs).filter((x) => x <= lim).sort().pop(); if (!vk) return;   /* 전날 값, 없으면 다음 날 아침 값 */
    out.push({ key: r.key, views: vs[vk], bids: sold ? (r.bids ?? 0) : 0, d: doc.date });
  }); });
  return out;
});
const vmHist = computed(() => fitViewModel(histPairs.value.filter((x) => x.d < dayDate.value)));
/** 조회 기간 안 매각 사례(낙찰가 모델용) · 표본 수 */
const recsWin = computed(() => recsReal.value.filter((x) => inWin(x.d)));
const winInfo = computed(() => `낙찰 ${recsWin.value.filter((x) => x.d < dayDate.value).length.toLocaleString('ko-KR')}건 · 회차 ${roundsWin.value.filter((x) => x.date < dayDate.value).length.toLocaleString('ko-KR')}건`);
/** 낙찰가 모델은 날짜 · 동 · 덧붙임만 따른다(그 밖 목표 칸은 안 씀) — 같으면 한 번만 배운다(사건마다 다시 배워 381건에 몇 초 걸렸다, 2026-12-04) */
const pmMemo = new WeakMap<object, Map<string, ReturnType<typeof fitPriceModel>>>();
const priceModelOf = (pool: Sold[], t: BidTarget, px?: typeof pxPrice) => {
  let m = pmMemo.get(pool); if (!m) { m = new Map(); pmMemo.set(pool, m); }
  const k = `${t.date}|${t.dong ?? ''}|${px ? 'x' : ''}`;
  if (!m.has(k)) m.set(k, fitPriceModel(pool, t, px));
  return m.get(k) ?? null;
};
/** 한 장의 낙찰가 분포 — 확률별 금액 표를 같은 꼴(q · win · median · lo · hi)로 되살린다 */
const snapPreds = computed(() => { const m = new Map<string, Pred>(); (snap.value?.preds ?? []).forEach(([k, p]) => m.set(k, { before: tableToDist(p.b) as Pred['before'], after: p.a ? tableToDist(p.a) as Pred['before'] : null, piBefore: p.pb, piAfter: p.pa, p0: p.p0, simN: p.simN, loose: p.loose, vmN: p.vmN, expBids: p.expBids })); return m; });
const preds = computed(() => {
  if (snapOn.value) return snapPreds.value;
  const out = new Map<string, Pred>();
  if (!recs.value.length) return out;
  if (useHits.value) {
    const rm = roundModel.value;
    for (const it of items.value) {
      if (!it.target || it.target.round < 1) continue;   // 신건은 응찰확률만(배수 식은 1회 유찰부터)
      const tg = { ...it.target, addr: it.addr }; const m = priceModelOf(recsWin.value, tg, extReady.value ? pxPrice : undefined); if (!m) continue;
      const sim = similarBands(recs.value, it.target); const s = sellMap.value.get(it.key);
      out.set(it.key, { before: priceDist(m, tg, sim.pi), after: s ? priceDist(m, tg, s.pi) : null, piBefore: sim.pi, piAfter: s?.pi ?? null, p0: s ? 1 - s.pSold : null, simN: sim.n, loose: sim.loose, vmN: rm?.n ?? 0, expBids: s?.expBids ?? null });
    }
    return out;
  }
  for (const it of items.value) {
    if (!it.target) continue;
    const m = priceModelOf(recsWin.value, it.target); if (!m) continue;
    const sim = similarBands(recs.value, it.target);
    const vm = vmHist.value ?? fitViewModel(pairs.value.filter((p) => p.key !== it.key));   // 지난 기일목록으로 배운 것 먼저(그날 결과는 안 씀), 없으면 그날 다른 사건으로
    const vb = vm ? viewBands(vm, it.views) : null;
    out.set(it.key, { before: priceDist(m, it.target, sim.pi), after: vb ? priceDist(m, it.target, vb.pi) : null, piBefore: sim.pi, piAfter: vb?.pi ?? null, p0: vb?.p0 ?? null, simN: sim.n, loose: sim.loose, vmN: vm?.n ?? 0, expBids: vb?.bids ?? null });
  }
  return out;
});

/** 고른 사건 — 처음엔 아무것도 고르지 않고 '표에서 사건을 선택하세요'(2026-11-19 사용자 — 첫 줄 사건을 저절로 보여 주지 않기) */
const sel = computed(() => items.value.find((it) => it.key === pick.value && preds.value.has(it.key)) ?? null);
const selP = computed(() => (sel.value ? preds.value.get(sel.value.key) ?? null : null));

/** 내 낙찰확률 — 아무도 안 올 확률 + (누가 올 확률 × 그 사람들보다 높게 쓸 확률). 예전엔 '누가 온다'고만 쳐서
 *  응찰확률이 2%인 물건도 최저가에서 0%로 그렸다(2026-11-14 사용자 — 파인힐타운이면 최저가를 쓰면 된다) */
const myWin = (p: Pred) => { const d = p.after ?? p.before; const p0 = p.p0 ?? 0; return (w: number) => p0 + (1 - p0) * d.win(w); };
/** 예상 낙찰가 — 입찰자가 있을 때 그 확률로 이기는 값(조건부, 시험에서 말한 대로 맞은 쪽). 50% = 예상 낙찰가 가운데(2026-11-17 사용자 — 한 숫자 대신 확률별 입찰가를 주 결과로) */
const Q_TIP = '입찰자가 있을 때 그 확률로 이기는 값 · 50%가 분포 가운데';
/** 입찰가 위한선 — 지난 1년 같은 차수 실질 낙찰가 중 감정가 대비 최고(검암동 사건 차트). 분포 끝(100% 근처)은 아무도 쓴 적 없는 값(감정가 107~137%)이라
 *  이 값에서 자른다 — 100% = '지난 1년 같은 차수 매각을 모두 이기는 값'(2026-11-19) */
const capRatio = computed(() => {
  if (snapOn.value) return new Map(snap.value!.cap);
  const day = dayDate.value || todayIso(); const from = plusDays(day, -365); const m = new Map<number, number>();
  hitRounds.value.forEach((r) => { if (r.result !== 'sold' || r.bids <= 0 || r.date >= day || r.date < from || !r.appr) return; const k = Math.min(r.round, 3); const v = (realByDay.value.get(`${r.key}|${r.date}`) ?? r.sold) / r.appr; if (v > (m.get(k) ?? 0)) m.set(k, v); });
  return m;
});
const qOf = (it: Item, q: number) => {
  const p = preds.value.get(it.key)!; const d = p.after ?? p.before; const t = it.target!;
  const c = capRatio.value.get(Math.min(t.round, 3)); const cap = c ? Math.round((t.appr * c) / 1e4) * 1e4 + 1e4 : Infinity;
  const tk = takeoverOf(it.key)?.amt ?? 0;   // 인수 보증금만큼 낮춘다
  return Math.max(t.min, Math.min(d.q(q), cap) - tk);
};
/** 예측 적중(2026-12-11 사용자 시안) — 낙찰: 실질 낙찰가가 낙찰확률 30~70% 금액 사이면 적중, 위면 높음 · 아래면 낮음(옆 % = 50% 금액과 차이). 유찰: 응찰확률 50% 아래로 봤으면 유찰 맞음 */
type Hit = { cls: 'hit' | 'hi' | 'lo' | 'fok' | 'fmiss'; label: string; pct: number | null; amt?: number };
const hitOf = (it: Item): Hit | null => {
  if (it.result && it.result.sold > 0 && it.target && preds.value.get(it.key)) {
    const v = it.result.sold;   /* 채점은 무조건 1등가 — 허그 · LH 의 2등은 참고로만 보인다(2026-12-11 사용자) */ const lo = qOf(it, 0.3); const hi = qOf(it, 0.7); const mid = qOf(it, 0.5);
    return { cls: v > hi ? 'hi' : v < lo ? 'lo' : 'hit', label: v > hi ? '높음' : v < lo ? '낮음' : '적중', pct: mid > 0 ? v / mid - 1 : null, amt: v - mid };
  }
  if (it.result && it.result.sold === 0) { const s = pSoldOf(it.key); if (s) return s.p < 0.5 ? { cls: 'fok', label: '유찰', pct: null } : { cls: 'fmiss', label: '빗나감', pct: null }; }
  return null;
};
/** 그날 성적 한 줄 — 지난 기일 · 결과가 들어온 사건만 */
const daySum2 = computed(() => {
  if (!dayDate.value || dayDate.value > todayIso()) return null;
  const its = listItems.value; const hs = its.map((it) => ({ it, h: hitOf(it) })).filter((x) => x.h);
  const sold = hs.filter((x) => ['hit', 'hi', 'lo'].includes(x.h!.cls)); const fail = hs.filter((x) => ['fok', 'fmiss'].includes(x.h!.cls));
  if (!sold.length && !fail.length) return null;
  const hit = sold.filter((x) => x.h!.cls === 'hit').length;
  const ab = sold.map((x) => Math.abs(x.h!.pct ?? 0)).sort((a, b) => a - b); const med = ab.length ? ab[Math.floor((ab.length - 1) / 2)] : null;
  const recs = recItems.value.filter((it) => it.result); const recLow = recs.filter((it) => it.result!.sold === 0).length;   /* 경쟁↓ 적중 = 유찰된 것(최저가로 받을 수 있었던 것, 2026-12-11 사용자) — 1명 낙찰은 빗나감 */
  const byC: Record<string, number> = {}; const cc = new Map<string, [number, number]>(); sold.forEach((x) => { const c = deptOf(x.it.key).split('|')[0]; const a = cc.get(c) ?? [0, 0]; a[1] += 1; if (x.h!.cls === 'hit') a[0] += 1; cc.set(c, a); }); cc.forEach(([h, t], c) => { byC[c] = Math.round(h / t * 100); });
  return { byC, n: sold.length, hit, rate: sold.length ? hit / sold.length : null, med, fN: fail.length, fOk: fail.filter((x) => x.h!.cls === 'fok').length, recN: recs.length, recLow };
});
/** 달력 칩 — 열어 본 지난 날의 적중률을 이 브라우저에 남긴다(날마다 낙찰가 예측을 다시 돌리면 무거워서). 결과 없는 지난 날은 '결과 없음' */
const HIT_KEY = 'ta.web.bpt.hitByDay';
const todayIso0 = todayIso();
/** 그날 그 법원 적중률(열어 본 날만) — 예전 저장값(숫자)은 법원 구분이 없어 비움 */
const hitCourt = (d: string, court: string): number | null => { const v = hitByDay.value[d]; return v && typeof v === 'object' && v.c && court in v.c ? v.c[court] : null; };
const hitByDay = ref<Record<string, number | null | { a: number | null; c: Record<string, number> }>>((() => { try { return JSON.parse(localStorage.getItem(HIT_KEY) || '{}') || {}; } catch { return {}; } })());
watch(daySum2, (v) => { const d = dayDate.value; if (!d || d > todayIso() || !v) return;   /* 결과 없음은 남기지 않는다 — 예측이 덜 돌았을 때 잘못 '결과 없음'으로 남았다 */ if (v && v.rate == null) return; const val = v ? { a: Math.round(v.rate! * 100), c: v.byC } : null;   /* 결과 없음(null)은 그날 예측이 다 돈 뒤에만 · 낙찰이 없고 유찰만 있으면 칩 없음 */
  if (JSON.stringify(hitByDay.value[d]) === JSON.stringify(val)) return; const o = { ...hitByDay.value, [d]: val }; const ks = Object.keys(o).sort(); while (ks.length > 120) delete o[ks.shift()!];
  hitByDay.value = o; try { localStorage.setItem(HIT_KEY, JSON.stringify(o)); } catch { /* 그만 */ } });
/** 매각된 사건 — 실제 낙찰가로 썼으면 이겼을 확률(조건부). 이 값보다 높게 써야 받는다 */
const winAt = (it: Item) => { const p = preds.value.get(it.key); return p && it.result && it.result.sold > 0 ? (p.after ?? p.before).win(realOf(it) + 1 + (takeoverOf(it.key)?.amt ?? 0)) : null; };   // 실질가 기준 · 인수 보증금만큼 올려 본다
/** 입찰가별 낙찰확률 표 — 그날 보고 있는 동의 예측 있는 사건 */
/** 실제 낙찰가 칸은 끝난 기일만(다가오는 기일은 전부 '입찰 전') */
/** 실제 낙찰가 칸 — 지난 기일과 오늘(결과가 들어온 사건은 금액, 아니면 '입찰 전'). 다가오는 기일만 뺀다(2026-11-16 사용자: 당일 결과가 안 보였음) */

/** DB 에 들어 있는 이 날 목록(동선택) — 사건번호 · 주소 · 조회수 */
const dbList = computed(() => {
  return dbRows.value.filter((d) => inRegion(d.addr)).map((d) => {
    const ks = Object.keys(d.views ?? {}).sort(); const k = ks[ks.length - 1];   // 목록에는 가장 늦게 모은 값(매각 뒤여도) — 예측은 viewOf(전날까지)만
    return { ...d, v: k ? { n: d.views[k], at: k, after: k > dayDate.value } : null };
  });
});
/* ===== 엘베 · 세대수 — 덧붙인 계산(2026-11-14 사용자: 사람 몰린 물건을 낮게 맞히는 까닭 ③ 입지 · 개별성). 건축물대장(건물 자체라 날짜와 상관없음).
 * 시세(매각일 이전 실거래 대비 최저가)는 뺐다 — 6월 ~ 11-12 시험에서 시세만 7.63% · 없음 7.62% · 엘베 · 세대수만 7.36% · 셋 다 7.33%. 효과는 엘베(빌라 개별성 1순위, 2026-11-15 사용자) ===== */
const extFacts = ref<Record<string, BuildingFacts | null>>({});
const extMsg = ref(''); const extBusy = ref(false);
const extDone = ref(false);
const extReady = computed(() => extDone.value);
/** 건축물대장 덧붙임을 다 받았거나(또는 못 받았거나) — 그 전엔 경쟁↓ 수를 띄우지 않는다(받는 중엔 셈이 한 번 바뀌어 5 ↔ 7 로 흔들렸다, 2026-12-04 사용자) */
const extFail = ref(false);
const extSettled = computed(() => snapOn.value || (!extBusy.value && (extDone.value || extFail.value || !dongFilter.value.trim())));   /* 범위(동 안 고름)는 건축물대장 덧붙임을 안 쓴다 */
const extMemo = new Map<string, number[]>();
const loadExt = async () => {
  if (extBusy.value) return; extBusy.value = true; extMemo.clear(); extDone.value = false; extFail.value = false; let again = false;
  try {
    const dong = dongFilter.value.trim();
    const lots = new Map<string, string>();
    [...hitDocs.value.map((h) => h.addr), ...recs.value.map((r) => r.addr)].forEach((a) => { const l = lotParts(a); if (l.dong === dong && l.jibun) lots.set(`${l.dong} ${l.jibun}`, a); });
    let i = 0;
    for (const [k, a] of lots) {
      if (!(k in extFacts.value)) { const f = await getBuildingFacts(a); extFacts.value = { ...extFacts.value, [k]: f }; }
      i += 1; if (i % 10 === 0) extMsg.value = `건축물대장 ${i.toLocaleString('ko-KR')} / ${lots.size.toLocaleString('ko-KR')}`;
    }
    if (dongFilter.value.trim() !== dong) { again = true; return; }   /* 받는 사이 동이 바뀌었으면 새 동으로 다시(아래 finally 뒤) */
    extMemo.clear(); extDone.value = true;
    extMsg.value = `건축물대장 ${lots.size.toLocaleString('ko-KR')}곳`;
  } catch { extMsg.value = '건축물대장을 받지 못함'; extFail.value = true; }
  finally { extBusy.value = false; if (again) void loadExt(); }
};
/** 아파트 사건 주소 — 세대수는 아파트만(빌라는 한 동 몇 세대라 뜻이 없다, 2026-11-15 사용자). 종별을 모르는 매각 자료 줄은 빌라로 본다 */
const aptAddrs = computed(() => new Set(hitDocs.value.filter((h) => /아파트/.test(h.kind)).map((h) => h.addr)));
/** 덧붙일 값 — [엘베, 세대수(ln, 아파트만 · 빌라 0), 대장 못 찾음]. 낙찰가 · 응찰 인원에만 쓴다(응찰확률은 빼는 게 낫다) */
const extVec = (addr: string, area: number | null, min: number, d: string): number[] => {
  const key = `${addr}|${area}|${min}|${d}`; const hit = extMemo.get(key); if (hit) return hit;
  const l = lotParts(addr); const f = extFacts.value[`${l.dong} ${l.jibun}`];
  const v = [f ? (f.elevator > 0 ? 1 : 0) : 0, f?.households && aptAddrs.value.has(addr) ? Math.log(1 + f.households) : 0, f ? 0 : 1];
  extMemo.set(key, v); return v;
};
/* 동을 바꾸면 건축물대장 덧붙임도 새 동으로 다시 — 범위(인천 전체)에서 검암동으로 오면 대장 없이 맞혀 같은 사건이 1.1명 ↔ 2.0명으로 달랐다(2026-12-11) */
watch(dongFilter, () => { extDone.value = false; extFail.value = false; extMemo.clear(); });
watch(() => [hitDocs.value, recs.value.length] as const, ([h, r]) => { if (h.length && r && !extReady.value && !extBusy.value) void loadExt(); });
const xfRound = (r: Round) => [...extVec(r.addr, r.area, r.min, r.date), Math.log1p(Math.max(0, r.views)) * (r.round >= 2 ? 1 : 0)];   // + 조회수 × 3차 이상(2026-11-19 시험 — 3차부터 조회수가 인원을 더 끈다)
const pxPrice = (x: { addr: string; area: number | null; min: number; d: string; appr: number }) => [...extVec(x.addr, x.area, x.min, x.d), x.appr > 0 ? Math.log(x.appr / Math.max(15, x.area || 50) / 3.3e6) : 0];   // + 평단 감정가 — 감정평가가 입지 · 상태 · 뷰를 일부 담는다(2026-11-19 시험)

/* ===== 채점하기 — 기간 안 모든 회차를 그날 이전 자료로만 맞혀 본다(그날 결과는 안 본다, 2026-11-14) =====
 * 조회수 없이(같은 회차 팔린 비율 · 비슷한 물건 인원) ↔ 조회수 반영(누적 + 마지막 7일 + 회차) 나란히 */
const gradeFrom = ref('2026-06-01');
const gradeTo = ref(plusDays(todayIso(), -1));
type GradeAcc = { n: number; sold: number; sell: number[]; band: number[]; nb: number; err: number[]; inR: number[]; np: number; ext: boolean };   // nk … — 새 방식(k)을 낼 수 있던 건만, 같은 건의 지금 방식(eo · io)과 나란히   // [조회수 없이, 조회수 반영, + 시세 · 입지]
const acc0 = (): GradeAcc => ({ n: 0, sold: 0, sell: [0, 0, 0], band: [0, 0, 0], nb: 0, err: [0, 0, 0], inR: [0, 0, 0], np: 0, ext: false });
const grade = ref<{ total: GradeAcc; days: Array<GradeAcc & { date: string }>; skipped: number; from: string; to: string } | null>(null);
const grading = ref(false);
const gradeMsg = ref('');
const runGrade = async () => {
  if (grading.value) return;
  if (snapOn.value) { fullWanted.value = true; gradeMsg.value = '사건 차트 · 매각 자료를 받는 중입니다. 다 받은 뒤 다시 눌러 주세요'; return; }
  if (!hitRounds.value.length || !recs.value.length) { gradeMsg.value = '사건 차트 · 매각 자료를 다 읽은 뒤에 눌러 주세요'; return; }
  grading.value = true; gradeMsg.value = ''; grade.value = null;
  await new Promise((r) => setTimeout(r, 20));
  try {
    const R = hitRounds.value; const RE = hitDocs.value.flatMap((h) => roundsOf(effOf(h))); const eKey = new Map(RE.map((r) => [`${r.key}|${r.date}|${r.round}`, r])); const from = gradeFrom.value; const to = gradeTo.value;
    const ok = (r: Round) => r.complete && r.round <= 4 && (r.result === 'fail' || (r.result === 'sold' && r.bids > 0));
    const T = R.filter((r) => ok(r) && r.date >= from && r.date <= to);
    const dates = [...new Set(T.map((r) => r.date))].sort();
    const total = acc0(); const days: Array<GradeAcc & { date: string }> = []; let skipped = 0;
    const REP = [1, 2, 5, 8, 15];
    for (let di = 0; di < dates.length; di++) {
      const d = dates[di]; const m = fitRoundModel(R, d); const useX = extReady.value; const mx = useX ? fitRoundModel(R, d, xfRound) : null;
      const mE = fitRoundModel(RE, d);   // 매각 · 유찰 확률은 유효조회수, 덧붙임 없이
      const rows = T.filter((r) => r.date === d);
      if (!m) { skipped += rows.length; continue; }
      const rate: Record<number, [number, number]> = {};
      R.filter((r) => ok(r) && r.date < d).forEach((r) => { const g = Math.min(r.round, 3); rate[g] = rate[g] ?? [0, 0]; rate[g][0] += r.result === 'sold' ? 1 : 0; rate[g][1] += 1; });
      const a = { ...acc0(), date: d };
      for (const r of rows) {
        const re = eKey.get(`${r.key}|${r.date}|${r.round}`); const ps = mE && re ? predictRound(mE, re).pSold : predictRound(m, r).pSold; const ps2 = ps;
        const p = predictRound(m, r); const p2 = mx ? predictRound(mx, r) : p; const g = rate[Math.min(r.round, 3)]; const pb = g ? (g[0] + 1) / (g[1] + 2) : 0.5;
        const sold = r.result === 'sold';
        for (const x of [a, total]) { x.n += 1; x.sold += sold ? 1 : 0; x.sell[0] += (pb >= 0.5) === sold ? 1 : 0; x.sell[1] += (ps >= 0.5) === sold ? 1 : 0; x.sell[2] += (ps2 >= 0.5) === sold ? 1 : 0; x.ext = !!mx; }
        if (!sold) continue;
        const tg: BidTarget = { round: r.round, appr: r.appr, min: r.min, area: r.area, year: yearOfAddr(r.addr), floor: Number(r.addr.match(/(\d+)층/)?.[1] ?? 0) || null, date: r.date, dong: dongOf(r.addr) };
        const sim = similarBands(recs.value, tg); const eb0 = sim.pi.reduce((s, q, k) => s + q * REP[k], 0);
        for (const x of [a, total]) { x.nb += 1; x.band[0] += bandOf(Math.round(eb0)) === bandOf(r.bids) ? 1 : 0; x.band[1] += bandOf(Math.round(p.expBids)) === bandOf(r.bids) ? 1 : 0; x.band[2] += bandOf(Math.round(p2.expBids)) === bandOf(r.bids) ? 1 : 0; }
        if (r.round < 1) continue;
        const pm = fitPriceModel(recsReal.value, tg); if (!pm) continue;
        const real = realByDay.value.get(`${r.key}|${r.date}`) ?? r.sold;   // 실질가
        const d0 = priceDist(pm, tg, sim.pi); const d1 = priceDist(pm, tg, p.pi);
        const tgx = { ...tg, addr: r.addr }; const pm2 = useX ? fitPriceModel(recsReal.value, tgx, pxPrice) : null; const d2 = pm2 ? priceDist(pm2, tgx, p2.pi) : d1;
        for (const x of [a, total]) {
          x.np += 1; x.err[0] += Math.abs(real / d0.median - 1); x.err[1] += Math.abs(real / d1.median - 1); x.err[2] += Math.abs(real / d2.median - 1);
          x.inR[0] += real >= d0.lo && real <= d0.hi ? 1 : 0; x.inR[1] += real >= d1.lo && real <= d1.hi ? 1 : 0; x.inR[2] += real >= d2.lo && real <= d2.hi ? 1 : 0;
        }
      }
      days.push(a);
      if (di % 6 === 5) { gradeMsg.value = `채점하는 중 — 기일 ${di + 1}/${dates.length}`; await new Promise((r) => setTimeout(r, 0)); }
    }
    grade.value = { total, days: days.reverse(), skipped, from, to }; gradeMsg.value = '';
  } catch { gradeMsg.value = '채점하지 못했습니다. 다시 눌러 주세요'; }
  finally { grading.value = false; }
};
const rate = (x: number, n: number) => (n ? `${Math.round((x / n) * 100)}%` : '—');
const errPct = (x: number, n: number) => (n ? `${((x / n) * 100).toFixed(1)}%` : '—');
const goDay = (d: string) => { dayDate.value = d; requestAnimationFrame(() => document.querySelector('.bpt-day')?.scrollIntoView({ behavior: 'smooth', block: 'start' })); };

const WD = ['일', '월', '화', '수', '목', '금', '토'];
/** 사건별 예측 매각기일 고르기 — 그달 기일이 있는 날(달력 숫자) + 고른 날, 건수 붙여(2026-12-11 사용자 '날짜를 고를 길이 없다') */
const dayLabel = (d: string) => `${d.slice(0, 4)}년 ${Number(d.slice(5, 7))}월 ${Number(d.slice(8))}일 (${WD[new Date(`${d}T00:00:00`).getDay()]})`;
const dayOpts = computed(() => { const by = new Map<string, number>(); calRowsSel.value.forEach((r) => { if (r.d.startsWith(calMonth.value)) by.set(r.d, (by.get(r.d) ?? 0) + r.n); }); if (dayDate.value && !by.has(dayDate.value)) by.set(dayDate.value, 0); return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([d, n]) => ({ d, label: `${dayLabel(d).slice(6)}${n ? ` ${n.toLocaleString('ko-KR')}건` : ''}` })); });
/** 표 맨 왼쪽 입찰일 — '26.11.19(목)' */
const bidDay = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(2, 4)}.${d.slice(5, 7)}.${d.slice(8)}(${WD[new Date(`${d}T00:00:00`).getDay()]})` : '—');

/* ===== 기일 달력 — 한 달 월~금, 날마다 법원 · 계별 건수(괄호 = 동선택의 동). 계별은 기일목록수집을 받은 날만, 나머지 날은 사건 차트의 다음 기일로 센 동 건수만.
 * 탱크옥션 기일별물건처럼 모든 법원 · 계 건수는 나중에 마이가 그 달력을 받아 채운다(2026-11-15 사용자) ===== */
const calMonth = ref(todayIso().slice(0, 7));
const calDocs = shallowRef<Awaited<ReturnType<typeof loadDayListsRange>>>([]);
/** 탱크옥션 달력 숫자(모든 법원 · 계 · 날짜 · 건수) — 마이가 달마다 저장. 칸마다 그날 물건이 가장 많은 법원을 보인다(2026-11-16) */
const calRows = shallowRef<CalRow[]>([]);
/** 달력 지역 고르기 — 드롭다운(전체 + 지역 목록, 여러 개). 처음은 서울 · 경기 · 인천(갈 수 있는 곳). 이 브라우저에 남긴다(2026-11-16 사용자) */
const REGION_KEY = 'ta.web.bpt.calRegions';
const REGION_ORDER = ['서울', '경기', '인천', '부산', '대구', '광주', '대전', '울산', '창원', '전주', '청주', '춘천', '제주'];
const regionOf = (court: string) => { const p = court.split('-')[0]; return p === '의정부' || p === '수원' ? '경기' : p; };
const loadRegions = (): string[] => { try { const v = JSON.parse(localStorage.getItem(REGION_KEY) || 'null'); return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : ['서울', '경기', '인천']; } catch { return ['서울', '경기', '인천']; } };
const calRegions = ref<string[]>(loadRegions());
watch(calRegions, (v) => { try { localStorage.setItem(REGION_KEY, JSON.stringify(v)); } catch { /* 그만 */ } }, { deep: true });
const allRegions = computed(() => { const got = new Set(calRows.value.map((r) => regionOf(r.court))); return [...REGION_ORDER.filter((r) => got.has(r)), ...[...got].filter((r) => !REGION_ORDER.includes(r)).sort()]; });
/** 고를 수 있는 지역 — 마이가 기일목록(사건 · 조회수)을 받는 곳만. 나머지(부산 ~ 제주)는 회색, 받기 시작하면 저절로 고를 수 있게(2026-12-11 사용자) */
const regHas = computed(() => { const s = new Set(calDocs.value.map((d) => regionOf(d.court || '')).filter(Boolean)); return s.size ? s : new Set(['서울', '경기', '인천']); });
const regOkList = computed(() => allRegions.value.filter((r) => regHas.value.has(r)));
const regSel = computed(() => calRegions.value.filter((r) => regHas.value.has(r)));   /* 실제로 쓰는 고른 지역(회색 지역은 빼고) */
const regAllOn = computed(() => regOkList.value.length > 0 && regOkList.value.every((r) => regSel.value.includes(r)));
const regToggleAll = () => { calRegions.value = regAllOn.value ? [] : [...regOkList.value]; };
const regLabel = computed(() => (regAllOn.value || !regSel.value.length ? '전체' : regSel.value.length <= 3 ? regSel.value.join(' · ') : `${regSel.value.length}개 지역`));
const regOpen = ref(false);
/** 왼쪽 메뉴 — 기일별물건 · 어디로 갈까 · 사건별 예측 중 하나만 오른쪽에(2026-12-11 사용자). 새로고침에도 남게 이 브라우저 + 주소 끝(#…/predict/go) */
type PView = 'cal' | 'go' | 'case';
const PVIEW_KEY = 'ta.web.bpt.view';
const pview = ref<PView>((() => { const h = location.hash.match(/\/predict\/(cal|go|case)\b/)?.[1] as PView | undefined; if (h) return h === 'case' ? 'case' : 'cal'; try { return localStorage.getItem(PVIEW_KEY) === 'case' ? 'case' : 'cal'; } catch { return 'cal'; } })());   /* 어디로 갈까는 기일별물건 아래로 합쳤다(2026-12-11) — 예전 go 는 cal 로 */
/** 달력에서 고르면 같은 화면 아래 어디로 갈까로 내려간다 */
const toGo = () => { pview.value = 'case'; void nextTick(() => window.scrollTo({ top: 0, behavior: 'smooth' })); };   /* 달력 날 · 계 줄 → 사건별 예측(어디로 갈까 표를 빼며, 2026-12-11) */
watch(pview, (v) => { try { localStorage.setItem(PVIEW_KEY, v); } catch { /* 그만 */ } const h = location.hash.replace(/(\/predict)(\/(cal|go|case))?\b/, `$1/${v}`); if (h !== location.hash) history.replaceState(null, '', h); window.scrollTo(0, 0); }, { immediate: true });
/** 달력 유형 — 고르고 [검색]을 눌러야 달력 숫자 · 표가 바뀐다(조회가 의도, 2026-12-11 사용자 '탱크처럼') */
const calKindDraft = ref(''); const calKind = ref('');
const calSearch = () => { calKind.value = calKindDraft.value; fKind.value = calKindDraft.value; };
const regLimited = computed(() => regSel.value.length > 0 && !regAllOn.value);
const regOkCourt = (court: string) => !court || (regLimited.value ? regSel.value.includes(regionOf(court)) : regHas.value.has(regionOf(court)));
watch(calRegions, () => { void loadDb(); }, { deep: true });
/** 고른 지역의 달력 숫자만 — 아무것도 안 고르면 전체 */
const calRowsSel = computed(() => calRows.value.filter((r) => regOkCourt(r.court)));   /* 고른 지역 — 안 고르거나 전체면 고를 수 있는 지역 전부(회색 지역 숫자는 달력에 안 나온다) */
const loadCalRows = async () => { const m = calMonth.value; try { const got = await loadCalNums(m); if (m === calMonth.value) calRows.value = got; } catch { if (m === calMonth.value) calRows.value = []; } };
const loadCal = async () => { const m = calMonth.value; try { const got = await loadDayListsRange(`${m}-01`, `${m}-31`); if (m === calMonth.value) calDocs.value = got; } catch { if (m === calMonth.value) calDocs.value = []; } };
watch(calMonth, () => { void loadCal(); void loadCalRows(); }, { immediate: true });
watch(dayDate, (d) => { if (/^\d{4}-\d{2}/.test(d) && d.slice(0, 7) !== calMonth.value) calMonth.value = d.slice(0, 7); }, { immediate: true });   // 매각기일을 고르면 달력도 그 달로
const calStep = (n: number) => { const [y, m] = calMonth.value.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); calMonth.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const calDong = computed(() => regionLabel.value);
const calWeeks = computed(() => {
  const [y, m] = calMonth.value.split('-').map(Number); const last = new Date(y, m, 0).getDate(); const today = todayIso();
  const dongN = new Map<string, number>(); hitRounds.value.forEach((r) => dongN.set(r.date, (dongN.get(r.date) ?? 0) + 1));
  const byDay = new Map<string, typeof calDocs.value>(); calDocs.value.forEach((d) => byDay.set(d.date, [...(byDay.get(d.date) ?? []), d]));
  // 달력 숫자 — 날마다 법원별 합계 · 계별 건수, 그중 1등 법원
  const calByDay = new Map<string, Map<string, { n: number; depts: string[] }>>();
  calRowsSel.value.forEach((r) => { const m = calByDay.get(r.d) ?? new Map(); const g = m.get(r.court) ?? { n: 0, depts: [] }; g.n += r.n; g.depts.push(`${r.dept.replace(/^경매/, '')}(${r.n.toLocaleString('ko-KR')})`); m.set(r.court, g); calByDay.set(r.d, m); });
  const topOf = (d: string) => { const m = calByDay.get(d); if (!m) return null; const [court, g] = [...m.entries()].sort((a, b) => b[1].n - a[1].n)[0]; return { court, n: g.n, depts: g.depts }; };
  // 그날 전국 합계 — 많은 날일수록 입찰자가 나뉘어 가기 좋은 날(2026-11-16 사용자: 날을 먼저, 법원은 그다음). 이달 상위 3일을 띄운다
  const allOf = (d: string) => { const m = calByDay.get(d); return m ? [...m.values()].reduce((s, g) => s + g.n, 0) : 0; };
  const busyDays = new Set([...calByDay.keys()].map((d) => [d, allOf(d)] as const).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([d]) => d));
  const cellOf = (day: number) => {
    const d = `${calMonth.value}-${String(day).padStart(2, '0')}`; const docs = byDay.get(d) ?? []; const depts = docs.filter((x) => x.dept);
    const use = depts.length ? depts : docs;   // 계별 문서가 있으면 그것만(CSV 는 같은 사건을 또 담는다)
    /* 계마다 한 줄 — 탱크 달력처럼 '인천 본원 14계 105'(2026-12-11 사용자 '개로', 법원 합계 줄은 뺌). 괄호 = 고른 지역 물건 수(그날 기일목록을 받은 계만). 줄을 누르면 그 날 · 그 계만 표에 */
    const docOf = new Map(use.filter((x) => x.dept).map((x) => [dkOf(x), x]));
    const dongIn = (x: (typeof use)[number]) => (regionLabel.value ? x.rows.filter((r) => inRegion(String(r.addr ?? ''))).length : null);
    const calLines = (calRowsSel.value.filter((r) => r.d === d)).map((r) => ({ k: dkOf(r), court: r.court, label: `${r.court.replace('-', ' ')} ${r.dept.replace(/^경매/, '')}`, n: r.n, dong: docOf.has(dkOf(r)) ? dongIn(docOf.get(dkOf(r))!) : null }));
    const cn = new Map<string, number>(); calLines.forEach((x) => cn.set(x.court, (cn.get(x.court) ?? 0) + x.n));
    calLines.sort((a, b) => (cn.get(b.court)! - cn.get(a.court)!) || a.court.localeCompare(b.court) || (parseInt(a.label.split(' ').pop()!, 10) || 0) - (parseInt(b.label.split(' ').pop()!, 10) || 0));
    const lines0 = calLines.length ? calLines : use.map((x) => ({ k: x.dept ? dkOf(x) : '', court: x.court, label: x.dept ? `${x.court.replace('-', ' ')} ${x.dept.replace(/^경매/, '')}` : 'CSV', n: x.rows.length, dong: dongIn(x) }));
    /* 유형 검색(달력 위 유형 + 검색) — 그 유형 물건 수만(탱크 달력처럼). 마이 달력 숫자엔 유형이 없어 그날 기일목록(사건)을 받은 계만 셀 수 있다 */
    const kq = calKind.value;
    const lines = !kq ? lines0 : use.filter((x) => x.dept && regOkCourt(x.court || '')).map((x) => ({ k: dkOf(x), court: x.court, label: `${x.court.replace('-', ' ')} ${x.dept.replace(/^경매/, '')}`, n: x.rows.filter((r) => kindGrp(String(r.kind ?? '')) === kq).length, dong: null as number | null })).filter((x) => x.n > 0)
      .sort((a, b) => a.court.localeCompare(b.court) || (parseInt(a.label.split(' ').pop()!, 10) || 0) - (parseInt(b.label.split(' ').pop()!, 10) || 0));
    const noList = !!kq && !use.some((x) => x.dept);   /* 유형으로 셀 사건 목록이 아직 없는 날 */
    /* 1 · 2순위 법원 — 그날 건수 순. 그 법원의 첫 계 줄 아래에 '1순위 · 경쟁↓ N · 적중 N%'(법원 전체 값, 2026-12-11 사용자) */
    const rk = [...cn.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([c]) => c);
    const seen = new Set<string>();
    const lines2 = lines.map((x) => { const first = !seen.has(x.court); seen.add(x.court); const r = rk.indexOf(x.court); return { ...x, rank: first && r >= 0 ? r + 1 : 0, crec: first && r >= 0 ? recCourt(d, x.court) : 0, lrec: recDept(d, x.k), chit: first && r >= 0 ? hitCourt(d, x.court) : null }; });
    const courts = [...new Set(use.map((x) => x.court).filter(Boolean))];   // 날짜 옆 이름 — 한 법원이면 '인천-본원 375', 여럿이면 '총 375'
    return { d, day, court: courts.length === 1 ? courts[0] : '총', total: use.reduce((s, x) => s + x.rows.length, 0), lines: lines2, dongN: dongN.get(d) ?? 0, today: d === today, top: topOf(d), all: kq ? lines.reduce((t, x) => t + x.n, 0) : allOf(d), noList, busy: busyDays.has(d), rec: recCountByDay.value.get(d) ?? 0 };
  };
  const weeks: Array<Array<ReturnType<typeof cellOf> | null>> = []; let wk: Array<ReturnType<typeof cellOf> | null> = [];
  for (let day = 1; day <= last; day += 1) {
    const wd = new Date(y, m - 1, day).getDay(); if (wd === 0 || wd === 6) continue;
    if (wd === 1 && wk.length) { weeks.push(wk); wk = []; }
    if (!wk.length) for (let k = 1; k < wd; k += 1) wk.push(null);
    wk.push(cellOf(day));
  }
  if (wk.length) { while (wk.length < 5) wk.push(null); weeks.push(wk); }
  return weeks;
});

/** 사건별 예측 머리 표 — 그날 법원 전체(작은 회색) · 보고 있는 동(단추 숫자). 단추를 누르면 아래 표를 거른다 */
const fDept = ref(''); const fStat = ref(''); const fKind = ref(''); const fRound = ref(''); const fCred = ref('');
watch(dayDate, () => { fDept.value = ''; fStat.value = ''; fRound.value = ''; fCred.value = ''; });   /* 유형은 달력 위 상자 — 날을 바꿔도 남긴다 */
/** 채권자별 거르기(2026-11-16 사용자) — 허그 · 그 밖. 차수별 줄은 뺐다(차수 정렬로 충분, 2026-11-16 사용자) — fRound 는 코드만 남김 */
const roundOf = (it: Item) => (it.target ? (it.target.round === 0 ? '신건' : `${it.target.round + 1}차`) : '모름');
const credOfIt = (it: Item) => (isHug(it.key) ? '허그' : credShort(it.key) ? '그 밖' : '모름');
/** 표 정렬 — 머리글 누르기. 처음은 응찰확률 낮은 순(경쟁 적은 사건이 위로) */
const sortKey = ref('pSold'); const sortDir = ref(1);
const sortBy = (k: string) => { if (sortKey.value === k) sortDir.value = -sortDir.value; else { sortKey.value = k; sortDir.value = 1; } };
const sortVal = (it: Item, k: string): number | null => {
  const s = sellOf(it.key); const p = preds.value.get(it.key);
  switch (k) {
    case 'pSold': return s ? s.pSold : null; case 'minwin': { const w = minWinOf(it.key); return w ? w.p : null; } case 'bids': return s ? s.expBids : null; case 'min': return it.target?.min ?? null; case 'appr': return it.target?.appr ?? null; case 'round': return it.target?.round ?? null;
    case 'views': return it.viewAt ? it.views : null; case 'pred': return p ? (p.after ?? p.before).median : null; case 'sold': return it.result && it.result.sold > 0 ? it.result.sold : null;
    case 'actBids': return it.result && it.result.sold > 0 ? it.result.bids : null; case 'year': return yearShow(it) ?? null; case 'area': return it.target?.area ?? null;
    case 'cred': return isHug(it.key) ? 0 : credShort(it.key) ? 1 : null; default: return null;
  }
};
/** 계 열쇠 — 법원까지 붙인다('인천-본원|9계'). 인천 9계 · 수원 9계가 한 칩으로 섞였다(2026-12-11) */
const dkOf = (d: { court?: string; dept?: string }) => `${d.court || ''}|${String(d.dept || '').replace(/^경매/, '')}`;
const deptOf = (key: string) => { const d = dayDepts.value.find((x) => x.keys.includes(key)); return d ? dkOf(d) : ''; };
const dbByKey = computed(() => new Map(dbRows.value.map((d) => [d.key, d])));
/** 그날 현황 — 기일 목록에서 온 줄은 법원 쪽 셈(statOfRow)과 같은 기준(변경 · 취하도) */
const statOf = (it: Item) => { if (it.result) return it.result.sold > 0 ? '매각' : '유찰';   /* 기일 결과가 들어왔으면 그것이 먼저 — 기일목록은 기일 전에 받아 '신건 · 유찰'로 남아 매각이 0 으로 나왔다(2026-12-11 사용자) */ const d = dbByKey.value.get(it.key); if (d) return statOfRow(d); return dayDate.value >= todayIso() ? (it.target && it.target.round > 0 ? '유찰' : '신건') : '미진행'; };   /* 기일목록 줄이 있으면 늘 그 현황(조회수 차트 줄도) — 계 쪽 수와 맞게 */
const kindOf = (it: Item) => kindGrp((snapOn.value ? snap.value!.meta[it.key]?.[3] : '') || dayRounds.value.find((x) => x.key === it.key)?.kind || dayMap.value.get(it.key)?.kind || '');
const KIND5 = KIND_GRP;
const daySum = computed(() => {
  const courts = new Map<string, Array<{ dept: string; n: number }>>(); const kinds: Record<string, number> = {}; const stats: Record<string, number> = {};
  dayDepts.value.forEach((d) => {
    const c = (d.court || '').replace('-', ' '); courts.set(c, [...(courts.get(c) ?? []), { dept: d.dept, n: d.n }]);
    if (fDept.value && dkOf(d) !== fDept.value) return;   // 현황 · 종류의 법원 쪽 수는 고른 계만
    Object.entries(d.kinds).forEach(([k, n]) => { kinds[k] = (kinds[k] ?? 0) + n; }); Object.entries(d.stats).forEach(([k, n]) => { stats[k] = (stats[k] ?? 0) + n; });
  });
  // 단추 숫자 — 다른 줄에서 고른 거르기(계 · 선정물건 · 현황 ↔ 종류)를 반영해 센다. 표 줄 수와 맞게(2026-11-14 사용자)
  const base = listItems.value.filter((it) => (!fDept.value || deptOf(it.key) === fDept.value) && (!fMine.value || mineKeys.value.has(it.key)));
  const cnt = (f: (it: Item) => string, rows: Item[] = base) => { const o: Record<string, number> = {}; rows.forEach((it) => { const k = f(it); o[k] = (o[k] ?? 0) + 1; }); return o; };
  const mDept = cnt((it) => deptOf(it.key) || '계 모름');
  const okR = (it: Item) => !fRound.value || roundOf(it) === fRound.value; const okC = (it: Item) => !fCred.value || credOfIt(it) === fCred.value;
  const mStat = cnt(statOf, base.filter((it) => (!fKind.value || kindOf(it) === fKind.value) && okR(it) && okC(it)));
  const mKind = cnt(kindOf, base.filter((it) => (!fStat.value || statOf(it) === fStat.value) && okR(it) && okC(it)));
  const mRound = cnt(roundOf, base.filter((it) => (!fStat.value || statOf(it) === fStat.value) && (!fKind.value || kindOf(it) === fKind.value) && okC(it)));
  const mCred = cnt(credOfIt, base.filter((it) => (!fStat.value || statOf(it) === fStat.value) && (!fKind.value || kindOf(it) === fKind.value) && okR(it)));
  const ROUND_ORDER = ['신건', '2차', '3차', '4차', '5차', '6차', '7차', '모름']; const CRED_ORDER = ['허그', '그 밖', '모름'];
  const STAT_ORDER = ['신건', '매각', '유찰', '변경', '취하', '기각'];   /* 신건 · 매각 · 유찰 순, 미진행은 뺌(2026-12-11 사용자) */
  const inDept = base.length;
  /* '/ 뒤' 현황 수도 같은 셈(statOf) — 기일목록 상태는 기일 전 값이라 매각이 0 으로 남았다(2026-12-11 사용자) */
  const allScope = allDayItems.value.filter((it) => !fDept.value || deptOf(it.key) === fDept.value); const aStat = allScope.length ? cnt(statOf, allScope) : null;
  const statAll = base.filter((it) => !fKind.value || kindOf(it) === fKind.value).length; const kindAll = base.filter((it) => !fStat.value || statOf(it) === fStat.value).length;
  const dongN = items.value.filter((it) => !fDept.value || deptOf(it.key) === fDept.value).length;
  return {
    total: dayDepts.value.reduce((s, d) => s + d.n, 0), dongN, statAll, kindAll, scopeN: fDept.value ? dayDepts.value.find((d) => dkOf(d) === fDept.value)?.n ?? 0 : dayDepts.value.reduce((s, d) => s + d.n, 0), inDept,
    courts: [...courts.entries()].map(([c, ds]) => ({ c, n: ds.reduce((s, d) => s + d.n, 0) })),
    depts: dayDepts.value.map((d) => ({ k: dkOf(d), label: `${(d.court || '').replace('-', ' ')} ${d.dept}`.trim(), mine: mDept[dkOf(d)] ?? 0, all: d.n })),
    stats: [...new Set([...STAT_ORDER, ...Object.keys(stats)])].filter((k) => k !== '미진행')   /* 일곱 현황은 0건이어도 늘 보인다(2026-12-11 사용자) */.map((k) => ({ k, mine: mStat[k] ?? 0, all: (aStat ? aStat[k] : stats[k]) ?? 0 })),
    kinds: KIND5.map((k) => ({ k, mine: mKind[k] ?? 0, all: kinds[k] ?? 0 })),   // 탱크옥션 기일별물건과 같은 다섯 종류만
    rounds: ROUND_ORDER.filter((k) => mRound[k]).map((k) => ({ k, mine: mRound[k] })), creds: CRED_ORDER.filter((k) => mCred[k]).map((k) => ({ k, mine: mCred[k] })),
    dong: dongFilter.value.trim() || '전체', mineN: items.value.length,
    listN: listItems.value.filter((it) => !fMine.value || mineKeys.value.has(it.key)).length,   // 계 칩 '전체' — 계 칩 숫자 합과 같은 줄 수(표 줄 수)
  };
});
const nMine = computed(() => items.value.filter((it) => mineKeys.value.has(it.key)).length);
/** 단추로 거른 줄 */
/** 표는 계(달력 줄 · 계 칩) · 동 · 선정물건 · 전체보기 중 하나를 골라야 나온다 — 날짜만 누르면 모든 법원이 섞여 나왔다(2026-12-11 사용자) */
const fMine = ref(false);
const detFold = ref(false);   /* 낙찰확률별 입찰가 상자 접기(2026-12-11 사용자) */
const fGo = ref(false);   /* 오늘어디로 — 어디로 갈까 경쟁↓ 추천 사건만(2026-12-11 사용자) */
const showAll = ref(true);   /* 처음 · 날을 바꾸면 전체보기(2026-12-11 사용자) — 계 줄 · 계 칩 · 동을 고르면 풀린다 */
watch(dayDate, () => { showAll.value = true; });
const tablePicked = computed(() => !!fDept.value || !!fDong.value || fMine.value || fGo.value || showAll.value);
watch(dayDate, () => { fGo.value = false; });
const shownItems = computed(() => {
  // 선정물건만보기는 다른 거르기(계 · 현황 · 종류 · 차수)를 덮는다 — 리베라(도시형)가 '다세대' 칩에 걸려 안 보이는데 숫자만 2로 찍혔다(2026-11-17 사용자)
  const rows = listItems.value.filter((it) => (fGo.value ? recKeys.value.has(it.key) : fMine.value ? mineKeys.value.has(it.key) : (!fDept.value || deptOf(it.key) === fDept.value) && (!fStat.value || statOf(it) === fStat.value) && (!fKind.value || kindOf(it) === fKind.value) && (!fRound.value || roundOf(it) === fRound.value) && (!fCred.value || credOfIt(it) === fCred.value)));
  if (!tablePicked.value) return [];
  const k = sortKey.value; if (!k) return rows;
  if (k === 'key') return [...rows].sort((a, b) => sortDir.value * a.key.localeCompare(b.key));
  const off = (it: Item) => (preds.value.has(it.key) ? 0 : 1);   // 예측 없는 줄(신건 · 자료 없음)은 어떤 정렬이든 맨 아래
  return [...rows].map((it, i) => ({ it, i, v: sortVal(it, k), o: off(it) })).sort((a, b) => a.o - b.o || (a.v == null ? 1 : 0) - (b.v == null ? 1 : 0) || (a.v != null && b.v != null && a.v !== b.v ? sortDir.value * (a.v - b.v) : a.i - b.i)).map((x) => x.it);   // 값 없는 줄은 맨 아래, 같으면 원래 순서
});
const FR = { dept: fDept, stat: fStat, kind: fKind, round: fRound, cred: fCred } as const;
// 엘베 — 표에 보이는 줄이 바뀌면 그 지번만 더 받는다(shownItems 다음에 둬야 한다)
watch(() => shownItems.value.map((it) => it.key).join(','), () => { void fillElevs(); }, { immediate: true });
const pickF = (w: keyof typeof FR, v: string) => { FR[w].value = FR[w].value === v ? '' : v; };
/** 내 관심 물건 = 물건카드(선정물건)에 올린 사건 — 사건번호로 맞춘다 */
const auctions = useAuctionStore();
const mineKeys = computed(() => new Set(auctions.auctions.map((a) => caseKey(a.caseNumber)).filter(Boolean)));
/* ===== 대항력 임차인 인수 보증금 — 선정물건만, 내부 권리분석 값으로(2026-11-19 사용자 1번). 낙찰자가 떠안을 보증금만큼 남들도 낮춰 쓰므로 입찰가에서 뺀다.
 * 빼는 경우는 하나 — 대항력O · 확약서(남는 보증금 포기) · 인수조건변경 없음 · 배당요구 안 함. 배당요구한 임차인은 배당이 모자랄 때만 남는 돈을 인수 — 값이 입찰가에 따라 달라 빼지 않고 알림만 ===== */
/** 손익분기선 — 선정물건만, 수익분석(확정한 안, 없으면 A안) 매도가 − 필요경비(취득세는 입찰가 × 세율). 이 값보다 높게 쓰면 낙찰받아도 남지 않는다.
 *  q = 입찰가가 처음 손익분기를 넘는 낙찰확률(50~100%), 100%에서도 안 넘으면 null(2026-11-19 사용자 시안) */
const selBE = computed(() => {
  const it = sel.value; if (!it?.target) return null;
  const a0 = auctions.auctions.find((x) => caseKey(x.caseNumber) === it.key); if (!a0) return null;
  const a = withConfirmedPlan(a0);
  const be = breakEvenBidOf(Number(a.expectedSaleValue) || 0, a.bidCost ?? {}); if (be == null) return null;
  let q: number | null = null;
  for (let i = 0; i <= 500; i++) { const x = 0.5 + i / 1000; if (qOf(it, x) > be) { q = x; break; } }
  return { be, sale: Number(a.expectedSaleValue) || 0, q };
});
const takeoverOf = (key: string): { amt: number; note: string } | null => {
  const a = auctions.auctions.find((x) => caseKey(x.caseNumber) === key); if (!a) return null;
  if (a.oppositionStatus !== '대항력O') return { amt: 0, note: '대항력 임차인 없음(권리분석)' };
  const rows = a.tenantInfoRows ?? []; const notes = `${a.tenantOtherNotes ?? ''} ${rows.map((r) => `${r.opposition} ${r.analysis} ${r.other}`).join(' ')}`;
  if (/확약서|인수조건변경/.test(notes)) return { amt: 0, note: '대항력O · 확약서(남는 보증금 포기) — 인수 보증금 없음' };
  const won0 = (v: string) => Number(String(v ?? '').replace(/[^\d]/g, '')) || 0;
  const noClaim = rows.filter((r) => !String(r.distribution ?? '').trim()); const asked = rows.length - noClaim.length;
  const amt = noClaim.reduce((s0, r) => s0 + won0(r.deposit), 0);
  if (amt > 0) return { amt, note: `대항력O · 배당요구 안 한 보증금 ${won(amt)} 인수 — 그만큼 낮춰 계산` };
  return { amt: 0, note: asked ? '대항력O · 배당요구함 — 배당이 모자라면 남는 보증금 인수(입찰가마다 달라 계산 안 함)' : '대항력O · 보증금을 읽지 못함 — 권리분석 확인' };
};
/** 웹 새 틀(왼쪽 판) 필터 상자 — 조회조건 · 법원 · 매각기일 · 계 · 현황 · 종류 · 선정물건을 한 상자로(2026-12-07 사용자 시안). 값은 예전 칸과 같은 것을 쓴다 */
const f1 = ref(false);   /* 12-07 왼쪽 필터 상자는 껐다 — 예전처럼 사건별 예측 표 위 필터 표 · 왼쪽 조회조건 · 달력 머리 법원 ▾ 로(2026-12-10 사용자 '전이랑 똑같이'). 되살릴 땐 아래 조건으로: typeof window !== 'undefined' && /\/web/.test(window.location.pathname) && window.matchMedia('(min-width: 1101px)').matches */
type FbSel = 'court' | 'dept' | 'stat' | 'kind';
const fbSaved = (() => { try { return JSON.parse(localStorage.getItem('ta.bp.fb') || 'null') as { sel?: FbSel; open?: boolean } | null; } catch { return null; } })();
const fbSel = ref<FbSel>(fbSaved?.sel && ['court', 'dept', 'stat', 'kind'].includes(fbSaved.sel) ? fbSaved.sel : 'court');
const fbOpen = ref(fbSaved?.open !== false);
watch([fbSel, fbOpen], () => { try { localStorage.setItem('ta.bp.fb', JSON.stringify({ sel: fbSel.value, open: fbOpen.value })); } catch { /* 이 창에서만 */ } });
const fbPick = (k: FbSel) => { if (fbOpen.value && fbSel.value === k) { fbOpen.value = false; return; } fbSel.value = k; fbOpen.value = true; };   // 같은 칩을 또 누르면 접힌다
const fbChips = computed(() => ([['court', '법원', !regAllOn.value && calRegions.value.length > 0], ['dept', '계', !!fDept.value], ['stat', '현황', !!fStat.value], ['kind', '유형', !!fKind.value]] as [FbSel, string, boolean][]).map(([k, t, mod]) => ({ k, t, mod })));
const fbRegion = (r: string) => { calRegions.value = calRegions.value.includes(r) ? calRegions.value.filter((x) => x !== r) : [...calRegions.value, r]; };
/* 매각기일 ‹ › 넘기기 줄은 뺐다 — 날짜는 달력에서 바로 고른다(2026-12-10 사용자) */
const fbDayText = computed(() => (dayDate.value ? `${dayDate.value.replace(/-/g, '.')} (${WD[new Date(`${dayDate.value}T00:00:00`).getDay()]})` : ''));
/** 달력 계 줄 — 그 날로 가고 그 계만(날을 바꾸면 거르기가 비워지므로 바뀐 뒤에 건다) */
/** 어디로 갈까 사건 → 사건별 예측(그 사건 계로 걸러 상세까지) */
/** 낙찰자 짧게 — 한국토지주택공사 → LH(허그 아님, 2026-12-11 사용자 '짧게') · 그 밖 공사 · 주식회사 줄임 */
/** 유형 칩 글자 — 연립다세대 → 다세대(칩이 좁아서), 그 밖 그대로 */
/** 유형 칩 줄임말 — 칩 규칙(2026-12-11 사용자): 연립다세대 → 다세대 · 오피스텔 → 오피 · 지식산업센터 → 지산 · 단독주택 → 단독 · 다가구(주택) → 다가구 · 근린상가 → 상가 */
const kindShort = (k: string) => { const v = String(k || ''); if (!v) return '—'; if (/연립|다세대/.test(v)) return '다세대'; if (/오피스텔/.test(v)) return '오피'; if (/지식산업/.test(v)) return '지산'; if (/다가구/.test(v)) return '다가구'; if (/단독/.test(v)) return '단독'; if (/근린생활/.test(v)) return '근생'; if (/근린상가|^상가/.test(v)) return '상가'; return v; };
const winShort = (w: string) => w.replace(/한국토지주택공사/, 'LH').replace(/주식회사|\(주\)/g, '㈜').replace(/\s+/g, ' ').trim();
/** 어디로 갈까 행 — 경쟁↓ 추천 사건, 고른 계가 있으면 그 계만. 법원 순위(그날 건수) → 응찰확률 낮은 순 */
const courtRankOf = computed(() => { const by = new Map<string, number>(); calRowsSel.value.filter((r) => r.d === dayDate.value).forEach((r) => by.set(r.court, (by.get(r.court) ?? 0) + r.n)); if (!by.size) dayDepts.value.forEach((d) => by.set(d.court, (by.get(d.court) ?? 0) + d.n)); return new Map([...by.entries()].sort((a, b) => b[1] - a[1]).map(([c], i) => [c, i + 1])); });
/** 매각기일 줄 법원 고르기 — 계 칩을 목록 하나로(법원이 많아도 한 줄, 2026-12-11 사용자). 1 · 2순위 법원이 위, 같은 법원 안은 건수 많은 계부터 */
const courtOpts = computed(() => daySum.value.depts.map((d) => { const r = courtRankOf.value.get(d.k.split('|')[0]) ?? 99; return { ...d, r, rk: r <= 2 ? r : 0 }; }).sort((a, b) => a.r - b.r || b.all - a.all));
const pickCourt = (v: string) => { fDept.value = v; fDong.value = ''; if (!v) showAll.value = true; };
const goCase = (key: string) => { const dk = deptOf(key); fDong.value = ''; fMine.value = false; if (dk) fDept.value = dk; else showAll.value = true; pick.value = key; pview.value = 'case'; };
const pickDept = async (d: string, k: string) => { if (dayDate.value !== d) { dayDate.value = d; await nextTick(); } fDong.value = ''; fMine.value = false; showAll.value = false; fDept.value = k; toGo(); };
const fbReset = () => { fDept.value = ''; fStat.value = ''; fKind.value = ''; fMine.value = false; };
const fbSum = computed(() => [fbDayText.value.slice(5), dongFilter.value.trim() || '모든동', fDept.value ? (daySum.value.depts.find((d) => d.k === fDept.value)?.label ?? fDept.value) : '모든 계', `현황 ${fStat.value || '전체'}`, `유형 ${fKind.value || '전체'}`, fMine.value ? '선정물건' : ''].filter(Boolean).join(' · '));

watch(dayDate, () => { fMine.value = false; fDong.value = dongFilter.value.trim(); });

/* ===== 추천 · 어디로 갈까 — 추천 = 조회수로 본 응찰확률 30% 아래 · 예상응찰 1명 아래(채권자는 가리지 않음 — 허그가 올지 실수요자가 올지는 아무도 모른다, 2026-11-16 사용자).
 * 어디로 갈까 = 달력 숫자에서 그날 서울 · 경기 · 인천 법원을 물건 많은 순으로 한두 곳(한 법원에 오는 입찰자는 400~500명으로 비슷해 물건이 많을수록 건당 경쟁이 준다) ===== */
/** '경쟁↓' 칩 툴팁(2026-11-17 사용자 — '추천'은 비싸게 들어가라는 뜻으로 읽혀 바꿈) */
const REC_TIP = '응찰확률 30% 아래 · 예상응찰 1명 아래 · 입찰자가 적어 최저가 근처로 받을 가능성이 높습니다';
const REC_P = 0.3; const REC_BIDS = 1;   // 신건은 예상 낙찰가가 없어(확률만) 추천에서 뺀다
/* 경쟁↓ 는 동을 골랐을 때만 — 범위(시군구 · 시도)는 법원 기일목록 조회수(매각 다음 날 값 하나)뿐이라 셈이 거의 다 '경쟁↓'로 쏠렸다(인천 전체 378 중 378, 2026-12-04 시험) */
const recItems = computed(() => (!extSettled.value || !useHits.value ? [] : listItems.value).filter((it) => {   /* 동 조회수 차트가 있을 때만(달력과 같은 기준) */ const s = sellOf(it.key); return !!it.target && !['변경', '취하', '기각'].includes(statOf(it)) && preds.value.has(it.key) && !!s && s.pSold < REC_P && s.expBids < REC_BIDS; }).sort((a, b) => sellOf(a.key)!.pSold - sellOf(b.key)!.pSold));
const recKeys = computed(() => new Set(recItems.value.map((it) => it.key)));
const isRec = (key: string) => recKeys.value.has(key);
/** 낙찰확률 q 로 이기는 예상 낙찰가(입찰자가 있을 때) — 입찰가별 낙찰확률 표와 같은 셈 */
const bidQ = (it: Item, q: number) => { const p = preds.value.get(it.key); if (!p || !it.target) return null; return qOf(it, q); };   // 표 · 어디로 갈까도 상세와 같은 값(위한선 · 인수 보증금)
/** 건물 · 호만 — '검암동 647-3 부경캐슬 5층502호' → '부경캐슬 5층502호' */
const placeOf = (addr: string) => { const t = tblAddr(addr).split(/\s+/); return (t.length > 2 ? t.slice(2) : t).join(' '); };
/** 건물 칸을 이름 · 동호로 — 이름은 왼쪽 줄, 동호는 '호' 끝을 세로로 맞춘다(2026-12-04 사용자) */
const unitSplit = (place: string) => { const m = /\s((?:\S+동\s+)?(?:지하)?\d+층\s*\S*호?|\S*\d+호)$/.exec(place); return m ? { nm: place.slice(0, m.index).trim(), ho: m[1] } : { nm: place, ho: '' }; };
/** 달력 칸의 '추천 N' — 날마다 늘 보인다(2026-11-16 사용자). 그날 이전 자료로 회차 모델을 맞춰 표와 같은 기준으로 센다(유효조회수 모델의 응찰확률 30% 아래 · 조회수 모델의 예상응찰 1명 아래 · 신건 제외). 고른 날은 표의 추천 수 그대로 */
/** lead 마다 회차 묶음 — 같은 lead 는 한 번만 만든다 */
const leadCache = new Map<number, { h: Round[]; e: Round[] }>(); let leadCacheOf: unknown = null;
const roundsByLead = (ld: number) => {
  if (leadCacheOf !== hitDocs.value) { leadCache.clear(); leadCacheOf = hitDocs.value; }
  let v = leadCache.get(ld);
  if (!v) { v = { h: ld ? hitDocs.value.flatMap((h) => roundsOf(h, undefined, ld)) : hitRounds.value, e: hitDocs.value.flatMap((h) => roundsOf(effOf(h), undefined, ld || 0)) }; leadCache.set(ld, v); }
  return v;
};
/** 달력 날마다 한 번 — 경쟁↓ 수 + 응찰확률 보정표(그날 전 자료로 맞힌 응찰확률 띠마다 실제로 팔린 비율, 고른 날보다 앞선 날만, 2026-12-11) */
const CAL_EDGES = [0.01, 0.1, 0.3, 0.6, 1.01];
const calBin = (p: number) => CAL_EDGES.findIndex((e) => p < e);
const monthPass = computed(() => {
  const out = new Map<string, number>(); const bins = CAL_EDGES.map(() => [0, 0]);   // [팔림, 전체]
  const outC = new Map<string, Map<string, number>>();   /* 날 → 법원 → 경쟁↓ 수(달력 1 · 2순위 줄, 2026-12-11) */
  if (snapOn.value) { const sm = snap.value!.month; if (sm.m !== calMonth.value) return { out, bins: sm.bins, outC }; return { out: new Map(sm.out), bins: sm.bins, outC: new Map(sm.outC.map(([d, xs]) => [d, new Map(xs)])) }; }   /* 한 장 — 그달 달력 칩 · 응찰확률 보정표 */
  if (!extSettled.value || !useHits.value) return { out, bins, outC };
  const kc = new Map<string, string>(); calDocs.value.forEach((doc) => doc.rows.forEach((r) => kc.set(`${doc.date}|${r.key}`, doc.dept ? dkOf(doc) : doc.court || '')));   /* 계 단위(법원|계) — 달력 계 줄마다 경쟁↓ 칩(2026-12-11 사용자) */
  const m = calMonth.value; const days = [...new Set(roundsAtE.value.filter((r) => r.date.startsWith(m) && r.round >= 1).map((r) => r.date))];
  for (const d of days) {
    if (d === dayDate.value) { out.set(d, recItems.value.length); const m0 = new Map<string, number>(); recItems.value.forEach((it) => { const c = deptOf(it.key); m0.set(c, (m0.get(c) ?? 0) + 1); }); outC.set(d, m0); continue; }
    const past = d < dayDate.value;
    /* 고른 날 표와 같은 셈 — 조회기간으로 자르고, 건축물대장 덧붙임도 같이(달력 숫자가 날을 고르면 5 ↔ 7 로 바뀌던 것, 2026-12-04 사용자) */
    const from = (() => { if (!winM.value) return ''; const t = new Date(`${d}T00:00:00`); t.setMonth(t.getMonth() - winM.value); const z = (k: number) => String(k).padStart(2, '0'); return `${t.getFullYear()}-${z(t.getMonth() + 1)}-${z(t.getDate())}`; })();
    const inW = (x: Round) => !from || x.date >= from;
    const ld = leadOf(d); const RS = roundsByLead(ld);
    const mE = fitRoundModel(RS.e.filter(inW), d); const mH = fitRoundModel(RS.h.filter(inW), d, extReady.value ? xfRound : undefined); if (!mE || !mH) continue;
    const hs = new Map(RS.h.filter((r) => r.date === d).map((r) => [r.key, r]));
    let n = 0;
    const mc = new Map<string, number>();
    RS.e.filter((r) => r.date === d && r.round >= 1).forEach((r) => { const h = hs.get(r.key); if (h && predictRound(mE, r).pSold < REC_P && predictRound(mH, h).expBids < REC_BIDS) { n += 1; const c = kc.get(`${d}|${r.key}`); if (c) mc.set(c, (mc.get(c) ?? 0) + 1); } });
    outC.set(d, mc);
    if (past) RS.e.filter((r) => r.date === d && (r.result === 'sold' || r.result === 'fail')).forEach((r) => { const b = bins[calBin(predictRound(mE, r).pSold)]; b[1] += 1; if (r.result === 'sold') b[0] += 1; });
    out.set(d, n);
  }
  return { out, bins, outC };
});
const recCountByDay = computed(() => monthPass.value.out);
/** 경쟁↓ 수 — 계(법원|계) 단위로 세어 두고, 법원은 그 법원 계를 더한다. 그날 조회수를 못 셌으면 이 브라우저에 남긴 값 */
const recMapOf = (d: string): Map<string, number> => monthPass.value.outC.get(d) ?? new Map(Object.entries(recByDay.value[d] ?? {}).filter(([k]) => k.includes('|')));
const recDept = (d: string, k: string) => (k ? recMapOf(d).get(k) ?? 0 : 0);
const recCourt = (d: string, court: string) => { let n = 0; recMapOf(d).forEach((v, k) => { if (k.split('|')[0] === court) n += v; }); return n; };
/** 법원별 경쟁↓ 수 — 그날 조회수를 받은 사건으로만 셀 수 있어 열어 본 날만 이 브라우저에 남긴다(적중과 같은 방식) */
const REC_KEY = 'ta.web.bpt.recByDay';
const recByDay = ref<Record<string, Record<string, number>>>((() => { try { return JSON.parse(localStorage.getItem(REC_KEY) || '{}') || {}; } catch { return {}; } })());
watch(() => monthPass.value.outC, (oc) => { let ch = false; const o = { ...recByDay.value }; oc.forEach((m, d) => { const v = Object.fromEntries(m); if (JSON.stringify(o[d]) !== JSON.stringify(v)) { o[d] = v; ch = true; } }); if (!ch) return; const ks = Object.keys(o).sort(); while (ks.length > 120) delete o[ks.shift()!]; recByDay.value = o; try { localStorage.setItem(REC_KEY, JSON.stringify(o)); } catch { /* 그만 */ } });
/** 최저가로 내면 낙찰확률 = 나 말고 아무도 안 들어올 확률. 응찰확률 띠의 실제 팔린 비율(10건 이상)로 바로잡고, 모자라면 1 − 응찰확률 */
/** 응찰확률 바로잡기(2026-12-11 사용자 '2번') — 그날 전 자료로 맞힌 응찰확률 띠마다 실제 팔린 비율(10건 이상), 모자라면 모델 값 그대로(n = 0 '보정 전') */
/** 매각기일이 지났거나 그날 낮 12시가 넘었으면 '입찰 전'이 아니라 '결과 없음'(결과를 아직 못 받음) */
const afterSale = computed(() => dayDate.value < todayIso() || (dayDate.value === todayIso() && new Date().getHours() >= 12));
const pSoldOf = (key: string): { p: number; n: number } | null => {
  const s = sellOf(key); if (!s) return null;
  const b = monthPass.value.bins[calBin(s.pSold)];
  return b && b[1] >= 10 ? { p: b[0] / b[1], n: b[1] } : { p: s.pSold, n: 0 };
};
const minWinOf = (key: string): { p: number; n: number } | null => { const q = pSoldOf(key); return q ? { p: 1 - q.p, n: q.n } : null; };
const goRows = computed(() => {
  const by = new Map<string, { n: number; depts: string[] }>();
  calRowsSel.value.filter((r) => r.d === dayDate.value).forEach((r) => { const g = by.get(r.court) ?? { n: 0, depts: [] }; g.n += r.n; g.depts.push(`${r.dept.replace(/^경매/, '')}(${r.n.toLocaleString('ko-KR')})`); by.set(r.court, g); });
  if (!by.size) dayDepts.value.forEach((d) => { const g = by.get(d.court) ?? { n: 0, depts: [] }; g.n += d.n; g.depts.push(`${d.dept.replace(/^경매/, '')}(${d.n.toLocaleString('ko-KR')})`); by.set(d.court, g); });   // 달력 숫자가 아직 없으면 받아 둔 기일 목록으로
  return [...by.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 2).map(([court, g]) => {
    const mine = dayDepts.value.filter((d) => d.court === court);
    const kinds: Record<string, number> = {}; mine.forEach((d) => Object.entries(d.kinds).forEach(([k, n]) => { kinds[k] = (kinds[k] ?? 0) + n; }));
    /* 종류 — 한 줄에 하나씩 '다세대 133', 이름은 왼쪽 · 숫자는 오른쪽 열 맞춤(2026-12-04 사용자) */
    const kindArr = mine.length ? KIND5.filter((k) => kinds[k]).sort((a, b) => kinds[b] - kinds[a]).map((k) => [k, kinds[k]] as [string, number]) : [];
    /* 지난 날이면 실제 결과 — 응찰자 수 · 낙찰가 · 낙찰률(감정가 대비), 유찰이면 유찰(2026-12-04 사용자) */
    const actOf = (it: Item) => (!it.result ? null : it.result.sold > 0 ? { bids: it.result.bids, sold: it.result.sold, rate: it.target && it.target.appr ? it.result.sold / it.target.appr : null } : 'fail' as const);
    const recs = mine.length ? recItems.value.filter((it) => deptOf(it.key).startsWith(`${court}|`)).map((it) =>   /* 그 법원 사건만 — 예측을 그날 전체로 내면서 두 법원 줄에 같은 추천이 겹쳐 나왔다(2026-12-11) */ ({ key: it.key, hit: hitOf(it), appr: it.target?.appr ?? 0, addr: it.addr, lot: tblAddr(it.addr).split(/\s+/).slice(0, 2).join(' '), kind: kindOf(it), stat: statOf(it), place: placeOf(it.addr), round: it.target!.round + 1, pSold: sellOf(it.key)!.pSold, bids: sellOf(it.key)!.expBids, bid50: bidQ(it, 0.5), act: actOf(it) })) : [];
    return { court, n: g.n, depts: g.depts.join(' · '), deptList: g.depts, kinds: kindArr, listed: mine.length > 0, recs, calc: !extSettled.value, wide: false, noChart: !useHits.value };
  });
});
/** 표의 응찰확률 · 예상응찰 */
const sellOf = (key: string) => { const s = sellMap.value.get(key); if (s) return s; const p = preds.value.get(key); return p && p.p0 != null ? { pSold: 1 - p.p0, expBids: p.expBids ?? 0 } : daySellMap.value.get(key) ?? null; };   /* 마지막 — 그날 다른 동 사건(daySellMap) */
/** 누적이 매각 전날까지 안 닿았으면 — 빨간 '~11.14' */
const stale = (at: string) => useHits.value && !!at && at < plusDays(dayDate.value, -1);

/* ===== 집 PC 계산기(scripts/bid_snap.py)가 부르는 것 — 날을 골라 원자료로 직접 계산하고, 다 되면 한 장으로 저장(2026-12-12) ===== */
const buildSnap = (): Snap => {
  const its = items.value; const all = allDayItems.value; const addrs = new Set(all.map((it) => it.addr));
  const lots: Snap['lots'] = {}; all.forEach((it) => { const k = lotOf(it.addr); if (k && k in elevs.value) lots[k] = [elevs.value[k] ?? null, bldYears.value[k] ?? null, nameOfAddr(it.addr) || bldNames.value[k] || '']; });
  const meta: Snap['meta'] = {}; its.forEach((it) => { meta[it.key] = [credOf.value.get(it.key) ?? '', winOf.value.get(it.key) ?? '', firstSaleOf.value.get(it.key) ?? '', dayRounds.value.find((x) => x.key === it.key)?.kind || dayMap.value.get(it.key)?.kind || '']; });
  const jibun: Record<string, string> = {}; jibunMemo.forEach((j, a) => { if (addrs.has(j)) jibun[a] = j; });
  const mp = monthPass.value;
  return {
    v: SNAP_VER, day: dayDate.value, at: new Date().toISOString(), items: JSON.parse(JSON.stringify(its)) as Item[],
    preds: [...preds.value.entries()].map(([k, p]) => [k, { b: distToTable(p.before), a: p.after ? distToTable(p.after) : null, pb: p.piBefore, pa: p.piAfter, p0: p.p0, simN: p.simN, loose: p.loose, vmN: p.vmN, expBids: p.expBids }]),
    sell: [...sellMap.value.entries()].map(([k, v]) => [k, { pSold: v.pSold, pi: v.pi, expBids: v.expBids }]),
    month: { m: calMonth.value, out: [...mp.out.entries()], bins: mp.bins, outC: [...mp.outC.entries()].map(([d, m]) => [d, [...m.entries()]]) },
    cap: [...capRatio.value.entries()], meta, lots, jibun,
  };
};
onMounted(() => {
  const w = window as unknown as Record<string, unknown>;
  w.__bptProduce = async (day: string) => { await initDayP; fullWanted.value = true; dongFilter.value = ''; fDept.value = ''; fStat.value = ''; fKind.value = ''; showAll.value = true; calMonth.value = day.slice(0, 7); dayDate.value = day; };
  w.__bptState = () => ({ day: dayDate.value, hitDay: hitDay.value, hits: hitDocs.value.length, recs: recs.value.length, ext: extDone.value || extFail.value, extBusy: extBusy.value, elevBusy, items: items.value.length, all: allDayItems.value.length, preds: preds.value.size, sell: sellMap.value.size, lotsLeft: allDayItems.value.filter((it) => { const k = lotOf(it.addr); return !!k && !(k in elevs.value); }).length, cal: calDocs.value.length, month: monthPass.value.out.size, snapOn: snapOn.value, snapState: snapState.value, needFull: needFull.value, recsInfo: recsInfo.value, recsErr });
  w.__bptFillLots = () => fillElevs();
  w.__bptDays = async (from: string, to: string) => [...new Set((await loadDayListsRange(from, to)).filter((d) => d.by === 'agent').map((d) => d.date))].filter(Boolean).sort();
  w.__bptSave = async () => { const x = buildSnap(); const txt = JSON.stringify(x); await saveBidSnap(snapPath(x.day), JSON.parse(txt) as Record<string, unknown>); return { size: txt.length, items: x.items.length, preds: x.preds.length }; };
});
</script>

<template>
  <div class="bpt">
    <nav class="rgx-menu bpt-colbox bpt-lmenu" aria-label="낙찰가예측 메뉴">
      <div class="rgx-mt">낙찰가예측</div>
      <button type="button" :class="{ on: pview === 'cal' }" @click="pview = 'cal'"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="16" rx="2" /><path d="M3 9.5h18M8 3v3M16 3v3" /></svg><span>기일별물건</span></button>
      <button type="button" :class="{ on: pview === 'case' }" @click="pview = 'case'"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" /></svg><span>사건별 예측</span></button>
    </nav>
    <section v-show="pview === 'cal'" class="bpt-card">
      <header class="bpt-head">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#213366" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="16" rx="2" /><path d="M3 9.5h18M8 3v3M16 3v3" /></svg>
        <h2>기일별물건</h2><InfoTip :rows="CAL_TIP" align="start" />
        <span v-if="dayDate && goRows.length" class="bpt-head-go">{{ Number(dayDate.slice(5, 7)) }}월 {{ Number(dayDate.slice(8)) }}일 낙찰확률 높은 법원 <b>{{ goRows[0].court.replace('-', ' ') }}</b> {{ goRows[0].n.toLocaleString('ko-KR') }}건</span>
        <span class="bpt-cal-reg"><button type="button" class="bpt-cal-regbtn" :aria-expanded="regOpen" @click="regOpen = !regOpen">법원 {{ regLabel }} ▾</button>
          <div v-if="regOpen" class="bpt-cal-regmenu">
            <label><input type="checkbox" :checked="regAllOn" @change="regToggleAll" /> 전체</label>
            <label v-for="r in allRegions" :key="r" :class="{ off: !regHas.has(r) }"><input v-model="calRegions" type="checkbox" :value="r" :disabled="!regHas.has(r)" /> {{ r }}</label>
          </div></span>
        <select v-model="calKindDraft" class="bpt-cal-kind" aria-label="유형"><option value="">유형 전체</option><option v-for="k in KIND_GRP" :key="k" :value="k">{{ k }}</option></select><button type="button" class="bpt-cal-go" @click="calSearch">검색</button>
        <span class="bpt-cal-nav"><button type="button" aria-label="이전 달" @click="calStep(-1)">‹</button><b>{{ Number(calMonth.slice(0, 4)) }}년 {{ Number(calMonth.slice(5)) }}월</b><button type="button" aria-label="다음 달" @click="calStep(1)">›</button></span>
      </header>
      <div class="bpt-in">
        <div v-if="f1" class="bpt-box bpt-colbox fb">
          <!-- 웹 새 틀(왼쪽 판) — 조회조건 · 달력 머리의 법원/매각기일 · 사건별 예측 필터를 한 상자로(2026-12-07 사용자 시안 '다같이 통합') -->
          <section class="bpt-fb" aria-label="필터">
            <div class="bpt-fb-reg">
              <select v-model="selSido" aria-label="시도"><option value="" disabled>시도 선택</option><option v-for="x in sidoOpts" :key="x" :value="x">{{ x }}</option></select>
              <select v-model="selSgg" aria-label="시군구" :disabled="!selSido"><option value="">시군구 전체</option><option v-for="x in sggOpts" :key="x" :value="x">{{ x }}</option></select>
              <select v-model="dongFilter" aria-label="읍면동" :disabled="!selSgg"><option value="">모든동</option><option v-for="x in dongOptsSel" :key="x" :value="x">{{ x }}</option></select>
            </div>
            <div class="bpt-fb-chips">
              <button v-for="c in fbChips" :key="c.k" type="button" :class="{ sel: fbOpen && fbSel === c.k }" @click="fbPick(c.k)"><span>{{ c.t }}<i v-if="c.mod" aria-label="필터 걸림"></i></span></button>
              <button type="button" :class="['ic', { on: fbOpen }]" :aria-label="fbOpen ? '필터 닫기' : '필터 열기'" @click="fbOpen = !fbOpen"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18" /><circle cx="8" cy="6" r="2.4" fill="#fff" /><circle cx="16" cy="12" r="2.4" fill="#fff" /><circle cx="10" cy="18" r="2.4" fill="#fff" /></svg></button>
            </div>
            <div v-if="fbOpen" class="bpt-fb-body">
              <template v-if="fbSel === 'court'">
                <div class="bpt-fb-pills n5"><button type="button" :class="{ on: regAllOn }" @click="regToggleAll">전체</button><button v-for="r in allRegions" :key="r" type="button" :class="{ on: calRegions.includes(r) }" @click="fbRegion(r)">{{ r }}</button></div>
                <p class="bpt-fb-hint">달력에 {{ regLabel }} 법원 기일 표시</p>
              </template>
              <template v-else-if="fbSel === 'dept'"><!-- 고른 지역 물건이 있는 계만 · 숫자도 그 지역 물건 수(그날 모든 법원 계가 10개 넘게 나오던 것, 2026-12-10 사용자) -->
                <div class="bpt-fb-pills n4"><button type="button" :class="{ on: !fDept }" @click="fDept = ''">전체<b>{{ daySum.listN.toLocaleString('ko-KR') }}</b></button><button v-for="d in daySum.depts.filter((x) => x.mine || x.k === fDept)" :key="d.k" type="button" :class="{ on: fDept === d.k }" @click="fDept = d.k">{{ d.label }}<b>{{ d.mine.toLocaleString('ko-KR') }}</b></button></div>
                <p class="bpt-fb-hint">{{ fDept ? `${(daySum.depts.find((d) => d.k === fDept) || { label: fDept }).label} 물건만 표시` : '계 상관없이 표시' }}</p>
              </template>
              <template v-else-if="fbSel === 'stat'">
                <div class="bpt-fb-pills n4"><button type="button" :class="{ on: !fStat }" @click="fStat = ''">전체<b>{{ daySum.statAll }}</b></button><button v-for="s in daySum.stats" :key="s.k" type="button" :class="{ on: fStat === s.k }" :disabled="!s.mine" @click="pickF('stat', s.k)">{{ s.k }}<b>{{ s.mine }}</b></button></div>
                <p class="bpt-fb-hint">{{ fStat ? `${fStat} 물건만 표시` : '현황 상관없이 표시' }}</p>
              </template>
              <template v-else>
                <div class="bpt-fb-pills n4"><button type="button" :class="{ on: !fKind }" @click="fKind = ''">전체<b>{{ daySum.kindAll }}</b></button><button v-for="k in daySum.kinds" :key="k.k" type="button" :class="{ on: fKind === k.k }" :disabled="!k.mine" @click="pickF('kind', k.k)">{{ k.k }}<b>{{ k.mine }}</b></button></div>
                <p class="bpt-fb-hint">{{ fKind ? `${fKind} 물건만 표시` : '유형 상관없이 표시' }}</p>
              </template>
            </div>
            <div class="bpt-fb-foot">
              <span class="bpt-fb-seg2" role="group" aria-label="물건 범위"><button type="button" :class="{ on: !fMine }" @click="fMine = false">전체물건</button><button type="button" :class="{ on: fMine }" :disabled="!nMine" @click="fMine = true">선정물건</button></span>
              <span class="sp"></span><button type="button" class="fbtn" @click="fbReset">초기화</button>
            </div>
          </section>
          <p class="bpt-fb-sum"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4-2v-4z" /></svg><span>{{ fbSum }}</span></p>
        </div>
        <div class="bpt-cal">
          <div class="bpt-cal-grid" role="grid" :aria-label="`${calMonth} 기일별물건`">
            <span v-for="w in ['월', '화', '수', '목', '금']" :key="w" class="hd">{{ w }}</span>
            <template v-for="(wk, wi) in calWeeks" :key="wi">
              <span v-for="(c, ci) in wk" :key="`${wi}-${ci}`" class="cell-wrap">
                <button v-if="c" type="button" :class="['cell', { on: c.d === dayDate, today: c.today, has: c.lines.length || c.dongN || c.top, busy: c.busy }]" @click="dayDate = c.d; fDept = ''; toGo()">
                  <span class="dn"><b class="dd">{{ c.day }}</b><small v-if="c.all" :class="['all', { busy: c.busy }]">합계 {{ c.all.toLocaleString('ko-KR') }}</small></span>
<span v-if="c.noList" class="ln nolist">목록 전</span><template v-if="c.lines.length"><template v-for="x in c.lines" :key="x.k || x.label"><span :class="['ln', 'pk', { on: c.d === dayDate && !!x.k && fDept === x.k }]" @click.stop="pickDept(c.d, x.k)">{{ x.label }} ({{ x.n.toLocaleString('ko-KR') }})<i v-if="calDong && x.dong != null">({{ x.dong }})</i><b v-if="x.rank" :class="['rk', 'lrk', { one: x.rank === 1 }]">{{ x.rank }}순위</b><b v-if="x.lrec" class="recchip lrc" :data-tip="REC_TIP">경쟁↓ {{ x.lrec }}</b><b v-if="x.chit != null" class="recchip hitchip lrc">적중 {{ x.chit }}%</b></span>   <!-- 계 줄 오른쪽에 순위 → 경쟁↓ → 적중(2026-12-11 사용자), 좁으면 다음 줄로 이어짐 --></template></template>
                  <span v-if="!c.lines.length && c.dongN" class="ln dg">{{ calDong || '동' }} {{ c.dongN }}</span>
                </button>
              </span>
            </template>
          </div>
        </div>
      </div>
    </section>

    <section v-if="pview === 'cal' && !dayDate" class="bpt-card bpt-empty bpt-goempty">달력에서 날짜나 법원 · 계를 누르세요</section>
    <!-- 어디로 갈까 표는 뺐다(2026-12-11 사용자 — 사건별 예측 › 법원 고르기 + 오늘어디로와 같은 표). 달력 날 · 계 줄을 누르면 사건별 예측으로 간다 -->

    <section v-if="pview === 'case' && !items.length" class="bpt-card bpt-empty">기일별물건 달력에서 날짜나 법원 · 계를 누르세요</section>
    <section v-if="pview === 'case' && items.length" :class="['bpt-card', 'bpt-day', { fold: dayFold }]">
      <div v-if="daySum2" class="bpt-hitsum"><span class="k">{{ Number(dayDate.slice(5, 7)) }}.{{ dayDate.slice(8) }} 성적</span><span>낙찰 <b>{{ daySum2.n }}</b>건</span><span v-if="daySum2.rate != null">낙찰가 적중 <b>{{ daySum2.hit }}</b>건({{ Math.round(daySum2.rate * 100) }}%)</span><span v-if="daySum2.med != null" data-tip="팔린 사건마다 실제 낙찰가가 낙찰확률 50% 금액과 몇 % 차이 났는지, 그 가운데값">낙찰확률 50% 금액과 차이 <b>{{ (daySum2.med * 100).toFixed(1) }}%</b></span><span v-if="daySum2.fN">유찰 적중 {{ daySum2.fN }}건 중 <b>{{ daySum2.fOk }}</b>건({{ Math.round(daySum2.fOk / daySum2.fN * 100) }}%)</span><span v-if="daySum2.recN" :data-tip="REC_TIP">경쟁↓ 적중 {{ daySum2.recN }}건 중 <b>{{ daySum2.recLow }}</b>건({{ Math.round(daySum2.recLow / daySum2.recN * 100) }}%)</span></div>
      <div class="bpt-dayhead">
      <h3 class="bpt-h3"><svg class="bpt-ttl-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#213366" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" /></svg>사건별 예측 <small :data-tip="useHits ? (roundModel ? `그날 이전 ${roundModel.n.toLocaleString('ko-KR')}회차(매각 ${roundModel.nSold.toLocaleString('ko-KR')})로 배움${leadDays ? ` · 조회수 매각 ${leadDays + 1}일 전 기준` : ''}` : '배울 회차 모자람') : undefined">조회수로 응찰확률 · 매각사례로 낙찰가</small></h3>
      <button type="button" class="bpt-go-x" :aria-expanded="!dayFold" :aria-label="dayFold ? '펼치기' : '접기'" @click="dayFold = !dayFold"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="dayFold ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'" /></svg></button></div>
      <table v-if="!f1" class="bpt-dayinfo">
        <tbody>
          <tr><th>매각기일</th><td class="chips date-row"><select v-model="dayDate" class="bpt-datesel" aria-label="매각기일 고르기"><option v-for="o in dayOpts" :key="o.d" :value="o.d">{{ o.label }}</option></select>
            <!-- '전체' 단추는 뺐다 — 모든법원 · 모든동과 같은 수(2026-12-11 사용자) -->
            <select :value="fDept" :class="['bpt-dongsel', 'court', { on: !!fDept }]" aria-label="법원 고르기" @change="pickCourt(($event.target as HTMLSelectElement).value)">
              <option value="">모든법원 {{ daySum.total.toLocaleString('ko-KR') }}</option>
              <option v-for="d in courtOpts" :key="d.k" :value="d.k">{{ d.rk ? `${d.rk}순위 · ` : '' }}{{ d.label }} {{ d.all.toLocaleString('ko-KR') }}</option>
            </select>
            <select v-model="fDong" :class="['bpt-dongsel', { on: !!fDong }]" aria-label="동 고르기">
              <option value="">모든동 {{ allDayItems.filter((it) => !fDept || deptOf(it.key) === fDept).length.toLocaleString('ko-KR') }}</option>
              <option v-for="[d, n] in dongOpts" :key="d" :value="d">{{ d }} {{ n.toLocaleString('ko-KR') }}{{ d === daySum.dong ? ' · 예측' : '' }}</option>
            </select>
            <button type="button" :class="['bpt-fchip', 'big', { on: fMine }]" :disabled="!nMine" @click="fMine = !fMine; fGo = false">선정물건<b>{{ nMine }}</b></button><button type="button" :class="['bpt-fchip', 'big', { on: fGo }]" :disabled="!recItems.length" @click="fGo = !fGo; fMine = false">오늘어디로<span class="bpt-rec fc" :data-tip="REC_TIP">경쟁↓</span><b>{{ recItems.length }}</b></button>
            </td></tr>
          <tr><th>현황</th><td class="chips">
            <button type="button" :class="['bpt-fchip', { on: !fStat }]" @click="fStat = ''">전체<b>{{ daySum.statAll }}</b><small v-if="daySum.total">/{{ daySum.scopeN.toLocaleString('ko-KR') }}</small></button>
            <button v-for="s in daySum.stats" :key="s.k" type="button" :class="['bpt-fchip', { on: fStat === s.k }]" :disabled="!s.mine" @click="pickF('stat', s.k)">{{ s.k }}<b>{{ s.mine }}</b><small v-if="daySum.total">/{{ s.all.toLocaleString('ko-KR') }}</small></button></td></tr>
          <tr><th>유형</th><td class="chips">
            <button type="button" :class="['bpt-fchip', { on: !fKind }]" @click="fKind = ''">전체<b>{{ daySum.kindAll }}</b><small v-if="daySum.total">/{{ daySum.scopeN.toLocaleString('ko-KR') }}</small></button>
            <button v-for="k in daySum.kinds" :key="k.k" type="button" :class="['bpt-fchip', { on: fKind === k.k }]" :disabled="!k.mine" @click="pickF('kind', k.k)">{{ k.k }}<b>{{ k.mine }}</b><small v-if="daySum.total">/{{ k.all.toLocaleString('ko-KR') }}</small></button></td></tr>
          <!-- 채권자별 물건수 줄은 뺐다(2026-11-17 사용자 — 허그는 경쟁 대상이 아니라 거를 까닭이 없다). fCred 는 코드만 남김 -->
        </tbody>
      </table>
      <p class="bpt-sub">예측 · {{ daySum.dong }}만(다른 동은 목록만, 구현 예정) · / 뒤 숫자 · 그날 법원 전체(고른 계)</p>
      <!-- 사건 상세 — 필터 아래 · 표 위(2026-11-17 사용자: 줄을 누르면 내비게이터처럼 위에서 바로 보이게). 응찰 인원 확률 막대 · 입찰가별 낙찰확률 그래프는 뺌(위 칸 · 아래 표와 겹침) -->
      <div v-if="sel && selP && sel.target" :class="['bpt-detail', { fold: detFold }]">
        <h3 class="bpt-h3"><span class="bpt-dtt">낙찰확률별 입찰가</span>{{ caseLabel(sel.key) }} <small>{{ fullAddr(sel.addr) }}</small> <button type="button" class="bpt-go-x bpt-dfold" :aria-expanded="!detFold" :aria-label="detFold ? '펼치기' : '접기'" @click="detFold = !detFold"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="detFold ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'" /></svg></button></h3>
      <div class="bpt-flow">
          <!-- 왼쪽 두 칸을 한 상자로 — 위 누적 조회수 · 아래 예상 응찰 인원, 가운데 가로 가름선(2026-11-19 사용자 시안 A) -->
          <div class="bpt-tile bpt-stack">
            <div class="h"><span>전일까지 누적 조회수</span><b>{{ sel.views.toLocaleString('ko-KR') }}회</b><small>{{ useHits ? `${sel.viewAt.slice(5).replace('-', '.')}까지 · 그날 이전 ${selP.vmN.toLocaleString('ko-KR')}회차로 배움` : selP.vmN ? `조회수 규칙 ${selP.vmN}건으로 배움` : '조회수 규칙 없음(6건 이상 필요)' }}</small></div>
            <div class="h"><span>예상 응찰 인원</span><b>{{ selP.expBids != null ? `약 ${Math.round(selP.expBids)}명` : BAND_NAMES[selP.piBefore.indexOf(Math.max(...selP.piBefore))] + ' 가장 흔함' }}</b><small>{{ selP.p0 != null ? `${useHits ? '매각된다고 칠 때 · ' : ''}유찰 확률 ${pct(selP.p0)}` : `비슷한 물건 ${selP.simN}건${selP.loose ? '(조건 넓힘)' : ''}` }}</small></div>
          </div>
          <div class="bpt-tile key wide"><span>입찰가별 낙찰확률(입찰자가 있을 때)</span>
            <!-- 온도계꼴(2026-11-18 사용자 시안 A): 네 칸(50 · 60 · 70 추천 · 80)의 가운데가 밑 슬라이더 눈금 바로 위, 슬라이더는 1%씩 · 말풍선은 막대 아래 눈금 줄. 표기는 탱크옥션처럼 '금액 (감정가 대비 %)' -->
            <div class="bpt-qs">
              <div v-for="q in Q_CELLS" :key="q" :class="['bpt-q', { on: Math.round(q * 100) === qPct }]" :style="{ left: `${(q - 0.5) / 0.5 * 100}%` }" role="button" tabindex="0" @click="qPct = Math.round(q * 100)" @keydown.enter="qPct = Math.round(q * 100)">
                <span v-if="q === 0.7" class="p">추천</span><b class="w">{{ qOf(sel, q) == null ? '—' : manN(qOf(sel, q)!) }} <small>({{ apprPct(qOf(sel, q), sel.target.appr) }})</small></b>
              </div>
            </div>
            <div class="bpt-qsl">
              <div class="bar"><span class="k"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1" fill="currentColor" /></svg><span class="kt"><span>낙찰</span><span>확률</span></span></span><input v-model.number="qPct" type="range" min="50" max="100" step="1" aria-label="낙찰확률" :style="{ '--f': (qPct - 50) / Q_SPAN }" /><template v-if="selBE && selBE.q != null"><i class="loss" :style="{ left: `${(selBE.q * 100 - 50) / Q_SPAN * 100}%` }" /><i class="be" :style="{ left: `${(selBE.q * 100 - 50) / Q_SPAN * 100}%` }" /></template><span class="bub" :style="{ left: `${(qPct - 50) / Q_SPAN * 100}%` }">{{ qPct }}%</span></div>
              <div class="tk"><span v-for="t in [50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100]" :key="t" :class="{ b: t % 10 === 0 }" :style="{ left: `${(t - 50) / Q_SPAN * 100}%` }"><i />{{ t }}%</span></div>
            </div>
            <!-- 세 칸 카드(2026-11-19 사용자 시안 A) — 숫자 같은 크기, 퍼센트는 숫자 왼쪽, 입찰가 칸만 파랑. 바뀌는 값은 31개 값을 겹쳐 가장 넓은 폭(흔들림 없게) -->
            <div class="bpt-qout3">
              <div class="c"><span class="l">감정가 <span class="pc">100%</span></span><span class="v">{{ won(sel.target.appr) }}</span><span class="d">법원 감정<template v-if="firstSaleOf.get(sel.key)"> · 신건 {{ ymdDot(firstSaleOf.get(sel.key)!) }}</template></span></div>
              <div class="c"><span class="l">최저가<span class="rd">{{ sel.target.round + 1 }}차</span><span class="pc">{{ apprPct(sel.target.min, sel.target.appr) }}</span></span><span class="v">{{ won(sel.target.min) }}</span><span class="d">감정가보다 {{ won(sel.target.appr - sel.target.min) }} 낮음</span></div>
              <!-- 입찰가 칸 — 왼쪽 입찰가(감정가 대비 %) · 세로 가름선 · 오른쪽 낙찰확률(빨강). 두 퍼센트가 헷갈리지 않게(2026-11-19 사용자 시안 2) -->
              <div :class="['c bid split', { over: selBE && qOf(sel, qPct / 100) > selBE.be }]"><div class="bl"><span class="l">입찰가 <span class="pc fx"><i v-for="v in Q_VALS" :key="v" aria-hidden="true">{{ apprPct(qOf(sel, v), sel.target.appr) }}</i><em>{{ apprPct(qOf(sel, qPct / 100), sel.target.appr) }}</em></span></span><span class="v"><span class="fx"><i v-for="v in Q_VALS" :key="v" aria-hidden="true">{{ won(qOf(sel, v)) }}</i><em>{{ won(qOf(sel, qPct / 100)) }}</em></span></span><span class="d">최저가 <span class="fx lt"><i v-for="v in Q_VALS" :key="v" aria-hidden="true">{{ signWon(qOf(sel, v) - sel.target.min) }}</i><em>{{ signWon(qOf(sel, qPct / 100) - sel.target.min) }}</em></span></span></div><div class="qr"><span>낙찰확률</span><b>{{ qPct }}%</b></div></div>
            </div>
            <small v-if="selBE" class="bpt-hugnote"><span class="bpt-rt">손익</span>손익분기 {{ won(selBE.be) }}({{ apprPct(selBE.be, sel.target.appr) }}{{ selBE.q != null ? ` · 낙찰확률 ${Math.round(selBE.q * 100)}%` : '' }}) · 수익분석 매도가 {{ won(selBE.sale) }} − 필요경비 {{ won(selBE.sale - selBE.be) }} · <span :class="qOf(sel, qPct / 100) > selBE.be ? 'bpt-loss' : 'bpt-gain'">{{ qOf(sel, qPct / 100) > selBE.be ? `지금 입찰가는 손익분기보다 ${won(qOf(sel, qPct / 100) - selBE.be)} 높음 · 손해` : `손익분기까지 ${won(selBE.be - qOf(sel, qPct / 100))} 여유` }}</span></small>
            <!-- 권리 줄(대항력 · 확약서)은 뺐다 — 인수 보증금이 없으면 계산에 영향이 없어서(2026-11-19 사용자). takeoverOf 는 qOf 에 그대로 -->
            <!-- 허그 줄(최근 30일 허그 낙찰) · 실제 낙찰 줄(추천가로 이김/짐)은 뺐다 — 표에 다 있고 아는 것(2026-11-19 사용자) -->
          </div>
        </div>
      </div>
      <!-- 고른 사건이 없을 때 — 내비게이터는 그대로 두고 값만 비운다, 제목 자리에 파란 안내(2026-11-19 사용자) -->
      <div v-else-if="items.length" :class="['bpt-detail', 'blank', { fold: detFold }]">
        <h3 class="bpt-h3"><span class="bpt-dtt">낙찰확률별 입찰가</span><span class="bpt-pickhint">표에서 사건을 선택하세요</span><button type="button" class="bpt-go-x bpt-dfold" :aria-expanded="!detFold" :aria-label="detFold ? '펼치기' : '접기'" @click="detFold = !detFold"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="detFold ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'" /></svg></button></h3>
        <div class="bpt-flow">
          <div class="bpt-tile bpt-stack">
            <div class="h"><span>전일까지 누적 조회수</span><b>&nbsp;</b><small>&nbsp;</small></div>
            <div class="h"><span>예상 응찰 인원</span><b>&nbsp;</b><small>&nbsp;</small></div>
          </div>
          <div class="bpt-tile key wide"><span>입찰가별 낙찰확률(입찰자가 있을 때)</span>
            <div class="bpt-qs">
              <div v-for="q in Q_CELLS" :key="q" :class="['bpt-q', { on: Math.round(q * 100) === qPct }]" :style="{ left: `${(q - 0.5) / 0.5 * 100}%` }" role="button" tabindex="0" @click="qPct = Math.round(q * 100)" @keydown.enter="qPct = Math.round(q * 100)">
                <span v-if="q === 0.7" class="p">추천</span><b class="w">&nbsp;</b>
              </div>
            </div>
            <div class="bpt-qsl">
              <div class="bar"><span class="k"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1" fill="currentColor" /></svg><span class="kt"><span>낙찰</span><span>확률</span></span></span><input v-model.number="qPct" type="range" min="50" max="100" step="1" aria-label="낙찰확률" :style="{ '--f': (qPct - 50) / Q_SPAN }" /><span class="bub" :style="{ left: `${(qPct - 50) / Q_SPAN * 100}%` }">{{ qPct }}%</span></div>
              <div class="tk"><span v-for="t in [50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100]" :key="t" :class="{ b: t % 10 === 0 }" :style="{ left: `${(t - 50) / Q_SPAN * 100}%` }"><i />{{ t }}%</span></div>
            </div>
            <div class="bpt-qout3">
              <div class="c"><span class="l">감정가 <span class="pc">100%</span></span><span class="v">&nbsp;</span><span class="d">법원 감정</span></div>
              <div class="c"><span class="l">최저가</span><span class="v">&nbsp;</span><span class="d">&nbsp;</span></div>
              <div class="c bid split"><div class="bl"><span class="l">입찰가</span><span class="v">&nbsp;</span><span class="d">&nbsp;</span></div><div class="qr"><span>낙찰확률</span><b>{{ qPct }}%</b></div></div>
            </div>
          </div>
        </div>
      </div>
      <div class="table-wrap bpt-tbl-wrap">
        <table class="bpt-tbl fixed">
          <!-- 칸 너비 고정 — 동 · 기일을 바꿔도 표가 흔들리지 않게. 칸마다 가장 넓은 내용(검암동 · 11-13 · 17 · 20 에서 잼) + 같은 여백 15px(정렬 머리는 화살표 자리 14px 더), 주소는 남는 폭(2026-11-17 사용자: 간격 균일) -->
          <colgroup><col class="bpt-col-case" /><col style="width: 150px" /><col style="width: 52px" /><col style="width: 64px" /><col style="width: 46px" /><col style="width: 64px" /><col style="width: 92px" /><col style="width: 98px" /><col style="width: 76px" /><col style="width: 52px" /><col style="width: 52px" /><col style="width: 82px" /><col style="width: 56px" /><col style="width: 100px" /><col style="width: 110px" /><col style="width: 80px" /></colgroup>   <!-- 정렬 머리 칸 = 머리 글 + 좌우 화살표 자리 11씩(글꼴이 넓은 맥에서도 겹치지 않게, 2026-12-12) -->   <!-- 칸 폭 = 그 칸에서 가장 넓은 내용 + 8(좌우 여백 같게, 2026-12-11 사용자 '간격 맞춰 재배치') -->   <!-- 70 · 80% 칸 뺀 뒤 주소 폭을 줄여 다른 칸에 고르게(2026-11-17 사용자) -->
          <thead><tr><th class="sort" @click="sortBy('key')"><span class="thw">사건번호<i :class="['ar', { on: sortKey === 'key' }]">{{ sortKey === 'key' ? (sortDir > 0 ? '▲' : '▼') : '↕' }}</i></span></th><th class="hd-addr">주소</th><th class="sort" @click="sortBy('year')"><span class="thw">연식<i :class="['ar', { on: sortKey === 'year' }]">{{ sortKey === 'year' ? (sortDir > 0 ? '▲' : '▼') : '↕' }}</i></span></th><th class="sort" @click="sortBy('area')"><span class="thw">전용<i :class="['ar', { on: sortKey === 'area' }]">{{ sortKey === 'area' ? (sortDir > 0 ? '▲' : '▼') : '↕' }}</i></span></th><th>엘베</th><th class="r sort" @click="sortBy('views')"><span class="thw">조회수<br>조회일<i :class="['ar', { on: sortKey === 'views' }]">{{ sortKey === 'views' ? (sortDir > 0 ? '▲' : '▼') : '↕' }}</i></span></th><th class="r sort" @click="sortBy('appr')"><span class="thw">감정가<i :class="['ar', { on: sortKey === 'appr' }]">{{ sortKey === 'appr' ? (sortDir > 0 ? '▲' : '▼') : '↕' }}</i></span></th><th class="r sort" @click="sortBy('min')"><span class="thw">최저가<i :class="['ar', { on: sortKey === 'min' }]">{{ sortKey === 'min' ? (sortDir > 0 ? '▲' : '▼') : '↕' }}</i></span></th><th class="r sort" data-tip="최저가로 냈을 때 낙찰확률 — 나 말고 아무도 안 들어올 확률(실제 결과로 바로잡음)" @click="sortBy('minwin')"><span class="thw">최저가<br>낙찰확률<i :class="['ar', { on: sortKey === 'minwin' }]">{{ sortKey === 'minwin' ? (sortDir > 0 ? '▲' : '▼') : '↕' }}</i></span></th><th class="sort" @click="sortBy('pSold')"><span class="thw">응찰<br>확률<i :class="['ar', { on: sortKey === 'pSold' }]">{{ sortKey === 'pSold' ? (sortDir > 0 ? '▲' : '▼') : '↕' }}</i></span></th><th class="r sort" @click="sortBy('bids')"><span class="thw">예상<br>응찰<i :class="['ar', { on: sortKey === 'bids' }]">{{ sortKey === 'bids' ? (sortDir > 0 ? '▲' : '▼') : '↕' }}</i></span></th><th class="r sort" :data-tip="Q_TIP" @click="sortBy('pred')"><span class="thw">낙찰확률<br>50%<i :class="['ar', { on: sortKey === 'pred' }]">{{ sortKey === 'pred' ? (sortDir > 0 ? '▲' : '▼') : '↕' }}</i></span></th><th class="r sort" @click="sortBy('actBids')"><span class="thw">실제<br>응찰<i :class="['ar', { on: sortKey === 'actBids' }]">{{ sortKey === 'actBids' ? (sortDir > 0 ? '▲' : '▼') : '↕' }}</i></span></th><th class="r sort" @click="sortBy('sold')"><span class="thw">실제<br>낙찰가<i :class="['ar', { on: sortKey === 'sold' }]">{{ sortKey === 'sold' ? (sortDir > 0 ? '▲' : '▼') : '↕' }}</i></span></th><th>적중</th><th>낙찰자</th></tr></thead>
          <tbody>
            <tr v-if="!tablePicked" class="bpt-needpick"><td colspan="20">달력에서 법원 · 계를 누르세요</td></tr>
            <tr v-for="it in shownItems" :key="it.key" :class="{ on: pick === it.key, off: !preds.has(it.key) && !sellOf(it.key), rec: isRec(it.key) }" @click="pick = pick === it.key ? '' : it.key">
              <td><button type="button" class="bpt-link one cn" @click.stop="pick = it.key"><span>{{ caseLabel(it.key).replace(/(타경).*$/, '$1') }}</span><span>{{ caseLabel(it.key).replace(/^.*?타경/, '') }}</span></button><span v-if="isRec(it.key)" class="bpt-rec under" :data-tip="REC_TIP">경쟁↓</span></td>   <!-- 두 줄 — 타경 밑에 번호(칸을 좁혀 감정가 칸 자리, 2026-11-17 사용자) -->
              <td class="l addr" :data-tip="it.addr ? fullAddr(it.addr) : undefined" data-tip-trunc><div class="adrw"><span class="adrc"><span class="bpt-kd">{{ kindShort(kindOf(it)) }}</span><button v-if="it.addr" type="button" :class="['bpt-acp', { done: copiedKey === it.key }]" :data-tip="copiedKey === it.key ? '복사됨' : '지번주소 복사'" :aria-label="`${caseLabel(it.key)} 주소 복사`" @click.stop="copyAddr(it)"><svg v-if="copiedKey !== it.key" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 4.5h8.5A2.5 2.5 0 0 1 19 7v11" /><rect x="5" y="7.5" width="11" height="13" rx="2" /></svg><svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>주소</button></span><span v-if="it.addr" class="a2"><span class="ln">{{ addrLines(it.addr)[0] }}</span><span v-if="addrLines(it.addr)[1]" class="ln">{{ addrLines(it.addr)[1] }}</span></span><template v-else>—</template></div></td>
              <td>{{ yearShow(it) ? `${yearShow(it)}` : '—' }}<small v-if="yearShow(it)" class="bpt-at">{{ buildingAgeOf(yearShow(it)!) }}년차</small></td>
              <td><template v-if="it.target?.area">{{ /아파트/.test(kindOf(it)) ? '—' : `${it.target.area.toFixed(2)}㎡` }}<small class="bpt-at">{{ /아파트/.test(kindOf(it)) ? `(${it.target.area.toFixed(2)})` : `${(it.target.area / 3.305785).toFixed(2)}평` }}</small></template><template v-else>—</template></td>
              <td><template v-if="elevOf(it.addr) === undefined"></template><span v-else-if="elevOf(it.addr) === null" class="ev u" title="건축물대장을 찾지 못했습니다">-</span><span v-else-if="elevOf(it.addr)! > 0" class="ev o two">{{ elevOf(it.addr) }}대<br>있음</span><span v-else class="ev x">없음</span></td>
              <td v-if="!it.viewAt" class="r">—</td>
              <td v-else class="r">{{ it.views.toLocaleString('ko-KR') }}<small :class="['bpt-at', { after: stale(it.viewAt) }]">{{ it.viewAt === dayDate ? '당일' : `${stale(it.viewAt) ? '~' : ''}${it.viewAt.slice(5).replace('-', '.')}` }}</small></td>
              <td class="r"><span v-if="it.target?.appr" class="bpt-nb">{{ won(it.target.appr) }}<small v-if="firstSaleOf.get(it.key)" class="bpt-at bpt-nb">신건 {{ ymdDot(firstSaleOf.get(it.key)!) }}</small></span><template v-else>—</template></td>
                            <td class="r minb"><span v-if="it.target" class="bpt-nb">{{ won(it.target.min) }}<small v-if="it.target.appr" class="bpt-at bpt-nb">({{ it.target.round + 1 }}차) {{ apprPct(it.target.min, it.target.appr) }}</small></span><template v-else>자료 없음</template></td>
              <td class="r minw" :data-tip="minWinOf(it.key) ? (minWinOf(it.key)!.n ? `응찰확률이 비슷했던 지난 ${minWinOf(it.key)!.n.toLocaleString('ko-KR')}건의 실제 유찰 비율` : '바로잡을 지난 결과가 모자라 1 − 응찰확률') : undefined">{{ minWinOf(it.key) ? pct(minWinOf(it.key)!.p) : '—' }}<small v-if="minWinOf(it.key) && !minWinOf(it.key)!.n" class="bpt-at">보정 전</small></td>
              <td class="psd" :data-tip="pSoldOf(it.key) ? (pSoldOf(it.key)!.n ? `지난 ${pSoldOf(it.key)!.n.toLocaleString('ko-KR')}건 실제 팔린 비율로 바로잡음 · 50% 아래면 유찰예상` : '바로잡을 지난 결과가 모자라 모델 값 그대로 · 50% 아래면 유찰예상') : undefined"><template v-if="pSoldOf(it.key)">{{ pct(pSoldOf(it.key)!.p) }}<small :class="['bpt-at', 'pex', { sold: pSoldOf(it.key)!.p >= 0.5 }]">{{ pSoldOf(it.key)!.p >= 0.5 ? '매각예상' : '유찰예상' }}</small></template><template v-else>—</template></td>
              <td class="r">{{ sellOf(it.key) ? `${sellOf(it.key)!.expBids.toFixed(1)}명` : '—' }}</td>
              <td v-if="preds.get(it.key)" class="r strong"><span class="bpt-nb">{{ won((preds.get(it.key)!.after ?? preds.get(it.key)!.before).median) }}<small v-if="it.target?.appr" class="bpt-at bpt-nb">{{ apprPct((preds.get(it.key)!.after ?? preds.get(it.key)!.before).median, it.target.appr) }}</small></span></td>
              <td v-else>—</td>
              <td class="r">{{ it.result ? (it.result.sold > 0 ? (it.result.bids ? `${it.result.bids}명` : '모름') : '유찰') : ['변경', '취하', '기각', '미진행'].includes(statOf(it)) ? statOf(it) : afterSale ? '결과 없음' : '입찰 전' }}</td>   <!-- 결과 없음 — 변경 · 취하 · 기각 · 미진행은 그 상태로(2026-12-11 사용자) -->
              <td class="r act-sold"><template v-if="it.result && it.result.sold > 0"><span class="bpt-nb">{{ won(it.result.sold) }}<small class="bpt-at bpt-nb">{{ it.target?.appr ? apprPct(it.result.sold, it.target.appr) : '' }}</small></span><span v-if="hugWon(it.key) && it.result.bids >= 2 && it.result.second > 0" class="bpt-nb real hug2"><span class="bpt-hug sm two">2등</span>{{ won(it.result.second) }}<small class="bpt-at bpt-nb">{{ it.target?.appr ? apprPct(it.result.second, it.target.appr) : '' }}</small></span></template><template v-else>—</template></td>
              <td v-if="hitOf(it)" class="r hitc"><span :class="['hgr', { neg: hitOf(it)!.pct != null && hitOf(it)!.pct! < 0 }]"><span :class="['bpt-hit', hitOf(it)!.cls]">{{ hitOf(it)!.label }}</span><b class="hm">{{ hitOf(it)!.pct != null ? signWon(hitOf(it)!.amt!) : '' }}</b><small class="hq">{{ hitOf(it)!.pct != null ? sgn(hitOf(it)!.pct!) : '' }}</small></span></td>
              <td v-else>—</td>
              <td class="winr" :data-tip="winOf.get(it.key) || undefined" data-tip-trunc><template v-if="winOf.get(it.key)"><span class="bpt-hug sm two w1">1등</span><span v-if="/주택도시보증|주○/.test(String(winOf.get(it.key)))" class="bpt-hug sm" data-tip="낙찰자 허그(주택도시보증공사)">허그</span><span v-else-if="isLhName(String(winOf.get(it.key)))" class="bpt-hug sm" data-tip="낙찰자 LH(한국토지주택공사) — 허그처럼 공공 매입, 실질 낙찰가는 2등">LH</span><template v-else>{{ winShort(String(winOf.get(it.key))) }}</template></template><template v-else>—</template></td>   <!-- 낙찰자(2026-12-11 사용자) -->
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="useHits" class="bpt-sub">경쟁↓ 응찰확률 30% · 예상응찰 1명 아래 · 유찰예상 응찰확률 50% 아래 · 적중 실제 낙찰가가 낙찰확률 30~70% 금액 사이 · 허그 · LH 낙찰은 2등가로 · 줄 누르면 자세히</p>   <!-- 설명 줄 — 꼭 필요한 것만(2026-12-11 사용자 '너무 복잡') -->
      <p v-else class="bpt-sub">낙찰확률 50% · 조회수 규칙 반영(없으면 비슷한 물건 인원 비율) · 줄 누르면 자세히</p>
    </section>

    <section v-if="pview === 'case' && dayDate" class="bpt-card">
      <h3 class="bpt-h3">DB에 들어 있는 목록 <small>{{ dayDate }} · {{ dongFilter.trim() || '전체' }} {{ dbList.length.toLocaleString('ko-KR') }}건 / 이 날 전체 {{ dbRows.length.toLocaleString('ko-KR') }}건</small> <button type="button" class="bpt-fold" :aria-expanded="dbOpen" @click="dbOpen = !dbOpen">{{ dbOpen ? '접기' : '펼치기' }}</button></h3>
      <template v-if="dbOpen">
      <div v-if="dbList.length" class="table-wrap bpt-tbl-wrap bpt-scroll">
        <table class="bpt-tbl">
          <thead><tr><th>사건번호</th><th class="l">주소</th><th class="r">조회수</th><th>유형</th><th>진행상태</th><th>넣은 곳</th></tr></thead>
          <tbody>
            <tr v-for="d in dbList" :key="d.key" class="ro">
              <td>{{ caseLabel(d.key) }}</td>
              <td class="l addr" :data-tip="d.addr ? fullAddr(d.addr) : undefined" data-tip-trunc><div class="adrw">{{ d.addr ? fullAddr(d.addr) : '—' }}</div></td>
              <td class="r">{{ d.v ? d.v.n.toLocaleString('ko-KR') : '—' }}<small v-if="d.v" :class="['bpt-at', { after: d.v.after }]">{{ d.v.at === dayDate ? '당일' : d.v.at.slice(5).replace('-', '.') }}{{ d.v.after ? ' 매각 뒤' : '' }}</small></td>
              <td>{{ d.kind ? kindGrp(d.kind) : '—' }}</td>
              <td>{{ d.status || '—' }}</td>
              <td>{{ d.from }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="bpt-sub">이 날 목록 없음 · MyAgent 탭에서 기일목록받기 또는 CSV 파일 넣기</p>
      <p class="bpt-sub">조회수 · 가장 늦게 모은 값(아래 모은 날) · 매각 뒤 값은 예측에 안 씀 · CSV엔 조회수 없음</p>
      </template>
    </section>

    <!-- 채점은 맨 아래 — 평소 볼 건 아니고 모델이 계속 맞는지 볼 때만(2026-11-17 사용자) -->
    <section v-show="pview === 'case'" class="bpt-card bpt-tight">
      <div class="bpt-grade-head">
        <h3 class="bpt-h3">채점 <small>기간 안 모든 회차 · 그날 이전 자료로만</small></h3>
        <div class="bpt-range"><input v-model="gradeFrom" type="date" aria-label="채점 시작일" /><span>~</span><input v-model="gradeTo" type="date" aria-label="채점 끝일" /></div>
        <button type="button" class="bpt-btn line" :disabled="extBusy || (!snapOn && (!hitRounds.length || !recs.length))" @click="snapOn ? (fullWanted = true) : loadExt()">{{ extBusy ? '받는중' : '엘베자료' }}</button>
        <button type="button" class="bpt-btn" :disabled="grading || (!snapOn && !hitRounds.length)" @click="runGrade">{{ grading ? '채점하는중' : '채점하기' }}</button>
      </div>
      <p v-if="extMsg" class="bpt-sub">엘베 · 세대수 · {{ extMsg }}{{ extReady ? ' · 채점하기를 누르면 + 엘베 칸이 같이 나옵니다' : '' }}</p>
      <p v-if="gradeMsg" class="bpt-sub">{{ gradeMsg }}</p>
      <p v-else-if="snapOn" class="bpt-sub">미리 계산한 결과로 보는 중 · 채점하기를 누르면 사건 차트를 받아 직접 계산</p>
      <p v-else-if="!hitRounds.length" class="bpt-sub">사건 차트 없음 · MyAgent 탭에서 조회수받기 먼저</p>
      <template v-if="grade">
        <div class="bpt-grade">
          <div class="bpt-tile"><span>맞힌 회차</span><b>{{ grade.total.n.toLocaleString('ko-KR') }}회차</b><small>매각 {{ grade.total.sold.toLocaleString('ko-KR') }} · 유찰 {{ (grade.total.n - grade.total.sold).toLocaleString('ko-KR') }}{{ grade.skipped ? ` · 배울 자료 모자라 뺌 ${grade.skipped}` : '' }}</small></div>
          <div class="bpt-tile key"><span>매각 · 유찰 맞힘</span><b>{{ rate(grade.total.sell[1], grade.total.n) }}</b><small>조회수 없이 {{ rate(grade.total.sell[0], grade.total.n) }}<template v-if="grade.total.ext"> · + 엘베 <b>{{ rate(grade.total.sell[2], grade.total.n) }}</b></template></small></div>
          <div class="bpt-tile key"><span>인원 구간 맞힘(매각된 것)</span><b>{{ rate(grade.total.band[1], grade.total.nb) }}</b><small>조회수 없이 {{ rate(grade.total.band[0], grade.total.nb) }}<template v-if="grade.total.ext"> · + 엘베 <b>{{ rate(grade.total.band[2], grade.total.nb) }}</b></template></small></div>
          <div class="bpt-tile key"><span>낙찰가 평균 차이</span><b>{{ errPct(grade.total.err[1], grade.total.np) }}</b><small>조회수 없이 {{ errPct(grade.total.err[0], grade.total.np) }}<template v-if="grade.total.ext"> · + 엘베 <b>{{ errPct(grade.total.err[2], grade.total.np) }}</b></template> · {{ grade.total.np }}건</small></div>
          <div class="bpt-tile key"><span>예상범위 안</span><b>{{ rate(grade.total.inR[1], grade.total.np) }}</b><small>조회수 없이 {{ rate(grade.total.inR[0], grade.total.np) }}<template v-if="grade.total.ext"> · + 엘베 <b>{{ rate(grade.total.inR[2], grade.total.np) }}</b></template> · 50%가 정상</small></div>
        </div>
        <div class="table-wrap bpt-tbl-wrap bpt-scroll">
          <table class="bpt-tbl bpt-gradetbl">
            <thead><tr><th>매각기일</th><th class="r">회차</th><th class="r">매각</th><th class="r">매각 · 유찰 맞힘</th><th class="r">인원 구간 맞힘</th><th class="r">낙찰가 평균 차이</th><th class="r">예상범위 안</th></tr></thead>
            <tbody>
              <tr v-for="g in grade.days" :key="g.date" :class="{ on: g.date === dayDate }" @click="goDay(g.date)">
                <td><button type="button" class="bpt-link" @click.stop="goDay(g.date)">{{ g.date }}</button></td>
                <td class="r">{{ g.n }}</td>
                <td class="r">{{ g.sold }}</td>
                <td class="r">{{ rate(g.sell[1], g.n) }}<small class="bpt-at">없이 {{ rate(g.sell[0], g.n) }}</small></td>
                <td class="r">{{ rate(g.band[1], g.nb) }}<small class="bpt-at">없이 {{ rate(g.band[0], g.nb) }}</small></td>
                <td class="r">{{ errPct(g.err[1], g.np) }}<small class="bpt-at">없이 {{ errPct(g.err[0], g.np) }}</small></td>
                <td class="r">{{ g.np ? `${g.inR[1]} / ${g.np}` : '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="bpt-sub">{{ grade.from }} ~ {{ grade.to }} · 기일 {{ grade.days.length }}개 · 줄 누르면 그날 사건별 예측 · 실제응찰을 알아도 낙찰가 차이 약 7%(1등 금액은 사람마다 다름)</p>
      </template>
    </section>

    <!-- 예측에 쓰는 자료 — 운영진용 정리(2026-12-04 사용자). 접어 두고 필요할 때 펼친다 -->
    <section v-show="pview === 'case'" :class="['bpt-card', 'bpt-src', { fold: srcFold }]">
      <div class="bpt-go-h"><h3 class="bpt-h3">예측에 쓰는 자료 <small>어디서 받아 무엇에 쓰나</small></h3><button type="button" class="bpt-go-x" :aria-expanded="!srcFold" :aria-label="srcFold ? '펼치기' : '접기'" @click="srcFold = !srcFold"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="srcFold ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'" /></svg></button></div>
      <div v-if="!srcFold" class="bpt-tbl-wrap">
        <table class="bpt-tbl bpt-srctbl">
          <colgroup><col style="width: 180px" /><col style="width: 300px" /><col /><col style="width: 120px" /></colgroup>
          <thead><tr><th>자료</th><th>받는 곳</th><th>쓰는 곳</th><th>기간</th></tr></thead>
          <tbody>
            <tr><td>매각사례</td><td>MyAgent 인근매각사례 → DB(공용 매각 자료)</td><td>낙찰가 · 낙찰가율 예측, 실제 낙찰가 · 응찰 칸</td><td>조회기간</td></tr>
            <tr><td>사건 조회수 차트</td><td>MyAgent 매일 아침 7시 · 다음 기일 법원 단위 + 평일 저녁 6시 그날 기일 결과 → DB</td><td>응찰확률 · 예상 응찰자 · 매각 · 유찰 확률, 회차 결과</td><td>조회기간</td></tr>
            <tr><td>기일목록</td><td>MyAgent 매일 아침 7시 · 다음 기일(법원 · 계) → DB</td><td>그날 사건 목록 · 감정가 · 최저가 · 상태 · 차수</td><td>고른 날</td></tr>
            <tr><td>달력 숫자</td><td>MyAgent(탱크 달력) → DB</td><td>날마다 법원 물건 수 · 경쟁↓ 수 · 어디로 갈까</td><td>고른 달</td></tr>
            <tr><td>채권자 · 낙찰자 · 2등</td><td>사건 조회수 차트 문서</td><td>허그 표시, 허그 낙찰이면 2등을 실질 낙찰가로</td><td>-</td></tr>
            <tr><td>건축물대장</td><td>공공데이터 건축HUB → DB(동 묶음)</td><td>엘베 · 세대수 덧붙임 계산(낙찰가 · 응찰 인원), 연식 · 건물명</td><td>-</td></tr>
            <tr><td>수익분석</td><td>선정물건 수익분석(확정안, 없으면 A안)</td><td>손익분기 입찰가 선(매도가 − 필요경비)</td><td>-</td></tr>
            <tr><td>권리분석</td><td>선정물건 권리분석(대항력 임차인)</td><td>인수 보증금만큼 입찰가를 낮춤</td><td>-</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

<style scoped>
/* 웹 새 틀 왼쪽 필터 상자 — 손품조사 필터 상자 규격(칩 줄 48 · 칩 15/600 · 알약 32 · 안내 12 · 아래 단 53) */
.bpt-fb { border: 1px solid #e3e8f0; border-radius: 12px; background: #fff; overflow: hidden; }
.bpt-fb-reg { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; padding: 10px 9px; }
.bpt-fb-reg select { height: 34px; min-width: 0; width: 100%; padding: 0 4px 0 8px; border: 1px solid #dfe4ec; border-radius: 8px; background: #fff; font: inherit; font-size: 13px; color: #111827; }
.bpt-fb-chips { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)) 53px; height: 48px; border-top: 1px solid #e3e8f0; border-bottom: 1px solid #e3e8f0; box-sizing: content-box; }
.bpt-fb-chips > button { position: relative; padding: 0; border: 0; border-radius: 0; background: none; font: inherit; font-size: 15px; font-weight: 600; color: #111827; cursor: pointer; }
.bpt-fb-chips > button > span { position: relative; }
.bpt-fb-chips > button i { position: absolute; top: -3px; right: -9px; width: 7px; height: 7px; border-radius: 50%; background: #2b6df3; }
.bpt-fb-chips > button.sel { color: #2b6df3; }
.bpt-fb-chips > button.sel::after { content: ""; position: absolute; left: 10px; right: 10px; bottom: -1px; height: 3px; background: #2b6df3; }
.bpt-fb-chips > button.ic { display: grid; place-items: center; color: #4b5563; border-left: 1px solid #e3e8f0; }
.bpt-fb-chips > button.ic.on { background: #eef4ff; color: #2b6df3; }
.bpt-fb-body { min-height: 102px; padding: 10px 12px; display: grid; align-content: start; gap: 8px; box-sizing: border-box; }
.bpt-fb-pills { display: grid; gap: 6px; }
.bpt-fb-pills.n3 { grid-template-columns: repeat(3, minmax(0, 1fr)); } .bpt-fb-pills.n4 { grid-template-columns: repeat(4, minmax(0, 1fr)); } .bpt-fb-pills.n5 { grid-template-columns: repeat(5, minmax(0, 1fr)); }
.bpt-fb-pills > button { height: 32px; min-width: 0; padding: 0 4px; border: 1px solid #dfe4ec; border-radius: 16px; background: #fff; font: inherit; font-size: 13px; color: #374151; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bpt-fb-pills > button.on { border-color: #2b6df3; background: #eef4ff; color: #2b6df3; font-weight: 700; }
.bpt-fb-pills > button:disabled { color: #c0c6d0; cursor: default; }
.bpt-fb-pills > button b { margin-left: 3px; font-weight: 700; font-variant-numeric: tabular-nums; }
.bpt-fb-hint { margin: 0; font-size: 12px; line-height: 17.4px; color: #6b7280; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bpt-fb-foot { display: flex; align-items: center; gap: 5px; height: 53px; box-sizing: border-box; padding: 8px 10px; background: #f6f8fb; border-top: 1px solid #e3e8f0; }
.bpt-fb-foot .sp { flex: 1 1 auto; }
.bpt-fb-seg2 { display: inline-grid; grid-auto-flow: column; height: 36px; padding: 3px; border-radius: 8px; background: #e7ebf1; box-sizing: border-box; }
.bpt-fb-seg2 > button { padding: 0 10px; border: 0; border-radius: 6px; background: none; font: inherit; font-size: 13px; font-weight: 700; color: #6b7280; cursor: pointer; white-space: nowrap; }
.bpt-fb-seg2 > button.on { background: #18213a; color: #fff; }
.bpt-fb-seg2 > button:disabled { color: #b3bbc9; cursor: default; }
.bpt-fb-foot .fbtn { flex: 0 0 68px; height: 36px; padding: 0; border: 1px solid #d5dbe6; border-radius: 6px; background: #fff; font: inherit; font-size: 13px; font-weight: 700; color: #4b5563; cursor: pointer; }
.bpt-fb-sum { display: flex; align-items: flex-start; gap: 6px; margin: 10px 2px 0; font-size: 13px; line-height: 1.5; color: #6b7280; }
.bpt-fb-sum svg { flex: none; margin-top: 3px; }

.bpt { display: flex; flex-direction: column; gap: 12px; }
.bpt-card { background: #fff; border: 1px solid #e3e7ee; border-radius: 14px; padding: 16px 20px; display: flex; flex-direction: column; gap: 12px; }
.bpt-head { display: flex; align-items: center; gap: 8px; }
.bpt-head h2 { margin: 0; font-size: 16px; font-weight: 800; color: #213366; }
.bpt-note { margin-left: auto; font-size: 12px; color: #4b5563; }
.bpt-in { display: flex; gap: 12px; flex-wrap: wrap; }
.bpt-box { border: 1px solid #e3e7ee; border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; min-width: 260px; }
.bpt-box.grow { flex: 1 1 420px; }
.bpt-pair { display: flex; flex-wrap: wrap; gap: 8px 14px; }   /* 법원 · 동선택 한 줄 */
/* 수집 상자 — 법원 · 동선택 칸이 기간 줄 오른쪽 끝까지 고르게(2026-11-17 사용자): 이름표 · 칸 · 이름표 · 칸 격자, 두 칸 같은 폭 */
.bpt-colbox .bpt-pair { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 8px; }   /* 동선택 한 칸(법원 · 기간은 MyAgent으로, 2026-12-04) */
.bpt-colbox .bpt-pair .bpt-date { display: contents; }
.bpt-regsel { --lab: 52px; display: grid; gap: 8px; }   /* 시도 · 시군구 · 읍면동 — 이름 칸 폭 하나, 고르기 칸은 같은 x 에서 끝까지 */
.bpt-regsel label { display: grid; grid-template-columns: var(--lab) minmax(0, 1fr); align-items: center; gap: 8px; font-size: 13px; color: #374151; }
.bpt-regsel select { height: 34px; border: 1px solid #d5dbe5; border-radius: 8px; padding: 0 8px; font: inherit; font-size: 14px; color: #111827; background: #fff; min-width: 0; }
.bpt-regsel select:focus { border-color: #2b6df3; outline: none; }
.bpt-regsel select:disabled { color: #9ca3af; background: #f6f8fb; }
.bpt-regrow { display: grid; grid-template-columns: var(--lab) minmax(0, 1fr); align-items: center; gap: 8px; font-size: 13px; color: #374151; }
.bpt-winseg { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border: 1px solid #d5dbe5; border-radius: 8px; overflow: hidden; height: 34px; }
.bpt-winseg button { border: 0; border-left: 1px solid #e5e7eb; background: #fff; font: inherit; font-size: 13px; color: #4b5563; cursor: pointer; }
.bpt-winseg button:first-child { border-left: 0; }
.bpt-winseg button.on { background: #eef4ff; color: #2b6df3; font-weight: 700; }
.bpt-wininfo { font-size: 12px; color: #6b7280; }
.bpt-colbox .bpt-pair .court { width: 100%; min-width: 0; }
/* 수집 상자 — 폭은 법원 · 동선택 줄이 정한다. 기간 · 단추 · 진행줄 · 안내 · 파일 칸은 그 오른쪽 끝(검암동 칸 끝)까지만 늘고 글은 그 안에서 줄내림 */
.bpt-colbox { flex: none; width: 394px; }   /* 폭 고정 — 법원 · 동선택 칸이 늘어나는 격자라 max-content 로는 폭을 못 정한다 */
.bpt-colbox > :not(.bpt-pair):not(.bpt-colh) { contain: inline-size; }
.bpt-colbox .bpt-range { flex: 1 1 auto; min-width: 0; }
.bpt-colbox .bpt-range input { flex: 1 1 0; min-width: 0; }
.bpt-colbox .bpt-btns > .bpt-btn { flex: 1 1 0; padding: 0 6px; white-space: nowrap; }
.bpt-colbox .bpt-drop { flex: 1 1 auto; align-content: center; }   /* 파일 칸 아래 끝 = 오른쪽 기일별물건 달력표 아래 끝 */
.bpt-part { width: 100%; margin: 6px 0 2px; border: 0; border-top: 1px solid #e3e7ee; }   /* 기일목록 · 조회수 수집 아래 — 기일목록 파일 칸 가름줄 */
.bpt-kv { display: flex; gap: 8px; }
/* 자료가 없으면 — MyAgent 탭으로 가는 한 줄(2026-12-04) */
.bpt-card.bpt-go { display: flex; flex-direction: column; align-items: stretch; gap: 8px; margin: 0; font-size: 12px; color: #4b5563; }   /* 어디로 갈까 — 세로로 쌓고 표는 상자 끝까지(옛 MyAgent 안내 줄 규칙이 섞여 가운데로 몰렸다, 2026-12-04) */
.bpt-golink { height: 26px; padding: 0 10px; border: 1px solid #9fb8f5; border-radius: 6px; background: #eef3ff; color: #2b6df3; font: inherit; font-size: 12px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.bpt-golink:hover { border-color: #2b6df3; }
.bpt-kv > .k { flex: none; width: 3.2em; color: #9ca3af; }   /* 조회수 · 기간 이름표 */
.bpt-cal { flex: 1 1 370px; min-width: 370px; display: flex; flex-direction: column; gap: 8px; }   /* 바깥 테두리 상자는 뺐다 — 카드가 테두리(2026-12-11 사용자) */   /* 기일 달력 — 기일 목록 · 조회수 수집 오른쪽 */
.bpt-cal-reg { margin-left: auto; position: relative; }
.bpt-head h2 { align-self: baseline; }
.bpt-head-go { margin-left: 6px; font-size: 13px; color: #4b5563; align-self: baseline; position: relative; top: 1px; } .bpt-head-go b { color: #1f5fe0; font-weight: 700; }   /* 그날 물건이 가장 많은 법원 — 어디로 갈까 1순위와 같은 값(2026-12-11 사용자) */
.bpt-cal-kind { height: 26px; padding: 0 6px; border: 1px solid #d5dbe5; border-radius: 6px; background: #fff; color: #213366; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
.bpt-head .bpt-cal-nav { margin-left: 6px; }
.bpt-empty { padding: 40px 20px; text-align: center; color: #6b7280; font-size: 14px; }
.bpt-lmenu { gap: 4px; }
.bpt-cal-go { height: 26px; padding: 0 12px; border: 0; border-radius: 6px; background: #2b6df3; color: #fff; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
.bpt-cal-grid .cell .ln.nolist { color: #9ca3af; }
.bpt-cal-regbtn { height: 26px; padding: 0 10px; border: 1px solid #d5dbe5; border-radius: 6px; background: #fff; color: #213366; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
.bpt-cal-regmenu { position: absolute; right: 0; top: 30px; z-index: 20; min-width: 150px; padding: 6px 4px; background: #fff; border: 1px solid #d5dbe5; border-radius: 8px; box-shadow: 0 6px 18px rgba(0, 0, 0, 0.12); display: flex; flex-direction: column; }
.bpt-cal-regmenu label { display: flex; align-items: center; gap: 6px; padding: 5px 8px; font-size: 13px; color: #374151; cursor: pointer; border-radius: 6px; }
.bpt-cal-regmenu label:hover { background: #f4f6fa; }
.bpt-cal-regmenu label.off { color: #b8bfcc; cursor: default; } .bpt-cal-regmenu label.off:hover { background: none; }
.bpt-cal-regmenu label:first-child { font-weight: 700; border-bottom: 1px solid #eef1f6; border-radius: 6px 6px 0 0; margin-bottom: 2px; }
.bpt-cal-nav { margin-left: 0; display: inline-flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 700; color: #111827; }
.bpt-cal-day { font-size: 13px; font-weight: 400; color: #374151; margin-left: 4px; }   /* 고른 매각기일 — 기일별물건 제목 오른쪽(날짜 칸 걷음, 달력에서 고른다) */
.bpt-cal-day b { color: #2b6df3; font-weight: 700; }
.bpt-cal-day small { margin-left: 8px; font-size: 13px; color: #6b7280; }   /* 그날 기일목록 — '인천-본원 5계 · 8계 370건' */
.bpt-cal-nav button { width: 24px; height: 24px; border: 1px solid #d5dbe5; border-radius: 6px; background: #fff; color: #374151; font: inherit; font-size: 14px; line-height: 1; cursor: pointer; padding: 0; }
.bpt-cal-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); border: 1px solid #e3e7ee; border-radius: 8px; overflow: hidden; }
.bpt-cal-grid .hd { background: #f4f6fa; font-size: 12px; font-weight: 700; color: #374151; text-align: center; padding: 6px 0; border-bottom: 1px solid #e3e7ee; }
.bpt-cal-grid .cell-wrap { border-right: 1px solid #eef1f6; border-bottom: 1px solid #eef1f6; min-height: 68px; display: flex; }   /* 안내 줄을 걷고 칸을 넉넉히 */
.bpt-cal-grid .cell-wrap:nth-child(5n) { border-right: 0; }
.bpt-cal-grid .cell { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; padding: 7px 9px; border: 0; border-radius: 0; background: #fff; font: inherit; font-size: 12px; color: #374151; text-align: left; cursor: pointer; }
.bpt-cal-grid .cell:hover { background: #f5f8ff; }
.bpt-cal-grid .cell .dn { font-weight: 700; color: #111827; display: flex; gap: 4px; align-items: baseline; white-space: nowrap; }
.bpt-cal-grid .cell .dn small { font-size: 12px; font-weight: 400; color: #c4392f; }
.bpt-cal-grid .cell .ln { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; letter-spacing: -0.4px; }   /* '본원 13계(1)' 이 칸 안에 들게 */
.bpt-cal-grid .cell .ln i { font-style: normal; color: #1f5fe0; margin-left: 1px; }
.bpt-cal-grid .cell .ln.dg { color: #1f5fe0; }
.bpt-cal-grid .cell .dn .dd { font-weight: 700; min-width: 20px; text-align: center; border-radius: 10px; }
.bpt-cal-grid .cell.today .dn .dd { background: #2b6df3; color: #fff; padding: 0 6px; }   /* 오늘 — 파란 동그라미(탱크 달력처럼) */
.bpt-tbl .bpt-needpick td { padding: 28px 0; text-align: center; color: #6b7280; font-size: 13px; }
.bpt-cal-grid .cell.on { background: #eaf1ff; box-shadow: inset 0 0 0 2px #2b6df3; }
.bpt-cal-grid .cell:not(.has) { color: #9ca3af; }
.bpt-box h3, .bpt-h3 { margin: 0; font-size: 15px; font-weight: 800; color: #111827; }
.bpt-h3 small { margin-left: 6px; font-size: 12px; font-weight: 400; color: #4b5563; }
.bpt-sub { margin: 0; font-size: 12px; color: #4b5563; }
.bpt-warn { margin: 0; font-size: 12px; color: #c4392f; }
/* 기일 목록 파일 칸 — 권리분석 서류 올리기(.rt-drop)와 같은 꼴(2026-11-15 사용자) */
.bpt-drop { display: grid; justify-items: center; gap: 6px; padding: 22px 12px; border: 1.5px dashed var(--line-2, #d5dbe5); border-radius: 10px; text-align: center; cursor: pointer; transition: border-color .15s, background .15s; }
.bpt-drop .ic { font-size: 32px; line-height: 1; filter: grayscale(1); opacity: .55; transition: filter .15s, opacity .15s; }
.bpt-drop:hover .ic, .bpt-drop.over .ic { filter: none; opacity: 1; }
.bpt-drop b { font-size: 14px; font-weight: 700; color: var(--text, #111827); }
.bpt-drop span:not(.ic) { font-size: 12px; line-height: 1.6; color: var(--muted, #6b7280); }
.bpt-drop:hover, .bpt-drop.over { border-color: var(--blue, #2b6df3); background: var(--blue-soft, #eef3ff); }
.bpt-date { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #374151; }
.bpt-date input { height: 32px; border: 1px solid #d5dbe5; border-radius: 8px; padding: 0 8px; font: inherit; }
.bpt textarea { width: 100%; box-sizing: border-box; border: 1px solid #d5dbe5; border-radius: 8px; padding: 8px 10px; font: inherit; font-size: 13px; line-height: 1.6; resize: vertical; }
.bpt textarea:focus, .bpt textarea:not(:placeholder-shown) { border-color: #2b6df3; outline: none; }
.bpt-tbl-wrap { border: 1px solid #e3e7ee; border-radius: 8px; overflow: auto; background: #fff; box-shadow: none; }   /* 웹 공통 .table-wrap(표 안 말풍선용)을 같이 달았다 — 그림자는 뺀다 */
.bpt-tbl { width: 100%; border-collapse: collapse; font-size: 13px; }
.bpt-tbl th { background: #f4f6fa; font-weight: 700; color: #374151; padding: 8px 10px; white-space: nowrap; border-bottom: 1px solid #e3e7ee; }
.bpt-tbl td { padding: 7px 10px; border-bottom: 1px solid #eef1f6; text-align: center; white-space: nowrap; font-variant-numeric: tabular-nums; }
.bpt-tbl tr:last-child td { border-bottom: 0; }
.bpt-day .bpt-tbl th, .bpt-day .bpt-tbl td { padding-left: 8px; padding-right: 8px; text-align: center; }   /* 칸 여유 있게 — 넘치면 옆으로 굴린다(2026-12-11 사용자, 두 표) */
.bpt-day .bpt-tbl-wrap { overflow-x: auto; } .bpt-day .bpt-tbl.fixed { width: max(100%, 1596px); }   /* 1440 화면 안에 들게 — 칸 폭 합 1,236 px, 화면 1280 */   /* 사건별 예측은 머리 · 내용 모두 가운데(2026-11-14 사용자) */
.bpt-day .bpt-tbl td.act-sold { font-weight: 700; } .bpt-day .bpt-tbl td.act-sold small, .bpt-day .bpt-tbl td.minb small { font-weight: 400; }
.bpt-day .bpt-tbl td.minb { font-weight: 700; }   /* 최저가 · 실제 낙찰가 굵게(2026-12-11 사용자 — 12-04 '굵기 없음'을 바꿈) */   /* 실제 낙찰가 굵기 없음(2026-12-04 사용자) */
/* 추천 줄 · 칩 — 조회수로 본 경쟁 적은 사건(2026-11-16) */
.bpt-tbl td .bpt-rec, .bpt-recs .bpt-rec { display: inline-flex; align-items: center; justify-content: center; height: 20px; padding: 0 6px; border-radius: 4px; background: #e8f7ee; color: #15803d; font-size: 12px; font-weight: 700; white-space: nowrap; }
.bpt-fchip .bpt-rec.fc { display: inline-flex; align-items: center; height: 18px; padding: 0 4px; border-radius: 4px; background: #e8f7ee; color: #15803d; font-size: 11px; font-weight: 700; }   /* 오늘어디로 = 경쟁↓ 사건(2026-12-11 사용자) */
.bpt-tbl td .bpt-rec.under { display: block; width: max-content; margin: 2px auto 0; height: 18px; line-height: 18px; }   /* 사건번호 아래 한 줄 — 칸을 따로 두지 않는다(표가 옆으로 넘치지 않게) */
.bpt-day .bpt-tbl tbody tr.rec td { background: #f3fbf6; }
.bpt-day .bpt-tbl tbody tr.rec.on td { background: #fff1f3; }
/* 정렬 머리글 */
.bpt-tbl th.sort { cursor: pointer; user-select: none; }
.bpt-tbl th.sort:hover { background: #e9edf5; }
.bpt-tbl th .ar { font-style: normal; margin-left: 3px; font-size: 12px; color: #9ca3af; }
.bpt-tbl th .ar.on { color: #2b6df3; }
.bpt-day .bpt-tbl th.sort { position: relative; padding-right: 14px; }   /* 화살표를 오른쪽 끝에 띄워 두 줄 머리(조회수 / 조회일)가 가운데 그대로 맞게(2026-11-16 사용자) */
.bpt-day .bpt-tbl th.sort .ar { position: absolute; right: 1px; top: 50%; transform: translateY(-50%); margin: 0; }
.bpt-fnote { font-size: 12px; color: #6b7280; align-self: center; }
/* 달력 — 전국 합계 · 많은 날 */
.bpt-cal-grid .cell .dn small.all { color: #6b7280; }
.bpt-cal-grid .cell .dn small.all.busy { color: #c2410c; font-weight: 700; }
.bpt-cal-grid .cell .ln.pk { cursor: pointer; border-radius: 4px; padding: 0 3px; margin: 0 -3px; }
.bpt-cal-grid .cell .ln.pk:hover { background: #e6eeff; }
.bpt-cal-grid .cell .ln.pk.on { background: #dbe7ff; color: #1f4fc4; font-weight: 700; }
.bpt-cal-grid .cell .recchip { display: inline-block; margin-left: 5px; padding: 0 5px; border-radius: 4px; background: #e8f7ee; color: #15803d; font-size: 12px; font-weight: 700; line-height: 17px; vertical-align: 1px; }
/* 어디로 갈까 */
.bpt-hit { display: inline-flex; align-items: center; height: 20px; padding: 0 6px; border-radius: 4px; font-size: 12px; font-weight: 700; white-space: nowrap; margin-left: 6px; }
.bpt-hit.hit, .bpt-hit.fok { background: #e8f7ee; color: #15803d; } .bpt-hit.hit { background: #16a34a; color: #fff; }   /* 적중 — 꽉 찬 초록에 흰 글(눈에 잘 띄게, 2026-12-11 사용자) */ .bpt-hit.hi { background: #fdecec; color: #c4392f; } .bpt-hit.lo { background: #eaf1ff; color: #1f5fe0; } .bpt-hit.fmiss { background: #f1f3f6; color: #6b7280; }
.hitc .bpt-hit { margin-left: 0; }
.hitc .ha .bpt-hit { margin: 0 4px 0 0; padding: 0 5px; vertical-align: 1px; }   /* 적중 칩은 차이 금액 왼쪽, % 는 금액 아래(2026-12-11 사용자 '3줄 말고') */
.bpt-tbl td.addr .bpt-kd { display: inline-flex; align-items: center; height: 20px; padding: 0 6px; margin-right: 4px; border-radius: 10px; background: #6b7280; color: #fff; font-size: 12px; font-weight: 600; vertical-align: 1px; }   /* 유형 칩 — 관심물건 주소 칸과 같은 회색 칩(2026-12-11 사용자) */
.bpt-tbl .bpt-link.one { white-space: nowrap; }
.bpt-gotbl2 .bpt-link.two { line-height: 1.25; white-space: nowrap; text-align: center; }   /* '2025타경' · '58795' 두 줄 그대로(세 줄로 꺾이지 않게) */   /* 위 칩 · 아래 차이 금액 · 그 아래 %(2026-12-11 사용자) */   /* 칩 칸 · % 칸 폭 고정 — 칩 · 숫자가 세로 한 줄(2026-12-11 사용자 '지저분하다') */
.hitc .hg .bpt-hit { justify-self: end; padding: 0 5px; }   /* 칩은 글자 폭만큼(좌우 여백 5) — 칸 안 가운데 */ .bpt-tbl td.hitc { overflow: visible; text-overflow: clip; }
.bpt-tbl td.act-sold .bpt-hug { margin-right: 4px; vertical-align: 1px; }   /* 1등 · 허그 칩은 금액 왼쪽(2026-12-11 사용자) */ .bpt-tbl td.act-sold .hug2 { display: block; margin-top: 4px; }   /* 낙찰확률 50% 칸과 같은 꼴 — 위 금액, 아래 작은 줄에 칩 + 감정가 대비 %(2026-12-11 사용자 '슬래시 말고 밑으로') */
.bpt-tbl td.act-sold .sd { display: flex; justify-content: flex-end; align-items: baseline; gap: 6px; white-space: nowrap; } .bpt-tbl td.act-sold .sd em { font-style: normal; font-size: 12px; color: #6b7280; min-width: 40px; text-align: right; }
.bpt-tbl td.act-sold .sd.ch2 { margin-top: 2px; } .bpt-tbl td.act-sold { overflow: visible; text-overflow: clip; }   /* 1등 · 허그 칩은 금액 아래 줄(2026-12-11 사용자) */
.bpt-gotbl2 td.act2 .a2 { display: grid; grid-template-columns: 30px 82px 44px 40px; gap: 4px; align-items: center; justify-items: end; }
.bpt-gotbl2 td.act2 .a2 > .none { grid-column: 1 / span 3; justify-self: center; } .bpt-gotbl2 td.act2 .a2 > .bpt-hit { grid-column: 4; justify-self: center; padding: 0 5px; margin-left: 0; }
.bpt-gotbl2 td.act2 .a2 em, .bpt-gotbl2 td.act2 .a2 b, .bpt-gotbl2 td.act2 .a2 i { margin-left: 0; } .hitc .ha.neg, .hitc .ha.neg small { color: #1f5fe0; }   /* 위 차이 금액 · 아래 % — 낙찰확률 50% 칸과 같은 꼴(2026-12-11 사용자) */ .hitc .ha { text-align: right; font-size: 12px; color: #111827; font-variant-numeric: tabular-nums; white-space: nowrap; }   /* 차이 금액(실제 − 50% 금액) — % 왼쪽(2026-12-11 사용자) */   /* 차이 — 마이너스 파랑 · 플러스 검정(2026-12-11 사용자) */
.hitc .hp { display: inline-block; width: 52px; text-align: right; font-size: 12px; color: #111827; font-variant-numeric: tabular-nums; }
.bpt-hitsum { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; padding: 8px 12px; border-radius: 8px; background: #f6f8fb; font-size: 13px; color: #111827; } .bpt-hitsum .k { color: #6b7280; } .bpt-hitsum b { font-weight: 700; }
.bpt-cal-grid .cell .recchip.hitchip { background: #e8f7ee; color: #15803d; margin-left: 4px; }
.bpt-cal-grid .cell .ln.pk .rk.lrk { display: inline-block; margin-left: 4px; font-size: 11px; padding: 0 4px; vertical-align: 1px; white-space: nowrap; }
.bpt-cal-grid .cell .ln.pk .recchip.lrc { margin-left: 4px; font-size: 11px; padding: 0 4px; vertical-align: 1px; } .bpt-cal-grid .cell .ln.pk:has(.lrc, .lrk) { white-space: normal; overflow: visible; text-overflow: clip; } .bpt-cal-grid .cell .ln.pk .recchip.lrc { display: inline-block; white-space: nowrap; }   /* 칸이 좁으면 칩만 다음 줄로(잘리지 않게) */   /* 계 줄 옆 경쟁↓ 수(2026-12-11 사용자) */
.bpt-cal-grid .cell .ln.rkl { display: flex; gap: 4px; align-items: center; margin: -1px 0 2px; } .bpt-cal-grid .cell .ln.rkl .recchip { margin-left: 0; }
.bpt-cal-grid .cell .rk { display: inline-block; padding: 0 5px; border-radius: 4px; background: #eef2f7; color: #374151; font-size: 12px; font-weight: 700; line-height: 17px; } .bpt-cal-grid .cell .rk.one { background: #e8f0ff; color: #1f5fe0; }   /* 1 · 2순위 칩 — 그 법원 첫 계 줄 아래(2026-12-11 사용자) */
.bpt-ttl-ic { vertical-align: -2px; margin-right: 8px; }
.bpt-tbl td.winr { max-width: 72px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bpt-gotbl2 td.winr { max-width: 72px; overflow: hidden; text-overflow: ellipsis; }
.bpt-go .bpt-ttl { margin: 0; font-size: 15px; font-weight: 800; color: #111827; }
.bpt-go-h { display: flex; align-items: center; justify-content: space-between; gap: 10px; text-align: left; width: 100%; justify-self: stretch; align-self: stretch; }   /* 제목은 왼쪽, 접기는 오른쪽 끝(2026-12-04 사용자) */
.bpt-go .bpt-ttl { text-align: left; }
.bpt-go .bpt-ttl .bpt-gocnt { margin-left: 8px; font-size: 13px; font-weight: 700; color: #15803d; }
.bpt-go-x { flex: none; width: 28px; height: 28px; display: grid; place-items: center; border: 1px solid #e5e7eb; border-radius: 6px; background: #fff; color: #6b7280; cursor: pointer; padding: 0; }
.bpt-go-x:hover { border-color: #2b6df3; color: #2b6df3; }
.bpt-go.fold > :not(.bpt-go-h) { display: none; }
.bpt-day .bpt-dayhead { display: flex; align-items: center; justify-content: space-between; gap: 10px; }   /* 접기는 제목 줄 오른쪽 끝 */
.bpt-day.fold > :not(.bpt-dayhead) { display: none; }
.bpt-src .bpt-go-h .bpt-h3 { margin: 0; text-align: left; }
.bpt-srctbl th, .bpt-srctbl td { text-align: left; vertical-align: middle; }   /* 글 칸 — 머리 · 내용 모두 왼쪽 */
.bpt-srctbl td { white-space: normal; }   /* h3 기본 여백(위아래 16px)을 걷어 다른 상자 제목과 같은 간격(2026-11-17 사용자) */
.bpt-go .bpt-ttl small { font-size: 12px; font-weight: 400; color: #6b7280; margin-left: 8px; }
.bpt-recs .pb { display: grid; grid-template-columns: 36px 16px 44px; align-items: baseline; font-variant-numeric: tabular-nums; }   /* 응찰확률 · 예상응찰 — % 끝자리 · 명 끝자리 세로로 맞춤 */
.bpt-recs .pb b { text-align: right; }
.bpt-recs .pb i { text-align: center; font-style: normal; color: #9ca3af; }
.bpt-recs .pb em { text-align: right; font-style: normal; }
.bpt-gotbl th, .bpt-gotbl td { text-align: center; vertical-align: middle; }
.bpt-gowrap { overflow-x: auto; overflow-y: hidden; }   /* 세로 굴림 없음 — 표 높이만큼 상자가 늘어난다 */
.bpt-gotbl2 { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 13px; }
.bpt-gotbl2 th { height: 40px; line-height: 17px; padding: 0 4px; background: #f6f8fb; font-size: 12px; letter-spacing: -0.3px; font-weight: 700; color: #374151; text-align: center; white-space: nowrap; border-bottom: 1px solid #e3e7ee; }
.bpt-gotbl2 td { height: 42px; padding: 0 4px; text-align: center; vertical-align: middle; white-space: nowrap; border-bottom: 1px solid #eef1f6; color: #111827; }
.bpt-gotbl2 :is(th, td).l { text-align: left; } .bpt-gotbl2 :is(th, td).r { text-align: right; } .bpt-gotbl2 td.num { font-variant-numeric: tabular-nums; }
.bpt-gotbl2 tbody + tbody td.grp, .bpt-gotbl2 tbody + tbody tr:first-child td { border-top: 1px solid #d5dbe5; }
.bpt-gotbl2 td.grp { padding: 8px 4px; background: #fafbfd; border-right: 1px solid #eef1f6; }
.bpt-gotbl2 tbody.first td.grp { background: #f3fbf6; }
.bpt-gotbl2 td.cnt b { display: block; font-size: 14px; font-weight: 700; }
.bpt-gotbl2 td .dl { display: block; font-size: 12px; color: #6b7280; line-height: 18px; }   /* 계 — 한 줄에 하나씩(2026-12-11 사용자) */
.bpt-gotbl2 td.kinds .kgrid { display: inline-grid; grid-template-columns: auto auto; column-gap: 10px; font-size: 12px; line-height: 18px; text-align: left; } .bpt-gotbl2 td.kinds .kgrid b { text-align: right; font-weight: 700; font-variant-numeric: tabular-nums; }   /* 유형 이름 한 칸 · 건수 한 칸 — 건수는 일의 자리 세로 맞춤(2026-12-11 사용자) */
.bpt-gotbl2 td.court b.cn { display: block; margin: 4px 0 6px; color: #1f5fe0; font-weight: 700; font-size: 13px; }
.bpt-gotbl2 td.bld .lot { display: block; font-size: 12px; color: #6b7280; }   /* 동 · 번지 윗줄, 건물 · 동호 아랫줄(2026-12-11 사용자 '주소도') */
.bpt-gotbl2 td.cnt .gap { display: block; height: 6px; }
.bpt-gotbl2 td.pb2 { display: table-cell; } .bpt-gotbl2 td.pb2 b, .bpt-gotbl2 td.pb2 em { display: inline-block; width: 34px; text-align: right; font-weight: 400; font-style: normal; } .bpt-gotbl2 td.pb2 em { width: 42px; } .bpt-gotbl2 td.pb2 i { font-style: normal; color: #9ca3af; margin: 0 4px; }
.bpt-gotbl2 td.act2 em, .bpt-gotbl2 td.act2 b, .bpt-gotbl2 td.act2 i { font-style: normal; font-weight: 400; margin-left: 6px; } .bpt-gotbl2 td.act2 .none { color: #6b7280; }
.bpt-gotbl2 td.bld { min-width: 124px; max-width: 200px; white-space: normal; line-height: 18px; padding-top: 5px; padding-bottom: 5px; word-break: keep-all; }   /* 건물 · 동호 끝까지(두 줄까지), 전체 주소는 공통 까만 말풍선(data-tip) */ .bpt-gotbl2 td.bld .ho { color: #6b7280; }
.bpt-gotbl2 td.msg { color: #6b7280; } .bpt-gotbl2 td.none2 { color: #6b7280; } .bpt-gotbl2 td.strong { font-weight: 700; } .bpt-gotbl2 td.act-sold .bpt-nb { font-weight: 700; color: #e0475b; } .bpt-gotbl2 td.act-sold small { font-weight: 400; } .bpt-gotbl2 td .bpt-nb small { display: block; }   /* 사건별 예측 표와 같은 두 줄 꼴(2026-12-11 사용자 '통일') */ .bpt-gotbl2 td .bpt-hit { margin-left: 0; padding: 0 5px; }   /* 실제 응찰 · 실제 낙찰가 · 낙찰률 · 적중을 칸으로 나눠 말머리와 같은 줄(2026-12-11 사용자) */
.bpt-gotbl2 tr.on td:not(.grp) { background: #eef4ff; }   /* 말머리와 내용 중앙 맞춤(2026-11-16 사용자) */
.bpt-gotbl td.kinds, .bpt-gotbl td.recs { white-space: normal; }   /* 종류 · 추천 칸은 칸 안에서 줄을 바꾼다(표가 옆으로 넘치지 않게) */
.bpt-gotbl th.rechd { padding-left: 10px; padding-right: 10px; }
.bpt-recs.hd span { text-align: center; white-space: nowrap; font-weight: 700; color: #374151; }
.bpt-gotbl tbody tr.first td { background: #f3fbf6; }
/* 채점 · 어디로 갈까 — 세로 여백 줄임(2026-11-17 사용자): 상자 안 간격 8, 칸 위아래 4, 두 줄 칸 줄간 1.25, 추천 줄 사이 1 */
.bpt-card.bpt-tight { gap: 8px; }
.bpt-tight .bpt-tbl th { padding-top: 6px; padding-bottom: 6px; }
.bpt-tight .bpt-tbl td { padding-top: 4px; padding-bottom: 4px; line-height: 1.25; }
.bpt-tight .bpt-grade .bpt-tile { padding: 7px 12px; gap: 1px; }
.bpt-tight .bpt-recs { gap: 1px 8px; }
.bpt-rank { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 4px; background: #eef3ff; color: #1d4ed8; font-size: 12px; font-weight: 700; }
.bpt-rank.one { background: #e8f7ee; color: #15803d; }
.bpt-recs { display: grid; grid-template-columns: 52px 112px 64px minmax(140px, 1fr) 36px 130px 96px 184px 44px; gap: 3px 8px; align-items: center; justify-items: center; font-size: 12.5px; }   /* 말머리(hd)와 줄이 같은 칸 폭 — 세로로 맞는다 */
.bpt-recs .kd { white-space: nowrap; }   /* 유형 — 연립다세대 · 아파트 · 오피스텔(2026-12-11 사용자) */
.bpt-recs .pl { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; width: 100%; justify-self: stretch; white-space: nowrap; }   /* 건물 — 이름 왼쪽 줄 · 동호 '호' 끝 맞춤 */
.bpt-recs .pl .nm { overflow: hidden; text-overflow: ellipsis; text-align: left; }
.bpt-recs .pl .ho { text-align: right; font-variant-numeric: tabular-nums; }
.bpt-recs .nb { font-variant-numeric: tabular-nums; justify-self: end; }   /* 낙찰확률 50% — 일의 자리 끝 맞춤 */
.bpt-recs .pb, .bpt-recs .act { justify-self: end; }
.bpt-recs.hd span:nth-child(3) { justify-self: start; }   /* 머리글도 내용과 같은 쪽 — 건물 왼쪽 */
.bpt-recs.hd span:nth-child(5), .bpt-recs.hd span:nth-child(6), .bpt-recs.hd span:nth-child(7) { justify-self: end; }   /* 응찰확률 · 낙찰확률 · 실제 — 오른쪽 */
.bpt-recs > .row { grid-column: 1 / -1; display: grid; grid-template-columns: subgrid; align-items: center; justify-items: center; border-radius: 4px; }
.bpt-recs .act { display: grid; grid-template-columns: 32px 92px 46px; gap: 6px; justify-items: end; font-variant-numeric: tabular-nums; }   /* 실제 응찰 · 낙찰가 · 낙찰률 — 세 열 끝자리 맞춤 */
.bpt-recs .act em, .bpt-recs .act i { font-style: normal; color: #111827; }
.bpt-recs .act b { font-weight: 400; color: #111827; }
.bpt-recs .act .fail, .bpt-recs .act .none { grid-column: 1 / -1; justify-self: center; color: #6b7280; }
.bpt-kinds { display: inline-grid; grid-template-columns: auto auto; gap: 1px 10px; text-align: left; font-variant-numeric: tabular-nums; }   /* 종류 한 줄에 하나 — 이름 왼쪽 · 숫자 오른쪽 */
.bpt-kinds b { font-weight: 400; text-align: right; }
.bpt-kinds > span { white-space: nowrap; }   /* 유형 이름은 한 줄 — '연립다세대'로 길어지자 칸이 좁아 한 글자씩 세로로 쌓였다(2026-12-10) */
.bpt-cnt1 { display: inline-flex; align-items: baseline; gap: 6px; white-space: nowrap; }   /* 건수 · 계 한 줄(2026-12-04 사용자) */
.bpt-cnt1 small { display: inline; margin: 0; }
.bpt-recs > .row.on { background: #e8effd; box-shadow: inset 3px 0 0 #2b6df3; }   /* 고른 사건 — 사건별 예측 표의 고른 줄과 같은 왼쪽 파란 막대 */
/* 허그 칩(남색) — 실제 낙찰가 % 앞(허그가 직접 낙찰) · 어디로 갈까 채권자 칸에 작게(2026-11-17 사용자) */
.bpt-tbl td .bpt-hug { display: inline-block; padding: 1px 6px; border-radius: 4px; background: #213366; color: #fff; font-size: 12px; font-weight: 700; line-height: 16px; margin-bottom: 2px; }
.bpt-tbl td .bpt-hug.sm { padding: 0 3px; margin: 0 3px 0 0; border-radius: 3px; font-weight: 400; line-height: 14px; vertical-align: 1px; }   /* 굵기 없이 작게 — 글자는 웹 하한 12px(2026-11-17 사용자) */   /* 실제 낙찰가는 굵게 */
/* 실제 낙찰가 — 흐린 빨강(채도 낮게), 두 표 모두(2026-11-15 사용자) */
.bpt-tbl td.act-sold .bpt-nb { color: #e0475b; }   /* 숫자만 — 유찰 · 입찰 전 · '—'는 칠하지 않는다 */
.bpt-hugnote .bpt-rt { font-size: 12px; line-height: 18px; padding: 0 6px; border-radius: 4px; background: #eef1f6; color: #4b5563; }
.bpt-hugnote { display: flex; align-items: center; gap: 6px; margin-top: 8px; font-size: 12px; color: #4b5563; }
:root[data-theme="dark"] .bpt-tbl td.act-sold .bpt-nb { color: #ff7a8a; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .bpt-tbl td.act-sold .bpt-nb { color: #ff7a8a; } }
/* 실제 낙찰가 — 금액 / % 한 줄, 허그가 1등이면 아랫줄 '2등 금액 / %'. 금액 · % 폭을 고정해 줄마다 끝자리가 세로로 맞는다(2026-11-19 사용자) */
.bpt-tbl td.act-sold .bpt-sold { display: grid; justify-content: end; grid-template-columns: minmax(32px, auto) minmax(11ch, auto) auto 6ch; column-gap: 4px; align-items: baseline; white-space: nowrap; }   /* 칩 · 금액 · / · % 네 칸 — 두 줄 · 다른 줄 모두 같은 열에 선다(금액 칸 최소 11ch) */
.bpt-tbl td.act-sold .bpt-sold .ch { justify-self: start; }
.bpt-tbl td.act-sold .bpt-sold .bpt-nb { min-width: 0; justify-self: end; }
.bpt-tbl td.act-sold .bpt-sold i, .bpt-tbl td.act-sold .bpt-sold em { font-style: normal; font-weight: 400; color: #6b7280; }
.bpt-tbl td.act-sold .bpt-sold em { text-align: right; font-variant-numeric: tabular-nums; }
.bpt-tbl td.act-sold .bpt-sold .bpt-nb.real { color: #4b5563; font-weight: 400; }
.bpt-detail.blank .bpt-flow { width: 100%; }   /* 값이 비어도 채워졌을 때와 같은 폭 */
/* 손익분기선(선정물건) — 막대 위 점선 · 오른쪽 빗금(손해 구간), 넘으면 입찰가 칸 빨강(2026-11-19 사용자 시안) */
.bpt-qsl .bar .loss { position: absolute; right: 0; top: 50%; height: 6px; transform: translateY(-50%); border-radius: 0 3px 3px 0; pointer-events: none; background: repeating-linear-gradient(135deg, transparent 0 3px, rgba(220, 38, 38, .45) 3px 5px); }
.bpt-qsl .bar .be { position: absolute; top: -7px; bottom: -7px; width: 0; border-left: 2px dashed #111827; transform: translateX(-1px); pointer-events: none; }
.bpt-qout3 .c.bid.over { border-color: #f3a7a7; background: #fdecec; }
.bpt-tile .bpt-qout3 .c.bid.over .bl .l, .bpt-tile .bpt-qout3 .c.bid.over .bl .l .pc, .bpt-tile .bpt-qout3 .c.bid.over .bl .v { color: #dc2626; }
.bpt-hugnote .bpt-loss { color: #dc2626; }
.bpt-hugnote .bpt-gain { color: #16a34a; }
.bpt-pickhint { font-size: 14px; font-weight: 400; color: #2b6df3; }   /* 빈 내비게이터 제목 — 아직 고른 사건이 없을 때 */
.bpt-tbl td .bpt-hug.two { background: #eef1f6; color: #111827; }   /* 1등 · 2등 칩 — 회색 바탕에 검정 글(2026-12-04 사용자) */
.bpt-tbl td .bpt-hug.sm { min-width: 30px; text-align: center; box-sizing: border-box; }   /* 허그 · 1등 · 2등 칩 폭 같게 */   /* 1등 · 2등 칩 — 허그 칩과 같은 꼴, 회색 */
.bpt-day .bpt-tbl td.addr { text-align: left; }
.bpt-day .bpt-tbl th.hd-addr { text-align: center; }   /* 주소 머리는 가운데 — 칸 폭을 내용 폭에 맞춰 내용 덩어리와 가운데가 맞는다(2026-11-17 사용자) */
.bpt-tbl.fixed { table-layout: fixed; }
.bpt-tbl.fixed td { overflow: hidden; text-overflow: ellipsis; }
.bpt-tbl.fixed td.addr { max-width: none; }
.bpt-tbl td.addr .bpt-copy { vertical-align: top; margin-top: 1px; }
.bpt-tbl td.addr .adrw { display: flex; align-items: flex-start; gap: 4px; min-width: 0; } .bpt-tbl td.addr .adrw > .bpt-kd, .bpt-tbl td.addr .adrw > .bpt-copy { flex: none; margin: 0; } .bpt-tbl td.addr .bpt-copy { margin-top: 0 !important; }
.bpt-tbl td.addr .a2 { display: block; flex: 1 1 auto; min-width: 0; line-height: 18px; }   /* 유형 칩 · 복사 · 두 줄 주소(2026-12-11 — 칩을 넣으며 주소가 '…'로 밀려 사라지던 것) */   /* 두 줄 — 지번 / 건물명 · 동호수, 둘째 줄도 단추 오른쪽에서 시작 */
.bpt-tbl td.addr .a2 .ln { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hitc .hgr { display: grid; grid-template-columns: 44px minmax(0, 1fr); grid-template-rows: 20px auto; column-gap: 4px; align-items: center; font-variant-numeric: tabular-nums; white-space: nowrap; }   /* 적중 칸 — 왼쪽 칩 열 고정(높음 · 적중 · 유찰 세로 한 줄), 금액 일의 자리 · % 소수점 자리 세로 맞춤, 두 표 같게(2026-12-11 사용자) */
.hitc .hgr > .bpt-hit { grid-column: 1; grid-row: 1; justify-self: center; margin: 0; padding: 0 4px; }
.hitc .hgr > .hm { grid-column: 2; grid-row: 1; text-align: right; font-size: 12px; font-weight: 400; color: #111827; }
.hitc .hgr > .hq { grid-column: 2; grid-row: 2; text-align: right; font-size: 12px; color: #6b7280; }
.hitc .hgr.neg > .hm, .hitc .hgr.neg > .hq { color: #1f5fe0; }
/* 두 표 한 화면에 — 간격 · 칩 줄이기(2026-12-11 사용자 '가로 스크롤 안 되게 최대한') */
.bpt-day .bpt-tbl th, .bpt-day .bpt-tbl td { padding-left: 3px !important; padding-right: 3px !important; }
.bpt-day .bpt-tbl td { font-size: 12px; padding-top: 12px; padding-bottom: 12px; }   /* 줄 높이 약 20% 늘림(50 → 60, 2026-12-11 사용자) */ .bpt-day .bpt-tbl .bpt-link { font-size: 12px; }
.bpt-day .bpt-tbl thead th { text-align: center !important; } .bpt-day .bpt-tbl th.sort { padding-right: 3px !important; } .bpt-day .bpt-tbl thead th { vertical-align: middle; } .bpt-day .bpt-tbl th.sort .thw { position: relative; display: inline-block; } .bpt-day .bpt-tbl th.sort .thw .ar { position: absolute; left: 100%; top: 50%; transform: translateY(-50%); margin: 0 0 0 1px; font-size: 9px; }   /* 머리 글은 화살표를 빼고 가로 · 세로 가운데, 화살표는 글 덩어리 오른쪽 바깥에(2026-12-11 규칙) */   /* 머리는 가운데, 정렬 화살표는 글자 바로 옆(겹침 · 떨어짐 없음, 2026-12-11 규칙) */
.bpt-day .bpt-tbl td.minw { text-align: center; } .bpt-day .bpt-tbl td.winr .w1 { display: block; width: max-content; margin: 0 auto 3px; }   /* 1등 칩은 낙찰자 위(2026-12-11 사용자) */ .bpt-day .bpt-tbl tbody td.r:not(.addr) { text-align: center !important; }   /* 숫자 칸도 머리처럼 가운데 — 금액은 칸 안 고정 폭 상자(bpt-nb)로 끝자리 세로 맞춤 그대로(2026-12-11 사용자) */
.bpt-day .bpt-tbl.fixed { width: max(100%, 1278px) !important; }
.bpt-day .bpt-tbl col.bpt-col-case { width: 104px; }
.bpt-day .bpt-tbl thead th.sort { padding-left: 11px !important; padding-right: 11px !important; }   /* 화살표(9 + 1)가 늘 오른쪽 여백 안에 — 옆 칸과 겹치지 않게(2026-12-12 맥에서 겹침) */
/* 1920 보다 좁은 화면(맥 1728 · 1440)은 사건번호를 두 줄(타경 / 번호)로 — 표 폭을 줄인다(2026-12-12 사용자) */
@media all {   /* 12-12 사용자 '1920 에도' — 모든 폭에서 같은 꼴(예전엔 1920 보다 좁을 때만) */
  .bpt-day .bpt-tbl.fixed { width: max(100%, 1048px) !important; }
  .bpt-day .bpt-tbl .bpt-link.cn > span { display: block; }
  /* 맥에서는 감정가 칸을 빼고 칸 간격을 줄여 스크롤 없이(1728 기준 표 칸 1,052, 2026-12-12 사용자) — 칸 폭 = 내용 + 4, 정렬 머리는 글 + 화살표 자리 10씩 */
  .bpt-day .bpt-tbl.fixed :is(col, th, td):nth-child(7) { display: none; }
  .bpt-day .bpt-tbl.fixed tbody td { padding-left: 2px !important; padding-right: 2px !important; }
  .bpt-day .bpt-tbl.fixed thead th.sort { padding-left: 10px !important; padding-right: 10px !important; }
  .bpt-day .bpt-tbl.fixed col:nth-child(1) { width: 68px !important; }
  .bpt-day .bpt-tbl.fixed col:nth-child(2) { width: 122px !important; }
  .bpt-day .bpt-tbl.fixed col:nth-child(3) { width: 44px !important; }
  .bpt-day .bpt-tbl.fixed col:nth-child(4) { width: 60px !important; }
  .bpt-day .bpt-tbl.fixed col:nth-child(5) { width: 42px !important; }
  .bpt-day .bpt-tbl.fixed col:nth-child(6) { width: 56px !important; }
  .bpt-day .bpt-tbl.fixed col:nth-child(8) { width: 94px !important; }
  .bpt-day .bpt-tbl.fixed col:nth-child(9) { width: 68px !important; }
  .bpt-day .bpt-tbl.fixed col:nth-child(10) { width: 46px !important; }
  .bpt-day .bpt-tbl.fixed col:nth-child(11) { width: 44px !important; }
  .bpt-day .bpt-tbl.fixed col:nth-child(12) { width: 78px !important; }
  .bpt-day .bpt-tbl.fixed col:nth-child(13) { width: 52px !important; }
  .bpt-day .bpt-tbl.fixed col:nth-child(14) { width: 96px !important; }
  .bpt-day .bpt-tbl.fixed col:nth-child(15) { width: 106px !important; }
  .bpt-day .bpt-tbl.fixed col:nth-child(16) { width: 72px !important; }
}
.bpt-tbl td.addr .adrc { width: 44px; gap: 2px; }
.bpt-tbl td.addr .adrc .bpt-kd, .bpt-tbl td.addr .adrc .bpt-acp { box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 17px; padding: 0; margin: 0; border: 1px solid; border-radius: 9px; font-size: 10px; font-weight: 600; line-height: 1; letter-spacing: -0.5px; vertical-align: 0; }   /* 유형 칩 · 주소 알약 — 글자 · 굵기 · 가로 · 세로 같게(2026-12-11 사용자) */ .bpt-tbl td.addr .adrc .bpt-kd { border-color: #6b7280; }   /* 유형 칩 · 주소 알약 같은 크기(고정카드 알약을 작게) */
.bpt-acp { display: inline-flex; align-items: center; gap: 1px; box-sizing: border-box; border: 1px solid #c7d7f7; background: #fff; color: #2a5fbf; font-weight: 700; cursor: pointer; font-family: inherit; }
.bpt-acp svg { width: 9px; height: 9px; flex: none; } .bpt-acp:hover { border-color: #2b6df3; } .bpt-acp.done { border-color: #15803d; color: #15803d; }
.bpt-tbl td.addr .a2 { line-height: 17px; }
.hitc .hgr { grid-template-columns: auto minmax(9.6ch, max-content); justify-content: end; column-gap: 3px; } .hitc .hgr > .bpt-hit { justify-self: end; }   /* 칩은 차이 금액 바로 왼쪽 — 금액 칸은 천만 단위(+24,115,000) 폭 고정, 칸 오른쪽에 붙임(2026-12-11 사용자) */ .hitc .hgr > .bpt-hit { padding: 0 3px; font-size: 11px; height: 18px; }
.bpt-tbl td.act-sold .bpt-hug.sm { font-size: 11px; padding: 0 3px; margin-right: 2px; }
.bpt-day .bpt-tbl td.act-sold > .bpt-nb { width: 88px; }
.bpt-day .bpt-tbl td.act-sold > .bpt-nb { position: relative; } .bpt-day .bpt-tbl td.act-sold > .bpt-nb > .bpt-hug { position: absolute; left: 0; top: 1px; margin: 0; }   /* 1등 · 허그 · 2등 칩 — 상자 왼쪽 끝 한 줄(세로 맞춤, 2026-12-11 사용자) */
.bpt-day .bpt-tbl td.psd small.pex { font-size: 11px; color: #6b7280; } .bpt-day .bpt-tbl td.psd small.pex.sold { color: #c4392f; }   /* 유찰예상 회색 · 매각예상 빨강(2026-12-11 사용자 '1번') */
.bpt-tbl .ev.two { padding: 1px 4px; font-size: 11px; } .bpt-day .bpt-tbl td:has(> .ev) { text-overflow: clip; overflow: visible; }   /* 칩 옆 '…' 점이 찍히던 것(엘베) */ .bpt-tbl td .ev.x { padding: 1px 4px; font-size: 11px; }

.bpt-day .bpt-tbl td.act-sold > .bpt-nb { width: 124px; min-width: 0; }   /* 실제 낙찰가 — 상자 폭 고정, 칸 가운데 두고 안에서 금액 일의 자리 · % 소수점 세로 맞춤(2026-12-11) */
.bpt-tbl td.addr .adrc { flex: none; width: 54px; display: flex; flex-direction: column; align-items: center; gap: 2px; }   /* 유형 칩 위 · 복사 아래 — 두 줄 주소 높이에 맞춤(2026-12-11 사용자) */
.bpt-tbl td.addr .adrc .bpt-kd { height: 16px; padding: 0 4px; border-radius: 8px; font-size: 12px; line-height: 16px; vertical-align: 0; }
.bpt-tbl td.addr .adrc .bpt-copy { width: 18px; height: 18px; border-radius: 5px; vertical-align: 0; } .bpt-tbl td.addr .adrc .bpt-copy svg { width: 12px; height: 12px; }
.bpt-tbl .bpt-nb { display: inline-block; min-width: min(11ch, 100%); max-width: 100%; text-align: right; font-variant-numeric: tabular-nums; }   /* 칸보다 넓으면 줄임표(…)가 붙었다 — 칸 안에서만   /* 금액 — 가운데 칸 안에서 끝자리 세로 맞춤 */
.bpt-tbl .bpt-nb small { display: block; text-align: right; }
.bpt-tbl .bpt-nb.rng { min-width: min(10ch, 100%); }
.bpt-tbl .bpt-nb .ghost { visibility: hidden; font-style: normal; }   /* 아랫줄에도 ' ~' 자리를 비워 둬 두 줄 금액의 끝자리가 세로로 맞는다 */
.bpt-tbl td.two small { display: block; font-size: inherit; color: inherit; }   /* 두 줄 칸 — 아래 줄도 같은 크기 · 같은 색(매각사례 표 전용 칸과 같게) */
.bpt-tbl .ev { font-size: 12px; border-radius: 4px; padding: 1px 6px; white-space: nowrap; }   /* 엘베 — 매각사례 · 시세분석 표와 같은 칩 */
.bpt-tbl .ev.two { display: inline-block; text-align: center; line-height: 1.3; padding: 2px 7px; }
.bpt-tbl .ev.o { background: #e7f6ed; color: #1f7a4a; font-weight: 600; }
.bpt-tbl .ev.x { background: #fdecec; color: #dc2626; }
.bpt-tbl .ev.u { color: #9ca3af; }
.bpt-copy { display: inline-grid; place-items: center; width: 22px; height: 22px; margin-right: 6px; padding: 0; border: 1px solid #d5dbe5; border-radius: 6px; background: #fff; color: #4b5563; cursor: pointer; vertical-align: -5px; }
.bpt-copy:hover { border-color: #2b6df3; color: #2b6df3; }
.bpt-copy.done { border-color: #15803d; color: #15803d; }   /* 주소 내용만 왼쪽 줄 맞춤(머리는 가운데) */   /* 사건별 예측은 칸이 많다 — 1440 화면에서도 옆으로 안 구르게 */
.bpt-tbl .l { text-align: left; }
.bpt-tbl .r { text-align: right; }
.bpt-tbl td.addr { max-width: 300px; overflow: hidden; text-overflow: ellipsis; }
.bpt-tbl td.strong { font-weight: 800; color: #1f5fe0; }
.bpt-tbl tbody tr { cursor: pointer; }
.bpt-tbl tbody tr.ro { cursor: default; }
.bpt-scroll { max-height: 420px; }
.bpt-scroll thead th { position: sticky; top: 0; z-index: 1; }
.bpt-tbl tbody tr.on td { background: #f5f8ff; }
.bpt-tbl tbody tr.on td:first-child { box-shadow: inset 3px 0 0 #2b6df3; }
.bpt-day .bpt-tbl .bpt-link.two { line-height: 1.25; white-space: normal; text-align: center; }   /* 사건번호 두 줄 */   /* 고른 줄 왼쪽 파란 막대 — 매매수요 · 매각분석 표와 같게(2026-11-17 사용자) */
.bpt-tbl tbody tr.off td { color: #9ca3af; }
.bpt-link { border: 0; background: none; padding: 0; font: inherit; color: #1f5fe0; cursor: pointer; }
.bpt-flow { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.bpt-tile { border: 1px solid #e3e7ee; border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 3px; }
.bpt-tile.key { background: #f5f8ff; border-color: #dbe5fa; }
.bpt-tile span { font-size: 12px; color: #4b5563; }
.bpt-tile b { font-size: 19px; font-variant-numeric: tabular-nums; }
.bpt-tile.key b { color: #1f5fe0; }
.bpt-tile small { font-size: 12px; color: #4b5563; }
.bpt-detail.fold { min-height: 0 !important; grid-template-rows: auto !important; } .bpt-detail.fold > :not(h3) { display: none !important; }
.bpt-dtt { font-size: 15px; font-weight: 800; color: #111827; margin-right: 10px; }
.bpt-dfold { margin-left: auto; }
.bpt-detail { border: 1px solid #e3e7ee; border-radius: 10px; padding: 12px 14px; display: grid; gap: 10px; background: #fbfcfe; }
.bpt-detail { grid-template-rows: auto minmax(0, 1fr); min-height: 349px; box-sizing: border-box; }   /* 높이 고정 — 고르지 않음 · 손익 줄이 있고 없고에 상자가 움직이지 않게. 349 = 손익 줄이 있을 때(2026-11-19 사용자) */   /* 카드 안 상자 — 제목 15 · 800, 아이콘 없음 */
.bpt-detail .bpt-h3 { display: flex; align-items: center; gap: 8px; }
.bpt-detail .bpt-h3 small { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: #111827; }   /* 주소는 검정으로 또렷하게(2026-11-17 사용자) */
.bpt-fold { margin-left: auto; height: 24px; padding: 0 10px; border: 1px solid #d5dbe5; border-radius: 6px; background: #fff; font: inherit; font-size: 12px; font-weight: 700; color: #4b5563; cursor: pointer; }   /* 제목 줄 오른쪽 끝 접기 · 펼치기 */
.bpt-h3:has(.bpt-fold) { display: flex; align-items: center; gap: 8px; }
.bpt-x { border: 1px solid #d5dbe5; background: #fff; border-radius: 6px; width: 24px; height: 24px; font-size: 12px; color: #4b5563; cursor: pointer; padding: 0; }
.bpt-flow:has(.bpt-tile.wide) { grid-template-columns: 170px minmax(0, 1fr); }   /* 왼쪽 한 상자 170(조회수 · 응찰 인원 위아래) · 나머지는 입찰가별 낙찰확률(2026-11-19 사용자 시안 A) */
.bpt-tile.bpt-stack { padding: 0; gap: 0; display: grid; grid-template-rows: 1fr 1fr; }
.bpt-stack .h { padding: 12px 14px; display: flex; flex-direction: column; gap: 6px; }
.bpt-stack .h + .h { border-top: 1px solid #e3e7ee; }   /* 가운데 가로 가름선 */
.bpt-stack .h span { font-size: 13px; }
.bpt-stack .h b { font-size: 22px; font-weight: 800; line-height: 1.2; }
.bpt-stack .h small { color: #6b7280; line-height: 1.5; }
/* 입찰가별 낙찰확률 — 온도계꼴(2026-11-18 사용자 시안 A). 칸 폭 164(반 82), 칸 가운데 = 눈금 자리 */
.bpt-detail .bpt-qs, .bpt-detail .bpt-qsl { margin-left: calc(8px + (100% - 16px) / 12) !important; margin-right: calc(8px + (100% - 16px) / 12) !important; }   /* 여섯 금액 칸이 양옆 24px 안쪽에 꽉 — 넓은 화면에서 칸이 파란 상자 왼쪽 선에 붙던 것(2026-12-11 사용자) */
.bpt-detail .bpt-qout3 { margin-left: 8px; margin-right: 8px; }   /* 아래 세 칸도 같은 양옆 24px — 위 칸 끝선과 맞춤 */
.bpt-detail .bpt-qsl .bar .k { right: calc(100% + 6px); gap: 3px; } .bpt-detail .bpt-qsl .bar .k .kt { display: grid; line-height: 1.1; }   /* 이름 두 줄(낙찰 / 확률) — 첫 칸 가운데 왼쪽 좁은 자리에 들게 */   /* 아래 세 칸 왼쪽 끝 = 위 첫 금액 칸 왼쪽 끝(오른쪽 끝은 원래 같음, 2026-12-11 사용자) */
.bpt-qs { --half: 82px; position: relative; height: 48px; margin: 10px calc((100% - 82px) / 11) 0 var(--half); container-type: inline-size; }   /* 오른쪽 여백 = 눈금 반 칸(막대 폭의 1/10) — 고정 44px 이면 넓은 화면(맥북)에서 끝 칸이 상자 밖으로 튀어나왔다(2026-12-11). (W − 82) / 11 이면 막대 S 의 1/10 과 같다 */
/* 한 줄 띠(2026-12-10 사용자 '박스가 왜 여러 개로 나눠져') — 칸 폭 = 눈금 한 칸(막대 폭의 1/5)이라 겹치지 않고 이어 붙는다. 금액 위 · % 아래 두 줄, 글자는 띠 폭 따라 12~15px */
.bpt-q { position: absolute; top: 0; bottom: 0; width: 20%; transform: translateX(-50%); box-sizing: border-box; display: flex; align-items: center; justify-content: center; border: 1px solid #e3e7ee; border-left-width: 0; border-radius: 0; background: #fff; cursor: pointer; }
.bpt-q:first-child { border-left-width: 1px; border-radius: 8px 0 0 8px; }
.bpt-q:last-child { border-radius: 0 8px 8px 0; }
.bpt-q::after { content: ""; position: absolute; left: 50%; bottom: -14px; width: 2px; height: 14px; background: #d5dbe5; transform: translateX(-50%); }
.bpt-q.on { background: #eef4ff; box-shadow: inset 0 0 0 2px #9fb8f5; z-index: 1; }
.bpt-q.on::after { background: #2b6df3; }
.bpt-q .p { position: absolute; top: -10px; left: 50%; transform: translateX(-50%); font-size: 12px; line-height: 17px; padding: 0 7px; border-radius: 999px; background: #1f5fe0; color: #fff; font-weight: 700; z-index: 2; }   /* 추천 — 칸 위 알약 */
.bpt-tile.key .bpt-q .w { display: grid; justify-items: center; gap: 1px; font-size: clamp(12px, 2.9cqw, 15px); font-weight: 700; line-height: 1.2; color: #1f2937; font-variant-numeric: tabular-nums; white-space: nowrap; }   /* 고른 칸도 크기 · 굵기 그대로 — 색만(딸깍이지 않게) */
.bpt-tile.key .bpt-q .w small { font-size: 12px; font-weight: 600; color: #6b7280; }
.bpt-tile.key .bpt-q.on .w, .bpt-tile.key .bpt-q.on .w small { color: #1f5fe0; }
.bpt-qsl { position: relative; margin: 6px calc((100% - 82px) / 11) 0 82px; padding-bottom: 22px; }   /* 위 띠와 같은 양옆 */
.bpt-qsl .bar { position: relative; display: flex; align-items: center; }
.bpt-qsl .bar .k { position: absolute; right: calc(100% + 10px); top: 50%; transform: translateY(-50%); display: inline-flex; align-items: center; gap: 4px; line-height: 1; font-size: 12px; font-weight: 700; color: #dc2626; white-space: nowrap; }   /* 낙찰확률 이름 · 과녁 — 빨강(2026-11-19 사용자) */
.bpt-qsl .bar .k svg { color: #dc2626; }   /* 과녁 아이콘 */   /* 막대와 가로 일직선 */
.bpt-qsl .bar input[type='range'] { display: block; width: calc(100% + 16px); margin: 0 -8px; height: 16px; cursor: pointer; -webkit-appearance: none; appearance: none; background: transparent; }
/* 막대 — 손잡이까지 초록 → 노랑 → 빨강(확률이 높을수록 붉게, 2026-11-19 사용자). --f = 0 ~ 1, 손잡이 가운데(양끝 8px 안쪽)까지만 색 */
.bpt-qsl .bar input[type='range']::-webkit-slider-runnable-track { height: 6px; border-radius: 3px; background: linear-gradient(90deg, transparent calc(8px + (100% - 16px) * var(--f)), #e3e7ee calc(8px + (100% - 16px) * var(--f))), linear-gradient(90deg, #22c55e, #facc15 50%, #ef4444); }
.bpt-qsl .bar input[type='range']::-moz-range-track { height: 6px; border-radius: 3px; background: linear-gradient(90deg, transparent calc(8px + (100% - 16px) * var(--f)), #e3e7ee calc(8px + (100% - 16px) * var(--f))), linear-gradient(90deg, #22c55e, #facc15 50%, #ef4444); }
.bpt-qsl .bar input[type='range']::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 16px; margin-top: -5px; border-radius: 50%; background: #dc2626; border: 2px solid #fff; box-shadow: 0 0 0 1px #dc2626, 0 1px 3px rgba(0, 0, 0, .25); }
.bpt-qsl .bar input[type='range']::-moz-range-thumb { width: 12px; height: 12px; border-radius: 50%; background: #dc2626; border: 2px solid #fff; box-shadow: 0 0 0 1px #dc2626, 0 1px 3px rgba(0, 0, 0, .25); }   /* 손잡이 가운데가 0 · 100% 자리에 오게 손잡이 폭만큼 늘림 */
.bpt-qsl .bar .bub { position: absolute; top: 27px; transform: translateX(-50%); z-index: 2; font-size: 11px; font-weight: 800; color: #fff; background: #1f5fe0; border-radius: 6px; padding: 0 7px; line-height: 20px; white-space: nowrap; pointer-events: none; font-variant-numeric: tabular-nums; background: #dc2626; }   /* 낙찰확률 말풍선 빨강 · 막대 아래 눈금 줄 — 50 · 60 · 70 · 80에 오면 눈금 글자를 덮는다 */
.bpt-qsl .bar .bub::after { content: ""; position: absolute; left: 50%; top: -3px; width: 7px; height: 7px; background: #dc2626; transform: translateX(-50%) rotate(45deg); border-radius: 1px; }
.bpt-qsl .tk { position: absolute; left: 0; right: 0; top: 22px; height: 20px; font-size: 11px; color: #6b7280; }
.bpt-qsl .tk span { position: absolute; transform: translateX(-50%); display: grid; justify-items: center; gap: 2px; font-variant-numeric: tabular-nums; }
.bpt-qsl .tk span i { display: block; width: 1px; height: 6px; background: #d5dbe5; }
.bpt-qsl .tk span.b { color: #111827; font-weight: 700; }
.bpt-qout3 { display: grid; grid-template-columns: 1fr 1fr 1.25fr; gap: 10px; margin-top: 10px; padding-top: 12px; border-top: 1px solid #e3e7ee; }
.bpt-qout3 .c { background: #fff; border: 1px solid #e3e7ee; border-radius: 10px; padding: 10px 14px; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.bpt-tile .bpt-qout3 .l { font-size: 13px; color: #4b5563; display: flex; gap: 6px; align-items: center; white-space: nowrap; }
.bpt-tile .bpt-qout3 .l .pc { font-size: 13px; color: #111827; font-variant-numeric: tabular-nums; }   /* 감정가 대비 % — 이름표 줄에(2026-11-19 사용자) */
.bpt-tile .bpt-qout3 .l .rd { font-size: 12px; color: #4b5563; background: #eef1f6; border-radius: 6px; padding: 0 6px; line-height: 18px; }
.bpt-tile .bpt-qout3 .v { display: flex; align-items: baseline; font-size: 20px; font-weight: 800; line-height: 1.2; color: #111827; font-variant-numeric: tabular-nums; white-space: nowrap; }
.bpt-tile .bpt-qout3 .d { font-size: 12px; color: #4b5563; font-variant-numeric: tabular-nums; }
.bpt-qout3 .c.bid { border-color: #9fb8f5; background: #eef3fe; }
.bpt-tile .bpt-qout3 .c.bid .l, .bpt-tile .bpt-qout3 .c.bid .l .pc, .bpt-tile .bpt-qout3 .c.bid .v { color: #1f5fe0; }
.bpt-qout3 .c.split { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 14px; }
.bpt-qout3 .c.split .bl { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.bpt-qout3 .c.split .qr { border-left: 1px solid #9fb8f5; padding-left: 14px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; }
.bpt-tile .bpt-qout3 .c.split .qr span { font-size: 12px; color: #dc2626; }   /* 낙찰확률 — 빨강(2026-11-19 사용자) */
.bpt-tile .bpt-qout3 .c.split .qr b { display: inline-block; min-width: 3ch; text-align: center; font-size: 20px; font-weight: 800; color: #dc2626; font-variant-numeric: tabular-nums; }
.bpt-qout3 .fx { display: inline-grid; text-align: right; }   /* 값 상자 — 31개 값을 겹쳐 가장 넓은 폭 */
.bpt-qout3 .fx.lt { text-align: left; }
.bpt-tile .bpt-qout3 .v span.fx { font-size: inherit; color: inherit; }
.bpt-qout3 .fx > * { grid-area: 1 / 1; white-space: nowrap; font-style: normal; }
.bpt-qout3 .fx > i { visibility: hidden; }
.bpt-two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr); gap: 12px; }
.bpt-legend { display: flex; gap: 14px; margin: 0; font-size: 12px; color: #374151; }
.bpt-legend span { display: inline-flex; align-items: center; gap: 5px; }
.bpt-legend .sw { width: 14px; height: 10px; border-radius: 2px; }
.bpt-legend .ln { width: 18px; height: 2px; }
.bpt-legend .dt { width: 10px; height: 10px; border-radius: 50%; background: #e8590c; }
.bpt-legend .a { background: #9aa6b8; }
.bpt-legend .b { background: #2b6df3; }
.bpt-bar { display: grid; grid-template-columns: 72px minmax(0, 1fr) 92px 84px; gap: 8px; align-items: center; font-size: 13px; }
.bpt-bar .tr { display: flex; flex-direction: column; gap: 2px; background: #eef1f6; border-radius: 4px; padding: 2px; }
.bpt-bar .f { height: 7px; border-radius: 0 4px 4px 0; }
.bpt-bar .f.a { background: #9aa6b8; }
.bpt-bar .f.b { background: #2b6df3; }
.bpt-bar .v { text-align: right; font-variant-numeric: tabular-nums; }
.bpt-bar .w { text-align: right; color: #374151; font-variant-numeric: tabular-nums; }
.bpt-svg { width: 100%; height: auto; display: block; }
.bpt-svg .grid { stroke: #eef1f6; stroke-width: 1; }
.bpt-svg .ax { font-size: 12px; fill: #6b7280; }
.bpt-svg .lb { font-size: 12px; fill: #374151; }
.bpt-svg .cv { fill: none; stroke-width: 2; stroke-linejoin: round; }
.bpt-svg .cv.a { stroke: #9aa6b8; stroke-dasharray: 5 4; }
.bpt-svg .cv.b { stroke: #2b6df3; }
.bpt-svg .hit { fill: transparent; }
.bpt-svg .dot { fill: #2b6df3; stroke: #fff; stroke-width: 1.5; }
.bpt-svg .act { fill: #e8590c; stroke: #fff; stroke-width: 2; }
.bpt-svg .mk { stroke: #e8590c; stroke-width: 1.5; stroke-dasharray: 4 4; }
.bpt-svg .mk2 { stroke: #9aa6b8; stroke-width: 1; stroke-dasharray: 3 4; }
.bpt-on { margin-left: 6px; font-size: 12px; font-weight: 700; color: #9ca3af; }
.bpt-on.on { color: #15803d; }

.bpt-date input.court { width: 120px; }
.bpt-date select.court { height: 32px; width: 124px; border: 1px solid #d5dbe5; border-radius: 8px; padding: 0 6px; font: inherit; font-size: 13px; background: #fff; color: #213366; font-weight: 600; }
.bpt-range { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.bpt-range input { height: 32px; border: 1px solid #d5dbe5; border-radius: 8px; padding: 0 8px; font: inherit; }
.bpt-btns { display: flex; gap: 8px; }
.bpt-btn { height: 36px; padding: 0 14px; border: 0; border-radius: 8px; background: #2b6df3; color: #fff; font: inherit; font-size: 14px; font-weight: 700; cursor: pointer; }
.bpt-btn.line { background: #fff; color: #2b6df3; border: 1px solid #2b6df3; }
.bpt-btn:disabled { opacity: .45; cursor: default; }
.bpt-at { display: block; font-size: 12px; color: #6b7280; }
.bpt-at.after { color: #c4392f; }
.bpt-tbl td .bpt-nb small.bpt-at { font-weight: 400; color: #6b7280; }   /* 금액 아랫줄 % — 굵은 · 색 칸(예상 · 실제 낙찰가)에서도 차이 칸처럼 회색 보통 굵기 */
/* 매각분석 › 인근매각사례 MyAgent과 같은 꼴(연결 알약 · 진행 막대 · 중지) — selected.src.html .sx-conn · .sx-prog */
.bpt-colh { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.bpt-conn { display: inline-flex; align-items: center; gap: 4px; height: 16px; padding: 0 7px; line-height: 16px; border-radius: 999px; background: #eef1f6; color: #6b7280; font-size: 12px; font-weight: 400; white-space: nowrap; }
.bpt-conn i { width: 5px; height: 5px; border-radius: 50%; background: radial-gradient(circle at 34% 30%, #d5d9e0 0 10%, #9aa3b0 35%, #6b7482 70%, #4f5763 100%); }
.bpt-conn.on { background: #213366; color: #fff; }
.bpt-conn.on i { background: radial-gradient(circle at 34% 30%, #ffffff 0 12%, #b6ffcf 26%, #3dff7a 55%, #16b84c 100%); box-shadow: 0 0 2px 0 rgba(61, 255, 122, .8), 0 0 5px 1px rgba(61, 255, 122, .3); animation: bpt-live 2.4s ease-in-out infinite; }
.bpt-conn .ago { display: inline-block; min-width: 2ch; text-align: right; font-variant-numeric: tabular-nums; }
@keyframes bpt-live { 50% { box-shadow: 0 0 3px 1px rgba(61, 255, 122, .9), 0 0 7px 1px rgba(61, 255, 122, .4); } }
@media (prefers-reduced-motion: reduce) { .bpt-conn.on i { animation: none; } }
.bpt-ver { font-size: 12px; font-weight: 400; color: #6b7280; white-space: nowrap; }
/* 마이 줄 — 상태 + 다시시작 · 대기/실행(2026-11-19 사용자 시안 B) */
.bpt-grade-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.bpt-grade-head .bpt-h3 { margin-right: auto; }
.bpt-grade { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px; }
@media (max-width: 900px) { .bpt-grade { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.bpt-dayhead { display: flex; align-items: flex-start; gap: 16px; }
.bpt-dayhead .bpt-h3 { flex: 1 1 auto; min-width: 0; }
.bpt-dayinfo { width: 100%; border-collapse: collapse; border-top: 1px solid #e3e7ee; font-size: 14px; }
.bpt-dayinfo th { width: 120px; padding: 10px 12px; background: #f4f6fa; color: #374151; font-weight: 600; text-align: center; border-bottom: 1px solid #e3e7ee; white-space: nowrap; }
.bpt-dayinfo td { padding: 8px 12px; border-bottom: 1px solid #e3e7ee; color: #374151; }
.bpt-dayinfo .date { font-size: 18px; color: #1f5fe0; margin-right: 12px; }
.bpt-dayinfo .muted { font-size: 13px; color: #6b7280; }
.bpt-dayinfo .muted .dong { color: #1f5fe0; }
.bpt-dayinfo td.date-row { align-items: center; }
.bpt-dongsel { height: 32px; border: 1px solid #d5dbe5; border-radius: 8px; padding: 0 8px; font: inherit; font-size: 14px; color: #111827; background: #fff; }
.bpt-dongsel:focus, .bpt-dongsel.on { border-color: #2b6df3; outline: none; }
.bpt-dayinfo td.date-row .date { margin-right: 8px; }
.bpt-dayinfo td.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.bpt-fchip { height: 30px; padding: 0 10px; border: 1px solid #d5dbe5; border-radius: 8px; background: #fff; color: #374151; font: inherit; font-size: 13px; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; font-variant-numeric: tabular-nums; }
.bpt-fchip b { color: #111827; font-weight: 700; display: inline-block; min-width: 3ch; text-align: right; }   /* 숫자 자리 고정 — 누를 때마다 단추 폭이 흔들리지 않게 */
.bpt-fchip small { font-size: 13px; color: #111827; display: inline-block; min-width: 5.5ch; }   /* 법원 전체 수 — 회색이면 안 보인다(2026-11-14 사용자) */
.bpt-fchip.on { border-color: #2b6df3; background: #eef3ff; }
.bpt-fchip b.all { color: #111827; min-width: 3ch; }
.bpt-fchip.big { height: 32px; font-size: 14px; }
.bpt-fchip:disabled { opacity: .5; cursor: default; }
.bpt-dayinfo th { width: 64px; padding: 10px 6px 10px 10px; font-size: 13px; text-align: left; }   /* 이름표 작게 · 왼쪽(현황 · 유형 — '물건수' 뺌, 2026-12-11 사용자) */
.bpt-dayinfo td.chips { flex-wrap: nowrap; gap: 4px; white-space: nowrap; } .bpt-dayinfo td { padding: 8px 10px; }   /* 줄마다 한 줄 */
.bpt-dayinfo .bpt-fchip { padding: 0 5px; gap: 3px; flex: none; } .bpt-dayinfo .bpt-fchip small { min-width: 4ch; text-align: left; margin-left: -3px; }   /* 세 자리 수까지 폭 고정, '/105' 붙여 씀 */
.bpt-dayinfo .date { font-size: 16px; } .bpt-datesel { flex: none; width: auto; height: 32px; margin-right: 4px; padding: 0 2px 0 6px; border: 1px solid #d5dbe5; border-radius: 8px; background: #fff; color: #1f5fe0; font: inherit; font-size: 14px; font-weight: 700; } .bpt-datesel:focus { border-color: #2b6df3; outline: none; } .bpt-dayinfo td.date-row .date { margin-right: 4px; }
.bpt-dayinfo .bpt-dongsel { flex: none; padding: 0 4px; font-size: 13px; } .bpt-dayinfo .bpt-dongsel.court { max-width: none; }   /* 법원 이름이 잘리지 않게 — 날짜 칸은 글 폭만큼(2026-12-11 사용자) */

@media (max-width: 900px) { .bpt-flow { grid-template-columns: repeat(2, minmax(0, 1fr)); } .bpt-two { grid-template-columns: minmax(0, 1fr); } }
</style>
