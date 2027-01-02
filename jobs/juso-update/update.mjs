/* 주소 변동분(2026-12-17) — 주소기반산업지원서비스 '변동자료 연계'(http://update.juso.go.kr/updateInfo.do)로
   도로명주소 한글(100001) · 도로명주소 출입구정보(200001) 일변동을 받아, 스토리지 geo-road 의 법정동 묶음
   { o: 기준, j: { '본번-부번' | '산본번': [위도차, 경도차] }, r: { 도로명: [[본번, 부번, 위도차, 경도차]] } }(1e5 단위)에 신규 · 수정 · 폐지를 더한다.
   · 받는 법(공식 JAVA 클라이언트 ADSClient-1.1 · 가이드): POST, 인자는 주소줄 — cntc_cd · app_key · date_gb(D) · retry_in(Y) · req_dt · req_dt2.
     날짜를 비우면 '지난번 받은 뒤부터 지금까지(최대 10일)', 기간을 주면 그 기간(10일 이내).
     응답 머리 total_count · err_code(P0000 정상 · P1000 이미 반영 · E1001 아직 파일 없음 · 그 밖 E 는 오류), 본문은 파일마다 100바이트 정보 + 파일 바이트.
   · 좌표는 출입구 파일(UTM-K)에서만 — 출입구가 없고 기존 묶음에도 없는 주소는 넣지 않는다(추정 안 함).
   · 폐지(63)는 도로명주소 파일 기준으로만 지운다 — 출입구 하나 폐지만으로 건물을 지우지 않는다.
   · 승인키는 JUSO_UPDATE_KEY(GitHub 시크릿) 하나, 기록 · 로그에 찍지 않는다. 막히면(HTTP · 승인 · IP) jobLog 에 이유를 남기고 멈춘다. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';

const KEY = process.env.JUSO_UPDATE_KEY || '';
const SB = process.env.SUPABASE_URL || '';
const SBKEY = process.env.SUPABASE_SECRET_KEY || '';
const DRY = !!process.env.DRY;   // 받기 · 풀기 · 셈만, 스토리지에 쓰지 않음
const CNTC_NAME = { 100001: '도로명주소', 200001: '출입구' };   // 보고 글엔 번호 말고 이름(화면이 번호에 쉼표를 붙임, 12-18)
const CODES = String(process.env.CNTC || '100001,200001').split(',').map((s) => s.trim()).filter(Boolean);
const t0 = Date.now();
const kst = (ms = Date.now()) => new Date(ms + 9 * 3600e3).toISOString();
const LOG_ID = `jusoUpdate-${kst().slice(0, 10)}`;
const hide = (s) => (KEY ? String(s).split(KEY).join('***') : String(s));
const LINES = [];
const stat = { files: 0, rows: 0, newAddr: 0, modAddr: 0, delAddr: 0, entSet: 0, noCoord: 0, badCoord: 0, dongs: 0, newDongs: 0, codes: {} };

const upsertDoc = (collection, id, payload) => fetch(`${SB}/rest/v1/cache_docs`, { method: 'POST', headers: { apikey: SBKEY, Authorization: `Bearer ${SBKEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
  body: JSON.stringify({ collection, id, saved_at: Date.now(), updated_at: new Date().toISOString(), payload }), signal: AbortSignal.timeout(60000) }).catch(() => null);
const putLog = (done, ok, err = '') => upsertDoc('jobLog', LOG_ID, { ok, job: 'jusoUpdate', label: done ? '주소 변동분' : '주소 변동분(도는 중)', running: !done, dry: DRY, startedAt: t0, endedAt: Date.now(), err: hide(err), lines: LINES.slice(-80), stat });
const log = (text) => { const t = hide(text); console.log(t); LINES.push(`${kst().slice(11, 16)} ${t}`); };
class Stop extends Error {}

/* ===== 날짜 — 늘 기간으로 묻는다(10일씩 나눔). FROM 이 있으면 그것, 없으면 지난번 반영한 마지막 날 다음 날부터,
   그것도 없으면 2026-12-01(처음 묶음이 2026-11판). 끝은 TO 또는 어제(한국). 반영한 마지막 날은 cache_docs jusoUpdate/state ===== */
const BASE_FROM = '20261201';
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
const D = (s) => new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}T00:00:00Z`);
const getState = async () => { try { const r = await fetch(`${SB}/rest/v1/cache_docs?select=payload&collection=eq.jusoUpdate&id=eq.state`, { headers: { apikey: SBKEY, Authorization: `Bearer ${SBKEY}` }, signal: AbortSignal.timeout(30000) }); return ((await r.json())[0] || {}).payload || null; } catch { return null; } };
const ranges = (state) => {
  let from = String(process.env.FROM || '').trim();
  if (!/^\d{8}$/.test(from)) from = state && /^\d{8}$/.test(state.last || '') ? ymd(new Date(D(state.last).getTime() + 864e5)) : BASE_FROM;
  const yest = ymd(new Date(Date.now() + 9 * 3600e3 - 864e5));
  const to = /^\d{8}$/.test(String(process.env.TO || '').trim()) ? String(process.env.TO).trim() : yest;
  const out = []; for (let a = D(from); a <= D(to); a = new Date(a.getTime() + 10 * 864e5)) { const b = new Date(Math.min(a.getTime() + 9 * 864e5, D(to).getTime())); out.push([ymd(a), ymd(b)]); }
  return out;
};

/* ===== 받기 ===== */
const OK_CODES = new Set(['P0000', 'P1000', 'E1001']);
const SKIP = new Set();   // 승인 안 된 자료 종류(E1008)
const fetchFiles = async (cntc, from, to) => {
  const q = new URLSearchParams({ cntc_cd: cntc, app_key: KEY, date_gb: 'D', retry_in: 'Y', req_dt: from, req_dt2: to });
  let r;
  /* 연결 자체가 안 될 때(연결 시간 초과 등)만 3분 쉬고 두 번 더 — 12-27 · 12-28 09:00 이틀 연속 연결 시간 초과로 멈춤. 응답이 온 뒤의 오류는 다시 두드리지 않는다 */
  const CONN = new Set(['UND_ERR_CONNECT_TIMEOUT', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND']);
  /* 12-29 원인 찾기 — 사흘째 GitHub 실행기에서만 연결 시간 초과(맥은 0.04초). 80 포트가 안 되면 곧바로 443(https)도 해 보고 어느 쪽이 됐는지 남긴다 */
  const stop = (e) => new Stop(`주소 서버에 닿지 않음(${CNTC_NAME[cntc] || cntc}${from ? ` ${from}~${to}` : ''}) — ${hide(e && (e.cause?.code || e.cause?.message || e.message) || e)}`);
  for (let n = 1; ; n += 1) {
    let last = null;
    for (const sch of ['http', 'https']) {
      try { r = await fetch(`${sch}://update.juso.go.kr/updateInfo.do?${q}`, { method: 'POST', signal: AbortSignal.timeout(1200000) }); if (sch === 'https' || n > 1) log(`주소 서버 연결됨 — ${sch} · ${n}번째`); break; }   // 본문(파일)까지 20분
      catch (e) { last = e; const code = e && e.cause && e.cause.code; if (!CONN.has(code)) throw stop(e); log(`주소 서버 연결 안 됨(${sch} · ${code})`); }
    }
    if (r) break;
    if (n >= 3) throw stop(last);
    log(`3분 쉬고 다시(${n}/2)`); await new Promise((res) => setTimeout(res, 180000));
  }
  const h = (k) => String(r.headers.get(k) || '').split(',')[0].trim();   // 서버가 같은 머리를 두 번 보내면 fetch 가 'P0000, P0000' 으로 잇는다
  const err = h('err_code').trim(); const total = Number(h('total_count') || 0);
  const tag = `${CNTC_NAME[cntc] || cntc}${from ? ` ${from}~${to}` : ' 날짜 없이'}`;
  if (r.status !== 200) { const body = (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 120); throw new Stop(`${tag} HTTP ${r.status}${err ? ` · ${err}` : ''}${body ? ` · ${body}` : ''}`); }
  log(`${tag} — 응답 ${err || '코드 없음'} · 승인 ${h('approval_yn') || '?'} · 파일 ${total}개(일반 ${h('normal_count') || 0} · 재반영 ${h('retry_count') || 0})`);
  if (err === 'E1008') { log(`${tag} — 이 키에 승인 안 된 자료 종류, 이 자료만 건너뜀`); SKIP.add(cntc); return []; }
  if (err && !OK_CODES.has(err)) throw new Stop(`${tag} 응답 ${err}${({ E0001: ' 승인키 없음', E0002: ' 미승인 키', E0003: ' 없는 키', E0004: ' 연계 신청 필요', E1002: ' 자료 종류 없음', E1004: ' 기간 10일 넘음', E1006: ' 일/월 구분 없음', E1007: ' 날짜 형식', E1008: ' 승인 안 된 자료 종류' })[err] || ''}`);
  await putLog(false, true);
  const tb = Date.now(); let buf;
  try { buf = Buffer.from(await r.arrayBuffer()); } catch (e) { throw new Stop(`${tag} 파일 받는 중 끊김 — ${hide(e && (e.cause?.code || e.name || e.message) || e)}`); }
  log(`${tag} — 본문 ${(buf.length / 1e6).toFixed(1)}MB · ${Math.round((Date.now() - tb) / 1000)}초`);
  const files = []; let at = 0;
  for (let i = 0; i < total; i += 1) {
    if (at + 100 > buf.length) throw new Stop(`${tag} 본문이 짧음(${i + 1}번째 파일 정보 없음, ${buf.length}바이트)`);
    const m = buf.subarray(at, at + 100).toString('latin1'); at += 100;
    const f = { date: m.slice(2, 10), name: m.slice(10, 60).trim(), size: Number(m.slice(60, 70)), res: m.slice(70, 75), cntc: m.slice(75, 81), retry: m.slice(81, 82) };
    if (!Number.isFinite(f.size) || f.size < 0) throw new Stop(`${tag} 파일 정보 읽기 실패(${i + 1}번째)`);
    f.data = buf.subarray(at, at + f.size); at += f.size;
    log(`  ${f.date} ${f.name || '(이름 없음)'} ${f.size.toLocaleString()}바이트 · ${f.res}${f.retry === 'Y' ? ' · 재반영' : ''}`);
    if (f.name && f.size > 0) files.push(f);
  }
  return files;
};

/* ===== 풀기 · 글자 ===== */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'juso-'));
const decode = (b) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('euc-kr').decode(b); } };
const unpack = (f) => {
  const dir = fs.mkdtempSync(path.join(TMP, 'f-')); const fp = path.join(dir, path.basename(f.name)); fs.writeFileSync(fp, f.data);
  if (/\.zip$/i.test(f.name)) { execFileSync('unzip', ['-o', '-q', fp, '-d', path.join(dir, 'x')]); const xs = fs.readdirSync(path.join(dir, 'x')).filter((n) => /\.txt$/i.test(n)).sort(); return xs.map((n) => ({ name: n, text: decode(fs.readFileSync(path.join(dir, 'x', n))) })); }
  return /\.txt$/i.test(f.name) ? [{ name: f.name, text: decode(f.data) }] : [];
};

/* ===== UTM-K(EPSG:5179) → 위경도 — 처음 묶음 만들 때와 같은 식 ===== */
const A = 6378137.0; const F = 1 / 298.257222101; const K0 = 0.9996; const LAT0 = 38 * Math.PI / 180; const LON0 = 127.5 * Math.PI / 180; const X0 = 1000000.0; const Y0 = 2000000.0;
const E2 = F * (2 - F); const EP2 = E2 / (1 - E2);
const Mf = (p) => A * ((1 - E2 / 4 - 3 * E2 ** 2 / 64 - 5 * E2 ** 3 / 256) * p - (3 * E2 / 8 + 3 * E2 ** 2 / 32 + 45 * E2 ** 3 / 1024) * Math.sin(2 * p) + (15 * E2 ** 2 / 256 + 45 * E2 ** 3 / 1024) * Math.sin(4 * p) - (35 * E2 ** 3 / 3072) * Math.sin(6 * p));
const M0 = Mf(LAT0);
const inv = (x, y) => {
  const mu = (M0 + (y - Y0) / K0) / (A * (1 - E2 / 4 - 3 * E2 ** 2 / 64 - 5 * E2 ** 3 / 256));
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu) + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const c1 = EP2 * Math.cos(p1) ** 2; const t1 = Math.tan(p1) ** 2; const n1 = A / Math.sqrt(1 - E2 * Math.sin(p1) ** 2); const r1 = A * (1 - E2) / (1 - E2 * Math.sin(p1) ** 2) ** 1.5;
  const d = (x - X0) / (n1 * K0);
  const lat = p1 - (n1 * Math.tan(p1) / r1) * (d ** 2 / 2 - (5 + 3 * t1 + 10 * c1 - 4 * c1 ** 2 - 9 * EP2) * d ** 4 / 24 + (61 + 90 * t1 + 298 * c1 + 45 * t1 ** 2 - 252 * EP2 - 3 * c1 ** 2) * d ** 6 / 720);
  const lon = LON0 + (d - (1 + 2 * t1 + c1) * d ** 3 / 6 + (5 - 2 * c1 + 28 * t1 - 3 * c1 ** 2 + 8 * EP2 + 24 * t1 ** 2) * d ** 5 / 120) / Math.cos(p1);
  return [Math.round(lat * 180 / Math.PI * 1e5), Math.round(lon * 180 / Math.PI * 1e5)];
};

/* ===== 동 묶음(스토리지 geo-road) ===== */
const DOCS = new Map(); const DIRTY = new Set(); let IDX = null; let idxDirty = false;
const store = (name, init = {}) => fetch(`${SB}/storage/v1/object/geo-road/${name}`, { signal: AbortSignal.timeout(60000), ...init, headers: { apikey: SBKEY, Authorization: `Bearer ${SBKEY}`, ...(init.headers || {}) } });
const getGz = async (name) => {
  for (let i = 0; i < 3; i += 1) {
    const r = await store(name).catch(() => null);
    if (r && r.ok) return JSON.parse(zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString('utf8'));
    if (r && (r.status === 404 || r.status === 400)) { const t = await r.text().catch(() => ''); if (/not.?found/i.test(t)) return null; }
    await new Promise((s) => setTimeout(s, 1500 * (i + 1)));
  }
  throw new Stop(`스토리지 geo-road/${name} 읽기 실패`);
};
const doc = async (bj) => {
  if (!DOCS.has(bj)) {
    const d = await getGz(`${bj}.json.gz`); const o = d ? d.o : [0, 0];
    const J = new Map(Object.entries((d && d.j) || {}).map(([k, v]) => [k, [o[0] + v[0], o[1] + v[1]]]));
    const R = new Map(Object.entries((d && d.r) || {}).map(([k, l]) => [k, l.map((t) => [t[0], t[1], o[0] + t[2], o[1] + t[3]])]));
    DOCS.set(bj, { J, R, isNew: !d });
  }
  return DOCS.get(bj);
};
const markIdx = async (bj, name) => {
  const d = DOCS.get(bj); if (!d || !d.isNew) return;
  if (!IDX) IDX = (await getGz('_idx.json.gz')) || {};
  if (!IDX[bj]) { IDX[bj] = name; idxDirty = true; stat.newDongs += 1; }
};
const rFind = (d, rk, bon, bu) => (d.R.get(rk) || []).find((t) => t[0] === bon && t[1] === bu);
const rSet = (d, rk, bon, bu, c) => { const l = d.R.get(rk) || []; const t = l.find((u) => u[0] === bon && u[1] === bu); if (t) { if (t[2] === c[0] && t[3] === c[1]) return false; t[2] = c[0]; t[3] = c[1]; } else l.push([bon, bu, c[0], c[1]]); d.R.set(rk, l); return true; };
const rDel = (d, rk, bon, bu) => { const l = d.R.get(rk) || []; const i = l.findIndex((u) => u[0] === bon && u[1] === bu); if (i < 0) return null; const [t] = l.splice(i, 1); if (l.length) d.R.set(rk, l); else d.R.delete(rk); return [t[2], t[3]]; };
const jKey = (san, bun, ho) => { const b = Number(bun); const h = Number(ho || 0); return Number.isFinite(b) && b > 0 ? `${san === '1' ? '산' : ''}${b}${h ? `-${h}` : ''}` : ''; };
const rKey = (und, road) => `${und === '1' ? '지하 ' : ''}${road}`;
const num = (s) => Number(String(s || '0').trim() || 0);

/* ===== 한 날짜 적용 — 출입구 먼저(좌표), 그다음 도로명주소 · 관련지번 ===== */
const ENT = new Map();   // 도로명관리번호 → [위도, 경도](1e5) — 이번 실행에서 본 출입구
const MGC = new Map();   // 도로명관리번호 → 좌표(도로명주소 줄에서 정해진 것, 관련지번용)
const fieldsOf = (text) => text.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split('|'));
const fit = (rows, n) => (rows.length && rows[0].length === n + 1 && rows.every((p) => p[n] === '') ? rows.map((p) => p.slice(0, n)) : rows);   // 줄 끝 구분자 하나는 허용
const applyEnt = async (rows) => {
  for (const p of rows) {
    const [mg, bj, sd, sg, emd, ri, , road, und, bon, bu, , , why, , , , x, y] = p; stat.codes[`출입구 ${why}`] = (stat.codes[`출입구 ${why}`] || 0) + 1;
    if (why === '63') continue;   // 출입구 하나의 폐지 — 건물은 도로명주소 폐지로만 지운다
    const c = inv(Number(x), Number(y));
    if (!Number.isFinite(c[0]) || c[0] < 3250000 || c[0] > 3900000 || c[1] < 12400000 || c[1] > 13200000) { stat.badCoord += 1; continue; }
    if (ENT.has(mg)) continue;   // 건물마다 첫 출입구 하나(처음 묶음과 같게)
    ENT.set(mg, c);
    const d = await doc(bj); if (rSet(d, rKey(und, road), num(bon), num(bu), c)) { DIRTY.add(bj); stat.entSet += 1; }
    await markIdx(bj, [sd, sg, emd, ri].join('|'));
  }
};
const applyAddr = async (rows) => {
  for (const p of rows) {
    const [mg, bj, sd, sg, emd, ri, san, bun, ho, , road, und, bon, bu] = p; const why = p[20]; stat.codes[`주소 ${why}`] = (stat.codes[`주소 ${why}`] || 0) + 1;
    const d = await doc(bj); const rk = rKey(und, road); const jk = jKey(san, bun, ho);
    if (why === '63') {
      const c = rDel(d, rk, num(bon), num(bu)); MGC.set(mg, c || null);
      if (c) { DIRTY.add(bj); stat.delAddr += 1; const v = jk && d.J.get(jk); if (v && v[0] === c[0] && v[1] === c[1]) d.J.delete(jk); }
      continue;
    }
    const old = rFind(d, rk, num(bon), num(bu));
    const c = ENT.get(mg) || (old ? [old[2], old[3]] : null);
    if (!c) { stat.noCoord += 1; continue; }
    MGC.set(mg, c);
    let ch = rSet(d, rk, num(bon), num(bu), c);
    if (jk) { const v = d.J.get(jk); if (!v || (why === '34' && (v[0] !== c[0] || v[1] !== c[1]))) { d.J.set(jk, c); ch = true; } }
    if (ch) DIRTY.add(bj);
    if (why === '31') stat.newAddr += 1; else stat.modAddr += 1;   // 이동사유 31 신규 · 34 수정(좌표를 넣은 것만 셈)
    await markIdx(bj, [sd, sg, emd, ri].join('|'));
  }
};
const applyRel = async (rows) => {
  for (const p of rows) {
    const [mg, bj, sd, sg, emd, ri, san, bun, ho] = p; const why = p[13]; stat.codes[`관련지번 ${why}`] = (stat.codes[`관련지번 ${why}`] || 0) + 1;
    const jk = jKey(san, bun, ho); if (!jk) continue;
    const c = MGC.has(mg) ? MGC.get(mg) : (ENT.get(mg) || null);
    const d = await doc(bj);
    if (why === '63') { const v = d.J.get(jk); if (c && v && v[0] === c[0] && v[1] === c[1]) { d.J.delete(jk); DIRTY.add(bj); } continue; }
    if (!c) { stat.noCoord += 1; continue; }
    const v = d.J.get(jk); if (!v || (why === '34' && (v[0] !== c[0] || v[1] !== c[1]))) { d.J.set(jk, c); DIRTY.add(bj); await markIdx(bj, [sd, sg, emd, ri].join('|')); }
  }
};

/* 여럿을 n 개씩 나란히 */
const pool = async (items, n, fn) => { let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const x = items[i]; i += 1; await fn(x); } })); };

/* ===== 쓰기 ===== */
const putGz = async (name, obj) => {
  const body = zlib.gzipSync(Buffer.from(JSON.stringify(obj)), { level: 9 });
  for (let i = 0; i < 3; i += 1) {
    const r = await store(name, { method: 'POST', headers: { 'Content-Type': 'application/gzip', 'x-upsert': 'true', 'Cache-Control': 'max-age=86400' }, body }).catch(() => null);
    if (r && r.ok) return; await new Promise((s) => setTimeout(s, 1500 * (i + 1)));
  }
  throw new Stop(`스토리지 geo-road/${name} 쓰기 실패`);
};
const flush = async () => {
  await pool([...DIRTY], 16, async (bj) => {
    const d = DOCS.get(bj);
    const pts = [...d.J.values(), ...[...d.R.values()].flat().map((t) => [t[2], t[3]])];
    let la = Infinity; let lo = Infinity; for (const v of pts) { if (v[0] < la) la = v[0]; if (v[1] < lo) lo = v[1]; } if (!pts.length) { la = 0; lo = 0; }
    const out = { o: [la, lo], j: Object.fromEntries([...d.J].map(([k, v]) => [k, [v[0] - la, v[1] - lo]])), r: Object.fromEntries([...d.R].map(([k, l]) => [k, l.map((t) => [t[0], t[1], t[2] - la, t[3] - lo])])) };
    if (!DRY) await putGz(`${bj}.json.gz`, out);
  });
  if (idxDirty && !DRY) await putGz('_idx.json.gz', IDX);
};

/* ===== 실행 ===== */
const main = async () => {
  if (!KEY) throw new Stop('JUSO_UPDATE_KEY 없음');
  if (!SB || !SBKEY) throw new Stop('SUPABASE_URL · SUPABASE_SECRET_KEY 없음');
  const state = await getState(); const rs = ranges(state);
  if (!rs.length) { log(`새로 물을 날 없음 — 지난번 ${state && state.last}까지 반영`); return; }   // 기록은 덮지 않는다(01-02 — 14:00 한 번 더 실행이 11:00 받은 기록을 지우지 않게)
  /* 실행기 위치(원인 찾기 12-29) — 어느 지역 · 어느 IP 대역에서 막히는지 성공 · 실패 날을 견줘 본다 */
  try { const w = await (await fetch('https://ipinfo.io/json', { signal: AbortSignal.timeout(8000) })).json(); log(`실행기 위치 — ${w.ip} · ${w.city || '?'} ${w.region || ''} ${w.country || ''} · ${w.org || ''}`); } catch { log('실행기 위치 — 확인 안 됨'); }
  log(`시작 — 자료 ${CODES.join(' · ')} · ${rs.map(([a, b]) => `${a}~${b}`).join(', ')}${DRY ? ' · 시험(쓰지 않음)' : ''}`);
  await putLog(false, true);
  const files = [];
  for (const [a, b] of rs) for (const c of CODES) if (!SKIP.has(c)) files.push(...(await fetchFiles(c, a, b)));
  if (SKIP.size === CODES.length) throw new Stop(`자료 ${CODES.join(' · ')} 모두 승인 안 됨(E1008) — 신청 내역 확인 필요`);
  stat.files = files.length;
  /* 날짜 순으로, 같은 날은 출입구 → 도로명주소 */
  const seen = new Set(); const byDate = new Map(); for (const f of files) { const k = `${f.cntc}|${f.date}|${f.name}`; if (seen.has(k)) continue; seen.add(k); if (!byDate.has(f.date)) byDate.set(f.date, []); byDate.get(f.date).push(f); }
  for (const date of [...byDate.keys()].sort()) {
    const ent = []; const addr = []; const rel = []; const other = [];
    for (const f of byDate.get(date)) for (const t of unpack(f)) {
      const all = fieldsOf(t.text); const lone = all.filter((p) => p.length === 1);   // 변동 없는 날 파일은 한 칸짜리 줄 하나(12-06 관련지번에서 봄)
      if (lone.length) log(`  ${date} ${t.name} 한 칸 줄 ${lone.length}개 건너뜀(${JSON.stringify(lone[0][0].slice(0, 30))})`);
      const rows = all.filter((p) => p.length > 1); stat.rows += rows.length; const n = rows.length ? rows[0].length : 0;
      const enc = /�/.test(t.text) ? ' · 깨진 글자 있음' : '';
      log(`  ${date} ${t.name} ${rows.length.toLocaleString()}줄 · ${n}칸${enc}`);
      const bad = rows.filter((p) => p.length !== n).length; if (bad) throw new Stop(`${t.name} 칸 수가 줄마다 다름(${bad}줄) — 형식 확인 필요, 적용 안 함`);
      if (f.cntc === '200001' && (n === 19 || n === 20)) ent.push(...fit(rows, 19));
      else if (f.cntc === '100001' && (n === 24 || n === 25) && fit(rows, 24)[0].length === 24) addr.push(...fit(rows, 24));
      else if (f.cntc === '100001' && (n === 14 || n === 15) && fit(rows, 14)[0].length === 14) rel.push(...fit(rows, 14));
      else if (rows.length) other.push(`${t.name}(${n}칸)`);
    }
    if (other.length) throw new Stop(`모르는 형식 ${other.join(', ')} — 가이드 칸 수(도로명주소 24 · 관련지번 14 · 출입구 19)와 다름, 적용 안 함`);
    const need = [...new Set([...ent, ...addr, ...rel].map((p) => p[1]))].filter((bj) => /^\d{10}$/.test(bj) && !DOCS.has(bj));
    const tp = Date.now(); await pool(need, 16, (bj) => doc(bj)); if (need.length) log(`  ${date} 동 묶음 ${need.length.toLocaleString()}곳 읽음 · ${Math.round((Date.now() - tp) / 1000)}초`);
    await applyEnt(ent); await applyAddr(addr); await applyRel(rel);
    log(`  ${date} 적용 — 출입구 ${ent.length.toLocaleString()} · 도로명주소 ${addr.length.toLocaleString()} · 관련지번 ${rel.length.toLocaleString()}줄`);
    await putLog(false, true);
  }
  stat.dongs = DIRTY.size;
  await flush();
  log(`끝 — 바뀐 동 ${stat.dongs.toLocaleString()}곳(새 동 ${stat.newDongs}) · 신규 ${stat.newAddr} · 수정 ${stat.modAddr} · 폐지 ${stat.delAddr} · 출입구 좌표 ${stat.entSet} · 좌표 없어 뺀 것 ${stat.noCoord} · 좌표 이상 ${stat.badCoord} · ${Math.round((Date.now() - t0) / 1000)}초${DRY ? ' · 시험이라 쓰지 않음' : ''}`);
  const last = [...byDate.keys()].sort().pop();
  if (!DRY && last && (!state || !state.last || last > state.last)) { await upsertDoc('jusoUpdate', 'state', { last, at: new Date().toISOString() }); log(`반영한 마지막 날 ${last} 저장`); }
  await putLog(true, true);
};
main().catch(async (e) => {
  const msg = e instanceof Stop ? e.message : `오류 — ${String(e && e.stack || e).slice(0, 300)}`;
  log(`멈춤 — ${msg}`); await putLog(true, false, msg); process.exitCode = 1;
}).finally(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 임시 폴더 */ } });
