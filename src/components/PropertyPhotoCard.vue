<script setup lang="ts">
// 웹 관심물건1 가운데 칸(정보요약 위) — 본건사진 + 기타사진(2026-12-13 사용자).
// 물건 문서의 같은 칸(exteriorUrls · floorPlanUrls)을 읽고 쓴다 — 임장조사 본건사진 카드와 같은 목록이라 어느 쪽에서 넣고 빼도 서로 맞는다.
// 넣기 · 붙여넣기 · 지우기 규칙(넉 장 · 사진 줄이기 · 붙여넣은 사진은 빼면 저장소에서도 지움)은 물건상세(AuctionDetailPage) 본건사진과 같다.
import { computed, ref, watch } from 'vue';
import PhotoGrid from './PhotoGrid.vue';
import PhotoCountMark from './PhotoCountMark.vue';
import { useAuctionStore } from '../stores/auctionStore';
import { useAuthStore } from '../stores/authStore';
import { deleteSitePdf, deleteSitePhoto, isPdfEntry, isPhotoId, loadSitePhoto, saveSitePhoto } from '../services/sitePhotoRepository';
import { userMessage } from '../services/userMessage';

const props = defineProps<{ id: string }>();
const store = useAuctionStore();
const authStore = useAuthStore();
const auction = computed(() => store.auctions.find((x) => x.id === props.id) ?? null);

const PHOTO_MAX = 4;
const err = ref('');
const busy = ref(false);
const big = ref('');
const broken = ref<Record<string, boolean>>({});
const photoData = ref<Record<string, string>>({});
const pickRef = ref<HTMLInputElement | null>(null);

type Photo = { url: string; kind: 'exterior' | 'floorPlan' };
const floorPlans = computed<string[]>(() => [...(auction.value?.floorPlanUrls ?? []), ...(auction.value?.floorPlanUrl ? [auction.value.floorPlanUrl] : [])]);
const photos = computed<Photo[]>(() => [
  ...(auction.value?.exteriorUrls ?? []).map((url) => ({ url, kind: 'exterior' as const })),
  ...floorPlans.value.map((url) => ({ url, kind: 'floorPlan' as const })),
]);
const urls = computed(() => photos.value.map((p) => p.url));
/** 법원에 없어서 못 받은 사진 — 빈 칸에 적는다(검색 '추가' 때 기록, 2026-12-14). 기록 없는 물건은 안 적는다 */
const notes = computed(() => { const c = auction.value?.courtPics; if (!c) return []; return [c.plan === false ? '도면 없음' : '', c.door === false ? '현관 없음' : ''].filter(Boolean); });

const src = (e: string) => (isPhotoId(e) ? photoData.value[e] ?? '' : e);
watch(urls, (list) => {
  const missing = list.filter((e) => isPhotoId(e) && photoData.value[e] === undefined);
  missing.forEach((id) => { photoData.value[id] = ''; void loadSitePhoto(id).then((d) => { photoData.value[id] = d; }).catch(() => undefined); });
}, { immediate: true });

const discard = async (entry: string | undefined) => {
  if (entry && isPdfEntry(entry)) { await deleteSitePdf(entry, authStore.uid).catch(() => undefined); return; }
  if (!entry || !isPhotoId(entry)) return;
  delete photoData.value[entry];
  await deleteSitePhoto(entry, authStore.uid).catch(() => undefined);
};

const remove = async (i: number) => {
  const a = auction.value; const p = photos.value[i]; if (!a || !p) return;
  if (p.kind === 'exterior') {
    const k = (a.exteriorUrls ?? []).indexOf(p.url); if (k < 0) return;
    a.exteriorUrls!.splice(k, 1);
  } else {
    if (a.floorPlanUrl) { a.floorPlanUrls = [...(a.floorPlanUrls ?? []), a.floorPlanUrl]; a.floorPlanUrl = ''; }
    const k = (a.floorPlanUrls ?? []).indexOf(p.url); if (k < 0) return;
    a.floorPlanUrls!.splice(k, 1);
  }
  await store.saveAuction(a);
  await discard(p.url);
};

const addFile = async (file: File) => {
  const a = auction.value; if (!a) return;
  if (photos.value.length >= PHOTO_MAX) { err.value = `사진은 ${PHOTO_MAX}장까지 넣을 수 있습니다.`; return; }
  err.value = ''; busy.value = true;
  try {
    const { photoId, dataUrl } = await saveSitePhoto(a.id, authStore.uid, file);
    photoData.value[photoId] = dataUrl;
    if (!a.exteriorUrls) a.exteriorUrls = [];
    a.exteriorUrls.unshift(photoId);
    await store.saveAuction(a);
  } catch (e) {
    err.value = userMessage(e, '이미지 붙여넣기에 실패했습니다.');
  } finally { busy.value = false; }
};

const onPicked = async (e: Event) => {
  const el = e.target as HTMLInputElement; const f = el.files?.[0]; el.value = '';
  if (f) await addFile(f);
};
</script>

<template>
  <div class="it-head"><h2><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3l2-3h4l2 3h3a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="3.5" /></svg>본건사진 + 기타사진<PhotoCountMark :n="urls.length" /></h2></div>
  <!-- '링크 또는 이미지 붙여넣기' 칸은 뺐다(2026-12-14 사용자 '박스 없애줘') — 사진은 + 칸으로 올린다 -->
  <p v-if="busy" class="ppc-note">업로드 중…</p>
  <p v-if="err" class="ppc-err">{{ err }}</p>
  <PhotoGrid :items="urls" :src="src" :broken="broken" :notes="notes" alt="본건사진" @open="(u: string) => { big = u; }" @error="(e: string) => { broken[e] = true; }" @remove="remove" @add="pickRef?.click()" />
  <input ref="pickRef" type="file" accept="image/*" hidden @change="onPicked">
  <Teleport to="body"><div v-if="big" class="ppc-big" title="누르면 닫힘" @click="big = ''"><img :src="big" alt="본건사진 크게"></div></Teleport>
</template>

<style scoped>
.ppc-in { box-sizing: border-box; width: 100%; height: 36px; margin: 0 0 8px; padding: 0 10px; border: 1px solid var(--line, #e3e8f0); border-radius: 8px; background: var(--card, #fff); color: inherit; font: inherit; font-size: 14px; }
.ppc-in::placeholder { color: #9ca3af; }
.ppc-in:focus { outline: none; border-color: #2b6df3; }
.ppc-note { margin: 0 0 6px; font-size: 12px; color: #6b7280; }
.ppc-err { margin: 0 0 6px; font-size: 12px; color: #e03131; }
.ppc-big { position: fixed; inset: 0; z-index: 9000; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, .78); cursor: zoom-out; }
.ppc-big img { max-width: 92vw; max-height: 92vh; border-radius: 8px; }
</style>
