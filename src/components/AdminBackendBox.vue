<script setup lang="ts">
// 운영 › 저장소 스위치(Supabase 순차 이전, 2026-11-29 — memory supabase-migration).
// 모두에게: DB siteConfig/dataBackend 의 묶음별 값. 없으면 전부 firebase(지금 사이트 그대로).
// 이 브라우저만: '시험 보기'(운영자 본인 화면만, localStorage) — services/dataBackend.
// 바꾼 값은 그 뒤 사이트를 새로 여는 사람부터 따른다(이미 열린 창은 새로고침해야) — 쓰는 도중 저장소가 바뀌지 않게.
import { computed, onUnmounted, ref } from 'vue';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { firestore } from '../services/firebase';
import { useAuthStore } from '../stores/authStore';
import { userMessage } from '../services/userMessage';
import { backendOf, setBackendTest, type DataBackend, type DataDomain } from '../services/dataBackend';
import { supabaseConfigured, supabasePing } from '../services/supabase';

const auth = useAuthStore();
const ROWS: Array<{ key: DataDomain; label: string; desc: string; ready: boolean }> = [
  { key: 'cache', label: '공용 캐시', desc: '국토부 실거래 · 건축물대장 · 공동주택가격 등(다시 받을 수 있는 자료)', ready: true },
  { key: 'sale', label: '매각물건', desc: '마이가 모은 매각물건 · 기일 · 조회수 · 달력 · 모은 동네 · 예상 매도가 2(명령 · 상태 · 대기열 · 명세서는 Firebase)', ready: true },
  { key: 'user', label: '회원 자료', desc: '내 물건 · 자금관리 · 문의 등', ready: false },
];
type Map = Record<DataDomain, DataBackend>;
const BASE: Map = { cache: 'firebase', sale: 'firebase', user: 'firebase' };

const saved = ref<Map | null>(null);
const draft = ref<Map>({ ...BASE });
const loadErr = ref('');
let stop: () => void = () => {};
if (firestore) {
  stop = onSnapshot(doc(firestore, 'siteConfig', 'dataBackend'), (s) => {
    const d = (s.exists() ? s.data() : {}) as Partial<Map>;
    const v: Map = { cache: d.cache === 'supabase' ? 'supabase' : 'firebase', sale: d.sale === 'supabase' ? 'supabase' : 'firebase', user: d.user === 'supabase' ? 'supabase' : 'firebase' };
    if (!saved.value) draft.value = { ...v };
    saved.value = v; loadErr.value = '';
  }, () => { loadErr.value = '설정을 불러오지 못했습니다. 새로고침해 주세요.'; });
}
onUnmounted(() => stop());
const dirty = computed(() => !!saved.value && JSON.stringify(draft.value) !== JSON.stringify(saved.value));

const msg = ref('');
let msgTimer = 0;
const flash = (t: string, ms = 3200) => { msg.value = t; window.clearTimeout(msgTimer); msgTimer = window.setTimeout(() => { msg.value = ''; }, ms); };

const saving = ref(false);
const save = async () => {
  if (!firestore) return;
  saving.value = true;
  try {
    await setDoc(doc(firestore, 'siteConfig', 'dataBackend'), { ...draft.value, updatedAt: new Date().toISOString(), updatedBy: auth.email || '운영자' });
    flash('저장했습니다. 사이트를 새로 여는 사람부터 따릅니다(열린 창은 새로고침).');
  } catch (e) { flash(userMessage(e)); } finally { saving.value = false; }
};

// 이 브라우저(지금 이 창)가 실제로 쓰는 저장소 · 시험 보기
const now = ref<Map | null>(null);
void Promise.all(ROWS.map((r) => backendOf(r.key))).then((v) => { now.value = { cache: v[0], sale: v[1], user: v[2] }; });
const test = (d: DataDomain, v: DataBackend | null) => { flash(setBackendTest(d, v)); };
const ping = async () => { const r = await supabasePing(); flash(r.ok ? `Supabase 연결 됨 — 시험표 ${r.rows?.length ?? 0}줄` : `연결 안 됨 — ${r.error}`); };
</script>

<template>
  <section class="adb-card asc">
    <p v-if="loadErr" class="asc-err">{{ loadErr }}</p>
    <p v-if="!supabaseConfigured" class="asc-err">Supabase 설정(주소 · 공개 키)이 없어 무엇을 골라도 Firebase 로 씁니다.</p>
    <div v-for="r in ROWS" :key="r.key" class="asc-row">
      <span class="asc-label">{{ r.label }}</span>
      <div class="asc-seg">
        <button type="button" :class="{ on: draft[r.key] === 'firebase' }" @click="draft[r.key] = 'firebase'">Firebase</button>
        <button type="button" :class="{ on: draft[r.key] === 'supabase', warn: draft[r.key] === 'supabase' }" :disabled="!r.ready && draft[r.key] !== 'supabase'" :title="r.ready ? '' : '아직 Supabase 쪽을 만들지 않았습니다'" @click="draft[r.key] = 'supabase'">Supabase</button>
      </div>
      <small>{{ r.desc }}<template v-if="!r.ready"> · 준비 전</template></small>
    </div>
    <p class="asc-note">모든 사용자에게 적용됩니다. 바꾸면 사이트를 새로 여는 사람부터 따르고, 이미 열린 창은 새로고침해야 바뀝니다. 되돌리기는 다시 Firebase 로 저장하면 됩니다.</p>
    <div class="asc-acts">
      <small v-if="saved">지금 저장된 값 — 공용 캐시 {{ saved.cache }} · 매각물건 {{ saved.sale }} · 회원 자료 {{ saved.user }}</small>
      <button type="button" class="pri" :class="{ done: !dirty }" :disabled="saving || !dirty" @click="save">{{ saving ? '저장 중' : dirty ? '저장하기' : '저장됨' }}</button>
    </div>

    <div class="asc-sub">
      <p class="asc-subh">이 브라우저 시험 보기</p>
      <p class="asc-note">운영자 본인 화면만 바뀝니다(회원 · 다른 창엔 영향 없음). 누른 뒤 새로고침하면 반영됩니다.</p>
      <div class="asc-row">
        <span class="asc-label">공용 캐시</span>
        <div class="asc-seg">
          <button type="button" @click="test('cache', 'supabase')">Supabase로시험</button>
          <button type="button" @click="test('cache', null)">시험끄기</button>
        </div>
        <small>지금 이 창 — 공용 캐시 {{ now?.cache ?? '…' }} · 매각물건 {{ now?.sale ?? '…' }} · 회원 자료 {{ now?.user ?? '…' }}</small>
      </div>
      <div class="asc-row">
        <span class="asc-label">연결 시험</span>
        <div class="asc-seg"><button type="button" @click="ping">Supabase연결시험</button></div>
        <small>시험표(ping)를 우리 로그인으로 읽습니다</small>
      </div>
    </div>
    <p v-if="msg" class="asc-toast">{{ msg }}</p>
  </section>
</template>

<style scoped>
.asc { display: grid; gap: 14px; }
.asc-err { margin: 0; color: #dc2626; font-size: 14px; }
.asc-row { display: grid; grid-template-columns: 96px auto 1fr; align-items: center; gap: 12px; }
.asc-label { font-size: 14px; font-weight: 700; color: #374151; }
.asc-row small { font-size: 13px; color: #6b7280; }
.asc-seg { display: inline-flex; border: 1px solid #dde3ee; border-radius: 8px; overflow: hidden; }
.asc-seg button { height: 34px; padding: 0 16px; border: 0; background: #fff; color: #6b7280; font: inherit; font-size: 14px; font-weight: 800; cursor: pointer; }
.asc-seg button + button { border-left: 1px solid #dde3ee; }
.asc-seg button.on { background: #2b6df3; color: #fff; }
.asc-seg button.on.warn { background: #c2410c; }
.asc-seg button:disabled { opacity: .4; cursor: not-allowed; }
.asc-note { margin: 0; padding: 10px 12px; border-radius: 8px; background: #f8faff; font-size: 13px; line-height: 1.6; color: #4b5563; }
.asc-acts { display: flex; align-items: center; justify-content: flex-end; gap: 12px; }
.asc-acts small { font-size: 12px; color: #9aa6c4; }
.asc-acts .pri { height: 38px; padding: 0 22px; border: 0; border-radius: 8px; background: #2b6df3; color: #fff; font: inherit; font-size: 14px; font-weight: 800; cursor: pointer; }
.asc-acts .pri.done { background: #9ca3af; }
.asc-acts .pri:disabled { cursor: default; }
.asc-sub { display: grid; gap: 10px; padding-top: 14px; border-top: 1px solid #e5e9f2; }
.asc-subh { margin: 0; font-size: 14px; font-weight: 800; color: #111827; }
.asc-toast { position: fixed; left: 50%; bottom: 28px; transform: translateX(-50%); z-index: 1200; margin: 0; padding: 10px 16px; border-radius: 8px; background: rgba(17, 24, 39, .92); color: #fff; font-size: 14px; }
</style>
