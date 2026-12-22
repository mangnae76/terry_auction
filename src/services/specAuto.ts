/* 매각물건명세서 자동 받기(운영진만, 2026-12-04).
 * 물건을 등록했을 때 · 권리분석 서류의 '매물명세' 칸이 비어 있을 때 마이에게 spec 명령을 보내고,
 * 마이가 법원경매정보 '파일저장'으로 받은 PDF 를 그 물건의 매물명세 칸(extraPhotos['doc.saleSpec'])에 붙인다 — 손으로 올린 것과 같은 자리 · 같은 꼴.
 * 사용자가 올린 서류는 덮지 않는다(붙이기 직전에 칸이 비었는지 다시 본다).
 *   머리 Supabase mai_docs path 'saleData/dayList/spec/{key}' — state ok(PDF 있음) · none(공개 전) · notfound · nocourt · bad, file 'db' = PDF 있음(마이 save_spec)
 *   PDF  Supabase mai_docs path 'saleData/dayList/specpdf/{key}' — data.b64 (2026-12-05 Firebase → Supabase, 사용자 '다 슈퍼베이스로')
 *   예전 것(Firebase saleData/dayList/spec/{key} · 조각 ~p0 … base64)은 Supabase 에 없을 때만 읽는다
 * 보낸 요청은 이 브라우저(localStorage)에 적는다 — 6시간 안에 같은 사건을 다시 보내지 않는다.
 * 마이가 바쁘거나(다른 수집) 꺼져 있으면 보내지 않고 기다렸다가, 쉬는 때 한 번에(30건까지) 보낸다(바쁠 때 온 명령은 마이가 버린다) */
import { doc, getDoc, type Unsubscribe } from 'firebase/firestore';
import { firestore } from './firebase';
import { getSupabase } from './supabase';
import { agentOnline, sendAgentCommand, watchAgentStatus, type AgentStatus } from './agentRemote';
import { deleteSitePdf, pdfNameOf, saveSitePdf } from './sitePhotoRepository';
import { caseKey } from './bidPredict';
import { isAdminEmail } from './accessControl';
import { useAuctionStore } from '../stores/auctionStore';
import { useAuthStore } from '../stores/authStore';
import type { AuctionDetail } from '../types/auction';
import { loadSpecDraw, saveSpecDraw, specDrawDocHtml, specdEntry, isSpecdEntry, type SpecDraw } from './specDrawView';

export const SPEC_SLOT = 'doc.saleSpec';
export type SpecHead = { key: string; state: string; court: string; no: string; pn: number; name: string; n: number; at: number; file?: string };
/** 보낸 요청 하나 — at 요청 시각 · sent 보낸 시각(0 이면 아직) · cmd 명령 id · prevAt 그때 있던 머리 시각(이보다 새 머리가 오면 답) */
type Req = { key: string; line: string; id: string; at: number; sent: number; cmd: string; prevAt: number; why: string; fail?: string; attached?: string };

const LOG_KEY = 'ta.spec.req.v1';
const AGAIN_MS = 6 * 3600_000;      // 같은 사건 다시 보내기까지
const FAIL_AGAIN_MS = 24 * 3600_000; // 못 찾음 · 법원 이름 틀림은 하루 뒤에
const WAIT_MS = 30 * 60_000;        // 보내고 이만큼 답이 없으면 '응답 없음'

const db = () => {
  if (!firestore) throw new Error('Firestore 가 준비되지 않았습니다.');
  return firestore;
};
const headRef = (key: string) => doc(db(), 'saleData', 'dayList', 'spec', key);
const atMs = (v: unknown): number => {
  if (v && typeof (v as { toMillis?: unknown }).toMillis === 'function') return (v as { toMillis(): number }).toMillis();
  if (typeof v === 'number') return v;
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isFinite(t) ? t : 0; }
  return 0;
};
/* ---------- Supabase(2026-12-05) ---------- */
const SB_PRE = 'saleData/dayList/spec/';
const POLL_MS = 10_000;        // 요청한 사건 답 기다릴 때
const LIST_POLL_MS = 30_000;   // 목록
const sb = async () => { const c = await getSupabase(); if (!c) throw new Error('Supabase 설정이 없습니다'); return c; };
const sbHead = async (key: string): Promise<SpecHead | null> => {
  const { data, error } = await (await sb()).from('mai_docs').select('data').eq('path', SB_PRE + key).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.data ? headOf(key, data.data as Record<string, unknown>) : null;
};
const fbHead = async (key: string): Promise<SpecHead | null> => {
  try { const s = await getDoc(headRef(key)); return s.exists() ? headOf(s.id, s.data() as Record<string, unknown>) : null; } catch { return null; }
};
const headOf = (id: string, x: Record<string, unknown>): SpecHead => ({
  key: String(x.key ?? id), state: String(x.state ?? ''), court: String(x.court ?? ''), no: String(x.no ?? ''),
  pn: Number(x.pn) || 0, name: String(x.name ?? ''), n: Number(x.n) || 0, at: atMs(x.at), file: String(x.file ?? ''),
});

/* ---------- 사건 → 마이 명령 한 줄 ---------- */
/** 법원 이름 → 마이가 받는 꼴('인천-본원' · '인천-부천' · '서울-중앙'). 못 알아보면 '' */
export const specCourtOf = (name: string): string => {
  const t = String(name ?? '').replace(/\s+/g, '');
  const se = /서울(중앙|동부|서부|남부|북부)지방법원/.exec(t);
  if (se) return `서울-${se[1]}`;
  const mm = /([가-힣]+?)(?:지방법원|지법)/.exec(t);
  const rest = mm ? t.slice((mm.index ?? 0) + mm[0].length) : t;
  const br = /([가-힣]+?)지원/.exec(rest);
  const out = br ? `${mm ? mm[1] : br[1]}-${br[1]}` : mm ? `${mm[1]}-본원` : '';
  return /^[가-힣]{1,6}-[가-힣]{1,6}$/.test(out) ? out : '';
};
/** 사건 열쇠 — '2026-500727' · 물건번호가 있으면 '2026-500727(2)' */
export const specKeyOf = (a: Pick<AuctionDetail, 'caseNumber' | 'propertyNumber'>): string => {
  const k = caseKey(a.caseNumber);
  if (!k || k.includes('(')) return k;
  const pn = Number(String(a.propertyNumber ?? '').replace(/\D/g, ''));
  return pn > 1 ? `${k}(${pn})` : k;
};
/** 마이 spec 명령 한 줄 — '인천-본원|2026타경500727|1|2026-500727(1)'. 법원을 모르면 '' */
const lineOf = (court: string, key: string): string => {
  const m = /^(\d{4})-(\d+)(?:\((\d+)\))?$/.exec(key);
  return court && m ? `${court}|${m[1]}타경${m[2]}|${m[3] ?? ''}|${key}` : '';
};
export const specLineOf = (a: AuctionDetail): string => lineOf(specCourtOf(a.courtName), specKeyOf(a));

/* ---------- 받은 PDF ---------- */
/** 머리 하나 — Supabase 먼저, 없으면 예전 Firebase */
export const loadSpecHead = async (key: string): Promise<SpecHead | null> => (await sbHead(key)) ?? (await fbHead(key));
/** 명세서 머리 전부 — 데이터수집 탭 목록. Supabase 30초마다(예전 Firebase 것은 12-05 다 옮기고 지웠다 — Firebase 는 읽지 않는다) */
export const watchSpecHeads = (cb: (rows: SpecHead[]) => void, err: (e: Error) => void = () => {}): Unsubscribe => {
  let stop = false; const old: SpecHead[] = [];
  const tick = async () => {
    if (stop) return;
    try {
      const { data, error } = await (await sb()).from('mai_docs').select('path,data').like('path', `${SB_PRE}%`).order('path').range(0, 999);
      if (error) throw new Error(error.message);
      const got = new Map<string, SpecHead>();
      old.forEach((h) => got.set(h.key, h));
      (data ?? []).forEach((r: { path: string; data: Record<string, unknown> }) => { const k = r.path.slice(SB_PRE.length); got.set(k, headOf(k, r.data ?? {})); });
      if (!stop) cb([...got.values()].sort((a, b) => b.at - a.at));
    } catch (e) { if (!stop) { stop = true; err(e instanceof Error ? e : new Error(String(e))); } return; }   // 화면이 다시 부르면 새로 시작 — 둘이 겹쳐 돌지 않게 여기서 멈춘다
    if (!stop) setTimeout(() => { void tick(); }, LIST_POLL_MS);
  };
  void tick();
  return () => { stop = true; };
};
/** PDF 를 File 로 — Supabase 파일 저장소, 예전 것은 Firebase 조각을 모은다 */
export const loadSpecFile = async (h: SpecHead): Promise<File | null> => {
  if (h.state !== 'ok' || h.file === 'draw') return null;   // 'draw' — PDF 대신 그리기 자료만 있다(ensureSpecDraw)
  const fname = h.name || `${h.no} 매각물건명세서.pdf`;
  const toFile = (b64: string) => {
    const bin = atob(b64); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], fname, { type: 'application/pdf' });
  };
  if (h.file === 'db') {
    const { data, error } = await (await sb()).from('mai_docs').select('data').eq('path', `saleData/dayList/specpdf/${h.key}`).maybeSingle();
    const b64 = !error && data?.data ? String((data.data as { b64?: string }).b64 ?? '') : '';
    return b64 ? toFile(b64) : null;
  }
  if (h.n < 1) return null;
  const parts = await Promise.all(Array.from({ length: h.n }, (_, i) => getDoc(doc(db(), 'saleData', 'dayList', 'spec', `${h.key}~p${i}`))));
  const b64 = parts.map((p) => String((p.data() as { data?: string } | undefined)?.data ?? '')).join('');
  return b64 ? toFile(b64) : null;
};
/** 목록의 '열기' — 받은 PDF 를 새 창 주소로 */
export const specFileUrl = async (key: string): Promise<string> => {
  const h = await loadSpecHead(key);
  const d = await ensureSpecDraw(key, h);   // 그리기 자료가 있으면(없으면 PDF 를 바꿔 만든다) 다시 그린 한 장
  if (d) return URL.createObjectURL(new Blob([specDrawDocHtml(d, `${(h?.no || key).replace('-', '타경')} 매각물건명세서`)], { type: 'text/html' }));
  const f = h ? await loadSpecFile(h) : null;
  return f ? URL.createObjectURL(f) : '';
};
/** 명세서 그리기 자료 — 있으면 그대로, 없고 PDF 가 있으면 바꿔서 저장하고 PDF 칸은 비운다(깨진 글자가 있으면 PDF 를 남기고 null).
 *  2026-12-15 사용자 '용량도 적고 서버 부담도 없게' — 한 건 PDF 약 400KB → 약 10KB */
export const ensureSpecDraw = async (key: string, head?: SpecHead | null): Promise<SpecDraw | null> => {
  const have = await loadSpecDraw(key).catch(() => null); if (have) return have;
  const h = head === undefined ? await loadSpecHead(key) : head; if (!h || h.state !== 'ok') return null;
  const file = await loadSpecFile(h).catch(() => null); if (!file) return null;
  const { pdfToSpecDraw } = await import('./specDraw');
  const draw = await pdfToSpecDraw(new Uint8Array(await file.arrayBuffer())).catch(() => null);
  if (!draw || !draw.ok) return null;   // 깨진 글자 · 글 없음 — 원본 PDF 를 그대로 둔다
  await saveSpecDraw(key, draw, h.name || file.name);
  if (h.file === 'db') {   // PDF 칸은 비우고 머리에 '그리기 자료'라고 적는다(문서 지우기 대신 덮어쓰기 — 웹은 mai_docs 를 지울 수 없을 수 있다)
    const c = await sb();
    await c.from('mai_docs').upsert({ path: `saleData/dayList/specpdf/${key}`, data: { key, moved: 'specdraw' }, updated_at: new Date().toISOString() }, { onConflict: 'path' });
    const cur = await c.from('mai_docs').select('data').eq('path', SB_PRE + key).maybeSingle();
    if (cur.data?.data) await c.from('mai_docs').upsert({ path: SB_PRE + key, data: { ...(cur.data.data as Record<string, unknown>), file: 'draw' }, updated_at: new Date().toISOString() }, { onConflict: 'path' });
  }
  return draw;
};

/* ---------- 요청 기록(이 브라우저) ---------- */
const readLog = (): Req[] => {
  try { const v = JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); return Array.isArray(v) ? v.filter((r) => r && typeof r.key === 'string') : []; } catch { return []; }
};
let log: Req[] = readLog();
const saveLog = () => { log = log.slice(-60); try { localStorage.setItem(LOG_KEY, JSON.stringify(log)); } catch { /* 그만 */ } };
const lastReq = (key: string) => [...log].reverse().find((r) => r.key === key);

/* ---------- 상태 · 감시 ---------- */
const heads = new Map<string, SpecHead | null>();   // 사건 열쇠 → 머리(없으면 null)
const headWatch = new Map<string, Unsubscribe>();
const busyAttach = new Set<string>();
const noLine = new Set<string>();                   // 법원 · 사건번호를 몰라 못 보낸 물건 id
let status: AgentStatus | null = null;
let statusUn: Unsubscribe | null = null;
let sending = false;
let flushT: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const changed = () => { listeners.forEach((f) => { try { f(); } catch { /* 그만 */ } }); };
export const onSpecChange = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

const isAdmin = () => { try { const a = useAuthStore(); return !!a.uid && isAdminEmail(a.email); } catch { return false; } };
const allItems = (): AuctionDetail[] => { const s = useAuctionStore(); return [...s.auctions, ...s.archivedAuctions, ...s.hiddenAuctions]; };
const itemById = (id: string) => allItems().find((a) => a.id === id);
const hasSpec = (a: AuctionDetail | undefined) => !!a?.extraPhotos?.[SPEC_SLOT]?.[0];
/** 요청에 답(이 요청 뒤에 마이가 적은 머리)이 왔나 */
const answered = (r: Req) => { const h = heads.get(r.key); return !!h && h.at > r.prevAt; };
const inFlight = (r: Req) => !r.fail && !answered(r) && (!r.sent || Date.now() - r.sent < WAIT_MS) && Date.now() - r.at < FAIL_AGAIN_MS;

/** 요청한 사건 — 마이가 Supabase 에 머리를 적을 때까지 10초마다 본다(Supabase 는 실시간 감시를 켜지 않았다) */
const watchHead = (key: string) => {
  if (headWatch.has(key)) return;
  let stop = false; let t: ReturnType<typeof setTimeout> | null = null;
  const done = () => { stop = true; if (t) clearTimeout(t); headWatch.delete(key); };
  headWatch.set(key, done);
  const tick = async () => {
    if (stop) return;
    try {
      const h = await sbHead(key);
      const r = lastReq(key);
      if (h) heads.set(key, h);
      if (h && r && h.at > r.prevAt) {
        if (h.state === 'ok' && r.id) void attach(r.id, h);
        done(); changed(); return;   // 답이 왔다 — 그만 본다
      }
      if (!r || !inFlight(r)) { done(); changed(); return; }
      changed();
    } catch { /* 망 — 다음에 */ }
    if (!stop) t = setTimeout(() => { void tick(); }, POLL_MS);
  };
  void tick();
};
/** 마이 상태 — 보낼 것이 남았거나 기다리는 동안만 본다 */
const syncStatusWatch = () => {
  const need = log.some(inFlight);
  if (need && !statusUn) {
    try {
      statusUn = watchAgentStatus('', (s) => {
        status = s;
        // 마이가 바빠서 · 대기라서 버린 명령 — 다시 보낼 차례로 돌린다
        const msg = String(s?.message ?? '');
        if (s && !s.busy && /미뤘습니다|대기 중이라/.test(msg)) {
          let back = false;
          log.forEach((r) => { if (r.cmd && r.cmd === s.lastCmd && !answered(r)) { r.sent = 0; r.cmd = ''; back = true; } });
          if (back) saveLog();
        }
        if (s && /^명세서 받기: 받을 사건이 없습니다/.test(msg)) {
          log.forEach((r) => { if (r.cmd && r.cmd === s.lastCmd && !answered(r)) r.fail = 'MyAgent가 받지 않음'; });
          saveLog();
        }
        flush(); changed();
      }, () => {});
    } catch { /* Firestore 없음 */ }
  } else if (!need && statusUn) { statusUn(); statusUn = null; }
};
/** 법원 서류 받기 멈춤(2026-12-22 사용자 '법원 서류 꺼') — 이 PC 마이에게 명세서 받기 명령을 보내지 않는다. 이미 받아 둔 것은 그대로 붙인다. 다시 켤 땐 false */
export const MAI_SPEC_OFF = false;
/** 기다리는 요청을 한 번에 — 마이가 켜져 있고 쉬고 있을 때만 */
const flush = () => {
  if (flushT) { clearTimeout(flushT); flushT = null; }
  if (MAI_SPEC_OFF) return;
  syncStatusWatch();
  const pend = log.filter((r) => !r.sent && !r.fail && !answered(r) && Date.now() - r.at < FAIL_AGAIN_MS);
  if (!pend.length || sending || !isAdmin()) return;
  if (!agentOnline(status) || status?.busy || status?.paused) return;
  const pick = pend.slice(0, 30);
  const cases = [...new Set(pick.map((r) => r.line))];
  sending = true;
  void sendAgentCommand('', 'spec', { cases }).then((id) => {
    const now = Date.now();
    pick.forEach((r) => { r.sent = now; r.cmd = id; });
    saveLog();
  }).catch(() => { /* 다음 상태 소식 때 다시 */ }).finally(() => { sending = false; changed(); });
};
const flushSoon = () => { if (flushT) clearTimeout(flushT); flushT = setTimeout(flush, 1500); syncStatusWatch(); };

/* 현황조사서(2026-12-15) — 마이가 명세서와 같이 받아 그리기 자료로 둔 것. 물건 '현황조사서' 칸이 비었으면 표('specd:curst~{사건}')를 붙인다 */
export const CURST_SLOT = 'doc.survey';
const curstEntryFor = async (key: string, a: AuctionDetail | undefined): Promise<string> => {
  if (!a || a.extraPhotos?.[CURST_SLOT]?.[0]) return '';
  const d = await loadSpecDraw(`curst~${key}`).catch(() => null);
  return d ? specdEntry(`curst~${key}`, `${(a.caseNumber || key)} 현황조사서`) : '';
};
/** 명세서는 붙었는데 현황조사서가 뒤늦게 받아진 물건 — 칸을 열 때 붙인다 */
export const ensureCurst = async (id: string): Promise<void> => {
  if (!isAdmin()) return;
  const a = itemById(id); if (!a || a.extraPhotos?.[CURST_SLOT]?.[0]) return;
  const e = await curstEntryFor(specKeyOf(a), a); if (!e) return;
  const fresh = itemById(id); if (!fresh || fresh.extraPhotos?.[CURST_SLOT]?.[0]) return;
  await useAuctionStore().saveAuction({ ...fresh, extraPhotos: { ...(fresh.extraPhotos ?? {}), [CURST_SLOT]: [e] } }, { silent: true });
  changed();
};

/** 받은 PDF 를 물건 매물명세 칸에 — 칸이 비어 있을 때만. 칸이 그새 찼으면 올린 파일을 지운다 */
const attach = async (id: string, h: SpecHead) => {
  if (busyAttach.has(id) || !isAdmin()) return;
  const a0 = itemById(id); if (!a0 || hasSpec(a0)) return;
  const r = lastReq(h.key);
  if (r && r.id === id && r.attached) return;   // 한 번 붙였는데 사용자가 지운 것 — 다시 붙이지 않는다
  busyAttach.add(id); changed();
  try {
    const uid = useAuthStore().uid;
    /* 그리기 자료가 되면 PDF 를 물건 칸에 올리지 않고 표('specd:')만 붙인다(2026-12-15). 안 되는 것(깨진 글자 등)만 예전처럼 PDF */
    const draw = await ensureSpecDraw(h.key, h).catch(() => null);
    let entry = '';
    if (draw) entry = specdEntry(h.key, h.name || `${h.no} 매각물건명세서.pdf`);
    else { const file = await loadSpecFile(h); if (!file) return; entry = await saveSitePdf(id, uid, file); }
    const a = itemById(id);
    if (!a || hasSpec(a)) { if (!draw) await deleteSitePdf(entry, uid).catch(() => undefined); return; }
    const curst = await curstEntryFor(h.key, a);   // 현황조사서도 받아 뒀으면 같이(칸이 비었을 때만)
    await useAuctionStore().saveAuction({ ...a, extraPhotos: { ...(a.extraPhotos ?? {}), [SPEC_SLOT]: [entry], ...(curst ? { [CURST_SLOT]: [curst] } : {}) } }, { silent: true });
    const rr = lastReq(h.key);
    if (rr && rr.id === id) rr.attached = entry;
    else log.push({ key: h.key, line: '', id, at: Date.now(), sent: 0, cmd: '', prevAt: h.at, why: 'attach', attached: entry });
    saveLog();
  } catch { /* 다음에 칸을 열 때 다시 */ } finally { busyAttach.delete(id); changed(); }
};

/** 물건 하나 — 매물명세가 비었으면 받은 것을 붙이거나 마이에게 요청한다(운영진만). why — 'reg' 등록 · 'slot' 권리분석 칸 */
export const ensureSpec = async (id: string, why = 'slot'): Promise<void> => {
  if (!isAdmin()) return;
  void ensureCurst(id).catch(() => undefined);
  const a = itemById(id);
  if (!a || a.hidden || a.archived || a.status === '낙찰' || hasSpec(a)) return;
  const key = specKeyOf(a); const line = specLineOf(a);
  if (!key) return;
  if (!line) { if (!noLine.has(id)) { noLine.add(id); changed(); } return; }
  noLine.delete(id);
  const r = lastReq(key);
  if (r && r.id === id && r.attached) return;   // 붙였다가 사용자가 지운 물건
  if (r && inFlight(r)) { if (!r.id) { r.id = id; saveLog(); } watchHead(key); syncStatusWatch(); return; }
  let h: SpecHead | null = null;
  try { h = await loadSpecHead(key); } catch { return; }   // 규칙 · 망 — 다음에
  heads.set(key, h);
  if (h?.state === 'ok') { await attach(id, h); return; }
  const now = Date.now();
  if (r && now - r.at < (r.fail ? FAIL_AGAIN_MS : AGAIN_MS)) { changed(); return; }
  if (h && now - h.at < (h.state === 'none' ? AGAIN_MS : FAIL_AGAIN_MS)) { changed(); return; }
  log.push({ key, line, id, at: now, sent: 0, cmd: '', prevAt: h?.at ?? 0, why });
  saveLog(); watchHead(key); flushSoon(); changed();
};

/** 사건번호로 직접 요청(데이터수집 탭) — 관심물건에 있으면 그 물건 법원으로, 없으면 적은 글의 법원 이름으로. 돌려주는 값은 화면 안내 한 줄 */
export const requestSpecCase = async (text: string): Promise<string> => {
  if (!isAdmin()) return '운영진만 요청할 수 있습니다.';
  if (MAI_SPEC_OFF) return '법원 서류 받기를 멈춰 두었습니다.';
  const key0 = caseKey(text);
  if (!key0) return '사건번호를 2026타경500727 꼴로 넣어 주세요.';
  const a = allItems().find((x) => !x.hidden && (specKeyOf(x) === key0 || caseKey(x.caseNumber) === key0));
  const key = a && !key0.includes('(') ? specKeyOf(a) : key0;
  const court = a ? specCourtOf(a.courtName) : specCourtOf(text) || (() => { const w = /([가-힣]{2,4})/.exec(String(text).replace(/\d{4}\s*타\s*경\s*\d+/, '')); return w ? `${w[1]}-본원` : ''; })();
  const line = lineOf(court, key);
  if (!line) return a ? '물건의 법원 이름을 알 수 없습니다. 물건정보에서 법원을 적어 주세요.' : '관심물건에 없는 사건은 법원 이름도 같이 넣어 주세요.';
  const r = lastReq(key);
  if (r && inFlight(r)) return '이미 요청한 사건입니다.';
  let h: SpecHead | null = null;
  try { h = await loadSpecHead(key); } catch { /* 없음으로 */ }
  heads.set(key, h);
  if (h?.state === 'ok') { if (a && !hasSpec(a)) await attach(a.id, h); changed(); return '이미 받은 명세서입니다.'; }
  log.push({ key, line, id: a?.id ?? '', at: Date.now(), sent: 0, cmd: '', prevAt: h?.at ?? 0, why: 'manual' });
  saveLog(); watchHead(key); flushSoon(); changed();
  return `${key.replace('-', '타경')} 요청했습니다.`;
};

/* ---------- 화면 글 ---------- */
const FAIL_TEXT: Record<string, string> = { notfound: '법원에서 못 찾음', nocourt: '법원 이름 확인', bad: '받은 파일 오류' };
/** 물건 매물명세 칸 아래 한 줄 — '' 이면 안 보인다 */
export const specSlotText = (id: string): { t: string; tone: 'ok' | 'run' | 'wait' | 'bad' | '' } => {
  if (!isAdmin()) return { t: '', tone: '' };
  const a = itemById(id); if (!a) return { t: '', tone: '' };
  const key = specKeyOf(a); const h = key ? heads.get(key) : null; const r = key ? lastReq(key) : undefined;
  if (hasSpec(a)) {
    const e = a.extraPhotos?.[SPEC_SLOT]?.[0] ?? '';
    const mine = (r && r.attached === e) || (!!h && h.state === 'ok' && !!h.name && pdfNameOf(e) === h.name);
    return mine ? { t: '받음 · 법원경매정보', tone: 'ok' } : { t: '', tone: '' };
  }
  if (busyAttach.has(id)) return { t: '법원에서 받는 중', tone: 'run' };
  if (noLine.has(id)) return { t: '법원 이름이 없어 못 받음', tone: 'bad' };
  if (r && !answered(r) && !r.fail) {
    if (!r.sent) return { t: 'MyAgent 기다리는 중', tone: 'wait' };
    return Date.now() - r.sent < WAIT_MS ? { t: '법원에서 받는 중', tone: 'run' } : { t: 'MyAgent 응답 없음', tone: 'bad' };
  }
  if (r?.fail) return { t: r.fail, tone: 'bad' };
  if (h?.state === 'none') return { t: '아직 공개 전', tone: 'wait' };
  if (h && FAIL_TEXT[h.state]) return { t: FAIL_TEXT[h.state], tone: 'bad' };
  return { t: '', tone: '' };
};
/* 목록 칩 글 — 칩은 붙여 쓴다 */
const ROW_FAIL: Record<string, string> = { notfound: '못찾음', nocourt: '법원확인', bad: '파일오류' };
export type SpecRow = { key: string; id: string; state: 'run' | 'wait' | 'ok' | 'none' | 'bad'; text: string; at: number };
/** 데이터수집 탭 목록 — 받은 머리와 이 브라우저의 요청을 합쳐 최근 n 줄 */
export const specRows = (list: SpecHead[], n = 20): SpecRow[] => {
  const byKey = new Map<string, SpecRow>();
  list.forEach((h) => {
    const state = h.state === 'ok' ? 'ok' : h.state === 'none' ? 'none' : 'bad';
    byKey.set(h.key, { key: h.key, id: '', state, text: h.state === 'ok' ? '받음' : h.state === 'none' ? '공개전' : ROW_FAIL[h.state] || '실패', at: h.at });
  });
  const items = allItems();
  log.forEach((r) => {
    if (r.why === 'attach') return;
    const h = list.find((x) => x.key === r.key);
    const id = r.id || items.find((x) => specKeyOf(x) === r.key)?.id || '';
    if (h && h.at > r.prevAt) { const row = byKey.get(r.key); if (row) row.id = row.id || id; return; }
    const state = r.fail ? 'bad' : !r.sent ? 'wait' : Date.now() - r.sent < WAIT_MS ? 'run' : 'bad';
    const text = r.fail ? '거절' : !r.sent ? '대기' : state === 'run' ? '받는중' : '응답없음';
    byKey.set(r.key, { key: r.key, id, state, text, at: r.at });
  });
  byKey.forEach((row) => { if (!row.id) row.id = items.find((x) => specKeyOf(x) === row.key)?.id || ''; });
  return [...byKey.values()].sort((a, b) => b.at - a.at).slice(0, n);
};
/** 웹이 등록 · 화면을 열 때 부른다 — 남은 요청(새로고침 전)을 이어 본다 */
export const resumeSpecAuto = () => {
  if (!isAdmin()) return;
  log.filter(inFlight).forEach((r) => watchHead(r.key));
  syncStatusWatch(); flush();
  if (!migrating) { migrating = true; setTimeout(() => { void migrateSpecDraws().finally(() => { migrating = false; }); }, 8000); }
};

/* ---------- 옮기기(2026-12-15) — 저장된 명세서 PDF 를 그리기 자료로, 물건 칸에 붙은 명세서 PDF 를 표('specd:')로 ---------- */
let migrating = false;
export const migrateSpecDraws = async (): Promise<{ draws: number; slots: number; keep: number }> => {
  let draws = 0; let slots = 0; let keep = 0;
  // ① 명세서 저장소 — PDF 가 있는 머리(file 'db')
  const c = await sb();
  const { data } = await c.from('mai_docs').select('path,data').like('path', `${SB_PRE}%`).limit(2000);
  const heads = ((data ?? []) as Array<{ path: string; data: Record<string, unknown> }>).map((r) => headOf(r.path.slice(SB_PRE.length), r.data)).filter((h) => h.state === 'ok' && h.file === 'db');
  for (const h of heads) {
    const d = await ensureSpecDraw(h.key, h).catch(() => null);
    if (d) draws += 1; else keep += 1;
    await new Promise((r) => setTimeout(r, 300));
  }
  // ② 물건 칸 — 명세서에서 붙인 PDF(이름이 받은 명세서와 같은 것)만. 사용자가 직접 올린 PDF 는 그대로
  const uid = useAuthStore().uid;
  for (const a of allItems()) {
    const e = a.extraPhotos?.[SPEC_SLOT]?.[0] ?? '';
    if (!e || isSpecdEntry(e) || !e.startsWith('pdf:')) continue;
    const key = specKeyOf(a); let h: SpecHead | null = null;
    try { h = await loadSpecHead(key); } catch { continue; }
    if (!h || h.state !== 'ok' || !h.name || pdfNameOf(e) !== h.name) continue;
    const d = await ensureSpecDraw(key, h).catch(() => null); if (!d) continue;
    const fresh = itemById(a.id); if (!fresh || (fresh.extraPhotos?.[SPEC_SLOT]?.[0] ?? '') !== e) continue;
    const ne = specdEntry(key, h.name);
    await useAuctionStore().saveAuction({ ...fresh, extraPhotos: { ...(fresh.extraPhotos ?? {}), [SPEC_SLOT]: [ne] } }, { silent: true });
    await deleteSitePdf(e, uid).catch(() => undefined);
    const rr = lastReq(key); if (rr && rr.attached === e) { rr.attached = ne; saveLog(); }
    slots += 1;
  }
  if (draws || slots || keep) console.info(`[명세서] 그리기 자료로 옮김 — 저장소 ${draws}건 · 물건 칸 ${slots}건 · PDF 그대로(깨진 글자 등) ${keep}건`);
  changed();
  return { draws, slots, keep };
};
