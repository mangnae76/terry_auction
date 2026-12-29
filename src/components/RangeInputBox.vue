<script setup lang="ts">
// 범위 적는 상자 하나 — 면적 · 건축(2026-11-12 사용자: 막대를 빼고 반경 · 기간 상자와 같은 꼴로).
// [이름 / 아래 작은 글]  [최소] 내 값(빨강) [최대]. 최소 · 최대는 적는 칸, 가운데 빨간 값은 기준(내 물건).
// 손품조사 시세분석 · 매매수요 입지비교가 같이 쓴다. 적은 숫자는 그대로 — 내 값을 넘을 때만 내 값의 정수 쪽으로, 칸을 벗어나면 끝 값으로.
const props = defineProps<{
  label: string;
  /** 이름 아래 작은 글('15.7~17.8평' · '1~47년차') */
  sub?: string;
  min: number;
  max: number;
  /** 비어 있으면 null — '입력' 칸으로 보인다(직접범위는 유사도와 따로 움직인다, 2026-11-12 사용자) */
  lo: number | null;
  hi: number | null;
  /** 칸을 비워 두는 것을 허락 — 비우면 그 쪽은 제한 없음 */
  allowBlank?: boolean;
  /** 기준 — 내 물건 값(없으면 0, 막지 않는다) */
  base: number;
  loText: string;
  baseText: string;
  /** 기준값이 없어도(동 전체 — 기준 물건 없음) 가운데 칸 자리를 이 글 폭만큼 두고 물결(~)을 넣는다. 물건으로와 입력 칸 자리가 같게(2026-11-29 사용자) */
  keepBase?: string;
  hiText: string;
  /** 연도 두 자리로 적기 — 좁은 칸(지도형 필터)에서 '05 · 10 · 15'(2026-12-29 사용자). 적은 두 자리는 연도로 바꿔 저장 */
  yy?: boolean;
}>();
const emit = defineEmits<{ update: [lo: number | null, hi: number | null] }>();
const typeIn = (el: HTMLInputElement, moved: 'lo' | 'hi') => {
  const raw = String(el.value).replace(/[^\d.]/g, '');
  let n = Number(raw);
  if (props.yy && raw && Number.isFinite(n) && n < 100) n = n <= props.max % 100 ? 2000 + n : 1900 + n;
  if (!raw || !Number.isFinite(n)) {
    if (props.allowBlank && !raw) { el.value = ''; emit('update', moved === 'lo' ? null : props.lo, moved === 'hi' ? null : props.hi); return; }
    el.value = moved === 'lo' ? props.loText : props.hiText; return;
  }
  // 적은 값은 그대로 쓴다(2026-11-12 사용자 — 56 을 적었는데 55.14 로 바꾸지 않는다). 내 값을 넘으면 내 값의 정수 쪽(최소 55 · 최대 56)으로만
  let v = Math.min(props.max, Math.max(props.min, n));
  if (props.base > 0) {
    if (moved === 'lo' && v > props.base) v = Math.floor(props.base);
    if (moved === 'hi' && v < props.base) v = Math.ceil(props.base);
  }
  const a = moved === 'lo' ? (props.hi == null ? v : Math.min(v, props.hi)) : props.lo;
  const b = moved === 'hi' ? (props.lo == null ? v : Math.max(v, props.lo)) : props.hi;
  emit('update', a, b);
  const out = String((moved === 'lo' ? a : b) ?? ''); el.value = props.yy ? out.slice(-2) : out;
};
</script>

<template>
  <span class="rib">
    <span class="dn">{{ label }}<small v-if="sub">{{ sub }}</small></span>
    <span class="vals">
      <input class="in" :value="loText" placeholder="입력" inputmode="decimal" :aria-label="`${label} 최소`" @change="typeIn($event.target as HTMLInputElement, 'lo')" @keydown.enter="($event.target as HTMLInputElement).blur()">
      <i v-if="base" class="me" :title="`기준 — 내 물건 ${baseText}`">{{ baseText }}</i>
      <i v-else-if="keepBase" class="me tilde" aria-hidden="true"><span class="gh">{{ keepBase }}</span><b>~</b></i>
      <input class="in" :value="hiText" placeholder="입력" inputmode="decimal" :aria-label="`${label} 최대`" @change="typeIn($event.target as HTMLInputElement, 'hi')" @keydown.enter="($event.target as HTMLInputElement).blur()">
    </span>
  </span>
</template>

<style scoped>
/* 반경 · 기간 상자(.pa-lab)와 같은 틀 — 흰 바탕 · 테두리 · 둥근 8px */
.rib { display: inline-flex; align-items: center; justify-content: space-between; gap: 12px; height: 42px; box-sizing: border-box; padding: 4px 10px 4px 12px; background: #fff; border: 1px solid #dde3ee; border-radius: 8px; }
.dn { display: grid; gap: 1px; font-size: 14px; font-weight: 700; line-height: 1.15; color: #6b7280; white-space: nowrap; }
.dn small { font-size: 12px; font-weight: 400; color: #6b7280; }
.vals { display: inline-flex; align-items: center; gap: 8px; background: #f3f5f9; border-radius: 6px; padding: 3px; }
.me.tilde { position: relative; }   /* 기준 물건 없음(지역으로) — 내 값 자리에 물결만(2026-11-29 사용자) */
.me.tilde .gh { visibility: hidden; }
.me.tilde b { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-weight: 400; color: #9ca3af; }
.me { font-style: normal; font-size: 14px; font-weight: 800; color: #e03e3e; font-variant-numeric: tabular-nums; padding: 0 2px; }
/* 적는 칸 — 웹 .app-detail 입력칸 16px !important 를 이긴다(선택자를 좁게) */
.rib .vals input.in.in { width: 64px; height: 26px !important; min-height: 0 !important; padding: 0 6px !important; box-sizing: border-box; border: 1px solid #2b6df3; border-radius: 5px; background: #fff; text-align: center; font-family: inherit; font-size: 14px !important; font-weight: 700; color: #2b6df3; font-variant-numeric: tabular-nums; box-shadow: none !important; }
.rib .vals input.in.in::placeholder { color: #9db8f5; font-weight: 400; }
.rib .vals input.in.in:focus { outline: none; box-shadow: 0 0 0 2px rgba(43, 109, 243, .2) !important; }
:root[data-theme="dark"] .rib { background: #182031; border-color: #2a3449; }
:root[data-theme="dark"] .dn { color: #9aa3b5; }
:root[data-theme="dark"] .vals { background: #1d2638; }
:root[data-theme="dark"] .rib .vals input.in.in { background: #182031; color: #8fb0ff; border-color: #5b8cff; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .rib { background: #182031; border-color: #2a3449; }
  :root:not([data-theme="light"]) .dn { color: #9aa3b5; }
  :root:not([data-theme="light"]) .vals { background: #1d2638; }
  :root:not([data-theme="light"]) .rib .vals input.in.in { background: #182031; color: #8fb0ff; border-color: #5b8cff; }
}
</style>
