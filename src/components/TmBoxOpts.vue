<script setup lang="ts">
// 지도 왼쪽 위 작은 상자 — 박스 숫자(평단가 · 실거래가) · 연도(준공 · 거래). 매매수요 · 실거래분석이 같이 쓴다(2026-12-02 시안).
// 글자 10px — 웹 글자 하한(12)의 예외, 사용자 지정(2026-12-02)
import { setTmVal, setTmYear, tmVal, tmYear, type TmVal, type TmYear } from '../services/tradeMarks';
const VALS: Array<[TmVal, string]> = [['unit', '평단가'], ['price', '실거래가']];
const YEARS: Array<[TmYear, string]> = [['built', '준공'], ['deal', '거래']];
</script>

<template>
  <div class="tm-opts" role="group" aria-label="박스 숫자 · 연도" @click.stop @mousedown.stop @dblclick.stop>
    <div class="r"><span class="l">숫자</span><span class="seg"><button v-for="[k, t] in VALS" :key="k" type="button" :class="{ on: tmVal === k }" :aria-pressed="tmVal === k" @click="setTmVal(k)">{{ t }}</button></span></div>
    <div class="r"><span class="l">연도</span><span class="seg"><button v-for="[k, t] in YEARS" :key="k" type="button" :class="{ on: tmYear === k }" :aria-pressed="tmYear === k" @click="setTmYear(k)">{{ t }}</button></span></div>
  </div>
</template>

<style scoped>
.tm-opts { position: absolute; left: 10px; top: 10px; z-index: 500; display: grid; gap: 3px; padding: 5px 6px; border-radius: 6px; background: #fff; box-shadow: 0 1px 4px rgba(15, 23, 42, .25); color: #111827; }
.r { display: grid; grid-template-columns: 20px 88px; align-items: center; gap: 4px; height: 18px; font-size: 10px !important; line-height: 18px; }
.l { display: block; height: 18px; overflow: hidden; font-size: 10px !important; color: #111827; }
.seg { display: grid; grid-template-columns: 1fr 1fr; width: 88px; height: 18px; border-radius: 4px; overflow: hidden; box-shadow: inset 0 0 0 1px #d6dce6; }
.seg button { display: block; width: 100%; height: 18px !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; border-radius: 0 !important; background: transparent !important; font: inherit; font-size: 10px !important; font-weight: 400 !important; line-height: 18px !important; color: #4b5563 !important; cursor: pointer; }
.seg button.on { background: #2b6df3 !important; color: #fff !important; }
.seg button:hover:not(.on) { background: #eef3ff !important; }
</style>
