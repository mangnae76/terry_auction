<script setup lang="ts">
// 지도 왼쪽 위 작은 상자 — 박스 숫자(평단가 · 실거래가) · 연도(준공 · 거래). 매매수요 · 실거래분석 · 시장분석(실거래분석 · 낙찰분석 실거래포함)이 같이 쓴다(2026-12-02 시안).
// 글자 12px(웹 하한) — 10px 은 글이 칸 아래로 처져 깨져 보였다(2026-12-02 사용자). 글은 줄 높이가 아니라 flex 가운데 맞춤(공통 단추 규칙에 흔들리지 않게)
import { setTmVal, setTmYear, tmVal, tmYear, type TmVal, type TmYear } from '../services/tradeMarks';
const VALS: Array<[TmVal, string]> = [['unit', '평단가'], ['price', '실거래가']];
const YEARS: Array<[TmYear, string]> = [['built', '준공연'], ['deal', '거래연']];
</script>

<template>
  <div class="tm-opts" role="group" aria-label="박스 숫자 · 연도" @click.stop @mousedown.stop @dblclick.stop>
    <div class="r"><span class="l">숫자</span><span class="seg"><button v-for="[k, t] in VALS" :key="k" type="button" :class="{ on: tmVal === k }" :aria-pressed="tmVal === k" @click="setTmVal(k)">{{ t }}</button></span></div>
    <div class="r"><span class="l">연도</span><span class="seg"><button v-for="[k, t] in YEARS" :key="k" type="button" :class="{ on: tmYear === k }" :aria-pressed="tmYear === k" @click="setTmYear(k)">{{ t }}</button></span></div>
  </div>
</template>

<style scoped>
.tm-opts { position: absolute; left: 10px; top: 10px; z-index: 500; display: grid; gap: 4px; padding: 6px 8px; border-radius: 7px; background: #fff; box-shadow: 0 1px 4px rgba(15, 23, 42, .25); color: #111827; }
.r { display: flex; align-items: center; gap: 6px; height: 24px; }
.l { display: flex; align-items: center; height: 24px; width: 26px; font-size: 12px !important; line-height: 1 !important; color: #111827; white-space: nowrap; }
.seg { display: grid; grid-template-columns: 1fr 1fr; width: 112px; height: 24px; border-radius: 5px; overflow: hidden; box-shadow: inset 0 0 0 1px #d6dce6; }
.seg button { display: flex !important; align-items: center !important; justify-content: center !important; width: 100% !important; height: 24px !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; border-radius: 0 !important; background: transparent !important; font: inherit; font-size: 12px !important; font-weight: 400 !important; line-height: 1 !important; color: #4b5563 !important; cursor: pointer; white-space: nowrap; }
.seg button.on { background: #2b6df3 !important; color: #fff !important; }
.seg button:hover:not(.on) { background: #eef3ff !important; }
</style>
