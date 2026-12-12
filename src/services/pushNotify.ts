// 푸시(FCM) 받기 — 2026-12-12, docs/결제-토스.md 4
// 이 브라우저(기기)에 알림 허락을 받고, FCM 기기 주소를 서버(worker /api-push-register)에 맡긴다.
// 보내는 일은 서버가 한다(매일 아침 · 시험 알림). 휴대폰 앱(Capacitor)은 앱 새 버전에서 따로 붙인다.
import { Capacitor } from '@capacitor/core';
import { apiPath } from './apiBase';
import { auth, firebaseAppRef } from './firebase';

/** 웹 푸시 공개 키(VAPID) — Firebase 콘솔 › 클라우드 메시징 › 웹 푸시 인증서. 공개 키라 화면에 드러나도 된다 */
export const VAPID_KEY = 'BKNpkgxCzJfxUNx4-YXKWurkepr6P00h47biLN4awPtWg0foFJsrU9j-slEmRB9XZizsgRYWvCA9Z2ByRRrTTWE';
const SW_URL = '/firebase-messaging-sw.js';
const LS = 'myturn.push.token';

export type PushState = 'unsupported' | 'app' | 'notready' | 'denied' | 'off' | 'on';

const lsGet = () => { try { return localStorage.getItem(LS) || ''; } catch { return ''; } };
const lsSet = (v: string) => { try { if (v) localStorage.setItem(LS, v); else localStorage.removeItem(LS); } catch { /* 그만 */ } };

/** 지금 이 기기의 상태 */
export const pushState = (): PushState => {
  if (Capacitor.isNativePlatform()) return 'app';
  if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported';
  if (!VAPID_KEY) return 'notready';
  if (Notification.permission === 'denied') return 'denied';
  return Notification.permission === 'granted' && lsGet() ? 'on' : 'off';
};

const post = async (path: string, body: unknown) => {
  const t = auth?.currentUser ? await auth.currentUser.getIdToken() : '';
  if (!t) throw new Error('로그인이 필요합니다');
  const r = await fetch(apiPath(path), { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as { error?: string; sent?: number };
  if (!r.ok) throw new Error(j.error || `알림 서버 오류 ${r.status}`);
  return j;
};

const messaging = async () => {
  if (!firebaseAppRef) throw new Error('Firebase 설정이 없습니다');
  const m = await import('firebase/messaging');
  if (!(await m.isSupported())) throw new Error('이 브라우저는 알림을 받을 수 없습니다');
  return { m, msg: m.getMessaging(firebaseAppRef) };
};

/** 켜기 — 허락 창 → 기기 주소 받기 → 서버에 맡기기 */
export const enablePush = async (): Promise<PushState> => {
  const st = pushState();
  if (st === 'app' || st === 'unsupported' || st === 'notready') return st;
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'off';
  const reg = await navigator.serviceWorker.register(SW_URL, { scope: '/firebase-cloud-messaging-push-scope' });
  const { m, msg } = await messaging();
  const token = await m.getToken(msg, { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
  if (!token) throw new Error('기기 주소를 받지 못했습니다');
  await post('/api-push-register', { token, on: true, platform: 'web' });
  lsSet(token);
  return 'on';
};

/** 끄기 — 서버에서 지우고 기기 주소도 버린다 */
export const disablePush = async (): Promise<PushState> => {
  const token = lsGet();
  if (token) {
    await post('/api-push-register', { token, on: false }).catch(() => null);
    try { const { m, msg } = await messaging(); await m.deleteToken(msg); } catch { /* 그만 */ }
  }
  lsSet('');
  return pushState();
};

/** 켜 둔 기기면 로그인할 때마다 주소를 다시 맡긴다(주소가 바뀌거나 다른 계정으로 들어왔을 때) */
export const refreshPushToken = async (): Promise<void> => {
  if (pushState() !== 'on') return;
  try { await enablePush(); } catch { /* 그만 */ }
};

/** 시험 알림 — 내 모든 기기로 한 통 */
export const sendTestPush = async (): Promise<number> => (await post('/api-push-test', {})).sent ?? 0;
