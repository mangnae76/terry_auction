// 법원 서류(서류 창) — jobs/court-items/docs.mjs 가 스토리지 court-thumb/doc/{법원}/{사건}/ 에 넣어 둔 것을 읽기만 한다(2026-12-18 사용자 '서류화면 실제로 붙여').
//  · case.json · curst.json · mungun.json · dxdy.json(법원 JSON 그대로) · aee.json + aee/{쪽}.webp · {물건}/spec.json + spec-{문서번호}.pdf
//  · 없으면 null — 부르는 쪽이 그 탭을 '준비중'으로. 값을 만들어 채우지 않는다(추정 금지).
import { getDocument } from 'pdfjs-dist';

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

export interface PdfPages { n: number; draw: (page: number, canvas: HTMLCanvasElement, cssWidth: number) => Promise<void> }

/** PDF 원본 → 쪽 그리기(명세서). 파일을 한 번 받아 쪽마다 캔버스에 그린다 */
export const openPdfPages = async (url: string): Promise<PdfPages> => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`pdf ${r.status}`);
  const pdf = await getDocument({ data: new Uint8Array(await r.arrayBuffer()) }).promise;
  return {
    n: pdf.numPages,
    draw: async (i, cv, w) => {
      const pg = await pdf.getPage(Math.min(Math.max(1, i), pdf.numPages));
      const v0 = pg.getViewport({ scale: 1 });
      const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
      const vp = pg.getViewport({ scale: (w / v0.width) * dpr });
      cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
      cv.style.width = `${Math.round(w)}px`; cv.style.height = `${Math.round(vp.height / dpr)}px`;
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      await pg.render({ canvas: cv, canvasContext: ctx, viewport: vp } as unknown as Parameters<typeof pg.render>[0]).promise;
    },
  };
};

/** 매각물건명세서 PDF → 점유자 표 줄(2026-12-19 사용자 '명세서 받았잖아, 대항력 적용'). 법원 PDF 는 글자 PDF — 머리 칸 x 위치로 칸을 나누고,
 *  전입(사업자등록) 칸 글이 있는 줄을 한 건으로 잡아 위아래 글을 가장 가까운 건에 붙인다. 이름이 두 건 사이 가운데 있으면 가까운 건에서 빌린다.
 *  '조사된 임차내역 없음'이면 none. 칸을 못 찾으면 null(부르는 쪽이 현황조사서로). 값은 PDF 글 그대로 — 만들어 채우지 않는다 */
export interface SpecTenant { name: string; part: string; src: string; use: string; period: string; dep: string; rent: string; mvin: string; fix: string; dmd: string }
export const specTenants = async (url: string): Promise<{ none: boolean; rows: SpecTenant[]; owners: string[] } | null> => {
  try {
    const r = await fetch(url); if (!r.ok) return null;
    const pdf = await getDocument({ data: new Uint8Array(await r.arrayBuffer()) }).promise;
    type It = { x: number; y: number; s: string; p: number };
    const items: It[] = [];
    for (let p = 1; p <= Math.min(pdf.numPages, 6); p += 1) {
      const pg = await pdf.getPage(p); const tc = await pg.getTextContent();
      (tc.items as Array<{ str?: string; transform?: number[] }>).forEach((it) => { const s = String(it.str || '').trim(); if (s && it.transform) items.push({ x: it.transform[4], y: it.transform[5] - p * 10000, s, p }); });
    }
    const all = items.map((i) => i.s).join(' ');
    /* 소유자 — '부동산의 표시' 쪽 '소유자 홍길동'(공유면 바로 아래 줄에 이름이 더 있다). 명세서에 소유자 줄이 없는 일이 많다(12-19 30건 중 0건) — 없으면 빈 목록 */
    const owners: string[] = [];
    const okName = (t: string) => /^[가-힣()㈜]{2,20}$/.test(t) && !/^(소유자|목록|매각|대지|건물|전유|위|지상|외)/.test(t);
    items.forEach((i) => { const m = /^(?:매각지분\s*)?소유자\s+(.+)$/.exec(i.s); if (!m) return; const n0 = m[1].replace(/\s+/g, ''); if (!okName(n0)) return; owners.push(n0);
      let y = i.y; for (let k = 0; k < 8; k += 1) { const nx = items.find((q) => q.p === i.p && q.y < y && q.y >= y - 16 && q.x > i.x && okName(q.s.replace(/\s+/g, ''))); if (!nx) break; owners.push(nx.s.replace(/\s+/g, '')); y = nx.y; } });
    const own = [...new Set(owners)];
    const hx = (re: RegExp) => { const f = items.find((i) => re.test(i.s)); return f ? f.x : -1; };
    const h = { who: hx(/^점유자$/), occ: hx(/^점유$/), part: hx(/^부분$/), src: hx(/^정보출처$/), right: hx(/^점유의$/), per: hx(/^임대차기간$/), dep: hx(/^보\s*증\s*금$/), rent: hx(/^차\s*임$/), mv: hx(/^전입신고일자/), fix: hx(/^확정일자$/), dmd: hx(/^요구여부$/) };
    const top = items.find((i) => /^록\s*신청일자$/.test(i.s)); const end = items.find((i) => /^<비고>$/.test(i.s));
    if (!top || Object.values(h).some((v) => v < 0)) return own.length ? { none: false, rows: [], owners: own } : null;
    const body = items.filter((i) => i.y < top.y - 3 && (!end || i.y > end.y + 3));
    if (/조사된\s*임차\s*내역\s*없음/.test(all) && !body.some((i) => i.x >= h.mv - 3 && i.x < h.fix - 8)) return { none: true, rows: [], owners: own };
    const col = (x: number) => (x < (h.who + h.occ) / 2 ? 'name' : x < h.src - 6 ? 'part' : x < h.right - 6 ? 'src' : x < h.per - 6 ? 'use' : x < h.dep - 12 ? 'period' : x < h.rent - 12 ? 'dep' : x < h.mv - 3 ? 'rent' : x < h.fix - 8 ? 'mvin' : x < h.dmd - 8 ? 'fix' : 'dmd');
    const anchors = [...new Set(body.filter((i) => col(i.x) === 'mvin').map((i) => i.y))].sort((a, b) => b - a);
    if (!anchors.length) return { none: true, rows: [], owners: own };
    const near = (y: number) => anchors.reduce((a, b) => (Math.abs(b - y) < Math.abs(a - y) ? b : a), anchors[0]);
    const recs = new Map<number, Record<string, It[]>>(anchors.map((a) => [a, {}]));
    body.forEach((i) => { const c = col(i.x); const g = recs.get(near(i.y)) as Record<string, It[]>; (g[c] = g[c] || []).push(i); });
    const txt = (l: It[] | undefined, sep: string) => (l || []).sort((a, b) => b.y - a.y || a.x - b.x).map((i) => i.s).join(sep).replace(/\s+/g, ' ').trim();
    const rows = anchors.map((a) => { const g = recs.get(a) as Record<string, It[]>; return { y: a, name: txt(g.name, ''), part: txt(g.part, ' '), src: txt(g.src, ''), use: txt(g.use, ''), period: txt(g.period, ''), dep: txt(g.dep, ''), rent: txt(g.rent, ''), mvin: txt(g.mvin, ''), fix: txt(g.fix, ''), dmd: txt(g.dmd, ''), ny: (g.name || []).map((i) => i.y) }; });
    rows.forEach((r) => { if (r.name) return; let best = ''; let bd = 1e9; rows.forEach((q) => { if (!q.name) return; q.ny.forEach((y) => { const d = Math.abs(y - r.y); if (d < bd) { bd = d; best = q.name; } }); }); r.name = best; });
    return { none: false, rows: rows.map(({ y, ny, ...o }) => { void y; void ny; return o; }), owners: own };
  } catch { return null; }
};
