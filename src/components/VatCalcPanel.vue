<script setup lang="ts">
// 기타도구 › 건물 부가세 계산기(2026-12-01 사용자 시안 vat_mock) — 기준시가 비율로 매도가를 토지 · 건물로 나누고 건물분 부가세 10%.
// 공식 자료: 공동주택가격(브이월드 · 호별) = 기준시가 합계, 개별공시지가 × 대지권 = 토지 기준시가, 건물 기준시가 = 합계 − 토지.
// 공동주택만 자동 — 상가 · 오피스텔은 건물 기준시가를 적는다. 저장하지 않는다(계산만)
import { computed, ref, watch } from 'vue';
import { useAuctionStore } from '../stores/auctionStore';
import { resolveRegionFromAddress } from '../services/regionResolver';
import { fetchApartHousingPrice, fetchIndvdLandPrice } from '../services/vworldApi';
import { getBuildingFacts } from '../services/buildingFacts';
import { vatOf } from '../services/postWinMoney';

const store = useAuctionStore();
const items = computed(() => store.auctions.filter((a) => a.address));
const pickId = ref('');

// ===== 적는 칸 =====
const addr = ref('');
const dongNo = ref('');
const hoNo = ref('');
const sale = ref(0);
const saleText = computed({ get: () => (sale.value ? sale.value.toLocaleString('ko-KR') : ''), set: (v: string) => { sale.value = Number(String(v).replace(/\D/g, '')) || 0; } });
const vatIn = ref(true);
const kind = ref('');
const areaM2 = ref(0);
const landM2 = ref(0);
const bldManual = ref(0);   // 공동주택가격이 없을 때(상가 · 오피스텔) 건물 기준시가를 적는다
const bldManualText = computed({ get: () => (bldManual.value ? bldManual.value.toLocaleString('ko-KR') : ''), set: (v: string) => { bldManual.value = Number(String(v).replace(/\D/g, '')) || 0; } });

/** 주소 끝의 '2동 501호' · '101동 1502호' 를 뗀다 */
const unitOf = (a: string) => { const m = /(?:([\dA-Za-z가-힣]+)동\s*)?(?:제?\s*\d+층\s*)?(?:제?\s*)?(\d{2,5})호/.exec(a); return { dong: m?.[1] ?? '', ho: m?.[2] ?? '' }; };
watch(pickId, (id) => {
  const a = items.value.find((x) => x.id === id); if (!a) return;
  addr.value = a.address; const u = unitOf(a.address); dongNo.value = u.dong; hoNo.value = u.ho;
  kind.value = a.propertyType || ''; areaM2.value = a.buildingAreaM2 || 0; landM2.value = a.landAreaM2 || 0;
  if (!sale.value && a.expectedSaleValue) sale.value = a.expectedSaleValue;
});

// ===== 공식 자료 =====
const loading = ref(false);
const err = ref('');
const aptPrice = ref<{ price: number; year: string; areaM2: number; name: string } | null>(null);
const land = ref<{ price: number; year: string } | null>(null);
const useYear = ref(0);
const lookup = async () => {
  err.value = ''; aptPrice.value = null; land.value = null; useYear.value = 0;
  if (!addr.value.trim()) { err.value = '주소를 적어 주세요.'; return; }
  loading.value = true;
  try {
    const r = await resolveRegionFromAddress(addr.value);
    if (!r?.bCode10 || !r.jibun) { err.value = '주소를 찾지 못했습니다 — 지번 주소로 적어 보세요.'; return; }
    const [ap, lp, bf] = await Promise.all([
      fetchApartHousingPrice({ bCode10: r.bCode10, lotText: r.jibun, ho: hoNo.value || undefined, dong: dongNo.value || undefined, areaM2: areaM2.value || undefined }).catch(() => null),
      fetchIndvdLandPrice(r.bCode10, r.jibun),
      getBuildingFacts(addr.value),
    ]);
    aptPrice.value = ap; land.value = lp; useYear.value = bf?.year ?? 0;
    if (ap?.areaM2 && !areaM2.value) areaM2.value = ap.areaM2;
    if (!ap) err.value = '공동주택가격을 찾지 못했습니다 — 공동주택이 아니면 아래에 건물 기준시가를 적어 주세요.';
  } finally { loading.value = false; }
};

// ===== 계산 =====
const landBase = computed(() => (land.value && landM2.value > 0 ? Math.round(land.value.price * landM2.value) : 0));
const totalBase = computed(() => (aptPrice.value ? aptPrice.value.price : bldManual.value > 0 ? bldManual.value + landBase.value : 0));
const bldBase = computed(() => (aptPrice.value ? Math.max(0, aptPrice.value.price - landBase.value) : bldManual.value));
const ratioB = computed(() => (totalBase.value > 0 && landBase.value > 0 ? bldBase.value / totalBase.value : 0));
const verdict = computed(() => vatOf(kind.value || '공동주택', areaM2.value));
/** 매도가를 건물 비율 rb 로 나눈다 — 부가세 포함이면 매도가 = 토지 + 건물 × 1.1 */
const split = (rb: number) => {
  const S = sale.value;
  if (!(S > 0) || !(rb > 0)) return null;
  if (vatIn.value) { const d = 1 + 0.1 * rb; const l = Math.round((S * (1 - rb)) / d); const b = Math.round((S * rb) / d); return { land: l, bld: b, vat: S - l - b, total: S }; }
  const l = Math.round(S * (1 - rb)); const b = S - l; const v = Math.round(b * 0.1); return { land: l, bld: b, vat: v, total: S + v };
};
const base = computed(() => split(ratioB.value));
// 계약서로 나누기 — 건물 몫을 기준 원칙에서 ±30% 안에서
const adjPct = ref(0);
const adjRatio = computed(() => Math.min(0.999, Math.max(0.001, ratioB.value * (1 + adjPct.value / 100))));
const adj = computed(() => split(adjRatio.value));
const won = (v: number) => Math.round(v).toLocaleString('ko-KR');
const man = (v: number) => { const e = Math.floor(v / 1e8); const m = Math.round((v % 1e8) / 1e4); return e ? `${e}억${m ? ` ${m.toLocaleString('ko-KR')}만` : ''}` : `${m.toLocaleString('ko-KR')}만`; };
const pct = (r: number) => `${(r * 100).toFixed(2)}%`;
const contract = computed(() => { const x = adj.value; if (!x) return ''; return `매매대금 금 ${won(x.total)}원 중 토지가액 금 ${won(x.land)}원, 건물가액 금 ${won(x.bld)}원, 건물분 부가가치세 금 ${won(x.vat)}원으로 한다.`; });
const copied = ref(false);
const copy = async () => { try { await navigator.clipboard.writeText(contract.value); copied.value = true; window.setTimeout(() => { copied.value = false; }, 1200); } catch { /* 그만 */ } };
</script>

<template>
  <section class="lc">
    <!-- 대출 · 월세계산기와 같은 꼴 — 왼쪽 입력 · 오른쪽 계산결과, 두 카드 아래 끝 맞춤(규칙) -->
    <div class="lc-card">
      <h3 class="lc-ttl"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="m9 14 6-6" /><circle cx="9.5" cy="8.5" r="1" /><circle cx="14.5" cy="13.5" r="1" /></svg>입력</h3>

      <h4 class="first">물건</h4>
      <div class="lc-row"><span class="lc-k">선정물건</span><select v-model="pickId" class="lc-in wide l"><option value="">직접 적기</option><option v-for="a in items" :key="a.id" :value="a.id">{{ a.caseNumber }} · {{ a.address }}</option></select></div>
      <div class="lc-row"><span class="lc-k">주소</span><input v-model="addr" class="lc-in wide l" placeholder="지번 또는 도로명 — 예) 인천 미추홀구 주안동 844-29" /></div>
      <div class="lc-row"><span class="lc-k">동 · 호</span><div class="lc-inw"><input v-model="dongNo" class="lc-in sm l" placeholder="동(없으면 비움)" /><input v-model="hoNo" class="lc-in sm l" placeholder="호" /></div></div>
      <div class="lc-row"><span class="lc-k">물건종류</span><input v-model="kind" class="lc-in l" placeholder="다세대 · 아파트 · 상가" /></div>
      <div class="lc-row"><span class="lc-k">전용면적</span><div class="lc-inw"><input v-model.number="areaM2" class="lc-in" inputmode="decimal" /><i>㎡</i></div></div>
      <div class="lc-row"><span class="lc-k" /><div class="lc-inw"><button type="button" class="lc-go" :disabled="loading" @click="lookup">{{ loading ? '조회 중' : '공식 자료 조회' }}</button><small class="lc-eq">공동주택가격 · 개별공시지가 · 건축물대장</small></div></div>
      <p v-if="err" class="lc-sub warn">{{ err }}</p>

      <h4>매도가</h4>
      <div class="lc-row"><span class="lc-k">매도가</span><div class="lc-inw"><input v-model="saleText" class="lc-in" inputmode="numeric" placeholder="300,000,000" /><i>원</i><small class="lc-eq">{{ sale ? `${man(sale)}원` : '' }}</small></div></div>
      <div class="lc-row"><span class="lc-k">부가세</span><div class="lc-seg"><button type="button" :class="{ on: vatIn }" @click="vatIn = true">매도가에 포함</button><button type="button" :class="{ on: !vatIn }" @click="vatIn = false">따로 붙임</button></div></div>

      <h4>공식 자료</h4>
      <div class="lc-row"><span class="lc-k">사용승인</span><b class="lc-val">{{ useYear ? `${useYear}년` : '—' }}</b></div>
      <div class="lc-row"><span class="lc-k">공동주택가격</span><b class="lc-val">{{ aptPrice ? `${won(aptPrice.price)}원` : '—' }}<small v-if="aptPrice">{{ aptPrice.year }}년 · 기준시가 합계</small></b></div>
      <div class="lc-row"><span class="lc-k">㎡당 공시지가</span><b class="lc-val">{{ land ? `${won(land.price)}원` : '—' }}<small v-if="land">{{ land.year }}년</small></b></div>
      <div class="lc-row"><span class="lc-k">대지권 면적</span><div class="lc-inw"><input v-model.number="landM2" class="lc-in" inputmode="decimal" /><i>㎡</i><small class="lc-eq">등기부 '대지권의 비율'</small></div></div>
      <div v-if="!aptPrice" class="lc-row"><span class="lc-k">건물 기준시가</span><div class="lc-inw"><input v-model="bldManualText" class="lc-in" inputmode="numeric" /><i>원</i><small class="lc-eq">공동주택이 아니면 적기</small></div></div>
    </div>

    <div class="lc-card">
      <h3 class="lc-ttl"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>계산결과<em :class="['lc-chip', verdict.taxable ? 'tax' : 'free']">{{ verdict.taxable ? '과세' : '면세' }}</em><small class="why">{{ verdict.why }} · 매매사업자가 팔 때</small></h3>
      <div class="lc-kpis">
        <div class="lc-kpi"><span>건물 비율</span><b>{{ ratioB ? pct(ratioB) : '—' }}</b><small>토지 {{ ratioB ? pct(1 - ratioB) : '—' }}</small></div>
        <div class="lc-kpi"><span>부가세(10%)</span><b class="red">{{ base ? `${man(base.vat)}원` : '—' }}</b><small>{{ base ? `${won(base.vat)}원` : '기준 원칙' }}</small></div>
        <div class="lc-kpi"><span>토지 공급가액</span><b>{{ base ? `${man(base.land)}원` : '—' }}</b><small>{{ base ? `${won(base.land)}원` : '' }}</small></div>
        <div class="lc-kpi"><span>건물 공급가액</span><b>{{ base ? `${man(base.bld)}원` : '—' }}</b><small>{{ base ? `${won(base.bld)}원` : '' }}</small></div>
      </div>

      <h4>기준시가</h4>
      <dl class="lc-kv">
        <dt>토지 = 대지권 × ㎡당 공시지가</dt><dd>{{ landBase ? `${won(landBase)}원` : '—' }}</dd>
        <dt>건물 = {{ aptPrice ? '공동주택가격 − 토지' : '적은 값' }}</dt><dd>{{ bldBase ? `${won(bldBase)}원` : '—' }}</dd>
      </dl>

      <h4>기준 원칙으로 나누기</h4>
      <dl v-if="base" class="lc-kv">
        <dt>토지 공급가액</dt><dd>{{ won(base.land) }}원</dd>
        <dt>건물 공급가액</dt><dd>{{ won(base.bld) }}원</dd>
        <dt>부가세(10%)</dt><dd class="red">{{ won(base.vat) }}원</dd>
        <dt class="b">합계</dt><dd class="b">{{ won(base.total) }}원</dd>
      </dl>
      <p v-else class="lc-empty">매도가 · 대지권을 적고 [공식 자료 조회]를 누르면 계산합니다</p>

      <h4>계약서로 나누기<small>기준시가 비율과 30% 넘게 다르면 인정되지 않아 30% 안에서만</small></h4>
      <div class="lc-slide"><input v-model.number="adjPct" type="range" min="-30" max="30" step="1" :disabled="!base" /><div class="lab"><span>건물 −30%</span><span>{{ adjPct === 0 ? '기준 원칙' : `건물 ${adjPct > 0 ? '+' : '−'}${Math.abs(adjPct)}%` }}</span><span>건물 +30%</span></div></div>
      <dl v-if="adj && base" class="lc-kv">
        <dt>건물 비율</dt><dd>{{ pct(adjRatio) }}</dd>
        <dt>토지 · 건물 공급가액</dt><dd>{{ won(adj.land) }}원 · {{ won(adj.bld) }}원</dd>
        <dt>부가세</dt><dd class="red">{{ won(adj.vat) }}원</dd>
        <dt>기준 원칙보다</dt><dd :class="adj.vat <= base.vat ? 'down' : 'red'">{{ adj.vat === base.vat ? '—' : `${adj.vat < base.vat ? '−' : '+'}${won(Math.abs(adj.vat - base.vat))}원` }}</dd>
      </dl>
      <div class="lc-contract"><b>계약서에 넣을 문구</b><p>{{ contract || '계산하면 여기에 나옵니다' }}</p><button type="button" :disabled="!contract" @click="copy">{{ copied ? '복사됨' : '문구복사' }}</button></div>
      <p class="lc-sub lc-end">· 부가세를 매도가에 포함하면 매도가 = 토지 + 건물 + 건물 × 10%로 거꾸로 나눕니다. 30% 기준은 부가가치세법 시행령(토지 · 건물 가액 구분이 기준시가 안분가액과 30% 이상 차이 나면 안분 계산)에 따른 것입니다. 실제 신고 전 세무사와 확인해 주세요.</p>
    </div>
  </section>
</template>

<style scoped>
/* 대출계산기(LoanCalcPanel) · 월세계산기와 같은 꼴 — 줄마다 이름 칸 폭 하나(--lab), 32 칸, 회색 단추 묶음, 요약 타일 */
.lc { --lab: 104px; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: stretch; }
.lc-card { background: #fff; border-radius: 12px; padding: 18px 22px; display: flex; flex-direction: column; min-width: 0; }
.lc-ttl { margin: 0 0 14px; display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 800; color: #111827; }
.lc-ttl svg { color: #1f3a72; flex: none; }
.lc-ttl .why { font-size: 12px; font-weight: 400; color: #6b7280; }
.lc-chip { font-style: normal; font-size: 12px; font-weight: 800; border-radius: 4px; padding: 2px 7px; }
.lc-chip.tax { background: #fdecec; color: #c92a2a; } .lc-chip.free { background: #e9f7ef; color: #15803d; }
h4 { display: flex; align-items: baseline; gap: 8px; margin: 18px 0 10px; padding-top: 14px; border-top: 1px solid #eef1f6; font-size: 15px; font-weight: 800; color: #111827; }
h4 small { font-size: 12px; font-weight: 400; color: #6b7280; }
h4.first { margin-top: 0; padding-top: 0; border-top: 0; }
.lc-row { display: grid; grid-template-columns: var(--lab) minmax(0, 1fr); align-items: center; gap: 10px; margin-bottom: 8px; min-height: 32px; }
.lc-k { font-size: 13px; font-weight: 700; color: #4b5563; white-space: nowrap; }
.lc-inw { position: relative; display: flex; align-items: center; gap: 10px; min-width: 0; }
.lc-in { width: 180px; flex: none; box-sizing: border-box; height: 32px; border: 1px solid #dde3ee; border-radius: 6px; padding: 0 40px 0 11px; font: inherit; font-size: 14px; text-align: right; font-variant-numeric: tabular-nums; background: #fff; color: #111827; min-width: 0; }
.lc-in.l { text-align: left; padding-right: 11px; }
.lc-in.wide { width: 100%; }
.lc-in.sm { width: 120px; }
.lc-inw > i { position: absolute; left: 180px; transform: translateX(calc(-100% - 10px)); font-style: normal; font-size: 12px; color: #6b7280; pointer-events: none; }
.lc-eq { font-size: 13px; color: #6b7280; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lc-val { font-size: 14px; font-weight: 700; color: #111827; font-variant-numeric: tabular-nums; display: flex; align-items: baseline; gap: 8px; }
.lc-val small { font-size: 12px; font-weight: 400; color: #6b7280; }
.lc-go { height: 32px; padding: 0 16px; border: 0; border-radius: 6px; background: #1f3a72; color: #fff; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; flex: none; }
.lc-go:disabled { opacity: .5; }
.lc-seg { display: flex; gap: 4px; background: #f3f5f9; border-radius: 6px; padding: 3px; }
.lc-seg button { flex: 1 1 0; min-width: 0; height: 26px; padding: 0 8px; border: 1px solid transparent; border-radius: 5px; background: transparent; font: inherit; font-size: 13px; font-weight: 700; color: #6b7280; cursor: pointer; white-space: nowrap; }
.lc-seg button.on { background: #fff; color: #2b6df3; border-color: #2b6df3; box-shadow: 0 1px 3px rgba(43, 109, 243, .18); }
.lc-sub { margin: -2px 0 8px calc(var(--lab) + 10px); font-size: 12px; color: #6b7280; line-height: 1.55; }
.lc-sub.warn { color: #b45309; }
.lc-end { margin: auto 0 0; padding-top: 12px; }
.lc-kpis { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.lc-kpi { background: #f6f8fb; border-radius: 8px; padding: 12px 14px; display: grid; gap: 2px; text-align: center; }
.lc-kpi span { font-size: 13px; color: #4b5563; }
.lc-kpi b { font-size: 20px; font-weight: 800; color: #2b6df3; font-variant-numeric: tabular-nums; }
.lc-kpi b.red { color: #c92a2a; }
.lc-kpi small { font-size: 12px; color: #6b7280; font-variant-numeric: tabular-nums; }
.lc-kv { display: grid; grid-template-columns: 1fr auto; margin: 0; row-gap: 8px; align-items: center; }
.lc-kv dt { font-size: 13px; color: #4b5563; } .lc-kv dd { margin: 0; text-align: right; font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
.lc-kv .b { font-weight: 800; color: #111827; } .lc-kv dd.b { color: #2b6df3; } .lc-kv dd.red { color: #c92a2a; } .lc-kv dd.down { color: #15803d; }
.lc-empty { margin: 0; padding: 14px 0; text-align: center; font-size: 13px; color: #6b7280; }
.lc-slide input { width: 100%; accent-color: #1f3a72; }
.lc-slide .lab { display: flex; justify-content: space-between; margin-bottom: 10px; font-size: 12px; color: #6b7280; }
.lc-contract { margin-top: 12px; border: 1px dashed #b9cdf7; border-radius: 8px; padding: 12px 14px; background: #f7faff; font-size: 13px; line-height: 1.7; color: #1f2a44; }
.lc-contract p { margin: 4px 0 8px; }
.lc-contract button { height: 28px; padding: 0 12px; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; font: inherit; font-size: 12px; font-weight: 700; color: #1f3a72; cursor: pointer; }
.lc-contract button:disabled { opacity: .5; cursor: default; }
@media (max-width: 900px) { .lc { grid-template-columns: minmax(0, 1fr); } }
</style>
