// 주소에 건물명이 빠진 물건이 있다 ('검암동 637-2 4층403호').
// 정보요약에 손으로 적어 둔 건물명을 '보여 줄 때만' 지번 뒤에 끼워 넣는다.
// 저장된 주소 자체는 건드리지 않는다 — 지역 해석과 국토부 실거래 조회가 그 값을 쓴다.
// 이 규칙을 쓰는 화면이 둘(물건상세·선정물건 목록)이라 한곳에 둔다.

/** 동·층·호를 가리키는 토막인가 — '101동', '2층203호', '지하1층', 'B01호' */
export const isUnitToken = (t: string) =>
  (/^제?\d/.test(t) && /[동층호]/.test(t)) || /^(지하|B\d)/i.test(t);

/** 번지(숫자 또는 '숫자-숫자')가 몇 번째 토막인가 — 없으면 -1 */
const lastLotIndex = (parts: string[]) => {
  let last = -1;
  parts.forEach((t, i) => { if (/^\d+(-\d+)?$/.test(t)) last = i; });
  return last;
};

/** 주소에 이미 건물명이 들어 있나.
 *  '101동' 처럼 동 번호만 있는 건 이름으로 치지 않는다 — 그런 물건이야말로 손으로 적어야 한다. */
export const hasBuildingName = (address: string): boolean => {
  const parts = String(address ?? '').split(/\s+/).filter(Boolean);
  const last = lastLotIndex(parts);
  if (last < 0) return false;
  for (let i = last + 1; i < parts.length; i += 1) {
    const t = parts[i];
    if (/^제?\d+동$/.test(t)) continue;
    if (isUnitToken(t)) break;
    return true;
  }
  return false;
};

/** 보여 줄 주소 — 주소에 건물명이 없을 때만 적어 둔 이름을 지번 바로 뒤에 끼운다 */
export const addressWithName = (address: string, name?: string | null): string => {
  const addr = String(address ?? '');
  const nm = String(name ?? '').trim();
  if (!nm || !addr || addr.includes(nm) || hasBuildingName(addr)) return addr;
  const parts = addr.split(/\s+/).filter(Boolean);
  const last = lastLotIndex(parts);
  if (last < 0) return `${addr} ${nm}`.trim();
  return [...parts.slice(0, last + 1), nm, ...parts.slice(last + 1)].join(' ');
};

/** 물건 주소를 화면에 보여 줄 꼴 — 주소에 건물명이 없으면 건물명 칸(sum.buildingName)을 지번 뒤에 끼운다.
 *  그 칸은 사용자가 적었거나, 적지 않았으면 건축물대장 건물명으로 저절로 채워진다(services/buildingNameFill).
 *  임장경로 · 입찰달력 · 휴지통 등 주소를 글로 보여 주는 화면은 모두 이것 하나로 */
export const shownAddressOf = (a?: { address?: string | null; basicSummary?: Record<string, string> | null } | null): string =>
  dropKnownFloor(letterDongText(addressWithName(a?.address ?? '', a?.basicSummary?.['sum.buildingName'])));   // 보이는 주소 — 동은 알파벳(A동) · 호수로 아는 층은 뗀다

/** 짧은 주소 — 건물명을 끼운 주소(shownAddressOf)에서 읍 · 면 · 동부터 끝까지('검암동 597-4 DS리치빌 2층 203호').
 *  홈 일정 · 최근 분석 · 마이페이지 최근 작성처럼 한 줄에 물건을 적는 곳이 같이 쓴다 */
export const shownPlaceOf = (a?: { address?: string | null; basicSummary?: Record<string, string> | null } | null): string => {
  const p = shownAddressOf(a).split(/\s+/).filter(Boolean);
  const i = p.findIndex((t) => /[동읍면리가]$/.test(t) && !/^\d/.test(t));
  return (i >= 0 ? p.slice(i) : p.slice(-3)).join(' ');
};

/** 카드 주소 — 구(없으면 시 · 군)부터 호까지, 층은 뺀다('서구 검암동 597-4 DS리치빌 203호'). 관심물건 카드(앱) — 웹 카드와 같은 꼴(2026-12-20 사용자 '구까지는 쓰는 게') */
export const cardPlaceOf = (a?: { address?: string | null; basicSummary?: Record<string, string> | null } | null): string => {
  const p = shownAddressOf(a).split(/\s+/).filter(Boolean);
  const i = p.findIndex((t) => /[동읍면리가]$/.test(t) && !/^\d/.test(t));
  const from = i > 0 && /[시군구]$/.test(p[i - 1]) && !/(특별|광역|자치)시$/.test(p[i - 1]) ? i - 1 : i;
  return (i >= 0 ? p.slice(from) : p.slice(-3)).join(' ')
    .replace(/(^|\s)(제\s*)?(지하\s*)?\d+\s*층\s*(?=\S*호)/, '$1').replace(/(^|\s)제(?=\d+호)/g, '$1').trim();
};

/** 보여 줄 주소를 세 토막으로 가른다 — 손으로 적어 둔 건물명만 따로 칠하려고.
 *  이름을 안 적었거나 주소에서 못 찾으면 before 에 주소를 통째로 담아 돌려준다. */
/** 주소 안에 이미 적힌 건물명 — 지번 바로 뒤에서 동·층·호 앞까지 ('… 679-2, 부경캐슬 3층 304호' → '부경캐슬').
 *  없으면 ''. 손으로 적은 건물명이 없는 물건도 같은 꼴(이름 파랗게 · 동호 따로)로 보이게 쓴다 (BUG-0011) */
export const buildingNameOf = (address: string): string => {
  const parts = String(address ?? '').split(/\s+/).filter(Boolean);
  const bare = parts.map((t) => t.replace(/,$/, ''));
  const last = lastLotIndex(bare);
  if (last < 0) return '';
  const out: string[] = [];
  for (let i = last + 1; i < parts.length; i += 1) {
    const t = bare[i];
    if (!t || /^[([]/.test(t) || /^제?\d+동$/.test(t) || isUnitToken(t)) break;
    out.push(t);
    if (parts[i].endsWith(',')) break;
  }
  return out.join(' ');
};

export const addressNameParts = (
  address: string,
  name?: string | null,
): { before: string; name: string; after: string } => {
  const nm = String(name ?? '').trim() || buildingNameOf(address);
  const full = addressWithName(address, nm);
  const at = nm ? full.indexOf(nm) : -1;
  if (at < 0) return { before: full, name: '', after: '' };
  return { before: full.slice(0, at), name: nm, after: full.slice(at + nm.length) };
};

/** 동 표시 규칙(2026-12-13 사용자 '알파벳으로 A동, B동. 규칙이야') — 법원 주소의 '에이동' · '비동'을 'A동' · 'B동'으로.
 *  지번(숫자) 뒤에 따로 선 낱말만 바꾼다 — 지명 '이동' · '지동' · '시동'과 헷갈리는 이 · 지 · 시는 바꾸지 않는다 */
const LETTER_DONG: Record<string, string> = { 에이치: 'H', 에이: 'A', 에프: 'F', 비: 'B', 씨: 'C', 디: 'D' };
export const letterDongText = (address?: string | null): string => {
  const s = String(address ?? '');
  const firstNum = s.search(/\d/);
  if (firstNum < 0) return s;
  return s.replace(/(^|\s)(에이치|에이|에프|비|씨|디)동(?=\s|$|,|\d)/g, (m, sp: string, k: string, at: number) => (at > firstNum ? `${sp}${LETTER_DONG[k]}동` : m));
};

/** 호수로 층을 알 수 있으면 층을 뗀다(2026-12-14 사용자) — '2층202호' · '4층 403호' → '202호' · '403호'.
 *  호수 앞자리가 층과 같고 그보다 길 때만. 지하('지하1층 비01호') · '2층 2호'처럼 호수로 층을 모르면 그대로 */
export const dropKnownFloor = (address?: string | null): string => String(address ?? '').replace(/(^|\s)(지하\s*)?(\d+)층\s*(\d+)호/g, (m, sp: string, under: string | undefined, fl: string, ho: string) => (!under && ho.length > fl.length && ho.startsWith(fl) ? `${sp}${ho}호` : m));

/** 건물 · 단지 이름만 있을 때(지번 없음) — '아이원파크 에이동' → '아이원파크 A동'. 이름 뒤에 따로 선 낱말만(동 표시 규칙) */
export const letterDongName = (name?: string | null): string => String(name ?? '').replace(/(\s)(에이치|에이|에프|비|씨|디)동(?=\s|$|\d)/g, (_m, sp: string, k: string) => `${sp}${LETTER_DONG[k]}동`);

/** 보여 줄 주소를 네 토막으로 — 건물명과 호수만 파랗게 칠하려고.
 *  '어느 집인지'를 가리키는 두 토막이라 지번과 섞이면 눈이 한 번 더 간다.
 *  tweak 은 토막을 내기 전에 주소를 손보는 자리다 (물건상세는 '4층403호'의 층을 뗀다).
 *  쓰는 화면이 셋(물건상세 상단·선정물건 카드·휴지통/보관함 목록)이라 여기 둔다. */
export const addressParts = (
  address: string,
  name?: string | null,
  tweak: (part: string) => string = (part) => part,
): { before: string; name: string; mid: string; unit: string } => {
  const split = addressNameParts(dropKnownFloor(letterDongText(address)), name);   // '에이동' → 'A동'(동 표시 규칙) · 호수로 아는 층은 뗀다
  const tail = tweak(split.after);
  // 끝에 붙은 호수만 떼어 낸다 — '403호' · '제비0101호' · 'B01호'.
  // '4층403호' 처럼 층이 붙어 와도 층은 두고 호수만 가른다.
  const last = tail.match(/(\S+)\s*$/);
  const token = last && /\d+\s*호$/.test(last[1]) ? last[1] : '';
  const floor = token.match(/^(?:지하)?\s*\d+층\s*/)?.[0] ?? '';
  const unit = token.slice(floor.length);
  return {
    before: tweak(split.before),
    name: split.name,
    mid: token ? tail.slice(0, tail.length - token.length) + floor : tail,
    unit,
  };
};
