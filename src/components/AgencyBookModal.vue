<script setup lang="ts">
// 중개업체 관리 팝업 — 상담표에서 바로 열어 업체를 더하고 닫는다.
// 화면을 옮기지 않으므로 보던 자리를 잃지 않는다.
import AgencyBookPanel from './AgencyBookPanel.vue';

/** info — 상담표(손품조사 · 임장조사)의 [업체정보]: 제목 '업체정보', 업체 추가 없이 보기 · 고치기, 이 물건 상담표에 적힌 업체(pin)를 맨 위로 */
defineProps<{ open: boolean; info?: boolean; pin?: string[] }>();
const emit = defineEmits<{ (e: 'close'): void }>();
</script>

<template>
  <template v-if="open">
    <div class="abm-veil" @click="emit('close')" />
    <section class="abm-box" @click.stop>
      <header class="abm-head">
        <strong>{{ info ? '업체정보' : '중개업체 관리' }}</strong>
        <button type="button" class="abm-close" aria-label="닫기" @click="emit('close')">×</button>
      </header>
      <AgencyBookPanel :no-add="info" :pin="pin" @saved="emit('close')" />
    </section>
  </template>
</template>

<style scoped>
.abm-veil { position: fixed; inset: 0; z-index: 140; background: rgba(17, 24, 39, 0.35); }
.abm-box {
  position: fixed; z-index: 141; left: 10px; right: 10px; top: 48px;
  max-height: calc(100vh - 96px); overflow: hidden; display: flex; flex-direction: column;
  background: #f5f7fb; border: 1px solid #dde3ee; border-radius: 12px;
  box-shadow: 0 12px 28px rgba(17, 24, 39, 0.18); padding: 10px 12px 14px;
}
.abm-head { display: flex; align-items: center; margin-bottom: 6px; flex: none; }
/* 스크롤은 창 안쪽 목록에서만 — 창 가장자리에 막대가 붙으면 오른쪽 둥근 모서리가 네모로 잘린다 */
.abm-box :deep(.agb-panel) { flex: 1 1 auto; min-height: 0; }
.abm-box :deep(.agb-tools) { flex: none; }
.abm-box :deep(.agb-list) { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding-right: 6px; margin-right: -6px; }
.abm-head strong { font-size: 14px; font-weight: 800; color: #111827; }
.abm-close {
  margin-left: auto; border: none; background: transparent; cursor: pointer;
  font-size: 20px; line-height: 1; color: #9ca3af; padding: 0 2px;
}
</style>
