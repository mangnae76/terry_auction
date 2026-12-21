// 도면 방위표(2026-12-20 사용자) — 도면의 건물 테두리를 지도의 건물 테두리(국토부 건물 도형)와 돌려 가며 겹쳐 북쪽을 찾는다.
//  · 확실한 도면만 방위를 말한다('ok'). 헷갈리면 'q' — 화면에서 지도 위에 겹쳐 사용자가 눈으로 맞춘다(저장 안 함).
//  · 규칙은 둘뿐: '모양'(겹침이 크고 둘째 후보와 차이가 남) · '기울기'(비스듬히 그린 도면이 북쪽 위로 맞음). 출입구 · 계단 · 겹침 % 높은 쪽은 쓰지 않는다(시험에서 셋 중 하나가 거꾸로).
//  · 시험: 전국 무작위 312건 중 확실 60건, 방위표가 그려진 33건과 모두 같은 방향(12-20). 원본 시험 코드는 파이썬(cv2), 이 파일은 그대로 옮긴 것.
//  · 도면 비율은 절대 바꾸지 않는다 — 크기 하나와 위치만.
import { apiPath } from './apiBase';

export type Gray = { w: number; h: number; d: Uint8Array; map?: boolean; vary?: number; full?: number };
export type Rgba = { width: number; height: number; data: Uint8ClampedArray | Uint8Array };
type Pt = [number, number];
export type Footprint = { P: Pt[]; nm: string; dc: string };
export type PlanFit = { st: 'ok' | 'q'; ang: number; iou: number; nx: number; rule: string; bi: number; mask: Gray; plan: number };
export type PlanPlace = { x: number; y: number; s: number; cx: Pt; crop: [number, number, number, number] };

const S = 128; const U0 = 46; const RAD = Math.PI / 180;
const mod = (a: number, n: number) => ((a % n) + n) % n;
const angGap = (a: number, b: number) => Math.abs(mod(a - b + 180, 360) - 180);

/* ---------- 그림 다루기 ---------- */
/** 긴 변 700 으로 — 넓이 평균(줄일 때) · 선형(키울 때) */
const shrink = (im: Rgba): { w: number; h: number; c: Float32Array[] } => {
  const k = 700 / Math.max(im.width, im.height); const w = Math.round(im.width * k); const h = Math.round(im.height * k);
  const c = [0, 1, 2].map(() => new Float32Array(w * h)); const src = im.data; const W = im.width; const H = im.height;
  const span = (n: number, N: number) => Array.from({ length: n }, (_, i) => {
    const out: Array<[number, number]> = [];
    if (N >= n) { const a = (i * N) / n; const b = ((i + 1) * N) / n; for (let j = Math.floor(a); j < Math.min(N, Math.ceil(b - 1e-9)); j += 1) out.push([j, (Math.min(b, j + 1) - Math.max(a, j)) / (b - a)]); }
    else { const p = Math.max(0, Math.min(N - 1, ((i + 0.5) * N) / n - 0.5)); const j = Math.floor(p); const f = p - j; out.push([j, 1 - f]); if (f > 0 && j + 1 < N) out.push([j + 1, f]); }
    return out;
  });
  const sx = span(w, W); const sy = span(h, H);
  const row = [0, 1, 2].map(() => new Float32Array(w));
  for (let y = 0; y < h; y += 1) {
    row.forEach((r) => r.fill(0));
    for (const [j, v] of sy[y]) for (let x = 0; x < w; x += 1) for (const [i, u] of sx[x]) {
      const o = (j * W + i) * 4; const a = src[o + 3] / 255; const t = u * v;
      for (let q = 0; q < 3; q += 1) row[q][x] += t * (src[o + q] * a + 255 * (1 - a));
    }
    for (let q = 0; q < 3; q += 1) { const r = row[q]; const o = y * w; for (let x = 0; x < w; x += 1) c[q][o + x] = Math.round(r[x]); }
  }
  return { w, h, c };
};
type Comp = { n: number; x0: number; y0: number; x1: number; y1: number; id: number };
/** 이어진 덩어리(8방향) */
const label = (m: Uint8Array, w: number, h: number): { lb: Int32Array; cs: Comp[] } => {
  const lb = new Int32Array(w * h); const cs: Comp[] = []; const st: number[] = [];
  for (let i = 0; i < m.length; i += 1) {
    if (!m[i] || lb[i]) continue;
    const c: Comp = { n: 0, x0: w, y0: h, x1: 0, y1: 0, id: cs.length + 1 }; lb[i] = c.id; st.push(i);
    while (st.length) {
      const p = st.pop()!; const x = p % w; const y = (p - x) / w; c.n += 1;
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u += 1) { const q = v * w + u; if (m[q] && !lb[q]) { lb[q] = c.id; st.push(q); } }
    }
    cs.push(c);
  }
  return { lb, cs };
};
/** 네모 칠(팽창 · 침식) — 줄마다 따로. 그림 밖은 세지 않는다 */
const box = (m: Uint8Array, w: number, h: number, r: number, want: 0 | 1): Uint8Array => {
  const run = (src: Uint8Array, n: number, L: number, step: number, jump: number) => {
    const out = new Uint8Array(src.length);
    for (let l = 0; l < L; l += 1) {
      const o = l * jump; let cnt = 0; const on = (i: number) => (src[o + i * step] === want ? 1 : 0);
      for (let i = 0; i < Math.min(n, r); i += 1) cnt += on(i);
      for (let i = 0; i < n; i += 1) { if (i + r < n) cnt += on(i + r); if (i - r - 1 >= 0) cnt -= on(i - r - 1); out[o + i * step] = cnt > 0 ? want : (1 - want); }
    }
    return out;
  };
  return run(run(m, w, h, 1, w), h, w, w, 1);
};
const dilate = (m: Uint8Array, w: number, h: number, r: number) => box(m, w, h, r, 1);
const erode = (m: Uint8Array, w: number, h: number, r: number) => box(m, w, h, r, 0);
/** 안쪽 구멍 메우기 — 바깥에서 닿지 않는 빈칸은 안쪽 */
const fillHoles = (m: Uint8Array, w: number, h: number): Uint8Array => {
  const W = w + 2; const H = h + 2; const out = new Uint8Array(W * H); const st = [0]; out[0] = 1;
  const free = (x: number, y: number) => x === 0 || y === 0 || x === W - 1 || y === H - 1 || !m[(y - 1) * w + x - 1];
  while (st.length) { const p = st.pop()!; const x = p % W; const y = (p - x) / W; for (const [u, v] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) if (u >= 0 && v >= 0 && u < W && v < H && !out[v * W + u] && free(u, v)) { out[v * W + u] = 1; st.push(v * W + u); } }
  const f = new Uint8Array(w * h); for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) f[y * w + x] = out[(y + 1) * W + x + 1] ? 0 : 1; return f;
};
/** 도면 그림에서 건물 덩어리(들) — 지도 · 사진이면 빈 목록 */
export const planMasks = (im: Rgba): Gray[] => {
  const { w, h, c } = shrink(im); const N = w * h; const m = new Uint8Array(N); let hot = 0; let ink = 0;
  for (let i = 0; i < N; i += 1) {
    const r = c[0][i]; const g = c[1][i]; const b = c[2][i]; const sat = Math.max(r, g, b) - Math.min(r, g, b); const v = (r + g + b) / 3;
    if (sat > 25) hot += 1; if (v < 235) ink += 1; if (v < 205 || sat > 40) m[i] = 1;
  }
  if (hot / N > 0.35 || ink / N > 0.62) return [];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (y < 4 || x < 4 || y >= h - 4 || x >= w - 4) m[y * w + x] = 0;
  const a = label(m, w, h);   // 그림 테두리(페이지 액자) 빼기
  for (const k of a.cs) { const bw = k.x1 - k.x0 + 1; const bh = k.y1 - k.y0 + 1; if (bw > 0.86 * w && bh > 0.86 * h && k.n < 0.06 * bw * bh) for (let i = 0; i < N; i += 1) if (a.lb[i] === k.id) m[i] = 0; }
  let f = fillHoles(erode(dilate(m, w, h, 5), w, h, 5), w, h); f = dilate(erode(f, w, h, 9), w, h, 9);
  const z = label(f, w, h); const out: Array<[number, Gray]> = [];
  for (const k of z.cs) if (k.n > 0.025 * N && Math.min(k.x1 - k.x0, k.y1 - k.y0) + 1 > 45) {
    const q = new Uint8Array(N); let on = 0; const hue = new Float64Array(12); let col = 0; let wh = 0;
    for (let i = 0; i < N; i += 1) if (z.lb[i] === k.id) {
      q[i] = 1; on += m[i]; const r = c[0][i]; const g = c[1][i]; const b = c[2][i]; const mx = Math.max(r, g, b); const s = mx - Math.min(r, g, b);
      if (mx - s >= 235) wh += 1; if (s > 12) { col += 1; hue[Math.floor(mod((mx === r ? (g - b) / s : mx === g ? 2 + (b - r) / s : 4 + (r - g) / s) * 2, 12)) % 12] += 1; }
    }
    /* 지도 · 지적도 조각은 뺀다 — 색이 여러 갈래거나(이웃한 두 칸 밖의 색), 거의 다 칠해져 흰 바탕이 없다. 도면은 흰 바탕에 한 가지 색 칠 */
    let top = 0; for (let t = 0; t < 12; t += 1) top = Math.max(top, hue[t] + hue[(t + 1) % 12]); const vary = (col - top) / k.n; const full = col / k.n;
    if (on / k.n > 0.04) out.push([k.n, { w, h, d: q, vary, full, map: vary > 0.12 || (vary > 0.03 && full > 0.6) || wh / k.n < 0.1 }]);
  }
  return out.sort((p, q) => q[0] - p[0]).slice(0, 3).map(([, q]) => q);
};

/* ---------- 건물 고르기 ---------- */
const HAN: Record<string, string> = { 에이: 'A', 비: 'B', 씨: 'C', 디: 'D', 이: 'E' };
const dongOf = (t: string): string => { const r = /(?:^|\s|제)([가-힣A-Za-z0-9]{1,6})동(?=\s|$|제|\d)/.exec(t || ''); if (!r) return ''; const d = r[1].replace(/^제+/, ''); return (HAN[d] ?? d).toUpperCase(); };
const area2 = (P: Pt[]): { a: number; cx: number; cy: number } => { let a = 0; let x = 0; let y = 0; P.forEach((p, i) => { const q = P[(i + 1) % P.length]; const c = p[0] * q[1] - q[0] * p[1]; a += c; x += (p[0] + q[0]) * c; y += (p[1] + q[1]) * c; }); return { a: Math.abs(a / 2), cx: x / (3 * a || 1), cy: y / (3 * a || 1) }; };
const inside = (P: Pt[], x: number, y: number): boolean => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i, i += 1) { const [xi, yi] = P[i]; const [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
/** 점에서 건물까지(m) — 안이면 음수 */
const distTo = (P: Pt[]): number => { let b = Infinity; P.forEach((p, i) => { const q = P[(i + 1) % P.length]; const dx = q[0] - p[0]; const dy = q[1] - p[1]; const t = Math.max(0, Math.min(1, -(p[0] * dx + p[1] * dy) / (dx * dx + dy * dy || 1))); b = Math.min(b, Math.hypot(p[0] + t * dx, p[1] + t * dy)); }); return inside(P, 0, 0) ? -b : b; };
/** 물건의 건물 후보 — 동 이름 · 건물 이름 · 가까운 것 순. 못 찾으면 빈 목록 */
export const pickBuildings = (all: Footprint[], unit: string, bldName: string): Footprint[] => {
  const want = dongOf(unit); const nm = String(bldName || '').replace(/[\s()]|아파트|빌라$/g, '');
  const C = all.filter((b) => area2(b.P).a >= 40).map((b) => { const bn = b.nm.replace(/[\s()]|아파트/g, ''); const r = b.dc.replace(/\s|동$/g, '').replace(/^제+/, ''); return { b, d: distTo(b.P), same: !!(nm && bn && (bn.includes(nm) || nm.includes(bn))), bd: (HAN[r] ?? r).toUpperCase() }; });
  if (!C.length) return [];
  const near = (a: { d: number }, b: { d: number }) => a.d - b.d;
  if (want) { let K = C.filter((c) => c.bd === want && c.same); if (!K.length) K = C.filter((c) => c.bd === want && c.d < 30); if (K.length) return [K.sort(near)[0].b]; }
  const K = C.filter((c) => c.same && !(want && c.bd && c.bd !== want));
  if (K.length && (K.length > 1 || want)) { const z = K.filter((c) => c.d < 60).sort(near).slice(0, 5); if (z.length) return z.map((c) => c.b); }
  if (K.length === 1) return [K[0].b];
  if (want) return C.filter((c) => c.d < 15 && !c.bd).sort(near).slice(0, 3).map((c) => c.b);
  C.sort(near); const c = C[0]; return c.d <= 3 || (c.d <= 8 && (C.length < 2 || C[1].d > c.d + 6)) ? [c.b] : [];
};

/* ---------- 겹쳐 보기(128칸 비트) ---------- */
type Bits = { b: Uint32Array; n: number };
const pop = (v: number) => { let x = v - ((v >>> 1) & 0x55555555); x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
const bitsOf = (f: (x: number, y: number) => boolean): Bits => { const b = new Uint32Array(S * 4); let n = 0; for (let y = 0; y < S; y += 1) for (let x = 0; x < S; x += 1) if (f(x, y)) { b[y * 4 + (x >> 5)] |= 1 << (x & 31); n += 1; } return { b, n }; };
/** 건물 도형 → 넓이를 같게 맞춘 칸 그림. 테두리 칸도 채운다(파이썬 fillPoly 와 같게) */
export const polyBits = (P: Pt[]): Bits => {
  const { a, cx, cy } = area2(P); const k = U0 / Math.sqrt(a); const q = P.map(([x, y]) => [(x - cx) * k + S / 2, (y - cy) * k + S / 2] as Pt); const edge = new Uint8Array(S * S);
  q.forEach((p, i) => { const r = q[(i + 1) % q.length]; const n = Math.max(1, Math.ceil(Math.max(Math.abs(r[0] - p[0]), Math.abs(r[1] - p[1])))); for (let t = 0; t <= n; t += 1) { const x = Math.round(p[0] + ((r[0] - p[0]) * t) / n); const y = Math.round(p[1] + ((r[1] - p[1]) * t) / n); if (x >= 0 && y >= 0 && x < S && y < S) edge[y * S + x] = 1; } });
  return bitsOf((x, y) => !!edge[y * S + x] || inside(q, x, y));
};
type Mom = { n: number; cx: number; cy: number };
const momOf = (q: Gray): Mom => { let n = 0; let sx = 0; let sy = 0; for (let y = 0; y < q.h; y += 1) for (let x = 0; x < q.w; x += 1) if (q.d[y * q.w + x]) { n += 1; sx += x; sy += y; } return { n, cx: sx / n, cy: sy / n }; };
const rotBits = (q: Gray, M: Mom, ang: number, sx = 1, sy = 1): Bits => {
  const k = U0 / Math.sqrt(M.n); const c = Math.cos(ang * RAD); const s = Math.sin(ang * RAD); const { w, h, d } = q; const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  return bitsOf((X, Y) => { const dx = (X - S / 2) / k; const dy = (Y - S / 2) / k; const x = (c * dx + s * dy) / sx + M.cx; const y = (-s * dx + c * dy) / sy + M.cy; const i = Math.floor(x); const j = Math.floor(y); const u = x - i; const v = y - j;
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v >= 0.5; });
};
const iouOf = (q: Bits, B: Bits): number => {
  let best = 0; const t = new Uint32Array(S * 4);
  for (let dx = -3; dx <= 3; dx += 1) {
    for (let y = 0; y < S; y += 1) for (let i = 0; i < 4; i += 1) { const o = y * 4 + i; t[o] = dx === 0 ? q.b[o] : dx > 0 ? (q.b[o] << dx) | (i ? q.b[o - 1] >>> (32 - dx) : 0) : (q.b[o] >>> -dx) | (i < 3 ? q.b[o + 1] << (32 + dx) : 0); }
    for (let dy = -3; dy <= 3; dy += 1) { let c = 0; const a = Math.max(0, -dy); const b = Math.min(S, S - dy); for (let o = a * 4; o < b * 4; o += 1) { const v = t[o] & B.b[o + dy * 4]; if (v) c += pop(v); } if (c > best) best = c; }
  }
  return best / (q.n + B.n - best);
};
type Peak = [number, number];
const desc = (a: Peak, b: Peak) => b[0] - a[0] || b[1] - a[1];
const fitAll = (q: Gray, Bs: Bits[]): Peak[][] => {
  const M = momOf(q); const memo = new Map<string, Bits>(); const R = (a: number, x = 1, y = 1) => { const k = `${a}|${x}`; let v = memo.get(k); if (!v) { v = rotBits(q, M, a, x, y); memo.set(k, v); } return v; };
  return Bs.map((B) => {
    const A: Peak[] = []; for (let a = 0; a < 360; a += 6) A.push([iouOf(R(a), B), a]); const pk: Peak[] = [];
    for (const [v, a] of A.sort(desc)) { if (pk.every(([, b]) => angGap(a, b) > 40)) pk.push([v, a]); if (pk.length === 4) break; }
    return pk.map(([v, a]) => { let b: Peak = [v, a]; for (let da = -6; da < 7; da += 2) for (const r of [0.92, 1, 1.08]) { const z: Peak = [iouOf(R(a + da, r, 1 / r), B), mod(a + da, 360)]; if (desc(z, b) < 0) b = z; } return b; }).sort(desc);
  });
};

/* ---------- 테두리 기울기 ---------- */
const DIR: Pt[] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const trace = (q: Gray): Pt[] => {
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < q.w && y < q.h && q.d[y * q.w + x] === 1; const s = q.d.indexOf(1); if (s < 0) return [];
  const x0 = s % q.w; const y0 = (s - x0) / q.w; const out: Pt[] = [[x0, y0]]; let x = x0; let y = y0; let d = 7; let first = -1;
  for (let g = 0; g < 4 * (q.w + q.h) * 20; g += 1) {
    let k = 0; let nd = 0; for (; k < 8; k += 1) { nd = (d + k) % 8; if (on(x + DIR[nd][0], y + DIR[nd][1])) break; } if (k === 8) break;
    if (x === x0 && y === y0) { if (first < 0) first = nd; else if (nd === first) break; }
    x += DIR[nd][0]; y += DIR[nd][1]; out.push([x, y]); d = (nd + (nd % 2 ? 6 : 7)) % 8;
  }
  if (out.length > 1) out.pop(); return out;
};
const simplify = (c: Pt[], eps: number): Pt[] => {
  if (c.length < 3) return c; const far = (i: number) => { let b = 0; let k = i; c.forEach((p, j) => { const v = (p[0] - c[i][0]) ** 2 + (p[1] - c[i][1]) ** 2; if (v > b) { b = v; k = j; } }); return k; };
  let a = 0; let b = 0; for (let i = 0; i < 3; i += 1) { a = b; b = far(a); } const keep = new Set([a, b]); const n = c.length;
  const st: Array<[number, number]> = [[a, b], [b, a]];
  while (st.length) { const [i, j] = st.pop()!; const L = mod(j - i, n); const p = c[i]; const q = c[j]; const dx = q[0] - p[0]; const dy = q[1] - p[1]; const len = Math.hypot(dx, dy) || 1; let m = 0; let k = -1; for (let t = 1; t < L; t += 1) { const r = c[(i + t) % n]; const v = Math.abs((r[0] - p[0]) * dy - (r[1] - p[1]) * dx) / len; if (v > m) { m = v; k = (i + t) % n; } } if (m > eps) { keep.add(k); st.push([i, k], [k, j]); } }
  return [...keep].sort((u, v) => u - v).map((i) => c[i]);
};
/** 건물 테두리가 가로세로에서 얼마나 기울었나(-45~45) */
const tiltOf = (q: Gray): number => {
  const p = simplify(trace(q), 5); const e = p.map((a, i) => { const b = p[(i + 1) % p.length]; return { L: Math.hypot(b[0] - a[0], b[1] - a[1]), a: mod(Math.atan2(b[1] - a[1], b[0] - a[0]) / RAD, 90) }; }); const all = e.reduce((s, x) => s + x.L, 0); const off = (a: number, t: number) => mod(a - t + 45, 90) - 45;
  let best = 0; let bv = -1; for (let t = 0; t < 90; t += 1) { const v = e.reduce((s, x) => s + (Math.abs(off(x.a, t)) < 5 ? x.L : 0), 0); if (v > bv + 1e-9) { bv = v; best = t; } }
  if (bv < 0.5 * all) return 0; const w = e.filter((x) => Math.abs(off(x.a, best)) < 5); const t = best + w.reduce((s, x) => s + off(x.a, best) * x.L, 0) / w.reduce((s, x) => s + x.L, 0); return Math.round(t > 45 ? t - 90 : t);
};

/* ---------- 판정 ---------- */
type One = { iou: number; ang: number; nx: number; na: number; rule: string; f: Peak[] };
const ruleOf = (f: Peak[], t: number): One => {
  const r: One = { iou: f[0][0], ang: f[0][1], nx: f[1]?.[0] ?? 0, na: f[1]?.[1] ?? 0, rule: '', f }; const g = r.iou - r.nx;
  if ((r.iou >= 0.88 && g >= 0.045) || (r.iou >= 0.8 && g >= 0.12)) r.rule = '모양';
  else if (Math.abs(t) >= 7) { const z = f.find((x) => angGap(x[1], 0) <= 8); if (z && z[0] >= 0.8 && z[0] >= r.iou - 0.03) { const o = f.find((x) => x !== z); r.rule = '기울기'; [r.iou, r.ang] = z; if (o) [r.nx, r.na] = o; } }
  return r;
};
/** 도면 여러 장 + 건물 후보 → 가장 또렷한 한 장. 도면이 아니거나 건물을 못 찾으면 null */
export const judgePlans = async (plans: Gray[][], blds: Footprint[], rest: () => Promise<void> = async () => {}): Promise<PlanFit | null> => {
  const Bs = blds.map((b) => polyBits(b.P)); if (!Bs.length) return null; let best = null as { key: number[]; r: PlanFit } | null;
  for (const [plan, mask] of plans.flatMap((qs, i) => qs.map((q) => [i, q] as [number, Gray]))) {
    await rest();   // 한 덩어리마다 화면에 숨 돌릴 틈
    const t = tiltOf(mask); const R = fitAll(mask, Bs).map((f, bi) => ({ ...ruleOf(f, t), bi })).sort((a, b) => b.iou - a.iou); const r = R[0];
    const good = !!r.rule && R.every((x) => x.rule && angGap(x.ang, r.ang) <= 12); if (!good && (mask.map || r.iou < 0.75)) continue;   // 지도 그림 · 축척이 안 맞는 도면은 겹쳐 볼 것이 없다
    const key = [good ? 1 : 0, r.rule === '모양' ? r.iou - r.nx : 0, r.iou];
    if (best && !(key[0] > best.key[0] || (key[0] === best.key[0] && (key[1] > best.key[1] || (key[1] === best.key[1] && key[2] > best.key[2]))))) continue;
    /* 모르는 도면 — 거의 같게 맞는 후보 중 북쪽이 도면 위에 가까운 쪽에서 시작한다(방위표 그려진 47건에서 거꾸로 0) */
    const near = r.f.filter((x) => x[0] >= r.iou - 0.08).sort((a, b) => angGap(a[1], 0) - angGap(b[1], 0))[0];
    best = { key, r: { st: good ? 'ok' : 'q', ang: good || !near ? r.ang : near[1], iou: r.iou, nx: r.nx, rule: r.rule, bi: r.bi, mask, plan } };
  }
  return best ? best.r : null;
};

/** 도면을 건물 위에 놓는 자리 — 크기 하나와 위치만 고쳐 가며 가장 많이 겹치게(가로세로 비율은 그대로). 단위 m · 건물 상자 가운데가 0, 돌리기 전 자리 */
export const placePlan = (mask: Gray, P: Pt[], ang: number, imgW: number, imgH: number): PlanPlace & { w: number; h: number } => {
  const xs = P.map((p) => p[0]); const ys = P.map((p) => p[1]); const c: Pt = [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2];
  const r = -ang * RAD; const q = P.map(([x, y]) => [(x - c[0]) * Math.cos(r) - (y - c[1]) * Math.sin(r), (x - c[0]) * Math.sin(r) + (y - c[1]) * Math.cos(r)] as Pt);
  const a = [Math.min(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1]))]; const e = [Math.max(...q.map((p) => p[0])), Math.max(...q.map((p) => p[1]))];
  let x0 = mask.w; let y0 = mask.h; let x1 = 0; let y1 = 0; for (let y = 0; y < mask.h; y += 1) for (let x = 0; x < mask.w; x += 1) if (mask.d[y * mask.w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const mx = (x0 + x1) / 2; const my = (y0 + y1) / 2; const N = 160; const D = Math.max(e[0] - a[0], e[1] - a[1]) * 1.3; const o = [(a[0] + e[0] - D) / 2, (a[1] + e[1] - D) / 2]; const st = D / N; const T = new Uint8Array(N * N); let tn = 0;
  for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) if (inside(q, o[0] + (x + 0.5) * st, o[1] + (y + 0.5) * st)) { T[y * N + x] = 1; tn += 1; }
  const sc = ([s, cx, cy]: number[]) => { let n = 0; let i = 0; for (let y = 0; y < N; y += 1) { const v = Math.round((o[1] + (y + 0.5) * st - cy) / s + my); if (v < 0 || v >= mask.h) continue; for (let x = 0; x < N; x += 1) { const u = Math.round((o[0] + (x + 0.5) * st - cx) / s + mx); if (u >= 0 && u < mask.w && mask.d[v * mask.w + u]) { n += 1; i += T[y * N + x]; } } } return i / (n + tn - i || 1); };
  let z = [Math.sqrt(((e[0] - a[0]) / (x1 - x0)) * ((e[1] - a[1]) / (y1 - y0))), (a[0] + e[0]) / 2, (a[1] + e[1]) / 2]; let v = sc(z); let d = [z[0] * 0.03, 0.4, 0.4];
  for (let g = 0; g < 60 && d[1] >= 0.01; g += 1) { let hit = false; for (let i = 0; i < 3; i += 1) for (const s of [1, -1]) { const t = [...z]; t[i] += s * d[i]; const w = sc(t); if (w > v + 1e-5) { z = t; v = w; hit = true; } } if (!hit) d = d.map((u) => u / 2); }
  // 위층이 건물보다 얇으면(북쪽이 깎인 빌라) 늘려 겹치지 않고 폭을 건물 폭에 맞춘다 — 남는 쪽은 북쪽으로 두고 남쪽 끝에 붙여 시작(그랜드캐슬, 2026-12-20)
  const fx = (e[0] - a[0]) / (x1 - x0); const fy = (e[1] - a[1]) / (y1 - y0);
  if (Math.max(fx, fy) / Math.min(fx, fy) > 1.12) { const f = Math.min(fx, fy); const gx = e[0] - a[0] - (x1 - x0) * f; const gy = e[1] - a[1] - (y1 - y0) * f; const sx = Math.sin(ang * RAD); const sy = Math.cos(ang * RAD); z = [f, (a[0] + e[0]) / 2 + (Math.abs(sx) > 0.7 ? (Math.sign(sx) * gx) / 2 : 0), (a[1] + e[1]) / 2 + (Math.abs(sy) > 0.7 ? (Math.sign(sy) * gy) / 2 : 0)]; }
  const k = imgW / mask.w; const s = z[0] / k; const g = 0.03; const X0 = Math.max(0, (x0 - g * (x1 - x0)) * k); const Y0 = Math.max(0, (y0 - g * (y1 - y0)) * k); const X1 = Math.min(imgW, (x1 + g * (x1 - x0)) * k); const Y1 = Math.min(imgH, (y1 + g * (y1 - y0)) * k);
  return { x: z[1] + (X0 / k - mx) * z[0], y: z[2] + (Y0 / k - my) * z[0], w: (X1 - X0) * s, h: (Y1 - Y0) * s, s, cx: c, crop: [X0, Y0, X1 - X0, Y1 - Y0] };
};

/** 사용자가 맞춘 자리에서 도면과 건물 테두리가 얼마나 겹치나(0~1, 겹친 넓이 ÷ 합친 넓이). P 는 건물 상자 가운데가 0, T 는 도면 가운데를 축으로 민 · 돌린 · 키운 값.
 *  모양이 겹치는 정도일 뿐 방향이 맞다는 뜻은 아니다 — 네모난 건물은 거꾸로 놓아도 높게 나온다 */
export const planFit = (mask: Gray, pl: PlanPlace & { w: number; h: number }, imgW: number, P: Pt[], ang: number, T: { x: number; y: number; s: number; r: number }): number => {
  const k = imgW / mask.w; const qx = pl.x + pl.w / 2; const qy = pl.y + pl.h / 2; const g = ang * RAD; const a = (ang + T.r) * RAD; const X = T.x + qx * Math.cos(g) - qy * Math.sin(g); const Y = T.y + qx * Math.sin(g) + qy * Math.cos(g);
  let foot = 0; for (let i = 0, j = P.length - 1; i < P.length; j = i, i += 1) foot += P[j][0] * P[i][1] - P[i][0] * P[j][1]; foot = Math.abs(foot) / 2;
  const st = Math.max(1, Math.round(Math.sqrt((mask.w * mask.h) / 40000))); const px = (k * st * pl.s * T.s) ** 2; let n = 0; let hit = 0;
  for (let y = 0; y < mask.h; y += st) for (let x = 0; x < mask.w; x += st) if (mask.d[y * mask.w + x]) { n += 1; const u = (pl.x + ((x + 0.5) * k - pl.crop[0]) * pl.s - qx) * T.s; const w = (pl.y + ((y + 0.5) * k - pl.crop[1]) * pl.s - qy) * T.s; if (inside(P, X + u * Math.cos(a) - w * Math.sin(a), Y + u * Math.sin(a) + w * Math.cos(a))) hit += 1; }
  return Math.min(1, (hit * px) / (n * px + foot - hit * px || 1));
};

/* ---------- 자료 받기 ---------- */
type Feat = { properties?: { buld_nm?: string | null; buld_nm_dc?: string | null }; geometry?: { type?: string; coordinates?: number[][][][] | number[][][] } };
export const footprintsFrom = (feats: Feat[], lat: number, lng: number): Footprint[] => {
  const kx = 111320 * Math.cos(lat * RAD); const out: Footprint[] = [];
  for (const f of feats) { const g = f.geometry; if (!g?.coordinates) continue; const polys = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as number[][][][];
    for (const p of polys) { const P = (p[0] || []).map(([a, b]) => [(a - lng) * kx, -(b - lat) * 110950] as Pt); if (P.length > 3 && P[0][0] === P[P.length - 1][0] && P[0][1] === P[P.length - 1][1]) P.pop(); if (P.length >= 3) out.push({ P, nm: String(f.properties?.buld_nm ?? ''), dc: String(f.properties?.buld_nm_dc ?? '') }); } }
  return out;
};
const FP = new Map<string, Promise<Footprint[]>>();
export const fetchFootprints = (lat: number, lng: number, wide = false): Promise<Footprint[]> => {
  const k = `${lat.toFixed(6)},${lng.toFixed(6)},${wide ? 1 : 0}`; const had = FP.get(k); if (had) return had;
  const q = new URLSearchParams({ service: 'data', request: 'GetFeature', format: 'json', size: '1000', crs: 'EPSG:4326', data: 'LT_C_SPBD', geomFilter: `POINT(${lng} ${lat})`, buffer: wide ? '120' : '45' });
  // 한도는 1000 — 80이면 작은 집이 많은 동네에서 아파트 동이 잘려 도면을 못 맞췄다(송학크레지움캐슬 111개 중 80개만, 2026-12-21 사용자)
  const p = fetch(`${apiPath('/api-vworld')}/req/data?${q}`, { signal: AbortSignal.timeout(12000) }).then((r) => r.json()).then((j) => footprintsFrom(j?.response?.result?.featureCollection?.features ?? [], lat, lng));
  FP.set(k, p); p.catch(() => FP.delete(k)); if (FP.size > 30) FP.delete(FP.keys().next().value as string); return p;
};
