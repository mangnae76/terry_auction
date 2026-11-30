// 새벽 실거래 적재 — 매일 새벽 1시 17분(한국)에 GitHub Actions 가 돌린다 (.github/workflows/trade-nightly.yml).
//
//  1) 대상: 지금까지 누군가 조회해서 DB(cacheTradeMonth)에 남은 지역 · 종류 (+ EXTRA_TARGETS 로 손으로 더한 것)
//          + ALWAYS_LAWD 시군구(기본 안산 상록 · 단원, 인천 서해 · 미추홀 · 부평) × 모든 종류 — 늘 받는다
//          (+ ALWAYS_SIDO 를 주면 그 시도의 모든 시군구 × 모든 종류 — 기본은 비움. 인천 · 경기 전체는 저장량 때문에 보류, 2026-11-01)
//     지역 표(src/services/regionCodes.ts)에 없는 코드는 건너뛴다 — 개편 전 옛 코드(인천 중구 28110 등)는 0건만 와서
//  2) 이미 있는 건 다시 받지 않는다 — 달이 끝나고 60일 지난 뒤에 받아 둔 달은 '확정'(rtms.mjs monthFinalAt)
//  3) 아직 바뀌는 달(끝난 지 60일 안 된 달 · 대략 최근 3달): 날마다 새로 받아 덮어쓴다 — 신고 기한 30일 · 늦은 계약해제
//  4) 지난 달(4년치까지): 없거나 확정 전에 받아 둔 달만 — 하룻밤 BACKFILL_BUDGET 번까지, 최근 달부터
//  화면은 이 문서를 먼저 읽으므로, 여기서 채워 둔 달은 국토부를 부르지 않는다.
//
// 환경변수
//  FIREBASE_SERVICE_ACCOUNT  서비스 계정 JSON (GitHub 비밀값)
//  SUPABASE_URL · SUPABASE_SECRET_KEY  Supabase(순차 이전) — 있으면 cache_docs · trades 에도 같이 적는다(비밀 키는 GitHub 비밀값)
//  DATA_GO_KR_KEY            공공데이터포털 서비스키 (GitHub 비밀값)
//  EXTRA_TARGETS             손으로 더할 지역 — '28260:villa,11200:apt' (종류 apt · villa · officetel · single · commercial)
//  ALWAYS_LAWD               늘 받을 시군구 5자리 — 기본 '41271,41273,28275,28177,28237' (안산은 구 코드로만 거래가 온다)
//  ALWAYS_SIDO               늘 받을 시도 — 예 '인천광역시,경기도' (그 시도의 지역 표 시군구 × 모든 종류). 기본은 비움
//  BACKFILL_BUDGET           하룻밤 지난 달 채우기에 쓸 최대 호출 수 (기본 1500)
//  DRY_RUN=1                 DB 없이 EXTRA_TARGETS 의 아직 바뀌는 달만 받아 건수만 찍는다 (시험용)
//  COUNT_ONLY=1              국토부는 부르지 않고 대문 숫자만 다시 센다 (Actions 에서 손으로)
//
// 끝나면 DB 전체(사용자 조회분 + 새벽 적재분 — 같은 지역 · 같은 달은 문서 한 장이라 겹치지 않는다)를 세어
// 대문(로그인 전) 숫자 한 장 publicStats/landing 에 적는다 — '전국 실거래 데이터' · '분석 가능한 단지'
import { appendFileSync, readFileSync } from 'node:fs';
import { COLLECTION, KIND_PATHS, PATHS, QuotaError, addLandingDoc, docId, fetchMonth, kindNameOf, regionNames, monthFinalAt, newLandingCount, parseDocId, regionTable, saveJobLog, saveMonthToSupabase, sbDelete, supabaseOn, ymdAgo } from './rtms.mjs';

const HISTORY_MONTHS = Number(process.env.HISTORY_MONTHS) || 37;   // 3년치(이번 달 포함 37달) — 2026-12-01 사용자 '3년만 남기고'. 예전 49(4년)        // 손품조사 4년치 = 4년 전 그달부터 이번 달까지. 손으로 돌릴 때 줄일 수 있다(인천 1년치 = 13, 2026-11-10)
const ONLY_EXTRA = process.env.ONLY_EXTRA === '1';   // 손으로 더한 지역(EXTRA_TARGETS)만 — DB 에 있는 다른 지역은 건드리지 않는다
const MAX_DOC_BYTES = 1_000_000;  // Firestore 문서 한도(1MiB) 안쪽
const CONCURRENCY = 4;

const DRY = process.env.DRY_RUN === '1';
const COUNT_ONLY = process.env.COUNT_ONLY === '1';
const serviceKey = process.env.DATA_GO_KR_KEY ?? '';
const budget = Number(process.env.BACKFILL_BUDGET ?? 1500) || 0;
const alwaysLawd = (process.env.ALWAYS_LAWD ?? '41271,41273,28275,28177,28237').split(',').map((s) => s.trim()).filter((s) => /^\d{5}$/.test(s));
const alwaysSido = (process.env.ALWAYS_SIDO ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const table = regionTable(readFileSync(new URL('../../src/services/regionCodes.ts', import.meta.url), 'utf8'));
const knownCodes = new Set(Object.values(table).flat());
const names = regionNames(readFileSync(new URL('../../src/services/regionCodes.ts', import.meta.url), 'utf8'));
const nameOf = (lawdCd5) => names[lawdCd5] ?? lawdCd5;
const LOG_LINES = [];
const log = (...a) => { const line = [new Date().toISOString().slice(11, 19), ...a].join(' '); console.log(line); if (LOG_LINES.length < 400) LOG_LINES.push(line); };
/** 한 번만 받기(2026-12-01 인천) — ONLY_SIDO 그 시도만 · SKIP_EXISTING 이미 있는 달(확정 전이라도)은 건너뜀 */
const ONLY_SIDO = (process.env.ONLY_SIDO ?? '').trim();
const SKIP_EXISTING = process.env.SKIP_EXISTING === '1';
const JOB_ID = `trade-${process.env.GITHUB_RUN_ID ?? 'local'}`;
/** 정리 모드(2026-12-01 사용자 '3년치만 남기고 지워') — 이 달(YYYYMM)보다 오래된 실거래 달 묶음 · 줄을 Firebase · Supabase 에서 지운다. 받지는 않는다 */
const PRUNE_BEFORE = /^\d{6}$/.test(process.env.PRUNE_BEFORE ?? '') ? process.env.PRUNE_BEFORE : '';

if (!serviceKey && !COUNT_ONLY) { console.error('DATA_GO_KR_KEY 가 없습니다'); process.exit(1); }

/** 대문 숫자 — DB 의 달 문서를 100장씩 읽어 센다(한꺼번에 다 올리면 메모리가 모자랄 수 있다) */
const writeLandingStats = async (db, fs) => {
  const acc = newLandingCount();
  let last = null; let docs = 0;
  for (;;) {
    let q = db.collection(COLLECTION).select('payload').orderBy(fs.FieldPath.documentId()).limit(100);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    snap.docs.forEach((d) => { const pl = d.get('payload'); addLandingDoc(acc, d.id, pl && pl.rows); docs += 1; });
    last = snap.docs[snap.docs.length - 1];
  }
  const ref = db.collection('publicStats').doc('landing');
  // 전일 대비 — 어제 적은 건수(baseTrades)와의 차이. 같은 날 다시 세면(손으로 COUNT_ONLY) 어제 기준을 그대로 쓴다
  const prev = (await ref.get()).data() ?? {};
  const now = Date.now();
  const kstDay = (ms) => new Date(ms + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const sameDay = prev.at && kstDay(prev.at) === kstDay(now);
  const base = Number(sameDay && prev.baseTrades > 0 ? prev.baseTrades : prev.trades) || 0;
  const out = {
    trades: acc.trades, complexes: acc.complexKeys.size, districts: acc.lawds.size, docs, at: now, source: 'nightly',
    baseTrades: base || acc.trades, dayDelta: base > 0 ? acc.trades - base : 0,
  };
  await ref.set(out);
  log(`대문 숫자 — 실거래 ${out.trades.toLocaleString()}건(전일 대비 ${out.dayDelta >= 0 ? '+' : ''}${out.dayDelta.toLocaleString()}) · 단지 ${out.complexes.toLocaleString()}곳 · 시군구 ${out.districts} · 문서 ${docs.toLocaleString()}장`);
};

/** 'lawd:kind,…' → [{ lawdCd5, path }] */
const extraTargets = () => (process.env.EXTRA_TARGETS ?? '').split(',').map((s) => s.trim()).filter(Boolean).flatMap((s) => {
  const [lawdCd5, kind] = s.split(':');
  const paths = KIND_PATHS[kind];
  if (!/^\d{5}$/.test(lawdCd5) || !paths) { console.warn(`모르는 대상 건너뜀: ${s}`); return []; }
  return paths.map((path) => ({ lawdCd5, path }));
});

/** 여럿을 n 개씩 나눠 돌린다 */
const pool = async (jobs, n) => {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < jobs.length) { const j = jobs[i]; i += 1; await j(); }
  }));
};

/** 실행 화면(GitHub Actions 요약)에 어느 지역 · 종류를 몇 달 받았는지 표로 남긴다(2026-11-10) */
const writeSummary = (stat, per) => {
  const file = process.env.GITHUB_STEP_SUMMARY;
  const rows = [...per.values()].sort((a, b) => a.lawdCd5.localeCompare(b.lawdCd5) || kindNameOf(a.path).localeCompare(kindNameOf(b.path)));
  const regions = [...new Set(rows.map((r) => nameOf(r.lawdCd5)))];
  const lines = [
    `## 실거래 적재 — ${process.env.RUN_LABEL || (ONLY_EXTRA ? '손으로 더한 지역' : '새벽 정기')}`,
    '',
    `- 받을 달 ${HISTORY_MONTHS}개 (${ymdAgo(HISTORY_MONTHS - 1).slice(0, 4)}.${ymdAgo(HISTORY_MONTHS - 1).slice(4)} ~ ${ymdAgo(0).slice(0, 4)}.${ymdAgo(0).slice(4)})${ONLY_EXTRA ? ' · 손으로 더한 지역만' : ''}`,
    `- 지역 ${regions.length}곳 — ${regions.join(', ')}`,
    `- 저장 ${stat.written.toLocaleString()}달 · 0건 ${stat.empty.toLocaleString()} · 실패 ${stat.failed} · 한도 ${stat.quota} · 국토부 호출 ${stat.calls.toLocaleString()}`,
    '',
    '| 지역 | 종류 | 저장한 달 | 거래 건수 | 이미 있어 건너뜀 | 실패 |',
    '|---|---|---:|---:|---:|---:|',
    ...rows.map((r) => `| ${nameOf(r.lawdCd5)} | ${kindNameOf(r.path)} | ${r.months} | ${r.rows.toLocaleString()} | ${r.skipped} | ${r.failed} |`),
    '',
  ];
  if (DRY || !file) return;
  try { appendFileSync(file, lines.join('\n')); } catch (err) { log(`요약 못 적음 — ${err instanceof Error ? err.message : err}`); }
};

const main = async () => {
  let db = null; let FieldValue = null;
  /** 문서 이름 → 적어 둔 시각(ms) */
  const saved = new Map();
  if (!DRY) {
    const { initializeApp, cert } = await import('firebase-admin/app');
    const fs = await import('firebase-admin/firestore');
    initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT ?? '{}')) });
    db = fs.getFirestore(); FieldValue = fs.FieldValue;
    if (COUNT_ONLY) { await writeLandingStats(db, fs); return; }
    const snap = await db.collection(COLLECTION).select('savedAt').get();
    snap.docs.forEach((d) => saved.set(d.id, Number(d.get('savedAt')) || 0));
    log(`DB 에 있는 달 문서 ${saved.size.toLocaleString()}개`);
  }
  if (PRUNE_BEFORE && !DRY) {
    const old = [...saved.keys()].filter((id) => { const m = /_(\d{6})$/.exec(id); return m && m[1] < PRUNE_BEFORE; });
    const yms = [...new Set(old.map((id) => id.slice(-6)))].sort();
    log(`정리 — ${PRUNE_BEFORE} 전 달 문서 ${old.length.toLocaleString()}개(${yms[0] ?? '-'} ~ ${yms[yms.length - 1] ?? '-'}) 지움 시작`);
    // Firebase — 달 묶음
    const bw = db.bulkWriter(); old.forEach((id) => bw.delete(db.collection(COLLECTION).doc(id))); await bw.close();
    log(`Firebase 달 묶음 ${old.length.toLocaleString()}개 지움`);
    // Firebase — 기간이 바뀐 단지 이력 캐시(10년 · 4년 열쇠). 하루짜리 캐시라 3년 열쇠로 다시 생긴다
    let ph = 0;
    for (const c of ['cachePlaceHistory', 'cachePlaceHistoryV2']) {
      const snap = await db.collection(c).select().get(); const w = db.bulkWriter(); snap.docs.forEach((d) => { w.delete(d.ref); ph += 1; }); await w.close();
    }
    log(`Firebase 단지 이력 캐시 ${ph.toLocaleString()}개 지움`);
    if (supabaseOn()) {
      let docs = 0; let rows = 0;
      for (let i = 0; i < old.length; i += 100) docs += await sbDelete(`cache_docs?collection=eq.${COLLECTION}&id=in.(${old.slice(i, i + 100).map((x) => `"${x}"`).join(',')})`);
      const sbYms = new Set(yms);
      for (let y = 2006; y <= Number(PRUNE_BEFORE.slice(0, 4)); y += 1) for (let m = 1; m <= 12; m += 1) { const ym = `${y}${String(m).padStart(2, '0')}`; if (ym < PRUNE_BEFORE) sbYms.add(ym); }
      for (const ym of [...sbYms].sort()) rows += await sbDelete(`trades?ym=eq.${ym}`);
      const phs = await sbDelete('cache_docs?collection=in.(cachePlaceHistory,cachePlaceHistoryV2)');
      log(`Supabase 달 묶음 ${docs.toLocaleString()}개 · 실거래 줄 ${rows.toLocaleString()}줄 · 단지 이력 캐시 ${phs.toLocaleString()}개 지움`);
    }
    try { await writeLandingStats(db, await import('firebase-admin/firestore')); } catch (err) { log(`대문 숫자 못 적음 — ${err instanceof Error ? err.message : err}`); }
    await saveJobLog(JOB_ID, { ok: true, label: 'prune', lines: LOG_LINES });
    return;
  }

  // 대상 지역 · 종류
  const targets = new Map();
  const add = (t) => targets.set(`${t.lawdCd5}|${t.path}`, t);
  if (ONLY_SIDO) {
    for (const lawdCd5 of table[ONLY_SIDO] ?? []) for (const path of Object.values(PATHS)) add({ lawdCd5, path });
    log(`${ONLY_SIDO}만 — ${(table[ONLY_SIDO] ?? []).length}개 시군구 × ${Object.values(PATHS).length}종류${SKIP_EXISTING ? ' · 이미 있는 달은 건너뜀' : ''}`);
  } else if (!ONLY_EXTRA) {
    for (const sido of alwaysSido) for (const lawdCd5 of table[sido] ?? []) for (const path of Object.values(PATHS)) add({ lawdCd5, path });
    for (const lawdCd5 of alwaysLawd) for (const path of Object.values(PATHS)) add({ lawdCd5, path });
    let stale = 0;
    for (const id of saved.keys()) { const p = parseDocId(id); if (!p) continue; if (knownCodes.has(p.lawdCd5)) add(p); else stale += 1; }
    if (stale) log(`지역 표에 없는 옛 코드 문서 ${stale.toLocaleString()}개는 건너뜀`);
  }
  extraTargets().forEach(add);
  log(`받을 달 ${HISTORY_MONTHS}개${ONLY_EXTRA ? ' · 손으로 더한 지역만' : ''}`);
  const list = [...targets.values()];
  log(`대상 ${list.length}개 (지역 × 종류)`);
  log(`대상 지역 — ${[...new Set(list.map((t) => nameOf(t.lawdCd5)))].join(', ')}`);
  if (!list.length) { log('대상이 없습니다 — 끝'); return; }

  const blocked = new Set();   // 오늘 한도에 걸린 주소
  const stat = { written: 0, empty: 0, tooBig: 0, failed: 0, calls: 0, quota: 0 };
  /** 지역 · 종류마다 — 저장한 달 · 거래 건수 · 확정이라 건너뛴 달 · 실패(요약 표) */
  const per = new Map();
  const perOf = (lawdCd5, path) => { const k = `${lawdCd5}|${path}`; if (!per.has(k)) per.set(k, { lawdCd5, path, months: 0, rows: 0, skipped: 0, failed: 0 }); return per.get(k); };
  const failures = [];

  const one = async ({ lawdCd5, path }, ymd) => {
    if (blocked.has(path)) return;
    const id = docId(lawdCd5, path, ymd);
    try {
      const { result, calls } = await fetchMonth({ path, lawdCd5, ymd, serviceKey });
      stat.calls += calls;
      if (!result.rows.length) stat.empty += 1;
      if (DRY) { log(`${id} ${result.rows.length}건`); return; }
      const payload = JSON.parse(JSON.stringify(result));   // undefined 없애기 (Firestore 는 못 받는다)
      if (Buffer.byteLength(JSON.stringify(payload)) > MAX_DOC_BYTES) { stat.tooBig += 1; return; }
      await db.collection(COLLECTION).doc(id).set({ savedAt: Date.now(), updatedAt: FieldValue.serverTimestamp(), payload });
      stat.written += 1;
      // Supabase 에도(같이 쓰기 — 2026-11-30 순차 이전). 실패해도 Firebase 저장은 그대로, 건수만 센다
      if (supabaseOn()) { try { await saveMonthToSupabase({ lawdCd5, path, ymd, payload }); stat.sb = (stat.sb ?? 0) + 1; } catch (e) { stat.sbFail = (stat.sbFail ?? 0) + 1; if (failures.length < 20) failures.push(`${id} ${e instanceof Error ? e.message : e}`); } }
      const pp = perOf(lawdCd5, path); pp.months += 1; pp.rows += result.rows.length;
    } catch (err) {
      stat.calls += 1;
      if (err instanceof QuotaError) {
        stat.quota += 1;
        if (!blocked.has(path)) log(`${err.message} — 오늘은 그만: ${path}`);
        blocked.add(path);
        return;
      }
      stat.failed += 1; perOf(lawdCd5, path).failed += 1;
      if (failures.length < 20) failures.push(`${id} ${err instanceof Error ? err.message : err}`);
    }
  };

  // 달마다 — 확정된 달은 건너뛰고, 아직 바뀌는 달은 모두 새로, 지난 달은 비었거나 확정 전에 받은 것만
  const now = Date.now();
  const live = []; const older = []; let done = 0;
  for (let age = 0; age < HISTORY_MONTHS; age += 1) {
    const ymd = ymdAgo(age); const finalAt = monthFinalAt(ymd);
    for (const t of list) {
      const at = saved.get(docId(t.lawdCd5, t.path, ymd));
      if (at && (SKIP_EXISTING || at >= finalAt)) { done += 1; perOf(t.lawdCd5, t.path).skipped += 1; continue; }        // 확정 뒤에 받아 둠 — 다시 받지 않는다
      if (finalAt > now) live.push([t, ymd]);                  // 아직 바뀌는 달
      else older.push([t, ymd]);                               // 지난 달 — 없거나 확정 전에 받아 둔 것
    }
  }
  log(`확정이라 건너뜀 ${done.toLocaleString()} · 아직 바뀌는 달 ${live.length.toLocaleString()} · 채울 지난 달 ${older.length.toLocaleString()}`);

  // 1) 아직 바뀌는 달 — 모두 새로
  await pool(live.map(([t, ymd]) => () => one(t, ymd)), CONCURRENCY);
  log(`아직 바뀌는 달 끝 — 호출 ${stat.calls}`);

  // 2) 지난 달 — 최근 달부터, 정한 호출 수까지
  if (!DRY && budget > 0) {
    const start = stat.calls;
    await pool(older.map(([t, ymd]) => () => (stat.calls - start >= budget ? undefined : one(t, ymd))), CONCURRENCY);
    log(`지난 달 채우기 끝 (오늘 최대 호출 ${budget})`);
  }

  if (!DRY) { try { await writeLandingStats(db, await import('firebase-admin/firestore')); } catch (err) { log(`대문 숫자 못 적음 — ${err instanceof Error ? err.message : err}`); } }
  log(`끝 — 저장 ${stat.written} · 0건 ${stat.empty} · 너무 커서 못 담음 ${stat.tooBig} · 실패 ${stat.failed} · 한도 · 미신청 ${stat.quota} · 국토부 호출 ${stat.calls}`);
  failures.forEach((f) => log(`실패 ${f}`));
  writeSummary(stat, per);
  await saveJobLog(JOB_ID, { ok: true, label: process.env.RUN_LABEL ?? '', stat, lines: LOG_LINES });
  // 하나도 못 받았으면 실패로 끝내 GitHub 가 알리게 한다
  if (stat.written === 0 && !DRY && stat.failed + stat.quota > 0) process.exit(1);
};

main().catch(async (err) => { console.error(err); log(`멈춤 — ${err instanceof Error ? err.stack ?? err.message : err}`); await saveJobLog(JOB_ID, { ok: false, label: process.env.RUN_LABEL ?? '', lines: LOG_LINES }); process.exit(1); });
