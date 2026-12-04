// 지도 · 입지 학원가 파일 만들기(2026-12-04 사용자 '학원가 받아') — 소상공인시장진흥공단 상가(상권)정보(공식)의 학원으로.
// 예전엔 화면이 시군구마다 카카오 학원 업종을 네모로 쪼개 수백 번 묻고 결과를 그 브라우저에만 30일 두었다(처음 여는 사람은 느리고, DB 에 없음).
// 묶는 법은 화면(src/services/academyMap.ts)과 같다 — 서로 100m 안이면 같은 학원가(이어지면 계속), 5곳 이상, 도형은 볼록 껍질을 14m 넓힘,
// 시군구마다 따로 묶고, 법정동마다 가장 큰 학원가가 '○○동 1위'. pts 는 입지비교 '가장 가까운 실제 학원'용 학원 자리.
// 학원 = 일반 교습 학원(P105) + 기타 교육(P106, 예체능 · 외국어 · 컴퓨터 …) 가운데 요가/필라테스(P10603) · 레크리에이션(P10605) 뺌.
// 결과: public/data/academy-zones-{시도}.json ({ at, zones: [{ sgg, n, hull, dong, top, pts }] }).
//   node jobs/trade-zones/academy.mjs 11 28 41            — 상가를 받아서
//   node jobs/trade-zones/academy.mjs 11 --raw 경로.json   — 받아 둔 상가 원본(clusters.mjs 와 같은 꼴)으로
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { storesOf } from './clusters.mjs';

const EPS = 100; const MIN_N = 5; const PAD = 14;
const isAcademy = (s) => s[2] === 'P1' && (s[3] === 'P105' || (s[3] === 'P106' && s[6] !== 'P10603' && s[6] !== 'P10605'));
const kx = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);

const groups = (pts) => {
  if (!pts.length) return [];
  const lat0 = pts[0].lat; const KX = kx(lat0); const KY = 110540;
  const cell = new Map(); const key = (x, y) => `${Math.floor(x / EPS)},${Math.floor(y / EPS)}`;
  const xy = pts.map((p) => [(p.lng - pts[0].lng) * KX, (p.lat - lat0) * KY]);
  xy.forEach(([x, y], i) => { const k = key(x, y); const a = cell.get(k); if (a) a.push(i); else cell.set(k, [i]); });
  const seen = new Uint8Array(pts.length); const out = [];
  for (let i = 0; i < pts.length; i += 1) {
    if (seen[i]) continue;
    const g = []; const st = [i]; seen[i] = 1;
    while (st.length) {
      const j = st.pop(); g.push(j);
      const cx = Math.floor(xy[j][0] / EPS); const cy = Math.floor(xy[j][1] / EPS);
      for (let a = -1; a <= 1; a += 1) for (let b = -1; b <= 1; b += 1) (cell.get(`${cx + a},${cy + b}`) ?? []).forEach((m) => {
        if (seen[m]) return;
        if (Math.hypot(xy[m][0] - xy[j][0], xy[m][1] - xy[j][1]) <= EPS) { seen[m] = 1; st.push(m); }
      });
    }
    if (g.length >= MIN_N) out.push(g.map((m) => pts[m]));
  }
  return out;
};
const hullOf = (g) => {
  const lat0 = g[0].lat; const KX = kx(lat0); const KY = 110540;
  const P = [...new Map(g.map((p) => [`${p.lng.toFixed(6)},${p.lat.toFixed(6)}`, [p.lng, p.lat]])).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * KX * (b[1] - o[1]) * KY - (a[1] - o[1]) * KY * (b[0] - o[0]) * KX;
  let H = [];
  if (P.length >= 3) {
    const lo = []; const up = [];
    P.forEach((p) => { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); });
    [...P].reverse().forEach((p) => { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); });
    H = [...lo.slice(0, -1), ...up.slice(0, -1)];
  }
  const cx = P.reduce((a, p) => a + p[0], 0) / P.length; const cy = P.reduce((a, p) => a + p[1], 0) / P.length;
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  if (H.length < 3) {
    const xs = P.map((p) => p[0]); const ys = P.map((p) => p[1]);
    const w = Math.min(...xs) - PAD / KX; const e = Math.max(...xs) + PAD / KX; const s = Math.min(...ys) - PAD / KY; const n = Math.max(...ys) + PAD / KY;
    return [[w, s], [e, s], [e, n], [w, n]].map(([a, b]) => [r6(a), r6(b)]);
  }
  return H.map(([x, y]) => { const dx = (x - cx) * KX; const dy = (y - cy) * KY; const d = Math.hypot(dx, dy) || 1; return [r6(x + ((dx / d) * PAD) / KX), r6(y + ((dy / d) * PAD) / KY)]; });
};

export const buildAcademy = (stores) => {
  const bySgg = new Map();
  stores.filter((s) => isAcademy(s) && s[0] && s[1] && s[7]).forEach((s) => {
    const p = { lng: s[0], lat: s[1], dong: s[4], dk: s[8] || s[4] };
    const l = bySgg.get(s[7]); if (l) l.push(p); else bySgg.set(s[7], [p]);
  });
  const out = [];
  for (const [sgg, pts] of bySgg) {
    const zones = groups(pts).map((g) => {
      const cnt = new Map(); g.forEach((p) => cnt.set(p.dk, (cnt.get(p.dk) ?? 0) + 1));
      const dk = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0][0];
      return { sgg, n: g.length, hull: hullOf(g), dong: g.find((p) => p.dk === dk).dong, dk, top: false, pts: g.map((q) => [Math.round(q.lng * 1e6) / 1e6, Math.round(q.lat * 1e6) / 1e6]) };
    });
    const best = new Map();
    zones.forEach((z) => { const b = best.get(z.dk); if (!b || z.n > b.n) best.set(z.dk, z); });
    best.forEach((z) => { z.top = true; });
    zones.forEach((z) => { delete z.dk; out.push(z); });
  }
  return out;
};

if (process.argv[1] && process.argv[1].endsWith('academy.mjs')) {
  const args = process.argv.slice(2); const rawAt = args.indexOf('--raw'); const raw = rawAt >= 0 ? args[rawAt + 1] : '';
  const sidos = args.filter((a, i) => /^\d{2}$/.test(a) && (rawAt < 0 || i !== rawAt + 1));
  mkdirSync('public/data', { recursive: true });
  for (const sido of sidos) {
    let stores; let ym = '';
    if (raw) stores = JSON.parse(readFileSync(raw, 'utf8'));
    else ({ stores, ym } = await storesOf(sido));
    const zones = buildAcademy(stores);
    const outText = JSON.stringify({ at: ym || new Date().toISOString().slice(0, 7), zones });
    writeFileSync(`public/data/academy-zones-${sido}.json`, outText);
    console.log(sido, '학원', stores.filter(isAcademy).length, '→ 학원가', zones.length, '시군구', new Set(zones.map((z) => z.sgg)).size, '파일', `${Math.round(outText.length / 1024)}KB`);
  }
}
