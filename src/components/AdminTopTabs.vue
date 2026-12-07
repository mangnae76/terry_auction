<script setup lang="ts">
// 관리자 화면 머리 탭 — 운영(/admin/board) · 플랫폼(웹)(/web). '앱에서 보기'는 뺐다 — 웹 플랫폼에서 본다. 관리자 도구 탭은 뺐다 — /admin 은 운영으로 간다(2026-11-08)
import { useRoute, useRouter } from 'vue-router';

const route = useRoute();
const router = useRouter();
const TABS: Array<{ key: string; label: string; to: string; ext?: boolean }> = [
  { key: 'board', label: '운영', to: '/admin/board' },
  { key: 'agent', label: 'MyAgent', to: '/admin/board?v=agent' },   // 운영 페이지 안에서 연다(2026-12-07 사용자 '왜 웹으로 나가? 거기다 놔두라고') — 화면은 같은 것을 운영 페이지 본문 자리에 끼운다
  { key: 'public', label: '공공데이터', to: '/admin/board?v=public' },
  { key: 'web', label: '플랫폼(웹)', to: '/web', ext: true },
];
const on = (t: { key: string; to: string }) => { const v = String(route.query.v ?? ''); return t.key === 'board' ? route.path.startsWith('/admin/board') && !v : t.key === v; };
const go = (t: { to: string; ext?: boolean }) => { if (t.ext) window.location.href = t.to; else void router.push(t.to); };
</script>

<template>
  <nav class="adm-tabs-nav" role="tablist" aria-label="관리자 화면">
    <button v-for="t in TABS" :key="t.key" type="button" role="tab" :aria-selected="on(t)" :class="['adm-tab', { on: on(t) }]" @click="go(t)">{{ t.label }}</button>
  </nav>
</template>

<style scoped>
.adm-tabs-nav { display: flex; align-items: stretch; gap: 4px; align-self: stretch; margin: -12px 0 -12px 12px; }   /* 머리 띠 위아래 끝까지 — 밑줄이 띠 아래 끝에 붙게 */
.adm-tab { position: relative; padding: 0 14px; border: 0; background: none; color: #c7d2ea; font-family: inherit; font-size: 14px; font-weight: 700; cursor: pointer; }
.adm-tab:hover { color: #fff; }
.adm-tab.on { color: #fff; }
.adm-tab::after { content: ""; position: absolute; left: 10px; right: 10px; bottom: 0; height: 3px; border-radius: 2px 2px 0 0; background: #f08a24; transform: scaleX(0); transition: transform .2s ease; }
.adm-tab:hover::after { transform: scaleX(1); opacity: .45; }
.adm-tab.on::after { transform: scaleX(1); opacity: 1; }
</style>
