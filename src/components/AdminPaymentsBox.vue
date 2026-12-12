<script setup lang="ts">
// 운영 › 결제 내역 조회 · 환불 처리(2026-12-12, docs/결제-토스.md 3-8) — 같은 표, 메뉴에 따라 처음 거르기만 다르다.
// 환불 금액은 약관 제13조대로 미리 채우고(refundByRule) 운영자가 고칠 수 있다. 실제 취소 · 이용기간 되돌림은 서버가 한다.
import { computed, onMounted, ref } from 'vue';
import AppConfirm from './AppConfirm.vue';
import type { ConfirmBox } from '../services/confirmBox';
import { adminCancelPayment, adminListPayments, BANKS, refundByRule, type AdminPayRow } from '../services/tossPay';

const props = defineProps<{ mode: 'payments' | 'refunds' }>();

const all = ref<AdminPayRow[]>([]);
const loading = ref(false);
const loadErr = ref('');
const load = async () => {
  loading.value = true; loadErr.value = '';
  try { all.value = await adminListPayments(); } catch (e) { loadErr.value = (e as Error).message; } finally { loading.value = false; }
};
onMounted(load);

type Filter = 'all' | 'can' | 'done';
const filter = ref<Filter>(props.mode === 'refunds' ? 'can' : 'all');
const canRefund = (r: AdminPayRow) => ['done', 'partial', 'waiting'].includes(r.status);
const rows = computed(() => all.value.filter((r) => filter.value === 'all' || (filter.value === 'can' ? canRefund(r) : r.status === 'canceled' || r.status === 'partial')));
const sumPaid = computed(() => rows.value.reduce((s, r) => s + (r.status === 'waiting' ? 0 : r.amount - (r.refunded ?? 0)), 0));

const STATUS: Record<string, string> = { done: '결제완료', waiting: '입금대기', partial: '부분환불', canceled: '환불' };
/** 전액 환불은 '환불', 입금 전 가상계좌 발급취소(돌려준 돈 0)는 '발급취소' — 고객 결제관리와 같은 이름 */
const statusOf = (r: { status: string; refunded?: number }) => (r.status === 'canceled' && !(r.refunded ?? 0) ? '발급취소' : STATUS[r.status] ?? r.status);
const won = (n: number) => n.toLocaleString('ko-KR');
const day = (iso?: string | null) => { if (!iso) return '-'; const d = new Date(iso); return `${String(d.getFullYear()).slice(2)}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`; };

// ---- 환불 칸(한 줄씩 펼친다)
const openId = ref('');
const amount = ref(0);
const reason = ref('');
const acct = ref({ bank: '', accountNumber: '', holderName: '' });
const rule = computed(() => { const r = all.value.find((x) => x.order_id === openId.value); return r ? refundByRule(r) : null; });
const cur = computed(() => all.value.find((x) => x.order_id === openId.value) ?? null);
const isVbank = computed(() => /가상계좌/.test(cur.value?.method ?? '') && cur.value?.status !== 'waiting');
const left = (r: AdminPayRow) => r.amount - (r.refunded ?? 0);
const toggle = (r: AdminPayRow) => {
  if (openId.value === r.order_id) { openId.value = ''; return; }
  openId.value = r.order_id;
  amount.value = r.status === 'waiting' ? 0 : refundByRule(r).refund;
  reason.value = '';
  acct.value = { bank: '', accountNumber: '', holderName: '' };
};
const onAmount = (el: HTMLInputElement) => {
  const n = Math.min(Number(el.value.replace(/[^\d]/g, '')) || 0, cur.value ? left(cur.value) : 0);
  amount.value = n;
  const shown = n ? won(n) : '';
  if (el.value !== shown) el.value = shown;
};

const msg = ref('');
let msgTimer = 0;
const flash = (t: string, ms = 3000) => { msg.value = t; window.clearTimeout(msgTimer); msgTimer = window.setTimeout(() => { msg.value = ''; }, ms); };
const busy = ref(false);
const confirmBox = ref<ConfirmBox | null>(null);
const ask = () => {
  const r = cur.value; if (!r) return;
  const waiting = r.status === 'waiting';
  if (!waiting && amount.value <= 0) { flash('환불 금액을 넣어 주세요.'); return; }
  if (isVbank.value && (!acct.value.bank || !acct.value.accountNumber || !acct.value.holderName)) { flash('돌려받을 은행 · 계좌번호 · 예금주를 넣어 주세요.'); return; }
  confirmBox.value = {
    title: waiting ? '가상계좌 발급을 취소할까요?' : `${won(amount.value)}원 환불할까요?`,
    desc: waiting ? `${r.email || r.uid} · ${r.order_name} — 입금 전이라 돈은 오가지 않습니다.` : `${r.email || r.uid} · ${r.order_name} — 토스에서 바로 취소되고, 이 결제로 남은 이용기간이 끝납니다. 되돌릴 수 없습니다.`,
    okLabel: waiting ? '발급취소' : '환불',
    skipKey: '',
    run: async () => {
      busy.value = true;
      try {
        const res = await adminCancelPayment(r.order_id, waiting ? 0 : amount.value, reason.value, isVbank.value ? acct.value : undefined);
        flash(res.status === 'canceled' ? '취소했습니다.' : `부분환불 · 누적 ${won(res.refunded)}원`);
        openId.value = '';
        await load();
      } catch (e) { flash((e as Error).message || '환불하지 못했습니다.', 6000); } finally { busy.value = false; }
    },
  };
};
</script>

<template>
  <section class="adb-card apy">
    <div class="apy-tools">
      <div class="apy-seg" role="tablist">
        <button type="button" :class="{ on: filter === 'all' }" @click="filter = 'all'">전체</button>
        <button type="button" :class="{ on: filter === 'can' }" @click="filter = 'can'">환불가능</button>
        <button type="button" :class="{ on: filter === 'done' }" @click="filter = 'done'">환불됨</button>
      </div>
      <button type="button" class="apy-reload" :disabled="loading" @click="load">새로고침</button>
      <p class="apy-count"><b>{{ won(rows.length) }}</b>건 · 받은 금액 <b>{{ won(sumPaid) }}</b>원</p>
    </div>
    <p v-if="loadErr" class="apy-err">{{ loadErr }}</p>
    <p v-else-if="!loading && !rows.length" class="apy-empty">결제 내역이 없습니다.</p>
    <div v-else class="apy-wrap">
      <table class="apy-table">
        <thead>
          <tr><th>결제일</th><th class="l">계정</th><th class="l">상품</th><th class="r">결제금액</th><th class="r">환불</th><th>수단</th><th>상태</th><th>이용기간</th><th /></tr>
        </thead>
        <tbody>
          <template v-for="r in rows" :key="r.order_id">
            <tr :class="{ open: openId === r.order_id }">
              <td>{{ day(r.approved_at || r.created_at) }}</td>
              <td class="l"><span class="apy-cut" :data-tip="r.email || r.uid" data-tip-trunc>{{ r.email || r.uid }}</span></td>
              <td class="l">{{ r.order_name }}</td>
              <td class="r">{{ won(r.amount) }}</td>
              <td class="r">{{ r.refunded ? won(r.refunded) : '-' }}</td>
              <td>{{ r.method || '-' }}</td>
              <td><span :class="['apy-chip', r.status]">{{ statusOf(r) }}</span></td>
              <td>{{ r.paid_from && r.status !== 'canceled' ? `${day(r.paid_from)} ~ ${day(r.paid_to)}` : '-' }}</td>
              <td><button v-if="canRefund(r)" type="button" class="apy-act" @click="toggle(r)">{{ openId === r.order_id ? '닫기' : r.status === 'waiting' ? '발급취소' : '환불' }}</button></td>
            </tr>
            <tr v-if="openId === r.order_id" class="apy-panel-row">
              <td colspan="9">
                <div class="apy-panel">
                  <template v-if="r.status !== 'waiting' && rule">
                    <p class="apy-rule">약관 제13조 — 쓴 날 {{ rule.used }}일 / {{ rule.total }}일 · 사용일수 금액 {{ won(rule.usedAmt) }}원 · 위약금 {{ won(rule.penalty) }}원</p>
                    <div class="apy-picks">
                      <button type="button" :class="{ on: amount === rule.refund }" @click="amount = rule.refund">규정대로 {{ won(rule.refund) }}원</button>
                      <button type="button" :class="{ on: amount === left(r) }" @click="amount = left(r)">전액 {{ won(left(r)) }}원</button>
                    </div>
                    <label class="apy-field"><span>환불금액</span><input :value="amount ? won(amount) : ''" inputmode="numeric" placeholder="금액 입력" @input="onAmount($event.target as HTMLInputElement)" /><em>원</em></label>
                  </template>
                  <label class="apy-field"><span>사유</span><input v-model="reason" placeholder="사유 입력" maxlength="200" /></label>
                  <template v-if="isVbank">
                    <label class="apy-field"><span>은행</span>
                      <select v-model="acct.bank"><option value="">은행 선택</option><option v-for="(n, c) in BANKS" :key="c" :value="c">{{ n }}</option></select>
                    </label>
                    <label class="apy-field"><span>계좌번호</span><input v-model="acct.accountNumber" inputmode="numeric" placeholder="계좌번호 입력" /></label>
                    <label class="apy-field"><span>예금주</span><input v-model="acct.holderName" placeholder="예금주 입력" /></label>
                  </template>
                  <button type="button" class="apy-go" :disabled="busy" @click="ask">{{ r.status === 'waiting' ? '발급취소' : '환불하기' }}</button>
                </div>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
    <p class="apy-note">환불하면 토스에서 바로 취소되고, 이 결제로 붙은 이용기간 중 남은 날이 빠집니다. 가상계좌로 받은 돈은 돌려받을 계좌가 있어야 합니다.</p>
    <p v-if="msg" class="apy-toast">{{ msg }}</p>
    <Teleport to="body"><AppConfirm :box="confirmBox" @close="confirmBox = null" /></Teleport>
  </section>
</template>

<style scoped>
.apy { display: grid; gap: 12px; }
.apy-tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.apy-seg { display: inline-flex; border: 1px solid #dde3ee; border-radius: 8px; overflow: hidden; }
.apy-seg button { height: 36px; padding: 0 14px; border: 0; background: #fff; color: #6b7280; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
.apy-seg button.on { background: #eef3ff; color: #2b6df3; box-shadow: inset 0 0 0 1px #2b6df3; }
.apy-reload { height: 38px; padding: 0 14px; border: 1px solid #c9d6f5; border-radius: 8px; background: #fff; color: #2b6df3; font: inherit; font-size: 13px; font-weight: 800; cursor: pointer; }
.apy-count { margin: 0 0 0 auto; font-size: 14px; color: #374151; font-variant-numeric: tabular-nums; }
.apy-count b { color: #2b6df3; }
.apy-err { margin: 0; color: #dc2626; font-size: 14px; }
.apy-empty { margin: 0; padding: 28px 0; text-align: center; font-size: 14px; color: #9aa6c4; }
.apy-wrap { overflow-x: auto; border: 1px solid #e8ebf1; border-radius: 8px; }
.apy-table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
.apy-table th { padding: 10px 8px; background: #f6f8fc; color: #4b5563; font-weight: 700; white-space: nowrap; text-align: center; }
.apy-table td { padding: 9px 8px; border-top: 1px solid #eef1f6; color: #1f2937; text-align: center; white-space: nowrap; }
.apy-table :is(th, td).l { text-align: left; }
.apy-table :is(th, td).r { text-align: right; }
.apy-table tr.open td { background: #f8faff; }
.apy-cut { display: inline-block; max-width: 200px; overflow: hidden; text-overflow: ellipsis; vertical-align: bottom; }
.apy-chip { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: 700; }
.apy-chip.done { background: #e8f7ee; color: #1f9254; }
.apy-chip.waiting { background: #eef3ff; color: #2b6df3; }
.apy-chip.partial { background: #fff3e6; color: #d9641a; }
.apy-chip.canceled { background: #f1f3f7; color: #6b7280; }
.apy-act { height: 28px; padding: 0 10px; border: 1px solid #f5c6c0; border-radius: 6px; background: #fff; color: #e0574a; font: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
.apy-panel-row td { padding: 0; background: #f8faff; text-align: left; }
.apy-panel { display: grid; gap: 8px; padding: 12px 14px 14px; max-width: 560px; }
.apy-rule { margin: 0; font-size: 13px; color: #4b5563; }
.apy-picks { display: flex; gap: 6px; flex-wrap: wrap; }
.apy-picks button { height: 30px; padding: 0 12px; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; color: #4b5563; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
.apy-picks button.on { border-color: #2b6df3; background: #eef3ff; color: #2b6df3; }
.apy-field { display: flex; align-items: center; gap: 8px; }
.apy-field > span { flex: 0 0 72px; font-size: 13px; font-weight: 700; color: #4b5563; }
.apy-field :is(input, select) { flex: 1 1 auto; min-width: 0; height: 34px; padding: 0 10px; border: 1px solid #dde3ee; border-radius: 6px; background: #fff; font: inherit; font-size: 13px; color: #111827; }
.apy-field input[inputmode="numeric"] { text-align: right; }
.apy-field em { font-style: normal; font-size: 13px; color: #4b5563; }
.apy-go { justify-self: start; height: 36px; padding: 0 18px; border: 0; border-radius: 8px; background: #e0574a; color: #fff; font: inherit; font-size: 13px; font-weight: 800; cursor: pointer; }
.apy-go:disabled { opacity: .6; cursor: default; }
.apy-note { margin: 0; padding: 10px 12px; border-radius: 8px; background: #f8faff; font-size: 13px; line-height: 1.6; color: #4b5563; }
.apy-toast { position: fixed; left: 50%; bottom: 28px; transform: translateX(-50%); z-index: 1200; margin: 0; padding: 10px 16px; border-radius: 8px; background: rgba(17, 24, 39, .92); color: #fff; font-size: 14px; }
</style>
