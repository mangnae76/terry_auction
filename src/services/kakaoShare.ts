// 카카오톡 공유 — 웹에서 공유 단추를 누르면 윈도우 공유 창(MS) 대신 카카오톡으로 바로(2026-12-13 사용자).
// 카카오 지도와 같은 자바스크립트 키(VITE_KAKAO_JAVASCRIPT_KEY)를 쓴다. 키가 없거나 막히면 false — 부르는 쪽이 글 복사로 넘어간다.
// 카카오 '텍스트' 꼴은 글이 200자까지라, 넘치면 줄을 덜어 '… 외 N곳'으로 끝낸다(전체 글은 부르는 쪽이 복사해 둔다).
const KEY = (import.meta.env.VITE_KAKAO_JAVASCRIPT_KEY as string | undefined) ?? '';
const SDK = 'https://t1.kakaocdn.net/kakao_js_sdk/2.7.2/kakao.min.js';

type KakaoSdk = { isInitialized: () => boolean; init: (k: string) => void; Share: { sendDefault: (o: unknown) => void } };
let loading: Promise<KakaoSdk | null> | null = null;
const loadKakao = (): Promise<KakaoSdk | null> => {
  const w = window as unknown as { Kakao?: KakaoSdk };
  if (w.Kakao) return Promise.resolve(w.Kakao);
  if (!KEY) return Promise.resolve(null);
  loading ??= new Promise((ok) => {
    const s = document.createElement('script');
    s.src = SDK; s.async = true;
    s.onload = () => ok(w.Kakao ?? null);
    s.onerror = () => { loading = null; ok(null); };
    document.head.appendChild(s);
  });
  return loading;
};

/** 200자 안으로 — 머리 줄은 남기고 뒷줄부터 덜어 '… 외 N곳' */
export const fitKakaoText = (lines: string[], max = 200): string => {
  const all = lines.join('\n');
  if (all.length <= max) return all;
  for (let keep = lines.length - 1; keep >= 1; keep -= 1) {
    const rest = lines.length - keep;
    const t = `${lines.slice(0, keep).join('\n')}\n… 외 ${rest}곳`;
    if (t.length <= max) return t;
  }
  return all.slice(0, max - 1) + '…';
};

/** 카카오톡 공유 창 띄우기 — 됐으면 true */
export const shareKakaoText = async (lines: string[], url = location.origin, button = '마이턴옥션 열기'): Promise<boolean> => {
  try {
    const K = await loadKakao();
    if (!K) return false;
    if (!K.isInitialized()) K.init(KEY);
    K.Share.sendDefault({ objectType: 'text', text: fitKakaoText(lines), link: { webUrl: url, mobileWebUrl: url }, buttonTitle: button });
    return true;
  } catch {
    return false;
  }
};

/** 카드 꼴 카카오톡 공유 — 마이턴옥션 로고 그림 + 제목 · 설명 + 단추(2026-12-13 사용자 '마이턴옥션 로고'). 됐으면 true.
 *  메시지 맨 아래 앱 이름 줄은 카카오 개발자 사이트의 '앱 이름'이 붙는다(코드로 못 바꾼다) */
export const shareKakaoCard = async (o: { title: string; desc: string; url: string; button: string }): Promise<boolean> => {
  try {
    const K = await loadKakao();
    if (!K) return false;
    if (!K.isInitialized()) K.init(KEY);
    const link = { webUrl: o.url, mobileWebUrl: o.url };
    K.Share.sendDefault({
      objectType: 'feed',
      content: { title: o.title.slice(0, 100), description: o.desc.slice(0, 180), imageUrl: 'https://terryauction-6b374.web.app/share/myturn-card.png', imageWidth: 800, imageHeight: 400, link },
      buttons: [{ title: o.button, link }],
    });
    return true;
  } catch {
    return false;
  }
};
