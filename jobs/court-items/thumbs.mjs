// 매물 지도 카드 사진 · 값 미리 받기(2026-12-15 사용자 '새벽에 진행 물건 사진 미리 받아놔' · '슈퍼베이스에 넣어').
// 수도권 진행 물건마다 중계 서버 /api-court-thumb 를 한 번 부른다 — 중계 서버가 대법원 상세를 한 번 받아 사진(건물 전경 한 장) · 대지 · 특수 글을
// Supabase 보관함(court-thumb)에 넣는다. 이미 있는 물건은 건너뛴다(대법원에 다시 묻지 않음).
// 천천히(1.5초 간격) · 대법원이 막으면(503) 그 자리에서 멈추고 기록에 남긴다 — 우회하지 않는다.
// 목록 · 상세 사진은 같은 곳(물건 폴더의 p{번호}.jpg)에 한 번만 — 목록은 여기서 미리 한 장, 상세는 처음 연 사람이 넣는다(2026-12-16).
// 끝난 물건(진행 · 예정에 없고 최근 60일 매각결과에도 없는 것)은 보관함에서 지운다 — 8GB 한도 안에서.
const SB = process.env.SUPABASE_URL; const KEY = process.env.SUPABASE_SECRET_KEY;
const PROXY = process.env.PROXY || 'https://terry-auction-proxy.goldenboy-auction.workers.dev';
const MAX = Number(process.env.THUMB_MAX || 4000); const PACE = Number(process.env.THUMB_PACE || 1500);
const CAPITAL = /^(서울|의정부|고양|남양주|인천|부천|수원|성남|여주|평택|안산|안양)/;   // 수도권 법원(본원 · 지원)
const SHOP = /근린|상가|점포|판매|사무|업무/;   // 상가 — 감정평가 마지막 장(웹 courtThumbUrl 과 같은 구분)
if (!SB || !KEY) { console.log('Supabase 설정 없음 — 끝'); process.exit(0); }
const sb = (path) => fetch(`${SB}/rest/v1/${path}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
const sbStore = (path, init = {}) => fetch(`${SB}/storage/v1/object/${path}`, { ...init, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = async (text) => {   // 실행 기록(jobLog) — 운영 페이지가 읽는다
  console.log(text);
  await fetch(`${SB}/rest/v1/cache_docs`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ collection: 'jobLog', id: `courtThumbs-${new Date().toISOString().slice(0, 10)}`, saved_at: Date.now(), updated_at: new Date().toISOString(), payload: { text, at: new Date().toISOString() } }) }).catch(() => {});
};

/** 끝난 물건 지우기 + 사진 압축 — 보관함 court-thumb 를 한 바퀴 돈다(2026-12-16).
 *  · 사건(법원/사건번호) 폴더에 남은 물건(keep)이 하나도 없으면 사건 폴더 통째로(물건 폴더 + 사진 ph/) 지운다. 몇 개만 끝났으면 그 물건 폴더만.
 *  · 남는 사건의 사진(ph/)이 JPG 면 WebP(화질 75)로 같은 자리에 갈아 끼운다 — 약 3분의 1, 눈으로 차이 없음(사용자 '압축하고 사건마다 한 번 저장').
 *  읽기가 덜 된 날(물건 1만 건 미만)은 지우지 않는다(압축은 한다) */
const DRY = !!process.env.SWEEP_DRY;   // 세어 보기만(지우지 않고, 미리 받기 · 압축도 안 함)
const sweep = async (keep) => {
  const canDel = keep.size >= 10000;
  const cases = new Set([...keep].map((k) => k.split('/').slice(0, 2).join('/')));
  const ls = async (prefix) => { const out = []; for (let off = 0; ; off += 1000) { const r = await sbStore('list/court-thumb', { method: 'POST', body: JSON.stringify({ prefix, limit: 1000, offset: off }) }); const a = r.ok ? await r.json() : []; out.push(...a); if (a.length < 1000) break; } return out; };
  const del = async (files) => { if (!files.length) return true; if (DRY) return true; const r = await sbStore('court-thumb', { method: 'DELETE', body: JSON.stringify({ prefixes: files }) }); return r.ok; };
  let sharp = null; try { sharp = (await import('sharp')).default; } catch { sharp = null; }
  const st = { gone: 0, goneCase: 0, webp: 0, before: 0, after: 0, left: 0 };
  for (const c of await ls('')) {
    if (!/^B\d{6}$/.test(c.name)) continue;
    for (const s of await ls(`${c.name}/`)) {
      const ck = `${c.name}/${s.name}`; const live = cases.has(ck);
      for (const q of await ls(`${ck}/`)) {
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
        const files = (await ls(`${k}/`)).filter((f) => f.id).map((f) => `${k}/${f.name}`);
        if (files.length && await del(files)) { st.gone += 1; if (DRY && st.gone <= 5) console.log('지울 것', k, files.length); }
      }
    }
  }
  const mb = (b) => Math.round(b / 1048576);
  return `${DRY ? '세어 보기 — ' : ''}끝난 물건 지움 ${canDel ? `${st.gone}건 · 사건 사진 ${st.goneCase}건` : `안 함(물건 ${keep.size}건 — 읽기 덜 됨)`} · 남은 물건 ${st.left}건 · WebP ${st.webp}장(${mb(st.before)}MB → ${mb(st.after)}MB)`;
};

const main = async () => {
  const t0 = Date.now();
  const ids = ((await (await sb('cache_docs?select=id&collection=eq.courtItems')).json()) || []).map((d) => d.id).filter((id) => id !== '_state');
  const rows = []; const keep = new Set();   // keep — 지도에 나오는 물건(전국 진행 · 예정 + 최근 매각결과) 'cd/cs/seq'
  const keyOf = (x) => `${String(x.id).slice(0, 7)}/${String(x.id).slice(7, 21)}/${Math.max(1, Number(x.pn) || 1)}`;
  for (const id of ids) {   // 법원 하나씩(한 번에 다 읽으면 시간 제한)
    const d = ((await (await sb(`cache_docs?select=payload&collection=eq.courtItems&id=eq.${encodeURIComponent(id)}`)).json()) || [])[0];
    for (const x of (d && d.payload && d.payload.rows) || []) if (/^B\d{6}\d{14}/.test(String(x.id || ''))) { keep.add(keyOf(x)); if (CAPITAL.test(id) && !x.sched && !x.off) rows.push(x); }   // 미리 받기는 수도권 진행(공고 난 2주 안)만
  }
  const cut = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const rids = ((await (await sb('cache_docs?select=id&collection=eq.courtResults')).json()) || []).map((d) => d.id).filter((id) => String(id).slice(-7) >= cut.slice(0, 7));
  for (const id of rids) {
    const d = ((await (await sb(`cache_docs?select=payload&collection=eq.courtResults&id=eq.${encodeURIComponent(id)}`)).json()) || [])[0];
    for (const x of (d && d.payload && d.payload.rows) || []) if (/^B\d{6}\d{14}/.test(String(x.id || '')) && String(x.date || '') >= cut) keep.add(keyOf(x));
  }
  const seen = new Set(); const list = rows.filter((x) => { const k = `${x.id.slice(0, 21)}|${x.pn || 1}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const st = { all: list.length, have: 0, got: 0, none: 0, err: 0, blocked: '' };
  let asked = 0; let errRun = 0;
  for (const x of DRY ? [] : list) {
    if (asked >= MAX) break;
    const cd = x.id.slice(0, 7); const cs = x.id.slice(7, 21); const seq = Math.max(1, Number(x.pn) || 1); const shop = SHOP.test(String(x.kind || ''));
    const base = `${SB}/storage/v1/object/public/court-thumb/${cd}/${cs}/${seq}`;
    const br = await fetch(`${base}/brief.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const idx = br ? Number((shop ? br.iw : br.ia) ?? -1) : -1;
    const at = idx >= 0 && br.ph && br.ph[idx] ? `${SB}/storage/v1/object/public/court-thumb/${cd}/${cs}/ph/${br.ph[idx]}` : idx >= 0 ? `${base}/p${idx}.jpg` : `${base}/${shop ? 'w' : 'a'}.jpg`;   // 사건 폴더(ph/) — 예전 보관분은 물건 폴더
    const head = br ? await fetch(at, { method: 'HEAD' }).catch(() => null) : null;
    if ((head && head.ok) || (br && br.pic === false)) { st.have += 1; continue; }
    asked += 1;
    const r = await fetch(`${PROXY}/api-court-thumb?cd=${cd}&cs=${cs}&seq=${seq}&v=4${shop ? '&f=w' : ''}`, { headers: { 'User-Agent': 'myturn-thumbs' } }).catch(() => null);
    if (r && r.status === 503) { st.blocked = (await r.text().catch(() => '')).slice(0, 60) || '대법원 막힘'; break; }   // 막힘 — 그 자리에서 멈춤
    if (r && r.ok) { st.got += 1; errRun = 0; } else if (r && r.status === 404) { st.none += 1; errRun = 0; } else { st.err += 1; errRun += 1; if (errRun >= 5) { st.blocked = `오류 ${errRun}번 이어짐 — 멈춤`; break; } }
    await sleep(PACE);
  }
  const gone = await sweep(keep);
  await (DRY ? async (t) => console.log(t) : log)(`카드 사진 미리 받기 — 수도권 진행 ${st.all.toLocaleString('ko-KR')}건 · 이미 있음 ${st.have.toLocaleString('ko-KR')} · 새로 ${st.got.toLocaleString('ko-KR')} · 사진 없음 ${st.none} · 오류 ${st.err}${st.blocked ? ` · 멈춤(${st.blocked})` : ''} · ${gone} · ${Math.round((Date.now() - t0) / 60000)}분`);
};
main().catch(async (e) => { await (DRY ? async (t) => console.log(t) : log)(`카드 사진 미리 받기 — 실패 ${String(e && e.message || e).slice(0, 120)}`); process.exit(1); });
