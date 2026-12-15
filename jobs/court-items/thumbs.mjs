// 매물 지도 카드 사진 · 값 미리 받기(2026-12-15 사용자 '새벽에 진행 물건 사진 미리 받아놔' · '슈퍼베이스에 넣어').
// 수도권 진행 물건마다 중계 서버 /api-court-thumb 를 한 번 부른다 — 중계 서버가 대법원 상세를 한 번 받아 사진(건물 전경 한 장) · 대지 · 특수 글을
// Supabase 보관함(court-thumb)에 넣는다. 이미 있는 물건은 건너뛴다(대법원에 다시 묻지 않음).
// 천천히(1.5초 간격) · 대법원이 막으면(503) 그 자리에서 멈추고 기록에 남긴다 — 우회하지 않는다.
const SB = process.env.SUPABASE_URL; const KEY = process.env.SUPABASE_SECRET_KEY;
const PROXY = process.env.PROXY || 'https://terry-auction-proxy.goldenboy-auction.workers.dev';
const MAX = Number(process.env.THUMB_MAX || 4000); const PACE = Number(process.env.THUMB_PACE || 1500);
const CAPITAL = /^(서울|의정부|고양|남양주|인천|부천|수원|성남|여주|평택|안산|안양)/;   // 수도권 법원(본원 · 지원)
const SHOP = /근린|상가|점포|판매|사무|업무/;   // 상가 — 감정평가 마지막 장(웹 courtThumbUrl 과 같은 구분)
if (!SB || !KEY) { console.log('Supabase 설정 없음 — 끝'); process.exit(0); }
const sb = (path) => fetch(`${SB}/rest/v1/${path}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = async (text) => {   // 실행 기록(jobLog) — 운영 페이지가 읽는다
  console.log(text);
  await fetch(`${SB}/rest/v1/cache_docs`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ collection: 'jobLog', id: `courtThumbs-${new Date().toISOString().slice(0, 10)}`, saved_at: Date.now(), updated_at: new Date().toISOString(), payload: { text, at: new Date().toISOString() } }) }).catch(() => {});
};

const main = async () => {
  const t0 = Date.now();
  const ids = ((await (await sb('cache_docs?select=id&collection=eq.courtItems')).json()) || []).map((d) => d.id).filter((id) => id !== '_state' && CAPITAL.test(id));
  const rows = [];
  for (const id of ids) {   // 법원 하나씩(한 번에 다 읽으면 시간 제한)
    const d = ((await (await sb(`cache_docs?select=payload&collection=eq.courtItems&id=eq.${encodeURIComponent(id)}`)).json()) || [])[0];
    for (const x of (d && d.payload && d.payload.rows) || []) if (!x.sched && !x.off && /^B\d{6}\d{14}/.test(String(x.id || ''))) rows.push(x);   // 진행(공고 난 2주 안)만
  }
  const seen = new Set(); const list = rows.filter((x) => { const k = `${x.id.slice(0, 21)}|${x.pn || 1}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const st = { all: list.length, have: 0, got: 0, none: 0, err: 0, blocked: '' };
  let asked = 0; let errRun = 0;
  for (const x of list) {
    if (asked >= MAX) break;
    const cd = x.id.slice(0, 7); const cs = x.id.slice(7, 21); const seq = Math.max(1, Number(x.pn) || 1); const shop = SHOP.test(String(x.kind || ''));
    const head = await fetch(`${SB}/storage/v1/object/public/court-thumb/${cd}/${cs}/${seq}/${shop ? 'w' : 'a'}.jpg`, { method: 'HEAD' }).catch(() => null);
    if (head && head.ok) { st.have += 1; continue; }
    asked += 1;
    const r = await fetch(`${PROXY}/api-court-thumb?cd=${cd}&cs=${cs}&seq=${seq}&v=4${shop ? '&f=w' : ''}`, { headers: { 'User-Agent': 'myturn-thumbs' } }).catch(() => null);
    if (r && r.status === 503) { st.blocked = (await r.text().catch(() => '')).slice(0, 60) || '대법원 막힘'; break; }   // 막힘 — 그 자리에서 멈춤
    if (r && r.ok) { st.got += 1; errRun = 0; } else if (r && r.status === 404) { st.none += 1; errRun = 0; } else { st.err += 1; errRun += 1; if (errRun >= 5) { st.blocked = `오류 ${errRun}번 이어짐 — 멈춤`; break; } }
    await sleep(PACE);
  }
  await log(`카드 사진 미리 받기 — 수도권 진행 ${st.all.toLocaleString('ko-KR')}건 · 이미 있음 ${st.have.toLocaleString('ko-KR')} · 새로 ${st.got.toLocaleString('ko-KR')} · 사진 없음 ${st.none} · 오류 ${st.err}${st.blocked ? ` · 멈춤(${st.blocked})` : ''} · ${Math.round((Date.now() - t0) / 60000)}분`);
};
main().catch(async (e) => { await log(`카드 사진 미리 받기 — 실패 ${String(e && e.message || e).slice(0, 120)}`); process.exit(1); });
