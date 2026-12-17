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
