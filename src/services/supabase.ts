// Supabase 연결(2026-11-29 순차 이전 — memory supabase-migration) — 지금은 '시험'용. 사이트 자료는 그대로 Firebase(dataBackend 스위치 기본값).
// 로그인은 Firebase 그대로: Supabase 가 Firebase 로그인 토큰을 받아 권한(RLS)에 쓴다(Third-Party Auth).
// 우리 Firebase 토큰엔 role 이 없어 Supabase 는 'anon' 으로 본다 → 표마다 GRANT … to anon, authenticated + 정책에서 iss(우리 Firebase) · sub 를 본다.
// 라이브러리는 처음 쓸 때만 불러온다 — 쓰지 않는 화면 묶음이 무거워지지 않게.
import type { SupabaseClient } from '@supabase/supabase-js';
import { auth } from './firebase';

const URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '';
const KEY = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ?? '';

/** 설정(주소 · 공개 키)이 있나 — 없으면 Supabase 는 쓰지 않는다 */
export const supabaseConfigured = !!(URL && KEY);

let client: Promise<SupabaseClient | null> | null = null;
/** Supabase 연결 — 요청마다 지금 로그인한 Firebase 토큰을 붙인다(로그아웃이면 공개 키만 → 정책에 막힌다) */
export const getSupabase = (): Promise<SupabaseClient | null> => (client ??= (async () => {
  if (!supabaseConfigured) return null;
  const { createClient } = await import('@supabase/supabase-js');
  return createClient(URL, KEY, {
    accessToken: async () => (auth?.currentUser ? await auth.currentUser.getIdToken() : null),
  });
})());

/** 연결 확인 — 시험표 ping 을 읽는다. 로그인이면 [{id:1,note:'hello'}], 아니면 [] */
export const supabasePing = async (): Promise<{ ok: boolean; rows?: unknown[]; error?: string }> => {
  const sb = await getSupabase();
  if (!sb) return { ok: false, error: 'Supabase 설정이 없습니다(.env)' };
  const { data, error } = await sb.from('ping').select('*');
  return error ? { ok: false, error: error.message } : { ok: true, rows: data ?? [] };
};
