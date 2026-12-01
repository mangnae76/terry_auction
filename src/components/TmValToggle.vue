<script setup lang="ts">
// 지도 박스 큰 숫자 — 평단가 · 실거래가(평균). 매매수요 · 시세분석 지도 범례 맨 앞에 같은 단추 하나(2026-12-01 사용자)
import { setTmVal, tmVal, type TmVal } from '../services/tradeMarks';
const OPTS: Array<[TmVal, string]> = [['unit', '평단가'], ['price', '실거래가']];
</script>

<template>
  <span class="tm-val" role="radiogroup" aria-label="박스 숫자" @click.stop @mousedown.stop>
    <button v-for="[k, t] in OPTS" :key="k" type="button" role="radio" :aria-checked="tmVal === k" :class="{ on: tmVal === k }" @click="setTmVal(k)">{{ t }}</button>
  </span>
</template>
