// 토스페이먼츠 결제 — 2026-12-12, docs/결제-토스.md
// 화면(BillingBody)은 이 파일만 부른다. 금액은 서버(worker /api-pay-order)가 요금표로 정하고, 승인도 서버가 한다.
// 클라이언트 키는 화면에 드러나도 되는 공개 키. 지금은 토스 문서 예제 키(전자결제 신청 전) — 내 상점 키가 나오면 이 한 줄만 바꾼다.
import { apiPath } from './apiBase';
import { auth } from './firebase';
import { getSupabase } from './supabase';

/** 토스 은행 코드 → 이름(가상계좌 안내 · 환불 계좌 고르기, 흔한 곳만) */
export const BANKS: Record<string, string> = { '06': '국민', '88': '신한', '20': '우리', '81': '하나', '11': '농협', '12': '단위농협', '03': '기업', '90': '카카오뱅크', '92': '토스뱅크', '89': '케이뱅크', '71': '우체국', '45': '새마을', '48': '신협', '07': '수협', '23': 'SC제일', '02': '산업', '31': '대구', '32': '부산', '34': '광주', '35': '제주', '37': '전북', '39': '경남', '50': '저축은행' };
export const bankName = (c?: string) => (c ? BANKS[c] ?? c : '');

export const TOSS_CLIENT_KEY = 'test_gck_docs_Ovk5rk1EwkEbP0W43n07xlzm';
const SDK_URL = 'https://js.tosspayments.com/v2/standard';

/* eslint-disable @typescript-eslint/no-explicit-any */
let sdk: Promise<any> | null = null;
const loadSdk = (): Promise<any> => (sdk ??= new Promise((ok, no) => {
  const w = window as any;
  if (w.TossPayments) return ok(w.TossPayments);
  const s = document.createElement('script');
  s.src = SDK_URL;
  s.onload = () => (w.TossPayments ? ok(w.TossPayments) : no(new Error('결제 모듈을 불러오지 못했습니다')));
  s.onerror = () => { sdk = null; no(new Error('결제 모듈을 불러오지 못했습니다')); };
  document.head.appendChild(s);
}));

const token = async () => (auth?.currentUser ? await auth.currentUser.getIdToken() : '');
const post = async <T>(path: string, body: unknown, needLogin = true): Promise<T> => {
  const t = await token();
  if (needLogin && !t) throw new Error('로그인이 필요합니다');
  const r = await fetch(apiPath(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) },
    body: JSON.stringify(body),
  });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error || `결제 서버 오류 ${r.status}`);
  return j;
};

/** 결제위젯 — 결제수단 · 약관을 그 자리에 그린다. 금액이 바뀌면 setAmount */
export interface PayWidget {
  setAmount(won: number): Promise<void>;
  pay(planKey: string, shownAmount: number): Promise<void>;
  destroy(): void;
}
export const mountPayWidget = async (methodsSel: string, agreeSel: string, won: number): Promise<PayWidget> => {
  const uid = auth?.currentUser?.uid;
  if (!uid) throw new Error('로그인이 필요합니다');
  const TossPayments = await loadSdk();
  const widgets = TossPayments(TOSS_CLIENT_KEY).widgets({ customerKey: uid });
  await widgets.setAmount({ currency: 'KRW', value: won });
  const [methods, agree] = await Promise.all([
    widgets.renderPaymentMethods({ selector: methodsSel, variantKey: 'DEFAULT' }),
    widgets.renderAgreement({ selector: agreeSel, variantKey: 'AGREEMENT' }),
  ]);
  return {
    setAmount: (v) => widgets.setAmount({ currency: 'KRW', value: v }),
    async pay(planKey, shownAmount) {
      const o = await post<{ orderId: string; orderName: string; amount: number }>('/api-pay-order', { planKey });
      if (o.amount !== shownAmount) throw new Error('결제 금액이 바뀌었습니다. 새로고침 뒤 다시 시도해 주세요.');
      await widgets.setAmount({ currency: 'KRW', value: o.amount });
      const back = returnBase();
      await widgets.requestPayment({
        orderId: o.orderId,
        orderName: o.orderName,
        successUrl: back,
        failUrl: back,
        customerEmail: auth?.currentUser?.email ?? undefined,
      });
    },
    destroy() { try { methods?.destroy?.(); agree?.destroy?.(); } catch { /* 그만 */ } },
  };
};

/** 결제창에서 돌아올 주소 — 지금 화면 그대로(토스가 뒤에 paymentKey · orderId · amount 또는 code · message 를 붙인다) */
const returnBase = () => `${location.origin}${location.pathname}${location.hash.replace(/\?.*$/, '')}`;

/** 돌아온 값 읽기 — 토스가 붙인 값은 주소의 ? 뒤에도, # 뒤의 ? 뒤에도 올 수 있어 둘 다 본다 */
export interface PayReturn { ok: boolean; paymentKey?: string; orderId?: string; amount?: number; code?: string; message?: string }
export const readPayReturn = (): PayReturn | null => {
  const q = new URLSearchParams(location.search);
  const hq = new URLSearchParams(location.hash.includes('?') ? location.hash.slice(location.hash.indexOf('?') + 1) : '');
  const get = (k: string) => q.get(k) ?? hq.get(k) ?? undefined;
  const orderId = get('orderId');
  if (!orderId) return null;
  if (get('paymentKey')) return { ok: true, paymentKey: get('paymentKey'), orderId, amount: Number(get('amount')) };
  if (get('code')) return { ok: false, orderId, code: get('code'), message: get('message') };
  return null;
};
/** 돌아온 값을 주소에서 지운다(새로고침해도 두 번 승인하지 않게) */
export const clearPayReturn = () => {
  const keep = new URLSearchParams(location.search);
  ['paymentKey', 'orderId', 'amount', 'paymentType', 'code', 'message'].forEach((k) => keep.delete(k));
  const s = keep.toString();
  history.replaceState(history.state, '', `${location.pathname}${s ? `?${s}` : ''}${location.hash.replace(/\?.*$/, '')}`);
};

export interface ConfirmResult { ok: boolean; status: 'done' | 'waiting' | 'failed'; paidUntil?: string | null; orderName?: string; amount?: number; vbank?: { bank: string; account: string; due: string } | null; already?: boolean }
export const confirmPayment = (r: PayReturn) => post<ConfirmResult>('/api-pay-confirm', { paymentKey: r.paymentKey, orderId: r.orderId, amount: r.amount });

/** 내 이용권 끝나는 때(없으면 null) */
export const loadPaidUntil = async (): Promise<string | null> => {
  const sb = await getSupabase(); const uid = auth?.currentUser?.uid;
  if (!sb || !uid) return null;
  const { data } = await sb.from('entitlements').select('paid_until').eq('uid', uid).maybeSingle();
  return (data?.paid_until as string | undefined) ?? null;
};

export interface PayRecord { refunded?: number; order_id: string; order_name: string; months: number; amount: number; status: string; method: string | null; receipt_url: string | null; paid_from: string | null; paid_to: string | null; approved_at: string | null; created_at: string; vbank: { bank: string; account: string; due: string } | null }
/** 내 결제 내역(결제 전 주문 · 실패는 뺀다) */
export const loadMyPayments = async (): Promise<PayRecord[]> => {
  const sb = await getSupabase(); const uid = auth?.currentUser?.uid;
  if (!sb || !uid) return [];
  const { data } = await sb.from('payments').select('*').eq('uid', uid).in('status', ['done', 'waiting', 'partial', 'canceled']).order('created_at', { ascending: false });
  return (data as PayRecord[] | null) ?? [];
};

// ---------------------------------------------------------------- 운영 › 결제 내역 · 환불(운영자만 — 서버가 메일로 다시 확인한다)
export interface AdminPayRow extends Omit<PayRecord, 'receipt_url' | 'vbank'> { uid: string; email: string | null; refunded: number; canceled_at: string | null; cancel_reason: string | null; cancel_by: string | null }
export const adminListPayments = async (): Promise<AdminPayRow[]> => (await post<{ rows: AdminPayRow[] }>('/api-pay-admin-list', {})).rows ?? [];
export interface RefundAccount { bank: string; accountNumber: string; holderName: string }
export const adminCancelPayment = (orderId: string, amount: number, reason: string, refundAccount?: RefundAccount) =>
  post<{ ok: boolean; status: string; refunded: number; paidUntil: string | null }>('/api-pay-admin-cancel', { orderId, amount, reason, refundAccount });

/** 약관 제13조 환불 금액 — 결제금액 − 사용일수 금액(결제금액 ÷ 전체 날수 × 쓴 날수) − 위약금(쓴 날 1~31일 10%, 넘으면 20%). 10원 아래 버림 */
export const refundByRule = (r: { amount: number; refunded?: number; paid_from: string | null; paid_to: string | null }, now = Date.now()) => {
  const left = r.amount - (r.refunded ?? 0);
  if (!r.paid_from || !r.paid_to) return { used: 0, total: 0, usedAmt: 0, penalty: 0, refund: left };
  const from = new Date(r.paid_from).getTime(); const to = new Date(r.paid_to).getTime();
  const total = Math.max(1, Math.round((to - from) / 86_400_000));
  const used = Math.min(total, Math.max(0, Math.ceil((now - from) / 86_400_000)));
  const usedAmt = Math.round((r.amount * used) / total);
  const penalty = used === 0 ? 0 : Math.round(r.amount * (used <= 31 ? 0.1 : 0.2));
  return { used, total, usedAmt, penalty, refund: Math.max(0, Math.min(left, Math.floor((r.amount - usedAmt - penalty) / 10) * 10)) };
};
