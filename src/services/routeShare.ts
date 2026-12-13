// 임장경로 링크 공유(2026-12-13 사용자 '순번까지 똑같이 공유') — 공유한 순간의 경로(출발 · 1~N · 도착)를 문서 하나로 남기고 링크(/r/문서번호)를 보낸다.
// 받는 사람은 로그인 없이 같은 순번으로 본다(읽기만). 30일 뒤에는 열리지 않는다(firestore.rules routeShares).
import { collection, doc, getDoc, setDoc, Timestamp } from 'firebase/firestore';
import { firestore } from './firebase';

export type SharedStop = { kind: 'start' | 'stop' | 'end'; label: string; address: string; lat: number; lng: number };
export type RouteShare = { id: string; title: string; stops: SharedStop[]; createdAt: number; expiresAt: number };

export const ROUTE_SHARE_DAYS = 30;

/** 경로를 남기고 문서 번호를 돌려준다 */
export const createRouteShare = async (uid: string, title: string, stops: SharedStop[]): Promise<string> => {
  if (!firestore) throw new Error('공유 저장소에 연결하지 못했습니다.');
  const now = Date.now();
  const clean = stops.slice(0, 60).map((s) => ({
    kind: s.kind, label: String(s.label ?? '').slice(0, 120), address: String(s.address ?? '').slice(0, 200),
    lat: Number(s.lat) || 0, lng: Number(s.lng) || 0,
  }));
  // 번호를 먼저 정하고 저장은 뒤에서 — 저장이 늦어도 링크는 바로 보낸다. 3초 안에 '거절'이 오면(권한 등) 그때만 실패로(2026-12-13)
  const ref = doc(collection(firestore, 'routeShares'));
  const save = setDoc(ref, {
    uid, title: title.slice(0, 60), stops: clean,
    createdAt: Timestamp.fromMillis(now),
    expiresAt: Timestamp.fromMillis(now + ROUTE_SHARE_DAYS * 86400000),
  });
  save.catch((e) => console.warn('[임장경로 링크] 저장 실패', e));
  await Promise.race([save, new Promise((ok) => { setTimeout(ok, 3000); })]);
  return ref.id;
};

/** 링크로 연 경로 — 없거나 지났으면 null */
export const loadRouteShare = async (id: string): Promise<RouteShare | null> => {
  if (!firestore || !id) return null;
  try {
    const snap = await getDoc(doc(firestore, 'routeShares', id));
    if (!snap.exists()) return null;
    const d = snap.data() as { title?: string; stops?: SharedStop[]; createdAt?: Timestamp; expiresAt?: Timestamp };
    const exp = d.expiresAt?.toMillis?.() ?? 0;
    if (exp && exp < Date.now()) return null;
    return { id, title: d.title ?? '임장경로', stops: Array.isArray(d.stops) ? d.stops : [], createdAt: d.createdAt?.toMillis?.() ?? 0, expiresAt: exp };
  } catch {
    return null;
  }
};

export const routeShareUrl = (id: string) => `https://terryauction-6b374.web.app/r/${id}`;
