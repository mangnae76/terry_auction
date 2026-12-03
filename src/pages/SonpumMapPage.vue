<script setup lang="ts">
// 손품조사1 — 손품 지도 화면(2026-12-03 시안 D안 https://claude.ai/artifact/Ft3Xz8byjusv8sr3Yxcyi5 그대로).
// 오른쪽은 지도 한 장, 왼쪽 판에 사건 카드 · 조건 · 결론 칸 · 단계(①입지 ②수급 ③시세 ④보정 ⑤호가 ⑥결론) · 단계 내용.
// 지도 · 자료(실거래 · 위치 · 엘베 · 공시가 · 낙찰)는 실거래분석 화면(SonpumPricePage)을 엔진으로 그대로 쓴다(shell) — 숫자가 손품조사와 같다.
// 단계별로 실제 자료를 잇는 중: 1단계 = ③시세. 아직 잇지 않은 단계는 잠가 둔다(빈 값 · 지어낸 값을 보이지 않으려고).
import { computed, onBeforeUnmount, provide, ref, shallowRef, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useAuctionStore } from '../stores/auctionStore';
import type { AuctionDetail } from '../types/auction';
import type { CasePropertyType } from '../services/caseTradeAnalysis';
import type { PriceRow } from '../services/priceAnalysis';
import type { SearchFilter } from '../components/SearchFilterBar.vue';
import SonpumPricePage from './SonpumPricePage.vue';
import { areaUnit } from '../services/areaUnit';
import { tmVal, tmYear } from '../services/tradeMarks';
import { openNaverSpot, openPlanetSpot } from '../services/naverListing';

provide('sonApp', false);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Eng = Record<string, any>;
const engine = shallowRef<Eng | null>(null);
provide('sonEngine', engine);
const E = computed<Eng | null>(() => engine.value);

// ===== 물건 — 선정물건에서 마지막으로 연 물건(웹이 'son.pick' 에 적는다) =====
const store = useAuctionStore();
const { auctions } = storeToRefs(store);
const readLS = (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };
const pickId = ref(readLS('son.pick'));
const auction = computed<AuctionDetail | null>(() => auctions.value.find((a) => a.id === pickId.value) ?? null);
const onPick = (e: Event) => { const v = (e as CustomEvent<string>).detail; if (v) pickId.value = v; };
window.addEventListener('son:pick', onPick);
onBeforeUnmount(() => window.removeEventListener('son:pick', onPick));
const kindOf = (t: string): CasePropertyType => (/아파트/.test(t) ? 'apt' : /오피스텔/.test(t) ? 'officetel' : 'villa');
const kind = computed<CasePropertyType>(() => kindOf(auction.value?.propertyType ?? ''));

// ===== 글 · 숫자 =====
const PY = 3.3058;
const won = (w: number) => { const m = Math.round(w / 1e4); if (!m) return '-'; const e = Math.floor(m / 1e4); const r = m % 1e4; return e ? `${e}억${r ? ` ${r.toLocaleString('ko-KR')}만` : ''}` : `${r.toLocaleString('ko-KR')}만`; };
const man = (w: number) => `${Math.round(w / 1e4).toLocaleString('ko-KR')}만`;
const eok2 = (w: number) => `${(w / 1e8).toFixed(2)}억`;
const ymd = (d: string) => { const x = String(d ?? '').replace(/\D/g, ''); return x.length >= 8 ? `${x.slice(2, 4)}.${x.slice(4, 6)}.${x.slice(6, 8)}` : d; };
const areaTx = (m2: number) => (areaUnit.value === 'm2' ? `${m2.toFixed(2).replace(/\.?0+$/, '')}㎡` : `${(m2 / PY).toFixed(1)}평`);
const med = (xs: number[]) => { const a = xs.filter((v) => v > 0).sort((x, y) => x - y); if (!a.length) return 0; const h = (a.length - 1) / 2; return (a[Math.floor(h)] + a[Math.ceil(h)]) / 2; };
const qt = (xs: number[], q: number) => { const a = xs.filter((v) => v > 0).sort((x, y) => x - y); if (!a.length) return 0; const i = (a.length - 1) * q; const lo = Math.floor(i); const hi = Math.ceil(i); return a[lo] + (a[hi] - a[lo]) * (i - lo); };

// ===== 단계 — 1단계는 ③시세만 연다 =====
type Step = 'loc' | 'demand' | 'price' | 'adj' | 'ask' | 'conc';
const STEPS: Array<[Step, string, string, boolean]> = [
  ['loc', '입지', '실사용자 눈에 몇 등일까?', false], ['demand', '수급', '얼마나 빨리 팔릴까?', false], ['price', '시세', '비슷한 빌라는 얼마에 팔렸나?', true],
  ['adj', '보정', '내 호실은 그보다 나은가?', false], ['ask', '호가', '지금 내놓은 값 · 부동산 말은?', false], ['conc', '결론', '얼마에 팔 수 있나 — 급매가', false],
];
const step = ref<Step>('price');

// ===== 조건 — 거래 · 기간 · 반경 · 엘베 · 층 · 방수 · 기준. 고르면 바로 걸러진다(조회 · 저장 단추 없음, 엔진이 물건에 저장) =====
type Sel = 'deal' | 'period' | 'radius' | 'elev' | 'floor' | 'room' | 'basis';
const sel = ref<Sel | ''>('');
const setDraft = (patch: Partial<SearchFilter>) => { const e = E.value; if (!e) return; e.sfSet({ ...e.sfDraft, ...patch }); };
const RADII: Array<[number, string]> = [[100, '100m'], [300, '300m'], [500, '500m'], [1000, '1km'], [-1, '동전체']];
const PERS: Array<[number, string]> = [[3, '3개월'], [6, '6개월'], [12, '1년'], [24, '2년']];
const setPeriod = (m: number) => { const e = E.value; if (!e) return; e.viewMonths = m; if (m > e.loadedMonths) { e.months = m; void e.run(); } };
const fv = computed(() => {
  const e = E.value; if (!e) return null;
  const d = e.sfDraft as SearchFilter;
  return {
    deal: d.kind, period: PERS.find((p) => p[0] === e.viewMonths)?.[1] ?? `${e.viewMonths}개월`,
    radius: RADII.find((r) => r[0] === Number(d.range))?.[1] ?? `${d.range}m`,
    elev: d.elev === 'yes' ? '있음' : d.elev === 'no' ? '없음' : '전체', floor: d.floor === 'same' ? '같은층' : '전체',
    basis: d.mode === 'sim' ? `유사도 ${d.sim}%` : '직접범위', d,
  };
});
const chips = computed(() => (['deal', 'period', 'radius', 'elev', 'floor', 'room', 'basis'] as Sel[]).map((k) => ({
  k, t: ({ deal: '거래', period: '기간', radius: '반경', elev: '엘베', floor: '층', room: '방수', basis: '기준' } as Record<Sel, string>)[k],
  lock: k === 'room',   // 방수는 ①입지(실사용자)를 이을 때 연다
})));
const descText = computed(() => {
  const f = fv.value; if (!f) return '';
  return [f.deal, `최근 ${f.period}`, f.radius === '동전체' ? '동전체' : `반경 ${f.radius}`, f.elev !== '전체' ? `엘베 ${f.elev}` : '', f.floor !== '전체' ? f.floor : '', f.basis].filter(Boolean).join(' · ');
});

// ===== ③ 시세 — 고른 거래(엔진의 목록) =====
// 전체 목록(shownRows) — 엔진의 listRows 는 '더 보기' 전 10건으로 잘려 있다
const rows = computed<PriceRow[]>(() => (E.value?.shownRows ?? []) as PriceRow[]);
const live = computed<PriceRow[]>(() => rows.value.filter((r) => !E.value?.isOff(r)));
const myPy = computed(() => Number(E.value?.myPy) || 0);
const kindNow = computed<string>(() => fv.value?.deal ?? '매매');
/** 예상가 = 고른 거래 평단가의 중간값 × 내 전용평(평균 아님, 12-03 결정). 범위 = 평단가 아래 1/4 ~ 위 1/4 × 평(4건 이상) */
const estMid = computed(() => { const p = med(live.value.map((r) => r.perPy)); return p && myPy.value ? Math.round(p * myPy.value / 1e5) * 1e5 : 0; });
const estRange = computed(() => (live.value.length >= 4 && myPy.value ? [qt(live.value.map((r) => r.perPy), 0.25) * myPy.value, qt(live.value.map((r) => r.perPy), 0.75) * myPy.value] : null));
const medPy = computed(() => med(live.value.map((r) => r.perPy)));
const minMax = computed(() => { const a = live.value.filter((r) => r.perPy > 0); if (a.length < 3) return null; const s = [...a].sort((x, y) => x.perPy - y.perPy); return { lo: s[0], hi: s[s.length - 1] }; });
const tagOf = (r: PriceRow) => (minMax.value ? (r === minMax.value.lo ? '최저' : r === minMax.value.hi ? '최고' : '') : '');
const trimBoth = () => { const m = minMax.value; const e = E.value; if (!m || !e) return; e.toggleDrop(m.lo); e.toggleDrop(m.hi); };
const trimOn = computed(() => !!minMax.value);
const trend = computed(() => { const t = E.value?.trendData; if (!t || !t.now?.med) return null; const c = t.cmp?.[0]; return { med: man(t.now.med), pct: c?.pct ?? null }; });
const pctTx = (v: number | null) => (v == null ? '' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`);
const KIND_DOT: Record<string, string> = { 매매: '#2b6df3', 전세: '#e8590c', 월세: '#2f9e44' };
const hoOf = (r: PriceRow) => (E.value?.hoCand ? String(E.value.hoCand(r) || '') : '');
const valOf = (r: PriceRow) => (tmVal.value === 'price' ? (r.group === '월세' ? `${won(r.price)}/${Math.round((r.monthly ?? 0) / 1e4)}` : won(r.price)) : `${man(r.perPy)}`);
const valHead = computed(() => (tmVal.value === 'price' ? `${kindNow.value === '월세' ? '보증금/월세' : `${kindNow.value}가`}` : `${kindNow.value} 평단가`));
const pickedJ = ref('');
const pickRow = (r: PriceRow) => { pickedJ.value = r.jibun; detailJ.value = r.jibun; dTab.value = 'deal'; E.value?.focusJibun(r.jibun); };
const myRowVal = computed(() => (tmVal.value === 'price' ? (estMid.value ? won(estMid.value) : '-') : (medPy.value ? man(medPy.value) : '-')));

// ===== 결론 칸 — 윗줄 3칸 고정, 아랫줄은 단계 숫자 =====
const tilesTop = computed(() => {
  const lab = kindNow.value === '매매' ? '예상 매도가' : `예상 ${kindNow.value}가`;
  const r = estRange.value;
  return [
    { k: r ? `${lab} ${eok2(r[0]).replace('억', '')}~${eok2(r[1])}` : lab, v: estMid.value ? won(estMid.value) : '-', main: true },
    { k: '입지 순위', v: '-', main: false },
    { k: '거래 회전율', v: '-', main: false },
  ];
});
const tilesBot = computed(() => [
  { k: '중간 평단가', v: medPy.value ? man(medPy.value) : '-' },
  { k: '유사 거래', v: `${live.value.length}건` },
  { k: '12개월 변동', v: trend.value?.pct != null ? pctTx(trend.value.pct) : '-' },
]);

// ===== 상세 판 — 목록 · 지도에서 고른 빌라(지번). 1단계는 실거래 탭 =====
const detailJ = ref('');
type DTab = 'loc' | 'deal' | 'nak' | 'bld';
const dTab = ref<DTab>('deal');
const dKind = ref<'sale' | 'rent'>('sale');
const allRows = computed<PriceRow[]>(() => (E.value?.allRows ?? []) as PriceRow[]);
const dRows = computed(() => allRows.value.filter((r) => r.jibun === detailJ.value).sort((a, b) => b.contractDate.localeCompare(a.contractDate)));
const dName = computed(() => dRows.value[0]?.name || detailJ.value);
const dAddr = computed(() => [dRows.value[0]?.umdNm, detailJ.value].filter(Boolean).join(' '));
const dShown = computed(() => dRows.value.filter((r) => (dKind.value === 'sale' ? r.group === '매매' : r.group !== '매매')));
const dLast = computed(() => dShown.value[0] ?? null);
const dAreas = computed(() => {
  const m = new Map<number, PriceRow[]>(); dRows.value.forEach((r) => { const k = Math.round(r.areaM2 * 100) / 100; m.set(k, [...(m.get(k) ?? []), r]); });
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([a, rs]) => ({ a, n: rs.length, by: (['매매', '전세', '월세'] as const).map((g) => { const x = rs.find((r) => r.group === g); return { g, v: x ? (g === '월세' ? `${won(x.price)}/${Math.round((x.monthly ?? 0) / 1e4)}` : won(x.price)) : '', when: x ? `${ymd(x.contractDate).slice(0, 5)} · ${x.floorNo}층` : '' }; }) }));
});
const closeDetail = () => { detailJ.value = ''; pickedJ.value = ''; };
const copyAddr = async () => { try { await navigator.clipboard.writeText(dAddr.value); } catch { /* 그만 */ } };

// ===== 표 — 거래 한 줄(실거래가 · 공시가/매매가율 · 전세가/갭 · 전용 · 엘베 · 건축 · 거리 · 층/호 · 주소 · 바로가기) =====
const tableOpen = ref(false);
const hoOnly = ref(false);
/** 전세가 — 같은 지번 · 같은 전용의 최근 실제 전세. 없으면 공시가 × 126%(회색 = 추정, 12-03 사용자) */
const jeonOf = (r: PriceRow) => {
  const j = allRows.value.filter((x) => x.group === '전세' && x.jibun === r.jibun && Math.abs(x.areaM2 - r.areaM2) < 0.01).sort((a, b) => b.contractDate.localeCompare(a.contractDate))[0];
  if (j) return { v: j.price, est: false };
  return r.pub ? { v: Math.round(r.pub * 1.26), est: true } : { v: 0, est: true };
};
const tRows = computed(() => (hoOnly.value ? rows.value.filter((r) => hoOf(r)) : rows.value));
const goN = (r: PriceRow) => openNaverSpot([r.umdNm, r.jibun, r.name].filter(Boolean).join(' '));
const goP = (r: PriceRow) => openPlanetSpot([r.umdNm, r.jibun].filter(Boolean).join(' '));

// ===== 지도 모드 칩 =====
const mapMode = computed(() => ({ t: '실거래가', s: `${live.value.length}건 · 박스 = ${tmVal.value === 'price' ? `최근 ${kindNow.value}가` : `${kindNow.value} 평단가`}` }));

// 물건이 바뀌면 상세 · 표를 닫는다
watch(() => auction.value?.id, () => { closeDetail(); tableOpen.value = false; });
const dday = computed(() => { const d = auction.value?.eventDate; if (!d) return ''; const t = new Date(String(d).slice(0, 10)); const n = Math.ceil((t.getTime() - Date.now()) / 864e5); return n >= 0 ? `D-${n}` : ''; });
</script>

<template>
  <div class="smp">
    <p v-if="!auction" class="smp-empty">물건을 불러오는 중입니다…</p>
    <template v-else>
      <!-- 지도(엔진) — 지도만 그린다 -->
      <div class="smp-map">
        <SonpumPricePage :key="auction.id" :auction="auction" :kind="kind" shell />
        <div class="smp-mode"><b>{{ mapMode.t }}</b><span>{{ mapMode.s }}</span></div>
      </div>

      <!-- ===== 왼쪽 판 ===== -->
      <aside class="smp-panel">
        <!-- 사건 카드 -->
        <div class="card me-card">
          <div class="mc-top"><svg width="20" height="24" viewBox="0 0 26 32" aria-hidden="true"><path d="M13 31S2 21.5 2 12.5a11 11 0 0 1 22 0C24 21.5 13 31 13 31Z" fill="#e03131" /><circle cx="13" cy="12.5" r="4.5" fill="#fff" /></svg>
            <b class="mc-no">{{ auction.caseNumber }}</b><span class="mc-sub">{{ auction.courtName }} · {{ String(auction.eventDate || '').slice(5, 10).replace('-', '.') }}</span><b v-if="dday" class="mc-d">{{ dday }}</b>
          </div>
          <div class="mc-row"><span class="mc-chip">{{ auction.propertyType }}</span><span>전용 {{ areaTx(Number(auction.buildingAreaM2) || 0) }}</span></div>
          <div class="mc-addr">{{ auction.address }}</div>
        </div>

        <!-- 조건 — 모든 단계 공통 -->
        <div class="card flt">
          <div class="flt-chips">
            <button v-for="c in chips" :key="c.k" type="button" :class="['chip', { sel: sel === c.k, lock: c.lock }]" :disabled="c.lock" :title="c.lock ? '①입지를 이을 때 엽니다' : ''" @click="sel = sel === c.k ? '' : c.k">{{ c.t }}</button>
          </div>
          <div v-if="sel && fv" class="flt-body">
            <div v-if="sel === 'deal'" class="seg"><button v-for="k in ['매매', '전세', '월세']" :key="k" type="button" :class="{ on: fv.deal === k }" @click="setDraft({ kind: k as SearchFilter['kind'] })">{{ k }}</button></div>
            <div v-else-if="sel === 'period'" class="seg"><button v-for="p in PERS" :key="p[0]" type="button" :class="{ on: E && E.viewMonths === p[0] }" @click="setPeriod(p[0])">{{ p[1] }}</button></div>
            <div v-else-if="sel === 'radius'" class="seg"><button v-for="r in RADII" :key="r[0]" type="button" :class="{ on: Number(fv.d.range) === r[0] }" @click="setDraft({ range: r[0] })">{{ r[1] }}</button></div>
            <div v-else-if="sel === 'elev'" class="seg"><button v-for="o in ([[null, '전체'], ['yes', '있음'], ['no', '없음']] as const)" :key="String(o[0])" type="button" :class="{ on: fv.d.elev === o[0] }" @click="setDraft({ elev: o[0] })">{{ o[1] }}</button></div>
            <div v-else-if="sel === 'floor'" class="seg"><button v-for="o in ([[null, '전체'], ['same', '같은층']] as const)" :key="String(o[0])" type="button" :class="{ on: fv.d.floor === o[0] }" @click="setDraft({ floor: o[0] })">{{ o[1] }}</button></div>
            <div v-else-if="sel === 'basis'" class="seg">
              <button v-for="v in [70, 80, 90]" :key="v" type="button" :class="{ on: fv.d.mode === 'sim' && fv.d.sim === v }" @click="setDraft({ mode: 'sim', sim: v })">유사도 {{ v }}%</button>
              <button type="button" :class="{ on: fv.d.mode === 'range' }" @click="setDraft({ mode: 'range' })">직접범위</button>
            </div>
          </div>
          <div class="flt-view">
            <span class="seg2"><button type="button" :class="{ on: tmVal === 'price' }" @click="tmVal = 'price'">실거래가</button><button type="button" :class="{ on: tmVal === 'unit' }" @click="tmVal = 'unit'">평단가</button></span>
            <span class="seg2"><button type="button" :class="{ on: tmYear === 'built' }" @click="tmYear = 'built'">준공년</button><button type="button" :class="{ on: tmYear === 'deal' }" @click="tmYear = 'deal'">거래년</button></span>
            <span class="seg2 r"><button type="button" :class="{ on: areaUnit === 'py' }" @click="areaUnit = 'py'">평</button><button type="button" :class="{ on: areaUnit === 'm2' }" @click="areaUnit = 'm2'">㎡</button></span>
          </div>
        </div>

        <!-- 결론 칸 -->
        <div class="card tiles">
          <div v-for="(t, i) in tilesTop" :key="`t${i}`" :class="['tile', { main: t.main }]"><small>{{ t.k }}</small><b>{{ t.v }}</b></div>
          <div v-for="(t, i) in tilesBot" :key="`b${i}`" class="tile bot"><small>{{ t.k }}</small><b>{{ t.v }}</b></div>
        </div>

        <!-- 단계 -->
        <nav class="card steps">
          <button v-for="(s, i) in STEPS" :key="s[0]" type="button" :class="{ on: step === s[0] }" :disabled="!s[3]" :title="s[3] ? '' : '다음 단계에서 엽니다'" @click="step = s[0]"><span class="no">{{ '①②③④⑤⑥'[i] }}</span>{{ s[1] }}</button>
        </nav>

        <!-- 단계 내용 — ③ 시세 -->
        <section v-if="step === 'price'" class="card body">
          <div class="b-head">
            <span class="tabs"><button type="button" class="on">실거래가 <em>{{ rows.length }}</em></button></span>
            <button type="button" class="tbl-btn" aria-label="표로 보기" @click="tableOpen = true">표</button>
          </div>
          <div class="desc"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6b7280" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z" /></svg><span>{{ descText }}</span></div>
          <div v-if="trend" class="trend"><b>빌라 가격동향</b><span>평당 중간값 <b>{{ trend.med }}</b></span><span v-if="trend.pct != null" :class="trend.pct >= 0 ? 'up' : 'dn'">12개월 {{ pctTx(trend.pct) }}</span></div>
          <div v-if="trimOn && minMax" class="trim"><span>평단가 최저 <b>{{ man(minMax.lo.perPy) }}</b> · 최고 <b>{{ man(minMax.hi.perPy) }}</b></span><button type="button" @click="trimBoth">최저 · 최고 빼기</button></div>
          <p v-if="E && E.loading" class="msg">실거래를 불러오는 중입니다…</p>
          <p v-else-if="E && E.errorMsg" class="msg err">{{ E.errorMsg }}</p>
          <template v-else>
            <div class="lh"><span /><span>빌라</span><span>계약일</span><span>전용</span><span>층 · 호</span><span class="r">{{ valHead }}</span><span>제외</span></div>
            <div class="lr me"><svg width="18" height="22" viewBox="0 0 26 32" aria-hidden="true"><path d="M13 31S2 21.5 2 12.5a11 11 0 0 1 22 0C24 21.5 13 31 13 31Z" fill="#e03131" /><circle cx="13" cy="12.5" r="4.5" fill="#fff" /></svg><b class="nm">선정물건</b><span class="red">예상</span><span>{{ areaTx(Number(auction.buildingAreaM2) || 0) }}</span><span /><b class="v red">{{ myRowVal }}</b><span /></div>
            <div v-for="r in rows" :key="r.id" :class="['lr', { off: E && E.isOff(r), on: pickedJ === r.jibun }]" @click="pickRow(r)">
              <i class="dot" :style="{ background: KIND_DOT[r.group] }" />
              <span class="nm"><b>{{ r.name || r.jibun }}</b><em v-if="tagOf(r)" class="tag">{{ tagOf(r) }}</em></span>
              <span>{{ ymd(r.contractDate) }}</span><span>{{ areaTx(r.areaM2) }}</span>
              <span class="fh"><span>{{ r.floorNo }}층</span><small>{{ hoOf(r) || '모름' }}</small></span>
              <b class="v">{{ valOf(r) }}</b>
              <input type="checkbox" aria-label="이 거래 제외" :checked="E ? E.isOff(r) : false" @click.stop @change="E && E.toggleDrop(r)">
            </div>
            <p v-if="!rows.length" class="msg">조건에 맞는 거래가 없습니다.</p>
          </template>
        </section>
      </aside>

      <!-- ===== 상세 판 — 왼쪽 판 오른쪽 ===== -->
      <aside v-if="detailJ" class="smp-detail">
        <div class="d-head"><div class="d-t"><b>{{ dName }}</b><button type="button" class="d-copy" @click="copyAddr">주소복사</button></div><small>{{ dAddr }}</small><button type="button" class="d-x" aria-label="닫기" @click="closeDetail">×</button></div>
        <nav class="d-tabs">
          <button v-for="t in ([['loc', '입지', false], ['deal', '실거래', true], ['nak', '낙찰', false], ['bld', '건물', false]] as const)" :key="t[0]" type="button" :class="{ on: dTab === t[0] }" :disabled="!t[2]" :title="t[2] ? '' : '다음 단계에서 엽니다'" @click="dTab = t[0]">{{ t[1] }}</button>
        </nav>
        <div v-if="dTab === 'deal'" class="d-body">
          <span class="seg2"><button type="button" :class="{ on: dKind === 'sale' }" @click="dKind = 'sale'">매매</button><button type="button" :class="{ on: dKind === 'rent' }" @click="dKind = 'rent'">전월세</button></span>
          <div v-if="dLast" class="d-last"><span>최근 실거래 <small>{{ ymd(dLast.contractDate) }}</small></span><b>{{ won(dLast.price) }} <small>({{ dLast.floorNo }}층)</small></b><small>전용 {{ areaTx(dLast.areaM2) }}</small></div>
          <p v-else class="msg">조회 기간 안 거래 없음</p>
          <div class="d-areas"><b>면적별 실거래 보기</b>
            <div v-for="a in dAreas" :key="a.a" class="d-area"><b>{{ areaTx(a.a) }} <small>{{ a.n }}건</small></b><span><template v-for="x in a.by" :key="x.g"><i :class="['k', x.g]">{{ x.g }}</i><b v-if="x.v">{{ x.v }}</b><small v-if="x.v">{{ x.when }}</small><small v-else class="none">거래이력 없음</small></template></span></div>
          </div>
          <div class="d-list"><div class="dl-h"><span>계약일</span><span>거래</span><span class="r">금액</span><span class="r">평단가</span><span class="r">층 · 호</span></div>
            <div v-for="r in dShown" :key="r.id" class="dl-r"><span>{{ ymd(r.contractDate) }}</span><b :style="{ color: KIND_DOT[r.group] }">{{ r.group }}</b><b class="r">{{ won(r.price) }}</b><span class="r">{{ r.group === '월세' ? '-' : man(r.perPy) }}</span><span class="r fh"><span>{{ r.floorNo }}층</span><small>{{ hoOf(r) || '모름' }}</small></span></div>
          </div>
        </div>
      </aside>

      <!-- ===== 표 ===== -->
      <div v-if="tableOpen" class="smp-table">
        <div class="t-top"><b>실거래 {{ rows.length }}</b><button type="button" :class="['ho', { on: hoOnly }]" @click="hoOnly = !hoOnly">호수만보기</button><span class="note">회색 전세가 = 같은 면적 전세 없어 공시가 × 126%</span><button type="button" class="t-x" @click="tableOpen = false">닫기 ×</button></div>
        <div class="t-scroll">
          <table>
            <thead><tr><th>제외</th><th>구분</th><th class="r">계약일<small>실거래가</small></th><th class="r">평단가</th><th class="r">공시가<small>매매가율</small></th><th class="r">전세가<small>갭</small></th><th>전용<small>평</small></th><th>엘베</th><th>건축<small>연차</small></th><th class="r">거리</th><th>층<small>호</small></th><th class="l">주소</th><th>바로가기</th></tr></thead>
            <tbody>
              <tr v-for="r in tRows" :key="r.id" :class="{ off: E && E.isOff(r) }">
                <td><input type="checkbox" :checked="E ? E.isOff(r) : false" aria-label="이 거래 제외" @change="E && E.toggleDrop(r)"></td>
                <td :style="{ color: KIND_DOT[r.group], fontWeight: 700 }">{{ r.group }}</td>
                <td class="r"><small>{{ ymd(r.contractDate) }}</small><b>{{ won(r.price) }}</b></td>
                <td class="r"><b>{{ r.group === '월세' ? '-' : man(r.perPy) }}</b></td>
                <td class="r">{{ r.pub ? won(r.pub) : '-' }}<small>{{ r.pub ? `${Math.round(r.price / r.pub * 100)}%` : '' }}</small></td>
                <td class="r" :class="{ est: jeonOf(r).est }">{{ jeonOf(r).v ? won(jeonOf(r).v) : '-' }}<small :class="jeonOf(r).est ? '' : (r.price - jeonOf(r).v >= 0 ? 'up' : 'dn')">{{ jeonOf(r).v ? `${r.price - jeonOf(r).v >= 0 ? '+' : '−'}${man(Math.abs(r.price - jeonOf(r).v))}` : '' }}</small></td>
                <td>{{ r.areaM2 }}㎡<small>{{ (r.areaM2 / PY).toFixed(1) }}평</small></td>
                <td>{{ r.elev == null ? '-' : r.elev > 0 ? '○' : '✕' }}</td>
                <td>{{ r.buildYear || '-' }}<small>{{ r.buildYear ? `${new Date().getFullYear() - r.buildYear + 1}년차` : '' }}</small></td>
                <td class="r">{{ r.dist == null ? '-' : r.same ? '-' : `${Math.round(r.dist).toLocaleString('ko-KR')}m` }}</td>
                <td>{{ r.floorNo }}층<small>{{ hoOf(r) || '모름' }}</small></td>
                <td class="l">{{ [r.umdNm, r.jibun, r.name, hoOf(r)].filter(Boolean).join(' ') }}<em v-if="r.same" class="chip-red">경매지번</em></td>
                <td><span class="links"><button type="button" class="ab n" title="네이버 부동산" @click="goN(r)">N</button><button type="button" class="ab p" title="부동산플래닛" @click="goP(r)">P</button></span></td>
              </tr>
            </tbody>
          </table>
          <p v-if="!tRows.length" class="msg">조건에 맞는 거래가 없습니다.</p>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.smp { position: fixed; left: 0; right: 0; top: calc(var(--stick-top, 0px) + var(--gnb-h, 57px) + var(--subtab-h, 43px)); bottom: 0; z-index: 1; background: #e9edf2; font-size: 13px; color: #18213a; }
.smp-empty { padding: 24px; color: #6b7280; }
.smp-map { position: absolute; inset: 0; }
.smp-mode { position: absolute; right: 84px; top: 12px; z-index: 700; height: 32px; box-sizing: border-box; padding: 0 12px; border-radius: 16px; background: rgba(24, 33, 58, .86); color: #fff; font-size: 13px; display: flex; align-items: center; gap: 6px; white-space: nowrap; pointer-events: none; }
.smp-mode span { color: #c9d3e3; }
.smp-panel { position: absolute; left: 12px; top: 12px; bottom: 12px; width: 470px; z-index: 800; display: flex; flex-direction: column; gap: 8px; }
.card { flex: none; background: #fff; border: 1px solid #e3e8f0; border-radius: 12px; box-shadow: 0 6px 20px rgba(17, 24, 39, .14); }
.me-card { padding: 10px 12px; display: flex; flex-direction: column; gap: 5px; }
.mc-top { display: flex; align-items: center; gap: 6px; white-space: nowrap; }
.mc-no { font-size: 16px; font-weight: 800; color: #2b4fd8; }
.mc-sub { position: relative; top: 1px; font-size: 13px; color: #6b7280; }
.mc-d { margin-left: auto; color: #2b6df3; font-size: 13px; }
.mc-row { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.mc-chip { height: 22px; padding: 0 8px; border-radius: 11px; background: #eaf1ff; color: #2b6df3; font-weight: 700; display: inline-flex; align-items: center; }
.mc-addr { font-size: 13px; color: #374151; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.flt { overflow: hidden; }
.flt-chips { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); border-bottom: 1px solid #e3e8f0; }
.chip { height: 40px; border: 0; background: transparent; font-family: inherit; font-size: 14px; font-weight: 700; color: #18213a; cursor: pointer; }
.chip.sel { box-shadow: inset 0 -3px 0 #2b6df3; color: #2b6df3; }
.chip.lock { color: #c3c9d4; cursor: not-allowed; }
.flt-body { padding: 8px 10px; border-bottom: 1px solid #e3e8f0; }
.seg { display: flex; flex-wrap: wrap; gap: 6px; }
.seg button { flex: 1 1 0; min-width: 64px; height: 32px; border: 1px solid #dfe4ec; border-radius: 16px; background: #fff; font-family: inherit; font-size: 13px; color: #374151; cursor: pointer; }
.seg button.on { border-color: #2b6df3; background: #eef4ff; color: #2b6df3; font-weight: 700; }
.flt-view { display: flex; align-items: center; gap: 8px; padding: 6px 10px; }
.seg2 { display: inline-flex; gap: 2px; padding: 2px; border-radius: 7px; background: #eef1f6; }
.seg2.r { margin-left: auto; }
.seg2 button { height: 26px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent; font-family: inherit; font-size: 12px; color: #374151; cursor: pointer; }
.seg2 button.on { background: #2b4fd8; color: #fff; font-weight: 700; }
.tiles { padding: 8px 10px; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.tile { height: 46px; box-sizing: border-box; border-radius: 8px; background: #f6f8fb; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; }
.tile small { font-size: 12px; color: #6b7280; white-space: nowrap; }
.tile b { font-size: 15px; font-weight: 800; font-variant-numeric: tabular-nums; }
.tile.main { background: #57a86b; color: #fff; }
.tile.main small { color: #eaf7ec; }
.tile.bot { background: #eef4ff; }
.tile.bot small { color: #2b4fd8; }
.steps { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); overflow: hidden; }
.steps button { height: 44px; border: 0; border-left: 1px solid #eef1f6; background: #fff; font-family: inherit; font-size: 14px; color: #374151; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 3px; white-space: nowrap; }
.steps button:first-child { border-left: 0; }
.steps button .no { font-size: 13px; color: #2b6df3; }
.steps button.on { background: #2b4fd8; color: #fff; font-weight: 800; }
.steps button.on .no { color: #fff; }
.steps button:disabled { color: #c3c9d4; cursor: not-allowed; }
.steps button:disabled .no { color: #c3c9d4; }
.body { flex: 1 1 auto; min-height: 0; padding: 10px; display: flex; flex-direction: column; gap: 6px; overflow-y: auto; }
.b-head { flex: none; display: flex; align-items: stretch; height: 30px; }
.tabs { display: flex; }
.tabs button { height: 30px; padding: 0 12px; border: 0; background: transparent; font-family: inherit; font-size: 15px; color: #6b7280; cursor: pointer; }
.tabs button.on { font-weight: 800; color: #18213a; box-shadow: inset 0 -2px 0 #18213a; }
.tabs em { font-style: normal; font-weight: 400; color: #6b7280; }
.tbl-btn { margin-left: auto; align-self: center; height: 26px; padding: 0 10px; border: 1px solid #d5dbe6; border-radius: 6px; background: #fff; font-family: inherit; font-size: 12px; font-weight: 700; color: #374151; cursor: pointer; }
.desc { flex: none; height: 36px; box-sizing: border-box; display: flex; align-items: center; gap: 6px; padding: 0 10px; border-radius: 8px; background: #f6f8fb; font-size: 12px; color: #374151; white-space: nowrap; overflow: hidden; }
.trend { flex: none; display: flex; align-items: center; gap: 8px; height: 34px; box-sizing: border-box; padding: 0 10px; border: 1px solid #e3e8f0; border-radius: 8px; background: #f7f9fc; font-size: 13px; white-space: nowrap; }
.trend .up { color: #e03131; } .trend .dn { color: #2b6df3; }
.trim { flex: none; display: flex; align-items: center; gap: 8px; height: 30px; font-size: 12px; color: #374151; font-variant-numeric: tabular-nums; }
.trim button { margin-left: auto; height: 26px; padding: 0 10px; border: 1px solid #2b6df3; border-radius: 6px; background: #eef4ff; color: #2b6df3; font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
.lh, .lr { display: grid; grid-template-columns: 22px minmax(0, 1fr) 56px 50px 66px 82px 22px; column-gap: 4px; align-items: center; padding: 0 10px; white-space: nowrap; }
.lh { flex: none; height: 22px; font-size: 12px; color: #6b7280; }
.lh span { text-align: center; } .lh .r { text-align: right; }
.lr { flex: none; height: 38px; box-sizing: border-box; border: 1px solid #e3e8f0; border-radius: 8px; background: #f7f9fc; font-size: 12px; color: #6b7280; cursor: pointer; font-variant-numeric: tabular-nums; }
.lr > span { text-align: center; }
.lr.on { box-shadow: inset 0 0 0 1.5px #2b6df3; }
.lr.off { opacity: .45; }
.lr.me { background: #fff3f3; border-color: #f3c9c9; cursor: default; }
.lr .nm { display: flex; align-items: center; gap: 5px; min-width: 0; text-align: left; }
.lr .nm b, .lr b.nm { font-size: 13px; color: #18213a; overflow: hidden; text-overflow: ellipsis; }
.lr .tag { flex: none; height: 18px; padding: 0 5px; border-radius: 4px; background: #fff4d6; color: #b7791f; font-size: 12px; font-style: normal; font-weight: 700; display: inline-flex; align-items: center; }
.lr .dot { justify-self: center; width: 8px; height: 8px; border-radius: 50%; }
.lr .v { font-size: 13px; color: #18213a; text-align: right; }
.lr .red { color: #e03131; font-weight: 700; }
.fh { display: flex; flex-direction: column; align-items: center; line-height: 14px; min-width: 0; max-width: 100%; }
.fh > span, .fh small { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fh small { font-size: 12px; color: #6b7280; }
.msg { margin: 8px 0; text-align: center; font-size: 13px; color: #9ca3af; }
.msg.err { color: #e03131; }
.smp-detail { position: absolute; left: 494px; top: 12px; bottom: 12px; width: 400px; z-index: 790; background: #fff; border: 1px solid #e3e8f0; border-radius: 12px; box-shadow: 0 10px 28px rgba(17, 24, 39, .22); display: flex; flex-direction: column; overflow: hidden; }
.d-head { position: relative; flex: none; padding: 10px 40px 10px 12px; border-bottom: 1px solid #eef1f6; }
.d-t { display: flex; align-items: center; gap: 8px; }
.d-t b { font-size: 16px; font-weight: 800; }
.d-copy { height: 22px; padding: 0 8px; border: 1px solid #d5dbe6; border-radius: 11px; background: #fff; color: #2b4fd8; font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
.d-head small { font-size: 12px; color: #6b7280; }
.d-x { position: absolute; right: 8px; top: 8px; width: 28px; height: 28px; border: 0; background: transparent; font-size: 22px; line-height: 1; color: #374151; cursor: pointer; }
.d-tabs { flex: none; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border-bottom: 1px solid #e3e8f0; }
.d-tabs button { height: 40px; border: 0; background: transparent; font-family: inherit; font-size: 15px; color: #6b7280; cursor: pointer; }
.d-tabs button.on { font-weight: 800; color: #18213a; box-shadow: inset 0 -2px 0 #18213a; }
.d-tabs button:disabled { color: #c3c9d4; cursor: not-allowed; }
.d-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 12px; }
.d-body > .seg2 { align-self: flex-start; }
.d-last { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; padding: 10px 12px; border: 1px solid #e3e8f0; border-radius: 10px; }
.d-last > b { font-size: 18px; font-weight: 800; text-align: right; }
.d-last small { font-size: 12px; color: #6b7280; }
.d-areas { display: flex; flex-direction: column; border: 1px solid #e3e8f0; border-radius: 10px; overflow: hidden; }
.d-areas > b { padding: 10px 12px; font-size: 16px; font-weight: 800; }
.d-area { display: grid; grid-template-columns: 1fr auto; gap: 8px; padding: 10px 12px; border-top: 1px solid #eef1f6; }
.d-area > span { display: grid; grid-template-columns: auto auto auto; gap: 3px 8px; align-items: center; justify-items: end; font-size: 12px; font-variant-numeric: tabular-nums; }
.d-area .k { font-style: normal; font-size: 12px; font-weight: 700; padding: 0 4px; border-radius: 3px; }
.d-area .k.매매 { background: #2b6df31a; color: #2b6df3; } .d-area .k.전세 { background: #e8590c1a; color: #e8590c; } .d-area .k.월세 { background: #2f9e441a; color: #2f9e44; }
.d-area .none { grid-column: span 2; color: #9ca3af; }
.d-list { display: flex; flex-direction: column; font-size: 13px; font-variant-numeric: tabular-nums; }
.dl-h, .dl-r { display: grid; grid-template-columns: 60px 40px minmax(0, 1fr) 60px 70px; gap: 6px; align-items: center; padding: 7px 4px; border-bottom: 1px solid #f1f3f7; }
.dl-h { font-size: 12px; color: #6b7280; }
.dl-r .r, .dl-h .r { text-align: right; }
.dl-r .fh { align-items: flex-end; }
.smp-table { position: absolute; left: 12px; top: 12px; bottom: 12px; right: 84px; z-index: 900; background: #fff; border: 1px solid #e3e8f0; border-radius: 12px; box-shadow: 0 10px 28px rgba(17, 24, 39, .22); display: flex; flex-direction: column; overflow: hidden; }
.t-top { flex: none; display: flex; align-items: center; gap: 10px; height: 52px; padding: 0 12px; border-bottom: 1px solid #e3e8f0; }
.t-top > b { font-size: 15px; font-weight: 800; }
.t-top .ho { height: 28px; padding: 0 10px; border: 1px solid #d5dbe6; border-radius: 6px; background: #fff; font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
.t-top .ho.on { border-color: #2b6df3; color: #2b6df3; background: #eef4ff; }
.t-top .note { font-size: 12px; color: #6b7280; }
.t-x { margin-left: auto; height: 32px; padding: 0 12px; border: 1px solid #d5dbe6; border-radius: 8px; background: #fff; font-family: inherit; font-size: 14px; font-weight: 700; color: #4b5563; cursor: pointer; }
.t-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; }
table { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
th { position: sticky; top: 0; z-index: 1; background: #f6f8fb; border-bottom: 1px solid #e3e8f0; padding: 6px 10px; font-size: 12px; font-weight: 700; color: #6b7280; white-space: nowrap; text-align: center; vertical-align: middle; }
th small, td small { display: block; font-size: 12px; font-weight: 400; color: #6b7280; }
td { padding: 6px 10px; border-bottom: 1px solid #f1f3f7; white-space: nowrap; text-align: center; vertical-align: middle; }
td b { font-size: 13px; font-weight: 800; }
th.r, td.r { text-align: right; }
th.l, td.l { text-align: left; }
td.est, td.est small { color: #9ca3af; }
td small.up { color: #e03131; } td small.dn { color: #2b6df3; }
tr.off { opacity: .45; }
.chip-red { margin-left: 6px; height: 18px; padding: 0 5px; border-radius: 4px; background: #fdecec; color: #e03131; font-size: 12px; font-style: normal; font-weight: 700; }
.links { display: inline-flex; gap: 3px; }
.ab { width: 22px; height: 22px; padding: 0; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; font-family: inherit; font-size: 12px; font-weight: 800; line-height: 1; cursor: pointer; }
.ab.n { color: #03a94d; } .ab.p { color: #2f5bea; }
</style>
