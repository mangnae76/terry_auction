// 대법원 물건상세 1건 → 물건 칸(2026-12-14 사용자 '추가할 때 대법원 상세 한 건 넣어서').
// 물건등록 › 검색에서 '추가'를 누르면 중계 서버(worker /api-court-detail)가 그 물건 1건의 상세를 읽어 오고(하루 보관),
// 여기서 PDF 등록과 같은 꼴(ParsedPdfAuction)에 경매 종류 · 기일내역 · 대지권 · 건물 표시 · 감정평가 요약 · 명세서 요약을 채운다.
// 소유자 · 채무자 · 채권자는 대법원이 이름을 가려(정OO) 넣지 않는다. 사진은 따로(courtPhotosOf) — 물건이 생긴 뒤 건물 전체 · 현관문은 본건사진, 개황도는 평면도 칸에 올린다.
import type { AuctionHistoryRow } from '../types/auction';
import type { ParsedPdfAuction } from './pdfAuctionImport';
import { apiPath } from './apiBase';
import { dxBetter, dxFresh, dxRowsOf } from './courtDates';

/** 중계 서버가 돌려주는 상세(대법원 응답에서 쓰는 칸만) */
export type CourtDetail = {
  base?: { csNm?: string; clmAmt?: number; csCmdcYmd?: string; csRcptYmd?: string; cortAuctnJdbnNm?: string; jdbnTelno?: string; cortOfcNm?: string };
  dstrt?: Array<{ dstrtDemnLstprdYmd?: string }>;
  info?: { ndstrcRghCtt?: string | null; sprfcExstcDts?: string | null; gdsSpcfcRmk?: string | null; tprtyRnkHypthcStngDts?: string | null; dspslGdsRmk?: string | null; gdsSpcfcWrtYmd?: string | null };
  dxdy?: Array<{ dxdyYmd?: string; dxdyHm?: string; auctnDxdyKndCd?: string; auctnDxdyRsltCd?: string | null; tsLwsDspslPrc?: number; dspslAmt?: number | null }>;
  land?: Array<Array<{ landArDts?: string; rgltRateDnmnVal?: string; rgltRateNmrtVal?: string }>>;
  bld?: Array<Array<{ rletDvsDts?: string; bldSdtrDtlDts?: string }>>;
  aee?: Array<{ text?: string; cd?: string }>;
  remark?: string | null;
  pics?: Array<{ kind?: string; file?: string; url?: string }>;
};

const iso = (v?: string | null) => (/^\d{8}$/.test(String(v ?? '')) ? `${v!.slice(0, 4)}-${v!.slice(4, 6)}-${v!.slice(6, 8)}` : '');
const pyeong = (m2: number) => Math.round(m2 * 0.3025 * 100) / 100;
const unEsc = (s?: string | null) => String(s ?? '').replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
/** 기일 결과 코드 — 대법원 '기일결과'(001 매각 · 002 유찰 · 그 밖은 원문 없이 비움) */
const RESULT: Record<string, string> = { '001': '매각', '002': '유찰', '003': '변경', '004': '취하', '005': '기각', '006': '정지', '007': '연기', '008': '취소' };

/** 회차가 비었거나 지난 회차에서 멈춘 상세면 받아 둔 사건 기일내역으로 채운다(services/courtDates). 없으면 그대로 */
const withDates = async <T extends CourtDetail | null>(d: T, cd: string, cs: string, itemNo: number): Promise<T | CourtDetail> => {
  if (d && dxFresh(d.dxdy)) return d;
  const raw = await fetch(`${SB_THUMB}/doc/${cd}/${cs}/dxdy.json`, { cache: 'no-cache', signal: AbortSignal.timeout(2500) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const rows = dxRowsOf(raw, Math.max(1, Number(itemNo) || 1));
  if (!dxBetter(d?.dxdy, rows)) return d;
  return d ? { ...d, dxdy: rows } : { base: {}, dxdy: rows, pics: [] };
};

/** 법원 물건 고유번호(docid = 법원코드 7 + 사건 14 + …) · 물건번호 → 중계 서버에서 상세 1건 */
export const fetchCourtDetail = async (docid: string, itemNo: number, allPics = false): Promise<CourtDetail | null> => {
  const cd = String(docid ?? '').slice(0, 7); const cs = String(docid ?? '').slice(7, 21);
  if (!/^B\d{6}$/.test(cd) || !/^\d{14}$/.test(cs)) return null;
  const r = await fetch(apiPath(`/api-court-detail?cd=${cd}&cs=${cs}&seq=${Math.max(1, Number(itemNo) || 1)}${allPics ? '&pics=url' : ''}`));   // allPics — 매물목록 상세(사진 전부 보기만) · 사진은 주소만(한 장씩 따로 받음, 2026-12-15 — 사진을 글로 넣어 6MB · 5초 걸렸다)
  const d = await withDates(r.ok ? (await r.json()) as CourtDetail : null, cd, cs, itemNo);
  if (!d) throw new Error(`대법원 상세를 읽지 못했습니다(${r.status})`);
  return d;
};

/** 위치도 한 장에 호별배치도 · 내부구조도를 같이 넣어 온 감정평가(서광더뷰 2026타경30464, 2026-12-20 사용자 '왜 도면이 없어?') —
 *  법원 도면이 한 장도 없을 때만, 위치도 중 흰 바탕 칸이 있는 장을 도면 칸에도 넣는다(지적 칸에는 그대로).
 *  기준: 높이 22% 띠의 흰 점(248 초과) 비율 45% 이상 — 위치도 85장에서 도면 든 장 0.68 이상 · 지도뿐인 장 0.19 이하로 갈렸다 */
const mapHasPlan = async (url: string): Promise<boolean> => {
  const bm = await createImageBitmap(await (await fetch(url, { signal: AbortSignal.timeout(1500) })).blob()); const W = 160; const H = 200; const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true })!; g.imageSmoothingQuality = 'high'; g.drawImage(bm, 0, 0, W, H); const p = g.getImageData(0, 0, W, H).data;
  const row = Array.from({ length: H }, (_, y) => { let n = 0; for (let x = 12; x < 148; x += 1) { const i = (y * W + x) * 4; if (Math.min(p[i], p[i + 1], p[i + 2]) > 248) n += 1; } return n / 136; });
  const N = 44; let sum = 0; let best = 0; row.forEach((v, y) => { sum += v; if (y >= N) sum -= row[y - N]; if (y >= N - 1) best = Math.max(best, sum / N); }); return best >= 0.45;
};
const withMapPlans = async (pics: { kind: string; url: string }[]): Promise<{ kind: string; url: string }[]> => {
  if (typeof document === 'undefined' || pics.some((p) => p.kind === 'plan' || p.kind === 'etc')) return pics;
  const maps = pics.filter((p) => p.kind === 'map').slice(0, 12); if (!maps.length) return pics;
  const hit = await Promise.all(maps.map((p) => mapHasPlan(p.url).catch(() => false))); return [...pics, ...maps.filter((_, i) => hit[i]).map((p) => ({ ...p, kind: 'plan', url: `${p.url}#map` }))];   // #map — 지도와 섞인 장 표시: 크게 보기에서 건물에 겹치지 않고 원본만(한 집 내부구조도를 건물 전체에 덮지 않게)
};

/** 스토리지에 미리 넣어 둔 상세(사진 미리 넣기 작업 · 워커가 쓴 detail.json + ph.json) — 대법원에 묻지 않아 1초 안에 나온다(2026-12-16 사용자 '상세 사진 5초').
 *  사진 주소는 워커를 거치지 않고 스토리지 사진으로 바로. 없으면 null — 그때는 fetchCourtDetail 로. 기일 · 최저가는 뒤에서 대법원 값으로 덮는다(부르는 쪽) */
const SB_THUMB = `${String((import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '').replace(/\/$/, '')}/storage/v1/object/public/court-thumb`;
export const fetchCourtDetailKept = async (docid: string, itemNo: number): Promise<CourtDetail | null> => {
  const cd = String(docid ?? '').slice(0, 7); const cs = String(docid ?? '').slice(7, 21);
  if (!/^B\d{6}$/.test(cd) || !/^\d{14}$/.test(cs) || !/^https:/.test(SB_THUMB)) return null;
  const k = `${SB_THUMB}/${cd}/${cs}/${Math.max(1, Number(itemNo) || 1)}`;
  const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 2500);   // 스토리지가 늦으면 기다리지 않고 대법원 길로
  try {
    const get = (u: string) => fetch(u, { signal: ac.signal, cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [d, ph] = await Promise.all([get(`${k}/detail.json`), get(`${k}/ph.json`)]) as [CourtDetail | null, string[] | null];
    if (!d || !Array.isArray((d as { pics?: unknown }).pics)) return null;
    const pics = ((d as { pics: { kind: string; url: string }[] }).pics);
    const ok = Array.isArray(ph) && ph.length === pics.length && ph.every((h) => /^[0-9a-f]{20}$/.test(String(h)));
    (d as { pics: { kind: string; url: string }[] }).pics = ok ? pics.map((p, i) => ({ ...p, url: `${SB_THUMB}/${cd}/${cs}/ph/${ph![i]}` })) : pics;
    if (ok) (d as { pics: { kind: string; url: string }[] }).pics = await withMapPlans((d as { pics: { kind: string; url: string }[] }).pics);
    return await withDates(d, cd, cs, itemNo);
  } finally { clearTimeout(tm); }
};

/** 목록 카드 사진 주소 — 건물 전체 사진 한 장(중계 서버가 물건마다 대법원에 한 번만 묻고 30일 보관, 2026-12-15) */
export const courtThumbUrl = (docid: string, itemNo: number, shop = false): string => {   // shop — 상가는 감정평가 마지막 장(2026-12-15)
  const cd = String(docid ?? '').slice(0, 7); const cs = String(docid ?? '').slice(7, 21);
  if (!/^B\d{6}$/.test(cd) || !/^\d{14}$/.test(cs)) return '';
  return apiPath(`/api-court-thumb?cd=${cd}&cs=${cs}&seq=${Math.max(1, Number(itemNo) || 1)}&v=6${shop ? '&f=w' : ''}`);   // v=3 — 주거 감정평가 첫 장 · 상가 감정평가 마지막 장(전경도 첫 장은 출입문 · 표지판일 때가 많다, 2026-12-15 사진 확인)   // v=2 — 감정평가 건물 전경 사진으로 바꿈(브라우저가 예전 사진을 기억하지 않게)
};

/** 목록 카드 값 — 대지권 면적 · 특수 내용 글(매각물건명세서 비고 등). 중계 서버가 물건마다 대법원에 한 번만 묻고 30일 보관(2026-12-15) */
export const fetchCourtBrief = async (docid: string, itemNo: number): Promise<{ land: number; txt: string; pic: boolean } | null> => {
  const cd = String(docid ?? '').slice(0, 7); const cs = String(docid ?? '').slice(7, 21);
  if (!/^B\d{6}$/.test(cd) || !/^\d{14}$/.test(cs)) return null;
  const r = await fetch(apiPath(`/api-court-brief?cd=${cd}&cs=${cs}&seq=${Math.max(1, Number(itemNo) || 1)}`));
  if (!r.ok) throw new Error(`brief ${r.status}`);
  return (await r.json()) as { land: number; txt: string; pic: boolean };
};

/** 상세 → 물건 칸. 이미 있는 값(목록에서 온 감정가 · 최저가 등)은 기일내역으로만 바꾼다 */
export const applyCourtDetail = (p: ParsedPdfAuction, d: CourtDetail | null): ParsedPdfAuction => {
  if (!d) return p;
  const r: ParsedPdfAuction = { ...p, buildingHeader: { ...p.buildingHeader } };
  const b = d.base ?? {};
  if (/강제/.test(b.csNm ?? '')) r.auctionKind = '강제';
  else if (/임의/.test(b.csNm ?? '')) r.auctionKind = '임의';
  if (b.cortAuctnJdbnNm) r.courtDept = b.cortAuctnJdbnNm;
  if (b.jdbnTelno) r.courtPhone = b.jdbnTelno;
  const start = iso(b.csCmdcYmd); if (start) r.caseStartDate = start;
  const dd = iso(d.dstrt?.[0]?.dstrtDemnLstprdYmd); if (dd) r.distributionRequestDate = dd;

  // 기일내역 — 매각기일(종류 01)만 회차로 센다. 다음 기일 이후는 '예정'
  const sales = (d.dxdy ?? []).filter((x) => x.auctnDxdyKndCd === '01' && iso(x.dxdyYmd));
  if (sales.length) {
    const hist: AuctionHistoryRow[] = sales.map((x, i) => ({
      round: `${i + 1}차`, date: iso(x.dxdyYmd), minPrice: Number(x.tsLwsDspslPrc) || 0,
      result: RESULT[String(x.auctnDxdyRsltCd ?? '')] ?? (iso(x.dxdyYmd) >= (r.eventDate || '') ? '예정' : ''),
    }));
    r.auctionHistory = hist;
    const cur = hist.find((h) => h.date === r.eventDate) ?? hist[hist.length - 1];
    if (cur) { r.auctionRound = cur.round; if (cur.minPrice) r.minimumBidValue = cur.minPrice; }
  }

  // 대지권 — 지분(분자)을 더한다. 대지 전체 면적은 표제부 칸에
  //  필지가 여럿이어도 대지권 하나면 줄마다 같은 지분(7.13/257)이 되풀이된다 — 같은 (분모, 분자)는 한 번만(천호동 562 · 두 필지 115 + 142 = 257)
  const lands = (d.land ?? []).flat();
  const uniq = new Map(lands.filter((x) => Number(x.rgltRateNmrtVal) > 0).map((x) => [`${x.rgltRateDnmnVal}|${x.rgltRateNmrtVal}`, x]));
  const share = [...uniq.values()].reduce((s, x) => s + (Number(x.rgltRateNmrtVal) || 0), 0);
  if (share > 0) { r.landAreaM2 = Math.round(share * 10000) / 10000; r.landAreaPyeong = pyeong(r.landAreaM2); }
  const dn = [...new Set([...uniq.values()].map((x) => Number(x.rgltRateDnmnVal) || 0))];
  const landTotal = dn.length === 1 && dn[0] > 0 ? `${dn[0]}㎡` : lands.find((x) => x.landArDts)?.landArDts;
  if (landTotal) r.buildingHeader.landAreaTotal ||= landTotal;

  // 건물 표시 — 1동 '…지붕 4층' → 전체 층수, 전유 '구조 51.07㎡' → 구조
  const blds = (d.bld ?? []).flat();
  const whole = blds.find((x) => /동/.test(x.rletDvsDts ?? ''))?.bldSdtrDtlDts ?? '';
  const top = /지붕\s*(\d+)\s*층/.exec(whole) ?? /(\d+)\s*층\s*$/m.exec(whole.split('\n')[0] ?? '');
  if (top) r.buildingHeader.floors ||= `0층 / ${top[1]}층`;
  const own = blds.find((x) => /전유/.test(x.rletDvsDts ?? ''))?.bldSdtrDtlDts ?? '';
  const st = /(\S+구조)/.exec(own); if (st) { r.structureType = st[1]; r.buildingHeader.unitStructure ||= st[1]; }

  // 메모 — 청구금액 · 인수되는 권리 · 최선순위 · 감정평가 요약(위치 · 교통)
  const won = (n?: number) => (n ? `${Number(n).toLocaleString('ko-KR')}원` : '');
  const info = d.info ?? {};
  const aee = (d.aee ?? []).map((x) => unEsc(x.text)).filter(Boolean);
  r.notes = [
    b.clmAmt ? `청구금액 ${won(b.clmAmt)}` : '',
    info.tprtyRnkHypthcStngDts ? `최선순위 ${unEsc(info.tprtyRnkHypthcStngDts)}` : '',
    info.ndstrcRghCtt ? `인수되는 권리 ${unEsc(info.ndstrcRghCtt)}` : '',
    info.sprfcExstcDts ? `지상권 ${unEsc(info.sprfcExstcDts)}` : '',
    info.gdsSpcfcRmk ? `명세서 비고 ${unEsc(info.gdsSpcfcRmk)}` : '',
    ...aee.slice(0, 2),
  ].filter(Boolean).join(' / ').slice(0, 900) || r.notes;
  return r;
};

/** 사진 — 중계 서버가 고른 건물 전체(whole) · 현관문(door) · 개황도(plan → 평면도 칸). JPEG 바이트 */
export const COURT_PIC_PLAN = 'plan';
export type CourtPicKind = 'whole' | 'door' | 'plan';
export const courtPhotosOf = (d: CourtDetail | null): Array<{ kind: CourtPicKind; plan: boolean; blob: Blob }> =>
  (d?.pics ?? []).filter((x) => x.file).map((x) => {
    const bin = atob(String(x.file)); const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) u8[i] = bin.charCodeAt(i);
    const kind = (['whole', 'door', 'plan'].includes(String(x.kind)) ? x.kind : 'whole') as CourtPicKind;
    return { kind, plan: kind === 'plan', blob: new Blob([u8], { type: 'image/jpeg' }) };
  });

/** 앱 물건 → 우리 스토리지 법원 사진(2026-12-19 사용자 '앱 사진 칸에 건물 사진 하나랑 도면'). 물건에 법원 코드가 없어
 *  법원 이름(부천지원 · 인천지방법원)으로 courtItems 문서의 첫 줄 id 앞 7자(법원 코드)를 찾고, 사건번호 2026타경502233 → 20260130502233.
 *  스토리지 detail.json · ph.json(사진 미리 넣기)만 읽는다 — 없으면 빈 값(대법원에 묻지 않음) */
let COURT_CD: Promise<Array<{ id: string; cd: string }>> | null = null;
/** 사진 고르기 — 웹 지도보기 사진 칸(lsPhFlat · LS_PH)과 같은 규칙: 건물 사진은 감정평가 첫 장(상가 · 업무는 감정평가 마지막 장), 없으면 전경.
 *  도면은 법원 '도면' + '기타'(건물개황도). 지적 · 위치도(map)는 넣지 않는다(도면이 같이 든 위치도는 fetchCourtDetailKept 가 도면으로 넣어 준다) */
export const courtShotPick = (pics: Array<{ kind?: string; url?: string }>, propertyKind = ''): { whole: string[]; plan: string[] } => {
  const of = (k: string) => pics.filter((p) => p.kind === k && p.url).map((p) => String(p.url));
  const ap = of('appr'); const shop = /근린|상가|점포|판매|사무|업무/.test(propertyKind);
  const first = (shop ? ap[ap.length - 1] : ap[0]) || of('whole')[0] || '';
  return { whole: first ? [first] : [], plan: [...of('plan'), ...of('etc')] };
};
export const courtKeptShotsFor = async (courtName: string, caseNumber: string, itemNo: string | number, propertyKind = '', livePlan = false): Promise<{ whole: string[]; plan: string[] }> => {
  const none = { whole: [] as string[], plan: [] as string[] };
  const m = /(\d{4})\s*타경\s*(\d+)/.exec(String(caseNumber ?? '')); if (!m) return none;
  if (!COURT_CD) COURT_CD = (async () => {
    const { getSupabase } = await import('./supabase');
    const sb = await getSupabase(); if (!sb) return [];
    const { data } = await sb.from('cache_docs').select('id, r0:payload->rows->0->>id').eq('collection', 'courtItems');
    return ((data ?? []) as Array<{ id: string; r0: string | null }>).filter((d) => /^B\d{6}/.test(String(d.r0 ?? ''))).map((d) => ({ id: d.id, cd: String(d.r0).slice(0, 7) }));
  })().catch(() => { COURT_CD = null; return []; });
  const n0 = String(courtName ?? '').replace(/\s+/g, ''); if (!n0) return none;
  const list = await COURT_CD;
  const n1 = n0.replace(/지방법원(?=.+지원$)/, '');   /* '대구지방법원 서부지원' → '대구서부지원' */
  const hit = list.find((c) => /지원$/.test(c.id) && (n0.endsWith(c.id) || n1 === c.id)) || list.find((c) => n0 === c.id || n0.startsWith(c.id));
  if (!hit) return none;
  const docid = `${hit.cd}${m[1]}0130${m[2].padStart(6, '0')}`;
  if (livePlan) {   // 도면만 중계 서버(대법원 상세)에서 — 스토리지 보관본을 못 읽을 때 쓰는 길(2027-01-02 사용자 '도면 넣어줘 · 법원 사이트 접속해서 받아도 괜찮아')
    const live = await fetchCourtDetail(docid, Number(itemNo) || 1, true);   // 못 읽으면 던진다 — '도면 없음'으로 적지 않게
    return { whole: [], plan: courtShotPick((live?.pics ?? []) as Array<{ kind?: string; url?: string }>, propertyKind).plan };
  }
  const d = await fetchCourtDetailKept(docid, Number(itemNo) || 1).catch(() => null);
  return courtShotPick((d?.pics ?? []) as Array<{ kind?: string; url?: string }>, propertyKind);
};
