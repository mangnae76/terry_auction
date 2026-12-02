// 공용 자료 한 길(2026-12-03 사용자 'DB 에 저장') — 이 브라우저 → 우리 DB(Supabase 공용 캐시 cache_docs) → 바깥 API(브이월드 등).
// 받은 값은 브라우저와 DB 에 같이 적어, 다른 사람 · 다른 기기는 바깥 API 를 다시 부르지 않는다. 못 받은 값(null · 빈 값)은 어디에도 적지 않는다.
// DB 쓰기는 로그인한 사람만(정책) — 로그아웃이면 브라우저에만 남는다.
import { browserCacheGet, browserCachePut } from './browserCache';
import { cacheKey, readCache, writeCache } from './marketCache';

export const DAY = 24 * 3600 * 1000;

export const sharedCached = async <T>(o: {
  /** cache_docs 묶음 이름 */
  collection: string;
  /** 묶음 안 이름(지번 · 좌표 등) — 문서 이름에 못 쓰는 글자는 cacheKey 가 바꾼다 */
  id: string;
  /** 이 브라우저 저장 이름(예전 이름 그대로 — 이미 받아 둔 것을 버리지 않게) */
  browserKey: string;
  browserTtl: number;
  dbTtl: number;
  /** 쓸 만한 값인가(빈 목록 · 못 찾음은 false) */
  ok: (v: T | null | undefined) => boolean;
  /** 기한과 따로 '새로 받을 때가 된 값'인가 — 예: 개별공시지가는 해마다 6월 1일 뒤 한 번(2026-12-03) */
  stale?: (v: T) => boolean;
  fetch: () => Promise<T | null>;
}): Promise<T | null> => {
  const good = (v: T | null | undefined): v is T => o.ok(v) && !(o.stale && o.stale(v as T));
  const local = await browserCacheGet<T>(o.browserKey, o.browserTtl);
  if (good(local)) return local;
  const id = cacheKey(o.id);
  const db = await readCache<T>(o.collection, id, o.dbTtl).catch(() => null);
  if (good(db)) { void browserCachePut(o.browserKey, db); return db; }
  const got = await o.fetch();
  if (o.ok(got)) { void browserCachePut(o.browserKey, got as T); void writeCache(o.collection, id, got as T); }
  return got;
};
