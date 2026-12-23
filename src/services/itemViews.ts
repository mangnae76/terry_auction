// 물건 조회수 — 우리 웹 · 앱에서 물건 상세를 연 사람 수(같은 사람은 하루 한 번, 운영진 빼고 — 세는 쪽이 거른다).
// 법원 · 다른 사이트 조회수는 쓰지 않는다(2026-12-15 사용자 '우리 플랫폼 조회수로').
// 저장은 cache_docs 한 곳(collection 'itemViews', id = 법원 물건 id) — 물건마다 한 줄 { tot, d: { 날짜: 수 }, first }. 날짜별은 14일만 남긴다
import { getSupabase } from './supabase';

export type ItemViews = { tot: number; d: Record<string, number>; first?: string };
export type ItemViewStat = { tot: number; today: number; avg14: number; days: number };

const COL = 'itemViews';
export const ymdOf = (t: Date = new Date()) => `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
const dayGap = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00`) - Date.parse(`${a}T00:00:00`)) / 864e5);

/** 누적 · 오늘 · 2주 평균(하루) — 쌓인 날이 14일보다 적으면 쌓인 날 수로 나눈다 */
export const viewStatOf = (v: ItemViews | null | undefined, today: string = ymdOf()): ItemViewStat => {
  if (!v) return { tot: 0, today: 0, avg14: 0, days: 0 };
  const keys = Object.keys(v.d ?? {}).filter((k) => { const g = dayGap(k, today); return g >= 0 && g < 14; });
  const sum = keys.reduce((a, k) => a + (Number(v.d[k]) || 0), 0);
  const start = v.first || [...keys].sort()[0] || today;
  const span = Math.min(14, Math.max(1, dayGap(start, today) + 1));
  return { tot: Number(v.tot) || 0, today: Number(v.d?.[today]) || 0, avg14: Math.round((sum / span) * 10) / 10, days: span };
};

/** 한 번 더 셈(순수) — 오늘 +1, 누적 +1, 14일 넘은 날짜는 지운다 */
export const bumpedViews = (v: ItemViews | null | undefined, today: string = ymdOf()): ItemViews => {
  const d: Record<string, number> = {};
  for (const [k, n] of Object.entries(v?.d ?? {})) { const g = dayGap(k, today); if (g >= 0 && g < 14) d[k] = Number(n) || 0; }
  d[today] = (d[today] ?? 0) + 1;
  return { tot: (Number(v?.tot) || 0) + 1, d, first: v?.first || today };
};

/** 여러 물건 조회수 한 번에(150개씩) — 없으면 0 */
export const loadItemViews = async (ids: string[]): Promise<Map<string, ItemViewStat>> => {
  const out = new Map<string, ItemViewStat>(); const today = ymdOf();
  const uniq = [...new Set(ids.filter(Boolean))];
  const sb = await getSupabase().catch(() => null);
  for (let i = 0; i < uniq.length; i += 150) {
    const part = uniq.slice(i, i + 150);
    try {
      const { data } = sb ? await sb.from('cache_docs').select('id, payload').eq('collection', COL).in('id', part) : { data: null };
      const got = new Map(((data ?? []) as Array<{ id: string; payload: ItemViews }>).map((r) => [r.id, r.payload]));
      for (const id of part) out.set(id, viewStatOf(got.get(id), today));
    } catch { for (const id of part) out.set(id, viewStatOf(null, today)); }
  }
  return out;
};

/** 조회수 있는 물건 전부(1,000개씩) — 경매검색 '조회수' 정렬용(2026-12-23 사용자). 없는 물건은 0 으로 본다 */
export const loadAllItemViews = async (): Promise<Map<string, ItemViewStat>> => {
  const out = new Map<string, ItemViewStat>(); const today = ymdOf();
  const sb = await getSupabase().catch(() => null); if (!sb) return out;
  for (let i = 0; i < 50000; i += 1000) {
    const { data, error } = await sb.from('cache_docs').select('id, payload').eq('collection', COL).order('id').range(i, i + 999);
    if (error) throw error;
    const rows = (data ?? []) as Array<{ id: string; payload: ItemViews }>;
    for (const r of rows) out.set(r.id, viewStatOf(r.payload, today));
    if (rows.length < 1000) break;
  }
  return out;
};

/** 상세를 열 때 한 번 센다 — 새 숫자를 돌려준다. 못 쓰면 null */
export const bumpItemView = async (id: string): Promise<ItemViewStat | null> => {
  if (!id) return null;
  try {
    const sb = await getSupabase(); if (!sb) return null;
    const { data } = await sb.from('cache_docs').select('payload').eq('collection', COL).eq('id', id).maybeSingle();
    const today = ymdOf();
    const next = bumpedViews((data as { payload?: ItemViews } | null)?.payload ?? null, today);
    const { error } = await sb.from('cache_docs').upsert({ collection: COL, id, saved_at: Date.now(), payload: next, updated_at: new Date().toISOString() });
    return error ? null : viewStatOf(next, today);
  } catch { return null; }
};
