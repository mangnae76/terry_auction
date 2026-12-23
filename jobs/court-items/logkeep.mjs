// 같은 날 실행 기록 잇기(2026-12-23 사용자 '둘 다 고쳐') — 법원 서류 · 사진은 하루에 여러 번 돈다(남으면 5분 뒤 다음 실행).
// 기록(jobLog)은 하루 한 칸이라 새 실행이 앞 실행 기록을 덮어 운영 › 자료 받기 현황이 마지막 실행 건수만 보였다(12-23 서류 2,160건 → 220건).
//  · 앞 실행 줄은 진행 중 · 막힘 줄을 빼고 줄이되 그 묶음의 마지막 진행 중 줄은 남김(최근 40줄), 그 밑에 '── 다음 실행 ──'
//  · runs — 실행마다 { at, todo(받을 것), done(받은 것) }. 운영 표는 첫 실행의 받을 것 · 모든 실행의 받은 것 합을 쓴다
export const SEP = '── 다음 실행 ──';

/** 앞 실행 줄 줄이기 — 묶음(SEP 로 나뉨)마다 진행 중 · 막힘 줄은 마지막 하나씩만 */
export const compact = (lines) => {
  const out = []; let seg = [];
  const flush = () => {
    const lastProg = seg.filter((l) => /진행 중/.test(l)).pop(); const lastBlock = seg.filter((l) => /막힘\(/.test(l)).pop();
    seg.forEach((l) => { if (/진행 중|막힘\(/.test(l) && l !== lastProg && l !== lastBlock) return; out.push(l); });
    seg = [];
  };
  for (const l of lines) { if (l === SEP) { flush(); out.push(SEP); } else seg.push(l); }
  flush();
  return out.slice(-40);
};

/** runs 가 없던 예전 기록 — 줄에서 받을 것 · 받은 것을 읽는다(없으면 비움) */
const runsFromLines = (lines) => {
  const segs = [[]]; lines.forEach((l) => (l === SEP ? segs.push([]) : segs[segs.length - 1].push(l)));
  return segs.map((L) => {
    let todo = null; let done = null;
    for (const l of L) {
      let m = /진행 중 — ([\d,]+)\/([\d,]+)/.exec(l); if (m) { done = Number(m[1].replace(/,/g, '')); if (todo == null) todo = Number(m[2].replace(/,/g, '')); }
      m = /받을 것 ([\d,]+)건/.exec(l); if (m) todo = Number(m[1].replace(/,/g, ''));
      m = /새로 ([\d,]+)/.exec(l); if (m && /사진/.test(l)) done = Number(m[1].replace(/,/g, ''));
    }
    return { at: 0, todo, done: done || 0 };
  }).filter((r) => r.todo != null || r.done);
};

/** 같은 날 앞 실행 기록 읽기 — { lines(줄인 앞 줄 + SEP), runs } */
export const prevOf = async (SB, KEY, id) => {
  try {
    const r = await fetch(`${SB}/rest/v1/cache_docs?select=payload&collection=eq.jobLog&id=eq.${encodeURIComponent(id)}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` }, signal: AbortSignal.timeout(30000) });
    const p = ((await r.json()) || [])[0]?.payload;
    if (!p) return { lines: [], runs: [] };
    const L = (Array.isArray(p.lines) ? p.lines : p.text ? [String(p.text)] : []).map(String);
    return { lines: L.length ? [...compact(L), SEP] : [], runs: Array.isArray(p.runs) ? p.runs : runsFromLines(L) };
  } catch { return { lines: [], runs: [] }; }
};
