// 저장소 스위치(2026-11-29 순차 이전 — memory supabase-migration) — 자료 묶음마다 Firebase 를 쓸지 Supabase 를 쓸지.
// 묶음: cache(국토부 · 건축물대장 등 공용 캐시) · sale(마이가 모은 매각물건) · user(회원 자료)
//
// 정하는 곳은 둘뿐이다.
//  ① 운영 설정 siteConfig/dataBackend — 모든 사용자에게 똑같이. 없거나 못 읽으면 전부 'firebase'(지금 사이트 그대로)
//  ② 운영진 '시험 보기' — 운영진 이메일로 로그인한 그 브라우저에서만(localStorage). 회원에겐 아무 영향이 없다
// 앱이 열린 뒤 처음 물을 때 한 번 정하고 그 창에선 바꾸지 않는다 — 쓰는 도중 저장소가 바뀌면 자료가 갈린다.
import { doc, getDoc } from 'firebase/firestore';
import { auth, firestore } from './firebase';
import { isAdminEmail } from './accessControl';
import { supabaseConfigured, supabasePing } from './supabase';

export type DataDomain = 'cache' | 'sale' | 'user';
export type DataBackend = 'firebase' | 'supabase';
type BackendMap = Record<DataDomain, DataBackend>;

const DOMAINS: DataDomain[] = ['cache', 'sale', 'user'];
// 공용 캐시는 11-29 부터 Supabase — 기본값도 Supabase(2026-12-01: Firestore 하루 한도가 막히자 운영 설정을 못 읽어 Firebase 로 되돌아가 캐시가 다 막혔다)
const DEFAULT: BackendMap = { cache: 'supabase', sale: 'firebase', user: 'firebase' };
const TEST_KEY = 'mt.backend.test';

const clean = (v: unknown): Partial<BackendMap> => {
  const out: Partial<BackendMap> = {};
  if (v && typeof v === 'object') DOMAINS.forEach((d) => { const x = (v as Record<string, unknown>)[d]; if (x === 'firebase' || x === 'supabase') out[d] = x; });
  return out;
};
const readTest = (): Partial<BackendMap> => { try { return clean(JSON.parse(localStorage.getItem(TEST_KEY) ?? 'null')); } catch { return {}; } };
const isOps = () => isAdminEmail(auth?.currentUser?.email);

let decided: Promise<BackendMap> | null = null;
const decide = (): Promise<BackendMap> => (decided ??= (async () => {
  // 로그인 상태가 되살아난 뒤에 정한다 — 그 전에 정하면 운영진 시험 보기가 무시된다
  try { await auth?.authStateReady(); } catch { /* 그만 */ }
  let site: Partial<BackendMap> = {};
  try { if (firestore) { const s = await getDoc(doc(firestore, 'siteConfig', 'dataBackend')); if (s.exists()) site = clean(s.data()); } } catch { /* 못 읽으면 기본값 */ }
  const map: BackendMap = { ...DEFAULT, ...site, ...(isOps() ? readTest() : {}) };
  // Supabase 설정이 없으면 무엇을 골랐든 Firebase
  if (!supabaseConfigured) DOMAINS.forEach((d) => { map[d] = 'firebase'; });
  return map;
})());

/** 이 묶음을 어느 저장소로 읽고 쓰나 */
export const backendOf = async (d: DataDomain): Promise<DataBackend> => (await decide())[d];

/** 운영진 시험 보기 — 이 브라우저에서만. v 를 비우면(null) 그 묶음 시험을 끈다. 새로고침해야 반영된다 */
export const setBackendTest = (d: DataDomain, v: DataBackend | null): string => {
  if (!isOps()) return '운영진만 쓸 수 있습니다';
  const cur = readTest();
  if (v) cur[d] = v; else delete cur[d];
  try { localStorage.setItem(TEST_KEY, JSON.stringify(cur)); } catch { return '저장하지 못했습니다'; }
  return `시험 보기: ${JSON.stringify(cur)} — 새로고침하면 반영됩니다`;
};

// 운영진 점검용 — 브라우저 콘솔에서 mtBackend.ping() · mtBackend.now() · mtBackend.test('cache', 'supabase')
if (typeof window !== 'undefined') {
  (window as unknown as { mtBackend?: unknown }).mtBackend = {
    now: () => decide(),
    test: setBackendTest,
    ping: () => (isOps() ? supabasePing() : Promise.resolve({ ok: false, error: '운영진만 쓸 수 있습니다' })),
  };
}
