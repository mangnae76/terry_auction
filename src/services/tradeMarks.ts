// 지도 위 건물 표시 — 빌라 입지비교 · 시세분석 · 실거래분석이 같이 쓰는 한 벌(2026-12-01 사용자 '점들을 통일성 있게').
//  · 실거래 점: 파란 점 + 흰 테두리(mapView.dot)
//  · 이름표(랭킹지도 카드 꼴, 꼬리는 왼쪽 아래 — 점 오른쪽 위로 선다): 남색 띠에 등수 동그라미 ① + 건물명, 큰 글씨 평단가, 아래 연식 + 작은 평수 칸
//  · 점을 누르면 말풍선: 거래연월 · 가격 · 평단가 · 층 최근 3줄 + 연식(년차) · 세대 · 엘베 · 주차(건축물대장)
//  · 선정물건: 시세분석 '물건' 핀(빨강)
// 그림 · 글은 여기서만 만든다 — 화면마다 따로 만들지 않기(shared-rules-module-first)

/** 점 크기 — 시장분석 › 시세분석 지도 점과 같게(SonpumPricePage DOT_SIZE 7) */
export const TRADE_DOT = { color: '#2b6df3', size: 7 } as const;   // 시세분석 실거래 점과 똑같이(DOT.blue · DOT_SIZE, 덧테두리 없음)

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const PY = 3.305785;
/** 원 → '1.9억' · '9,800만' */
export const eokText = (won: number) => (!(won > 0) ? '-' : won >= 1e8 ? `${Number((won / 1e8).toFixed(1))}억` : `${Math.round(won / 1e4).toLocaleString('ko-KR')}만`);
/** 평단가(만원/평) — 전용면적 기준(평형은 전용으로, area-by-exclusive) */
export const unitPerPy = (won: number, areaM2: number) => (won > 0 && areaM2 > 0 ? Math.round(won / 1e4 / (areaM2 / PY)) : 0);

/** 이름표 — 점 바로 위에 선다(좌표 = 꼬리 끝) */
/** 이름 다섯 글자까지, 넘으면 … (2026-12-01 사용자) */
const short5 = (v: string) => { const a = [...String(v ?? '').trim()]; return a.length > 5 ? `${a.slice(0, 5).join('')}…` : a.join(''); };
/** 이름표 — 크기 하나(폭 98)로 통일, 왼쪽 아래는 각진 모서리에서 꼬리가 곧게 내려간다. 위 파란 칸에 작은 이름(5자까지) · ③ 등수 + 평단가, 아래 연식, 평수 알약(2026-12-01 사용자) */
export const bldCardHtml = (o: { rank?: number | null; name: string; kind?: string; unitMan: number; year?: number; areaM2?: number; on?: boolean }) => {
  const py = o.areaM2 && o.areaM2 > 0 ? `${Math.round(o.areaM2 / PY)}평` : '';
  return `<div class="tm-card">`
    + `<div class="nm" title="${esc(o.name)}">${o.rank ? `<i>${o.rank}</i>` : ''}<span>${esc(short5(o.name))}</span></div>`
    + `<div class="v">${o.unitMan > 0 ? `${o.unitMan.toLocaleString('ko-KR')}만` : '-'}</div>`
    + `<div class="n">${o.year ? `${o.year}년` : '연식 -'}</div>${py ? `<em class="py">${py}</em>` : ''}</div>`;
};

/** 선정물건 핀 — 시세분석 '물건'과 같은 빨간 핀(끝이 좌표) */
export const ME_PIN_HTML = '<svg class="tm-me" viewBox="0 0 24 24" width="32" height="32" aria-hidden="true"><path d="M12 22s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12Z" fill="#e03131" stroke="#fff" stroke-width="1.5"/><circle cx="12" cy="10" r="2.6" fill="#fff"/></svg>';

export type PopDeal = { ymd: string; price: number; areaM2: number; floor: string };
export type PopFacts = { year?: number; households?: number; elevator?: number; parking?: number } | null | 'loading';
/** 말풍선 — 위 표(거래연월 · 가격 · 평단가 · 층) 3줄, 아래 연식 · 세대 · 엘베 · 주차 */
export const bldPopHtml = (o: { name: string; kind: string; deals: PopDeal[]; year?: number; facts: PopFacts }) => {
  const rows = o.deals.slice(0, 3).map((d) => {
    const ym = d.ymd.replace(/\D/g, ''); const yy = ym.slice(2, 4); const mm = ym.slice(4, 6);
    const u = unitPerPy(d.price, d.areaM2);
    return `<tr><td>${yy}.${mm}</td><td class="p">${eokText(d.price)}</td><td>${u ? `${u.toLocaleString('ko-KR')}만` : '-'}</td><td>${esc(String(d.floor || '-').replace(/층$/, ''))}층</td></tr>`;
  }).join('') || '<tr><td colspan="4" class="e">최근 거래 없음</td></tr>';
  const f = o.facts;
  const y = (f && f !== 'loading' && f.year) || o.year || 0;
  const age = y ? `'${String(y).slice(2)}(${new Date().getFullYear() - y + 1}년)` : '연식 -';
  const facts = f === 'loading'
    ? '<span class="dim">건축물대장 불러오는 중…</span>'
    : `<div>${[age, f?.households ? `${f.households.toLocaleString('ko-KR')}세대` : ''].filter(Boolean).join('<i></i>')}</div>`
      + `<div>${[f?.elevator != null ? `엘베 ${f.elevator}대` : '', f?.parking != null ? `주차 ${f.parking}` : ''].filter(Boolean).join('<i></i>')}</div>`;
  return `<div class="tm-pop" title="${esc(o.name)} · ${esc(o.kind)}">`
    + `<table><thead><tr><th>거래연월</th><th>가격</th><th>평단가</th><th>층</th></tr></thead><tbody>${rows}</tbody></table>`
    + `<div class="f">${facts}</div></div>`;
};

/** 동 평균 카드(줌을 많이 뺐을 때) — 랭킹지도 카드와 같은 느낌: 위 파란 칸 ① 등수 · 동 이름 · 평균 평단가, 아래 거래 수. 내 동은 테두리 굵게 */
export const dongCardHtml = (o: { rank: number; name: string; unitMan: number; n: number; mine?: boolean }) =>
  `<div class="tm-dong${o.mine ? ' mine' : ''}"><div class="nm">${o.rank ? `<i>${o.rank}</i>` : ''}${esc(o.name)}</div><div class="v">${o.unitMan > 0 ? `${o.unitMan.toLocaleString('ko-KR')}만` : '-'}</div><div class="n">거래 ${o.n.toLocaleString('ko-KR')}건</div></div>`;

/** 누른 건물 — 이름표(꼬리 왼쪽 아래가 점) 오른쪽에 거래 상자를 붙인 한 덩어리 */
export const bldComboHtml = (cardHtml: string, popHtml: string) => `<div class="tm-combo">${cardHtml}<div class="tm-side">${popHtml}</div></div>`;

// ===== 그림 꼴 — 한 번만 문서에 붙인다 =====
const CSS = [
  '.tm-wrap{width:0;height:0;position:relative}',
  // 이름표 — 참고 화면(하늘색 상자)과 같은 짜임에 우리 파랑: 위 파란 칸(작은 종류 글 · 큰 평단가), 아래 흰 칸(연식), 꼬리 왼쪽 아래, 평수 알약은 오른쪽 아래 모서리. 고른 것도 색은 그대로(빨강 쓰지 않기)
  '.tm-card{position:absolute;left:1.5px;bottom:12px;display:flex;flex-direction:column;width:70px;box-sizing:border-box;border:1.5px solid #2b6df3;border-radius:7px 7px 7px 0;background:#fff;cursor:pointer;font-family:inherit;white-space:nowrap}',
  // 꼬리 — 상자 왼쪽 모서리에서 곧게 내려오는 직각 삼각형(왼쪽 변이 상자 왼쪽 선과 한 줄, 끝이 점, 2026-12-01 사용자 '완전 왼쪽 모서리에서 일자로')
  // 꼬리 선 굵기 = 상자 테두리 1.5px(대각선도 같은 굵기가 되게 안쪽 흰 삼각형을 1.5px 안으로 평행하게)
  '.tm-card::before{content:"";position:absolute;left:-1.5px;top:100%;width:10px;height:12px;background:#2b6df3;clip-path:polygon(0 0,100% 0,0 100%)}',
  '.tm-card::after{content:"";position:absolute;left:0;top:100%;width:6.6px;height:7.9px;background:#fff;clip-path:polygon(0 0,100% 0,0 100%)}',
  '.tm-card .nm i{flex:none;display:grid;place-items:center;width:11px;height:11px;border-radius:50%;background:#fff;color:#2b6df3;font-style:normal;font-size:8px;line-height:11px;font-weight:800;letter-spacing:0}',
  '.tm-card .nm{display:flex;align-items:center;justify-content:center;gap:3px;padding:3px 4px 0;background:#2b6df3;color:#dce7ff;font-size:10px;font-weight:700;border-radius:5px 5px 0 0}.tm-card .nm span{overflow:hidden;text-overflow:ellipsis}',
  '.tm-card .v{display:flex;align-items:center;justify-content:center;padding:0 4px 3px;background:#2b6df3;color:#fff;font-size:13px;font-weight:800;letter-spacing:-.3px;font-variant-numeric:tabular-nums}',
  '.tm-card .n{display:flex;align-items:center;justify-content:center;padding:2px 4px 3px;font-size:12px;font-weight:800;color:#111827;border-radius:0 0 6px 0;font-variant-numeric:tabular-nums}',
  '.tm-card .py{position:absolute;right:-12px;bottom:-8px;padding:0 5px;border-radius:999px;border:1.5px solid #2b6df3;background:#eef4ff;color:#2b6df3;font-style:normal;font-size:9px;font-weight:800;line-height:12px;z-index:1}',
  '.tm-dong{position:absolute;left:0;top:0;transform:translate(-50%,-50%);display:flex;flex-direction:column;min-width:80px;border:1.5px solid #2b6df3;border-radius:7px;background:#fff;white-space:nowrap;font-family:inherit;text-align:center}',
  '.tm-dong .nm{display:flex;align-items:center;justify-content:center;gap:4px;padding:4px 8px 0;background:#2b6df3;color:#dce7ff;font-size:11.5px;font-weight:700;border-radius:5px 5px 0 0}',
  '.tm-dong .nm i{display:grid;place-items:center;width:13px;height:13px;border-radius:50%;background:#fff;color:#2b6df3;font-style:normal;font-size:9.5px;line-height:13px;font-weight:800}',
  '.tm-dong .v{padding:0 8px 4px;background:#2b6df3;color:#fff;font-size:16px;font-weight:800;font-variant-numeric:tabular-nums}',
  '.tm-dong .n{padding:3px 8px 4px;font-size:12px;font-weight:700;color:#111827}',
  '.tm-me-wrap{width:0;height:0;position:relative;cursor:pointer}.tm-me{position:absolute;left:-16px;top:-30px;display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,.3))}',
  '.kpop.tm{margin-bottom:14px;padding:10px 12px}',
  '.tm-combo{position:absolute;left:1.5px;bottom:12px;display:flex;align-items:flex-end;gap:6px}',
  '.tm-combo .tm-card{position:relative;left:auto;bottom:auto}',
  '.tm-side{background:#fff;border:1px solid #dfe5ef;border-radius:10px;padding:10px 12px;cursor:default;box-shadow:0 2px 8px rgba(15,23,42,.16)}',
  '.tm-pop{font-size:13px;color:#111827;white-space:nowrap}',
  '.tm-pop .t{display:flex;align-items:baseline;gap:8px;margin-bottom:6px}.tm-pop .t b{font-size:14px;font-weight:800}.tm-pop .t span{font-size:12px;color:#6b7280}',
  '.tm-pop table{border-collapse:collapse;font-variant-numeric:tabular-nums}',
  '.tm-pop th{padding:0 0 4px 14px;font-size:11px;font-weight:600;color:#9ca3af;text-align:right}.tm-pop th:first-child,.tm-pop td:first-child{padding-left:0;text-align:left}',
  '.tm-pop td{padding:2px 0 2px 14px;font-size:13.5px;font-weight:600;color:#374151;text-align:right}.tm-pop td.p{font-size:16px;font-weight:800;color:#111827}.tm-pop td.e{color:#9ca3af}',
  '.tm-pop .f{display:grid;gap:3px;margin-top:6px;padding-top:7px;border-top:1px solid #eef1f6;font-size:13.5px;font-weight:800;color:#111827;white-space:nowrap}.tm-pop .f>div{display:flex;align-items:center;gap:7px}',
  '.tm-pop .f i{width:1px;height:11px;background:#d1d5db}.tm-pop .f .dim{font-size:12px;font-weight:400;color:#9ca3af}',
].join('');
if (typeof document !== 'undefined' && !document.getElementById('tm-css')) {
  const st = document.createElement('style'); st.id = 'tm-css'; st.textContent = CSS; document.head.appendChild(st);
}
