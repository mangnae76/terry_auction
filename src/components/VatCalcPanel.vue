<script setup lang="ts">
// 통합도구 › 건물 부가세 계산기(2026-12-01 사용자 시안 vat_mock) — 기준시가 비율로 매도가를 토지 · 건물로 나누고 건물분 부가세 10%.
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
  <section class="vt">
    <div class="vt-card">
      <h3>1 · 물건<small>선정물건을 고르면 주소 · 동호 · 면적 · 대지권이 채워집니다 · 아니면 주소를 적고 [조회]</small></h3>
      <div class="vt-grid">
        <label class="f s2"><span>선정물건</span><select v-model="pickId"><option value="">직접 적기</option><option v-for="a in items" :key="a.id" :value="a.id">{{ a.caseNumber }} · {{ a.address }}</option></select></label>
        <label class="f s2"><span>주소(지번 또는 도로명)</span><input v-model="addr" placeholder="예) 인천 미추홀구 주안동 844-29" /></label>
        <label class="f"><span>동</span><input v-model="dongNo" placeholder="없으면 비움" /></label>
        <label class="f"><span>호</span><input v-model="hoNo" /></label>
        <label class="f s2"><span>매도가(원)</span><input v-model="saleText" class="in r" inputmode="numeric" placeholder="300,000,000" /></label>
        <label class="f"><span>물건 종류</span><input v-model="kind" placeholder="다세대 · 아파트 · 상가" /></label>
        <label class="f"><span>전용면적(㎡)</span><input v-model.number="areaM2" class="r" inputmode="decimal" /></label>
        <div class="f s2 end"><label class="tog"><input v-model="vatIn" type="checkbox" />매도가에 부가세 포함</label><button type="button" class="vt-go" :disabled="loading" @click="lookup">{{ loading ? '조회 중' : '조회' }}</button></div>
      </div>
      <p v-if="err" class="vt-err">{{ err }}</p>
    </div>

    <div class="vt-card">
      <h3>2 · 공식 자료<em class="tg auto">자동</em><small>공동주택가격 · 개별공시지가(국토교통부) · 건축물대장</small></h3>
      <div class="vt-grid">
        <div class="f"><span>사용승인년도</span><b class="ro">{{ useYear || '—' }}</b></div>
        <div class="f"><span>공동주택가격(기준시가 합계)</span><b class="ro">{{ aptPrice ? won(aptPrice.price) : '—' }}<small v-if="aptPrice">{{ aptPrice.year }}년</small></b></div>
        <div class="f"><span>㎡당 개별공시지가</span><b class="ro">{{ land ? won(land.price) : '—' }}<small v-if="land">{{ land.year }}년</small></b></div>
        <label class="f"><span>대지권 면적(㎡) · 고칠 수 있음</span><input v-model.number="landM2" class="in r" inputmode="decimal" placeholder="등기부 '대지권의 비율'" /></label>
        <label v-if="!aptPrice" class="f s2"><span>건물 기준시가(원) — 공동주택이 아니면 적기</span><input v-model="bldManualText" class="in r" inputmode="numeric" /></label>
        <div class="f s3"><span>토지 기준시가 = 대지권 × ㎡당 공시지가</span><b class="ro">{{ landBase ? won(landBase) : '—' }}<small v-if="ratioB">{{ pct(1 - ratioB) }}</small></b></div>
        <div class="f s3"><span>건물 기준시가 = {{ aptPrice ? '공동주택가격 − 토지 기준시가' : '적은 값' }}</span><b class="ro">{{ bldBase ? won(bldBase) : '—' }}<small v-if="ratioB">{{ pct(ratioB) }}</small></b></div>
      </div>
    </div>

    <div class="vt-card">
      <h3>3 · 부가세<em class="tg calc">자동 계산</em><small>기준시가 비율로 토지 · 건물을 나눔(기준 원칙)</small></h3>
      <div :class="['vt-verdict', { free: !verdict.taxable }]"><b>{{ verdict.taxable ? '과세' : '면세' }}</b><span>{{ verdict.why }} — 매매사업자가 팔 때 기준</span></div>
      <table class="vt-tbl">
        <thead><tr><th class="l">구분</th><th>건물 비율</th><th>토지 비율</th><th>토지 공급가액</th><th>건물 공급가액</th><th>부가세(10%)</th><th>합계</th></tr></thead>
        <tbody><tr v-if="base"><td class="l">기준 원칙</td><td>{{ pct(ratioB) }}</td><td>{{ pct(1 - ratioB) }}</td><td>{{ won(base.land) }}<small>{{ man(base.land) }}</small></td><td>{{ won(base.bld) }}<small>{{ man(base.bld) }}</small></td><td class="vat">{{ won(base.vat) }}<small>{{ man(base.vat) }}</small></td><td>{{ won(base.total) }}<small>{{ man(base.total) }}</small></td></tr>
          <tr v-else><td colspan="7" class="vt-empty">매도가 · 대지권을 적고 [조회]하면 계산합니다</td></tr></tbody>
      </table>
      <p class="vt-cap">· 부가세 포함이면 매도가 = 토지 + 건물 + 건물 × 10% 로 거꾸로 나눕니다. 끄면 매도가 = 공급가액 합계, 부가세는 따로 붙습니다.</p>
    </div>

    <div class="vt-card">
      <h3>4 · 계약서로 나누기<small>토지 · 건물 가액을 계약서에 적으면 그 값 — 기준시가 비율과 30% 넘게 다르면 인정되지 않아 30% 안에서만</small></h3>
      <div class="vt-adj">
        <div>
          <div class="vt-slide"><input v-model.number="adjPct" type="range" min="-30" max="30" step="1" :disabled="!base" /><div class="lab"><span>건물 −30%</span><span>{{ adjPct === 0 ? '기준 원칙' : `건물 ${adjPct > 0 ? '+' : '−'}${Math.abs(adjPct)}%` }}</span><span>건물 +30%</span></div></div>
          <table class="vt-tbl"><thead><tr><th class="l">구분</th><th>건물 비율</th><th>토지 공급가액</th><th>건물 공급가액</th><th>부가세</th><th>기준 원칙보다</th></tr></thead>
            <tbody><tr v-if="adj && base"><td class="l">{{ adjPct === 0 ? '기준 원칙' : `건물 ${adjPct > 0 ? '+' : '−'}${Math.abs(adjPct)}%` }}</td><td>{{ pct(adjRatio) }}</td><td>{{ won(adj.land) }}</td><td>{{ won(adj.bld) }}</td><td class="vat">{{ won(adj.vat) }}</td><td :class="adj.vat <= base.vat ? 'down' : 'up'">{{ adj.vat === base.vat ? '—' : `${adj.vat < base.vat ? '−' : '+'}${won(Math.abs(adj.vat - base.vat))}` }}</td></tr>
              <tr v-else><td colspan="6" class="vt-empty">—</td></tr></tbody></table>
        </div>
        <div class="vt-contract"><b>계약서에 넣을 문구</b><p>{{ contract || '계산하면 여기에 나옵니다' }}</p><button type="button" :disabled="!contract" @click="copy">{{ copied ? '복사됨' : '문구 복사' }}</button></div>
      </div>
      <p class="vt-cap">· 30% 기준은 부가가치세법 시행령(토지 · 건물 가액 구분이 기준시가 안분가액과 30% 이상 차이 나면 안분 계산)에 따른 것입니다. 실제 신고 전 세무사와 확인해 주세요.</p>
    </div>
  </section>
</template>

<style scoped>
.vt { display: grid; gap: 12px; }
.vt-card { background: #fff; border-radius: 12px; padding: 20px 24px; }
.vt-card h3 { margin: 0 0 12px; display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 800; }
.vt-card h3 small { font-size: 12.5px; font-weight: 500; color: #6b7280; }
.tg { font-style: normal; font-size: 11px; font-weight: 700; border-radius: 4px; padding: 1px 6px; }
.tg.auto { background: #e6f6ec; color: #15803d; } .tg.calc { background: #fdecec; color: #c92a2a; }
.vt-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 10px 14px; }
.f { display: grid; gap: 4px; min-width: 0; }
.f > span { font-size: 12.5px; font-weight: 600; color: #4b5563; }
.f input, .f select { height: 38px; border: 1px solid #dfe4ec; border-radius: 8px; padding: 0 10px; font: inherit; font-size: 14px; background: #fff; min-width: 0; }
.f input.in { background: #fffbea; border-color: #f1d98a; }
.f input.r { text-align: right; font-variant-numeric: tabular-nums; }
.f .ro { height: 38px; display: flex; align-items: center; justify-content: flex-end; gap: 6px; padding: 0 10px; border-radius: 8px; background: #f3faf5; border: 1px solid #d4eedc; font-variant-numeric: tabular-nums; font-weight: 700; }
.f .ro small { font-size: 11.5px; font-weight: 500; color: #6b7280; }
.f.s2 { grid-column: span 2; } .f.s3 { grid-column: span 3; }
.f.end { display: flex; align-items: flex-end; justify-content: flex-end; gap: 12px; }
.tog { display: inline-flex; align-items: center; gap: 6px; height: 38px; font-size: 13px; font-weight: 700; color: #374151; }
.vt-go { height: 38px; padding: 0 22px; border: 0; border-radius: 8px; background: #1f3a72; color: #fff; font: inherit; font-weight: 700; cursor: pointer; }
.vt-go:disabled { opacity: .5; }
.vt-err { margin: 10px 0 0; font-size: 13px; color: #b45309; }
.vt-verdict { display: flex; align-items: center; gap: 10px; padding: 12px 14px; margin-bottom: 14px; border-radius: 10px; background: #fdecec; border: 1px solid #f6c7c7; }
.vt-verdict b { color: #e03131; font-size: 15px; } .vt-verdict span { font-size: 13px; color: #4b5563; }
.vt-verdict.free { background: #e9f7ef; border-color: #bfe6cd; } .vt-verdict.free b { color: #15803d; }
.vt-tbl { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.vt-tbl th { padding: 9px 10px; background: #f7f9fc; border-bottom: 1px solid #e3e8f0; font-size: 12.5px; font-weight: 700; color: #4b5563; text-align: right; white-space: nowrap; }
.vt-tbl td { padding: 12px 10px; border-bottom: 1px solid #f0f2f7; text-align: right; font-size: 15px; font-weight: 700; white-space: nowrap; }
.vt-tbl td small { display: block; margin-top: 2px; font-size: 11.5px; font-weight: 500; color: #6b7280; }
.vt-tbl td.vat { color: #e03131; font-size: 17px; }
.vt-tbl :is(th, td).l { text-align: left; font-size: 14px; }
.vt-tbl td.down { color: #15803d; } .vt-tbl td.up { color: #e03131; }
.vt-empty { text-align: center !important; color: #6b7280; font-weight: 500 !important; font-size: 13px !important; padding: 26px 0 !important; }
.vt-cap { margin: 8px 0 0; font-size: 12px; color: #6b7280; line-height: 1.6; }
.vt-adj { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 16px; align-items: stretch; }   /* 두 칸 아래 끝 맞춤(규칙) */
.vt-slide input { width: 100%; accent-color: #c2410c; }
.vt-slide .lab { display: flex; justify-content: space-between; margin-bottom: 8px; font-size: 12px; color: #6b7280; }
.vt-contract { border: 1px dashed #b9cdf7; border-radius: 10px; padding: 12px 14px; background: #f7faff; font-size: 13px; line-height: 1.75; color: #1f2a44; }
.vt-contract p { margin: 4px 0 8px; }
.vt-contract button { height: 30px; padding: 0 12px; border: 1px solid #dfe4ec; border-radius: 8px; background: #fff; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
@media (max-width: 900px) { .vt-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } .f.s3 { grid-column: span 2; } .vt-adj { grid-template-columns: minmax(0, 1fr); } .vt-tbl { display: block; overflow-x: auto; } }
</style>
