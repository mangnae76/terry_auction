<script setup lang="ts">
// 문자 보내기(2026-12-01 사용자) — 회원마다 자기 휴대폰 문자앱으로 보낸다(우리 서버에서 보내지 않음 → 문자 요금은 그 회원 요금제에 따라).
// 고른 번호 중 휴대전화(010 …)만 받는 사람으로, 문구는 이 브라우저에 남겨 다음에 다시 쓴다. 중개사무소 · 대출상담사가 같이 쓴다
import { computed, ref, watch } from 'vue';
import QRCode from 'qrcode';

const props = defineProps<{ open: boolean; to: Array<{ name: string; phone: string }>; storeKey: string }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const digits = (p: string) => String(p ?? '').replace(/\D/g, '');
const mobiles = computed(() => props.to.filter((t) => /^01[016789]\d{7,8}$/.test(digits(t.phone))));
const skipped = computed(() => props.to.length - mobiles.value.length);
const KEY = () => `sms.body.${props.storeKey}`;
const body = ref('');
watch(() => props.open, (o) => { if (o) { try { body.value = localStorage.getItem(KEY()) ?? ''; } catch { body.value = ''; } } });
watch(body, (v) => { try { localStorage.setItem(KEY(), v); } catch { /* 그만 */ } });
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isPhone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || isIOS;
/** 문자앱 열기 주소 — 안드로이드는 'sms:번호,번호?body=', 아이폰은 'sms:/open?addresses=번호,번호&body='(여러 명은 기종 · 버전에 따라 다를 수 있음) */
const href = computed(() => {
  const nums = mobiles.value.map((m) => digits(m.phone)).join(',');
  const b = encodeURIComponent(body.value);
  return isIOS ? `sms:/open?addresses=${nums}${b ? `&body=${b}` : ''}` : `sms:${nums}${b ? `?body=${b}` : ''}`;
});
// ===== PC — 휴대폰 카메라로 찍으면 그 폰 문자앱이 받는 사람 · 문구가 채워진 채 바로 열리는 QR(2026-12-01 사용자 — 찍으면 바로 단체 문자). 아이폰 · 갤럭시는 주소 꼴이 달라 고른다 =====
const QR_OS_KEY = 'sms.qr.os';
const qrOs = ref<'ios' | 'android'>((() => { try { return localStorage.getItem(QR_OS_KEY) === 'ios' ? 'ios' : 'android'; } catch { return 'android'; } })());
watch(qrOs, (v) => { try { localStorage.setItem(QR_OS_KEY, v); } catch { /* 그만 */ } });
const qrHref = computed(() => {
  const nums = mobiles.value.map((m) => digits(m.phone)).join(',');
  const b = encodeURIComponent(body.value);
  return qrOs.value === 'ios' ? `sms:/open?addresses=${nums}${b ? `&body=${b}` : ''}` : `sms:${nums}${b ? `?body=${b}` : ''}`;
});
const qrSrc = ref('');
const qrErr = ref('');
let qrJob = 0;
watch([qrHref, () => props.open], async () => {
  const my = ++qrJob;
  if (!props.open || isPhone || !mobiles.value.length) { qrSrc.value = ''; return; }
  try {
    const url = await QRCode.toDataURL(qrHref.value, { errorCorrectionLevel: 'L', margin: 1, width: 220, color: { dark: '#111827', light: '#ffffff' } });
    if (my === qrJob) { qrSrc.value = url; qrErr.value = ''; }
  } catch { if (my === qrJob) { qrSrc.value = ''; qrErr.value = '문구가 길어 QR에 다 담지 못합니다 — 문구를 줄여 주세요.'; } }
}, { immediate: true });
const copied = ref(false);
const bodyCopied = ref(false);
/** 문구 복사 — 채팅+ PC · 구글 메시지 웹 등에 붙여넣기(2026-12-01) */
const copyBody = async () => { try { await navigator.clipboard.writeText(body.value); bodyCopied.value = true; window.setTimeout(() => { bodyCopied.value = false; }, 1200); } catch { /* 그만 */ } };
const copyNums = async () => { try { await navigator.clipboard.writeText(mobiles.value.map((m) => digits(m.phone)).join(', ')); copied.value = true; window.setTimeout(() => { copied.value = false; }, 1200); } catch { /* 그만 */ } };
</script>

<template>
  <div v-if="open" class="sms-mask" @click.self="emit('close')">
    <div class="sms" role="dialog" aria-label="문자 보내기">
      <header><b>문자 보내기</b><button type="button" class="x" aria-label="닫기" @click="emit('close')">×</button></header>
      <p class="to">받는 사람 <b>{{ mobiles.length }}명</b><span v-if="skipped"> · 휴대전화가 아닌 {{ skipped }}곳은 뺐습니다</span></p>
      <div class="chips"><span v-for="m in mobiles.slice(0, 12)" :key="m.phone">{{ m.name }}</span><span v-if="mobiles.length > 12">외 {{ mobiles.length - 12 }}</span></div>
      <textarea v-model="body" rows="6" maxlength="1000" placeholder="보낼 문구 입력" />
      <ul class="warn">
        <li>내 휴대폰 문자앱으로 보냅니다. 마이턴이 보내지 않으며, 가입한 요금제에 따라 문자 요금이 나올 수 있습니다(장문 · 여러 명은 더 나올 수 있음).</li>
        <li>사진 · 파일은 문자앱이 열린 뒤 휴대폰에서 첨부하세요(입력칸 옆 ＋).</li>
        <li>영업 · 홍보 문자는 '(광고)' 표기, 수신거부 안내, 밤 9시~아침 8시 발송 금지 등 광고성 문자 규정을 지켜 주세요.</li>
      </ul>
      <!-- PC — 휴대폰 카메라로 찍어 보내기 -->
      <div v-if="!isPhone && mobiles.length" class="qr">
        <img v-if="qrSrc" :src="qrSrc" alt="문자 보내기 QR" width="180" height="180" />
        <div v-else class="qr-ph">{{ qrErr || 'QR 만드는 중' }}</div>
        <div class="qr-r">
          <b>휴대폰 카메라로 찍으세요</b>
          <p>내 휴대폰 문자앱이 받는 사람 · 문구가 채워진 채 열립니다. 전송만 누르면 됩니다.</p>
          <div class="seg"><button type="button" :class="{ on: qrOs === 'android' }" @click="qrOs = 'android'">갤럭시 · 안드로이드</button><button type="button" :class="{ on: qrOs === 'ios' }" @click="qrOs = 'ios'">아이폰</button></div>
        </div>
      </div>
      <div class="acts">
        <button type="button" class="sub" :disabled="!mobiles.length" @click="copyNums">{{ copied ? '복사됨' : '번호복사' }}</button>
        <button type="button" class="sub" :disabled="!body.trim()" @click="copyBody">{{ bodyCopied ? '복사됨' : '문구복사' }}</button>
        <a v-if="isPhone" :class="['go', { off: !mobiles.length }]" :href="mobiles.length ? href : undefined" @click="mobiles.length && emit('close')">문자앱 열기</a>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sms-mask { position: fixed; inset: 0; z-index: 9000; background: rgba(15, 23, 42, .45); display: grid; place-items: center; padding: 16px; }
.sms { width: min(520px, 100%); background: #fff; border-radius: 14px; padding: 18px 20px; box-shadow: 0 20px 50px rgba(15, 23, 42, .3); }
header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
header b { font-size: 16px; font-weight: 800; }
.x { border: 0; background: none; font-size: 22px; line-height: 1; color: #6b7280; cursor: pointer; }
.to { margin: 0 0 8px; font-size: 13.5px; color: #374151; }
.to b { color: #15803d; }
.chips { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 10px; }
.chips span { font-size: 12px; padding: 2px 8px; border-radius: 999px; background: #f3f4f6; color: #374151; }
textarea { width: 100%; box-sizing: border-box; border: 1px solid #dfe4ec; border-radius: 8px; padding: 10px; font: inherit; font-size: 14px; resize: vertical; }
.warn { margin: 10px 0 12px; padding: 10px 12px 10px 26px; border-radius: 8px; background: #fff8e6; color: #92400e; font-size: 12.5px; line-height: 1.6; }
.acts { display: flex; justify-content: flex-end; gap: 8px; }
.sub { height: 36px; padding: 0 14px; border: 1px solid #dfe4ec; border-radius: 8px; background: #fff; font: inherit; font-weight: 700; color: #374151; cursor: pointer; }
.go { height: 36px; padding: 0 18px; display: inline-flex; align-items: center; border-radius: 8px; background: #2b6df3; color: #fff; font-weight: 700; text-decoration: none; }
.go.off { opacity: .45; pointer-events: none; }
.qr { display: flex; gap: 14px; align-items: center; margin: 0 0 12px; padding: 12px; border: 1px solid #e3e8f0; border-radius: 10px; background: #f7f9fc; }
.qr img, .qr-ph { flex: none; width: 180px; height: 180px; border-radius: 8px; background: #fff; }
.qr-ph { display: grid; place-items: center; padding: 12px; box-sizing: border-box; text-align: center; font-size: 12px; color: #b45309; }
.qr-r { display: grid; gap: 6px; min-width: 0; }
.qr-r b { font-size: 14px; font-weight: 800; color: #111827; }
.qr-r p { margin: 0; font-size: 13px; color: #374151; line-height: 1.55; }
.qr-r small { font-size: 12px; color: #6b7280; line-height: 1.5; }
.qr .seg { display: flex; align-items: center; gap: 4px; height: 36px; box-sizing: border-box; background: #eef1f6; border-radius: 8px; padding: 4px; }   /* 단추가 회색 바탕 밖으로 삐지지 않게 — 높이 고정 · 가운데 */
.qr .seg button { flex: 1 1 0; display: flex; align-items: center; justify-content: center; height: 28px !important; min-height: 0 !important; margin: 0 !important; padding: 0 8px !important; box-sizing: border-box; line-height: 1; border: 1px solid transparent; border-radius: 6px; background: transparent; font: inherit; font-size: 12px; font-weight: 700; color: #6b7280; cursor: pointer; white-space: nowrap; }
.qr .seg button.on { background: #fff; color: #2b6df3; border-color: #2b6df3; }
</style>
