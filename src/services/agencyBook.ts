// 중개업소 목록 — 늘 도는 부동산을 사용자별로 들고 있는다.
//
// 상담표의 상호 드롭다운, 전화번호 자동 채우기, '중개업소 관리' 화면이
// 모두 이 한 곳을 본다. 업소를 더하거나 빼려면 관리 화면에서만 고치면 되고,
// 상담표는 저절로 따라온다.
import { computed, ref } from 'vue';
import { loadUserPrefs, saveUserPrefs } from './userPrefsRepository';

export interface AgencyPreset {
  /** 지우고 다시 만들어도 섞이지 않게 두는 표식 */
  id: string;
  name: string;
  phone: string;
  /** 어느 동네 업체인지 — 같은 상호가 여럿일 때 가려내는 데 쓴다 */
  region?: string;
  /** 써 보고 남긴 평가 — 상담표의 '정보'와 달리 업소에 붙는다 */
  rating?: string;
  /** 이 업체와 협의한 내용(웹 중개업체 관리) — 입금 · 매도 조건 등. 물건별 상담표가 아니라 업소에 붙는다 */
  deal?: string;
  /** 기타도구 › 중개사무소에서 ★로 담은 곳 — 카카오 장소 번호 · 주소(같은 목록에 담는다, 새 저장소 없음 · 2026-12-01) */
  kakaoId?: string;
  addr?: string;
  /** 직접 적은 휴대폰(2026-12-01) — 카카오 대표번호(phone)가 032 등일 때. 문자보내기는 이 번호를 먼저 쓴다 */
  mobile?: string;
}

/** 처음 쓰는 사용자에게 깔아 두는 목록 */
export const DEFAULT_AGENCIES: AgencyPreset[] = [
  { id: 'apple', name: '애플', phone: '032-567-0004' },
  { id: 'ivill', name: '아이빌', phone: '010-8100-5019' },
  { id: 'ace', name: '에이스', phone: '010-4726-3313' },
  { id: 'myeongga', name: '명가', phone: '032-563-4422' },
];

/** 상호 꼬리 '공인중개사사무소 · 공인중개사무소 · 공인중개사 · 중개사무소 · 부동산중개'는 떼고 보인다(2026-12-01 사용자). 떼면 빈 글이 되면 그대로 */
export const shortAgencyName = (name: string) => { const v = String(name ?? '').trim(); const s = v.replace(/\s*(공인중개사사무소|공인중개사무소|공인중개사|중개사무소|부동산중개)$/, '').trim(); return s || v; };

/** 평가 단추(웹) — 둘 중 하나씩(친절 · 불친절 / 적극 · 소극). rating 글에 '친절, 적극'처럼 담고, 단추 밖 글(예전에 손으로 적은 평가)은 그대로 둔다 */
/** 등록업체 이름 — 꼬리 '부동산 · 공인중개사(사)무소 · 중개사무소' 를 여러 겹 다 떼고 담는다(2026-12-01 사용자 '등록업체엔 그 말 쓰지 마'). 다 떼면 빈 글이면 그대로 */
export const bookName = (name: string) => {
  let v = String(name ?? '').trim();
  for (;;) { const n = v.replace(/\s*(공인중개사사무소|공인중개사무소|공인중개사|중개사무소|부동산중개|부동산)$/, '').trim(); if (n === v || !n) return v; v = n; }
};
export const RATING_PAIRS: Array<[string, string]> = [['친절', '불친절'], ['적극', '소극']];
const RATING_TAGS = RATING_PAIRS.flat();
export const ratingTags = (r: string | undefined) => String(r ?? '').split(',').map((v) => v.trim()).filter((v) => RATING_TAGS.includes(v));
export const toggleRating = (r: string | undefined, tag: string): string => {
  const parts = String(r ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  const pair = RATING_PAIRS.find((p) => p.includes(tag)) ?? [tag];
  const on = parts.includes(tag);
  const rest = parts.filter((v) => !pair.includes(v));
  return (on ? rest : [...rest, tag]).join(', ');
};

export const newAgencyId = () => `ag_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** 숫자만 남긴다 — 전화를 걸 때 쓴다 */
export const telDigits = (phone: string) => String(phone ?? '').replace(/[^\d+]/g, '');

// 화면 여러 곳이 같은 목록을 봐야 하므로 한 벌만 두고 같이 쓴다
const agencies = ref<AgencyPreset[]>([...DEFAULT_AGENCIES]);
const loadedFor = ref('');

export const useAgencyBook = () => {
  /** 처음 한 번만 받아 온다. 적어 둔 것이 없으면 기본 목록을 그대로 쓴다 */
  const load = async (uid: string) => {
    if (!uid || loadedFor.value === uid) return;
    loadedFor.value = uid;
    const prefs = await loadUserPrefs(uid);
    const saved = prefs?.agencies;
    if (Array.isArray(saved) && saved.length > 0) agencies.value = saved as AgencyPreset[];
  };
  /** 담을 때 이름 꼬리를 뗀다. 저장 못 하면 던진다 — 화면이 '저장하지 못했습니다'를 띄우게(전엔 조용히 넘어가 적은 휴대폰이 사라졌다) */
  const save = async (uid: string, list: AgencyPreset[]) => {
    const clean = list.map((a) => ({ ...a, name: bookName(a.name) }));
    agencies.value = clean;
    if (uid && !(await saveUserPrefs(uid, { agencies: clean }))) throw new Error('userPrefs save failed');
  };
  /** 상호로 찾는다 — 상담표가 전화번호를 채울 때 쓴다 */
  const findByName = (name: string) => { const v = String(name ?? '').trim(); return agencies.value.find((a) => a.name === v) ?? (v ? agencies.value.find((a) => bookName(a.name) === bookName(v)) : undefined); };
  return {
    agencies: computed(() => agencies.value),
    names: computed(() => agencies.value.map((a) => a.name).filter(Boolean)),
    load,
    save,
    findByName,
  };
};
