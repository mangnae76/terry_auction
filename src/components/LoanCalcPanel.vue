<script setup lang="ts">
// 통합도구 › 대출계산기(2026-12-01 사용자, 참고 화면을 우리 꼴로) — 살 집 · 지역 · 주택 수로 LTV 를 채우고,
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
    <div class="lc-left lc-card">
      <div class="lc-seg big"><button type="button" :class="{ on: who === 'person' }" @click="who = 'person'">개인</button><button type="button" :class="{ on: who === 'biz' }" @click="who = 'biz'">사업자 · 법인</button></div>

      <h4>살 집</h4>
      <div class="lc-row"><span class="lc-k">물건 종류</span><div class="lc-seg"><button type="button" :class="{ on: kind === 'house' }" @click="kind = 'house'">주택</button><button type="button" :class="{ on: kind === 'other' }" @click="kind = 'other'">상가 · 오피스텔 등</button></div></div>
      <div class="lc-row"><span class="lc-k">집값</span><div class="lc-inw"><input v-model="priceManT" class="lc-in" inputmode="numeric" /><i>만원</i></div><small class="lc-eq">= {{ won(priceMan) }}</small></div>
      <div class="lc-row"><span class="lc-k">지역</span><div class="lc-seg"><button v-for="r in (['reg', 'metro', 'local'] as Region[])" :key="r" type="button" :class="{ on: region === r }" @click="region = r">{{ REGION_NAME[r] }}</button></div></div>
      <div v-if="kind === 'house'" class="lc-row"><span class="lc-k">주택 수</span><div class="lc-seg wrap"><button v-for="o in (['first', 'none', 'one', 'multi'] as Own[])" :key="o" type="button" :class="{ on: own === o }" @click="own = o">{{ OWN_NAME[o] }}</button></div></div>
      <div class="lc-row"><span class="lc-k">LTV(집값 대비)</span><div class="lc-inw"><input v-model.number="ltv" class="lc-in" inputmode="decimal" /><i>%</i></div><small class="lc-note">{{ kind === 'other' ? '비주택은 은행 심사로 정해집니다(보통 70%대) — 은행이 알려 준 비율로 바꿔 넣으세요.' : ltv === 0 ? '이 조건은 주택 구입 목적 대출이 막혀 있습니다(수도권 · 규제지역 다주택).' : '금융위 10.15 대책 · 2026 가계부채 관리방안 기준으로 채웠습니다. 은행이 알려 준 비율이 다르면 바꿔 넣으세요.' }}</small></div>
      <div class="lc-row"><span class="lc-k">금액 상한</span><div class="lc-inw"><input v-model="capManT" class="lc-in" inputmode="numeric" /><i>만원</i></div><small class="lc-note">{{ capMan > 0 ? `= ${won(capMan)} · 수도권 · 규제지역 시가 15억 이하 6억 · 25억 이하 4억 · 그 위 2억` : '상한 없음(지방 · 비주택)' }}</small></div>

      <h4>대출 조건</h4>
      <div class="lc-row"><span class="lc-k">대출 원금</span><div class="lc-inw"><input v-model="loanManT" class="lc-in" inputmode="numeric" /><i>만원</i></div><small class="lc-eq">= {{ won(loanMan) }} <button type="button" class="lc-lnk" @click="useMax">최대로 채우기</button></small></div>
      <div class="lc-row two"><div><span class="lc-k">금리</span><div class="lc-inw"><input v-model.number="rate" class="lc-in" inputmode="decimal" /><i>%</i></div></div><div><span class="lc-k">기간</span><div class="lc-inw"><input v-model.number="years" class="lc-in" inputmode="numeric" /><i>년</i></div></div></div>
      <div class="lc-row"><span class="lc-k">갚는 방식</span><div class="lc-seg"><button v-for="w in (['equal', 'principal', 'bullet'] as const)" :key="w" type="button" :class="{ on: way === w }" @click="way = w">{{ WAY_NAME[w] }}</button></div></div>

      <template v-if="who === 'person'">
        <h4>소득(DSR 심사)</h4>
        <div class="lc-row two"><div><span class="lc-k">연소득</span><div class="lc-inw"><input v-model="incomeManT" class="lc-in" inputmode="numeric" /><i>만원</i></div></div><div><span class="lc-k">다른 대출 1년 상환액</span><div class="lc-inw"><input v-model="otherYearManT" class="lc-in" inputmode="numeric" /><i>만원</i></div></div></div>
        <div class="lc-row two"><div><span class="lc-k">DSR 한도</span><div class="lc-inw"><input v-model.number="dsrPct" class="lc-in" inputmode="decimal" /><i>%</i></div></div><div><span class="lc-k">스트레스 금리</span><div class="lc-inw"><input v-model.number="stress" class="lc-in" inputmode="decimal" /><i>%p</i></div></div></div>
      </template>
      <p v-else class="lc-note">사업자 · 법인 대출은 DSR 대신 은행마다 다른 기준(임대업 RTI 등)으로 봅니다 — 아래 한도는 LTV · 상한만입니다.</p>
    </div>

    <div class="lc-right">
      <div class="lc-card hero"><span>매달 갚을 돈</span><b>{{ won(monthly) }}</b><small>{{ years }}년 · {{ WAY_NAME[way] }}{{ way === 'principal' ? ' · 첫 달(점점 줄어듦)' : way === 'bullet' ? ' · 이자만, 원금은 만기에' : ' · 매달 같은 금액' }}</small></div>

      <div class="lc-card">
        <h4>빌릴 수 있는 돈</h4>
        <dl class="lc-kv">
          <dt>집값 × {{ ltv }}% (LTV)</dt><dd>{{ won(byLtv) }}</dd>
          <dt>금액 상한</dt><dd>{{ capMan > 0 ? won(capMan) : '없음' }}</dd>
          <template v-if="dsrOn"><dt>소득 기준(DSR {{ dsrPct }}%)</dt><dd>{{ won(byDsr) }}</dd></template>
          <dt class="b">최대(가장 작은 한도)</dt><dd class="b blue">{{ won(maxLoan) }} <em :class="['chip', within ? 'ok' : 'over']">{{ within ? '한도 안' : '한도 넘음' }}</em></dd>
        </dl>
        <button type="button" class="lc-link" @click="router.push({ path: '/tools', query: { tab: 'loanpro' } })"><b>한도 상담받기</b><span>대출상담사 찾기</span><i>›</i></button>
      </div>

      <div class="lc-card">
        <h4>모두 합치면</h4>
        <dl class="lc-kv"><dt>총 이자</dt><dd>{{ won(totalInterest) }}</dd><dt class="b">총 갚을 돈(원금 + 이자)</dt><dd class="b blue">{{ won(loanMan + totalInterest) }}</dd></dl>
      </div>

      <div v-if="dsrOn" class="lc-card">
        <h4>은행 심사(DSR)<small>한도 {{ dsrPct }}%</small></h4>
        <dl class="lc-kv">
          <dt>내 DSR</dt><dd>{{ myDsr.toFixed(1) }}% <em :class="['chip', myDsr <= dsrPct ? 'ok' : 'over']">{{ myDsr <= dsrPct ? '통과' : '넘음' }}</em></dd>
          <dt>심사 기준 1년 상환액(다른 대출 포함)</dt><dd>{{ won(yearPay(loanMan, stressRate) + otherYearMan) }} / 년</dd>
        </dl>
        <p class="lc-note">심사 금리 {{ stressRate.toFixed(1) }}% 기준(스트레스 {{ stress }}%p는 한도 계산에만 쓰고, 실제 이자엔 붙지 않습니다)</p>
      </div>

      <div class="lc-card">
        <h4>금리가 달라지면</h4>
        <table class="lc-tbl"><thead><tr><th>금리</th><th>매달 갚을 돈</th><th>총 이자</th></tr></thead>
          <tbody><tr v-for="r in RATES" :key="r" :class="{ cur: Math.abs(r - rate) < 0.01 }"><td>{{ r }}%</td><td>{{ won(monthlyOf(loanMan, r)) }}</td><td>{{ won(way === 'bullet' ? loanMan * r / 1200 * n : way === 'principal' ? loanMan * r / 1200 * (n + 1) / 2 : monthlyOf(loanMan, r) * n - loanMan) }}</td></tr></tbody></table>
      </div>
      <p class="lc-note">· 정책 숫자(LTV · 금액 상한 · DSR · 스트레스 금리)는 바뀔 수 있습니다. 실제 한도 · 금리는 은행 · 상담사에게 꼭 확인하세요.</p>
    </div>
  </section>
</template>

<style scoped>
.lc { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: start; }
.lc-card { background: #fff; border-radius: 12px; padding: 20px 24px; }
.lc-right { display: grid; gap: 12px; position: sticky; top: calc(var(--stick-top, 0px) + 12px); }
h4 { margin: 18px 0 10px; font-size: 15px; font-weight: 800; color: #111827; display: flex; align-items: baseline; gap: 6px; }
h4 small { font-size: 12.5px; font-weight: 600; color: #6b7280; }
.lc-card > h4:first-child { margin-top: 0; }
.lc-seg { display: flex; gap: 6px; flex-wrap: wrap; }
.lc-seg button { flex: 1 1 0; min-width: 0; height: 38px; padding: 0 10px; border: 1px solid #dfe4ec; border-radius: 999px; background: #fff; font: inherit; font-size: 14px; font-weight: 600; color: #4b5563; cursor: pointer; white-space: nowrap; }
.lc-seg button.on { background: #2b6df3; border-color: #2b6df3; color: #fff; }
.lc-seg.big button { height: 44px; font-size: 15px; }
.lc-seg.wrap button { flex: 1 1 calc(50% - 6px); }
.lc-row { display: grid; gap: 6px; margin-bottom: 14px; }
.lc-row .lc-k { font-size: 13px; font-weight: 700; color: #374151; }
.lc-row.two { grid-template-columns: 1fr 1fr; gap: 12px; }
.lc-row.two > div { display: grid; gap: 6px; }
.lc-inw { position: relative; }
.lc-in { width: 100%; box-sizing: border-box; height: 40px; border: 1px solid #dfe4ec; border-radius: 8px; padding: 0 44px 0 12px; font: inherit; font-size: 15px; text-align: right; font-variant-numeric: tabular-nums; }
.lc-inw i { position: absolute; right: 12px; top: 50%; transform: translateY(-50%); font-style: normal; font-size: 13px; color: #6b7280; }
.lc-eq { font-size: 12.5px; color: #2b6df3; font-weight: 600; }
.lc-lnk { margin-left: 8px; border: 0; background: none; font: inherit; font-size: 12.5px; color: #6b7280; text-decoration: underline; cursor: pointer; }
.lc-note { margin: 0; font-size: 12px; color: #6b7280; line-height: 1.55; }
.hero { background: #eef3ff; border: 1px solid #c9d8fb; display: grid; gap: 4px; }
.hero span { font-size: 13px; color: #4b5563; font-weight: 600; }
.hero b { font-size: 30px; font-weight: 800; color: #1d4ed8; font-variant-numeric: tabular-nums; }
.hero small { font-size: 12.5px; color: #6b7280; }
.lc-kv { display: grid; grid-template-columns: 1fr auto; margin: 0; row-gap: 10px; }
.lc-kv dt { font-size: 13.5px; color: #4b5563; } .lc-kv dd { margin: 0; text-align: right; font-size: 15px; font-weight: 700; font-variant-numeric: tabular-nums; }
.lc-kv .b { font-weight: 800; color: #111827; } .lc-kv dd.blue { color: #1d4ed8; }
.chip { margin-left: 6px; font-style: normal; font-size: 11px; font-weight: 700; border-radius: 4px; padding: 1px 6px; vertical-align: 2px; }
.chip.ok { background: #e6f6ec; color: #15803d; } .chip.over { background: #fdecec; color: #c92a2a; }
.lc-link { margin-top: 14px; width: 100%; display: flex; align-items: center; gap: 8px; padding: 12px 14px; border: 1px solid #e3e8f0; border-radius: 10px; background: #f7f9fc; font: inherit; cursor: pointer; text-align: left; }
.lc-link b { color: #2b6df3; font-weight: 800; } .lc-link span { font-size: 12.5px; color: #6b7280; } .lc-link i { margin-left: auto; font-style: normal; color: #9aa3b2; }
.lc-tbl { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.lc-tbl th { padding: 8px 10px; background: #f7f9fc; border-bottom: 1px solid #e3e8f0; font-size: 12.5px; color: #4b5563; text-align: right; }
.lc-tbl th:first-child, .lc-tbl td:first-child { text-align: center; }
.lc-tbl td { padding: 8px 10px; border-bottom: 1px solid #f0f2f7; text-align: right; font-size: 14px; }
.lc-tbl tr.cur td { background: #eef3ff; font-weight: 800; color: #1d4ed8; }
@media (max-width: 900px) { .lc { grid-template-columns: minmax(0, 1fr); } .lc-right { position: static; } }
</style>
