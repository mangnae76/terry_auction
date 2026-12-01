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
/** 그 낙찰가일 때 수익률 — 입찰가 카드에 같이 보인다 */
const yieldsAt = (bid: number) => {
  const tot = bid * (1 + acqPct.value / 100) + costs.value;
  const r0 = tot - depositMan.value; const L = (bid * loanPct.value) / 100; const r1 = r0 - L;
  const net = (rentMan.value - (L * ratePct.value) / 100 / 12) * 12;
  return { base: r0 > 0 ? (yearRent.value / r0) * 100 : NaN, lev: r1 > 0 ? (net / r1) * 100 : NaN };
};
const OPTIONS = computed(() => [
  { k: 'mult', t: `연 월세 × ${MULT}`, d: '시트의 입찰가 산정법', v: bidByMult.value },
  { k: 'base', t: `기본 수익률 ${targetPct.value}%`, d: '대출 없이 목표를 맞추는 낙찰가', v: bidByTarget.value },
  { k: 'lev', t: `대출 수익률 ${targetPct.value}%`, d: `대출 ${loanPct.value}% · 금리 ${ratePct.value}%로 목표를 맞추는 낙찰가`, v: bidByTargetLev.value },
].map((o) => ({ ...o, ok: Number.isFinite(o.v) && o.v > 0, y: yieldsAt(o.v), cur: Math.abs(o.v - bidMan.value) < 1 })));
/** 돈 흐름 막대 — 총투자금 = 보증금 + 대출 + 내 돈 */
const flow = computed(() => {
  const t = total.value; if (!(t > 0)) return [];
  const mine = Math.max(0, realWithLoan.value); const dep = Math.min(depositMan.value, t); const ln = Math.min(loan.value, t - dep);
  return [
    { k: '보증금', v: dep, c: 'dep' }, { k: '대출', v: ln, c: 'loan' }, { k: '내 돈', v: mine, c: 'mine' },
  ].filter((x) => x.v > 0).map((x) => ({ ...x, w: (x.v / t) * 100 }));
});
/** 수익률 막대 — 0 ~ (목표의 1.6배 또는 큰 값) 눈금에 기본 · 대출 · 목표선 */
const yMax = computed(() => Math.max(targetPct.value * 1.6, Number.isFinite(baseYield.value) ? baseYield.value * 1.15 : 0, Number.isFinite(levYield.value) ? levYield.value * 1.15 : 0, 1));
const barW = (v: number) => (Number.isFinite(v) && v > 0 ? Math.min(100, (v / yMax.value) * 100) : 0);
</script>

<template>
  <section class="rc">
    <!-- 한눈에 — 요약 4칸 · 돈 흐름 · 수익률 막대(목표선) -->
    <div class="rc-card rc-top">
      <div class="rc-kpis">
        <div class="rc-kpi"><span>기본 수익률</span><b :class="{ ok: baseYield >= targetPct }">{{ pct(baseYield) }}</b><small>대출 없이 · 회수 {{ Number.isFinite(payback) ? `${payback.toFixed(1)}년` : '—' }}</small></div>
        <div class="rc-kpi"><span>대출 수익률</span><b :class="{ neg: levYield < 0, ok: levYield >= targetPct }">{{ pct(levYield) }}</b><small>대출 {{ loanPct }}% · 금리 {{ ratePct }}%</small></div>
        <div class="rc-kpi"><span>내 돈(실투자금)</span><b>{{ won(realWithLoan) }}</b><small>총투자금 {{ won(total) }}</small></div>
        <div class="rc-kpi"><span>월 순수익</span><b :class="{ neg: monthNet < 0 }">{{ won(monthNet) }}</b><small>월세 {{ won(rentMan) }} − 이자 {{ won(monthInterest) }}</small></div>
      </div>
      <div class="rc-viz">
        <div class="rc-flow">
          <div class="rc-vh">돈 흐름<small>총투자금 {{ won(total) }} = 낙찰가 + 취득세 {{ won(acq) }} + 비용 {{ won(costs) }}</small></div>
          <div class="bar"><span v-for="f in flow" :key="f.k" :class="f.c" :style="{ width: `${f.w}%` }" /></div>
          <div class="leg"><span v-for="f in flow" :key="f.k"><i :class="f.c" />{{ f.k }} <b>{{ won(f.v) }}</b></span></div>
        </div>
        <div class="rc-yb">
          <div class="rc-vh">수익률<small>목표 {{ targetPct }}%</small></div>
          <div v-for="y in [{ k: '기본', v: baseYield }, { k: '대출', v: levYield }]" :key="y.k" class="yrow">
            <em>{{ y.k }}</em>
            <div class="track"><span :class="{ ok: y.v >= targetPct, neg: y.v < 0 }" :style="{ width: `${barW(y.v)}%` }" /><i class="goal" :style="{ left: `${barW(targetPct)}%` }" /></div>
            <b :class="{ neg: y.v < 0 }">{{ pct(y.v) }}</b>
          </div>
        </div>
      </div>
    </div>

    <div class="rc-main">
      <div class="rc-card">
        <h3 class="rc-ttl"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11 12 4l9 7" /><path d="M5 10v10h14V10" /><path d="M9 17l2-3 2 2 3-4" /></svg>입력</h3>
        <div class="rc-sec">투자금</div>
        <div class="rc-grid">
          <label class="fld big"><span>낙찰가</span><div class="inw"><input v-model="bidT" inputmode="numeric" /><i>만원</i></div><small>{{ won(bidMan) }}</small></label>
          <label class="fld"><span>취득세율</span><div class="inw"><input v-model.number="acqPct" inputmode="decimal" /><i>%</i></div><small>{{ won(acq) }} · 상가 · 오피스텔 4.6%</small></label>
        </div>
        <div class="rc-grid c5">
          <label v-for="c in COSTS" :key="c.k" class="fld sm"><span>{{ c.k }}</span><div class="inw"><input v-model="c.m.value" inputmode="numeric" placeholder="입력" /><i>만</i></div></label>
        </div>
        <div class="rc-sec">월세</div>
        <div class="rc-grid">
          <label class="fld"><span>보증금</span><div class="inw"><input v-model="depositT" inputmode="numeric" /><i>만원</i></div><small>{{ won(depositMan) }}</small></label>
          <label class="fld"><span>월세</span><div class="inw"><input v-model="rentT" inputmode="numeric" /><i>만원</i></div><small>1년 {{ won(yearRent) }}</small></label>
        </div>
        <div class="rc-sec">대출 · 목표</div>
        <div class="rc-grid c3">
          <label class="fld"><span>대출비율</span><div class="inw"><input v-model.number="loanPct" inputmode="decimal" /><i>%</i></div><small>{{ won(loan) }}</small></label>
          <label class="fld"><span>금리</span><div class="inw"><input v-model.number="ratePct" inputmode="decimal" /><i>%</i></div><small>월 {{ won(monthInterest) }}</small></label>
          <label class="fld"><span>목표 수익률</span><div class="inw"><input v-model.number="targetPct" inputmode="decimal" /><i>%</i></div></label>
        </div>
      </div>

      <div class="rc-card">
        <h3 class="rc-ttl"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4l6 6-9 9H5v-6z" /><path d="M12 6l6 6" /></svg>입찰가 산정</h3>
        <div class="rc-opts">
          <div v-for="o in OPTIONS" :key="o.k" :class="['rc-opt', { cur: o.cur }]">
            <div class="h"><b>{{ o.t }}</b><small>{{ o.d }}</small></div>
            <div class="v">{{ o.ok ? won(o.v) : '—' }}</div>
            <div class="y"><span>기본 <b>{{ o.ok ? pct(o.y.base) : '—' }}</b></span><span>대출 <b :class="{ neg: o.y.lev < 0 }">{{ o.ok ? pct(o.y.lev) : '—' }}</b></span></div>
            <button type="button" :disabled="!o.ok || o.cur" @click="useBid(o.v)">{{ o.cur ? '지금 낙찰가' : '이 값으로' }}</button>
          </div>
        </div>
        <p class="rc-note">· 연 월세 × {{ MULT }}은 시트의 산정법입니다(예 월세 50만원 → 600만원 × 11 = 6,600만원). [이 값으로]를 누르면 낙찰가 칸에 들어가 위 숫자가 다시 계산됩니다. 대출은 낙찰가 × 대출비율로 봅니다.</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.rc { display: grid; gap: 12px; }
.rc-card { background: #fff; border-radius: 12px; padding: 18px 22px; display: flex; flex-direction: column; min-width: 0; }
.rc-ttl { margin: 0 0 12px; display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 800; color: #111827; }
.rc-ttl svg { color: #1f3a72; flex: none; }
/* 한눈에 */
.rc-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.rc-kpi { background: #f6f8fb; border-radius: 10px; padding: 14px 16px; display: grid; gap: 3px; text-align: center; }
.rc-kpi span { font-size: 13px; color: #4b5563; }
.rc-kpi b { font-size: 24px; font-weight: 800; color: #2b6df3; font-variant-numeric: tabular-nums; }
.rc-kpi b.ok { color: #0f8a6a; } .rc-kpi b.neg { color: #c92a2a; }
.rc-kpi small { font-size: 12px; color: #6b7280; font-variant-numeric: tabular-nums; }
.rc-viz { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 28px; margin-top: 16px; padding-top: 16px; border-top: 1px solid #eef1f6; }
.rc-vh { display: flex; align-items: baseline; gap: 8px; margin-bottom: 10px; font-size: 15px; font-weight: 800; color: #111827; }
.rc-vh small { font-size: 12px; font-weight: 400; color: #6b7280; font-variant-numeric: tabular-nums; }
.rc-flow .bar { display: flex; height: 18px; border-radius: 6px; overflow: hidden; background: #eef1f6; gap: 2px; }
.rc-flow .bar span { display: block; height: 100%; }
.dep { background: #9db4e6; } .loan { background: #1f3a72; } .mine { background: #f59f00; }
.rc-flow .leg { display: flex; flex-wrap: wrap; gap: 6px 18px; margin-top: 10px; font-size: 13px; color: #4b5563; }
.rc-flow .leg i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
.rc-flow .leg b { margin-left: 4px; color: #111827; font-variant-numeric: tabular-nums; }
.yrow { display: grid; grid-template-columns: 36px minmax(0, 1fr) 64px; align-items: center; gap: 10px; margin-bottom: 8px; }
.yrow em { font-style: normal; font-size: 13px; font-weight: 700; color: #4b5563; }
.yrow .track { position: relative; height: 14px; border-radius: 4px; background: #eef1f6; }
.yrow .track span { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 4px; background: #2b6df3; }
.yrow .track span.ok { background: #0f8a6a; } .yrow .track span.neg { background: #c92a2a; }
.yrow .goal { position: absolute; top: -4px; bottom: -4px; width: 2px; background: #e03131; transform: translateX(-1px); }
.yrow b { text-align: right; font-size: 14px; font-weight: 800; color: #111827; font-variant-numeric: tabular-nums; } .yrow b.neg { color: #c92a2a; }
/* 아래 두 카드 — 아래 끝 맞춤(규칙) */
.rc-main { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: stretch; }
.rc-sec { margin: 14px 0 8px; padding-top: 12px; border-top: 1px solid #eef1f6; font-size: 15px; font-weight: 800; color: #111827; }
.rc-ttl + .rc-sec { margin-top: 0; padding-top: 0; border-top: 0; }
.rc-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 12px; }
.rc-grid.c3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.rc-grid.c5 { grid-template-columns: repeat(5, minmax(0, 1fr)); margin-top: 10px; gap: 8px; }
.fld { display: grid; gap: 4px; min-width: 0; align-content: start; }
.fld > span { font-size: 13px; font-weight: 700; color: #4b5563; }
.fld small { font-size: 12px; color: #6b7280; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.inw { position: relative; }
.inw input { width: 100%; box-sizing: border-box; height: 36px; border: 1px solid #dde3ee; border-radius: 6px; padding: 0 40px 0 11px; font: inherit; font-size: 15px; text-align: right; font-variant-numeric: tabular-nums; background: #fff; color: #111827; }
.inw i { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); font-style: normal; font-size: 12px; color: #6b7280; pointer-events: none; }
.fld.big .inw input { font-weight: 800; color: #1f3a72; }
.fld.sm .inw input { height: 32px; font-size: 13px; padding-right: 26px; }
/* 입찰가 카드 */
.rc-opts { display: grid; gap: 10px; }
.rc-opt { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'h v' 'y b'; gap: 6px 14px; align-items: center; padding: 14px 16px; border: 1px solid #e3e8f0; border-radius: 10px; }
.rc-opt.cur { border-color: #2b6df3; background: #f5f8ff; box-shadow: inset 3px 0 0 #2b6df3; }
.rc-opt .h { grid-area: h; display: grid; gap: 2px; min-width: 0; }
.rc-opt .h b { font-size: 14px; font-weight: 800; color: #111827; } .rc-opt .h small { font-size: 12px; color: #6b7280; }
.rc-opt .v { grid-area: v; font-size: 20px; font-weight: 800; color: #2b6df3; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.rc-opt .y { grid-area: y; display: flex; gap: 14px; font-size: 13px; color: #6b7280; }
.rc-opt .y b { margin-left: 4px; color: #111827; font-variant-numeric: tabular-nums; } .rc-opt .y b.neg { color: #c92a2a; }
.rc-opt button { grid-area: b; justify-self: end; height: 30px; padding: 0 14px; border: 1px solid #2b6df3; border-radius: 6px; background: #fff; font: inherit; font-size: 13px; font-weight: 700; color: #2b6df3; cursor: pointer; }
.rc-opt button:disabled { border-color: #dde3ee; color: #9ca3af; cursor: default; background: transparent; }
.rc-note { margin: auto 0 0; padding-top: 12px; font-size: 12px; color: #6b7280; line-height: 1.6; }
@media (max-width: 900px) { .rc-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } .rc-viz, .rc-main { grid-template-columns: minmax(0, 1fr); } .rc-grid.c5 { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
</style>
