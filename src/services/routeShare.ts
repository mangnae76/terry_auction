// 임장경로 링크 공유(2026-12-13 사용자 '순번까지 똑같이 공유') — 공유한 순간의 경로(출발 · 1~N · 도착)를 문서 하나로 남기고 링크(/r/문서번호)를 보낸다.
// 받는 사람은 로그인 없이 같은 순번으로 본다(읽기만). 30일 뒤에는 열리지 않는다(firestore.rules routeShares).
import { addDoc, collection, doc, getDoc, Timestamp } from 'firebase/firestore';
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
  // 저장이 늦으면(8초) 기다리지 않는다 — 공유 단추가 멈춘 것처럼 보이지 않게, 부르는 쪽이 글 공유로 넘어간다
  const save = addDoc(collection(firestore, 'routeShares'), {
    uid, title: title.slice(0, 60), stops: clean,
    createdAt: Timestamp.fromMillis(now),
    expiresAt: Timestamp.fromMillis(now + ROUTE_SHARE_DAYS * 86400000),
  });
  const ref = await Promise.race([save, new Promise<never>((_, no) => { setTimeout(() => no(new Error('timeout')), 8000); })]);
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
