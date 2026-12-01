<script setup lang="ts">
// 기타도구 › 실투자금 분석기(2026-12-01 사용자 참고 화면을 우리 꼴로) — 내 돈(자기자본)으로 살 수 있는 시세 상한.
// 자기자본 + 대출(LTV · 금액 상한) = 시세 + 취득세 + 부대비용 이 맞는 가장 큰 시세를 찾는다(취득세 · 상한이 값에 따라 바뀌어 나눠 찾기).
// 정책 숫자는 대출계산기와 같은 기준(금융위 10.15 대책 · 2026 가계부채 관리방안) — 화면에서 고쳐 쓴다. 저장하지 않는다.
import { computed, ref, watch } from 'vue';

type Kind = 'house' | 'shop' | 'land'; type Region = 'reg' | 'metro' | 'local'; type Own = 'first' | 'none' | 'one' | 'multi';
const kind = ref<Kind>('house');
const region = ref<Region>('reg');
const own = ref<Own>('first');
const KIND_NAME: Record<Kind, string> = { house: '주거용', shop: '상업용', land: '토지' };
const KIND_SUB: Record<Kind, string> = { house: '아파트 · 빌라 · 주거용 오피스텔', shop: '상가 · 업무용 오피스텔 · 건물', land: '대지 · 임야 · 농지' };
const REGION_NAME: Record<Region, string> = { reg: '규제지역', metro: '수도권', local: '지방' };
const OWN_NAME: Record<Own, string> = { first: '생애최초', none: '무주택', one: '1주택(팔 예정)', multi: '다주택' };
/** 10.15 대책 규제지역(투기과열 · 조정대상) — 서울 25개 구 전체 + 경기 12곳 */
const REG_GG = ['과천시', '광명시', '하남시', '의왕시', '성남시 분당구', '성남시 수정구', '성남시 중원구', '수원시 영통구', '수원시 장안구', '수원시 팔달구', '안양시 동안구', '용인시 수지구'];
const LTV_PRESET: Record<Region, Record<Own, number>> = {
  reg: { first: 70, none: 40, one: 40, multi: 0 },
  metro: { first: 70, none: 70, one: 70, multi: 0 },
  local: { first: 80, none: 70, one: 70, multi: 60 },
};
const KIND_LTV: Record<Kind, number> = { house: 0, shop: 70, land: 50 };   // 상업용 · 토지는 정책 상한이 아니라 은행 심사(보통 값) — 은행 확인

const equityMan = ref(5000);
const ltv = ref(70);
const feePct = ref(1.5);
const ratePct = ref(4.5);
const years = ref(30);
const stress = ref(3);
const pyeongPrice = ref(0);   // 지역 평당가(만원/평) — 적으면 추천 평형
const fill = () => {
  ltv.value = kind.value === 'house' ? LTV_PRESET[region.value][own.value] : KIND_LTV[kind.value];
  stress.value = region.value === 'local' ? 0.75 : 3;
};
watch([kind, region, own], fill, { immediate: true });

/** 주택 금액 상한(만원) — 수도권 · 규제지역만: 시가 15억 이하 6억 · 25억 이하 4억 · 그 위 2억 */
const capOf = (p: number) => (kind.value !== 'house' || region.value === 'local' ? Infinity : p <= 150000 ? 60000 : p <= 250000 ? 40000 : 20000);
/** 취득세(지방교육세 포함, %) — 주택 1주택 기준 6억 이하 1.1 · 6~9억 사이 비례 · 9억 넘으면 3.3, 다주택은 규제지역 8.4. 상업용 · 토지 4.6 */
const acqPctOf = (p: number) => {
  if (kind.value !== 'house') return 4.6;
  if (own.value === 'multi' && region.value === 'reg') return 8.4;
  const base = p <= 60000 ? 1 : p <= 90000 ? (p / 10000) * (2 / 3) - 3 : 3;
  return base * 1.1;
};
/** 생애최초 감면 — 12억 이하 주택, 200만원까지 */
const acqOf = (p: number) => { const t = (p * acqPctOf(p)) / 100; return kind.value === 'house' && own.value === 'first' && p <= 120000 ? Math.max(0, t - 200) : t; };
const loanOf = (p: number) => Math.min((p * ltv.value) / 100, capOf(p));
const feeOf = (p: number) => (p * feePct.value) / 100;
/** 자기자본으로 살 수 있는 가장 큰 시세(만원) — 100만원 단위로 내림 */
const maxPrice = computed(() => {
  const E = equityMan.value; if (!(E > 0)) return 0;
  const ok = (p: number) => E + loanOf(p) >= p + acqOf(p) + feeOf(p);
  let lo = 0; let hi = 2_000_000;
  for (let i = 0; i < 60; i += 1) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
  return Math.floor(lo / 100) * 100;
});
const P = computed(() => maxPrice.value);
const loan = computed(() => Math.round(loanOf(P.value)));
const acq = computed(() => Math.round(acqOf(P.value)));
const fee = computed(() => Math.round(feeOf(P.value)));
const acqPct = computed(() => acqPctOf(P.value));
const capHit = computed(() => capOf(P.value) < (P.value * ltv.value) / 100);
// 월 상환
const n = computed(() => Math.max(1, Math.round(years.value * 12)));
const monthlyAt = (rate: number) => { const r = rate / 100 / 12; const L = loan.value; return r > 0 ? (L * r) / (1 - (1 + r) ** -n.value) : L / n.value; };
const monthly = computed(() => monthlyAt(ratePct.value));
const monthlyStress = computed(() => monthlyAt(ratePct.value + stress.value));
/** DSR 40%를 맞추는 연소득(다른 대출 없을 때) */
const needIncome = computed(() => (monthlyStress.value * 12) / 0.4);
// 추천 평형 · 거주 가이드
const guide = computed(() => {
  if (kind.value !== 'house' || !(pyeongPrice.value > 0) || !(P.value > 0)) return null;
  const py = P.value / pyeongPrice.value; const lo = Math.max(1, Math.floor(py * 0.9)); const hi = Math.max(lo, Math.round(py));
  const room = py < 10 ? '원룸' : py < 18 ? '투룸' : py < 26 ? '쓰리룸' : py < 35 ? '쓰리룸(넓은)' : '포룸 이상';
  const who = py < 10 ? '1인' : py < 18 ? '신혼~1자녀' : py < 26 ? '3~4인 가족' : '4인 이상 · 다자녀';
  return { text: `${lo}~${hi}평 · ${room} · ${who}`, py };
});

const won = (man: number) => { const v = Math.round(man); const e = Math.floor(Math.abs(v) / 10000); const m = Math.abs(v) % 10000; const t = e ? `${e}억${m ? ` ${m.toLocaleString('ko-KR')}만` : ''}원` : `${m.toLocaleString('ko-KR')}만원`; return v < 0 ? `−${t}` : t; };
const pctT = (v: number) => `${(Math.round(v * 100) / 100).toString()}%`;
const numT = (r: { value: number }) => computed({ get: () => (r.value ? r.value.toLocaleString('ko-KR') : ''), set: (v: string) => { r.value = Number(String(v).replace(/[^\d]/g, '')) || 0; } });
const equityT = numT(equityMan); const pyT = numT(pyeongPrice);
/** 자금 막대 — 시세 + 취득세 + 부대비용 = 자기자본 + 대출 */
const bar = computed(() => {
  const t = P.value + acq.value + fee.value; if (!(t > 0)) return [];
  return [{ k: '자기자본', v: equityMan.value, c: 'eq' }, { k: '대출', v: loan.value, c: 'ln' }].map((x) => ({ ...x, w: Math.min(100, (x.v / t) * 100) }));
});
</script>

<template>
  <section class="iv">
    <!-- 한눈에 — 큰 숫자 · 추천 평형 · 요약 -->
    <div class="iv-hero">
      <div class="iv-main">
        <span class="cap">매수 가능한 KB시세 상한</span>
        <b class="big">{{ P > 0 ? won(P) : '—' }}</b>
        <small>LTV {{ ltv }}% 적용{{ capHit ? ` · 금액 상한 ${won(capOf(P))}에 걸림` : '' }} · 취득세 · 부대비용 포함</small>
      </div>
      <div class="iv-guide">
        <span class="cap">추천 평형 · 거주 가이드</span>
        <b v-if="guide" class="mid">{{ guide.text }}</b>
        <b v-else class="mid dim">{{ kind === 'house' ? '지역 평당가를 입력하면 나옵니다' : '주거용만 계산합니다' }}</b>
        <small v-if="guide">평당 {{ won(pyeongPrice) }} 기준 · 약 {{ guide.py.toFixed(1) }}평</small>
      </div>
      <div class="iv-mini">
        <div><span>대출</span><b>{{ won(loan) }}</b></div>
        <div><span>월 원리금</span><b>{{ won(monthly) }}</b></div>
        <div><span>필요 연소득</span><b>{{ won(needIncome) }}</b></div>
      </div>
    </div>

    <div class="iv-two">
      <div class="iv-card">
        <h3 class="iv-ttl"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="9" cy="6" rx="6" ry="2.5" /><path d="M3 6v4c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V6" /><path d="M3 10v4c0 1.4 2.7 2.5 6 2.5" /><circle cx="17" cy="16" r="3.5" /><path d="m19.5 18.5 2 2" /></svg>조건</h3>
        <div class="iv-row"><span class="k">물건종류</span><div class="seg"><button v-for="k in (['house', 'shop', 'land'] as Kind[])" :key="k" type="button" :class="{ on: kind === k }" @click="kind = k">{{ KIND_NAME[k] }}</button></div></div>
        <p class="iv-sub">{{ KIND_SUB[kind] }}</p>
        <div class="iv-row"><span class="k">실투자금</span><div class="inw"><input v-model="equityT" class="big" inputmode="numeric" placeholder="자기자본 입력" /><i>만원</i><small>{{ equityMan ? won(equityMan) : '' }}</small></div></div>
        <div class="iv-row"><span class="k">지역</span><div class="seg"><button v-for="r in (['reg', 'metro', 'local'] as Region[])" :key="r" type="button" :class="{ on: region === r }" @click="region = r">{{ REGION_NAME[r] }}</button></div></div>
        <div v-if="region === 'reg'" class="iv-regs">
          <div class="g"><em>서울</em><span class="chip">25개 구 전체</span></div>
          <div class="g"><em>경기 12곳</em><span v-for="c in REG_GG" :key="c" class="chip">{{ c }}</span></div>
          <small>2025.10.15 대책 기준</small>
        </div>
        <template v-if="kind === 'house'">
          <div class="iv-row"><span class="k">주택 보유</span><div class="seg"><button v-for="o in (['first', 'none', 'one', 'multi'] as Own[])" :key="o" type="button" :class="{ on: own === o }" @click="own = o">{{ OWN_NAME[o] }}</button></div></div>
          <p v-if="ltv === 0" class="iv-sub warn">이 조건은 주택 구입 목적 대출이 막혀 있습니다(수도권 · 규제지역 다주택).</p>
        </template>
        <div class="iv-grid">
          <label class="fld"><span>LTV</span><div class="inw"><input v-model.number="ltv" inputmode="decimal" placeholder="입력" /><i>%</i></div></label>
          <label class="fld"><span>부대비용</span><div class="inw"><input v-model.number="feePct" inputmode="decimal" placeholder="입력" /><i>%</i></div></label>
          <label class="fld"><span>금리</span><div class="inw"><input v-model.number="ratePct" inputmode="decimal" placeholder="입력" /><i>%</i></div></label>
          <label class="fld"><span>기간</span><div class="inw"><input v-model.number="years" inputmode="numeric" placeholder="입력" /><i>년</i></div></label>
          <label class="fld"><span>스트레스 금리</span><div class="inw"><input v-model.number="stress" inputmode="decimal" placeholder="입력" /><i>%p</i></div></label>
          <label v-if="kind === 'house'" class="fld"><span>지역 평당가</span><div class="inw"><input v-model="pyT" inputmode="numeric" placeholder="평당가 입력" /><i>만원</i></div></label>
        </div>
        <p class="iv-sub flat">· LTV · 상한은 금융위 10.15 대책 · 2026 가계부채 관리방안 기준으로 채웠습니다. 상업용 · 토지는 은행 심사로 정해져 보통 값을 넣었습니다 — 은행이 알려 준 비율로 바꿔 넣으세요. 부대비용은 중개수수료 · 법무비 · 이사비입니다.</p>
      </div>

      <div class="iv-card">
        <h3 class="iv-ttl"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>자금 구성</h3>
        <div class="iv-bar"><span v-for="b in bar" :key="b.k" :class="b.c" :style="{ width: `${b.w}%` }" /></div>
        <div class="iv-leg"><span><i class="eq" />자기자본</span><span><i class="ln" />대출</span></div>
        <dl class="iv-kv">
          <dt>자기자본(실투자금)</dt><dd>{{ won(equityMan) }}</dd>
          <dt>대출 가능액(LTV {{ ltv }}%{{ capHit ? ' · 상한' : '' }})</dt><dd>{{ won(loan) }}</dd>
          <dt>취득세({{ pctT(acqPct) }}{{ kind === 'house' && own === 'first' ? ' · 생애최초 200만원 감면' : '' }})</dt><dd>{{ won(acq) }}</dd>
          <dt>중개수수료 · 법무비 · 이사비(약 {{ feePct }}%)</dt><dd>{{ won(fee) }}</dd>
          <dt class="b">총 매수 가능 KB시세</dt><dd class="b">{{ won(P) }}</dd>
        </dl>

        <h4>월 상환액</h4>
        <dl class="iv-kv">
          <dt>월 원리금(원리금균등 · {{ years }}년 · {{ ratePct }}%)</dt><dd class="b">{{ won(monthly) }}</dd>
          <dt>DSR 심사용 월 상환액(금리 +{{ stress }}%p)</dt><dd>{{ won(monthlyStress) }}</dd>
          <dt>DSR 40% 맞추는 연소득(다른 대출 없을 때)</dt><dd>{{ won(needIncome) }}</dd>
        </dl>
        <p class="iv-sub flat end">· 취득세는 주택 1주택 기준(6억 이하 1.1% · 9억 넘으면 3.3%, 85㎡ 넘으면 농특세 0.2% 더), 다주택은 규제지역 8.4%로 봅니다. 경매는 대출 기준이 KB시세가 아니라 감정가 · 낙찰가 중 낮은 값일 수 있습니다 — 실제 한도는 은행 · 대출상담사에게 확인하세요.</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.iv { display: grid; gap: 12px; }
/* 한눈에 */
.iv-hero { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, .9fr); gap: 12px; }
.iv-main, .iv-guide, .iv-mini { border-radius: 12px; padding: 20px 22px; display: grid; gap: 6px; align-content: center; }
.iv-main { background: #fff; box-shadow: inset 4px 0 0 #2b6df3; }   /* 우리 꼴 — 흰 카드 · 파란 숫자(남색 그라데이션 뺌) */

.iv-main .big { font-size: 32px; font-weight: 800; letter-spacing: -.5px; color: #2b6df3; font-variant-numeric: tabular-nums; }
.iv-main small { font-size: 12px; color: #6b7280; }
.iv-guide { background: #fff; }
.iv-guide .mid { font-size: 22px; font-weight: 800; color: #1f3a72; }
.iv-guide .mid.dim { font-size: 15px; font-weight: 600; color: #9ca3af; }
.iv-guide small { font-size: 12px; color: #6b7280; }
.cap { font-size: 13px; font-weight: 700; color: #4b5563; }
.iv-mini { background: #fff; gap: 10px; }
.iv-mini > div { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
.iv-mini span { font-size: 13px; color: #6b7280; } .iv-mini b { font-size: 16px; font-weight: 800; color: #111827; font-variant-numeric: tabular-nums; }
/* 아래 두 카드 — 아래 끝 맞춤(규칙) */
.iv-two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: stretch; }
.iv-card { background: #fff; border-radius: 12px; padding: 18px 22px; display: flex; flex-direction: column; min-width: 0; }
.iv-ttl { margin: 0 0 14px; display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 800; color: #111827; }
.iv-ttl svg { color: #1f3a72; flex: none; }
h4 { margin: 18px 0 10px; padding-top: 14px; border-top: 1px solid #eef1f6; font-size: 15px; font-weight: 800; color: #111827; }
.iv-row { display: grid; grid-template-columns: 92px minmax(0, 1fr); align-items: center; gap: 10px; margin-bottom: 8px; }
.iv-row .k { font-size: 13px; font-weight: 700; color: #4b5563; white-space: nowrap; }
.seg { display: flex; align-items: center; gap: 4px; height: 40px; box-sizing: border-box; background: #f3f5f9; border-radius: 8px; padding: 4px; }
.seg button { flex: 1 1 0; min-width: 0; display: flex; align-items: center; justify-content: center; height: 32px !important; min-height: 0 !important; margin: 0 !important; padding: 0 6px !important; box-sizing: border-box; line-height: 1; text-align: center; border: 1px solid transparent; border-radius: 6px; background: transparent; font: inherit; font-size: 13px; font-weight: 700; color: #6b7280; cursor: pointer; white-space: nowrap; }
.seg button.on { background: #fff; color: #2b6df3; border-color: #2b6df3; box-shadow: 0 1px 3px rgba(43, 109, 243, .18); }
.iv-sub { margin: 0 0 10px 102px; font-size: 12px; color: #6b7280; line-height: 1.55; }
.iv-sub.warn { color: #b45309; }
.iv-sub.flat { margin: 10px 0 0; }
.iv-sub.end { margin-top: auto; padding-top: 12px; }
.inw { position: relative; display: flex; align-items: center; gap: 10px; }
.inw input { width: 100%; box-sizing: border-box; height: 34px; border: 1px solid #dde3ee; border-radius: 6px; padding: 0 44px 0 11px; font: inherit; font-size: 14px; text-align: right; font-variant-numeric: tabular-nums; background: #fff; color: #111827; }
.iv-row .inw input { width: 200px; flex: none; }
.inw input.big { height: 40px; font-size: 18px; font-weight: 800; color: #1f3a72; }
.inw i { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); font-style: normal; font-size: 12px; color: #6b7280; pointer-events: none; }
.iv-row .inw i { left: 200px; right: auto; transform: translate(calc(-100% - 10px), -50%); }
.inw small { font-size: 13px; color: #6b7280; white-space: nowrap; }
.iv-regs { margin: 0 0 10px 102px; padding: 10px 12px; border: 1px solid #eef1f6; border-radius: 8px; background: #fafbfd; display: grid; gap: 8px; }
.iv-regs .g { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.iv-regs em { font-style: normal; flex: 0 0 64px; font-size: 12px; font-weight: 700; color: #6b7280; }
.iv-regs .chip { padding: 3px 9px; border-radius: 999px; background: #eef1f6; font-size: 12px; font-weight: 600; color: #374151; }
.iv-regs small { font-size: 12px; color: #9ca3af; }
.iv-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px 12px; margin-top: 6px; padding-top: 12px; border-top: 1px solid #eef1f6; }
.fld { display: grid; gap: 4px; align-content: start; min-width: 0; }
.fld > span { font-size: 13px; font-weight: 700; color: #4b5563; }
/* 자금 구성 */
.iv-bar { display: flex; gap: 2px; height: 16px; border-radius: 6px; overflow: hidden; background: #eef1f6; }
.iv-bar span { display: block; height: 100%; }
.eq { background: #f59f00; } .ln { background: #1f3a72; }
.iv-leg { display: flex; gap: 16px; margin: 8px 0 12px; font-size: 12px; color: #6b7280; }
.iv-leg i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
.iv-kv { display: grid; grid-template-columns: 1fr auto; margin: 0; row-gap: 9px; align-items: center; }
.iv-kv dt { font-size: 13px; color: #4b5563; } .iv-kv dd { margin: 0; text-align: right; font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
.iv-kv .b { font-weight: 800; color: #111827; } .iv-kv dd.b { color: #2b6df3; }
@media (max-width: 1000px) { .iv-hero, .iv-two { grid-template-columns: minmax(0, 1fr); } .iv-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
