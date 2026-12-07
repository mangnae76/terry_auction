<script setup lang="ts">
// 경매도구 › 중개사무소(2026-12-01 사용자 시안 agency_mock) — 시도 · 시군구(하나) · 읍면동(여러 개)을 고르면
// 그 동 안의 부동산(카카오 '중개업소')을 지도와 목록으로. ☆를 누르면 중개업체 목록(userPrefs.agencies — 중개업체 관리와 같은 자료)에 담겨 ★ 등록업체 탭에서 관리.
import { computed, inject, markRaw, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { REGION_GROUPS, districtsOf } from '../services/regionCodes';
import { dongsOfSgg, type SggDong } from '../services/zoning';
import { findAgencies, isMobile, type AgencyPlace } from '../services/agencyFinder';
import { fetchBrokerOffices, matchOffice, type BrokerOffice } from '../services/brokerOffices';
import { createMapView, type MapView, type PinHandle } from '../services/mapView';
import { bookName, newAgencyId, RATING_PAIRS, ratingTags, toggleRating, useAgencyBook, type AgencyPreset } from '../services/agencyBook';
import { useAuthStore } from '../stores/authStore';
import { formatPhone } from '../utils/phone';
import SmsSendDialog from './SmsSendDialog.vue';
import KakaoMapTools from './KakaoMapTools.vue';

const auth = useAuthStore();
const book = useAgencyBook();

// ===== 지역 =====
const LAST = 'tools.agency.region';
const saved = (() => { try { return JSON.parse(localStorage.getItem(LAST) || 'null') as { sido: string; lawd: string; dongs: string[] } | null; } catch { return null; } })();
const sido = ref(saved?.sido ?? '');
const lawd = ref(saved?.lawd ?? '');
const sggList = computed(() => (sido.value ? districtsOf(sido.value) : []));
const dongList = shallowRef<SggDong[]>([]);
const picked = ref<string[]>(saved?.dongs ?? []);
const dongOpen = ref(false);
const nameQ = ref('');
watch(sido, (v, old) => { if (old !== undefined && v !== old) { lawd.value = ''; picked.value = []; } });
watch(lawd, async (v, old) => {
  if (old !== undefined && v !== old) picked.value = [];
  dongList.value = v ? await dongsOfSgg(v) : [];
}, { immediate: true });
const dongLabel = computed(() => (!picked.value.length ? '읍면동 선택' : picked.value.length === 1 ? picked.value[0] : `${picked.value[0]} 외 ${picked.value.length - 1}`));   // 한 줄 칸이 좁아 '검암동 외 1'
const togglePick = (n: string) => { picked.value = picked.value.includes(n) ? picked.value.filter((x) => x !== n) : [...picked.value, n]; };
const pickAll = () => { picked.value = dongList.value.map((d) => d.name); };
const pickNone = () => { picked.value = []; };
const onDocClick = (e: MouseEvent) => { if (dongOpen.value && !(e.target as HTMLElement).closest('.af-dong')) dongOpen.value = false; if (rateOpen.value && !(e.target as HTMLElement).closest('.af-ratedd, .af-rate-pop')) rateOpen.value = ''; };
// 평가(친절 · 불친절 / 적극 · 소극) — 웹은 단추 넷 대신 여러 개 고르는 내림 목록 하나(2026-12-07 사용자). 표가 굴러가도 잘리지 않게 화면 기준 자리에 띄운다
const webEmbed = inject<boolean>('webEmbed', false);
const rateOpen = ref('');
const ratePos = ref({ left: 0, top: 0, width: 0 });
const openRate = (id: string, ev: MouseEvent) => {
  if (rateOpen.value === id) { rateOpen.value = ''; return; }
  const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
  ratePos.value = { left: Math.round(r.left), top: Math.round(r.bottom + 4), width: Math.round(r.width) };
  rateOpen.value = id;
};
const onRateScroll = () => { if (rateOpen.value) rateOpen.value = ''; };

// ===== 찾기 =====
const places = shallowRef<AgencyPlace[]>([]);
const loading = ref(false);
const progress = ref('');
const err = ref('');
const searchedAt = ref('');
let job = 0;
const canSearch = computed(() => !!lawd.value && picked.value.length > 0 && !loading.value);
const search = async () => {
  if (!lawd.value) return;
  if (!picked.value.length) { err.value = '읍면동을 골라 주세요(시군구 전체를 한꺼번에 받지 않습니다).'; return; }
  err.value = ''; const my = ++job; loading.value = true; places.value = []; tab.value = 'list'; dongF.value = '';
  offices.value = []; void fetchBrokerOffices(lawd.value).then((l) => { if (my === job) offices.value = l; }).catch(() => { /* 대표 칸만 빈다 */ });
  try { localStorage.setItem(LAST, JSON.stringify({ sido: sido.value, lawd: lawd.value, dongs: picked.value })); } catch { /* 그만 */ }
  try {
    await ensureMap();
    const k = (mv?.native as { k?: unknown } | undefined)?.k;
    if (!k) { err.value = '카카오 지도를 불러오지 못했습니다.'; return; }
    const ds = dongList.value.filter((d) => picked.value.includes(d.name));
    let done = 0;
    const got = await findAgencies(k, ds, () => my !== job, (name, n) => { done += 1; progress.value = `${name} ${n}곳 · ${done}/${ds.length}`; });
    if (my !== job) return;
    places.value = got.sort((a, b) => a.dong.localeCompare(b.dong, 'ko') || a.name.localeCompare(b.name, 'ko'));
    const d = new Date(); searchedAt.value = `${String(d.getFullYear()).slice(2)}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  } finally { if (my === job) { loading.value = false; progress.value = ''; void drawMap(true); } }
};

// ===== 국토부 중개업 등록정보 — 대표 이름 · 영업 상태(전화번호는 이 자료에 없다). 상호 · 지번이 맞는 곳만 잇고, 못 이으면 비운다 =====
const offices = shallowRef<BrokerOffice[]>([]);
const officeById = computed(() => { const m = new Map<string, BrokerOffice | null>(); places.value.forEach((p) => m.set(p.id, matchOffice(offices.value, p.name, p.addr))); return m; });
// ===== 등록업체(중개업체 목록) =====
const favs = computed(() => book.agencies.value);
const favOf = (p: AgencyPlace) => favs.value.find((a) => (a.kakaoId && a.kakaoId === p.id) || (bookName(a.name) === bookName(p.name) && (a.phone || '').replace(/\D/g, '') === p.phone.replace(/\D/g, '')));
const saveMsg = ref('');
const saveFavs = async (list: AgencyPreset[]) => {
  try { await book.save(auth.uid, list); saveMsg.value = ''; } catch { saveMsg.value = '저장하지 못했습니다 — 잠시 뒤 다시 눌러 주세요.'; }
};
const toFav = (p: AgencyPlace): AgencyPreset => ({ id: newAgencyId(), name: bookName(p.name), phone: p.phone, region: `${sggList.value.find((d) => d.lawdCode === lawd.value)?.label ?? ''} ${p.dong}`.trim(), kakaoId: p.id, addr: p.addr });
const toggleFav = (p: AgencyPlace) => {
  const hit = favOf(p);
  void saveFavs(hit ? favs.value.filter((a) => a !== hit) : [...favs.value, toFav(p)]);
};
const checked = ref<string[]>([]);
const addChecked = () => {
  const add = places.value.filter((p) => checked.value.includes(p.id) && !favOf(p)).map(toFav);
  if (add.length) void saveFavs([...favs.value, ...add]);
  checked.value = [];
};
// 문자 보내기 — 고른 곳(목록 · 등록업체)을 내 휴대폰 문자앱으로(SmsSendDialog)
const favChecked = ref<string[]>([]);
const smsTo = ref<Array<{ name: string; phone: string }> | null>(null);
const smsFromList = () => { if (!checked.value.length) { saveMsg.value = '문자 보낼 곳을 왼쪽 네모로 먼저 골라 주세요.'; return; } saveMsg.value = ''; smsTo.value = places.value.filter((p) => checked.value.includes(p.id)).map((p) => ({ name: p.name, phone: telOf(p) })); };
const smsFromFav = () => { if (!favChecked.value.length) { saveMsg.value = '문자 보낼 곳을 왼쪽 네모로 먼저 골라 주세요.'; return; } saveMsg.value = ''; smsTo.value = favs.value.filter((a) => favChecked.value.includes(a.id)).map((a) => ({ name: a.name, phone: a.mobile || a.phone })); };
const removeFav = (a: AgencyPreset) => { void saveFavs(favs.value.filter((x) => x !== a)); };
/** 평가 · 협의 내용 — 업체정보 팝업 · 상담표와 같은 칸(rating · deal) */
const setField = (a: AgencyPreset, k: 'rating' | 'deal' | 'mobile', v: string) => { const val = k === 'mobile' ? formatPhone(v.trim()) : v.trim(); void saveFavs(favs.value.map((x) => (x === a ? { ...x, [k]: val } : x))); };
/** 직접 적은 휴대폰(등록업체)이 있으면 그 번호, 없으면 카카오 대표번호 */
const telOf = (p: AgencyPlace) => favOf(p)?.mobile || p.phone;

// ===== 목록 =====
const tab = ref<'list' | 'fav'>('list');
const onlyMobile = ref(false);
const dongF = ref('');
const dongCounts = computed(() => { const m = new Map<string, number>(); places.value.forEach((p) => m.set(p.dong, (m.get(p.dong) ?? 0) + 1)); return [...m.entries()]; });
const shown = computed(() => places.value.filter((p) => (!onlyMobile.value || isMobile(telOf(p))) && (!dongF.value || p.dong === dongF.value)
  && (!nameQ.value.trim() || p.name.includes(nameQ.value.trim()))));
const favRegionF = ref('');
const addOpen = ref(false);
const nf = ref({ name: '', phone: '', mobile: '', addr: '' });
/** 직접 추가 — 상호 꼬리는 떼고(bookName), 지역은 주소의 동 이름 */
const addManual = () => {
  const name = bookName(nf.value.name.trim()); if (!name) return;
  const addr = nf.value.addr.trim();
  const region = addr.match(/(\S+[동리가읍면])(?:\s|$)/)?.[1] ?? '';
  void saveFavs([{ id: newAgencyId(), name, phone: formatPhone(nf.value.phone.trim()), mobile: nf.value.mobile.trim() ? formatPhone(nf.value.mobile.trim()) : undefined, region, addr: addr || undefined }, ...favs.value]);
  nf.value = { name: '', phone: '', mobile: '', addr: '' }; addOpen.value = false;
};
const favRegions = computed(() => [...new Set(favs.value.map((a) => (a.region || '').split(' ').pop() || '').filter(Boolean))]);
const favShown = computed(() => favs.value.filter((a) => !favRegionF.value || (a.region || '').endsWith(favRegionF.value)));
const phoneText = (v: string) => (v ? formatPhone(v) : '—');
// ===== 길찾기 — 임장경로처럼 내 위치를 출발로(화면에 들어오면 한 번 자동으로 찾는다), 누르면 출발 · 도착이 채워진 길찾기가 바로 =====
const myPos = ref<{ lat: number; lng: number } | null>(null);
const locState = ref<'idle' | 'busy' | 'ok' | 'denied' | 'fail'>('idle');
const locate = () => {
  if (!('geolocation' in navigator)) { locState.value = 'fail'; return; }
  locState.value = 'busy';
  navigator.geolocation.getCurrentPosition(
    (pos) => { myPos.value = { lat: pos.coords.latitude, lng: pos.coords.longitude }; locState.value = 'ok'; },
    (e) => { locState.value = e.code === 1 ? 'denied' : 'fail'; },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
  );
};
const ME = encodeURIComponent('내 위치');
/** 네이버 — 임장경로 구간 길찾기와 같은 꼴(좌표,이름,,PLACE_POI). 내 위치를 못 찾았으면 출발은 비움(지도 앱이 묻는다) */
const naverRoute = (p: AgencyPlace) => { const s = myPos.value; const end = `${p.lng},${p.lat},${encodeURIComponent(p.name)},,PLACE_POI`; return `https://map.naver.com/p/directions/${s ? `${s.lng},${s.lat},${ME},,PLACE_POI` : '-'}/${end}/-/car`; };
const kakaoRoute = (p: AgencyPlace) => { const s = myPos.value; const to = `to/${encodeURIComponent(p.name)},${p.lat},${p.lng}`; return s ? `https://map.kakao.com/link/from/${ME},${s.lat},${s.lng}/${to}` : `https://map.kakao.com/link/${to}`; };

// ===== 지도 =====
const mapEl = ref<HTMLElement | null>(null);
// 임장경로처럼 — 지도는 머리 아래부터 화면 아래 끝까지
const topPx = ref(180);
// 지도 칸은 화면에 고정(임장경로 .ftp-map-wrap 과 같은 꼴) — 위치는 제자리 표시(anchorEl)로 잰다. 감싼 칸의 폭 · 여백 · 스크롤 막대와 상관없이 화면 왼쪽 끝 ~ 오른쪽 끝
const anchorEl = ref<HTMLElement | null>(null);
const measureTop = () => { const el = anchorEl.value; if (el) topPx.value = Math.max(40, Math.round(el.getBoundingClientRect().top + window.scrollY)); };
let mv: MapView | null = null;
// 지도 도구 막대(확대 · 축소 ~ 인쇄) — 지도 넣을 때 기본으로 붙이는 세트(임장경로 · 랭킹지도와 같은 KakaoMapTools)
const kTools = shallowRef<{ k: unknown; map: unknown } | null>(null);
let mvP: Promise<MapView | null> | null = null;
const ensureMap = async () => {
  await nextTick();
  if (!mvP && mapEl.value) mvP = createMapView(mapEl.value, { center: { lat: 37.48, lng: 126.68 }, zoom: 12, zoomControl: 'topright', kakaoTools: true }).then((v) => { mv = v; if (v.native) kTools.value = markRaw(v.native); return v; }).catch(() => null);
  return mvP ? await mvP : null;
};
const pinByPlace = new Map<string, PinHandle>();
const drawMap = async (fit: boolean) => {
  const v = await ensureMap(); if (!v) return;
  v.clear(); pinByPlace.clear();
  dongList.value.filter((d) => picked.value.includes(d.name)).forEach((d) => v.polygon(d.ring, { color: '#2b6df3', weight: 1.5, dash: true, fillOpacity: 0.04 }));
  const list = tab.value === 'fav' ? places.value.filter((p) => favOf(p)) : shown.value;
  list.forEach((p) => {
    const fav = !!favOf(p);
    const h = v.pin({ lat: p.lat, lng: p.lng }, {
      className: 'af-pin-wrap', z: fav ? 20 : 10,
      html: fav ? `<div class="af-pin fav">★ ${p.name.replace(/</g, '&lt;')}</div>` : '<div class="af-pin">🏠</div>',
      onClick: () => focusRow(p.id),
    });
    pinByPlace.set(p.id, h);
  });
  if (fit) {
    const pts = list.length ? list.map((p) => ({ lat: p.lat, lng: p.lng })) : dongList.value.filter((d) => picked.value.includes(d.name)).flatMap((d) => d.ring);
    if (!pts.length) return;
    // 왼쪽 목록 판(폭 580 + 여백)에 가리지 않게 — 카카오면 왼쪽 여백을 판만큼 두고 맞춘다
    const nat = v.native as { k?: { LatLngBounds: new () => { extend: (p: unknown) => void }; LatLng: new (a: number, b: number) => unknown }; map?: { setBounds: (b: unknown, t: number, r: number, bt: number, l: number) => void } } | undefined;
    const side = window.innerWidth > 1100 ? 616 : 30;   // 왼쪽 목록 판(임장경로와 같은 자리 — 화면 왼쪽 18px · 폭 576)
    if (nat?.k && nat.map) { const b = new nat.k.LatLngBounds(); pts.forEach((pt) => b.extend(new nat.k!.LatLng(pt.lat, pt.lng))); nat.map.setBounds(b, 40, 80, 40, side); }
    else v.fitPoints(pts, 30, 17);
  }
};
watch([shown, tab, favs], () => { void drawMap(false); });
// 새 꼴(경매도구1 · 문서 꼴) — 기본은 목록만(대출상담사처럼), [지도보기]를 켜면 지도 위에 목록 판. 고른 보기는 이 브라우저에 남긴다. 예전 화면에는 단추가 없고 늘 지도
const MAPK = 'tools.agency.map';
const mapOn = ref((() => { try { return localStorage.getItem(MAPK) === '1'; } catch { return false; } })());
const toggleMap = () => { mapOn.value = !mapOn.value; try { localStorage.setItem(MAPK, mapOn.value ? '1' : '0'); } catch { /* 이 창에서만 */ } nextTick(() => { measureTop(); mv?.relayout(); void drawMap(true); }); };
// 지도보기일 때는 큰 제목 띠를 걷는다(웹 꾸밈이 body.af-map-on 을 본다) — 띠가 사라진 뒤 지도 윗선을 다시 잰다
watch(mapOn, (on) => { document.body.classList.toggle('af-map-on', on); nextTick(() => { measureTop(); window.setTimeout(() => { measureTop(); mv?.relayout(); }, 60); }); }, { immediate: true });
const focusId = ref('');
const focusRow = (id: string) => { focusId.value = id; nextTick(() => document.querySelector(`[data-af="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })); };
const focusPlace = (p: AgencyPlace) => { focusId.value = p.id; mv?.focus({ lat: p.lat, lng: p.lng }, 16); };


onMounted(() => { locate(); document.addEventListener('click', onDocClick); window.addEventListener('scroll', onRateScroll, true); window.addEventListener('resize', measureTop); measureTop(); window.setTimeout(measureTop, 400); void book.load(auth.uid); void ensureMap(); });
watch(() => auth.uid, (u) => { if (u) void book.load(u); });
onBeforeUnmount(() => { document.body.classList.remove('af-map-on'); document.removeEventListener('click', onDocClick); window.removeEventListener('scroll', onRateScroll, true); window.removeEventListener('resize', measureTop); job += 1; });
</script>

<template>
  <section :class="['af', { 'map-on': mapOn }]">
    <div ref="anchorEl" class="af-anchor" />
    <div class="af-main" :style="{ '--af-top': `${topPx}px` }">
      <div class="af-map-box">
        <div ref="mapEl" class="af-map" />
        <KakaoMapTools v-if="kTools" :k="kTools.k" :map="kTools.map" />
        <div class="af-leg">🏠 중개업체 · <b class="st">★</b> 등록업체 — 목록 줄을 누르면 지도에서 그곳으로</div>
      </div>
      <div class="af-card af-side">
        <h3 class="af-ttl">중개업체 찾기</h3>
        <!-- 지역 — 시도 · 시군구는 하나, 읍면동만 여러 개(시군구 전체를 한꺼번에 받지 않게) -->
        <div class="af-bar">
          <select v-model="sido" class="af-in" :class="{ ph: !sido }"><option value="">시도선택</option><option v-for="g in REGION_GROUPS" :key="g.sido" :value="g.sido">{{ g.sido }}</option></select>
          <select v-model="lawd" class="af-in" :class="{ ph: !lawd }" :disabled="!sido"><option value="">시군구선택</option><option v-for="d in sggList" :key="d.lawdCode" :value="d.lawdCode">{{ d.label }}</option></select>
          <div class="af-dong">
            <button type="button" class="af-in af-dong-btn" :class="{ ph: !picked.length, open: dongOpen }" :disabled="!lawd || !dongList.length" @click="dongOpen = !dongOpen">
              <span class="t">{{ lawd && !dongList.length ? '읍면동 불러오는 중' : dongLabel }}</span><b v-if="picked.length" class="n">{{ picked.length }}</b><i>▾</i>
            </button>
            <div v-if="dongOpen" class="af-dong-pop">
              <div class="af-dong-acts"><button type="button" @click="pickAll">전체선택</button><button type="button" @click="pickNone">전체해제</button></div>
              <label v-for="d in dongList" :key="d.code" :class="{ on: picked.includes(d.name) }"><input type="checkbox" :checked="picked.includes(d.name)" @change="togglePick(d.name)" />{{ d.name }}</label>
            </div>
          </div>
          <input v-model="nameQ" class="af-in af-q" placeholder="상호 입력" />
          <button type="button" class="af-go" :disabled="!canSearch" @click="search">{{ loading ? '찾는 중' : '찾기' }}</button>
          <button type="button" class="af-mapbtn" @click="toggleMap">{{ mapOn ? '표로보기' : '지도보기' }}</button>
        </div>

        <div class="af-tabs">
          <button type="button" :class="{ on: tab === 'list' }" @click="tab = 'list'">지역목록<b>{{ places.length.toLocaleString('ko-KR') }}</b></button>
          <button type="button" :class="{ on: tab === 'fav' }" @click="tab = 'fav'">★ 등록업체<b>{{ favs.length.toLocaleString('ko-KR') }}</b></button>
          <span :class="['af-src', { warn: !!err && !loading }]">{{ loading ? progress : err || `카카오 장소 · 국토부 등록정보${searchedAt ? ` · ${searchedAt}` : ''}` }}</span>
        </div>
        <template v-if="tab === 'list'">
          <div class="af-filt">
            <button type="button" :class="['af-chip', { on: !dongF }]" @click="dongF = ''">전체</button>
            <button v-for="[d, n] in dongCounts" :key="d" type="button" :class="['af-chip', { on: dongF === d }]" @click="dongF = dongF === d ? '' : d">{{ d }} {{ n }}</button>
            <button type="button" :class="['af-chip', { on: onlyMobile }]" @click="onlyMobile = !onlyMobile">휴대전화만</button>
            <button type="button" class="af-starbtn" :disabled="!checked.length" @click="addChecked">☆ 등록하기</button>
            <button type="button" class="af-smsbtn" @click="smsFromList">문자보내기</button>
          </div>
          <div class="af-tblwrap">
            <table class="af-tbl">
              <colgroup><col class="w-ck" /><col class="w-st" /><col /><col class="w-bs" /><col class="w-ph" /><col class="w-ad" /><col class="w-go" /></colgroup>
              <thead><tr><th class="c"><input type="checkbox" :checked="shown.length > 0 && shown.every((p) => checked.includes(p.id))" @change="checked = ($event.target as HTMLInputElement).checked ? shown.map((p) => p.id) : []" /></th><th class="c" /><th>상호</th><th>대표</th><th>전화</th><th>주소</th><th class="c"><button type="button" :class="['af-loc', locState]" :title="locState === 'ok' ? '출발 = 내 위치(눌러서 다시 찾기)' : locState === 'denied' ? '위치 허용이 꺼져 있습니다 — 브라우저 설정에서 허용 후 눌러 주세요' : '내 위치 찾기'" @click="locate">{{ locState === 'busy' ? '찾는 중' : locState === 'ok' ? '📍내위치' : '📍위치?' }}</button></th></tr></thead>
              <tbody>
                <tr v-for="p in shown" :key="p.id" :data-af="p.id" :class="{ fav: !!favOf(p), focus: focusId === p.id }" @click="focusPlace(p)">
                  <td class="c" @click.stop><input v-model="checked" type="checkbox" :value="p.id" /></td>
                  <td class="c" @click.stop><button type="button" :class="['af-star', { on: !!favOf(p) }]" :aria-label="favOf(p) ? '등록 빼기' : '등록하기'" @click="toggleFav(p)">{{ favOf(p) ? '★' : '☆' }}</button></td>
                  <td :title="p.name"><b>{{ p.name }}</b></td>
                  <td class="bs"><template v-if="officeById.get(p.id)">{{ officeById.get(p.id)!.boss }}<em v-if="officeById.get(p.id)!.state !== '영업중'" class="af-st">{{ officeById.get(p.id)!.state }}</em></template><span v-else class="dim">—</span></td>
                  <td :class="['ph', { mob: isMobile(telOf(p)) }]" :title="favOf(p)?.mobile ? `직접 적은 휴대폰 · 대표번호 ${phoneText(p.phone)}` : ''">{{ phoneText(telOf(p)) }}</td>
                  <td class="ad">{{ p.addr.replace(/^\S+\s\S+\s/, '') }}</td>
                  <td class="c go" @click.stop><a :href="naverRoute(p)" target="_blank" rel="noopener" class="ab n" title="네이버 지도로 길찾기">N</a><a :href="kakaoRoute(p)" target="_blank" rel="noopener" class="ab k" title="카카오맵으로 길찾기">K</a></td>
                </tr>
                <tr v-if="!shown.length"><td colspan="7" class="af-empty">{{ loading ? '찾는 중입니다…' : places.length ? '조건에 맞는 곳이 없습니다' : '시도 · 시군구 · 읍면동을 고르고 [찾기]를 눌러 주세요' }}</td></tr>
              </tbody>
            </table>
          </div>
        </template>
        <template v-else>
          <div class="af-filt">
            <button type="button" :class="['af-chip', { on: !favRegionF }]" @click="favRegionF = ''">전체 {{ favs.length }}</button>
            <button v-for="r in favRegions" :key="r" type="button" :class="['af-chip', { on: favRegionF === r }]" @click="favRegionF = favRegionF === r ? '' : r">{{ r }}</button>
            <button type="button" class="af-addbtn" @click="addOpen = !addOpen">＋ 직접 추가</button>
            <button type="button" class="af-smsbtn" @click="smsFromFav">문자보내기</button>
          </div>
          <!-- 직접 추가 — 카카오 목록에 없는 업체(2026-12-01, 마이페이지 중개업체 관리를 지우며 여기로) -->
          <form v-if="addOpen" class="af-add" @submit.prevent="addManual">
            <input v-model="nf.name" placeholder="상호 입력" />
            <input v-model="nf.phone" inputmode="tel" placeholder="전화 입력" />
            <input v-model="nf.mobile" inputmode="tel" placeholder="휴대폰 입력" />
            <input v-model="nf.addr" class="w" placeholder="주소 입력" />
            <button type="submit" class="go" :disabled="!nf.name.trim()">추가</button>
            <button type="button" class="no" @click="addOpen = false">취소</button>
          </form>
          <div class="af-tblwrap">
            <table class="af-tbl">
              <colgroup><col class="w-ck" /><col class="w-st" /><col class="w-nm" /><col /></colgroup>
              <thead><tr><th class="c"><input type="checkbox" :checked="favShown.length > 0 && favShown.every((a) => favChecked.includes(a.id))" @change="favChecked = ($event.target as HTMLInputElement).checked ? favShown.map((a) => a.id) : []" /></th><th class="c" /><th>상호 · 주소 · 전화 · 휴대폰</th><th>평가 · 협의 내용</th></tr></thead>
              <tbody>
                <tr v-for="a in favShown" :key="a.id">
                  <td class="c"><input v-model="favChecked" type="checkbox" :value="a.id" /></td>
                  <td class="c"><button type="button" class="af-star on" aria-label="등록 빼기" @click="removeFav(a)">★</button></td>
                  <td class="nm" :title="a.name"><b>{{ bookName(a.name) }}</b><div class="af-ln"><span class="ph">{{ phoneText(a.phone) }}</span><span class="ad">{{ a.addr ? a.addr.replace(/^\S+\s\S+\s/, '') : (a.region || '') }}</span></div><input class="af-memo mobin" :class="{ mob: isMobile(a.mobile || '') }" :value="a.mobile || ''" inputmode="tel" placeholder="휴대폰 입력" @change="setField(a, 'mobile', ($event.target as HTMLInputElement).value)" /></td>
                  <td class="fv"><div class="af-fv"><div v-if="webEmbed" class="af-ratedd"><button type="button" :class="['af-rate-trg', { ph: !ratingTags(a.rating).length, open: rateOpen === a.id }]" @click.stop="openRate(a.id, $event)"><span class="t">{{ ratingTags(a.rating).join(' · ') || '평가 선택' }}</span><i>▾</i></button>
                    <div v-if="rateOpen === a.id" class="af-rate-pop" :style="{ left: `${ratePos.left}px`, top: `${ratePos.top}px`, width: `${ratePos.width}px` }"><label v-for="t in RATING_PAIRS.flat()" :key="t" :class="{ on: ratingTags(a.rating).includes(t) }"><input type="checkbox" :checked="ratingTags(a.rating).includes(t)" @change="setField(a, 'rating', toggleRating(a.rating, t))" />{{ t }}</label></div></div><div v-else class="af-rate"><template v-for="(pr, pi) in RATING_PAIRS" :key="pi"><span v-if="pi" class="sep" /><button v-for="t in pr" :key="t" type="button" :class="{ on: ratingTags(a.rating).includes(t), bad: t === '불친절' || t === '소극' }" @click="setField(a, 'rating', toggleRating(a.rating, t))">{{ t }}</button></template></div><input class="af-memo" :value="a.deal || ''" placeholder="협의 내용 입력" @change="setField(a, 'deal', ($event.target as HTMLInputElement).value)" /></div></td>
                </tr>
                <tr v-if="!favShown.length"><td colspan="4" class="af-empty">지역목록에서 ☆를 누르면 여기에 모입니다</td></tr>
              </tbody>
            </table>
          </div>
        </template>
        <p v-if="saveMsg" class="af-err">{{ saveMsg }}</p>
        <p class="af-note">· 대표 · 영업 상태는 국토교통부 중개업 등록정보</p>
      </div>
    </div>
    <SmsSendDialog :open="!!smsTo" :to="smsTo ?? []" store-key="agency" @close="smsTo = null" />
  </section>
</template>

<style scoped>
.af { display: grid; gap: 12px; }
.af-card { background: #fff; border-radius: 12px; padding: 16px 20px; }
.af-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 12px 0 12px; border-bottom: 1px solid #e3e8f0; margin: 0 0 4px; }
.af-bar { flex-wrap: nowrap; gap: 6px; }   /* 시도 · 시군구 · 읍면동 · 상호 · 찾기 한 줄(2026-12-01 사용자) */
.af-bar > select.af-in { flex: 1 1 0; min-width: 0; padding: 0 6px; font-size: 13.5px; }
.af-bar .af-dong { flex: 1.3 1 0; min-width: 0; } .af-bar .af-dong-btn { width: 100%; min-width: 0; padding: 0 8px; font-size: 13.5px; }
.af-bar .af-q { flex: 0.9 1 0; min-width: 0; padding: 0 8px; font-size: 13.5px; } .af-bar .af-go { flex: 0 0 auto; padding: 0 14px; }
.af-tabs .af-src { margin-left: auto; font-size: 12.5px; color: #6b7280; white-space: nowrap; } .af-tabs .af-src.warn { color: #b45309; white-space: normal; text-align: right; }
.af-in { height: 36px; border: 1px solid #dfe4ec; border-radius: 8px; padding: 0 10px; font: inherit; font-size: 14px; background: #fff; color: #111827; min-width: 150px; }
.af-in.ph { color: #9aa3b2; }
.af-q { min-width: 160px; }
.af-dong { position: relative; }
.af-dong-btn { display: inline-flex; align-items: center; gap: 6px; width: 230px; text-align: left; cursor: pointer; }
.af-dong-btn.open { border-color: #2b6df3; }
.af-dong-btn .t { flex: 1 1 auto; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.af-dong-btn .n { font-size: 11px; font-weight: 800; color: #2b6df3; background: #eef3ff; border-radius: 999px; padding: 0 6px; }
.af-dong-btn i { font-style: normal; color: #9aa3b2; }
.af-dong-pop { position: absolute; top: 42px; left: 0; z-index: 30; width: 250px; max-height: 340px; overflow-y: auto; background: #fff; border: 1px solid #e3e8f0; border-radius: 10px; box-shadow: 0 8px 24px rgba(15, 23, 42, .16); padding: 8px; }
.af-dong-acts { display: flex; gap: 6px; padding: 2px 2px 8px; margin-bottom: 4px; border-bottom: 1px solid #f0f2f7; }
.af-dong-acts button { height: 26px; padding: 0 10px; border: 1px solid #e3e8f0; border-radius: 999px; background: #f6f7f9; font: inherit; font-size: 12px; font-weight: 700; color: #4b5563; cursor: pointer; }
.af-dong-pop label { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 6px; font-size: 14px; cursor: pointer; }
.af-dong-pop label.on { background: #f3f7ff; }
.af-go { height: 36px; padding: 0 22px; border: 0; border-radius: 8px; background: #1f3a72; color: #fff; font: inherit; font-weight: 700; cursor: pointer; }
.af-go:disabled { opacity: .45; cursor: default; }
.af-ttl { display: none; }   /* 지도보기(새 꼴)에서만 — 떠 있는 판의 제목 */
.af-mapbtn { display: none; }   /* 새 꼴(문서 꼴)에서만 보인다 — 웹 쪽 꾸밈 */
.af-src { margin-left: auto; font-size: 12.5px; color: #6b7280; }
.af-main { position: fixed; left: 0; right: 0; top: var(--af-top, 180px); bottom: 0; z-index: 1; }   /* 지도는 화면 가로 끝까지 꽉 차게(2026-12-01 사용자 '풀스크린'), 목록은 그 위 왼쪽에 떠 있는 판(랭킹지도와 같은 자리) */
.af-map-box { position: relative; height: 100%; overflow: hidden; background: #eef1f6; }
.af-map { position: absolute; inset: 0; }
.af-leg { position: absolute; right: 64px; bottom: 12px; z-index: 5; background: #fff; border: 1px solid #e3e8f0; border-radius: 8px; padding: 6px 10px; font-size: 12.5px; color: #374151; }
.af-leg .st { color: #f5a524; }
.af-side { position: absolute; top: 18px; left: 18px; bottom: 18px; width: 576px; z-index: 6; display: flex; flex-direction: column; min-width: 0; padding-top: 6px; box-shadow: 0 8px 28px rgba(15, 23, 42, .18); }
.af-tabs { display: flex; align-items: center; gap: 4px; border-bottom: 1px solid #e3e8f0; margin: 0 -20px 12px; padding: 0 20px; }
.af-tabs > button { height: 44px; padding: 0 12px; border: 0; border-bottom: 2px solid transparent; border-radius: 0; background: none; font: inherit; font-size: 15px; font-weight: 700; color: #6b7280; cursor: pointer; margin-bottom: -1px; }
.af-tabs > button.on { color: #1f2a44; border-bottom-color: #1f2a44; }
.af-tabs b { margin-left: 5px; color: #2b6df3; font-weight: 800; }
.af-filt { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.af-chip { height: 30px; padding: 0 10px; border: 1px solid #dfe4ec; border-radius: 999px; background: #fff; font: inherit; font-size: 13px; font-weight: 600; color: #4b5563; cursor: pointer; white-space: nowrap; }
.af-chip.on { background: #eef3ff; border-color: #b9cdf7; color: #2b6df3; }
.af-chip.off { margin-left: auto; color: #9aa3b2; cursor: default; }
.af-addbtn { margin-left: auto; height: 32px; padding: 0 12px; border: 1px solid #c9d3e3; border-radius: 8px; background: #fff; font: inherit; font-size: 13px; font-weight: 700; color: #1f3a72; cursor: pointer; white-space: nowrap; }
.af-add { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin: 0 0 10px; padding: 10px; border: 1px solid #e3e8f0; border-radius: 8px; background: #f7f9fc; }
.af-add input { height: 32px; min-width: 0; border: 1px solid #dfe4ec; border-radius: 6px; padding: 0 8px; font: inherit; font-size: 13px; background: #fff; }
.af-add input.w { grid-column: span 3; }
.af-add .go, .af-add .no { height: 32px; border-radius: 6px; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
.af-add .go { grid-column: span 2; border: 0; background: #1f3a72; color: #fff; } .af-add .go:disabled { opacity: .45; cursor: default; }
.af-add .no { border: 1px solid #dfe4ec; background: #fff; color: #4b5563; }
.af-starbtn { margin-left: auto; height: 32px; padding: 0 12px; border: 1px solid #f4d48a; border-radius: 8px; background: #fff8e6; font: inherit; font-size: 13px; font-weight: 700; color: #b45309; cursor: pointer; white-space: nowrap; }
.af-starbtn:disabled { opacity: .5; cursor: default; }
.af-smsbtn { height: 32px; padding: 0 12px; border: 1px solid #b9cdf7; border-radius: 8px; background: #eef3ff; font: inherit; font-size: 13px; font-weight: 700; color: #2b6df3; cursor: pointer; white-space: nowrap; }
.af-smsbtn:disabled { opacity: .5; cursor: default; }
.af-tblwrap { flex: 1 1 auto; min-height: 0; overflow: auto; border: 1px solid #e3e8f0; border-radius: 8px; }
.af-tbl { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 13.5px; }
/* 칸 폭 고정 — 말머리 글 시작 = 내용 글 시작, 칸 사이 간격은 모두 같은 12(좌우 6씩) */
.af-tbl col.w-ck, .af-tbl col.w-st { width: 32px; } .af-tbl col.w-bs { width: 56px; } .af-tbl col.w-ph { width: 106px; } .af-tbl col.w-ad { width: 96px; } .af-tbl col.w-go { width: 64px; } .af-tbl col.w-nm { width: 172px; }
/* 등록업체 왼쪽 칸 — 상호 / 전화(왼) · 주소(오른) / 휴대폰 적는 칸. 지역은 주소에 있어 따로 쓰지 않는다 */
.af-tbl td.nm { vertical-align: top; }
.af-ln { display: flex; justify-content: space-between; gap: 8px; margin: 3px 0 5px; font-size: 12px; color: #6b7280; }
.af-ln .ad { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: right; } .af-ln .ph { flex: none; font-variant-numeric: tabular-nums; }
.af-tbl td.nm .af-memo { width: 100%; box-sizing: border-box; } .af-tbl .af-memo.mob { color: #2b6df3; font-weight: 400; }
.af-tbl td:nth-child(3) b { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.af-tbl td.ad { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.af-tbl th { position: sticky; top: 0; z-index: 1; text-align: left; padding: 8px 6px; background: #f7f9fc; border-bottom: 1px solid #e3e8f0; font-size: 12px; font-weight: 700; color: #6b7280; white-space: nowrap; }
.af-tbl td { padding: 8px 6px; border-bottom: 1px solid #f0f2f7; vertical-align: middle; }
.af-tbl :is(th, td).c { text-align: center; }
.af-tbl :is(th, td) { padding-left: 6px !important; padding-right: 6px !important; }
.af-tbl td b { font-weight: 700; }
.af-tbl td small { display: block; font-size: 12px; color: #6b7280; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.af-tbl tr { cursor: pointer; }
.af-tbl tr:hover td { background: #f7faff; }
.af-tbl tr.fav td { background: #fffbf0; }
.af-tbl tr.focus td { box-shadow: inset 0 -2px 0 #2b6df3; }
.af-tbl .ph { white-space: nowrap; font-variant-numeric: tabular-nums; }
.af-tbl .mob { color: #2b6df3; font-weight: 400; }   /* 휴대폰 — 파랑, 굵기 없음(2026-12-01 사용자) */
.af-tbl td.bs { font-size: 13px; color: #374151; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .af-tbl .dim { color: #c0c6d0; }
.af-st { display: block; font-style: normal; font-size: 11px; font-weight: 700; color: #c92a2a; }
.af-tbl .af-memo.mobin { font-variant-numeric: tabular-nums; }
.af-tbl .ad { font-size: 12.5px; color: #4b5563; }
.af-star { border: 0; background: none; font-size: 17px; line-height: 1; color: #c9ced8; cursor: pointer; padding: 2px; }
.af-star.on { color: #f5a524; }
.af-tbl td.go { white-space: nowrap; }
/* 출발 = 내 위치 — 임장경로 [내위치]처럼. 찾으면 파랑, 못 찾으면 회색(눌러서 다시) */
.af-loc { height: 22px; padding: 0 6px; border: 1px solid #dde3ee; border-radius: 5px; background: #fff; font: inherit; font-size: 11px; font-weight: 700; color: #6b7280; cursor: pointer; white-space: nowrap; }
.af-loc.ok { border-color: #b9cdf7; background: #eef3ff; color: #2b6df3; } .af-loc.denied, .af-loc.fail { color: #b45309; }
/* 바로가기 칩 — 건물랭킹 N · P 칩과 같은 꼴(22px 네모, N 초록) */
.af-tbl .ab { width: 22px; height: 22px; margin: 0 2px; border: 1px solid #dde3ee; border-radius: 5px; background: #fff; display: inline-grid; place-items: center; font-size: 11px; font-weight: 800; text-decoration: none; }
.af-tbl .ab.n { color: #03a94d; } .af-tbl .ab.k { color: #c48a00; } .af-tbl .ab:hover { border-color: #2b6df3; }
.af-tbl td.fv { vertical-align: top; } .af-fv { display: grid; gap: 4px; }
/* 평가 단추 — 친절 · 불친절 / 적극 · 소극 둘 중 하나씩 */
.af-rate { display: flex; align-items: center; gap: 4px; }
.af-ratedd { position: relative; }
.af-rate-trg { display: flex; align-items: center; gap: 6px; width: 100%; height: 30px; padding: 0 8px; border: 1px solid #dfe4ec; border-radius: 6px; background: #fff; font: inherit; font-size: 13px; color: #111827; text-align: left; cursor: pointer; }
.af-rate-trg .t { flex: 1 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; } .af-rate-trg.ph .t { color: #9aa3b2; } .af-rate-trg i { font-style: normal; color: #9aa3b2; } .af-rate-trg.open { border-color: #2b6df3; }
.af-rate-pop { position: fixed; z-index: 60; min-width: 140px; background: #fff; border: 1px solid #e3e8f0; border-radius: 10px; box-shadow: 0 8px 24px rgba(15, 23, 42, .16); padding: 6px; }
.af-rate-pop label { display: flex; align-items: center; gap: 8px; padding: 7px 8px; border-radius: 6px; font-size: 14px; cursor: pointer; } .af-rate-pop label.on { background: #f3f7ff; } .af-rate-pop label:hover { background: #f7f9fc; }
.af-rate button { flex: 1 1 0; min-width: 0; height: 30px; padding: 0 4px; border: 1px solid #dfe4ec; border-radius: 6px; background: #fff; font: inherit; font-size: 12px; font-weight: 700; color: #6b7280; cursor: pointer; white-space: nowrap; }
.af-rate button.on { border-color: #2b6df3; background: #eef3ff; color: #2b6df3; } .af-rate button.on.bad { border-color: #e03131; background: #fdecec; color: #c92a2a; }
.af-rate .sep { width: 1px; height: 18px; background: #e3e8f0; margin: 0 2px; }
.af-memo { width: 100%; height: 30px; border: 1px solid #dfe4ec; border-radius: 6px; padding: 0 8px; font: inherit; font-size: 13px; }
.af-empty { padding: 36px 0 !important; text-align: center; color: #6b7280; }
.af-err { margin: 8px 0 0; font-size: 12.5px; color: #e03131; }
.af-note { margin: 8px 0 0; font-size: 12px; color: #6b7280; }
:global(.af-pin) { font-size: 16px; line-height: 1; cursor: pointer; filter: drop-shadow(0 1px 1px rgba(0, 0, 0, .25)); }
:global(.af-pin.fav) { font-size: 12px; font-weight: 800; white-space: nowrap; background: #fff; border: 2px solid #f5a524; border-radius: 999px; padding: 2px 8px; color: #111827; box-shadow: 0 2px 6px rgba(0, 0, 0, .2); filter: none; }
@media (max-width: 1100px) { .af-main { position: static; } .af-map-box { height: 360px; border-radius: 12px; } .af-side { position: static; width: auto; margin-top: 12px; box-shadow: none; } .af-tblwrap { max-height: 520px; } }
</style>
