// 집 PC 수집 도우미(관리자만) — 웹 시장분석 › 경매사례에서 명령을 보내고, 집 PC agent.py 가 탱크옥션을 모은다.
// auction-web(src/services/data.ts)과 같은 문서 모양을 쓴다 — 도우미 쪽 코드를 고치지 않고 그대로 붙이려고.
//   users/{uid}/agent/control        웹 → 도우미 {cmd:{id,name,args,at}, stop:{id,at}, webSeenAt}
//   users/{uid}/agent/status         도우미 → 웹 {at, ready, busy, enriching, prog, message, …}
//   users/{uid}/agent/queue          웹 ↔ 도우미 모을 물건 대기열 {items: [{case, addr, at}]} (2026-11-08부터 도우미가 빼지 않는다 — 웹에서 × 로 뺄 때까지 남는다)
// ── 공용 자료 — 관리자 누구든 쌓으면 다 같이 쓴다(계정마다 쌓지 않는다. GitHub Actions 로 쌓는 자료와 같은 공용 자료)
//   saleData/coverage                도우미 → 웹 모은 동네 {dongs: {'인천 서구 검암동': {at(ms), n, site, src, months}}}
//   saleData/main                    {count, chunks, version, by, updatedAt}
//   saleData/main/chunks/{i}         {i, data: 레코드 JSON 글자, v}
//   saleData/dayList/days/{날짜_법원_계}  기일 목록(탱크옥션 기일별물건) — 마이가 조회수(views: {수집일: 값}), 웹 CSV 는 {날짜}_csv
//   saleData/dayList/hits/{tid}          사건별 날짜별 조회수(탱크옥션 차트) — 마이가 hd · hc · he(날짜 · 조회 · 유효)와 목록 줄(결과 · 인원)
//   saleData/dayList/cal/{YYYY-MM}       기일별물건 달력 숫자(모든 법원 · 계 · 날짜 · 건수) — 마이가 탱크옥션을 열 때 저장
// 공용 자료는 관리자 누구나 쓰고 로그인한 모두가 읽는다. 명령 · 상태 · 대기열은 각자 집 PC 라 운영자 본인만(firestore.rules).
// 예전에는 모은 자료도 users/{uid}/datasets · agent/coverage 에 계정마다 쌓였다 — migrateLegacyAgentData 가 한 번 옮긴다.
import { collection, deleteField, doc, getDoc, getDocFromServer, getDocs, onSnapshot, query, runTransaction, serverTimestamp, setDoc, where, type Unsubscribe } from 'firebase/firestore';
import { firestore } from './firebase';
import { backendOf } from './dataBackend';
import { getSupabase } from './supabase';

export type AgentCmdName = 'open' | 'screen' | 'auto' | 'enrich' | 'queue' | 'daylist' | 'hits' | 'restart' | 'pause' | 'resume' | 'spec' | 'schednow' | 'daynow' | 'dailynow' | 'resultnow';   // spec — 법원 매각물건명세서 받기(2026-12-04 다시, services/specAuto)
export type AgentCmdArgs = { site?: '탱크옥션'; months?: 0 | 6 | 12 | 24 | 36; src?: 'near' | 'same'; fresh?: boolean; from?: string; to?: string; court?: string; dong?: string; cases?: string[] };
export type AgentStatus = {
  at?: { toMillis(): number } | null;
  version?: string;
  ready?: boolean;
  busy?: boolean;
  enriching?: boolean;
  prog?: { i: number; n: number } | null;
  message?: string;
  lastCmd?: string;
  site?: string;
  /** 지금 받는 곳(읍면동 · 사건) — 도우미 2026.11.08-2 부터 */
  target?: string;
  /** 수집 보고 — 날짜(YYYY-MM-DD) + 한 줄, 최근 것 먼저(마이 2026-12-04 부터) */
  report?: Array<{ d: string; t: string }>;
  /** 웹 [대기]로 명령을 안 받는 중 — 마이 2026-11-19 부터 */
  paused?: boolean;
};
/** 모은 동네 하나 — at 은 마지막으로 모은 시각(ms), n 은 그때 그 동네 물건 수 */
export type AgentCoverage = { at: number; n: number; region?: string; kind?: string; site?: string; src?: string; months?: number };
/** 모을 물건 하나 — 사건(case 사건번호 · addr 소재지) 또는 동(dong '인천 서해구 검암동' · lawd 시군구 5자리 · sgg · dongName), at 올린 시각(ms) */
/** level — 'dong'(기본) · 'sgg'(시군구 전체) · 'sido'(시도 전체). lawd 는 sgg · dong 이면 5자리, sido 면 시도 2자리(2026-12-03) */
export type AgentQueueItem = { case: string; addr?: string; dong?: string; lawd?: string; sgg?: string; dongName?: string; kind?: string; level?: 'dong' | 'sgg' | 'sido'; at: number };
export type AgentDatasetMeta = { count: number; chunks: number; version: number; by?: string; updatedAt?: { toMillis(): number } | null };
/** 도우미가 모은 매각물건 한 줄 — nearby_avg.py FIELDS 그대로(한글 이름) */
export type SaleRecord = Record<string, string | number | null>;

const db = () => {
  if (!firestore) throw new Error('Firestore 가 준비되지 않았습니다.');
  return firestore;
};
// 상태 · 명령 · 대기열도 공용 — 관리자 누구로 로그인해도 같은 집 PC 도우미를 본다(2026-11-05). uid 는 받기만 한다
const controlRef = (_uid?: string) => doc(db(), 'saleData', 'agentControl');
const statusRef = (_uid?: string) => doc(db(), 'saleData', 'agentStatus');
const queueRef = (_uid?: string) => doc(db(), 'saleData', 'agentQueue');
const legacyQueueRef = (uid: string) => doc(db(), 'users', uid, 'agent', 'queue');
// 공용 자료 — uid 는 받기만 하고 쓰지 않는다(부르는 쪽 모양을 그대로 두려고)
const coverageRef = (_uid?: string) => doc(db(), 'saleData', 'coverage');
const metaRef = (_uid?: string) => doc(db(), 'saleData', 'main');
const chunksCol = () => collection(db(), 'saleData', 'main', 'chunks');
// 예전 자리(계정마다) — 옮겨 담을 때만 읽는다
const legacyMetaRef = (uid: string) => doc(db(), 'users', uid, 'datasets', 'main');
const legacyCoverageRef = (uid: string) => doc(db(), 'users', uid, 'agent', 'coverage');


// ===== Supabase(2026-12-02 saleData 이전) — 저장소 스위치 'sale' 이 supabase 면 마이 수집 자료를 Supabase 에서 읽는다 =====
// 매각물건 = 표 auction_sales(사건 한 건 한 줄), 기일 · 조회수 · 달력 · 모은 동네 · 예상 매도가 2 = 표 mai_docs(path = Firestore 경로, data = 문서 그대로).
// 12-02 마이도 Supabase 를 원본으로(설정 saleStore) — 웹이 쓰는 것(파일 저장 · CSV · 예상 매도가 2)도 Supabase 한 곳에만. 스위치가 firebase 면 예전처럼 Firebase.
// 명령 · 상태 · 대기열은 Firebase 그대로(마이 상태 · 명령은 Firebase 라는 기준). 실시간 감시 대신 30초마다 다시 본다.
const viaSb = async () => (await backendOf('sale')) === 'supabase';
const SB_POLL_MS = 30_000;
const sbClient = async () => { const sb = await getSupabase(); if (!sb) throw new Error('Supabase 설정이 없습니다'); return sb; };
/** mai_docs 한 장(data) — 없으면 null */
const sbMaiGet = async <T,>(path: string): Promise<T | null> => {
  const { data, error } = await (await sbClient()).from('mai_docs').select('data').eq('path', path).maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.data as T) ?? null;
};
/** mai_docs 여러 장 — prefix 아래에서 data 의 칸(eq · gte · lte)으로 거른다 */
const sbMaiList = async (prefix: string, f: (q: any) => any = (q) => q): Promise<Array<{ path: string; data: Record<string, unknown> }>> => {
  const sb = await sbClient(); const out: Array<{ path: string; data: Record<string, unknown> }> = [];
  for (let off = 0; ; off += 1000) {
    const { data, error } = await f(sb.from('mai_docs').select('path,data').like('path', `${prefix}%`)).order('path').range(off, off + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as Array<{ path: string; data: Record<string, unknown> }>));
    if (!data || data.length < 1000) break;
  }
  return out;
};
const sbMaiPut = async (path: string, data: Record<string, unknown>) => {
  const { error } = await (await sbClient()).from('mai_docs').upsert({ path, data, updated_at: new Date().toISOString() }, { onConflict: 'path' });
  if (error) throw new Error(error.message);
};
/** 낙찰가예측 미리 계산 한 장(bidPredict/snap/{날짜}) — 집 PC 가 화면과 같은 코드로 계산해 둔 결과. 없거나 못 읽으면 null(화면이 직접 계산) */
export const loadBidSnap = async <T,>(path: string): Promise<T | null> => { try { return await sbMaiGet<T>(path); } catch { return null; } };
/** 미리 계산 저장 — 집 PC 계산기(운영자 로그인 화면)만 부른다 */
export const saveBidSnap = async (path: string, data: Record<string, unknown>) => sbMaiPut(path, data);
/** 시각 — Firebase 시각 · ISO 글자(마이 복사본) · 숫자 모두 ms 로 */
const atMs = (v: unknown): number => {
  if (v && typeof (v as { toMillis?: unknown }).toMillis === 'function') return (v as { toMillis(): number }).toMillis();
  if (typeof v === 'number') return v;
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isFinite(t) ? t : 0; }
  return 0;
};
type SaleRow = { case_no: string; addr: string; sale_date: string | null; appraised: number | null; min_price: number | null; sale_price: number | null; sale_rate: number | null; fails: number | null; bidders: number | null; area: number | null; build_year: number | null; build_ym: string | null; floor: number | null; kind: string | null; origin: string | null; detail_id: string | null; raw: string | null; updated_at?: string };
/** auction_sales 한 줄 → 웹 매각물건(한글 칸 — 마이 nearby_avg FIELDS). Firebase 조각과 칸 · 값이 같다(2026-12-02 3,497건 대조) */
const recOfRow = (r: SaleRow): SaleRecord => ({
  사건번호: r.case_no, 소재지: r.addr, 매각일: r.sale_date ? r.sale_date.replace(/-/g, '.') : '', 감정가: r.appraised, 최저가: r.min_price, 매각가: r.sale_price, 매각가율: r.sale_rate,
  유찰회수: r.fails, 응찰자수: r.bidders, 전용면적: r.area, 건축연도: r.build_year, 층: r.floor, 원본: r.raw, 상세ID: r.detail_id, 건축연월: r.build_ym, 출처: r.origin, 종류: r.kind,
});
const numOrNull = (v: unknown) => { const n = Number(String(v ?? '').replace(/[^\d.-]/g, '')); return String(v ?? '').trim() !== '' && Number.isFinite(n) ? n : null; };
const txtOrNull = (v: unknown) => { const t = String(v ?? '').trim(); return t || null; };
/** 웹 매각물건 → auction_sales 한 줄(마이 supabase_mirror.sale_row 와 같은 셈) */
const rowOfRec = (x: SaleRecord): SaleRow | null => {
  const cs = String(x['사건번호'] ?? '').trim(); const ad = String(x['소재지'] ?? '').trim();
  if (!cs || !ad) return null;
  const d = /(\d{4})\D?(\d{1,2})\D?(\d{1,2})/.exec(String(x['매각일'] ?? ''));
  let rate = numOrNull(x['매각가율']); if (rate != null && rate > 3) rate /= 100;
  const int = (v: unknown) => { const n = numOrNull(v); return n == null ? null : Math.round(n); };
  return { case_no: cs, addr: ad, sale_date: d ? `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}` : null, appraised: int(x['감정가']), min_price: int(x['최저가']), sale_price: int(x['매각가']),
    sale_rate: rate == null ? null : Math.round(rate * 10000) / 10000, fails: int(x['유찰회수']), bidders: int(x['응찰자수']), area: numOrNull(x['전용면적']), build_year: int(x['건축연도']), build_ym: txtOrNull(x['건축연월']),
    floor: int(x['층']), kind: txtOrNull(x['종류']), origin: txtOrNull(x['출처']), detail_id: txtOrNull(x['상세ID']), raw: txtOrNull(x['원본']), updated_at: new Date().toISOString() };
};
/* 법원 매각결과는 마이가 auction_sales 에 넣는다(같은 사건이면 감정가 · 최저가 · 매각일 · 매각가 · 유찰회수를 법원 값으로) — 화면은 auction_sales 하나만 읽는다(2026-12-15 사용자 '매각사례를 하나로') */

/** 한 동네 매각사례 — 지도 상세 매각사례 칸(2026-12-18 사용자, 탱크처럼 1 · 3 · 6 · 12개월). auction_sales 하나만 읽는다(탱크 2년치 + 법원 매일분).
 *  소재지에 '시군구 동 ' 이 든 것 · 매각일 since 뒤 · 매각가 있는 것만. 시도 · 종류는 부른 쪽에서 거른다 */
export type AreaSale = { case_no: string; addr: string; sale_date: string; appraised: number | null; sale_price: number | null; sale_rate: number | null; bidders: number | null; kind: string | null; area: number | null; origin: string | null };
/* 인천 2026 개편 — 탱크 2년치는 옛 이름('서구 검암동'), 새 줄은 새 이름('서해구 검암동')으로 적혀 있다. 동으로 좁히니 둘 다 읽어 한 번만 센다(2026-12-18 검암동 22건 → 실제 수백 건) */
const SIGU_ALIAS: Record<string, string[]> = { '서해구': ['서구'], '검단구': ['서구'], '서구': ['서해구', '검단구'], '미추홀구': ['남구'], '남구': ['미추홀구'], '영종구': ['중구'], '제물포구': ['중구', '동구'], '중구': ['영종구', '제물포구'], '동구': ['제물포구'] };
export const fetchAreaSales = async (sigu: string, dong: string, since: string): Promise<AreaSale[]> => {
  if (!sigu || !dong) return [];
  const sb = await sbClient();
  const names = [...new Set([sigu, ...(SIGU_ALIAS[sigu] ?? [])])];
  const parts = await Promise.all(names.map(async (g) => {
    const { data, error } = await sb.from('auction_sales').select('case_no,addr,sale_date,appraised,sale_price,sale_rate,bidders,kind,area,origin')
      .ilike('addr', `%${g} ${dong} %`).gte('sale_date', since).gt('sale_price', 0).order('sale_date', { ascending: false }).limit(3000);
    if (error) throw new Error(error.message);
    return (data ?? []) as AreaSale[];
  }));
  const seen = new Set<string>();
  return parts.flat().filter((r) => { const k = `${r.case_no}|${r.sale_date}|${r.addr}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => String(b.sale_date).localeCompare(String(a.sale_date)));
};

/** Supabase 매각물건 판 — 건수 + 마지막으로 고친 시각(ms)을 판 번호로 */
const sbSaleMeta = async (): Promise<AgentDatasetMeta | null> => {
  const { data, count, error } = await (await sbClient()).from('auction_sales').select('updated_at', { count: 'exact' }).order('updated_at', { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  if (!count) return null;
  const at = Date.parse(String((data?.[0] as { updated_at?: string } | undefined)?.updated_at ?? '')) || 0;
  return { count, chunks: 0, version: at, by: 'supabase', updatedAt: { toMillis: () => at } };
};
const sbSaleAll = async (count?: number): Promise<SaleRow[]> => {
  const sb = await sbClient(); const out: SaleRow[] = [];
  if (count && count > 0) {   /* 건수를 알면 쪽을 4개씩 동시에 — 1만 건을 한 쪽씩 차례로 받아 처음 열 때 10~20초 걸렸다(2026-12-10) */
    const pages = Math.ceil(count / 1000) + 1; const got: SaleRow[][] = new Array(pages);
    for (let i = 0; i < pages; i += 4) {
      await Promise.all(Array.from({ length: Math.min(4, pages - i) }, async (_, j) => {
        const off = (i + j) * 1000;
        const { data, error } = await sb.from('auction_sales').select('*').order('case_no').order('addr').range(off, off + 999);
        if (error) throw new Error(error.message);
        got[i + j] = (data ?? []) as SaleRow[];
      }));
      if (got.slice(i, i + 4).some((x) => !x || x.length < 1000)) break;
    }
    return got.filter(Boolean).flat();
  }
  for (let off = 0; ; off += 1000) {
    const { data, error } = await sb.from('auction_sales').select('*').order('case_no').order('addr').range(off, off + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as SaleRow[]));
    if (!data || data.length < 1000) break;
  }
  return out;
};
/** onSnapshot 대신 — 처음 한 번, 그다음 30초마다(화면이 보일 때만). 같으면 다시 부르지 않는다 */
const sbPoll = <T,>(read: () => Promise<T>, cb: (v: T) => void, err: (e: Error) => void, same: (a: T, b: T) => boolean): Unsubscribe => {
  let last: { v: T } | null = null; let stop = false;
  const run = async () => {
    if (stop || (typeof document !== 'undefined' && document.visibilityState === 'hidden' && last)) return;
    try { const v = await read(); if (stop) return; if (!last || !same(last.v, v)) { last = { v }; cb(v); } } catch (e) { if (!stop) err(e as Error); }
  };
  void run(); const t = setInterval(() => { void run(); }, SB_POLL_MS);
  return () => { stop = true; clearInterval(t); };
};

// ===== 명령 · 상태 · 대기열 — Supabase 표 mai_ctl(운영자만, 2026-12-05 Firebase 읽기 한도를 다 쓰던 것) =====
// 줄: status(마이 → 웹) · cmd · stop · webseen(웹 → 마이, 서로 덮지 않게 따로) · queue. 표가 없으면(사용자 SQL 전) 예전처럼 Firebase.
const CTL_POLL_MS = 3_000;
let ctlOn: Promise<boolean> | null = null;
const viaCtl = (): Promise<boolean> => (ctlOn ??= (async () => {
  try { const { error } = await (await sbClient()).from('mai_ctl').select('id').limit(1); return !error; } catch { return false; }
})());
const ctlGet = async <T,>(id: string): Promise<T | null> => {
  const { data, error } = await (await sbClient()).from('mai_ctl').select('data').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.data as T) ?? null;
};
const ctlPut = async (id: string, data: Record<string, unknown>) => {
  const { error } = await (await sbClient()).from('mai_ctl').upsert({ id, data, updated_at: new Date().toISOString() }, { onConflict: 'id' });
  if (error) throw new Error(error.message);
};
/** mai_ctl 한 줄을 3초마다(화면이 보일 때만) — 바뀌었을 때만 cb */
const ctlPoll = <T,>(id: string, cb: (v: T | null) => void, err: (e: Error) => void): Unsubscribe => {
  let last = '\u0000'; let stop = false;
  const run = async () => {
    if (stop || (typeof document !== 'undefined' && document.visibilityState === 'hidden' && last !== '\u0000')) return;
    try { const v = await ctlGet<T>(id); if (stop) return; const k = JSON.stringify(v); if (k !== last) { last = k; cb(v); } } catch (e) { if (!stop) err(e as Error); }
  };
  void run(); const t = setInterval(() => { void run(); }, CTL_POLL_MS);
  return () => { stop = true; clearInterval(t); };
};
/** 마이 상태(Supabase) — at 은 ISO 글자라 Firebase 시각처럼 toMillis 를 붙인다 */
const statusOf = (d: Record<string, unknown> | null): AgentStatus | null => {
  if (!d) return null;
  const ms = typeof d.at === 'string' ? Date.parse(d.at) : 0;
  return { ...(d as AgentStatus), at: ms ? { toMillis: () => ms } : null };
};

/** 도우미가 마지막 소식을 보낸 지 90초 안이면 연결됨 (도우미는 40초마다 알린다) */
export const AGENT_ONLINE_MS = 90_000;
export const agentOnline = (s: AgentStatus | null, now = Date.now()) =>
  !!s?.at && typeof s.at.toMillis === 'function' && now - s.at.toMillis() < AGENT_ONLINE_MS;

/** 명령 보내기 — id 가 바뀌면 도우미가 새 명령으로 안다 */
/** 돌려주는 값 = 명령 id — 마이 상태의 lastCmd 가 이 값이 되면 마이가 받은 것 */
export const sendAgentCommand = async (uid: string, name: AgentCmdName, args: AgentCmdArgs): Promise<string> => {
  const id = crypto.randomUUID();
  if (await viaCtl()) { await ctlPut('cmd', { id, name, args, at: new Date().toISOString() }); return id; }
  await setDoc(controlRef(uid), { cmd: { id, name, args, at: serverTimestamp() }, webSeenAt: serverTimestamp() }, { merge: true });
  return id;
};
export const sendAgentStop = async (uid: string): Promise<void> => {
  if (await viaCtl()) { await ctlPut('stop', { id: crypto.randomUUID(), at: new Date().toISOString() }); return; }
  await setDoc(controlRef(uid), { stop: { id: crypto.randomUUID(), at: serverTimestamp() }, webSeenAt: serverTimestamp() }, { merge: true });
};
/** 웹이 보고 있다고 알린다 — 도우미가 명령을 3초마다 확인한다(안 보면 30초마다).
 *  돌려주는 값 = 서버 시계 − 이 컴퓨터 시계(ms). 컴퓨터 시계가 틀려도 '연결됨'을 맞게 재려고(못 재면 0) */
export const agentHeartbeat = async (uid: string): Promise<number> => {
  if (await viaCtl()) { await ctlPut('webseen', { at: new Date().toISOString() }); return 0; }
  const t0 = Date.now();
  await setDoc(controlRef(uid), { webSeenAt: serverTimestamp() }, { merge: true });
  try {
    const s = await getDocFromServer(controlRef(uid));
    const at = (s.data() as { webSeenAt?: { toMillis(): number } } | undefined)?.webSeenAt;
    const t1 = Date.now();
    return at && typeof at.toMillis === 'function' ? at.toMillis() - Math.round((t0 + t1) / 2) : 0;
  } catch {
    return 0;
  }
};

export const watchAgentStatus = (uid: string, cb: (s: AgentStatus | null) => void, err: (e: Error) => void = () => {}): Unsubscribe => {
  let un: Unsubscribe | null = null; let stop = false;
  void viaCtl().then((on) => {
    if (stop) return;
    un = on ? ctlPoll<Record<string, unknown>>('status', (d) => cb(statusOf(d)), err)
      : onSnapshot(statusRef(uid), (s) => cb(s.exists() ? (s.data() as AgentStatus) : null), err);
  });
  return () => { stop = true; un?.(); };
};
export const watchAgentDatasetMeta = (uid: string, cb: (m: AgentDatasetMeta | null) => void, err: (e: Error) => void = () => {}): Unsubscribe => {
  let un: Unsubscribe | null = null; let stop = false;
  void viaSb().then((sb) => {
    if (stop) return;
    un = sb ? sbPoll(sbSaleMeta, cb, err, (a, b) => (a?.version ?? 0) === (b?.version ?? 0) && (a?.count ?? 0) === (b?.count ?? 0))
      : onSnapshot(metaRef(uid), (s) => cb(s.exists() ? (s.data() as AgentDatasetMeta) : null), err);
  });
  return () => { stop = true; un?.(); };
};

export const watchAgentQueue = (uid: string, cb: (items: AgentQueueItem[]) => void, err: (e: Error) => void = () => {}): Unsubscribe => {
  const emit = (items: unknown) => cb(Array.isArray(items) ? items.filter((x): x is AgentQueueItem => !!x && typeof x === 'object' && (typeof (x as AgentQueueItem).case === 'string' || typeof (x as AgentQueueItem).dong === 'string')) : []);
  let un: Unsubscribe | null = null; let stop = false;
  void viaCtl().then((on) => {
    if (stop) return;
    un = on ? ctlPoll<{ items?: unknown }>('queue', (d) => {
      // 처음 한 번 — Supabase 에 대기열이 없으면 Firebase 에 있던 것을 옮겨 온다(2026-12-05)
      if (!d) { void getDoc(queueRef(uid)).then((s) => { const it = s.exists() ? (s.data() as { items?: unknown }).items : null; if (Array.isArray(it) && it.length) void ctlPut('queue', { items: it }); }).catch(() => {}); }
      emit(d?.items);
    }, err)
      : onSnapshot(queueRef(uid), (s) => emit(s.exists() ? (s.data() as { items?: unknown }).items : null), err);
  });
  return () => { stop = true; un?.(); };
};
/** 대기열 통째로 다시 적기 (200건까지) */
export const saveAgentQueue = async (uid: string, items: AgentQueueItem[]): Promise<void> => {
  const body = { items: items.slice(0, 200).map((x) => (x.dong
    ? { case: '', dong: x.dong, lawd: x.lawd ?? '', sgg: x.sgg ?? '', dongName: x.dongName ?? '', kind: x.kind ?? '', level: x.level ?? 'dong', at: x.at }
    : { case: x.case, addr: x.addr ?? '', kind: x.kind ?? '', at: x.at })) };   // 사건도 종류(고르면) — 도우미가 사건 종류와 다르면 건너뛴다
  if (await viaCtl()) { await ctlPut('queue', body); return; }
  await setDoc(queueRef(uid), body);
};

/** 모은 동네(최근에 모은 순) + full2y(2년치 채우기를 끝낸 '시군구코드|종류' → 날짜, MyAgent 2026-12-04 부터) */
export const watchAgentCoverage = (uid: string, cb: (list: Array<AgentCoverage & { key: string }>, full2y: Record<string, string>) => void, err: (e: Error) => void = () => {}): Unsubscribe => {
  type CovDoc = { dongs?: Record<string, AgentCoverage>; full2y?: Record<string, string> };
  const listOf = (dongs: Record<string, AgentCoverage> | null | undefined) => Object.entries(dongs ?? {}).map(([key, v]) => ({ key, ...v })).sort((a, b) => (b.at || 0) - (a.at || 0));
  const emit = (d: CovDoc | null | undefined) => cb(listOf(d?.dongs), d?.full2y && typeof d.full2y === 'object' ? d.full2y : {});
  let un: Unsubscribe | null = null; let stop = false;
  void viaSb().then((sb) => {
    if (stop) return;
    un = sb ? sbPoll(async () => (await sbMaiGet<CovDoc>('saleData/coverage')) ?? {}, emit, err, (a, b) => JSON.stringify(a) === JSON.stringify(b))
      : onSnapshot(coverageRef(uid), (s) => emit(s.exists() ? (s.data() as CovDoc) : null), err);
  });
  return () => { stop = true; un?.(); };
};

/** JSON 조각 하나 → 레코드들 (깨진 조각은 건너뛴다) */
export const parseSaleChunk = (text: unknown): SaleRecord[] => {
  if (typeof text !== 'string') return [];
  try {
    const arr = JSON.parse(text) as unknown;
    return Array.isArray(arr) ? arr.filter((x): x is SaleRecord => !!x && typeof x === 'object') : [];
  } catch {
    return [];
  }
};

/** 요약 + 조각을 읽어 모은 물건 전부 */
/** 공용 매각물건 — 머리 문서(판 번호)만 읽고, 이 브라우저에 같은 판이 있으면 그것을 쓴다. 새로고침마다 조각 전부를 다시 받아 4초 걸리던 것(2026-11-30) */
export const loadAgentDatasetCachedMeta = async (): Promise<{ recs: SaleRecord[]; meta: AgentDatasetMeta | null }> => {
  const { browserCacheGet, browserCachePut, browserCacheDropPrefix } = await import('./browserCache');
  const sb = await viaSb();
  let meta: AgentDatasetMeta | null;
  if (sb) meta = await sbSaleMeta();
  else { const m = await getDoc(metaRef('')); meta = m.exists() ? (m.data() as AgentDatasetMeta) : null; }
  if (!meta) return { recs: [], meta: null };
  const pre = `${sb ? 'sbSale_' : ''}saleDataset_`;
  const key = `${pre}${meta.version ?? 0}_${meta.count ?? 0}_${meta.chunks ?? 0}_${meta.updatedAt?.toMillis?.() ?? 0}`;   // 마이 · 웹이 새로 적으면 판 · 시각이 바뀐다
  const hit = await browserCacheGet<SaleRecord[]>(key, 7 * 24 * 3600 * 1000);
  if (hit?.length) return { recs: hit, meta };
  const got = await loadAgentDataset('');
  if (got.recs.length) void browserCachePut(key, got.recs).then(() => browserCacheDropPrefix(pre, key));   // 옛 판은 지운다
  return { recs: got.recs, meta: got.meta ?? meta };
};
export const loadAgentDatasetCached = async (): Promise<SaleRecord[]> => (await loadAgentDatasetCachedMeta()).recs;
/* 건축연도 빈 매각사례는 화면이 조회한 지역만 saleYears.fillSaleYears 로 채운다 — 불러올 때 전국을 한꺼번에 묻지 않는다(2026-12-04 사용자) */
/* 받는 중인 것은 같이 쓴다 — 매각분석 화면과 낙찰가예측이 1만 건을 동시에 두 번 받아 처음 몇 초 버벅였다(2026-12-10). 끝나면 비워 다음엔 새로 */
let sbLoading: Promise<{ recs: SaleRecord[]; meta: AgentDatasetMeta | null }> | null = null;
export const loadAgentDataset = async (uid: string): Promise<{ recs: SaleRecord[]; meta: AgentDatasetMeta | null }> => {
  if (await viaSb()) {
    sbLoading ??= (async () => {
      const meta = await sbSaleMeta();
      const rows = await sbSaleAll(meta?.count);
      return { recs: rows.map(recOfRow), meta };
    })().finally(() => { sbLoading = null; });
    const { recs, meta } = await sbLoading;
    return { recs: recs.slice(), meta };
  }
  const m = await getDoc(metaRef(uid));
  if (!m.exists()) return { recs: [], meta: null };
  const meta = m.data() as AgentDatasetMeta;
  const snaps = await getDocs(chunksCol());
  const parts = snaps.docs.map((d) => d.data() as { i?: number; data?: string })
    .filter((d) => typeof d.i === 'number' && d.i < meta.chunks)
    .sort((a, b) => (a.i ?? 0) - (b.i ?? 0));
  const recs = parts.flatMap((p) => parseSaleChunk(p.data));
  return { recs, meta };
};

/** 레코드를 700KB 이하 JSON 조각으로 — Firestore 문서 1MB 제한(auction-web splitChunks 와 같다) */
const splitSaleChunks = (recs: SaleRecord[], limit = 700_000): string[] => {
  const out: string[] = [];
  let cur: string[] = [];
  let size = 2;
  for (const r of recs) {
    const t = JSON.stringify(r);
    const bytes = new TextEncoder().encode(t).length + 1;
    if (cur.length && size + bytes > limit) { out.push(`[${cur.join(',')}]`); cur = []; size = 2; }
    cur.push(t); size += bytes;
  }
  if (cur.length || !out.length) out.push(`[${cur.join(',')}]`);
  return out;
};

/** 웹(파일 불러오기)에서 공용 매각물건 자료를 통째로 저장 — 그 사이 MyAgent 수집 등으로 바뀌었으면(expectVersion 이 다르면) 저장하지 않는다.
 *  auction-web saveDataset 과 같은 모양(by: 'web'). 저장한 새 버전을 돌려준다 */
export const saveSaleDataset = async (recs: SaleRecord[], expectVersion: number | null): Promise<number> => {
  if (recs.length > 20_000) throw new Error('한 번에 20,000건까지 저장할 수 있습니다.');
  if (await viaSb()) {
    // Supabase — 판(마지막 고친 시각)이 그대로일 때만. 새 목록을 덮어쓰고 목록에 없는 사건은 지운다(12-02 마이도 Supabase 원본 — Firebase 에는 쓰지 않는다)
    const cur = await sbSaleMeta();
    if (expectVersion !== null && (cur?.version ?? 0) !== expectVersion) throw new Error('그 사이 MyAgent 수집 등으로 자료가 바뀌었습니다 — 다시 불러온 뒤 해 주세요.');
    const sb = await sbClient();
    const rows = new Map<string, SaleRow>();
    recs.forEach((x) => { const r = rowOfRec(x); if (r) rows.set(`${r.case_no}\u0000${r.addr}`, r); });
    const list = [...rows.values()];
    for (let i = 0; i < list.length; i += 500) { const { error } = await sb.from('auction_sales').upsert(list.slice(i, i + 500), { onConflict: 'case_no,addr' }); if (error) throw new Error(error.message); }
    const gone = (await sbSaleAll()).filter((r) => !rows.has(`${r.case_no}\u0000${r.addr}`));
    for (const r of gone) { const { error } = await sb.from('auction_sales').delete().eq('case_no', r.case_no).eq('addr', r.addr); if (error) throw new Error(error.message); }
    return (await sbSaleMeta())?.version ?? 0;
  }
  return saveSaleDatasetFb(recs, expectVersion);
};
const saveSaleDatasetFb = async (recs: SaleRecord[], expectVersion: number | null): Promise<number> => {
  const chunks = splitSaleChunks(recs);
  if (chunks.length > 400) throw new Error('자료가 너무 큽니다.');
  return runTransaction(db(), async (tx) => {
    const cur = await tx.get(metaRef());
    const curMeta = cur.exists() ? (cur.data() as AgentDatasetMeta) : null;
    const curVersion = curMeta?.version ?? 0;
    if (expectVersion !== null && curVersion !== expectVersion) throw new Error('그 사이 MyAgent 수집 등으로 자료가 바뀌었습니다 — 다시 불러온 뒤 해 주세요.');
    const version = curVersion + 1;
    chunks.forEach((data, i) => tx.set(doc(chunksCol(), String(i)), { i, data, v: version }));
    for (let i = chunks.length; i < (curMeta?.chunks ?? 0); i += 1) tx.delete(doc(chunksCol(), String(i)));
    tx.set(metaRef(), { count: recs.length, chunks: chunks.length, version, by: 'web', updatedAt: serverTimestamp() });
    return version;
  });
};

/** 예전에 이 계정 아래(users/{uid}) 쌓인 모은 물건 · 모은 동네를 공용 자리(saleData)로 한 번 옮긴다.
 *  공용 자리에 이미 있으면 건드리지 않는다. 옮겼으면 true. 예전 자리는 그 계정 본인만 읽을 수 있어, 쌓은 계정으로 열 때 옮겨진다 */
export const migrateLegacyAgentData = async (uid: string): Promise<boolean> => {
  if (!uid) return false;
  let moved = false;
  try {
    const [shared, legacy] = await Promise.all([getDoc(metaRef()), getDoc(legacyMetaRef(uid)).catch(() => null)]);
    if (!shared.exists() && legacy?.exists()) {
      const meta = legacy.data() as AgentDatasetMeta;
      const snaps = await getDocs(collection(db(), 'users', uid, 'datasets', 'main', 'chunks'));
      const parts = snaps.docs.map((d) => d.data() as { i?: number; data?: string; v?: number })
        .filter((d) => typeof d.i === 'number' && d.i < meta.chunks && typeof d.data === 'string');
      if (parts.length) {
        // 조각을 먼저, 요약을 나중에 — 요약이 보이는 순간 조각이 다 있게
        for (const p of parts) await setDoc(doc(chunksCol(), String(p.i)), { i: p.i, data: p.data, v: 1 });
        await setDoc(metaRef(), { count: meta.count, chunks: meta.chunks, version: 1, by: 'web', updatedAt: serverTimestamp() });
        moved = true;
      }
    }
  } catch (e) {
    console.warn('[saleData] 모은 물건 옮기기 실패', e);
  }
  try {
    const [shared, legacy] = await Promise.all([getDoc(coverageRef()), getDoc(legacyCoverageRef(uid)).catch(() => null)]);
    const dongs = legacy?.exists() ? (legacy.data() as { dongs?: Record<string, unknown> }).dongs : null;
    if (!shared.exists() && dongs && Object.keys(dongs).length) { await setDoc(coverageRef(), { dongs }); moved = true; }
  } catch (e) {
    console.warn('[saleData] 모은 동네 옮기기 실패', e);
  }
  try {
    const [shared, legacy] = await Promise.all([getDoc(queueRef()), getDoc(legacyQueueRef(uid)).catch(() => null)]);
    const items = legacy?.exists() ? (legacy.data() as { items?: unknown }).items : null;
    if (!shared.exists() && Array.isArray(items) && items.length) { await setDoc(queueRef(), { items: items.slice(0, 200) }); moved = true; }
  } catch (e) {
    console.warn('[saleData] 대기열 옮기기 실패', e);
  }
  return moved;
};

/* ===== 기일 목록(탱크옥션 기일별물건) — 계마다 한 문서. 도우미가 조회수를, 웹이 CSV(입찰자수 · 2위)를 넣는다(2026-11-14) ===== */
export type DayListRow = { key: string; tid?: string; kind?: string; addr?: string; area?: number | null; appr?: number; min?: number; sold?: number; second?: number; bids?: number; status?: string; views?: Record<string, number> };
export type DayListDoc = { id: string; date: string; court: string; dept: string; rows: DayListRow[]; by: string; at: number };
const dayCol = () => collection(db(), 'saleData', 'dayList', 'days');
const dayDocOf = (d: { id: string; data(): unknown }): DayListDoc => {
  const x = d.data() as Partial<DayListDoc> & { at?: unknown };
  return { id: d.id, date: String(x.date ?? ''), court: String(x.court ?? ''), dept: String(x.dept ?? ''), rows: Array.isArray(x.rows) ? x.rows : [], by: String(x.by ?? ''), at: atMs(x.at) };
};
const DAY_PREFIX = 'saleData/dayList/days/';
/** mai_docs 줄 → Firestore 문서처럼(id · data()) */
const asDoc = (r: { path: string; data: Record<string, unknown> }) => ({ id: r.path.slice(r.path.lastIndexOf('/') + 1), data: () => r.data });
/** 그 매각기일의 문서 전부(계마다 + CSV) */
export const loadDayLists = async (date: string): Promise<DayListDoc[]> =>
  (await viaSb()) ? (await sbMaiList(DAY_PREFIX, (q) => q.eq('data->>date', date))).map(asDoc).map(dayDocOf)
    : (await getDocs(query(dayCol(), where('date', '==', date)))).docs.map(dayDocOf);
/** 기간 안 매각기일 문서 전부 — 기일 달력(한 달) */
export const loadDayListsRange = async (from: string, to: string): Promise<DayListDoc[]> =>
  (await viaSb()) ? (await sbMaiList(DAY_PREFIX, (q) => q.gte('data->>date', from).lte('data->>date', to))).map(asDoc).map(dayDocOf)
    : (await getDocs(query(dayCol(), where('date', '>=', from), where('date', '<=', to)))).docs.map(dayDocOf);
/** CSV(엑셀) 줄 — 그 매각기일의 '날짜_csv' 문서로 통째 저장 */
export const saveDayCsv = async (date: string, rows: DayListRow[]): Promise<void> => {
  if (await viaSb()) { await sbMaiPut(`${DAY_PREFIX}${date}_csv`, { date, court: '', dept: '', sptCd: '', dptCd: '', rows: rows.slice(0, 600), by: 'web', at: new Date().toISOString() }); return; }
  await setDoc(doc(dayCol(), `${date}_csv`), { date, court: '', dept: '', sptCd: '', dptCd: '', rows: rows.slice(0, 600), by: 'web', at: serverTimestamp() });
};

/* ===== 사건별 날짜별 조회수(탱크옥션 차트) — 사건(tid)마다 한 문서, 마이가 넣는다(2026-11-14) ===== */
export type HitDoc = {
  key: string; tid: string; dong: string; addr: string; kind: string; area: number | null; appr: number; min: number; sold: number; bids: number; second: number;
  fails: number; next: string; state: string; asOf: string; ev: { d: string; l: string }[]; hd: string[]; hc: number[]; he: number[]; at: number;
  /** 채권자 — '주택도시보증공사'(허그)면 허그가 보증금 채권으로 입찰할 가능성이 높다(2026-11-16). 없으면 '' */
  creditor: string;
  /** 낙찰자 — 탱크 표기 그대로 가림 글자(김○○, 주○○○○○○○ = 주택도시보증공사). 매각 전이거나 못 읽으면 ''(2026-11-17) */
  winner: string;
  /** 법원(마이 이름 '인천-본원') — 마이가 법원에 없는 값만 넣는 새 꼴(agent.py HIT_COURT_ONLY)이면 나머지(주소 · 종류 · 면적 · 감정가 · 최저가 · 매각가 · 유찰 · 기일 · 현황)는 이 법원 · 사건번호로 법원 자료에서 채운다 */
  court: string;
};
/** 기일별물건 달력 숫자 — 모든 법원 · 계 · 날짜 · 건수, 달마다 문서 하나(마이가 탱크옥션을 열 때 저장). 어느 법원으로 갈지(2026-11-16) */
export type CalRow = { d: string; court: string; dept: string; n: number };
export const loadCal = async (month: string): Promise<CalRow[]> => {
  const x = (await viaSb()) ? ((await sbMaiGet<{ rows?: CalRow[] }>(`saleData/dayList/cal/${month}`)) ?? undefined)
    : ((await getDoc(doc(db(), 'saleData', 'dayList', 'cal', month))).data() as { rows?: CalRow[] } | undefined);
  return Array.isArray(x?.rows) ? x!.rows.filter((r) => r && typeof r.d === 'string' && typeof r.court === 'string').map((r) => ({ d: r.d, court: r.court, dept: String(r.dept ?? ''), n: Number(r.n) || 0 })) : [];
};
/** 그 동의 사건 전부 */
/** 여러 동을 한 번에(시군구 · 시도 범위, 2026-12-04) — Supabase 는 in 하나, Firebase 는 30개씩 */
export const loadHitsIn = async (dongs: string[]): Promise<HitDoc[]> => {
  const ds = [...new Set(dongs.filter(Boolean))]; if (!ds.length) return [];
  if (await viaSb()) {
    const out: Array<{ path: string; data: Record<string, unknown> }> = [];
    for (let i = 0; i < ds.length; i += 80) out.push(...await sbMaiList('saleData/dayList/hits/', (q) => q.in('data->>dong', ds.slice(i, i + 80))));
    const old = hitDocsOf(out.map(asDoc));
    const set = new Set(ds);
    return [...old, ...await slimHitsWhere((x) => set.has(String(x.dong ?? '')), (h) => set.has(h.dong))];
  }
  const snaps = [];
  for (let i = 0; i < ds.length; i += 30) snaps.push(...(await getDocs(query(collection(db(), 'saleData', 'dayList', 'hits'), where('dong', 'in', ds.slice(i, i + 30))))).docs);
  return hitDocsOf(snaps);
};
/** 그 매각기일 사건 전부(MyAgent 가 기일 전날 법원 단위로 받은 차트) — 동과 상관없이 */
export const loadHitsByNext = async (day: string): Promise<HitDoc[]> => {
  if (await viaSb()) return [...hitDocsOf((await sbMaiList('saleData/dayList/hits/', (q) => q.eq('data->>next', day))).map(asDoc)), ...await slimHitsWhere((x) => x.date === day, (h) => h.next === day)];
  return hitDocsOf((await getDocs(query(collection(db(), 'saleData', 'dayList', 'hits'), where('next', '==', day)))).docs);
};
/** 사건번호(key)로 — 기일 결과가 들어오면 next 가 다음 기일로 바뀌어 loadHitsByNext 로는 그날 사건이 빠진다(2026-12-11) */
export const loadHitsByKeys = async (keys: string[]): Promise<HitDoc[]> => {
  const ks = [...new Set(keys.filter(Boolean))]; if (!ks.length) return [];
  if (await viaSb()) {
    const out: Array<{ path: string; data: Record<string, unknown> }> = [];
    for (let i = 0; i < ks.length; i += 80) out.push(...await sbMaiList('saleData/dayList/hits/', (q) => q.in('data->>key', ks.slice(i, i + 80))));
    return enrichHits(hitDocsOf(out.map(asDoc)));
  }
  const snaps = [];
  for (let i = 0; i < ks.length; i += 30) snaps.push(...(await getDocs(query(collection(db(), 'saleData', 'dayList', 'hits'), where('key', 'in', ks.slice(i, i + 30))))).docs);
  return hitDocsOf(snaps);
};
export const loadHits = async (dong: string): Promise<HitDoc[]> => {
  if (await viaSb()) return loadHitsIn([dong]);
  return hitDocsOf((await getDocs(query(collection(db(), 'saleData', 'dayList', 'hits'), where('dong', '==', dong)))).docs);
};

/* ===== 법원 값 붙이기(2026-12-16 사용자 규칙 '중복은 받지 않고 법원 걸로') =====
 * 새 꼴 조회수 문서(agent.py HIT_COURT_ONLY 켜면)는 법원에 없는 값만(조회수 · 응찰자 수 · 2등가 · 낙찰자 · 채권자) + 법원 이름(court).
 * 주소 · 동 · 종류 · 면적 · 감정가 · 최저가 · 매각가 · 유찰 · 기일 · 현황 · 1차 매각기일은 법원 자료(courtItems · courtResults)에서 법원 · 사건번호 · 물건번호로.
 * 예전 문서(주소가 든 것)는 그 값 그대로 — 화면 숫자가 바뀌지 않게. 새 꼴 문서가 하나도 없으면 법원 자료를 읽지 않는다(느려지지 않게) */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CourtRow = any;
const isSlim = (h: HitDoc) => !h.addr && !!h.court;
let slimAny: { at: number; p: Promise<boolean> } | null = null;
const hasSlimHits = (): Promise<boolean> => {
  if (!slimAny || Date.now() - slimAny.at > 10 * 60 * 1000) {
    /* 표시 문서 한 장(경로로 바로) — 조회수 문서 전체를 훑지 않게. 마이가 새 꼴로 저장을 시작하면 적는다 */
    slimAny = { at: Date.now(), p: sbMaiGet<{ courtOnly?: boolean }>('saleData/dayList/hitsMode').then((x) => !!x?.courtOnly).catch(() => false) };
  }
  return slimAny.p;
};
let courtIdxMemo: { at: number; p: Promise<{ idx: Map<string, CourtRow[]>; rows: CourtRow[] }> } | null = null;
/** '인천-본원|2026-500727|1' → 그 물건의 법원 줄(진행 · 예정 + 지난 결과), 날짜 순 */
const courtIdx = () => {
  if (!courtIdxMemo || Date.now() - courtIdxMemo.at > 10 * 60 * 1000) {
    courtIdxMemo = { at: Date.now(), p: (async () => {
      const [{ loadCourtItems, loadCourtResults }, { courtToTank }] = await Promise.all([import('./courtItems'), import('./courtDay')]);
      const [it, res] = await Promise.all([loadCourtItems(), loadCourtResults()]);
      const rows: CourtRow[] = [...(it?.rows ?? []), ...res];
      const idx = new Map<string, CourtRow[]>();
      for (const x of rows) {
        const m = /^(\d{4})타경(\d+)$/.exec(String(x.case ?? '')); if (!m) continue;
        const k = `${courtToTank(x.court)}|${m[1]}-${Number(m[2])}|${Number(x.pn) || 1}`;
        const l = idx.get(k) ?? []; l.push(x); idx.set(k, l);
      }
      for (const l of idx.values()) l.sort((a, b) => String(a.date ?? '').localeCompare(String(b.date ?? '')) || Number(!!a.result) - Number(!!b.result));   /* 같은 날이면 결과 줄이 뒤(앞선다) */
      return { idx, rows };
    })() };
    courtIdxMemo.p.catch(() => { courtIdxMemo = null; });
  }
  return courtIdxMemo.p;
};
const hitCourtKey = (h: Pick<HitDoc, 'court' | 'key'>) => { const m = /^(\d{4}-\d+)(?:\((\d+)\))?$/.exec(h.key); return m ? `${h.court}|${m[1]}|${Number(m[2]) || 1}` : ''; };
/** 새 꼴 문서에 법원 값 채우기 — 그 물건의 가장 늦은 기일 줄(지금 상태) 기준. 1차 매각기일은 유찰 0회 줄이 있을 때만(없으면 비움, 추정 안 함) */
export const enrichHits = async (hs: HitDoc[]): Promise<HitDoc[]> => {
  if (!hs.some(isSlim)) return hs;
  const [{ idx }, { courtItemArea }, { courtKindName, courtStatusOf }] = await Promise.all([courtIdx(), import('./courtItems'), import('./courtDay')]);
  return hs.map((h) => {
    if (!isSlim(h)) return h;
    const l = idx.get(hitCourtKey(h)); if (!l?.length) return h;
    const x = l[l.length - 1]; const first = l.find((r) => !Number(r.fails) && r.date)?.date ?? '';
    return { ...h, dong: String(x.dong ?? ''), addr: [x.sido, x.sigu, x.dong, x.lot, x.bld, x.unit].filter(Boolean).join(' '), kind: courtKindName(x), area: courtItemArea(x) || null,
      appr: Number(x.appr) || 0, min: Number(x.min) || 0, sold: Number(x.sold) || 0, fails: Number(x.fails) || 0, next: String(x.date ?? ''), state: courtStatusOf(x),
      ev: h.ev.length ? h.ev : first ? [{ d: String(first), l: '1차 매각기일' }] : [] };   /* 기일 이력은 마이 값 그대로 — 법원엔 지난 회차가 없다(2026-12-17) */
  });
};
/** 새 꼴 문서 중 법원 줄 조건(동 · 기일)에 맞는 것 — 법원 줄 → 사건번호 → 문서 → 채운 뒤 다시 거름 */
const slimHitsWhere = async (pick: (x: CourtRow) => boolean, keep: (h: HitDoc) => boolean): Promise<HitDoc[]> => {
  if (!(await hasSlimHits())) return [];
  const { rows } = await courtIdx();
  const keys = new Set<string>();
  for (const x of rows) {
    if (!pick(x)) continue;
    const m = /^(\d{4})타경(\d+)$/.exec(String(x.case ?? '')); if (!m) continue;
    const k = `${m[1]}-${Number(m[2])}`; keys.add(k); keys.add(`${k}(${Number(x.pn) || 1})`);
  }
  const ks = [...keys]; const out: Array<{ path: string; data: Record<string, unknown> }> = [];
  for (let i = 0; i < ks.length; i += 80) out.push(...await sbMaiList('saleData/dayList/hits/', (q) => q.in('data->>key', ks.slice(i, i + 80)).not('data->court', 'is', null).is('data->addr', null)));
  return (await enrichHits(hitDocsOf(out.map(asDoc)))).filter((h) => isSlim({ ...h, addr: '' }) && keep(h));
};
/* 조회 날짜 — 날짜가 하루씩 빠짐없이 이어져(12-16 1만 850건 전부 확인) 문서에는 첫날(h0)만 두고 여기서 hc 길이만큼 다시 편다. 예전 문서(hd 목록)도 그대로 읽는다(2026-12-16 DB 줄이기) */
const hitDays = (h0: unknown, n: number): string[] => {
  const m = typeof h0 === 'string' ? h0.match(/^(\d{4})-(\d{2})-(\d{2})/) : null; if (!m || n <= 0) return [];
  const t0 = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return Array.from({ length: n }, (_, i) => new Date(t0 + i * 864e5).toISOString().slice(0, 10));
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const hitDocsOf = (docs: any[]): HitDoc[] => {
  return docs.map((d) => {
    const x = d.data() as Partial<HitDoc> & { at?: unknown };
    const n = (v: unknown) => (typeof v === 'number' ? v : 0); const arr = <T,>(v: unknown) => (Array.isArray(v) ? (v as T[]) : []);
    return { key: String(x.key ?? ''), tid: String(x.tid ?? d.id), dong: String(x.dong ?? ''), addr: String(x.addr ?? ''), kind: String(x.kind ?? ''), area: typeof x.area === 'number' ? x.area : null,
      appr: n(x.appr), min: n(x.min), sold: n(x.sold), bids: n(x.bids), second: n(x.second), fails: n(x.fails), next: String(x.next ?? ''), state: String(x.state ?? ''), asOf: String(x.asOf ?? ''),
      ev: arr<{ d: string; l: string }>(x.ev), hd: Array.isArray(x.hd) ? arr<string>(x.hd) : hitDays((x as { h0?: unknown }).h0, arr<number>(x.hc).length), hc: arr<number>(x.hc), he: arr<number>(x.he), at: atMs(x.at), creditor: String(x.creditor ?? ''), winner: String(x.winner ?? ''), court: String(x.court ?? '') };
  });
};

/* ===== 예상 매도가 2 — 운영진이 알아본 매도 가능 가격 · 고른 칸(1 계산 · 2 직접), 사건 열쇠마다 한 문서 map(2026-11-20 사용자 저가매수 · 관심물건 시안) ===== */
export type Sale2 = { p: number; use: 1 | 2 };
const sale2Ref = () => doc(db(), 'saleData', 'dayList', 'sale2', 'main');
const SALE2_PATH = 'saleData/dayList/sale2/main';
export const loadSale2 = async (): Promise<Record<string, Sale2>> => {
  let m: Record<string, unknown>;
  if (await viaSb()) m = (await sbMaiGet<{ m?: Record<string, unknown> }>(SALE2_PATH))?.m ?? {};
  else { const snap = await getDocFromServer(sale2Ref()).catch(() => getDoc(sale2Ref())); m = (snap.exists() ? (snap.data() as { m?: Record<string, unknown> }).m : null) ?? {}; }
  const out: Record<string, Sale2> = {};
  Object.entries(m).forEach(([k, v]) => { const x = v as { p?: unknown; use?: unknown }; const p = typeof x?.p === 'number' && Number.isFinite(x.p) ? x.p : 0; out[k] = { p, use: x?.use === 2 ? 2 : 1 }; });
  return out;
};
/** 한 사건만 바꾼다(merge) — null 이면 지운다 */
export const saveSale2 = async (key: string, v: Sale2 | null): Promise<void> => {
  if (await viaSb()) {   // Supabase — 한 장을 읽어 그 사건만 바꿔 다시 쓴다
    const m = { ...((await sbMaiGet<{ m?: Record<string, Sale2> }>(SALE2_PATH))?.m ?? {}) };
    if (v) m[key] = { p: Math.max(0, Math.round(v.p)), use: v.use }; else delete m[key];
    await sbMaiPut(SALE2_PATH, { m, at: new Date().toISOString() });
    return;
  }
  await setDoc(sale2Ref(), { m: { [key]: v ? { p: Math.max(0, Math.round(v.p)), use: v.use } : deleteField() }, at: serverTimestamp() }, { merge: true });
};

