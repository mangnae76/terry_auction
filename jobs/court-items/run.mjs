// 법원경매정보 진행 물건 — 수도권 법원 매일 받기(2026-12-14 사용자 '공공데이터와 똑같이 자동화').
// 고객이 우리 화면에서 검색해 관심목록에 넣을 물건(법원 공식 공개 자료). 탱크 자료(운영자 전용)와는 따로.
//  · 물건상세검색에서 법원마다 검색 → 한 쪽 40건씩 쪽 번호를 눌러 넘기며 화면이 받는 목록(JSON)을 모은다. 쪽 사이 4초 · 법원 사이 8초
//  · 응답이 이상하면(상태 200 아님 · ipcheck false · 쪽 어긋남 · 응답 없음) 그 자리에서 멈춘다 — 우회하지 않는다(사이트 막힘은 바로 알리기 규칙)
//  · 받는 화면: 물건상세검색(진행, 기일 2주 안쪽) · 매각예정물건(그 뒤 약 2달) · 매각결과검색(최근 기일 결과 — 낙찰가 · 매각/유찰, 응찰자 수는 법원에 없음)
//  · 저장: Supabase cache_docs 'courtItems' — 법원 하나가 문서 하나(id = 법원 이름, 진행 + 예정), 다 받은 법원만 갈아 끼운다(끝난 물건은 빠진다)
//          cache_docs 'courtResults' — 법원 · 매각기일 달마다 한 문서(id = 법원_YYYY-MM)에 결과를 쌓는다. 그날 기준 2년치만 남긴다
//  · 실행 기록: cache_docs 'jobLog' id 'courtItems-…' — 운영 › 공공데이터 화면이 읽는다
import { chromium } from 'playwright';
import proj4 from 'proj4';
import zlib from 'node:zlib';
// 법원 좌표(xCordi · yCordi)는 카텍(KATEC, 베셀 TM) — 위경도로 바꿔 둔다(검색 탭 '역 · 학교 근처', 2026-12-14). 인천 505888 → 37.5640, 126.6787 로 확인
const KATEC = '+proj=tmerc +lat_0=38 +lon_0=128 +k=0.9999 +x_0=400000 +y_0=600000 +ellps=bessel +units=m +towgs84=-115.80,474.99,674.11,1.16,-2.31,-1.63,6.43 +no_defs';
const latLng = (x, y) => { const X = Number(x); const Y = Number(y); if (!(X > 100000 && Y > 100000)) return {}; try { const [lng, lat] = proj4(KATEC, 'WGS84', [X, Y]); return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 }; } catch { return {}; } };

const CAPITAL = ['서울중앙지방법원', '서울동부지방법원', '서울서부지방법원', '서울남부지방법원', '서울북부지방법원', '의정부지방법원', '고양지원', '남양주지원',
  '인천지방법원', '부천지원', '수원지방법원', '성남지원', '여주지원', '평택지원', '안산지원', '안양지원'];
const URL = 'https://www.courtauction.go.kr/pgj/index.on?w2xPath=/pgj/ui/pgj100/PGJ151F00.xml';
const PG = 'mf_wfm_mainFrame_pgl_gdsDtlSrchPage';
const COL = 'courtItems';
const lines = [];
const LANES = Math.max(1, Number(process.env.LANES || 1)); const LANE = Math.min(LANES - 1, Math.max(0, Number(process.env.LANE || 0)));
const LSUF = LANES > 1 ? `-L${LANE + 1}` : '';   // 실행 기록 이름 끝 — 두 줄이 같은 분에 끝나도 덮지 않게
const log = (m) => { const s = `${new Date().toLocaleTimeString('en-GB', { hour12: false, timeZone: 'Asia/Seoul' })} ${m}`; console.log(s); lines.push(s); };

const sb = (path, init = {}) => fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, {
  ...init, headers: { apikey: process.env.SUPABASE_SECRET_KEY, 'Content-Type': 'application/json', ...(init.headers || {}) },
});
const sbPut = async (docs) => {
  if (process.env.DRY) { console.log('(시험 — 저장 안 함)', docs.map((d) => `${d.collection || COL}/${d.id} ${(d.payload.rows || []).length}줄`).join(' · ')); return; }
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
  appr: n(r.gamevalAmt), min: n(r.notifyMinmaePrice1) || n(r.minmaePrice),   // 이번 회차 최저가는 공고 칸(notifyMinmaePrice1) — minmaePrice 는 한 회차 전 값이었다(505888: 160,000,000 → 실제 112,000,000, 2026-12-14)
  fails: n(r.yuchalCnt), date: day(r.maeGiil), time: r.maeHh1 || '', place: r.maePlace || '',
  decide: day(r.maegyuljGiil), remark: String(r.mulBigo || '').trim(), views: n(r.inqCnt), interests: n(r.gwansMulRegCnt),
  usg: String(r.sclsUtilCd || r.mclsUtilCd || ''),
  alt: [r.dupSaNo, r.byungSaNo].join('<br/>').split(/<br\/?>/).map((t) => t.trim()).filter((t) => /^\d{4}타경\d+$/.test(t)).slice(0, 4),   // 중복 · 병합 사건 — 상세가 그쪽에 있을 때(2026-12-15)
  bj: /^\d{2}$/.test(String(r.daepyoSidoCd || '')) && /^\d{3}$/.test(String(r.daepyoSiguCd || '')) ? `${r.daepyoSidoCd}${r.daepyoSiguCd}${String(r.daepyoDongCd || '').padStart(3, '0')}${String(r.daepyoRdCd || '00').padStart(2, '0')}` : '',   // 법정동 10자리 — 건축물대장으로 도생 가를 때(2026-12-15)   // 세부 용도 코드(소분류 — 10108 대지 · 20104 아파트 · 20110 오피스텔 · 21101 근린생활시설 …). dspslUsgNm 은 '상가,오피스텔,근린시설'처럼 묶음이라 매물 필터 유형은 이 코드로(2026-12-15)
  ...latLng(r.xCordi, r.yCordi),
});

// 화면 셋 — 같은 꼴(법원 고르기 → 검색 → 40건씩 쪽 넘기기)이고 받는 목록(JSON)도 같은 칸이다
const SCREENS = {
  live: { url: URL, court: 'mf_wfm_mainFrame_sbx_rletCortOfc', btn: 'mf_wfm_mainFrame_btn_gdsDtlSrch', resp: 'searchControllerMain.on', name: '진행' },   // 물건상세검색 — 공고 난 물건(기일 2주 안쪽)
  sched: { url: 'https://www.courtauction.go.kr/pgj/index.on?w2xPath=/pgj/ui/pgj100/PGJ157M00.xml', court: 'mf_wfm_mainFrame_sbx_dspslSchdGdsCortOfc', btn: 'mf_wfm_mainFrame_btn_dspslSchdGdsSrch', resp: 'searchControllerMain.on', name: '예정' },   // 매각예정물건 — 그 뒤 약 2달
  result: { url: 'https://www.courtauction.go.kr/pgj/index.on?w2xPath=/pgj/ui/pgj100/PGJ158M00.xml', court: 'mf_wfm_mainFrame_sbx_dspslRsltSrchCortOfc', btn: 'mf_wfm_mainFrame_btn_dspslRsltSrch', resp: 'selectDspslSchdRsltSrch.on', name: '결과' },   // 매각결과검색 — 최근 기일 결과(낙찰가 · 매각/유찰)
};
/* 결과 상태 — 법원 코드표 PGJ-AUCTN_GDS_STAT_CD(2026-12-15 법원 화면 코드 목록에서 확인): 00 매각준비 · 01 매각공고 · 02 매각 · 03 유찰 · 04 매각허가결정 · 05 매각불허가결정 · 06 대금납부 · 07 대금미납 · 08 매각허가취소결정.
   예전엔 03 · 04 만 읽어 '02 매각'(허가 결정 전) 169건이 매각에서 빠졌다. result 는 크게(매각 · 유찰 · 불허가 · 미납 · 허가취소), stat 은 법원 이름 그대로 */
const RESULT_STAT = { '02': '매각', '03': '유찰', '04': '매각', '05': '불허가', '06': '매각', '07': '미납', '08': '허가취소' };
const STAT_NAME = { '00': '매각준비', '01': '매각공고', '02': '매각', '03': '유찰', '04': '매각허가결정', '05': '매각불허가결정', '06': '대금납부', '07': '대금미납', '08': '매각허가취소결정' };

const main = async () => {
  const t0 = Date.now();
  const courts = (process.env.COURTS || '').split(',').map((s) => s.trim()).filter(Boolean);
  let list = courts.length ? courts : null;
  /* 도생만(2026-12-15) — 법원 사이트는 열지 않고, 이미 받은 물건(courtItems)에 건축물대장 확인만 돌린다. 푸시 실행 once-courts.txt 'DOSI' */
  if (process.env.DOSI_ONLY && !list) { const r = await sb(`cache_docs?select=id&collection=eq.${COL}`, { method: 'GET' }); list = (await r.json()).map((d) => d.id).filter((id) => id !== '_state'); list.sort((a, b) => Number(!CAPITAL.includes(a)) - Number(!CAPITAL.includes(b))); const first = (process.env.DOSI_FIRST || '').split(',').map((t) => t.trim()).filter(Boolean); list.sort((a, b) => Number(!first.includes(a)) - Number(!first.includes(b))); }   // DOSI_FIRST — 먼저 볼 법원(2026-12-16 사용자 '인천 먼저')   // 비우면 전국(2026-12-15 사용자 '새벽 1시 전국으로') — 법원 고르기 칸의 법원 전부
  const counts = {}; let stopped = ''; let total = 0; let results = 0;
  const browser = await chromium.launch({ headless: true, channel: process.env.PW_CHANNEL || undefined });   // 이 PC 시험은 PW_CHANNEL=chrome
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ko-KR' })).newPage();
  if (!list) {   /* 전국 — 법원 서버가 주는 법원 목록(selectCortOfcLst, 60곳). 고르기 칸은 GitHub 에서 16곳만 들어 있던 적이 있다(2026-12-15) */
    let names = [];
    const onList = async (r) => { if (!r.url().includes('selectCortOfcLst')) return; try { const j = JSON.parse(await r.text()); const l = (j.data && j.data.cortOfcLst) || []; if (l.length > names.length) names = l.map((x) => String(x.name || '').trim()).filter(Boolean); } catch { /* 다음 응답 */ } };
    page.on('response', onList);
    /* 첫 화면이 안 열리면 5분 쉬고 다시 — 단 두 번까지(12-23 규칙). 그날 두 줄 시험에서 2번 줄 실행기는 10:41~12:11 16번 모두 60초 초과, 같은 때 1번 줄(다른 실행기)은 정상 —
       법원이 그 실행기 IP 만 안 받는 것이라 같은 IP 로 오래 기다려 봐야 소용없다. 그만두면 다른 줄이 이 줄 몫을 이어 받고(아래 '이어 받기'), 다 끝난 뒤 실패면 새 실행기로 다시(court-items.yml again) */
    for (let k = 0; ; k += 1) {
      try { await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 }); break; }
      catch (e) { if (k >= 2) { const er = new Error(`법원 첫 화면이 이 실행기에서 안 열림(3번 · IP 막힘으로 봄) — ${String(e.message || e).split('\n')[0].slice(0, 80)}`); throw er; } lines.push(`${new Date(Date.now() + 9 * 3600e3).toISOString().slice(11, 19)} 첫 화면이 안 열림(${String(e.message || e).split('\n')[0].slice(0, 80)}) — 5분 쉬고 다시 ${k + 1}번째`); console.log(lines[lines.length - 1]); await page.waitForTimeout(5 * 60e3); }
    }
    for (let i = 0; i < 30 && names.length < 30; i += 1) await page.waitForTimeout(500);
    page.off('response', onList);
    const opts = await page.$$eval('#mf_wfm_mainFrame_sbx_rletCortOfc option', (os) => os.map((o) => o.textContent.trim()).filter((t) => t && t !== '전체'));
    list = names.length >= opts.length ? names : opts;
    if (!list.length) list = CAPITAL;
    lines.push(`법원 ${list.length}곳(전국) — 서버 목록 ${names.length} · 고르기 칸 ${opts.length}`);
  }
  const got = []; let want = '';
  page.on('response', async (r) => {
    if (!want || !r.url().includes(want)) return;
    try { const j = JSON.parse(await r.text()); const d = j.data || {}; const pi = d.dma_pageInfo || {}; got.push({ page: Number(pi.pageNo) || 0, total: Number(pi.totalCnt) || 0, status: j.status, ip: d.ipcheck, rows: d.dlt_srchResult || [] }); } catch (e) { got.push({ err: String(e.message || e).slice(0, 120), http: r.status() }); }
  });
  /* 응답 기다리기 — 20초, 늦으면 다시 묻지 않고 1분 더 기다린다(2026-12-15 남양주 결과 4쪽에서 20초 만에 멈춤). 그래도 없으면 멈춤 */
  const waitNew = async (n0) => { for (let i = 0; i < 160; i += 1) { await page.waitForTimeout(500); if (got.length > n0) return got[got.length - 1]; } return null; };
  const bad = (x, w) => (!x ? '응답 없음' : x.err ? `읽기 실패 ${x.err} (HTTP ${x.http})` : x.status !== 200 ? `상태 ${x.status}` : x.ip === false ? 'ipcheck false' : w && x.page !== w ? `쪽 어긋남 ${x.page}≠${w}` : '');
  /** 화면 하나 · 법원 하나 — 모든 쪽의 줄. 이상하면 throw(멈춤) */
  const collect = async (sc, court) => {
    want = sc.resp;
    /* 법원 고르기 칸에 그 법원이 들어올 때까지 — GitHub 에서는 칸이 늦게(또는 16곳만) 채워져 춘천에서 멈췄다(2026-12-15). 없으면 한 번 다시 연다 */
    const hasOpt = () => page.evaluate(([id, c]) => { const e = document.getElementById(id); return !!e && [...e.options].some((o) => o.text.trim() === c); }, [sc.court, court]).catch(() => false);
    let ready = false;
    for (let t = 0; t < 2 && !ready; t += 1) {
      await page.goto(sc.url, { waitUntil: 'domcontentloaded', timeout: 60000 }); await page.waitForTimeout(5000);
      for (let i = 0; i < 40 && !(ready = await hasOpt()); i += 1) await page.waitForTimeout(500);
    }
    if (!ready) { const e = new Error(`${sc.name} 법원 고르기 칸에 '${court}' 없음`); e.skip = true; throw e; }
    await page.selectOption(`#${sc.court}`, { label: court }); await page.waitForTimeout(800);
    let n0 = got.length; await page.evaluate((id) => document.getElementById(id).click(), sc.btn); let x = await waitNew(n0);
    let why = bad(x); if (why) throw new Error(`${sc.name} 검색 — ${why}`);
    const all = x.total;
    if (all > 10 && x.rows.length < Math.min(40, all)) {   // 40건 보기 — 쪽 크기 고르기는 '40'이 있는 칸(화면마다 이름이 달라 찾는다)
      const ok = await page.evaluate(() => { const s = [...document.querySelectorAll('#mf_wfm_mainFrame select')].find((e) => [...e.options].some((o) => o.text === '40') && [...e.options].some((o) => o.text === '10')); if (!s) return ''; return s.id; });
      if (!ok) throw new Error(`${sc.name} 40건 보기 칸이 없음`);
      n0 = got.length; await page.selectOption(`#${ok}`, { label: '40' }); x = await waitNew(n0);
      why = bad(x, 1); if (why) throw new Error(`${sc.name} 40건 보기 — ${why}`);
      if (x.rows.length <= 10) throw new Error(`${sc.name} 40건 보기가 안 됨`);
    }
    const rows = [...x.rows];
    const pages = all > 10 ? Math.ceil(all / 40) : 1;
    const pg = pages > 1 ? await page.evaluate(() => { const a = [...document.querySelectorAll('#mf_wfm_mainFrame [id$="_page_2"]')][0]; return a ? a.id.replace(/_page_2$/, '') : ''; }) : '';
    if (pages > 1 && !pg) throw new Error(`${sc.name} 쪽 넘기기 칸이 없음`);
    for (let k = 2; k <= pages; k += 1) {
      await page.waitForTimeout(4000);
      n0 = got.length;
      if (k % 10 === 1) await page.evaluate((id) => { const e = document.querySelector(`#${id}_next_btn a`) || document.getElementById(`${id}_next_btn`); e.click(); }, pg);
      else await page.evaluate((id) => document.getElementById(id).click(), `${pg}_page_${k}`);
      x = await waitNew(n0); why = bad(x, k); if (why) throw new Error(`${sc.name} ${k}쪽 — ${why}`);
      rows.push(...x.rows);
    }
    return { rows, all };
  };
  /* 좌표 없는 물건 — 주소로 위경도. 브이월드 주소 검색(중계 서버 /api-vworld, 키는 서버가 붙인다 — GitHub 비밀값 필요 없음, 2026-12-15 지방 1,498건).
     카카오 키(KAKAO_REST_API_KEY)가 있으면 카카오를 먼저. 지번 먼저, 안 되면 도로명. 자동차 · 중기는 하지 않는다(주소가 차 사용본거지) */
  const GEO = new Map(); let geoN = 0; let geoOk = 0; let geoOld = 0;
  const PROXY = 'https://terry-auction-proxy.goldenboy-auction.workers.dev';
  /* 멈추지 않게 — 한 번 8초, 한 실행 합쳐 10분, 5번 연달아 실패하면 이번 실행은 그만(2026-12-15 GitHub 에서 제주 위치 찾기가 30분 넘게 멈췄다) */
  const GEO_T0 = Date.now(); let geoFail = 0; let geoOff = false;
  const vworld = async (q, type) => {
    if (geoOff || Date.now() - GEO_T0 > 10 * 60 * 1000) { geoOff = true; return null; }
    let r;
    try { r = await fetch(`${PROXY}/api-vworld/req/address?service=address&request=getcoord&version=2.0&crs=epsg:4326&format=json&type=${type}&address=${encodeURIComponent(q)}`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) }); }
    catch { geoFail += 1; if (geoFail >= 5) geoOff = true; return null; }
    geoFail = 0;
    const j = await r.json(); const pt = j && j.response && j.response.status === 'OK' && j.response.result && j.response.result.point;
    return pt && Number(pt.y) && Number(pt.x) ? { lat: Math.round(Number(pt.y) * 1e6) / 1e6, lng: Math.round(Number(pt.x) * 1e6) / 1e6, geo: true } : null;
  };
  const geocode = async (q, type = 'PARCEL') => {
    if (!q || q.length < 4) return null; const gk = `${type}|${q}`; if (GEO.has(gk)) return GEO.get(gk);
    let hit = null;
    try {
      if (process.env.KAKAO_REST_API_KEY) { const r = await fetch(`${PROXY}/api-kakao/v2/local/search/address.json?query=${encodeURIComponent(q)}`, { headers: { Authorization: `KakaoAK ${process.env.KAKAO_REST_API_KEY}` }, signal: AbortSignal.timeout(8000) }); const j = await r.json(); const d = (j.documents || [])[0]; if (d && Number(d.y) && Number(d.x)) hit = { lat: Math.round(Number(d.y) * 1e6) / 1e6, lng: Math.round(Number(d.x) * 1e6) / 1e6, geo: true }; }
      if (!hit) hit = await vworld(q, type);
    } catch { /* 못 찾음 */ }
    GEO.set(gk, hit); return hit;
  };
  /* 주소정보누리집 자료(위치정보요약DB + 주소DB, 2026-11 전국)로 먼저 — Supabase 보관함 geo-road, 법정동마다
     { o: 기준, j: { '본번-부번' | '산본번': [위도차, 경도차] }, r: { 도로명: [[본번, 부번, 위도차, 경도차]] } }(1e5 단위). 건물 있는 지번 약 96% · 땅은 없음 → 카카오 · 브이월드(2026-12-16 사용자 '전국 넣어') */
  const GR = new Map(); let GRIDX = null; let grHit = 0;
  const grGet = (name) => { if (!GR.has(name)) GR.set(name, fetch(`${process.env.SUPABASE_URL}/storage/v1/object/public/geo-road/${name}.json.gz`, { signal: AbortSignal.timeout(15000) })
    .then(async (r) => (r.ok ? JSON.parse(zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString('utf8')) : null)).catch(() => null)); return GR.get(name); };
  const SDK = [['강원', '강원'], ['전북', '전북'], ['전라북', '전북'], ['충청북', '충북'], ['충북', '충북'], ['충청남', '충남'], ['충남', '충남'], ['전라남', '전남'], ['전남', '전남'], ['광주', '전남'], ['경상북', '경북'], ['경북', '경북'], ['경상남', '경남'], ['경남', '경남'], ['제주', '제주']];
  const sdk = (t) => { t = String(t || ''); const h = SDK.find(([k]) => t.startsWith(k)); return h ? h[1] : t.slice(0, 2); };   /* 광주는 전남광주통합특별시로 묶였다 */
  const grFind = async (x) => {
    if (!process.env.SUPABASE_URL) return null;
    if (!GRIDX) { const m = (await grGet('_idx')) || {}; GRIDX = new Map(); for (const [bj, nm] of Object.entries(m)) { const [sd, sg, emd, ri] = String(nm).split('|'); const k = `${sdk(sd)}|${emd}|${ri || ''}`; if (!GRIDX.has(k)) GRIDX.set(k, []); GRIDX.get(k).push([bj, sg]); } }
    const road = String(x.road || '');
    let emd = String(x.dong || '').trim(); let ri = '';
    if (/리$/.test(emd)) { ri = emd; const m = new RegExp(`(\\S+[읍면])\\s+${ri}`).exec(road); emd = m ? m[1] : ''; } else { const m = /(\S+리)\s+산?\d/.exec(road); if (m) ri = m[1]; }
    const pm = /\(([^,()]+?(?:동|가|리|읍|면)\d*)\s*[,)]/.exec(road); if (pm && !/(동|가|읍|면)\d*$/.test(emd)) emd = pm[1].trim();
    const sg = String(x.sigu || '');
    const cands = [...(/^\d{10}$/.test(String(x.bj || '')) ? [[x.bj, sg]] : []), ...((GRIDX.get(`${sdk(x.sido)}|${emd}|${ri}`) || []).slice().sort((a, b) => (sg && (a[1].includes(sg) || sg.includes(a[1])) ? 0 : 1) - (sg && (b[1].includes(sg) || sg.includes(b[1])) ? 0 : 1)))];
    const lm = /^(산)?\s*(\d+)(?:-(\d+))?/.exec(String(x.lot || '').replace(/\s+/g, ''));
    const jk = lm ? `${lm[1] || ''}${Number(lm[2])}${lm[3] && Number(lm[3]) ? `-${Number(lm[3])}` : ''}` : '';
    const rm = /([가-힣A-Za-z0-9·.]+(?:로|길))\s+(지하\s*)?(\d+)(?:-(\d+))?/.exec(road.replace(/\s*\(.*$/, ''));
    for (const [bj] of cands) {
      const d = await grGet(bj); if (!d) continue;
      const v = jk && d.j && d.j[jk];
      if (v) return { lat: (d.o[0] + v[0]) / 1e5, lng: (d.o[1] + v[1]) / 1e5, geo: true };
      if (rm && d.r) { const t = (d.r[`${rm[2] ? '지하 ' : ''}${rm[1]}`] || []).find((u) => u[0] === Number(rm[3]) && u[1] === Number(rm[4] || 0)); if (t) return { lat: (d.o[0] + t[2]) / 1e5, lng: (d.o[1] + t[3]) / 1e5, geo: true }; }
    }
    return null;
  };
  /* 어제 찾아 둔 좌표는 그대로 — 같은 물건(id)을 매일 다시 묻지 않는다 */
  let PREV_DOSI = new Map(); let PREV_ROWS = [];
  const GONE = new Map();   // 법원 → 목록에서 기일 전에 사라진 물건
  const oldGeo = async (court) => {
    if (process.env.DRY) { PREV_DOSI = new Map(); PREV_ROWS = []; return new Map(); }
    try { const r = await sb(`cache_docs?select=payload&collection=eq.${COL}&id=eq.${encodeURIComponent(court)}`, { method: 'GET' }); const d = (await r.json())[0];
      const rows = (d && d.payload && d.payload.rows) || []; PREV_ROWS = rows; PREV_DOSI = new Map(rows.filter((x) => x.dosi === 0 || x.dosi === 1).map((x) => [x.id, { d: x.dosi, y: x.yr, f: x.fl, e: x.ev }]));
      return new Map(rows.filter((x) => x.geo && x.lat && x.lng).map((x) => [x.id, { lat: x.lat, lng: x.lng, geo: true }])); } catch { PREV_DOSI = new Map(); return new Map(); }
  };
  /* 도시형생활주택 — 건축물대장 표제부(국토부 건축HUB) 용도에 '도시형'이 있으면 dosi 1, 없으면 0(2026-12-15 사용자 '건축물대장으로 도생 갈라줘').
     주택 물건만, 지번마다 한 번. 어제 확인한 것은 다시 묻지 않고, 하루 2,500번까지(건축물대장 수집과 한도를 같이 쓴다). 대장 오류는 비워 두고 다음 날 다시 */
  const BLD = 'https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo';   // new globalThis.URL — 파일 위 const URL(법원 주소)이 내장 URL 을 가려 12-15부터 도생 확인이 전부 'URL is not a constructor' 오류였다(12-16 고침)
  const DOSI_MAX = Number(process.env.DOSI_MAX || 2500); let dosiAsk = 0; let dosiYes = 0; let dosiOld = 0; let dosiErr = 0;
  const DOSI = new Map(); const DOSI_ERRS = [];
  /* 오래 돌아도 아무것도 안 보이던 것(2026-12-16 인천 도생 2.5시간) — 연속 오류 한도 · 도생만 실행 시간 한도 · 물음 시간 재기 */
  let dosiErrRun = 0; let dosiWait = 0; let dosiStop = ''; let dosiMs = 0; const DOSI_ERR_RUN = Number(process.env.DOSI_ERR_RUN || 25);
  const DOSI_END = process.env.DOSI_ONLY ? t0 + Number(process.env.DOSI_MINUTES || 330) * 60e3 : Infinity;   // GitHub 6시간에 끊기기 전에 기록을 남긴다
  const RENAMED = { 28260: ['28275', '28290'] };   // 인천 서구 → 서해구 · 검단구(2026-07) — 법원은 옛 코드
  const bldRows = async (sg, bj5, bun, ji, plat) => {
    const u = new globalThis.URL(BLD); u.searchParams.set('serviceKey', process.env.DATA_GO_KR_KEY || '');
    Object.entries({ sigunguCd: sg, bjdongCd: bj5, platGbCd: plat, bun: String(bun).padStart(4, '0'), ji: String(ji).padStart(4, '0'), numOfRows: '100', pageNo: '1', _type: 'json' }).forEach(([k, v]) => u.searchParams.set(k, v));
    /* 대장을 끝까지 — 예전엔 50줄 한 쪽만 받아 큰 단지는 그 동이 빠져 엘베가 '모름'이었다(2026-12-21 사용자 '빨리 해결해') */
    const all = []; for (let pg = 1; pg <= 10; pg += 1) { u.searchParams.set('pageNo', String(pg));
    let r; let t = '';
    for (let k = 0; k < 2; k += 1) { try { r = await fetch(u, { signal: AbortSignal.timeout(20000) }); t = await r.text(); break; } catch (e) { if (k) throw e; await new Promise((ok) => setTimeout(ok, 1500)); } }   // 국토부가 해외에서 느리다 — 20초 · 한 번 더
    if (!t.trim().startsWith('{')) throw new Error(`JSON 아님 HTTP ${r && r.status} ${t.slice(0, 80).replace(/\s+/g, ' ')}`);
    if (/LIMITED_NUMBER_OF_SERVICE_REQUESTS|SERVICE_KEY_IS_NOT_REGISTERED|SERVICE_ACCESS_DENIED/i.test(t)) { dosiAsk = DOSI_MAX; throw new Error('한도 · 키'); }
    const j = JSON.parse(t); const code = String(j?.response?.header?.resultCode ?? ''); if (code && !/^0+$/.test(code) && code !== '03') throw new Error(`코드 ${code}`);
    const it = j?.response?.body?.items?.item; const got = Array.isArray(it) ? it : it ? [it] : []; all.push(...got);
    const total = Number(j?.response?.body?.totalCount) || 0; if (!got.length || all.length >= total) break; if (pg > 1) dosiAsk += 1; }
    return all;
  };
  const isHouse = (x) => /^201/.test(String(x.usg || '')) || /아파트|연립|다세대|빌라|오피스텔|단독|다가구|주택/.test(String(x.kind || ''));   // 단독 · 다가구도 — 엘베를 대장에서 맞춘다(2026-12-21, 예전엔 빼서 엘베 '모름' 1,850건)
  /* 건물 전체 지상층수 · 엘베 — 같은 표제부 응답에 들어 있던 값(grndFlrCnt · 승강기). 매물 필터 '탑층'(2026-12-16 사용자 '표제부 다 받고 있어').
     지번에 건물이 여럿이면 호수 글의 동(101동 · A동)과 같은 동 줄, 동이 안 맞으면 주거 줄들의 층수가 모두 같을 때만 — 아니면 모름(0 · -1, 추정 안 함) */
  const dongKey = (t) => String(t || '').toUpperCase().replace(/제|동$|\s/g, '').replace(/^(\d+)동.*/, '$1');
  const floorsOf = (rows, x) => {
    const live = rows.filter((r) => /주택|아파트|연립|다세대|오피스텔|도시형|다가구/.test(`${r.mainPurpsCdNm || ''} ${r.etcPurps || ''}`));
    const list = live.length ? live : rows; if (!list.length) return { f: 0, e: -2 };
    const fl = (r) => Number(String(r.grndFlrCnt ?? '').replace(/[^\d]/g, '')) || 0;
    const ev = (r) => (Number(String(r.rideUseElvtCnt ?? '').replace(/[^\d]/g, '')) || 0) + (Number(String(r.emgenUseElvtCnt ?? '').replace(/[^\d]/g, '')) || 0);
    let pick = list.length === 1 ? list[0] : null;
    if (!pick) { const dm = /([0-9A-Za-z가-힣]+)동/.exec(String(x.unit || '')); if (dm) { const k = dongKey(dm[1]); pick = list.find((r) => r.dongNm && dongKey(r.dongNm) === k) || null; } }
    if (pick) return { f: fl(pick), e: ev(pick) };
    const fs = new Set(list.map(fl)); const es = new Set(list.map((r) => (ev(r) > 0 ? 1 : 0)));
    return { f: fs.size === 1 ? [...fs][0] : 0, e: es.size === 1 ? [...es][0] : -2 };   // -2 = 대장 끝까지 보고도 못 맞춤(추정 안 함), -1 = 예전 50줄 때 모름 → 한 번 다시 묻는다
  };
  const putFl = (x, c) => { if (c && c.f !== undefined) { x.fl = Number(c.f) || 0; x.ev = c.e === undefined ? -1 : Number(c.e); } };
  const fillDosi = async (items, prev, tick) => {
    if (!process.env.DATA_GO_KR_KEY) return;
    /* 옛 시군구 코드(인천 서구 28260)로 온 물건은 같은 동의 새 코드를 쓴다 — 옛 코드 + 옛 동 코드로 물으면 대장이 비어 와 도생 0 · 연식 0 으로 남았다(2026-12-16 검암동 61건 중 41건) */
    const NEWCODES = new Set(Object.values(RENAMED).flat()); const dongBj = new Map();
    for (const x of items) if (/^\d{10}$/.test(x.bj || '') && NEWCODES.has(x.bj.slice(0, 5)) && x.dong) dongBj.set(String(x.dong), x.bj);
    for (const x of items) {
      if (!isHouse(x) || !/^\d{10}$/.test(x.bj || '')) continue;
      const m = /^(산)?\s*(\d+)(?:-(\d+))?/.exec(String(x.lot || '').trim()); if (!m) continue;
      const key = `${x.bj}|${x.lot}`;
      if (DOSI.has(key)) { const c = DOSI.get(key); x.dosi = c.d; x.yr = c.y; putFl(x, c); continue; }
      const oldCode = !!RENAMED[x.bj.slice(0, 5)]; const bjQ = (oldCode && dongBj.get(String(x.dong || ''))) || x.bj;
      const pv = prev.get(x.id); if (pv && pv.y !== undefined && pv.f !== undefined && Number(pv.e) !== -1 && !(oldCode && !pv.y && !pv.d)) { x.dosi = pv.d; x.yr = pv.y; putFl(x, pv); DOSI.set(key, pv); dosiOld += 1; continue; }   // 층수(f)가 없던 값은 다시 묻는다(2026-12-16 탑층)   // 연식(yr)이 없던 어제 값 · 옛 코드로 빈손이었던 값(도생 0 · 연식 0)은 다시 묻는다(12-16)
      if (dosiAsk >= DOSI_MAX || dosiStop) continue;
      if (Date.now() > DOSI_END) { dosiStop = `시간 한도 ${Math.round((DOSI_END - t0) / 60e3)}분`; continue; }
      const q0 = Date.now();
      try {
        let rows = []; for (const sg of [...new Set([bjQ.slice(0, 5), x.bj.slice(0, 5), ...(RENAMED[x.bj.slice(0, 5)] || [])])]) { dosiAsk += 1; rows = await bldRows(sg, sg === bjQ.slice(0, 5) ? bjQ.slice(5) : x.bj.slice(5), m[2], m[3] || 0, m[1] ? '1' : '0'); await new Promise((r) => setTimeout(r, 120)); if (rows.length) break; }
        const v = rows.some((r) => /도시형/.test(`${r.mainPurpsCdNm || ''} ${r.etcPurps || ''}`)) ? 1 : 0;
        /* 연식 — 같은 대장 응답의 사용승인일(useAprDay) 해. 동이 여럿이면 가장 많은 해(같으면 이른 해), 없으면 0(다시 묻지 않음) — 매물 필터 '연식'(2026-12-16) */
        const ys = rows.map((r) => Number(String(r.useAprDay || '').slice(0, 4))).filter((y) => y > 1900 && y <= new Date().getFullYear() + 1);
        const cnt = new Map(); ys.forEach((y) => cnt.set(y, (cnt.get(y) || 0) + 1)); const yr = [...cnt.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] || 0;
        const fe = floorsOf(rows, x); x.dosi = v; x.yr = yr; putFl(x, fe); DOSI.set(key, { d: v, y: yr, ...fe }); if (v) dosiYes += 1; dosiErrRun = 0;
      } catch (e) { const why = `${String(e && e.message || e)}${e && e.cause ? `(${e.cause.code || e.cause.message || ''})` : ''}`;   // 'fetch failed' 만으론 까닭을 몰랐다(2026-12-17)
        dosiErr += 1; dosiErrRun += 1; if (DOSI_ERRS.length < 3) DOSI_ERRS.push(why.slice(0, 120));
        if (dosiErrRun >= DOSI_ERR_RUN) {
          /* 공공데이터 서버에 잠깐 못 닿으면 5분 쉬고 이어서 — 세 번까지. 예전엔 25번 실패하면 그날 치를 통째로 포기했다(2026-12-17 새벽) */
          if (dosiWait < 3 && dosiAsk < DOSI_MAX) { dosiWait += 1; dosiErrRun = 0; log(`대장 서버에 못 닿음 — 5분 쉬고 다시(${dosiWait}/3) · ${why.slice(0, 80)}`); await new Promise((ok) => setTimeout(ok, 300e3)); }
          else dosiStop = `대장 연속 오류 ${dosiErrRun}건 — ${why.slice(0, 80)}`;
        } }
      dosiMs += Date.now() - q0;
      if (tick) await tick();   // 오류 내용 몇 개를 기록에(2026-12-15 3,804건 모두 오류 — 원인 보려고)
    }
    await kaptEvFill(items);
  };
  /* 아파트 엘베 — 동이 여럿이라 대장으로 못 맞춘 아파트는 단지 정보(K-apt, 우리 DB kaptSgg — 아파트 단지 정보 작업이 받아 둔 승강기 대수)로.
     지번이 같은 단지 하나일 때만(동 · 리가 겹쳐 둘 이상이면 이름까지 같을 때만), 승강기 대수 > 0 이면 있음 · 0 이면 없음(2026-12-21 사용자 '여러 동이면 아파트잖아') */
  const KAPT = new Map(); let kaptFix = 0;
  const kaptDoc = (sg5) => { if (!KAPT.has(sg5)) KAPT.set(sg5, sb(`cache_docs?select=payload&collection=eq.kaptSgg&id=eq.${sg5}`, { method: 'GET' }).then((r) => r.json()).then((d) => (d && d[0] && d[0].payload && d[0].payload.items) || []).catch(() => [])); return KAPT.get(sg5); };
  const sq = (t) => String(t || '').replace(/\s+/g, '');
  const kaptEvFill = async (items) => {
    if (!process.env.SUPABASE_URL) return;
    for (const x of items) {
      if (!/아파트/.test(String(x.kind || '')) || (x.ev != null && x.ev !== '' && Number(x.ev) >= 0) || !/^\d{10}$/.test(x.bj || '')) continue;
      const lot = String(x.lot || '').replace(/번지$/, '').trim(); if (!/^산?\s*\d+(-\d+)?$/.test(lot)) continue;
      const sgs = [...new Set([x.bj.slice(0, 5), ...(RENAMED[x.bj.slice(0, 5)] || [])])];
      const re = new RegExp(`(^|\\s)${lot.replace(/\s+/g, '\\s*')}(\\s|$|번지|,)`);
      let hits = [];
      for (const sg of sgs) { const list = await kaptDoc(sg); hits.push(...list.filter((k) => k.t && k.ev != null && k.addr && re.test(k.addr) && (!x.dong || String(k.addr).includes(x.dong) || String(k.as3 || '').includes(x.dong)))); }
      if (hits.length > 1) { const nm = sq(x.bld).replace(/아파트|단지/g, ''); const h2 = nm ? hits.filter((k) => { const a = sq(k.n).replace(/아파트|단지/g, ''); return a && (a.includes(nm) || nm.includes(a)); }) : []; hits = h2; }
      if (hits.length !== 1) continue;
      x.ev = Number(hits[0].ev) > 0 ? Number(hits[0].ev) : 0; x.evk = 1; kaptFix += 1;   // evk = 단지 정보로 맞춤
      const key = `${x.bj}|${x.lot}`; const c = DOSI.get(key); if (c) DOSI.set(key, { ...c, e: x.ev });
    }
  };
  const fillLatLng = async (items, court) => {
    const prev = await oldGeo(court);
    for (const x of items) {
      if (x.lat && x.lng) continue; if (/자동차|중기/.test(x.kind) || /^3/.test(String(x.usg || ''))) continue;
      geoN += 1;
      const pv = prev.get(x.id); if (pv) { Object.assign(x, pv); geoOk += 1; geoOld += 1; continue; }
      { const g = await grFind(x).catch(() => null); if (g) { Object.assign(x, g); geoOk += 1; grHit += 1; continue; } }   /* 주소정보누리집 자료 먼저 */
      const jibun = [x.sido, x.sigu, /(동|가|리|읍|면)\d*$/.test(x.dong) ? x.dong : '', x.lot].filter(Boolean).join(' ');
      const road = String(x.road || '').replace(/\s*\(.*$/, '').replace(/\s+\d+층.*$/, '').trim();
      const hit = (await geocode(jibun, 'PARCEL')) || (await geocode(road, 'ROAD'));
      if (hit) { Object.assign(x, hit); geoOk += 1; }
    }
  };
  if (process.env.DOSI_ONLY) {
    let saved = 0;
    /* 실행 기록은 시작 때 정한 id 하나에 중간중간 덮어쓴다 — 운영 화면에서 도는 중인지 · 몇 번 물었는지 · 오류가 나는지 바로 보인다(2026-12-16) */
    const LOG_ID = `courtItems-${new Date(t0 + 9 * 3600e3).toISOString().replace(/[-:T]/g, '').slice(0, 12)}`;
    const dosiLine = () => `대장 물음 ${dosiAsk.toLocaleString()}번 · 도생 ${dosiYes.toLocaleString()}곳${dosiErr ? ` · 대장 오류 ${dosiErr.toLocaleString()}건(${DOSI_ERRS.join(' | ')})` : ''}${dosiAsk ? ` · 한 번 평균 ${(dosiMs / dosiAsk / 1000).toFixed(1)}초` : ''}`;
    const putLog = async (done) => { try { await sbPut([{ collection: 'jobLog', id: LOG_ID, payload: { ok: !dosiStop || /시간 한도/.test(dosiStop), job: 'courtItems', label: done ? '법원 진행 물건 — 도생만' : '법원 진행 물건 — 도생만(도는 중)', running: !done, startedAt: t0, endedAt: Date.now(), err: dosiStop, lines, stat: { dosiAsk, dosiYes, dosiErr } } }]); } catch { /* 기록 실패 */ } };
    await putLog(false);
    for (const court of list) {
      if (dosiAsk >= DOSI_MAX || dosiStop) break;
      const r = await sb(`cache_docs?select=payload&collection=eq.${COL}&id=eq.${encodeURIComponent(court)}`, { method: 'GET' }); const d = (await r.json())[0]; if (!d || !d.payload) continue;
      const rows = d.payload.rows || []; const prev = new Map(rows.filter((x) => x.dosi === 0 || x.dosi === 1).map((x) => [x.id, { d: x.dosi, y: x.yr, f: x.fl, e: x.ev }]));
      const before = dosiAsk; const kBefore = kaptFix; let lastAsk = dosiAsk; let lastT = Date.now();
      /* 법원 하나가 1~2시간 걸려도 중간 저장 — 100번 묻거나 3분마다 그 법원 문서와 실행 기록을 덮어쓴다(예전엔 법원이 끝나야 저장, 2026-12-16) */
      const tick = async () => { if (dosiAsk - lastAsk < 100 && Date.now() - lastT < 180e3) return; lastAsk = dosiAsk; lastT = Date.now();
        try { await sbPut([{ id: court, payload: { ...d.payload, rows } }]); } catch (e) { log(`${court} 중간 저장 실패 — ${String(e.message || e).slice(0, 80)}`); }
        log(`${court} 도생 확인 중 — ${dosiLine()}`); await putLog(false); };
      await fillDosi(rows, prev, tick);
      if (dosiAsk > before || kaptFix > kBefore) { await sbPut([{ id: court, payload: { ...d.payload, rows } }]); saved += 1; log(`${court} 도생 확인 — 지금까지 ${dosiLine()} · 아파트 엘베 단지 정보로 ${kaptFix}건`); await putLog(false); }
    }
    log(`도생만 — 법원 ${saved}곳 고침 · ${dosiLine()}${dosiAsk >= DOSI_MAX ? ' · 한도까지(남은 건 다음 실행)' : ''}${dosiStop ? ` · 멈춤: ${dosiStop}` : ''} · ${Math.round((Date.now() - t0) / 60e3)}분`);
    await browser.close();
    await putLog(true);
    return;
  }
  const skipped = []; let skipRun = 0;
  const YU = [];   // 이번에 받은 유찰 줄 — 끝에서 다음 기일을 찾는다
  /* 오늘(한국 날짜) 이미 받은 법원은 건너뛴다 — 멈춘 뒤 다시 돌리면 남은 법원부터 이어서(2026-12-15 사용자 '받았던 데는 건너뛰지 않아?').
     새벽 1시 정기 실행은 어제 받은 것이라 전부 새로 받는다. FORCE=1 이면 다 다시 */
  const kst = (iso) => new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 10);
  const today = kst(new Date().toISOString()); const doneToday = new Set();
  if (!process.env.FORCE && !process.env.DRY) {
    try { const r = await sb(`cache_docs?select=id,at:payload->>at&collection=eq.${COL}`, { method: 'GET' }); for (const d of await r.json()) if (d.at && kst(d.at) === today) doneToday.add(d.id); } catch { /* 못 읽으면 다 받는다 */ }
  }
  if (process.env.NX_ONLY) {   /* 다음 기일만(2026-12-19 사용자) — 법원 목록은 안 받고, 저장된 매각결과에서 최근 35일 유찰을 YU 로 */
    const d35 = new Date(Date.now() + 9 * 3600e3 - 35 * 864e5).toISOString().slice(0, 10);
    const mos = [...new Set([today.slice(0, 7), d35.slice(0, 7)])];
    for (const mo of mos) {
      try { const r = await sb(`cache_docs?select=payload&collection=eq.courtResults&id=like.${encodeURIComponent(`*_${mo}`)}`, { method: 'GET' });
        for (const d of await r.json()) for (const y of (d && d.payload && d.payload.rows) || []) if (y.result === '유찰' && y.date >= d35 && y.court) YU.push(y);
      } catch (e) { log(`유찰 읽기 실패 ${mo} ${String(e.message || e).slice(0, 80)}`); }
    }
    log(`다음 기일만 — 저장된 최근 35일 유찰 ${YU.length.toLocaleString()}건`);
    /* 앞서 더한 예정 줄의 유찰 횟수 바로잡기(+1 이 붙어 들어감, fx 없는 줄만 한 번) */
    try { const r0 = await sb(`cache_docs?select=id,payload&collection=eq.${COL}`, { method: 'GET' }); let fixed = 0;
      for (const d of await r0.json()) { const rows = (d && d.payload && d.payload.rows) || []; let ch = 0;
        const rows2 = rows.map((y) => (y.nx && y.sched && !y.fx ? (ch += 1, { ...y, fails: Math.max(0, (Number(y.fails) || 0) - 1), fx: 1 }) : y));
        if (ch && !process.env.DRY) { await sbPut([{ id: d.id, payload: { ...d.payload, rows: rows2 } }]); fixed += ch; } }
      log(`예정 줄 유찰 횟수 바로잡음 ${fixed.toLocaleString()}건`);
    } catch (e) { log(`유찰 횟수 바로잡기 실패 ${String(e.message || e).slice(0, 80)}`); }
    /* 이미 진행 · 예정 목록에 앞날 기일로 있는 물건 · 유찰 뒤 다른 결과(매각 등)가 난 물건은 묻지 않는다 — 남은 것만(2026-12-19, 21,087 → 약 7,500) */
    try {
      const last = new Map(); YU.forEach((y) => { const k = `${y.court}|${y.case}|${y.pn || 1}`; const o = last.get(k); if (!o || String(y.date) > String(o.date)) last.set(k, y); });
      const later = new Set(); for (const mo of mos) { try { const r = await sb(`cache_docs?select=payload&collection=eq.courtResults&id=like.${encodeURIComponent(`*_${mo}`)}`, { method: 'GET' }); for (const d of await r.json()) for (const y of (d && d.payload && d.payload.rows) || []) { const k = `${y.court}|${y.case}|${y.pn || 1}`; const o = last.get(k); if (o && y.result !== '유찰' && String(y.date) > String(o.date)) later.add(k); } } catch { /* 그대로 */ } }
      const live = new Set(); const r2 = await sb('cache_docs?select=payload&collection=eq.courtItems', { method: 'GET' }); for (const d of await r2.json()) for (const y of (d && d.payload && d.payload.rows) || []) if (y.date && y.date >= today) live.add(`${y.court}|${y.case}|${y.pn || 1}`);
      const keep = [...last.entries()].filter(([k]) => !live.has(k) && !later.has(k)).map(([, y]) => y);
      YU.length = 0; YU.push(...keep);
      log(`다음 기일만 — 그중 진행 · 예정 목록에 없는 것 ${YU.length.toLocaleString()}건(물건)`);
    } catch (e) { log(`목록 대조 실패 — 전부 묻는다 ${String(e.message || e).slice(0, 80)}`); }
    list = [];
  }
  /* 두 줄(2026-12-23 사용자) — GitHub 실행 둘이 법원을 번갈아 반씩(LANE 0 · 1 / LANES 2). 서버가 달라 IP 도 달라 한 곳에 몰리지 않는다. 기록 이름 · 줄 번호도 따로 */
  const ALL = [...list];   // 이어 받기용 — 줄로 나누기 전 전체
  if (LANES > 1 && !courts.length) { list = list.filter((_, i) => i % LANES === LANE); lines.push(`${LANE + 1}번 줄 — 법원 ${list.length}곳(${LANES}줄 중)`); }
  const before = list.length; list = list.filter((c) => !doneToday.has(c));
  if (before !== list.length) log(`오늘 이미 받은 ${before - list.length}곳은 건너뜀 — 남은 ${list.length}곳`);
  /* 오늘 밤 이미 받은 법원에서 빠진 12.16 기일 물건 되살리기(2026-12-17) — 전날 저녁 사본(gap-seed.json). 문서에 없고 결과도 없는 것만. 12-24 뒤로는 안 쓴다 */
  if (!process.env.DRY && today < '2026-12-24') {
    let seed = {}; try { seed = JSON.parse((await import('fs')).readFileSync(new globalThis.URL('./gap-seed.json', import.meta.url), 'utf8')); } catch { seed = {}; }
    let back = 0;
    for (const court of doneToday) { const g = seed[court]; if (!g || !g.length) continue;
      try { const d = (await (await sb(`cache_docs?select=payload&collection=eq.${COL}&id=eq.${encodeURIComponent(court)}`, { method: 'GET' })).json())[0]; if (!d || !d.payload) continue;
        const rd = (await (await sb(`cache_docs?select=payload&collection=eq.courtResults&id=eq.${encodeURIComponent(`${court}_2026-12`)}`, { method: 'GET' })).json())[0];
        const have = new Set((d.payload.rows || []).map((y) => `${y.case}|${y.pn || 1}`)); ((rd && rd.payload && rd.payload.rows) || []).forEach((y) => { if (y.date >= '2026-12-16') have.add(`${y.case}|${y.pn || 1}`); });
        const add = g.filter((y) => !have.has(`${y.case}|${y.pn || 1}`)); if (!add.length) continue;
        const rows = [...(d.payload.rows || []), ...add]; await sbPut([{ id: court, payload: { ...d.payload, rows, n: rows.length } }]); back += add.length;
      } catch (e) { log(`${court} 기일 지난 물건 되살리기 실패 ${String(e.message || e).slice(0, 80)}`); } }
    if (back) log(`기일 지나고 결과 기다리는 물건 ${back.toLocaleString()}건 되살림`);
  }
  /* 이어 받기(12-23 사용자 '원인 찾아 대응하고 규칙화') — 내 몫이 끝나면 다른 줄이 아직 못 받은 법원을 뒤에서부터 받는다(다른 줄은 앞에서부터라 겹침은 만나는 곳 한 곳뿐).
     받기 직전에 오늘 받았는지 다시 본다. 고른 법원만 받는 실행 · 한 줄 실행엔 없음 */
  const OWN = list.length; const MINE = new Set(list);
  const doneNow = async (c) => { try { const d = (await (await sb(`cache_docs?select=at:payload->>at&collection=eq.${COL}&id=eq.${encodeURIComponent(c)}`, { method: 'GET' })).json())[0]; return !!(d && d.at && kst(d.at) === today); } catch { return false; } };
  const leftovers = async () => { const done = new Set(); try { const r = await sb(`cache_docs?select=id,at:payload->>at&collection=eq.${COL}`, { method: 'GET' }); for (const d of await r.json()) if (d.at && kst(d.at) === today) done.add(d.id); } catch { return []; }
    return ALL.filter((c) => !done.has(c) && !MINE.has(c)).reverse(); };
  const stealOn = LANES > 1 && !courts.length && !process.env.DRY;
  if (stealOn && !list.length) { const more = await leftovers(); if (more.length) { more.forEach((c) => MINE.add(c)); list.push(...more); log(`내 몫은 다 받음 — 다른 줄이 못 받은 법원 ${more.length}곳 이어 받기`); } }
  if (Number(process.env.AGAIN || 0) > 0 && !list.length) { process.env.NX_OFF = '1'; log('실패 뒤 다시 받기 — 남은 법원이 없어(다른 줄이 다 받음) 다음 기일 단계 없이 끝'); }
  for (const [ci, court] of list.entries()) {
    try {
      if (ci >= OWN && (await doneNow(court))) { log(`${court} 다른 줄이 받음 — 건너뜀`); continue; }
      const live = await collect(SCREENS.live, court); await page.waitForTimeout(6000);
      const sched = await collect(SCREENS.sched, court); await page.waitForTimeout(6000);
      const res = await collect(SCREENS.result, court);
      // 검색용 — 진행 + 예정(같은 물건은 진행 쪽)
      /* 한 물건 한 줄 — 매각예정 화면은 한 물건을 목록(필지 · 건물)마다 줄로 줘서 5만 줄이 실제 2.9만 건이었다(2026-12-15). 사건 · 물건번호로 묶고 진행 줄을 앞세운다 */
      const one = (x) => `${x.case}|${x.pn || 1}`;
      const m = new Map(); for (const r of sched.rows) if (r.docid) { const x = { ...slim(r), sched: true }; if (!m.has(one(x))) m.set(one(x), x); } for (const r of live.rows) if (r.docid) { const x = slim(r); m.set(one(x), x); }
      const items = [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
      await fillLatLng(items, court);   // 법원 좌표가 없는 물건 (이때 어제 문서도 읽어 PREV_DOSI 를 채운다)
      await fillDosi(items, PREV_DOSI);   // 도생 — 건축물대장
      { /* 어제 목록에 있던 물건(기일이 아직 안 지남)이 오늘 진행 · 예정 · 결과 어디에도 없으면 — 진행 외 후보(변경 · 연기 · 정지 · 취하 …) */
        const now = new Set(items.map((x) => `${x.case}|${x.pn || 1}`)); res.rows.forEach((r) => now.add(`${r.srnSaNo}|${Number(r.maemulSer) || 1}`));
        const g = PREV_ROWS.filter((y) => !y.nx && !y.off && y.date && y.date >= new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10) && !now.has(`${y.case}|${y.pn || 1}`));
        if (g.length) GONE.set(court, g);
      }
      { /* 기일이 막 지났는데 결과가 아직 안 올라온 물건 — 법원 목록에서 빠져도 받아 둔 값 그대로 남긴다(날짜만 비움, 2026-12-17 사용자 '우린 정보가 있으니까 나머지는 다 보여줘야지'). 결과 · 새 기일이 들어오면 그것으로 바뀌고, 21일까지만 */
        const t1 = new Date(Date.now() + 9 * 3600e3); const d0 = t1.toISOString().slice(0, 10); const d21 = new Date(t1 - 21 * 864e5).toISOString().slice(0, 10);
        const now = new Set(items.map(one)); res.rows.forEach((r) => now.add(`${r.srnSaNo}|${Number(r.maemulSer) || 1}`));
        const gap = PREV_ROWS.filter((y) => { const d = y.gap ? y.last : y.date; return !y.nx && d && d < d0 && d >= d21 && !now.has(one(y)); }).map((y) => ({ ...y, date: '', last: y.gap ? y.last : y.date, gap: 1 }));
        if (gap.length) { items.push(...gap); log(`${court} 기일 지나고 결과 기다리는 물건 ${gap.length}건 남김`); }
      }
      /* 유찰 뒤 다음 기일로 넣어 둔 물건(nx)은 새 목록에 없어도 그대로 이어 간다(2026-12-19) — 전엔 여기서 다 지워지고 맨 끝 다음 기일 단계가 다시 넣어서, 그 단계가 막히거나 시간이 다 되면 빠진 채 남았다. 새 목록에 들어왔거나 매각된 것만 뺀다 */
      const inNew = new Set(items.map(one)); const ended = new Set(res.rows.filter((r) => RESULT_STAT[r.mulStatcd] === '매각').map((r) => `${r.srnSaNo}|${Number(r.maemulSer) || 1}`));
      const carry = PREV_ROWS.filter((y) => y.nx && !inNew.has(one(y)) && !ended.has(one(y)) && (!y.date || y.date >= today));
      const allRows = [...items, ...carry];
      await sbPut([{ id: court, payload: { court, at: new Date().toISOString(), n: allRows.length, live: live.rows.length, sched: sched.rows.length, nx: carry.length, rows: allRows } }]);
      // 매각결과 — 법원 · 달마다 한 문서에 쌓는다(같은 물건 · 같은 기일은 덮어씀)
      const byMonth = {};
      for (const r of res.rows) { if (!r.docid) continue; const x = { ...slim(r), sold: n(r.maeAmt), result: RESULT_STAT[r.mulStatcd] || r.mulStatcd || '', stat: STAT_NAME[r.mulStatcd] || '' }; if (x.result === '유찰') YU.push(x); const mo = x.date.slice(0, 7); if (mo) (byMonth[mo] ||= []).push(x); }
      /* 매각 결과 물건도 좌표 · 건축물대장(도생 · 연식 · 층) — 진행 물건과 같게(2026-12-17 사용자 '매각 사례도 마찬가지로').
         이미 저장된 결과 줄 · 어제 진행 목록에 값이 있으면 그대로 쓰고, 없는 것만 묻는다(매일 같은 결과를 다시 묻지 않게) */
      const OLDRES = {};
      for (const mo of Object.keys(byMonth)) OLDRES[mo] = process.env.DRY ? [] : await (await sb(`cache_docs?select=payload&collection=eq.courtResults&id=eq.${encodeURIComponent(`${court}_${mo}`)}`, { method: 'GET' })).json().catch(() => []);
      { const was = new Map(); for (const old of Object.values(OLDRES)) for (const y of (old && old[0] && old[0].payload && old[0].payload.rows) || []) was.set(y.id, y);
        for (const y of PREV_ROWS) if (!was.has(y.id)) was.set(y.id, y);
        const rx = Object.values(byMonth).flat(); const pd = new Map(PREV_DOSI);
        for (const x of rx) { const y = was.get(x.id); if (!y) continue;
          if (!(x.lat && x.lng) && y.lat && y.lng) { x.lat = y.lat; x.lng = y.lng; if (y.geo) x.geo = y.geo; }
          if ((y.dosi === 0 || y.dosi === 1) && !pd.has(x.id)) pd.set(x.id, { d: y.dosi, y: y.yr, f: y.fl, e: y.ev }); }
        await fillLatLng(rx.filter((x) => !(x.lat && x.lng)), court);
        await fillDosi(rx, pd); }
      for (const [mo, rs] of Object.entries(byMonth)) {
        const id = `${court}_${mo}`;
        const old = OLDRES[mo] || [];
        const keep = new Map(((old && old[0] && old[0].payload && old[0].payload.rows) || []).map((x) => [`${x.id}_${x.date}`, x]));
        for (const x of rs) keep.set(`${x.id}_${x.date}`, x);
        await sbPut([{ collection: 'courtResults', id, payload: { court, month: mo, at: new Date().toISOString(), rows: [...keep.values()] } }]);
      }
      counts[court] = { live: live.rows.length, sched: sched.rows.length, items: items.length, result: res.rows.length }; total += items.length; results += res.rows.length;
      log(`${court} 진행 ${live.rows.length.toLocaleString()} · 예정 ${sched.rows.length.toLocaleString()} · 결과 ${res.rows.length.toLocaleString()}건 저장`);
    } catch (e) {
      /* 고르기 칸에 법원이 없는 것만 그 법원을 건너뛴다(연속 3곳이면 멈춤). 응답 이상 · ipcheck 등 막힘 신호는 바로 멈춘다 — 우회하지 않는다 */
      const msg = String(e.message || e).slice(0, 160);
      if (e.skip && (skipped.push(court), skipRun += 1) < 3) { log(`${court} 건너뜀 — ${msg}`); continue; }
      stopped = `${court} — ${msg}`; break;
    }
    skipRun = 0;
    if (stealOn && ci === list.length - 1) { const more = await leftovers(); if (more.length) { more.forEach((c) => MINE.add(c)); list.push(...more); log(`내 몫은 다 받음 — 다른 줄이 못 받은 법원 ${more.length}곳 이어 받기`); } }
    if (ci < list.length - 1) await page.waitForTimeout(8000);
  }
  /* ===== 다음 기일 — 유찰된 물건의 사건 상세(기일내역)에서 앞으로 잡힌 매각기일 · 최저가를 읽어 예정 물건으로(2026-12-15 사용자 '1월 3월 예정 물건 받는 경로').
     법원 목록 화면(물건상세검색 · 매각예정)은 약 6주 뒤까지만 보여 준다. 요청 사이 2.5초 · 10분마다 90초 쉼 · 한 번에 NX_MAX 건 · 막힘 신호면 이 단계만 바로 멈춤(우회 안 함).
     확인한 사건은 courtNext(법원마다)에 기억 — 다음 기일이 지나기 전엔 다시 안 열고, 기일이 안 잡힌 사건은 3일 뒤 다시 ===== */
  const nxLate = () => Date.now() - t0 > Number(process.env.NX_UNTIL_MIN || 315) * 60e3;   // 시작 뒤 315분이면 더 묻지 않는다(작업 한도 360분 · 뒤에 도생 · 좌표 · 기록이 남아 있다, 2026-12-24)
  let nxAsk = 0; let nxNew = 0; let nxOff = 0; let nxStop = ''; const GONE_K = new Set(); const NX_MAX = Number(process.env.NX_MAX || 1500);
  const NX_ALL = !process.env.NX_COURTS; const NX_COURTS = (process.env.NX_COURTS || '').split(',').map((t) => t.trim()).filter(Boolean); const nxIn = (c) => NX_ALL || NX_COURTS.includes(c);   // 전국(2026-12-19 사용자 — 부천 · 회원빌 등 유찰 뒤 예정이 안 나옴), NX_COURTS 주면 그 법원만
  const today0 = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const ymd = (v) => (/^\d{8}$/.test(String(v || '')) ? `${String(v).slice(0, 4)}-${String(v).slice(4, 6)}-${String(v).slice(6, 8)}` : '');
  const csNoOf = (c) => { const m = /^(\d{4})타경(\d+)$/.exec(c || ''); return m ? `${m[1]}0130${m[2].padStart(6, '0')}` : ''; };
  /* 진행 외 상태 이름 — 법원 코드표 그대로(2026-12-15 화면 코드 목록에서 받음): 사건 진행(PGJ-CS_PROG_STAT_CD) → 종국(PGJ-ULTMT_DVS_CD) → 물건 기일 상태(PGJ-AUCTN_DXDY_GDS_STAT_CD) → 마지막 기일 결과(LJH-AUCTN_DXDY_RSLT_CD) */
  const CS_PROG = { '0002100002': '정지', '0002100003': '취소', '0002100004': '취하', '0002100005': '종결', '0002100013': '사건종국' };
  const ULTMT = { '044': '이송', '107': '기각', '108': '각하', '201': '배당종결', '204': '취하', '205': '취소' };
  const DXDY_GDS = { '03': '변경', '04': '미진행', '05': '매각허가결정기일변경' };
  const RSLT = { '005': '불허가', '006': '불허가', '007': '기한변경', '008': '추후지정', '010': '미납', '014': '변경', '017': '허가취소', '018': '허가취소' };
  const offName = (g, h) => CS_PROG[g[4]] || ULTMT[g[5]] || DXDY_GDS[g[6]] || (h && RSLT[h[2]]) || '미진행';
  /* 경매사건검색(사건 단위, pgj15A) — 물건마다 다음 매각기일(dspslDxdyYmd) · 그 최저가(fstPbancLwsDspslPrc). 한 번에 그 사건 물건 전부 */
  const askCase = (cd, caseNo) => page.evaluate(async ([cd2, cs2]) => {
    try {
      const r = await fetch('/pgj/pgj15A/selectAuctnCsSrchRslt.on', { method: 'POST', headers: { 'Content-Type': 'application/json;charset=UTF-8', Accept: 'application/json', submissionid: 'mf_wfm_mainFrame_sbm_selectCsDtlInf', 'sc-userid': 'NONUSER' }, body: JSON.stringify({ dma_srchCsDtlInf: { cortOfcCd: cd2, csNo: cs2 } }) });
      if (r.status !== 200) return { bad: `HTTP ${r.status}` };
      const j = await r.json(); if (j?.data?.ipcheck === false) return { bad: 'ipcheck false' };
      const hist = {}; (j?.data?.dlt_rletCsGdsDtsDxdyInf || []).forEach((x) => { const q = Number(x.dspslGdsSeq) || 1; if (!hist[q] || String(x.dxdyYmd) >= hist[q][0]) hist[q] = [String(x.dxdyYmd || ''), String(x.auctnDxdyKndCd || ''), String(x.auctnDxdyRsltCd || '')]; });
      return { g: (j?.data?.dlt_dspslGdsDspslObjctLst || []).map((x) => [Number(x.dspslGdsSeq) || 1, String(x.dspslDxdyYmd || ''), Number(x.fstPbancLwsDspslPrc) || 0, String(x.gdsDspslProgYn || ''), String(x.csProgStatCd || ''), String(x.ultmtDvsCd || ''), String(x.auctnDxdyGdsStatCd || '')]), hist };
    } catch (e) { return { bad: String(e && e.message || e).slice(0, 80) }; }
  }, [cd, caseNo]);
  /* 기일내역(사건 단위) — 앞으로 잡힌 매각기일 · 그 최저가. 사건 요약(위)은 유찰 뒤에도 지난 기일 · 지난 최저가를 그대로 보여 준다(2026-12-19 확인: 2026타경30498 요약은 26.12.16 · 285,600,000, 기일내역엔 27.01.27 · 199,920,000) */
  /* 브라우저 안에서 물으면 HTTP 500(2026-12-19 #32 첫 사건) — 이 컴퓨터에서 쿠키를 받아 직접 물으면 200. 그래서 Node 에서 직접 묻는다 */
  let dCookie = ''; const dHome = 'https://www.courtauction.go.kr/pgj/index.on';
  const dSess = async () => { try { const h = await fetch(dHome, { redirect: 'follow' }); dCookie = (h.headers.getSetCookie?.() ?? []).map((x) => x.split(';')[0]).join('; '); } catch { dCookie = ''; } };
  const askDates = async (cd, caseNo, again) => {
    try {
      if (!dCookie) await dSess();
      const r = await fetch('https://www.courtauction.go.kr/pgj/pgj15A/selectCsDtlDxdyDts.on', { method: 'POST', headers: { 'Content-Type': 'application/json;charset=UTF-8', Accept: 'application/json', submissionid: 'mf_wfm_mainFrame_sbm_selectDxdyDtsLst', 'sc-userid': 'NONUSER', Referer: `${dHome}?w2xPath=/pgj/ui/pgj100/PGJ159M00.xml`, Cookie: dCookie }, body: JSON.stringify({ dma_srchDxdyDtsLst: { cortOfcCd: cd, csNo: caseNo } }) });
      if (r.status !== 200) { if (!again) { dCookie = ''; await new Promise((ok) => setTimeout(ok, 3000)); return askDates(cd, caseNo, true); } return { err: `HTTP ${r.status}` }; }
      const j = await r.json(); if (j?.data?.ipcheck === false) return { bad: 'ipcheck false' };
      /* 받은 김에 원문도 남긴다 — 물건 상세 입찰진행내역이 이 파일로 회차를 채운다(법원은 유찰 뒤 다음 공고 전까지 물건 상세를 비워 둔다, 2026-12-20 사용자 '검암동 유찰 진행 내용이 없어') */
      if ((j?.data?.dlt_dxdyDtsLst || []).length && !process.env.DRY) await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/court-thumb/doc/${cd}/${caseNo}/dxdy.json`, { method: 'POST', headers: { apikey: process.env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${process.env.SUPABASE_SECRET_KEY}`, 'Content-Type': 'application/json', 'x-upsert': 'true', 'Cache-Control': 'max-age=2592000' }, body: JSON.stringify(j), signal: AbortSignal.timeout(20000) }).catch(() => null);
      return { rows: (j?.data?.dlt_dxdyDtsLst || []).map((x) => [Number(x.dspslGdsSeq) || 1, String(x.dxdyTime || ''), String(x.auctnDxdyKndNm || ''), String(x.tsLwsDspslPrc || ''), String(x.dxdyRslt || '')]) };
    } catch (e) { return { err: String(e && e.message || e).slice(0, 80) }; }
  };
  let dErrRun = 0;
  /* 도는 중 기록(2026-12-19 #34 가 중간에 죽어 기록이 하나도 없었다) — 법원 하나 끝날 때마다 */
  const nxLogId = `courtItems-nx-${new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace(/[-:T]/g, '')}${LSUF}`;
  const nxLog = async (done) => { try { await sbPut([{ collection: 'jobLog', id: nxLogId, payload: { ok: true, job: 'courtItems', label: done ? '유찰→예정' : '유찰→예정(도는 중)', running: !done, endedAt: Date.now(), lines: lines.slice(-60), text: lines[lines.length - 1] || '' } }]); } catch { /* 기록 실패 */ } };   // 잇달아 실패한 수 — 한 건 실패는 넘기고, 10건 잇달아면 막힘으로 보고 멈춤
  /* 법원이 물건 줄에는 '동부지원'이라 적어 준다 — 우리 문서 이름은 '부산동부지원'. 이름이 달라 다음 기일을 받고도 넣을 문서를 못 찾았다(2026-12-19 사용자 '82건', 전국에서 이 법원만 다름) */
  const docCourt = (c) => (c === '동부지원' ? '부산동부지원' : c);
  const cntOdd = (o) => !!(o && o.d && o.n == null && o.x && o.x.appr && o.min < o.x.appr * 0.6 ** (Number(o.x.fails) || 0));   // 최저가가 유찰 횟수보다 많이 내려간 것 — 횟수를 기일내역으로 한 번 확인
  const savedCourts = Object.keys(counts);   // 이번에 목록을 새로 저장한 법원 — 물을 사건이 없어도 예정 물건을 다시 맞춘다
  if ((YU.length || GONE.size || savedCourts.length) && !process.env.NX_OFF) {
    try { await page.goto('https://www.courtauction.go.kr/pgj/index.on?w2xPath=/pgj/ui/pgj100/PGJ159M00.xml', { waitUntil: 'domcontentloaded', timeout: 60000 }); await page.waitForTimeout(5000); } catch { /* 다음에 */ }   // 경매사건검색 화면에서 묻는다
    const byCourt = new Map(); YU.filter((x) => nxIn(docCourt(x.court))).forEach((x) => { const c = docCourt(x.court); const k = `${x.case}|${x.pn || 1}`; const m = byCourt.get(c) || new Map(); if (!m.has(k)) m.set(k, x); byCourt.set(c, m); });
    for (const c of [...GONE.keys(), ...savedCourts]) if (nxIn(c) && !byCourt.has(c)) byCourt.set(c, new Map());   // 유찰은 없어도 사라진 물건이 있으면
    let lastRest = Date.now();
    const NX_FIRST = (process.env.NX_FIRST || '').split(',').map((t) => t.trim()).filter(Boolean);   // 먼저 볼 법원(2026-12-19 사용자 — 부천 유찰 뒤 예정이 바로 필요)
    const seenAt = new Map(); try { const r = await sb('cache_docs?select=id,at:payload->>at&collection=eq.courtNext', { method: 'GET' }); for (const d of await r.json()) seenAt.set(d.id, String(d.at || '')); } catch { /* 순서만 못 정함 */ }
    const nxList = [...byCourt].sort(([a], [b]) => ((NX_FIRST.includes(b) ? 1 : 0) - (NX_FIRST.includes(a) ? 1 : 0)) || (seenAt.get(a) || '').localeCompare(seenAt.get(b) || ''));   // 본 지 오래된 법원부터 — 하루 한도에 걸려도 같은 법원만 밀리지 않게(2026-12-19)
    for (const [court, m] of nxList) {
      let memo = {};
      try {
        const readMemo = async (c) => { const r = await sb(`cache_docs?select=payload&collection=eq.courtNext&id=eq.${encodeURIComponent(c)}`, { method: 'GET' }); const a = await r.json(); if (!Array.isArray(a)) throw new Error('기억 응답이 목록이 아님'); return (a[0] && a[0].payload && a[0].payload.rows) || {}; };
        memo = await readMemo(court); if (court === '부산동부지원' && !Object.keys(memo).length) memo = await readMemo('동부지원');   // 예전 이름으로 적힌 기억을 한 번 옮긴다
      } catch (e) { log(`  ${court} 다음 기일 기억 읽기 실패 — 이번엔 그대로 둠 ${String(e.message || e).slice(0, 80)}`); continue; }   // 빈 기억으로 덮으면 예정 물건이 지워진다
      /* 목록에서 기일 전에 사라진 물건(변경 · 연기 · 정지 · 취하 …) — 진행 외로 상태를 확인한다 */
      (GONE.get(court) || []).forEach((x) => { const k = `${x.case}|${x.pn || 1}`; if (!m.has(k)) { m.set(k, x); GONE_K.add(`${court}|${k}`); } });
      /* 이번 결과의 유찰 + 기억에 있는데 아직 다음 기일을 못 찾은 유찰(결과 화면은 1주만 보여 주고, 다음 기일은 유찰 뒤 몇 주 지나 잡힌다) */
      Object.entries(memo).forEach(([k, v]) => { if (!m.has(k) && v && v.x && (!v.d || cntOdd(v))) m.set(k, v.x); });
      const cases = new Map(); for (const [k, x] of m) { const o = memo[k]; const recheck = !o || (o.d && o.d < today0) || cntOdd(o) || (!o.d && ((process.env.NX_ONLY && o.t !== today0) || !o.t || o.t < new Date(Date.now() + 9 * 3600e3 - 3 * 864e5).toISOString().slice(0, 10))); /* 다음기일만 실행은 기일 못 찾은 것 모두 다시(요약 화면만 보던 때 '없음'으로 적힌 것) */ if (recheck) { const c = cases.get(x.case) || []; c.push([k, x]); cases.set(x.case, c); } }
      for (const [caseNo, list] of cases) {
        if (nxStop || nxAsk >= NX_MAX || nxLate()) break;   // 실행 한도(6시간) 앞에서 스스로 끝낸다 — 12-24 한 줄이 다른 줄 몫까지 받아 01:00~07:01 에 끊겼고, 뒤 법원 예정 맞추기 · 사진 · 서류가 안 이어졌다
        if (Date.now() - lastRest > 10 * 60 * 1000) { await page.waitForTimeout(90 * 1000); lastRest = Date.now(); }
        const cd = String(list[0][1].id || '').slice(0, 7);
        nxAsk += 1; let dd = await askDates(cd, csNoOf(caseNo));   /* 법원 꼴 사건번호(2022타경41995 → 20220130041995) — 글자 그대로 넘겨 HTTP 500 이었다(2026-12-19) */ await page.waitForTimeout(4000);   /* 12-19 — 2.5초 간격으로 5시간(약 6천 번) 묻고 실행기 IP 가 막힘 → 4초 */
        for (let w = 1; dd.bad && w <= 24; w += 1) { log(`  법원 막힘(${dd.bad}) — 5분 쉬고 다시 · ${w}번째 · ${court} ${caseNo}`); await nxLog(false); await page.waitForTimeout(300000); dCookie = ''; dd = await askDates(cd, csNoOf(caseNo)); }   /* 규칙(12-18 사용자) — 끊기면 5분 쉬고 다시, 묻지도 멈추지도 않는다. 2시간 넘게 막히면 그때 멈춤 */
        if (dd.bad) { nxStop = `${court} ${caseNo} — ${dd.bad}`; break; }
        if (dd.err) { dErrRun += 1; if (dErrRun >= 10) { nxStop = `${court} ${caseNo} — 잇달아 10건 실패(${dd.err})`; break; } continue; }   // 그 사건만 넘김(기억에 안 적어 다음에 다시)
        dErrRun = 0;
        /* 물건마다 오늘 뒤 결과 없는 매각기일 중 가장 이른 것 */
        const bySeq = new Map(); (dd.rows || []).forEach(([sq, tm, knd, pr, rs]) => { const m = /^(\d{4})\.(\d{2})\.(\d{2})/.exec(tm); if (!m || knd !== '매각기일' || rs) return; const d = `${m[1]}-${m[2]}-${m[3]}`; if (d <= today0) return; const o = bySeq.get(sq); if (!o || d < o.d) bySeq.set(sq, { d, mn: Number(pr.replace(/[^0-9]/g, '')) || 0 }); });
        /* 유찰 횟수는 기일내역에서 센다 — 법원 목록의 유찰 수가 틀린 물건이 있다(부산 2025타경623 물건 7, 목록 3회 · 기일내역 7회, 2026-12-19) */
        const cnt = new Map(); (dd.rows || []).forEach(([sq, , knd, , rs]) => { if (knd === '매각기일' && /유찰/.test(rs)) cnt.set(sq, (cnt.get(sq) || 0) + 1); });
        let a = { g: [], hist: {} };
        if (list.some(([k, x]) => !bySeq.has(Number(x.pn) || 1) && (GONE_K.has(`${court}|${k}`) || (memo[k] && memo[k].off)))) {   // 기일 없이 사라진 물건만 상태(변경 · 정지 · 취하 …)를 요약에서
          nxAsk += 1; a = await askCase(cd, csNoOf(caseNo)); await page.waitForTimeout(2500);
          if (a.bad) { nxStop = `${court} ${caseNo} — ${a.bad}`; break; }
        }
        if (process.env.NX_DEBUG) log(`  사건 ${caseNo} → ${JSON.stringify([...bySeq])}`);
        const full = new Map((a.g || []).map((g) => [g[0], g]));
        for (const [k, x] of list) {
          const g = bySeq.get(Number(x.pn) || 1); const ok = g && g.d > today0;
          const gone = GONE_K.has(`${court}|${k}`) || (memo[k] && memo[k].off);
          const off = !ok && gone ? offName(full.get(Number(x.pn) || 1) || [], (a.hist || {})[Number(x.pn) || 1]) : '';
          memo[k] = { d: ok ? g.d : '', min: ok ? g.mn : 0, n: cnt.get(Number(x.pn) || 1) || null, t: today0, off, x: { ...x, result: undefined, sold: undefined } };
          if (ok) nxNew += 1; if (off) nxOff += 1;
        }
      }
      /* 기억 정리 — 35일 넘은 확인 · 지난 기일은 버림(다음 기일은 유찰 뒤 몇 주 지나 잡힌다) */
      const keep = {}; Object.entries(memo).forEach(([k, v]) => { if ((v.d && v.d >= today0) || (!v.d && v.t >= new Date(Date.now() + 9 * 3600e3 - 35 * 864e5).toISOString().slice(0, 10))) keep[k] = v; });
      if (!process.env.DRY) { try { await sbPut([{ collection: 'courtNext', id: court, payload: { court, at: new Date().toISOString(), rows: keep } }]); } catch (e) { log(`다음 기일 기억 저장 실패 ${court} ${String(e.message || e).slice(0, 80)}`); } }
      /* 그 법원 문서에 예정 물건으로 더한다(목록에 이미 있으면 그대로) */
      const add = [...Object.values(keep).filter((v) => v.d && v.d >= today0).map((v) => ({ ...v.x, date: v.d, min: v.min || v.x.min, fails: v.n || Number(v.x.fails) || 0, fx: 1, sched: true, nx: true })),   /* 결과 줄 fails 는 그 유찰까지 센 수라 +1 하지 않는다(12-19 — 30498 49% 인데 3회로 나옴) */
        /* 진행 외 — 기일 없이 상태 이름(유찰 뒤 기일 미정 · 변경 · 정지 · 취하 …). 화면은 '진행외' 칩에서만 */
        ...Object.values(keep).filter((v) => !v.d).map((v) => ({ ...v.x, fails: v.n || Number(v.x.fails) || 0, date: '', sched: false, nx: true, off: v.off || '유찰(기일 미정)' }))];
      if (add.length && !process.env.DRY) {
        try {
          const r = await sb(`cache_docs?select=payload&collection=eq.${COL}&id=eq.${encodeURIComponent(court)}`, { method: 'GET' }); const d = (await r.json())[0];
          if (d && d.payload) { const have = new Set((d.payload.rows || []).filter((y) => !y.nx).map((y) => `${y.case}|${y.pn || 1}`)); const rows2 = [...(d.payload.rows || []).filter((y) => !y.nx).map((y) => { const v = keep[`${y.case}|${y.pn || 1}`]; return v && v.n && v.d === y.date && v.n !== y.fails ? { ...y, fails: v.n } : y; }), ...add.filter((y) => !have.has(`${y.case}|${y.pn || 1}`) )];
            await sbPut([{ id: court, payload: { ...d.payload, rows: rows2, n: rows2.length, nx: add.length } }]); }
        } catch (e) { log(`다음 기일 더하기 실패 ${court} ${String(e.message || e).slice(0, 80)}`); }
      } else if (process.env.DRY) log(`(시험) ${court} 다음 기일 예정 ${add.length}건`);
      log(`  ${court} — 지금까지 사건 ${nxAsk.toLocaleString()}건 · 예정 ${nxNew.toLocaleString()}건`); await nxLog(false);   // 한도 · 막힘으로 더 묻지 않아도 남은 법원의 예정 물건은 기억으로 다시 맞춘다(2026-12-19, 전엔 여기서 끝나 뒤 법원의 예정 물건이 빠졌다)
    }
    log(`다음 기일 · 진행 외 — 사건 ${nxAsk.toLocaleString()}건 조회 · 다음 매각기일 잡힌 물건 ${nxNew.toLocaleString()}건 · 진행 외 상태 ${nxOff.toLocaleString()}건${nxStop ? ` · 멈춤: ${nxStop}` : nxAsk >= NX_MAX ? ' · 오늘 한도까지(남은 건 다음 날)' : nxLate() ? ' · 실행 시간 한도 앞에서 멈춤(남은 건 다음 날)' : ''}`); await nxLog(true);
  }
  await browser.close();
  // 매각결과는 그날 기준 2년치만(2026-12-14 사용자, 마이 자료와 같은 규칙) — 넘은 달 문서는 지우고, 경계 달은 넘은 날짜 줄만 뺀다
  let pruned = 0;
  try {
    const now = new Date(Date.now() + 9 * 3600e3); const cut = new Date(now); cut.setUTCFullYear(cut.getUTCFullYear() - 2);
    const cutDay = cut.toISOString().slice(0, 10); const cutMo = cutDay.slice(0, 7);
    if (!process.env.DRY) {
      const r = await sb(`cache_docs?collection=eq.courtResults&payload->>month=lt.${cutMo}`, { method: 'DELETE', headers: { Prefer: 'count=exact,return=minimal' } });
      pruned = Number((r.headers.get('content-range') || '').split('/')[1]) || 0;
      const edge = await (await sb(`cache_docs?select=id,payload&collection=eq.courtResults&payload->>month=eq.${cutMo}`, { method: 'GET' })).json().catch(() => []);
      for (const d of Array.isArray(edge) ? edge : []) {
        const rows = (d.payload && d.payload.rows) || []; const keep = rows.filter((x) => String(x.date || '') >= cutDay);
        if (keep.length !== rows.length) await sbPut([{ collection: 'courtResults', id: d.id, payload: { ...d.payload, rows: keep } }]);
      }
    }
    if (pruned) log(`매각결과 2년 넘은 달 ${pruned}개 문서 지움(${cutDay} 전)`);
  } catch (e) { log(`매각결과 2년 정리 실패 — ${String(e.message || e).slice(0, 120)}`); }
  const mins = Math.round((Date.now() - t0) / 6000) / 10;
  if (dosiStop) log(`도생 확인 멈춤 — ${dosiStop}(남은 건 다음 실행)`);
  if (dosiAsk || dosiOld) log(`도생 확인 — 대장 물음 ${dosiAsk.toLocaleString()}번 · 도생 ${dosiYes.toLocaleString()}곳 · 어제 것 다시 씀 ${dosiOld.toLocaleString()}건${dosiErr ? ` · 대장 오류 ${dosiErr.toLocaleString()}건(다음 날 다시) — ${DOSI_ERRS.join(' | ')}` : ''}${dosiAsk >= DOSI_MAX ? ' · 오늘 한도까지 — 남은 건 다음 날' : ''}`);
  if (geoN) log(`좌표 없는 물건 ${geoN.toLocaleString()}건 중 위치 찾음 ${geoOk.toLocaleString()}건(어제 것 다시 씀 ${geoOld.toLocaleString()}건 · 주소정보누리집 ${grHit.toLocaleString()}건 · 새로 ${(geoOk - geoOld).toLocaleString()}건)${geoOff ? ' · 위치 찾기 중간에 멈춤(시간 · 실패 한도)' : ''}`);
  log(`끝 — ${Object.keys(counts).length}/${list.length}곳 · 검색 물건 ${total.toLocaleString()}건 · 결과 ${results.toLocaleString()}건 · ${mins}분${skipped.length ? ` · 건너뜀 ${skipped.join(', ')}` : ''}${stopped ? ` · 멈춤: ${stopped}` : ''}`);
  const stamp = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const payload = { ok: !stopped, job: 'courtItems', label: LANES > 1 ? `법원 진행 물건 ${LANE + 1}번 줄` : '법원 진행 물건', lane: LANES > 1 ? LANE + 1 : 0, lanes: LANES, startedAt: t0, endedAt: Date.now(), err: stopped, lines, stat: { courts: counts, total, results, skipped } };
  try { await sbPut([{ collection: 'jobLog', id: `courtItems-${stamp}${LSUF}`, payload }, ...(LANES > 1 ? [] : [{ id: '_state', payload: { at: new Date().toISOString(), counts, total, results, stopped } }])]); } catch (e) { console.log('기록 실패', e.message); }
  if (stopped) process.exitCode = 1;
};
main().catch(async (e) => { console.error(e); try { await sbPut([{ collection: 'jobLog', id: `courtItems-err-${new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace(/[-:T]/g, '')}${LSUF}`, payload: { ok: false, job: 'courtItems', lane: LANES > 1 ? LANE + 1 : 0, lanes: LANES, label: `법원 진행 물건${LANES > 1 ? ` ${LANE + 1}번 줄` : ''} — 실패`, err: String((e && e.stack) || e).slice(0, 600), lines: lines.slice(-40), text: `실패 — ${String((e && e.message) || e).slice(0, 160)}` } }]); } catch { /* 기록 실패 */ } process.exit(1); });   // 죽어도 까닭을 남긴다(2026-12-19 #34)
