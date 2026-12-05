// 국토교통부 부동산중개업 등록정보(브이월드 NED getEBOfficeInfo) — 시군구(5자리) 한 번에 다 받아 상호 · 지번으로 카카오 장소와 잇는다.
// 공식 자료라 전화번호 칸은 없다(2026-12-01 확인) — 대표(중개업자) 이름 · 영업 상태 · 등록번호만. 브라우저 7일 · 우리 DB(공용 캐시) 14일 · 새벽 미리 받기.
import { apiPath } from './apiBase';
import { DAY, sharedCached } from './sharedCache';

export type BrokerOffice = { name: string; boss: string; state: string; jibun: string; road: string; regNo: string };
const BASE = apiPath('/api-vworld');
const memo = new Map<string, Promise<BrokerOffice[]>>();

export const fetchBrokerOffices = (lawd5: string): Promise<BrokerOffice[]> => {
  if (!/^\d{5}$/.test(lawd5)) return Promise.resolve([]);
  if (!memo.has(lawd5)) memo.set(lawd5, (async () => {
    // 이 브라우저(7일) → 우리 DB(공용 캐시 brokerOffices) → 브이월드(2026-12-03 DB 에도 — 시군구마다 같은 목록을 사람마다 받지 않게).
    // 12-05 — GitHub 가 새벽에 6일 지난 시군구를 미리 받아 둔다(preload-broker.yml). DB 기한 14일은 새벽 실행이 한두 번 빠져도 버티게
    const out = await sharedCached<BrokerOffice[]>({
      collection: 'brokerOffices', id: lawd5, browserKey: `ebOffice1_${lawd5}`, browserTtl: 7 * DAY, dbTtl: 14 * DAY, ok: (v) => !!v && v.length > 0,
      fetch: async () => {
        const got: BrokerOffice[] = [];
        try {
          for (let page = 1; page <= 20; page += 1) {
            const qs = new URLSearchParams({ ldCode: lawd5, format: 'json', numOfRows: '1000', pageNo: String(page) });
            const res = await fetch(`${BASE}/ned/data/getEBOfficeInfo?${qs.toString()}`);
            if (!res.ok) break;
            const json = (await res.json()) as { EDOffices?: { totalCount?: string; field?: Array<Record<string, string>> } };
            const rows = json.EDOffices?.field ?? [];
            rows.forEach((r) => got.push({ name: r.bsnmCmpnm ?? '', boss: r.brkrNm ?? '', state: r.sttusSeCodeNm ?? '', jibun: r.mnnmadr ?? '', road: r.rdnmadr ?? '', regNo: r.jurirno ?? '' }));
            if (rows.length < 1000 || got.length >= Number(json.EDOffices?.totalCount ?? 0)) break;
          }
        } catch { /* 받은 데까지 */ }
        return got.length ? got : null;
      },
    });
    if (!out?.length) memo.delete(lawd5);
    return out ?? [];
  })());
  return memo.get(lawd5)!;
};

/** 상호 비교용 — 띄어쓰기 · (주) · '공인중개사사무소/공인중개사/부동산' 꼬리를 떼고 본다 */
const core = (s: string) => { let v = s.replace(/\s|\(주\)|주식회사|㈜/g, ''); for (;;) { const n = v.replace(/(공인중개사사무소|공인중개사무소|공인중개사|중개사무소|부동산중개|부동산)$/, ''); if (n === v || !n) return v; v = n; } };
/** 지번 끝 '동 번지'(예: 검암동 661-4) */
const dongLot = (s: string) => { const m = s.trim().match(/(\S+[동리가])\s+(산?\d+(?:-\d+)?)$/); return m ? `${m[1]} ${m[2]}` : ''; };

/** 카카오 장소 → 등록 사무소. 상호가 같으면 그것, 아니면 같은 지번에 상호 일부가 겹치는 한 곳. 못 찾으면 null(추정해 붙이지 않는다) */
export const matchOffice = (list: BrokerOffice[], name: string, jibunAddr: string): BrokerOffice | null => {
  const c = core(name);
  if (!c) return null;
  const same = list.filter((o) => core(o.name) === c);
  if (same.length === 1) return same[0]!;
  const lot = dongLot(jibunAddr);
  const pool = same.length > 1 ? same : list;
  if (!lot) return null;
  const atLot = pool.filter((o) => dongLot(o.jibun) === lot);
  if (same.length > 1) return atLot.length === 1 ? atLot[0]! : null;
  const near = atLot.filter((o) => { const oc = core(o.name); return oc.length >= 2 && (oc.includes(c) || c.includes(oc)); });
  return near.length === 1 ? near[0]! : null;
};
