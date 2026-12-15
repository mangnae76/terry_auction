// 법원 진행 물건 읽기 — 물건등록 › 검색(2026-12-14). GitHub 가 매일 아침 받아 둔 Supabase cache_docs 'courtItems'(법원 하나 = 문서 하나,
// jobs/court-items/run.mjs)를 읽는다. 로그인한 Firebase 토큰으로 읽기만 한다.
import { getSupabase } from './supabase';

export type CourtItem = {
  id: string; case: string; pn: number; court: string; dept: string; kind: string;
  sido: string; sigu: string; dong: string; lot: string; bld: string; unit: string; road: string;
  area: number; areaMax: number; areaText: string;
  appr: number; min: number; fails: number; date: string; time: string; place: string; decide: string;
  remark: string; views: number; interests: number;
  /** 세부 용도 코드(법원 소분류 — 20104 아파트 · 20110 오피스텔 …, 2026-12-15부터) */
  usg?: string;
  /** 위경도(법원 카텍 좌표를 수집 때 바꿈, 2026-12-14부터) */
  lat?: number; lng?: number;
  /** 예정 물건(매각예정물건 화면) */
  sched?: boolean;
  /** 매각결과 — 낙찰가 · '매각' | '유찰' */
  sold?: number; result?: string;
};

/** 수도권 법원 전체 — 법원마다 받은 시각(at)도 같이. 아직 한 번도 안 받았으면 rows 빈 배열 */
/** 문서를 하나씩(동시에 6개) — 전국 60곳을 한 번에 읽으면 Supabase 시간 제한(statement timeout)에 걸려 지도가 비었다(2026-12-15) */
const loadDocsById = async <T,>(collection: string, ids: string[], onDoc?: (d: { id: string; payload: T | null }) => void): Promise<Array<{ id: string; payload: T | null }>> => {
  const sb = await getSupabase(); if (!sb) return [];
  const out: Array<{ id: string; payload: T | null }> = []; let i = 0; let err: unknown = null;
  const work = async () => {
    while (i < ids.length) {
      const id = ids[i]; i += 1;
      for (let t = 0; t < 2; t += 1) {   // 한 번 실패하면 한 번 더
        const { data, error } = await sb.from('cache_docs').select('payload').eq('collection', collection).eq('id', id).maybeSingle();
        if (!error) { const d = { id, payload: ((data as { payload?: T } | null)?.payload ?? null) }; out.push(d); try { onDoc?.(d); } catch { /* 그리기 실패는 읽기와 따로 */ } break; }
        if (t === 1) err = error;
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  if (err && !out.length) throw err;
  return out;
};
const listIds = async (collection: string): Promise<string[]> => {
  const sb = await getSupabase(); if (!sb) return [];
  const { data, error } = await sb.from('cache_docs').select('id').eq('collection', collection);
  if (error) throw error;
  return ((data ?? []) as Array<{ id: string }>).map((d) => d.id).filter((id) => id !== '_state');
};

/** 수도권 법원 먼저 — 지도가 처음 보여 주는 곳부터 받아 그린다(2026-12-15 전국 3.6만 건을 다 받기까지 지도가 늦게 떴다) */
const CAPITAL_FIRST = /^(서울|인천|의정부|고양|남양주|수원|성남|여주|평택|안산|안양|부천)/;
export const loadCourtItems = async (onPart?: (rows: CourtItem[], courts: number) => void): Promise<{ rows: CourtItem[]; at: string; courts: number } | null> => {
  const sb = await getSupabase(); if (!sb) return null;
  const ids = (await listIds('courtItems')).sort((a, b) => Number(!CAPITAL_FIRST.test(a)) - Number(!CAPITAL_FIRST.test(b)));
  const part: CourtItem[] = []; let n = 0;
  const docs = await loadDocsById<{ at?: string; rows?: CourtItem[] }>('courtItems', ids, onPart ? (d) => { n += 1; if (Array.isArray(d.payload?.rows)) part.push(...d.payload!.rows!); onPart(part, n); } : undefined);
  const rows = docs.flatMap((d) => (Array.isArray(d.payload?.rows) ? d.payload!.rows! : []));
  const at = docs.map((d) => String(d.payload?.at || '')).sort().pop() || '';
  return { rows, at, courts: docs.length };
};

/** 법원 면적 원문('철근콘크리트조 48.06㎡')에서 전용 ㎡ — 없으면 목록의 정수 값 */
export const courtItemArea = (x: Pick<CourtItem, 'areaText' | 'area'>): number => {
  const m = String(x.areaText || '').match(/([\d.]+)\s*㎡/);
  return m ? Number(m[1]) : Number(x.area) || 0;
};

/** 매각결과(cache_docs 'courtResults', 법원 · 달마다) — 낙찰 · 유찰 물건. 검색 탭이 진행 · 예정과 같이 찾는다 */
export const loadCourtResults = async (): Promise<CourtItem[]> => {
  const docs = await loadDocsById<{ rows?: CourtItem[] }>('courtResults', await listIds('courtResults'));
  return docs.flatMap((d) => d.payload?.rows ?? []);
};

/** 두 위경도 사이 거리(m) */
export const distMeters = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371000; const r = (d: number) => (d * Math.PI) / 180;
  const dLat = r(b.lat - a.lat); const dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
