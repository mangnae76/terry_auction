// GitHub 작업(Actions) — 중계 서버 비밀값 GITHUB_TOKEN(이 저장소만 · Actions 읽기/쓰기, 2026-12-15 사용자 발급)
//  · /api-gh-runs?wf=파일&n=개수 — 운영 › 공공데이터 현황(로그인 없는 GitHub API 는 시간당 60번이라 '현황을 못 받았습니다'가 났다). 1분 보관
//  · 정시 시작(scheduled) — GitHub 자체 예약은 몇 시간씩 늦어서 중계 서버가 정한 시각에 workflow_dispatch 로 시작한다
type Env = { GITHUB_TOKEN?: string };
const REPO = 'mangnae76/terry_auction';
const WF = new Set(['trade-nightly.yml', 'bld-dong.yml', 'preload-kapt.yml', 'trade-clusters.yml', 'court-items.yml', 'court-thumbs.yml', 'court-docs.yml', 'juso-update.yml', 'spec-ext.yml']);   // 주소 변동분 · 명세서 바로 받기(2026-12-18)
const gh = (env: Env, path: string, init: RequestInit = {}) => fetch(`https://api.github.com/repos/${REPO}${path}`, {
  ...init, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'myturn-worker', 'X-GitHub-Api-Version': '2022-11-28', ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}), ...(init.headers || {}) },
});

export const handleGhRuns = async (request: Request, env: Env, cors: Record<string, string>): Promise<Response> => {
  const u = new URL(request.url); const wf = u.searchParams.get('wf') ?? ''; const n = Math.min(10, Math.max(1, Number(u.searchParams.get('n') ?? '1') || 1));
  if (!WF.has(wf)) return new Response('{"error":"wf"}', { status: 400, headers: { 'Content-Type': 'application/json', ...cors } });
  const cache = (caches as unknown as { default: Cache }).default; const ck = new Request(`https://gh.cache/runs/${wf}/${n}`);
  const hit = await cache.match(ck).catch(() => undefined);
  if (hit) return new Response(hit.body, { headers: { 'Content-Type': 'application/json', ...cors, 'X-Cache': 'HIT' } });
  const r = await gh(env, `/actions/workflows/${wf}/runs?per_page=${n}`);
  const body = await r.text();
  if (r.ok) await cache.put(ck, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' } })).catch(() => undefined);
  return new Response(body, { status: r.status, headers: { 'Content-Type': 'application/json', ...cors } });
};

/** 작업 시작 — 성공하면 '' , 아니면 이유 */
export const ghDispatch = async (env: Env, wf: string, inputs: Record<string, string> = {}): Promise<string> => {
  if (!env.GITHUB_TOKEN) return '토큰 없음';
  if (!WF.has(wf)) return '모르는 작업';
  const r = await gh(env, `/actions/workflows/${wf}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main', inputs }), headers: { 'Content-Type': 'application/json' } });
  return r.status === 204 ? '' : `GitHub ${r.status} ${(await r.text().catch(() => '')).slice(0, 120)}`;
};

/** 중계 서버 정시 표(UTC cron → 작업) — wrangler.toml crons 와 같이 고친다 */
export const CRON_JOBS: Record<string, string | string[]> = {   // 'file.yml|key=value' 꼴이면 inputs 를 같이 보낸다   // 무료 요금제는 정시 5개까지 — 새 작업은 있는 시각에 같이 붙인다
  '0 16 * * *': 'court-items.yml',    // 한국 01:00 법원 진행 물건(전국)
  '0 22 * * *': [],   // 12-23 사용자 '새벽에 한 줄로' — 예전: 'court-thumbs.yml'(한국 07:00 사진). 이제 새벽 1시 진행 물건 → 사진 → 서류가 차례로 잇는다(지우기는 다 받은 뒤)
  '0 4 * * *': [],   // 12-18 사용자 '지금 돌리고 13시 실행 돌리지 마' — 예전: ['court-thumbs.yml', 'court-docs.yml'](13시에 새로 걸면 도는 실행을 끊는다).    // 한국 13:00 사진 이어 받기(2026-12-16 전국) + 법원 서류 두 번째(2026-12-17, 첫 번째는 법원 진행 물건 끝나면 바로)
  '0 20 * * *': 'spec-ext.yml|sido=전국',   // 한국 05:00 명세서 바로 받기 한 번 더(12-23 사용자 '아침 7시보다 새벽 5시') — 예전 이 자리 '0 10'(19시 사진, 12-23 뺌)
};

/** 토큰 점검 — 쓰기 권한이 있는지(이미 켜진 작업을 '켜기' 해 본다 · 아무것도 바뀌지 않음) */
export const handleGhCheck = async (_request: Request, env: Env, cors: Record<string, string>): Promise<Response> => {
  const r = await gh(env, '/actions/workflows/court-thumbs.yml/enable', { method: 'PUT' });
  return new Response(JSON.stringify({ token: !!env.GITHUB_TOKEN, write: r.status === 204, status: r.status }), { headers: { 'Content-Type': 'application/json', ...cors } });
};
