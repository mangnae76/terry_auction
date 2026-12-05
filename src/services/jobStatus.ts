// 시장분석 › 공공데이터(운영, 2026-12-04) — 새벽 적재 실행 기록(cache_docs 'jobLog')과 건축물대장 동 묶음 받은 수('bldDong')를 읽는다.
// 읽기만 한다 — 로그인한 Firebase 토큰으로(정책: 우리 Firebase 로그인이면 읽기). 비밀 키는 브라우저에 두지 않는다.
import { getSupabase } from './supabase';

export type JobLogDoc = {
  id: string;
  savedAt: number;
  payload: { ok?: boolean; job?: string; label?: string; startedAt?: number; endedAt?: number; err?: string; lines?: string[]; stat?: Record<string, unknown> | null };
};

/** 실행 기록 — id 앞머리('trade-' · 'bldDong-')로 최근 것부터 */
export const listJobLogs = async (prefix: string, limit = 3): Promise<JobLogDoc[]> => {
  const sb = await getSupabase(); if (!sb) return [];
  const { data, error } = await sb.from('cache_docs').select('id, saved_at, payload').eq('collection', 'jobLog').like('id', `${prefix}%`)
    .order('saved_at', { ascending: false }).limit(limit);
  if (error || !data) return [];
  return (data as Array<{ id: string; saved_at: number; payload: JobLogDoc['payload'] }>).map((d) => ({ id: d.id, savedAt: Number(d.saved_at) || 0, payload: d.payload ?? {} }));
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
      const { count, error } = await sb.from('cache_docs').select('id', { count: 'exact', head: true }).eq('collection', 'cacheTradeMonth').like('id', `${p}%`);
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
