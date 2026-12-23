import { handleSocialLogin } from './socialLogin';
import { handleCourtDetail, handleCourtPic, handleCourtThumb, handleCourtBrief, handleGeoPut } from './courtDetail';
import { handleGhRuns, ghDispatch, CRON_JOBS, handleGhCheck, handleGhJobLog } from './github';
import { handleBilling, claimsOf } from './billing';
import { handlePush, runDailyPush } from './push';
import { handleEbook } from './ebook';
import { handleBillingAdmin, isAdmin } from './billingAdmin';

export interface Env {
  KAKAO_REST_API_KEY?: string;
  /** 브이월드 오픈API 인증키 — 공동주택/개별주택 공시가격 조회 (query 의 key 로 붙는다) */
  VWORLD_API_KEY?: string;
  /** 한국수출입은행 현재환율 인증키 — query 의 authkey 로 붙는다 */
  EXIM_API_KEY?: string;
  /** 공공데이터포털(국토부 실거래 · 기상청 등) 인증키 — query 의 serviceKey 로 붙는다.
   *  웹 묶음은 이 키를 싣지 않으므로, 요청에 serviceKey 가 없으면 여기서 붙인다 */
  PUBLIC_DATA_API_KEY?: string;
  ALLOWED_ORIGINS?: string;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  /** 국토부 실거래(RTMS) 응답 저장소 — 같은 요청은 공공데이터까지 가지 않는다(하루 호출 한도 아끼기) */
  TRADE_CACHE?: KVNamespace;
  /** Supabase(순차 이전 1단계, 2026-11-29) — 정상 국토부 달 자료를 공용 캐시 표 cache_docs 에 서버가 적는다(브라우저는 읽기만).
   *  주소는 vars, 비밀 키는 `npx wrangler secret put SUPABASE_SECRET_KEY` 로만. 둘 중 하나라도 없으면 적지 않는다 */
  SUPABASE_URL?: string;
  SUPABASE_SECRET_KEY?: string;
  GITHUB_TOKEN?: string;   // GitHub Actions 읽기 · 시작(2026-12-15)
  /** 토스페이먼츠 시크릿 키(2026-12-12) — `npx wrangler secret put TOSS_SECRET_KEY` 로만. docs/결제-토스.md */
  TOSS_SECRET_KEY?: string;
}

interface Route {
  prefix: string;
  target: string;
  headers?: Record<string, string>;
  /** kakao = Authorization 헤더, vworld = query 의 key, exim = query 의 authkey */
  authKind?: 'kakao' | 'vworld' | 'exim' | 'data';
}

const ROUTES: Route[] = [
  { prefix: '/api-data', target: 'https://apis.data.go.kr', authKind: 'data' },
  { prefix: '/api-onbid', target: 'https://openapi.onbid.co.kr' },
  {
    prefix: '/api-naver-land',
    target: 'https://new.land.naver.com',
    headers: {
      Referer: 'https://new.land.naver.com/',
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
    },
  },
  {
    prefix: '/api-geo',
    target: 'https://nominatim.openstreetmap.org',
    headers: {
      Referer: 'https://terry-auction.workers.dev',
      'User-Agent': 'terry-auction/1.0',
    },
  },
  { prefix: '/api-kakao', target: 'https://dapi.kakao.com', authKind: 'kakao' },
  { prefix: '/api-kakao-navi', target: 'https://apis-navi.kakaomobility.com', authKind: 'kakao' },
  { prefix: '/api-osrm', target: 'https://router.project-osrm.org' },
  { prefix: '/api-vworld', target: 'https://api.vworld.kr', authKind: 'vworld' },
  // 머리글의 원/달러 — 하루 한 번 고시되는 매매기준율
  { prefix: '/api-exim', target: 'https://oapi.koreaexim.go.kr', authKind: 'exim' },
  {
    prefix: '/api-court',
    target: 'https://www.courtauction.go.kr',
    headers: {
      Referer: 'https://www.courtauction.go.kr/pgj/index.on',
      Origin: 'https://www.courtauction.go.kr',
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
      'X-Requested-With': 'XMLHttpRequest',
    },
  },
];

const corsHeaders = (origin: string, env: Env): Record<string, string> => {
  const allowed = env.ALLOWED_ORIGINS ?? '*';
  const allowOrigin = allowed === '*' ? '*' : allowed.split(',').includes(origin) ? origin : allowed.split(',')[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
    'Access-Control-Max-Age': '86400',
  };
};

const stripHopByHop = (headers: Headers): Headers => {
  const out = new Headers(headers);
  ['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer'].forEach((h) =>
    out.delete(h),
  );
  return out;
};

const handleDriveFolder = async (request: Request, env: Env): Promise<Response> => {
  const origin = request.headers.get('origin') ?? '*';
  const cors = corsHeaders(origin, env);
  const url = new URL(request.url);
  const folderId = url.searchParams.get('folderId')?.trim();
  if (!folderId) {
    return new Response(JSON.stringify({ error: 'folderId is required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
    });
  }
  const response = await fetch(`https://drive.google.com/drive/folders/${folderId}`);
  if (!response.ok) {
    return new Response(JSON.stringify({ error: `drive fetch failed: ${response.status}` }), {
      status: response.status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
    });
  }
  const html = await response.text();
  const regex = /data-id="([^"]+)"[\s\S]{0,600}?data-tooltip="([^"]+\.pdf)[^"]*"/gi;
  const files: Array<{ id: string; name: string; downloadUrl: string }> = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const [, id, name] = match;
    if (seen.has(id)) continue;
    seen.add(id);
    files.push({
      id,
      name,
      downloadUrl: `https://drive.usercontent.google.com/download?id=${id}&export=download`,
    });
  }
  return new Response(JSON.stringify({ files }), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
  });
};

const handleDriveDownload = async (request: Request, env: Env): Promise<Response> => {
  const origin = request.headers.get('origin') ?? '*';
  const cors = corsHeaders(origin, env);
  const url = new URL(request.url);
  const fileId = url.searchParams.get('id')?.trim();
  if (!fileId) {
    return new Response(JSON.stringify({ error: 'id is required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
    });
  }
  const upstream = await fetch(`https://drive.usercontent.google.com/download?id=${fileId}&export=download`);
  const outHeaders = stripHopByHop(upstream.headers);
  Object.entries(cors).forEach(([k, v]) => outHeaders.set(k, v));
  return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
};

// ===== 실거래(RTMS) 저장 — 시군구 · 달 · 종류가 같은 요청은 앱 · 웹 · 사람 가리지 않고 한 번만 공공데이터에 묻는다 =====
// 지난 달 자료는 거의 바뀌지 않아 30일, 최근 두 달은 신고가 계속 들어와 6시간만 둔다.
// 오류 · 한도 초과 응답은 저장하지 않는다.
const isRtms = (route: Route, url: URL, method: string) =>
  route.authKind === 'data' && method === 'GET' && url.pathname.includes('/RTMSDataSvc');
const rtmsKey = (url: URL) => {
  const params = new URLSearchParams(url.search);
  params.delete('serviceKey');
  params.sort();
  return `rtms:${url.pathname}?${params.toString()}`;
};
const rtmsTtl = (url: URL) => {
  const ymd = (url.searchParams.get('DEAL_YMD') ?? '').trim();
  if (!/^\d{6}$/.test(ymd)) return 6 * 3600;
  const now = new Date(Date.now() + 9 * 3600 * 1000); // 한국 시각
  const cut = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1));
  const cutYm = `${cut.getUTCFullYear()}${String(cut.getUTCMonth() + 1).padStart(2, '0')}`;
  return ymd < cutYm ? 30 * 24 * 3600 : 6 * 3600;
};
// ===== Supabase 공용 캐시(cache_docs)에 국토부 달 자료 적기 — 웹 · 앱 marketCache 의 cacheTradeMonth 와 같은 꼴 =====
// id = cacheKey(시군구, 경로, 달): '/' · '.' 등은 '-' 로, 빈칸은 빼고, '_' 로 잇는다(src/services/marketCache.ts cacheKey 와 같게).
// rows 는 국토부 item 그대로 + __typeLabel, typeLabel 은 매매 세 종류만 이름, 나머지는 경로 그대로(publicDataApi propertyTypeLabel 와 같게).
// 한 쪽(페이지)에 다 든 달만 적는다 — 여러 쪽짜리는 브라우저가 쪽을 모아 쓰므로 여기서 반쪽을 적지 않는다.
const SB_TYPE_LABEL: Record<string, string> = {
  '/1613000/RTMSDataSvcRHTrade/getRTMSDataSvcRHTrade': '연립다세대',
  '/1613000/RTMSDataSvcOffiTrade/getRTMSDataSvcOffiTrade': '오피스텔',
  '/1613000/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev': '아파트',
};
const sbCacheKey = (...parts: string[]) => parts.map((p) => String(p).replace(/\s+/g, '').replace(/[/\\.#$[\]]/g, '-')).join('_');
const saveTradeMonthToSupabase = async (env: Env, path: string, url: URL, body: string): Promise<string> => {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return '설정 없음';
  const lawd = (url.searchParams.get('LAWD_CD') ?? '').trim(); const ymd = (url.searchParams.get('DEAL_YMD') ?? '').trim();
  if (!/^\d{5}$/.test(lawd) || !/^\d{6}$/.test(ymd) || (url.searchParams.get('pageNo') ?? '1') !== '1') return '조건 밖';
  let json: { response?: { header?: { resultCode?: string }; body?: { items?: { item?: unknown } | string; totalCount?: number | string; numOfRows?: number | string } } };
  try { json = JSON.parse(body); } catch { return 'JSON 아님'; }   // XML 등은 적지 않는다
  const code = String(json?.response?.header?.resultCode ?? '');
  if (!json?.response?.header || !/^0+$/.test(code)) return '오류 응답';
  const it = typeof json.response.body?.items === 'object' ? (json.response.body?.items as { item?: unknown }).item : undefined;
  const items = (Array.isArray(it) ? it : it ? [it] : []) as Record<string, unknown>[];
  const total = Number(json.response.body?.totalCount ?? items.length) || 0;
  const per = Number(url.searchParams.get('numOfRows') ?? json.response.body?.numOfRows ?? 10) || 10;
  if (total > per || total > items.length) return '여러 쪽';   // 여러 쪽 — 적지 않음
  const typeLabel = SB_TYPE_LABEL[path] ?? path;
  const payload = { rows: items.map((r) => ({ ...r, __typeLabel: typeLabel })), typeLabel, checked: 1 };
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/cache_docs`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_SECRET_KEY, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ collection: 'cacheTradeMonth', id: sbCacheKey(lawd, path, ymd), saved_at: Date.now(), payload, updated_at: new Date().toISOString() }),
  }).catch(() => null);
  if (!r) return '저장 요청 실패';
  if (!r.ok) return `저장 ${r.status} ${(await r.text()).slice(0, 120)}`;
  // 실거래 표 trades 는 12-02 걷었다 — 화면은 달 묶음만 읽고, 같은 거래를 두 번 적어 DB(무료 0.5GB)의 60%를 차지했다(trades 179MB · 달 묶음 포함 캐시 73MB)
  return `저장 ${r.status} · ${items.length}건`;
};


/** 시험 — 국토부를 부르지 않고 이 Worker 가 예전에 받아 둔 정상 응답(KV)으로 Supabase 저장을 그대로 돌려 본다.
 *  공개 자료를 같은 꼴로 다시 적을 뿐이라 누가 불러도 해가 없다. /api-sb-selftest?path=/1613000/…&LAWD_CD=…&DEAL_YMD=… */
const handleSbSelftest = async (url: URL, env: Env, cors: Record<string, string>): Promise<Response> => {
  const path = url.searchParams.get('path') ?? '';
  const fake = new URL(`https://x/api-data${path}`);
  ['LAWD_CD', 'DEAL_YMD'].forEach((k) => fake.searchParams.set(k, url.searchParams.get(k) ?? ''));
  fake.searchParams.set('_type', 'json'); fake.searchParams.set('numOfRows', '1000'); fake.searchParams.set('pageNo', '1');
  const out: Record<string, unknown> = { key: rtmsKey(fake) };
  if (!/^\/1613000\/RTMSDataSvc/.test(path) || !env.TRADE_CACHE) out.result = '경로 밖';
  else {
    const body = await env.TRADE_CACHE.get(rtmsKey(fake));
    out.kv = body !== null;
    out.result = body === null ? 'KV 에 없음' : await saveTradeMonthToSupabase(env, path, fake, body);
  }
  return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } });
};

const rtmsLooksOk = (body: string) =>
  /resultCode["'\s:>]*"?0+["'<]/.test(body) && !/LIMITED_NUMBER|SERVICE_KEY_IS|SERVICE ERROR|SERVICE_TIMEOUT/i.test(body);

const handleProxy = async (request: Request, env: Env, route: Route, ctx?: ExecutionContext): Promise<Response> => {
  const origin = request.headers.get('origin') ?? '*';
  const cors = corsHeaders(origin, env);
  const url = new URL(request.url);
  // 브이월드는 인증키를 query 로 받는다 — 키가 브라우저로 나가지 않게 여기서 붙인다
  let search = url.search;
  if (route.authKind === 'vworld' && env.VWORLD_API_KEY) {
    const params = new URLSearchParams(url.search);
    params.set('key', env.VWORLD_API_KEY);
    search = `?${params.toString()}`;
  }
  if (route.authKind === 'exim' && env.EXIM_API_KEY) {
    const params = new URLSearchParams(url.search);
    params.set('authkey', env.EXIM_API_KEY);
    search = `?${params.toString()}`;
  }
  // 공공데이터 — 앱은 키를 직접 실어 보내고, 웹은 비워 보낸다. 비어 있을 때만 여기서 붙인다
  if (route.authKind === 'data' && env.PUBLIC_DATA_API_KEY) {
    const params = new URLSearchParams(search);
    if (!params.get('serviceKey')) {
      params.set('serviceKey', env.PUBLIC_DATA_API_KEY);
      search = `?${params.toString()}`;
    }
  }
  const rest = url.pathname.slice(route.prefix.length) + search;
  const targetUrl = `${route.target}${rest}`;

  const forwardHeaders = new Headers(request.headers);
  forwardHeaders.delete('host');
  forwardHeaders.delete('origin');
  forwardHeaders.delete('referer');
  if (route.headers) {
    for (const [k, v] of Object.entries(route.headers)) forwardHeaders.set(k, v);
  }
  if (route.authKind === 'kakao' && env.KAKAO_REST_API_KEY) {
    forwardHeaders.set('Authorization', `KakaoAK ${env.KAKAO_REST_API_KEY}`);
  }

  const init: RequestInit = {
    method: request.method,
    headers: forwardHeaders,
    redirect: 'follow',
  };
  if (!['GET', 'HEAD'].includes(request.method)) {
    init.body = request.body;
  }

  const cacheable = !!env.TRADE_CACHE && isRtms(route, url, request.method);
  if (cacheable) {
    const key = rtmsKey(url);
    const hit = await env.TRADE_CACHE!.getWithMetadata<{ type?: string }>(key);
    if (hit.value !== null) {
      return new Response(hit.value, {
        status: 200,
        headers: { 'Content-Type': hit.metadata?.type ?? 'application/json; charset=utf-8', 'X-Trade-Cache': 'HIT', ...cors },
      });
    }
    const upstream = await fetch(targetUrl, init);
    const body = await upstream.text();
    const type = upstream.headers.get('content-type') ?? 'application/json; charset=utf-8';
    if (upstream.ok && rtmsLooksOk(body)) {
      try {
        await env.TRADE_CACHE!.put(key, body, { expirationTtl: rtmsTtl(url), metadata: { type } });
      } catch {
        // 저장 한도에 걸려도 응답은 그대로 준다
      }
      // Supabase 공용 캐시에도 — 응답을 늦추지 않게 뒤에서(waitUntil)
      ctx?.waitUntil(saveTradeMonthToSupabase(env, url.pathname.slice(route.prefix.length), url, body).then(() => undefined));
    }
    return new Response(body, {
      status: upstream.status,
      headers: { 'Content-Type': type, 'X-Trade-Cache': 'MISS', ...cors },
    });
  }

  const upstream = await fetch(targetUrl, init);
  const outHeaders = stripHopByHop(upstream.headers);
  Object.entries(cors).forEach(([k, v]) => outHeaders.set(k, v));
  return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
};

export default {
  /** 매일 아침 9시(KST, wrangler.toml crons) — 이용권 만료 알림(2026-12-12) */
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const wfs = CRON_JOBS[event.cron];   // 정시 작업 시작(2026-12-15) — GitHub 자체 예약은 몇 시간씩 늦는다 · 한 시각에 여럿(2026-12-17)
    if (wfs) { ctx.waitUntil(Promise.all([wfs].flat().map((w0) => { const [wf, q] = w0.split('|'); return ghDispatch(env, wf, Object.fromEntries(new URLSearchParams(q || ''))).then((why) => console.log('dispatch', w0, why || 'ok')); }))); if (event.cron !== '0 0 * * *') return; }   // 09:00 은 주소 변동분 + 이용권 알림 둘 다(12-23)
    if (!env.FIREBASE_SERVICE_ACCOUNT_JSON || !env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return;
    ctx.waitUntil(runDailyPush(env).then((r) => console.log('daily push', JSON.stringify(r))).catch((e) => console.log('daily push 실패', String(e))));
  },
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const origin = request.headers.get('origin') ?? '*';
    const cors = corsHeaders(origin, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);

    if (url.pathname === '/api-drive-folder') return handleDriveFolder(request, env);
    if (url.pathname === '/api-drive-download') return handleDriveDownload(request, env);
    if (url.pathname === '/api-kakao-login') return handleSocialLogin(request, env, cors, 'kakao');
    if (url.pathname === '/api-naver-login') return handleSocialLogin(request, env, cors, 'naver');
    if (url.pathname.startsWith('/api-push-')) return handlePush(request, env, cors, url.pathname);   // 푸시 — 기기 등록 · 시험 알림
    if (url.pathname.startsWith('/api-ebook-')) return handleEbook(request, env, cors, url.pathname);   // 전자책 파일 — Supabase 스토리지(2026-12-16)
    if (url.pathname.startsWith('/api-pay-admin-')) return handleBillingAdmin(request, env, cors, url.pathname);   // 운영 › 결제 내역 · 환불
    if (url.pathname.startsWith('/api-pay-')) return handleBilling(request, env, cors, url.pathname);   // 결제 — 주문 · 승인 · 입금 알림
    if (url.pathname === '/api-geo-put') return handleGeoPut(request, env as never, cors);   // 위치정보요약DB 묶음 올리기(비밀값 GEO_LOAD_TOKEN, 2026-12-16)
    if (url.pathname === '/api-gh-runs') return handleGhRuns(request, env, cors);   
    if (url.pathname === '/api-gh-joblog') return handleGhJobLog(request, env as never, cors, async (r) => isAdmin(env as never, (await claimsOf(r)).email));   // 운영진만 — GitHub 실행 기록 끝부분(12-23, 막힘 원인 보기)
    if (url.pathname === '/api-gh-check') return handleGhCheck(request, env, cors);   // 토큰 쓰기 권한 점검(바뀌는 것 없음)   // 운영 › 공공데이터 GitHub 현황(토큰, 2026-12-15)
    if (url.pathname === '/api-court-brief') return handleCourtBrief(request, env, cors);   // 목록 카드 대지 · 특수 내용(2026-12-15)
    if (url.pathname === '/api-court-thumb') return handleCourtThumb(request, env, cors);   // 목록 카드 사진 한 장 — 물건마다 대법원에 한 번만(2026-12-15)
    if (url.pathname === '/api-court-pic') return handleCourtPic(request, env, cors);   // 상세 사진 한 장(2026-12-15)
    if (url.pathname === '/api-court-detail') return handleCourtDetail(request, env, cors, ctx);   // 대법원 물건상세 1건(물건등록 › 검색 '추가', 2026-12-14)
    if (url.pathname === '/api-sb-selftest') return handleSbSelftest(url, env, cors);   // Supabase 저장 시험(KV 보관본으로)

    const route = ROUTES.find((r) => url.pathname === r.prefix || url.pathname.startsWith(`${r.prefix}/`));
    if (route) return handleProxy(request, env, route, ctx);

    if (url.pathname === '/' || url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, routes: ROUTES.map((r) => r.prefix) }), {
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
      });
    }

    return new Response(JSON.stringify({ error: 'not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
    });
  },
};
