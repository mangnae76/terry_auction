// 지도 위 건물 표시 — 빌라 입지비교 · 시세분석 · 실거래분석이 같이 쓰는 한 벌(2026-12-01 사용자 '점들을 통일성 있게').
//  · 실거래 점: 파란 점 + 흰 테두리(mapView.dot)
//  · 이름표(랭킹지도 카드 꼴, 꼬리는 왼쪽 아래 — 점 오른쪽 위로 선다): 남색 띠에 등수 동그라미 ① + 건물명, 큰 글씨 평단가, 아래 연식 + 작은 평수 칸
//  · 점을 누르면 말풍선: 거래연월 · 가격 · 평단가 · 층 최근 3줄 + 연식(년차) · 세대 · 엘베 · 주차(건축물대장)
//  · 선정물건: 시세분석 '물건' 핀(빨강)
// 등수 동그라미는 위 왼쪽(둥근 모서리 쪽) 끝에 붙이고, 이름은 상자 가운데. 동그라미 세로 가운데 = 이름 글줄 세로 가운데(줄 높이 고정, 2026-12-01 사용자)
// 그림 · 글은 여기서만 만든다 — 화면마다 따로 만들지 않기(shared-rules-module-first)

import { ref, watch } from 'vue';

/** 점 크기 — 시장분석 › 시세분석 지도 점과 같게(SonpumPricePage DOT_SIZE 7) */
export const TRADE_DOT = { color: '#2b6df3', size: 7 } as const;   // 시세분석 실거래 점과 똑같이(DOT.blue · DOT_SIZE, 덧테두리 없음)

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const PY = 3.305785;
/** 원 → '1.9억' · '9,800만' */
export const eokText = (won: number) => (!(won > 0) ? '-' : won >= 1e8 ? `${Number((won / 1e8).toFixed(1))}억` : `${Math.round(won / 1e4).toLocaleString('ko-KR')}만`);
/** 평단가(만원/평) — 전용면적 기준(평형은 전용으로, area-by-exclusive) */
export const unitPerPy = (won: number, areaM2: number) => (won > 0 && areaM2 > 0 ? Math.round(won / 1e4 / (areaM2 / PY)) : 0);

/** 원 → '1억 3,300' · '9,800만'(표의 실거래가 꼴) */
export const wonText = (won: number) => { if (!(won > 0)) return '-'; const man = Math.round(won / 1e4); const eok = Math.floor(man / 1e4); const rest = man % 1e4; return eok ? `${eok}억${rest ? ` ${rest.toLocaleString('ko-KR')}` : ''}` : `${man.toLocaleString('ko-KR')}만`; };
/** 박스 큰 숫자 — 평단가 · 실거래가(평균) 단추. 매매수요 · 시세분석 지도가 같이 쓰고, 고른 것은 새로고침 · 다른 물건에서도 남는다(2026-12-01 사용자) */
export type TmVal = 'unit' | 'price';
const TM_VAL_KEY = 'tm.val';
export const tmVal = ref<TmVal>((() => { try { return localStorage.getItem(TM_VAL_KEY) === 'price' ? 'price' : 'unit'; } catch { return 'unit'; } })());
watch(tmVal, (v) => { try { localStorage.setItem(TM_VAL_KEY, v); } catch { /* 이 창에서만 */ } });
export const setTmVal = (v: TmVal) => { tmVal.value = v; };
/** 박스 아래 연도 — 준공(건축연도) · 거래(필터 안 가장 최근 거래 해). 지도 왼쪽 위 작은 상자에서 고른다(2026-12-02 시안) */
export type TmYear = 'built' | 'deal';
const TM_YEAR_KEY = 'tm.year';
export const tmYear = ref<TmYear>((() => { try { return localStorage.getItem(TM_YEAR_KEY) === 'deal' ? 'deal' : 'built'; } catch { return 'built'; } })());
watch(tmYear, (v) => { try { localStorage.setItem(TM_YEAR_KEY, v); } catch { /* 이 창에서만 */ } });
export const setTmYear = (v: TmYear) => { tmYear.value = v; };
/** 거래 목록(계약일 'YYYY.MM.DD' · 'YYYY-MM-DD' …)에서 가장 최근 해 — 없으면 0 */
export const lastDealYear = (dates: string[]) => dates.reduce((m, d) => { const y = Number(String(d ?? '').replace(/\D/g, '').slice(0, 4)); return y > m ? y : m; }, 0);
/** 박스를 보이는 확대 단계(카카오, 이 값 이하로 가까이 볼 때만) — 더 빼면 점만 */
export const TM_CARD_LEVEL = 4;
/** 박스 큰 숫자 — 지금 고른 단추대로 */
/** 조회 기간 · 거르기 안에 그 건물 거래가 없으면 '-' 대신 '거래없음'(2026-12-02 사용자 — 빈칸처럼 보였다) */
const NONE = '<span class="none">거래없음</span>';
/** 박스 금액 — 억 단위 소수(1.2억 · 1.23억), 1억 아래는 만(9,200만)(2026-12-03 사용자, 모든 지도 박스) */
export const boxWon = (won: number) => { if (!(won > 0)) return '-'; const man = Math.round(won / 1e4); return man >= 1e4 ? `${Number((man / 1e4).toFixed(2))}억` : `${man.toLocaleString('ko-KR')}만`; };
const valText = (unitMan: number, priceWon?: number) => (tmVal.value === 'price' ? (priceWon && priceWon > 0 ? boxWon(priceWon) : NONE) : unitMan > 0 ? `${unitMan.toLocaleString('ko-KR')}만` : NONE);

/** 이름표 — 점 바로 위에 선다(좌표 = 꼬리 끝) */
/** 이름표 — 크기 하나(폭 98)로 통일, 왼쪽 아래는 각진 모서리에서 꼬리가 곧게 내려간다. 위 파란 칸에 작은 이름(5자까지) · ③ 등수 + 평단가, 아래 연식, 평수 알약(2026-12-01 사용자) */
export const bldCardHtml = (o: { rank?: number | null; name: string; kind?: string; mine?: boolean; /** 낙찰 점 박스(실거래 없는 낙찰 · 보유추정, 2026-12-05) — 값은 낙찰가, 아랫줄 '낙찰 25.11'(YYMM). 초록 */ nak?: string; /** 낙찰 뒤 매도됨 — 빨간 박스 */ sold?: boolean; /** 최근 낙찰 이력(운영진) — 평단가 왼쪽 빨간 점 */ auc?: boolean; unitMan: number; /** 실거래가(평균, 원) — '실거래가' 단추일 때 */ priceWon?: number; /** 필터 안 가장 최근 거래 해 — '거래' 연도일 때 */ dealYear?: number; /** 평균에서 다 뺀 건물 — 회색 */ off?: boolean; year?: number; areaM2?: number; on?: boolean }) => {
  const py = o.areaM2 && o.areaM2 > 0 ? `${Math.round(o.areaM2 / PY)}평` : '';
  // 빌라 이름 줄은 뺐다 — 지도 바탕에 이름이 이미 나온다(2026-12-03 사용자). 이름은 마우스를 올리면(title), 순위는 값 앞 동그라미
  if (o.nak) return `<div class="tm-card nak${o.sold ? ' sold' : ''}${o.mine ? ' mine' : ''}" title="${esc(o.name)} · 낙찰가">`   // 낙찰 박스 — 매도됐으면 빨강(sold), 아니면 회색 · 선정물건은 빨간 선정 박스(2026-12-06 사용자)
    + `<div class="v${o.rank ? ' rk1' : ''}">${o.rank ? `<i class="rk">${o.rank}</i>` : ''}${valText(o.unitMan, o.priceWon)}</div>`   // 낙찰 박스도 입지 순위 번호(손품조사1, 2026-12-05)
    + `<div class="n">${esc(o.nak)}${py ? `<i></i><em class="py">${py}</em>` : ''}</div></div>`;   // '25.11 | 15평' — '낙찰' 글자는 뺐다(판이 좁다, 회색이 낙찰)
  return `<div class="tm-card${o.mine ? ' mine' : ''}${o.off ? ' off' : ''}" title="${esc(o.name)}">`
    + `<div class="v${o.rank ? ' rk1' : ''}">${o.rank ? `<i class="rk">${o.rank}</i>` : ''}${o.auc ? '<i class="auc" title="1년 안 낙찰"></i>' : ''}${valText(o.unitMan, o.priceWon)}</div>`
    + `<div class="n">${tmYear.value === 'deal' ? (o.dealYear ? `${o.dealYear}년` : '<span class="t">거래없음</span>')   /* 거래연 — 준공처럼 '2026년'(무엇인지는 왼쪽 위 단추가 알려 준다, 2026-12-02 사용자) */ : o.year ? `${o.year}년` : '연식 -'}${py ? `<i></i><em class="py">${py}</em>` : ''}</div></div>`;
};

/** 선정물건 핀 — 시세분석 '물건'과 같은 빨간 핀(끝이 좌표) */
/** 선정물건 핀 — 19px(16 에서 20% 키움, 2026-12-02 사용자). 매매수요 · 실거래분석 · 낙찰분석 같은 크기 */
export const PIN_UP = 18;   // 핀 머리 위 — 선정물건 박스는 이만큼 올려 핀을 가리지 않는다
export const ME_PIN_HTML = '<svg class="tm-me" viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path d="M12 22s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12Z" fill="#e03131" stroke="#fff" stroke-width="1.5"/><circle cx="12" cy="10" r="2.6" fill="#fff"/></svg>';

export type PopDeal = { ymd: string; price: number; areaM2: number; floor: string; /** 호 — 주면 층 옆에 '호' 칸(모르면 '모름', 2026-12-03 사용자) */ ho?: string };
export type PopFacts = { year?: number; households?: number; elevator?: number; parking?: number } | null | 'loading';
/** 말풍선 — 위 표(거래연월 · 가격 · 평단가 · 층) 3줄, 아래 연식 · 세대 · 엘베 · 주차 */
export type PopSec = { t: string; c?: string; rows: Array<[string, string]> };
/** title — 위 제목 줄(이름 · 동 · 호, 실거래분석). all — 거래를 다 적는다(많으면 상자 안에서 내려 본다). sec — 아래 칸막이 뒤 낙찰 후 매도 등 */
/** 말풍선 아래 건물 줄 — ''10(17년) · 8세대 · 엘베 0대 · 주차 8'. 실거래 · 낙찰 말풍선이 같이 쓴다(2026-12-05 사용자 '경매에도 동일한 구조') */
export const popFactParts = (f: PopFacts | undefined, year?: number): string[] => {
  const g = f && f !== 'loading' ? f : null;
  const y = g?.year || year || 0;
  return [y ? `'${String(y).slice(2)}(${new Date().getFullYear() - y + 1}년)` : '연식 -', g?.households ? `${g.households.toLocaleString('ko-KR')}세대` : '', g?.elevator != null ? `엘베 ${g.elevator}대` : '', g?.parking != null ? `주차 ${g.parking}` : ''].filter(Boolean);
};
export const bldPopHtml = (o: { name: string; kind: string; deals: PopDeal[]; year?: number; facts: PopFacts; title?: string; all?: boolean; sec?: PopSec }) => {
  const hasHo = o.deals.some((d) => d.ho !== undefined);
  const rows = (o.all ? o.deals : o.deals.slice(0, 3)).map((d) => {
    const ym = d.ymd.replace(/\D/g, ''); const yy = ym.slice(2, 4); const mm = ym.slice(4, 6);
    const u = unitPerPy(d.price, d.areaM2);
    return `<tr><td>${yy}.${mm}</td><td class="p">${eokText(d.price)}</td><td>${u ? `${u.toLocaleString('ko-KR')}만` : '-'}</td><td>${esc(String(d.floor || '-').replace(/층$/, ''))}층</td>${hasHo ? `<td class="h">${esc(d.ho || '모름')}</td>` : ''}</tr>`;
  }).join('') || '<tr><td colspan="4" class="e">최근 거래없음</td></tr>';
  const f = o.facts;
  const facts = f === 'loading'
    ? '<span class="dim">건축물대장 불러오는 중…</span>'
    : `<div>${popFactParts(f, o.year).join('<i></i>')}</div>`;
  // 아래 칸(낙찰 후 매도 등) — 값이 날짜로 시작하면 [이름 | 날짜 | 나머지] 세 칸 표로: 낙찰 · 매도 날짜는 끝자리까지, 뒤 글('61.7% …' · '2개월 뒤')은 왼쪽 끝을 맞춘다(2026-12-03 사용자)
  const lead = (v: string) => { const m = /^(\d{4}[.-]\d{2}[.-]\d{2})\s*·?\s*(.*)$/.exec(String(v ?? '')); return m ? [m[1].replace(/-/g, '.'), m[2]] : null; };
  const sec = o.sec ? `<div class="s"><div class="sh ${esc(o.sec.c ?? '')}">${esc(o.sec.t)}</div><div class="sg">${o.sec.rows.map(([k, v]) => { const d = lead(v); return d ? `<span class="sk">${esc(k)}</span><b class="sd">${esc(d[0])}</b><b class="sv">${esc(d[1])}</b>` : `<span class="sk">${esc(k)}</span><b class="sv sw">${esc(v)}</b>`; }).join('')}</div></div>` : '';
  return `<div class="tm-pop${o.all ? ' all' : ''}" title="${esc(o.name)} · ${esc(o.kind)}">`
    + (o.title ? `<div class="tt">${esc(o.title)}<em>${o.deals.length.toLocaleString('ko-KR')}건</em></div>` : '')
    + `<div class="tw"><table${hasHo ? ' class="h5"' : ''}><thead><tr><th>거래연월</th><th>거래금액</th><th>전용단가</th><th>층</th>${hasHo ? '<th>호</th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>`
    + `<div class="f">${facts}</div>${sec}</div>`;
};

/** 동 평균 카드(줌을 많이 뺐을 때) — 랭킹지도 카드와 같은 느낌: 위 파란 칸 ① 등수 · 동 이름 · 평균 평단가, 아래 거래 수. 내 동은 테두리 굵게 */
export const dongCardHtml = (o: { rank: number; name: string; unitMan: number; priceWon?: number; n: number; mine?: boolean }) =>
  `<div class="tm-dong${o.mine ? ' mine' : ''}" title="${esc(o.name)}"><div class="v">${o.rank ? `<i class="rk">${o.rank}</i>` : ''}${valText(o.unitMan, o.priceWon)}</div><div class="n">거래 ${o.n.toLocaleString('ko-KR')}건</div></div>`;

/** 지역 카드 — 모든 지도 같은 꼴(손품조사 · 손품조사1 · 시세분석 · 랭킹지도, 2026-12-04 사용자 규칙):
 *  카드 바탕 한 장이 파랑(이름 · 거래 건수) — 줄 사이 흰 실선이 생기지 않게 칸마다 따로 칠하지 않는다. 아래 흰 칸은 평단가 또는 평균 매매가.
 *  등수(거래 건수 순)는 동 · 시군구만 — 동그라미는 이름 줄 왼쪽 끝에 고정, 동그라미와 이름은 가로 한가운데 선을 맞춘다. 우리 지역은 빨강.
 *  inline — 지도 핀 상자 안에 그대로 놓을 때(랭킹지도). sub — 아래 칸 글을 부르는 쪽이 정할 때 */
export const rankCardHtml = (o: { rank?: number; name: string; n: number; unitMan: number; priceWon: number; mine?: boolean; inline?: boolean; sub?: string; cls?: string }) => {
  const sub = o.sub ?? (tmVal.value === 'price' ? (o.priceWon > 0 ? boxWon(o.priceWon) : '-') : o.unitMan > 0 ? `평 ${o.unitMan.toLocaleString('ko-KR')}만` : '-');
  return `<div class="tm-rk${o.mine ? ' mine' : ''}${o.inline ? ' inl' : ''}${o.rank ? ' has-rk' : ''}${o.cls ? ` ${o.cls}` : ''}" title="${esc(o.name)}"><div class="h">${o.rank ? `<i>${o.rank}</i>` : ''}<b>${esc(o.name)}</b></div>`
    + `<div class="v">${o.n.toLocaleString('ko-KR')}건</div><div class="s">${sub}</div></div>`;
};

/** 누른 건물 — 이름표(꼬리 왼쪽 아래가 점) 오른쪽에 거래 상자를 붙인 한 덩어리 */
/** dir — 거래 상자를 이름표의 어느 쪽에 붙일지(다른 이름표를 덮지 않는 쪽, 부르는 쪽이 고른다) */
export type SideDir = 'right' | 'left' | 'up' | 'down';
export const bldComboHtml = (cardHtml: string, popHtml: string, dir: SideDir = 'right') => `<div class="tm-combo d-${dir}">${cardHtml}<div class="tm-side">${popHtml}</div></div>`;
/** 이름표 · 거래 상자 대략 크기(px) — 덮는지 셀 때 */
export const CARD_BOX = { w: 86, h: 48, lift: 12 };   // 연식 · 평 줄을 세로로 넓혔다(2026-12-04)   // 박스 폭 86(.tm-card width)
export const SIDE_BOX = { w: 230, h: 76 };
type Rect = { x: number; y: number; w: number; h: number };
const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** 이름표 꼬리 끝이 p 일 때 이름표 네모 */
export const cardRectAt = (p: { x: number; y: number }): Rect => ({ x: p.x, y: p.y - CARD_BOX.lift - CARD_BOX.h, w: CARD_BOX.w, h: CARD_BOX.h });
/** 박스 겹침 줄이기 — 앞(우선) 것부터 놓고, 이미 놓은 박스와 겹치면 그 박스는 빼고 점만 둔다. 확대하면 빠진 박스가 나온다(2026-12-01 사용자, 시세분석 건물이 촘촘해 박스가 서로 덮였다) */
export const declutterCards = (list: Array<{ key: string; p: { x: number; y: number } }>, gap = 2): Set<string> => {
  const placed: Rect[] = []; const out = new Set<string>();
  list.forEach(({ key, p }) => {
    const r = cardRectAt(p); const g = { x: r.x - gap, y: r.y - gap, w: r.w + gap * 2, h: r.h + gap * 2 };
    if (placed.some((o) => hit(g, o))) return;
    placed.push(r); out.add(key);
  });
  return out;
};
/** 오른쪽 → 왼쪽 → 아래 → 위 차례로, 다른 이름표를 가장 적게 덮는 쪽 */
/** side — 거래 상자 크기(거래를 다 적으면 길어진다). 없으면 SIDE_BOX */
/** offPenalty — 화면 밖으로 나가는 값(기본 5 = 박스 하나 덮는 것보다 덜 나쁨). 판 · 도구 막대에 가리는 손품조사1은 크게 */
export const pickSide = (me: { x: number; y: number }, others: Array<{ x: number; y: number }>, view?: { w: number; h: number }, side: { w: number; h: number } = SIDE_BOX, offPenalty = 5): SideDir => {
  const c = cardRectAt(me); const g = 6; const SIDE_BOX = side;
  const cand: Array<[SideDir, Rect]> = [
    ['right', { x: c.x + c.w + g, y: c.y + c.h - SIDE_BOX.h, w: SIDE_BOX.w, h: SIDE_BOX.h }],
    ['left', { x: c.x - g - SIDE_BOX.w, y: c.y + c.h - SIDE_BOX.h, w: SIDE_BOX.w, h: SIDE_BOX.h }],
    ['down', { x: c.x, y: me.y + 6, w: SIDE_BOX.w, h: SIDE_BOX.h }],
    ['up', { x: c.x, y: c.y - g - SIDE_BOX.h, w: SIDE_BOX.w, h: SIDE_BOX.h }],
  ];
  const rects = others.map(cardRectAt);
  const score = (r: Rect) => rects.filter((o) => hit(r, o)).length * 10 + (view && (r.x < 0 || r.y < 0 || r.x + r.w > view.w || r.y + r.h > view.h) ? offPenalty : 0);
  let best = cand[0]; let bs = score(best[1]);
  cand.slice(1).forEach((cd) => { const sc = score(cd[1]); if (sc < bs) { best = cd; bs = sc; } });
  return best[0];
};

// ===== 그림 꼴 — 한 번만 문서에 붙인다 =====
// 표는 상자 폭(아래 줄 끝)에 맞춰 칸 넷을 같은 폭으로 — 간격 같게, 마지막 칸 끝 = 아래 줄 끝(2026-12-01)
// 글자 크기는 !important + 거래 상자는 .tm-pop.tm-pop(겹 클래스) — 웹 공통 '글자 하한' 규칙(.app-detail.tab-survey :where(th…) 14px !important)보다 세게(2026-12-01)
const CSS = [
  '.tm-wrap{width:0;height:0;position:relative}',
  '.mv-cards>.tm-wrap:hover{z-index:9 !important}',
  '.tm-card .n .t{font-size:10px !important;font-weight:700;color:#6b7280}',   /* 거래 연도 — 작게(박스 폭 그대로) */
  '.tm-card .v .none,.tm-dong .v .none{font-size:12px !important;font-weight:700;letter-spacing:0;line-height:18px}',   /* 거래없음 — 큰 숫자 자리에 작게(박스 높이는 그대로) */
  '.tm-wrap.tm-up>.tm-card{bottom:31px}',   /* 핀(32px) 위 — 선정물건 박스 꼬리가 핀 머리를 가리킨다(시세분석) */   /* 박스 한 판 — 마우스 올린 박스가 맨 위 */
  // 이름표 — 참고 화면(하늘색 상자)과 같은 짜임에 우리 파랑: 위 파란 칸(작은 종류 글 · 큰 평단가), 아래 흰 칸(연식), 꼬리 왼쪽 아래, 평수 알약은 오른쪽 아래 모서리. 고른 것도 색은 그대로(빨강 쓰지 않기)
  '.tm-card{position:absolute;left:0;bottom:13px;display:flex;flex-direction:column;width:86px;box-sizing:border-box;border:1px solid #2b6df3;box-shadow:0 1px 4px rgba(15,23,42,.35);border-radius:7px 7px 7px 0;background:#fff;cursor:pointer;font-family:inherit;white-space:nowrap}',
  // 꼬리 — 상자 왼쪽 모서리에서 곧게 내려오는 직각 삼각형(왼쪽 변이 상자 왼쪽 선과 한 줄, 끝이 점, 2026-12-01 사용자 '완전 왼쪽 모서리에서 일자로')
  // 꼬리 — 선 1px · 정수 자리(반 픽셀이면 흐려져 두꺼워 보인다, 2026-12-01). 그림(svg) 한 장: 왼쪽 선은 상자 왼쪽 테두리와 한 줄로 곧게, 대각선도 같은 1.5px(겹쳐 그려 두꺼워지지 않게, 2026-12-01 사용자)
  `.tm-card::before{content:"";position:absolute;left:-1px;top:100%;width:12px;height:14px;background:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='14' viewBox='0 0 12 14' shape-rendering='geometricPrecision'><path d='M1 0 H11.2 L1 12.6 Z' fill='%23fff'/><path d='M0.5 0 V13.5 L10.6 0.5' fill='none' stroke='%232b6df3' stroke-width='1' stroke-linecap='square'/></svg>") no-repeat}`,
  `.tm-card:hover::before,.tm-combo .tm-card::before{content:"";position:absolute;left:-1px;top:100%;width:12px;height:14px;background:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='14' viewBox='0 0 12 14' shape-rendering='geometricPrecision'><path d='M1 0 H11.2 L1 12.6 Z' fill='%23fff'/><path d='M0.5 0 V13.5 L10.6 0.5' fill='none' stroke='%231747b8' stroke-width='1' stroke-linecap='square'/></svg>") no-repeat}`,
  `.tm-card.mine::before{content:"";position:absolute;left:-1px;top:100%;width:12px;height:14px;background:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='14' viewBox='0 0 12 14' shape-rendering='geometricPrecision'><path d='M1 0 H11.2 L1 12.6 Z' fill='%23fff'/><path d='M0.5 0 V13.5 L10.6 0.5' fill='none' stroke='%23e03131' stroke-width='1' stroke-linecap='square'/></svg>") no-repeat}`,
  `.tm-card.mine:hover::before,.tm-combo .tm-card.mine::before{content:"";position:absolute;left:-1px;top:100%;width:12px;height:14px;background:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='14' viewBox='0 0 12 14' shape-rendering='geometricPrecision'><path d='M1 0 H11.2 L1 12.6 Z' fill='%23fff'/><path d='M0.5 0 V13.5 L10.6 0.5' fill='none' stroke='%23b91c1c' stroke-width='1' stroke-linecap='square'/></svg>") no-repeat}`,
  '.tm-card .nm i{position:absolute;left:2px;top:4px;display:grid;place-items:center;width:11px;height:11px;border-radius:50%;background:#fff;color:#2b6df3;font-style:normal;font-size:8px !important;line-height:11px;font-weight:800;letter-spacing:0}',
  '.tm-card .nm{position:relative;display:flex;align-items:center;justify-content:center;padding:3px 11px 0 13px;line-height:13px;background:#2b6df3;color:#dce7ff;font-size:9px !important;letter-spacing:-.3px;font-weight:700;border-radius:5px 5px 0 0}.tm-card .nm span{white-space:nowrap}',
  '.tm-card .v{border-radius:5px 5px 0 0;padding-top:3px !important}',   /* 이름 줄이 빠져 값 줄이 맨 위 */
  '.tm-card .v{position:relative}.tm-card .v.rk1{padding-left:21px}',
  '.tm-card.nak .v i.rk{color:#6b7280 !important}',   /* 낙찰만 있는 박스 순위 — 회색 숫자(2026-12-05 사용자) */   /* 등수 동그라미는 박스 왼쪽 끝에 붙여 고정 — 값 길이와 상관없이 같은 자리(2026-12-04 사용자) */
  '.tm-card .v i.rk{position:absolute;left:3px;top:50%;transform:translateY(-50%);margin-top:1px;flex:none;display:grid;place-items:center;width:16px;height:16px;margin-right:0;border-radius:50%;background:#fff;color:#2b6df3;font-style:normal;font-size:10px !important;line-height:16px;font-weight:800;letter-spacing:-.5px;padding-right:1px;box-sizing:border-box}.tm-card.mine .v i.rk{color:#e03131}.tm-card.off .v i.rk{color:#8a93a5}',
  '.tm-card .v{display:flex;align-items:center;justify-content:center;padding:0 4px 3px;background:#2b6df3;color:#fff;font-size:15px !important;font-weight:800;letter-spacing:-.3px;font-variant-numeric:tabular-nums}',
  '.tm-card .n{display:flex;align-items:center;justify-content:center;padding:4px 4px;font-size:12px !important;line-height:15px;font-weight:800;color:#111827;border-radius:0 0 6px 0;font-variant-numeric:tabular-nums}',
  '.tm-card .n i{width:1px;height:10px;margin:0 5px;background:#c9d3e3}.tm-card .py{font-style:normal;font-size:11px !important;font-weight:700;color:#2b6df3}',   /* 평수 — 연식 옆 세로 막대 뒤 파란 글(알약 대신, 2026-12-01 사용자) */
  '.tm-dong{position:absolute;left:0;top:0;transform:translate(-50%,-50%);display:flex;flex-direction:column;min-width:80px;border:1.5px solid #2b6df3;border-radius:7px;background:#fff;white-space:nowrap;font-family:inherit;text-align:center}',
  '.tm-dong .nm{position:relative;display:flex;align-items:center;justify-content:center;padding:4px 18px 0;line-height:15px;background:#2b6df3;color:#dce7ff;font-size:11.5px !important;font-weight:700;border-radius:5px 5px 0 0}',
  '.tm-dong .nm i{position:absolute;left:4px;top:5px;display:grid;place-items:center;width:13px;height:13px;border-radius:50%;background:#fff;color:#2b6df3;font-style:normal;font-size:9.5px !important;line-height:13px;font-weight:800}',
  '.tm-dong .v{display:flex;align-items:center;justify-content:center;border-radius:5px 5px 0 0;padding-top:4px !important}',   /* 동 이름 줄도 뺐다 — 지도 바탕에 동 이름이 나온다(2026-12-03 사용자) */
  '.tm-dong .v i.rk{flex:none;display:grid;place-items:center;width:16px;height:16px;margin-right:4px;border-radius:50%;background:#fff;color:#2b6df3;font-style:normal;font-size:12px !important;line-height:16px;font-weight:800}.tm-dong.mine .v i.rk{color:#e03131}',
  '.tm-dong .v{padding:0 8px 4px;background:#2b6df3;color:#fff;font-size:16px !important;font-weight:800;font-variant-numeric:tabular-nums}',
  '.tm-dong .n{padding:3px 8px 4px;font-size:12px !important;font-weight:700;color:#111827}',
  '.tm-rk{position:absolute;left:0;top:0;transform:translate(-50%,-50%);display:flex;flex-direction:column;min-width:70px;padding:2px;border-radius:9px;background:#2b6df3;color:#fff;white-space:nowrap;font-family:inherit;box-shadow:0 2px 6px rgba(15,23,42,.2)}',   /* 카드 바탕 한 장이 파랑 — 테두리 · 칸마다 칠하지 않아 실선이 안 생긴다 */
  '.tm-rk.inl{position:relative;transform:none}',
  '.tm-rk.inl{display:inline-flex;min-width:74px;box-shadow:0 1px 4px rgba(15,23,42,.35)}.tm-rk.inl .h{padding:4px 8px 0;min-height:13px}.tm-rk.inl.has-rk .h{padding:4px 8px 0 21px}',   /* 랭킹지도 카드는 원래 크기 그대로(2026-12-05 사용자 '원래대로') — 손품조사 카드는 건드리지 않는다 */
  '.tm-rk.inl .h i{left:4px;top:calc(50% + 2px);width:13px;height:13px;font-size:9.5px !important;line-height:13px}.tm-rk.inl .h b{font-size:11px !important;line-height:13px}',
  '.tm-rk.inl .v{padding:2px 8px 4px;font-size:13px !important}.tm-rk.inl .s{padding:3px 8px;font-size:11px !important}',
  '@keyframes mvIn{from{opacity:0;transform:scale(.86)}to{opacity:1;transform:scale(1)}}',   /* 박스가 바뀔 때 — 0.2초 살짝 커지며 또렷해진다(모든 지도, 2026-12-05 사용자 1번) */
  '.mv-pin.mv-new{animation:mvIn .2s ease-out both;transform-origin:0 0}',   /* 랭킹지도 카드는 효과 없음(원래대로, 2026-12-05 사용자) */
  '@keyframes rkIn{from{opacity:0;transform:scale(.9)}to{opacity:1;transform:scale(1)}}.tm-rk.inl.tm-in{animation:rkIn .25s ease-out both;transform-origin:50% 50%}',   /* 랭킹지도 — 단계가 바뀔 때만 카드가 제자리에서 살짝 커지며 나타난다 */
  '@keyframes rkOut{from{opacity:1;transform:scale(1)}to{opacity:0;transform:scale(.9)}}.tm-rk.inl.tm-out{animation:rkOut .18s ease-in both;transform-origin:50% 50%}',   /* 랭킹지도 — 옛 카드는 서서히 사라진다 */
  '@media (prefers-reduced-motion:reduce){.mv-pin.mv-new,.tm-rk.inl.tm-in,.tm-rk.inl.tm-out{animation:none}}',   /* 랭킹지도 — 핀 상자가 자리를 잡는다 */
  '.tm-rk .h{position:relative;display:flex;align-items:center;justify-content:center;gap:4px;min-height:15px;padding:2px 8px 0}',   /* 줌아웃 카드 — 여백을 줄여 작게(글자 크기는 그대로, 2026-12-05 사용자) */
  '.tm-rk.has-rk .h{padding:2px 8px 0}',   /* 등수 동그라미 + 이름을 한 덩어리로 가로 가운데(2026-12-05 사용자) */   /* 동그라미 자리(왼쪽)만 비운다 — 폭을 줄였다 */
  '.tm-rk .h i{flex:none;position:relative;display:grid;place-items:center;width:15px;height:15px;border-radius:50%;background:#fff;color:#2b6df3;font-style:normal;font-size:10px !important;line-height:15px;font-weight:800;letter-spacing:-.5px}',   /* 이름 앞에 붙여 같은 줄 · 같은 가운데 선 */   /* 등수 — 이름 줄 왼쪽 끝 고정, 이름과 가로 한가운데 선 */
  '.tm-rk .h b{font-size:12px !important;font-weight:800;line-height:15px}',
  '.tm-rk .v{padding:0 8px 2px;line-height:18px;font-size:14px !important;font-weight:800;text-align:center;font-variant-numeric:tabular-nums}',
  '.tm-rk .s{padding:2px 8px;line-height:16px;background:#fff;color:#111827;font-size:12px !important;font-weight:700;text-align:center;font-variant-numeric:tabular-nums;border-radius:0 0 7px 7px}',
  '.tm-rk.mine{background:#e03131}.tm-rk.mine .h i{color:#e03131}',   /* 우리 지역 — 빨강(건물 박스 선정물건과 같은 꼴) */
  '.tm-card:hover .py,.tm-combo .tm-card .py{color:#1747b8}',
  '.tm-card:hover,.tm-combo .tm-card{border-color:#1747b8}.tm-card:hover .nm,.tm-card:hover .v,.tm-combo .tm-card .nm,.tm-combo .tm-card .v{background:#1747b8}',   /* 마우스 올림 · 고른 이름표 — 진한 파랑 */
  '.tm-card.mine{border-color:#e03131}.tm-card.mine .nm,.tm-card.mine .v{background:#e03131}.tm-card.mine .nm{color:#ffe3e3}.tm-card.mine .nm i{color:#e03131}.tm-card.mine .py{color:#e03131}',   /* 선정물건만 빨강(2026-12-01 사용자) */
  '.tm-card.mine:hover,.tm-combo .tm-card.mine{border-color:#b91c1c}.tm-card.mine:hover .nm,.tm-card.mine:hover .v,.tm-combo .tm-card.mine .nm,.tm-combo .tm-card.mine .v{background:#b91c1c}.tm-card.mine:hover .py{color:#b91c1c}',   /* 선정물건도 마우스 올리면 진한 빨강 */
  '.tm-card .v .auc{flex:none;width:7px;height:7px;margin-right:4px;border-radius:50%;background:#e03131;box-shadow:0 0 0 1px #fff}',   /* 최근 낙찰 이력 — 평단가 왼쪽 빨간 점(2026-12-01 사용자) */
  '.tm-card.nak{border-color:#7b8494}.tm-card.nak .v{background:#7b8494;color:#fff}.tm-card.nak .py{color:#5b6472}.tm-card.nak:hover{border-color:#5b6472}.tm-card.nak:hover .v{background:#5b6472}',
  '.tm-card.nak.sold,.tm-card.nak.mine{border-color:#e03131}.tm-card.nak.sold .v,.tm-card.nak.mine .v{background:#e03131}.tm-card.nak.sold .py,.tm-card.nak.mine .py{color:#e03131}.tm-card.nak.sold:hover,.tm-card.nak.mine:hover{border-color:#b91c1c}.tm-card.nak.sold:hover .v,.tm-card.nak.mine:hover .v{background:#b91c1c}',   /* 매도된 낙찰 · 선정물건 낙찰 — 빨강 */   /* 낙찰만 있는 점 박스 — 회색 · 글자는 흰색(2026-12-05 사용자, 초록에서) */
  '.tm-card.off .v::after{content:"";position:absolute;z-index:2;left:3px;right:3px;top:50%;height:2px;margin-top:-1px;border-radius:1px;background:#111827;pointer-events:none}',   /* 표에서 다 제외한 건물 — 흐린 회색 대신 숫자에 가로줄을 쫙(2026-12-07 사용자: 유사물건엔 들었지만 값이 낮거나 높아 뺀 느낌). 색은 그대로 */
  '.tm-val{display:inline-flex;flex:none;border-radius:6px;overflow:hidden;box-shadow:inset 0 0 0 1px rgba(127,127,127,.5)}',
  '.tm-val button{width:52px;height:20px !important;min-height:0 !important;padding:0 !important;margin:0 !important;border:0 !important;border-radius:0 !important;background:transparent !important;color:inherit !important;font-size:12px !important;font-weight:400 !important;line-height:20px !important;cursor:pointer;opacity:.8}',
  '.tm-val button:hover:not(.on){opacity:1;background:rgba(127,127,127,.18) !important}.tm-val button.on{background:#2b6df3 !important;color:#fff !important;opacity:1}',   /* 박스 숫자 단추 — 범례 맨 앞(밝은 · 어두운 범례 둘 다) */
  '.tm-me-wrap{width:0;height:0;position:relative;cursor:pointer}.tm-me{position:absolute;left:-9.5px;top:-17.5px;display:block;filter:drop-shadow(0 1px 1.5px rgba(0,0,0,.3))}',
  '.kpop.tm{margin-bottom:14px;padding:10px 12px}',
  '.tm-combo{position:absolute;left:0;bottom:13px}',
  '.tm-combo .tm-side{position:absolute}.tm-combo.d-right .tm-side{left:calc(100% + 6px);bottom:0}.tm-combo.d-left .tm-side{right:calc(100% + 6px);bottom:0}.tm-combo.d-up .tm-side{left:0;bottom:calc(100% + 6px)}.tm-combo.d-down .tm-side{left:0;top:calc(100% + 18px)}',
  '.tm-combo .tm-card{position:relative;left:auto;bottom:auto}',
  /* 거래 상자 꼬리 — 박스 쪽을 가리키는 작은 세모(낙찰 말풍선처럼, 2026-12-05 사용자) */
  '.tm-combo .tm-side::after{content:"";position:absolute;width:0;height:0;border:6px solid transparent;filter:drop-shadow(0 1px 1px rgba(15,23,42,.08))}',
  '.tm-combo.d-right .tm-side::after{right:100%;bottom:16px;border-right-color:#fff}.tm-combo.d-left .tm-side::after{left:100%;bottom:16px;border-left-color:#fff}',
  '.tm-combo.d-up .tm-side::after{top:100%;left:16px;border-top-color:#fff}.tm-combo.d-down .tm-side::after{bottom:100%;left:16px;border-bottom-color:#fff}',
  '.tm-side{background:#fff;border:1px solid #dfe5ef;border-radius:8px;padding:5px 9px;cursor:default;box-shadow:0 2px 8px rgba(15,23,42,.16)}',
  '.tm-pop{font-size:13px !important;color:#111827;white-space:nowrap}',
  '.tm-pop .t{display:flex;align-items:baseline;gap:8px;margin-bottom:6px}.tm-pop .t b{font-size:14px !important;font-weight:800}.tm-pop .t span{font-size:12px !important;color:#6b7280}',
  // 표는 네 칸 격자 — 칸 폭은 내용만큼, 칸 사이 틈은 모두 같게(space-between). 글머리와 값은 같은 칸이라 세로로 맞는다: 거래연월은 왼쪽, 나머지는 오른쪽 끝(일의 자리) 맞춤(2026-12-02 사용자)
  '.tm-pop table{display:grid;grid-template-columns:repeat(4,auto);justify-content:space-between;column-gap:12px;width:100%;min-width:200px;margin-bottom:1px;font-variant-numeric:tabular-nums}.tm-pop thead,.tm-pop tbody,.tm-pop tr{display:contents}.tm-pop th,.tm-pop td{display:block}',
  '.tm-pop table.h5{grid-template-columns:repeat(5,auto);column-gap:8px}.tm-pop.tm-pop td.h{white-space:nowrap}',   /* 호 칸 — 층 옆(손품조사1). 호는 '…'로 자르지 않고 다 쓴다, 대신 칸 틈 12 → 8(2026-12-10 사용자) */
  '.tm-pop thead tr::after{content:"";grid-column:1/-1;height:1px;margin-bottom:1px;background:#e3e8f0}.tm-pop.tm-pop td.e{grid-column:1/-1;text-align:left;padding-left:0 !important}',
  '.tm-pop.tm-pop th{padding:0 0 2px !important;font-size:10px !important;font-weight:700;line-height:13px;color:#6b7280;text-align:right}.tm-pop.tm-pop th:first-child,.tm-pop.tm-pop td:first-child{padding-left:0;text-align:left}',
  '.tm-pop.tm-pop td{padding:1px 0 0 !important;font-size:12px !important;line-height:16px;font-weight:400;color:#374151;text-align:right}.tm-pop.tm-pop td.p{font-size:12px !important;font-weight:400;color:#111827}.tm-pop.tm-pop td.e{color:#9ca3af}',
  '.tm-pop.tm-pop .f{margin-top:3px;padding-top:3px;border-top:1px solid #eef1f6;font-size:12px !important;line-height:16px;font-weight:400;color:#374151;white-space:nowrap}.tm-pop.tm-pop .f>div{display:flex;align-items:center;gap:6px}',
  // 실거래분석 — 제목 줄(이름 · 동 · 호 · 건수) · 거래 다(8줄 넘으면 상자 안에서 내려 봄) · 칸막이 뒤 낙찰 후 매도(2026-12-01 사용자)
  '.tm-pop.tm-pop .tt{margin:0 0 4px;font-size:12px !important;font-weight:700;color:#111827;white-space:nowrap}.tm-pop.tm-pop .tt em{margin-left:6px;font-style:normal;font-weight:400;color:#6b7280}',
  '.tm-pop.all .tw{max-height:150px;overflow-y:auto}.tm-pop.all .tw thead th{position:sticky;top:0;z-index:1;background:#fff}.tm-pop.all .tw thead tr::after{position:sticky;top:15px;z-index:1}',
  '.tm-pop.tm-pop .s{margin-top:4px;padding-top:4px;border-top:1px solid #e3e8f0}.tm-pop.tm-pop .sh{margin-bottom:2px;font-size:12px !important;font-weight:700;color:#e03131}',
  '.tm-pop.tm-pop .sg{display:grid;grid-template-columns:auto auto minmax(0,1fr);column-gap:8px;row-gap:1px;font-size:12px !important;line-height:16px;color:#374151;font-variant-numeric:tabular-nums}.tm-pop.tm-pop .sg b{font-weight:400}.tm-pop.tm-pop .sg .sv{text-align:left}.tm-pop.tm-pop .sg .sw{grid-column:2 / -1}',
  '.tm-pop.tm-pop .sr{display:flex;justify-content:space-between;gap:12px;font-size:12px !important;line-height:16px;color:#374151}.tm-pop.tm-pop .sr b{font-weight:400;font-variant-numeric:tabular-nums}',
  '.tm-wrap.tm-up>.tm-combo{bottom:31px}',
  '.tm-pop.tm-pop .f i{width:1px;height:11px;background:#d1d5db}.tm-pop.tm-pop .f .dim{font-size:12px !important;font-weight:400;color:#9ca3af}',
].join('');
if (typeof document !== 'undefined' && !document.getElementById('tm-css')) {
  const st = document.createElement('style'); st.id = 'tm-css'; st.textContent = CSS; document.head.appendChild(st);
}
