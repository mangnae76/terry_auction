// 지도 상권 자료 만들기(2026-12-02) — 소상공인시장진흥공단 상가(상권)정보(공식)의 시도별 주요상권 경계 + 상권 안 상가 수를
// public/data/trade-zones-{시도코드}.json 으로 적는다. 화면(services/tradeZoneMap)은 이 파일만 읽는다 — 공공데이터 서버가 한꺼번에 묻는 요청을 막아(429) 브라우저에서 바로 받기엔 느리고 자주 실패했다.
// 공공데이터 키는 중계 서버가 붙인다. 자료 기준일이 바뀌면(분기) 다시 돌린다: node jobs/trade-zones/build.mjs 11 28 41
import { writeFileSync, mkdirSync } from 'node:fs';
const BASE = 'https://terry-auction-proxy.goldenboy-auction.workers.dev/api-data/B553077/api/open/sdsc2';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (path) => {
  for (let t = 0; t < 8; t += 1) {
    try {
      const res = await fetch(`${BASE}/${path}`, { headers: { Origin: 'https://terryauction-6b374.web.app' } });
      if (res.ok) { const j = await res.json(); if (j.header?.resultCode === '00' || j.header?.resultCode === '03') return j.body ?? {}; }
    } catch { /* 다시 */ }
    await sleep(800 * (t + 1));
  }
  throw new Error(`실패 ${path}`);
};
const ringOf = (wkt) => {
  const rings = [...wkt.matchAll(/\(\(([^()]+)\)/g)].map((m) => m[1].split(',').map((p) => p.trim().split(/\s+/).map(Number)).filter(([x, y]) => x && y));
  const ring = rings.sort((a, b) => b.length - a.length)[0] ?? [];
  const out = [];
  ring.forEach(([x, y]) => { const l = out[out.length - 1]; if (!l || Math.abs(l[0] - x) > 0.00004 || Math.abs(l[1] - y) > 0.00004) out.push([Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6]); });
  return out;
};
const short = (s) => s.replace(/특별자치시|특별자치도|특별시|광역시|도$/g, '').replace(/^(충청|경상|전라)(북|남)$/, (_, a, b) => `${a[0]}${b}`);
mkdirSync('public/data', { recursive: true });
for (const sido of process.argv.slice(2)) {
  const items = [];
  for (let page = 1; page <= 10; page += 1) { const b = await get(`storeZoneInAdmi?divId=ctprvnCd&key=${sido}&type=json&numOfRows=1000&pageNo=${page}`); const got = b.items ?? []; items.push(...got); if (got.length < 1000) break; }
  console.log(sido, '상권', items.length);
  const zones = [];
  for (const [i, it] of items.entries()) {
    const b = await get(`storeListInArea?divId=trarNo&key=${it.trarNo}&type=json&numOfRows=1&pageNo=1`);
    const n = Number(b.totalCount ?? 0); const hull = ringOf(it.coords);
    if (n > 0 && hull.length >= 3) zones.push({ n, hull, name: it.mainTrarNm, top: '' });
    if (i % 20 === 0) console.log(sido, i, '/', items.length);
    await sleep(250);
  }
  const best = zones.reduce((a, z) => (!a || z.n > a.n ? z : a), null);
  if (best && items[0]) best.top = `${short(items[0].ctprvnNm)} 1위`;
  const day = items[0]?.stdrDt ?? '';
  writeFileSync(`public/data/trade-zones-${sido}.json`, JSON.stringify({ at: day, zones }));
  console.log(sido, '끝', zones.length, '1위', best?.name, best?.n);
}
