// 대법원 물건상세 1건(2026-12-14) — 물건등록 › 검색에서 '추가'를 누르면 웹이 부른다.
// 법원경매정보 화면이 부르는 것과 같은 길(첫 화면으로 세션 → 상세 JSON)로 그 물건 하나만 읽고, 쓰는 칸 + 사진 3장(건물 전체 · 현관문 · 개황도)만 돌려준다.
// 같은 물건은 하루 동안 보관본(KV)으로 — 대법원에 다시 묻지 않는다. 대법원이 막거나 오류면 그대로 알린다(우회하지 않는다).
type Env = { TRADE_CACHE?: KVNamespace };
const HOME = 'https://www.courtauction.go.kr/pgj/index.on';
const DETAIL = 'https://www.courtauction.go.kr/pgj/pgj15B/selectAuctnCsSrchRslt.on';
const DAY = 24 * 60 * 60;
let SESS: { cookie: string; at: number } | null = null;   // 이 워커가 살아 있는 동안 대법원 세션

const pick = (o: Record<string, unknown> | undefined | null, keys: string[]) => Object.fromEntries(keys.filter((k) => o && o[k] != null && o[k] !== '').map((k) => [k, (o as Record<string, unknown>)[k]]));

export const handleCourtDetail = async (request: Request, env: Env, cors: Record<string, string>): Promise<Response> => {
  const json = (body: unknown, status = 200, extra: Record<string, string> = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors, ...extra } });
  const u = new URL(request.url);
  const cd = u.searchParams.get('cd') ?? ''; const cs = u.searchParams.get('cs') ?? ''; const seq = Number(u.searchParams.get('seq') ?? '1');
  if (!/^B\d{6}$/.test(cd) || !/^\d{14}$/.test(cs) || !(seq >= 1 && seq <= 999)) return json({ error: '사건 값이 맞지 않습니다' }, 400);
  const mode = u.searchParams.get('pics') ?? '';
  const asUrl = mode === 'url';   // 매물목록 상세(2026-12-15) — 사진 전부를 따로 저장하고 상세에는 주소만(6MB → 수 KB, 사진은 브라우저가 한 장씩 받아 하루 기억)
  const all = mode === 'all' || asUrl;   // 사진 전부(보기만, 저장 안 함)
  const key = `court-detail3:${cd}:${cs}:${seq}${asUrl ? ':url' : all ? ':all' : ''}`;   // 3 — 사진을 건물 전체 · 현관문 · 개황도로 바꿨다
  const hit = env.TRADE_CACHE ? await env.TRADE_CACHE.get(key) : null;
  if (hit) return json(hit, 200, { 'X-Cache': 'HIT' });

  /* 대법원 세션 — 10분 동안 다시 쓴다(첫 화면 왕복 약 1초를 줄임, 2026-12-15 사용자 '상세 불러오기가 너무 느려'). 상세가 비면 새 세션으로 한 번 더 */
  const ask = async (cookie: string) => fetch(DETAIL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json;charset=UTF-8', Accept: 'application/json', submissionid: 'mf_wfm_mainFrame_sbm_selectGdsDtlSrchDtlInfo', 'sc-userid': 'NONUSER', Referer: `${HOME}?w2xPath=/pgj/ui/pgj100/PGJ159M00.xml`, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify({ dma_srchGdsDtlSrch: { csNo: cs, cortOfcCd: cd, dspslGdsSeq: seq, pgmId: 'PGJ15AF01', srchInfo: { menuNm: '경매사건검색', sideDvsCd: '2' } } }),
  });
  const fresh = async () => { const home = await fetch(HOME, { redirect: 'follow' }); const c = ((home.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? []).map((x) => x.split(';')[0]).join('; '); SESS = { cookie: c, at: Date.now() }; if (env.TRADE_CACHE && c) await env.TRADE_CACHE.put('court-sess', JSON.stringify(SESS), { expirationTtl: 600 }); return c; };
  if (!SESS && env.TRADE_CACHE) { try { SESS = JSON.parse((await env.TRADE_CACHE.get('court-sess')) || 'null'); } catch { SESS = null; } }   // 다른 워커가 연 세션도 같이(10분)
  type DJ = { data?: { dma_result?: Record<string, unknown>; ipcheck?: boolean } } | null;
  let r: Response; let j: DJ = null;
  const reuse = SESS && Date.now() - SESS.at < 10 * 60 * 1000 ? SESS.cookie : '';
  r = await ask(reuse || await fresh());
  if (r.ok) j = await r.json().catch(() => null) as DJ;
  if (reuse && (!r.ok || !j?.data?.dma_result)) { r = await ask(await fresh()); j = r.ok ? await r.json().catch(() => null) as DJ : null; }
  if (!r.ok) return json({ error: `대법원 응답 ${r.status}` }, 502);
  const d = j?.data?.dma_result;
  if (!d) return json({ error: '대법원 상세가 비었습니다' }, 502);
  if (j?.data?.ipcheck === false) return json({ error: '대법원이 접근을 막았습니다(ipcheck)' }, 502);
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  const out = {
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
    if (env.TRADE_CACHE) await Promise.all(ps.map((p, i) => { const bin = Uint8Array.from(atob(String(p.file)), (c) => c.charCodeAt(0)); return env.TRADE_CACHE!.put(`court-pic:${cd}:${cs}:${seq}:${i}`, bin, { expirationTtl: DAY }); }));
    (out as { pics: unknown }).pics = env.TRADE_CACHE ? ps.map((p, i) => ({ kind: p.kind, url: `${base}${i}` })) : ps;
  }
  const body = JSON.stringify(out);
  if (env.TRADE_CACHE) await env.TRADE_CACHE.put(key, body, { expirationTtl: DAY });
  return json(body, 200, { 'X-Cache': 'MISS' });
};

/** 상세 사진 한 장(2026-12-15) — 상세(pics=url)가 KV 에 넣어 둔 것. 브라우저가 하루 기억한다 */
export const handleCourtPic = async (request: Request, env: Env, cors: Record<string, string>): Promise<Response> => {
  const u = new URL(request.url);
  const cd = u.searchParams.get('cd') ?? ''; const cs = u.searchParams.get('cs') ?? ''; const seq = Number(u.searchParams.get('seq') ?? '1'); const i = Number(u.searchParams.get('i') ?? '-1');
  if (!/^B\d{6}$/.test(cd) || !/^\d{14}$/.test(cs) || !(seq >= 1 && seq <= 999) || !(i >= 0 && i < 200)) return new Response('bad', { status: 400, headers: cors });
  const bin = env.TRADE_CACHE ? await env.TRADE_CACHE.get(`court-pic:${cd}:${cs}:${seq}:${i}`, 'arrayBuffer') : null;
  if (!bin) return new Response('없음', { status: 404, headers: cors });
  return new Response(bin, { headers: { ...cors, 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' } });
};

/** 목록 카드 사진 한 장(2026-12-15 사용자 '상세는 나오는데 왜 목록이 안 나와') — 건물 전체 사진 첫 장.
 *  한 물건은 대법원에 한 번만 묻는다: 받은 사진(또는 '사진 없음')은 KV 에 30일. 상세 보관본(pics=url)이 있으면 대법원에 묻지 않고 그걸 쓴다.
 *  대법원이 막으면(ipcheck · 응답 오류) 1시간 동안 아무것도 묻지 않고 503 — 우회하지 않는다 */
export const handleCourtThumb = async (request: Request, env: Env, cors: Record<string, string>): Promise<Response> => {
  const u = new URL(request.url);
  const cd = u.searchParams.get('cd') ?? ''; const cs = u.searchParams.get('cs') ?? ''; const seq = Number(u.searchParams.get('seq') ?? '1');
  if (!/^B\d{6}$/.test(cd) || !/^\d{14}$/.test(cs) || !(seq >= 1 && seq <= 999)) return new Response('bad', { status: 400, headers: cors });
  const kv = env.TRADE_CACHE; if (!kv) return new Response('없음', { status: 404, headers: cors });
  const img = (bin: ArrayBuffer) => new Response(bin, { headers: { ...cors, 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=604800' } });
  const none = () => new Response('없음', { status: 404, headers: { ...cors, 'Cache-Control': 'public, max-age=86400' } });
  const tk = `court-thumb2:${cd}:${cs}:${seq}`;   // 2 — 감정평가 사진 첫 장으로 바꿈
  const hit = await kv.get(tk, 'arrayBuffer');
  if (hit) return hit.byteLength > 4 ? img(hit) : none();   // 4바이트 이하 = '사진 없음' 표시
  const pickFrom = async (detail: string | null) => {   // 상세 보관본에서 건물 전체 사진 칸 번호 → KV 사진
    if (!detail) return null;
    let pics: Array<{ kind?: string }> = [];
    try { pics = (JSON.parse(detail) as { pics?: Array<{ kind?: string }> }).pics ?? []; } catch { return null; }
    const ia = pics.findIndex((p) => p.kind === 'appr'); const iw = pics.findIndex((p) => p.kind === 'whole');   // 건물 전경 — 감정평가 사진 첫 장(전경도 첫 장은 주소 표지판일 때가 많다, 2026-12-15 사용자)
    const i = ia >= 0 ? ia : Math.max(0, iw);
    if (!pics.length) return 'none' as const;
    return kv.get(`court-pic:${cd}:${cs}:${seq}:${i}`, 'arrayBuffer');
  };
  let got = await pickFrom(await kv.get(`court-detail3:${cd}:${cs}:${seq}:url`));
  if (!got) {
    if (await kv.get('court-block')) return new Response('대법원 막힘 — 잠시 뒤', { status: 503, headers: cors });
    const sub = new URL(request.url); sub.pathname = '/api-court-detail'; sub.search = `?cd=${cd}&cs=${cs}&seq=${seq}&pics=url`;
    const r = await handleCourtDetail(new Request(sub.toString()), env, {});
    if (r.status === 502) { const t = await r.text(); if (/ipcheck|응답 [45]\d\d/.test(t)) await kv.put('court-block', t.slice(0, 80), { expirationTtl: 3600 }); return new Response(t, { status: 503, headers: cors }); }
    if (!r.ok) return none();
    got = await pickFrom(await r.text());
  }
  if (got === 'none' || !got) { await kv.put(tk, new Uint8Array([0]), { expirationTtl: 30 * DAY }); return none(); }
  await kv.put(tk, got, { expirationTtl: 30 * DAY });
  return img(got);
};

/** 목록 카드 값(2026-12-15 사용자 '목록에 지금 바로 다 나오게') — 대지권 면적 · 특수 내용 글(매각물건명세서 비고 · 인수 권리 등).
 *  상세 보관본(하루)을 쓰고, 없으면 대법원에 한 번 묻는다(사진도 같이 KV 에 남아 /api-court-thumb 가 다시 묻지 않음). 결과는 30일 */
export const handleCourtBrief = async (request: Request, env: Env, cors: Record<string, string>): Promise<Response> => {
  const json = (body: unknown, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': status === 200 ? 'public, max-age=86400' : 'no-store', ...cors } });
  const u = new URL(request.url);
  const cd = u.searchParams.get('cd') ?? ''; const cs = u.searchParams.get('cs') ?? ''; const seq = Number(u.searchParams.get('seq') ?? '1');
  if (!/^B\d{6}$/.test(cd) || !/^\d{14}$/.test(cs) || !(seq >= 1 && seq <= 999)) return json({ error: 'bad' }, 400);
  const kv = env.TRADE_CACHE; if (!kv) return json({ error: 'no kv' }, 500);
  const bk = `court-brief:${cd}:${cs}:${seq}`;
  const hit = await kv.get(bk); if (hit) return json(hit);
  let detail = await kv.get(`court-detail3:${cd}:${cs}:${seq}:url`);
  if (!detail) {
    if (await kv.get('court-block')) return json({ error: '대법원 막힘 — 잠시 뒤' }, 503);
    const sub = new URL(request.url); sub.pathname = '/api-court-detail'; sub.search = `?cd=${cd}&cs=${cs}&seq=${seq}&pics=url`;
    const r = await handleCourtDetail(new Request(sub.toString()), env, {});
    if (r.status === 502) { const t = await r.text(); if (/ipcheck|응답 [45]\d\d/.test(t)) await kv.put('court-block', t.slice(0, 80), { expirationTtl: 3600 }); return json({ error: t.slice(0, 120) }, 503); }
    if (!r.ok) return json({ error: `상세 ${r.status}` }, 502);
    detail = await r.text();
  }
  type L = { rgltRateDnmnVal?: unknown; rgltRateNmrtVal?: unknown };
  let d: { land?: L[][]; info?: Record<string, unknown>; remark?: unknown; pics?: Array<{ kind?: string }> } = {};
  try { d = JSON.parse(detail); } catch { return json({ error: 'parse' }, 502); }
  const uniq = new Map<string, L>(); for (const l of (d.land ?? []).flat()) if (Number(l.rgltRateNmrtVal) > 0) uniq.set(`${l.rgltRateDnmnVal}|${l.rgltRateNmrtVal}`, l);   // 웹 상세와 같은 셈
  const land = Math.round([...uniq.values()].reduce((a, l) => a + (Number(l.rgltRateNmrtVal) || 0), 0) * 10000) / 10000;
  const info = d.info ?? {};
  const txt = [info.gdsSpcfcRmk, info.ndstrcRghCtt, info.sprfcExstcDts, info.tprtyRnkHypthcStngDts, d.remark].filter((v) => v != null && String(v).trim()).map((v) => String(v).replace(/\s+/g, ' ').trim()).join(' / ').slice(0, 2000);
  const body = JSON.stringify({ land, txt, pic: (d.pics ?? []).length > 0 });
  await kv.put(bk, body, { expirationTtl: 30 * DAY });
  return json(body);
};
