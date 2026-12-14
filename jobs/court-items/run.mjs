// 법원경매정보 진행 물건 — 수도권 법원 매일 받기(2026-12-14 사용자 '공공데이터와 똑같이 자동화').
// 고객이 우리 화면에서 검색해 관심목록에 넣을 물건(법원 공식 공개 자료). 탱크 자료(운영자 전용)와는 따로.
//  · 물건상세검색에서 법원마다 검색 → 한 쪽 40건씩 쪽 번호를 눌러 넘기며 화면이 받는 목록(JSON)을 모은다. 쪽 사이 4초 · 법원 사이 8초
//  · 응답이 이상하면(상태 200 아님 · ipcheck false · 쪽 어긋남 · 응답 없음) 그 자리에서 멈춘다 — 우회하지 않는다(사이트 막힘은 바로 알리기 규칙)
//  · 저장: Supabase cache_docs 'courtItems' — 법원 하나가 문서 하나(id = 법원 이름), 다 받은 법원만 갈아 끼운다(끝난 물건은 빠진다)
//  · 실행 기록: cache_docs 'jobLog' id 'courtItems-…' — 운영 › 공공데이터 화면이 읽는다
import { chromium } from 'playwright';

const CAPITAL = ['서울중앙지방법원', '서울동부지방법원', '서울서부지방법원', '서울남부지방법원', '서울북부지방법원', '의정부지방법원', '고양지원', '남양주지원',
  '인천지방법원', '부천지원', '수원지방법원', '성남지원', '여주지원', '평택지원', '안산지원', '안양지원'];
const URL = 'https://www.courtauction.go.kr/pgj/index.on?w2xPath=/pgj/ui/pgj100/PGJ151F00.xml';
const PG = 'mf_wfm_mainFrame_pgl_gdsDtlSrchPage';
const COL = 'courtItems';
const lines = [];
const log = (m) => { const s = `${new Date().toLocaleTimeString('en-GB', { hour12: false, timeZone: 'Asia/Seoul' })} ${m}`; console.log(s); lines.push(s); };

const sb = (path, init = {}) => fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, {
  ...init, headers: { apikey: process.env.SUPABASE_SECRET_KEY, 'Content-Type': 'application/json', ...(init.headers || {}) },
});
const sbPut = async (docs) => {
  const now = new Date().toISOString();
  const r = await sb('cache_docs', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(docs.map((d) => ({ collection: d.collection || COL, id: d.id, saved_at: Date.now(), payload: d.payload, updated_at: now }))) });
  if (!r.ok) throw new Error(`Supabase 쓰기 ${r.status} ${(await r.text()).slice(0, 160)}`);
};

const n = (v) => { const x = Number(String(v ?? '').replace(/,/g, '').trim()); return Number.isFinite(x) ? x : 0; };
const day = (v) => (/^\d{8}$/.test(String(v || '')) ? `${String(v).slice(0, 4)}-${String(v).slice(4, 6)}-${String(v).slice(6, 8)}` : '');
/** 법원 목록 한 줄 → 검색에 쓰는 칸만(원본 117칸은 안 둔다 — 법원 하나 1,300줄이면 문서가 너무 커진다) */
const slim = (r) => ({
  id: r.docid, case: r.srnSaNo || '', pn: n(r.maemulSer), court: r.jiwonNm || '', dept: r.jpDeptNm || '', kind: r.dspslUsgNm || '',
  sido: r.hjguSido || '', sigu: r.hjguSigu || '', dong: r.hjguDong || '', lot: r.daepyoLotno || '', bld: r.buldNm || '', unit: r.buldList || '',
  road: r.printSt || '', area: n(r.minArea), areaMax: n(r.maxArea), areaText: String(r.pjbBuldList || '').replace(/\s+/g, ' ').trim(),
  appr: n(r.gamevalAmt), min: n(r.minmaePrice), fails: n(r.yuchalCnt), date: day(r.maeGiil), time: r.maeHh1 || '', place: r.maePlace || '',
  decide: day(r.maegyuljGiil), remark: String(r.mulBigo || '').trim(), views: n(r.inqCnt), interests: n(r.gwansMulRegCnt),
});

const main = async () => {
  const t0 = Date.now(); const courts = (process.env.COURTS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const list = courts.length ? courts : CAPITAL;
  const counts = {}; let stopped = ''; let total = 0;
  const browser = await chromium.launch({ headless: true, channel: process.env.PW_CHANNEL || undefined });   // 이 PC 시험은 PW_CHANNEL=chrome
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ko-KR' })).newPage();
  const got = [];
  page.on('response', async (r) => {
    if (!r.url().includes('searchControllerMain.on')) return;
    try { const j = JSON.parse(await r.text()); const d = j.data || {}; const pi = d.dma_pageInfo || {}; got.push({ page: Number(pi.pageNo) || 0, total: Number(pi.totalCnt) || 0, status: j.status, ip: d.ipcheck, rows: d.dlt_srchResult || [] }); } catch (e) { got.push({ err: String(e.message || e).slice(0, 120), http: r.status() }); }
  });
  const waitNew = async (n0) => { for (let i = 0; i < 40; i += 1) { await page.waitForTimeout(500); if (got.length > n0) return got[got.length - 1]; } return null; };
  const bad = (x, want) => (!x ? '응답 없음' : x.err ? `읽기 실패 ${x.err} (HTTP ${x.http})` : x.status !== 200 ? `상태 ${x.status}` : x.ip === false ? 'ipcheck false' : want && x.page !== want ? `쪽 어긋남 ${x.page}≠${want}` : '');
  for (const [ci, court] of list.entries()) {
    try {
      await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 }); await page.waitForTimeout(5000);
      await page.selectOption('#mf_wfm_mainFrame_sbx_rletCortOfc', { label: court }); await page.waitForTimeout(800);
      let n0 = got.length; await page.evaluate(() => document.getElementById('mf_wfm_mainFrame_btn_gdsDtlSrch').click()); let x = await waitNew(n0);
      let why = bad(x); if (why) { stopped = `${court} 검색 — ${why}`; break; }
      const all = x.total;
      if (all > 10 && x.rows.length < Math.min(40, all)) {   // 40건 보기가 남아 있으면 다시 고르지 않는다(같은 값이면 법원이 다시 읽지 않는다)
        n0 = got.length; await page.selectOption('#mf_wfm_mainFrame_sbx_pageSize', { label: '40' }); x = await waitNew(n0);
        why = bad(x, 1); if (why) { stopped = `${court} 40건 보기 — ${why}`; break; }
      }
      const rows = [...x.rows];
      const pages = all > 10 ? Math.ceil(all / 40) : 1;
      for (let k = 2; k <= pages; k += 1) {
        await page.waitForTimeout(4000);
        n0 = got.length;
        if (k % 10 === 1) await page.evaluate((id) => { const e = document.querySelector(`#${id}_next_btn a`) || document.getElementById(`${id}_next_btn`); e.click(); }, PG);
        else await page.evaluate((id) => document.getElementById(id).click(), `${PG}_page_${k}`);
        x = await waitNew(n0); why = bad(x, k); if (why) { stopped = `${court} ${k}쪽 — ${why}`; break; }
        rows.push(...x.rows);
      }
      if (stopped) break;
      const slimRows = [...new Map(rows.filter((r) => r.docid).map((r) => [r.docid, slim(r)])).values()];
      await sbPut([{ id: court, payload: { court, at: new Date().toISOString(), n: slimRows.length, total: all, rows: slimRows } }]);
      counts[court] = slimRows.length; total += slimRows.length;
      log(`${court} ${slimRows.length.toLocaleString()}/${all.toLocaleString()}건 저장`);
    } catch (e) { stopped = `${court} — ${String(e.message || e).slice(0, 160)}`; break; }
    if (ci < list.length - 1) await page.waitForTimeout(8000);
  }
  await browser.close();
  const mins = Math.round((Date.now() - t0) / 6000) / 10;
  log(`끝 — ${Object.keys(counts).length}/${list.length}곳 · ${total.toLocaleString()}건 · ${mins}분${stopped ? ` · 멈춤: ${stopped}` : ''}`);
  const stamp = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const payload = { ok: !stopped, job: 'courtItems', label: '법원 진행 물건', startedAt: t0, endedAt: Date.now(), err: stopped, lines, stat: { courts: counts, total } };
  try { await sbPut([{ collection: 'jobLog', id: `courtItems-${stamp}`, payload }, { id: '_state', payload: { at: new Date().toISOString(), counts, total, stopped } }]); } catch (e) { console.log('기록 실패', e.message); }
  if (stopped) process.exitCode = 1;
};
main().catch((e) => { console.error(e); process.exit(1); });
