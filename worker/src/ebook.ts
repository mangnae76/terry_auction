// 전자책 파일 — Supabase 스토리지 'ebooks'(비공개) 에 둔다(2026-12-16 사용자 '전자책은 Supabase 로'). 예전엔 Firestore 글 조각(ebookParts).
//  · 올리기 · 지우기: 운영자만(서명 확인한 로그인 메일)
//  · 받기: 로그인한 회원 — 책 글(Firestore ebooks)이 올린 책 · 출시예정 아님 · 무료일 때만 2분짜리 서명 주소를 준다(운영자는 늘)
import { claimsOf } from './billing';
import { isAdmin, type AdminEnv } from './billingAdmin';
import { googleToken } from './push';

const BUCKET = 'ebooks';
const FB_PROJECT = 'terryauction-6b374';
const MAX = 50 * 1024 * 1024;

const json = (cors: Record<string, string>, data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } });
const sbHead = (env: AdminEnv) => ({ apikey: env.SUPABASE_SECRET_KEY ?? '', Authorization: `Bearer ${env.SUPABASE_SECRET_KEY ?? ''}` });
const okPath = (p: string) => /^eb[a-z0-9]{6,30}\/[a-z0-9]{4,20}\.(pdf|epub)$/.test(p);

let bucketReady = false;
const ensureBucket = async (env: AdminEnv) => {
  if (bucketReady) return;
  const r = await fetch(`${env.SUPABASE_URL}/storage/v1/bucket/${BUCKET}`, { headers: sbHead(env) });
  if (r.status !== 200) {
    const c = await fetch(`${env.SUPABASE_URL}/storage/v1/bucket`, { method: 'POST', headers: { ...sbHead(env), 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false, file_size_limit: MAX, allowed_mime_types: ['application/pdf', 'application/epub+zip'] }) });
    if (!c.ok && c.status !== 409) throw new Error(`보관 칸 ${c.status} ${(await c.text()).slice(0, 120)}`);
  }
  bucketReady = true;
};

/** 책 글 — 서비스 계정으로 읽는다(올린 책 · 출시예정 · 값 · 파일 자리) */
const bookOf = async (env: AdminEnv, id: string) => {
  const tok = await googleToken(env as never);
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${FB_PROJECT}/databases/(default)/documents/ebooks/${encodeURIComponent(id)}?mask.fieldPaths=published&mask.fieldPaths=upcoming&mask.fieldPaths=price&mask.fieldPaths=filePath`, { headers: { Authorization: `Bearer ${tok}` } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`책 글 ${r.status}`);
  const f = ((await r.json()) as { fields?: Record<string, Record<string, unknown>> }).fields ?? {};
  const v = (k: string) => (f[k] ? Object.values(f[k])[0] : undefined);
  return { published: v('published') === true, upcoming: v('upcoming') === true, price: Number(v('price') ?? 0) || 0, filePath: String(v('filePath') ?? '') };
};

export const handleEbook = async (request: Request, env: AdminEnv, cors: Record<string, string>, path: string): Promise<Response> => {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return json(cors, { error: '저장소 설정이 없습니다' }, 500);
  if (request.method !== 'POST') return json(cors, { error: 'POST 만' }, 405);
  const { uid, email } = await claimsOf(request);
  if (!uid) return json(cors, { error: '로그인이 필요합니다' }, 401);
  const url = new URL(request.url);
  try {
    if (path === '/api-ebook-up') {   // 몸통 = 파일 그대로, ?book=…&ext=pdf|epub
      if (!(await isAdmin(env, email))) return json(cors, { error: '운영자만 올릴 수 있습니다' }, 403);
      const book = String(url.searchParams.get('book') ?? ''); const ext = url.searchParams.get('ext') === 'epub' ? 'epub' : 'pdf';
      if (!/^eb[a-z0-9]{6,30}$/.test(book)) return json(cors, { error: '책 번호가 이상합니다' }, 400);
      const buf = await request.arrayBuffer();
      if (!buf.byteLength) return json(cors, { error: '빈 파일입니다' }, 400);
      if (buf.byteLength > MAX) return json(cors, { error: '50MB 까지 올릴 수 있습니다' }, 413);
      await ensureBucket(env);
      const p = `${book}/${Date.now().toString(36)}.${ext}`;
      const r = await fetch(`${env.SUPABASE_URL}/storage/v1/object/${BUCKET}/${p}`, { method: 'POST',
        headers: { ...sbHead(env), 'Content-Type': ext === 'epub' ? 'application/epub+zip' : 'application/pdf', 'x-upsert': 'false' }, body: buf });
      if (!r.ok) return json(cors, { error: `올리기 ${r.status} ${(await r.text()).slice(0, 120)}` }, 502);
      return json(cors, { ok: true, path: p, size: buf.byteLength });
    }
    const b = (await request.json().catch(() => ({}))) as { book?: string; path?: string };
    if (path === '/api-ebook-del') {
      if (!(await isAdmin(env, email))) return json(cors, { error: '운영자만 지울 수 있습니다' }, 403);
      const p = String(b.path ?? '');
      if (!okPath(p)) return json(cors, { error: '파일 자리가 이상합니다' }, 400);
      const r = await fetch(`${env.SUPABASE_URL}/storage/v1/object/${BUCKET}`, { method: 'DELETE', headers: { ...sbHead(env), 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [p] }) });
      return json(cors, { ok: r.ok });
    }
    if (path === '/api-ebook-url') {   // 받기 — 2분짜리 서명 주소
      const id = String(b.book ?? '');
      const bk = /^eb[a-z0-9]{6,30}$/.test(id) ? await bookOf(env, id) : null;
      if (!bk) return json(cors, { error: '책을 찾지 못했습니다' }, 404);
      const p = bk.filePath.startsWith('sb:') ? bk.filePath.slice(3) : '';
      if (!okPath(p) || !p.startsWith(`${id}/`)) return json(cors, { error: '이 책은 올린 파일이 없습니다' }, 404);
      if (!(bk.published && !bk.upcoming && bk.price === 0) && !(await isAdmin(env, email))) return json(cors, { error: '아직 받을 수 없는 책입니다' }, 403);
      const r = await fetch(`${env.SUPABASE_URL}/storage/v1/object/sign/${BUCKET}/${p}`, { method: 'POST', headers: { ...sbHead(env), 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 120 }) });
      if (!r.ok) return json(cors, { error: `주소 ${r.status}` }, 502);
      const s = (await r.json()) as { signedURL?: string };
      return json(cors, { ok: true, url: `${env.SUPABASE_URL}/storage/v1${s.signedURL ?? ''}` });
    }
    return json(cors, { error: '없는 주소' }, 404);
  } catch (e) {
    return json(cors, { error: e instanceof Error ? e.message : String(e) }, 500);
  }
};
