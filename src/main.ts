import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { Capacitor } from '@capacitor/core';
import App from './App.vue';
import router from './router';
import 'leaflet/dist/leaflet.css';
import './styles/tokens.css';
import './style.css';
// import { installFetchDebug } from './services/debugOverlay';

// installFetchDebug();

// 앱(네이티브)인지 웹 브라우저인지를 <html> 에 한 번만 적어 둔다.
// 화면 폭에 따라 달라지는 웹 전용 모양은 전부 .is-web 아래에만 적는다 —
// 앱에는 이 클래스가 붙지 않으니 웹 규칙이 앱에 닿을 길이 없다.
document.documentElement.classList.add(Capacitor.isNativePlatform() ? 'is-app' : 'is-web');

// 날짜 칸은 어디를 눌러도 달력이 뜬다 — 끝의 작은 아이콘만 누르게 두니 불편했다.
// 앱 전체에 한 번만 걸어 두면 어느 화면의 날짜 칸이든 같이 동작한다.
document.addEventListener('click', (ev) => {
  const el = ev.target as HTMLElement | null;
  if (!(el instanceof HTMLInputElement)) return;
  if (el.type !== 'date' || el.disabled || el.readOnly) return;
  // showPicker 는 사용자가 누른 흐름 안에서만 열린다 (그 밖에서는 조용히 넘긴다)
  try { el.showPicker?.(); } catch { /* 지원하지 않는 브라우저 — 그냥 둔다 */ }
});

const app = createApp(App);

app.use(createPinia());
app.use(router);

// 라우터 가드가 동작하기 전에 Firebase Auth 상태 구독 시작 (첫 콜백 도착까지 router.beforeEach에서 대기).
// Pinia 활성화 이후, router.isReady 호출 전에 반드시 실행되어야 함.
import('./stores/authStore').then(({ useAuthStore }) => {
  useAuthStore().initialize();
});

app.mount('#app');
// 카카오 지도 스크립트 미리 받기(지도 화면에서 바로 뜨게, 2026-11-30)
void import('./services/mapView').then((m) => { const run = () => m.preloadKakaoMaps(); if ('requestIdleCallback' in window) (window as unknown as { requestIdleCallback: (f: () => void) => void }).requestIdleCallback(run); else setTimeout(run, 300); });

if (import.meta.env.DEV) {
  import('./stores/auctionStore').then(({ useAuctionStore }) => {
    const w = window as unknown as Record<string, unknown>;
    w.__auctionStore = useAuctionStore();
    w.__listAuctions = () => {
      const store = useAuctionStore();
      const db = store.auctions.filter((a) => !a.id.startsWith('onbid-'));
      console.table(db.map((a) => ({ id: a.id, caseNumber: a.caseNumber, address: a.address })));
      console.log(`DB 등록 ${db.length}건 / 전체 ${store.auctions.length}건`);
      return db;
    };
    w.__cleanupKeepCases = async (keep: string[]) => {
      const store = useAuctionStore();
      const norm = (s: string) => s.replace(/\s+/g, '').trim();
      const keepNorm = keep.map(norm);
      const all = store.auctions.filter((a) => !a.id.startsWith('onbid-'));
      const targets = all.filter((a) => !keepNorm.includes(norm(a.caseNumber)));
      const kept = all.filter((a) => keepNorm.includes(norm(a.caseNumber)));
      console.log(`[cleanup] DB 전체 ${all.length}건 / 보존 ${kept.length}건 / 삭제 대상 ${targets.length}건`);
      console.log('[cleanup] 보존:', kept.map((a) => `${a.caseNumber} | ${a.address}`));
      console.log('[cleanup] 삭제:', targets.map((a) => `${a.caseNumber} | ${a.address}`));
      for (const a of targets) {
        await store.deleteAuction(a.id);
        console.log(`  ✓ 삭제됨: ${a.caseNumber}`);
      }
      console.log(`[cleanup] 완료: ${targets.length}건 삭제`);
      return targets.length;
    };
    console.log('[DEV] __listAuctions() / __cleanupKeepCases([...caseNumbers]) 사용 가능');
  });
}
