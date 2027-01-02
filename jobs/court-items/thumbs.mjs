import crypto from 'crypto';
import { prevOf } from './logkeep.mjs';
// 매물 사진 · 카드 값 미리 받기(2026-12-15 사용자 '새벽에 진행 물건 사진 미리 받아놔' · '슈퍼베이스에 넣어').
// 2026-12-16 사용자 '우리가 그냥 스토리지에 저장하기로 한 거잖아' — 전국 진행 · 예정 물건의 사진 전부를 스토리지(court-thumb)에 미리 넣는다.
//  · 중계 서버(워커)를 거치지 않고 이 작업이 대법원 상세를 직접 한 번 받아(워커는 무료 요금제 처리 시간 한도에 걸려 Cloudflare 오류로 멈췄다)
//    사진은 사건 폴더 ph/{내용 열쇠}(같은 사진은 한 장만)에 WebP(화질 75)로, 물건 폴더엔 ph.json(열쇠 목록) · brief.json(대지 · 특수 글 · 목록 사진 번호) · detail.json(상세 보관본)을.
//    열쇠는 대법원 원본 JPG 의 SHA-1 앞 10바이트 — 워커가 같은 사진을 다시 받아도 같은 이름이라 두 번 올리지 않는다.
//  · 2026-12-17 사용자 '빨리 지금 다시 받아' — 고르기는 받은 표시로만(스토리지 하나씩 보기 58분 뺌), 스토리지 확인은 받기 줄에서.
//  · 2026-12-17 16:10 사용자 '8줄로 돌려' → 16:59 ipcheck 막힘 → 17:35 '4줄로 줄여서 지금 바로' — 줄 수는 워크플로 LANES(4).
//  · 2026-12-18 01:45 사용자 '4줄로 지금 바로 돌려' — 21:39 ipcheck 막힘 뒤 약 4시간, 네 줄 그대로 이어 받기 다시 시작.
//  · 2026-12-18 09:00 사용자 'GitHub 으로 다시 한번 해봐' — 07:40 #42 가 지우기 · 압축 단계에서 80분 받기 전이라, 9시 넘겨 다시(아침 지우기 건너뜀).
//  · 2026-12-18 09:47 #43 이 08:59:47 에 시작돼 아침 지우기 · 압축에 들어감(9시 전) — 다시 한 번(이번엔 9시 넘어 시작).
//  · 2026-12-18 03:2x 사용자 '사진도 같이 돌려' — 02:39 ipcheck 막힘 뒤 약 45분, 법원 물건 다시 실행(#28)과 같이. 네 줄 그대로.
//  · 2026-12-17 16:30 사용자 '50분간 받아. 그리고 5분 쉬어' — 줄 전부 50분 받기 · 5분 쉬기를 되풀이.
//  · 이미 다 들어 있는 물건은 건너뛴다(대법원에 다시 묻지 않음). 수도권 먼저 · 진행 먼저 · 기일 가까운 것부터.
//  · 두 줄로 겹쳐 받는다(대법원에 약 4초에 한 번) · 천천히(줄마다 물건 사이 1초 쉼) · 대법원이 막으면(403 · 429 · ipcheck · 엉뚱한 화면) 그 자리에서 멈추고 기록에 남긴다 — 우회하지 않는다.
//  · 매일 법원 물건 받기(새벽 1시)가 끝나면 바로 이어서 새 물건만(2026-12-17) · 이미 받은 물건은 DB 의 받은 표시(courtThumbDone)로 1~2분에 걸러 낸다.
//  · 하루 세 번(한국 07 · 13 · 19시, 중계 서버가 시작) · 한 번에 1시간 반(RUN_MIN 90) 받고 3분 쉬고 다음 실행이 잇는다(2026-12-16 사용자) — 다 들어가면 새로 생긴 물건만 받는다.
//  · 아침 7시 실행만 먼저 끝난 물건을 지우고(사건 단위) 워커가 넣은 JPG 를 WebP 로 바꾼다(sweep).
const SB = process.env.SUPABASE_URL; const KEY = process.env.SUPABASE_SECRET_KEY;
const PROXY = process.env.PROXY || 'https://terry-auction-proxy.goldenboy-auction.workers.dev';
const PACE = Number(process.env.THUMB_PACE || 1000); const RUN_MIN = Number(process.env.RUN_MIN || 330);
const CAPITAL = /^(서울|의정부|고양|남양주|인천|부천|수원|성남|여주|평택|안산|안양)/;   // 수도권 법원(본원 · 지원)
if (!SB || !KEY) { console.log('Supabase 설정 없음 — 끝'); process.exit(0); }
const sb = (path) => fetch(`${SB}/rest/v1/${path}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` }, signal: AbortSignal.timeout(90000) });
const sbStore = (path, init = {}) => fetch(`${SB}/storage/v1/object/${path}`, { signal: AbortSignal.timeout(90000), ...init, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* 실행 기록(jobLog) — 운영 페이지가 읽는다. 2026-12-23 — 줄(lines)을 남기고 같은 날 앞 실행 기록을 덮지 않는다(예전엔 마지막 한 줄만 남아 '사진 정리' 줄이 받은 건수를 지웠다).
   날짜는 한국 날짜(예전 UTC — 새벽 실행이 전날 칸에 들어갔다). RUN = 이 실행의 받을 것 · 받은 것(ST.got) */
const LOG_ID = `courtThumbs-${new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10)}`;
const LINES = []; let PREV = null; let ST = null; const RUN = { at: Date.now(), todo: null, done: 0 };
const log = async (text) => {
  console.log(text);
  if (!PREV) PREV = await prevOf(SB, KEY, LOG_ID);
  if (ST) RUN.done = ST.got;
  LINES.push(`${new Date(Date.now() + 9 * 3600e3).toISOString().slice(11, 16)} ${text}`);
  await fetch(`${SB}/rest/v1/cache_docs`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ collection: 'jobLog', id: LOG_ID, saved_at: Date.now(), updated_at: new Date().toISOString(), payload: { job: 'courtThumbs', label: '법원 사진', text, lines: [...PREV.lines, ...LINES.slice(-80)], runs: [...PREV.runs, RUN], at: new Date().toISOString() } }), signal: AbortSignal.timeout(30000) }).catch(() => {});
};
/** 우리 DB · 스토리지가 답하나 — 둘 다 같은 DB 에 기댄다. 12-17 01:38 DB 가 멈춘 동안 법원에서 받은 사진이 저장되지 않고 버려졌다 */
const dbOk = async () => { try { const r = await fetch(`${SB}/rest/v1/cache_docs?select=id&collection=eq.courtItems&limit=1`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` }, signal: AbortSignal.timeout(20000) }); return r.ok && (await r.json()).length > 0; } catch { return false; } };
/** DB 가 살아날 때까지 기다린다 — 2분마다 한 번만 묻고, 그동안 법원에는 묻지 않는다 */
const waitDb = async (maxMin) => { const t = Date.now(); let said = false; while (!(await dbOk())) { if (!said) { console.log('DB 가 답하지 않아 기다립니다 — 2분마다 다시 확인'); said = true; } if (Date.now() - t > maxMin * 60e3) return false; await sleep(120000); } if (said) console.log('DB 가 돌아왔습니다 — 이어서 받습니다'); return true; };

/** 끝난 물건 지우기 + 사진 압축 — 보관함 court-thumb 를 한 바퀴 돈다(2026-12-16).
 *  · 사건(법원/사건번호) 폴더에 남은 물건(keep)이 하나도 없으면 사건 폴더 통째로(물건 폴더 + 사진 ph/) 지운다. 몇 개만 끝났으면 그 물건 폴더만.
 *  · 남는 사건의 사진(ph/)이 JPG 면 WebP(화질 75)로 같은 자리에 갈아 끼운다 — 약 3분의 1, 눈으로 차이 없음(사용자 '압축하고 사건마다 한 번 저장').
 *  읽기가 덜 된 날(물건 1만 건 미만)은 지우지 않는다(압축은 한다) */
const DRY = !!process.env.SWEEP_DRY;   // 세어 보기만(지우지 않고, 미리 받기 · 압축도 안 함)
const sweep = async (keep, until = Infinity) => {   // until — 이 시각이 지나면 멈춘다(다음 아침이 잇는다)
  const canDel = keep.size >= 10000;
  const cases = new Set([...keep].map((k) => k.split('/').slice(0, 2).join('/')));
  const ls = async (prefix) => { const out = []; for (let off = 0; ; off += 1000) { const r = await sbStore('list/court-thumb', { method: 'POST', body: JSON.stringify({ prefix, limit: 1000, offset: off }) }); const a = r.ok ? await r.json() : []; out.push(...a); if (a.length < 1000) break; } return out; };
  const del = async (files) => { if (!files.length) return true; if (DRY) return true; const r = await sbStore('court-thumb', { method: 'DELETE', body: JSON.stringify({ prefixes: files }) }); return r.ok; };
  let sharp = null; try { sharp = (await import('sharp')).default; } catch { sharp = null; }
  const st = { gone: 0, goneCase: 0, webp: 0, before: 0, after: 0, left: 0 };
  /* 받은 지 14일이 안 된 물건은 목록에 없어도 지우지 않는다 — 기일이 막 지난 물건은 결과 · 다음 기일이 들어올 때까지 목록에서 잠깐 빠진다(2026-12-17 관심물건 사진이 사라져 보인 일) */
  const fresh = (fs) => fs.some((f) => f.id && Date.now() - Date.parse(f.updated_at || f.created_at || '') < 14 * 864e5);
  for (const c of await ls('')) {
    if (!/^B\d{6}$/.test(c.name)) continue;
    if (Date.now() > until) { st.cut = true; break; }
    /* 사건 폴더를 6개씩 같이 훑는다(스토리지만 묻는다, 대법원 아님) — 하나씩 훑어 아침 실행이 사진 받기 전에 229분 걸렸다(2026-12-22) */
    const caseDirs = await ls(`${c.name}/`); let ci = 0;
    await Promise.all(Array.from({ length: 6 }, async () => { for (;;) { if (Date.now() > until) { st.cut = true; return; } const s = caseDirs[ci]; ci += 1; if (!s) return; await (async () => {
      const ck = `${c.name}/${s.name}`; let live = cases.has(ck); const qs = await ls(`${ck}/`);
      if (!live) { for (const q of qs) if (q.name !== 'ph' && fresh(await ls(`${ck}/${q.name}/`))) { live = true; break; } }
      for (const q of qs) {
        const k = `${ck}/${q.name}`;
        if (q.name === 'ph') {   // 사진 — 사건이 끝났으면 지우고, 아니면 JPG 만 WebP 로
          const files = (await ls(`${k}/`)).filter((f) => f.id);
          if (!live && canDel) { if (await del(files.map((f) => `${k}/${f.name}`))) st.goneCase += 1; continue; }
          for (const f of files) {
            if (DRY || !sharp || !/jpe?g/.test(String(f.metadata && f.metadata.mimetype))) continue;
            try {
              const src = Buffer.from(await (await fetch(`${SB}/storage/v1/object/public/court-thumb/${k}/${f.name}`)).arrayBuffer());
              const out = await sharp(src).webp({ quality: 75 }).toBuffer();
              if (out.length >= src.length) continue;   // 더 커지면 그대로
              const r = await fetch(`${SB}/storage/v1/object/court-thumb/${k}/${f.name}`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'image/webp', 'x-upsert': 'true', 'Cache-Control': 'max-age=31536000' }, body: out });
              if (r.ok) { st.webp += 1; st.before += src.length; st.after += out.length; }
            } catch { /* 다음 날 다시 */ }
          }
          continue;
        }
        if (keep.has(k)) { st.left += 1; continue; }
        if (!canDel) continue;
        const fl = (await ls(`${k}/`)).filter((f) => f.id); if (fresh(fl)) { st.left += 1; continue; } const files = fl.map((f) => `${k}/${f.name}`);
        if (files.length && await del(files)) { st.gone += 1; if (DRY && st.gone <= 5) console.log('지울 것', k, files.length); }
      }
    })(); } }));
  }
  const mb = (b) => Math.round(b / 1048576);
  return `${DRY ? '세어 보기 — ' : ''}${st.cut ? '(시간이 다 돼 중간까지) ' : ''}끝난 물건 지움 ${canDel ? `${st.gone}건 · 사건 사진 ${st.goneCase}건` : `안 함(물건 ${keep.size}건 — 읽기 덜 됨)`} · 남은 물건 ${st.left}건 · WebP ${st.webp}장(${mb(st.before)}MB → ${mb(st.after)}MB)`;
};

/* ===== 대법원 상세 한 건 — 워커(worker/src/courtDetail.ts handleCourtDetail)와 같은 길 · 같은 값 ===== */
const HOME = 'https://www.courtauction.go.kr/pgj/index.on';
const DETAIL = 'https://www.courtauction.go.kr/pgj/pgj15B/selectAuctnCsSrchRslt.on';
let SESS = { c: '', at: 0 };
/* 'fetch failed'만으로는 어디서 왜 끊겼는지 모른다(12-19 13시 막힘) — 곳(대법원 · 스토리지)과 까닭(연결 끊김 · 거절 · 시간 초과 · 이름 못 찾음)을 같이 적는다 */
const why = (e) => { const c = e && e.cause; const code = (c && (c.code || c.name)) || ''; return `${String((e && e.message) || e).slice(0, 40)}${code ? `(${code})` : ''}`; };
const fresh = async () => { const h = await fetch(HOME, { redirect: 'follow' }).catch((e) => { throw new Error(`대법원 첫 화면 ${why(e)}`); }); SESS = { c: (h.headers.getSetCookie?.() ?? []).map((x) => x.split(';')[0]).join('; '), at: Date.now() }; return SESS.c; };
const ask = async (cd, cs, seq) => {   // { d } · { none } · { block }
  const go = async (cookie) => fetch(DETAIL, { method: 'POST', headers: { 'Content-Type': 'application/json;charset=UTF-8', Accept: 'application/json', submissionid: 'mf_wfm_mainFrame_sbm_selectGdsDtlSrchDtlInfo', 'sc-userid': 'NONUSER', Referer: `${HOME}?w2xPath=/pgj/ui/pgj100/PGJ159M00.xml`, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify({ dma_srchGdsDtlSrch: { csNo: cs, cortOfcCd: cd, dspslGdsSeq: seq, pgmId: 'PGJ15AF01', srchInfo: { menuNm: '경매사건검색', sideDvsCd: '2' } } }) });
  const once = async (cookie) => {
    const r = await go(cookie).catch((e) => ({ status: 0, err: `상세 ${why(e)}` }));
    if (r.status === 403 || r.status === 429) return { block: `대법원 응답 ${r.status}` };
    if (r.status !== 200) return { err: `대법원 응답 ${r.status || r.err}` };
    const t = await r.text(); let j = null;
    try { j = JSON.parse(t); } catch {
      // 2026-12-17 18:06 — 법원이 정상으로 답했는데('{"status":200,"message":"물건상세검색 정보가 조회되…') 우리가 읽지 못해 '막힘'으로 멈췄다. 정상 응답이면 그 물건만 오류로 넘기고 길이 · 끝을 남긴다
      if (/^\s*\{\s*"status"\s*:\s*200/.test(t)) {
        try { j = JSON.parse(t.replace(/[\u0000-\u001f]/g, ' ')); } catch { return { err: `응답 읽기 실패(정상 응답 · 길이 ${t.length.toLocaleString()} · 끝 ${t.slice(-24).replace(/\s+/g, ' ')})` }; }
      } else return { block: `엉뚱한 응답 ${t.slice(0, 40).replace(/\s+/g, ' ')}` };
    }
    if (j && j.data && j.data.ipcheck === false) return { block: 'ipcheck false' };
    const d = j && j.data && j.data.dma_result; return d ? { d } : { none: true, msg: String((j && j.message) || '').slice(0, 60) };
  };
  if (!SESS.c || Date.now() - SESS.at > 10 * 60e3) await fresh();
  let a = await once(SESS.c);
  const hollow = a.d && !Object.keys(a.d.csBaseInfo || {}).length && !arr(a.d.csPicLst).length;
  if (a.none || a.err || hollow) { await fresh(); a = await once(SESS.c); }   // 세션이 낡았을 수 있다 — 새 세션으로 한 번 더
  return a;
};
const arr = (v) => (Array.isArray(v) ? v : []);
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o && o[k] != null && o[k] !== '').map((k) => [k, o[k]]));
const KIND = { '000241': 'whole', '000244': 'map', '000245': 'appr', '000247': 'plan' };
const hashOf = (b) => crypto.createHash('sha1').update(b).digest().subarray(0, 10).toString('hex');
const pub = (path) => `${SB}/storage/v1/object/public/court-thumb/${path}`;
const put = async (path, body, type, age = 2592000) => { for (let i = 0; i < 3; i += 1) { const r = await fetch(`${SB}/storage/v1/object/court-thumb/${path}`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': type, 'x-upsert': 'true', 'Cache-Control': `max-age=${age}` }, body, signal: AbortSignal.timeout(90000) }).catch(() => null); if (r && r.ok) return true; await sleep(1000 * (i + 1)); } return false; };
const getJson = async (path) => { const r = await fetch(pub(path)).catch(() => null); if (!r || !r.ok) return null; try { return await r.json(); } catch { return null; } };
const lsNames = async (prefix) => { const out = new Set(); for (let off = 0; ; off += 1000) { const r = await sbStore('list/court-thumb', { method: 'POST', body: JSON.stringify({ prefix, limit: 1000, offset: off }) }); const a = r.ok ? await r.json() : []; a.forEach((x) => out.add(x.name)); if (a.length < 1000) break; } return out; };
const caseHave = new Map();   // 사건 폴더 ph/ 에 이미 있는 열쇠(이번 실행 동안 기억)
const phOf = async (cd, cs) => { const k = `${cd}/${cs}`; if (!caseHave.has(k)) { if (caseHave.size > 3000) caseHave.clear(); caseHave.set(k, await lsNames(`${k}/ph/`)); } return caseHave.get(k); };

/** 이미 다 들어간 물건인가 — 대법원에 묻지 않고 스토리지만 본다 */
const haveIt = async (cd, cs, seq, dt = '') => {
  const k = `${cd}/${cs}/${seq}`;
  const [br, hs] = await Promise.all([getJson(`${k}/brief.json`), getJson(`${k}/ph.json`)]);
  if (br && br.pic === false) return (br.land || br.txt) ? true : (String(br.dt || '') === dt && Date.now() - (Number(br.at) || 0) < 3 * 864e5) ? { hollowAt: Number(br.at) || 0 } : false;   // 속이 빈 채 기다리는 중이면 언제 물었는지도(받은 표시가 3일 규칙을 이어 가게, 12-17)   // 속이 빈 채 저장된 물건만 — 기일이 새로 잡혔으면 바로, 아니면 3일마다 다시(유찰 뒤 다음 기일 전엔 대법원이 사진을 내려놓는다. 상세는 왔는데 사진만 없던 물건은 처음 한 번 — 12-16 결정 그대로) — 기일 사이엔 대법원이 빈 상세를 줬다가 나중에 채운다(2026-12-17)
  if (br && Array.isArray(hs) && hs.length && Array.isArray(br.ph) && br.ph.length === hs.length) { const have = await phOf(cd, cs); if (hs.every((h) => !h || have.has(h))) return true; }
  return false;
};

const NONE_MSG = new Map();   // 상세를 아예 안 준 응답의 message 별 수(막힘 · 없는 물건 가르기, 12-18)
/** 물건 하나 — 이미 다 있으면 'have', 넣었으면 'got', 대법원에 없으면 'none', 막힘이면 { block } */
const one = async (sharp, cd, cs, seq, dt = '') => {
  const k = `${cd}/${cs}/${seq}`;
  { const hv = await haveIt(cd, cs, seq, dt); if (hv) return hv.hollowAt ? { haveHollow: hv.hollowAt } : 'have'; }
  const a = await ask(cd, cs, seq);
  if (a.block) return a; if (a.err) return { err: a.err }; if (a.none) { if (!NONE_MSG.has(a.msg)) NONE_MSG.set(a.msg, 0); NONE_MSG.set(a.msg, NONE_MSG.get(a.msg) + 1); return 'none'; }
  const d = a.d;
  if (!Object.keys(d.csBaseInfo || {}).length && !arr(d.csPicLst).length) {   // 빈 껍데기 — 전에 받은 상세 · 사진을 덮지 않고 언제 물었는지만 남긴다
    const old = await getJson(`${k}/brief.json`);
    if (!old || old.pic === false) await put(`${k}/brief.json`, JSON.stringify({ land: 0, txt: '', ...(old || {}), pic: false, ia: -1, iw: -1, ph: [], at: Date.now(), dt }), 'application/json');
    return 'hollow';   // 상세는 왔는데 사진 · 기본정보가 빔 — 대법원이 사진을 내려놓은 물건(막힘 아님, 12-18 23시 나눔)
  }
  const ps = arr(d.csPicLst).filter((x) => x.picFile).map((x) => ({ kind: KIND[String(x.cortAuctnPicDvsCd)] ?? 'etc', bin: Buffer.from(String(x.picFile), 'base64') }));
  const keys = ps.map((p) => (p.bin.length ? hashOf(p.bin) : ''));
  const have = await phOf(cd, cs); const todo = [...new Set(keys.filter((h) => h && !have.has(h)))];
  let bytes = 0; let lost = 0;
  for (let i = 0; i < todo.length; i += 6) {   // 한 번에 6장씩
    await Promise.all(todo.slice(i, i + 6).map(async (h) => {
      const src = ps[keys.indexOf(h)].bin; let body = src; let type = 'image/jpeg';
      if (sharp) { try { const w = await sharp(src).webp({ quality: 75 }).toBuffer(); if (w.length < src.length) { body = w; type = 'image/webp'; } } catch { /* 원본 그대로 */ } }
      if (await put(`${cd}/${cs}/ph/${h}`, body, type, 31536000)) { have.add(h); bytes += body.length; } else lost += 1;
    }));
  }
  if (lost) return { save: true };   // 사진이 스토리지에 안 들어갔다 — '받음'으로 세지 않는다
  const info = d.dspslGdsDxdyInfo || {};
  const uniq = new Map(); for (const l of arr(d.rgltLandLstAll).flatMap((x) => arr(x))) if (Number(l.rgltRateNmrtVal) > 0) uniq.set(`${l.rgltRateDnmnVal}|${l.rgltRateNmrtVal}`, l);   // 워커 fillCard 와 같은 셈
  const land = Math.round([...uniq.values()].reduce((s2, l) => s2 + (Number(l.rgltRateNmrtVal) || 0), 0) * 10000) / 10000;
  const txt = [info.gdsSpcfcRmk, info.ndstrcRghCtt, info.sprfcExstcDts, info.tprtyRnkHypthcStngDts, info.dspslGdsRmk].filter((v) => v != null && String(v).trim()).map((v) => String(v).replace(/\s+/g, ' ').trim()).join(' / ').slice(0, 2000);
  const ap = ps.map((p, i) => (p.kind === 'appr' ? i : -1)).filter((i) => i >= 0); const wh = ps.findIndex((p) => p.kind === 'whole');
  const ia = ap.length ? ap[0] : wh; const iw = ap.length ? ap[ap.length - 1] : wh;
  const detail = {   // 워커 handleCourtDetail(pics=url)과 같은 꼴 — 대법원이 막힐 때 상세 보관본
    base: pick(d.csBaseInfo, ['csNm', 'clmAmt', 'csCmdcYmd', 'csRcptYmd', 'cortAuctnJdbnNm', 'jdbnTelno', 'cortOfcNm']),
    dstrt: arr(d.dstrtDemnInfo).map((x) => pick(x, ['dstrtDemnLstprdYmd'])),
    info: pick(info, ['ndstrcRghCtt', 'sprfcExstcDts', 'gdsSpcfcRmk', 'tprtyRnkHypthcStngDts', 'dspslGdsRmk', 'gdsSpcfcWrtYmd']),
    dxdy: arr(d.gdsDspslDxdyLst).map((x) => pick(x, ['dxdyYmd', 'dxdyHm', 'auctnDxdyKndCd', 'auctnDxdyRsltCd', 'tsLwsDspslPrc', 'dspslAmt'])),
    land: arr(d.rgltLandLstAll).map((l) => arr(l).map((x) => pick(x, ['landArDts', 'rgltRateDnmnVal', 'rgltRateNmrtVal']))),
    bld: arr(d.bldSdtrDtlLstAll).map((l) => arr(l).map((x) => pick(x, ['rletDvsDts', 'bldSdtrDtlDts']))),
    aee: arr(d.aeeWevlMnpntLst).map((x) => ({ text: x.aeeWevlMnpntCtt, cd: x.aeeWevlMnpntItmCd })),
    remark: info.dspslGdsRmk ?? null,
    pics: ps.map((p, i) => ({ kind: p.kind, url: `${PROXY}/api-court-pic?cd=${cd}&cs=${cs}&seq=${seq}&i=${i}` })),
  };
  const ok = (await Promise.all([
    put(`${k}/ph.json`, JSON.stringify(keys), 'application/json'),
    put(`${k}/detail.json`, JSON.stringify(detail), 'application/json'),
  ])).every(Boolean);
  if (!ok) return { save: true };
  await put(`${k}/brief.json`, JSON.stringify({ land, txt, pic: ps.length > 0, ia, iw, ph: keys, at: Date.now() }), 'application/json');   // brief 는 맨 끝 — 이것이 있으면 '다 들어감'
  return { got: true, n: todo.length, bytes };
};

/** 받은 물건 표시(2026-12-17 사용자 '매일 새 물건만, 걸러 내기 오래 걸리면 안 돼') — 스토리지를 2만 9천 번 뒤지던 걸러 내기(39분)를
 *  DB 한 곳(cache_docs 'courtThumbDone', 법원 문서 하나 = 문서 하나)의 표시로 바꾼다. 사진 · 상세 자료는 그대로 스토리지에만 있고, 이건 '받았음' 표시뿐.
 *  값: { 'cd/cs/seq': [받은 때(ms), 사진 수, 0 = 사진 · 상세 다 들어감 | 1 = 속이 빈 채(법원이 안 줌), 기일] }
 *  표시에 없는 물건만 예전처럼 스토리지를 본다(처음 한 번은 전부 — 그때 표시를 채운다). RECHECK=1 이면 표시를 믿지 않고 전부 스토리지로 */
const MEMO = new Map(); const MEMO_DIRTY = new Set(); const MEMO_COURT = new Map();   // key → 법원 문서 id
const memoLoad = async () => {
  if (process.env.RECHECK) return 0;
  const ids = ((await (await sb('cache_docs?select=id&collection=eq.courtThumbDone')).json()) || []).map((d) => d.id);
  for (const id of ids) { const d = ((await (await sb(`cache_docs?select=payload&collection=eq.courtThumbDone&id=eq.${encodeURIComponent(id)}`)).json()) || [])[0];
    for (const [k, v] of Object.entries((d && d.payload && d.payload.rows) || {})) if (Array.isArray(v)) MEMO.set(k, v); }
  return MEMO.size;
};
const memoSet = (k, v) => { MEMO.set(k, v); const c = MEMO_COURT.get(k); if (c) MEMO_DIRTY.add(c); };
/** 고친 법원 문서만 다시 쓴다 — 그 법원의 지금 목록에 있는 물건만 남긴다(끝난 물건 표시는 저절로 빠짐) */
const memoSave = async (byCourt) => {
  const cs = [...MEMO_DIRTY]; MEMO_DIRTY.clear();
  for (const c of cs) {
    const rows = {}; for (const k of byCourt.get(c) || []) { const v = MEMO.get(k); if (v) rows[k] = v; }
    const r = await fetch(`${SB}/rest/v1/cache_docs`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ collection: 'courtThumbDone', id: c, saved_at: Date.now(), updated_at: new Date().toISOString(), payload: { court: c, at: new Date().toISOString(), n: Object.keys(rows).length, rows } }), signal: AbortSignal.timeout(60000) }).catch(() => null);
    if (!r || !r.ok) MEMO_DIRTY.add(c);   // 다음에 다시
  }
};
/** 표시로 본 '이미 다 있음' — 속이 빈 물건은 haveIt 와 같은 규칙(기일이 새로 잡혔거나 3일 지나면 다시 묻는다) */
/* 12-18 12:53~13:12 실행(#46)은 새 사진 0장에 '없음' 1,345 — 법원이 막으며 빈 응답을 준 것으로 봄. 그때 적힌 '없음'은 믿지 않고 다시 묻는다 */
const NONE_DISTRUST = [Date.UTC(2026, 11, 18, 3, 50), Date.UTC(2026, 11, 18, 4, 15)];
const memoHave = (k, dt) => { const v = MEMO.get(k); if (!v) return null; if (!v[2]) return true; if (!v[1] && Number(v[0]) >= NONE_DISTRUST[0] && Number(v[0]) <= NONE_DISTRUST[1]) return null; return String(v[3] || '') === dt && Date.now() - (Number(v[0]) || 0) < 3 * 864e5; };

/** 법원 물건 받기(court-items)가 도는 동안은 쉰다 — DB · 법원에 두 일이 겹치지 않게(2026-12-17 DB 멈춤 뒤). 3분마다 한 번 묻는다 */
const courtRuns = async () => { try { const r = await fetch(`${PROXY}/api-gh-runs?wf=court-items.yml&n=5`, { signal: AbortSignal.timeout(20000) }); return ((await r.json()).workflow_runs || []).some((x) => x.status !== 'completed' && !/\[다음기일만\]/.test(String((x.head_commit || {}).message || ''))); } catch { return false; } };   // 유찰→예정만 도는 실행은 비키지 않는다(12-19 — 그것 때문에 서류가 통째로 쉼)
const waitCourt = async (maxMin) => { const t = Date.now(); let said = false; while (await courtRuns()) { if (!said) { await log('사진 미리 넣기(전국) — 법원 물건 받는 동안 쉼 · 끝나면 이어서'); said = true; } if (Date.now() - t > maxMin * 60e3) return false; await sleep(180000); } return true; };

const main = async () => {
  /* 12-18 22:4x '사진 멈춰' → 23:0x 원인(4줄 × 1~3MB 몰아 받기가 대법원 제한에 걸림, 실행기 IP는 안 막힘) 찾고 사용자 '두 줄로 천천히 사진 받아' — 워크플로 LANES 2 · THUMB_PACE 4000 */
  const t0 = Date.now(); const kst = new Date(Date.now() + 9 * 3600e3);
  if (!DRY && !(await waitDb(300))) { console.log('DB 가 5시간 넘게 답하지 않음 — 끝'); process.exit(1); }
  if (!DRY) { await sleep(60000); if (!(await waitCourt(Math.max(1, 310 - (Date.now() - t0) / 60e3)))) { if (process.env.GITHUB_OUTPUT) { const fs = await import('fs'); fs.appendFileSync(process.env.GITHUB_OUTPUT, 'left=1\nblocked=0\n'); } return; } }   // 오래 쉬었으면 다음 실행이 잇는다
  const ids = ((await (await sb('cache_docs?select=id&collection=eq.courtItems')).json()) || []).map((d) => d.id).filter((id) => id !== '_state');
  const rows = []; const keep = new Set();   // keep — 지도에 나오는 물건(전국 진행 · 예정 + 최근 매각결과) 'cd/cs/seq'
  const keyOf = (x) => `${String(x.id).slice(0, 7)}/${String(x.id).slice(7, 21)}/${Math.max(1, Number(x.pn) || 1)}`;
  for (const id of ids) {   // 법원 하나씩(한 번에 다 읽으면 시간 제한)
    const d = ((await (await sb(`cache_docs?select=payload&collection=eq.courtItems&id=eq.${encodeURIComponent(id)}`)).json()) || [])[0];
    for (const x of (d && d.payload && d.payload.rows) || []) if (/^B\d{6}\d{14}/.test(String(x.id || ''))) { keep.add(keyOf(x)); rows.push({ ...x, cap: CAPITAL.test(id), cid: id }); MEMO_COURT.set(keyOf(x), id); }   // 전국 진행 · 예정 전부(2026-12-16)
  }
  const cut = new Date(Date.now() - 730 * 864e5).toISOString().slice(0, 10);   // 매각 결과 사진도 결과 기록과 같이 2년 보관(2026-12-16 사용자 — 줄일지는 위시리스트, 정하면 한꺼번에)
  const rids = ((await (await sb('cache_docs?select=id&collection=eq.courtResults')).json()) || []).map((d) => d.id).filter((id) => String(id).slice(-7) >= cut.slice(0, 7));
  for (const id of rids) {
    const d = ((await (await sb(`cache_docs?select=payload&collection=eq.courtResults&id=eq.${encodeURIComponent(id)}`)).json()) || [])[0];
    for (const x of (d && d.payload && d.payload.rows) || []) if (/^B\d{6}\d{14}/.test(String(x.id || '')) && String(x.date || '') >= cut) {
      /* 최근 7일 매각 결과 물건 중 사진이 없는 것도 받는다(2026-12-17 사용자 '매각 사례도 마찬가지로') — 법원이 결과를 일주일쯤만 보여 줘서 그 안에. 받은 표시가 있으면 걸러짐 */
      if (!keep.has(keyOf(x)) && String(x.date || '') >= new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)) { const cid = String(id).replace(/_\d{4}-\d{2}$/, ''); rows.push({ ...x, cap: CAPITAL.test(cid), cid }); MEMO_COURT.set(keyOf(x), cid); }
      keep.add(keyOf(x)); }
  }
  /* 지우기 · 압축만(2026-12-23 사용자 '새벽에 한 줄로') — 사진을 다 받은 실행 뒤 따로 도는 일(court-thumbs.yml sweep). 대법원은 안 쓰고 스토리지만 돈다 */
  if (process.env.SWEEP_ONLY) { const g = await sweep(keep, t0 + RUN_MIN * 60e3); await log(`사진 정리(다 받은 뒤) — ${g}`); return; }
  const TODAY = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const seen = new Set(); let list = rows.filter((x) => { const k = keyOf(x); if (seen.has(k)) return false; seen.add(k); return true; })
    /* 12-17 — 매각일이 지난 물건(최근 7일 매각 결과)은 맨 뒤로. 대법원이 매각 뒤 상세 · 사진을 내려 빈 응답만 와서, 날짜순으로 맨 앞에 서면 30분을 헛돌았다(301건 모두 빈 응답) */
    .sort((a, b) => ((String(a.date || '9') < TODAY ? 1 : 0) - (String(b.date || '9') < TODAY ? 1 : 0)) || (b.cap - a.cap) || ((a.sched ? 1 : 0) - (b.sched ? 1 : 0)) || String(a.date || '9').localeCompare(String(b.date || '9')) || keyOf(a).localeCompare(keyOf(b)));
  /* 한 동만(2027-01-02 사용자 '경서동 거는 … 저속으로 받아, 사진도') — DONG · ONLY_COURT 가 있으면 그 법원 그 동 물건만 받는다. 지우기 기준(keep)은 그대로 */
  if (process.env.DONG) { const dg = String(process.env.DONG).trim(); const oc = String(process.env.ONLY_COURT || '').trim(); list = list.filter((x) => String(x.dong || '').includes(dg) && (!oc || x.cid === oc)); }
  /* 지우기 · 압축은 사진을 다 받은 뒤로 옮김(2026-12-22) — 아침 실행이 스토리지 전체를 먼저 훑느라 받기 시작까지 229분 걸렸다(12-20 다른 시간 실행은 2분) */
  let sharp = null; try { sharp = (await import('sharp')).default; } catch { sharp = null; }
  const st = { all: list.length, have: 0, got: 0, pics: 0, bytes: 0, none: 0, err: 0, blocked: '', left: 0 };
  ST = st;
  /* 이미 들어간 물건은 먼저 한꺼번에 걸러 낸다(스토리지만, 16개씩) — 이어 받기 실행이 앞에서 건너뛰느라 시간을 쓰지 않게(2026-12-16 '다 받을 때까지 계속') */
  const byCourt = new Map(); for (const x of rows) { if (!byCourt.has(x.cid)) byCourt.set(x.cid, []); byCourt.get(x.cid).push(keyOf(x)); }
  const memoN = DRY ? 0 : await memoLoad();
  if (!DRY) await log(`사진 미리 넣기(전국) 시작 — 이미 받은 물건을 먼저 고르는 중(받은 표시 ${memoN.toLocaleString('ko-KR')}건 · 표시 없는 것은 받으면서 스토리지 확인) · 대상 ${list.length.toLocaleString('ko-KR')}건`);   // 시작 · 고르기 끝 · 100건마다 기록(2026-12-17 사용자 '왜 기록이 전혀 없어')
  if (!DRY) { const done = new Array(list.length).fill(false); let j = 0;
    /* 12-17 사용자 '빨리 지금 다시 받아' — 표시 없는 물건을 여기서 스토리지로 하나씩 보던 것(1만 7천 건 · 58분)을 뺀다.
       받기 줄(one)이 대법원에 묻기 전에 같은 스토리지 확인(haveIt)을 하므로 빠지는 것 없음. 여기선 받은 표시로만 거른다(1~2분) */
    for (; j < list.length; j += 1) { const x = list[j]; const m = memoHave(keyOf(x), String(x.date || '')); done[j] = m !== null ? m : false; }   // 스토리지에 다 있던 것 — 표시를 채운다(처음 한 번)
    st.have = done.filter(Boolean).length; list = list.filter((_, n) => !done[n]); st.pick = Math.round((Date.now() - t0) / 60000); await memoSave(byCourt);
    RUN.todo = list.length;
    await log(`사진 미리 넣기(전국) 받기 시작 — 이미 있음 ${st.have.toLocaleString('ko-KR')} · 받을 것 ${list.length.toLocaleString('ko-KR')}건 · ${Math.round((Date.now() - t0) / 60000)}분`); }
  /* 두 줄로 겹쳐 받는다(2026-12-16 사용자 '그렇게 해줘') — 한 줄이 사진을 줄여 올리는 동안 다른 줄이 다음 물건을 대법원에 묻는다.
     대법원에 묻는 간격은 약 4초(한 줄 8초 · 두 줄). 막힘이면 두 줄 모두 멈춘다 */
  const LANES = Number(process.env.LANES || 2);   // 워크플로에서 8(12-16 오후)
  let errRun = 0; let i = 0; let stop = false; let chk = Date.now(); let memoTick = 0;
  /* 막힘 · 오류 이어짐 — 모든 줄이 5분 쉬고 새 접속으로 다시(사용자 규칙 12-18). 한 번 실행 한도(RUN_MIN)는 그대로 */
  const RETRY = []; let blockUntil = 0;
  const blockRest = async (why) => { if (Date.now() >= blockUntil) { blockUntil = Date.now() + 5 * 60e3; st.blockN = (st.blockN || 0) + 1; st.blockLast = why; if (!DRY) await log(`법원 막힘(${why}) — 5분 쉬고 다시 · ${st.blockN}번째 · 새로 ${f0(st.got)} · 처리 ${f0(i)}/${f0(list.length)}`); }
    while (!stop && Date.now() < blockUntil && Date.now() - t0 < RUN_MIN * 60e3) await sleep(5000); SESS = { c: "", at: 0 }; };
  const NONE = { buf: [], run: 0 }; const noneFlush = () => { for (const [k, at, dt] of NONE.buf) memoSet(k, [at, 0, 1, dt]); NONE.buf = []; NONE.run = 0; };
  /* 2026-12-17 사용자 '50분간 받아. 그리고 5분 쉬어. 그리고 다시 50분간 받아' — 줄 전부가 50분 받고 5분 쉬기를 되풀이(대법원에 묻지 않음) */
  const WORK_MIN = 50; const REST_MIN = 5; let workStart = Date.now(); let restUntil = 0;
  const f0 = (n) => n.toLocaleString('ko-KR');
  const lane = async () => {
    while (!stop && !DRY) {
      if (Date.now() - t0 > RUN_MIN * 60e3) { stop = true; break; }   // 다음 실행이 잇는다
      if (i >= list.length && !RETRY.length) break;
      if (!restUntil && Date.now() - workStart > WORK_MIN * 60e3) { restUntil = Date.now() + REST_MIN * 60e3; await log(`사진 미리 넣기(전국) 50분 받음 — 5분 쉼 · 처리 ${f0(i)}/${f0(list.length)} · 새로 ${f0(st.got)}(사진 ${f0(st.pics)}장)`); }
      if (restUntil) { while (!stop && restUntil && Date.now() < restUntil) await sleep(5000); if (restUntil && Date.now() >= restUntil) { restUntil = 0; workStart = Date.now(); await log('사진 미리 넣기(전국) 5분 쉼 끝 — 다시 50분 받기'); } if (stop) break; continue; }
      if (Date.now() - chk > 300e3) { chk = Date.now(); if (await courtRuns()) { stop = true; st.rest = true; break; } }   // 새벽 1시 법원 물건이 시작되면 물러난다 — 다음 실행이 기다렸다 잇는다
      if (Date.now() < blockUntil) { await blockRest('쉬는 중'); continue; }   // 다른 줄이 막힘으로 쉬는 중이면 같이 쉰다
      const x = RETRY.length ? RETRY.shift() : list[i++];
      const cd = x.id.slice(0, 7); const cs = x.id.slice(7, 21); const seq = Math.max(1, Number(x.pn) || 1);
      const r = await one(sharp, cd, cs, seq, String(x.date || '')).catch((e) => ({ err: (/^대법원/.test(String(e && e.message)) ? String(e.message) : `스토리지 · 기타 ${why(e)}`).slice(0, 80) }));
      if (r && r.save) {   // 저장 실패 — 법원에 더 묻지 않고 DB 가 돌아올 때까지 기다렸다 이어서(이 물건은 다음 실행이 다시)
        st.err += 1; if (!(await waitDb(Math.max(1, RUN_MIN - (Date.now() - t0) / 60e3)))) { stop = true; break; } continue;
      }
      const mk = keyOf(x); const mdt = String(x.date || '');
      if (r === 'have' || (r && r.haveHollow)) { st.have += 1; memoSet(mk, r === 'have' ? [Date.now(), 0, 0, mdt] : [r.haveHollow, 0, 1, mdt]); continue; }
      if (r && r.block) { RETRY.push(x); await blockRest(r.block); continue; }   // 막힘 — 5분 쉬고 그 물건부터 다시(사용자 규칙 12-18 '끊기면 5분 후 다시, 묻지도 멈추지도 마')
      /* '없음'은 사진을 하나라도 받은 뒤에 확정(12-18 — 막힐 때 빈 응답이 '없음'으로 1,345건 적혔다). 잇달아 60번 · 새 사진 0이면 막힘으로 보고 멈춤, 확정 안 된 '없음'은 버려 다음 실행이 다시 묻는다 */
      if (r === 'hollow') { st.hollow = (st.hollow || 0) + 1; errRun = 0; NONE.run = 0; memoSet(mk, [Date.now(), 0, 1, mdt]); memoTick += 1; if (memoTick % 100 === 0) await memoSave(byCourt); if (st.hollow % 100 === 0) await log(`사진 미리 넣기(전국) 진행 중 — 처리 ${f0(i)}/${f0(list.length)} · 새로 ${f0(st.got)} · 사진 내려간 물건 ${f0(st.hollow)} · 이미 ${f0(st.have)}`); await sleep(PACE); continue; }   // 대법원이 답은 했고 사진만 없음 — 막힘 아님(12-18)
      if (r === 'none') { st.none += 1; errRun = 0; NONE.buf.push([mk, Date.now(), mdt, x]); NONE.run += 1; if (NONE.run >= 60) { RETRY.push(...NONE.buf.map((q) => q[3]).filter(Boolean)); NONE.buf = []; NONE.run = 0; await blockRest(`상세 없음 60번 이어짐 · 새 사진 0 · 응답 '${[...NONE_MSG.entries()].sort((p, q) => q[1] - p[1]).map(([m2, c2]) => `${m2 || '빈 글'} ${c2}`).slice(0, 2).join(' / ')}'`); continue; } } else if (r && r.got) { st.got += 1; st.pics += r.n; st.bytes += r.bytes; errRun = 0; memoSet(mk, [Date.now(), r.n, 0, mdt]); noneFlush(); } else { st.err += 1; st.errWhy = `${mk} ${(r && r.err) || ''}`.slice(0, 160); errRun += 1; if (errRun >= 5) { const w = `오류 ${errRun}번 이어짐(${r && r.err})`; errRun = 0; await blockRest(w); continue; } }
      if (r === 'none' || (r && r.got)) { memoTick += 1; if (memoTick % 100 === 0) await memoSave(byCourt); }   // 100건마다 표시 저장 — 실행이 끊겨도 남는다
      if (st.got && st.got % 100 === 0) await log(`사진 미리 넣기(전국) 진행 중 — 처리 ${f0(i)}/${f0(list.length)} · 새로 ${f0(st.got)}(사진 ${f0(st.pics)}장) · 이미 ${f0(st.have)} · ${Math.round((Date.now() - t0) / 60000)}분`);   // 중간 기록 — 다음 실행이 이 실행을 끊어도 남는다
      await sleep(PACE);
    }
  };
  await Promise.all(Array.from({ length: LANES }, (_, n) => sleep(n * 2500).then(lane)));   // 두 번째 줄은 조금 늦게 시작
  if (!st.blocked) noneFlush(); else st.noneDrop = NONE.buf.length;   // 막혀서 멈췄으면 확정 안 된 '없음'은 적지 않음
  st.left = Math.max(0, list.length - i);
  if (!DRY) await memoSave(byCourt);
  const gone = (DRY || process.env.SWEEP) ? await sweep(keep, t0 + RUN_MIN * 60e3) : '지우기 · 압축은 다 받은 뒤 따로';   // 아침 실행만 하던 것을 다 받은 뒤 따로(12-23)
  const f = (n) => n.toLocaleString('ko-KR');
  if (process.env.GITHUB_OUTPUT) { const fs = await import('fs'); fs.appendFileSync(process.env.GITHUB_OUTPUT, `left=${st.left}\nblocked=${st.blocked ? 1 : 0}\n`); }   // 남으면 워크플로가 다음 실행을 바로 건다
  await (DRY ? async (t) => console.log(t) : log)(`사진 미리 넣기(전국) — 대상 ${f(st.all)}건 · 이미 있음 ${f(st.have)} · 새로 ${f(st.got)}(사진 ${f(st.pics)}장 · ${Math.round(st.bytes / 1048576)}MB) · 사진 내려간 물건 ${f(st.hollow || 0)} · 상세 없음 ${st.none}${st.noneDrop ? `(막혀서 안 적음 ${st.noneDrop})` : ''} · 오류 ${st.err}${st.errWhy ? `(마지막 ${st.errWhy})` : ''}${st.left ? ` · 남음 ${f(st.left)}(다음 실행)` : ''}${st.blocked ? ` · 멈춤(${st.blocked})` : ''}${st.blockN ? ` · 막혀 5분 쉬고 다시 ${st.blockN}번(마지막 ${String(st.blockLast).slice(0, 60)})` : ''} · ${st.pick != null ? `고르기 ${st.pick}분 · ` : ''}${gone} · ${Math.round((Date.now() - t0) / 60000)}분`);
};
main().catch(async (e) => { await (DRY ? async (t) => console.log(t) : log)(`사진 미리 넣기 — 실패 ${String(e && e.message || e).slice(0, 120)}`); process.exit(1); });
// 사진 이어 받기 시작 12-16 20:07
// 사진 이어 받기 다시 시작 12-17 20:30 — 20:10 ipcheck 막힘 뒤 사용자 '3분 쉬었다 다시 돌려라'(코드는 그대로 · 4줄)
// 사진 이어 받기 다시 시작 12-17 18:20 — 18:06 '엉뚱한 응답'은 정상 응답(status 200)을 못 읽은 것, 그 물건만 오류로 넘기게 고침
// 사진 이어 받기 다시 시작 12-17 23:59 — 23:12 ipcheck 막힘 뒤 사용자 '또 돌려, 4줄로'
// 사진 이어 받기 다시 시작 12-17 01:10 — 00:52 ipcheck 막힘 뒤 사용자 '지금부터 두 줄로 쭉 받아'
// 사진 이어 받기 다시 시작 12-18 11:0x — 10:56 ipcheck 막힘 뒤 사용자 '사진이랑 서류 다시 돌려'
// 사진 이어 받기 다시 시작 12-18 12:52 — 12:05 ipcheck 막힘 뒤 사용자 '사진 받기는 다시 돌려'
// 사진 이어 받기 다시 시작 12-18 14:10 — 13:12 ipcheck 막힘 뒤 사용자 '사진이랑 서류 다시 받아'
// 사진 이어 받기 다시 시작 12-18 14:31 — 14:22 · 14:28 사진 없음 60번 막힘 뒤 사용자 '사진 다시 받아'
