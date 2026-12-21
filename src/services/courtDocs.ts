// 법원 서류(서류 창) — jobs/court-items/docs.mjs 가 스토리지 court-thumb/doc/{법원}/{사건}/ 에 넣어 둔 것을 읽기만 한다(2026-12-18 사용자 '서류화면 실제로 붙여').
//  · case.json · curst.json · mungun.json · dxdy.json(법원 JSON 그대로) · aee.json + aee/{쪽}.webp · {물건}/spec.json + spec-{문서번호}.pdf
//  · 없으면 null — 부르는 쪽이 그 탭을 '준비중'으로. 값을 만들어 채우지 않는다(추정 금지).
import { getDocument, OPS, Util } from 'pdfjs-dist';

const SB = String((import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '').replace(/\/$/, '');
const BASE = `${SB}/storage/v1/object/public/court-thumb`;

/** 사건 id(법원코드 7 + 사건 14 …) → 서류 폴더 주소. 모양이 아니면 '' */
export const courtDocBase = (docid: string): string => {
  const cd = String(docid ?? '').slice(0, 7); const cs = String(docid ?? '').slice(7, 21);
  if (!/^B\d{6}$/.test(cd) || !/^\d{14}$/.test(cs) || !/^https:/.test(SB)) return '';
  return `${BASE}/doc/${cd}/${cs}`;
};

/** 서류 JSON 하나 — 없거나 깨졌으면 null(법원 응답 꼴이면 data 를 꺼낸다) */
export const courtDocJson = async (url: string): Promise<Record<string, unknown> | null> => {
  try {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) return null;
    const j = await r.json() as Record<string, unknown>;
    return j && typeof j === 'object' ? j : null;
  } catch { return null; }
};

export interface PdfPages { n: number; draw: (page: number, canvas: HTMLCanvasElement, cssWidth: number, hide?: string[]) => Promise<void> }

/** 원본 쪽 위 사람 이름 가리기(2026-12-21 시안 '임차인 이름만 가림') — 글 조각 안 이름 자리만 흰 칸으로 덮고 '김○○' 를 같은 폭에 다시 쓴다.
 *  이름이 줄을 넘어 두 조각(예 '김휘' / '식')이면 바로 위아래 조각과 붙여 이름이 될 때만 가린다 */
type TxIt = { str?: string; transform?: number[]; width?: number };
const hideNames = (ctx: CanvasRenderingContext2D, vt: number[], scale: number, items: TxIt[], hide: string[]): void => {
  const L = items.map((it) => ({ s: String(it.str || ''), t: it.transform || [], w: Number(it.width) || 0 })).filter((q) => q.s.trim() && q.t.length === 6);
  const near = (a: typeof L[number], b: typeof L[number]) => a !== b && Math.abs(a.t[4] - b.t[4]) < 4 && Math.abs(a.t[5] - b.t[5]) < 20;
  L.forEach((q) => {
    const hits: Array<[number, number, string]> = [];
    hide.forEach((n) => { let k = q.s.indexOf(n); while (k >= 0) { hits.push([k, n.length, `${n[0]}○○`]); k = q.s.indexOf(n, k + n.length); } });
    const s0 = q.s.trim();
    if (!hits.length && /^[가-힣]{1,4}$/.test(s0)) { const n = hide.find((h) => h !== s0 && h.includes(s0) && L.some((o) => near(q, o) && (h === o.s.trim() + s0 || h === s0 + o.s.trim())));
      if (n) hits.push([q.s.indexOf(s0), s0.length, n.startsWith(s0) ? `${s0[0]}${'○'.repeat(s0.length - 1)}` : '○'.repeat(s0.length)]); }
    if (!hits.length) return;
    const tr = Util.transform(vt, q.t); const fs = Math.hypot(tr[2], tr[3]) || 10; const x0 = tr[4]; const yb = tr[5];
    ctx.font = `${fs}px sans-serif`; const full = ctx.measureText(q.s).width || 1; const k = (q.w * scale) / full || 1;
    hits.forEach(([a0, n, rep]) => { const a = x0 + ctx.measureText(q.s.slice(0, a0)).width * k; const b = x0 + ctx.measureText(q.s.slice(0, a0 + n)).width * k;
      ctx.fillStyle = '#fff'; ctx.fillRect(a - 1, yb - fs * 0.92, b - a + 2, fs * 1.18); ctx.fillStyle = '#000'; ctx.fillText(rep, a, yb, Math.max(1, b - a)); });
  });
};

/** 같은 PDF 는 한 번만 받는다 — 점유자 읽기(specTenants)와 쪽 그리기(openPdfPages)가 같은 명세서를 두 번 받던 것(2026-12-21 '명세서 왜 오래 걸려'). 최근 8개 */
const PB = new Map<string, Promise<ArrayBuffer>>();
const pdfBytes = (url: string): Promise<ArrayBuffer> => {
  let p = PB.get(url);
  if (!p) {
    p = fetch(url).then((r) => { if (!r.ok) throw new Error(`pdf ${r.status}`); return r.arrayBuffer(); });
    p.catch(() => PB.delete(url)); PB.set(url, p);
    if (PB.size > 8) PB.delete(PB.keys().next().value as string);
  }
  return p;
};

/** PDF 원본 → 쪽 그리기(명세서). 파일을 한 번 받아 쪽마다 캔버스에 그린다 */
export const openPdfPages = async (url: string): Promise<PdfPages> => {
  const pdf = await getDocument({ data: new Uint8Array((await pdfBytes(url)).slice(0)) }).promise;
  return {
    n: pdf.numPages,
    draw: async (i, cv, w, hide) => {
      const pg = await pdf.getPage(Math.min(Math.max(1, i), pdf.numPages));
      const v0 = pg.getViewport({ scale: 1 });
      const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
      const vp = pg.getViewport({ scale: (w / v0.width) * dpr });
      cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
      cv.style.width = `${Math.round(w)}px`; cv.style.height = `${Math.round(vp.height / dpr)}px`;
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      await pg.render({ canvas: cv, canvasContext: ctx, viewport: vp } as unknown as Parameters<typeof pg.render>[0]).promise;
      if (hide && hide.length) { const tc = await pg.getTextContent(); hideNames(ctx, vp.transform as number[], vp.scale, tc.items as TxIt[], hide); }
    },
  };
};

/** 매각물건명세서 PDF → 점유자 표 줄(2026-12-19 사용자 '명세서 받았잖아, 대항력 적용'). 법원 PDF 는 글자 PDF — 머리 칸 x 위치로 칸을 나누고,
 *  전입(사업자등록) 칸 글이 있는 줄을 한 건으로 잡아 위아래 글을 가장 가까운 건에 붙인다. 이름이 두 건 사이 가운데 있으면 가까운 건에서 빌린다.
 *  2026-12-20 사용자 '점유자 이름 잘리는 버그 고쳐' — 사람마다 그어진 가로선(표 왼쪽 끝에서 시작)으로 먼저 묶고, 그 안에서만 나눈다(이름 여러 줄이 옆 사람에게 새지 않게).
 *  '조사된 임차내역 없음'이면 none. 칸을 못 찾으면 null(부르는 쪽이 현황조사서로). 값은 PDF 글 그대로 — 만들어 채우지 않는다 */
export interface SpecTenant { name: string; part: string; src: string; use: string; period: string; dep: string; rent: string; mvin: string; fix: string; dmd: string }
export type SpecRead = { none: boolean; rows: SpecTenant[]; owners: string[]; note: string; bp: number[] };
/*  note — '<비고>' 아래부터 첫 '※' 앞까지 글 그대로(줄은 \n). bp — 맨 위가 '부동산의 표시'인 쪽 번호(별지 원본, 앞 12쪽만) */
export const specTenants = async (url: string): Promise<SpecRead | null> => {
  try {
    const pdf = await getDocument({ data: new Uint8Array((await pdfBytes(url)).slice(0)) }).promise;
    type It = { x: number; y: number; s: string; p: number };
    const items: It[] = []; const cuts: Array<{ x: number; y: number }> = [];
    const bp: number[] = [];
    for (let p = 1; p <= Math.min(pdf.numPages, 12); p += 1) {
      const pg = await pdf.getPage(p); const tc = await pg.getTextContent();
      const pi = (tc.items as Array<{ str?: string; transform?: number[] }>).filter((it) => String(it.str || '').trim() && it.transform).map((it) => ({ x: (it.transform as number[])[4], y: (it.transform as number[])[5] - p * 10000, s: String(it.str).trim(), p }));
      if (pi.slice().sort((a, b) => b.y - a.y).slice(0, 3).some((i) => /^부\s*동\s*산\s*의\s*표\s*시/.test(i.s))) bp.push(p);
      if (p > 6) continue;
      items.push(...pi);
      const ol = await pg.getOperatorList();
      ol.fnArray.forEach((f, j) => { if (f !== OPS.constructPath) return; const a = ol.argsArray[j] as [number, unknown, ArrayLike<number> | null]; const b = a[2];
        if (a[0] === OPS.stroke && b && Math.abs(b[1] - b[3]) < 1.5 && b[2] - b[0] > 8) cuts.push({ x: b[0], y: b[1] - p * 10000 }); });
    }
    const all = items.map((i) => i.s).join(' ');
    const nb = items.find((i) => /^<비고>/.test(i.s)); let note = '';
    if (nb) { const stop = items.filter((i) => i.y < nb.y - 3 && /^※/.test(i.s)).sort((a, b) => b.y - a.y)[0];
      const ls = items.filter((i) => i.y < nb.y - 3 && (stop ? i.y > stop.y + 3 : i.p === nb.p)).sort((a, b) => b.y - a.y || a.x - b.x);
      const lines: string[] = []; let ly = Infinity; ls.forEach((i) => { if (Math.abs(i.y - ly) > 2) { lines.push(i.s); ly = i.y; } else lines[lines.length - 1] += ` ${i.s}`; });
      note = [nb.s.replace(/^<비고>\s*/, ''), ...lines].filter(Boolean).slice(0, 20).join('\n').trim(); }
    /* 소유자 — '부동산의 표시' 쪽 '소유자 홍길동'(공유면 바로 아래 줄에 이름이 더 있다). 명세서에 소유자 줄이 없는 일이 많다(12-19 30건 중 0건) — 없으면 빈 목록 */
    const owners: string[] = [];
    const okName = (t: string) => /^[가-힣()㈜]{2,20}$/.test(t) && !/^(소유자|목록|매각|대지|건물|전유|위|지상|외)/.test(t);
    items.forEach((i) => { const m = /^(?:매각지분\s*)?소유자\s+(.+)$/.exec(i.s); if (!m) return; const n0 = m[1].replace(/\s+/g, ''); if (!okName(n0)) return; owners.push(n0);
      let y = i.y; for (let k = 0; k < 8; k += 1) { const nx = items.find((q) => q.p === i.p && q.y < y && q.y >= y - 16 && q.x > i.x && okName(q.s.replace(/\s+/g, ''))); if (!nx) break; owners.push(nx.s.replace(/\s+/g, '')); y = nx.y; } });
    const own = [...new Set(owners)];
    const hx = (re: RegExp) => { const f = items.find((i) => re.test(i.s)); return f ? f.x : -1; };
    const h = { who: hx(/^점유자$/), occ: hx(/^점유$/), part: hx(/^부분$/), src: hx(/^정보출처$/), right: hx(/^점유의$/), per: hx(/^임대차기간$/), dep: hx(/^보\s*증\s*금$/), rent: hx(/^차\s*임$/), mv: hx(/^전입신고일자/), fix: hx(/^확정일자$/), dmd: hx(/^요구여부$/) };
    const top = items.find((i) => /^록\s*신청일자$/.test(i.s)); const end = items.find((i) => /^<비고>/.test(i.s));
    if (!top || Object.values(h).some((v) => v < 0)) return own.length ? { none: false, rows: [], owners: own, note, bp } : null;   // 표를 못 찾으면 예전처럼 null(부르는 쪽이 현황조사서로)
    const body = items.filter((i) => i.y < top.y - 3 && (!end || i.y > end.y + 3));
    if (/조사된\s*임차\s*내역\s*없음/.test(all) && !body.some((i) => i.x >= h.mv - 3 && i.x < h.fix - 8)) return { none: true, rows: [], owners: own, note, bp };
    const col = (x: number) => (x < (h.who + h.occ) / 2 ? 'name' : x < h.src - 6 ? 'part' : x < h.right - 6 ? 'src' : x < h.per - 6 ? 'use' : x < h.dep - 12 ? 'period' : x < h.rent - 12 ? 'dep' : x < h.mv - 3 ? 'rent' : x < h.fix - 8 ? 'mvin' : x < h.dmd - 8 ? 'fix' : 'dmd');
    const anchors = [...new Set(body.filter((i) => col(i.x) === 'mvin').map((i) => i.y))].sort((a, b) => b - a);
    if (!anchors.length) return { none: true, rows: [], owners: own, note, bp };
    /* 사람 칸 — 표 왼쪽 끝에서 시작하는 가로선 사이. 쪽이 바뀌는 곳도 경계(괄호가 안 닫힌 이름은 다음 칸과 잇는다) */
    const x0 = Math.min(...body.map((i) => i.x), h.who);
    const bars = [...cuts.filter((c) => c.x < x0 + 2).map((c) => c.y), ...[...new Set(body.map((i) => i.p))].map((p) => 5000 - p * 10000)].sort((a, b) => b - a);
    const cell = (y: number) => bars.filter((b) => b > y).length;
    const near = (y: number) => { const l = anchors.filter((a) => cell(a) === cell(y)); const q = l.length ? l : anchors; return q.reduce((a, b) => (Math.abs(b - y) < Math.abs(a - y) ? b : a), q[0]); };
    const recs = new Map<number, Record<string, It[]>>(anchors.map((a) => [a, {}]));
    const names = new Map<number, It[]>();
    body.forEach((i) => { const c = col(i.x); if (c === 'name') { const k = cell(i.y); names.set(k, [...(names.get(k) || []), i]); return; } const g = recs.get(near(i.y)) as Record<string, It[]>; (g[c] = g[c] || []).push(i); });
    const txt = (l: It[] | undefined, sep: string) => (l || []).sort((a, b) => b.y - a.y || a.x - b.x).map((i) => i.s).join(sep).replace(/\s+/g, ' ').trim();
    const nm = new Map<number, string>(); const ks = [...names.keys()].sort((a, b) => a - b);
    ks.forEach((k) => nm.set(k, txt(names.get(k), '')));
    const open = (t: string) => (t.match(/\(/g) || []).length - (t.match(/\)/g) || []).length;
    ks.forEach((k, n) => { const b = ks[n + 1]; if (b === undefined) return; const p = nm.get(k) as string; const q = nm.get(b) as string; if (open(p) > 0 && open(q) < 0) { nm.set(k, p + q); nm.set(b, p + q); } });
    /* 이름 없는 칸은 쪽이 바뀌며 갈라진 같은 사람 — 쪽 경계 건너편 이름을 쓴다 */
    const cut = (a: number, b: number) => bars.slice(a, b).some((v) => (v - 5000) % 10000 === 0);
    const used = [...new Set(body.map((i) => cell(i.y)))].sort((a, b) => a - b);
    const who = (k: number) => { const n = used.indexOf(k); const a = used[n - 1]; const b = used[n + 1]; return nm.get(k) || (a !== undefined && cut(a, k) ? nm.get(a) : '') || (b !== undefined && cut(k, b) ? nm.get(b) : '') || ''; };
    const rows = anchors.map((a) => { const g = recs.get(a) as Record<string, It[]>; return { y: a, name: who(cell(a)), part: txt(g.part, ' '), src: txt(g.src, ''), use: txt(g.use, ''), period: txt(g.period, ''), dep: txt(g.dep, ''), rent: txt(g.rent, ''), mvin: txt(g.mvin, ''), fix: txt(g.fix, ''), dmd: txt(g.dmd, '') }; });
    return { none: false, rows: rows.map(({ y, ...o }) => { void y; return o; }), owners: own, note, bp };
  } catch { return null; }
};
