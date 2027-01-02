// 대법원 물건상세 1건(2026-12-14) — 물건등록 › 검색에서 '추가'를 누르면 웹이 부른다.
// 법원경매정보 화면이 부르는 것과 같은 길(첫 화면으로 세션 → 상세 JSON)로 그 물건 하나만 읽고, 쓰는 칸 + 사진 3장(건물 전체 · 현관문 · 개황도)만 돌려준다.
// 같은 물건은 하루 동안 보관본(KV)으로 — 대법원에 다시 묻지 않는다. 대법원이 막거나 오류면 그대로 알린다(우회하지 않는다).
type Env = { TRADE_CACHE?: KVNamespace; SUPABASE_URL?: string; SUPABASE_SECRET_KEY?: string };
const HOME = 'https://www.courtauction.go.kr/pgj/index.on';
const DETAIL = 'https://www.courtauction.go.kr/pgj/pgj15B/selectAuctnCsSrchRslt.on';
const CASE = 'https://www.courtauction.go.kr/pgj/pgj15A/selectAuctnCsSrchRslt.on';   // 사건 상세 — 당사자(채권자 · 채무자 · 소유자, 이름은 대법원이 가림)
const DAY = 24 * 60 * 60;
let SESS: { cookie: string; at: number } | null = null;
const C_HOST = 'https://court-card.cache';   // 캐시 API 열쇠 주소(밖으로 나가지 않음)
const cacheOf = () => (caches as unknown as { default: Cache }).default;
const inflightPics = new Map<string, Promise<void>>();   // 이 워커가 살아 있는 동안 대법원 세션

const pick = (o: Record<string, unknown> | undefined | null, keys: string[]) => Object.fromEntries(keys.filter((k) => o && o[k] != null && o[k] !== '').map((k) => [k, (o as Record<string, unknown>)[k]]));

export const handleCourtDetail = async (request: Request, env: Env, cors: Record<string, string>, ctx?: { waitUntil: (p: Promise<unknown>) => void }): Promise<Response> => {
  const json = (body: unknown, status = 200, extra: Record<string, string> = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors, ...extra } });
  const u = new URL(request.url);
  const cd = u.searchParams.get('cd') ?? ''; const cs = u.searchParams.get('cs') ?? ''; const seq = Number(u.searchParams.get('seq') ?? '1');
  if (!/^B\d{6}$/.test(cd) || !/^\d{14}$/.test(cs) || !(seq >= 1 && seq <= 999)) return json({ error: '사건 값이 맞지 않습니다' }, 400);
  const mode = u.searchParams.get('pics') ?? '';
  const asUrl = mode === 'url';   // 매물목록 상세(2026-12-15) — 사진 전부를 따로 저장하고 상세에는 주소만(6MB → 수 KB, 사진은 브라우저가 한 장씩 받아 하루 기억)
  const all = mode === 'all' || asUrl;   // 사진 전부(보기만, 저장 안 함)
  const key = `court-detail5:${cd}:${cs}:${seq}${asUrl ? ':url' : all ? ':all' : ''}`;   // 5 — 당사자(parties) 더함(2026-12-16)   // 4 — 사진을 캐시 API 에(2026-12-15)   // 3 — 사진을 건물 전체 · 현관문 · 개황도로 바꿨다
  const hit = env.TRADE_CACHE ? await env.TRADE_CACHE.get(key) : null;
  if (hit && asUrl) {   // 보관함에 빠졌으면(첫 저장 실패) 이 지역 캐시 사진으로 채운다 — 대법원에 묻지 않음(2026-12-16)
    const fix = (async () => {
      const k = `${cd}/${cs}/${seq}`; if (await sbGet(env, `${k}/detail.json`)) return;
      const n = ((JSON.parse(hit) as { pics?: unknown[] }).pics ?? []).length;
      const bins = await Promise.all(Array.from({ length: n }, async (_, i) => { const c = await cacheOf().match(new Request(`${C_HOST}/pic/${cd}/${cs}/${seq}/${i}`)).catch(() => undefined); return c ? new Uint8Array(await c.arrayBuffer()) : null; }));
      if (bins.some((b) => !b)) return;   // 이 지역 캐시에 다 있을 때만
      const hs = await sbPicsBin(env, cd, cs, bins);
      await sbPut(env, `${k}/ph.json`, JSON.stringify(hs), 'application/json');
      await sbPut(env, `${k}/detail.json`, hit, 'application/json');
    })().catch(() => undefined);
    if (ctx) ctx.waitUntil(fix);
  }
  if (hit) return json(hit, 200, { 'X-Cache': 'HIT' });

  /* 대법원 세션 — 10분 동안 다시 쓴다(첫 화면 왕복 약 1초를 줄임, 2026-12-15 사용자 '상세 불러오기가 너무 느려'). 상세가 비면 새 세션으로 한 번 더 */
  const ask = async (cookie: string) => fetch(DETAIL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json;charset=UTF-8', Accept: 'application/json', submissionid: 'mf_wfm_mainFrame_sbm_selectGdsDtlSrchDtlInfo', 'sc-userid': 'NONUSER', Referer: `${HOME}?w2xPath=/pgj/ui/pgj100/PGJ159M00.xml`, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify({ dma_srchGdsDtlSrch: { csNo: cs, cortOfcCd: cd, dspslGdsSeq: seq, pgmId: 'PGJ15AF01', srchInfo: { menuNm: '경매사건검색', sideDvsCd: '2' } } }),
  });
  const fresh = async () => { const home = await fetch(HOME, { redirect: 'follow' }); const c = ((home.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? []).map((x) => x.split(';')[0]).join('; '); SESS = { cookie: c, at: Date.now() }; if (env.TRADE_CACHE && c) await env.TRADE_CACHE.put('court-sess', JSON.stringify(SESS), { expirationTtl: 600 }).catch(() => undefined); return c; };
  if (!SESS && env.TRADE_CACHE) { try { SESS = JSON.parse((await env.TRADE_CACHE.get('court-sess')) || 'null'); } catch { SESS = null; } }   // 다른 워커가 연 세션도 같이(10분)
  type DJ = { data?: { dma_result?: Record<string, unknown>; ipcheck?: boolean } } | null;
  let r: Response; let j: DJ = null;
  const reuse = SESS && Date.now() - SESS.at < 10 * 60 * 1000 ? SESS.cookie : '';
  let used = reuse || await fresh();
  r = await ask(used);
  if (r.ok) j = await r.json().catch(() => null) as DJ;
  const hollow = (x: DJ) => { const q = x?.data?.dma_result; return !!q && !Object.keys((q.csBaseInfo as Record<string, unknown>) ?? {}).length && !(Array.isArray(q.csPicLst) && q.csPicLst.length); };   // 칸만 있고 속이 빈 상세
  if (reuse && j?.data?.ipcheck !== false && (!r.ok || !j?.data?.dma_result || hollow(j))) { used = await fresh(); r = await ask(used); j = r.ok ? await r.json().catch(() => null) as DJ : null; }
  /* 대법원이 막거나 고장이면 — 보관함에 넣어 둔 상세(사진 주소 포함)로 보여 준다(2026-12-16 사용자 '대법원이 막으면 사진을 못 보잖아') */
  const kept = async () => { if (!asUrl) return null; const sb = await sbGet(env, `${cd}/${cs}/${seq}/detail.json`); return sb ? json(await sb.text(), 200, { 'X-Cache': 'KEPT' }) : null; };
  if (!r.ok) return (await kept()) ?? json({ error: `대법원 응답 ${r.status}` }, 502);
  const d = j?.data?.dma_result;
  if (!d) return (await kept()) ?? json({ error: '대법원 상세가 비었습니다' }, 502);
  /* 빈 껍데기 — 기일 사이 · 취하된 사건은 대법원이 칸만 있고 속이 빈 상세를 준다. 전에 받아 둔 상세 · 사진이 있으면 그것을 보여 주고, 빈 값으로 덮어쓰지 않는다(2026-12-17 사용자 '아까는 보였던 사진이 왜 안 보여') */
  const shell = hollow(j);
  if (shell) { const kp = await kept(); if (kp) return kp; }
  if (j?.data?.ipcheck === false) return (await kept()) ?? json({ error: '대법원이 접근을 막았습니다(ipcheck)' }, 502);
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  /* 당사자(2026-12-16 사용자 '채무자 · 소유자 · 채권자 — 마이 값 없으면 법원 거') — 같은 세션으로 사건 상세 1번. 실패해도 상세는 그대로, 막히면(ipcheck) 더 묻지 않는다 */
  const parties = await (async () => {
    try {
      const pr = await fetch(CASE, { method: 'POST', headers: { 'Content-Type': 'application/json;charset=UTF-8', Accept: 'application/json', submissionid: 'mf_wfm_mainFrame_sbm_selectCsDtlInf', 'sc-userid': 'NONUSER', Referer: `${HOME}?w2xPath=/pgj/ui/pgj100/PGJ159M00.xml`, ...(used ? { Cookie: used } : {}) }, body: JSON.stringify({ dma_srchCsDtlInf: { cortOfcCd: cd, csNo: cs } }) });
      if (!pr.ok) return null;
      const pj = await pr.json().catch(() => null) as { data?: { ipcheck?: boolean; dlt_rletCsIntrpsLst?: Array<{ auctnIntrpsDvsNm?: string; intrpsNm?: string }> } } | null;
      if (!pj?.data || pj.data.ipcheck === false) return null;
      const ls = arr(pj.data.dlt_rletCsIntrpsLst) as Array<{ auctnIntrpsDvsNm?: string; intrpsNm?: string }>;
      const of = (f: (k: string) => boolean) => { const ns = [...new Set(ls.filter((x) => f(String(x.auctnIntrpsDvsNm || '')) && x.intrpsNm).map((x) => String(x.intrpsNm).trim()))]; return ns.length ? ns[0] + (ns.length > 1 ? ` 외 ${ns.length - 1}` : '') : ''; };
      return { creditor: of((k) => k === '채권자'), debtor: of((k) => k === '채무자' || k === '채무자겸소유자'), owner: of((k) => k === '소유자' || k === '채무자겸소유자') };
    } catch { return null; }
  })();
  const out = {
    ...(parties ? { parties } : {}),
    base: pick(d.csBaseInfo as Record<string, unknown>, ['csNm', 'clmAmt', 'csCmdcYmd', 'csRcptYmd', 'cortAuctnJdbnNm', 'jdbnTelno', 'cortOfcNm']),
    dstrt: arr(d.dstrtDemnInfo).map((x) => pick(x as Record<string, unknown>, ['dstrtDemnLstprdYmd'])),
    info: pick(d.dspslGdsDxdyInfo as Record<string, unknown>, ['ndstrcRghCtt', 'sprfcExstcDts', 'gdsSpcfcRmk', 'tprtyRnkHypthcStngDts', 'dspslGdsRmk', 'gdsSpcfcWrtYmd']),
    dxdy: arr(d.gdsDspslDxdyLst).map((x) => pick(x as Record<string, unknown>, ['dxdyYmd', 'dxdyHm', 'auctnDxdyKndCd', 'auctnDxdyRsltCd', 'tsLwsDspslPrc', 'dspslAmt'])),
    land: arr(d.rgltLandLstAll).map((l) => arr(l).map((x) => pick(x as Record<string, unknown>, ['landArDts', 'rgltRateDnmnVal', 'rgltRateNmrtVal']))),
    bld: arr(d.bldSdtrDtlLstAll).map((l) => arr(l).map((x) => pick(x as Record<string, unknown>, ['rletDvsDts', 'bldSdtrDtlDts']))),
    aee: arr(d.aeeWevlMnpntLst).map((x) => ({ text: (x as Record<string, unknown>).aeeWevlMnpntCtt, cd: (x as Record<string, unknown>).aeeWevlMnpntItmCd })),
    remark: (d.dspslGdsDxdyInfo as Record<string, unknown> | undefined)?.dspslGdsRmk ?? null,
    // 사진 3장(2026-12-14 사용자) — 전경도(000241, 현황조사 사진)는 첫 장이 건물 전체 · 마지막 장이 호실 현관문(인천 505888 · 평택 3825 · 천호 57705 모두 같음).
    // ① 건물 전체 = 전경도 첫 장(없으면 감정평가 사진 000245 첫 장) ② 현관문 = 전경도 마지막 장(2장 이상일 때) ③ 개황도(000247, 호실 평면 → 평면도 칸)
    pics: all ? (arr(d.csPicLst) as Array<Record<string, unknown>>).filter((x) => x.picFile).map((x) => ({ kind: ({ '000241': 'whole', '000244': 'map', '000245': 'appr', '000247': 'plan' } as Record<string, string>)[String(x.cortAuctnPicDvsCd)] ?? 'etc', file: x.picFile })) : (() => {
      const ps = (arr(d.csPicLst) as Array<Record<string, unknown>>).filter((x) => x.picFile);
      const of = (c: string) => ps.filter((x) => x.cortAuctnPicDvsCd === c);
      const front = of('000241'); const plan = of('000247');
      const out: Array<{ kind: string; file: unknown }> = [];
      const whole = front[0] ?? of('000245')[0]; if (whole) out.push({ kind: 'whole', file: whole.picFile });
      if (front.length >= 2) out.push({ kind: 'door', file: front[front.length - 1].picFile });
      if (plan[0]) out.push({ kind: 'plan', file: plan[0].picFile });
      return out;
    })(),
  };
  if (asUrl) {   // 사진은 한 장씩 KV 에(하루), 상세에는 주소만
    const base = `${u.origin}/api-court-pic?cd=${cd}&cs=${cs}&seq=${seq}&i=`;
    const ps = (out.pics as Array<{ kind: string; file: unknown }>);
    await Promise.all(ps.map((p, i) => { const bin = Uint8Array.from(atob(String(p.file)), (c) => c.charCodeAt(0)); return cacheOf().put(new Request(`${C_HOST}/pic/${cd}/${cs}/${seq}/${i}`), new Response(bin, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': `public, max-age=${30 * DAY}` } })).catch(() => undefined); }));   // 캐시 API(쓰기 한도 없음) — KV 하루 1,000번 한도에 막혀 상세 사진이 안 나왔다(2026-12-15)
    (out as { pics: unknown }).pics = ps.map((p, i) => ({ kind: p.kind, url: `${base}${i}` }));
    /* 보관함(Supabase court-thumb) — 처음 연 물건은 사진 전부 · 상세를 넣고, 그 뒤로 사진은 대법원에 묻지 않는다. 목록 사진과 같은 곳(p{번호}.jpg)에 한 번만(2026-12-16) */
    const keep = (async () => {
      if (shell) return;   // 빈 껍데기는 스토리지에 남기지 않는다
      const k = `${cd}/${cs}/${seq}`;
      const hs = await sbPics(env, cd, cs, ps);   // 사건 폴더에 없는 사진만 올린다
      await sbPut(env, `${k}/ph.json`, JSON.stringify(hs), 'application/json');
      await sbPut(env, `${k}/detail.json`, JSON.stringify(out), 'application/json');
    })();
    if (shell) await keep.catch(() => undefined); else if (ctx) ctx.waitUntil(keep); else await keep;
  }
  const body = JSON.stringify(out);
  if (env.TRADE_CACHE && !shell) await env.TRADE_CACHE.put(key, body, { expirationTtl: DAY }).catch(() => undefined);
  return json(body, 200, { 'X-Cache': 'MISS' });
};

/** 상세 사진 한 장(2026-12-15) — 상세(pics=url)가 KV 에 넣어 둔 것. 브라우저가 하루 기억한다 */
export const handleCourtPic = async (request: Request, env: Env, cors: Record<string, string>): Promise<Response> => {
  const u = new URL(request.url);
  const cd = u.searchParams.get('cd') ?? ''; const cs = u.searchParams.get('cs') ?? ''; const seq = Number(u.searchParams.get('seq') ?? '1'); const i = Number(u.searchParams.get('i') ?? '-1');
  if (!/^B\d{6}$/.test(cd) || !/^\d{14}$/.test(cs) || !(seq >= 1 && seq <= 999) || !(i >= 0 && i < 200)) return new Response('bad', { status: 400, headers: cors });
  const ck = (j: number) => new Request(`${C_HOST}/pic/${cd}/${cs}/${seq}/${j}`);
  let hit = await cacheOf().match(ck(i)).catch(() => undefined);
  if (!hit) {   // 보관함(2026-12-16) — 대법원에 묻지 않음. 사건 폴더(내용마다 한 장), 없으면 예전 p{번호}.jpg
    const hs = await sbPhOf(env, cd, cs, seq);
    const sb = (hs && hs[i] ? await sbGet(env, `${cd}/${cs}/ph/${hs[i]}`) : null) ?? await sbGet(env, `${cd}/${cs}/${seq}/p${i}.jpg`);
    if (sb) { const t = sb.headers.get('Content-Type') || 'image/jpeg'; const b = await sb.arrayBuffer(); await cacheOf().put(ck(i), new Response(b, { headers: { 'Content-Type': t, 'Cache-Control': `public, max-age=${30 * DAY}` } })).catch(() => undefined); hit = new Response(b, { headers: { 'Content-Type': t } }); }
  }
  if (!hit) {   // 이 지역 보관본에 없음 — 상세를 다시 받아 사진 전부를 이 지역에 남긴다(같은 물건 요청은 하나로, 2026-12-15 사진 404)
    const k = `pics/${cd}/${cs}/${seq}`; let p = inflightPics.get(k);
    if (!p) {
      p = (async () => {
        const sub = new URL(request.url); sub.pathname = '/api-court-detail'; sub.search = `?cd=${cd}&cs=${cs}&seq=${seq}&pics=all`;
        const r = await handleCourtDetail(new Request(sub.toString()), env, {}); if (!r.ok) return;
        const d = await r.json().catch(() => null) as { pics?: Array<{ file?: unknown }> } | null;
        const keep = sbPics(env, cd, cs, d?.pics ?? []).then((hs) => sbPut(env, `${cd}/${cs}/${seq}/ph.json`, JSON.stringify(hs), 'application/json'));   // 보관함에도 — 다음부터는 대법원에 묻지 않는다(캐시와 같이)
        await Promise.all([keep, ...(d?.pics ?? []).map((x, j) => (x.file ? cacheOf().put(ck(j), new Response(Uint8Array.from(atob(String(x.file)), (c) => c.charCodeAt(0)), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': `public, max-age=${30 * DAY}` } })).catch(() => undefined) : undefined))]);
      })().finally(() => inflightPics.delete(k));
      inflightPics.set(k, p);
    }
    await p; hit = await cacheOf().match(ck(i)).catch(() => undefined);
  }
  const type = (hit && hit.headers.get('Content-Type')) || 'image/jpeg';
  const bin = hit ? await hit.arrayBuffer() : env.TRADE_CACHE ? await env.TRADE_CACHE.get(`court-pic:${cd}:${cs}:${seq}:${i}`, 'arrayBuffer') : null;
  if (!bin) return new Response('없음', { status: 404, headers: cors });
  return new Response(bin, { headers: { ...cors, 'Content-Type': type, 'Cache-Control': 'public, max-age=604800' } });
};

/* ===== 목록 카드 — 사진 · 대지 · 특수 글(2026-12-15). KV 는 하루 쓰기 1,000번 한도가 있어(그날 한도를 넘겨 500이 났다) 캐시 API(쓰기 한도 없음)에 둔다.
   물건 하나는 대법원 상세를 한 번만 받아 사진 두 장(감정평가 첫 장 · 전경도 첫 장)과 값(대지 · 특수 글)을 함께 30일 남긴다. 대법원이 막으면 1시간 묻지 않는다(우회하지 않음) ===== */
const cGet = (k: string) => cacheOf().match(new Request(`${C_HOST}/${k}`)).catch(() => undefined);
const cPut = (k: string, body: BodyInit, type: string, days = 30) => cacheOf().put(new Request(`${C_HOST}/${k}`), new Response(body, { headers: { 'Content-Type': type, 'Cache-Control': `public, max-age=${days * DAY}` } })).catch(() => undefined);
let BLOCK_UNTIL = 0; let REASK = 0;
const inflight = new Map<string, Promise<number>>();
/* Supabase 사진 보관함(2026-12-15 사용자 '슈퍼베이스에 넣어') — 버킷 court-thumb(공개 읽기). 한 번 받은 카드 사진 · 값은 전 세계 어디서나 여기서 꺼낸다(캐시 API 는 지역마다 따로) */
const SB_BUCKET = 'court-thumb';
const sbGet = async (env: Env, path: string): Promise<Response | null> => {
  if (!env.SUPABASE_URL) return null;
  const r = await fetch(`${env.SUPABASE_URL}/storage/v1/object/public/${SB_BUCKET}/${path}`).catch(() => null);
  return r && r.ok ? r : null;
};
let sbBucketOk = false;
const sbPut = async (env: Env, path: string, body: BodyInit, type: string): Promise<void> => {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return;
  const up = () => fetch(`${env.SUPABASE_URL}/storage/v1/object/${SB_BUCKET}/${path}`, { method: 'POST', headers: { apikey: env.SUPABASE_SECRET_KEY!, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`, 'Content-Type': type, 'x-upsert': 'true', 'Cache-Control': 'max-age=2592000' }, body }).catch(() => null);
  let r = await up();
  if (r && !r.ok && !sbBucketOk && /bucket/i.test(await r.clone().text().catch(() => ''))) {   // 처음 한 번 — 버킷이 없으면 만든다(공개 읽기)
    await fetch(`${env.SUPABASE_URL}/storage/v1/bucket`, { method: 'POST', headers: { apikey: env.SUPABASE_SECRET_KEY!, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: SB_BUCKET, name: SB_BUCKET, public: true }) }).catch(() => null);
    r = await up();
  }
  if (r && r.ok) sbBucketOk = true;
};
/* 사진은 사건 폴더에 내용마다 한 번만(2026-12-16 사용자 '사건마다 한 번 저장') — {cd}/{cs}/ph/{내용 열쇠}. 같은 사건 물건들이 같은 사진을 받아도 한 장만 남는다.
   물건마다는 사진 순서의 열쇠 목록만 {cd}/{cs}/{seq}/ph.json 에. 새벽 작업이 JPG 를 WebP 로 같은 자리에 갈아 끼운다(압축) */
const b64bin = (f: unknown) => Uint8Array.from(atob(String(f)), (c) => c.charCodeAt(0));
const hashOf = async (b: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest('SHA-1', b))].slice(0, 10).map((x) => x.toString(16).padStart(2, '0')).join('');
const sbList = async (env: Env, prefix: string): Promise<Set<string>> => {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return new Set();
  const r = await fetch(`${env.SUPABASE_URL}/storage/v1/object/list/${SB_BUCKET}`, { method: 'POST', headers: { apikey: env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix, limit: 1000, offset: 0 }) }).catch(() => null);
  const a = r && r.ok ? await r.json().catch(() => []) as Array<{ name: string }> : [];
  return new Set(a.map((x) => x.name));
};
/** 사진 묶음을 사건 폴더에 — 돌려주는 값은 사진마다 열쇠(순서 그대로). only 를 주면 그 번호들만 올린다(열쇠는 전부 계산) */
const sbPicsBin = async (env: Env, cd: string, cs: string, bins: Array<Uint8Array | null>, only?: number[]): Promise<string[]> => {
  const hs = await Promise.all(bins.map((b) => (b && b.byteLength ? hashOf(b) : Promise.resolve(''))));
  const want = hs.map((h, i) => (h && (only == null || only.includes(i)) ? i : -1)).filter((i) => i >= 0);
  if (want.length) {
    const have = await sbList(env, `${cd}/${cs}/ph/`); const put = new Set<string>();
    await Promise.all(want.slice(0, 40).map((i) => { const h = hs[i]; if (have.has(h) || put.has(h)) return undefined; put.add(h); return sbPut(env, `${cd}/${cs}/ph/${h}`, bins[i] as BodyInit, 'image/jpeg'); }));   // 한 번에 40장까지(워커 요청 수 한도) — 나머지는 그 사진을 볼 때
  }
  return hs;
};
const sbPics = (env: Env, cd: string, cs: string, pics: Array<{ file?: unknown }>, only?: number[]) => sbPicsBin(env, cd, cs, pics.map((x) => (x.file ? b64bin(x.file) : null)), only);
/** 보관함에서 사진 한 장 — 물건의 열쇠 목록으로 사건 폴더에서. 예전 보관분(p{번호}.jpg · a.jpg · w.jpg)도 본다 */
const sbPhOf = async (env: Env, cd: string, cs: string, seq: number): Promise<string[] | null> => { const r = await sbGet(env, `${cd}/${cs}/${seq}/ph.json`); if (!r) return null; try { return await r.json() as string[]; } catch { return null; } };
/** 목록 사진 번호 — 주거는 감정평가 첫 장, 상가는 감정평가 마지막 장(없으면 전경도 첫 장) */
const listPicIdx = (pics: Array<{ kind?: string }>) => {
  const ap = pics.map((x, i) => (x.kind === 'appr' ? i : -1)).filter((i) => i >= 0); const wh = pics.findIndex((x) => x.kind === 'whole');
  return { ia: ap.length ? ap[0] : wh, iw: ap.length ? ap[ap.length - 1] : wh };
};
/** 상세를 받아 캐시에 사진 · 값을 남긴다 — 상태 코드(200 · 404 · 503)를 돌려준다 */
const fillCard = (request: Request, env: Env, cd: string, cs: string, seq: number, front = false): Promise<number> => {
  const k = `${cd}/${cs}/${seq}`; const was = inflight.get(`${k}/${front ? 'w' : 'a'}`); if (was) return was;
  const p = (async () => {
    if (Date.now() < BLOCK_UNTIL || (env.TRADE_CACHE && await env.TRADE_CACHE.get('court-block').catch(() => null))) return 503;
    const sub = new URL(request.url); sub.pathname = '/api-court-detail'; sub.search = `?cd=${cd}&cs=${cs}&seq=${seq}&pics=all`;
    const r = await handleCourtDetail(new Request(sub.toString()), env, {});
    if (r.status === 502) { const t = await r.text(); if (/ipcheck|응답 (403|429)/.test(t)) {   // 막힘은 ipcheck · 403 · 429 만(2026-12-16) — 없는 사건 · 잠깐 고장(500)은 그 물건만 실패로, 1시간 전체를 멈추지 않는다
      BLOCK_UNTIL = Date.now() + 3600e3; await env.TRADE_CACHE?.put('court-block', t.slice(0, 80), { expirationTtl: 3600 }).catch(() => undefined); } return 503; }
    if (!r.ok) return 404;
    type L = { rgltRateDnmnVal?: unknown; rgltRateNmrtVal?: unknown };
    let d: { land?: L[][]; info?: Record<string, unknown>; remark?: unknown; pics?: Array<{ kind?: string; file?: unknown }> } = {};
    try { d = await r.json(); } catch { return 404; }
    const uniq = new Map<string, L>(); for (const l of (d.land ?? []).flat()) if (Number(l.rgltRateNmrtVal) > 0) uniq.set(`${l.rgltRateDnmnVal}|${l.rgltRateNmrtVal}`, l);   // 웹 상세와 같은 셈
    const land = Math.round([...uniq.values()].reduce((a, l) => a + (Number(l.rgltRateNmrtVal) || 0), 0) * 10000) / 10000;
    const info = d.info ?? {};
    const txt = [info.gdsSpcfcRmk, info.ndstrcRghCtt, info.sprfcExstcDts, info.tprtyRnkHypthcStngDts, d.remark].filter((v) => v != null && String(v).trim()).map((v) => String(v).replace(/\s+/g, ' ').trim()).join(' / ').slice(0, 2000);
    const pics = d.pics ?? [];
    if (!pics.length && !txt && !land) { await cPut(`none/${k}`, '1', 'text/plain', 1); return 404; }   // 빈 껍데기 — '사진 없음'으로 굳히지 않고 하루 뒤 다시
    const bin = (i: number) => (i >= 0 && pics[i] && pics[i].file ? Uint8Array.from(atob(String(pics[i].file)), (c) => c.charCodeAt(0)) : new Uint8Array(0));
    const { ia, iw } = listPicIdx(pics);   // 주거는 감정평가 첫 장 · 상가는 마지막 장이 건물 전경(2026-12-15 사진 확인)
    const need = front ? iw : ia;   // 목록 사진은 그 물건에 맞는 한 장만 보관함에(2026-12-16 사용자 '목록 사진은 한 장인데 왜 2장') — 상세와 같은 사건 폴더
    const ph = await sbPics(env, cd, cs, pics, need >= 0 ? [need] : []);
    const briefBody = JSON.stringify({ land, txt, pic: pics.length > 0, ia, iw, ph });
    await Promise.all([
      sbPut(env, `${k}/brief.json`, briefBody, 'application/json'),
      sbPut(env, `${k}/ph.json`, JSON.stringify(ph), 'application/json'),
      cPut(`brief/${k}`, briefBody, 'application/json; charset=utf-8'),
      need >= 0 ? cPut(`img2/${k}/${front ? 'w' : 'a'}`, bin(need) as BodyInit, 'image/jpeg') : undefined,   // 사진이 없으면 빈 것을 기억하지 않는다(2026-12-17)
    ]);
    return 200;
  })().finally(() => inflight.delete(`${k}/${front ? 'w' : 'a'}`));
  inflight.set(`${k}/${front ? 'w' : 'a'}`, p); return p;
};
const cardArgs = (request: Request) => { const u = new URL(request.url); const cd = u.searchParams.get('cd') ?? ''; const cs = u.searchParams.get('cs') ?? ''; const seq = Number(u.searchParams.get('seq') ?? '1');
  return /^B\d{6}$/.test(cd) && /^\d{14}$/.test(cs) && seq >= 1 && seq <= 999 ? { cd, cs, seq, front: u.searchParams.get('f') === 'w' } : null; };

/** 목록 카드 사진 한 장 — 건물 전경(감정평가 첫 장), 상가는 f=w 로 전경도 첫 장 */
/* 카드 사진 바꿔 쓰기 — 법원에 올라온 감정평가 첫 장 자체가 잘린 파일인 물건(아래 절반 회색). 값은 법원 사진 목록의 번호.
 * 2027-01-03 사용자 '대표 사진 깨진 채로 나와, 다른 걸로 엎어쳐' — 2026타경504197(경서동 753-2 정원아트빌) → 1번(건물 전경) */
const THUMB_FIX: Record<string, number> = { 'B000240/20260130504197/1': 1 };
export const handleCourtThumb = async (request: Request, env: Env, cors: Record<string, string>): Promise<Response> => {
  const a = cardArgs(request); if (!a) return new Response('bad', { status: 400, headers: cors });
  const fix = THUMB_FIX[`${a.cd}/${a.cs}/${a.seq}`];   // 법원 원본이 깨진 물건 — 다른 장으로(아래 표)
  const key = `img2/${a.cd}/${a.cs}/${a.seq}/${a.front ? "w" : "a"}${fix !== undefined ? `-i${fix}` : ''}`;
  let hit = await cGet(key); if (hit) { const b = await hit.arrayBuffer(); hit = b.byteLength < 8 ? undefined : new Response(b, { headers: { 'Content-Type': hit.headers.get('Content-Type') || 'image/jpeg' } }); }   // 예전에 남은 0바이트 보관본은 버린다
  if (!hit && fix !== undefined) {   // 바꿔 쓰는 물건 — 상세 사진 한 장 길(handleCourtPic)로 받아 30일 보관
    const sub = new URL(request.url); sub.pathname = '/api-court-pic'; sub.search = `?cd=${a.cd}&cs=${a.cs}&seq=${a.seq}&i=${fix}`;
    const r = await handleCourtPic(new Request(sub.toString()), env, {}).catch(() => null);
    if (r && r.ok) { const t = r.headers.get('Content-Type') || 'image/jpeg'; const bin = await r.arrayBuffer(); if (bin.byteLength >= 8) { await cPut(key, bin, t); hit = new Response(bin, { headers: { 'Content-Type': t } }); } }
  }
  if (!hit) {   // Supabase 보관함 — 대법원에 묻지 않음. 사진 번호는 brief 에(상세 사진과 같은 p{번호}.jpg), 예전 보관분은 a.jpg · w.jpg
    const k = `${a.cd}/${a.cs}/${a.seq}`;
    const br = await sbGet(env, `${k}/brief.json`); let idx = -1; let solid = false;
    let ph: string[] = [];
    if (br) { try { const b = await br.json() as { ia?: number; iw?: number; ph?: string[]; land?: number; txt?: string }; solid = !!(b.land || b.txt); idx = Number((a.front ? b.iw : b.ia) ?? -1); ph = b.ph ?? []; } catch { idx = -1; } }
    if (fix !== undefined) idx = fix;
    if (idx < 0) {   // 카드 값이 '사진 없음'이어도 상세에서 받아 둔 사진이 있으면 그것으로(2026-12-17)
      const [dt, hs] = await Promise.all([sbGet(env, `${k}/detail.json`), sbPhOf(env, a.cd, a.cs, a.seq)]);
      if (dt && hs && hs.length) { try { const { ia, iw } = listPicIdx((await dt.json() as { pics?: Array<{ kind?: string }> }).pics ?? []); idx = a.front ? iw : ia; if (idx >= 0) ph = hs; } catch { idx = -1; } }
const no = (age: string) => new Response('없음', { status: 404, headers: { ...cors, 'Cache-Control': age } });
      if (idx < 0 && (solid || await cGet(`none/${k}`))) return no('public, max-age=3600');   // 상세는 왔는데 사진만 없던 물건 · 오늘 이미 물어본 물건
      if (idx < 0 && br) {   // 속이 빈 채 저장된 물건 — 유찰 뒤 다음 기일이 잡히기 전엔 대법원이 사진을 내려놓았다가 기일이 잡히면 다시 올린다. 볼 때 하루 한 번 다시 묻는다(동시에 2건까지, 나머지는 화면이 잠시 뒤 다시 부른다, 2026-12-17 사용자 '빨리 고쳐서 사진 나오게')
        if (REASK >= 2) return no('no-store');
        REASK += 1; try { await fillCard(request, env, a.cd, a.cs, a.seq, a.front); } finally { REASK -= 1; }
        hit = await cGet(key); if (!hit) return no('no-store');
      }
    }
    const sb = (idx >= 0 && ph[idx] ? await sbGet(env, `${a.cd}/${a.cs}/ph/${ph[idx]}`) : null) ?? (idx >= 0 ? await sbGet(env, `${k}/p${idx}.jpg`) : null) ?? await sbGet(env, `${k}/${a.front ? 'w' : 'a'}.jpg`);
    if (sb) { const t = sb.headers.get('Content-Type') || 'image/jpeg'; const bin = await sb.arrayBuffer(); await cPut(key, bin, t); hit = new Response(bin, { headers: { 'Content-Type': t } }); }
  }
  if (!hit) { const st = await fillCard(request, env, a.cd, a.cs, a.seq, a.front); if (st !== 200) return new Response(st === 503 ? '대법원 막힘 — 잠시 뒤' : '없음', { status: st, headers: cors }); hit = await cGet(key); }
  const type = (hit && hit.headers.get('Content-Type')) || 'image/jpeg';
  const bin = hit ? await hit.arrayBuffer() : new ArrayBuffer(0);
  if (bin.byteLength < 8) return new Response('없음', { status: 404, headers: { ...cors, 'Cache-Control': 'public, max-age=3600' } });
  return new Response(bin, { headers: { ...cors, 'Content-Type': /image/.test(type) ? type : 'image/jpeg', 'Cache-Control': 'public, max-age=604800' } });
};

/** 목록 카드 값 — 대지권 면적 · 특수 내용 글(매각물건명세서 비고 등) */
export const handleCourtBrief = async (request: Request, env: Env, cors: Record<string, string>): Promise<Response> => {
  const json = (body: string, status = 200) => new Response(body, { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': status === 200 ? 'public, max-age=86400' : 'no-store', ...cors } });
  const a = cardArgs(request); if (!a) return json('{"error":"bad"}', 400);
  const key = `brief/${a.cd}/${a.cs}/${a.seq}`;
  let hit = await cGet(key);
  if (!hit) { const sb = await sbGet(env, `${a.cd}/${a.cs}/${a.seq}/brief.json`); if (sb) { const t = await sb.text(); await cPut(key, t, 'application/json; charset=utf-8'); return json(t); } }   // Supabase 보관함
  if (!hit) { const st = await fillCard(request, env, a.cd, a.cs, a.seq); if (st !== 200) return json(JSON.stringify({ error: st === 503 ? '대법원 막힘 — 잠시 뒤' : '없음' }), st); hit = await cGet(key); }
  return json(hit ? await hit.text() : '{"land":0,"txt":"","pic":false}');
};

/** 위치정보요약DB 묶음 올리기(2026-12-16 사용자 '전국 넣어') — 이 컴퓨터가 만든 동 묶음(gzip)을 Supabase 보관함 geo-road 로.
 *  비밀값 GEO_LOAD_TOKEN 이 맞을 때만(올리는 사람만 앎). 읽기는 보관함 공개 주소로 */
export const handleGeoPut = async (request: Request, env: Env & { GEO_LOAD_TOKEN?: string }, cors: Record<string, string>): Promise<Response> => {
  const u = new URL(request.url); const name = u.searchParams.get('name') ?? '';
  if (request.method !== 'PUT' || !env.GEO_LOAD_TOKEN || request.headers.get('x-geo-token') !== env.GEO_LOAD_TOKEN) return new Response('no', { status: 403, headers: cors });
  if (!/^(\d{10}|_idx)\.json\.gz$/.test(name) || !env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return new Response('bad', { status: 400, headers: cors });
  const body = await request.arrayBuffer();
  const up = () => fetch(`${env.SUPABASE_URL}/storage/v1/object/geo-road/${name}`, { method: 'POST', headers: { apikey: env.SUPABASE_SECRET_KEY!, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`, 'Content-Type': 'application/gzip', 'x-upsert': 'true', 'Cache-Control': 'max-age=86400' }, body });
  let r = await up();
  if (!r.ok && /bucket/i.test(await r.clone().text().catch(() => ''))) {
    await fetch(`${env.SUPABASE_URL}/storage/v1/bucket`, { method: 'POST', headers: { apikey: env.SUPABASE_SECRET_KEY!, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'geo-road', name: 'geo-road', public: true }) });
    r = await up();
  }
  return new Response(r.ok ? 'ok' : `fail ${r.status} ${(await r.text()).slice(0, 120)}`, { status: r.ok ? 200 : 502, headers: cors });
};
