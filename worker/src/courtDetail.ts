// 대법원 물건상세 1건(2026-12-14) — 물건등록 › 검색에서 '추가'를 누르면 웹이 부른다.
// 법원경매정보 화면이 부르는 것과 같은 길(첫 화면으로 세션 → 상세 JSON)로 그 물건 하나만 읽고, 쓰는 칸 + 사진 2장(전경도 · 개황도)만 돌려준다.
// 같은 물건은 하루 동안 보관본(KV)으로 — 대법원에 다시 묻지 않는다. 대법원이 막거나 오류면 그대로 알린다(우회하지 않는다).
type Env = { TRADE_CACHE?: KVNamespace };
const HOME = 'https://www.courtauction.go.kr/pgj/index.on';
const DETAIL = 'https://www.courtauction.go.kr/pgj/pgj15B/selectAuctnCsSrchRslt.on';
const DAY = 24 * 60 * 60;

const pick = (o: Record<string, unknown> | undefined | null, keys: string[]) => Object.fromEntries(keys.filter((k) => o && o[k] != null && o[k] !== '').map((k) => [k, (o as Record<string, unknown>)[k]]));

export const handleCourtDetail = async (request: Request, env: Env, cors: Record<string, string>): Promise<Response> => {
  const json = (body: unknown, status = 200, extra: Record<string, string> = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors, ...extra } });
  const u = new URL(request.url);
  const cd = u.searchParams.get('cd') ?? ''; const cs = u.searchParams.get('cs') ?? ''; const seq = Number(u.searchParams.get('seq') ?? '1');
  if (!/^B\d{6}$/.test(cd) || !/^\d{14}$/.test(cs) || !(seq >= 1 && seq <= 999)) return json({ error: '사건 값이 맞지 않습니다' }, 400);
  const key = `court-detail2:${cd}:${cs}:${seq}`;   // 2 — 사진을 전경도 1 + 개황도 1 로 바꿨다
  const hit = env.TRADE_CACHE ? await env.TRADE_CACHE.get(key) : null;
  if (hit) return json(hit, 200, { 'X-Cache': 'HIT' });

  const home = await fetch(HOME, { redirect: 'follow' });
  const cookie = ((home.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  const r = await fetch(DETAIL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json;charset=UTF-8', Accept: 'application/json', submissionid: 'mf_wfm_mainFrame_sbm_selectGdsDtlSrchDtlInfo', 'sc-userid': 'NONUSER', Referer: `${HOME}?w2xPath=/pgj/ui/pgj100/PGJ159M00.xml`, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify({ dma_srchGdsDtlSrch: { csNo: cs, cortOfcCd: cd, dspslGdsSeq: seq, pgmId: 'PGJ15AF01', srchInfo: { menuNm: '경매사건검색', sideDvsCd: '2' } } }),
  });
  if (!r.ok) return json({ error: `대법원 응답 ${r.status}` }, 502);
  const j = await r.json().catch(() => null) as { data?: { dma_result?: Record<string, unknown>; ipcheck?: boolean } } | null;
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
    aee: arr(d.aeeWevlMnpntLst).map((x) => ({ text: (x as Record<string, unknown>).aeeWevlMnpntCtt })),
    // 사진 — 전경도(000241, 없으면 감정평가 사진 000245) 1장 + 개황도(000247, 호실 평면) 1장(2026-12-14 사용자 '건물 전체랑 평면도 2장만')
    pics: (() => { const ps = arr(d.csPicLst) as Array<Record<string, unknown>>; const one = (c: string) => ps.find((x) => x.cortAuctnPicDvsCd === c && x.picFile);
      return [one('000241') ?? one('000245'), one('000247')].filter(Boolean).map((x) => ({ kind: x!.cortAuctnPicDvsCd, file: x!.picFile })); })(),
  };
  const body = JSON.stringify(out);
  if (env.TRADE_CACHE) await env.TRADE_CACHE.put(key, body, { expirationTtl: DAY });
  return json(body, 200, { 'X-Cache': 'MISS' });
};
