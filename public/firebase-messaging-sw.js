/* 푸시(FCM) 받는 일꾼 — 2026-12-12, docs/결제-토스.md 4
   서버(worker push.ts)는 데이터만 보낸다 { title, body, link, tag }. 알림 모양은 여기서 그리고, 누르면 link 를 연다.
   Firebase 라이브러리 없이 브라우저 기본 push 만 쓴다(가볍고, 바깥 스크립트를 부르지 않는다). */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { const j = e.data ? e.data.json() : {}; d = j.data || j; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  const title = d.title || '마이턴옥션';
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || '',
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    tag: d.tag || undefined,
    data: { link: d.link || '/web' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const link = (e.notification.data && e.notification.data.link) || '/web';
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const same = all.find((c) => c.url.split('#')[0] === new URL(link, self.location.origin).href.split('#')[0]);
    if (same) { await same.focus(); try { await same.navigate(link); } catch (err) { /* 그만 */ } return; }
    await self.clients.openWindow(link);
  })());
});
