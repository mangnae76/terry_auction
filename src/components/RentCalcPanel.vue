<script setup lang="ts">
// 기타도구 › 월세계산기(2026-12-01 사용자 구글 시트 '월세수익률계산'을 우리 꼴로) — 월세 수익형 물건의 입찰가 산정.
// 1. 투자금(낙찰가 + 취득세 + 비용) → 2. 기본 수익률(연 월세 ÷ (총투자금 − 보증금)) → 3. 대출 수익률((월세 − 월이자) × 12 ÷ 실투자금)
// 입찰가 — 시트의 '연 월세 × 11'과, 목표 수익률을 맞추는 낙찰가(거꾸로 계산). 저장하지 않는다.
// 시트와 다른 점: 시트 '연 수익률' 칸(D21)은 실투자금 ÷ 연 월세(=회수 연수)로 거꾸로 돼 있어 수익률 · 회수기간을 따로 보인다.
import { computed, ref } from 'vue';

const bidMan = ref(33500);
const acqPct = ref(4.6);
const brokerMan = ref(0);
const evictMan = ref(0);
const etcMan = ref(0);
const repairMan = ref(0);
const otherMan = ref(0);
const depositMan = ref(1000);
const rentMan = ref(110);
const loanPct = ref(80);
const ratePct = ref(5);
const targetPct = ref(10);
const MULT = 11;

const won = (man: number) => { const v = Math.round(man); const neg = v < 0; const a = Math.abs(v); const e = Math.floor(a / 10000); const m = a % 10000; const t = e ? `${e}억${m ? ` ${m.toLocaleString('ko-KR')}만` : ''}원` : `${m.toLocaleString('ko-KR')}만원`; return neg ? `−${t}` : t; };
const pct = (v: number) => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}%` : '—');

const acq = computed(() => (bidMan.value * acqPct.value) / 100);
const costs = computed(() => brokerMan.value + evictMan.value + etcMan.value + repairMan.value + otherMan.value);
const total = computed(() => bidMan.value + acq.value + costs.value);
const yearRent = computed(() => rentMan.value * 12);
// 2. 기본 수익률 — 대출 없이
const realNoLoan = computed(() => total.value - depositMan.value);
const baseYield = computed(() => (realNoLoan.value > 0 ? (yearRent.value / realNoLoan.value) * 100 : NaN));
const payback = computed(() => (yearRent.value > 0 ? realNoLoan.value / yearRent.value : NaN));
// 3. 대출 — 시트처럼 낙찰가 × 대출비율
const loan = computed(() => (bidMan.value * loanPct.value) / 100);
const monthInterest = computed(() => (loan.value * ratePct.value) / 100 / 12);
const realWithLoan = computed(() => total.value - depositMan.value - loan.value);
const monthNet = computed(() => rentMan.value - monthInterest.value);
const levYield = computed(() => (realWithLoan.value > 0 ? ((monthNet.value * 12) / realWithLoan.value) * 100 : NaN));
// 입찰가
const bidByMult = computed(() => yearRent.value * MULT);
/** 목표 기본 수익률을 맞추는 낙찰가 — 연 월세 ÷ 목표 = 낙찰가 × (1 + 취득세율) + 비용 − 보증금 */
const bidByTarget = computed(() => (targetPct.value > 0 ? (yearRent.value / (targetPct.value / 100) + depositMan.value - costs.value) / (1 + acqPct.value / 100) : NaN));
/** 목표 대출 수익률을 맞추는 낙찰가 — (월세 − 낙찰가 × 대출비율 × 금리 ÷ 12) × 12 ÷ (낙찰가 × (1 + 취득세율 − 대출비율) + 비용 − 보증금) = 목표 */
const bidByTargetLev = computed(() => {
  const t = targetPct.value / 100; const L = loanPct.value / 100; const r = ratePct.value / 100; const a = acqPct.value / 100;
  const den = t * (1 + a - L) + L * r; if (t <= 0 || den <= 0) return NaN;
  return (yearRent.value - t * (costs.value - depositMan.value)) / den;
});
const useBid = (v: number) => { if (Number.isFinite(v) && v > 0) bidMan.value = Math.round(v); };

const numT = (r: { value: number }) => computed({ get: () => (r.value ? r.value.toLocaleString('ko-KR') : ''), set: (v: string) => { r.value = Number(String(v).replace(/[^\d]/g, '')) || 0; } });
const bidT = numT(bidMan); const brokerT = numT(brokerMan); const evictT = numT(evictMan); const etcT = numT(etcMan); const repairT = numT(repairMan); const otherT = numT(otherMan); const depositT = numT(depositMan); const rentT = numT(rentMan);
const COSTS = [
  { k: '중개비', m: brokerT }, { k: '명도비', m: evictT }, { k: '부대비', m: etcT }, { k: '수리비', m: repairT }, { k: '기타', m: otherT },
];
</script>

<template>
  <section class="lc">
    <!-- 왼쪽 · 오른쪽 두 카드는 아래 끝을 맞춘다(규칙) -->
    <div class="lc-card">
      <h3 class="lc-ttl"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11 12 4l9 7" /><path d="M5 10v10h14V10" /><path d="M12 13v5M10 14.5c0-.8.9-1.5 2-1.5s2 .7 2 1.5-.9 1.2-2 1.5-2 .7-2 1.5.9 1.5 2 1.5 2-.7 2-1.5" /></svg>입력</h3>

      <h4 class="first">투자금</h4>
      <div class="lc-row"><span class="lc-k">낙찰가</span><div class="lc-inw"><input v-model="bidT" class="lc-in" inputmode="numeric" /><i>만원</i><small class="lc-eq">{{ won(bidMan) }}</small></div></div>
      <div class="lc-row"><span class="lc-k">취득세율</span><div class="lc-inw"><input v-model.number="acqPct" class="lc-in" inputmode="decimal" /><i>%</i><small class="lc-eq">{{ won(acq) }}</small></div></div>
      <p class="lc-sub">상가 · 오피스텔 4.6%(취득세 4 + 농특세 0.2 + 교육세 0.4). 주택은 집 수 · 값에 따라 달라 직접 넣으세요.</p>
      <div v-for="c in COSTS" :key="c.k" class="lc-row"><span class="lc-k">{{ c.k }}</span><div class="lc-inw"><input v-model="c.m.value" class="lc-in" inputmode="numeric" /><i>만원</i></div></div>

      <h4>월세</h4>
      <div class="lc-row"><span class="lc-k">보증금</span><div class="lc-inw"><input v-model="depositT" class="lc-in" inputmode="numeric" /><i>만원</i><small class="lc-eq">{{ won(depositMan) }}</small></div></div>
      <div class="lc-row"><span class="lc-k">월세</span><div class="lc-inw"><input v-model="rentT" class="lc-in" inputmode="numeric" /><i>만원</i><small class="lc-eq">1년 {{ won(yearRent) }}</small></div></div>

      <h4>대출</h4>
      <div class="lc-row"><span class="lc-k">대출비율</span><div class="lc-inw"><input v-model.number="loanPct" class="lc-in" inputmode="decimal" /><i>%</i><small class="lc-eq">낙찰가 대비 {{ won(loan) }}</small></div></div>
      <div class="lc-row"><span class="lc-k">금리</span><div class="lc-inw"><input v-model.number="ratePct" class="lc-in" inputmode="decimal" /><i>%</i><small class="lc-eq">월이자 {{ won(monthInterest) }}</small></div></div>

      <h4>목표</h4>
      <div class="lc-row"><span class="lc-k">목표 수익률</span><div class="lc-inw"><input v-model.number="targetPct" class="lc-in" inputmode="decimal" /><i>%</i></div></div>
    </div>

    <div class="lc-card">
      <h3 class="lc-ttl"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>계산결과</h3>
      <div class="lc-kpis">
        <div class="lc-kpi"><span>기본 수익률</span><b>{{ pct(baseYield) }}</b><small>대출 없이 · 회수 {{ Number.isFinite(payback) ? `${payback.toFixed(1)}년` : '—' }}</small></div>
        <div class="lc-kpi"><span>대출 수익률</span><b :class="{ neg: levYield < 0 }">{{ pct(levYield) }}</b><small>대출 {{ loanPct }}% · 금리 {{ ratePct }}%</small></div>
        <div class="lc-kpi"><span>실투자금</span><b>{{ won(realWithLoan) }}</b><small>대출 · 보증금 빼고</small></div>
        <div class="lc-kpi"><span>월 순수익</span><b :class="{ neg: monthNet < 0 }">{{ won(monthNet) }}</b><small>월세 − 월이자</small></div>
      </div>

      <h4>투자금</h4>
      <dl class="lc-kv">
        <dt>낙찰가</dt><dd>{{ won(bidMan) }}</dd>
        <dt>취득세 {{ acqPct }}%</dt><dd>{{ won(acq) }}</dd>
        <dt>비용(중개 · 명도 · 부대 · 수리 · 기타)</dt><dd>{{ won(costs) }}</dd>
        <dt class="b">총투자금</dt><dd class="b">{{ won(total) }}</dd>
      </dl>

      <h4>수익률</h4>
      <dl class="lc-kv">
        <dt>대출 없이 실투자금(총투자금 − 보증금)</dt><dd>{{ won(realNoLoan) }}</dd>
        <dt>연 월세 ÷ 실투자금</dt><dd>{{ pct(baseYield) }}</dd>
        <dt>대출 후 실투자금(− 대출 {{ won(loan) }})</dt><dd>{{ won(realWithLoan) }}</dd>
        <dt>연 순수익(월 순수익 × 12) ÷ 실투자금</dt><dd>{{ pct(levYield) }}</dd>
      </dl>

      <h4>입찰가</h4>
      <dl class="lc-kv">
        <dt>연 월세 × {{ MULT }}</dt><dd class="b">{{ won(bidByMult) }} <button type="button" class="lc-mini" @click="useBid(bidByMult)">넣기</button></dd>
        <dt>기본 수익률 {{ targetPct }}% 맞추는 낙찰가</dt><dd class="b">{{ Number.isFinite(bidByTarget) && bidByTarget > 0 ? won(bidByTarget) : '—' }} <button type="button" class="lc-mini" @click="useBid(bidByTarget)">넣기</button></dd>
        <dt>대출 수익률 {{ targetPct }}% 맞추는 낙찰가</dt><dd class="b">{{ Number.isFinite(bidByTargetLev) && bidByTargetLev > 0 ? won(bidByTargetLev) : '—' }} <button type="button" class="lc-mini" @click="useBid(bidByTargetLev)">넣기</button></dd>
      </dl>
      <p class="lc-sub lc-end">· 연 월세 × {{ MULT }}은 시트의 입찰가 산정법(예 월세 50만원 → 600만원 × 11 = 6,600만원)입니다. [넣기]를 누르면 그 값이 낙찰가 칸에 들어가 위 숫자가 다시 계산됩니다.</p>
    </div>
  </section>
</template>

<style scoped>
/* 대출계산기(LoanCalcPanel)와 같은 꼴 — 줄마다 이름 칸 폭 하나(--lab), 32 칸, 요약 타일, 두 카드 아래 끝 맞춤 */
.lc { --lab: 104px; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: stretch; }
.lc-card { background: #fff; border-radius: 12px; padding: 18px 22px; display: flex; flex-direction: column; min-width: 0; }
.lc-ttl { margin: 0 0 14px; display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 800; color: #111827; }
.lc-ttl svg { color: #1f3a72; flex: none; }
h4 { margin: 18px 0 10px; padding-top: 14px; border-top: 1px solid #eef1f6; font-size: 15px; font-weight: 800; color: #111827; }
h4.first { margin-top: 0; padding-top: 0; border-top: 0; }
.lc-row { display: grid; grid-template-columns: var(--lab) minmax(0, 1fr); align-items: center; gap: 10px; margin-bottom: 8px; }
.lc-k { font-size: 13px; font-weight: 700; color: #4b5563; white-space: nowrap; }
.lc-inw { position: relative; display: flex; align-items: center; gap: 10px; }
.lc-in { width: 180px; flex: none; box-sizing: border-box; height: 32px; border: 1px solid #dde3ee; border-radius: 6px; padding: 0 40px 0 11px; font: inherit; font-size: 14px; text-align: right; font-variant-numeric: tabular-nums; background: #fff; color: #111827; }
.lc-inw > i { position: absolute; left: 180px; transform: translateX(calc(-100% - 10px)); font-style: normal; font-size: 12px; color: #6b7280; pointer-events: none; }
.lc-eq { font-size: 13px; color: #6b7280; font-variant-numeric: tabular-nums; white-space: nowrap; }
.lc-mini { margin-left: 6px; height: 24px; padding: 0 8px; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; font: inherit; font-size: 12px; font-weight: 700; color: #1f3a72; cursor: pointer; vertical-align: 1px; }
.lc-sub { margin: -2px 0 8px calc(var(--lab) + 10px); font-size: 12px; color: #6b7280; line-height: 1.55; }
.lc-end { margin: auto 0 0; padding-top: 12px; }
.lc-kpis { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.lc-kpi { background: #f6f8fb; border-radius: 8px; padding: 12px 14px; display: grid; gap: 2px; text-align: center; }
.lc-kpi span { font-size: 13px; color: #4b5563; }
.lc-kpi b { font-size: 20px; font-weight: 800; color: #2b6df3; font-variant-numeric: tabular-nums; }
.lc-kpi b.neg { color: #c92a2a; }
.lc-kpi small { font-size: 12px; color: #6b7280; }
.lc-kv { display: grid; grid-template-columns: 1fr auto; margin: 0; row-gap: 8px; align-items: center; }
.lc-kv dt { font-size: 13px; color: #4b5563; } .lc-kv dd { margin: 0; text-align: right; font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
.lc-kv .b { font-weight: 800; color: #111827; } .lc-kv dd.b { color: #2b6df3; }
@media (max-width: 900px) { .lc { grid-template-columns: minmax(0, 1fr); } }
</style>
