<script setup lang="ts">
import { caseDash, caseLabelOf } from '../utils/caseLabel';
// 낙찰 이후 — 명도와 매도까지의 일을 모아 둘 자리.
// 틀은 자금관리(.fin-shell)와 같은 짜임이다: 위는 붙박이(제목 + 탭 + 물건 카드),
// 아래만 구른다. 카드는 물건상세의 권리분석과 같은 꼴 — 제목줄을 누르면 접힌다.
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { shortAddr } from '../utils/address';
import AppMobileBottomNav from '../components/AppMobileBottomNav.vue';
import AppToast from '../components/AppToast.vue';
import FormattedNumberInput from '../components/FormattedNumberInput.vue';
import SellStatusTable from '../components/SellStatusTable.vue';
import AgencyBookModal from '../components/AgencyBookModal.vue';
import chevronDownIcon from '../assets/icones/chevron-down (1).png';
import { useAuctionStore } from '../stores/auctionStore';
import { useAuthStore } from '../stores/authStore';
import { groupRows, sectionView, textParts, type CheckGroup, type CheckSection } from '../services/postWinChecklist';
import { POST_WIN_EDITABLE, defaultGroups, newRowId, usePostWinBook, type BookKey } from '../services/postWinBook';
import { useInteriorStore } from '../stores/interiorStore';
import type { InteriorExpenseRecord } from '../types/finance';
import { formatPhone } from '../utils/phone';
import { bidStageOf } from '../utils/stageLabel';
import { courtInfoOf } from '../utils/auctionSummary';
import { saleKindOf, headMetaLineOf, summarySeedOf } from '../services/detailSummary';
import { addressParts } from '../utils/addressName';
import { propTypeName } from '../utils/propertyType';
import type { AgencyRow, AuctionDetail } from '../types/auction';
import PostWinTimeline from '../components/PostWinTimeline.vue';
import PostWinForms from '../components/PostWinForms.vue';
import ExpenseLedger from '../components/ExpenseLedger.vue';
import WebScope from '../components/WebScope.vue';
import { BOOK_HINT } from '../services/expenseBook';
import PostWinMoney from '../components/PostWinMoney.vue';
import TaxPage from './TaxPage.vue';
import { FORM_BTN, FORMS_OF_ROW, type FormKey } from '../services/postWinForms';
import { utilityLine } from '../services/utilityContacts';
import { DETAIL_STEPS, STEP_TITLE, STEP_TODOS, type StepTodo } from '../services/postWinTodos';
import { DETAIL_REPAIR, DETAIL_SELL, DETAIL_TAX } from '../services/postWinDetail';
import { GUIDE_DENY, GUIDE_EVICT_DOCS, GUIDE_FIELD_CHECK, plainTone } from '../services/postWinGuide';
/** 웹 절차상세 · 인테리어 · 매도 · 세금 장 — 코드에 둔 체크리스트(고쳐 저장하는 표가 아니다) */
const DETAIL_OF: Partial<Record<string, CheckGroup[]>> = { drepair: DETAIL_REPAIR, dsell: DETAIL_SELL, dtax: DETAIL_TAX, gdeny: GUIDE_DENY, gcheck: GUIDE_FIELD_CHECK };

// 낙찰당일 탭을 다시 맨 왼쪽에 — '낙찰 후 진행 순서' 상자와 낙찰당일 묶음(경매사건 열람 · 명도협상 원칙 · 유선연락 첫통화)
// 웹은 절차진행 · 절차상세(win · evict · balance 장) · 가이드(gwin · gevict · biz 장) · 인테리어 · 매도·임대 — 장 열쇠가 곧 하위 탭 열쇠다
type TabKey = 'win' | 'dpre' | 'gdeny' | 'gtax' | 'gcheck' | 'flow' | 'biz' | 'balance' | 'evict' | 'drepair' | 'dsell' | 'dtax' | 'gwin' | 'gevict' | 'repair' | 'sell';
const TABS: Array<{ key: TabKey; label: string; desc: string }> = [
  { key: 'win', label: '낙찰당일', desc: '낙찰가·경쟁 상황, 영수증과 서류 챙기기' },
  { key: 'flow', label: '진행절차', desc: '낙찰일부터 명도까지 단계별 일정' },   // 웹만(앱 탭 줄에는 안 보인다)
  { key: 'evict', label: '명도', desc: '점유자 확인, 인도명령·강제집행, 이사비 협의' },
  { key: 'biz', label: '사업자등록', desc: '매매사업자 등록 · 사업용 계좌 · 사업용 카드' },
  { key: 'balance', label: '잔금·등기', desc: '잔금 납부일, 등기 촉탁, 취득세' },
  { key: 'repair', label: '인테리어', desc: '수리 범위와 비용, 업체 일정' },
  { key: 'sell', label: '매도·임대', desc: '내놓은 가격, 중개업소, 계약 일정' },
];
const route = useRoute();
const router = useRouter();
const TAB_KEYS: TabKey[] = ['win', 'dpre', 'gdeny', 'gtax', 'gcheck', 'flow', 'evict', 'biz', 'balance', 'drepair', 'dsell', 'dtax', 'gwin', 'gevict', 'repair', 'sell'];
/** 주소에 적힌 탭으로 연다 — '뒤로' 왔을 때 보던 자리를 지킨다 */
const initialTab = (): TabKey => {
  const wanted = String(route.query.tab ?? '');
  return (TAB_KEYS as string[]).includes(wanted) ? (wanted as TabKey) : 'win';   // 맨 왼쪽(낙찰당일)이 처음 탭
};
const activeTab = ref<TabKey>(initialTab());
/** 탭 옮기기 — 아래쪽을 보고 있었다면 탭 줄이 보이는 자리까지 부드럽게 올라간다 */
const goTab = (key: TabKey) => {
  activeTab.value = key;
  if (typeof window === 'undefined') return;
  const bar = document.querySelector('.pw-tabs');
  const top = bar ? bar.getBoundingClientRect().top + window.scrollY - 8 : 0;
  if (window.scrollY > top) window.scrollTo({ top, behavior: 'smooth' });
};
// 주소의 탭이 밖에서 바뀌면(웹 하위 탭) 그 탭으로
watch(() => route.query.tab, (t) => {
  const k = String(t ?? '');
  if ((TAB_KEYS as string[]).includes(k) && k !== activeTab.value) activeTab.value = k as TabKey;
});
watch(activeTab, (tab) => {
  if (String(route.query.tab ?? '') === tab) return;
  void router.replace({ query: { ...route.query, tab } });
});
const current = () => TABS.find((t) => t.key === activeTab.value) ?? TABS[0];
/** 탭을 옮기면 고치던 것은 접어 둔다 — 다른 탭 글에 덮어쓰지 않게 */
watch(activeTab, () => { editing.value = false; draft.value = []; });

const store = useAuctionStore();

const auth = useAuthStore();
const dayBook = usePostWinBook('day');
const bizBook = usePostWinBook('biz');
const loanBook = usePostWinBook('loan');
const evictBook = usePostWinBook('evict');
/** 탭마다 보는 표가 다르다 */
const BOOK_OF: Partial<Record<TabKey, typeof dayBook>> = {
  win: dayBook, biz: bizBook, balance: loanBook, evict: evictBook,
};
/** 낙찰당일 묶음의 key — 명도 탭에 섞여 보이지만 저장은 제 표(day)에 한다 */
const dayKeys = computed(() => new Set(dayBook.groups.value.map((g) => g.key)));
/** 가이드 장은 같은 표를 본다 — gwin → 낙찰당일 표, gevict → 명도 표 */
const viewTab = computed<TabKey>(() => (activeTab.value === 'gwin' ? 'win' : activeTab.value === 'gevict' ? 'evict' : activeTab.value));
const book = computed(() => BOOK_OF[viewTab.value] ?? dayBook);
const BOOK_KEY_OF: Partial<Record<TabKey, BookKey>> = { win: 'day', biz: 'biz', balance: 'loan', evict: 'evict' };
const bookKeyOf = (tab: TabKey): BookKey => BOOK_KEY_OF[tab] ?? 'day';
onMounted(() => {
  void dayBook.load(auth.uid); void bizBook.load(auth.uid);
  void loanBook.load(auth.uid); void evictBook.load(auth.uid);
});
watch(() => auth.uid, (uid) => {
  void dayBook.load(uid); void bizBook.load(uid);
  void loanBook.load(uid); void evictBook.load(uid);
});
/** 낙찰목록 — 낙찰 단계 물건만. 매도한 물건은 자금관리 '매도목록'(세금 · 정산)에서 본다 */
const webEmbed = inject<boolean>('webEmbed', false);
const ownedAuctions = computed(() => store.auctions.filter((a) => bidStageOf(a) === '낙찰'));
/** 웹 사건 카드에서 고르는 목록 — 내 물건 전체(낙찰 전 물건도 골라 낙찰일을 적는다). 낙찰목록은 자금관리에만(2026-12-10 사용자) */
const pickList = computed(() => (webEmbed ? store.auctions.filter((a) => !a.hidden && !a.archived && !a.id.startsWith('onbid-')) : ownedAuctions.value));
const pickedId = ref(String(route.query.item ?? ''));
/** 고른 물건이 사라지거나 아직 안 골랐으면 첫 물건을 든다 */
watch(ownedAuctions, (list) => {
  if (!list.some((a) => a.id === pickedId.value)) pickedId.value = list[0]?.id ?? '';
}, { immediate: true });
/** 낙찰 전 물건 — 웹 카드의 '낙찰이후' 탭에서 넘어온 물건. 낙찰일을 적으면 낙찰로 바뀐다(낙찰 버튼 대신, 2026-12-10 사용자) */
const pendId = ref('');
const picked = computed<AuctionDetail | null>(() => {
  const pend = pendId.value ? store.auctions.find((a) => a.id === pendId.value) : undefined;   // 카드에서 넘어온 낙찰 전 물건이 먼저
  return pend ?? ownedAuctions.value.find((a) => a.id === pickedId.value) ?? null;
});
const notWon = computed(() => !!picked.value && bidStageOf(picked.value) !== '낙찰');
const wonInput = ref('');
watch(picked, (a) => { wonInput.value = a ? String(a.wonDate || (a as { eventDate?: string }).eventDate || '').slice(0, 10) : ''; }, { immediate: true });   // 낙찰된 물건은 적어 둔 낙찰일, 아니면 매각기일
const wonChanged = computed(() => !!picked.value && wonInput.value !== String(picked.value.wonDate || '').slice(0, 10));
const wonSaving = ref(false);
const unwonAsk = ref(false);
/** 날짜 칸 — 달력 아이콘만이 아니라 칸 어디를 눌러도 달력이 열린다(2026-12-10 사용자) */
const openPicker = (e: MouseEvent) => {
  const inp = (e.currentTarget as HTMLElement).querySelector('input') as (HTMLInputElement & { showPicker?: () => void }) | null;
  if (!inp) return;
  try { inp.showPicker?.(); } catch { inp.focus(); }
};
watch(picked, () => { unwonAsk.value = false; });
const unWon = async () => {
  const a = picked.value; if (!a) return;
  wonSaving.value = true;
  try { await store.saveAuction({ ...a, status: '손품', bidStatus: '', wonDate: '', sellDate: '' }, { where: '낙찰이후', note: '낙찰 풀기' }); unwonAsk.value = false; pendId.value = a.id; }   // 풀어도 그 물건 카드는 그대로(낙찰일만 다시 적을 수 있게, 2026-12-10 사용자)
  finally { wonSaving.value = false; }
};
const saveWon = async () => {
  const a = picked.value; if (!a || !/^\d{4}-\d{2}-\d{2}$/.test(wonInput.value)) return;
  wonSaving.value = true;
  try { await store.saveAuction({ ...a, status: '입찰', bidStatus: '낙찰', wonDate: wonInput.value }, { where: '낙찰이후', note: notWon.value ? `낙찰 ${wonInput.value}` : `낙찰일 ${wonInput.value}` }); pickedId.value = a.id; pendId.value = ''; }
  finally { wonSaving.value = false; }
};
/** 고른 물건은 카드로 보이고, 누르면 목록이 펼쳐진다 */
const pickOpen = ref(false);
const pickAuction = (id: string) => {
  if (ownedAuctions.value.some((a) => a.id === id)) { pickedId.value = id; pendId.value = ''; } else { pendId.value = id; }
  pickOpen.value = false; return;
  pickOpen.value = false;
};
/** 고른 물건도 주소에 적어 둔다 */
watch(pickedId, (id) => {
  if (String(route.query.item ?? '') === id) return;
  void router.replace({ query: { ...route.query, item: id || undefined } });
});

/** 전화 걸기 — 숫자만 남긴다 */
const telHref = (phone: string) => {
  const d = String(phone ?? '').replace(/[^0-9+]/g, '');
  return d.length >= 8 ? `tel:${d}` : '';
};
/** '2025-10-17' → '25. 10. 17' (자금관리 카드와 같은 꼴) */
/** 웹 — 선정목록 물건상세의 고정 카드(경매 사건번호 · 법원 · 날짜 / 종류 · 매각구분 · 면적 / 주소)와 같은 꼴로 낙찰 물건을 보인다 */
// 웹 — 예전 가이드 › 낙찰당일 주소는 가이드 첫 장(매각불허가)으로
if (webEmbed) watch(activeTab, (t) => { if (t === 'gwin') activeTab.value = 'gdeny'; }, { immediate: true });
/** 사건 카드 — 주소 시 · 도 줄임(웹 shortSido 와 같은 표) · 단계 탭 다섯 */
const SIDO_SHORT: [string, string][] = [['서울특별시', '서울'], ['부산광역시', '부산'], ['대구광역시', '대구'], ['인천광역시', '인천'], ['광주광역시', '광주'], ['대전광역시', '대전'], ['울산광역시', '울산'], ['세종특별자치시', '세종'], ['경기도', '경기'], ['강원특별자치도', '강원'], ['강원도', '강원'], ['충청북도', '충북'], ['충청남도', '충남'], ['전북특별자치도', '전북'], ['전라북도', '전북'], ['전라남도', '전남'], ['경상북도', '경북'], ['경상남도', '경남'], ['제주특별자치도', '제주']];
const shortSido = (addr: string) => { const t = String(addr || ''); const hit = SIDO_SHORT.find(([a]) => t.startsWith(a)); return hit ? hit[1] + t.slice(hit[0].length) : t; };
const STG_STEPS: [string, string, string][] = [['list', '목록', '관심물건'], ['rights', '권리', '권리분석'], ['survey1', '손품', '손품조사'], ['field', '임장', '임장조사'], ['profit', '입찰', '입찰'], ['postwin', '낙찰이후', '낙찰이후']];   // 카드 안 탭은 짧게 — 마우스를 올리면 전체 이름
/* 낙찰일 입력 줄 꾸밈은 웹(selected.src.html .pw-wonset) */
/* 웹 카드 단계 탭에서 '이 물건으로 낙찰이후' — 처음 띄울 때 · 띄운 뒤 모두 */
if (typeof window !== 'undefined') {
  const w = window as unknown as { __pwPick?: string };
  const take = (pid: string) => { if (!pid) return; if (ownedAuctions.value.some((a) => a.id === pid)) { pickedId.value = pid; pendId.value = ''; } else { pendId.value = pid; } };
  if (w.__pwPick) { const pid = w.__pwPick; w.__pwPick = ''; setTimeout(() => take(pid), 0); }
  const onPick = (e: Event) => take(String((e as CustomEvent).detail || ''));
  window.addEventListener('pw:pick', onPick); onBeforeUnmount(() => window.removeEventListener('pw:pick', onPick));
}
const webHead = computed(() => {
  const a = picked.value;
  if (!a) return null;
  const sum = { ...summarySeedOf(a), ...Object.fromEntries(Object.entries(a.basicSummary || {}).filter(([, v]) => v)) } as Record<string, string>;
  const parts = addressParts(a.address || '', sum['sum.buildingName']);
  const meta = headMetaLineOf(a, new Date().getFullYear());
  const won = String(a.wonDate || '').trim();
  const wonText0 = /^\d{4}[-./]\d{2}[-./]\d{2}/.test(won) ? won.slice(0, 10).replace(/-/g, '.') : won;
  // 낙찰일이 아직 오지 않은 날 — 기일 전에 낙찰로 바꾼 물건 (BUG-0004)
  const today = new Date(); const ymd = `${today.getFullYear()}.${String(today.getMonth() + 1).padStart(2, '0')}.${String(today.getDate()).padStart(2, '0')}`;
  const wonText = /^\d{4}\.\d{2}\.\d{2}$/.test(wonText0) && wonText0 > ymd ? `${wonText0} (기일 전)` : wonText0;
  return {
    caseNo: a.caseNumber,
    court: courtInfoOf(a).name || '',
    won: wonText,
    kind: propTypeName(a.propertyType),
    sale: saleKindOf(a).replace('토건일괄매각', '토지건물 일괄매각'),
    meta: meta ? (/㎡/.test(meta) ? `전용 ${meta}` : meta) : '',   // 연차 · 면적 — 매각구분은 기본정보로(2026-12-10)
    addr: parts.before.trim(),
    bld: parts.name,
    unit: `${parts.mid}${parts.unit}`.trim(),
    full: a.address || '',
  };
});
const copyAddr = async () => {
  const t = webHead.value?.full;
  if (!t) return;
  try { await navigator.clipboard.writeText(t); toast('주소가 복사되었습니다.'); } catch { toast('복사에 실패했습니다.', 'error'); }
};
const shortYmd = (d?: string) => (d && /^\d{4}[-./]/.test(d) ? d.slice(2).replace(/-/g, '.') : '');

/** 비고 — 가운뎃점으로 이어 붙인 두 가지는 줄을 내려 적는다 (칸이 좁아 한 줄로는 꺾인다) */
const memoText = (memo?: string) => (memo ?? '')
  .replace(/\s*·\s*/g, '\n')
  // '동사무소 발급 유효기간 한 달' 처럼 두 가지가 한 줄에 붙어 있으면 뒤엣것을 내린다
  .replace(/(.+?)\s*(유효기간)/g, (_m, head: string, tail: string) => (
    head.trim() ? `${head.trim()}\n${tail}` : tail
  ));

/** 웹은 칸이 넓어 줄을 내리지 않는다 — 줄바꿈을 이어 쓴다.
 *  이름: '카드사\n선택' → '카드사 선택', '사업용계좌·\n카드만사용' → 붙여서.
 *  내용 · 비고: 괄호로 시작하는 줄은 한 칸 띄워 잇고, 나머지는 쉼표로 잇는다 */
const webLabel = (t: string) => (webEmbed ? t.replace(/·\s*\n\s*/g, '·').replace(/\s*\n\s*/g, ' ') : t);
const webLine = (t: string) => (webEmbed
  ? t.replace(/\s*\n\s*(?=\()/g, ' ').replace(/\s*\n\s*/g, ', ')
  : t);
const isChecked = (id: string) => picked.value?.postWinChecks?.[id] === true;
/** 갈래 그림의 체크 이름표 — 같은 때(알약)가 여러 번 나와도 한 칸으로 본다 */
const brId = (g: CheckGroup, bri: number, tail: string) => {
  const brs = g.branches ?? [];
  const pill = brs[bri]?.pill ?? '';
  const head = brs.findIndex((b) => b.pill === pill);
  return `${g.key}.b${head < 0 ? bri : head}.${tail}`;
};
const toggleCheck = async (id: string) => {
  const a = picked.value;
  if (!a) return;
  if (!a.postWinChecks) a.postWinChecks = {};
  a.postWinChecks[id] = !a.postWinChecks[id];
  await store.saveAuction(a);
};
/** 띠에서 그 칸의 가운데가 가로로 몇 %인지 — 쪽지를 날짜 옆에 붙일 때 쓴다 */
const colCenter = (cols: string | undefined, n: number, idx: number): string => {
  const parts = (cols ?? '').trim()
    ? (cols as string).trim().split(/\s+/).map((v) => Number.parseFloat(v) || 1)
    : Array.from({ length: n }, () => 1);
  const total = parts.reduce((a, b) => a + b, 0) || 1;
  const before = parts.slice(0, idx).reduce((a, b) => a + b, 0);
  return `${((before + (parts[idx] ?? 1) / 2) / total) * 100}%`;
};

/** 큰 제목으로 묶인 덩어리들 — 잇달아 같은 제목을 단 상자끼리 한 울타리가 된다.
 *  제목이 없는 상자는 울타리 없이 홀로 선다. */
const blocks = computed(() => {
  const out: Array<{ super: string; groups: CheckGroup[]; at: number[] }> = [];
  dayGroups.value.forEach((g, i) => {
    const sup = (g.super ?? '').trim();
    const last = out[out.length - 1];
    if (last && last.super === sup && sup) {
      last.groups.push(g);
      last.at.push(i);
    } else {
      out.push({ super: sup, groups: [g], at: [i] });
    }
  });
  return out;
});
/** '부수' 칸을 세울 묶음인가 — 적어 둔 줄이 하나라도 있으면 세운다 */
const hasQty = (g: CheckGroup) => g.sections.some((sec) => sec.rows.some((r) => (r.qty ?? '').trim()));
/** '비고' 칸도 마찬가지 */
const hasMemo = (g: CheckGroup) => g.sections.some((sec) => sec.rows.some((r) => (r.memo ?? '').trim()));
/** 이름 칸을 세울 묶음인가 — 이름이 하나도 없으면 칸 없이 두 칸짜리 표로 둔다 */
const hasLabels = (g: CheckGroup) => g.sections.some((sec) => sectionView(sec).label.trim());
/** 갈래 그림에서 체크가 붙는 줄의 이름표 — 오른쪽 할 일 상자만 센다 */
const branchIds = (g: CheckGroup) => (g.branches ?? []).flatMap((br, bri) =>
  (br.steps ?? []).flatMap((stp) => (stp.items ?? []).map(
    (_it, iti) => brId(g, bri, `s${stp.no}i${iti}`),
  )));
/** 묶음마다 '몇 개 중 몇 개' — 표의 줄과 갈래 그림의 할 일을 함께 본다 */
const countIds = (g: CheckGroup) => [...new Set([...groupRows(g).map((r) => r.id), ...branchIds(g)])];
const doneCount = (g: CheckGroup) => countIds(g).filter((id) => isChecked(id)).length;
const rowCount = (g: CheckGroup) => countIds(g).length;
/** 화면에 보이는 표 — 편집 중에는 고치고 있는 사본을 보여 준다 */
/** 명도 — '명도 협상 방법'(ev.deal)은 명도절차 바로 아래에 (저장된 순서는 그대로) */
const dealAfterFirst = (list: CheckGroup[]) => {
  const deal = list.find((g) => g.key === 'ev.deal');
  if (!deal || list.length < 2) return list;
  const rest = list.filter((g) => g !== deal);
  return [rest[0], deal, ...rest.slice(1)];
};
/** 웹 — 체크할 일이 아닌 설명 상자는 가이드로 뺀다(낙찰당일: 명도협상 원칙 · 명도: 명도절차 · 명도 협상 방법) */
const GUIDE_DAY_KEYS = new Set(['rule']);
/** 웹 — 경매사건 열람 뒤, 명세서에 없던 인수사항이 나오면 매각불허가 신청(보통 다음날, 매각결정기일 전까지) */
const DAY_DENY: CheckSection = {
  label: '매각불허가',
  rows: [{ id: 'pw.file.deny', depth: 0, text: '매각물건명세서에 없던 인수사항이 나오면 매각불허가 신청 — 매각결정기일(낙찰 7일 뒤) 전까지, 보통 다음날' }],
};
const webDay = (list: CheckGroup[]) => list.map((g) => (g.key === 'file' ? { ...g, sections: [...g.sections, DAY_DENY] } : g));
const GUIDE_EVICT_KEYS = new Set(['ev.flow', 'ev.deal', 'ev.step']);   // 시기별 진행내용은 체크할 일이 아니라 흐름 설명 — 가이드로
// === 절차진행 큰일 → 상세 · 가이드를 창으로 — 화면을 옮기지 않고 그 상자만 띄워 체크하고 닫는다 ===
const popTodo = ref<StepTodo | null>(null);
/** 서식 창 — 줄 옆 [서식]을 누르면 그 줄에 걸린 서식(여럿이면 탭) */
const formKeys = ref<FormKey[] | null>(null);
// 진행절차 안 박스 탭 — 새로고침해도 보던 탭 그대로(이 탭 세션)
// 세금분석 숫자를 바꾸는 것만 — 명도분석 · 필요경비(예정신고) · 사업경비(5월 종합소득세) → 세금분석.
// 필요경비 · 사업경비는 자금관리의 같은 이름 탭과 같은 기록이다
// 매물등록(예전 매도·임대 탭) — 어느 중개사에 얼마에 내놨는지의 기록. 세금 셈과는 따로지만 흐름의 끝이라 맨 뒤에
type FlowSub = 'steps' | 'evict' | 'need' | 'biz' | 'tax' | 'sell';
const FLOW_SUBS: Array<[FlowSub, string]> = [['steps', '진행절차'], ['evict', '명도분석'], ['tax', '세금분석'], ['need', '필요경비'], ['biz', '사업경비'], ['sell', '매물등록']];   // 필요경비 · 사업경비는 세금분석 오른쪽
const flowSub = ref<FlowSub>((() => {
  try {
    const v = sessionStorage.getItem('pw.flow.sub');
    if (v === 'repair') return 'biz';   // 예전 인테리어 박스 탭 → 사업경비
    return v === 'evict' || v === 'need' || v === 'biz' || v === 'tax' || v === 'sell' ? v : 'steps';
  } catch { return 'steps'; }
})());
watch(flowSub, (v) => { try { sessionStorage.setItem('pw.flow.sub', v); } catch { /* 그만 */ } });
/** 앱 — 낙찰이후 탭은 웹 진행절차의 하위 탭 여섯뿐(2026-11-09 시안 postwin-mock). 예전 탭(낙찰당일 · 명도 · 사업자등록 · 잔금·등기 · 인테리어 · 매도·임대)은 없다.
 *  예전 탭으로 오는 길(알림 · 주소 · 할 일 단추)은 맞는 하위 탭으로 돌린다 */
const appFlow = !webEmbed;
const FLOW_OF_TAB: Partial<Record<string, FlowSub>> = { sell: 'sell', dsell: 'sell', repair: 'biz', drepair: 'biz', dtax: 'tax', gtax: 'tax', evict: 'evict', gevict: 'evict' };
if (appFlow) {
  const q = FLOW_OF_TAB[String(route.query.tab ?? '')];
  if (q) flowSub.value = q;
  activeTab.value = 'flow';
  watch(activeTab, (t) => {
    if (t === 'flow') return;
    const f = FLOW_OF_TAB[t];
    if (f) flowSub.value = f;
    activeTab.value = 'flow';
  });
}
/** 앱 탭 줄 — 하위 탭을 고르면 탭 줄이 보이는 자리까지 올라간다 */
const goFlowSub = (k: FlowSub) => {
  flowSub.value = k;
  const bar = document.querySelector('.pw-tabs');
  const top = bar ? bar.getBoundingClientRect().top + window.scrollY - 8 : 0;
  if (window.scrollY > top) window.scrollTo({ top, behavior: 'smooth' });
};
// 최근 분석 기록 — 진행절차 안 탭(진행절차 · 명도분석 · 세금분석 · 필요경비 · 사업경비 · 매물등록)에서 고친 것만 '낙찰이후 › 탭'으로 남긴다.
// 상세 장 · 가이드 장은 경매 진행 단계가 아니라 남기지 않는다
watch([activeTab, flowSub], ([t, f]) => { store.setEditWhere(t === 'flow' ? `낙찰이후 › ${FLOW_SUBS.find(([k]) => k === f)?.[1] ?? '진행절차'}` : ''); }, { immediate: true });
onBeforeUnmount(() => store.setEditWhere(''));
/** 처음 보일 서식 — 내용증명 2차 카드에서 열면 2차부터 */
const formStart = ref<FormKey | ''>('');
const cardFormOf = new Map<string, string>();
/** 단추 이름 — 내용증명 2차 카드면 '내용증명2차'처럼 차수까지 */
const formBtnLabel = (keys: FormKey[], cardKey: string) => {
  const want = cardFormOf.get(cardKey) as FormKey | undefined;
  const n = want && keys.includes(want) ? /notice(\d)/.exec(want)?.[1] : '';
  return `${FORM_BTN[keys[0]]}${n ? `${n}차` : ''}`;
};
const openForms = (keys: FormKey[], cardKey: string) => {
  const want = cardFormOf.get(cardKey) as FormKey | undefined;
  formStart.value = want && keys.includes(want) ? want : '';
  formKeys.value = keys;
};
// 새로고침해도 열어 둔 창(큰일 카드 · 서식)이 다시 뜨게 — 이 탭(세션)에만 적어 둔다
const POP_SS = 'pw.pop.v1';
const todoIdOf = (t: StepTodo | null) => {
  if (!t) return '';
  // 화면 쪽 값은 감싼(반응형) 객체라 원본과 같은지로는 못 찾는다 — 글로 찾는다
  for (const [sk, list] of Object.entries(STEP_TODOS)) { const i = list.findIndex((x) => x.text === t.text && x.group === t.group); if (i >= 0) return `${sk}.${i}`; }
  return '';
};
const todoById = (id: string): StepTodo | null => { const [sk, i] = id.split('.'); return STEP_TODOS[sk]?.[Number(i)] ?? null; };
/** 창은 그 큰일에 이어진 칸 · 줄만 — '전체 보기'를 누르면 상자 전체 */
const popFull = ref(false);
const normLabel = (v: string) => String(v ?? '').replace(/\s+/g, '');
const narrowGroup = (g: CheckGroup, t: StepTodo): CheckGroup => {
  // 상자 통째인 카드도 줄 글만 바꿔 보일 수 있다(texts)
  // 줄 글(texts) · 부수(qtys)만 바꿔 보이기 — 원본 표는 건드리지 않는다
  const touch = (r: CheckGroup['sections'][number]['rows'][number]) => ({
    ...r,
    ...(t.texts?.[r.id] ? { text: t.texts[r.id] } : {}),
    ...(t.qtys?.[r.id] ? { qty: t.qtys[r.id] } : {}),
    ...(t.memos && r.id in t.memos ? { memo: t.memos[r.id] } : {}),
  });
  if (!t.section && !t.rows) {
    if (!t.texts && !t.qtys && !t.memos) return g;
    return { ...g, sections: g.sections.map((sec) => ({ ...sec, rows: sec.rows.map(touch) })) };
  }
  const want = t.section == null ? null : (Array.isArray(t.section) ? t.section : [t.section]).map(normLabel);
  const sections = g.sections
    .filter((sec) => !want || want.includes(normLabel(sec.label ?? '')))
    .map((sec) => ({
      ...sec,
      label: t.labels?.[normLabel(sec.label ?? '')] ?? sec.label,
      rows: (t.rows ? sec.rows.filter((r) => t.rows!.includes(r.id)) : sec.rows).map(touch),
    }))
    .filter((sec) => sec.rows.length > 0);
  return { ...g, note: '', sections };   // 일부만 띄울 때는 상자 전체 안내줄을 뺀다
};
/** 큰일 카드 — 원본 상자에서 그 큰일 몫만 잘라, 제목을 큰일 이름으로. 절차상세 목록과 창이 같은 카드를 쓴다 */
const todoCard = (t: StepTodo, key: string, sup = ''): CheckGroup | null => {
  const g = allGroups.value.find((x) => x.key === t.group);
  if (!g) return null;
  const card = narrowGroup(g, t);
  // 공과금 연락처처럼 물건 주소로 채우는 줄
  const addr = picked.value?.address ?? '';
  const sections = card.sections.map((sec) => ({ ...sec, rows: sec.rows.map((r) => { const line = utilityLine(r.id, addr); return line ? { ...r, text: line } : r; }) }));
  if (t.form) cardFormOf.set(key, t.form);
  // 웹 — 셀프 잔금 · 등기 카드는 원본 상자 이름('셀프 잔금납부 및 등기')을 제목으로(찾기 쉽게). 앱은 그대로
  const title = webEmbed && g.key === 'loan.self' && g.title.trim() ? g.title : (t.cardTitle ?? t.text);
  return { ...card, sections, key, title, note: t.cardNote ?? card.note, super: sup, webOnly: false };
};
/** 큰일 하나가 띄우는 카드들 — 함께 띄울 카드(also)까지 */
const todoCards = (t: StepTodo, key: string, sup = ''): CheckGroup[] => {
  const main = todoCard(t, key, sup);
  const extra = (t.also ?? []).map((x, i) => {
    const g = allGroups.value.find((y) => y.key === x.group);
    return g ? { ...g, key: `${key}.also${i}`, title: x.title, super: sup, webOnly: false } : null;
  });
  return [main, ...extra].filter((g): g is CheckGroup => !!g);
};
/** 절차상세 장 — 단계 차례대로 [단계 머리 + 큰일 카드들] */
// 웹 1차 방문 카드 — 가이드 낙찰당일 장을 빼면서 그 내용을 여기로 모았다.
// '만났을 때 협상내용' 아래 집수리 · 매각불허가 준비(서식 단추), '못 만났을 때 메모 남기기' 아래 탐문 · 내용증명 발송. 따로 있던 탐문 카드는 겹쳐서 뺀다
const VISIT_MEET_ROWS = ['pw.visit.in1', 'pw.visit.in3'];
const VISIT_MISS_ROWS = ['pw.visit.c2', 'pw.visit.c3', 'pw.visit.c4', 'pw.visit.c5'];
const detailTodo = (t: StepTodo): StepTodo | null => {
  if (t.group !== 'visit' || !t.rows) return t;
  if (t.rows.includes('pw.visit.c1')) {
    return { ...t, section: ['협상내용', '내부확인', '폐문부재연락부재'], rows: [...t.rows, ...VISIT_MEET_ROWS, ...VISIT_MISS_ROWS], cardNote: '빠른 명도를 위해 잔금납부 전 협상을 진행한다.' };
  }
  return t.rows.every((id) => VISIT_MISS_ROWS.slice(0, 3).includes(id)) ? null : t;
};
/** 내부확인 줄은 바로 위 칸('만났을 때 협상내용') 끝에 붙인다 */
const meetMerge = (g: CheckGroup): CheckGroup => {
  const i = g.sections.findIndex((sec) => normLabel(sec.label ?? '') === '내부확인');
  if (i < 1) return g;
  const secs = [...g.sections];
  const [inner] = secs.splice(i, 1);
  secs[i - 1] = { ...secs[i - 1], rows: [...secs[i - 1].rows, ...inner.rows] };
  return { ...g, sections: secs };
};
const detailCards = (chap: string): CheckGroup[] => (DETAIL_STEPS[chap] ?? []).flatMap((sk) => (STEP_TODOS[sk] ?? [])
  .flatMap((t, i) => { const d = detailTodo(t); return d?.group ? todoCards(d, `card.${sk}.${i}`, STEP_TITLE[sk] ?? sk).map(meetMerge) : []; }));
const popNarrowed = computed(() => !!popTodo.value && !popFull.value && !!(popTodo.value.section || popTodo.value.rows || popTodo.value.branch != null));
// (전체 보기는 일부만 잘라 띄운 카드에서만 — 상자 하나 통째인 카드는 이미 전체다)
/** 갈래 그림은 줄 이름표가 갈래 차례에 묶여 있어 빼지 않고 가린다 — 그 갈래 · 그 번호만 보인다 */
const popBranchOn = computed(() => popOpen.value && !popFull.value && popTodo.value?.branch != null);
const brShown = (bri: number) => !popBranchOn.value || bri === popTodo.value?.branch;
const stepShown = (no: string) => !popBranchOn.value || !popTodo.value?.stepNos || popTodo.value.stepNos.includes(no);
const popGroups = computed<CheckGroup[]>(() => {
  const t = popTodo.value;
  if (!t) return [];
  if (t.tab === 'biz') return bizBook.groups.value;
  if (popFull.value) return allGroups.value.filter((g) => g.key === t.group);
  return todoCards(t, 'card.pop');
});
watch(popTodo, () => { popFull.value = false; });
watch([popTodo, formKeys, popFull], () => {
  try { sessionStorage.setItem(POP_SS, JSON.stringify({ tab: activeTab.value, todo: todoIdOf(popTodo.value), forms: formKeys.value, full: popFull.value })); } catch { /* 그만 */ }
});
onMounted(async () => {
  // 주소의 탭이 자리 잡은 뒤에 연다 — 그 전에 열면 탭이 바뀌며 닫힌다
  await router.isReady(); await nextTick(); await new Promise((r) => window.setTimeout(r, 0));
  try {
    const st = JSON.parse(sessionStorage.getItem(POP_SS) || 'null');
    if (st?.tab !== activeTab.value) return;   // 보던 장이 같을 때만 — 다른 장으로 들어오면 창은 닫힌 채
    if (st?.todo) popTodo.value = todoById(st.todo);
    if (Array.isArray(st?.forms) && st.forms.length) formKeys.value = st.forms;
    if (st?.full) void nextTick(() => { popFull.value = true; });
  } catch { /* 그만 */ }
});
const popOpen = computed(() => popGroups.value.length > 0);
const POP_VIEW: Partial<Record<TabKey, TabKey>> = { gwin: 'win', gevict: 'evict' };
const popView = computed<TabKey>(() => (popTodo.value?.tab ? (POP_VIEW[popTodo.value.tab as TabKey] ?? popTodo.value.tab as TabKey) : viewTab.value));
const closePop = () => { popTodo.value = null; };
const onPopKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !formKeys.value) closePop(); };
watch(popOpen, (v) => { if (v) window.addEventListener('keydown', onPopKey); else window.removeEventListener('keydown', onPopKey); });
watch(activeTab, () => { closePop(); formKeys.value = null; });
const dayGroups = computed<CheckGroup[]>(() => {
  if (editing.value) return draft.value;
  if (popOpen.value) return popGroups.value;
  const t = activeTab.value;
  if (webEmbed && DETAIL_STEPS[t]) return detailCards(t);
  if (DETAIL_OF[t]) return DETAIL_OF[t] as CheckGroup[];
  // 낙찰당일 가이드 — 절차상세 낙찰당일과 같은 내용을 체크 없이 읽기만(명도협상 원칙은 명도 가이드로)
  if (t === 'gwin' && webEmbed) return webDay(dayBook.groups.value.filter((g) => !GUIDE_DAY_KEYS.has(g.key))).map((g) => ({ ...plainTone(g), noCheck: true }));
  if (t === 'gwin') return dayBook.groups.value.filter((g) => GUIDE_DAY_KEYS.has(g.key));
  if (t === 'gevict') {
    const list = evictBook.groups.value.filter((g) => GUIDE_EVICT_KEYS.has(g.key));
    if (!webEmbed) return list;
    // 명도협상 원칙(낙찰당일 표)을 명도 협상 방법 바로 앞에
    const rule = dayBook.groups.value.filter((g) => GUIDE_DAY_KEYS.has(g.key));
    const at = list.findIndex((g) => g.key === 'ev.deal');
    const merged = at < 0 ? [...list, ...rule] : [...list.slice(0, at), ...rule, ...list.slice(at)];
    return [...merged.map(plainTone), ...GUIDE_EVICT_DOCS];
  }
  if (t === 'evict') return webEmbed ? evictBook.groups.value.filter((g) => !GUIDE_EVICT_KEYS.has(g.key)) : dealAfterFirst(evictBook.groups.value.filter((g) => !g.webOnly));
  if (t === 'win' && webEmbed) return webDay(dayBook.groups.value.filter((g) => !GUIDE_DAY_KEYS.has(g.key)));
  // 앱은 웹 전용 상자(절차진행 큰일의 체크리스트)를 넣지 않는다
  return webEmbed ? book.value.groups.value : book.value.groups.value.filter((g) => !g.webOnly);
});
/** 표가 있는 탭인가 */
const hasTable = computed(() => viewTab.value in BOOK_OF || !!DETAIL_OF[activeTab.value] || (webEmbed && !!DETAIL_STEPS[activeTab.value]));
/** 웹 — 절차상세 · 가이드 안의 장 단추(경로 오른쪽) */
const DETAIL_CHAPS: Array<[TabKey, string]> = [['win', '낙찰당일'], ['dpre', '잔금전'], ['balance', '잔금·등기'], ['evict', '명도'], ['drepair', '인테리어'], ['dsell', '매도'], ['dtax', '세금']];
// 낙찰당일 장(gwin)은 뺐다 — 절차별체크리스트 낙찰당일과 겹쳐서, 남는 내용은 1차 방문 카드로 모았다
// 매각불허가 · 명도 · 사업자등록 · 세금 · 체크리스트 가이드는 웹에선 콘텐츠 › 매뉴얼(웹 페이지 매뉴얼)로 서비스한다
const GUIDE_CHAPS: Array<[TabKey, string]> = [['gdeny', '매각불허가'], ['gevict', '명도'], ['biz', '사업자등록'], ['gtax', '세금'], ['gcheck', '체크리스트']];   // 체크리스트 — 임장조사 현장 체크리스트(웹은 임장조사에서 뺐다)
const isGuideChap = computed(() => !editing.value && GUIDE_CHAPS.some(([k]) => k === activeTab.value));
const chaps = computed(() => {
  if (!webEmbed) return [];
  if (DETAIL_CHAPS.some(([k]) => k === activeTab.value)) return DETAIL_CHAPS;
  if (GUIDE_CHAPS.some(([k]) => k === activeTab.value)) return GUIDE_CHAPS;
  return [];
});
// === 절차진행의 큰일 — 진행도는 가리킨 상자의 체크로 세고, 바로가기는 그 상자로 ===
const allGroups = computed(() => [...(webEmbed ? webDay(dayBook.groups.value) : dayBook.groups.value), ...evictBook.groups.value, ...loanBook.groups.value, ...bizBook.groups.value, ...DETAIL_REPAIR, ...DETAIL_SELL, ...DETAIL_TAX, ...GUIDE_DENY]);
const todoIds = (t: StepTodo): string[] | null => {
  if (!t.group || t.noCount) return null;
  const g = allGroups.value.find((x) => x.key === t.group);
  if (!g) return null;
  if (t.branch != null) {
    const br = g.branches?.[t.branch];
    if (!br) return null;
    return (br.steps ?? []).filter((st) => !t.stepNos || t.stepNos.includes(st.no))
      .flatMap((st) => (st.items ?? []).map((_it, iti) => brId(g, t.branch as number, `s${st.no}i${iti}`)));
  }
  if (g.noCheck) return null;
  const norm = (v: string) => String(v ?? '').replace(/\s+/g, '');
  const want = t.section == null ? null : (Array.isArray(t.section) ? t.section : [t.section]).map(norm);
  const secs = want ? g.sections.filter((sec) => want.includes(norm(sec.label ?? ''))) : g.sections;
  const all = secs.flatMap((sec) => sec.rows.map((r) => r.id));
  const ids = t.rows ? all.filter((id) => t.rows!.includes(id)) : all;
  return ids.length ? ids : null;
};
const todoProgress = (t: StepTodo): [number, number] | null => {
  const ids = todoIds(t);
  return ids ? [ids.filter((id) => isChecked(id)).length, ids.length] : null;
};
/** 바로가기 — 그 장을 열고 상자를 펼쳐 화면에 올린 뒤 잠깐 반짝인다 */
const flashKey = ref('');
const goTodo = async (t: StepTodo) => {
  if (t.page) { void router.push({ path: t.page.path, query: t.page.tab ? { tab: t.page.tab } : {} }); return; }
  if (!t.tab) return;
  // 상세 · 가이드는 창으로 — 인테리어 · 매도는 기록 화면이라 그대로 옮겨 간다
  if (t.tab !== 'repair' && t.tab !== 'sell' && (t.group || t.tab === 'biz')) { popTodo.value = t; return; }
  // 웹은 인테리어가 진행절차 안 박스 탭이다
  if (webEmbed && t.tab === 'sell') { activeTab.value = 'flow'; flowSub.value = 'sell'; window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (webEmbed && t.tab === 'repair') { activeTab.value = 'flow'; flowSub.value = 'biz'; window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  activeTab.value = t.tab as TabKey;
  if (!t.group) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  collapsed.value = { ...collapsed.value, [t.group]: false };
  await nextTick(); await nextTick();
  const el = document.querySelector(`[data-gkey="${t.group}"]`) as HTMLElement | null;
  if (!el) return;
  const head = document.querySelector('.pw-webhead') as HTMLElement | null;
  const off = (head?.getBoundingClientRect().bottom ?? 120) + 16;
  window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - off, behavior: 'smooth' });
  flashKey.value = t.group;
  window.setTimeout(() => { if (flashKey.value === t.group) flashKey.value = ''; }, 1600);
};
/** 체크 칸을 두는 탭인가 — 사업자등록은 한 번 해 두면 되는 일이라 체크가 없다 */
const checkable = computed(() => {
  const t = popOpen.value ? popTodo.value?.tab : activeTab.value;
  return t === 'win' || t === 'dpre' || t === 'balance' || t === 'evict' || t === 'drepair' || t === 'dsell' || t === 'dtax';
});

// === 표 고치기 ===
// 글을 다 다듬고 나면 postWinBook.ts 의 POST_WIN_EDITABLE 만 false 로 두면
// 편집 단추가 사라진다. 적어 둔 내용은 그대로 보인다.
// 웹은 보기만 — 편집 단추를 두지 않는다. 앱도 지금은 POST_WIN_EDITABLE=false 로 잠가 두었다(저장해 둔 표는 그대로 보인다)
const canEdit = POST_WIN_EDITABLE && !webEmbed;
const editing = ref(false);
const draft = ref<CheckGroup[]>([]);
const toastText = ref('');
const toastTone = ref<'info' | 'success' | 'error'>('success');
const toast = (text: string, tone: 'info' | 'success' | 'error' = 'success') => {
  toastText.value = text;
  toastTone.value = tone;
  window.setTimeout(() => { toastText.value = ''; }, 1600);
};
/** 낙찰목록 — 펼칠 물건이 없으면 빈 상자를 열지 않고 까닭을 알린다 */
const togglePickList = () => {
  if (pickList.value.length === 0) {
    pickOpen.value = false;
    toast(webEmbed ? '물건이 없습니다' : '낙찰 물건이 없습니다', 'info');
    return;
  }
  pickOpen.value = !pickOpen.value;
};
const startEdit = () => {
  draft.value = JSON.parse(JSON.stringify(dayGroups.value)) as CheckGroup[];
  editing.value = true;
  collapsed.value = {};
};
const cancelEdit = () => { editing.value = false; draft.value = []; };
const saveEdit = async () => {
  // 빈 줄은 버린다 — 지우려고 글자를 지운 줄이 남지 않게
  const cleaned = draft.value.map((g) => ({
    ...g,
    title: g.title.trim() || '제목 없음',
    note: (g.note ?? '').trim(),
    sections: g.sections
      .map((sec) => ({ ...sec, label: sec.label.trim(), rows: sec.rows.filter((r) => r.text.trim()) }))
      .filter((sec) => sec.rows.length > 0),
  })).filter((g) => g.sections.length > 0);
  await book.value.save(auth.uid, cleaned);
  editing.value = false;
  draft.value = [];
  toast(auth.uid ? '표를 저장했습니다.' : '로그인한 뒤에 저장됩니다.');
};
const resetEdit = () => {
  draft.value = defaultGroups(bookKeyOf(viewTab.value));
  toast('기본 글로 되돌렸습니다. 저장을 눌러야 굳습니다.');
};
const addRow = (gi: number, si: number) => {
  draft.value[gi].sections[si].rows.push({ id: newRowId(), depth: 0, text: '' });
};
const removeRow = (gi: number, si: number, ri: number) => {
  draft.value[gi].sections[si].rows.splice(ri, 1);
};
/** 줄 올리고 내리기 — 묶음 안에서 자리를 바꾼다 */
const moveRow = (gi: number, si: number, ri: number, step: number) => {
  const rows = draft.value[gi].sections[si].rows;
  const to = ri + step;
  if (to < 0 || to >= rows.length) return;
  const [row] = rows.splice(ri, 1);
  rows.splice(to, 0, row);
};
/** 묶음 자체도 올리고 내린다 */
const moveSection = (gi: number, si: number, step: number) => {
  const secs = draft.value[gi].sections;
  const to = si + step;
  if (to < 0 || to >= secs.length) return;
  const [sec] = secs.splice(si, 1);
  secs.splice(to, 0, sec);
};
/** 들여쓰기 한 단 — 묶음 안에 딸린 말로 내리거나 올린다 */
const bumpDepth = (gi: number, si: number, ri: number) => {
  const row = draft.value[gi].sections[si].rows[ri];
  row.depth = row.depth === 0 ? 1 : 0;
};
const addSection = (gi: number) => {
  draft.value[gi].sections.push({ label: '', rows: [{ id: newRowId(), depth: 0, text: '' }] });
};
const removeSection = (gi: number, si: number) => {
  draft.value[gi].sections.splice(si, 1);
};

/** 낙찰 뒤에 밟는 차례 — 제목 옆 ⓘ 를 누르면 펼친다 */
const FLOW_STEPS: Array<{ name: string; note: string }> = [
  { name: '낙찰', note: '매각허가결정 뒤 대금지급기한 통지를 받는다' },
  { name: '사업자\n등록', note: '매매사업자로 할 때 — 잔금 전에 내 둔다' },
  { name: '매매사업자\n대출', note: '잔금 치르기 전에 한도·금리를 확정한다' },
  { name: '잔금\n납부', note: '기한 안에 납부 — 이때 소유권이 넘어온다' },
  { name: '명도', note: '점유자 인도 — 협의가 막히면 인도명령' },
  { name: '매도', note: '중개 의뢰 · 계약 · 잔금' },
  { name: '예정\n신고', note: '양도일이 속한 달의 말일부터 2개월 안에' },
  { name: '확정\n신고', note: '이듬해 5월에 한 해 몫을 합쳐 신고' },
];
/** 한 번에 다 접고 다 편다 — 물건상세의 전체 접기와 같다 */
const allCollapsed = computed(
  () => dayGroups.value.length > 0 && dayGroups.value.every((g) => isCollapsed(g.key)),
);
const toggleAll = () => {
  const fold = !allCollapsed.value;
  const next: Record<string, boolean> = {};
  dayGroups.value.forEach((g) => { next[g.key] = fold; });
  collapsed.value = next;
};
// === 인테리어 비용 ===
// 자금관리의 사업지출과 같은 꼴이되 자리는 따로다 — 여기 적은 것은 여기에만 남는다
const interior = useInteriorStore();
onMounted(() => interior.initialize());
/** 인테리어 탭의 두 표 — 꼴은 같고 자리만 다르다 */
const INT_CARDS: Array<{
  kind: 'bid' | 'cost'; title: string; file: string;
  /** 칸 이름 — 비딩은 견적·협의내용, 비용은 비용·현황 */
  amount: string; status: string;
}> = [
  // 업체비딩은 더보기 › 인테리어 업체 관리로 옮겼다 (물건과 묶지 않고 적는다)
  { kind: 'cost', title: '인테리어 현황', file: '인테리어현황.csv', amount: '비용', status: '현황' },
];
const cardOf = (kind: 'bid' | 'cost') => INT_CARDS.find((c) => c.kind === kind) ?? INT_CARDS[0];
/** 고른 물건의 것만 본다 — 물건은 위 카드에서 고르므로 적을 때 또 고르지 않는다 */
/** 인테리어 표 정렬(웹) — 머리글을 누르면 그 칸으로, 다시 누르면 거꾸로. 기본은 예상일정 늦은 순 */
type IntSortKey = 'date' | 'work' | 'status' | 'amount' | 'vendor';
const intSort = ref<{ key: IntSortKey; desc: boolean }>({ key: 'date', desc: true });
const toggleIntSort = (key: IntSortKey) => {
  intSort.value = intSort.value.key === key ? { key, desc: !intSort.value.desc } : { key, desc: key === 'date' || key === 'amount' };
};
const intSortMark = (key: IntSortKey) => (intSort.value.key === key ? (intSort.value.desc ? '↓' : '↑') : '⇅');
const INT_GET: Record<IntSortKey, (r: InteriorExpenseRecord) => string | number> = {
  date: (r) => r.startDate || r.date || '', work: (r) => r.work || '', status: (r) => r.status || '',
  amount: (r) => r.amountWithVat || 0, vendor: (r) => r.vendor || '',
};
const rowsOf = (kind: 'bid' | 'cost') => interior.rows
  .filter((r) => r.auctionId === (picked.value?.id ?? '') && (r.kind ?? 'cost') === kind)
  .sort((a, b) => {
    const get = INT_GET[intSort.value.key];
    const x = get(a); const y = get(b);
    const d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ko');
    return intSort.value.desc ? -d : d;
  });
const totalOf = (kind: 'bid' | 'cost') => rowsOf(kind)
  .reduce((sum, r) => sum + (r.amountWithVat || 0), 0);
const money = (n: number) => (n || 0).toLocaleString('ko-KR');
/** 표 안의 날짜 — '26.10.19' (엑셀에는 연-월-일 전부 적는다) */
const shortDate = (d: string) => (d && d.length >= 10 ? d.slice(2).replace(/-/g, '.') : (d || ''));

type IntDraft = Partial<InteriorExpenseRecord> & { id?: string };
const intOpen = ref(false);
const intDraft = ref<IntDraft>({});
const todayIso = () => new Date().toISOString().slice(0, 10);
const INT_STATUS = ['예정', '진행', '완료'];
const openIntAdd = (kind: 'bid' | 'cost') => {
  intDraft.value = {
    kind,
    status: kind === 'bid' ? '' : '예정',
    startDate: todayIso(),
    endDate: '',
    work: '',
    amountWithVat: 0,
    vendor: '',
    phone: '',
    note: '',
  };
  intOpen.value = true;
};
const openIntEdit = (row: InteriorExpenseRecord) => {
  intDraft.value = { ...row };
  intOpen.value = true;
};
const saveInt = async () => {
  const d = intDraft.value;
  const a = picked.value;
  await interior.save({
    ...d,
    // 물건은 늘 위에서 고른 그 물건이다
    auctionId: a?.id ?? '',
    auctionLabel: a ? (shortAddr(a.address) || a.caseNumber) : '',
    amountWithVat: Number(d.amountWithVat ?? 0),
  });
  intOpen.value = false;
  toast('저장했습니다.');
};
const removeInt = async () => {
  const id = intDraft.value.id;
  if (!id) { intOpen.value = false; return; }
  await interior.remove(id);
  intOpen.value = false;
  toast('지웠습니다.');
};
/** 엑셀(csv)로 내려받기 — 자금관리와 같은 방식 */
const exportInterior = (kind: 'bid' | 'cost', file: string) => {
  const esc = (v: string | number) => {
    const t = String(v ?? '');
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const rows: Array<Array<string | number>> = [
    ['시작', '완료', '작업내용', cardOf(kind).status, `${cardOf(kind).amount}(VAT포함)`, '업체명', '연락처', '비고'],
    ...rowsOf(kind).map((r) => [
      r.startDate || r.date || '', r.endDate, r.work, r.status,
      r.amountWithVat, r.vendor, r.phone, r.note,
    ]),
  ];
  const text = '\ufeff' + rows.map((r) => r.map(esc).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file;
  a.click();
  URL.revokeObjectURL(url);
};

// === 매도·임대 · 부동산 상담 ===
// 손품·현장의 '4. 부동산 현장 상담'과 같은 표를 쓴다 (components/AgencyTable).
// 적어 둔 줄은 그 물건에 붙어 저장된다.
const SELL_ROW_MIN = webEmbed ? 2 : 1;   // 웹 매물등록은 처음에 두 칸이 한 쌍으로(2026-12-07 사용자)
const emptyAgencyRow = (): AgencyRow => ({
  name: '', phone: '', info: '', monthly: '', jeonse: '', real: '', urgent: '', note: '',
  // 매수문의 자리는 미리 비워 둔다 — 나중에 더할 때 바로 담긴다
  buyers: [],
});
/** 매도·임대의 두 표 — 중개 의뢰 현황과 직거래 (꼴은 같고 자리만 다르다) */
type SellKey = 'sellAgencyRows' | 'directSellRows';
/** 중개업체 관리 팝업 — 상담표에서 바로 열어 업체를 더한다 */
const agencyBookOpen = ref(false);

const SELL_CARDS: Array<{
  key: SellKey; title: string; mode: 'agency' | 'direct';
  /** 제목줄 오른쪽 바로가기 (직거래 올리는 자리들) */
  links?: Array<{ label: string; url: string }>;
}> = [
  { key: 'sellAgencyRows', title: '중개 의뢰 현황', mode: 'agency' },
  {
    key: 'directSellRows',
    title: '직거래 등록',
    mode: 'direct',
    // 열어 보고 주소를 확인했다 (33m²는 봇 막음이 있어 실제 브라우저에서 열린다)
    links: [
      { label: '당근', url: 'https://realty.daangn.com/' },
      { label: '피터팬', url: 'https://www.peterpanz.com/' },
      { label: '33m²', url: 'https://33m2.co.kr/' },
    ],
  },
];
const sellRowsOf = (key: SellKey): AgencyRow[] => {
  const a = picked.value;
  if (!a) return [];
  if (!a[key]) a[key] = [emptyAgencyRow()];
  const rows = a[key] as AgencyRow[];
  while (rows.length < SELL_ROW_MIN) rows.push(emptyAgencyRow());
  return rows;
};
let sellSaveTimer = 0;
/** 적는 동안 줄줄이 저장하지 않는다 — 잠깐 멈추면 그때 한 번 담는다 */
const persistSell = () => {
  const a = picked.value;
  if (!a) return;
  window.clearTimeout(sellSaveTimer);
  sellSaveTimer = window.setTimeout(() => { void store.saveAuction(a); }, 700);
};
const addSellRow = (key: SellKey) => {
  const a = picked.value;
  if (!a) return;
  if (!a[key]) a[key] = [];
  (a[key] as AgencyRow[]).push(emptyAgencyRow());
  persistSell();
};
const removeSellRow = (key: SellKey, idx: number) => {
  const rows = picked.value?.[key] as AgencyRow[] | undefined;
  if (!rows) return;
  rows.splice(idx, 1);
  persistSell();
};
const removeLastSellRow = (key: SellKey) => {
  const rows = picked.value?.[key] as AgencyRow[] | undefined;
  if (!rows || rows.length <= SELL_ROW_MIN) return;
  rows.splice(rows.length - 1, 1);
  persistSell();
};

/** 카드 접기 — 물건상세와 같이 제목줄을 누르면 접힌다 */
const collapsed = ref<Record<string, boolean>>({});
const isCollapsed = (key: string) => !!collapsed.value[key];
const toggleSection = (key: string) => {
  collapsed.value = { ...collapsed.value, [key]: !collapsed.value[key] };
};
</script>

<template>
  <section :class="['pw-shell', { 'app-flow': appFlow }]">
    <div class="pw-fixed-top">
      <header class="pw-header">
        <!-- 웹 명도는 ⓘ 도 편집도 없어 빈 줄만 남으니 감춘다 -->
        <div v-if="!webEmbed" class="pw-title-row">
          <h1 class="pw-page-title">
            <button type="button" class="pg-back-shared" aria-label="뒤로" @click="router.back()"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5 8 12l7 7" /></svg></button>
            낙찰이후
          </h1>
          <!-- 낙찰목록 — 자금관리 제목 줄의 낙찰목록처럼 오른쪽 끝(2026-11-14 사용자) -->
          <button type="button" :class="['pw-objpick', 'pw-titlepick', { off: !ownedAuctions.length }]" @click.stop="togglePickList">
            낙찰목록 <i class="pw-x">×</i>{{ ownedAuctions.length }}<img :src="chevronDownIcon" :class="['pw-obj-chev', { up: pickOpen }]" alt="" />
          </button>
          <!-- ⓘ(낙찰 후 진행 순서)는 뺐다 — 같은 내용이 명도 탭 맨 위 상자에 펼쳐져 있다 -->
          <!-- 표 고치기 — 다 다듬고 나면 POST_WIN_EDITABLE 로 잠근다 -->
          <template v-if="canEdit && hasTable">
            <template v-if="editing">
              <button type="button" class="pw-ebtn" @click="resetEdit">기본글</button>
              <button type="button" class="pw-ebtn" @click="cancelEdit">취소</button>
              <button type="button" class="pw-ebtn on" @click="saveEdit">저장</button>
            </template>
            <button v-else type="button" class="pw-ebtn" @click="startEdit">✎ 편집</button>
          </template>
        </div>
        <!-- 체크는 '그 물건의 기록'이라 물건을 골라야 눌린다 — 까닭을 적어 둔다 -->
        <p v-if="!webEmbed && checkable && !picked" class="pw-nopick">
          낙찰 물건이 없으면 체크할 수 없습니다 — 물건 단계를 <b>낙찰</b>로 바꿔 주세요.
        </p>
        <!-- 앱 — 탭 줄은 진행절차의 하위 탭 여섯 -->
        <nav v-if="appFlow" class="pw-tabs pw-flow-tabs" role="tablist">
          <button
            v-for="[k, label] in FLOW_SUBS"
            :key="k"
            type="button"
            role="tab"
            :aria-selected="flowSub === k"
            :class="['pw-tab', { active: flowSub === k }]"
            @click="goFlowSub(k)"
          >{{ label }}</button>
        </nav>
        <nav v-else class="pw-tabs">
          <button
            v-for="t in TABS.filter((x) => webEmbed || x.key !== 'flow')"
            :key="t.key"
            type="button"
            :class="['pw-tab', { active: activeTab === t.key }]"
            @click="goTab(t.key)"
          >{{ t.label }}</button>
        </nav>
      </header>

      <!-- 웹 — 선정목록 물건상세의 고정 카드와 같은 꼴(웹 공통 .item-head · .ih-* 모양). 낙찰목록은 오른쪽 위 -->
      <div v-if="webEmbed" class="pw-webhead">
        <!-- 낙찰 물건이 없어도 카드 틀 · 줄 · 띠 · 알약 · 낙찰목록 자리는 그대로(2026-12-08 사용자 '나타났다 사라졌다 하지 말고 고정') — 글만 비운다 -->
        <div :class="['toolbar', 'item-head', { 'pw-empty': !webHead }]">
          <!-- 고정카드 — 권리 · 손품 · 임장 · 입찰 · 지도검색 · 관심물건 상세와 같은 새 카드(2026-12-21 사용자 시안). 상태 칩은 뺌. 누름은 웹이 받는다(data-act) -->
          <div class="ls-hc ih-hc stg" aria-label="사건 카드">
            <div class="r">
              <button type="button" class="bk" data-act="go-list" aria-label="관심물건으로" data-tip="관심물건으로"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button>
              <span class="tg">경매</span>
              <template v-if="webHead"><button type="button" class="no num" data-act="case-copy" :data-v="webHead.caseNo" :aria-label="`사건번호 ${caseDash(webHead.caseNo)} 복사`" data-tip="사건번호 복사">{{ caseDash(webHead.caseNo) }}</button><span class="ct num" :data-tip="`${webHead.court || ''} · 낙찰일 ${webHead.won || ''}`">{{ webHead.court || '–' }}<i class="sep">·</i>낙찰일 {{ (webHead.won || '–').replace(/^20(\d\d\.)/, '$1') }}</span></template>
              <span v-else class="ct">낙찰 물건이 없습니다 · 물건 목록에서 선택하세요</span>
              <span class="ics">
                <button type="button" class="ic" data-act="ih-doc" :data-id="picked ? picked.id : ''" :disabled="!picked" aria-label="서류" data-tip="법원 서류 보기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 12h6M10 16h6" /></svg></button>
                <button type="button" class="ic" data-act="ih-goto" :data-id="picked ? picked.id : ''" :disabled="!picked" aria-label="물건위치" data-tip="관심물건 지도에서 이 물건 위치로"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z" /><circle cx="12" cy="10" r="2.2" /></svg></button>
                <button type="button" class="ic h" data-act="ih-unfav" :data-id="picked ? picked.id : ''" :disabled="!picked" aria-pressed="true" aria-label="관심물건에서 빼기" data-tip="관심물건에서 빼기" data-tip-pos="left"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" /></svg></button>
              </span>
            </div>
            <div class="r"><span class="chip kc">{{ webHead ? webHead.kind : '–' }}</span><span v-if="webHead && webHead.sale" :class="['chip', /지분|토지별도|건물만|토지만/.test(webHead.sale) ? 'wn' : 'bl']">{{ webHead.sale.replace('토지건물 일괄매각', '토지건물일괄') }}</span><span class="mt num">{{ webHead ? webHead.meta : '' }}</span></div>
            <div class="r">
              <button type="button" class="cpc" aria-label="지번주소 복사" data-tip="지번주소 복사" :disabled="!webHead" @click="copyAddr"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a1 1 0 0 1 1-1h9" /></svg>주소</button>
              <!-- 사이 빈칸은 {{ ' ' }} 로 — <template> 첫머리 빈칸은 Vue 가 지워서 붙는다 -->
              <span class="ad" :data-tip="webHead ? webHead.full : undefined" data-tip-trunc><template v-if="webHead">{{ shortSido(webHead.addr) }}<template v-if="webHead.bld || webHead.unit">{{ ' ' }}<b>{{ [webHead.bld, webHead.unit].filter(Boolean).join(' ') }}</b></template></template></span>
              <button v-if="hasTable && !editing" type="button" :class="['fold', { up: allCollapsed }]" :aria-label="allCollapsed ? '전체 펼치기' : '전체 접기'" data-tip="전체 접기 · 펼치기" data-tip-pos="left" @click="toggleAll"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg></button>
            </div>
            <div class="stg-band hc-band"><nav class="hc-stg" aria-label="단계"><button type="button" data-act="card-step" :data-id="picked ? picked.id : ''" data-v="det" data-tip="관심물건 상세">상세</button><button v-for="st in STG_STEPS" :key="st[0]" type="button" :class="{ on: st[0] === 'postwin' }" data-act="card-step" :data-id="picked ? picked.id : ''" :data-v="st[0]" :aria-current="st[0] === 'postwin' ? 'page' : undefined" :data-tip="st[2] !== st[1] ? st[2] : undefined">{{ st[1] }}<i v-if="st[0] === 'field' && picked && (picked.status === '임장예정' || picked.status === '임장완료')" :class="['stg-dot', { done: picked.status === '임장완료' }]" aria-hidden="true" /></button></nav>
              <span class="pw-pickanchor"><button type="button" :class="['ih-pdf', 'pw-pickbtn', { off: !pickList.length, pulse: !picked && pickList.length }]" @click.stop="togglePickList">물건 <i class="pw-x">×</i><span class="cnt">{{ pickList.length }}</span><img :src="chevronDownIcon" :class="['pw-obj-chev', { up: pickOpen }]" alt="" /></button></span>
            </div>
          </div>
        </div>
      </div>
      <!-- 웹 — 경로(홈 › 낙찰이후 › 탭)는 카드 아래 이 자리로 옮겨 온다 -->
      <!-- 명도 탭은 경로 오른쪽에 '명도 가이드' 단추 하나 — 누르면 명도절차 · 명도 협상 방법을 한 팝업에 -->
      <!-- 웹 가이드 — '낙찰 후 진행 순서'가 여기로 옮겨 온다(사건 카드 아래 · 장 탭 위). 경로는 그 아래 장 탭 줄에 그대로 -->
      <!-- 낙찰 전 물건 — 낙찰일을 적으면 낙찰로(낙찰 버튼 대신, 2026-12-10). 기본값은 매각기일 -->
      <div v-if="webEmbed && notWon && picked" class="pw-wonset">
        <b>낙찰 물건 등록</b><span>낙찰일을 입력하면 낙찰이후 진행절차가 시작됩니다</span>
        <label class="pw-datebox" @click="openPicker">낙찰일 <input v-model="wonInput" type="date" /></label>
        <button type="button" :disabled="wonSaving || !wonInput" @click="saveWon">{{ wonSaving ? '저장 중' : '낙찰일 저장' }}</button>
      </div>
      <!-- 낙찰된 물건 — 낙찰일은 언제든 고친다(2026-12-10 사용자 '입력 후에 변경할 수 있게') -->
      <div v-else-if="webEmbed && picked" class="pw-wonset done">
        <b>낙찰일</b><label class="pw-datebox" @click="openPicker"><input v-model="wonInput" type="date" /></label><span>바꾸면 진행절차 날짜가 다시 잡힙니다</span>
        <button type="button" :disabled="wonSaving || !wonInput || !wonChanged" @click="saveWon">{{ wonSaving ? '저장 중' : wonChanged ? '저장하기' : '저장됨' }}</button>
        <!-- 낙찰 풀기 — 카드 알약 대신 여기(2026-12-10 사용자). 한 번 더 묻는다 -->
        <template v-if="!unwonAsk"><button type="button" class="ghost" :disabled="wonSaving" @click="unwonAsk = true">낙찰 풀기</button></template>
        <template v-else><span class="ask">풀면 낙찰이후에서 빠지고 낙찰일 지워짐</span><button type="button" class="ghost red" :disabled="wonSaving" @click="unWon">풀기</button><button type="button" class="ghost" @click="unwonAsk = false">취소</button></template>
      </div>
      <div v-if="webEmbed" class="pw-flowslot" />
      <div v-if="webEmbed" class="pw-crumbrow">
        <div class="pw-crumb" data-crumb-slot />
      </div>
      <!-- 어느 물건의 일인지 — 탭 밑에 카드로 붙박아 둔다. 누르면 목록이 펼쳐진다 -->
      <div class="pw-objwrap">
        <article v-if="picked" class="pw-obj">
          <!-- 첫 줄: 사건번호 | 관할법원 · 경매계 · 전화 (정보요약에 적어 둔 값) -->
          <p class="top">
            <span class="case lead">{{ caseDash(caseLabelOf(picked)) }}</span>
            <i class="bar" />
            <span class="court">{{ courtInfoOf(picked).name || '–' }}</span>
            <span v-if="courtInfoOf(picked).dept" class="dept">{{ courtInfoOf(picked).dept }}</span>
            <a
              v-if="telHref(courtInfoOf(picked).phone)"
              class="tel"
              :href="telHref(courtInfoOf(picked).phone)"
              @click.stop
            >{{ courtInfoOf(picked).phone }}</a>
          </p>
          <!-- 둘째 줄: 낙찰일 | 주소 -->
          <p class="addrline">
            <span class="pd lead"><em>낙찰일</em><b>{{ shortYmd(picked.wonDate) || '–' }}</b></span>
            <i class="bar" />
            <span class="addr">{{ shortAddr(picked.address) || caseDash(picked.caseNumber) }}</span>
          </p>
        </article>
        <p v-else class="pw-obj empty">낙찰한 물건이 없습니다</p>
        <!-- 띠 오른쪽 끝 — 전체 접기. 낙찰목록은 제목 줄 오른쪽으로 올렸다(주소가 잘려서, 자금관리처럼 2026-11-14 사용자) -->
        <div class="pw-objctrl">
          <button
            v-if="hasTable && !editing"
            type="button"
            class="pw-foldall"
            :aria-label="allCollapsed ? '전체 펼치기' : '전체 접기'"
            :title="allCollapsed ? '전체 펼치기' : '전체 접기'"
            @click="toggleAll"
          >
            <img :src="chevronDownIcon" :class="['pw-chev', { up: allCollapsed }]" alt="" />
          </button>
        </div>

        <!-- 웹은 고정 카드의 낙찰목록 단추 바로 아래에 펼친다 -->
        <Teleport v-if="pickOpen && pickList.length" defer to=".pw-pickanchor" :disabled="!webEmbed">
          <div class="pw-objveil" @click="pickOpen = false" />
          <div class="pw-objlist">
            <article
              v-for="a in pickList"
              :key="a.id"
              :class="['pw-obj', 'row', { on: a.id === (picked ? picked.id : pickedId) }]"
              @click="pickAuction(a.id)"
            >
              <p class="top">
                <span class="case lead">{{ caseDash(caseLabelOf(a)) }}</span>
                <i class="bar" />
                <span class="court">{{ courtInfoOf(a).name }}</span>
                <span v-if="courtInfoOf(a).dept" class="dept">{{ courtInfoOf(a).dept }}</span>
              </p>
              <p class="addrline">
                <span class="pd lead"><em>낙찰일</em><b>{{ shortYmd(a.wonDate) || '–' }}</b></span>
                <i class="bar" />
                <span class="addr">{{ shortAddr(a.address) || caseDash(a.caseNumber) }}</span>
              </p>
            </article>
          </div>
        </Teleport>
      </div>
    </div>

    <div :key="activeTab" :class="['pw-body', `tab-${popOpen ? popView : viewTab}`, { app: !webEmbed }]">
      <!-- 낙찰당일 — '낙찰 후 진행 순서'를 탭 맨 위 상자로 펼쳐 둔다 (앱 · 웹) -->
      <!-- 웹은 가이드 장 탭(낙찰당일 · 매각불허가 …) 위에 — 어느 장을 봐도 늘 -->
      <Teleport defer to=".pw-flowslot" :disabled="!webEmbed">
      <section v-if="webEmbed ? isGuideChap : activeTab === 'win'" :class="['pw-card', 'pw-flowcard', { web: webEmbed }]">
        <!-- 늘 펼쳐 둔다 — 접기 단추 없음 -->
        <header class="pw-card-head pw-flowcard-head">
          <h2>
            <svg class="pw-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
            낙찰 후 진행 순서
          </h2>
        </header>
        <!-- 단계마다 설명은 말풍선으로 — 마우스를 올리거나 누르면(포커스) 뜬다 -->
        <div class="pw-flow-map">
          <span
            v-for="(st, i) in FLOW_STEPS"
            :key="st.name"
            :class="['pw-flow-box', { last: i === FLOW_STEPS.length - 1 }]"
            tabindex="0"
          >{{ st.name }}<span class="pw-flow-tip" role="tooltip">{{ st.note }}</span></span>
        </div>
      </section>
      </Teleport>
      <!-- 웹 — 절차상세 · 가이드의 장 탭(박스형, 내용 바로 위) -->
      <nav v-if="chaps.length && !editing" class="pw-chaptabs" role="tablist">
        <button
          v-for="[k, label] in chaps"
          :key="k"
          type="button"
          role="tab"
          :aria-selected="activeTab === k"
          :class="{ on: activeTab === k }"
          @click="activeTab = k"
        >{{ label }}</button>
      </nav>
      <!-- 웹 — 물건이 없을 때 알림은 탭 줄 아래(탭은 사건 카드 바로 밑, 손품조사와 같은 자리) -->
      <p v-if="webEmbed && checkable && !picked && activeTab !== 'flow'" class="pw-nopick">
        낙찰 물건이 없으면 체크할 수 없습니다 — 물건 단계를 <b>낙찰</b>로 바꿔 주세요.
      </p>
      <!-- 웹 진행절차 — 박스 탭 셋: 진행절차(일정 · 해야 할 일) · 명도분석(비용 · 리스크) · 세금분석 -->
      <nav v-if="activeTab === 'flow' && webEmbed" class="pw-chaptabs" role="tablist">
        <button v-for="[k, label] in FLOW_SUBS" :key="k" type="button" role="tab" :aria-selected="flowSub === k" :class="{ on: flowSub === k }" @click="flowSub = k">{{ label }}</button>
      </nav>
      <!-- 웹 — 물건이 없을 때 알림은 탭 줄 아래(탭은 사건 카드 바로 밑, 손품조사와 같은 자리) -->
      <p v-if="webEmbed && checkable && !picked && activeTab === 'flow'" class="pw-nopick">
        낙찰 물건이 없으면 체크할 수 없습니다 — 물건 단계를 <b>낙찰</b>로 바꿔 주세요.
      </p>
      <section v-if="activeTab === 'flow' && (flowSub === 'need' || flowSub === 'biz')" class="pw-card pw-ledger">
        <header class="pw-card-head"><h2>{{ flowSub === 'need' ? '필요경비' : '사업경비' }}<span class="pw-ledger-cap">{{ BOOK_HINT[flowSub] }}</span></h2></header>
        <div class="pw-card-body">
          <!-- 앱도 웹과 같은 내용 · 계산(확정안 기준) — WebScope 안만 웹 꼴 -->
          <WebScope><ExpenseLedger :key="`${picked?.id}-${flowSub}`" :book="flowSub" :auction-id="picked?.id ?? ''" tools :phone="appFlow" /></WebScope>
        </div>
      </section>
      <WebScope v-if="activeTab === 'flow' && (flowSub === 'evict' || flowSub === 'tax')"><PostWinMoney :key="`${picked?.id}-${flowSub}`" :auction="picked" :mode="flowSub === 'evict' ? 'evict' : 'tax'" :brief="appFlow" /></WebScope>
      <WebScope v-if="activeTab === 'flow' && flowSub === 'steps'">
      <PostWinTimeline
        :auction="picked"
        :progress="todoProgress"
        @save="(a) => store.saveAuction(a)"
        @go="goTodo"
      />
      </WebScope>
      <div v-if="popOpen" class="pw-todo-veil" @click="closePop" />
      <PostWinForms v-if="formKeys" :key="formStart + formKeys.join()" :auction="picked" :keys="formKeys" :start="formStart || undefined" @close="formKeys = null" />
      <template v-if="hasTable || popOpen">
       <div :class="popOpen ? 'pw-todo-pop' : 'pw-pass'" :role="popOpen ? 'dialog' : undefined">
       <button v-if="popOpen" type="button" class="pw-todo-pop-x" aria-label="닫기" @click="closePop">
         <svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true"><path d="M2 2l10 10M12 2 2 12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></svg>
       </button>
       <div :class="popOpen ? 'pw-todo-pop-in' : 'pw-pass'">
       <div v-for="(blk, bi) in blocks" :key="`blk-${bi}`" :class="['pw-wrap', { super: blk.super && !popOpen }]">
        <!-- 큰 제목 — 상자들을 한 울타리로 묶는다 -->
        <header v-if="blk.super && !popOpen" class="pw-super-head" @click="toggleSection(`__super-${bi}`)">
          <h2>
            <svg class="pw-h2-ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10l9-6 9 6"/><path d="M5 10v9M19 10v9M9 10v9M15 10v9M3 21h18"/></svg>
            {{ blk.super }}
          </h2>
          <img :src="chevronDownIcon" :class="['pw-chev', { up: isCollapsed(`__super-${bi}`) }]" alt="" />
        </header>
        <template v-if="popOpen || !blk.super || !isCollapsed(`__super-${bi}`)">
        <template v-for="(g, ei) in blk.groups" :key="g.key">
        <section :data-gkey="g.key" :class="['pw-card', { 'pw-flash': flashKey === g.key, 'pw-new': webEmbed && g.webOnly }]">
          <header class="pw-card-head" @click="editing || popOpen || toggleSection(g.key)">
            <span v-if="editing" class="pw-ttlwrap">
              <input v-model="g.title" class="pw-einput ttl" placeholder="제목" />
              <input v-model="g.url" class="pw-einput link ttl-link" placeholder="제목 링크 (https://…)" />
            </span>
            <h2 v-else>
              <!-- 울타리 안에서는 아이콘 대신 번호를 단다 (손품·현장과 같은 규칙) -->
              <span v-if="blk.super" class="pw-no">{{ ei + 1 }}</span>
              <template v-else>
              <!-- 제목 앞 아이콘 — 서류 열람은 문서, 첫통화·방문은 전화 -->
              <svg v-if="g.key === 'file'" class="pw-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h4"/></svg>
              <svg v-else-if="g.key === 'rule'" class="pw-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
<svg v-else-if="g.key.startsWith('ev.')" class="pw-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M9 20v-6h6v6"/></svg>
<svg v-else-if="g.key.startsWith('loan.')" class="pw-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10l9-6 9 6"/><path d="M5 10v9M19 10v9M9 10v9M15 10v9M3 21h18"/></svg>
<svg v-else-if="g.key.startsWith('biz.')" class="pw-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2M2 12h20"/></svg>
              <svg v-else-if="g.key === 'visit'" class="pw-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.2a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>
              </template>
              <a
                v-if="(g.url ?? '').trim()"
                class="pw-rowlink"
                :href="g.url"
                target="_blank"
                rel="noopener"
                @click.stop
              >{{ g.title }}<span class="pw-ext">↗</span></a>
              <template v-else>{{ g.title }}</template>
            </h2>
            <em v-if="!editing && checkable && (!g.noCheck || (g.branches?.length ?? 0) > 0)" class="pw-count">{{ doneCount(g) }}/{{ rowCount(g) }}</em>
            <!-- 바로가기 — 계산기 같은 자리를 제목줄 오른쪽에 둔다 -->
            <a
              v-for="lk in (editing ? [] : (g.links ?? []))"
              :key="lk.url"
              class="pw-golink"
              :href="lk.url"
              target="_blank"
              rel="noopener"
              :title="`${lk.label} 계산기 열기`"
              @click.stop
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 10h2M12 10h2M16 10h0M8 14h2M12 14h2M16 14h0M8 18h8"/></svg>{{ lk.label }}
            </a>
            <img v-if="!editing && !popOpen" :src="chevronDownIcon" :class="['pw-chev', { up: isCollapsed(g.key) }]" alt="" />
          </header>
          <div v-if="editing || popOpen || !isCollapsed(g.key)" class="pw-card-body">
            <textarea v-if="editing" v-model="g.note" class="pw-earea note" rows="2" placeholder="안내 한 줄" />
            <p v-else-if="g.note" class="pw-note">{{ g.note }}</p>
            <!-- 가로 띠 그림 — 날짜를 찍어 가는 길 -->
            <div v-if="!editing && g.timeline" class="pw-tl">
              <span v-if="g.timeline.chip" class="pw-chip">{{ g.timeline.chip }}</span>
              <div
                class="pw-tl-grid"
                :style="{ '--n': g.timeline.points.length, gridTemplateColumns: g.timeline.cols }"
              >
                <!-- 길 위에 얹는 쪽지 -->
                <!-- 쪽지는 그 날짜 바로 오른쪽에 — 글자 하나쯤 띄운다 -->
                <span
                  v-if="g.timeline.span"
                  class="pw-tl-span"
                  :style="{ left: colCenter(g.timeline.cols, g.timeline.points.length, g.timeline.span.from) }"
                >{{ g.timeline.span.text }}</span>
                <span
                  v-for="(pt, pi) in g.timeline.points"
                  v-show="pt.day"
                  :key="`d-${pi}`"
                  class="pw-tl-day"
                  :style="{ gridColumn: pi + 1 }"
                >{{ pt.day }}</span>
                <span class="pw-tl-line" :style="{ gridColumn: `1 / ${g.timeline.points.length + 1}` }" />
                <span
                  v-for="pi in g.timeline.points.length"
                  :key="`o-${pi}`"
                  class="pw-tl-dot"
                  :style="{ gridColumn: pi }"
                />
                <span
                  v-for="(pt, pi) in g.timeline.points"
                  :key="`l-${pi}`"
                  class="pw-tl-label"
                  :style="{ gridColumn: pi + 1 }"
                >{{ pt.label }}</span>
              </div>
            </div>
            <!-- 웹 — 명도 협상 방법: 기본(왼쪽) | 기술(오른쪽), 가운데 세로 구분선 -->
            <div :class="{ 'pw-gr-split': webEmbed && !editing && g.grid && (g.stacks ?? []).length > 0 }">
            <!-- 나란히 선 상자와 그 밑의 점 목록 -->
            <div v-if="!editing && g.grid" class="pw-gr">
              <span v-if="g.grid.chip" class="pw-gr-chip">{{ g.grid.chip }}</span>
              <div class="pw-gr-row">
                <div v-for="(col, ci) in g.grid.cols" :key="`gc-${ci}`" class="pw-gr-col">
                  <span class="pw-gr-box">{{ col.title }}</span>
                  <ul class="pw-gr-list">
                    <li v-for="(it, ii) in col.items" :key="`gi-${ci}-${ii}`">{{ it }}</li>
                  </ul>
                </div>
              </div>
            </div>
            <!-- 위에서 아래로 쌓는 상자들 -->
            <div v-for="(sk, ski) in (editing ? [] : (g.stacks ?? []))" :key="`sk-${ski}`" class="pw-gr">
              <span v-if="sk.chip" class="pw-gr-chip">{{ sk.chip }}</span>
              <div class="pw-sk-col">
                <span v-for="(it, ii) in sk.items" :key="`si-${ski}-${ii}`" class="pw-sk-item">{{ it }}</span>
              </div>
            </div>
            </div>
            <!-- 웹 — 시기별 진행내용을 두 칸으로(낙찰 당일 | 잔금 납부 전, 잔금 납부 후 1·2 | 3·4 …) -->
            <div :class="{ 'pw-br-grid': webEmbed && !editing && !popBranchOn && (g.branches ?? []).length > 1 }">
            <!-- 갈래 그림 — 번호 상자에서 할 일이 갈라진다 -->
            <div
              v-for="(br, bri) in (editing ? [] : (g.branches ?? []))"
              v-show="brShown(bri)"
              :key="`br-${bri}`"
              :class="['pw-br', { 'col-break': webEmbed && bri > 0 && /납부\s*후/.test(br.pill ?? '') && !/납부\s*후/.test(g.branches?.[bri - 1]?.pill ?? '') }]"
            >
              <!-- 때(알약)와 그 한마디 — 때도 챙길 일이라 체크를 둔다 -->
              <div v-if="br.pill" class="pw-br-head">
                <span class="pw-br-pill"><span class="pw-br-txt">{{ br.pill }}</span></span>
                <span v-if="br.head" class="pw-br-arrow" />
                <em v-if="br.head" class="pw-br-item flat">{{ br.head }}</em>
              </div>
              <div v-for="(stp, sti) in br.steps" v-show="stepShown(stp.no)" :key="`st-${bri}-${sti}`" class="pw-br-step">
                <span class="pw-br-left">
                  <em class="pw-br-no">{{ stp.no }}</em>
                  <b>{{ webLabel(stp.label) }}</b>
                </span>
                <span class="pw-br-arrow">→</span>
                <span class="pw-br-items">
                  <span
                    v-for="(it, iti) in stp.items"
                    :key="`bi-${iti}`"
                    :class="['pw-br-item', { done: isChecked(brId(g, bri, `s${stp.no}i${iti}`)) }]"
                    @click="checkable && picked && toggleCheck(brId(g, bri, `s${stp.no}i${iti}`))"
                  >
                    <span class="pw-br-txt">{{ it }}</span>
                    <input
                      v-if="checkable"
                      type="checkbox"
                      class="pw-br-box"
                      :checked="isChecked(brId(g, bri, `s${stp.no}i${iti}`))"
                      :disabled="!picked"
                      @click.stop="toggleCheck(brId(g, bri, `s${stp.no}i${iti}`))"
                    />
                  </span>
                </span>
              </div>
              <!-- 당부하는 글은 한 상자에 모아 적는다 -->
              <div v-if="(br.notes ?? []).length" class="pw-br-note">
                <p v-for="(nt, nti) in (br.notes ?? [])" :key="`bn-${bri}-${nti}`">{{ nt }}</p>
              </div>
            </div>
            </div>
            <!-- 나란히 세우는 네모들 -->
            <div v-if="!editing && g.boxes" class="pw-bx">
              <span v-if="g.boxes.chip" class="pw-chip">{{ g.boxes.chip }}</span>
              <div class="pw-bx-row">
                <template v-for="(bx, bxi) in g.boxes.items" :key="`bx-${bxi}`">
                  <span v-if="bxi > 0" class="pw-bx-arrow">▶</span>
                  <span class="pw-bx-item">{{ bx }}</span>
                </template>
              </div>
            </div>
            <!-- 차례 그림 — 네모와 화살표 (ⓘ 의 진행 순서와 같은 꼴) -->
            <div v-if="!editing && g.flow" class="pw-steps">
              <span
                v-for="(st, si2) in g.flow"
                :key="`st-${si2}`"
                :class="['pw-step', st.tone, { last: si2 === (g.flow?.length ?? 0) - 1 }]"
              >
                <em v-if="st.day">{{ st.day }}</em>{{ st.name }}
              </span>
            </div>
            <table v-if="editing || g.sections.length" :class="['pw-tbl', { edit: editing, biz: !dayKeys.has(g.key) }]">
              <colgroup>
                <col v-if="editing || hasLabels(g)" class="pw-col-label" />
                <col />
                <col v-if="editing || hasQty(g)" class="pw-col-qty" />
                <col v-if="editing || hasMemo(g)" class="pw-col-memo" />
                <col v-if="editing || (checkable && !g.noCheck)" class="pw-col-chk" />
              </colgroup>
              <tbody>
                <!-- 왼쪽 이름 칸은 그 묶음의 줄 수만큼 세로로 합친다 -->
                <template v-for="(sec, si) in g.sections" :key="si">
                  <tr
                    v-for="(r, ri) in sec.rows"
                    :key="r.id"
                    :class="['pw-row', `d${r.depth}`, { done: !editing && checkable && !g.noCheck && isChecked(r.id), first: ri === 0, flat: !editing && (!checkable || g.noCheck) }]"
                    @click="editing || !checkable || g.noCheck || toggleCheck(r.id)"
                  >
                    <td v-if="ri === 0 && (editing || hasLabels(g))" class="pw-label" :rowspan="sec.rows.length">
                      <template v-if="editing">
                        <input v-model="sec.label" class="pw-einput lbl" placeholder="이름" />
                        <span class="pw-secbtns">
                          <span class="pw-minirow">
                            <button type="button" class="pw-mini" title="묶음 올리기" @click.stop="moveSection(blk.at[ei], si, -1)">↑</button>
                            <button type="button" class="pw-mini" title="묶음 내리기" @click.stop="moveSection(blk.at[ei], si, 1)">↓</button>
                          </span>
                          <button type="button" class="pw-mini" @click.stop="addRow(blk.at[ei], si)">＋줄</button>
                          <button type="button" class="pw-mini del" @click.stop="removeSection(blk.at[ei], si)">묶음 빼기</button>
                        </span>
                      </template>
                      <!-- 갈 곳이 있는 이름은 링크로 — 누르면 그 자리로 간다 -->
                      <a
                        v-else-if="sectionView(sec).href"
                        class="pw-labellink"
                        :href="sectionView(sec).href"
                        target="_blank"
                        rel="noopener"
                        @click.stop
                      ><strong>{{ webLabel(sectionView(sec).label) }}</strong><span class="pw-ext">↗</span></a>
                      <strong v-else>{{ webLabel(sectionView(sec).label) }}</strong>
                    </td>
                    <td v-if="editing" class="pw-txt edit">
                      <textarea v-model="r.text" class="pw-earea" rows="2" placeholder="할 일" />
                      <!-- 갈 곳 — 적어 두면 그 줄이 링크가 된다 -->
                      <input v-model="r.url" class="pw-einput link" placeholder="링크 (https://…)" />
                      <label class="pw-warnchk"><input type="checkbox" v-model="r.warn" /> 빨강</label>
                    </td>
                    <td v-else :class="['pw-txt', { warn: r.warn }]">
                      <a
                        v-if="(r.url ?? '').trim()"
                        class="pw-rowlink"
                        :href="r.url"
                        target="_blank"
                        rel="noopener"
                        @click.stop
                      >{{ webLine(r.text) }}<span class="pw-ext">↗</span></a>
                      <!-- 웹 — '인터넷우체국'처럼 낱말에 걸린 링크는 그 낱말만 (앱은 그대로) -->
                      <template v-else><template v-for="(pt, pi) in (webEmbed ? textParts(webLine(r.text)) : [{ t: webLine(r.text) }])" :key="pi"><a v-if="pt.href" class="pw-wordlink" :href="pt.href" target="_blank" rel="noopener" @click.stop>{{ pt.t }}<span class="pw-ext">↗</span></a><template v-else>{{ pt.t }}</template></template><button v-if="webEmbed && FORMS_OF_ROW[r.id]" type="button" class="pw-formbtn" @click.stop="openForms(FORMS_OF_ROW[r.id], g.key)">{{ formBtnLabel(FORMS_OF_ROW[r.id], g.key) }}</button></template>
                    </td>
                    <!-- 부수 — 체크 왼쪽에 제 칸으로 -->
                    <td v-if="editing" class="pw-qty">
                      <input v-model="r.qty" class="pw-einput qty" placeholder="부수" />
                    </td>
                    <td v-else-if="hasQty(g)" class="pw-qty">{{ r.qty }}</td>
                    <!-- 비고 -->
                    <td v-if="editing" class="pw-memo">
                      <input v-model="r.memo" class="pw-einput qty" placeholder="비고" />
                    </td>
                    <td v-else-if="hasMemo(g)" class="pw-memo">{{ webLine(memoText(r.memo)) }}</td>
                    <td v-if="editing || (checkable && !g.noCheck)" class="pw-chk">
                      <template v-if="editing">
                        <button type="button" class="pw-mini" title="줄 올리기" @click.stop="moveRow(blk.at[ei], si, ri, -1)">↑</button>
                        <button type="button" class="pw-mini" title="줄 내리기" @click.stop="moveRow(blk.at[ei], si, ri, 1)">↓</button>
                        <button type="button" class="pw-mini" :title="r.depth === 0 ? '한 단 들여쓰기' : '내어쓰기'" @click.stop="bumpDepth(blk.at[ei], si, ri)">{{ r.depth === 0 ? '→' : '←' }}</button>
                        <button type="button" class="pw-mini del" title="줄 빼기" @click.stop="removeRow(blk.at[ei], si, ri)">×</button>
                      </template>
                      <input v-else type="checkbox" :checked="isChecked(r.id)" :disabled="!picked" @click.stop="toggleCheck(r.id)" />
                    </td>
                  </tr>
                </template>
              </tbody>
            </table>
            <button v-if="editing" type="button" class="pw-addsec" @click="addSection(blk.at[ei])">＋ 묶음 추가</button>
          </div>
        </section>
        </template>
        </template>
       </div>
       <!-- 창이 일부만 보일 때 — 상자 전체로 펼치기 -->
       <div v-if="popNarrowed" class="pw-todo-pop-foot"><button type="button" @click="popFull = true">전체보기 ›</button></div>
       </div>
       </div>
      </template>

      <!-- 인테리어 — 업체 비딩과 인테리어 비용, 같은 꼴의 표 두 장 -->
      <template v-else-if="activeTab === 'repair'">
        <section v-for="card in INT_CARDS" :key="card.kind" class="pw-card">
          <header class="pw-card-head">
            <h2>
              <svg class="pw-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 7l-1.5-1.5a3.5 3.5 0 0 0-5 5L3 15v6h6l4.5-4.5a3.5 3.5 0 0 0 5-5L17 10"/></svg>
              {{ card.title }}
            </h2>
          </header>
          <div class="pw-card-body">
            <div class="pw-int-tools">
              <!-- 합계는 단추와 같은 줄 왼쪽에 -->
              <span class="pw-int-sum">합계 <b>{{ money(totalOf(card.kind)) }}</b>원</span>
              <span v-if="webEmbed" class="pw-int-sync">자금관리 › 인테리어와 같은 기록입니다 — 어느 쪽에서 적어도 양쪽에 보입니다</span>
              <button type="button" class="pw-ebtn" @click="exportInterior(card.kind, card.file)">⬇ 엑셀저장</button>
              <button type="button" class="pw-ebtn on" :disabled="!picked" @click="openIntAdd(card.kind)">＋ 항목추가</button>
            </div>
            <table class="pw-int-tbl">
              <!-- 작업내용 칸을 넓게, 나머지는 조금씩 좁게 -->
              <!-- 차례는 시작·완료부터. 날짜·금액·업체 칸을 바짝 줄여
                   작업내용(23%)과 협의내용(14%)에 자리를 몰아준다 -->
              <!-- 작업내용은 여섯 글자, 협의내용은 열 글자가 한 줄에 들어가게 잡았다.
                   남는 자리를 날짜·금액·업체명에서 바짝 당겨 쓴다 -->
              <!-- 날짜를 바짝 줄여 작업내용을 완료 옆으로 당기고(다섯 글자 자리),
                   남는 몫은 협의내용에 더 준다. 넘치면 두 줄로 내려 적는다 -->
              <!-- 업체명과 연락처는 한 칸에 위아래로 — 둘 다 제 너비를 쓰려면 이 편이 낫다 -->
              <!-- 시작·완료는 '예상일정' 한 칸에 위아래로 적는다 (적을 때는 둘로 나눠 받는다) -->
              <colgroup>
                <col style="width: 15%" /><col style="width: 16%" />
                <col style="width: 28%" /><col style="width: 18%" /><col style="width: 23%" />
              </colgroup>
              <thead>
                <!-- 웹은 머리글을 눌러 정렬 -->
                <tr v-if="webEmbed">
                  <th v-for="c in ([['date', '예상일정'], ['work', '작업내용'], ['status', card.status], ['amount', `${card.amount} (VAT포함)`], ['vendor', '업체명 · 연락처']] as const)" :key="c[0]">
                    <button type="button" class="pw-sort" @click="toggleIntSort(c[0])">{{ c[1] }}<i :class="{ on: intSort.key === c[0] }">{{ intSortMark(c[0]) }}</i></button>
                  </th>
                </tr>
                <tr v-else>
                  <th>예상일정</th><th>작업내용</th><th>{{ card.status }}</th>
                  <th>{{ card.amount }}{{ '\n' }}(VAT포함)</th><th>업체명{{ '\n' }}연락처</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in rowsOf(card.kind)" :key="r.id" @click="openIntEdit(r)">
                  <td class="span">
                    <b>{{ shortDate(r.startDate || r.date || '') }}</b>
                    <small v-if="r.endDate">~ {{ shortDate(r.endDate) }}</small>
                  </td>
                  <td>{{ r.work }}</td>
                  <td>{{ r.status }}</td>
                  <td>{{ money(r.amountWithVat) }}</td>
                  <td class="vend">
                    <b>{{ r.vendor }}</b>
                    <small v-if="r.phone">{{ formatPhone(r.phone) }}</small>
                  </td>
                </tr>
                <tr v-if="rowsOf(card.kind).length === 0">
                  <td colspan="5" class="pw-int-empty">
                    <template v-if="picked">적어 둔 줄이 없습니다. 위의 ＋ 항목추가를 누르세요.</template>
                    <template v-else>먼저 위에서 물건을 고르세요.</template>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>

      <!-- 매도·임대 — 중개 의뢰 현황과 직거래, 같은 꼴의 표 두 장 -->
      <template v-else-if="activeTab === 'sell' || (activeTab === 'flow' && flowSub === 'sell')">
        <section v-for="card in SELL_CARDS" :key="card.key" class="pw-card">
          <header class="pw-card-head">
            <h2>
              <svg class="pw-h2-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18M5 21V8l7-5 7 5v13"/><path d="M9 21v-6h6v6"/></svg>
              {{ card.title }}
            </h2>
            <!-- 바로가기 -->
            <a
              v-for="lk in (card.links ?? [])"
              :key="lk.url"
              class="pw-golink"
              :href="lk.url"
              target="_blank"
              rel="noopener"
              :title="`${lk.label} 열기`"
              @click.stop
            >
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6M10 14 21 3"/></svg>{{ lk.label }}
            </a>
            <!-- 업체 더하기 — 화면을 옮기지 않고 팝업으로 연다 -->
            <button
              v-if="card.mode === 'agency'"
              type="button"
              class="pw-golink"
              title="중개업체 관리"
              @click.stop="agencyBookOpen = true"
            >
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>업체
            </button>
            <span class="pw-rowstep">
              <span class="lab">행</span>
              <button type="button" aria-label="행 삭제" :disabled="!picked || sellRowsOf(card.key).length <= SELL_ROW_MIN" @click="removeLastSellRow(card.key)">−</button>
              <button type="button" aria-label="행 추가" :disabled="!picked" @click="addSellRow(card.key)">＋</button>
            </span>
          </header>
          <div class="pw-card-body">
            <p v-if="!picked" class="pw-empty">먼저 위에서 물건을 고르세요.</p>
            <SellStatusTable
              v-else
              :rows="sellRowsOf(card.key)"
              :mode="card.mode"
              :min-rows="SELL_ROW_MIN"
              @change="persistSell"
              @remove="(i: number) => removeSellRow(card.key, i)"
            />
          </div>
        </section>
      </template>

      <!-- 가이드 › 세금 — 자금관리 세금신고에 있던 '세금 안내'(설명은 가이드, 기록 · 계산은 자금관리) -->
      <TaxPage v-else-if="activeTab === 'gtax'" embedded guide-only />
      <section v-else-if="activeTab !== 'flow'" class="pw-card">
        <header class="pw-card-head" @click="toggleSection(activeTab)">
          <h2>{{ current().label }}</h2>
          <img :src="chevronDownIcon" :class="['pw-chev', { up: isCollapsed(activeTab) }]" alt="" />
        </header>
        <div v-if="!isCollapsed(activeTab)" class="pw-card-body">
          <p class="pw-note">{{ current().desc }}</p>
          <p class="pw-empty">아직 준비 중입니다.</p>
        </div>
      </section>
    </div>

    <!-- 인테리어 비용 적기 -->
    <template v-if="intOpen">
      <div class="pw-modal-veil" @click="intOpen = false" />
      <div class="pw-modal" @click.stop>
        <header class="pw-modal-head">
          <strong>항목 편집<em class="pw-modal-sub">{{ intDraft.kind === 'bid' ? '업체비딩' : '인테리어 현황' }}</em></strong>
          <button type="button" class="pw-flow-close" aria-label="닫기" @click="intOpen = false">×</button>
        </header>
        <!-- 적는 차례는 표의 칸 차례와 같다 -->
        <label class="pw-fld"><small>시작</small><input v-model="intDraft.startDate" type="date" class="pw-einput" /></label>
        <label class="pw-fld"><small>완료</small><input v-model="intDraft.endDate" type="date" class="pw-einput" /></label>
        <label class="pw-fld"><small>작업내용</small><input v-model="intDraft.work" class="pw-einput" placeholder="도배 · 바닥 · 싱크대 …" /></label>
        <!-- 비딩에서는 협의한 말을 그대로 적고, 비용에서는 현황을 고른다 -->
        <label v-if="intDraft.kind === 'bid'" class="pw-fld">
          <small>협의내용</small>
          <input v-model="intDraft.status" class="pw-einput" placeholder="협의한 내용" />
        </label>
        <label v-else class="pw-fld"><small>현황</small>
          <select v-model="intDraft.status" class="pw-einput">
            <option v-for="st in INT_STATUS" :key="st" :value="st">{{ st }}</option>
          </select>
        </label>
        <label class="pw-fld">
          <small>{{ intDraft.kind === 'bid' ? '견적' : '비용' }} (VAT 포함)</small>
          <!-- 적는 동안에도 천 단위 쉼표가 보인다 -->
          <FormattedNumberInput
            v-model="intDraft.amountWithVat"
            live-group
            align="left"
            placeholder="0"
            class="pw-einput"
          />
        </label>
        <label class="pw-fld"><small>업체명</small><input v-model="intDraft.vendor" class="pw-einput" placeholder="업체 이름" /></label>
        <!-- 하이픈은 적는 대로 저절로 끼워진다 -->
        <label class="pw-fld"><small>연락처</small>
          <input
            :value="intDraft.phone"
            class="pw-einput"
            inputmode="tel"
            placeholder="010-0000-0000"
            @input="intDraft.phone = formatPhone(($event.target as HTMLInputElement).value)"
          />
        </label>
        <label class="pw-fld"><small>비고</small><input v-model="intDraft.note" class="pw-einput" /></label>
        <div class="pw-modal-foot">
          <button v-if="intDraft.id" type="button" class="pw-ebtn del" @click="removeInt">지우기</button>
          <button type="button" class="pw-ebtn" @click="intOpen = false">취소</button>
          <button type="button" class="pw-ebtn on" @click="saveInt">저장</button>
        </div>
      </div>
    </template>

    <AgencyBookModal :open="agencyBookOpen" @close="agencyBookOpen = false" />
    <AppMobileBottomNav active="post-win" />
    <AppToast :visible="!!toastText" :text="toastText" :tone="toastTone" />
  </section>
</template>

<style scoped>
/* 위는 붙박이, 아래만 구른다 — 자금관리(.fin-shell)와 같은 짜임 */
.pw-shell {
  position: fixed; inset: 0;
  display: flex; flex-direction: column;
  background: #dcdee3;
  overflow: hidden;
}
.pw-fixed-top {
  flex: 0 0 auto; position: relative; z-index: 20; background: #dcdee3;
  box-shadow: 0 2px 6px rgba(17, 24, 39, 0.06);
}
/* 탭을 옮길 때 내용이 짧게 떠오르며 바뀐다 — 톡 끊기는 느낌을 없앤다 */
@keyframes pw-rise {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: none; }
}
.pw-body { animation: pw-rise .16s ease-out; }
@media (prefers-reduced-motion: reduce) {
  .pw-body { animation: none; }
}
.pw-body {
  flex: 1 1 auto; overflow-y: auto;
  /* 좌우 여백 8px — 위 사건 카드(낙찰목록 띠)와 끝선을 한 줄로 맞춘다 */
  padding: 10px 8px 96px;
  /* 카드 사이 틈은 권리분석(.adp-body)과 같이 8px */
  display: flex; flex-direction: column; gap: 8px;
  -webkit-overflow-scrolling: touch;
}

/* 제목·탭 줄 — 물건상세의 고정줄(.adp-sticky-head)과 같은 꼴:
   흰 바탕(제목·탭) → 블루그레이 띠(물건 카드) → 진한 회색 6px → 본문 */
.pw-header { background: #fff; }
/* 제목 — 자금관리·물건상세와 같은 크기·같은 여백 */
.pw-page-title {
  margin: 0; padding: 9px 14px 7px;
  display: flex; align-items: center; gap: 4px;
  font-size: 20px; font-weight: 800; color: #111827;
  border-bottom: 1px solid #e5e7eb;
}
.pw-nopick {
  margin: 0; padding: 7px 14px;
  background: #fff7ed; border-top: 1px solid #fde4c8; border-bottom: 1px solid #fde4c8;
  font-size: 11.5px; font-weight: 600; color: #b45309;
}
.pw-nopick b { font-weight: 800; }
.pw-tabs {
  display: grid; grid-template-columns: repeat(6, minmax(0, 1fr));
  background: #fff;
}
.pw-tab {
  /* 다섯 탭 모두 한 줄로 — 글자를 줄이지 않고 자간을 좁힌다 */
  overflow: hidden; white-space: nowrap; line-height: 1.25;
  border: none; background: transparent;
  padding: 9px 0 14px; min-width: 0;
  font-family: inherit; font-size: 12.5px; font-weight: 700; color: #111827;
  letter-spacing: -0.7px; text-align: center; cursor: pointer;
  position: relative;
}
/* 선택 — 글자는 검정 그대로, 아래에 곧은 막대 하나 */
.pw-tab.active::after {
  content: '';
  position: absolute; left: 8%; right: 8%; bottom: 0;
  height: 3px; background: #2a5fbf; border-radius: 2px;
}

/* 물건 카드 — 자금관리의 낙찰·매도 카드와 같은 꼴. 돈 이야기는 넣지 않는다 */
/* 고정 박스 — 물건상세의 주소줄(.adp-prop-head)처럼 한 가지 블루그레이 띠다.
   카드와 둘레가 같은 색이라 색이 끊기는 자투리가 없다.
   오른쪽 끝에는 전체 접기 단추가 선다 */
.pw-objwrap {
  position: relative; padding: 7px 8px 8px;
  background: #f1f3f7; border-bottom: 6px solid #dcdee3;
  /* 접기 단추는 둘째 줄(주소 줄) 오른쪽에 선다 — 물건상세와 같은 자리 */
  display: flex; align-items: flex-end; gap: 6px;
}
.pw-objwrap > .pw-obj { flex: 1 1 auto; min-width: 0; }
.pw-obj {
  border: none; border-radius: 10px; padding: 2px 2px 3px;
  background: transparent;
}
.pw-obj:active { background: #e7ebf2; border-radius: 8px; }
.pw-obj.empty {
  margin: 0; text-align: center; color: #9ca3af; font-size: 12.5px; font-weight: 600; cursor: default;
}
/* 카드 안의 글자는 한 크기로 쓴다 */
.pw-obj .top,
.pw-obj .addrline { font-size: 12.5px; }
.pw-obj .top { margin: 0; display: flex; align-items: center; gap: 7px; }
/* 펼칠 물건이 없을 때 — 누를 수는 있되 한 발 물러나 보인다 */
.pw-objpick.off { opacity: 0.5; }
/* 낙찰목록 단추 — 이것만 목록을 편다 */
.pw-objctrl { flex: 0 0 auto; display: flex; align-items: center; gap: 6px; }
.pw-objpick {
  flex: 0 0 auto;
  display: inline-flex; align-items: center; gap: 1px;
  height: 26px; padding: 0 5px 0 8px;
  border: 1px solid #c7d0de; border-radius: 7px; background: #fff;
  font-family: inherit; font-size: 11px; font-weight: 700; color: #475467; cursor: pointer;
}
.pw-objpick:active { background: #eef2f8; }
.pw-obj .pd { display: inline-flex; align-items: baseline; gap: 5px; }
.pw-obj .pd em { font-style: normal; font-size: 12.5px; font-weight: 500; color: #111827; }
.pw-obj .pd b { font-size: 12.5px; font-weight: 500; color: #111827; white-space: nowrap; }
.pw-obj .case { font-size: 12.5px; font-weight: 600; color: #2b6df3; white-space: nowrap; }
.pw-obj .court { font-size: 12.5px; font-weight: 500; color: #374151; white-space: nowrap; }
.pw-obj .dept { font-size: 12.5px; font-weight: 500; color: #6b7280; white-space: nowrap; }
.pw-obj .tel { font-size: 12.5px; font-weight: 600; color: #2b6df3; text-decoration: none; white-space: nowrap; }
/* 두 줄의 막대기가 같은 세로선에 서도록 앞 칸의 폭을 못 박는다 */
/* 두 줄의 막대기가 같은 세로선에 서도록 앞 칸의 폭을 못 박는다.
   주소가 길어질 수 있어 될 수 있는 대로 좁게 잡는다 */
.pw-obj .lead { flex: 0 0 94px; min-width: 0; }
/* 칸을 가르는 세로 막대기 */
.pw-obj .bar {
  flex: 0 0 auto; width: 1px; height: 11px; background: #d4dae4; margin: 0 1px;
}
/* 둘째 줄 — 낙찰일 | 주소 */
.pw-obj .addrline {
  margin: 4px 0 0; display: flex; align-items: center; gap: 7px; min-width: 0;
}
.pw-obj .addr {
  min-width: 0; font-size: 12.5px; font-weight: 600; color: #374151;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.pw-obj-chev { width: 18px; height: 18px; object-fit: contain; transition: transform 0.2s; }
.pw-obj-chev.up { transform: rotate(180deg); }
/* 고른 물건을 바꿀 때만 펼친다 — 밑의 표를 밀지 않도록 떠 있게 둔다 */
.pw-objveil { position: fixed; inset: 0; z-index: 30; }
.pw-objlist {
  position: absolute; left: 8px; right: 8px; top: calc(100% - 4px); z-index: 31;
  max-height: 46vh; overflow-y: auto;
  display: flex; flex-direction: column; gap: 6px;
  padding: 6px; border-radius: 12px; background: #fff;
  border: 1px solid #dde3ee; box-shadow: 0 10px 24px rgba(17, 24, 39, 0.16);
}
.pw-objlist .pw-obj {
  border: 1px solid #dde3ee; background: #fff; padding: 7px 9px 8px; cursor: pointer;
}
.pw-obj.row.on { border-color: #2b6df3; background: #f5f8ff; }

/* 한 울타리 — 큰 제목 아래 상자들을 담는다. 묶을 제목이 없으면
   울타리는 없는 셈 치고(display: contents) 상자들이 그대로 선다.
   꼴은 손품·현장과 같다: 바깥은 흰 큰 상자, 안쪽 상자는 테두리로 가른다 */
.pw-wrap { display: contents; }
.pw-wrap.super {
  display: flex; flex-direction: column; gap: 8px;
  background: #fff; border-radius: 8px; padding: 0 8px 8px;
}
.pw-super-head {
  display: flex; align-items: center; gap: 8px;
  padding: 9px 4px 8px; cursor: pointer;
}
.pw-super-head h2 {
  margin: 0 auto 0 0; font-size: 15.3px; font-weight: 800; color: #111827;
  display: inline-flex; align-items: center; gap: 6px; min-width: 0;
}
/* 울타리 안 상자 제목 — 손품조사의 안쪽 상자와 같은 치수로 한 단 작게 */
.pw-wrap.super .pw-card-head h2 { font-size: 12.5px; font-weight: 700; }
.pw-wrap.super .pw-card-head { min-height: 28px; padding: 4px 4px 3px; }

/* 안쪽 상자 — 손품조사의 .adp-survey-block 과 같은 꼴 */
.pw-wrap.super .pw-card {
  background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px;
  padding: 0 8px 8px;
}

/* 카드 — 물건상세(.adp-card)와 같은 꼴 */
.pw-card { flex: 0 0 auto; background: #fff; border-radius: 8px; padding: 0 8px 7px; }
/* 제목줄 — 표와의 사이를 너무 빡빡하지 않게 한 뼘 줄인다 (글자 크기는 그대로) */
.pw-card-head {
  display: flex; align-items: center; gap: 8px;
  padding: 6px 4px 5px; min-height: 34px; box-sizing: border-box; cursor: pointer;
}
.pw-card-head h2 {
  /* 제목이 왼쪽을 밀고, 센 개수와 접기 꺾쇠는 오른쪽 끝에 선다 */
  margin: 0 auto 0 0; font-size: 15.3px; font-weight: 800; color: #111827;
  display: inline-flex; align-items: center; gap: 5px; min-width: 0;
}
.pw-h2-ico { flex: 0 0 auto; color: #2a5fbf; }
/* 울타리 안 상자의 번호 — 손품조사의 작은 동그라미와 같은 꼴 */
.pw-no {
  flex: 0 0 auto; width: 17px; height: 17px; border-radius: 50%;
  background: #e0eaff; color: #2b6df3;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 10.5px; font-weight: 800;
}
/* 제목줄 바로가기 */
.pw-golink {
  flex: 0 0 auto; display: inline-flex; align-items: center; gap: 3px;
  height: 22px; padding: 0 7px;
  border: 1px solid #c7d7f8; border-radius: 7px; background: #fff;
  font-size: 10.5px; font-weight: 700; color: #2b6df3; text-decoration: none; white-space: nowrap;
}
.pw-golink:active { background: #eef4ff; }
.pw-count { font-style: normal; font-size: 11.5px; font-weight: 800; color: #2b6df3; }
.pw-chev { width: 22px; height: 22px; object-fit: contain; transition: transform 0.2s; }
.pw-chev.up { transform: rotate(180deg); }
/* 안내 한 줄 — 파란 상자로 둔다. 왜 하는 일인지가 중요해서다
   (권리분석의 .adp-rcase-banner 와 같은 꼴) */
.pw-note {
  margin: 0 0 6px; padding: 7px 10px;
  background: #eaf1ff; border-radius: 8px;
  font-size: 12.5px; font-weight: 500; color: #1d4ed8; line-height: 1.5;
}

/* 가로 띠 그림 — 쪽지 · 날짜 · 길 · 이름 네 켜로 쌓는다 */
/* 쪽지 — 가로를 꽉 채우는 연파랑 막대 */
.pw-chip {
  display: block; margin: 2px 0 10px;
  border-radius: 8px; background: #eaf0ff;
  padding: 8px 12px; font-size: 12.5px; font-weight: 500; color: #3850c2;
  line-height: 1.4;
}
.pw-tl { margin-bottom: 4px; }
.pw-tl-grid {
  position: relative;
  display: grid; grid-template-columns: repeat(var(--n), 1fr);
  grid-template-rows: auto 16px auto;
  align-items: center; row-gap: 7px;
  padding: 2px 2px 8px;
}
/* 쪽지는 날짜와 같은 줄, 그 날짜 오른쪽에 글자 하나쯤 띄워 붙는다
   (left 는 그 칸의 가운데 — 거기서 날짜 반쪽과 틈만큼 더 민다) */
.pw-tl-span {
  position: absolute; top: 2px; transform: translateX(34px);
  background: #f7e8ec; border-radius: 5px; padding: 3px 9px;
  font-size: 11px; font-weight: 700; color: #6b4a55; white-space: nowrap;
}
.pw-tl-day {
  grid-row: 1; justify-self: center;
  background: #fff6a8; border-radius: 4px; padding: 2px 7px;
  font-size: 11.5px; font-weight: 800; color: #7a5f00; white-space: nowrap;
}
/* 길 — 가로줄 하나에 끝에 화살촉 */
.pw-tl-line {
  grid-row: 2; align-self: center; height: 2px; background: #c9d3e3; position: relative;
}
.pw-tl-line::after {
  content: ''; position: absolute; right: -1px; top: 50%; transform: translateY(-50%);
  border-left: 7px solid #c9d3e3; border-top: 4px solid transparent; border-bottom: 4px solid transparent;
}
.pw-tl-dot {
  grid-row: 2; justify-self: center; align-self: center;
  width: 10px; height: 10px; border-radius: 50%; background: #9aa6bb; z-index: 1;
}
.pw-tl-label {
  grid-row: 3; justify-self: center; text-align: center;
  font-size: 12.5px; font-weight: 600; color: #1f2937; line-height: 1.35;
  white-space: pre-line; word-break: keep-all; padding: 0 2px;
}

/* 나란히 선 상자 — 분홍 머리 아래 세 칸 */
.pw-gr { margin-bottom: 10px; }
.pw-gr-chip {
  display: block; width: 62%; max-width: 230px; margin: 2px 0 10px;
  border: 1px solid #e2c3ca; border-radius: 4px; background: #f7e8ec;
  padding: 6px 10px; text-align: center;
  font-size: 12.5px; font-weight: 700; color: #1f2937;
}
.pw-gr-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; align-items: start; }
.pw-gr-col { display: flex; flex-direction: column; gap: 7px; min-width: 0; }
.pw-gr-box {
  display: flex; align-items: center; justify-content: center;
  min-height: 62px; padding: 8px 6px;
  border: 1px solid #c9d3e3; border-radius: 4px; background: #eef2fb;
  font-size: 12px; font-weight: 700; color: #1f2937; line-height: 1.35;
  text-align: center; white-space: pre-line; word-break: keep-all;
}
.pw-gr-list { margin: 0; padding: 0 0 0 14px; }
.pw-gr-list li {
  font-size: 11.5px; font-weight: 600; color: #374151; line-height: 1.5;
  word-break: keep-all;
}

/* 위에서 아래로 쌓는 상자들 */
.pw-sk-col { display: flex; flex-direction: column; gap: 7px; }
.pw-sk-item {
  display: flex; align-items: center; justify-content: center;
  min-height: 34px; padding: 7px 8px;
  border: 1px solid #c9d3e3; border-radius: 4px; background: #fff;
  font-size: 12px; font-weight: 600; color: #1f2937; line-height: 1.35;
  text-align: center; word-break: keep-all;
}

/* 갈래 그림 */
.pw-br { margin-bottom: 10px; }
/* 때 줄 — 알약과 한마디를 번호 상자와 같은 칸에 맞춰 세운다 */
.pw-br-head {
  display: grid; grid-template-columns: 114px 12px 1fr; gap: 6px;
  align-items: center; margin-bottom: 12px;
}
.pw-br-head .pw-br-item { align-self: stretch; display: flex; align-items: center; }
/* 때 표시 — 둥근 알약이 아니라 네모 상자 */
.pw-br-pill {
  display: flex; align-items: center; justify-content: center; gap: 7px; margin: 0;
  align-self: stretch; min-height: 34px;
  border: 1px solid #c9d3e3; border-radius: 4px; background: #eef2fb;
  padding: 5px 7px; text-align: center;
  font-size: 12.5px; font-weight: 700; color: #1f2937; word-break: keep-all;
}
.pw-br-pill .pw-br-txt { flex: 1 1 auto; min-width: 0; }
.pw-br-step {
  display: grid; grid-template-columns: 114px 12px 1fr; gap: 6px;
  align-items: center; margin-bottom: 10px;
}
/* 번호는 글 왼쪽에 한 줄로 */
.pw-br-left {
  align-self: stretch;
  display: flex; align-items: center; gap: 6px;
  border: 1px solid #c9d3e3; border-radius: 4px; background: #f3f4f6;
  padding: 8px 6px; text-align: left;
}
.pw-br-left b {
  flex: 1 1 auto; min-width: 0;
  font-size: 11.5px; font-weight: 700; color: #1f2937; line-height: 1.35;
  white-space: pre-line; word-break: keep-all;
}
.pw-br-no {
  flex: 0 0 auto;
  font-style: normal; background: #fff6a8; border-radius: 3px;
  padding: 0 6px; font-size: 11px; font-weight: 800; color: #7a5f00;
}
.pw-br-arrow { justify-self: center; font-size: 13px; color: #9aa6bb; }
.pw-br-items { display: flex; flex-direction: column; gap: 6px; }
/* 오른쪽 할 일 줄 — 글은 왼쪽으로 들여 쓰고 체크는 오른쪽 끝에 둔다 */
.pw-br-item {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-style: normal;
  border: 1px solid #c9d3e3; border-radius: 4px; background: #fff;
  padding: 7px 6px 7px 10px; text-align: left; cursor: pointer;
  font-size: 11.5px; font-weight: 600; color: #1f2937; line-height: 1.35; word-break: keep-all;
}
.pw-br-item .pw-br-txt { flex: 1 1 auto; min-width: 0; }
/* 때 줄의 한마디는 체크하지 않는 글 — 아래 할 일 줄과 같이 왼쪽에서 시작한다 */
.pw-br-item.flat { justify-content: flex-start; text-align: left; padding: 7px 6px 7px 10px; cursor: default; }
/* 체크 칸 — 표의 체크와 같은 크기 */
.pw-br-box {
  flex: 0 0 auto; width: 13px; height: 13px; margin: 0;
  accent-color: #2f6df6; cursor: pointer;
}
.pw-br-box:disabled { cursor: default; opacity: .45; }
.pw-br-item.done .pw-br-txt { color: #9aa6bb; text-decoration: line-through; }
/* 당부하는 글은 한 상자에 모아 왼쪽으로 들여 쓴다 */
.pw-br-note {
  margin: 6px 0 0; padding: 9px 10px 9px 14px; text-align: left;
  border: 1px solid #bfe3c6; border-radius: 4px; background: #e7f6ea;
  font-size: 12px; font-weight: 700; color: #1f6b32; line-height: 1.4;
}
.pw-br-note p { margin: 0; }
.pw-br-note p + p { margin-top: 4px; }

/* 나란히 세우는 네모 상자들 */
.pw-bx { margin-bottom: 8px; }
/* 셋으로 고르게 나눠 가로를 채우고, 사이에 화살표를 둔다 */
.pw-bx-row { display: flex; align-items: center; gap: 5px; }
.pw-bx-row .pw-bx-item { flex: 1 1 0; min-width: 0; }
.pw-bx-arrow { flex: 0 0 auto; font-size: 10px; color: #9aa6bb; }
.pw-bx-item {
  display: flex; align-items: center; justify-content: center;
  min-height: 34px; padding: 5px 8px;
  border: 1px solid #c9d3e3; border-radius: 4px; background: #eef2fb;
  font-size: 12px; font-weight: 700; color: #1f2937; line-height: 1.35;
  text-align: center; word-break: keep-all;
}

/* 차례 그림 — 한 줄에 셋씩, 네모는 모두 같은 크기 */
.pw-steps {
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px 14px;
  margin: 2px 0 10px;
}
.pw-step {
  position: relative;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  min-height: 48px; padding: 5px 4px;
  border: 1.5px solid #2b6df3; border-radius: 8px; background: #f4f7ff;
  font-size: 11.5px; font-weight: 700; line-height: 1.25; color: #1d3d75;
  text-align: center; white-space: pre-line; word-break: keep-all;
}
.pw-step em {
  font-style: normal; font-size: 9.5px; font-weight: 800; color: #2b6df3; margin-bottom: 2px;
}
.pw-step.warn { border-color: #e0574a; background: #fdf1ef; color: #8c2f24; }
.pw-step.warn em { color: #e0574a; }
.pw-step.end { border-color: #12a471; background: #effaf5; color: #0f7a5c; }
/* 네모 사이 화살표 — 줄 끝과 마지막 네모 뒤에는 두지 않는다 */
.pw-step:not(:nth-child(3n)):not(.last)::after {
  content: '▶';
  position: absolute; right: -12px; top: 50%; transform: translateY(-50%);
  font-size: 9px; color: #9aa6bb;
}

/* 체크리스트 표 — 테두리와 모서리는 물건상세의 표(.adp-table)와 같다.
   radius 가 먹으려면 border-collapse 가 separate 여야 한다 */
.pw-tbl {
  width: 100%; table-layout: fixed;
  border-collapse: separate; border-spacing: 0;
  background: #fff;
  /* 분홍 칸 위에서도 선이 보이게 한 단 진한 회색을 쓴다 */
  border: 1px solid #d0d5dd; border-radius: 8px;
  /* 이름 칸이 여러 줄에 걸치면(rowspan) 마지막 줄의 첫 칸이 아니라서
     아래 모서리 규칙이 닿지 않는다 — 표 자체로 잘라내 네 모서리를 지킨다 */
  overflow: hidden;
}
/* 칸 사이 선은 '위쪽'에 긋는다(첫 줄은 없음) — 웹 공통 표(.it-table)와 같은 방식.
   아래쪽에 그으면 여러 줄을 묶은 이름 칸(rowspan)이 마지막 묶음일 때 그 칸만
   '마지막 줄'로 안 잡혀 표 테두리 위에 선이 한 번 더 겹친다(왼쪽 아래 두 줄) */
.pw-tbl > tbody > tr > td { border-top: 1px solid #d0d5dd; }
.pw-tbl > tbody > tr:first-child > td { border-top: 0; }
/* 네 모서리 — 배경이 모서리를 따라 깎이게 한다 */
.pw-tbl > tbody:first-of-type > tr:first-child > :first-child { border-top-left-radius: 8px; }
.pw-tbl > tbody:first-of-type > tr:first-child > :last-child { border-top-right-radius: 8px; }
.pw-tbl > tbody:last-of-type > tr:last-child > :first-child { border-bottom-left-radius: 8px; }
.pw-tbl > tbody:last-of-type > tr:last-child > :last-child { border-bottom-right-radius: 8px; }
/* 이름 칸 — 글자 크기는 그대로 두고 폭만 좁게.
   좁혀야 오른쪽 글('매매사업자등록증명원' 같은 긴 이름)이 한 줄에 선다 */
.pw-col-label { width: 78px; }
/* 사업자등록 쪽은 이름이 짧아 한 뼘 더 좁게 */
.pw-tbl.biz .pw-col-label { width: 77px; }
/* 부수는 '각 1부' 까지라 좁혀도 되고, 비고는 '유효기간 한 달'(한글 일곱 자)이
   한 줄에 들어가야 해서 그만큼 넓힌다 */
.pw-col-qty { width: 34px; }
.pw-col-memo { width: 92px; }
.pw-col-chk { width: 34px; }
/* 부수 — 가운데로 맞춰 줄마다 눈이 멎는 자리를 같게 한다 */
.pw-qty {
  /* 칸 한가운데보다 한 글자쯤 왼쪽에 — 오른쪽 비고와 너무 붙어 보였다 */
  text-align: center; padding-right: 13px !important;
  font-size: 11.5px; font-weight: 600; color: #4b5563;
  white-space: nowrap;
}
/* 링크가 걸린 줄 */
.pw-rowlink { color: #2b6df3; text-decoration: underline; }
.pw-einput.link { height: 24px; margin-top: 3px; font-size: 11px; color: #2b6df3; }
/* 비고 — 부수 오른쪽, 작은 글씨로 */
.pw-memo { font-size: 11px; line-height: 1.35; color: #6b7280; white-space: pre-line; }
.pw-einput.qty { height: 24px; padding: 0 4px; font-size: 11px; text-align: center; }
.pw-tbl.edit .pw-col-chk { width: 44px; }
.pw-tbl.edit .pw-col-qty { width: 60px; }
.pw-tbl.edit .pw-col-memo { width: 96px; }
.pw-minirow { display: flex; gap: 3px; }
.pw-minirow .pw-mini { flex: 1 1 0; }
/* 이름 칸 — 분홍 바탕, 글은 가로·세로 모두 가운데 (설명 칸만 왼쪽) */
.pw-row td.pw-label,
.pw-label {
  background: #fde7e7; text-align: center; vertical-align: middle;
  color: #111827; font-weight: 700;
  border-right: 1px solid #d0d5dd;
  padding: 6px 6px !important;
}
/* 이름에 넣은 줄 내림은 그대로 보이고, 낱말 가운데서는 끊기지 않는다 */
.pw-label strong { font-size: 12px; line-height: 1.35; white-space: pre-line; word-break: keep-all; }
/* 갈 곳이 있는 이름 — 파랗게, 뒤에 작은 화살표 */
/* 줄 내림이 있는 이름이라 inline 으로 둔다 — ↗ 가 마지막 글자 뒤에 붙는다 */
.pw-labellink { color: #2b6df3; text-decoration: none; display: inline; }
.pw-labellink strong { font-size: 12px; line-height: 1.35; white-space: pre-line; word-break: keep-all; text-decoration: underline; }
.pw-ext { font-size: 9.5px; margin-left: 2px; }
.pw-row { cursor: pointer; }
.pw-row.flat { cursor: default; }
.pw-row.flat:hover { background: transparent; }
.pw-row:hover { background: #f7f9fd; }
/* 줄 높이 — 글자는 그대로 두고 위아래 여백만 줄인다.
   칸 안의 글은 세로 가운데에 앉는다 */
.pw-row td { padding: 6px 6px; vertical-align: middle; }
.pw-chk { width: 34px; text-align: center; }
.pw-chk input { width: 16px; height: 16px; accent-color: #2b6df3; cursor: pointer; }
.pw-chk input:disabled { cursor: not-allowed; opacity: 0.45; }
/* 편집에서 넣은 줄 내림이 그대로 보이게 한다 */
.pw-txt { font-size: 12.5px; line-height: 1.4; white-space: pre-line; padding: 6px 10px 6px 12px !important; }
.pw-row td.pw-txt { font-weight: 400; color: #374151; }
/* 묶음 안에 딸린 말은 한 단 들여쓴다 */
.pw-row.d1 .pw-txt { padding-left: 24px !important; color: #4b5563; }
.pw-row td.pw-txt.warn { color: #e0574a; }
.pw-row.done .pw-txt { color: #9ca3af; text-decoration: line-through; }

/* 낙찰 후 진행 순서 — 명도 탭 맨 위 상자 */
.pw-flow-close {
  margin-left: auto; border: none; background: transparent; cursor: pointer;
  font-size: 18px; line-height: 1; color: #9ca3af; padding: 0 2px;
}
/* 차례 그림 — 한 줄에 넷씩, 네모는 모두 같은 크기 */
.pw-flow-map {
  display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px 14px;
  padding: 8px 2px 12px; border-bottom: 1px solid #eef1f6;
}
.pw-flow-box {
  position: relative;
  display: flex; align-items: center; justify-content: center;
  min-height: 46px; padding: 5px 4px;
  border: 1.5px solid #2b6df3; border-radius: 8px; background: #f4f7ff;
  font-size: 11.5px; font-weight: 700; line-height: 1.25; color: #1d3d75;
  text-align: center; white-space: pre-line; word-break: keep-all;
}
/* 네모 사이 화살표 — 줄 끝과 마지막 네모 뒤에는 두지 않는다 */
.pw-flow-box:not(:nth-child(4n)):not(.last)::after {
  content: '▶';
  position: absolute; right: -12px; top: 50%; transform: translateY(-50%);
  font-size: 9px; color: #9aa6bb;
}
/* 낙찰당일 탭 '낙찰 후 진행 순서' 상자 — 단계 상자를 누르면 설명 말풍선 (웹 모양은 selected.html 에서 따로) */
.pw-flowcard-head { cursor: default; }
.pw-flowcard .pw-flow-map { border-bottom: 0; padding: 4px 4px 8px; }
.pw-flowcard .pw-flow-box { cursor: pointer; outline: none; }
.pw-flowcard .pw-flow-box:focus { background: #e3ebff; }
.pw-flow-tip {
  display: none; position: absolute; top: calc(100% + 6px); left: 50%; transform: translateX(-50%); z-index: 5;
  width: max-content; max-width: 220px; padding: 7px 10px; border-radius: 8px;
  background: #1f2937; color: #fff; font-size: 12.5px; font-weight: 500; line-height: 1.45;
  text-align: left; white-space: normal; box-shadow: 0 6px 16px rgba(17, 24, 39, 0.2); pointer-events: none;
}
.pw-flow-box:focus .pw-flow-tip { display: block; }
/* 줄 양끝 상자는 말풍선을 끝에 맞춰 화면 밖으로 안 나가게 (한 줄 넷) */
.pw-flowcard:not(.web) .pw-flow-box:nth-child(4n+1) .pw-flow-tip { left: 0; transform: none; }
.pw-flowcard:not(.web) .pw-flow-box:nth-child(4n) .pw-flow-tip { left: auto; right: 0; transform: none; }

/* 행 더하기·빼기 — 물건상세의 단계 단추와 같은 꼴 */
/* 행 더하기·빼기 — 물건상세(.adp-mkt-step)와 같은 알약 하나 */
.pw-rowstep {
  display: inline-flex; align-items: center; gap: 2px;
  border: 1px solid #d5dbe6; border-radius: 999px; background: #fff; padding: 1px 4px 1px 7px;
}
.pw-card-head .pw-golink + .pw-golink { margin-left: 4px; }
.pw-card-head .pw-golink:first-of-type { margin-left: auto; }
.pw-card-head .pw-golink + .pw-rowstep { margin-left: 6px; }
.pw-card-head h2 + .pw-rowstep { margin-left: auto; }
.pw-rowstep .lab { font-size: 11px; font-weight: 700; color: #6b7280; margin-right: 1px; }
.pw-rowstep button {
  border: none; background: transparent; cursor: pointer;
  width: 20px; height: 20px; padding: 0; line-height: 1;
  font-family: inherit; font-size: 14px; font-weight: 800; color: #2b6df3;
}
.pw-rowstep button:disabled { color: #d1d5db; cursor: default; }

/* 인테리어 비용 */
.pw-int-tools { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; }
.pw-int-sum { margin-right: auto; font-size: 12px; font-weight: 600; color: #374151; }
.pw-int-sum:has(+ .pw-int-sync) { margin-right: 0; }
.pw-ledger-cap { margin-left: 12px; font-size: 14px; font-weight: 400; color: #6b7280; }
.pw-ledger-cap b { color: #111827; font-weight: 700; }
.pw-int-sync { margin: 0 auto 0 12px; font-size: 13px; color: #6b7280; }
.pw-int-sum b { font-size: 13px; font-weight: 800; color: #111827; }
.pw-int-tbl { width: 100%; border-collapse: separate; border-spacing: 0; table-layout: fixed;
  background: #fff; border: 1px solid #d0d5dd; border-radius: 8px; }
.pw-int-tbl th, .pw-int-tbl td {
  padding: 6px 2px; font-size: 10.5px; line-height: 1.35; color: #1f2937;
  border-bottom: 1px solid #e5e7eb; text-align: center; word-break: keep-all;
  /* 어떤 글도 칸 밖으로 나가지 않는다 */
  overflow: hidden;
}
/* 날짜·금액·연락처는 줄을 바꾸지 않는다 — 잘리거나 내려가던 자리다 */
/* 작업내용·협의내용 — 칸을 넘으면 줄을 내려 적는다 (긴 낱말도 끊어서) */
.pw-int-tbl tbody td:nth-child(2),
.pw-int-tbl tbody td:nth-child(3) {
  white-space: normal; word-break: break-word; overflow-wrap: anywhere;
  line-height: 1.35; overflow: visible;
}
/* 날짜·금액·연락처는 한 줄로, 글자를 바짝 줄여 자리를 적게 먹는다 */
/* 본문 글자는 모두 12px — 머리줄(구분)만 그대로 둔다 */
.pw-int-tbl tbody td { font-size: 12px; }
/* 예상일정 — 시작은 위, 완료는 '~'를 달아 아래에 */
.pw-int-tbl tbody td.span { white-space: nowrap; letter-spacing: -0.5px; padding-left: 1px; padding-right: 1px; }
.pw-int-tbl tbody td.span b { display: block; font-weight: 600; }
.pw-int-tbl tbody td.span small { display: block; margin-top: 1px; font-size: 11px; color: #6b7280; }
.pw-int-tbl tbody td:nth-child(4) { white-space: nowrap; letter-spacing: -0.4px; }
/* 업체 — 이름은 위, 번호는 아래 */
.pw-int-tbl tbody td.vend { padding: 5px 2px; }
.pw-int-tbl tbody td.vend b {
  display: block; font-size: 12px; font-weight: 600; letter-spacing: -0.3px;
  line-height: 1.25; word-break: keep-all;
}
/* 번호는 칸을 넘지 않게 — 자리에 맞춰 한 단 줄여 적는다 */
.pw-int-tbl tbody td.vend small {
  display: block; margin-top: 1px; font-size: 10.5px; letter-spacing: -0.5px;
  color: #6b7280; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
/* 머리줄은 다른 표와 같은 짙은 남색에 흰 글씨 — 위 두 모서리는 둥글게 */
.pw-int-tbl thead th {
  background: #1f3a72; font-weight: 700; color: #fff; border-bottom: none;
  white-space: pre-line; line-height: 1.25;
}
.pw-int-tbl thead tr:first-child th:first-child { border-top-left-radius: 8px; }
.pw-int-tbl thead tr:first-child th:last-child { border-top-right-radius: 8px; }
.pw-int-tbl .r { text-align: right; }
.pw-int-tbl tbody tr { cursor: pointer; }
.pw-int-tbl tbody tr:hover { background: #f7f9fd; }
.pw-int-tbl td small { color: #6b7280; }
/* 이름은 pw-int-empty — 그냥 .empty 면 웹 공통 빈 화면 상자(검은 바탕)가 덮인다 */
.pw-int-tbl .pw-int-empty { text-align: center; color: #9ca3af; padding: 20px 6px; }
.pw-int-tbl tbody tr:last-child td { border-bottom: none; }

/* 적는 창 */
.pw-modal-veil { position: fixed; inset: 0; z-index: 60; background: rgba(17, 24, 39, 0.35); }
.pw-modal {
  position: fixed; z-index: 61; left: 10px; right: 10px; top: 54px;
  max-height: calc(100vh - 110px); overflow-y: auto;
  background: #fff; border: 1px solid #dde3ee; border-radius: 12px;
  box-shadow: 0 12px 28px rgba(17, 24, 39, 0.18); padding: 10px 12px 12px;
}
.pw-modal-head { display: flex; align-items: center; margin-bottom: 8px; }
.pw-modal-head strong { font-size: 13.5px; font-weight: 800; color: #111827; }
.pw-modal-sub { font-style: normal; font-size: 11.5px; font-weight: 600; color: #6b7280; margin-left: 6px; }
.pw-ebtn:disabled { opacity: 0.45; cursor: default; }
.pw-modal-head .pw-flow-close { margin-left: auto; }
.pw-fld { display: block; margin-bottom: 7px; }
.pw-fld small { display: block; font-size: 10.5px; font-weight: 700; color: #6b7280; margin-bottom: 2px; }
.pw-modal-foot { display: flex; justify-content: flex-end; gap: 6px; margin-top: 10px; }
.pw-ebtn.del { border-color: #f0d4d0; background: #fdecea; color: #e0574a; margin-right: auto; }

/* 표 고치기 */
/* ⓘ 는 제목에 바짝 붙이고, 나머지 단추는 오른쪽 끝에 */
.pw-title-row { display: flex; align-items: center; gap: 0; padding-right: 14px; border-bottom: 1px solid #e5e7eb; }
.pw-title-row .pw-foldall,
.pw-title-row .pw-ebtn { margin-left: 6px; }
/* 제목 바로 옆에 ⓘ 가 붙고, 나머지 단추는 오른쪽 끝으로 밀린다 */
.pw-title-row .pw-page-title { flex: 0 0 auto; padding-right: 0; border-bottom: none; }
.pw-title-row .pw-titlepick { margin-left: auto; }
/* 전체 접기 — 물건상세의 전체 접기(.adp-fold-all)와 같은 네모 상자에 꺾쇠 */
.pw-foldall {
  flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center;
  width: 34px; height: 26px; padding: 0;
  border: 1px solid #e3e8f0; border-radius: 8px; background: #fff; cursor: pointer;
}
.pw-foldall:active { background: #f2f6ff; }
.pw-foldall .pw-chev { width: 16px; height: 16px; }
.pw-ebtn {
  flex: 0 0 auto; height: 26px; padding: 0 10px;
  border: 1px solid #c7d7f8; border-radius: 8px; background: #fff;
  font-family: inherit; font-size: 11.5px; font-weight: 700; color: #2b6df3; cursor: pointer;
}
.pw-ebtn.on { background: #2b6df3; border-color: #2b6df3; color: #fff; }
.pw-einput,
.pw-einput :deep(input) {
  width: 100%; box-sizing: border-box; height: 28px;
  border: 1px solid #dde3ee; border-radius: 6px; background: #fff;
  padding: 2px 7px; font-family: inherit; font-size: 12px; color: #111827;
}
.pw-ttlwrap { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 3px; margin-right: auto; }
.pw-einput.ttl { font-size: 15px; font-weight: 800; height: 32px; }
.pw-einput.ttl-link { font-weight: 500; }
.pw-einput.lbl { text-align: center; font-weight: 700; }
.pw-earea {
  width: 100%; box-sizing: border-box; resize: vertical;
  border: 1px solid #dde3ee; border-radius: 6px; background: #fff;
  padding: 5px 7px; font-family: inherit; font-size: 12.5px; line-height: 1.45; color: #374151;
}
.pw-earea.note { margin-bottom: 8px; background: #eaf1ff; border-color: #c7d7f8; color: #1d4ed8; font-weight: 700; }
.pw-txt.edit { padding: 6px 8px !important; }
.pw-warnchk {
  display: inline-flex; align-items: center; gap: 3px; margin-top: 3px;
  font-size: 10.5px; font-weight: 700; color: #e0574a; cursor: pointer;
}
.pw-warnchk input { width: 13px; height: 13px; accent-color: #e0574a; }
.pw-secbtns { display: flex; flex-direction: column; gap: 3px; margin-top: 5px; }
.pw-mini {
  border: 1px solid #dde3ee; border-radius: 6px; background: #fff;
  padding: 2px 5px; font-family: inherit; font-size: 10.5px; font-weight: 700;
  color: #2b6df3; cursor: pointer; line-height: 1.4;
}
.pw-mini.del { border-color: #f0d4d0; background: #fdecea; color: #e0574a; }
.pw-chk .pw-mini + .pw-mini { margin-top: 3px; }
.pw-addsec {
  width: 100%; margin-top: 8px; padding: 8px 0;
  border: 1px dashed #c7d2e3; border-radius: 8px; background: #fff;
  font-family: inherit; font-size: 12px; font-weight: 700; color: #2b6df3; cursor: pointer;
}

.pw-empty {
  margin: 0; padding: 22px 16px 24px; text-align: center;
  font-size: 12.5px; color: #9ca3af; font-weight: 600;
}

/* 낙찰목록 개수 앞 곱하기 — 자금관리 '낙찰목록 ×N' 과 같은 표기 */
.pw-x { font-style: normal; font-size: 0.75em; font-weight: 700; opacity: 0.6; margin: 0 1px 0 3px; }
/* 상자 안쪽 여유 — 바깥 폭은 사건 카드에 맞추고, 안의 글이 상자 끝에 바싹 붙지 않게 안쪽을 띄운다. 상자 사이도 조금 더 */
.pw-shell .pw-body { gap: 12px; }
.pw-shell .pw-card { padding: 4px 14px 14px; }
.pw-shell .pw-card-head { padding-top: 9px; padding-bottom: 9px; }
.pw-shell .pw-wrap.super { padding: 4px 12px 12px; gap: 10px; }
.pw-shell .pw-wrap.super .pw-card { padding: 2px 10px 10px; }
/* 표 왼쪽 분홍 칸 이름 — strong 이 굵기를 한 단 더 올려(900) 새까맣게 보였다.
   다른 중제목(단계 이름 · 칩)과 같은 700 · 짙은 회색으로 맞춘다 (앱 · 웹) */
.pw-shell .pw-label { color: #374151; }
.pw-shell :is(.pw-label strong, .pw-labellink strong) { font-weight: 700; }
.pw-shell .pw-label strong { color: #374151; }
/* 앱 사업자등록 표 — 빡빡하다는 말에 줄 위아래 여백 · 줄 간격을 한 단(약 10%) 넓힌다. 글자 크기는 그대로 */
.pw-body.app.tab-biz .pw-tbl td.pw-txt { padding-top: 8px !important; padding-bottom: 8px !important; line-height: 1.55; }
.pw-body.app.tab-biz .pw-tbl td.pw-label { padding-top: 8px !important; padding-bottom: 8px !important; }
/* 앱 명도 — 세로를 한 단 넓혀 읽기 쉽게(글자 크기는 그대로). 특히 '명도 시기별 진행내용' */
.pw-body.app.tab-evict .pw-br-step { margin-bottom: 14px; }
.pw-body.app.tab-evict .pw-br-head { margin-bottom: 14px; }
.pw-body.app.tab-evict .pw-br-items { gap: 8px; }
.pw-body.app.tab-evict .pw-br-item { padding-top: 10px; padding-bottom: 10px; line-height: 1.5; }
.pw-body.app.tab-evict .pw-br-pill { min-height: 40px; }
.pw-body.app.tab-evict .pw-br-left { padding-top: 10px; padding-bottom: 10px; }
.pw-body.app.tab-evict .pw-br-left b { line-height: 1.5; }
.pw-body.app.tab-evict .pw-br-note { margin-top: 8px; padding-top: 11px; padding-bottom: 11px; line-height: 1.6; }
.pw-body.app.tab-evict .pw-br { margin-bottom: 16px; }
.pw-body.app.tab-evict .pw-bx-item { min-height: 40px; }
.pw-body.app.tab-evict .pw-gr-box { min-height: 68px; }
.pw-body.app.tab-evict .pw-gr-list li { line-height: 1.7; }
.pw-body.app.tab-evict .pw-sk-col { gap: 9px; }
.pw-body.app.tab-evict .pw-sk-item { min-height: 40px; padding-top: 9px; padding-bottom: 9px; line-height: 1.5; }
/* 정렬 머리글(웹) */
.pw-sort { border: 0; background: none; padding: 0; color: inherit; font: inherit; cursor: pointer; display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; }
.pw-sort i { font-style: normal; font-size: .85em; opacity: .55; }
.pw-sort i.on { opacity: 1; }

/* 웹 명도 — 경로 줄 오른쪽 단추 · 팝업 */
.pw-crumbrow { display: flex; align-items: center; gap: 12px; }
.pw-crumbrow .pw-crumb { flex: 1 1 auto; min-width: 0; }
/* 창이 아닐 때 감싼 틀은 없는 셈 — 상자들이 본문의 간격(gap)을 그대로 받는다(틀이 끼면 상자끼리 붙어 모서리가 파여 보인다) */
.pw-pass { display: contents; }
.pw-todo-veil { position: fixed; inset: 0; z-index: 900; background: rgba(15, 23, 42, .45); }
.pw-todo-pop { position: fixed; z-index: 901; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(1100px, calc(100vw - 32px)); border-radius: 12px; background: #fff; box-shadow: 0 20px 48px rgba(15, 23, 42, .28); }
.pw-todo-pop-in { max-height: calc(100vh - 80px); overflow: auto; border-radius: 12px; }
.pw-todo-pop .pw-wrap, .pw-todo-pop .pw-card { margin: 0; box-shadow: none; }
.pw-todo-pop .pw-card + .pw-card { border-top: 1px solid #eef1f6; border-radius: 0; }
.pw-todo-pop .pw-card-head { cursor: default; padding-right: 52px; }
.pw-todo-pop-foot { display: flex; justify-content: flex-end; padding: 0 18px 14px; }
.pw-todo-pop-foot button { border: 0; background: none; color: #6b7280; font-size: 14px; cursor: pointer; }
.pw-todo-pop-foot button:hover { color: #111827; text-decoration: underline; text-underline-offset: 3px; }
.pw-todo-pop-x { position: absolute; top: 14px; right: 16px; z-index: 2; width: 26px; height: 26px; padding: 0; border: 1px solid #e3e8f0; border-radius: 6px; background: #fff; color: #4b5563; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
.pw-todo-pop-x:hover { background: #f3f4f6; color: #111827; }
/* 웹 — 절차진행 큰일에 맞춰 새로 넣은 상자는 초록 제목 · 초록 테 */
.pw-card.pw-new { box-shadow: inset 0 0 0 1.5px #4f9a68; }
.pw-card.pw-new .pw-card-head h2 { color: #2f7d4a; }
.pw-formbtn { margin-left: 8px; height: 24px; padding: 0 8px; border: 1px solid #c7d6f5; border-radius: 6px; background: #f2f6fe; color: #2b5fc4; font-size: 14px; font-weight: 600; cursor: pointer; vertical-align: middle; }
.pw-formbtn:hover { background: #e3ecfc; }
.pw-wordlink { color: #2b6df3; text-decoration: underline; text-underline-offset: 2px; }
.pw-wordlink:hover { color: #1d4ed8; }
/* 절차진행 바로가기로 온 상자 — 잠깐 파란 테 */
.pw-card.pw-flash { box-shadow: 0 0 0 2px #2b6df3; transition: box-shadow .3s; }

/* ===== 앱 낙찰이후 — 진행절차 하위 탭 여섯을 폰 폭으로(2026-11-09 시안 postwin-mock). 안의 부품은 웹 꼴(WebScope)이라 배치만 여기서 잡는다 ===== */
.pw-flow-tabs { display: flex; justify-content: space-between; gap: 2px; overflow-x: auto; }
/* 탭 줄 — 작다는 말에 글자 14 · 줄 높이를 키운다(좁은 폰은 13.5) */
.pw-flow-tabs .pw-tab { flex: 1 1 auto; padding: 12px 2px 14px; font-size: 14px; letter-spacing: -0.5px; white-space: nowrap; }
@media (max-width: 380px) { .pw-flow-tabs .pw-tab { font-size: 13.5px; } }
.pw-flow-tabs { padding-left: 6px; padding-right: 6px; }
/* 안쪽 상자 — 웹 여백(24~32px)이 폰에선 너무 넓다. 좌우는 상자 끝에 맞추고 위아래도 줄인다 */
.app-flow .pw-card { padding: 4px 12px 12px; }
.app-flow :deep(:is(.pwm, .pwt)) { padding: 14px 12px 16px; }
.app-flow :deep(:is(.pwm-case, .pwm-box, .pwm-card)) { padding: 12px 12px 14px; }
.app-flow :deep(.pwm-box) { margin-top: 12px; }
.app-flow :deep(.pwm-notice) { gap: 10px; margin-top: 12px; padding: 12px; }
.app-flow :deep(.pwm-memo) { padding: 10px 12px; }
/* 매물등록 — 직거래 등록 머리: 제목 한 줄, 바로가기 · 행 단추는 다음 줄로(겹치지 않게) */
/* 매물등록 — 제목 · 바로가기(당근 ~ 업체) · 행 단추를 한 줄에. 단추는 글자 폭만큼 줄여 넣는다 */
.app-flow .pw-card-head:has(.pw-golink) { display: flex; flex-wrap: nowrap; align-items: center; gap: 4px; }
.app-flow .pw-card-head:has(.pw-golink) h2 { flex: 0 1 auto; flex-wrap: nowrap; min-width: 0; margin-right: auto; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.app-flow .pw-card-head:has(.pw-golink) .pw-golink { position: static; margin-left: 0; padding: 0 5px; gap: 2px; }
.app-flow .pw-card-head:has(.pw-golink) .pw-golink svg { display: none; }
.app-flow .pw-card-head:has(.pw-golink) .pw-golink:is(button) svg { display: block; width: 10px; height: 10px; }   /* 업체 더하기 ＋ 는 남긴다 */
.app-flow .pw-card-head:has(.pw-golink) .pw-rowstep { margin-left: 2px; }
/* 카드 머리 — 제목은 한 줄로, 설명은 아래 줄, 단추는 제목 줄 오른쪽 */
.app-flow :deep(:is(.pwt-head, .pwm-head)) { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
.app-flow :deep(:is(.pwt-head, .pwm-head) h2) { flex: 0 0 auto; white-space: nowrap; }
.app-flow :deep(:is(.pwt-cap, .pwm-cap)) { order: 3; flex: 1 1 100%; font-size: 12px; line-height: 1.5; }
.app-flow :deep(.pwt-head .pwt-btn) { flex: 0 0 auto; }
.app-flow :deep(.pwt-head .pwt-btn.deal) { margin-left: auto; }
.app-flow :deep(.pw-card-head h2) { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; white-space: nowrap; }
.app-flow :deep(.pw-ledger-cap) { flex: 1 1 100%; margin-left: 0; white-space: normal; font-size: 12px; font-weight: 400; line-height: 1.5; }
/* 진행절차 — 한 단계: 체크 · 이름/날짜 · 고치기 줄, 아래 해야 할 일 */
.app-flow :deep(.pwt-colhead) { display: none; }
.app-flow :deep(.pwt-row) { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto; grid-template-areas: "chk main ctrl" "todos todos todos"; align-items: start; gap: 6px 6px; }
.app-flow :deep(.pwt-chk) { grid-area: chk; margin-top: 3px; }
.app-flow :deep(.pwt-main) { grid-area: main; min-width: 0; }
.app-flow :deep(.pwt-ctrl) { grid-area: ctrl; }
.app-flow :deep(.pwt-todos) { grid-area: todos; min-width: 0; padding-left: 30px; }
/* 해야 할 일 — 글자 한 단 작게(15→13), 화살표는 오른쪽 끝 X 단추(30px) 가운데 세로줄에 */
.app-flow :deep(.pwt-todos) { gap: 4px; }
.app-flow :deep(.pwt-todo) { min-height: 24px; }
.app-flow :deep(.pwt-todo-t) { position: relative; flex: 1 1 auto; padding-right: 28px; font-size: 13px; }
.app-flow :deep(.pwt-arrow) { position: absolute; right: 13px; top: 50%; transform: translateY(-50%); margin: 0; font-size: 15px; }
.app-flow :deep(.pwt-meta) { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; }
.app-flow :deep(.pwt-meta .pwt-base) { margin-left: 0; text-align: left; }
.app-flow :deep(.pwt-name) { white-space: normal; }
/* 명도분석 — 비교 셋은 글자를 줄여 한 줄에, 비용 카드는 위아래로 */
.app-flow :deep(.pwm-nav) { gap: 5px; }
.app-flow :deep(.pwm-nav > div) { padding: 8px 3px 8px 5px; min-width: 0; }
.app-flow :deep(.pwm-nav small) { font-size: 10.5px; }
/* 개월 · 금액은 한 줄로 — 칸에 들어가게 글자를 줄이고 점 둘레 여백도 좁힌다 */
.app-flow :deep(.pwm-nav b) { font-size: 13px; line-height: 1.3; letter-spacing: -0.4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.app-flow :deep(.pwm-nav b > i) { font-size: 8px; }
.app-flow :deep(.pwm-nav em) { font-size: 10px; }
.app-flow :deep(:is(.pwm-cmp.three, .pwm-cmp.two, .pwm-finals-grid.three)) { grid-template-columns: minmax(0, 1fr); }
/* 필요경비 · 사업경비 — 단추 줄은 감싸고, 표는 옆으로 밀어 본다 */
.app-flow :deep(.xl-tools) { flex-wrap: wrap; row-gap: 6px; }
.app-flow :deep(.xl-sum) { flex: 1 1 100%; }
/* 둘째 줄 — 입찰가A 안내(왼쪽)와 엑셀저장 · 항목추가(표 오른쪽 끝)를 한 줄에 */
.app-flow :deep(.xl-hint) { flex: 0 1 auto; min-width: 0; order: 2; margin-right: auto; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.app-flow :deep(.xl-btn) { order: 3; }
.app-flow :deep(.xl-tools) { column-gap: 6px; }
.app-flow :deep(.pwm-cap) { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* 명도분석 계산에 쓴 값 — 폰에서 글자 · 단추를 한 단 작게 */
/* 제목 한 줄, 단추는 그 아래 줄(::before 가 줄을 끊는다), 단추 줄 밑에 가로 구분선 */
.app-flow :deep(.pwm-h) { flex-wrap: wrap; gap: 8px 6px; margin: 4px 0 10px; padding-bottom: 10px; border-bottom: 1px solid #e6eaf2; font-size: 14px; }
.app-flow :deep(.pwm-h::before) { content: ''; flex-basis: 100%; order: 1; }
.app-flow :deep(.pwm-h > button) { order: 2; margin-left: 0; }
.app-flow :deep(.pwm-h > .pwm-reset) { margin-left: auto; }
.app-flow :deep(.pwm-h :is(.pwm-ai-start, .pwm-edit)) { min-width: 0; height: 28px; padding: 0 10px; border-radius: 8px; font-size: 12px; }
.app-flow :deep(.pwm-h .pwm-reset) { height: 28px; padding: 0 10px; font-size: 12px; }
.app-flow :deep(.pwm-fields label) { font-size: 12px; }
.app-flow :deep(.pwm-in input) { height: 30px; font-size: 12.5px; }
.app-flow :deep(.pwm-in em) { font-size: 12px; }
.app-flow :deep(.pwm-basis) { margin-top: 8px; padding-left: 16px; font-size: 12px; line-height: 1.6; }
.app-flow :deep(.pwm-note) { font-size: 11.5px; }
.app-flow :deep(.pwm-grp b) { white-space: nowrap; }   /* 금액이 '원' 앞에서 꺾이지 않게 */
/* 세금분석 — 웹 두 칸 높이 맞춤(560px)을 풀고, 줄 위아래 여백을 고르게 줄인다 */
.app-flow :deep(.pwm-tax) { grid-template-columns: minmax(0, 1fr); gap: 10px; --pwm-card-h: 0px; }
.app-flow :deep(.pwm-tax > .pwm-card) { min-height: 0; }
.app-flow :deep(.pwm-card h3) { margin-bottom: 2px; }
.app-flow :deep(.pwm-card dl > div) { padding: 8px 2px; gap: 10px; }
.app-flow :deep(.pwm-card dd) { gap: 1px; }
.app-flow :deep(.pwm-card dd small) { font-size: 11px; line-height: 1.4; }
.app-flow :deep(.pwm-finals) { margin-top: 12px; }
.app-flow :deep(.pwm-finals-h) { margin-bottom: 8px; }
.app-flow :deep(.pwm-finals-grid) { gap: 10px; }
.app-flow :deep(.pwm-final h4) { flex-wrap: wrap; row-gap: 2px; }
.app-flow :deep(.pwm-final h4 em) { flex-basis: 100%; margin-left: 0; }
.app-flow :deep(.pwm-final dl > div.total) { margin-top: 4px; padding: 10px 12px; }
.app-flow :deep(.pwm-finals-grid.rows .pwm-final dl > div.ev) { padding: 8px 12px; }
/* 중요 안내사항 — 삼각형 · 제목만 한 줄, 아래 글 · 점선은 삼각형 왼쪽 끝부터 상자 끝까지 */
.app-flow :deep(.pwm-notice) { display: grid; grid-template-columns: 30px minmax(0, 1fr); align-items: center; gap: 8px 8px; padding: 12px; }
.app-flow :deep(.pwm-notice .ico) { width: 30px; height: 30px; }
.app-flow :deep(.pwm-notice .ico svg) { width: 17px; height: 17px; }
.app-flow :deep(.pwm-notice .body) { display: contents; }
.app-flow :deep(.pwm-notice h4) { margin: 0; font-size: 14px; }
.app-flow :deep(.pwm-notice :is(ul, p.last)) { grid-column: 1 / -1; }
.app-flow :deep(.pwm-notice ul) { gap: 3px; }
.app-flow :deep(.pwm-notice li) { padding-left: 11px; font-size: 12px; line-height: 1.55; }
.app-flow :deep(.pwm-notice li::before) { left: 1px; top: 7px; width: 4px; height: 4px; }
.app-flow :deep(.pwm-notice p.last) { margin: 2px 0 0; padding-top: 8px; font-size: 11.5px; line-height: 1.55; }
/* 출처 — 한 곳에 한 줄(넘치면 …) */
.app-flow :deep(.pwm-src) { gap: 3px; font-size: 11px; }
.app-flow :deep(.pwm-src a) { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
