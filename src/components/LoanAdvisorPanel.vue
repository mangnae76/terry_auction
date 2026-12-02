<script setup lang="ts">
// 경매도구 › 대출상담사 찾기(2026-12-01) — 운영진이 올린 목록(DB loanAdvisors/list, 로그인 회원만 읽음)을 검색 · 묶음으로 본다
import { computed, onMounted, ref, watch } from 'vue';
import { loadLoanAdvisors, type LoanAdvisor } from '../services/loanAdvisors';
import { useAuthStore } from '../stores/authStore';
import { formatPhone } from '../utils/phone';
import SmsSendDialog from './SmsSendDialog.vue';
import { loadUserPrefs, saveUserPrefs } from '../services/userPrefsRepository';

const auth = useAuthStore();
const items = ref<LoanAdvisor[]>([]);
const state = ref<'loading' | 'ok' | 'login' | 'err'>('loading');
const q = ref('');
const groupF = ref('');
const load = async () => {
  if (!auth.uid) { state.value = 'login'; return; }
  state.value = 'loading';
  try { items.value = (await loadLoanAdvisors()).items; state.value = 'ok'; } catch { state.value = 'err'; }
};
onMounted(load);
watch(() => auth.uid, load);
// ===== 즐겨찾기 · 메모(2026-12-02 사용자) — 회원마다(userPrefs.loanFavs), 전화번호로 알아본다(운영진이 목록을 다시 올려도 남는다) =====
type Fav = { phone: string; memo?: string };
const digits = (v: string) => String(v ?? '').replace(/\D/g, '');
const favs = ref<Fav[]>([]);
const favMsg = ref('');
const loadFavs = async () => {
  if (!auth.uid) { favs.value = []; return; }
  const p = await loadUserPrefs(auth.uid);
  favs.value = Array.isArray(p?.loanFavs) ? p!.loanFavs.filter((f) => f && digits(f.phone)) : [];
};
onMounted(loadFavs);
watch(() => auth.uid, loadFavs);
const favOf = (d: LoanAdvisor) => favs.value.find((f) => digits(f.phone) === digits(d.phone));
const saveFavs = async (next: Fav[]) => {
  const was = favs.value; favs.value = next;
  if (!auth.uid || !(await saveUserPrefs(auth.uid, { loanFavs: next }))) { favs.value = was; favMsg.value = '저장하지 못했습니다 — 잠시 뒤 다시 눌러 주세요.'; return; }
  favMsg.value = '';
};
const toggleFav = (d: LoanAdvisor) => { void saveFavs(favOf(d) ? favs.value.filter((f) => digits(f.phone) !== digits(d.phone)) : [...favs.value, { phone: digits(d.phone), memo: '' }]); };
const setMemo = (d: LoanAdvisor, v: string) => { const memo = v.trim(); const f = favOf(d); if (!f || (f.memo ?? '') === memo) return; void saveFavs(favs.value.map((x) => (x === f ? { ...x, memo } : x))); };
/** 즐겨찾기만 보기 — 묶음 칩과 같은 줄 맨 앞 */
const onlyFav = ref(false);
const groups = computed(() => { const m = new Map<string, number>(); items.value.forEach((d) => { if (d.group) m.set(d.group, (m.get(d.group) ?? 0) + 1); }); return [...m.entries()]; });
const shown = computed(() => { const t = q.value.trim(); return items.value.filter((d) => (!onlyFav.value || !!favOf(d)) && (!groupF.value || d.group === groupF.value) && (!t || d.name.includes(t) || d.note.includes(t) || (favOf(d)?.memo ?? '').includes(t) || d.phone.includes(t.replace(/\D/g, '') || '@'))); });
const picked = ref<string[]>([]);
const smsTo = ref<Array<{ name: string; phone: string }> | null>(null);
// 중개업체와 같게 — 안 골랐으면 단추는 그대로 두고 안내만
const openSms = () => { if (!picked.value.length) { favMsg.value = '문자 보낼 곳을 왼쪽 네모로 먼저 골라 주세요.'; return; } favMsg.value = ''; smsTo.value = items.value.filter((d) => picked.value.includes(d.phone)).map((d) => ({ name: d.name, phone: d.phone })); };
const copied = ref('');
const copy = async (d: LoanAdvisor) => { try { await navigator.clipboard.writeText(formatPhone(d.phone)); copied.value = d.phone; window.setTimeout(() => { if (copied.value === d.phone) copied.value = ''; }, 1200); } catch { /* 그만 */ } };
</script>

<template>
  <section class="la">
    <div class="la-card">
      <div class="la-bar">
        <h3>대출상담사 찾기<small>경락잔금 · 일반 대출 상담 연락처 · 회원 전용</small></h3>
        <span class="la-right"><input v-model="q" class="la-q" placeholder="이름 · 번호 입력" /><button type="button" class="la-sms" @click="openSms">문자보내기{{ picked.length ? ` ${picked.length}` : '' }}</button></span>
      </div>
      <div class="la-chips">
        <button type="button" :class="['la-chip', { on: !groupF && !onlyFav }]" @click="groupF = ''; onlyFav = false">전체 {{ items.length }}</button>
        <button type="button" :class="['la-chip', 'fav', { on: onlyFav }]" @click="onlyFav = !onlyFav">★ 즐겨찾기 {{ favs.length }}</button>
        <button v-for="[g, n] in (groups.length > 1 ? groups : [])" :key="g" type="button" :class="['la-chip', { on: groupF === g }]" @click="groupF = groupF === g ? '' : g">{{ g }} {{ n }}</button>
      </div>
      <p v-if="favMsg" class="la-msg">{{ favMsg }}</p>
      <p v-if="state === 'login'" class="la-empty">로그인하면 볼 수 있습니다.</p>
      <p v-else-if="state === 'err'" class="la-empty">목록을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.</p>
      <p v-else-if="state === 'loading'" class="la-empty">불러오는 중…</p>
      <div v-else class="la-tbl">
        <table>
          <thead><tr><th class="c"><input type="checkbox" :checked="shown.length > 0 && shown.every((d) => picked.includes(d.phone))" @change="picked = ($event.target as HTMLInputElement).checked ? shown.map((d) => d.phone) : []" /></th><th class="c" /><th class="n">No.</th><th>이름</th><th>전화</th><th>비고</th><th v-if="groups.length > 1">묶음</th><th class="mm">메모</th></tr></thead>
          <tbody>
            <tr v-for="(d, i) in shown" :key="d.phone" :class="{ fav: !!favOf(d) }"><td class="c"><input v-model="picked" type="checkbox" :value="d.phone" /></td>
              <td class="c"><button type="button" :class="['la-star', { on: !!favOf(d) }]" :aria-label="favOf(d) ? '즐겨찾기 빼기' : '즐겨찾기'" :title="favOf(d) ? '즐겨찾기 빼기' : '즐겨찾기'" @click="toggleFav(d)">{{ favOf(d) ? '★' : '☆' }}</button></td><td class="n">{{ i + 1 }}</td><td><b>{{ d.name }}</b></td>
              <td class="ph"><a :href="`tel:${d.phone}`">{{ formatPhone(d.phone) }}</a><button type="button" class="la-copy" @click="copy(d)">{{ copied === d.phone ? '복사됨' : '복사' }}</button></td>
              <td class="nt">{{ d.note }}</td><td v-if="groups.length > 1">{{ d.group }}</td>
              <td class="mm"><input v-if="favOf(d)" class="la-memo" :value="favOf(d)!.memo ?? ''" placeholder="메모 입력" maxlength="80" @change="setMemo(d, ($event.target as HTMLInputElement).value)" @keydown.enter="($event.target as HTMLInputElement).blur()" /><span v-else class="la-dim" title="☆ 를 누르면 메모를 적을 수 있습니다">—</span></td></tr>
            <tr v-if="!shown.length"><td colspan="8" class="la-empty">{{ onlyFav ? '즐겨찾기한 상담사가 없습니다 — 줄의 ☆ 를 눌러 담으세요' : items.length ? '찾는 상담사가 없습니다' : '아직 등록된 상담사가 없습니다' }}</td></tr>
          </tbody>
        </table>
      </div>
      <p class="la-note">· 연락처는 운영진이 확인해 올린 목록입니다. 상담 · 대출 조건은 상담사와 직접 확인해 주세요.</p>
    </div>
    <SmsSendDialog :open="!!smsTo" :to="smsTo ?? []" store-key="loan" @close="smsTo = null" />
  </section>
</template>

<style scoped>
.la-card { background: #fff; border-radius: 12px; padding: 20px 24px; }
.la-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
.la-bar h3 { margin: 0; font-size: 16px; font-weight: 800; }
.la-bar small { margin-left: 8px; font-size: 13px; font-weight: 500; color: #6b7280; }
.la-right { display: flex; gap: 8px; align-items: center; }
.la-sms { height: 36px; padding: 0 14px; border: 1px solid #b9cdf7; border-radius: 8px; background: #eef3ff; font: inherit; font-size: 13px; font-weight: 700; color: #2b6df3; cursor: pointer; white-space: nowrap; }
.la-sms:disabled { opacity: .5; cursor: default; }
.la-tbl :is(th, td).c { width: 34px; text-align: center; }
.la-q { width: 280px; height: 36px; border: 1px solid #dfe4ec; border-radius: 8px; padding: 0 12px; font: inherit; font-size: 14px; }
.la-chips { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.la-chip { height: 30px; padding: 0 11px; border: 1px solid #dfe4ec; border-radius: 999px; background: #fff; font: inherit; font-size: 13px; font-weight: 600; color: #4b5563; cursor: pointer; }
.la-chip.on { background: #eef3ff; border-color: #b9cdf7; color: #2b6df3; }
.la-chip.fav { color: #b7791f; } .la-chip.fav.on { background: #fff8e6; border-color: #f5c66b; color: #b7791f; }   /* 즐겨찾기 칩 — 별과 같은 노랑 */
.la-star { border: 0; background: none; font-size: 17px; line-height: 1; color: #c9ced8; cursor: pointer; padding: 2px; }   /* 중개업체 ☆ 와 같은 꼴 */
.la-star.on { color: #f5a524; }
.la-tbl :is(th, td).mm { width: 260px; }
.la-memo { width: 100%; height: 25px; margin: -2px 0; box-sizing: border-box; border: 1px solid #dfe4ec; border-radius: 6px; padding: 0 8px; font: inherit; font-size: 13px; }
.la-memo:focus { outline: none; border-color: #2b6df3; }
.la-dim { color: #c4c9d4; }
.la-msg { margin: 0 0 8px; font-size: 13px; color: #c2410c; }
.la-tbl { max-height: calc(100vh - 330px); min-height: 300px; overflow: auto; border: 1px solid #e3e8f0; border-radius: 8px; }
.la-tbl table { width: 100%; border-collapse: collapse; font-size: 14px; }
.la-tbl th { position: sticky; top: 0; background: #f7f9fc; text-align: left; padding: 9px 10px; font-size: 12.5px; color: #6b7280; border-bottom: 1px solid #e3e8f0; }
.la-tbl td { padding: 9px 10px; border-bottom: 1px solid #f0f2f7; }
.la-tbl :is(th, td).n { width: 56px; text-align: center; color: #6b7280; font-variant-numeric: tabular-nums; }
.la-tbl .ph { white-space: nowrap; font-variant-numeric: tabular-nums; }
.la-tbl .ph a { color: #15803d; font-weight: 700; text-decoration: none; }
.la-tbl .nt { color: #4b5563; font-size: 13px; }
.la-copy { margin-left: 8px; height: 24px; padding: 0 8px; border: 1px solid #dfe4ec; border-radius: 6px; background: #fff; font: inherit; font-size: 12px; color: #4b5563; cursor: pointer; }
.la-empty { padding: 30px 0; text-align: center; color: #6b7280; }
.la-note { margin: 10px 0 0; font-size: 12px; color: #6b7280; }
</style>
