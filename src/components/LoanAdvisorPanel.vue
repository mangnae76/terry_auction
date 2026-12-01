<script setup lang="ts">
// 통합도구 › 대출상담사 찾기(2026-12-01) — 운영진이 올린 목록(DB loanAdvisors/list, 로그인 회원만 읽음)을 검색 · 묶음으로 본다
import { computed, onMounted, ref, watch } from 'vue';
import { loadLoanAdvisors, type LoanAdvisor } from '../services/loanAdvisors';
import { useAuthStore } from '../stores/authStore';
import { formatPhone } from '../utils/phone';
import SmsSendDialog from './SmsSendDialog.vue';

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
const groups = computed(() => { const m = new Map<string, number>(); items.value.forEach((d) => { if (d.group) m.set(d.group, (m.get(d.group) ?? 0) + 1); }); return [...m.entries()]; });
const shown = computed(() => { const t = q.value.trim(); return items.value.filter((d) => (!groupF.value || d.group === groupF.value) && (!t || d.name.includes(t) || d.note.includes(t) || d.phone.includes(t.replace(/\D/g, '') || '@'))); });
const picked = ref<string[]>([]);
const smsTo = ref<Array<{ name: string; phone: string }> | null>(null);
const openSms = () => { smsTo.value = items.value.filter((d) => picked.value.includes(d.phone)).map((d) => ({ name: d.name, phone: d.phone })); };
const copied = ref('');
const copy = async (d: LoanAdvisor) => { try { await navigator.clipboard.writeText(formatPhone(d.phone)); copied.value = d.phone; window.setTimeout(() => { if (copied.value === d.phone) copied.value = ''; }, 1200); } catch { /* 그만 */ } };
</script>

<template>
  <section class="la">
    <div class="la-card">
      <div class="la-bar">
        <h3>대출상담사 찾기<small>경락잔금 · 일반 대출 상담 연락처 · 회원 전용</small></h3>
        <span class="la-right"><input v-model="q" class="la-q" placeholder="이름 · 비고 · 번호로 찾기" /><button type="button" class="la-sms" :disabled="!picked.length" @click="openSms">문자보내기{{ picked.length ? ` ${picked.length}` : '' }}</button></span>
      </div>
      <div v-if="groups.length > 1" class="la-chips">
        <button type="button" :class="['la-chip', { on: !groupF }]" @click="groupF = ''">전체 {{ items.length }}</button>
        <button v-for="[g, n] in groups" :key="g" type="button" :class="['la-chip', { on: groupF === g }]" @click="groupF = groupF === g ? '' : g">{{ g }} {{ n }}</button>
      </div>
      <p v-if="state === 'login'" class="la-empty">로그인하면 볼 수 있습니다.</p>
      <p v-else-if="state === 'err'" class="la-empty">목록을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.</p>
      <p v-else-if="state === 'loading'" class="la-empty">불러오는 중…</p>
      <div v-else class="la-tbl">
        <table>
          <thead><tr><th class="c"><input type="checkbox" :checked="shown.length > 0 && shown.every((d) => picked.includes(d.phone))" @change="picked = ($event.target as HTMLInputElement).checked ? shown.map((d) => d.phone) : []" /></th><th class="n">No.</th><th>이름</th><th>전화</th><th>비고</th><th v-if="groups.length > 1">묶음</th></tr></thead>
          <tbody>
            <tr v-for="(d, i) in shown" :key="d.phone"><td class="c"><input v-model="picked" type="checkbox" :value="d.phone" /></td><td class="n">{{ i + 1 }}</td><td><b>{{ d.name }}</b></td>
              <td class="ph"><a :href="`tel:${d.phone}`">{{ formatPhone(d.phone) }}</a><button type="button" class="la-copy" @click="copy(d)">{{ copied === d.phone ? '복사됨' : '복사' }}</button></td>
              <td class="nt">{{ d.note }}</td><td v-if="groups.length > 1">{{ d.group }}</td></tr>
            <tr v-if="!shown.length"><td colspan="6" class="la-empty">{{ items.length ? '찾는 상담사가 없습니다' : '아직 등록된 상담사가 없습니다' }}</td></tr>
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
