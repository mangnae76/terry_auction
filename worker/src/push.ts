// 푸시(FCM) — 2026-12-12, docs/결제-토스.md 4
// 기기 주소(토큰) 등록 · 지우기 · 시험 알림. 보내기는 FCM HTTP v1(서비스 계정 키로 받은 출입증).
// 서비스 계정 키는 wrangler secret FIREBASE_SERVICE_ACCOUNT_JSON 로만, 토큰 표는 SUPABASE_SECRET_KEY 로만.
import { uidOf } from './billing';

export interface PushEnv {
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  SUPABASE_URL?: string;
  SUPABASE_SECRET_KEY?: string;
}

const FB_PROJECT = 'terryauction-6b374';
const SITE = 'https://terryauction-6b374.web.app';

const sb = async (env: PushEnv, path: string, init: RequestInit = {}) => {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: env.SUPABASE_SECRET_KEY ?? '', 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) },
  });
  if (!r.ok) throw new Error(`표 ${r.status} ${(await r.text()).slice(0, 160)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : [];
};

// ---------------------------------------------------------------- 서비스 계정 → 구글 출입증(1시간)
let access: { at: number; token: string } | null = null;
const b64u = (b: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof b === 'string' ? new TextEncoder().encode(b) : b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = ''; bytes.forEach((c) => { s += String.fromCharCode(c); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
/** 비밀값에 json 이 둘 붙어 들어가도(키를 두 번 받아 한꺼번에 넣은 경우) 첫 번째만 읽는다 */
const firstJson = (raw: string): unknown => {
  try { return JSON.parse(raw); } catch { /* 아래 */ }
  let depth = 0; let inStr = false; let esc = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) return JSON.parse(raw.slice(0, i + 1));
  }
  return {};
};
export const googleToken = async (env: PushEnv, scope = 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore'): Promise<string> => {
  if (access && Date.now() - access.at < 50 * 60_000) return access.token;
  const sa = firstJson(env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '{}') as { client_email?: string; private_key?: string };
  if (!sa.client_email || !sa.private_key) throw new Error('서비스 계정 키가 없습니다');
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: sa.client_email, scope, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${body}`));
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${head}.${body}.${b64u(sig)}`,
  });
  const j = (await r.json()) as { access_token?: string; error_description?: string };
  if (!j.access_token) throw new Error(`구글 출입증 실패 ${j.error_description ?? r.status}`);
  access = { at: Date.now(), token: j.access_token };
  return j.access_token;
};

export interface PushMsg { title: string; body: string; link?: string; tag?: string }
/** 한 사람의 모든 기기에 보낸다. 없어진 기기 주소는 표에서 지운다. 보낸 수를 돌려준다 */
export const sendToUid = async (env: PushEnv, uid: string, msg: PushMsg): Promise<number> => {
  const rows = (await sb(env, `push_tokens?uid=eq.${encodeURIComponent(uid)}&select=token`)) as { token: string }[];
  if (!rows.length) return 0;
  const tok = await googleToken(env);
  let sent = 0;
  for (const { token } of rows) {
    // 데이터만 보낸다 — 알림 모양은 기기 쪽(firebase-messaging-sw.js)이 그린다(누르면 link 로)
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${FB_PROJECT}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { token, data: { title: msg.title, body: msg.body, link: msg.link ?? `${SITE}/web`, tag: msg.tag ?? '' }, webpush: { headers: { Urgency: 'high' } } } }),
    });
    if (r.ok) { sent++; continue; }
    const t = await r.text();
    if (r.status === 404 || /UNREGISTERED|registration-token-not-registered/.test(t)) {
      await sb(env, `push_tokens?token=eq.${encodeURIComponent(token)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }).catch(() => null);
    }
  }
  return sent;
};

const json = (cors: Record<string, string>, data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } });

export const handlePush = async (request: Request, env: PushEnv, cors: Record<string, string>, path: string): Promise<Response> => {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return json(cors, { error: '푸시 설정이 없습니다' }, 500);
  if (request.method !== 'POST') return json(cors, { error: 'POST 만' }, 405);
  const uid = await uidOf(request);
  if (!uid) return json(cors, { error: '로그인이 필요합니다' }, 401);
  const b = (await request.json().catch(() => ({}))) as { token?: string; on?: boolean; platform?: string };
  try {
    if (path === '/api-push-register') {
      const token = String(b.token ?? '');
      if (!token || token.length > 4096) return json(cors, { error: '기기 주소가 없습니다' }, 400);
      if (b.on === false) {
        await sb(env, `push_tokens?token=eq.${encodeURIComponent(token)}&uid=eq.${encodeURIComponent(uid)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
        return json(cors, { ok: true, on: false });
      }
      await sb(env, 'push_tokens', {
        method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ token, uid, platform: b.platform === 'android' || b.platform === 'ios' ? b.platform : 'web', ua: (request.headers.get('User-Agent') ?? '').slice(0, 200), updated_at: new Date().toISOString() }),
      });
      return json(cors, { ok: true, on: true });
    }
    if (path === '/api-push-test') {
      if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) return json(cors, { error: '서버에 서비스 계정 키가 아직 없습니다' }, 500);
      const n = await sendToUid(env, uid, { title: '마이턴옥션 시험 알림', body: '이 기기로 알림이 잘 옵니다.', link: `${SITE}/web#/more/mypage`, tag: 'test' });
      return json(cors, { ok: true, sent: n });
    }
    if (path === '/api-push-daily-test') {   // 내 이용권으로 아침 알림을 지금 한 번(날짜 상관없이) — 시험용, 나에게만
      if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) return json(cors, { error: '서버에 서비스 계정 키가 아직 없습니다' }, 500);
      return json(cors, { ok: true, ...(await runDailyPush(env, uid, true)) });
    }
    return json(cors, { error: 'not found' }, 404);
  } catch (e) {
    return json(cors, { error: String((e as Error).message ?? e).slice(0, 200) }, 500);
  }
};

// ---------------------------------------------------------------- 매일 아침 9시(KST) — 이용권 만료 7일 · 1일 전(2026-12-12, 2단계)
const KST = 9 * 3600_000;
const kstDay = (t: number) => Math.floor((t + KST) / 86_400_000);
/** 알림설정에서 끈 사람은 보내지 않는다 — Firestore userPrefs/{uid}.alertPrefs.planExpiry(없으면 켬) */
const planExpiryOn = async (env: PushEnv, uid: string): Promise<boolean> => {
  try {
    const tok = await googleToken(env);
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${FB_PROJECT}/databases/(default)/documents/userPrefs/${encodeURIComponent(uid)}?mask.fieldPaths=alertPrefs`, { headers: { Authorization: `Bearer ${tok}` } });
    if (!r.ok) return true;
    const j = (await r.json()) as { fields?: { alertPrefs?: { mapValue?: { fields?: Record<string, { booleanValue?: boolean }> } } } };
    return j.fields?.alertPrefs?.mapValue?.fields?.planExpiry?.booleanValue !== false;
  } catch { return true; }
};
/** 보낼 사람 고르기 · 보내기. onlyUid 를 주면 그 사람만(시험), force 면 날짜와 상관없이 보낸다 */
export const runDailyPush = async (env: PushEnv, onlyUid?: string, force = false): Promise<{ checked: number; sent: number; who: string[] }> => {
  const now = Date.now();
  const until = new Date(now + 8 * 86_400_000).toISOString();
  const q = onlyUid
    ? `entitlements?uid=eq.${encodeURIComponent(onlyUid)}&select=uid,paid_until`
    : `entitlements?paid_until=gte.${encodeURIComponent(new Date(now).toISOString())}&paid_until=lt.${encodeURIComponent(until)}&select=uid,paid_until`;
  const rows = (await sb(env, q)) as { uid: string; paid_until: string | null }[];
  let sent = 0; const who: string[] = [];
  for (const r of rows) {
    if (!r.paid_until) continue;
    const end = new Date(r.paid_until).getTime();
    const d = kstDay(end) - kstDay(now);
    if (!force && d !== 7 && d !== 1) continue;
    if (!(await planExpiryOn(env, r.uid))) continue;
    const e = new Date(end + KST);
    const ymd = `${e.getUTCFullYear()}.${String(e.getUTCMonth() + 1).padStart(2, '0')}.${String(e.getUTCDate()).padStart(2, '0')}`;
    const n = await sendToUid(env, r.uid, {
      title: d <= 1 ? '이용권이 내일 끝납니다' : `이용권 만료 ${d}일 전`,
      body: `${ymd}까지 · 이어서 결제하면 남은 기간 뒤로 붙습니다.`,
      link: `${SITE}/web#/more/billing`, tag: 'plan-expiry',
    });
    sent += n; if (n) who.push(r.uid.slice(0, 6));
  }
  return { checked: rows.length, sent, who };
};
