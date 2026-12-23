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
  /** 기일이 없는 진행외 물건의 이름 — '유찰(기일 미정)' · 변경 · 취하 … */
  off?: string;
  /** 매각결과 — 낙찰가 · '매각' | '유찰' */
  sold?: number; result?: string;
};

/** 수도권 법원 전체 — 법원마다 받은 시각(at)도 같이. 아직 한 번도 안 받았으면 rows 빈 배열 */
/* 법원 문서 브라우저 보관(IndexedDB 'ta-court') — 법원 자료는 하루 한 번(새벽 1시)만 바뀐다. updated_at 이 같으면 받지 않고 보관본을 쓴다
   (2026-12-15 전국 5만 건 · 수십 MB 를 지도 열 때마다 받아 50초 걸렸다). localStorage 가 아니라 IndexedDB 라 5MB 예산과 따로 */
const IDB = 'ta-court';
const idbOpen = (): Promise<IDBDatabase | null> => new Promise((res) => {
  try { const r = indexedDB.open(IDB, 1); r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('docs')) r.result.createObjectStore('docs'); }; r.onsuccess = () => res(r.result); r.onerror = () => res(null); } catch { res(null); }
});
let idbP: Promise<IDBDatabase | null> | null = null;
const idbGet = async <T,>(key: string): Promise<T | null> => { const db = await (idbP ??= idbOpen()); if (!db) return null; return new Promise((res) => { try { const q = db.transaction('docs').objectStore('docs').get(key); q.onsuccess = () => res((q.result as T) ?? null); q.onerror = () => res(null); } catch { res(null); } }); };
const idbPut = async (key: string, v: unknown): Promise<void> => { const db = await (idbP ??= idbOpen()); if (!db) return; await new Promise<void>((res) => { try { const t = db.transaction('docs', 'readwrite'); t.objectStore('docs').put(v, key); t.oncomplete = () => res(); t.onerror = () => res(); } catch { res(); } }); };

/** 문서를 하나씩(동시에 6개) — 전국 60곳을 한 번에 읽으면 Supabase 시간 제한(statement timeout)에 걸려 지도가 비었다(2026-12-15).
 *  보관본(updated_at 같음)은 받지 않는다 */
const loadDocsById = async <T,>(collection: string, ids: Array<{ id: string; u: string }>, onDoc?: (d: { id: string; payload: T | null }) => void): Promise<Array<{ id: string; payload: T | null }>> => {
  const sb = await getSupabase(); if (!sb) return [];
  const out: Array<{ id: string; payload: T | null }> = []; let i = 0; let err: unknown = null;
  const done = (d: { id: string; payload: T | null }) => { out.push(d); try { onDoc?.(d); } catch { /* 그리기 실패는 읽기와 따로 */ } };
  const work = async () => {
    while (i < ids.length) {
      const { id, u } = ids[i]; i += 1;
      const ck = `${collection}:${id}`;
      const kept = u ? await idbGet<{ u: string; p: T | null }>(ck) : null;
      if (kept && kept.u === u) { done({ id, payload: kept.p }); continue; }
      for (let t = 0; t < 2; t += 1) {   // 한 번 실패하면 한 번 더
        const { data, error } = await sb.from('cache_docs').select('payload').eq('collection', collection).eq('id', id).maybeSingle();
        if (!error) { const p = ((data as { payload?: T } | null)?.payload ?? null); done({ id, payload: p }); if (u) void idbPut(ck, { u, p }); break; }
        if (t === 1) err = error;
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  if (err && !out.length) throw err;
  return out;
};
const listIds = async (collection: string): Promise<Array<{ id: string; u: string }>> => {
  const sb = await getSupabase(); if (!sb) return [];
  const { data, error } = await sb.from('cache_docs').select('id, updated_at').eq('collection', collection);
  if (error) throw error;
  return ((data ?? []) as Array<{ id: string; updated_at: string | null }>).filter((d) => d.id !== '_state').map((d) => ({ id: d.id, u: String(d.updated_at ?? '') }));
};

/** 수도권 법원 먼저 — 지도가 처음 보여 주는 곳부터 받아 그린다(2026-12-15 전국을 다 받기까지 지도가 늦게 떴다) */
const CAPITAL_FIRST = /^(서울|인천|의정부|고양|남양주|수원|성남|여주|평택|안산|안양|부천)/;
export const loadCourtItems = async (onPart?: (rows: CourtItem[], courts: number) => void): Promise<{ rows: CourtItem[]; at: string; courts: number; ats: string[] } | null> => {
  const sb = await getSupabase(); if (!sb) return null;
  const ids = (await listIds('courtItems')).sort((a, b) => Number(!CAPITAL_FIRST.test(a.id)) - Number(!CAPITAL_FIRST.test(b.id)));
  const part: CourtItem[] = []; let n = 0;
  const docs = await loadDocsById<{ at?: string; rows?: CourtItem[] }>('courtItems', ids, onPart ? (d) => { n += 1; if (Array.isArray(d.payload?.rows)) part.push(...d.payload!.rows!); onPart(part, n); } : undefined);
  const rows = docs.flatMap((d) => (Array.isArray(d.payload?.rows) ? d.payload!.rows! : []));
  const at = docs.map((d) => String(d.payload?.at || '')).sort().pop() || '';
  return { rows, at, courts: docs.length, ats: docs.map((d) => String(d.payload?.at || '')) };   // ats — 법원마다 받은 때(오늘 다 받았나, 12-23)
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

/** 법원 몇 곳만 — 담아 둔 물건의 다음 기일 찾기(services/courtNext). 진행 · 예정 문서와 그 달 매각결과 문서만 읽는다 */
export const loadCourtDocs = async (courts: string[], resultIds: string[]): Promise<{ items: CourtItem[]; results: CourtItem[] }> => {
  const take = async (c: string, want: string[]) => {
    if (!want.length) return [];
    const w = new Set(want); const docs = await loadDocsById<{ rows?: CourtItem[] }>(c, (await listIds(c)).filter((d) => w.has(d.id)));
    return docs.flatMap((d) => d.payload?.rows ?? []);
  };
  const [items, results] = await Promise.all([take('courtItems', courts), take('courtResults', resultIds)]);
  return { items, results };
};

/** 두 위경도 사이 거리(m) */
export const distMeters = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371000; const r = (d: number) => (d * Math.PI) / 180;
  const dLat = r(b.lat - a.lat); const dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
