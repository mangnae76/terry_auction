<script setup lang="ts">
// 지도 왼쪽 위 작은 상자 — 박스 숫자(평단가 · 실거래가) · 연도(준공년 · 거래년). 매매수요 · 실거래분석 · 시장분석이 같이 쓴다(2026-12-02 시안).
// 이름은 tmo- 로만 — 사이트 공통 '.seg' 규칙(테두리 · 여백)이 붙어 단추가 3px 밀리고 파란 칸이 잘렸다(2026-12-02 사용자)
import { setTmVal, setTmYear, tmVal, tmYear, type TmVal, type TmYear } from '../services/tradeMarks';
const VALS: Array<[TmVal, string]> = [['unit', '평단가'], ['price', '실거래가']];
const YEARS: Array<[TmYear, string]> = [['built', '준공년'], ['deal', '거래년']];
</script>

<template>
  <div class="tm-opts" role="group" aria-label="박스 숫자 · 연도" @click.stop @mousedown.stop @dblclick.stop>
    <div class="tmo-row"><span class="tmo-lab">숫자</span><span class="tmo-track"><button v-for="[k, t] in VALS" :key="k" type="button" :class="['tmo-btn', { on: tmVal === k }]" :aria-pressed="tmVal === k" @click="setTmVal(k)">{{ t }}</button></span></div>
    <div class="tmo-row"><span class="tmo-lab">연도</span><span class="tmo-track"><button v-for="[k, t] in YEARS" :key="k" type="button" :class="['tmo-btn', { on: tmYear === k }]" :aria-pressed="tmYear === k" @click="setTmYear(k)">{{ t }}</button></span></div>
  </div>
</template>

<style scoped>
/* 한 줄 높이 26 — 이름 · 판 · 단추 모두 가운데 맞춤 */
.tm-opts { position: absolute; left: 10px; top: 10px; z-index: 500; display: flex; flex-direction: column; gap: 4px; padding: 6px 8px; border-radius: 8px; background: #fff; box-shadow: 0 1px 4px rgba(15, 23, 42, .25); }
.tmo-row { display: flex; align-items: center; gap: 8px; height: 26px; margin: 0; padding: 0; }
.tmo-lab { display: inline-flex; align-items: center; height: 26px; margin: 0; padding: 0; font-size: 12px !important; line-height: 1 !important; color: #374151; white-space: nowrap; }
/* 판 — 우리 필터 단추처럼 옅은 회색 판 안에 칸 둘, 고른 칸은 흰 바탕 + 파란 테두리(둥근 모서리) */
.tmo-track { display: inline-grid !important; grid-template-columns: 1fr 1fr; gap: 2px; width: 120px; height: 26px; margin: 0 !important; padding: 2px !important; box-sizing: border-box; border: 0 !important; border-radius: 6px; background: #f1f3f7; }
.tmo-btn { display: inline-flex !important; align-items: center !important; justify-content: center !important; width: 100% !important; height: 22px !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; box-sizing: border-box !important; border: 1px solid transparent !important; border-radius: 4px !important; background: transparent !important; font: inherit; font-size: 12px !important; font-weight: 400 !important; line-height: 1 !important; color: #6b7280 !important; cursor: pointer; white-space: nowrap; box-shadow: none !important; }
.tmo-btn.on { background: #fff !important; border-color: #2b6df3 !important; color: #2b6df3 !important; }
.tmo-btn:hover:not(.on) { color: #111827 !important; }
</style>
