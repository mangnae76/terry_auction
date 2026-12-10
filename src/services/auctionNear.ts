// 시세예측 빌라 — 낙찰 자료(saleData/main, 운영 전용)를 동 단위로 골라 쓴다(2026-11-29 시안 v7, docs/시세예측-v7-대조표.md).
// 읽기만 한다. 좌표는 없어서 화면이 지번으로 찾는다(실거래와 같은 길).
import { shallowRef } from 'vue';
import { loadAgentDatasetCached, type SaleRecord } from './agentRemote';
import { fillSaleYears } from './saleYears';
import { buildingName } from './saleAnalysis';

export type AucRec = {
  /** 화면 안 번호 */
  i: number;
  cs: string;
  /** 'YYYY.MM.DD' */
  date: string;
  /** 비교용 'YYYYMMDD' */
  ymd: string;
  ap: number;
  low: number;
  pr: number;
  /** 낙찰가율(%) */
  rate: number;
  fails: number;
  bids: number;
  area: number;
  year: number;
  floor: number;
  /** '201' — 호 숫자만 */
  ho: string;
  /** 지번 '640-4' */
  lot: string;
  name: string;
  addr: string;
};

const num = (v: unknown) => { const n = Number(String(v ?? '').replace(/[^\d.-]/g, '')); return Number.isFinite(n) ? n : 0; };
const ymdOf = (v: unknown) => { const m = String(v ?? '').match(/(\d{4})\D?(\d{1,2})\D?(\d{1,2})/); return m ? `${m[1]}${m[2].padStart(2, '0')}${m[3].padStart(2, '0')}` : ''; };
const VILLA = /다세대|연립|빌라|도시형/;
/** 낙찰가율(%) — 자료에 0.7(=70%)처럼 소수로 든 것도 있어 3 이하면 100을 곱한다. 없으면 낙찰가 ÷ 감정가 */
const rateOf = (v: number, pr: number, ap: number) => (v > 0 ? (v <= 3 ? v * 100 : v) : ap ? (pr / ap) * 100 : 0);

let all: Promise<SaleRecord[]> | null = null;
/** 모은 낙찰 전부 — 한 번만 받는다(같은 창 안) */
const loadAll = () => (all ??= loadAgentDatasetCached().catch(() => { all = null; return [] as SaleRecord[]; }));

/** 여러 동의 낙찰 건수 · 낙찰가율을 한 번에(거래랭킹 경매비중) — 동마다 auctionsOfDong 을 부르면 전체 낙찰을 동 수만큼 다시 훑고 건축연도까지 채워
 *  경기도(동 800여 곳)에서 칩이 한참 안 떴다(2026-12-07 사용자 '너무 느려'). 고르는 규칙은 auctionsOfDong 과 같다(시도 앞 두 글자 · 동 이름 · 빌라 · 매각가 있음) */
export const auctionStatsOfDongs = async (sido: string, dongs: string[], fromYmd: string): Promise<Map<string, { n: number; rates: number[] }>> => {
  const every = await loadAll(); const sd = String(sido ?? '').slice(0, 2);
  const recs: Array<{ c: string; rate: number }> = [];
  every.forEach((r) => {
    const addr = String(r['소재지'] ?? ''); if (sd && !(addr.startsWith(sd) || addr.includes(sd))) return;
    const kind = String(r['종류'] ?? ''); if (kind && !VILLA.test(kind)) return;
    const pr = num(r['매각가']); const ymd = ymdOf(r['매각일']); if (!(pr > 0) || !ymd || ymd < fromYmd) return;
    recs.push({ c: addr.replace(/\s+/g, ''), rate: rateOf(num(r['매각가율']), pr, num(r['감정가'])) });
  });
  const out = new Map<string, { n: number; rates: number[] }>();
  dongs.forEach((d) => { const dc = d.replace(/\s+/g, ''); if (!dc) return; const hit = recs.filter((x) => x.c.includes(dc)); if (hit.length) out.set(d, { n: hit.length, rates: hit.map((x) => x.rate).filter((v) => v > 0) }); });
  return out;
};
/** 그 동(읍면동) 빌라 낙찰 — 매각된 것만(매각가 있는 것). 시도 앞 두 글자 · 동 이름으로 고른다 */
export const auctionsOfDong = async (sido: string, dong: string): Promise<AucRec[]> => {
  if (!dong) return [];
  const every = await loadAll();
  const sd = String(sido ?? '').slice(0, 2);
  const dongC = dong.replace(/\s+/g, '');
  // 띄어쓰기 없이 견준다 — 군 지역은 실거래 이름이 '영흥면내리', 소재지는 '영흥면 내리'로 온다(2026-12-01)
  const recs = every.filter((r) => { const addr = String(r['소재지'] ?? ''); return addr.replace(/\s+/g, '').includes(dongC) && (!sd || addr.startsWith(sd) || addr.includes(sd)); });
  await fillSaleYears(recs).catch(() => 0);   // 이 동 사례만 건축연도 채우기(2026-12-04)
  const out: AucRec[] = [];
  recs.forEach((r) => {
    const addr = String(r['소재지'] ?? '');
    const compact = addr.replace(/\s+/g, '');
    const kind = String(r['종류'] ?? '');
    if (kind && !VILLA.test(kind)) return;
    const pr = num(r['매각가']); const ap = num(r['감정가']);
    const ymd = ymdOf(r['매각일']);
    if (!(pr > 0) || !ymd) return;
    const after = addr.includes(dong) ? addr.slice(addr.indexOf(dong) + dong.length) : compact.slice(compact.indexOf(dongC) + dongC.length);
    const lot = (after.match(/^\s*(산?\s?\d+(?:-\d+)?)/)?.[1] ?? '').replace(/\s+/g, '');
    const ho = addr.match(/(\d{2,5})\s*호/)?.[1] ?? '';
    out.push({
      i: out.length, cs: String(r['사건번호'] ?? ''), date: `${ymd.slice(0, 4)}.${ymd.slice(4, 6)}.${ymd.slice(6, 8)}`, ymd,
      ap, low: num(r['최저가']), pr, rate: rateOf(num(r['매각가율']), pr, ap),
      fails: num(r['유찰회수']), bids: num(r['응찰자수']), area: num(r['전용면적']), year: num(r['건축연도']), floor: num(r['층']),
      ho, lot, name: buildingName(addr), addr,
    });
  });
  return out.sort((a, b) => b.ymd.localeCompare(a.ymd));
};

/** 매각분석 지도 — 표에 나온 사례(열쇠 '사건번호|낙찰가') 가운데 지도가 아직 안 가진 것(반경이 옆 동에 걸친 사례, 2026-12-11 사용자 '지도 박스 = 표').
 *  지번 열쇠는 '동 지번'(이 동 지번과 겹치지 않게). 위치는 부르는 쪽이 addr 로 찾는다 */
export const auctionsByKeys = async (keys: Set<string>, have: Set<string>, startI: number): Promise<AucRec[]> => {
  const every = await loadAll(); const out: AucRec[] = []; const seen = new Set(have);
  every.forEach((r) => {
    const pr = num(r['매각가']); const k = `${String(r['사건번호'] ?? '')}|${pr}`; if (!keys.has(k) || seen.has(k)) return;
    const addr = String(r['소재지'] ?? ''); const m = addr.match(/([가-힣][가-힣0-9]*(?:동|가|읍|면|리))\s+(산?\s?\d+(?:-\d+)?)/); const ymd = ymdOf(r['매각일']);
    if (!m || !(pr > 0) || !ymd) return;
    seen.add(k); const ap = num(r['감정가']);
    out.push({
      i: startI + out.length, cs: String(r['사건번호'] ?? ''), date: `${ymd.slice(0, 4)}.${ymd.slice(4, 6)}.${ymd.slice(6, 8)}`, ymd,
      ap, low: num(r['최저가']), pr, rate: rateOf(num(r['매각가율']), pr, ap),
      fails: num(r['유찰회수']), bids: num(r['응찰자수']), area: num(r['전용면적']), year: num(r['건축연도']), floor: num(r['층']),
      ho: addr.match(/(\d{2,5})\s*호/)?.[1] ?? '', lot: `${m[1]} ${m[2].replace(/\s+/g, '')}`, name: buildingName(addr), addr,
    });
  });
  return out;
};

/** 실거래 호 글('101동 201호' · '201호 중 추정' 등)에 낙찰 호가 드나 — 동 이름 숫자와 헷갈리지 않게 'N동 '은 빼고 본다 */
export const hoHit = (text: string, ho: string) => !!ho && new RegExp(`(^|[^\\d])${ho}(?!\\d)`).test(text.replace(/[0-9A-Za-z가-힣·]+동\s/g, ' '));   // '102·103동 ' 처럼 묶인 동도 뺀다

/** 낙찰 뒤 거래 맞추기 — 같은 지번 · 낙찰일 뒤 거래 가운데 호수가 낙찰 호수와 같은 첫 거래(계약일 순).
 *  낙찰분석 탭 · 시세분석 지도 범례(낙찰 후 매도 · 전세)와 수요분석(경매비중 칸)이 같이 쓴다 — 셈이 한 곳(2026-11-29 사용자).
 *  rows 는 부르는 쪽이 종류(매매 · 전세)를 골라 넘긴다. unitOf 는 그 거래의 호 글(공동주택가격 호실 목록으로 짝지은 것).
 *  **거래 한 건은 낙찰 한 건에만**(2026-11-30 사용자) — 같은 층 · 같은 면적 호실이 여럿이면 호 글이 '201호 · 202호 중 추정'처럼 여럿이라
 *  거래 한 건이 낙찰 두세 건에 같이 맞춰졌다(낙찰 기준 66 · 거래 기준 51로 갈림). 호수가 확실한 거래부터, 먼저 낙찰된 사건부터 맞추고 쓴 거래는 다시 안 쓴다.
 *  aucs 는 기간과 상관없이 그 동 낙찰 전부를 넘긴다(두 화면이 같은 짝을 얻게) — 센 기간은 부르는 쪽이 거른다.
 *  used 를 넘기면 그 거래(keyOf)는 건너뛰고, 맞춘 거래를 거기에 더한다 */
/** 낙찰 뒤 이 개월 안의 거래만 '낙찰 후' 거래로 본다 — 2012년 낙찰이 올해 매매와 짝지어졌다(그 사이 몇 번 팔렸을 수 있다, 2026-11-30). 바꾸면 모든 화면이 같이 */
export const AFTER_MONTHS = 24;
const plusMonths = (ymd: string, m: number) => { const y = Number(ymd.slice(0, 4)); const mo = Number(ymd.slice(4, 6)) - 1 + m; const yy = y + Math.floor(mo / 12); const mm = ((mo % 12) + 12) % 12; return `${yy}${String(mm + 1).padStart(2, '0')}${ymd.slice(6, 8)}`; };
/** 짝짓기에 쓸 낙찰 — 조회 기간 시작(YYYYMMDD) 2년 전부터만. 그보다 오래된 낙찰은 기간 안 매도와 짝지어질 수 없다(낙찰 뒤 2년 규칙).
 *  2012년부터 941건을 다 넣었더니 그 지번 호실 목록을 수백 번 새로 받아 화면이 계속 '받는 중'이었다(2026-11-30) — 두 화면이 같은 범위를 쓴다 */
export const aucsForMatch = (list: AucRec[], fromYmd: string) => { const cut = plusMonths(fromYmd, -AFTER_MONTHS); return list.filter((a) => a.ymd >= cut); };
export const matchAllAfter = <R extends { jibun: string; contractDate: string }>(
  aucs: AucRec[], rows: R[], unitOf: (r: R) => { text: string; est: boolean }, keyOf: (r: R) => string, used: Set<string> = new Set(),
): Map<number, { r: R; est: boolean; text: string }> => {
  const out = new Map<number, { r: R; est: boolean; text: string }>();
  const byLot = new Map<string, R[]>();
  rows.forEach((r) => { const l = byLot.get(r.jibun); if (l) l.push(r); else byLot.set(r.jibun, [r]); });
  byLot.forEach((l) => l.sort((x, y) => x.contractDate.localeCompare(y.contractDate)));
  const order = aucs.filter((a) => a.lot && a.ho).sort((x, y) => x.ymd.localeCompare(y.ymd) || x.i - y.i);
  // 같은 집(지번 · 호)이 또 낙찰됐으면 그 뒤 매매는 뒤 낙찰 몫 — 앞 낙찰은 다음 낙찰 전 매매만 맞춘다
  // 한 번 훑기 — 서로 다 비교하면(낙찰 941건 → 약 44만 번) 호실 목록이 들어올 때마다 다시 돌아 화면이 느려졌다(2026-11-30)
  const nextOf = new Map<number, string>();
  const lastAt = new Map<string, AucRec>();
  order.forEach((a) => { const k = `${a.lot}|${a.ho}`; const p = lastAt.get(k); if (p && a.ymd > p.ymd) nextOf.set(p.i, a.ymd); lastAt.set(k, a); });
  for (const exactOnly of [true, false]) {
    for (const a of order) {
      if (out.has(a.i)) continue;
      for (const r of byLot.get(a.lot) ?? []) {
        const d = r.contractDate.replace(/\D/g, '');
        if (d <= a.ymd) continue;
        const nx = nextOf.get(a.i); if (nx && d > nx) break;
        if (d > plusMonths(a.ymd, AFTER_MONTHS)) break;   // 계약일 순이라 넘으면 그 뒤도 다 넘는다
        const k = keyOf(r); if (used.has(k)) continue;
        // 면적이 1㎡ 넘게 다르면 다른 집 — 동이 여럿인 건물은 호수가 동마다 되풀이돼(1동 302호 58㎡ · 2동 302호 37㎡) 호수만 보면 남의 집 매매와 짝지어졌다(2026-12-07 원자료 대조: 검암동 매도 40건 중 4건)
        { const ra = Number((r as { areaM2?: number }).areaM2) || 0; if (a.area > 0 && ra > 0 && Math.abs(a.area - ra) > 1) continue; }
        const u = unitOf(r);
        if (exactOnly && u.est) continue;
        if (u.text && hoHit(u.text, a.ho)) { out.set(a.i, { r, est: u.est, text: u.text }); used.add(k); break; }
      }
    }
  }
  return out;
};

/** 낙찰분석(시세예측 지역으로)이 맞춰 둔 '그 기간 낙찰 중 매도된 건수' — 수요분석 경매비중 칸이 그대로 가져다 쓴다(두 화면 숫자를 하나로, 2026-11-29 사용자).
 *  열쇠 soldKey(동, 개월, 오늘) */
export const aucSoldShared = shallowRef<Record<string, { /** 기간 안 낙찰 중 팔린 사건(보유추정 셈) */ n: number; /** 기간 안 매매 가운데 낙찰된 집을 판 거래(경매비중 · 실거래분석 '낙찰 후 매도 N 포함', 2026-11-30 매도 기준) */ rows: number }>>({});
export const soldKey = (dong: string, months: number) => `${dong}|${months}|${new Date().toISOString().slice(0, 10)}`;
