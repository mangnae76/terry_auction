// GitHub 작업(Actions) — 중계 서버 비밀값 GITHUB_TOKEN(이 저장소만 · Actions 읽기/쓰기, 2026-12-15 사용자 발급)
//  · /api-gh-runs?wf=파일&n=개수 — 운영 › 공공데이터 현황(로그인 없는 GitHub API 는 시간당 60번이라 '현황을 못 받았습니다'가 났다). 1분 보관
//  · 정시 시작(scheduled) — GitHub 자체 예약은 몇 시간씩 늦어서 중계 서버가 정한 시각에 workflow_dispatch 로 시작한다
type Env = { GITHUB_TOKEN?: string };
const REPO = 'mangnae76/terry_auction';
const WF = new Set(['trade-nightly.yml', 'bld-dong.yml', 'preload-kapt.yml', 'trade-clusters.yml', 'court-items.yml', 'court-thumbs.yml', 'court-docs.yml', 'juso-update.yml']);   // 주소 변동분 · 명세서 바로 받기(2026-12-18)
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
export const CRON_JOBS: Record<string, string | string[]> = {
  '0 0 * * *': [],   // 주소 변동분은 09:30 으로 옮김(12-28 사용자 '9시 반에' — 09:00 실행이 이틀째 주소 서버 연결 시간 초과). 예전: 한국 09:00 주소 변동분(일변동은 07시 뒤에 나온다) — 12-23 사용자 '워커 예약으로'(GitHub 자체 07:30 예약이 4시간 늦음). 같은 시각 이용권 알림도 그대로(index.ts scheduled)   // 'file.yml|key=value' 꼴이면 inputs 를 같이 보낸다   // 무료 요금제는 정시 5개까지 — 새 작업은 있는 시각에 같이 붙인다
  '0 16 * * *': 'court-items.yml',    // 한국 01:00 법원 진행 물건(전국)
  '0 5 * * *': ['juso-update.yml'],   // 한국 14:00 주소 변동분 한 번 더(01-02 — 11:00 도 연결 시간 초과 · 시각이 아니라 실행기마다 주소 서버에 닿고 안 닿고가 갈린다. 11:00 에 받았으면 '새로 물을 날 없음'으로 바로 끝). 예전 '0 22 * * *'(한국 07:00) 빈 자리를 씀 — 12-23 사용자 '새벽에 한 줄로' — 예전: 'court-thumbs.yml'(한국 07:00 사진). 이제 새벽 1시 진행 물건 → 사진 → 서류가 차례로 잇는다(지우기는 다 받은 뒤)
  '0 2 * * *': ['juso-update.yml'],   // 한국 11:00 주소 변동분(01-01 — 09:30 도 12-29 · 12-31 연결 시간 초과, 10시 뒤 실행은 실패 없음). 예전: 한국 09:30 주소 변동분(12-28) — 비워 둔 13:00('0 4 * * *') 자리를 씀. 아래는 13시 때 적은 것 // 12-18 사용자 '지금 돌리고 13시 실행 돌리지 마' — 예전: ['court-thumbs.yml', 'court-docs.yml'](13시에 새로 걸면 도는 실행을 끊는다).    // 한국 13:00 사진 이어 받기(2026-12-16 전국) + 법원 서류 두 번째(2026-12-17, 첫 번째는 법원 진행 물건 끝나면 바로)
  '0 20 * * *': ['preload-kapt.yml'],   // 명세서(마이옥션) 05:00 은 12-23 지움 — 사용자 '명세서도 법원에서, 마이옥션 받기는 아예 지워'   // + 한국 05:00 K-apt(12-23 사용자 '워커 예약으로' — GitHub 자체 04:20 예약이 4시간 반 늦음)   // 한국 05:00 명세서 바로 받기 한 번 더(12-23 사용자 '아침 7시보다 새벽 5시') — 예전 이 자리 '0 10'(19시 사진, 12-23 뺌)
};

/** 토큰 점검 — 쓰기 권한이 있는지(이미 켜진 작업을 '켜기' 해 본다 · 아무것도 바뀌지 않음) */
export const handleGhCheck = async (_request: Request, env: Env, cors: Record<string, string>): Promise<Response> => {
  const r = await gh(env, '/actions/workflows/court-thumbs.yml/enable', { method: 'PUT' });
  return new Response(JSON.stringify({ token: !!env.GITHUB_TOKEN, write: r.status === 204, status: r.status }), { headers: { 'Content-Type': 'application/json', ...cors } });
};

/** 실행 기록 보기(운영진만) — /api-gh-joblog?run=실행번호&n=줄수(기본 200, 최대 600)&q=거를말
 *  GitHub 실행 기록은 로그인해야 열려 이 PC 에서 원인을 못 봤다(12-23 두 줄 시험 2번 줄이 1시간 반 동안 한 곳도 못 받음, 사용자 '원인 찾아 대응하고 규칙화').
 *  작업(job)마다 기록 끝 n줄(q 가 있으면 그 말이 든 줄만). 비밀값은 GitHub 가 *** 로 가려 둔다 */
export const handleGhJobLog = async (request: Request, env: Env & Record<string, unknown>, cors: Record<string, string>, isAdminReq: (r: Request) => Promise<boolean>): Promise<Response> => {
  const out = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', ...cors } });
  if (!(await isAdminReq(request).catch(() => false))) return out({ error: '운영자만 볼 수 있습니다' }, 403);
  const u = new URL(request.url); const run = String(u.searchParams.get('run') ?? '');
  if (!/^\d{6,15}$/.test(run)) return out({ error: 'run' }, 400);
  const n = Math.min(600, Math.max(20, Number(u.searchParams.get('n') ?? '200') || 200)); const q = String(u.searchParams.get('q') ?? '').slice(0, 40);
  const jr = await gh(env, `/actions/runs/${run}/jobs?per_page=30`); if (!jr.ok) return out({ error: `jobs ${jr.status}` }, 502);
  const jobs = ((await jr.json()) as { jobs?: Array<{ id: number; name: string; status: string; conclusion: string | null; started_at: string; completed_at: string | null }> }).jobs ?? [];
  const res = [];
  for (const j of jobs) {
    /* 기록은 저장소 주소로 넘겨준다(302) — 넘겨받은 주소엔 인증 머리글을 붙이지 않는다(붙이면 401) */
    const l0 = await gh(env, `/actions/jobs/${j.id}/logs`, { redirect: 'manual' }); const loc = l0.headers.get('location');
    const lr = loc ? await fetch(loc) : l0; let lines: string[] = [];
    if (lr.ok) { const all = (await lr.text()).split('\n').map((l) => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, '')); lines = (q ? all.filter((l) => l.includes(q)) : all).slice(-n); }
    res.push({ id: j.id, name: j.name, status: j.status, conclusion: j.conclusion, started: j.started_at, ended: j.completed_at, log: lr.ok ? lines : `기록 못 읽음 ${lr.status}` });
  }
  return out({ run, jobs: res });
};
