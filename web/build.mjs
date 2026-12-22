// 웹 빌드 — 저장소 맨 위에서:  node web/build.mjs
//  1) web/lib/shared.entry.js (앱 src/ 로직) → web/site/pdfparse.js   (Vite 라이브러리 빌드, 전역 이름 TAPdf)
//  2) web/pages/selected.src.html + 앱 로고   → web/site/selected.html
// 앱 빌드(npm run build)와는 따로 논다 — 앱의 vite.config.ts · package.json · src/ 는 건드리지 않는다.
import { build } from 'vite';
import vue from '@vitejs/plugin-vue';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url)); // web/
const root = path.resolve(here, '..');                     // 저장소 맨 위
const out = path.join(here, 'site');
const API_BASE = 'https://terry-auction-proxy.goldenboy-auction.workers.dev';

// 앱과 같은 Firebase 프로젝트에 붙는다 — 루트 .env 에서 VITE_FIREBASE_* 여섯 줄만 읽는다(공개 설정값, 비밀 키 아님).
// 카카오 REST 키도 읽는다 — 앱 번들이 이미 같은 키를 실어 보내는 것과 같다(주변환경·좌표 조회용). 공공데이터 등 다른 키는 읽지 않는다.
// 카카오맵 JavaScript 키 · 지도 고르기(VITE_MAP_PROVIDER)도 — 웹 지도가 앱과 같은 지도를 쓰게(빠지면 웹만 브이월드로 남았다).
const rootEnv = await readFile(path.join(root, '.env'), 'utf8').catch(() => '');
// Supabase 는 공개용 주소 · publishable 키만(브라우저에 원래 보이는 값). service_role 은 여기 넣지 않는다(2026-11-29)
const firebaseDefine = Object.fromEntries(
  rootEnv.split('\n')
    .map((line) => line.match(/^\s*(VITE_FIREBASE_[A-Z_]+|VITE_KAKAO_REST_API_KEY|VITE_KAKAO_JAVASCRIPT_KEY|VITE_MAP_PROVIDER|VITE_SUPABASE_URL|VITE_SUPABASE_PUBLISHABLE_KEY)\s*=\s*(.*?)\s*$/))
    .filter(Boolean)
    .map(([, k, v]) => [`import.meta.env.${k}`, JSON.stringify(v.replace(/^['"]|['"]$/g, ''))]),
);
if (Object.keys(firebaseDefine).length < 6) console.warn('경고: 루트 .env 에 VITE_FIREBASE_* 값이 다 없습니다 — 웹이 앱 자료에 붙지 못합니다');
await mkdir(out, { recursive: true });

// 앱 파서가 워커 주소를 '?url' 로 가져오는데, 웹은 메인 스레드에서 돌리므로 빈 값으로 바꿔 끼운다
const urlStub = {
  name: 'ta-url-stub',
  enforce: 'pre',
  resolveId(id) { if (id.endsWith('?url')) return '\0ta-url-stub'; return null; },
  load(id) { if (id === '\0ta-url-stub') return 'export default ""'; return null; },
};

await build({
  configFile: false,         // 앱의 vite.config.ts 를 읽지 않는다
  root,
  envDir: here,              // 앱의 .env 를 읽지 않는다 (web/ 에는 .env 가 없다)
  publicDir: false,
  logLevel: 'warn',
  plugins: [urlStub, vue()], // 앱 화면(로그인 등)을 그대로 띄우려고 .vue 도 묶는다
  // 드라이브 폴더 읽기는 앱과 같은 워커로 간다 (공개 주소 — 비밀값 아님)
  define: { 'import.meta.env.VITE_API_BASE': JSON.stringify(API_BASE), 'import.meta.env.VITE_USE_EMULATOR': '"false"', 'process.env.NODE_ENV': '"production"', ...firebaseDefine },
  build: {
    outDir: out,
    emptyOutDir: false,
    copyPublicDir: false,
    sourcemap: process.env.WEB_MAP ? 'hidden' : false,   // 느린 곳 찾기용(WEB_MAP=1) — 배포본엔 없음
    minify: true,
    rolldownOptions: {
      // pdf.js 안의 Node 전용 부분(import.meta.url) 경고 — 브라우저에서는 안 타는 길이라 감춘다
      onwarn(w, warn) { if (w.code === 'EMPTY_IMPORT_META') return; warn(w); },
    },
    lib: {
      entry: path.join(here, 'lib/shared.entry.js'),
      name: 'TAPdf',
      formats: ['iife'],
      fileName: () => 'pdfparse.js',
      cssFileName: 'pdfparse',
    },
  },
});

// 페이지 — 맨 위 설명 주석을 떼고, 로고 자리에 앱 로고를 끼워 한 장짜리 문서로 만든다
const src = await readFile(path.join(here, 'pages/selected.src.html'), 'utf8');
const logo = 'data:image/png;base64,' + (await readFile(path.join(root, 'src/assets/icones/log/LOGO_AUCTION_WHITE.png'))).toString('base64');
// 빌드마다 다른 표 — 새로고침 덮개(떠 둔 화면)가 이 빌드에서 뜬 것인지 가린다. 배포가 바뀌면 앱 화면 모양 이름(data-v)이 달라져
// 옛 덮개가 모양 없이 글자로만 보였다(2026-11-11)
const BUILD_ID = String(Date.now());
// pdfparse.js · css 는 내용이 바뀔 때만 새 주소 — 배포마다 손님이 1.4MB 를 다시 받던 것(Hosting 다운로드 한도 86%, 2026-12-16)
const { createHash } = await import('node:crypto');
const hashOf = async (f) => createHash('sha1').update(await readFile(path.join(out, f))).digest('hex').slice(0, 10);
const PDF_V = await hashOf('pdfparse.js');
const CSS_V = await hashOf('pdfparse.css');
// 경매검색 새 창(시안 그대로, 섀도 DOM) — web/pages/lgwin/lgwin.js 를 그대로 옮긴다. 처음 줄을 누를 때만 받는다(2026-12-21)
await writeFile(path.join(out, 'lgwin.js'), await readFile(path.join(here, 'pages/lgwin/lgwin.js')));
const LGW_V = await hashOf('lgwin.js');
// 경매검색 상세를 따로 뜨는 브라우저 창으로 — 창 페이지(lgwpop.html), lgwin.js 를 그 창에서 받는다(2026-12-21)
await writeFile(path.join(out, 'lgwpop.html'), (await readFile(path.join(here, 'pages/lgwin/pop.html'), 'utf8')).split('{{LGW_V}}').join(LGW_V).split('{{MARK}}').join('data:image/png;base64,' + (await readFile(path.join(root, 'src/assets/icones/log/LOGO_MARK.png'))).toString('base64')));   // 창 아이콘 — 주사위 동그라미 로고(12-21 사용자)
await writeFile(path.join(out, 'lgwdw.html'), (await readFile(path.join(here, 'pages/lgwin/dw.html'), 'utf8')).split('{{LGW_V}}').join(LGW_V).split('{{MARK}}').join('data:image/png;base64,' + (await readFile(path.join(root, 'src/assets/icones/log/LOGO_MARK.png'))).toString('base64')));   // 창 아이콘 — 주사위 동그라미 로고(12-21 사용자)   // 파일 자료를 따로 뜨는 창으로(12-22 사용자)
await writeFile(path.join(out, 'lgwph.html'), await readFile(path.join(here, 'pages/lgwin/ph.html'), 'utf8'));   // 상세 사진을 따로 뜨는 창으로(12-21 사용자)
const body = src.replace(/^<!--[\s\S]*?-->\s*/, '').split('{{LOGO_WHITE}}').join(logo).split('{{BUILD_ID}}').join(BUILD_ID).split('{{PDF_V}}').join(PDF_V).split('{{CSS_V}}').join(CSS_V).split('{{LGW_V}}').join(LGW_V);
const doc = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
</head>
<body>
${body}</body>
</html>
`;
await writeFile(path.join(out, 'selected.html'), doc);
console.log('web/site/selected.html · web/site/pdfparse.js 를 만들었습니다');

// 이용가이드 FAQ — 앱의 FAQ 목록(src/services/supportFaq.ts, 커뮤니티 · 고객센터와 같은 것)을 faq.json 으로 뽑는다.
// 가이드(public/guide/index.html)가 이 파일을 읽어 그린다. 앱 빌드 전에 돌면 public 에, 이미 빌드된 dist 가 있으면 거기에도 적는다
const faqTmp = path.join(here, '.faq-tmp');
await build({
  configFile: false, root, publicDir: false, logLevel: 'warn',
  build: { outDir: faqTmp, emptyOutDir: true, copyPublicDir: false, minify: false, lib: { entry: path.join(root, 'src/services/supportFaq.ts'), formats: ['es'], fileName: () => 'faq.mjs' } },
});
const { SUPPORT_FAQ } = await import(`${path.join(faqTmp, 'faq.mjs')}?t=${Date.now()}`);
const faqJson = `${JSON.stringify(SUPPORT_FAQ.map(({ tag, q, a }) => ({ cat: tag, q, a })), null, 1)}\n`;
await writeFile(path.join(root, 'public/guide/faq.json'), faqJson);
await mkdir(path.join(root, 'dist/guide'), { recursive: true }).catch(() => {});
await writeFile(path.join(root, 'dist/guide/faq.json'), faqJson).catch(() => {});
const { rm } = await import('node:fs/promises');
await rm(faqTmp, { recursive: true, force: true });
console.log(`public/guide/faq.json 을 만들었습니다 (${SUPPORT_FAQ.length}개)`);
