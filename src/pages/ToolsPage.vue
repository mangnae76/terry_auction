<script setup lang="ts">
// 경매도구(2026-12-01 사용자 시안 tools_mock) — 마이페이지처럼 묶음 카드, 줄을 누르면 그 도구 화면으로(?tab=agency …).
// 메뉴는 시안대로 다 보이고, 지금 만든 것은 중개사무소(인테리어 업체는 앱에 있던 화면). 나머지는 '준비 중'(사용자 '일단 둬'). 웹 위 메뉴 '경매도구'가 띄운다(shared.entry mountAppPage 'tools')
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AgencyFinderPanel from '../components/AgencyFinderPanel.vue';
import LoanAdvisorPanel from '../components/LoanAdvisorPanel.vue';
import VatCalcPanel from '../components/VatCalcPanel.vue';
import LoanCalcPanel from '../components/LoanCalcPanel.vue';
import RentCalcPanel from '../components/RentCalcPanel.vue';
import InvestCalcPanel from '../components/InvestCalcPanel.vue';

const route = useRoute();
const router = useRouter();
const tab = computed(() => String(route.query.tab || 'home'));
const open = (t: string) => { void router.push({ path: '/tools', query: { tab: t } }); };

const A = 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';
/** 묶음 · 도구 — 그림은 선 픽토그램(옅은 상자 + 같은 색 선). soon = 아직 안 만든 도구(사용자 '일단 둬' — 메뉴에는 보이고 '준비 중'), path = 앱에 이미 있는 화면 */
type Tool = { key: string; name: string; desc: string; color: string; bg: string; svg: string; soon?: boolean; path?: string };
const GROUPS: Array<{ title: string; sub: string; tools: Tool[] }> = [
  {
    title: '자금 · 대출', sub: '입찰 전에 내 돈과 대출부터 맞춰 보세요',
    tools: [
      { key: 'invest', name: '실투자금 분석기', desc: '내 돈으로 얼마짜리 집까지 되는지', color: '#2b6df3', bg: '#eef3ff',
        svg: `<svg viewBox="0 0 24 24" ${A}><ellipse cx="9" cy="6" rx="6" ry="2.5"/><path d="M3 6v4c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V6"/><path d="M3 10v4c0 1.4 2.7 2.5 6 2.5"/><circle cx="17" cy="16" r="3.5"/><path d="m19.5 18.5 2 2"/></svg>` },
      { key: 'loan', name: '대출계산기', desc: '빌릴 수 있는 돈 · 매달 갚을 돈 · 총이자 · DSR', color: '#0f8a6a', bg: '#e9f7f2',
        svg: `<svg viewBox="0 0 24 24" ${A}><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/><path d="m10 17 5-6"/><circle cx="10.3" cy="11.3" r="1"/><circle cx="14.7" cy="16.7" r="1"/></svg>` },
      { key: 'rent', name: '월세계산기', desc: '월세 수익률 · 대출 수익률 · 입찰가 산정', color: '#c2410c', bg: '#fff1e8',
        svg: `<svg viewBox="0 0 24 24" ${A}><path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M9 17l2-3 2 2 3-4"/></svg>` },
      { key: 'loanpro', name: '대출상담사 찾기', desc: '대출 상담 연락처 · 회원 전용', color: '#7a4fd6', bg: '#f2edfc',
        svg: `<svg viewBox="0 0 24 24" ${A}><circle cx="12" cy="9" r="4"/><path d="M5 9a7 7 0 0 1 14 0"/><path d="M5 9v3h2V9M19 9v3h-2"/><path d="M17 12c0 2-1.5 3-3.5 3H12"/><path d="M6 21a6 6 0 0 1 12 0"/></svg>` },
      { key: 'vat', name: '건물 부가세 계산기', desc: '건물분 공급가액 · 부가세 10% 자동 계산', color: '#8a5a00', bg: '#fdf6e3',
        svg: `<svg viewBox="0 0 24 24" ${A}><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="m9 14 6-6"/><circle cx="9.5" cy="8.5" r="1"/><circle cx="14.5" cy="13.5" r="1"/></svg>` },
    ],
  },
  {
    title: '중개 · 인테리어', sub: '물건 주변 중개사와 공사 업체를 한곳에서',
    tools: [
      { key: 'agency', name: '중개업체', desc: '지역별 연락처 찾기 · ★ 등록업체 관리', color: '#c2611f', bg: '#fdf1e7',
        svg: `<svg viewBox="0 0 24 24" ${A}><path d="M3 11 11 4l8 7"/><path d="M5 10v10h6"/><path d="M18 21s-4-3.6-4-6.5a4 4 0 0 1 8 0c0 2.9-4 6.5-4 6.5z"/><circle cx="18" cy="14.5" r="1.3"/></svg>` },
      { key: 'interior', name: '인테리어 업체', desc: '견적 · 업체 비딩 관리', color: '#1f6f8b', bg: '#e8f3f7', path: '/interior-vendors',
        svg: `<svg viewBox="0 0 24 24" ${A}><path d="M3 21h18"/><path d="M5 21V10h14v11"/><path d="M4 10l8-6 8 6"/><path d="M10 21v-5h4v5"/><path d="M15 4h3v3"/></svg>` },
      { key: 'howto', name: '인테리어 방법 · 절차', desc: '공사 순서 · 직접 발주 비용 · 추천 업체', color: '#b4366a', bg: '#fcedf3', soon: true,
        svg: `<svg viewBox="0 0 24 24" ${A}><path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 5.5h1.5V8M4 8h3"/><path d="M4 11.5c.4-.6 2.6-.8 2.6.6 0 1-2.6 1.6-2.6 2.9h2.8"/><path d="M4 17.5h2.5L5 19.2c1.2 0 1.6.5 1.6 1s-.6 1-1.6 1H4"/></svg>` },
    ],
  },
];
const pick = (t: Tool) => { if (t.soon) return; if (t.path) { void router.push(t.path); return; } open(t.key); };
</script>

<template>
  <div class="tl">
    <template v-if="tab === 'home'">
      <section v-for="g in GROUPS" :key="g.title" class="tl-card">
        <h3>{{ g.title }}</h3>
        <p class="hs">{{ g.sub }}</p>
        <div class="tl-grid">
          <button v-for="t in g.tools" :key="t.key" type="button" :class="['tl-row', { soon: t.soon }]" :aria-disabled="t.soon" @click="pick(t)">
            <!-- eslint-disable-next-line vue/no-v-html -->
            <span class="ic" :style="{ color: t.color, background: t.bg }" v-html="t.svg" />
            <b>{{ t.name }}</b><em v-if="t.soon" class="soon">준비 중</em><span class="d">{{ t.desc }}</span><span class="go">›</span>
          </button>
        </div>
      </section>
    </template>
    <AgencyFinderPanel v-else-if="tab === 'agency'" />
    <LoanAdvisorPanel v-else-if="tab === 'loanpro'" />
    <VatCalcPanel v-else-if="tab === 'vat'" />
    <LoanCalcPanel v-else-if="tab === 'loan'" />
    <RentCalcPanel v-else-if="tab === 'rent'" />
    <InvestCalcPanel v-else-if="tab === 'invest'" />
  </div>
</template>

<style scoped>
.tl { display: grid; gap: 14px; }
.tl-card { background: #fff; border-radius: 12px; padding: 22px 24px; }
.tl-card h3 { margin: 0 0 4px; font-size: 16px; font-weight: 800; color: #111827; }
.tl-card .hs { margin: 0 0 14px; font-size: 13px; color: #6b7280; }
.tl-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.tl-row { display: flex; align-items: center; gap: 12px; width: 100%; padding: 12px 14px; border: 1px solid #e3e8f0; border-radius: 8px; background: #fff; font: inherit; text-align: left; cursor: pointer; }
.tl-row:hover { border-color: #b9cdf7; background: #f7faff; }
.tl-row .ic { flex: 0 0 auto; width: 38px; height: 38px; border-radius: 8px; display: grid; place-items: center; border: 1px solid rgba(0, 0, 0, .04); }
.tl-row .ic :deep(svg) { width: 22px; height: 22px; }
.tl-row b { font-size: 15px; font-weight: 800; color: #111827; white-space: nowrap; }
.tl-row .d { font-size: 13px; color: #6b7280; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.tl-row .go { margin-left: auto; color: #c0c6d2; }
.tl-row .soon { flex: 0 0 auto; font-style: normal; font-size: 11px; font-weight: 700; color: #9aa3b2; background: #f3f4f6; border-radius: 4px; padding: 1px 6px; }
.tl-row.soon { cursor: default; }
.tl-row.soon:hover { border-color: #e3e8f0; background: #fff; }
.tl-row.soon :is(b, .d) { color: #9aa3b2; }
@media (max-width: 640px) { .tl-grid { grid-template-columns: minmax(0, 1fr); } .tl-card { padding: 16px; } }
</style>
