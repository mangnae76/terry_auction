<script setup lang="ts">
// 공유받은 임장경로 — 링크(/r/문서번호)로 연다. 로그인 없이 같은 순번(출발 · 1~N · 도착)을 목록 · 지도로 본다(2026-12-13 사용자).
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { loadRouteShare, type RouteShare } from '../services/routeShare';
import { createMapView, type MapView } from '../services/mapView';
import BrandLogo from '../components/BrandLogo.vue';

const route = useRoute();
const data = ref<RouteShare | null>(null);
const loading = ref(true);
const mapEl = ref<HTMLElement | null>(null);
let mv: MapView | null = null;
const copied = ref('');

const badge = (s: RouteShare['stops'][number], i: number, list: RouteShare['stops']) => (s.kind === 'start' ? 'S' : s.kind === 'end' ? 'E' : String(list.slice(0, i + 1).filter((x) => x.kind === 'stop').length));
const stopCount = computed(() => (data.value?.stops ?? []).filter((s) => s.kind === 'stop').length);
const ymd = (t: number) => { if (!t) return ''; const d = new Date(t); return `${String(d.getFullYear()).slice(2)}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`; };

const drawMap = async () => {
  const d = data.value; if (!d || !mapEl.value) return;
  const pts = d.stops.filter((s) => s.lat && s.lng);
  if (!pts.length) return;
  mv = await createMapView(mapEl.value, { center: { lat: pts[0].lat, lng: pts[0].lng }, zoom: 12, zoomControl: false });   // 지도 단추는 모두 뺐다(2026-12-13 사용자) — 손가락 · 휠로만 옮기고 확대
  mv.line(pts.map((s) => ({ lat: s.lat, lng: s.lng })), { color: '#2b6df3', weight: 4, opacity: 0.8 });
  d.stops.forEach((s, i) => {
    if (!s.lat || !s.lng) return;
    const b = badge(s, i, d.stops);
    mv!.pin({ lat: s.lat, lng: s.lng }, { className: `rs-pin ${s.kind}`, html: `<span>${b}</span>`, size: [26, 26], z: 10 + i });
  });
  mv.fitPoints(pts.map((s) => ({ lat: s.lat, lng: s.lng })), 40, 16, false);
};

const copyAll = async () => {
  const d = data.value; if (!d) return;
  const text = [d.title, ...d.stops.map((s, i) => `${s.kind === 'start' ? '출발' : s.kind === 'end' ? '도착' : `${badge(s, i, d.stops)}.`} ${s.label || s.address}`)].join('\n');
  try { await navigator.clipboard.writeText(text); copied.value = '순서를 복사했습니다.'; } catch { copied.value = '복사하지 못했습니다.'; }
  setTimeout(() => { copied.value = ''; }, 2000);
};

onMounted(async () => {
  data.value = await loadRouteShare(String(route.params.id ?? ''));
  loading.value = false;
  await nextTick();
  void drawMap();
});
onBeforeUnmount(() => { mv = null; });
</script>

<template>
  <main class="rs">
    <header class="rs-h">
      <BrandLogo :size="30" tone="white" />
      <span class="t">임장경로 공유</span>
    </header>
    <p v-if="loading" class="rs-msg">불러오는 중…</p>
    <p v-else-if="!data" class="rs-msg">링크가 없거나 기간(30일)이 지났습니다.</p>
    <template v-else>
      <section class="rs-sum">
        <h1>{{ data.title }}</h1>
        <p>방문 <b>{{ stopCount }}</b>곳 · {{ ymd(data.createdAt) }} 공유 · 순번은 공유한 그대로</p>
        <button type="button" class="rs-copy" @click="copyAll">순서 복사</button>
        <span v-if="copied" class="rs-copied">{{ copied }}</span>
      </section>
      <div ref="mapEl" class="rs-map" />
      <ol class="rs-list">
        <li v-for="(s, i) in data.stops" :key="i" :class="s.kind">
          <span class="b">{{ badge(s, i, data.stops) }}</span>
          <span class="a">{{ s.label || s.address }}</span>
        </li>
      </ol>
    </template>
  </main>
</template>

<style scoped>
.rs { min-height: 100vh; background: #f4f6fb; font-family: 'Noto Sans KR', system-ui, sans-serif; color: #111827; padding-bottom: 32px; }
.rs-h { display: flex; align-items: center; gap: 12px; padding: 12px 16px; background: linear-gradient(180deg, #1f3a72 0%, #15295b 100%); color: #fff; }   /* 앱 머리와 같은 남색 · 브랜드 로고(흰 판) */
.rs-h .t { font-weight: 700; }
.rs-msg { padding: 40px 16px; text-align: center; color: #6b7280; }
.rs-sum { position: relative; max-width: 720px; margin: 14px auto 10px; padding: 0 16px; }
.rs-sum h1 { margin: 0 0 4px; font-size: 18px; font-weight: 800; }
.rs-sum p { margin: 0; font-size: 13px; color: #6b7280; }
.rs-sum p b { color: #2b6df3; }
.rs-copy { position: absolute; right: 16px; top: 0; height: 30px; padding: 0 12px; border: 1px solid #2b6df3; border-radius: 8px; background: #fff; color: #2b6df3; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
.rs-copied { position: absolute; right: 16px; top: 34px; font-size: 12px; color: #16a34a; }
.rs-map { max-width: 720px; height: 320px; margin: 0 auto 12px; border-radius: 12px; overflow: hidden; background: #e5e9f2; }
@media (max-width: 752px) { .rs-map { margin-left: 16px; margin-right: 16px; } }
.rs-list { max-width: 720px; margin: 0 auto; padding: 0 16px; list-style: none; display: grid; gap: 6px; }
.rs-list li { display: flex; align-items: center; gap: 10px; padding: 10px 12px; background: #fff; border: 1px solid #e3e8f0; border-radius: 10px; font-size: 14px; }
.rs-list li .b { flex: 0 0 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; background: #2b6df3; color: #fff; font-size: 12px; font-weight: 800; }
.rs-list li.start .b { background: #16a34a; } .rs-list li.end .b { background: #f07900; }
.rs-list li .a { min-width: 0; overflow-wrap: anywhere; }
:deep(.rs-pin) { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; background: #2b6df3; color: #fff; font-size: 12px; font-weight: 800; border: 2px solid #fff; box-shadow: 0 1px 4px rgba(0, 0, 0, .3); }
:deep(.rs-pin.start) { background: #16a34a; } :deep(.rs-pin.end) { background: #f07900; }
</style>
