// 시장분석 › 공공데이터(운영, 2026-12-04) — 새벽 적재 실행 기록(cache_docs 'jobLog')과 건축물대장 동 묶음 받은 수('bldDong')를 읽는다.
// 읽기만 한다 — 로그인한 Firebase 토큰으로(정책: 우리 Firebase 로그인이면 읽기). 비밀 키는 브라우저에 두지 않는다.
import { getSupabase } from './supabase';

export type JobLogDoc = {
  id: string;
  savedAt: number;
  payload: { ok?: boolean; job?: string; label?: string; startedAt?: number; endedAt?: number; err?: string; lines?: string[]; stat?: Record<string, unknown> | null; runs?: Array<{ at?: number; todo?: number | null; done?: number }> };   // runs — 법원 사진 · 서류 실행별 받을 것 · 받은 것(2026-12-23)
};

/** 실행 기록 — id 앞머리('trade-' · 'bldDong-')로 최근 것부터 */
export const listJobLogs = async (prefix: string, limit = 3): Promise<JobLogDoc[]> => {
  const sb = await getSupabase(); if (!sb) return [];
  const { data, error } = await sb.from('cache_docs').select('id, saved_at, payload').eq('collection', 'jobLog').like('id', `${prefix}%`)
    .order('saved_at', { ascending: false }).limit(limit);
  if (error || !data) return [];
  return (data as Array<{ id: string; saved_at: number; payload: JobLogDoc['payload'] }>).map((d) => ({ id: d.id, savedAt: Number(d.saved_at) || 0, payload: d.payload ?? {} }));
};

/** 자료 받기 현황(공공데이터 › 운영, 2026-12-23 사용자 '전일 표 · 오늘 표') — 어느 시각 뒤로 저장된 실행 기록 전부(앞머리 가리지 않음, 최근 것부터 150개까지) */
export const listJobLogsSince = async (sinceMs: number): Promise<JobLogDoc[]> => {
  const sb = await getSupabase(); if (!sb) return [];
  const { data, error } = await sb.from('cache_docs').select('id, saved_at, payload').eq('collection', 'jobLog').gte('saved_at', sinceMs)
    .order('saved_at', { ascending: false }).limit(150);
  if (error || !data) return [];
  return (data as Array<{ id: string; saved_at: number; payload: JobLogDoc['payload'] }>).map((d) => ({ id: d.id, savedAt: Number(d.saved_at) || 0, payload: d.payload ?? {} }));
};

/** 한 묶음에서 어느 시각 뒤로 고쳐진 문서 수(셈만) — 오늘 받은 법원 수(courtItems, 법원마다 한 문서) */
export const countDocsSince = async (collection: string, sinceIso: string): Promise<number | null> => {
  const sb = await getSupabase(); if (!sb) return null;
  const { count, error } = await sb.from('cache_docs').select('id', { count: 'exact', head: true }).eq('collection', collection).gte('updated_at', sinceIso);
  return error ? null : Number(count) || 0;
};

/** 건축물대장 동 묶음 — 시도(11 · 28 · 41)마다 받은 동 수(판 2 이상, id = 법정동 10자리)와 진행 상태(_state). 줄은 읽지 않고 셈만 */
export const bldDongProgress = async (sidos = ['11', '28', '41']): Promise<{ got: Record<string, number>; state: { fullDone?: boolean; fullStart?: string; lastDelta?: string } | null } | null> => {
  const sb = await getSupabase(); if (!sb) return null;
  const got: Record<string, number> = {};
  await Promise.all(sidos.map(async (sd) => {
    const { count, error } = await sb.from('cache_docs').select('id', { count: 'exact', head: true })
      .eq('collection', 'bldDong').filter('id', 'match', `^${sd}[0-9]{8}$`).filter('payload->v', 'gte', 2);
    if (!error) got[sd] = Number(count) || 0;
  }));
  const { data } = await sb.from('cache_docs').select('payload').eq('collection', 'bldDong').eq('id', '_state').limit(1);
  const state = (data && data[0] ? (data[0] as { payload: unknown }).payload : null) as { fullDone?: boolean; fullStart?: string; lastDelta?: string } | null;
  return Object.keys(got).length ? { got, state } : null;
};

/** 실거래 달 묶음(cacheTradeMonth) — 시도 앞 두 자리마다 받은 묶음 수(셈만, 2026-12-05 공공데이터 › 수집목록 › 실거래) */
export const tradeMonthProgress = async (prefixes: string[]): Promise<Record<string, number> | null> => {
  const sb = await getSupabase(); if (!sb) return null;
  const got: Record<string, number> = {};
  // 넷씩 나눠 — 열여섯을 한꺼번에 세면 DB(Nano)가 버거워 대부분 시간 초과로 0이 나왔다(2026-12-05)
  let i = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {   // 넷씩 — 하나씩은 20초 넘게 걸렸다
    while (i < prefixes.length) {
      const p = prefixes[i]; i += 1;
      const { count, error } = await sb.from('cache_docs').select('id', { count: 'exact', head: true }).eq('collection', 'cacheTradeMonth').like('id', `${p}%`);   // 시도 앞 두 자리로 시작하는 달 묶음(12-07 다른 줄을 고치며 잘못 바뀐 것을 되돌림, 2026-12-15)
      if (!error) got[p] = Number(count) || 0;
    }
  }));
  for (const p of prefixes.filter((x) => got[x] == null)) {   // 못 센 시도는 한 번 더(하나씩)
    const { count, error } = await sb.from('cache_docs').select('id', { count: 'exact', head: true }).eq('collection', 'cacheTradeMonth').like('id', `${p}%`);
    if (!error) got[p] = Number(count) || 0;
  }
  return Object.keys(got).length ? got : null;
};

/** 공공데이터 탭 진행률(2026-12-06 사용자 '전체 중 몇 % 받았나') — K-apt 는 다 받은 시군구(done) 수, 상권은 받은 시도 수 */
export const preloadProgress = async (): Promise<{ kapt: number | null; zone: number | null }> => {
  const sb = await getSupabase(); if (!sb) return { kapt: null, zone: null };
  const [k, z] = await Promise.all([
    sb.from('cache_docs').select('id', { count: 'exact', head: true }).eq('collection', 'kaptSgg').filter('payload->>done', 'eq', 'true'),
    sb.from('cache_docs').select('id', { count: 'exact', head: true }).eq('collection', 'tradeClusters'),
  ]);
  return { kapt: k.error ? null : Number(k.count) || 0, zone: z.error ? null : Number(z.count) || 0 };
};

/** 공공데이터 수집목록 '아파트단지' 탭(2026-12-06 사용자 '뭘 받고 뭘 못 받았는지') — 시군구마다 단지 수 · 값까지 받은 단지 · 다 받았는지 · 받은 때.
 *  단지 수를 적어 두기 전(12-06 이전)에 받은 묶음은 그 묶음만 한 번 읽어 센다 */
export const kaptSggList = async (): Promise<Record<string, { done: boolean; n: number | null; got: number | null; at: string }> | null> => {
  const sb = await getSupabase(); if (!sb) return null;
  const { data, error } = await sb.from('cache_docs').select('id, updated_at, done:payload->done, n:payload->n, got:payload->got').eq('collection', 'kaptSgg').limit(1000);
  if (error || !data) return null;
  const out: Record<string, { done: boolean; n: number | null; got: number | null; at: string }> = {};
  for (const r of data as unknown as { id: string; updated_at: string; done: unknown; n: unknown; got: unknown }[]) out[r.id] = { done: r.done === true, n: r.n == null ? null : Number(r.n), got: r.got == null ? null : Number(r.got), at: String(r.updated_at || '') };
  const old = Object.keys(out).filter((id) => out[id].n == null).slice(0, 12);
  if (old.length) {
    const { data: d2 } = await sb.from('cache_docs').select('id, items:payload->items').eq('collection', 'kaptSgg').in('id', old);
    for (const r of (d2 ?? []) as unknown as { id: string; items: { t?: number }[] | null }[]) { const xs = Array.isArray(r.items) ? r.items : []; out[r.id].n = xs.length; out[r.id].got = xs.filter((x) => x && x.t).length; }
  }
  return out;
};

/** 실거래를 받아 둔 시도(2026-12-07 사용자 '받을 수 있는 시도를 보여줘 · 쌓이면 자동으로 열어줘') — 그 시도의 첫 · 끝 시군구에 실거래 달 문서(cacheTradeMonth, id '법정동 5자리_…')가 있으면 받은 것으로 본다.
 *  줄은 읽지 않고 있는지만 센다. 결과는 이 브라우저에 하루 기억(매달 1일 적재라 자주 볼 필요가 없다) */
export const readyTradeSidos = async (groups: Array<{ sido: string; districts: Array<{ lawdCode: string }> }>): Promise<string[]> => {
  const KEY = 'trade.readySido';
  try { const c = JSON.parse(localStorage.getItem(KEY) || 'null') as { at: number; list: string[] } | null; if (c && Date.now() - c.at < 24 * 60 * 60 * 1000 && Array.isArray(c.list)) return c.list; } catch { /* 다시 센다 */ }
  const sb = await getSupabase(); if (!sb) return [];
  /* 있는지만 — 한 줄만 읽는다(건수 세기는 표가 커서 서버가 시간 초과로 실패했다). id 앞머리 범위: '코드_' 이상 '코드`' 미만 */
  const has = async (code: string) => {
    const { data, error } = await sb.from('cache_docs').select('id').eq('collection', 'cacheTradeMonth').gte('id', `${code}_`).lt('id', `${code}\``).limit(1);
    if (error) throw new Error(error.message);
    return !!(data && data.length);
  };
  const out: string[] = [];
  try {
    await Promise.all(groups.map(async (g) => {
      const ds = g.districts; if (!ds.length) return;
      const codes = [...new Set([ds[0].lawdCode, ds[ds.length - 1].lawdCode])];
      const ok = await Promise.all(codes.map(has));
      if (ok.every(Boolean)) out.push(g.sido);
    }));
  } catch { return []; }   // 하나라도 못 읽었으면 기억하지 않는다(다음에 다시)
  try { localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), list: out })); } catch { /* 이 창에서만 */ }
  return out;
};
