// 매각물건명세서 — PDF 를 '그리기 자료'로(2026-12-15 사용자 '용량도 적고 서버 부담도 없게, 원본과 똑같이').
// PDF 안의 글자(글 · 위치 · 크기 · 폭) · 선 · 회색 칸을 좌표 그대로 뽑아 두고, 화면은 그 좌표에 그대로 다시 그린다(SVG).
// 글은 PDF 에 든 글자 그대로(옮겨 적거나 AI 가 읽지 않음). 바꿀 때마다 깨진 글자를 검사해 하나라도 있으면 ok=false — 그 건은 원본 PDF 를 남긴다.
// 한 건 약 10KB(원본 PDF 약 400KB). 내려받을 때 찍히는 '개인정보유출주의 … 다운로드일시' 줄은 뺀다.
import { GlobalWorkerOptions, getDocument, OPS } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

if (typeof window !== 'undefined' && !GlobalWorkerOptions.workerSrc) GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

import type { SpecDraw, SpecPage, SpecText } from './specDrawView';
export type { SpecDraw } from './specDrawView';

const r1 = (v: number) => Math.round(v * 10) / 10;
/** 깨진 글자 — 대체 문자(�) · 사용자 정의 영역 · 제어 문자 */
const BAD_RE = /[�-\u0000-\u0008\u000B\u000C\u000E-\u001F]/;
const STAMP_RE = /개인정보유출주의|다운로드일시/;

export const pdfToSpecDraw = async (bytes: Uint8Array): Promise<SpecDraw> => {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const pages: SpecPage[] = []; const bad: string[] = []; let chars = 0;
  for (let pn = 1; pn <= doc.numPages; pn += 1) {
    const p = await doc.getPage(pn); const vp = p.getViewport({ scale: 1 }); const H = vp.height;
    const tc = await p.getTextContent();
    const ol = await p.getOperatorList();
    /* 글꼴마다 실제 이름(NotoSansKR-Bold · CourtBT …)과 그 글꼴로 쓴 글자 색 — 화면이 굵기 · 색 · 글꼴 종류를 원본대로 고른다 */
    const fontColor = new Map<string, string>();
    const runs: Array<{ fn: string; fc: string; t: string }> = [];   // 글자 묶음마다 색 — 같은 글꼴을 다른 색으로 쓴 곳(탭 파랑 · 회색)도 글마다 맞춘다
    { let fc = '#000000'; let fn = ''; const fs: Array<[string, string]> = [];
      for (let i = 0; i < ol.fnArray.length; i += 1) { const f = ol.fnArray[i]; const a = ol.argsArray[i] as unknown[];
        if (f === OPS.save) fs.push([fc, fn]); else if (f === OPS.restore) { const x = fs.pop(); if (x) [fc, fn] = x; }
        else if (f === OPS.setFillRGBColor) fc = typeof a[0] === 'string' ? String(a[0]) : `#${(a as number[]).slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
        else if (f === OPS.setFillGray) { const g = Math.round(Number(a[0]) * 255).toString(16).padStart(2, '0'); fc = `#${g}${g}${g}`; }
        else if (f === OPS.setFont) fn = String(a[0]);
        else if (f === OPS.showText || f === OPS.showSpacedText) { if (fn && !fontColor.has(fn)) fontColor.set(fn, fc);
          const g = (f === OPS.showText ? a[0] : (a[0] as unknown[]).filter((x) => typeof x === 'object')) as Array<{ unicode?: string } | null>;
          const t = g.map((x) => (x && x.unicode) || '').join('').replace(/\s+/g, ''); if (t) runs.push({ fn, fc, t }); } } }
    const realName = (id: string) => { try { return String((p.commonObjs.get(id) as { name?: string }).name ?? '').replace(/^[A-Z]{6}\+/, ''); } catch { return ''; } };
    const runAt = new Map<string, number>();
    const fontIdx = new Map<string, number>(); const fonts: Array<{ n: string; c: string }> = []; const texts: SpecText[] = [];
    for (const it of tc.items as Array<{ str: string; transform: number[]; width: number; fontName: string }>) {
      if (!it.str || !it.str.trim() || STAMP_RE.test(it.str)) continue;
      if (BAD_RE.test(it.str)) bad.push(it.str.slice(0, 40));
      const key0 = it.str.replace(/\s+/g, ''); let col = fontColor.get(it.fontName) ?? '#000000';
      /* 그린 순서대로 — 이 글의 첫 글자로 시작하는 다음 묶음의 색(법원 인쇄 PDF 는 글자마다 따로 그려 글꼴 이름으로는 짝이 안 맞았다) */
      const c0 = key0.charAt(0); const from = runAt.get('') ?? 0;
      let fnUse = it.fontName;
      for (let r = from; r < runs.length && r < from + 400; r += 1) { if (runs[r].t.charAt(0) === c0) { col = runs[r].fc; fnUse = runs[r].fn || it.fontName; runAt.set('', r + 1); break; } }
      const fkey = `${fnUse}|${col}`;
      if (!fontIdx.has(fkey)) { const f = { n: realName(fnUse), c: col }; const same = fonts.findIndex((x) => x.n === f.n && x.c === f.c); fontIdx.set(fkey, same >= 0 ? same : fonts.length); if (same < 0) fonts.push(f); }   // 같은 글꼴 · 색은 한 칸
      texts.push([it.str, r1(it.transform[4]), r1(H - it.transform[5]), r1(Math.abs(it.transform[3])), r1(it.width), fontIdx.get(fkey)!]);
      chars += it.str.length;
    }
    let ctm = [1, 0, 0, 1, 0, 0]; const st: Array<[number[], number, number[], number[]]> = []; let lw = 1; let fill = [0, 0, 0]; let stroke = [0, 0, 0];
    const mul = (a: number[], b: number[]) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
    const tp = (x: number, y: number) => [r1(ctm[0] * x + ctm[2] * y + ctm[4]), r1(H - (ctm[1] * x + ctm[3] * y + ctm[5]))];
    const rgb = (a: unknown[]) => (typeof a[0] === 'string' ? [1, 3, 5].map((i) => parseInt(String(a[0]).slice(i, i + 2), 16)) : (a as number[]).slice(0, 3));
    const hex = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
    const strokes: Array<[string, number, string]> = []; const fills: Array<[string, string]> = [];
    for (let i = 0; i < ol.fnArray.length; i += 1) {
      const f = ol.fnArray[i]; const a = ol.argsArray[i] as unknown[];
      if (f === OPS.save) st.push([ctm.slice(), lw, fill, stroke]);
      else if (f === OPS.restore) { const s = st.pop(); if (s) [ctm, lw, fill, stroke] = s; }
      else if (f === OPS.transform) ctm = mul(ctm, a as number[]);
      else if (f === OPS.setLineWidth) lw = Number(a[0]);
      else if (f === OPS.setFillRGBColor) fill = rgb(a); else if (f === OPS.setStrokeRGBColor) stroke = rgb(a);
      else if (f === OPS.setFillGray) fill = [Number(a[0]) * 255, Number(a[0]) * 255, Number(a[0]) * 255];
      else if (f === OPS.setStrokeGray) stroke = [Number(a[0]) * 255, Number(a[0]) * 255, Number(a[0]) * 255];
      else if (f === OPS.constructPath) {
        const paint = a[0] as number; const d = ((a[1] as unknown[])[0] ?? []) as ArrayLike<number>; let k = 0; let s = '';
        while (k < d.length) {
          const o = d[k++];
          if (o === 0) { const [x, y] = tp(d[k], d[k + 1]); s += `M${x} ${y}`; k += 2; }
          else if (o === 1) { const [x, y] = tp(d[k], d[k + 1]); s += `L${x} ${y}`; k += 2; }
          else if (o === 2) { s += `C${tp(d[k], d[k + 1])} ${tp(d[k + 2], d[k + 3])} ${tp(d[k + 4], d[k + 5])}`; k += 6; }
          else if (o === 3) { s += `Q${tp(d[k], d[k + 1])} ${tp(d[k + 2], d[k + 3])}`; k += 4; }
          else if (o === 4) s += 'Z';
          else break;
        }
        const sc = Math.hypot(ctm[0], ctm[1]); const w = Math.round(lw * sc * 1000) / 1000;
        if (paint === OPS.stroke || paint === OPS.closeStroke) strokes.push([s, w, hex(stroke)]);
        else if (paint === OPS.fill || paint === OPS.eoFill) fills.push([s, hex(fill)]);
        else if (paint === OPS.fillStroke || paint === OPS.eoFillStroke || paint === OPS.closeFillStroke || paint === OPS.closeEOFillStroke) { fills.push([s, hex(fill)]); strokes.push([s, w, hex(stroke)]); }
      }
    }
    // 가볍게 — 짧은 가로 조각이 줄지어 있으면 점선 한 줄로, 같은 굵기 · 색 선은 한 경로로, 흰 칠은 뺀다
    const keep: Array<[string, number, string]> = []; const segs = new Map<string, Set<string>>();
    for (const [d, w, c] of strokes) {
      const m = /^M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)$/.exec(d);
      if (m) { const [x1, y1, x2, y2] = m.slice(1).map(Number); if (Math.abs(y1 - y2) < 0.05 && Math.abs(x2 - x1) < 8) { const key = `${y1}|${w}|${c}`; if (!segs.has(key)) segs.set(key, new Set()); segs.get(key)!.add(`${Math.min(x1, x2)}|${Math.max(x1, x2)}`); continue; } }
      keep.push([d, w, c]);
    }
    const dashes: SpecPage['dashes'] = [];
    for (const [key, set] of segs) {
      const [y, w, c] = key.split('|'); const xs = [...set].map((v) => v.split('|').map(Number)).sort((p1, p2) => p1[0] - p2[0]);
      if (xs.length < 4) { xs.forEach(([x1, x2]) => keep.push([`M${x1} ${y}L${x2} ${y}`, Number(w), c])); continue; }
      dashes.push([Number(y), xs[0][0], xs[xs.length - 1][1], r1(xs[0][1] - xs[0][0]), r1(xs[1][0] - xs[0][1]), Number(w)]);
    }
    const by = new Map<string, string[]>(); keep.forEach(([d, w, c]) => { const k = `${w}|${c}`; if (!by.has(k)) by.set(k, []); by.get(k)!.push(d); });
    pages.push({ w: vp.width, h: H, fonts, texts, strokes: [...by].map(([k, ds]) => { const [w, c] = k.split('|'); return [ds.join(''), Number(w), c] as [string, number, string]; }),
      fills: fills.filter(([, c]) => c !== '#ffffff'), dashes });
  }
  return { v: 1, pages, ok: bad.length === 0 && chars > 0, bad, chars };
};
