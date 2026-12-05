// 지도 상권 '상가 모인 곳' 만들기(2026-12-03 인천, 2026-12-04 서울 · 경기 — 사용자 '한 기준으로').
// 소상공인시장진흥공단 상가(상권)정보(공식)의 시도 전체 상가 위치를 받아, 음식 · 소매 · 생활서비스 상가를 50m 안끼리 묶고 20곳 이상만 남긴다.
// 주요상권 목록에 없는 동네 상권(검암역 앞 등)까지 칠해진다. 주요상권(trade-zones-{시도}.json)은 따로 칠하지 않는다 — 큰 상권은 상가가 빽빽해 이 묶음에 다 든다.
// 이름표는 동마다 가장 큰 묶음에 '○○동 1위'. 주요상권 이름은 '부평119안전센터' · '동인천역5번 출구'처럼 건물 · 출구 이름이라 붙이지 않는다(2026-12-04 시험).
// 결과: public/data/trade-clusters-{시도}.json ({ at, zones: [{ n, hull, name, top }] }) — 화면(services/tradeZoneMap)은 이 파일만 읽는다.
// 공공데이터 키는 중계 서버가 붙인다. 자료 기준(분기)이 바뀌면 다시 돌린다: node jobs/trade-zones/clusters.mjs 11 41 28
//   받은 상가 원본을 다시 쓰려면: node jobs/trade-zones/clusters.mjs 11 --raw 경로/s_11.json
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';

const BASE = process.env.STORE_BASE ?? 'https://terry-auction-proxy.goldenboy-auction.workers.dev/api-data/B553077/api/open/sdsc2';
const CATS = new Set(['I2', 'G2', 'S2', 'Q1']);   // 인천과 같은 업종 묶음(음식 · 소매 · 생활서비스)
const EPS = 50; const MINN = 20; const PAD = 18;   // 50m 안끼리 · 20곳 이상 · 테두리 18m 여유
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 공공데이터 열쇠(DATA_GO_KR_KEY)가 있으면 공공데이터 서버에 바로, 실패하면 중계 서버로 번갈아(2026-12-05 GitHub 자동 받기 — run-clusters.mjs)
const DIRECT = 'https://apis.data.go.kr/B553077/api/open/sdsc2';
const urlOf = (path, t) => (process.env.DATA_GO_KR_KEY && t % 2 === 0 ? `${DIRECT}/${path}&serviceKey=${encodeURIComponent(process.env.DATA_GO_KR_KEY)}` : `${BASE}/${path}`);
const get = async (path) => {
  for (let t = 0; t < 8; t += 1) {
    try {
      const res = await fetch(urlOf(path, t), { headers: { Origin: 'https://terryauction-6b374.web.app' }, signal: AbortSignal.timeout(60000) });
      if (res.ok) { const j = await res.json(); if (j.header?.resultCode === '00' || j.header?.resultCode === '03') return { body: j.body ?? {}, ym: j.header?.stdrYm ?? '' }; }
    } catch { /* 다시 */ }
    await sleep(1000 * (t + 1));
  }
  throw new Error(`실패 ${path}`);
};
/** 자료 기준 달(예 '202609') — 한 번만 불러 본다. 기준이 그대로면 다시 받지 않는다 */
export const stdrYmOf = async (sido) => (await get(`storeListInDong?divId=ctprvnCd&key=${sido}&type=json&numOfRows=1&pageNo=1`)).ym;
/** 시도 전체 상가 — [경도, 위도, 대분류, 중분류, 법정동 이름, 상호, 소분류, 시군구 코드, 법정동 코드] */
export const storesOf = async (sido) => {
  const out = []; let ym = '';
  for (let page = 1; page <= 1000; page += 1) {
    const { body, ym: y } = await get(`storeListInDong?divId=ctprvnCd&key=${sido}&type=json&numOfRows=1000&pageNo=${page}`);
    ym = ym || y; const got = body.items ?? [];
    got.forEach((s) => out.push([+s.lon, +s.lat, s.indsLclsCd, s.indsMclsCd, s.ldongNm || s.adongNm, s.bizesNm, s.indsSclsCd, s.signguCd, s.ldongCd]));
    if (page % 50 === 0) console.log(sido, page, out.length, '/', body.totalCount);
    if (got.length < 1000) break;
    await sleep(300);
  }
  return { stores: out, ym };
};

const hull = (xy) => {
  const p = [...new Set(xy.map((q) => q.join(',')))].map((s) => s.split(',').map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = []; const up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of [...p].reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
};
const inPoly = (x, y, poly) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, yi] = poly[i]; const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi) c = !c;
  }
  return c;
};

export const buildClusters = (stores, majors = []) => {
  const pts = stores.filter((s) => CATS.has(s[2]) && s[0] && s[1]);
  const KX = 111320 * Math.cos((37.5 * Math.PI) / 180); const KY = 110540;
  const P = pts.map((s) => [s[0] * KX, s[1] * KY]);
  const grid = new Map(); const cell = (x, y) => `${Math.floor(x / EPS)}|${Math.floor(y / EPS)}`;
  P.forEach((q, i) => { const k = cell(q[0], q[1]); const l = grid.get(k); if (l) l.push(i); else grid.set(k, [i]); });
  const seen = new Uint8Array(P.length); const groups = [];
  for (let i = 0; i < P.length; i += 1) {
    if (seen[i]) continue;
    const st = [i]; seen[i] = 1; const g = [];
    while (st.length) {
      const j = st.pop(); g.push(j);
      const gx = Math.floor(P[j][0] / EPS); const gy = Math.floor(P[j][1] / EPS);
      for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) {
        for (const m of grid.get(`${gx + dx}|${gy + dy}`) ?? []) {
          if (!seen[m] && Math.hypot(P[m][0] - P[j][0], P[m][1] - P[j][1]) <= EPS) { seen[m] = 1; st.push(m); }
        }
      }
    }
    if (g.length >= MINN) groups.push(g);
  }
  const zones = groups.map((g) => {
    const xy = [];
    g.forEach((k) => { const [x, y] = P[k]; for (let a = 0; a < 8; a += 1) xy.push([Math.round((x + PAD * Math.cos((a * Math.PI) / 4)) * 10) / 10, Math.round((y + PAD * Math.sin((a * Math.PI) / 4)) * 10) / 10]); });
    // 동은 법정동 코드로 센다 — 이름만 보면 다른 구의 같은 이름 동(강남구 · 은평구 신사동)이 한 동으로 섞여 '1위'가 틀린다. 코드가 없는 옛 원본은 이름으로
    const cnt = new Map(); g.forEach((k) => { const key = pts[k][8] || pts[k][4]; cnt.set(key, (cnt.get(key) ?? 0) + 1); });
    const dongKey = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const dong = pts[g.find((k) => (pts[k][8] || pts[k][4]) === dongKey)][4];
    const cx = g.reduce((s, k) => s + pts[k][0], 0) / g.length; const cy = g.reduce((s, k) => s + pts[k][1], 0) / g.length;
    const major = majors.length ? (majors.find((z) => inPoly(cx, cy, z.hull))?.name ?? '') : '';
    return { n: g.length, hull: hull(xy).map(([x, y]) => [Math.round((x / KX) * 1e6) / 1e6, Math.round((y / KY) * 1e6) / 1e6]), name: major || dong, top: '', dong, dongKey, major };
  });
  const best = new Map();
  zones.forEach((z) => { const b = best.get(z.dongKey); if (!b || z.n > b.n) best.set(z.dongKey, z); });
  zones.forEach((z) => {
    const first = best.get(z.dongKey) === z;
    z.top = [z.major, first ? `${z.dong} 1위` : ''].filter(Boolean).join(' · ');
    delete z.dong; delete z.dongKey; delete z.major;
  });
  return zones.sort((a, b) => b.n - a.n);
};

if (process.argv[1] && process.argv[1].endsWith('/clusters.mjs')) {
  const args = process.argv.slice(2); const rawAt = args.indexOf('--raw'); const raw = rawAt >= 0 ? args[rawAt + 1] : '';
  const sidos = args.filter((a, i) => /^\d{2}$/.test(a) && (rawAt < 0 || i !== rawAt + 1));
  mkdirSync('public/data', { recursive: true });
  for (const sido of sidos) {
    let stores; let ym = '';
    if (raw) stores = JSON.parse(readFileSync(raw, 'utf8'));
    else ({ stores, ym } = await storesOf(sido));
    const mf = `public/data/trade-zones-${sido}.json`;
    const majors = process.env.WITH_MAJOR_NAME && existsSync(mf) ? JSON.parse(readFileSync(mf, 'utf8')).zones ?? [] : [];   // 주요상권 이름 붙이기는 꺼 둠(위 까닭)
    const zones = buildClusters(stores, majors);
    const out = JSON.stringify({ at: ym || new Date().toISOString().slice(0, 7), zones });
    writeFileSync(`public/data/trade-clusters-${sido}.json`, out);
    console.log(sido, '상가', stores.length, '→ 상권', zones.length, '파일', `${Math.round(out.length / 1024)}KB`, '주요상권 이름', zones.filter((z) => z.top && !/1위$/.test(z.top)).length);
  }
}
