// 사건 기일내역(법원 '기일내역' 탭 JSON, 스토리지 doc/{cd}/{cs}/dxdy.json) → 상세의 회차 꼴(2026-12-20 사용자 '검암동 물건에 유찰 · 진행 내용이 없어').
// 유찰 뒤 다음 공고 전까지 법원은 물건 상세를 비워 둔다 — 새로 예정이 된 물건은 회차가 없거나 지난 회차에서 멈췄다. 사건 기일내역에는 그동안에도 전부 있다.
export type DxRow = { dxdyYmd: string; dxdyHm: string; auctnDxdyKndCd: string; auctnDxdyRsltCd: string | null; tsLwsDspslPrc: number; dspslAmt: number | null };
const KIND: Record<string, string> = { 매각기일: '01', 매각결정기일: '02' };
const RES: Array<[RegExp, string]> = [[/^매각/, '001'], [/유찰/, '002'], [/변경/, '003'], [/취하/, '004'], [/기각/, '005'], [/정지/, '006'], [/연기/, '007'], [/취소/, '008']];

export const dxRowsOf = (raw: unknown, seq: number): DxRow[] => {
  const ls = (raw as { data?: { dlt_dxdyDtsLst?: unknown } } | null)?.data?.dlt_dxdyDtsLst;
  return (Array.isArray(ls) ? ls as Array<Record<string, unknown>> : []).filter((x) => (Number(x.dspslGdsSeq) || 1) === seq).flatMap((x) => {
    const m = /^(\d{4})\.(\d{2})\.(\d{2})(?:\((\d{2}):(\d{2})\))?/.exec(String(x.dxdyTime ?? '')); const kd = KIND[String(x.auctnDxdyKndNm ?? '')];
    if (!m || !kd) return [];
    const rs = String(x.dxdyRslt ?? ''); const amt = /\(([\d,]+)원\)/.exec(rs);
    return [{ dxdyYmd: m[1] + m[2] + m[3], dxdyHm: m[4] ? m[4] + m[5] : '', auctnDxdyKndCd: kd, auctnDxdyRsltCd: kd === '01' ? (RES.find(([re]) => re.test(rs))?.[1] ?? null) : null,
      tsLwsDspslPrc: Number(String(x.tsLwsDspslPrc ?? '').replace(/[^0-9]/g, '')) || 0, dspslAmt: amt ? Number(amt[1].replace(/,/g, '')) : null }];
  }).sort((a, b) => a.dxdyYmd.localeCompare(b.dxdyYmd));
};
const kstYmd = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
type AnyRow = { dxdyYmd?: string; auctnDxdyKndCd?: string; auctnDxdyRsltCd?: string | null };
const sales = (rows: unknown) => (Array.isArray(rows) ? rows as AnyRow[] : []).filter((x) => x.auctnDxdyKndCd === '01');
/** 회차가 지금 것인가 — 앞으로의 매각기일이 있거나 마지막 회차가 매각 */
export const dxFresh = (rows: unknown, today = kstYmd()): boolean => {
  const h = sales(rows); if (!h.length) return false;
  const last = h.reduce((a, b) => (String(b.dxdyYmd) >= String(a.dxdyYmd) ? b : a));
  return last.auctnDxdyRsltCd === '001' || (String(last.dxdyYmd) >= today && !last.auctnDxdyRsltCd);
};
/** 받아 둔 기일내역이 지금 회차보다 많거나 같을 때만 그것으로 */
export const dxBetter = (had: unknown, got: DxRow[]): boolean => { const n = sales(got).length; return n > 0 && n >= sales(had).length; };
