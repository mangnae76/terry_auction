<script setup lang="ts">
// 경매도구 › 건물 부가세 계산기(2026-12-01 사용자 시안 vat_mock) — 기준시가 비율로 매도가를 토지 · 건물로 나누고 건물분 부가세 10%.
// 공식 자료: 공동주택가격(브이월드 · 호별) = 기준시가 합계, 개별공시지가 × 대지권 = 토지 기준시가, 건물 기준시가 = 합계 − 토지.
// 공동주택만 자동 — 상가 · 오피스텔은 건물 기준시가를 적는다. 저장하지 않는다(계산만)
import { letterDongText } from '../utils/addressName';
import { computed, ref, watch } from 'vue';
import { useAuctionStore } from '../stores/auctionStore';
import { resolveRegionFromAddress } from '../services/regionResolver';
import { fetchApartHousingPrice, fetchIndvdLandPrice } from '../services/vworldApi';
import { getBuildingFacts } from '../services/buildingFacts';
import { getComplexAreas } from '../services/complexAreas';
import type { AuctionDetail } from '../types/auction';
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
const supplyM2 = ref(0);
const acqYear = ref(new Date().getFullYear());
const saleYear = ref(new Date().getFullYear());
const bldManual = ref(0);   // 공동주택가격이 없을 때(상가 · 오피스텔) 건물 기준시가를 적는다
const bldManualText = computed({ get: () => (bldManual.value ? bldManual.value.toLocaleString('ko-KR') : ''), set: (v: string) => { bldManual.value = Number(String(v).replace(/\D/g, '')) || 0; } });

/** 주소 끝의 '2동 501호' · '101동 1502호' 를 뗀다 */
const unitOf = (a: string) => { const m = /(?:([\dA-Za-z가-힣]+)동\s*)?(?:제?\s*\d+층\s*)?(?:제?\s*)?(\d{2,5})호/.exec(a); return { dong: m?.[1] ?? '', ho: m?.[2] ?? '' }; };
/** 물건정보(요약 칸)에 적힌 값을 채운다 — 대지권 · 전용 · 공급면적 · 동호(2026-12-01 사용자 '우리 대지권 면적 갖고 올 수 있잖아') */
const landMissing = ref('');
const fillFromItem = (a: AuctionDetail, withAddr: boolean) => {
  const sv = (k: string) => String(a.basicSummary?.[k] ?? '').trim();
  const sn = (k: string) => { const v = parseFloat(sv(k).replace(/[^\d.]/g, '')); return Number.isFinite(v) ? v : 0; };
  if (withAddr) addr.value = a.address;
  const u = unitOf(a.address); dongNo.value = sv('sum.dong').replace(/동$/, '') || u.dong; hoNo.value = sv('sum.ho').replace(/호$/, '') || u.ho;
  kind.value = a.propertyType || ''; areaM2.value = sn('sum.exclusiveArea') || a.buildingAreaM2 || 0; landM2.value = sn('sum.landArea') || a.landAreaM2 || 0;
  supplyM2.value = sn('sum.supplyArea');
  landMissing.value = landM2.value > 0 ? '' : `${a.caseNumber} 물건정보에 대지권(대지면적)이 비어 있습니다 — 물건정보에서 채우면 여기에도 들어옵니다.`;
  if (!sale.value && a.expectedSaleValue) sale.value = a.expectedSaleValue;
};
let skipAuto = false;
watch(pickId, (id) => { landMissing.value = ''; const a = items.value.find((x) => x.id === id); if (!a) return; skipAuto = true; fillFromItem(a, true); void lookup(); });
/** 주소만 적어도 — 내 선정물건 중 같은 주소(번지까지)가 있으면 그 물건 값을 채운다 */
const norm = (v: string) => v.replace(/\s+/g, '').replace(/^(서울|인천|경기|부산|대구|광주|대전|울산|세종|강원|충북|충남|전북|전남|경북|경남|제주)[^\s]*?(시|도)?/, '');
const lotKey = (v: string) => { const m = /([가-힣0-9]+(?:동|리|가|로|길))\s*(산?\d+(?:-\d+)?)/.exec(v); return m ? `${m[1]}${m[2]}` : norm(v); };
const itemOfAddr = (v: string) => { const k = lotKey(v); return k ? items.value.find((a) => lotKey(a.address) === k) : undefined; };
// 주소 · 동 · 호를 적고 손을 멈추면 바로 조회(조회 단추 안 눌러도)
let autoT = 0;
watch([addr, dongNo, hoNo], () => {
  if (skipAuto) { skipAuto = false; return; }
  window.clearTimeout(autoT);
  autoT = window.setTimeout(() => { if (/\d/.test(addr.value)) void lookup(); }, 900);
});

// ===== 공식 자료 =====
const loading = ref(false);
const err = ref('');
const aptPrice = ref<{ price: number; year: string; areaM2: number; name: string } | null>(null);
const land = ref<{ price: number; year: string } | null>(null);
const useYear = ref(0);
/** 마지막으로 불러온 때 — [조회]를 눌러도 화면이 그대로면 안 된 줄 안다(2026-12-01 사용자) */
const lookedAt = ref('');
/** ㎡당 공시지가도 고칠 수 있다(2026-12-01 사용자) */
const setLandPrice = (v: string) => { const n = Number(String(v).replace(/\D/g, '')) || 0; land.value = n ? { price: n, year: land.value?.year ?? '' } : null; };
const lookup = async () => {
  err.value = ''; aptPrice.value = null; land.value = null; useYear.value = 0; lookedAt.value = '';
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
    if (ap && !kind.value) kind.value = '공동주택';
    // 내 선정물건에 같은 주소가 있으면 대지권 · 면적을 거기서(고르지 않고 주소만 적었을 때)
    if (!pickId.value) { const hit = itemOfAddr(addr.value); if (hit) fillFromItem(hit, false); }
    // 전용 · 공급 — 건축물대장 전유공용면적(우리 DB 단지 문서 · 호실 캐시)
    if (!supplyM2.value || !areaM2.value) {
      const full = /호/.test(addr.value) ? addr.value : `${addr.value}${dongNo.value ? ` ${dongNo.value}동` : ''}${hoNo.value ? ` ${hoNo.value}호` : ''}`;
      const ca = await getComplexAreas(full).catch(() => null);
      if (ca?.mine) { if (!supplyM2.value) supplyM2.value = Math.round(ca.mine.supply * 100) / 100; if (!areaM2.value) areaM2.value = Math.round(ca.mine.exclusive * 100) / 100; }
    }
    if (!ap) err.value = '공동주택가격을 찾지 못했습니다 — 공동주택이 아니면 아래에 건물 기준시가를 적어 주세요.';
  } finally { loading.value = false; if (!err.value || aptPrice.value || land.value) { const d = new Date(); lookedAt.value = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`; } }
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
/** 계약서로 나눌 수 있는 폭 — 토지 · 건물 '둘 다' 기준시가 안분가액과 30% 미만 차이여야 인정(부가세법 29조 9항). 건물 비율 rb 를 x% 바꾸면 토지는 rb·x/(1−rb) 만큼 바뀐다 */
const adjMax = computed(() => { const rb = ratioB.value; if (!(rb > 0 && rb < 1)) return 0; const lim = Math.min(30, (30 * (1 - rb)) / rb); return Math.max(0, Math.ceil(lim) - 1); });
watch(adjMax, (m) => { if (Math.abs(adjPct.value) > m) adjPct.value = Math.sign(adjPct.value) * m; });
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
    <div class="vt-two">
      <!-- 1 · 물건 (왼쪽) · 2 · 공식 자료 (오른쪽) — 두 카드 아래 끝 맞춤(규칙) -->
      <div class="lc-card">
        <h3 class="lc-ttl"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18" /><path d="M5 21V8l7-4 7 4v13" /><path d="M10 21v-5h4v5" /></svg>물건<em class="tg in">적는 칸</em></h3>
        <div class="lc-row"><span class="lc-k">선정물건</span><select v-model="pickId" class="lc-in wide l"><option value="">선정물건 선택</option><option v-for="a in items" :key="a.id" :value="a.id">{{ a.caseNumber }} · {{ letterDongText(a.address) }}</option></select></div>
        <p class="lc-sub">고르면 물건정보의 주소 · 동호 · 전용 · 공급면적 · 대지권 면적이 채워집니다.</p>
        <p v-if="landMissing" class="lc-sub warn">{{ landMissing }}</p>
        <hr class="vt-div" />
        <div class="lc-row"><span class="lc-k">주소</span><input v-model="addr" class="lc-in wide l" placeholder="주소 입력" /></div>
        <div class="lc-row"><span class="lc-k">동 · 호</span><div class="lc-inw"><span class="u"><input v-model="dongNo" class="lc-in sm" placeholder="입력" /><i>동</i></span><span class="u"><input v-model="hoNo" class="lc-in sm" placeholder="입력" /><i>호</i></span><small v-if="dongNo || hoNo" class="lc-eq">{{ [dongNo && `${dongNo}동`, hoNo && `${hoNo}호`].filter(Boolean).join(' ') }}</small></div></div>
        <div class="lc-row"><span class="lc-k">매도가</span><div class="lc-inw"><input v-model="saleText" class="lc-in" inputmode="numeric" placeholder="매도가 입력" /><i>원</i><small class="lc-eq">{{ sale ? `${man(sale)}원` : '' }}</small></div></div>
        <div class="lc-row"><span class="lc-k">부가세</span><div class="lc-seg"><button type="button" :class="{ on: vatIn }" @click="vatIn = true">매도가에 포함</button><button type="button" :class="{ on: !vatIn }" @click="vatIn = false">따로 붙임</button></div></div>
        <div class="lc-row"><span class="lc-k">취득 · 양도년도</span><div class="lc-inw"><input v-model.number="acqYear" class="lc-in sm" inputmode="numeric" /><input v-model.number="saleYear" class="lc-in sm" inputmode="numeric" /></div></div>
        <div class="lc-row"><span class="lc-k">물건종류</span><div class="lc-inw"><input v-model="kind" class="lc-in l" placeholder="물건종류 입력" /><button type="button" class="lc-go" :disabled="loading" @click="lookup">{{ loading ? '조회 중' : '조회' }}</button><small :class="['lc-eq', { busy: loading, ok: !loading && !!lookedAt }]">{{ loading ? '공식 자료 불러오는 중…' : lookedAt ? `불러옴 ${lookedAt}` : '주소 · 동호를 적으면 자동으로 불러옵니다' }}</small></div></div>
        <p v-if="err" class="lc-sub warn">{{ err }}</p>
      </div>

      <div class="lc-card">
        <h3 class="lc-ttl"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3h10l4 4v14H3V3z" /><path d="M7 12h10M7 16h6" /></svg>공식 자료<em class="tg auto">자동</em><small class="why">공동주택가격 · 개별공시지가(국토교통부) · 건축물대장</small></h3>
        <div class="vt-facts">
          <div><span>용도</span><b>{{ kind || '—' }}</b></div>
          <div><span>사용승인년도</span><b>{{ useYear || '—' }}</b></div>
          <div><span>전용면적</span><div class="inw"><input :value="areaM2 || ''" inputmode="decimal" placeholder="입력" @input="areaM2 = Number(($event.target as HTMLInputElement).value) || 0" /><i>㎡</i></div></div>
          <div><span>공급면적</span><div class="inw"><input :value="supplyM2 || ''" inputmode="decimal" placeholder="입력" @input="supplyM2 = Number(($event.target as HTMLInputElement).value) || 0" /><i>㎡</i></div></div>
          <div><span>대지권 면적</span><div class="inw"><input :value="landM2 || ''" inputmode="decimal" placeholder="대지권 입력" @input="landM2 = Number(($event.target as HTMLInputElement).value) || 0" /><i>㎡</i></div></div>
          <div><span>㎡당 공시지가<small v-if="land?.year" class="yr">{{ land.year }}년</small></span><div class="inw"><input :value="land?.price ? won(land.price) : ''" inputmode="numeric" placeholder="공시지가 입력" @input="setLandPrice(($event.target as HTMLInputElement).value)" /><i>원</i></div></div>
          <div class="w2"><span>공동주택가격(기준시가 합계)</span><b>{{ aptPrice ? `${won(aptPrice.price)}원` : '—' }}<small v-if="aptPrice">{{ aptPrice.year }}년</small></b></div>
          <div v-if="!aptPrice" class="w2"><span>건물 기준시가 — 공동주택이 아니면 적기</span><div class="inw"><input v-model="bldManualText" class="in" inputmode="numeric" /><i>원</i></div></div>
        </div>
        <table class="vt-tbl base">
          <thead><tr><th class="l">기준시가</th><th>금액</th><th>비율</th></tr></thead>
          <tbody>
            <tr><td class="l">토지 기준시가<small>대지권 × ㎡당 공시지가</small></td><td>{{ landBase ? `${won(landBase)}원` : '—' }}</td><td>{{ ratioB ? pct(1 - ratioB) : '—' }}</td></tr>
            <tr><td class="l">건물 기준시가<small>{{ aptPrice ? '공동주택가격 − 토지 기준시가' : '적은 값' }}</small></td><td>{{ bldBase ? `${won(bldBase)}원` : '—' }}</td><td>{{ ratioB ? pct(ratioB) : '—' }}</td></tr>
            <tr class="sum"><td class="l">기준시가 합계</td><td>{{ totalBase ? `${won(totalBase)}원` : '—' }}</td><td>{{ ratioB ? '100.00%' : '—' }}</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- 3 · 자동 계산 결과 -->
    <div class="lc-card">
      <h3 class="lc-ttl"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>자동 계산 결과<em class="tg calc">자동 계산</em><em :class="['lc-chip', verdict.taxable ? 'tax' : 'free']">{{ verdict.taxable ? '과세' : '면세' }}</em><small class="why">{{ verdict.why }} · 매매사업자가 팔 때 · 기준시가 비율로 토지 · 건물을 나눔(기준 원칙)</small></h3>
      <table class="vt-tbl">
        <colgroup><col class="c-k" /><col class="c-r" /><col class="c-r" /><col /><col /><col /><col /></colgroup>
        <thead><tr><th class="l">구분</th><th>건물 비율</th><th>토지 비율</th><th>토지 공급가액</th><th>건물 공급가액</th><th>부가세(10%)</th><th>합계</th></tr></thead>
        <tbody>
          <!-- 두 줄은 늘 박아 둔다(숫자 없으면 '-') — 줄이 생겼다 없어지며 표가 튀지 않게(2026-12-01 사용자) -->
          <tr><td class="l">기준 원칙<small>기준시가 비율</small></td><td>{{ base ? pct(ratioB) : '-' }}</td><td>{{ base ? pct(1 - ratioB) : '-' }}</td><td>{{ base ? won(base.land) : '-' }}<small>{{ base ? man(base.land) : '\u00a0' }}</small></td><td>{{ base ? won(base.bld) : '-' }}<small>{{ base ? man(base.bld) : '\u00a0' }}</small></td><td class="vat">{{ base ? won(base.vat) : '-' }}<small>{{ base ? man(base.vat) : '\u00a0' }}</small></td><td>{{ base ? won(base.total) : '-' }}<small>{{ base ? man(base.total) : '\u00a0' }}</small></td></tr>
          <tr class="adj"><td class="l">계약서 조정<small>{{ base && adjPct !== 0 ? `건물 ${adjPct > 0 ? '+' : '−'}${Math.abs(adjPct)}%` : '아래 막대로 조정' }}</small></td><td>{{ base && adj && adjPct !== 0 ? pct(adjRatio) : '-' }}</td><td>{{ base && adj && adjPct !== 0 ? pct(1 - adjRatio) : '-' }}</td><td>{{ base && adj && adjPct !== 0 ? won(adj.land) : '-' }}<small>{{ base && adj && adjPct !== 0 ? man(adj.land) : '\u00a0' }}</small></td><td>{{ base && adj && adjPct !== 0 ? won(adj.bld) : '-' }}<small>{{ base && adj && adjPct !== 0 ? man(adj.bld) : '\u00a0' }}</small></td><td class="vat">{{ base && adj && adjPct !== 0 ? won(adj.vat) : '-' }}<small :class="base && adj && adj.vat < base.vat ? 'down' : 'up'">{{ base && adj && adjPct !== 0 ? `${adj.vat < base.vat ? '−' : '+'}${won(Math.abs(adj.vat - base.vat))}` : '\u00a0' }}</small></td><td>{{ base && adj && adjPct !== 0 ? won(adj.total) : '-' }}<small>{{ base && adj && adjPct !== 0 ? man(adj.total) : '\u00a0' }}</small></td></tr>
        </tbody>
      </table>
      <p class="lc-sub flat">· 부가세를 매도가에 포함하면 매도가 = 토지 + 건물 + 건물 × 10%로 거꾸로 나눕니다. 따로 붙이면 매도가 = 공급가액 합계, 부가세는 따로 붙습니다.</p>

      <h4>계약서로 나누기<small>토지 · 건물 가액을 계약서에 적으면 그 값 — 둘 다 기준시가 안분가액과 30% 미만 차이일 때만 인정되어 그 안에서만 움직입니다</small></h4>
      <div class="vt-adj">
        <div class="lc-slide"><input v-model.number="adjPct" type="range" :min="-adjMax" :max="adjMax" step="1" :disabled="!base || !adjMax" /><div class="lab"><span>건물 −{{ adjMax }}%</span><span class="mid">{{ adjPct === 0 ? '기준 원칙' : `건물 ${adjPct > 0 ? '+' : '−'}${Math.abs(adjPct)}% · 토지 ${adjPct > 0 ? '−' : '+'}${base ? Math.abs((ratioB * adjPct) / (1 - ratioB)).toFixed(1) : 0}%` }}</span><span>건물 +{{ adjMax }}%</span></div></div>
        <div class="lc-contract"><b>계약서에 넣을 문구</b><p>{{ contract || '계산하면 여기에 나옵니다' }}</p><button type="button" :disabled="!contract" @click="copy">{{ copied ? '복사됨' : '문구복사' }}</button></div>
      </div>
      <p class="lc-sub flat">· 근거 — 토지 공급은 면세, 건물분만 10%(부가가치세법). 토지 · 건물 가액 구분이 없거나 기준시가 안분가액과 30% 이상 차이 나면 기준시가 비율로 안분(부가가치세법 제29조 제9항 · 시행령 제64조). 전용 85㎡ 이하 국민주택 규모 주택은 면세(수도권 밖 읍 · 면은 100㎡ — 이 계산은 85㎡로만 봅니다). 매매사업자 등 사업자가 팔 때만 해당하고, 사업자가 아닌 개인 매도는 부가세가 없습니다. 실제 신고 전 세무사와 확인해 주세요.</p>
    </div>
  </section>
</template>

<style scoped>
/* 대출 · 월세계산기와 같은 부품 — 줄마다 이름 칸 폭 하나(--lab), 32 칸, 회색 단추 묶음, 표 모서리 8 */
.vt { --lab: 112px; display: grid; gap: 12px; }
.vt-two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: stretch; }
.lc-card { background: #fff; border-radius: 12px; padding: 18px 22px; display: flex; flex-direction: column; min-width: 0; }
.lc-ttl { margin: 0 0 14px; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 16px; font-weight: 800; color: #111827; }
.lc-ttl svg { color: #1f3a72; flex: none; }
.lc-ttl .why { font-size: 12px; font-weight: 400; color: #6b7280; }
.tg { font-style: normal; font-size: 11px; font-weight: 700; border-radius: 4px; padding: 1px 6px; margin-left: 4px; }
.tg.in { background: #fff4d6; color: #92400e; } .tg.auto { background: #e6f6ec; color: #15803d; } .tg.calc { background: #fdecec; color: #c92a2a; }
.lc-chip { font-style: normal; font-size: 12px; font-weight: 800; border-radius: 4px; padding: 2px 7px; }
.lc-chip.tax { background: #fdecec; color: #c92a2a; } .lc-chip.free { background: #e9f7ef; color: #15803d; }
h4 { display: flex; align-items: baseline; gap: 8px; margin: 18px 0 10px; padding-top: 14px; border-top: 1px solid #eef1f6; font-size: 15px; font-weight: 800; color: #111827; }
h4 small { font-size: 12px; font-weight: 400; color: #6b7280; }
.lc-row { display: grid; grid-template-columns: var(--lab) minmax(0, 1fr); align-items: center; gap: 10px; margin-bottom: 8px; min-height: 32px; }
.lc-k { font-size: 13px; font-weight: 700; color: #4b5563; white-space: nowrap; }
.lc-inw { position: relative; display: flex; align-items: center; gap: 10px; min-width: 0; }
.lc-in { width: 180px; flex: none; box-sizing: border-box; height: 32px; border: 1px solid #dde3ee; border-radius: 6px; padding: 0 40px 0 11px; font: inherit; font-size: 14px; text-align: right; font-variant-numeric: tabular-nums; background: #fff; color: #111827; min-width: 0; }
.lc-in.l { text-align: left; padding-right: 11px; }
.lc-in.wide { width: 100%; }
.lc-in.sm { width: 120px; padding-right: 30px; }
/* 동 · 호 — 칸 안 끝에 '동' · '호'를 붙여 '101동 2301호'로 읽히게(2026-12-01 사용자) */
.lc-inw .u { position: relative; flex: none; } .lc-inw .u i { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); font-style: normal; font-size: 12px; color: #6b7280; pointer-events: none; }
.lc-inw > i { position: absolute; left: 180px; transform: translateX(calc(-100% - 10px)); font-style: normal; font-size: 12px; color: #6b7280; pointer-events: none; }
.lc-eq { font-size: 13px; color: #6b7280; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lc-eq.busy { color: #2b6df3; } .lc-eq.ok { color: #15803d; }
.vt-div { border: 0; border-top: 1px solid #eef1f6; margin: 6px 0 14px; }
.lc-go { height: 32px; padding: 0 22px; border: 0; border-radius: 6px; background: #1f3a72; color: #fff; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; flex: none; }
.lc-go:disabled { opacity: .5; }
.lc-seg { display: flex; gap: 4px; background: #f3f5f9; border-radius: 6px; padding: 3px; }
.lc-seg button { flex: 1 1 0; min-width: 0; height: 26px; padding: 0 8px; border: 1px solid transparent; border-radius: 5px; background: transparent; font: inherit; font-size: 13px; font-weight: 700; color: #6b7280; cursor: pointer; white-space: nowrap; }
.lc-seg button.on { background: #fff; color: #2b6df3; border-color: #2b6df3; box-shadow: 0 1px 3px rgba(43, 109, 243, .18); }
.lc-sub { margin: -2px 0 8px calc(var(--lab) + 10px); font-size: 12px; color: #6b7280; line-height: 1.55; }
.lc-sub.flat { margin: 8px 0 0; }
.lc-sub.warn { color: #b45309; }
/* 공식 자료 — 두 칸 격자 */
.vt-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 12px; margin-bottom: 14px; }
.vt-facts > div { display: grid; gap: 4px; align-content: start; min-width: 0; }
.vt-facts > div.w2 { grid-column: span 2; }
.vt-facts span { font-size: 13px; font-weight: 700; color: #4b5563; }
.vt-facts span .yr { margin-left: 6px; font-size: 12px; font-weight: 400; color: #6b7280; }
.vt-facts b { height: 32px; display: flex; align-items: center; justify-content: flex-end; gap: 6px; padding: 0 11px; border-radius: 6px; background: #f3faf5; border: 1px solid #d4eedc; font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; }
.vt-facts b small { font-size: 12px; font-weight: 400; color: #6b7280; }
.inw { position: relative; }
.inw input { width: 100%; box-sizing: border-box; height: 32px; border: 1px solid #dde3ee; border-radius: 6px; padding: 0 34px 0 11px; font: inherit; font-size: 14px; text-align: right; font-variant-numeric: tabular-nums; background: #fff; }
.inw input.in { background: #fffbea; border-color: #f1d98a; }
.inw i { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); font-style: normal; font-size: 12px; color: #6b7280; pointer-events: none; }
/* 표 — 모서리 8, 칸 선은 위쪽(규칙) */
.vt-tbl { width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid #e3e8f0; border-radius: 8px; overflow: hidden; font-variant-numeric: tabular-nums; }
.vt-tbl th { padding: 8px 12px; background: #f7f9fc; border-bottom: 1px solid #e3e8f0; font-size: 12.5px; font-weight: 700; color: #4b5563; text-align: right; white-space: nowrap; }
.vt-tbl td { padding: 10px 12px; border-top: 1px solid #f0f2f7; text-align: right; font-size: 14px; font-weight: 700; white-space: nowrap; }
.vt-tbl tbody tr:first-child td { border-top: 0; }
.vt-tbl td small { display: block; margin-top: 2px; font-size: 12px; font-weight: 400; color: #6b7280; }
.vt-tbl :is(th, td).l { text-align: left; }
.vt-tbl td.vat { color: #c92a2a; }
.vt-tbl small.down { color: #15803d; } .vt-tbl small.up { color: #c92a2a; }
.vt-tbl tr.sum td { background: #f7f9fc; color: #2b6df3; }
.vt-tbl tr.adj td { background: #f5f8ff; }
.vt-tbl.base { margin-top: auto; }
.vt-tbl:not(.base) { table-layout: fixed; } .vt-tbl:not(.base) td { vertical-align: top; } .vt-tbl col.c-k { width: 150px; } .vt-tbl col.c-r { width: 100px; }   /* 칸 폭 고정 — 숫자가 바뀌어도 표가 흔들리지 않게 */
.vt-empty { text-align: center !important; color: #6b7280; font-weight: 400 !important; font-size: 13px !important; padding: 22px 0 !important; }
.vt-adj { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; align-items: stretch; }
.lc-slide input { width: 100%; accent-color: #1f3a72; }
.lc-slide .lab { display: grid; grid-template-columns: 1fr auto 1fr; font-size: 12px; color: #6b7280; font-variant-numeric: tabular-nums; }
.lc-slide .lab > span:last-child { text-align: right; } .lc-slide .lab .mid { min-width: 200px; text-align: center; }   /* 가운데 글 폭 고정 — 막대를 움직여도 양옆이 흔들리지 않게 */
.lc-contract { border: 1px dashed #b9cdf7; border-radius: 8px; padding: 12px 14px; background: #f7faff; font-size: 13px; line-height: 1.7; color: #1f2a44; }
.lc-contract p { margin: 4px 0 8px; }
.lc-contract button { height: 28px; padding: 0 12px; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; font: inherit; font-size: 12px; font-weight: 700; color: #1f3a72; cursor: pointer; }
.lc-contract button:disabled { opacity: .5; cursor: default; }
@media (max-width: 900px) { .vt-two, .vt-adj { grid-template-columns: minmax(0, 1fr); } .vt-tbl { display: block; overflow-x: auto; } }
</style>
