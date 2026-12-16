// 기일별 물건 — 법원 자료로(2026-12-15 사용자 '나머지는 다 법원에서, 마이는 응찰자와 조회수만').
// 그 매각기일의 법원 물건(진행 · 예정 = courtItems, 지난 기일 결과 = courtResults)을 마이 기일목록(dayList)과 같은 꼴(계마다 문서 · 줄)로 바꾼다.
// 법원 이름은 마이(탱크) 이름으로('인천지방법원' → '인천-본원', '부천지원' → '인천-부천') — 지역 상자 · 조회수 자료가 그 이름을 쓴다.
import type { DayListRow } from './agentRemote';
import { courtItemArea, loadCourtItems, type CourtItem } from './courtItems';
import { getSupabase } from './supabase';

/** 마이(탱크) 법원 이름 전부 — agent.py ALL_COURTS 와 같다 */
export const TANK_COURTS = ['광주-목포', '광주-본원', '광주-순천', '광주-장흥', '광주-해남', '대구-경주', '대구-김천', '대구-본원', '대구-상주', '대구-서부', '대구-안동', '대구-영덕', '대구-의성', '대구-포항',
  '대전-공주', '대전-논산', '대전-본원', '대전-서산', '대전-천안', '대전-홍성', '부산-동부', '부산-본원', '부산-서부', '서울-남부', '서울-동부', '서울-북부', '서울-서부', '서울-중앙', '수원-본원', '수원-성남',
  '수원-안산', '수원-안양', '수원-여주', '수원-평택', '울산-본원', '의정부-고양', '의정부-남양주', '의정부-본원', '인천-본원', '인천-부천', '전주-군산', '전주-남원', '전주-본원', '전주-정읍', '제주-본원',
  '창원-거창', '창원-마산', '창원-밀양', '창원-본원', '창원-진주', '창원-통영', '청주-본원', '청주-영동', '청주-제천', '청주-충주', '춘천-강릉', '춘천-본원', '춘천-속초', '춘천-영월', '춘천-원주'];

/** 법원 이름 → 탱크 이름. 못 맞추면 원래 이름 */
export const courtToTank = (name: string): string => {
  const n = String(name ?? '').replace(/\s+/g, '');
  const seoul = /^서울(중앙|동부|서부|남부|북부)지방법원$/.exec(n); if (seoul) return `서울-${seoul[1]}`;
  const main = /^(.+?)지방법원$/.exec(n); if (main) { const t = `${main[1]}-본원`; return TANK_COURTS.includes(t) ? t : n; }
  const br = /^(.+?)지원$/.exec(n);
  if (br) {
    const b = br[1]; const hit = TANK_COURTS.filter((c) => c.endsWith(`-${b}`));
    if (hit.length === 1) return hit[0];
    const pre = TANK_COURTS.find((c) => { const [p, s] = c.split('-'); return b === `${p}${s}`; });   /* '대구서부지원' → 대구-서부 */
    if (pre) return pre;
  }
  return n;
};

/** 사건번호 열쇠 — 마이 기일목록과 같은 꼴 '2025-12345', 물건이 여럿인 사건은 '(2)' */
export const courtDayKey = (x: Pick<CourtItem, 'case' | 'pn'>, multi: boolean): string => {
  const m = /^(\d{4})타경(\d+)$/.exec(String(x.case ?? '')); if (!m) return String(x.case ?? '');
  return `${m[1]}-${Number(m[2])}${multi || Number(x.pn) > 1 ? `(${Number(x.pn) || 1})` : ''}`;
};

/** 종류 이름 — 세부 용도 코드가 있으면 그것으로(아파트 · 오피스텔 · 다세대), 없으면 법원 묶음 이름. '상가,오피스텔,근린시설' 묶음은 오피스텔로 셈하지 않게 '근린시설' */
const USG_NAME: Record<string, string> = { '20104': '아파트', '20105': '연립주택', '20106': '다세대', '20108': '다세대', '20110': '오피스텔', '20101': '단독주택', '20102': '다가구주택', '20109': '근린주택', '21101': '근린시설' };
export const courtKindName = (x: CourtItem): string => USG_NAME[String(x.usg ?? '')] ?? (String(x.kind ?? '') === '상가,오피스텔,근린시설' ? '근린시설' : String(x.kind ?? ''));

/** 현황 — 마이(탱크) 이름처럼: 진행 · 예정은 신건 / 유찰 n회, 결과는 매각 · 유찰 */
export const courtStatusOf = (x: CourtItem): string => (x.result ? (['매각', '02', '04', '06'].includes(String(x.result)) ? '매각' : String(x.result) === '03' ? '유찰' : x.result) : Number(x.fails) > 0 ? `유찰 ${Number(x.fails)}회` : '신건');

export type CourtDayDoc = { court: string; dept: string; rows: Array<DayListRow & { date: string; usg?: string }> };

let itemsMemo: { at: number; rows: CourtItem[] } | null = null;
/** 그 매각기일의 법원 물건 — 계마다 한 묶음. 자동차 · 중기는 뺀다 */
export const loadCourtDay = async (date: string): Promise<CourtDayDoc[]> => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
  if (!itemsMemo || Date.now() - itemsMemo.at > 10 * 60 * 1000) { const r = await loadCourtItems(); itemsMemo = { at: Date.now(), rows: r?.rows ?? [] }; }   /* 진행 · 예정 — 10분 기억 */
  let rows = itemsMemo.rows.filter((x) => x.date === date);
  { /* 지난 기일 결과 — 그 달 문서만 */
    const sb = await getSupabase();
    if (sb) {
      const { data } = await sb.from('cache_docs').select('payload').eq('collection', 'courtResults').like('id', `%_${date.slice(0, 7)}`);
      const res = ((data ?? []) as Array<{ payload: { rows?: CourtItem[] } | null }>).flatMap((d) => d.payload?.rows ?? []).filter((x) => x.date === date);
      const have = new Set(res.map((x) => x.id)); rows = [...rows.filter((x) => !have.has(x.id)), ...res];   /* 결과가 있으면 결과 줄이 앞선다 */
    }
  }
  rows = rows.filter((x) => !/자동차|중기/.test(String(x.kind ?? '')));
  const perCase = new Map<string, number>(); rows.forEach((x) => perCase.set(`${x.court}|${x.case}`, (perCase.get(`${x.court}|${x.case}`) ?? 0) + 1));
  const docs = new Map<string, CourtDayDoc>();
  for (const x of rows) {
    const court = courtToTank(x.court); const dept = String(x.dept ?? ''); const k = `${court}|${dept}`;
    const d = docs.get(k) ?? { court, dept, rows: [] }; docs.set(k, d);
    d.rows.push({ key: courtDayKey(x, (perCase.get(`${x.court}|${x.case}`) ?? 0) > 1), kind: courtKindName(x), addr: [x.sido, x.sigu, x.dong, x.lot, x.bld, x.unit].filter(Boolean).join(' '),
      area: courtItemArea(x) || null, appr: Number(x.appr) || 0, min: Number(x.min) || 0, sold: Number(x.sold) || 0, status: courtStatusOf(x), date: x.date, usg: x.usg });
  }
  return [...docs.values()];
};
