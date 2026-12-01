// 지도 위 건물 표시 — 빌라 입지비교 · 시세분석 · 실거래분석이 같이 쓰는 한 벌(2026-12-01 사용자 '점들을 통일성 있게').
//  · 실거래 점: 파란 점 + 흰 테두리(mapView.dot)
//  · 이름표(랭킹지도 카드 꼴, 꼬리는 왼쪽 아래 — 점 오른쪽 위로 선다): 남색 띠에 등수 동그라미 ① + 건물명, 큰 글씨 평단가, 아래 연식 + 작은 평수 칸
//  · 점을 누르면 말풍선: 거래연월 · 가격 · 평단가 · 층 최근 3줄 + 연식(년차) · 세대 · 엘베 · 주차(건축물대장)
//  · 선정물건: 시세분석 '물건' 핀(빨강)
// 그림 · 글은 여기서만 만든다 — 화면마다 따로 만들지 않기(shared-rules-module-first)

/** 점 크기 — 시장분석 › 시세분석 지도 점과 같게(SonpumPricePage DOT_SIZE 7) */
export const TRADE_DOT = { color: '#2b6df3', size: 7, ring: '#fff' } as const;

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const PY = 3.305785;
/** 원 → '1.9억' · '9,800만' */
export const eokText = (won: number) => (!(won > 0) ? '-' : won >= 1e8 ? `${Number((won / 1e8).toFixed(1))}억` : `${Math.round(won / 1e4).toLocaleString('ko-KR')}만`);
/** 평단가(만원/평) — 전용면적 기준(평형은 전용으로, area-by-exclusive) */
export const unitPerPy = (won: number, areaM2: number) => (won > 0 && areaM2 > 0 ? Math.round(won / 1e4 / (areaM2 / PY)) : 0);

/** 이름표 — 점 바로 위에 선다(좌표 = 꼬리 끝) */
/** 머리 띠엔 이름 대신 종류(빌라 · 아파트) — 이름은 옆 거래 상자에(2026-12-01 사용자 '빌라 이름 안 써도') */
export const bldCardHtml = (o: { rank?: number | null; name: string; kind?: string; unitMan: number; year?: number; areaM2?: number; on?: boolean }) => {
  const py = o.areaM2 && o.areaM2 > 0 ? `${Math.round(o.areaM2 / PY)}평` : '';
  return `<div class="tm-card${o.on ? ' on' : ''}">`
    + `<div class="h" title="${esc(o.name)}">${o.rank ? `<i>${o.rank}</i>` : ''}<b>${esc(o.kind ?? '빌라')}</b></div>`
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
    : [age, f?.households ? `${f.households.toLocaleString('ko-KR')}세대` : '', f?.elevator != null ? `엘베 ${f.elevator}대` : '', f?.parking != null ? `주차 ${f.parking}` : ''].filter(Boolean).join('<i></i>');
  return `<div class="tm-pop"><div class="t"><b>${esc(o.name)}</b><span>${esc(o.kind)}</span></div>`
    + `<table><thead><tr><th>거래연월</th><th>가격</th><th>평단가</th><th>층</th></tr></thead><tbody>${rows}</tbody></table>`
    + `<div class="f">${facts}</div></div>`;
};

/** 누른 건물 — 이름표(꼬리 왼쪽 아래가 점) 오른쪽에 거래 상자를 붙인 한 덩어리 */
export const bldComboHtml = (cardHtml: string, popHtml: string) => `<div class="tm-combo">${cardHtml}<div class="tm-side">${popHtml}</div></div>`;

// ===== 그림 꼴 — 한 번만 문서에 붙인다 =====
const CSS = [
  '.tm-wrap{width:0;height:0;position:relative}',
  '.tm-card{position:absolute;left:-12px;bottom:9px;display:flex;flex-direction:column;min-width:74px;border:2px solid #1e3a8a;border-radius:8px;background:#fff;cursor:pointer;font-family:inherit;white-space:nowrap}',
  '.tm-card::after{content:"";position:absolute;left:12px;bottom:-6px;width:8px;height:8px;margin-left:-4px;background:#fff;border-right:2px solid #1e3a8a;border-bottom:2px solid #1e3a8a;transform:rotate(45deg)}',
  '.tm-card .h{display:flex;align-items:center;justify-content:center;gap:3px;padding:3px 6px 0;background:#1e3a8a;color:#fff;border-radius:5px 5px 0 0;max-width:120px}',
  '.tm-card .h i{flex:none;display:grid;place-items:center;width:15px;height:15px;border-radius:50%;background:#fff;color:#1e3a8a;font-style:normal;font-size:10px;font-weight:800}',
  '.tm-card .h b{font-size:11px;font-weight:700;overflow:hidden;text-overflow:ellipsis}',
  '.tm-card .v{padding:1px 6px 3px;background:#1e3a8a;color:#fff;font-size:14px;font-weight:800;text-align:center;font-variant-numeric:tabular-nums}',
  '.tm-card .n{display:flex;align-items:center;justify-content:center;gap:4px;padding:2px 6px;font-size:11px;font-weight:700;color:#111827;border-radius:0 0 6px 6px;font-variant-numeric:tabular-nums}',
  '.tm-card .py{position:absolute;right:-12px;bottom:-9px;padding:1px 6px;border-radius:999px;border:1.5px solid #fff;background:#e8f0ff;color:#2b6df3;font-style:normal;font-size:10px;font-weight:800;line-height:14px;z-index:1}',   /* 평수 — 알약으로 오른쪽 아래 모서리에 걸침 */
  '.tm-card.on{border-color:#e03131;z-index:5}.tm-card.on .h,.tm-card.on .v{background:#e03131}.tm-card.on::after{border-color:#e03131}',
  '.tm-me-wrap{width:0;height:0;position:relative;cursor:pointer}.tm-me{position:absolute;left:-16px;top:-30px;display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,.3))}',
  '.kpop.tm{margin-bottom:14px;padding:10px 12px}',
  '.tm-combo{position:absolute;left:-12px;bottom:9px;display:flex;align-items:flex-end;gap:6px}',
  '.tm-combo .tm-card{position:relative;left:auto;bottom:auto}',
  '.tm-side{background:#fff;border:1.5px solid #c9d3e3;border-radius:8px;padding:8px 10px;cursor:default}',
  '.tm-pop{font-size:13px;color:#111827;white-space:nowrap}',
  '.tm-pop .t{display:flex;align-items:baseline;gap:8px;margin-bottom:6px}.tm-pop .t b{font-size:14px;font-weight:800}.tm-pop .t span{font-size:12px;color:#6b7280}',
  '.tm-pop table{border-collapse:collapse;font-variant-numeric:tabular-nums}',
  '.tm-pop th{padding:2px 8px 4px 0;font-size:12px;font-weight:600;color:#6b7280;text-align:left}',
  '.tm-pop td{padding:2px 8px 2px 0;font-size:13px;color:#374151}.tm-pop td.p{font-size:15px;font-weight:800;color:#111827}.tm-pop td.e{color:#9ca3af}',
  '.tm-pop .f{display:flex;align-items:center;flex-wrap:nowrap;white-space:nowrap;gap:6px;margin-top:6px;padding-top:6px;border-top:1px solid #eef1f6;font-size:12.5px;font-weight:700;color:#374151}',
  '.tm-pop .f i{width:1px;height:10px;background:#d1d5db}.tm-pop .f .dim{font-weight:400;color:#9ca3af}',
].join('');
if (typeof document !== 'undefined' && !document.getElementById('tm-css')) {
  const st = document.createElement('style'); st.id = 'tm-css'; st.textContent = CSS; document.head.appendChild(st);
}
