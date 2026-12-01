<script setup lang="ts">
// 경매도구 › 대출계산기(2026-12-01 사용자, 참고 화면을 우리 꼴로) — 살 집 · 지역 · 주택 수로 LTV 를 채우고,
// 빌릴 수 있는 돈(LTV · 금액 상한 · 소득 DSR 중 가장 작은 것) · 매달 갚을 돈 · 총이자 · 은행 심사 DSR · 금리별 매달 갚을 돈.
// 정책 숫자(LTV · 상한 · DSR · 스트레스 금리)는 기본값일 뿐 — 화면에서 고쳐 쓴다(2026-12 현재 값은 확인 안 함 · 사용자 확인 필요). 저장하지 않는다
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';

const router = useRouter();
type Who = 'person' | 'biz'; type Kind = 'house' | 'other'; type Region = 'reg' | 'metro' | 'local'; type Own = 'first' | 'none' | 'one' | 'multi';
const who = ref<Who>('person');
const kind = ref<Kind>('house');
const region = ref<Region>('reg');
const own = ref<Own>('none');
const REGION_NAME: Record<Region, string> = { reg: '규제지역', metro: '수도권', local: '지방' };
const OWN_NAME: Record<Own, string> = { first: '생애최초', none: '무주택', one: '1주택(팔 예정)', multi: '다주택(2채 이상)' };
/** 주택 구입 LTV(%) — 금융위원회 10.15 주택시장 안정화 대책(2025-10-15) · 2026년도 가계부채 관리방안 기준(2026-12-01 조사).
 *  규제지역 무주택 · 처분조건부 1주택 40%, 생애최초 수도권 · 규제지역 70%(그 밖 80%), 비규제 70%, 다주택은 수도권 · 규제지역 추가 구입 금지(0) · 비규제 지방 60% */
const LTV_PRESET: Record<Region, Record<Own, number>> = {
  reg: { first: 70, none: 40, one: 40, multi: 0 },
  metro: { first: 70, none: 70, one: 70, multi: 0 },
  local: { first: 80, none: 70, one: 70, multi: 60 },
};
const OTHER_LTV = 70;   // 상가 · 오피스텔 등 비주택 — 정책 상한이 아니라 은행 심사(보통 70%대). 은행 확인
/** 수도권 · 규제지역 주택 구입 주담대 금액 상한(만원) — 시가 15억 이하 6억 · 25억 이하 4억 · 그 위 2억(10.15 대책). 지방은 없음 */
const capOf = (priceMan: number, r: Region, k: Kind) => (k !== 'house' || r === 'local' ? 0 : priceMan <= 150000 ? 60000 : priceMan <= 250000 ? 40000 : 20000);
/** 스트레스 금리 하한(%p) — 수도권 · 규제지역 3.0, 지방 0.75(10.15 대책) */
const stressOf = (r: Region) => (r === 'local' ? 0.75 : 3);

const priceMan = ref(50000);
const ltv = ref(40);
const capMan = ref(60000);
const loanMan = ref(20000);
const rate = ref(4.5);
const years = ref(30);
const way = ref<'equal' | 'principal' | 'bullet'>('equal');
const incomeMan = ref(6000);
const otherYearMan = ref(0);
const dsrPct = ref(40);
const stress = ref(3);
const fillLtv = () => { ltv.value = kind.value === 'other' ? OTHER_LTV : LTV_PRESET[region.value][own.value]; capMan.value = capOf(priceMan.value, region.value, kind.value); stress.value = stressOf(region.value); };
watch([kind, region, own], fillLtv);
watch(priceMan, (v) => { capMan.value = capOf(v, region.value, kind.value); });

const won = (man: number) => { const v = Math.round(man); const e = Math.floor(v / 10000); const m = v % 10000; return e ? `${e}억${m ? ` ${m.toLocaleString('ko-KR')}만` : ''}원` : `${m.toLocaleString('ko-KR')}만원`; };
const n = computed(() => Math.max(1, Math.round(years.value * 12)));
/** 매달 갚을 돈(만원) — 원리금균등은 매달 같고, 원금균등은 첫 달, 만기일시는 이자만 */
const monthlyOf = (pMan: number, ratePct: number) => {
  const r = ratePct / 100 / 12;
  if (way.value === 'bullet') return pMan * r;
  if (way.value === 'principal') return pMan / n.value + pMan * r;
  return r > 0 ? (pMan * r) / (1 - (1 + r) ** -n.value) : pMan / n.value;
};
const totalInterest = computed(() => {
  const r = rate.value / 100 / 12; const P = loanMan.value;
  if (way.value === 'bullet') return P * r * n.value;
  if (way.value === 'principal') return (P * r * (n.value + 1)) / 2;
  return monthlyOf(P, rate.value) * n.value - P;
});
const monthly = computed(() => monthlyOf(loanMan.value, rate.value));
// 빌릴 수 있는 돈
const byLtv = computed(() => (priceMan.value * ltv.value) / 100);
const stressRate = computed(() => rate.value + stress.value);
/** 1년 원리금(만원) — 심사는 원리금균등 · 스트레스 금리로 본다 */
const yearPay = (pMan: number, ratePct: number) => { const r = ratePct / 100 / 12; return 12 * (r > 0 ? (pMan * r) / (1 - (1 + r) ** -n.value) : pMan / n.value); };
const dsrOn = computed(() => who.value === 'person' && incomeMan.value > 0);
const byDsr = computed(() => {
  if (!dsrOn.value) return Infinity;
  const room = (incomeMan.value * dsrPct.value) / 100 - otherYearMan.value; if (room <= 0) return 0;
  const r = stressRate.value / 100 / 12; return (room / 12) * (r > 0 ? (1 - (1 + r) ** -n.value) / r : n.value);
});
const maxLoan = computed(() => Math.max(0, Math.min(byLtv.value, capMan.value > 0 ? capMan.value : Infinity, byDsr.value)));
const within = computed(() => loanMan.value <= maxLoan.value + 0.5);
const myDsr = computed(() => (incomeMan.value > 0 ? ((yearPay(loanMan.value, stressRate.value) + otherYearMan.value) / incomeMan.value) * 100 : 0));
const RATES = [3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7];
const WAY_NAME = { equal: '원리금균등', principal: '원금균등', bullet: '만기일시' } as const;
/** 입력칸 쉼표(천 단위, 규칙) — 글칸으로 보이고 숫자로 담는다 */
const numT = (r: { value: number }) => computed({ get: () => (r.value ? r.value.toLocaleString('ko-KR') : ''), set: (v: string) => { r.value = Number(String(v).replace(/[^\d]/g, '')) || 0; } });
const priceManT = numT(priceMan); const capManT = numT(capMan); const loanManT = numT(loanMan); const incomeManT = numT(incomeMan); const otherYearManT = numT(otherYearMan);
const useMax = () => { loanMan.value = Math.floor(maxLoan.value); };
</script>

<template>
  <section class="lc">
    <!-- 왼쪽 · 오른쪽 두 카드는 아래 끝을 맞춘다(규칙 — 두 줄 상자는 끝단 맞춤) -->
    <div class="lc-card">
      <h3 class="lc-ttl"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="2.5" /><path d="M8 7h8M8 11h2M12 11h2M16 11h0M8 15h2M12 15h2M8 18h2M12 18h2M16 15v3" /></svg>대출조건</h3>
      <div class="lc-row"><span class="lc-k">대출 받는 사람</span><div class="lc-seg"><button type="button" :class="{ on: who === 'person' }" @click="who = 'person'">개인</button><button type="button" :class="{ on: who === 'biz' }" @click="who = 'biz'">사업자 · 법인</button></div></div>

      <h4>살 집</h4>
      <div class="lc-row"><span class="lc-k">물건종류</span><div class="lc-seg"><button type="button" :class="{ on: kind === 'house' }" @click="kind = 'house'">주택</button><button type="button" :class="{ on: kind === 'other' }" @click="kind = 'other'">상가 · 오피스텔 등</button></div></div>
      <div class="lc-row"><span class="lc-k">집값</span><div class="lc-inw"><input v-model="priceManT" class="lc-in" inputmode="numeric" /><i>만원</i><small class="lc-eq">{{ won(priceMan) }}</small></div></div>
      <div class="lc-row"><span class="lc-k">지역</span><div class="lc-seg"><button v-for="r in (['reg', 'metro', 'local'] as Region[])" :key="r" type="button" :class="{ on: region === r }" @click="region = r">{{ REGION_NAME[r] }}</button></div></div>
      <div v-if="kind === 'house'" class="lc-row"><span class="lc-k">주택 수</span><div class="lc-seg"><button v-for="o in (['first', 'none', 'one', 'multi'] as Own[])" :key="o" type="button" :class="{ on: own === o }" @click="own = o">{{ OWN_NAME[o] }}</button></div></div>
      <div class="lc-row"><span class="lc-k">LTV</span><div class="lc-inw"><input v-model.number="ltv" class="lc-in" inputmode="decimal" /><i>%</i><small class="lc-eq">집값 대비</small></div></div>
      <p class="lc-sub">{{ kind === 'other' ? '비주택은 은행 심사로 정해집니다(보통 70%대) — 은행이 알려 준 비율로 바꿔 넣으세요.' : ltv === 0 ? '이 조건은 주택 구입 목적 대출이 막혀 있습니다(수도권 · 규제지역 다주택).' : '금융위 10.15 대책 · 2026 가계부채 관리방안 기준으로 채웠습니다. 은행이 알려 준 비율이 다르면 바꿔 넣으세요.' }}</p>
      <div class="lc-row"><span class="lc-k">금액상한</span><div class="lc-inw"><input v-model="capManT" class="lc-in" inputmode="numeric" /><i>만원</i><small class="lc-eq">{{ capMan > 0 ? won(capMan) : '상한 없음' }}</small></div></div>
      <p class="lc-sub">수도권 · 규제지역 주택 시가 15억 이하 6억 · 25억 이하 4억 · 그 위 2억, 지방 · 비주택은 없음</p>

      <h4>대출</h4>
      <div class="lc-row"><span class="lc-k">대출원금</span><div class="lc-inw"><input v-model="loanManT" class="lc-in" inputmode="numeric" /><i>만원</i><small class="lc-eq">{{ won(loanMan) }}</small><button type="button" class="lc-mini" @click="useMax">최대로</button></div></div>
      <div class="lc-row"><span class="lc-k">금리</span><div class="lc-inw"><input v-model.number="rate" class="lc-in" inputmode="decimal" /><i>%</i></div></div>
      <div class="lc-row"><span class="lc-k">기간</span><div class="lc-inw"><input v-model.number="years" class="lc-in" inputmode="numeric" /><i>년</i></div></div>
      <div class="lc-row"><span class="lc-k">갚는방식</span><div class="lc-seg"><button v-for="w in (['equal', 'principal', 'bullet'] as const)" :key="w" type="button" :class="{ on: way === w }" @click="way = w">{{ WAY_NAME[w] }}</button></div></div>

      <template v-if="who === 'person'">
        <h4>소득 · DSR 심사</h4>
        <div class="lc-row"><span class="lc-k">연소득</span><div class="lc-inw"><input v-model="incomeManT" class="lc-in" inputmode="numeric" /><i>만원</i><small class="lc-eq">{{ won(incomeMan) }}</small></div></div>
        <div class="lc-row"><span class="lc-k">다른 대출 상환</span><div class="lc-inw"><input v-model="otherYearManT" class="lc-in" inputmode="numeric" /><i>만원</i><small class="lc-eq">1년 원리금</small></div></div>
        <div class="lc-row"><span class="lc-k">DSR 한도</span><div class="lc-inw"><input v-model.number="dsrPct" class="lc-in" inputmode="decimal" /><i>%</i></div></div>
        <div class="lc-row"><span class="lc-k">스트레스 금리</span><div class="lc-inw"><input v-model.number="stress" class="lc-in" inputmode="decimal" /><i>%p</i><small class="lc-eq">한도 계산에만</small></div></div>
      </template>
      <p v-else class="lc-sub">사업자 · 법인 대출은 DSR 대신 은행마다 다른 기준(임대업 RTI 등)으로 봅니다 — 한도는 LTV · 상한만 봅니다.</p>
    </div>

    <div class="lc-card">
      <h3 class="lc-ttl"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>계산결과</h3>
      <div class="lc-kpis">
        <div class="lc-kpi"><span>매달 갚을 돈</span><b>{{ won(monthly) }}</b><small>{{ way === 'principal' ? '첫 달 · 점점 줄어듦' : way === 'bullet' ? '이자만 · 원금은 만기에' : `${years}년 · 매달 같은 금액` }}</small></div>
        <div class="lc-kpi"><span>빌릴 수 있는 최대</span><b>{{ won(maxLoan) }}</b><small :class="within ? 'ok' : 'over'">{{ within ? '대출 원금이 한도 안' : '대출 원금이 한도 넘음' }}</small></div>
        <div class="lc-kpi"><span>총 이자</span><b>{{ won(totalInterest) }}</b><small>원금 합쳐 {{ won(loanMan + totalInterest) }}</small></div>
        <div class="lc-kpi"><span>내 DSR</span><b>{{ dsrOn ? `${myDsr.toFixed(1)}%` : '—' }}</b><small :class="dsrOn ? (myDsr <= dsrPct ? 'ok' : 'over') : ''">{{ dsrOn ? (myDsr <= dsrPct ? `한도 ${dsrPct}% 안 · 통과` : `한도 ${dsrPct}% 넘음`) : '사업자 · 법인은 안 봄' }}</small></div>
      </div>

      <h4>빌릴 수 있는 돈</h4>
      <dl class="lc-kv">
        <dt>집값 × LTV {{ ltv }}%</dt><dd>{{ won(byLtv) }}</dd>
        <dt>금액상한</dt><dd>{{ capMan > 0 ? won(capMan) : '없음' }}</dd>
        <template v-if="dsrOn"><dt>소득 기준 · DSR {{ dsrPct }}%</dt><dd>{{ won(byDsr) }}</dd><dt>심사 1년 상환액(금리 {{ stressRate.toFixed(1) }}%)</dt><dd>{{ won(yearPay(loanMan, stressRate) + otherYearMan) }}</dd></template>
        <dt class="b">최대(가장 작은 한도)</dt><dd class="b">{{ won(maxLoan) }}</dd>
      </dl>
      <button type="button" class="lc-link" @click="router.push({ path: '/tools', query: { tab: 'loanpro' } })"><b>한도 상담받기</b><span>대출상담사 찾기</span><i>›</i></button>

      <h4>금리가 달라지면</h4>
      <table class="lc-tbl"><thead><tr><th>금리</th><th>매달 갚을 돈</th><th>총 이자</th></tr></thead>
        <tbody><tr v-for="r in RATES" :key="r" :class="{ cur: Math.abs(r - rate) < 0.01 }"><td>{{ r.toFixed(1) }}%</td><td>{{ won(monthlyOf(loanMan, r)) }}</td><td>{{ won(way === 'bullet' ? loanMan * r / 1200 * n : way === 'principal' ? loanMan * r / 1200 * (n + 1) / 2 : monthlyOf(loanMan, r) * n - loanMan) }}</td></tr></tbody></table>
      <p class="lc-sub lc-end">· 정책 숫자(LTV · 금액 상한 · DSR · 스트레스 금리)는 바뀔 수 있습니다. 실제 한도 · 금리는 은행 · 상담사에게 꼭 확인하세요.</p>
    </div>
  </section>
</template>

<style scoped>
/* 우리 화면 꼴 — 시장분석 조회 줄과 같은 회색 바탕 단추 묶음(adm-seg) · 32 높이 칸, 줄마다 이름 칸 폭 하나(--lab) */
.lc { --lab: 104px; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: stretch; }
.lc-card { background: #fff; border-radius: 12px; padding: 18px 22px; display: flex; flex-direction: column; min-width: 0; }
.lc-ttl { margin: 0 0 14px; display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 800; color: #111827; }
.lc-ttl svg { color: #1f3a72; flex: none; }
h4 { margin: 18px 0 10px; padding-top: 14px; border-top: 1px solid #eef1f6; font-size: 15px; font-weight: 800; color: #111827; }
.lc-row { display: grid; grid-template-columns: var(--lab) minmax(0, 1fr); align-items: center; gap: 10px; margin-bottom: 8px; }
.lc-k { font-size: 13px; font-weight: 700; color: #4b5563; white-space: nowrap; }
.lc-seg { display: flex; gap: 4px; background: #f3f5f9; border-radius: 6px; padding: 3px; }
.lc-seg button { flex: 1 1 0; min-width: 0; height: 26px; padding: 0 8px; border: 0; border-radius: 5px; background: transparent; font: inherit; font-size: 13px; font-weight: 700; color: #6b7280; cursor: pointer; white-space: nowrap; }
.lc-seg button { border: 1px solid transparent !important; }
/* 고른 것 — 흰 바탕만으론 헷갈려(2026-12-01 사용자) 파란 테두리 + 파란 글 */
.lc-seg button.on { background: #fff; color: #2b6df3; border-color: #2b6df3 !important; box-shadow: 0 1px 3px rgba(43, 109, 243, .18); }
.lc-inw { position: relative; display: flex; align-items: center; gap: 10px; }
.lc-in { width: 180px; flex: none; box-sizing: border-box; height: 32px; border: 1px solid #dde3ee; border-radius: 6px; padding: 0 40px 0 11px; font: inherit; font-size: 14px; text-align: right; font-variant-numeric: tabular-nums; background: #fff; color: #111827; }
.lc-inw > i { position: absolute; left: 180px; transform: translateX(calc(-100% - 10px)); font-style: normal; font-size: 12px; color: #6b7280; pointer-events: none; }
.lc-eq { font-size: 13px; color: #6b7280; font-variant-numeric: tabular-nums; white-space: nowrap; }
.lc-mini { margin-left: auto; height: 26px; padding: 0 10px; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; font: inherit; font-size: 12px; font-weight: 700; color: #1f3a72; cursor: pointer; }
.lc-sub { margin: -2px 0 8px calc(var(--lab) + 10px); font-size: 12px; color: #6b7280; line-height: 1.55; }
.lc-end { margin: auto 0 0; padding-top: 12px; }
.lc-kpis { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.lc-kpi { background: #f6f8fb; border-radius: 8px; padding: 12px 14px; display: grid; gap: 2px; text-align: center; }
.lc-kpi span { font-size: 13px; color: #4b5563; }
.lc-kpi b { font-size: 20px; font-weight: 800; color: #2b6df3; font-variant-numeric: tabular-nums; }
.lc-kpi small { font-size: 12px; color: #6b7280; } .lc-kpi small.ok { color: #15803d; } .lc-kpi small.over { color: #c92a2a; }
.lc-kv { display: grid; grid-template-columns: 1fr auto; margin: 0; row-gap: 8px; }
.lc-kv dt { font-size: 13px; color: #4b5563; } .lc-kv dd { margin: 0; text-align: right; font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; }
.lc-kv .b { font-weight: 800; color: #111827; } .lc-kv dd.b { color: #2b6df3; }
.lc-link { margin-top: 12px; width: 100%; display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 12px; border: 1px solid #e3e8f0; border-radius: 8px; background: #f7f9fc; font: inherit; cursor: pointer; text-align: left; }
.lc-link b { font-size: 13px; color: #1f3a72; font-weight: 800; } .lc-link span { font-size: 12px; color: #6b7280; } .lc-link i { margin-left: auto; font-style: normal; color: #9aa3b2; }
.lc-tbl { width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid #e3e8f0; border-radius: 8px; overflow: hidden; font-variant-numeric: tabular-nums; }
.lc-tbl th { padding: 7px 12px; background: #f7f9fc; border-bottom: 1px solid #e3e8f0; font-size: 12px; font-weight: 700; color: #4b5563; text-align: right; }
.lc-tbl :is(th, td):first-child { text-align: center; }
.lc-tbl td { padding: 7px 12px; border-top: 1px solid #f0f2f7; text-align: right; font-size: 13.5px; }
.lc-tbl tr:first-child td { border-top: 0; }
.lc-tbl tr.cur td { background: #eef3ff; font-weight: 800; color: #1f3a72; }
@media (max-width: 900px) { .lc { grid-template-columns: minmax(0, 1fr); } }
</style>
