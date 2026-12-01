<script setup lang="ts">
// 운영 › 대출상담사 목록(2026-12-01) — 엑셀을 올려 미리 보고 [저장]. 저장하면 통채로 바뀐다(경매도구 › 대출상담사 찾기가 이 목록을 읽는다)
import { onMounted, ref } from 'vue';
import { loadLoanAdvisors, parseLoanAdvisorSheet, saveLoanAdvisors, type LoanAdvisor } from '../services/loanAdvisors';
import { formatPhone } from '../utils/phone';

const items = ref<LoanAdvisor[]>([]);
const updatedAt = ref(0);
const draft = ref<LoanAdvisor[] | null>(null);
const fileName = ref('');
const msg = ref('');
const busy = ref(false);
const load = async () => { try { const r = await loadLoanAdvisors(); items.value = r.items; updatedAt.value = r.updatedAt; } catch (e) { msg.value = `불러오지 못했습니다(${(e as Error).message})`; } };
const onFile = async (e: Event) => {
  const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return;
  msg.value = ''; fileName.value = f.name;
  try { draft.value = await parseLoanAdvisorSheet(await f.arrayBuffer()); if (!draft.value.length) msg.value = '이름 · 전화번호 칸을 찾지 못했습니다(머리 줄에 이름 · 전화번호가 있어야 합니다).'; } catch (er) { msg.value = `읽지 못했습니다(${(er as Error).message})`; draft.value = null; }
  (e.target as HTMLInputElement).value = '';
};
const save = async () => {
  if (!draft.value?.length) return;
  busy.value = true; msg.value = '';
  try { await saveLoanAdvisors(draft.value); items.value = draft.value; draft.value = null; updatedAt.value = Date.now(); msg.value = `저장했습니다 — ${items.value.length}명`; } catch (e) { msg.value = `저장하지 못했습니다(${(e as Error).message})`; } finally { busy.value = false; }
};
const when = (t: number) => (t ? new Date(t).toLocaleString('ko-KR') : '—');
onMounted(load);
</script>

<template>
  <section class="adb-card lab">
    <header class="lab-head">
      <h2>대출상담사 목록<small>지금 {{ items.length.toLocaleString('ko-KR') }}명 · 바꾼 때 {{ when(updatedAt) }}</small></h2>
      <label class="lab-up">엑셀 올리기<input type="file" accept=".xlsx" hidden @change="onFile" /></label>
    </header>
    <p class="lab-note">엑셀 머리 줄에 '이름' · '전화번호'(있으면 '비고') 칸이 있으면 됩니다. 글 한 칸만 있는 줄(예: 일반대출)은 묶음 이름으로 읽습니다. 저장하면 목록이 통째로 바뀝니다. 회원은 경매도구 › 대출상담사 찾기에서 봅니다(로그인 회원만).</p>
    <p v-if="msg" class="lab-msg">{{ msg }}</p>
    <div v-if="draft" class="lab-draft">
      <b>{{ fileName }}</b> — {{ draft.length.toLocaleString('ko-KR') }}명 읽음<span v-if="draft.some((d) => d.group)"> · 묶음 {{ [...new Set(draft.map((d) => d.group).filter(Boolean))].join(' · ') }}</span>
      <button type="button" class="lab-save" :disabled="busy" @click="save">{{ busy ? '저장 중' : '저장하기' }}</button>
      <button type="button" class="lab-cancel" @click="draft = null">취소</button>
    </div>
    <div class="lab-tbl">
      <table>
        <thead><tr><th>묶음</th><th>이름</th><th>전화</th><th>비고</th></tr></thead>
        <tbody>
          <tr v-for="(d, i) in (draft ?? items).slice(0, 300)" :key="i"><td>{{ d.group || '—' }}</td><td>{{ d.name }}</td><td class="ph">{{ formatPhone(d.phone) }}</td><td>{{ d.note }}</td></tr>
          <tr v-if="!(draft ?? items).length"><td colspan="4" class="empty">아직 목록이 없습니다 — 엑셀을 올려 주세요</td></tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.lab-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.lab-head h2 { margin: 0; font-size: 16px; font-weight: 800; }
.lab-head small { margin-left: 8px; font-size: 12.5px; font-weight: 500; color: #6b7280; }
.lab-up { height: 34px; padding: 0 14px; display: inline-flex; align-items: center; border-radius: 8px; background: #1f3a72; color: #fff; font-size: 13px; font-weight: 700; cursor: pointer; }
.lab-note { margin: 10px 0; font-size: 12.5px; color: #6b7280; line-height: 1.6; }
.lab-msg { margin: 0 0 10px; font-size: 13px; color: #b45309; }
.lab-draft { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; padding: 10px 12px; border: 1px solid #f4d48a; border-radius: 8px; background: #fff8e6; font-size: 13px; }
.lab-save { margin-left: auto; height: 32px; padding: 0 14px; border: 0; border-radius: 8px; background: #2b6df3; color: #fff; font: inherit; font-weight: 700; cursor: pointer; }
.lab-cancel { height: 32px; padding: 0 12px; border: 1px solid #dfe4ec; border-radius: 8px; background: #fff; font: inherit; cursor: pointer; }
.lab-tbl { max-height: 520px; overflow: auto; border: 1px solid #e3e8f0; border-radius: 8px; }
.lab-tbl table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
.lab-tbl th { position: sticky; top: 0; background: #f7f9fc; text-align: left; padding: 8px; font-size: 12px; color: #6b7280; border-bottom: 1px solid #e3e8f0; }
.lab-tbl td { padding: 7px 8px; border-bottom: 1px solid #f0f2f7; }
.lab-tbl .ph { font-variant-numeric: tabular-nums; white-space: nowrap; }
.lab-tbl .empty { padding: 30px 0; text-align: center; color: #6b7280; }
</style>
