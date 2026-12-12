<script setup lang="ts">
// 알림 설정 — 무엇을 알려 줄지 고르고, 지금 걸려 있는 알림을 바로 본다.
// 알려 줄 거리를 셈하는 규칙은 services/alerts 에 있다 (화면은 그리기만 한다).
import { computed, inject, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import AppMobileBottomNav from '../components/AppMobileBottomNav.vue';
import AppToast from '../components/AppToast.vue';
import { useAuctionStore } from '../stores/auctionStore';
import { useAuthStore } from '../stores/authStore';
import { useInteriorStore } from '../stores/interiorStore';
import { PHOTO_BUDGET_BYTES, readUsageBytes } from '../services/sitePhotoRepository';
import { loadUserPrefs, saveUserPrefs } from '../services/userPrefsRepository';
import { refreshAlertBadge } from '../services/alertBadge';
import { loadPaidUntil } from '../services/tossPay';
import { disablePush, enablePush, pushState, refreshPushToken, sendTestPush, type PushState } from '../services/pushNotify';
import {
  ALERT_DEFS,
  ALERT_GROUPS,
  alertOn,
  buildAlerts,
  ddayText,
  defaultAlertPrefs,
  type AlertItem,
  type AlertKey,
} from '../services/alerts';

const router = useRouter();
const webEmbed = inject<boolean>('webEmbed', false);
/** 웹 — 알림 이름을 누르면 그 일을 보는 화면으로 */
const OPT_GO: Partial<Record<AlertKey, { path: string; query?: Record<string, string> }>> = {
  balanceDue: { path: '/post-win', query: { tab: 'flow' } },
  bidDay: { path: '/bid-calendar' },
  acqTax: { path: '/post-win', query: { tab: 'dtax' } },
  photoQuota: { path: '/more', query: { tab: 'mypage' } },
  interior: { path: '/post-win', query: { tab: 'repair' } },
  bidding: { path: '/post-win', query: { tab: 'repair' } },
  fieldTrip: { path: '/field-trip' },
  postWinCheck: { path: '/post-win', query: { tab: 'win' } },
  taxCalendar: { path: '/finance', query: { tab: 'tax' } },
  planExpiry: { path: '/billing' },
};
const goOpt = (k: AlertKey) => { const to = OPT_GO[k]; if (webEmbed && to) void router.push(to); };
/** 웹 설명 — 잔금은 놓쳐도 바로 보증금을 잃지 않는다(지연이자 연 12% · 재매각기일 3일 전까지). 앱 글은 그대로 */
const WEB_DESC: Partial<Record<AlertKey, string>> = {
  balanceDue: '대금지급기한이 다가오면 D-14·7·3·1에 알린다. 기한을 넘기면 지연이자(연 12%)가 붙고, 재매각기일 3일 전까지도 내지 못하면 보증금을 잃는다.',
};
const store = useAuctionStore();
const auth = useAuthStore();
const interior = useInteriorStore();

/* ───────── 설정 ───────── */

const prefs = ref<Record<string, boolean>>(defaultAlertPrefs());
const loaded = ref(false);

const loadPrefs = async (uid: string) => {
  loaded.value = false;
  const saved = uid ? (await loadUserPrefs(uid))?.alertPrefs : null;
  prefs.value = { ...defaultAlertPrefs(), ...(saved ?? {}) };
  loaded.value = true;
};

const toastText = ref('');
const toast = (text: string) => {
  toastText.value = text;
  window.setTimeout(() => { toastText.value = ''; }, 1800);
};

const toggle = async (key: AlertKey) => {
  prefs.value = { ...prefs.value, [key]: !alertOn(prefs.value, key) };
  const def = ALERT_DEFS.find((d) => d.key === key);
  toast(`${def?.name ?? '알림'} ${prefs.value[key] ? '켬' : '끔'}`);
  if (auth.uid) await saveUserPrefs(auth.uid, { alertPrefs: prefs.value });
  refreshAlertBadge();
};

/* ───────── 지금 걸린 알림 ───────── */

const photoBytes = ref(0);
const readPhotos = async (uid: string) => {
  photoBytes.value = uid ? await readUsageBytes(uid) : 0;
};

const paidUntil = ref<string | null>(null);
const alerts = computed<AlertItem[]>(() => buildAlerts({
  auctions: store.auctions,
  interior: interior.rows,
  photoBytes: photoBytes.value,
  photoBudget: PHOTO_BUDGET_BYTES,
  prefs: prefs.value,
  paidUntil: paidUntil.value,
}));

/** 끈 알림 때문에 안 보이는 줄이 몇 개인지 — 껐다는 사실을 알려 준다 */
const hiddenCount = computed(() => {
  const all = buildAlerts({
    auctions: store.auctions,
    interior: interior.rows,
    photoBytes: photoBytes.value,
    photoBudget: PHOTO_BUDGET_BYTES,
    prefs: defaultAlertPrefs(),
    paidUntil: paidUntil.value,
  });
  return Math.max(0, all.length - alerts.value.length);
});

const go = (item: AlertItem) => {
  if (!item.to) return;
  router.push({ path: item.to.path, query: item.to.query });
};

const groupDefs = (title: string) => ALERT_DEFS.filter((d) => d.group === title);

/* ───────── 이 기기로 받기(푸시, 2026-12-12) ───────── */
const push = ref<PushState>(pushState());
const pushBusy = ref(false);
const PUSH_NOTE: Record<PushState, string> = {
  on: '이 기기로 알림을 받습니다.',
  off: '켜면 앱을 열지 않아도 이 기기로 알림이 옵니다.',
  denied: '브라우저에서 알림을 막아 두었습니다. 주소창 왼쪽 자물쇠 › 알림 › 허용으로 바꿔 주세요.',
  unsupported: '이 브라우저는 알림을 받을 수 없습니다. 아이폰은 사파리 공유 › 홈 화면에 추가한 뒤 그 아이콘으로 열어 주세요.',
  app: '휴대폰 앱 알림은 앱 새 버전에서 붙습니다.',
  notready: '알림 받기를 준비하고 있습니다.',
};
const togglePush = async () => {
  if (pushBusy.value) return;
  pushBusy.value = true;
  try {
    push.value = push.value === 'on' ? await disablePush() : await enablePush();
    toast(push.value === 'on' ? '이 기기 알림 켬' : push.value === 'denied' ? '브라우저가 알림을 막았습니다' : '이 기기 알림 끔');
  } catch (e) {
    toast((e as Error).message || '알림을 켜지 못했습니다');
    push.value = pushState();
  } finally { pushBusy.value = false; }
};
const testPush = async () => {
  if (pushBusy.value) return;
  pushBusy.value = true;
  try {
    const n = await sendTestPush();
    toast(n ? `시험 알림 ${n}건 보냄` : '알림 받는 기기가 없습니다');
  } catch (e) { toast((e as Error).message || '보내지 못했습니다'); } finally { pushBusy.value = false; }
};

onMounted(() => {
  interior.initialize();
  void loadPrefs(auth.uid);
  void readPhotos(auth.uid);
  void refreshPushToken();
  loadPaidUntil().then((v) => { paidUntil.value = v; }).catch(() => { /* 그만 */ });
});
watch(() => auth.uid, (uid) => {
  void loadPrefs(uid);
  void readPhotos(uid);
});
</script>

<template>
  <section class="alr-shell">
    <header class="alr-header">
      <button type="button" class="alr-back" aria-label="뒤로" @click="router.back()"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5 8 12l7 7" /></svg></button>
      <h1 class="alr-title">알림설정</h1>
      <span class="alr-crumb">마이페이지 › 알림</span>
    </header>

    <div class="alr-body">
      <!-- 이 기기로 받기(푸시) -->
      <section class="alr-card">
        <h2 class="alr-card-title">이 기기로 받기</h2>
        <ul class="alr-opts">
          <li class="alr-opt">
            <span class="alr-opt-txt">
              <strong>푸시알림</strong>
              <small>{{ PUSH_NOTE[push] }}</small>
            </span>
            <button v-if="push === 'on'" type="button" class="alr-test" :disabled="pushBusy" @click="testPush">시험알림</button>
            <button
              type="button"
              :class="['alr-sw', { on: push === 'on' }]"
              :aria-pressed="push === 'on'"
              aria-label="푸시알림"
              :disabled="pushBusy || !(push === 'on' || push === 'off')"
              @click="togglePush"
            >
              <i />
            </button>
          </li>
        </ul>
      </section>

      <!-- 지금 걸린 알림 -->
      <section class="alr-card">
        <h2 class="alr-card-title">
          지금 알림
          <em v-if="alerts.length" class="alr-count">{{ alerts.length }}</em>
        </h2>

        <ul v-if="alerts.length" class="alr-list">
          <li
            v-for="it in alerts"
            :key="it.id"
            :class="['alr-item', it.tone, { tap: !!it.to, over: (it.dday !== null && it.dday < 0) || /경과|지남|지났/.test(it.when || '') }]"
            @click="go(it)"
          >
            <span class="alr-dday">
              <b>{{ it.dday === null ? '•' : ddayText(it.dday) }}</b>
              <small>{{ it.when }}</small>
            </span>
            <span class="alr-txt">
              <strong>{{ it.title }}</strong>
              <i v-if="it.where" class="alr-where">{{ it.where }}</i>
              <small>{{ it.body }}</small>
            </span>
            <span v-if="it.to" class="alr-arr">›</span>
          </li>
        </ul>
        <p v-else class="alr-empty">
          지금 알릴 것은 없다. 기한이 가까워지면 여기에 쌓인다.
        </p>

        <p v-if="hiddenCount" class="alr-hidden">
          꺼 둔 알림 {{ hiddenCount }}건은 보이지 않는다.
        </p>
      </section>

      <!-- 켜고 끄기 -->
      <section v-for="g in ALERT_GROUPS" :key="g.title" class="alr-card">
        <h2 class="alr-card-title">{{ g.title }}</h2>
        <p class="alr-note">{{ g.note }}</p>
        <ul class="alr-opts">
          <li v-for="d in groupDefs(g.title)" :key="d.key" class="alr-opt">
            <component :is="webEmbed && OPT_GO[d.key] ? 'button' : 'span'" :type="webEmbed && OPT_GO[d.key] ? 'button' : undefined" :class="['alr-opt-txt', { go: webEmbed && OPT_GO[d.key] }]" @click="goOpt(d.key)">
              <strong>{{ d.name }}<i v-if="webEmbed && OPT_GO[d.key]" class="alr-go">›</i></strong>
              <small>{{ (webEmbed && WEB_DESC[d.key]) || d.desc }}</small>
            </component>
            <button
              type="button"
              :class="['alr-sw', { on: alertOn(prefs, d.key) }]"
              :aria-pressed="alertOn(prefs, d.key)"
              :aria-label="d.name"
              :disabled="!loaded"
              @click="toggle(d.key)"
            >
              <i />
            </button>
          </li>
        </ul>
      </section>

      <p class="alr-foot">
        푸시알림은 지금 이용권 만료만 매일 아침 9시에 온다. 나머지 알림은 준비 중이다.
        잔금 납부 기한은 낙찰일로부터 45일로 계산한다 — 법원 통지서의 기한이 다르면 그쪽을 따르자.
      </p>
    </div>

    <AppToast :visible="!!toastText" :text="toastText" />
    <AppMobileBottomNav active="more" />
  </section>
</template>

<style scoped>
.alr-shell { min-height: 100vh; background: #f4f6fb; padding-bottom: 96px; }
.alr-header { padding: 14px 12px 8px; display: flex; align-items: baseline; gap: 8px; border-bottom: 1px solid #e5e7eb; }
.alr-back {
  border: none; background: transparent; cursor: pointer;
  font-size: 22px; line-height: 1; color: #334155; padding: 0 2px; align-self: center;
}
.alr-title { margin: 0; font-size: 20px; font-weight: 800; color: #111827; }
.alr-crumb { margin-left: auto; font-size: 11px; color: #9ca3af; }
.alr-body { padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.alr-card { background: #fff; border-radius: 10px; padding: 12px 14px 14px; }
.alr-card-title { margin: 0; font-size: 13.5px; font-weight: 800; color: #1f3a72; display: flex; align-items: center; gap: 6px; }
.alr-count {
  font-style: normal; font-size: 11px; font-weight: 800; color: #fff; background: #e03b3b;
  min-width: 18px; height: 18px; border-radius: 9px; padding: 0 5px;
  display: inline-flex; align-items: center; justify-content: center;
}
.alr-note { margin: 4px 0 0; font-size: 11.5px; color: #6b7280; word-break: keep-all; }

/* 알림 줄 */
.alr-list { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.alr-item {
  display: flex; align-items: flex-start; gap: 10px;
  border: 1px solid #e3e8f0; border-left-width: 3px; border-radius: 8px;
  padding: 8px 10px; background: #fff;
}
.alr-item.tap { cursor: pointer; }
.alr-item.red { border-left-color: #e03b3b; background: #fff6f6; }
.alr-item.orange { border-left-color: #e8872a; background: #fff9f2; }
.alr-item.blue { border-left-color: #2b6df3; background: #f6f9ff; }
.alr-item.gray { border-left-color: #9aa6c4; }
.alr-dday { display: flex; flex-direction: column; align-items: center; min-width: 56px; }
.alr-dday b { font-size: 12.5px; font-weight: 800; color: #111827; }
.alr-item.red .alr-dday b { color: #c62828; }
/* 기한이 지난 줄 — 무슨 알림이든 빨갛게. 지나간 것이 가장 급하다.
   '3일 지남'(큰 글씨)과 '3일 경과'(작은 글씨) 둘 다 */
.alr-item.over .alr-dday b,
.alr-item.over .alr-dday small { color: #c62828; }
.alr-item.over .alr-dday small { font-weight: 700; }
.alr-item.orange .alr-dday b { color: #b45309; }
.alr-dday small { margin-top: 2px; font-size: 10px; color: #9ca3af; }
.alr-txt { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.alr-txt strong { font-size: 12.5px; font-weight: 800; color: #111827; word-break: keep-all; }
.alr-where { font-style: normal; font-size: 11.5px; font-weight: 700; color: #2a3f8f; word-break: keep-all; }
.alr-txt small { font-size: 11.5px; line-height: 1.6; color: #4b5563; word-break: keep-all; }
.alr-arr { align-self: center; font-size: 18px; color: #c3cbdd; }
.alr-empty { margin: 10px 0 0; font-size: 12px; color: #6b7280; }
.alr-hidden { margin: 8px 0 0; font-size: 11px; color: #9ca3af; }

/* 켜고 끄기 */
.alr-opts { list-style: none; margin: 8px 0 0; padding: 0; }
.alr-opt { display: flex; align-items: center; gap: 10px; padding: 9px 0; }
.alr-opt + .alr-opt { border-top: 1px solid #f1f3f7; }
.alr-opt-txt { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.alr-opt-txt strong { font-size: 12.5px; font-weight: 800; color: #111827; }
.alr-opt-txt small { font-size: 11.5px; line-height: 1.6; color: #6b7280; word-break: keep-all; }
.alr-sw {
  flex: none; width: 42px; height: 24px; border-radius: 12px; border: none;
  background: #d7dced; position: relative; cursor: pointer; transition: background .15s;
}
.alr-sw[disabled] { opacity: .5; cursor: default; }
.alr-sw.on { background: #2a3f8f; }
.alr-sw i {
  position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%;
  background: #fff; transition: left .15s;
}
.alr-sw.on i { left: 21px; }
.alr-foot { margin: 2px 2px 0; font-size: 11px; line-height: 1.7; color: #9ca3af; word-break: keep-all; }
.alr-opt-txt.go { border: 0; background: none; padding: 0; text-align: left; font: inherit; color: inherit; cursor: pointer; }
.alr-opt-txt.go:hover strong { text-decoration: underline; text-underline-offset: 3px; }
.alr-go { margin-left: 4px; font-style: normal; color: #9ca3af; }
/* 시험알림 단추 — 스위치 왼쪽 */
.alr-test {
  flex: 0 0 auto; height: 28px; padding: 0 10px; margin-right: 8px;
  border: 1px solid #c7d7f8; border-radius: 6px; background: #fff;
  font-family: inherit; font-size: 12px; font-weight: 700; color: #2b6df3; cursor: pointer;
}
.alr-test:disabled { opacity: .5; cursor: default; }
</style>
