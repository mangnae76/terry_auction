// 결제(토스페이먼츠) — 2026-12-12, docs/결제-토스.md
// 주문 만들기 · 승인 · 가상계좌 입금 알림. 금액은 늘 서버가 요금표(src/services/billingPlans.ts)로 계산한다.
// 시크릿 키는 wrangler secret TOSS_SECRET_KEY, 표 쓰기는 SUPABASE_SECRET_KEY(service_role)로만.
import { PLANS } from '../../src/services/billingPlans';

export interface BillingEnv {
  TOSS_SECRET_KEY?: string;
  SUPABASE_URL?: string;
  SUPABASE_SECRET_KEY?: string;
}

const FB_PROJECT = 'terryauction-6b374';
const FB_ISS = `https://securetoken.google.com/${FB_PROJECT}`;
const JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const TOSS = 'https://api.tosspayments.com/v1/payments';
const PRODUCT = '마이턴옥션';

// ---------------------------------------------------------------- Firebase 로그인 토큰 확인(서명 · 발급처 · 만료)
let jwkCache: { at: number; keys: Record<string, CryptoKey> } | null = null;
const b64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const jwks = async (): Promise<Record<string, CryptoKey>> => {
  if (jwkCache && Date.now() - jwkCache.at < 3600_000) return jwkCache.keys;
  const r = await fetch(JWK_URL);
  const { keys } = (await r.json()) as { keys: (JsonWebKey & { kid: string })[] };
  const out: Record<string, CryptoKey> = {};
  for (const k of keys) out[k.kid] = await crypto.subtle.importKey('jwk', k, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  jwkCache = { at: Date.now(), keys: out };
  return out;
};
/** 로그인한 사람의 uid — 토큰이 없거나 틀리면 '' */
export const uidOf = async (request: Request): Promise<string> => (await claimsOf(request)).uid;
/** 로그인한 사람 uid · 메일(서명 확인한 토큰에서) */
export const claimsOf = async (request: Request): Promise<{ uid: string; email: string }> => {
  const none = { uid: '', email: '' };
  const tok = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const [h, p, s] = tok.split('.');
  if (!h || !p || !s) return none;
  try {
    const head = JSON.parse(new TextDecoder().decode(b64url(h))) as { kid?: string; alg?: string };
    const body = JSON.parse(new TextDecoder().decode(b64url(p))) as { iss?: string; aud?: string; exp?: number; sub?: string; email?: string; email_verified?: boolean };
    if (head.alg !== 'RS256' || body.iss !== FB_ISS || body.aud !== FB_PROJECT || !body.sub) return none;
    if (!body.exp || body.exp * 1000 < Date.now()) return none;
    const key = (await jwks())[head.kid ?? ''];
    if (!key) return none;
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(s), new TextEncoder().encode(`${h}.${p}`));
    return ok ? { uid: body.sub, email: String(body.email ?? '').trim().toLowerCase() } : none;
  } catch { return none; }
};

// ---------------------------------------------------------------- Supabase 표(service_role)
const sb = async (env: BillingEnv, path: string, init: RequestInit = {}) => {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: env.SUPABASE_SECRET_KEY ?? '', 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) },
  });
  if (!r.ok) throw new Error(`표 ${r.status} ${(await r.text()).slice(0, 160)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : [];
};
interface PayRow { order_id: string; uid: string; plan_key: string; months: number; order_name: string; amount: number; status: string; payment_key?: string }

/** 이용권 늘리기 — 남은 기간이 있으면 그 끝 뒤로 이어 붙인다 */
const extend = async (env: BillingEnv, row: PayRow) => {
  const cur = ((await sb(env, `entitlements?uid=eq.${encodeURIComponent(row.uid)}&select=paid_until`)) as { paid_until: string | null }[])[0];
  const now = new Date();
  const from = cur?.paid_until && new Date(cur.paid_until) > now ? new Date(cur.paid_until) : now;
  const to = new Date(from); to.setMonth(to.getMonth() + row.months);
  await sb(env, 'entitlements', {
    method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ uid: row.uid, paid_until: to.toISOString(), last_order: row.order_id, updated_at: now.toISOString() }),
  });
  await sb(env, `payments?order_id=eq.${encodeURIComponent(row.order_id)}`, {
    method: 'PATCH', headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ paid_from: from.toISOString(), paid_to: to.toISOString(), updated_at: now.toISOString() }),
  });
  return to.toISOString();
};

const toss = async (env: BillingEnv, path: string, body?: unknown) => {
  const r = await fetch(`${TOSS}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Basic ${btoa(`${env.TOSS_SECRET_KEY}:`)}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { ok: r.ok, json: (await r.json()) as Record<string, any> };
};
/** 토스 결제 결과에서 우리 표에 남길 것만 */
const fieldsOf = (p: Record<string, any>) => ({
  method: p.method ?? null,
  payment_key: p.paymentKey ?? null,
  receipt_url: p.receipt?.url ?? null,
  vbank: p.virtualAccount ? { bank: p.virtualAccount.bankCode, account: p.virtualAccount.accountNumber, due: p.virtualAccount.dueDate, holder: p.virtualAccount.customerName } : null,
  approved_at: p.approvedAt ?? null,
  updated_at: new Date().toISOString(),
});

// ---------------------------------------------------------------- 주소 세 개
const json = (cors: Record<string, string>, data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } });

export const handleBilling = async (request: Request, env: BillingEnv, cors: Record<string, string>, path: string): Promise<Response> => {
  if (!env.TOSS_SECRET_KEY || !env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return json(cors, { error: '결제 설정이 없습니다' }, 500);
  if (request.method !== 'POST') return json(cors, { error: 'POST 만' }, 405);
  try {
    // 가상계좌 입금 알림 — 토스가 부른다. 받은 값은 믿지 않고 토스에 다시 물어 확인한다
    if (path === '/api-pay-webhook') {
      const b = (await request.json().catch(() => ({}))) as Record<string, any>;
      const key = b.data?.paymentKey ?? b.paymentKey;
      const orderId = b.data?.orderId ?? b.orderId;
      if (!key || !orderId) return json(cors, { ok: true, skip: 'no key' });
      const t = await toss(env, `/${encodeURIComponent(key)}`);
      if (!t.ok || t.json.orderId !== orderId) return json(cors, { ok: true, skip: 'mismatch' });
      if (t.json.status === 'DONE') {
        const rows = (await sb(env, `payments?order_id=eq.${encodeURIComponent(orderId)}&status=eq.waiting`, {
          method: 'PATCH', body: JSON.stringify({ status: 'done', ...fieldsOf(t.json) }),
        })) as PayRow[];
        if (rows[0]) await extend(env, rows[0]);
      } else if (t.json.status === 'CANCELED' || t.json.status === 'EXPIRED') {
        await sb(env, `payments?order_id=eq.${encodeURIComponent(orderId)}&status=eq.waiting`, {
          method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'canceled', updated_at: new Date().toISOString() }),
        });
      }
      return json(cors, { ok: true });
    }

    const { uid, email } = await claimsOf(request);
    if (!uid) return json(cors, { error: '로그인이 필요합니다' }, 401);
    const b = (await request.json().catch(() => ({}))) as Record<string, any>;

    // 주문 만들기 — 금액 · 상품 이름은 여기서 정한다(화면 값을 쓰지 않는다)
    if (path === '/api-pay-order') {
      const plan = PLANS.find((p) => p.key === b.planKey);
      if (!plan) return json(cors, { error: '없는 상품입니다' }, 400);
      const orderId = `mt${Date.now().toString(36)}${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
      const orderName = `${PRODUCT} ${plan.label}`;
      await sb(env, 'payments', {
        method: 'POST', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ order_id: orderId, uid, email: email || null, plan_key: plan.key, months: plan.months, order_name: orderName, amount: plan.price }),
      });
      return json(cors, { orderId, orderName, amount: plan.price, customerKey: uid });
    }

    // 승인 — 결제창에서 돌아온 값을 우리 주문과 맞춰 본 뒤 토스에 승인 요청
    if (path === '/api-pay-confirm') {
      const { paymentKey, orderId } = b; const amount = Number(b.amount);
      const row = ((await sb(env, `payments?order_id=eq.${encodeURIComponent(String(orderId))}&select=*`)) as PayRow[])[0];
      if (!row || row.uid !== uid) return json(cors, { error: '주문을 찾지 못했습니다' }, 404);
      if (row.amount !== amount) return json(cors, { error: '결제 금액이 주문과 다릅니다' }, 400);
      if (row.status !== 'ready') return json(cors, { ok: true, status: row.status, already: true });
      const t = await toss(env, '/confirm', { paymentKey, orderId, amount });
      if (!t.ok) {
        await sb(env, `payments?order_id=eq.${encodeURIComponent(orderId)}&status=eq.ready`, {
          method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'failed', updated_at: new Date().toISOString() }),
        });
        return json(cors, { error: t.json.message ?? '승인 실패', code: t.json.code }, 400);
      }
      const status = t.json.status === 'DONE' ? 'done' : t.json.status === 'WAITING_FOR_DEPOSIT' ? 'waiting' : 'failed';
      const rows = (await sb(env, `payments?order_id=eq.${encodeURIComponent(orderId)}&status=eq.ready`, {
        method: 'PATCH', body: JSON.stringify({ status, ...fieldsOf(t.json) }),
      })) as PayRow[];
      const paidUntil = status === 'done' && rows[0] ? await extend(env, rows[0]) : null;
      return json(cors, { ok: true, status, paidUntil, orderName: row.order_name, amount: row.amount, vbank: fieldsOf(t.json).vbank });
    }
    return json(cors, { error: 'not found' }, 404);
  } catch (e) {
    return json(cors, { error: String((e as Error).message ?? e).slice(0, 200) }, 500);
  }
};
