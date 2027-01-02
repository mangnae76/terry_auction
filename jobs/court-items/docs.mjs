import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { prevOf } from './logkeep.mjs';
// 법원 서류 받기(2026-12-17 사용자 '현황조사서, 감정평가서도, 문건 송달 내역도 … 기본적으로는 데이터를 한 번에 받아서 우리가 갖고 있는 구조').
// 처음 한 번 전부 받고, 그다음은 매일 새것 · 바뀐 것만. 받은 것은 스토리지(court-thumb)의 doc/ 아래에 둔다.
//  · 매각물건명세서 — 법원에서 받는다(12-23 사용자 '이제부터 법원에서 받아. 느려도. 마이옥션 받기는 아예 지워'). 기일 7일 안에 들면 한 번 + 기일 전날 한 번(12-24 사용자 '기일 전날 한 번으로'), 기일 당일은 받지 않음(12-24 사용자 '당일 거 빼').
//      켜면: 법원 PDF 원본 그대로(그리기 자료 안 씀, 12-16 결정). 법원 화면 '파일저장'이라 브라우저(Playwright)로.
//      법원은 매각기일 7일 전부터만 단추를 켠다(매각 뒤엔 꺼짐) — 그 창에 들어온 기일마다 한 번 + 기일 전날 한 번 바뀜 확인(12-24부터, 예전엔 2일 전부터 매일).
//      바뀜은 법원 사건 검색 JSON 의 물건별 명세서 문서 번호(dspslGdsSpcfcEcdocId)로 가린다 — 번호가 그대로면 다시 열지 않는다.
//      doc/{cd}/{cs}/{seq}/spec-{문서번호}.pdf + spec.json(문서번호 · 받은 때 · 크기). 명세서가 아직 없으면 넘기고 다음 날 다시.
//  · 현황조사서 — 법원이 주는 JSON 그대로 doc/{cd}/{cs}/curst.json, 사건당 한 번.
//  · 문건송달내역 — JSON 그대로 doc/{cd}/{cs}/mungun.json. 다음 기일 14일 안 사건은 매일, 나머지는 7일마다, 매각 물건은 매각 뒤 30일까지 7일마다.
//  · 사건 기일내역 — 법원 사건 상세 '기일내역' 탭 JSON 그대로 doc/{cd}/{cs}/dxdy.json(회차별 전부). 문건송달과 같은 때(12-17 추가).
//  · 사건내역 · 부동산표시 — 경매사건검색 응답 하나에 둘 다 있다. JSON 그대로 doc/{cd}/{cs}/case.json, 문건송달과 같은 때(12-17 사용자 '매각물건 명세서, 부동산 표시, 사건 내역 … 매일매일').
//      명세서 확인도 같은 응답을 다시 쓴다 — 한 사건에 같은 질문을 두 번 하지 않는다.
//  · 감정평가서 — 법원 감정평가 정보 → 감정원 보기 화면(법원 경매 홈페이지를 거친 열람) PDF → 쪽마다 75dpi WebP 화질 60(12-16 결정, 150 다시 안 함)
//      doc/{cd}/{cs}/aee/{쪽}.webp + aee.json(쪽 수 · 평가번호 · 작성일). 평가번호가 같으면 다시 받지 않는다(30일마다 번호만 확인).
//  · 대상: 법원 진행 · 예정 물건(courtItems) + 최근 7일 매각 결과 물건(courtResults, 사용자 '매각 사례도 마찬가지로'). 이미 받은 서류는 건너뛰고 없는 것만.
//    순서: 전국 · 진행 → 예정 → 매각(12-17 사용자 '진행, 그 다음 예정, 그 다음 매각'), 같은 묶음은 가까운 기일부터. 수도권 먼저는 뺌.
//    법원이 안 주면 '없음'으로 표시하고 넘김(3일 뒤 한 번 더 물음).
//  · 받은 표시는 DB cache_docs 'courtDocsDone'(법원 하나 = 문서 하나) — 매일 스토리지를 뒤지지 않고 표시로 거른다.
//  · 한 건씩 순서대로 · 요청 사이 1~2초 · 법원 · 감정원이 막으면(403 · 429 · ipcheck false · 캡차 · 엉뚱한 응답) 그 자리에서 멈추고 기록(우회하지 않는다).
//  · 한 번에 5시간 반까지 — 남은 것은 다음 실행이 잇는다.
//  · 끝난 사건 서류는 사진과 같은 규칙으로 지움(진행 · 예정 · 2년 안 매각 결과에 없고, 14일 넘게 손대지 않은 사건 폴더) — 일요일 실행 · SWEEP=1 일 때만.
//  · doc/ 아래에 두는 까닭: 사진 지우기(thumbs.mjs sweep)는 {cd}/{cs}/ 아래 폴더를 물건 폴더로 보고 지운다 — 감정평가서 폴더가 지워지지 않게 따로.
const SB = process.env.SUPABASE_URL; const KEY = process.env.SUPABASE_SECRET_KEY;
const PROXY = process.env.PROXY || 'https://terry-auction-proxy.goldenboy-auction.workers.dev';
const RUN_MIN = Number(process.env.RUN_MIN || 330);
const COURTS = String(process.env.COURTS || '').split(',').map((s) => s.trim()).filter(Boolean);   // 비우면 전국
const LIMIT = Number(process.env.LIMIT || 0);   // 시험 — 사건 수 제한
if (!SB || !KEY) { console.log('Supabase 설정 없음 — 끝'); process.exit(0); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PACE0 = Math.max(2000, Number(process.env.DOC_PACE || 2000));   // 한 동만 받을 땐 더 천천히(2027-01-02)
const DONG = String(process.env.DONG || '').trim();   // 한 동만(2027-01-02 사용자 '경서동 거는 … 저속으로 받아')
const pace = () => sleep(PACE0 + Math.random() * 1000);   // 요청 사이 2~3초(2026-12-23 사용자 '짧은 시간에 수천 건 요청하면 IP 차단 — 지연' → 21:45 '2초 하자, 2, 3초'). 예전 1~2초
const sb = (p) => fetch(`${SB}/rest/v1/${p}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` }, signal: AbortSignal.timeout(90000) });
const sbStore = (p, init = {}) => fetch(`${SB}/storage/v1/object/${p}`, { signal: AbortSignal.timeout(90000), ...init, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
const upsertDoc = (collection, id, payload) => fetch(`${SB}/rest/v1/cache_docs`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
  body: JSON.stringify({ collection, id, saved_at: Date.now(), updated_at: new Date().toISOString(), payload }), signal: AbortSignal.timeout(60000) }).catch(() => null);
const LOG_ID = `courtDocs-${new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10)}`;
const LINES = [];
/* 같은 날 앞 실행 기록을 덮지 않고 이어 쓴다(2026-12-23 — 운영 표가 마지막 실행 건수만 보였다). RUN = 이 실행의 받을 것 · 받은 것 */
let PREV = null; const RUN = { at: Date.now(), todo: null, done: 0 };
const log = async (text, extra = {}) => { console.log(text); if (!PREV) PREV = await prevOf(SB, KEY, LOG_ID); LINES.push(`${new Date(Date.now() + 9 * 3600e3).toISOString().slice(11, 16)} ${text}`); await upsertDoc('jobLog', LOG_ID, { job: 'courtDocs', label: '법원 서류', text, lines: [...PREV.lines, ...LINES.slice(-80)], runs: [...PREV.runs, RUN], at: new Date().toISOString(), ...extra }); };
const put = async (p, body, type, age = 2592000) => { for (let i = 0; i < 3; i += 1) { const r = await fetch(`${SB}/storage/v1/object/court-thumb/${p}`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': type, 'x-upsert': 'true', 'Cache-Control': `max-age=${age}` }, body, signal: AbortSignal.timeout(120000) }).catch(() => null); if (r && r.ok) return true; await sleep(1000 * (i + 1)); } return false; };
const arr = (v) => (Array.isArray(v) ? v : []);
const DAY = 864e5;
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const daysTo = (ymd) => (ymd ? (Date.parse(`${ymd}T00:00:00+09:00`) - Date.parse(`${kstToday()}T00:00:00+09:00`)) / DAY : Infinity);

/* ===== 법원(법원경매정보) JSON — 사진 받기와 같은 길 ===== */
const HOME = 'https://www.courtauction.go.kr/pgj/index.on';
let SESS = { c: '', at: 0 };
const fresh = async () => { const h = await fetch(HOME, { redirect: 'follow', signal: AbortSignal.timeout(60000) }); SESS = { c: (h.headers.getSetCookie?.() ?? []).map((x) => x.split(';')[0]).join('; '), at: Date.now() }; };
class Block extends Error {}
class SiteDown extends Error {}   // 감정원(다른 사이트)에 닿지 않음 — 이번 실행은 감정평가서만 쉬고 법원 서류는 잇는다
const court = async (p, body, sid) => {   // 막힘이면 Block 을 던진다
  if (!SESS.c || Date.now() - SESS.at > 10 * 60e3) await fresh();
  const go = () => fetch(`https://www.courtauction.go.kr/pgj/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json;charset=UTF-8', Accept: 'application/json', submissionid: sid, 'sc-userid': 'NONUSER', Referer: `${HOME}?w2xPath=/pgj/ui/pgj100/PGJ159M00.xml`, Cookie: SESS.c }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
  let r = await go().catch((e) => ({ status: 0, err: String(e && e.message || e) }));
  if (r.status === 0) { await sleep(5000); await fresh(); r = await go().catch((e) => ({ status: 0, err: String(e && e.message || e) })); }
  if (r.status === 403 || r.status === 429) throw new Block(`법원 응답 ${r.status}`);
  if (r.status !== 200) throw new Error(`법원 응답 ${r.status || r.err}`);
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { throw new Block(`법원 엉뚱한 응답 ${t.slice(0, 40).replace(/\s+/g, ' ')}`); }
  if (j && j.data && j.data.ipcheck === false) throw new Block('법원 ipcheck false');
  return j;
};
const caseNoOf = (cs) => `${cs.slice(0, 4)}타경${Number(cs.slice(8))}`;

/* ===== 받은 표시(courtDocsDone) ===== */
// rows['cd/cs'] = { cu: [때, 1 있음 | 0 없음], mu: [때, 건수 | 0 없음], dy: [때, 기일 줄 수 | 0 없음], ae: [때, 평가번호 | '' 없음, 쪽 수], sp: { seq: [때, 문서번호 | '' 없음] }, spAt: 때 }
const MEMO = new Map(); const DIRTY = new Set(); const COURT_OF = new Map();
const memoLoad = async () => {
  const ids = ((await (await sb('cache_docs?select=id&collection=eq.courtDocsDone')).json()) || []).map((d) => d.id);
  for (const id of ids) { const d = ((await (await sb(`cache_docs?select=payload&collection=eq.courtDocsDone&id=eq.${encodeURIComponent(id)}`)).json()) || [])[0];
    for (const [k, v] of Object.entries((d && d.payload && d.payload.rows) || {})) MEMO.set(k, v); }
};
const memoGet = (k) => { if (!MEMO.has(k)) MEMO.set(k, {}); return MEMO.get(k); };
const touch = (k) => { const c = COURT_OF.get(k); if (c) DIRTY.add(c); };
const memoSave = async (byCourt) => {
  for (const c of [...DIRTY]) { DIRTY.delete(c);
    const rows = {}; for (const k of byCourt.get(c) || []) { const v = MEMO.get(k); if (v && Object.keys(v).length) rows[k] = v; }
    const r = await upsertDoc('courtDocsDone', c, { court: c, at: new Date().toISOString(), n: Object.keys(rows).length, rows });
    if (!r || !r.ok) DIRTY.add(c);
  }
};

/* ===== 1. 현황조사서 ===== */
const getCurst = async (c, m, st) => {
  const j = await court('pgj15B/selectCurstExmndc.on', { dma_srchCurstExmn: { cortOfcCd: c.cd, csNo: c.cs, auctnInfOriginDvsCd: '2', ordTsCnt: '' } }, 'mf_wfm_mainFrame_sbm_selectCurstExmndc');
  const d = (j && j.data) || {}; const has = d.dma_curstExmnMngInf && Object.keys(d.dma_curstExmnMngInf).length;
  if (!has) { m.cu = [Date.now(), 0]; st.cu.none += 1; return; }
  const body = JSON.stringify(j);
  if (!(await put(`doc/${c.cd}/${c.cs}/curst.json`, body, 'application/json'))) throw new Error('저장 실패 curst');
  m.cu = [Date.now(), 1]; st.cu.got += 1; st.cu.bytes += Buffer.byteLength(body);
};

/* ===== 2. 문건송달내역 ===== */
const getMungun = async (c, m, st) => {
  const j = await court('pgj15A/selectDlvrOfdocDtsDtl.on', { dma_srchDlvrOfdocDts: { cortOfcCd: c.cd, csNo: c.cs, srchFlag: 'F' } }, 'mf_wfm_mainFrame_sbm_selectDlvrOfdocDtsDtl');
  const d = (j && j.data) || {}; const n = arr(d.dlt_dlvrDtsLst).length + arr(d.dlt_ofdocDtsLst).length;
  if (!n) { m.mu = [Date.now(), 0]; st.mu.none += 1; return; }
  const body = JSON.stringify(j);
  if (!(await put(`doc/${c.cd}/${c.cs}/mungun.json`, body, 'application/json'))) throw new Error('저장 실패 mungun');
  m.mu = [Date.now(), n]; st.mu.got += 1; st.mu.bytes += Buffer.byteLength(body);
};

/* ===== 2-2. 사건내역 · 부동산표시(2026-12-17 사용자 '매각물건 명세서, 부동산 표시, 사건 내역 다 법원에서 받을 수 있잖아 … 매일매일') — 경매사건검색(selectAuctnCsSrchRslt) 응답 하나에 둘 다 있다.
   사건내역 = dma_csBasInf(사건명 · 접수 · 개시결정 · 청구금액) · dlt_dstrtDemnLstprdDts(배당요구종기) · dlt_rletCsIntrpsLst(당사자) · dlt_rletReltCsLst(관련사건) · dlt_csApalRaplDts(항고) · dlt_dspslGdsDspslObjctLst(물건내역)
   부동산표시 = dlt_rletCsDspslObjctLst(목록내역 — 지번 · 건물명 · 목록 구분). JSON 그대로 doc/{cd}/{cs}/case.json. 받는 때는 문건송달과 같다. 표시 열쇠 cs = [받은 때, 목록 수].
   명세서 확인(specCheck)도 이 응답을 다시 쓴다(caseRaw) — 같은 사건에 두 번 묻지 않는다. 사건이 끝나면 c._case 를 비운다(메모리). ===== */
const caseRaw = async (c) => { if (!c._case) c._case = await court('pgj15A/selectAuctnCsSrchRslt.on', { dma_srchCsDtlInf: { cortOfcCd: c.cd, csNo: caseNoOf(c.cs) } }, 'mf_wfm_mainFrame_sbm_selectAuctnCsSrchRslt'); return c._case; };
const getCase = async (c, m, st) => {
  const j = await caseRaw(c); const d = (j && j.data) || {};
  if (!(d.dma_csBasInf && d.dma_csBasInf.csNo)) { m.cs = [Date.now(), 0]; st.cs.none += 1; return; }
  const body = JSON.stringify(j);
  if (!(await put(`doc/${c.cd}/${c.cs}/case.json`, body, 'application/json'))) throw new Error('저장 실패 case');
  m.cs = [Date.now(), arr(d.dlt_rletCsDspslObjctLst).length]; st.cs.got += 1; st.cs.bytes += Buffer.byteLength(body);
};

/* ===== 2-1. 사건 기일내역(2026-12-17 사용자 '사건 기일 내역도 서류 작업에 같이') — 법원 사건 상세 '기일내역' 탭(PGJ15AF02 · selectCsDtlDxdyDts) JSON 그대로 doc/{cd}/{cs}/dxdy.json.
   물건마다 회차별 매각기일 · 매각결정기일 · 결과 · 최저가 · 장소와 낙찰 뒤 기일까지. 받는 때는 문건송달과 같다.
   경매사건검색(selectAuctnCsSrchRslt)의 기일 목록은 물건마다 마지막 한 줄뿐이라 쓰지 않는다(12-17 확인). 표시 열쇠 dy(처음 dx 로 한 번 잘못 받은 표시는 버림). ===== */
const getDxdy = async (c, m, st) => {
  const j = await court('pgj15A/selectCsDtlDxdyDts.on', { dma_srchDxdyDtsLst: { cortOfcCd: c.cd, csNo: c.cs } }, 'mf_wfm_mainFrame_sbm_selectDxdyDtsLst');
  const d = (j && j.data) || {}; const n = arr(d.dlt_dxdyDtsLst).length;
  if (!n) { m.dy = [Date.now(), 0]; st.dx.none += 1; return; }
  const body = JSON.stringify(j);
  if (!(await put(`doc/${c.cd}/${c.cs}/dxdy.json`, body, 'application/json'))) throw new Error('저장 실패 dxdy');
  m.dy = [Date.now(), n]; st.dx.got += 1; st.dx.bytes += Buffer.byteLength(body);
};

/* ===== 3. 감정평가서 ===== */
const run = (cmd, args) => new Promise((ok, no) => execFile(cmd, args, { maxBuffer: 64 << 20 }, (e, so, se) => (e ? no(new Error(`${cmd} ${String(se || e.message).slice(0, 120)}`)) : ok(so))));
let sharp = null;
const getAee = async (c, m, st) => {
  const j = await court('pgj15B/selectAeeWevlInfo.on', { dma_srchAeeWevl: { cortOfcCd: c.cd, cortSptNm: '', csNo: c.cs, auctnInfOriginDvsCd: '4', dspslDxdyYmd: '', pgmId: 'PGJ15BP03', ordTsCnt: '' } }, 'mf_wfm_mainFrame_sbm_selectAeeWevlInfo');
  const inf = j && j.data && j.data.dma_ordTsIndvdAeeWevlInf;
  if (!inf || !inf.aeeWevlNo) { m.ae = [Date.now(), '', 0]; st.ae.none += 1; return; }
  const no = String(inf.aeeWevlNo);
  if (m.ae && m.ae[1] === no && m.ae[2] > 0) { m.ae = [Date.now(), no, m.ae[2]]; st.ae.same += 1; return; }   // 평가번호 그대로 — 다시 받지 않음
  /* 2026-12-17 18:50 느림 고침 — 감정원(다른 사이트) 내려받기 · 쪽 나누기 · 올리기를 법원 묻기와 겹쳐 돌린다(2개까지). 법원에 묻는 횟수 · 간격은 그대로 */
  while (AEEQ.size >= 2) await Promise.race(AEEQ);
  const t1 = Date.now();
  const job = aeeFetch(c, m, st, j, inf, no).then(() => tAdd(st, '감정평가서 받기', Date.now() - t1)).catch(async (e) => {
    if (e instanceof Block) { AEE_BLOCK = AEE_BLOCK || e; return; }
    if (e instanceof SiteDown) { if (!AEE_OFF) { AEE_OFF = e.message; AEE_OFF_AT = Date.now(); await log(`법원 서류 — ${e.message} · 감정평가서만 30분 쉬고 다시(우회 안 함)`); } return; }
    st.ae.err += 1; if (st.ae.err === 1) await log(`법원 서류 감정평가서 오류 ${c.k} — ${String(e && e.message || e).slice(0, 300)}`);
  }).finally(() => { AEEQ.delete(job); touch(c.k); });
  AEEQ.add(job);
};
/* 2026-12-18 08시 사용자 '감정평가에서 당분간 받지 마' — 07:55 감정원 엉뚱한 응답(HTML)으로 실행이 멈춘 뒤. 다시 받으라 할 때까지 false 로 두지 않는다 */
const AEE_PAUSE = true;
const AEEQ = new Set(); let AEE_BLOCK = null; let AEE_OFF = ''; let AEE_OFF_AT = 0;
const tAdd = (st, k, ms) => { const v = st.t[k] || (st.t[k] = [0, 0]); v[0] += ms; v[1] += 1; };
const aeeFetch = async (c, m, st, j, inf, no) => {
  await pace();
  const view = `https://ca.kapanet.or.kr/view/${c.cd.slice(1)}/${c.cs}/${inf.ordTsCnt}/${encodeURIComponent(no)}/${inf.wrtYmd}`;
  const kp = async (u, init) => { for (let t = 0; t < 2; t += 1) { try { return await fetch(u, init()); } catch (e) { if (t) throw new SiteDown(`감정원 접속 안 됨 — ${String(e && e.message || e)}${e && e.cause ? `(${e.cause.code || e.cause.message || ''})` : ''}`); await sleep(5000); } } return null; };
  const r = await kp(view, () => ({ headers: { Referer: 'https://www.courtauction.go.kr/' }, signal: AbortSignal.timeout(90000) }));
  if (r.status === 403 || r.status === 429) throw new Block(`감정원 응답 ${r.status}`);
  if (r.status !== 200) throw new Error(`감정원 응답 ${r.status || r.err}`);
  const html = await r.text();
  if (/id=["']captcha_section["']/.test(html) || /id=["']html_element["']/.test(html)) throw new Block('감정원 캡차 화면');
  const key = (html.match(/hiddenFileKey"\s+value="([^"]+)"/) || [])[1];
  if (!key) { if (/<html/i.test(html) && /pdfFrame/.test(html)) throw new Error('감정원 열쇠 없음'); throw new Block(`감정원 엉뚱한 응답 ${html.slice(0, 40).replace(/\s+/g, ' ')}`); }
  const ck = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(';')[0]).join('; ');
  await pace();
  const p = await kp(`https://ca.kapanet.or.kr/auction/display?key=${key}`, () => ({ headers: { Referer: view, ...(ck ? { Cookie: ck } : {}) }, signal: AbortSignal.timeout(300000) }));
  if (p.status === 403 || p.status === 429) throw new Block(`감정원 응답 ${p.status}`);
  if (p.status !== 200) throw new Error(`감정원 PDF ${p.status || p.err}`);
  const pdf = Buffer.from(await p.arrayBuffer());
  if (pdf.subarray(0, 4).toString() !== '%PDF') throw new Block(`감정원 PDF 아님 ${pdf.subarray(0, 30).toString().replace(/\s+/g, ' ')}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aee-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.pdf'), pdf);
    await run('pdftoppm', ['-r', '75', '-png', path.join(dir, 'a.pdf'), path.join(dir, 'p')]);   // 75dpi(12-16 결정)
    const pages = fs.readdirSync(dir).filter((f) => /^p-\d+\.png$/.test(f)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
    let bytes = 0; let k = 0;   // 쪽 올리기는 스토리지(우리 것)라 6개씩 한꺼번에
    const one = async () => { while (k < pages.length) { const i = k; k += 1;
      const w = await sharp(path.join(dir, pages[i])).webp({ quality: 60 }).toBuffer();
      if (!(await put(`doc/${c.cd}/${c.cs}/aee/${i + 1}.webp`, w, 'image/webp', 31536000))) throw new Error('저장 실패 aee');
      bytes += w.length; } };
    await Promise.all(Array.from({ length: Math.min(6, pages.length) }, one));
    const meta = { no, ordTs: inf.ordTsCnt, wrtYmd: inf.wrtYmd, exmnYmd: inf.exmnYmd, pages: pages.length, bytes, pdfBytes: pdf.length, at: Date.now(), ordList: arr(j.data.dlt_aeeWevlOrdTsLst).map((x) => x.ordTsCnt) };
    if (!(await put(`doc/${c.cd}/${c.cs}/aee.json`, JSON.stringify(meta), 'application/json'))) throw new Error('저장 실패 aee.json');
    m.ae = [Date.now(), no, pages.length]; st.ae.got += 1; st.ae.pages += pages.length; st.ae.bytes += bytes; st.ae.pdf += pdf.length;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

/* ===== 4. 매각물건명세서 — 사건 검색 JSON 으로 바뀐 물건만 고르고, 브라우저 '파일저장'으로 PDF 원본 ===== */
const COURT_URL = 'https://www.courtauction.go.kr/pgj/index.on?w2xPath=/pgj/ui/pgj100/PGJ159M00.xml';
let BR = null; const BLOCKED = { why: '' };
const LANES = Math.max(1, Number(process.env.LANES || 2));   /* 12-19 4줄(분당 약 90번)로 550~650사건마다 실행기 IP 가 막혀 25~70분씩 멈춤 → 2줄 */   // 12-17 19:15 사용자 '2개씩' → 23:50 '4줄로 받아'(하루 약 3,000건을 두 줄로는 16시간) — 줄마다 브라우저 창 묶음 따로
const newLane = (k) => ({ k, CTX: null, PG: null, uses: 0 });
const browserPage = async (L) => {   // 사건마다 검색 화면을 새로 연다(검색 뒤엔 결과 화면이라 검색 칸이 없다 — 12-17 시험에서 19건 실패)
  if (!BR) { const { chromium } = await import('playwright'); BR = await chromium.launch({ headless: true }); }
  if (!L.CTX) { const CTX = await BR.newContext({ acceptDownloads: true, locale: 'ko-KR', viewport: { width: 1400, height: 1100 } });
    CTX.on('response', (r) => { if (/courtauction\.go\.kr|scourt\.go\.kr/.test(r.url()) && (r.status() === 403 || r.status() === 429)) BLOCKED.why = `법원 응답 ${r.status()}(브라우저)`; }); L.CTX = CTX; }
  if (!L.PG || L.uses >= 25) { if (L.PG) await L.PG.close().catch(() => {}); L.PG = await L.CTX.newPage(); L.uses = 0; const PG = L.PG;
    await PG.route('**/*', (rt) => (['image', 'font', 'media'].includes(rt.request().resourceType()) ? rt.abort() : rt.continue()));   // 12-17 19:00 시험에서 화면 열기 14.6초 — 검색 화면엔 그림이 필요 없다(보기 창은 그대로)
  }
  L.uses += 1; const PG = L.PG;
  await PG.goto(COURT_URL, { waitUntil: 'domcontentloaded', timeout: 60000 }); await PG.waitForSelector('#mf_wfm_mainFrame_sbx_auctnCsSrchCortOfc', { timeout: 30000 }); await PG.waitForTimeout(500);
  await PG.evaluate(() => document.querySelectorAll('.w2popup_window, .w2modal').forEach((e) => e.remove())).catch(() => {});
  return PG;
};
/* 법원 화면이 명세서 단추를 켜는 조건 그대로(PGJ15AF01 — 기일입찰은 매각기일 7일 전부터, 기간입찰은 입찰 시작 7일 전부터, 명세서 문서 번호가 있을 때).
   단추가 꺼진 물건(공개 전 · 매각 뒤)은 열지 않는다 — 법원이 공개한 것만 받는다 */
const ymdAdd = (ymd, d) => { const t = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)) + d * DAY); return t.toISOString().slice(0, 10).replace(/-/g, ''); };
const specOpen = (x) => { const today = kstToday().replace(/-/g, ''); const dx = String(x.dspslDxdyYmd || ''); const bb = String(x.bidBgngYmd || ''); const be = String(x.bidEndYmd || '');
  if (!x.dspslGdsSpcfcEcdocId) return false;
  if (String(x.bidDvsCd) === '000331') return !!dx && today >= ymdAdd(dx, -7);
  if (String(x.bidDvsCd) === '000332') return (!!bb && today >= ymdAdd(bb, -7)) || (!!bb && !!be && today >= bb && today <= be);
  return false; };
const specCheck = async (c) => {   // { seq: { id: 문서번호 | '', on: 단추 켜짐 } , _order: 켜진 물건 순서 }
  const j = await caseRaw(c);   // 사건내역과 같은 응답(2026-12-17)
  const out = {}; const order = [];
  for (const x of arr(j && j.data && j.data.dlt_dspslGdsDspslObjctLst)) { const s = Number(x.dspslGdsSeq) || 1; if (s in out) continue; out[s] = { id: String(x.dspslGdsSpcfcEcdocId || ''), on: specOpen(x) }; order.push(s); }
  return { out, order };
};
const getSpec = async (c, m, st, L) => {
  const { out: ids, order } = await specCheck(c); m.spAt = Date.now(); m.sp = m.sp || {};
  const want = [];
  for (const s of c.seqs) { const x = ids[s] || { id: '', on: false };
    if (!x.id || !x.on) { if (!(m.sp[s] && m.sp[s][1])) m.sp[s] = [Date.now(), '']; st.sp.none += 1; continue; }   // 공개 전 · 매각 뒤 · 명세서 없음 — 받은 것은 그대로 둔다
    if (m.sp[s] && m.sp[s][1] === x.id) { st.sp.same += 1; continue; }
    want.push(s); }
  if (!want.length) { m.spIn = c.next; return; }
  const onOrder = order.filter((s) => ids[s] && ids[s].on);
  await pace();
  let tq = Date.now(); const lap = (k) => { tAdd(st, k, Date.now() - tq); tq = Date.now(); };   // 명세서 안쪽 단계별 시간(12-17 18:58 사용자 '받는 거 금방인데 왜') — 어디서 기다리는지 숫자로
  const pg = await browserPage(L); const CTX = L.CTX; lap('명세서①화면');
  let got = null;
  const onresp = async (r) => { if (/selectAuctnCsSrchRslt\.on/.test(r.url()) && r.request().method() === 'POST') { try { got = { s: r.status(), j: await r.json() }; } catch { got = { s: r.status(), j: null }; } } };
  pg.on('response', onresp);
  try {
    try { await pg.selectOption('#mf_wfm_mainFrame_sbx_auctnCsSrchCortOfc', { label: c.court }); } catch { st.sp.err += 1; return; }
    await pg.selectOption('#mf_wfm_mainFrame_sbx_auctnCsSrchCsYear', c.cs.slice(0, 4));
    await pg.fill('#mf_wfm_mainFrame_ibx_auctnCsSrchCsNo', String(Number(c.cs.slice(8))));
    await pg.locator('#mf_wfm_mainFrame_btn_auctnCsSrchBtn').click({ timeout: 10000 });
    for (let i = 0; i < 40 && !got && !BLOCKED.why; i += 1) await pg.waitForTimeout(500);
    if (BLOCKED.why) throw new Block(BLOCKED.why);
    if (!got) { st.sp.err += 1; return; }
    if (got.s !== 200 || !got.j || typeof got.j !== 'object') throw new Block(`법원 검색 응답 ${got.s}(브라우저)`);
    if (got.j.data && got.j.data.ipcheck === false) throw new Block('법원 ipcheck false(브라우저)');
    await pg.waitForSelector('[id^=mf_wfm_mainFrame_gen_gdsDts_][id$=_btn_gdsSpcfc]', { state: 'attached', timeout: 10000 }).catch(() => {}); await pg.waitForTimeout(300); lap('명세서②검색');
    for (const seq of want) { tq = Date.now();
      const bid = await pg.evaluate(([w, pos, nOn]) => { const bs = [...document.querySelectorAll('[id^=mf_wfm_mainFrame_gen_gdsDts_][id$=_btn_gdsSpcfc]')];
        const on0 = bs.filter((b) => b.offsetParent && !b.disabled); if (on0.length === nOn && pos >= 0) return on0[pos].id;   // 켜진 단추 수가 법원 목록과 같으면 순서로
        for (const b of bs) { let r = b; for (let i = 0; i < 6 && r && !/gdsDts_\d+$/.test(r.id); i += 1) r = r.parentElement;
          const t = (r ? r.innerText : '').replace(/\s+/g, ' '); const mm = t.match(/물건번호\s*(\d+)/); if (mm && Number(mm[1]) === w) return (b.offsetParent && !b.disabled) ? b.id : 'off'; }
        return (w === 1 && on0.length === 1) ? on0[0].id : ''; }, [seq, onOrder.indexOf(seq), onOrder.length]);
      if (!bid || bid === 'off') { m.sp[seq] = [Date.now(), '']; st.sp.none += 1; continue; }
      let sent = null; const onreq = (q) => { if (/insertDspslGdsSpecArtcWdrwInf/.test(q.url())) { try { sent = JSON.parse(q.postData() || '{}').dma_dspslGdsSpecLog || null; } catch { sent = null; } } };
      CTX.on('request', onreq);
      let pp = null;
      try {
        [pp] = await Promise.all([CTX.waitForEvent('page', { timeout: 20000 }), pg.locator(`#${bid}`).click({ timeout: 10000 })]);
        const ready = CTX.waitForEvent('response', { predicate: (r) => /streamdocs\/v4\/documents\/[^/?]+\/(renderings|texts)\//.test(r.url()), timeout: 90000 }).catch(() => null);   // 보기 화면이 문서를 다 읽은 뒤에 '파일저장'(GitHub 에선 늦게 뜬다 — 12-17 시험)
        const save = pp.locator('text=파일저장').first();
        await save.waitFor({ timeout: 40000 }).catch(async () => { const t = await pp.content().catch(() => ''); if (/captcha|recaptcha|자동입력/i.test(t)) throw new Block('명세서 보기 캡차'); throw new Error('명세서 파일저장 단추 안 뜸'); });
        lap('명세서③단추');
        if (!(await ready)) throw new Error('명세서 보기 화면이 문서를 못 읽음(90초)');
        lap('명세서④문서'); await pp.waitForTimeout(1500);
        /* '파일저장'은 PDF 주소로 넘어간다 — 크롬은 내려받기, 헤드리스 크로미움은 내려받기 대신 응답으로 받는다(12-17 시험: download 60초 안 옴) → 둘 중 먼저 오는 것 */
        const isPdf = (r) => /streamdocs\/v4\/documents\/[^/?]+\?/.test(r.url()) && r.request().method() === 'GET';
        const viaDl = pp.waitForEvent('download', { timeout: 90000 }).then(async (d) => ({ data: fs.readFileSync(await d.path()), name: d.suggestedFilename() }));
        const viaRes = CTX.waitForEvent('response', { predicate: isPdf, timeout: 90000 }).then(async (r) => ({ data: await r.body(), name: decodeURIComponent((String(r.headers()['content-disposition'] || '').match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i) || [])[1] || '') }));
        const viaPop = CTX.waitForEvent('page', { timeout: 90000 }).then((np) => np.waitForEvent('download', { timeout: 90000 })).then(async (d) => ({ data: fs.readFileSync(await d.path()), name: d.suggestedFilename() }));   // 새 창에서 내려받는 경우
        viaDl.catch(() => {}); viaRes.catch(() => {}); viaPop.catch(() => {});
        const seen = []; const peek = (r) => { if (/scourt\.go\.kr/.test(r.url()) && seen.length < 12) seen.push(`${r.status()} ${r.url().replace(/\?.*/, '').slice(-60)}`); }; CTX.on('response', peek);
        await save.click();
        const dl = await Promise.any([viaDl, viaRes, viaPop]).catch(() => { throw new Error(`명세서 PDF 안 옴 — 뒤 응답 ${seen.slice(-6).join(' | ')}`); }).finally(() => CTX.off('response', peek));
        lap('명세서⑤받기'); const data = Buffer.from(dl.data);
        if (data.subarray(0, 4).toString() !== '%PDF') { st.sp.err += 1; continue; }
        const id = (sent && sent.dspslGdsSpcfcEcdocId) || ids[seq].id;
        if (sent && Number(sent.dspslGdsSeq) && Number(sent.dspslGdsSeq) !== seq) { st.sp.err += 1; continue; }   // 다른 물건 단추였다 — 저장 안 함
        const base = `doc/${c.cd}/${c.cs}/${seq}`;
        if (!(await put(`${base}/spec-${id}.pdf`, data, 'application/pdf', 31536000))) throw new Error('저장 실패 spec');
        await put(`${base}/spec.json`, JSON.stringify({ ecdoc: id, file: `spec-${id}.pdf`, name: String(dl.name || '').slice(0, 120), bytes: data.length, at: Date.now() }), 'application/json');
        m.sp[seq] = [Date.now(), id]; st.sp.got += 1; st.sp.bytes += data.length;
      } finally { CTX.off('request', onreq); if (pp) await pp.close().catch(() => {}); }
      if (BLOCKED.why) throw new Block(BLOCKED.why);
      await pace();
    }
    if (want.every((q) => m.sp[q] && m.sp[q][1] === ids[q].id)) m.spIn = c.next;   // 다 받았을 때만 '이 기일 확인함' — 실패한 물건은 다음 실행이 다시
  } finally { pg.off('response', onresp); }
};

/* ===== 끝난 사건 서류 지우기 — 사진과 같은 규칙 ===== */
const sweep = async (keepCases) => {
  if (keepCases.size < 10000) return `지우기 안 함(사건 ${keepCases.size}건 — 읽기 덜 됨)`;
  const ls = async (prefix) => { const out = []; for (let off = 0; ; off += 1000) { const r = await sbStore('list/court-thumb', { method: 'POST', body: JSON.stringify({ prefix, limit: 1000, offset: off }) }); const a = r.ok ? await r.json() : []; out.push(...a); if (a.length < 1000) break; } return out; };
  const fresh14 = (f) => f.id && Date.now() - Date.parse(f.updated_at || f.created_at || '') < 14 * DAY;
  let gone = 0;
  for (const cdf of await ls('doc/')) { if (!/^B\d{6}$/.test(cdf.name)) continue;
    for (const csf of await ls(`doc/${cdf.name}/`)) { const ck = `${cdf.name}/${csf.name}`; if (keepCases.has(ck)) continue;
      const files = []; let young = false;
      for (const f of await ls(`doc/${ck}/`)) { if (f.id) { files.push(`doc/${ck}/${f.name}`); if (fresh14(f)) young = true; } else for (const g of await ls(`doc/${ck}/${f.name}/`)) if (g.id) { files.push(`doc/${ck}/${f.name}/${g.name}`); if (fresh14(g)) young = true; } }
      if (young || !files.length) continue;
      for (let i = 0; i < files.length; i += 500) await sbStore('court-thumb', { method: 'DELETE', body: JSON.stringify({ prefixes: files.slice(i, i + 500) }) });
      gone += 1; } }
  return `끝난 사건 서류 지움 ${gone}건`;
};

/* 법원 물건 받기(court-items)가 도는 동안은 쉰다 — 사진 받기와 같은 규칙 */
const courtRuns = async () => { try { const r = await fetch(`${PROXY}/api-gh-runs?wf=court-items.yml&n=5`, { signal: AbortSignal.timeout(20000) }); return ((await r.json()).workflow_runs || []).some((x) => x.status !== 'completed' && !/\[다음기일만\]/.test(String((x.head_commit || {}).message || ''))); } catch { return false; } };   // 유찰→예정만 도는 실행은 비키지 않는다(12-19 — 그것 때문에 서류가 통째로 쉼)

const main = async () => {
  const t0 = Date.now();
  /* 12-18 14:55 사용자 '지금 받지 말고 30분 있다 받아' — 15:25(KST)까지 대법원에 묻지 않고 기다린다(기다린 시간도 한 번 실행 한도 안) */
  { const HOLD = Date.parse('2026-12-18T15:25:00+09:00'); if (Date.now() < HOLD) { await log(`법원 서류 — 15:25까지 쉼(사용자 '30분 있다 받아') · 그 뒤 이어서`); await new Promise((r) => setTimeout(r, HOLD - Date.now())); } }
  try { sharp = (await import('sharp')).default; } catch { sharp = null; }
  if (await courtRuns()) { await log('법원 서류 — 법원 물건 받기가 도는 중이라 이번엔 쉼(다음 실행)'); return; }
  /* 대상 고르기 — 사건 단위 */
  const ids = ((await (await sb('cache_docs?select=id&collection=eq.courtItems')).json()) || []).map((d) => d.id).filter((id) => id !== '_state' && (!COURTS.length || COURTS.includes(id)));
  const cases = new Map(); const keepCases = new Set();
  const add = (x, cid, sold) => {
    const id = String(x.id || ''); if (!/^B\d{6}\d{14}/.test(id)) return; const cd = id.slice(0, 7); const cs = id.slice(7, 21); const k = `${cd}/${cs}`; const seq = Math.max(1, Number(x.pn) || 1);
    if (!cases.has(k)) cases.set(k, { k, cd, cs, court: String(x.court || cid), cid, seqs: [], next: '', sold: '', live: false });
    const c = cases.get(k); if (!c.seqs.includes(seq)) c.seqs.push(seq); if (x.nx) c.nx = true;
    if (sold) { if (!c.sold || String(x.date) > c.sold) c.sold = String(x.date || ''); } else { if (!x.sched) c.live = true; if (x.date && (!c.next || String(x.date) < c.next)) c.next = String(x.date); }
    COURT_OF.set(k, cid);
  };
  for (const id of ids) { const d = ((await (await sb(`cache_docs?select=payload&collection=eq.courtItems&id=eq.${encodeURIComponent(id)}`)).json()) || [])[0];
    for (const x of (d && d.payload && d.payload.rows) || []) { if (!DONG || String(x.dong || '').includes(DONG)) add(x, id, false); keepCases.add(`${String(x.id).slice(0, 7)}/${String(x.id).slice(7, 21)}`); } }
  /* 매각 결과 물건은 열지 않는다(2026-12-19 사용자 '매각 물건 왜 자꾸 여는 거야, 그건 딴 데서 봤잖아') — 예전엔 최근 7일 매각 물건 문건송달. keepCases(지우기 막기)만 남김 */
  const cut7 = new Date(Date.now() + 9 * 3600e3 - 7 * DAY).toISOString().slice(0, 10); const cut2y = new Date(Date.now() - 730 * DAY).toISOString().slice(0, 10);
  const rids = ((await (await sb('cache_docs?select=id&collection=eq.courtResults')).json()) || []).map((d) => d.id).filter((id) => String(id).slice(-7) >= cut2y.slice(0, 7));
  for (const id of rids) { const d = ((await (await sb(`cache_docs?select=payload&collection=eq.courtResults&id=eq.${encodeURIComponent(id)}`)).json()) || [])[0];
    for (const x of (d && d.payload && d.payload.rows) || []) { if (!/^B\d{6}\d{14}/.test(String(x.id || ''))) continue; const date = String(x.date || '');
      if (date >= cut2y) keepCases.add(`${String(x.id).slice(0, 7)}/${String(x.id).slice(7, 21)}`);
      if (false && x.result === '매각' && date >= cut7 && (!COURTS.length || COURTS.includes(String(x.court || '')))) add(x, String(x.court || id.split('_')[0]), true); } }
  const byCourt = new Map(); for (const [k, c] of cases) { if (!byCourt.has(c.cid)) byCourt.set(c.cid, []); byCourt.get(c.cid).push(k); }
  await memoLoad();
  /* 오늘 할 일 — 서류마다 따로 */
  const now = Date.now(); const age = (v) => (v ? now - (Number(v[0]) || 0) : Infinity);
  /* 유찰 → 예정이 된 물건인데 기일내역이 없거나 12-19 밤보다 옛것 — 이 사건들 먼저(2026-12-20 사용자 '유찰 진행 내용이 없어'). 그 뒤로는 유찰→예정 단계(run.mjs)가 묻는 김에 저장한다 */
  const dxFirst = (c) => { const m = MEMO.get(c.k) || {}; return !!c.nx && (!m.dy || Number(m.dy[0]) < Date.parse('2026-12-19T21:00:00+09:00')); };
  const needs = (c) => { const m = MEMO.get(c.k) || {}; const dn = daysTo(c.next); const near = dn <= 14; const soldOnly = !!c.sold && !c.next; const soldAge = c.sold ? -daysTo(c.sold) : null; const n = {};
    /* 매각 뒤엔 법원이 명세서 · 현황조사서 · 감정평가서를 닫는다(12-17 시험 — 단추 꺼짐 · 빈 응답) — 매각 물건은 문건송달만, 앞서 받은 서류는 그대로 */
    if (!soldOnly && (!m.cu || (m.cu[1] === 0 && age(m.cu) > 3 * DAY))) n.cu = 1;
    const muEvery = soldOnly ? (soldAge <= 30 ? 7 * DAY : Infinity) : near ? 44 * 3600e3 : 7 * DAY;   // 12-19 사용자 '하루에 한 번 심하고 2, 3일에 한 번만' — 기일 14일 안도 이틀에 한 번(매일 새벽 실행 기준, 44시간)
    if (!m.mu || age(m.mu) >= muEvery) n.mu = 1;
    if (!m.dy || age(m.dy) >= muEvery || (m.dy[1] === 0 && age(m.dy) > 3 * DAY)) n.dx = 1;   // 사건 기일내역 — 문건송달과 같은 때(없음이면 3일 뒤 다시)
    if (dxFirst(c)) n.dx = 1;
    if (!m.cs || age(m.cs) >= muEvery || (m.cs[1] === 0 && age(m.cs) > 3 * DAY)) n.cs = 1;   // 사건내역 · 부동산표시 — 문건송달과 같은 때(12-17)
    if (!AEE_PAUSE && !soldOnly && (!m.ae || (m.ae[1] === '' && age(m.ae) > 3 * DAY) || age(m.ae) > 30 * DAY)) n.ae = 1;
    /* 명세서 — 법원 공개는 매각기일 7일 전부터(기간입찰은 입찰 시작 7일 전) · 그 안에선 매일 바뀜 확인(정정) */
    /* 법원 명세서 단계 — 늘 켬(12-23 사용자 '이제부터 법원에서 받아. 느려도'). 예전 마이옥션본(-myturn.pdf)이 있어도 법원본을 받는다(법원본 우선). 12-17 기록 건당 약 39초 · 2줄 */
    if (!soldOnly && dn <= 7 && dn >= 1 && (m.spIn !== c.next || (dn === 1 && age([m.spAt]) > 20 * 3600e3))) n.sp = 1;   // 창에 들어오면 한 번 + 기일 전날 한 번(정정 확인) — 12-24 사용자 '기일 전날 한 번으로'(예전 2일 전부터 매일: 이미 받은 것을 또 받아 명세서 단계가 길어짐)
    return n; };
  const rank = (c) => (c.next ? (c.live ? 0 : 1) : 2);   // 0 진행 · 1 예정 · 2 매각 결과
  const all = [...cases.values()].map((c) => ({ c, n: needs(c) })).filter((x) => Object.keys(x.n).length)
    .sort((a, b) => (rank(a.c) - rank(b.c)) || (daysTo(a.c.next || a.c.sold) - daysTo(b.c.next || b.c.sold)) || a.c.k.localeCompare(b.c.k));   // 전국 · 진행 → 예정 → 매각(12-17 사용자), 같은 묶음은 가까운 기일부터
  /* 2026-12-18 사용자 '명세서 따로 받고 나머지 서류 먼저' — 명세서가 한 사건 49초 중 37초. 앞 단계는 명세서 뺀 서류 전부, 뒤 단계는 명세서만(같은 순서) */
  const restOf = (n) => { const r = { ...n }; delete r.sp; return r; };
  /* 유찰 → 예정 물건의 기일내역만 맨 앞에(한 사건 요청 한 번) — 나머지 서류는 원래 순서대로 뒤에서 */
  const dxOnly = all.filter((x) => dxFirst(x.c)).map((x) => ({ c: x.c, n: { dx: 1 } })); all.forEach((x) => { if (dxFirst(x.c)) delete x.n.dx; });
  if (dxOnly.length) await log(`법원 서류 — 유찰 뒤 예정 물건 기일내역 먼저 ${dxOnly.length.toLocaleString('ko-KR')}사건`);
  /* 2026-12-24 사용자 '그래 바꿔봐' — 명세서를 맨 앞으로. 명세서는 기일 7일 전부터만 열려 놓치면 다시 못 받고, 12-23 은 앞 단계가 30%에서 끊겨 명세서 차례가 오지 않았다. 나머지 서류는 밀려도 다음 날 받는다 */
  let list = [...all.filter((x) => x.n.sp).map((x) => ({ c: x.c, n: { sp: 1 } })), ...dxOnly, ...all.map((x) => ({ c: x.c, n: restOf(x.n) })).filter((x) => Object.keys(x.n).length)];
  const spTodo = all.filter((x) => x.n.sp).length;
  const restN = list.length - spTodo;   // 뒤 단계(명세서 뺀 서류) 일 수 — 12-24부터 명세서가 앞
  const allTodo = list.length; if (LIMIT) list = list.slice(0, LIMIT);
  RUN.todo = list.length;
  const st = { cases: 0, cs: { got: 0, none: 0, bytes: 0 }, cu: { got: 0, none: 0, bytes: 0 }, mu: { got: 0, none: 0, bytes: 0 }, dx: { got: 0, none: 0, bytes: 0 }, ae: { got: 0, none: 0, same: 0, pages: 0, bytes: 0, pdf: 0, err: 0 }, sp: { got: 0, none: 0, same: 0, err: 0, bytes: 0 }, err: 0, blocked: '', ms: [], t: {} };
  await log(`법원 서류 시작 — 대상 사건 ${cases.size.toLocaleString('ko-KR')}(매각 결과 ${[...cases.values()].filter((c) => c.sold).length}) · 오늘 할 사건 ${all.length.toLocaleString('ko-KR')}${LIMIT ? ` · 시험 ${list.length}건만` : ''}${COURTS.length ? ` · ${COURTS.join(' · ')}` : ''}`);
  let i = 0; let errRun = 0;
  const NM = new Map([[getCase, '사건'], [getCurst, '현황'], [getMungun, '문건'], [getDxdy, '기일'], [getAee, '감정 묻기'], [getSpec, '명세서']]);
  const tLine = () => Object.entries(st.t).map(([k, [a, n]]) => `${k} ${(a / n / 1000).toFixed(1)}`).join(' · ');
  let nx = 0; let stop = false;
  /* 막힘 · 오류 이어짐 — 모든 줄이 5분 쉬고 새 접속으로 그 사건부터 다시(사용자 규칙 12-18 '끊기면 5분 후 다시, 묻지도 멈추지도 마'). 한 번 실행 한도(RUN_MIN)는 그대로 */
  const RETRY = []; let blockUntil = 0;
  /* 300건 묶음(2026-12-23 사용자 '한꺼번에 너무 많이 보내면 막히니 300건씩') — 두 줄 합쳐 처리 300건마다 모든 줄이 2~3분 쉰다(21:45 '쉬는 시간은 5분 아니라 2, 3분', 법원에 묻지 않음). 막힘 5분 쉼은 따로 그대로 */
  const BATCH = 300; const BATCH_REST = () => (120 + Math.random() * 60) * 1000; let restUntil = 0; let restAt = 0;
  /* 2026-12-24 사용자 '그래 바꿔봐' — 막힘이 이어지면 쉬는 시간을 5 → 10 → 20 → 30분으로 늘린다(12-24 10:41부터 5분마다 9번 다시 물어도 그대로 막힘). 한 건이라도 받으면 다시 5분부터 */
  const BLOCK_MIN = [5, 10, 20, 30]; let blockRun = 0;
  const blockRest = async (why) => { if (Date.now() >= blockUntil) { const bm = BLOCK_MIN[Math.min(blockRun, BLOCK_MIN.length - 1)]; blockRun += 1; blockUntil = Date.now() + bm * 60e3; st.blockN = (st.blockN || 0) + 1; st.blockLast = why; await log(`법원 막힘(${String(why).slice(0, 120)}) — ${bm}분 쉬고 다시 · ${st.blockN}번째(이어서 ${blockRun}번) · 처리 ${i.toLocaleString('ko-KR')}/${list.length.toLocaleString('ko-KR')}`); }
    while (!stop && Date.now() < blockUntil && Date.now() - t0 < RUN_MIN * 60e3) await sleep(5000); SESS = { c: '', at: 0 }; };
  const lane = async (L) => { while (!stop && (nx < list.length || RETRY.length)) {
    if (Date.now() - t0 > RUN_MIN * 60e3) { stop = true; break; }
    if (Date.now() < restUntil) { while (!stop && Date.now() < restUntil && Date.now() - t0 < RUN_MIN * 60e3) await sleep(5000); SESS = { c: '', at: 0 }; continue; }   // 300건 쉼 — 한 번 실행 한도(RUN_MIN)는 쉬는 동안에도 지킴
    if (AEE_BLOCK) { const w = AEE_BLOCK.message; AEE_BLOCK = null; await blockRest(w); continue; }
    if (Date.now() < blockUntil) { await blockRest('쉬는 중'); continue; }
    const { c, n } = RETRY.length ? RETRY.shift() : list[nx++]; const m = memoGet(c.k); const t1 = Date.now();
    try {
      let bad = null;   // 서류 하나가 안 돼도 나머지 서류는 받는다(막힘은 바로 멈춤)
      const step = async (fn) => { const ts = Date.now(); try { await fn(c, m, st, L); tAdd(st, NM.get(fn), Date.now() - ts); } catch (e) { if (e instanceof Block) throw e; if (e instanceof SiteDown) { AEE_OFF = e.message; AEE_OFF_AT = Date.now(); await log(`법원 서류 — ${e.message} · 감정평가서만 30분 쉬고 다시(우회 안 함)`); return; } bad = e; } await pace(); };
      if (n.cs) await step(getCase);
      if (n.cu) await step(getCurst);
      if (n.mu) await step(getMungun);
      if (n.dx) await step(getDxdy);
      if (AEE_OFF && Date.now() - AEE_OFF_AT > 30 * 60e3) { AEE_OFF = ''; st.aeRetry = (st.aeRetry || 0) + 1; }   // 30분 지나면 감정원 다시 한 번
      if (n.ae && sharp && !AEE_OFF) await step(getAee);
      if (n.sp) await step(getSpec);
      delete c._case;
      if (bad) throw bad;
      errRun = 0; blockRun = 0; st.cases += 1; st.ms.push(Date.now() - t1);
    } catch (e) {
      if (e instanceof Block) { RETRY.push({ c, n }); await blockRest(e.message); continue; }   // 막힘 — 쉬고(5 → 10 → 20 → 30분) 그 사건부터 다시(우회 안 함)
      st.err += 1; errRun += 1; const why = `${String(e && e.message || e)}${e && e.cause ? `(${e.cause.code || e.cause.message || ''})` : ''}`; e.why = why; console.log('오류', c.k, why.slice(0, 200)); if (errRun === 1) await log(`법원 서류 오류 ${c.k} — ${why.slice(0, 400)}`);
      if (errRun >= 5) { const w = `오류 ${errRun}번 이어짐(${e.why.slice(0, 100)})`; errRun = 0; touch(c.k); i += 1; await blockRest(w); continue; }
    }
    touch(c.k); i += 1;
    RUN.done = i;
    if (i - restAt >= BATCH && i < list.length) { restAt = i; const w = BATCH_REST(); restUntil = Date.now() + w; st.restN = (st.restN || 0) + 1; await log(`법원 서류 300건 받음 — ${Math.round(w / 1000)}초 쉼 · 처리 ${i.toLocaleString('ko-KR')}/${list.length.toLocaleString('ko-KR')}`); }
    if (i % 20 === 0) { await memoSave(byCourt); await log(`법원 서류 진행 중 — ${i}/${list.length} · ${LANES}줄 · 사건 ${st.cs.got} · 현황 ${st.cu.got} · 문건 ${st.mu.got} · 기일 ${st.dx.got} · 감정 ${st.ae.got} · ${Math.round((Date.now() - t0) / 60000)}분 · 건당 ${Math.round((Date.now() - t0) / i / 1000)}초(단계 평균 초 ${tLine()})`); }
  }
  };
  await Promise.all(Array.from({ length: LANES }, (_, k) => lane(newLane(k))));
  await Promise.allSettled([...AEEQ]);   // 뒤에서 받던 감정평가서 마저
  if (AEE_BLOCK) { st.blockN = (st.blockN || 0) + 1; st.blockLast = AEE_BLOCK.message; }   // 끝난 뒤 막힘 — 다음 실행이 잇는다(멈춤 표시 안 함)
  await memoSave(byCourt);
  if (BR) await BR.close().catch(() => {});
  const swept = (process.env.SWEEP || (new Date(Date.now() + 9 * 3600e3).getUTCDay() === 0 && !LIMIT && !COURTS.length)) ? await sweep(keepCases) : '';
  const left = Math.max(0, list.length - i) + (allTodo - list.length > 0 && !LIMIT ? allTodo - list.length : 0);
  const avg = st.ms.length ? Math.round(st.ms.reduce((a, b) => a + b, 0) / st.ms.length / 1000) : 0;
  const kb = (b, nn) => (nn ? Math.round(b / nn / 1024) : 0);
  RUN.done = i;
  const text = `법원 서류 — 사건 ${st.cases}건(건당 ${avg}초) · 사건내역 · 부동산표시 ${st.cs.got}(${kb(st.cs.bytes, st.cs.got)}KB · 없음 ${st.cs.none}) · 현황조사서 ${st.cu.got}(${kb(st.cu.bytes, st.cu.got)}KB · 없음 ${st.cu.none}) · 문건송달 ${st.mu.got}(${kb(st.mu.bytes, st.mu.got)}KB · 없음 ${st.mu.none}) · 기일내역 ${st.dx.got}(${kb(st.dx.bytes, st.dx.got)}KB · 없음 ${st.dx.none}) · 감정평가서 ${st.ae.got}(${st.ae.pages}쪽 · 평균 ${kb(st.ae.bytes, st.ae.got)}KB · 원본 ${kb(st.ae.pdf, st.ae.got)}KB · 같음 ${st.ae.same} · 없음 ${st.ae.none} · 실패 ${st.ae.err}) · 오류 ${st.err}${AEE_PAUSE ? ' · 감정평가서 쉼(사용자 12-18)' : ''}${AEE_OFF ? ` · 감정평가서 멈춤(${AEE_OFF.slice(0, 60)})` : ''}${left ? ` · 남음 ${left.toLocaleString('ko-KR')}` : ''}${st.blocked ? ` · 멈춤(${st.blocked})` : ''}${swept ? ` · ${swept}` : ''} · ${Math.round((Date.now() - t0) / 60000)}분 · 단계 평균 초 ${tLine()}`;
  await log(text + ` · 300건 쉼 ${st.restN || 0}번` + (st.blockN ? ` · 막혀 쉬고 다시 ${st.blockN}번(마지막 ${String(st.blockLast).slice(0, 60)})` : ''), { ok: !st.blocked, stat: { ...st, ms: undefined, avgSec: avg, left } });
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `left=${LIMIT ? 0 : left}\nblocked=${st.blocked ? 1 : 0}\n`);
};
main().catch(async (e) => { await log(`법원 서류 — 실패 ${String(e && e.message || e).slice(0, 160)}`, { ok: false }); if (BR) await BR.close().catch(() => {}); process.exit(1); });
