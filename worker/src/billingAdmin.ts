// 운영 › 결제 내역 · 환불 처리 — 2026-12-12, docs/결제-토스.md 3-8
// 운영자만(서명 확인한 로그인 메일이 adminEmails 또는 DB adminConfig/main.admins). 환불은 토스 취소 API → 표 · 이용기간 되돌림.
import { claimsOf } from './billing';
import { googleToken } from './push';
import { BASE_ADMIN_EMAILS, LEGACY_ADMIN_EMAILS } from '../../src/services/adminEmails';

export interface AdminEnv {
  TOSS_SECRET_KEY?: string;
  SUPABASE_URL?: string;
  SUPABASE_SECRET_KEY?: string;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
}
const FB_PROJECT = 'terryauction-6b374';

const sb = async (env: AdminEnv, path: string, init: RequestInit = {}) => {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: env.SUPABASE_SECRET_KEY ?? '', 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) },
  });
  if (!r.ok) throw new Error(`표 ${r.status} ${(await r.text()).slice(0, 160)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : [];
};

/** 운영자인가 — 기본 계정, 아니면 DB adminConfig/main.admins(문서가 없으면 예전 목록) */
export const isAdmin = async (env: AdminEnv, email: string): Promise<boolean> => {
  if (!email) return false;
  if (BASE_ADMIN_EMAILS.includes(email)) return true;
  try {
    const tok = await googleToken(env);
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${FB_PROJECT}/databases/(default)/documents/adminConfig/main?mask.fieldPaths=admins`, { headers: { Authorization: `Bearer ${tok}` } });
    if (r.status === 404) return LEGACY_ADMIN_EMAILS.includes(email);
    const j = (await r.json()) as { fields?: { admins?: { arrayValue?: { values?: { stringValue?: string }[] } } } };
    return (j.fields?.admins?.arrayValue?.values ?? []).some((v) => String(v.stringValue ?? '').trim().toLowerCase() === email);
  } catch { return false; }
};

interface Row { order_id: string; uid: string; email: string | null; order_name: string; months: number; amount: number; refunded: number; status: string; method: string | null; payment_key: string | null; paid_from: string | null; paid_to: string | null; approved_at: string | null; created_at: string }

const json = (cors: Record<string, string>, data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } });

export const handleBillingAdmin = async (request: Request, env: AdminEnv, cors: Record<string, string>, path: string): Promise<Response> => {
  if (!env.TOSS_SECRET_KEY || !env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return json(cors, { error: '결제 설정이 없습니다' }, 500);
  if (request.method !== 'POST') return json(cors, { error: 'POST 만' }, 405);
  const { email } = await claimsOf(request);
  if (!(await isAdmin(env, email))) return json(cors, { error: '운영자만 볼 수 있습니다' }, 403);
  const b = (await request.json().catch(() => ({}))) as Record<string, any>;
  try {
    // 결제 내역 — 결제 전 주문 · 실패는 뺀다. 최근 것부터 300건
    if (path === '/api-pay-admin-list') {
      const rows = await sb(env, 'payments?status=in.(done,waiting,partial,canceled)&select=order_id,uid,email,order_name,months,amount,refunded,status,method,paid_from,paid_to,approved_at,created_at,canceled_at,cancel_reason,cancel_by&order=created_at.desc&limit=300');
      return json(cors, { ok: true, rows });
    }

    // 환불 — 금액은 운영자가 정한다(화면이 규정대로 계산해 채워 준다). 가상계좌 입금분은 돌려받을 계좌가 있어야 한다
    if (path === '/api-pay-admin-cancel') {
      const orderId = String(b.orderId ?? '');
      const amount = Math.floor(Number(b.amount) || 0);
      const reason = String(b.reason ?? '').trim().slice(0, 200) || '운영자 환불';
      const row = ((await sb(env, `payments?order_id=eq.${encodeURIComponent(orderId)}&select=*`)) as Row[])[0];
      if (!row || !row.payment_key) return json(cors, { error: '결제를 찾지 못했습니다' }, 404);
      if (!['done', 'partial', 'waiting'].includes(row.status)) return json(cors, { error: '환불할 수 없는 상태입니다' }, 400);
      const left = row.amount - (row.refunded ?? 0);
      const waiting = row.status === 'waiting';   // 입금 전 가상계좌 — 금액 없이 발급만 취소
      if (!waiting && (amount <= 0 || amount > left)) return json(cors, { error: `환불 금액은 1 ~ ${left.toLocaleString('ko-KR')}원` }, 400);
      const body: Record<string, unknown> = { cancelReason: reason };
      if (!waiting && amount < left) body.cancelAmount = amount;
      if (!waiting && /가상계좌/.test(row.method ?? '')) {
        const a = b.refundAccount ?? {};
        if (!a.bank || !a.accountNumber || !a.holderName) return json(cors, { error: '가상계좌는 돌려받을 은행 · 계좌번호 · 예금주가 필요합니다' }, 400);
        body.refundReceiveAccount = { bank: String(a.bank), accountNumber: String(a.accountNumber).replace(/\D/g, ''), holderName: String(a.holderName) };
      }
      const r = await fetch(`https://api.tosspayments.com/v1/payments/${encodeURIComponent(row.payment_key)}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Basic ${btoa(`${env.TOSS_SECRET_KEY}:`)}`, 'Content-Type': 'application/json', 'Idempotency-Key': `${orderId}-${row.refunded ?? 0}-${amount}` },
        body: JSON.stringify(body),
      });
      const t = (await r.json()) as Record<string, any>;
      if (!r.ok) return json(cors, { error: t.message ?? '토스 취소 실패', code: t.code }, 400);

      const now = new Date();
      const refunded = waiting ? 0 : (row.refunded ?? 0) + amount;
      const status = waiting || refunded >= row.amount ? 'canceled' : 'partial';
      await sb(env, `payments?order_id=eq.${encodeURIComponent(orderId)}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ status, refunded, canceled_at: now.toISOString(), cancel_reason: reason, cancel_by: email, updated_at: now.toISOString() }),
      });
      // 이용기간 되돌리기 — 이 결제로 붙은 기간 중 아직 안 쓴 만큼을 뺀다(뒤에 이어 붙은 결제가 있으면 그것도 그만큼 당겨진다)
      let paidUntil: string | null = null;
      if (!waiting && row.paid_from && row.paid_to) {
        const from = Math.max(now.getTime(), new Date(row.paid_from).getTime());
        const remove = Math.max(0, new Date(row.paid_to).getTime() - from);
        const ent = ((await sb(env, `entitlements?uid=eq.${encodeURIComponent(row.uid)}&select=paid_until`)) as { paid_until: string | null }[])[0];
        if (ent?.paid_until && remove > 0) {
          paidUntil = new Date(Math.max(now.getTime(), new Date(ent.paid_until).getTime() - remove)).toISOString();
          await sb(env, `entitlements?uid=eq.${encodeURIComponent(row.uid)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ paid_until: paidUntil, updated_at: now.toISOString() }) });
          await sb(env, `payments?order_id=eq.${encodeURIComponent(orderId)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ paid_to: new Date(Math.max(new Date(row.paid_from).getTime(), now.getTime())).toISOString() }) });
          // 뒤에 이어 붙은 결제(이 결제가 끝난 뒤 시작)는 뺀 만큼 앞으로 당겨 적는다 — 표의 이용기간이 실제 이용권과 맞게
          const later = (await sb(env, `payments?uid=eq.${encodeURIComponent(row.uid)}&status=in.(done,partial)&order_id=neq.${encodeURIComponent(orderId)}&paid_from=gte.${encodeURIComponent(new Date(new Date(row.paid_to).getTime() - 60_000).toISOString())}&select=order_id,paid_from,paid_to`)) as { order_id: string; paid_from: string; paid_to: string }[];
          for (const l of later) {
            const f = new Date(Math.max(now.getTime(), new Date(l.paid_from).getTime() - remove)).toISOString();
            const t = new Date(Math.max(now.getTime(), new Date(l.paid_to).getTime() - remove)).toISOString();
            await sb(env, `payments?order_id=eq.${encodeURIComponent(l.order_id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ paid_from: f, paid_to: t }) });
          }
        }
      }
      return json(cors, { ok: true, status, refunded, paidUntil });
    }
    return json(cors, { error: 'not found' }, 404);
  } catch (e) {
    return json(cors, { error: String((e as Error).message ?? e).slice(0, 200) }, 500);
  }
};
