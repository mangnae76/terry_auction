// 매각물건명세서 그리기 자료 — 보기 · 저장(가벼운 쪽: pdf.js 없음). 바꾸기는 specDraw.ts(pdf.js), 마이는 agent/spec_draw.mjs(같은 셈).
import { getSupabase } from './supabase';

/** 글 하나 — [글, x, y(글자 밑선), 크기, 폭, 글꼴 번호] · 선 — [경로, 굵기, 색] · 칠 — [경로, 색] · 점선 — [y, x1, x2, 칠, 빈칸, 굵기] (pt, 위가 0) */
export type SpecText = [string, number, number, number, number, number];
export type SpecPage = { w: number; h: number; fonts: Array<{ n: string; c: string } | string>; texts: SpecText[]; strokes: Array<[string, number, string]>; fills: Array<[string, string]>; dashes: Array<[number, number, number, number, number, number]> };
export type SpecDraw = { v: 1; pages: SpecPage[]; ok: boolean; bad: string[]; chars: number };

/** 그리기 — 쪽마다 SVG. 글은 원본 자리 · 폭(글자 사이 간격으로만 맞춤, 글자 모양은 그대로). 글꼴: 법원 바탕 → 고운바탕, 고딕(제목 · 주석) → 본고딕, 고정폭 → 고정폭 고딕 */
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
export const SPEC_FONT_CSS = 'https://fonts.googleapis.com/css2?family=Gowun+Batang&family=Noto+Sans+KR:wght@300;400;500;700;900&family=Nanum+Gothic+Coding&display=swap';
export const specDrawHtml = (draw: SpecDraw, opts: { watermark?: boolean } = {}): string => draw.pages.map((p) => {
  /* 글꼴 — PDF 의 실제 이름으로: 법원 바탕(CourtBT) → 고운바탕, 돋움 · 휴먼고딕 · 본고딕 → 본고딕(굵기 Regular 400 · Medium 500 · Bold 700 · Black 900), 수기정 → 고정폭 고딕. 색도 원본 그대로.
     예전 자료(글꼴 이름이 없는 것)는 크기 · 글로 짐작 */
  const styleOf = (t: SpecText): { fam: string; wt: number; col: string; serif: boolean } => {
    const f = p.fonts[t[5]]; const n = typeof f === 'object' && f ? f.n : ''; const col = typeof f === 'object' && f && f.c ? f.c : '#000000';
    if (n) {
      if (/CourtBT|Batang|Myeongjo|명조|바탕/i.test(n)) return { fam: "'Gowun Batang','Nanum Myeongjo',serif", wt: 400, col, serif: true };
      if (/SugiJeong|Coding|Che$/i.test(n) && !/Dotum/i.test(n)) return { fam: "'Nanum Gothic Coding',monospace", wt: 400, col, serif: false };
      const wt = /Black|Heavy/i.test(n) ? 900 : /Bold/i.test(n) ? 700 : /Medium/i.test(n) ? 500 : /Light/i.test(n) ? 300 : 400;
      return { fam: "'Noto Sans KR',sans-serif", wt, col, serif: false };
    }
    const fam = /^전자서명완료$/.test(t[0]) ? "'Nanum Gothic Coding',monospace" : t[3] >= 13 || /^※\d|^\d+:\s/.test(t[0]) ? "'Noto Sans KR',sans-serif" : "'Gowun Batang','Nanum Myeongjo',serif";
    return { fam, wt: 400, col, serif: fam.includes('Batang') };
  };
  const out = [`<svg class="spec-pg" viewBox="0 0 ${p.w} ${p.h}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="매각물건명세서"><rect width="100%" height="100%" fill="#fff"/>`];
  p.fills.forEach(([d, c]) => out.push(`<path d="${d}" fill="${c}"/>`));
  p.dashes.forEach(([y, x1, x2, da, ga, w]) => out.push(`<path d="M${x1} ${y}H${x2}" stroke="#000" stroke-width="${w}" stroke-dasharray="${da} ${ga}"/>`));
  p.strokes.forEach(([d, w, c]) => out.push(`<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}"/>`));
  if (opts.watermark !== false) out.push(`<text x="${p.w / 2}" y="${p.h / 2}" text-anchor="middle" style="font:118px 'Gowun Batang',serif;fill:rgba(0,0,0,.075);letter-spacing:6px">열람용</text>`);
  p.texts.forEach((t) => {
    const [s, x, y, fs, w] = t; const st = styleOf(t);
    out.push(`<text x="${x}" y="${y}" font-size="${fs}" style="font-family:${st.fam};font-weight:${st.wt};fill:${st.col};white-space:pre${st.serif ? `;stroke:${st.col};stroke-width:.14px` : ''}"${s.length > 1 ? ` textLength="${w}" lengthAdjust="spacing"` : ''}>${esc(s)}</text>`);
  });
  out.push('</svg>');
  return out.join('');
}).join('');

/** 글만 — 쪽 · 줄 순서대로(AI 권리분석 · 검색에 쓴다). 같은 줄(밑선 2pt 안)은 왼쪽부터 한 칸 띄워 잇는다 */
export const specDrawText = (draw: SpecDraw): string => draw.pages.map((p) => {
  const rows: Array<{ y: number; items: SpecText[] }> = [];
  [...p.texts].sort((a, b) => a[2] - b[2] || a[1] - b[1]).forEach((t) => { const r = rows.find((x) => Math.abs(x.y - t[2]) < 2); if (r) r.items.push(t); else rows.push({ y: t[2], items: [t] }); });
  return rows.map((r) => r.items.sort((a, b) => a[1] - b[1]).map((t) => t[0]).join(' ')).join('\n');
}).join('\n\n');

/** 새 창으로 여는 한 장(HTML) — 쪽마다 A4, 인쇄하면 쪽 나눔 */
export const specDrawDocHtml = (draw: SpecDraw, title: string): string => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<link rel="stylesheet" href="${SPEC_FONT_CSS}"><style>body{margin:0;background:#e9ecf1;font-family:'Noto Sans KR',sans-serif}.bar{position:sticky;top:0;z-index:2;display:flex;gap:10px;align-items:center;padding:10px 16px;background:#213366;color:#fff;font-size:14px}.bar small{opacity:.75;font-size:12px}.wrap{display:grid;gap:14px;justify-items:center;padding:16px}.spec-pg{display:block;width:min(100%,595pt);height:auto;aspect-ratio:595/841;box-shadow:0 2px 10px rgba(0,0,0,.18)}@media print{body{background:#fff}.bar{display:none}.wrap{padding:0;gap:0}.spec-pg{width:100%;box-shadow:none;break-after:page}}</style></head>
<body><div class="bar"><b>${esc(title)}</b><small>법원 명세서 PDF 글자 그대로 다시 그린 것</small></div><div class="wrap">${specDrawHtml(draw)}</div></body></html>`;

/* ---------- 저장 — Supabase mai_docs 'saleData/dayList/specdraw/{key}' (한 건 약 10KB) ---------- */
export const SPEC_DRAW_PRE = 'saleData/dayList/specdraw/';
/** 현황조사서 그리기 자료(2026-12-15) — 마이가 법원 인쇄 화면을 PDF 로 떠 바꿔 둔 것. 서류 칸 표는 specdEntry('curst~{사건}', 이름) */
export const CURST_DRAW_PRE = 'saleData/dayList/curstdraw/';
export const loadSpecDraw = async (key: string): Promise<SpecDraw | null> => {
  const sb = await getSupabase(); if (!sb) return null;
  const path = key.startsWith('curst~') ? `${CURST_DRAW_PRE}${key.slice(6)}` : SPEC_DRAW_PRE + key;   // 'curst~{사건}' — 현황조사서
  const { data, error } = await sb.from('mai_docs').select('data').eq('path', path).maybeSingle();
  if (error || !data?.data) return null;
  const d = (data.data as { draw?: SpecDraw }).draw;
  return d && Array.isArray(d.pages) ? d : null;
};
export const saveSpecDraw = async (key: string, draw: SpecDraw, name: string): Promise<void> => {
  const sb = await getSupabase(); if (!sb) throw new Error('Supabase 설정이 없습니다');
  const { error } = await sb.from('mai_docs').upsert({ path: SPEC_DRAW_PRE + key, data: { key, name, draw, at: new Date().toISOString() }, updated_at: new Date().toISOString() }, { onConflict: 'path' });
  if (error) throw new Error(error.message);
};
/** 물건 서류 칸에 붙이는 표 — 'specd:{key}:{파일 이름}'. 열면 그리기 자료로 다시 그린다 */
export const SPECD_PREFIX = 'specd:';
export const specdEntry = (key: string, name: string) => `${SPECD_PREFIX}${key}:${encodeURIComponent(name || '매각물건명세서')}`;
export const isSpecdEntry = (entry: string) => entry.startsWith(SPECD_PREFIX);
export const specdKeyOf = (entry: string) => entry.slice(SPECD_PREFIX.length).split(':')[0];
