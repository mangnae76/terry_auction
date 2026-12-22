#!/usr/bin/env python3
"""시안(srch/pub/index.html)의 새 창을 웹에 넣을 lgwin.js 하나로 만든다.
섀도 DOM 안에 시안 CSS · 마크업 · 스크립트를 그대로 넣고, 문서 참조 · 자료 받기만 바꿔 끼운다."""
import json, re, sys, os

SRC = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), 'sian.index.html')   # 시안 원본(경매검색 시안 index.html 사본)
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), 'out', 'lgwin.js')
L = open(SRC, encoding='utf-8').read().split('\n')

assert L[6] == '<style>', L[6][:80]
css = '\n'.join(L[7:708])                      # 8..708 줄
assert L[708].startswith('</style>'), L[708][:40]
hid = '\n'.join(L[709:717])                     # 710..717 줄: 목록 화면(숨김)
win = L[717]                                    # 718 줄: 창 · 내린 창 · 알림
assert win.startswith('<div class="win" id="win"'), win[:60]
assert L[718] == '<script>' and L[719] == '{' and L[1256] == '}', (L[718], L[719], L[1256])
js = '\n'.join(L[720:1256])                     # 블록 안쪽

def sub(s, a, b, n=None, regex=False):
    c = len(re.findall(a, s)) if regex else s.count(a)
    if c == 0 or (n is not None and c != n):
        raise SystemExit(f'patch miss: {a!r} count={c} want={n}')
    return re.sub(a, b, s) if regex else s.replace(a, b)

# ---- CSS: 문서 뿌리 → 섀도 호스트 / .bd
css = sub(css, r'(?<![\w-]):root(?![\w-])', ':host', regex=True)
css = sub(css, r'(?<![\w.#-])html(?![\w-])', ':host', regex=True)
css = sub(css, r'(?<![\w.#-])body(?![\w-])', '.bd', regex=True)
css = (':host{all:initial;display:contents}\n.bd{display:contents}\n.lgw-hid{display:none!important}\n'
       + css + '\n' + '.mapv .mv-km, #gk { position:absolute!important;left:0;top:0;width:100%;height:100% } .mapv .mv-km { z-index:0;transform-origin:0 0 } .mapv > :not(.mv-km) { z-index:1 } .mapv .mv-pl { pointer-events:none } .mapv.zm :is(.mv-ov,.mv-pl,.mv-ol) { opacity:0 }\n#gk img, .mv-km img { max-width:none } .mm { touch-action:auto } #mb { z-index:1 } #hw .hwm { position:absolute;inset:0 } #hw .hwm img { max-width:none }\n.mm .mt, .mm .fvc, .mm #loc { z-index:2 }\n')

# ---- 스크립트
# ---- 지도: 시안 지도 그림 → 실제 카카오 지도(사용자 주소 시안 /sian/ 의 mkweb.py 상세 지도 부분 그대로). 문서 참조 바꾸기 전에 건다
def r(a, b, n=1):
    global js
    assert js.count(a) == n, (js.count(a), a[:90]); js = js.replace(a, b)
s = None
r("let FIT=FIT0,", """let KR=0;const KV=()=>kakao.maps,KLL=(a,b)=>new (KV().LatLng)(a,b),KEV=(m,l,f)=>l.split(' ').forEach(t=>KV().event.addListener(m,t,f));
Promise.resolve(API.kakao&&API.kakao()).then(k=>{if(k&&window.kakao&&window.kakao.maps){KR=1;mall()}}).catch(()=>0);
let FIT=FIT0,""")
# 상세 지도
r("if(!x||!(c.fit||f))return false;","if(!x||!x.la||!ND[x.i])return false;")
r("f=c.mx;if(!x","f=c.mx||{};if(!x")
r('<img class="mv-mk b0" alt="" draggable="false"><img class="mv-mk b1" alt="" draggable="false">','<div class="mv-km"></div>')
r("const MSK=new Image();MSK.src='d/mask.png';","const MSK=new Image();")
r('<button type="button" class="bt bl" data-w6="권리분석" data-dm="권리분석 화면">권리분석</button><button type="button" class="bt bl" data-w6="손품조사" data-dm="손품조사 화면">손품조사</button><button type="button" class="bt bl" data-w6="입찰" data-dm="수익분석 화면">수익분석</button>','')   # 목록 상세 — 단계 단추 뺌(2026-12-21 사용자 '목록 상세다')
r('<span class="mv-kr">© kakao</span>','')
r('<span>지도<small>시안에는 이 물건 지도 그림 없음, 실제 화면은 카카오 지도</small></span>',"<span>${x.i in ND?'위치 좌표 없음':'불러오는 중'}</span>")
r("const mpaint=el=>{","""const MLL=(a,b)=>{const x=L[cur],[cx,cy]=FIT.place.cx;return KLL(x.la-(b+cy)/110960,x.ln+(a+cx)/(111320*Math.cos(x.la*Math.PI/180)))};
const KM=el=>{const id=L[cur].i,w=el.clientWidth,h=el.clientHeight;let m=el._km;const V=()=>MS.L&&MS.L.i===id?[KLL(MS.L.a,MS.L.b),MS.L.l]:[MLL(0,0),Math.max(1,Math.min(14,Math.round(1+Math.log2(4.004/(MS.z*Math.min(w/34,h/26))))))];
 if(!m){const [c,l]=V();m=el._km=new (KV().Map)(el.querySelector('.mv-km'),{center:c,level:l});el._id=id;el._sz='';const ov=on=>el.classList.toggle('zm',on),sv=()=>{const c=m.getCenter();MS.L={i:el._id,a:c.getLat(),b:c.getLng(),l:m.getLevel()}};KEV(m,'zoom_start',()=>ov(1));KEV(m,'center_changed',()=>{if(!el.classList.contains('zm'))mpaint(el)});KEV(m,'zoom_changed idle',()=>{if(!el.isConnected||L[cur].i!==el._id)return;sv();ov(0);mpaint(el)})}
 else if(el._id!==id){el._id=id;const [c,l]=V();m.setLevel(l);m.setCenter(c)}
 KPC(el,m);
 const z=MS.xz=m.getLevel()>1?1:MS.xz||1,sz=w+'x'+h+'x'+z;if(el._sz!==sz){const c=m.getCenter(),d=el.querySelector('.mv-km');el._sz=sz;d.style.width=w/z+'px';d.style.height=h/z+'px';d.style.transform=z>1?`scale(${z})`:'';m.relayout();m.setCenter(c)}
 {const on=!MS.ed&&z===1;if(el._ed!==on){el._ed=on;m.setDraggable(on);m.setZoomable(on)}}
 const p=m.getProjection(),o=p.containerPointFromCoords(MLL(0,0)),e=p.containerPointFromCoords(MLL(200,0)),k=(e.x-o.x)/200*z;MS.x=(w/2-o.x*z)/k;MS.y=(h/2-o.y*z)/k;el._k=k;return k};
const KPC=(el,m)=>{const x=L[cur];if(!x||el._pid===x.i)return;el._pid=x.i;el._pc=null;Promise.resolve(API.parcel&&API.parcel(x.la,x.ln)).then(sh=>{if(!sh||sh.length<3||el._pid!==x.i||!el.isConnected)return;const kx=111320*Math.cos(x.la*Math.PI/180);el._pc=sh.map(q=>[(q.lng-x.ln)*kx,(x.la-q.lat)*110960]);mpaint(el)}).catch(()=>0)};   // 기본 경계(필지)는 도면과 상관없이 늘 — 지도검색 지도와 같은 빨간 테두리. 따로 뜬 창에선 카카오 다각형이 안 붙어 SVG 층에 그린다(2026-12-21 사용자)
const KX=f=>{MS.xz=Math.max(1,Math.min(4,(MS.xz||1)*f));mall()},KZ=d=>{const M=[...document.querySelectorAll('.mapv')].filter(e=>e._km&&e.clientWidth);if(M.length&&M.every(e=>e._km.getLevel()===1)){if(d<0)return KX(2);if(MS.xz>1)return KX(.5)}M.forEach(el=>{const m=el._km;m.setLevel(Math.max(1,Math.min(14,m.getLevel()+d)),{animate:true})})};
const mpaint=el=>{""")
r("if(!w||!kset())return;const k=MS.z*Math.min(w/34,h/26),q=","if(!w||!kset()||!KR)return;const k=KM(el),q=")
a=js.index("/* 배율에 맞는 지도 그림");b=js.index("const p=FIT.place,s=p.s*k",a);js=js[:a]+js[b:]
r("const K=()=>MS.z*Math.min(el.clientWidth/34,el.clientHeight/26);","const K=()=>el._k||1;let wt=0;")
r("if(e.target.closest('button'))return;g=[e.clientX,e.clientY];el.setPointerCapture","if(!(MS.ed||MS.xz>1)||e.target.closest('button'))return;g=[e.clientX,e.clientY];el.setPointerCapture")
a=js.index(" el.addEventListener('wheel',e=>{e.preventDefault();if(MS.ed)");b=js.index("{passive:false})});",a)
js=js[:a]+" el.addEventListener('wheel',e=>{if(MS.ed){e.preventDefault();MS.T.r+=e.deltaY<0?-1:1;return mall()}const m=el._km;if(!m)return;if(m.getLevel()>1)el._lt=Date.now();const up=e.deltaY<0,dp=m.getLevel()===1&&(up||MS.xz>1);if(e.target.closest('.mv-km')&&!dp)return;e.preventDefault();e.stopPropagation();if(Date.now()-Math.max(wt,(el._lt||0)+100)<300||Math.abs(e.deltaY)<4)return;wt=Date.now();const r=el.getBoundingClientRect();if(dp){const z=MS.xz||1,n=Math.max(1,Math.min(4,z*(up?2:.5)));if(n===z)return;const a=(e.clientX-r.left-r.width/2)/K(),b=(e.clientY-r.top-r.height/2)/K(),c=MLL(MS.x+a*(1-z/n),MS.y+b*(1-z/n));MS.xz=n;mall();document.querySelectorAll('.mapv').forEach(q=>q._km&&q._km.setCenter(c));return mall()}m.setLevel(Math.max(1,Math.min(14,m.getLevel()+(e.deltaY>0?1:-1))),{anchor:m.getProjection().coordsFromContainerPoint(new (KV().Point)(e.clientX-r.left,e.clientY-r.top)),animate:true})},"+js[b:].replace('{passive:false})','{passive:false,capture:true})',1)
r("if(k==='in'||k==='out')mz(k==='in'?1.5:1/1.5);","if(k==='in'||k==='out')return KZ(k==='in'?-1:1);")
r("if(MS.z<.3){MS.x=MS.y=0;MS.z=.45}","document.querySelectorAll('.mapv').forEach(el=>{const m=el._km;if(m){m.setLevel(1);m.setCenter(MLL(0,0));const t=.8*Math.min(el.clientWidth,el.clientHeight)/(8*(FIT.r||8));MS.xz=t>=4?4:t>=2?2:1}})")
r("else{MS.x-=dx;MS.y-=dy;mlim()}mall()","else{const c=MLL(MS.x-dx,MS.y-dy);document.querySelectorAll('.mapv').forEach(q=>q._km&&q._km.setCenter(c))}mall()")
r("Object.assign(MS,{x:0,y:0,z:1,","Object.assign(MS,{x:0,y:0,z:1,xz:1,")

js = sub(js, "const $=i=>document.getElementById(i)", "const $=i=>R0.getElementById(i)", 1)
js = sub(js, "const $1=id=>document.getElementById(id)", "const $1=id=>R0.getElementById(id)", 1)
js = sub(js, "document.querySelectorAll(", "R0.querySelectorAll(")
js = sub(js, "document.querySelector(", "R0.querySelector(")
js = sub(js, "document.addEventListener(", "R0.addEventListener(")
js = sub(js, "document.activeElement", "R0.activeElement")
js = sub(js, "document.body", "BD")
js = sub(js, "history.replaceState(", "(()=>0)(")
js = sub(js, "const TODAY='2026-12-20'", "const TODAY=API.today||'2026-12-20'", 1)
# 시작 부분(목록 자료 받기 · 주소 바꿈) 뺌
for pre in ("addEventListener('hashchange',", "$('res').innerHTML='<div class=\"sk\"", "const hot=window.claude?.hot;",
            "fetch('items.json')"):
    ls = js.split('\n'); k = [i for i, l in enumerate(ls) if l.startswith(pre)]
    if len(k) != 1: raise SystemExit(f'boot line miss {pre} {k}')
    ls[k[0]] = '/* 웹: 뺌 */'; js = '\n'.join(ls)
js = js.replace("location.hash", "LH")
# 물건 자료 = 부모가 웹 자료로 만든 것
js = sub(js, re.compile(r"const JG=f=>\{.*?\};").pattern, "const JG=f=>Promise.resolve(null);", regex=True)
js = sub(js, re.compile(r"const ndGet=i=>i in ND\?Promise\.resolve\(ND\[i\]\):JG\('all'\)\.then\(a=>\{.*?return ND\[i\]=d\}\)\}\);").pattern,
         "const ndGet=i=>i in ND?Promise.resolve(ND[i]):Promise.resolve(API.nd(i)).then(d=>ND[i]=d||null).catch(()=>ND[i]=null);",
         regex=True)
js = sub(js, 'fetch("b/x.json")', 'Promise.resolve({ok:1,json:()=>({})})', 1)
# 관심물건 = 웹의 관심물건
js = sub(js, "localStorage.getItem('mock.fav')", "null", 1)
js = sub(js, "localStorage.setItem('mock.fav',", "(()=>0)(", 1)
js = sub(js, "(o&&Array.isArray(o.x)?o.x:SEED)", "[]", 1)
js = sub(js, "if(d.h){const up=()=>{if(d.w!==undefined)",
         "if(d.h&&d.w!==undefined){API.heart(d.h);return}if(d.h){const up=()=>{if(d.w!==undefined)", 1)
# 조회일시 = 웹 기억(LS_SEEN)
js = sub(js, "localStorage.getItem('mock.seen')", "API.seenGet()", 1)
js = sub(js, "localStorage.setItem('mock.seen',", "API.seenSet(", 1)
js = sub(js, "'mock.win8'", "'lgw.win8'")
js = sub(js, "'mock.mbb'", "'lgw.mbb'")
# 단계 단추(권리분석 · 손품조사 · 수익분석) = 웹 단계 화면으로
js = sub(js, "if(d.w6&&fav.has(WID)){W6=1;WT=d.w6;return open(WID)}", "if(d.w6){const m=API.stage(WID,d.w6);if(m)toast(m);return}", 1)
# 명세서 원본 그림 = 부모가 PDF 쪽을 그려 같은 꼴로
js = sub(js, "const OPG=i=>JG('q'+ND[i].pk).then(a=>(a&&a[i])||null)",
         "const OPC={},OPG=i=>OPC[i]||(OPC[i]=Promise.resolve(API.opg?API.opg(i):null).catch(()=>null).then(o=>{if(!o)delete OPC[i];return o}))", 1)
js = sub(js, "'mock.dwm'", "'lgw.dwm'")
js = sub(js, "'mock.dw'", "'lgw.dw'")
# 닫을 때 목록 다시 그리지 않음(목록은 웹 것)
js = sub(js, "WID='';draw();if(MP())mlist()};", "WID='';API.closed&&API.closed()};", 1)

# 관심담기 — 위 줄에서 빼고 상세 머리 '부천법원 경매12계' 오른쪽으로(2026-12-21 사용자). 관심물건 창(FM · W6)은 머리에 따로 있어 그대로
js = sub(js, "<span class=\"sp\"></span><button type=\"button\" class=\"bt red\" data-h=\"${x.i}\" data-w>${fav.has(x.i)?'♥ 관심물건':'♡ 관심담기'}</button></div>`}", "</div>`}", 1)
js = sub(js, '<span class="num">${x.c}</span></h2>', '<span class="num">${x.c}</span>${FM||W6?\'\':`<button type="button" class="bt red dhh" data-h="${x.i}" data-w>${fav.has(x.i)?\'♥ 관심물건\':\'♡ 관심담기\'}</button>`}</h2>', 1)   # 관심담기는 사건번호 바로 오른쪽(2026-12-21 사용자 '그냥 놔줘')
css += '\n.win .dh .dhh { display:inline-flex;align-items:center;justify-content:center;align-self:center;box-sizing:border-box;width:96px;height:32px;margin:0 0 0 4px;padding:0;font-size:13px;line-height:1;color:#e5484d;border-color:#f2b8ba;font-weight:700;cursor:pointer } .win .dh .dhh:hover { background:#fdecec }'

# 처음 열 때 자료(ND)가 오기 전엔 덜 된 상세('-' · '법원 사진 없음')를 보이지 않고 '불러오는 중' 하나만(2026-12-21 사용자 '처음에 깨져 있다')
js = sub(js, "$('win').classList.add('on');$('wf').classList.toggle('cc',!!(FM||W6));", "$('win').classList.add('on');$('wf').classList.toggle('cc',!!(FM||W6));$('wf').classList.toggle('ndw',!(id in ND));", 1)
css += '\n.win #wf.ndw #wm > * { display:none } .win #wf.ndw #wm::before { content:"불러오는 중";display:block;padding:160px 0;text-align:center;color:var(--mute);font-size:14px } .win #wf.ndw :is(#wv, #vf, #vr) { visibility:hidden }'

# 방위표 글자 알파벳(2026-12-21 사용자) — src/services/planViewer.ts compassSvg 와 같게
js = sub(js, "[['북', 0, -35], ['동', 36, 0], ['남', 0, 36], ['서', -36, 0]]", "[['N', 0, -35], ['E', 36, 0], ['S', 0, 36], ['W', -36, 0]]", 1)
js = sub(js, "fill=\"${s === '북' ? '#e0342b' : '#1b2430'}\"", "fill=\"${s === 'N' ? '#e0342b' : '#1b2430'}\"", 1)

# 감정가 대비 막대(진행 막대처럼 보임) 뺌(2026-12-21 사용자 '그런 거 하지 마')
js = sub(js, '<div class="gauge" role="img" aria-label="감정가의 ${RT(x)}%"><i style="transform:scaleX(${Math.min(1,RT(x)/100)})"></i></div>', '', 1)

# 카드 금액 공식 — 감정가 아래 최저가, 퍼센트는 금액 옆, 글 크기 · 굵기 같게 색만(2026-12-21 사용자). 웹 lgPbC 와 같게
js = sub(js, '<dt>${RT(x)}%</dt><dd class="mn">${W(x.m)}</dd></dl>', '<dt>최저가</dt><dd class="mn">${x.ap?`<span class="rp">(${RT(x)}%)</span> `:\'\'}${W(x.m)}</dd></dl>', 1)
css += '\n.pb .mn { font-size:inherit!important;font-weight:inherit!important } .pb .rp { color:var(--color-muted) }'

# 이전 · 다음 물건 — 글 단추 대신 창 양옆 화살표(2026-12-21 사용자 '공간도 비어 있잖아, 양쪽에'), 빈 위 줄은 없애고 몇 번째인지는 제목 줄로('한 줄 위로 끌어올려')
js = sub(js, "<button type=\"button\" class=\"bt\" data-go=\"-1\"${cur<1?' disabled':''}>‹ 이전물건</button><button type=\"button\" class=\"bt\" data-go=\"1\"${cur>=L.length-1?' disabled':''}>다음물건 ›</button>", "", 3)
js = sub(js, "${FM||W6?wHead(x):`<div class=\"wt\"><span class=\"u num\">${(cur+1).toLocaleString('ko-KR')} / ${L.length.toLocaleString('ko-KR')}</span></div>`}", "${FM||W6?wHead(x):''}", 1)
js = sub(js, "<div class=\"wb\"><span>마이턴옥션 경매 ${x.c}</span>${WB3('win')}</div>", "<div class=\"wb\"><span>마이턴옥션 경매 ${x.c}</span><b class=\"wbn num\">${(cur+1).toLocaleString('ko-KR')} / ${L.length.toLocaleString('ko-KR')}</b>${WB3('win')}</div>", 1)
js = sub(js, " <div class=\"ws\" id=\"ws\">", " <button type=\"button\" class=\"wgo wgl\" data-go=\"-1\"${cur<1?' disabled':''} aria-label=\"이전 물건\" data-tp=\"이전 물건\"><svg viewBox=\"0 0 12 20\" width=\"12\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M10 2 2 10l8 8\"/></svg></button><button type=\"button\" class=\"wgo wgr\" data-go=\"1\"${cur>=L.length-1?' disabled':''} aria-label=\"다음 물건\" data-tp=\"다음 물건\"><svg viewBox=\"0 0 12 20\" width=\"12\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M2 2l8 8-8 8\"/></svg></button>\n <div class=\"ws\" id=\"ws\">", 1)
css += '\n.win .wb .wbn { flex:none;margin:0 12px;font-size:13px;font-weight:500;opacity:.85 } .win .wgo { position:absolute;top:50%;z-index:6;display:grid;place-items:center;width:22px;height:64px;margin-top:-32px;padding:0;border:0;border-radius:6px;background:transparent;color:#6b7280;cursor:pointer } .win .wgo:hover:not(:disabled) { background:#eef1f5;color:#111827 } .win .wgo:disabled { opacity:.25;cursor:default } .win .wgl { left:2px } .win .wgr { right:1px }'
# 공시가 — 상세 주소 오른쪽 둘째 줄 '토지·건물 일괄매각' 바로 오른쪽(2026-12-21 사용자). 첫 줄(임차권등기 · 대항력)에서는 뺌
js = sub(js, ",p?p<=1e8?'공시가 1억 이하':`공시가 ${e}~${e+1}억`:''].filter(Boolean)};", "].filter(Boolean)},APB=d=>{const p=+((d.pub||[])[0])||0,e=Math.floor(p/1e8);return p?p<=1e8?'공시가 1억 이하':`공시가 ${e}~${e+1}억`:''};", 1)
js = sub(js, "const k=AKD(x,d,lg),w=AWN(x,d),t=String(x.tm||'');return k||w.length||x.dt?", "const k=AKD(x,d,lg),w=AWN(x,d),t=String(x.tm||''),pb=APB(d);return k||w.length||x.dt||pb?", 1)
js = sub(js, "${k||x.dt?`<div class=\"num dl\">${k?`<span class=\"kd k2\">${k}</span>`:''}${k&&x.dt?'<i class=\"k2\">/</i>':''}", "${k||x.dt||pb?`<div class=\"num dl\">${k?`<span class=\"kd k2\">${k}</span>`:''}${k&&pb?'<i class=\"k2\">/</i>':''}${pb?`<span class=\"wn\">${pb}</span>`:''}${pb&&x.dt?'<i>/</i>':k&&x.dt?'<i class=\"k2\">/</i>':''}", 1)

# 권리 위험 줄은 빨강(갈색 말고) — 2026-12-21 사용자
css += '.nt, .olist .nt { color: #e03131 }'

# 따로 뜨는 브라우저 창(window.open, 참고 사이트와 같게) — API.pop 이면 창을 화면 가득, 닫기는 창 닫기(2026-12-21 사용자)
js = sub(js, "function place(){if(SM())return;", "function place(){if(API.pop){const w=$('wf');w.classList.add('full');w.style.width=innerWidth+'px';w.style.height=innerHeight+'px';w.style.left=w.style.top='0px';return}if(SM())return;", 1)
js = sub(js, "if(d.x!==undefined)return shut();", "if(d.x!==undefined)return API.pop?window.close():shut();", 1)
js = sub(js, "if(e.target.id==='win')return shut();", "if(e.target.id==='win')return API.pop?0:shut();", 1)
js = sub(js, "$('win').classList.contains('on')&&!wisMin('win'))shut()", "$('win').classList.contains('on')&&!wisMin('win')&&!API.pop)shut()", 1)
js = sub(js, "$('wf').innerHTML=`<div class=\"wb\">", "if(API.pop)document.title=`경매 ${x.c}`;$('wf').innerHTML=`<div class=\"wb\">", 1)

css += ':host(.pop) .win .wb :is([data-wn="win"],[data-mx],[data-x]) {display:none} :host(.pop) .win .wb {cursor:default} :host(.pop) .win .wf {resize:none;min-width:0}'

# 제목 줄 — '마이턴옥션' 글 대신 로고, 따로 뜬 창은 더 두껍게 · 관련 물건번호(같은 사건 다른 물건 · 유찰) 줄(2026-12-21 사용자, 참고 사이트 자리)
js = sub(js, "<div class=\"wb\"><span>마이턴옥션 경매 ${x.c}</span>", "<div class=\"wb\"><span class=\"wbt\">${API.logo&&API.logo()?`<img class=\"wlg\" src=\"${API.logo()}\" alt=\"MYTURN AUCTION\">`:''}<em>경매 ${x.c}</em></span>", 1)
js = sub(js, "${WB3('win')}</div>\n ${FM||W6?wHead(x):''}", "${WB3('win')}</div>\n ${FM||W6?wHead(x):RELH(x)}", 1)
js = sub(js, "const dtl=x=>{", "const RX={};const RELH=x=>{const a=API.rel?API.rel(x.i):[];if(!a||a.length<2)return '';const ST=y=>y.st==='진행외'?'진행외':y.f?`유찰 ${y.f}회`:'신건',PC=y=>y.ap?Math.round(y.m/y.ap*100)+'%':'-';return `<div class=\"wrel\"><span class=\"wrl\">관련 물건번호</span><div class=\"wrcs\">${a.length>10?'':a.map(y=>`<button type=\"button\" class=\"wrc${y.i===x.i?' on':''}\" data-rel=\"${y.i}\"${y.i===x.i?' aria-current=\"true\"':''}><b class=\"num\">(${y.pn})</b><span>${ST(y)}</span><span class=\"num wrp\">${PC(y)}</span></button>`).join('')}</div><button type=\"button\" class=\"wrall\" data-rall aria-expanded=\"false\">전체 ${a.length}건<svg viewBox=\"0 0 12 8\" width=\"10\" height=\"7\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M1 1.5l5 5 5-5\"/></svg></button><div class=\"wrdd\"><div class=\"wrh\"><span>물건번호</span><span>호수</span><span>감정가</span><span>최저가</span><span>최저율</span><span>상태</span></div>${a.map(y=>`<button type=\"button\" class=\"wrr${y.i===x.i?' on':''}\" data-rel=\"${y.i}\"><b class=\"num\">(${y.pn})</b><span class=\"wru\">${E(y.u||y.b||'-')}</span><span class=\"num\">${W(y.ap)}</span><span class=\"num\">${W(y.m)}</span><span class=\"num\">${PC(y)}</span><span>${ST(y)}</span></button>`).join('')}</div></div>`};\nconst dtl=x=>{", 1)
js = sub(js, "if(d.go){cur=L.findIndex(", "if(d.rall!==undefined){const w=t.closest('.wrel');if(w){w.classList.toggle('open');t.setAttribute('aria-expanded',w.classList.contains('open'))}return}if(d.rel){if(d.rel!==WID){const y=(API.rel?API.rel(WID):[]).find(z=>z.i===d.rel);if(y)RX[y.i]=y;open(d.rel)}return}if(d.go){cur=L.findIndex(", 1)
js = sub(js, "const inL=id=>{cur=L.findIndex(x=>x.i===id);if(cur<0){const x=DB.find(x=>x.i===id);", "const inL=id=>{cur=L.findIndex(x=>x.i===id);if(cur<0){const x=DB.find(x=>x.i===id)||RX[id];", 1)
css += '.win .wb .wbt {display:flex;align-items:center;gap:12px;min-width:0} .win .wb .wlg {height:22px;width:auto;display:block;flex:none} .win .wb .wbt em {font-style:normal;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} :host(.pop) .win .wb {height:52px;padding-left:20px;font-size:15px} :host(.pop) .win .wb .wlg {height:28px}'
css += ' .win .wrel {display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:8px 22px;border-bottom:1px solid var(--line);flex:none;font-size:13px} .win .wrel .wrl {color:var(--mute);margin-right:6px;white-space:nowrap} .win .wrel .wrc {display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;margin:0;border:1px solid var(--line2);border-radius:7px;background:#fff;color:#4b5563;font-size:13px;font-weight:400;white-space:nowrap;cursor:pointer} .win .wrel .wrc b {color:var(--ink);font-weight:700} .win .wrel .wrc:hover {border-color:#b9cffb} .win .wrel .wrc.on {border-color:#2b6df3;background:#eef4ff;color:#1b4fc4} .win .wrel .wrc .wrp {color:var(--mute)}'

# 감정평가 요항 글 — 법원 글 앞 동그라미(○) 빼고, 중간 동그라미는 점으로(2026-12-21 사용자 '동그라미 빼')
js = sub(js, "<p>${esc(grp.get(k))}</p>", r"<p>${esc(String(grp.get(k)).replace(/^\s*[○◯]\s*/,'').replace(/\s*[○◯]\s*/g,' · '))}</p>", 1)
js = sub(js, '<svg class="mv-ol"><path/></svg>', '<svg class="mv-pc"><path/></svg><svg class="mv-ol"><path/></svg>', 1)   # 기본 경계(필지) 층
js = sub(js, "q('.mv-ol').style.display=MS.line&&FIT.P.length?'':'none';", "q('.mv-ol').style.display=MS.line&&FIT.P.length?'':'none';{const pc=el._pid===L[cur].i?el._pc:null,pp=q('.mv-pc');if(pp){if(pc&&pc.length)pp.firstElementChild.setAttribute('d','M'+pc.map(([x,y])=>`${X(x-cx).toFixed(1)} ${Y(y-cy).toFixed(1)}`).join('L')+'Z');pp.style.display=pc&&pc.length?'':'none'}}", 1)
css += ' .mapv.zm .mv-pc {opacity:0} .mapv .mv-pc {position:absolute;inset:0;width:100%;height:100%;pointer-events:none} .mapv .mv-pc path {fill:rgba(224,62,62,.08);stroke:#e03e3e;stroke-width:2.4;stroke-linejoin:round}'
js = sub(js, "const MRO=new ResizeObserver(l=>l.forEach(e=>mpaint(e.target)));", "const MRO=new ResizeObserver(l=>l.forEach(e=>mpaint(e.target)));\nconst WGT=()=>{const wf=R0.querySelector('#wf');if(!wf)return;const g=wf.querySelectorAll('.wgo');if(!g.length)return;const t=wf.querySelector('table.d.bs');if(!t||!t.offsetParent){g.forEach(e=>{e.style.top='';e.style.left='';e.style.right=''});return}const a=wf.getBoundingClientRect(),b=t.getBoundingClientRect(),lo=((wf.querySelector('.wb')||{}).offsetHeight||0)+36,y=Math.max(lo,Math.min(a.height-36,b.top-a.top+b.height/2)),GAP=16;g.forEach(e=>{e.style.top=Math.round(y)+'px';const w=e.offsetWidth||22;if(e.classList.contains('wgl')){e.style.left=Math.max(2,Math.round(b.left-a.left-GAP-w))+'px'}else{e.style.right='auto';e.style.left=Math.min(a.width-w-1,Math.round(b.right-a.left+GAP))+'px'}})};\nlet WGQ=0;const WGS=()=>{if(!WGQ)WGQ=requestAnimationFrame(()=>{WGQ=0;WGT()})};new MutationObserver(WGS).observe(R0,{childList:true,subtree:true});R0.addEventListener('scroll',WGS,true);(host.ownerDocument.defaultView||window).addEventListener('resize',WGS);   // 이전 · 다음 물건 화살표는 첫 표(최저가 · 대지권 표) 세로 가운데, 가로는 표 왼쪽 · 오른쪽 끝에서 16px(글자 한두 개) 띄워(2026-12-22 사용자)", 1)
js = sub(js, '<div id="s-dx">${dxD()}<div class="two"><div id="bpic">${bpic()}</div><div class="dxb">${dxT()}</div></div></div>', '<div id="s-dx"><div class="two"><div id="bpic">${bpic()}</div><div class="dxb">${dxT()}</div></div></div>', 1)   # 입찰 N일전 · 날짜 시간은 마지막 차수 밑에(2026-12-21 사용자)
js = sub(js, "return t?`<p class=\"dxd num\"><b>${t}</b><span>${x.dt?D8(x.dt.replace(/-/g,'')):''}${x.tm?` ${HM(x.tm)}`:''}</span></p>`:''}", "return t?`<p class=\"dxd num\"><b>${t}</b></p>`:''}", 1)   # 날짜 · 시간 빼고 '입찰 N일전'만(2026-12-21 사용자)
css += ' .win .dxb .dxd, .win #wm .dxb .dxd {display:block;width:18%;min-width:max-content;height:auto;margin:6px 0 0 auto;text-align:center;white-space:nowrap}'
css += ' .win .stb {z-index:7} .win #bpic > .bx, .win #bpic .mapv, .win .cmp {isolation:isolate}'
css += ' .win #s-dx {padding-top:12px}'   # 탭 줄 아래 첫 상자 12px — 입찰 N일전 줄을 표 밑으로 옮기며 사진이 탭 줄에 붙어 선을 가렸다(2026-12-21 사용자 '사진을 조금 내리든가')   # 섹션 탭 줄이 사진 · 지도 위에(사진 · 지도 안의 z-index 가 탭 줄을 덮던 것, 2026-12-21 사용자)   # 기일 표 결과 칸(진행) 바로 아래, 오른쪽
js = sub(js, "<tbody>${body||'<tr><td colspan=\"4\" class=\"nil\">기일내역 없음</td></tr>'}</tbody></table>", "<tbody>${body||'<tr><td colspan=\"4\" class=\"nil\">기일내역 없음</td></tr>'}${s?`<tr class=\"dxr\"><td colspan=\"3\"></td><td class=\"c\"><b>${s}</b></td></tr>`:''}</tbody></table>", 1)   # 입찰 N일전 — 기일 표 박스 안 맨 아래 한 줄, 결과 칸 자리(2026-12-21 사용자 '박스 한 줄로')
css += ' .win .dxt .dxr td {padding:8px 4px} .win .dxt .dxr b {color:#e5484d;font-weight:700}'
js = sub(js, 'return t.elevator?n>0?`있음 ${n}대`:"없음":""', 'return t.elevator?n>0?`있음 ${n}대`:"없음":"모름"', 1)   # 엘베는 있음 · 없음 · 모름 셋 중 하나(2026-12-21)

# 명세서 쪽 그림 — 웹이 blob 주소(JPEG)로 넘기면 그대로 쓴다(2026-12-21 '명세서 바로 나와야지')
js = sub(js, '<img src="data:image/webp;base64,${o.p[n]}"', '<img src="${/^(blob|data):/.test(o.p[n])?o.p[n]:`data:image/webp;base64,${o.p[n]}`}"', 1)
js = sub(js, 'u=n=>`data:image/webp;base64,${SPG.o.p[n]}`', 'u=n=>/^(blob|data):/.test(SPG.o.p[n])?SPG.o.p[n]:`data:image/webp;base64,${SPG.o.p[n]}`', 1)

# 따로 뜬 창은 남색 제목 줄(사건번호 · 7 / 52) 없음 — 창 이름 줄이 그 일을 한다(2026-12-21 사용자 '그거 빼라고')
css += ' :host(.pop) .win .wb {display:none}'

# 관련 물건번호 줄 — 색 따로, 물건번호는 (1)(2), 끝에 '전체 N건' 펼침 목록(2026-12-21 사용자 '드롭다운으로 참고 사이트처럼')
css += ' .win .wrel {position:relative;z-index:5;background:#f3f6fb;border-bottom-color:#dfe5ef} .win .wrel .wrcs {display:flex;flex-wrap:wrap;gap:6px;min-width:0} .win .wrel .wrall {display:inline-flex;align-items:center;gap:6px;height:30px;margin:0 0 0 auto;padding:0 12px;border:1px solid var(--line2);border-radius:7px;background:#fff;color:var(--ink);font-size:13px;font-weight:500;white-space:nowrap;cursor:pointer} .win .wrel .wrall svg {transition:transform .12s} .win .wrel.open .wrall {border-color:#2b6df3;color:#1b4fc4} .win .wrel.open .wrall svg {transform:rotate(180deg)}'
css += ' .win .wrel .wrdd {display:none;position:absolute;left:22px;right:22px;top:calc(100% + 4px);background:#fff;border:1px solid var(--line2);border-radius:8px;box-shadow:0 10px 28px rgba(17,24,39,.18);max-height:380px;overflow:auto} .win .wrel.open .wrdd {display:block} .win .wrel :is(.wrh,.wrr) {display:grid;grid-template-columns:76px minmax(0,1fr) 120px 120px 64px 76px;align-items:center;gap:0 12px;width:100%;box-sizing:border-box;margin:0;padding:0 14px;border:0;border-radius:0;background:none;font-size:13px;font-weight:400;color:var(--ink);text-align:center} .win .wrel .wrh {position:sticky;top:0;height:32px;background:#f5f7fa;color:var(--mute);border-bottom:1px solid var(--line)} .win .wrel .wrr {height:36px;border-bottom:1px solid #f0f2f5;cursor:pointer} .win .wrel .wrr:hover {background:#f5f7fa} .win .wrel .wrr.on {background:#eef4ff;color:#1b4fc4} .win .wrel .wrr > .num:not(b) {text-align:right} .win .wrel .wru {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
# 상세 사진을 누르면 따로 뜨는 브라우저 창(상세 창처럼 window.open, 같은 이름 창 하나를 다시 쓴다) — 창이 막히면 예전처럼 옆 칸(2026-12-21 사용자)
# 12-22 — 따로 뜬 상세 창에선 코드가 목록 창에서 돌아 window.open 이 팝업으로 막혀 상세 안 칸에 떴다. 누른 창(host 의 창)이 연다
PWJ = r"""const PWO=i=>{const x=L[cur],P=BV().map(s=>{try{return new URL(s,document.baseURI).href}catch(e){return s}}),G=BVG().filter(g=>g[2]);if(!x||!P.length)return false;const OW=host.ownerDocument.defaultView||window,S=OW.screen||screen;OW.__lgwPh=window.__lgwPh={tt:`경매 ${x.c} 사진`,P,G,i:Math.max(0,Math.min(P.length-1,i))};const aw=S.availWidth||1280,W=Math.min(1200,aw-40),H=Math.min(920,S.availHeight||900);let w=null;try{w=OW.open(new URL('lgwph.html',OW.document.baseURI).href,'mtPhoto',`resizable=yes,left=${Math.max(0,aw-W-10)},top=0,width=${W},height=${H}`)}catch(e){w=null}if(!w)return false;try{w.focus()}catch(e){}return true};
"""
js = sub(js, "const cpPh=q=>{", PWJ + "const cpPh=q=>{", 1)
js = sub(js, "if(d.bg!==undefined){PIX.w.ph=Math.max(0,BV().indexOf(BF()[+d.bg||0]));dwGo('ph');return true}", "if(d.bg!==undefined){PIX.w.ph=Math.max(0,BV().indexOf(BF()[+d.bg||0]));if(!PWO(PIX.w.ph))dwGo('ph');return true}", 1)
js = sub(js, "if(d.big){const q=c.dataset.q;Object.assign(PIX.w,PIX[q]);dwGo(d.big);return true}", "if(d.big){const q=c.dataset.q;Object.assign(PIX.w,PIX[q]);if(!(d.big==='ph'&&PWO(PIX.w.ph)))dwGo(d.big);return true}", 1)

# 파일 자료(서류 창)도 상세 창처럼 따로 뜨는 브라우저 창으로(2026-12-22 사용자 '파일 자료도 새창, 창 밖으로 나가게, 상세창처럼').
#   누른 창이 lgwdw.html 을 열고, 그 창은 목록 창(__lgwDwReady)에 붙어 같은 lgwin.js 를 '파일 자료만' 모드(host.dwp)로 그린다. 창이 막히면 예전처럼 안 칸
DWJ = r"""const DWO=(k,i)=>{if(API.dwp)return false;const x=L[cur];if(!x)return false;const OW=host.ownerDocument.defaultView||window,S=OW.screen||screen;OW.__lgwDw={k,id:x.i,i};const W=S.availWidth||1280,H=S.availHeight||900,X=S.availLeft||0,Y=S.availTop||0;let w=null;try{w=OW.open(new URL('lgwdw.html',OW.document.baseURI).href,'mtFile',`resizable=yes,left=${X},top=${Y},width=${W},height=${H}`)}catch(e){w=null}if(!w)return false;try{w.moveTo(X,Y);w.resizeTo(W,H)}catch(e){}try{w.focus()}catch(e){}return true};
"""
js = sub(js, "const cpPh=q=>{", DWJ + "const cpPh=q=>{", 1)
# 상세에서 물건이 바뀌면 목록 창에 알린다 — 따로 뜬 파일 자료 창이 같은 물건으로 따라간다(12-22 사용자)
js = sub(js, "seen.add(id);sawSet(id);", "seen.add(id);sawSet(id);if(API.cur)try{API.cur(id)}catch(e){}", 1)
# 상세2 지도 — 빨간 필지 경계는 '경계' 단추를 따라가고 기본은 끔, 고른 것은 저장. 대신 물건 위치에 빨간 핀(2026-12-22 사용자 '빨간 경계 기본은 끄고 저장되게, 차라리 핀을 달아')
#   예전 저장값(lgw.mbb)의 경계 켬은 따르지 않는다 — 기본 끔이 바로 보이게. 새로 고른 것은 lgw.mbb2 에
js = sub(js, "plan:true,line:true,tl:true", "plan:true,line:false,tl:true", 1)
js = sub(js, "try{const o=JSON.parse(localStorage.getItem('lgw.mbb'));if(o)MBK.forEach(k=>{if(typeof o[k]==='boolean')MS[k]=o[k]})}catch(e){}", "try{const o=JSON.parse(localStorage.getItem('lgw.mbb'));if(o)MBK.forEach(k=>{if(k!=='line'&&typeof o[k]==='boolean')MS[k]=o[k]})}catch(e){}try{const o=JSON.parse(localStorage.getItem('lgw.mbb2'));if(o)MBK.forEach(k=>{if(typeof o[k]==='boolean')MS[k]=o[k]})}catch(e){}", 1)
js = sub(js, "if(k!=='plan')try{localStorage.setItem('lgw.mbb',", "if(k!=='plan')try{localStorage.setItem('lgw.mbb2',", 1)
# 물건을 바꿀 때마다 경계를 다시 켜던 것 — 저장한 값으로 되돌린다(도면맞추기 중 잠깐 켠 것도 다음 물건에선 저장값)
js = sub(js, "plan:true,line:true,ed:false,done:0});", "plan:true,line:(()=>{try{const o=JSON.parse(localStorage.getItem('lgw.mbb2'));return !!(o&&o.line)}catch(e){return false}})(),ed:false,done:0});", 1)
js = sub(js, "pp.style.display=pc&&pc.length?'':'none'", "pp.style.display=MS.line&&pc&&pc.length?'':'none'", 1)
RPN = '<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path fill="#c2410c" stroke="#fff" stroke-width="1.4" d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z"/></svg>'
js = sub(js, '<div class="mv-ov">${OVH()}</div>', '<div class="mv-ov"><i class="mpin" aria-label="물건 위치">' + RPN + '</i>${OVH()}</div>', 1)
js = sub(js, "put(me,MS.me,mx-me.offsetWidth/2,Y(y0)-me.offsetHeight-8);", "const pn=q('.mv-ov .mpin'),py=Y(-cy);if(pn)pn.style.transform=`translate(${Math.round(X(-cx))}px,${Math.round(py)}px) translate(-50%,-100%)`;put(me,MS.me,mx-me.offsetWidth/2,Math.min(Y(y0),py-30)-me.offsetHeight-8);", 1)
# 상세2 지도 — 박스를 누르면 그 필지 테두리(손품조사 지도와 같게, 2026-12-22 사용자). '본' 상자 → 내 물건 필지 빨강, 주변물건 박스 → 그 건물 필지 파랑,
#   같은 것을 다시 누르면 지움. 주변물건을 두 번 누르면 예전처럼 그 물건 상세를 연다. '경계' 단추는 내 물건 필지를 늘 켜 두는 스위치 그대로
js = sub(js, "plan:true,line:(()=>{", "plan:true,fo:null,line:(()=>{", 1)
js = sub(js, '<svg class="mv-pc"><path/></svg>', '<svg class="mv-pc"><path/></svg><svg class="mv-pf"><path/></svg>', 1)
js = sub(js, '<div class="mp1"><i>본</i>', '<div class="mp1" data-pf="me" data-tp="내 물건 필지 보기"><i>본</i>', 1)
js = sub(js, '${g.length>1?` 외 ${g.length-1}건`:\'\'}"><span>${E(KN(g[0].k))}</span>', '${g.length>1?` 외 ${g.length-1}건`:\'\'} (두 번 누르면 열기)"><span>${E(KN(g[0].k))}</span>', 1)
js = sub(js, "pp.style.display=MS.line&&pc&&pc.length?'':'none'}}", "pp.style.display=MS.fo==='me'&&pc&&pc.length?'':'none'}const pf=q('.mv-pf');if(pf){const P=MS.fo&&MS.fo!=='me'&&el._pfk===MS.fo?el._pf:null;if(P&&P.length)pf.firstElementChild.setAttribute('d','M'+P.map(([x,y])=>`${X(x-cx).toFixed(1)} ${Y(y-cy).toFixed(1)}`).join('L')+'Z');pf.style.display=P&&P.length?'':'none'}}", 1)
NBF = r"""const NBF=t=>{const x=L[cur];if(!x)return;let k=null,g=null;if(t.dataset.pf==='me')k='me';else{const n=NBS[+t.dataset.nb];if(!n)return;g=n[0][0];k=g.la+'|'+g.ln}MS.fo=MS.fo===k?null:k;R0.querySelectorAll('.mv-ov .nb').forEach(b=>b.classList.toggle('on',!!g&&MS.fo===k&&b.dataset.nb===t.dataset.nb));R0.querySelectorAll('.mv-ov .mp1').forEach(b=>b.classList.toggle('on',MS.fo==='me'));if(g&&MS.fo===k)R0.querySelectorAll('.mapv').forEach(el=>{if(el._pfk===k)return;el._pfk=k;el._pf=null;Promise.resolve(API.parcel&&API.parcel(g.la,g.ln)).then(sh=>{if(!sh||sh.length<3||el._pfk!==k||!el.isConnected)return;const kx=111320*Math.cos(x.la*Math.PI/180);el._pf=sh.map(q=>[(q.lng-x.ln)*kx,(x.la-q.lat)*110960]);mpaint(el)}).catch(()=>0)});mall()};
"""
js = sub(js, "const cpPh=q=>{", NBF + "const cpPh=q=>{", 1)
js = sub(js, "R0.addEventListener('click',e=>{const t=e.target.closest('button,[data-ox],[data-o],input[type=checkbox]');", "R0.addEventListener('dblclick',e=>{const b=e.target.closest('.mv-ov .nb');if(b&&b.dataset.o){WT='상세';open(b.dataset.o)}});R0.addEventListener('click',e=>{const t=e.target.closest('button,[data-ox],[data-o],[data-pf],input[type=checkbox]');", 1)
js = sub(js, "const d=t.dataset;if(fclk(d,t))return;", "const d=t.dataset;if(t.closest('.mv-ov')&&(d.pf||d.nb!==undefined)){NBF(t);return}if(fclk(d,t))return;", 1)
css += ' .mapv .mv-pf {position:absolute;inset:0;width:100%;height:100%;pointer-events:none} .mapv .mv-pf path {fill:rgba(43,79,216,.08);stroke:#2b4fd8;stroke-width:2.4;stroke-linejoin:round} .mapv.zm .mv-pf {opacity:0} .mv-ov .mp1 {pointer-events:auto;cursor:pointer} .mv-ov .mp1.on {box-shadow:0 0 0 2px #fff,0 0 0 4px #e0342b} .mv-ov .nb.on {background:#2b6df3;border-color:#2b6df3;color:#fff} .mv-ov .nb.on b, .mv-ov .nb.on i {color:#fff}'
# 상세1 — 구분 · 매각기일 표 위 선은 흰색, 입찰진행~건축물 탭 줄 아래 선은 검정(2026-12-22 사용자)
css += ' .win table.d.dxt {border-top-color:#fff} .win .stb {border-bottom-color:#374151}'
css += ' .mapv .mv-ov .mpin {position:absolute;left:0;top:0;display:block;width:30px;height:30px;line-height:0;pointer-events:none;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35));z-index:2} .mapv .mv-ov .mpin svg {display:block}'
js = sub(js, "if(d.dw!==undefined){if(!t.closest('#dw'))PIX.w.mp=0;return dwGo(d.dw)}", "if(d.dw!==undefined){if(!t.closest('#dw'))PIX.w.mp=0;if(!t.closest('#dw')&&DWO(d.dw))return true;return dwGo(d.dw)}", 1)
js = sub(js, "if(!(d.big==='ph'&&PWO(PIX.w.ph)))dwGo(d.big);return true}", "if(!(d.big==='ph'&&PWO(PIX.w.ph))&&!(d.big!=='ph'&&DWO(d.big)))dwGo(d.big);return true}", 1)
css += ' :host(.dwp) #win {display:none!important} :host(.dwp) #dw .dwb {position:fixed!important;left:0!important;top:0!important;right:0!important;bottom:0!important;width:auto!important;height:auto!important;max-width:none!important;max-height:none!important;border-radius:0!important;box-shadow:none!important} :host(.dwp) #dw .dwt .wc, :host(.dwp) #dw [data-rz] {display:none!important} :host(.dwp) #dw .dwt {cursor:default}'

# ---- 밤모드(2026-12-22 사용자 '상세는 밤 모드 안 하냐') — 위 CSS 의 색을 밝기로 밤 색에 옮긴 규칙을 :host(.dark) 로 자동으로 만든다.
#      웹이 밤모드면 호스트에 dark 를 붙인다(목록 창 · 따로 뜬 창 둘 다). 지도 · 사진 · 서류 그림은 그대로
def _dark_css(src):
    import re as _re
    SUR=(24,32,49)
    def parse(c):
        c=c.strip().lower()
        m=_re.fullmatch(r'#([0-9a-f]{3,8})',c)
        if m:
            h=m.group(1)
            if len(h) in (3,4): h=''.join(ch*2 for ch in h)
            r,g,b=int(h[0:2],16),int(h[2:4],16),int(h[4:6],16); a=int(h[6:8],16)/255 if len(h)==8 else 1
            return r,g,b,a
        m=_re.fullmatch(r'rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)',c)
        if m:
            a=m.group(4); a=1 if a is None else (float(a[:-1])/100 if a.endswith('%') else float(a))
            return float(m.group(1)),float(m.group(2)),float(m.group(3)),a
        if c=='white': return 255,255,255,1
        return None
    def hx(r,g,b,a=1):
        r,g,b=[max(0,min(255,round(v))) for v in (r,g,b)]
        return f'#{r:02x}{g:02x}{b:02x}' if a>=1 else f'rgba({r},{g},{b},{round(a,3)})'
    def mix(c,d,t): return tuple(c[i]*t+d[i]*(1-t) for i in range(3))
    def L(r,g,b): return (0.299*r+0.587*g+0.114*b)/255
    def S(r,g,b): return (max(r,g,b)-min(r,g,b))/255
    def mp(col,kind):
        q=parse(col)
        if not q: return None
        r,g,b,a=q; l=L(r,g,b); s=S(r,g,b)
        if a<1:
            if kind=='bg' and l>0.85: return hx(*SUR,a)
            return None
        if kind=='bg':
            if s<0.12:
                if l>=0.97: return '#182031'
                if l>=0.92: return '#1d2638'
                if l>=0.80: return '#232d42'
                if l>=0.62: return '#2f3a52'
                return None
            if l>0.78: return hx(*mix((r,g,b),SUR,0.18))
            return None
        if kind=='tx':
            if s<0.15:
                if l<0.30: return '#e6ebf5'
                if l<0.50: return '#c3cad6'
                if l<0.62: return '#a3abb8'
                return None
            if l<0.36: return hx(*mix((r,g,b),(255,255,255),0.45))
            return None
        if kind=='bd':
            if s<0.15 and l>0.70: return '#2f3a52'
            if s>=0.15 and l>0.80: return hx(*mix((r,g,b),SUR,0.30))
            return None
        return None
    COL=r'#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|\bwhite\b'
    def kind_of(prop,val):
        p=prop.strip().lower()
        if p.startswith('--'):
            if _re.search(r'line|rule|bd|border|sep',p): return 'bd'
            if _re.search(r'ink|sub|mute|text|tx|fg|lab',p): return 'tx'
            q=parse(val.strip())
            if q and S(*q[:3])>=0.15: return None   # 이름으로 쓰임을 모르는 색 변수(남색 · 강조)는 그대로 — 바탕으로도 쓰인다
            if q and L(*q[:3])<0.5: return 'tx'
            return 'bg'
        if p in ('color','caret-color','-webkit-text-fill-color'): return 'tx'
        if p.startswith('background'): return 'bg'
        if p.startswith('border') or p.startswith('outline') or p in ('box-shadow','column-rule','text-decoration-color','text-decoration'): return 'bd'
        if p in ('fill','stroke'): return 'auto'
        return None
    def conv(prop,val):
        k=kind_of(prop,val)
        if not k: return None
        ch=[False]
        def rep(m):
            kk=k
            if k=='auto':
                q=parse(m.group(0)); 
                if not q: return m.group(0)
                kk='tx' if L(*q[:3])<0.5 else 'bg'
            v=mp(m.group(0),kk)
            if v: ch[0]=True; return v
            return m.group(0)
        out=_re.sub(COL,rep,val)
        return out if ch[0] else None
    def split_top(s,sep):
        out=[];d=0;q='';cur=''
        for ch in s:
            if q:
                cur+=ch
                if ch==q: q=''
                continue
            if ch in '"\'': q=ch
            elif ch=='(': d+=1
            elif ch==')': d-=1
            if ch==sep and d==0: out.append(cur); cur=''
            else: cur+=ch
        out.append(cur); return out
    def pre(sel):
        sel=sel.strip()
        if not sel: return ''
        if sel.startswith(':host('): return ':host(' + sel[6:].replace(')', '.dark)', 1) if False else sel.replace(':host(', ':host(.dark', 1).replace(':host(.dark.', ':host(.dark.',1) if False else _re.sub(r'^:host\(([^)]*)\)', lambda m: ':host(' + m.group(1) + '.dark)', sel)
        if sel.startswith(':host'): return ':host(.dark)' + sel[5:]
        return ':host(.dark) ' + sel
    def blocks(s):
        # 최상위 블록 [(머리, 몸)] — 주석 · 글자 안 괄호는 건너뜀
        s=_re.sub(r'/\*.*?\*/','',s,flags=_re.S)
        res=[];i=0;n=len(s)
        while i<n:
            j=i;q=''
            while j<n and not (s[j]=='{' and not q):
                if q:
                    if s[j]==q: q=''
                elif s[j] in '"\'': q=s[j]
                j+=1
            if j>=n: break
            head=s[i:j].strip(); d=1;k=j+1;q=''
            while k<n and d:
                c=s[k]
                if q:
                    if c==q: q=''
                elif c in '"\'': q=c
                elif c=='{': d+=1
                elif c=='}': d-=1
                k+=1
            res.append((head.split(';')[-1].strip() if not head.startswith('@') else head, s[j+1:k-1])); i=k
        return res
    def run(s):
        out=[]
        for head,body in blocks(s):
            if head.startswith('@media') or head.startswith('@supports'):
                inner=run(body)
                if inner: out.append(head+'{'+inner+'}')
                continue
            if head.startswith('@'): continue
            decls=[]
            for dcl in split_top(body,';'):
                if ':' not in dcl: continue
                pr,_,v=dcl.partition(':')
                nv=conv(pr,v)
                if nv is not None: decls.append(pr.strip()+':'+nv.strip())
            if not decls: continue
            sels=[pre(x) for x in split_top(head,',') if x.strip()]
            if sels: out.append(','.join(sels)+'{'+';'.join(decls)+'}')
        return '\n'.join(out)
    return run(src)
css += '\n/* 밤모드 — mkwin.py 가 위 색에서 만든 것 */\n' + _dark_css(css) + '\n:host(.dark) .bd, :host(.dark) .win {color-scheme:dark}'

# ---- 서류(파일 자료) 창 위 '카카오맵' — 바깥 링크 대신 이 창 안을 카카오 지도로 채운다. 아래 탭(지도보기 · 사진보기 · 건축물대장 …)을 누르면 그 자료로(2026-12-22 사용자)
js = sub(js, '<a href="https://map.kakao.com/link/search/${ea}" target="_blank" rel="noopener">카카오맵</a>', '<button type="button" class="dka${k===\'km\'?\' on\':\'\'}" data-dw="km" aria-pressed="${k===\'km\'}">카카오맵</button>', 1)
js = sub(js, "${PK2(k)||lk?'':`<div class=\"dbr\">", "${PK2(k)||lk||k==='km'?'':`<div class=\"dbr\">", 1)
js = sub(js, "<div class=\"dbd\">${sp?", "<div class=\"dbd\">${k==='km'?`<div class=\"dwp dv\"><div><div class=\"cmp kmf\">${cpMp('w')}</div></div></div>`:''}${k==='km'?'':`${sp?", 1)
js = sub(js, "<div>${dvT(k,!SM(),PW)}</div>`}</div></div>", "<div>${dvT(k,!SM(),PW)}</div>`}</div>`}</div></div>", 1)
js = sub(js, "if(sp)dwSp();mwake();opFill();(op?o.querySelector(`.dwn [data-dw=\"${k}\"]`):o.querySelector('.dwt .xx')).focus({preventScroll:true})};",
 "if(sp)dwSp();if(k==='km')dwKm(o,x);mwake();opFill();((op&&o.querySelector(`.dwn [data-dw=\"${k}\"]`))||o.querySelector('.dwt .xx')).focus({preventScroll:true})};"
 "const dwKm=(o,x)=>{let n=0;const t=setInterval(()=>{const mv=o.querySelector('.kmf .mapv');if(!o.isConnected||!mv||++n>60){clearInterval(t);return}if(!mv._km)return;clearInterval(t);if(mv.querySelector('.kmt'))return;const d=document.createElement('div');d.className='kmt';mv.appendChild(d);try{API.tools&&API.tools(d,KV(),mv._km)}catch(e){}},250)};", 1)
css += ' .dwo .dwt .dka { flex:none;display:inline-flex;align-items:center;height:32px;padding:0 10px;border:0;border-radius:6px;background:none;color:#dfe5f3;font:inherit;font-size:13px;cursor:pointer;white-space:nowrap } .dwo .dwt .dka:hover, .dwo .dwt .dka.on { background:rgba(255,255,255,.14);color:#fff } .dwo .dwt .dka:focus-visible { outline:2px solid #fff;outline-offset:-2px }'
css += ' .dwo .dkm { position:relative;flex:1;min-width:0;min-height:0 } .dwo .dkm-m { position:absolute;inset:0 } .dwo .dkm-no { margin:0;padding:24px;color:var(--muted);font-size:14px } .dwo .dkm-t { position:absolute;top:12px;right:12px;z-index:2;display:flex;gap:6px } .dwo .dkm-t button { height:34px;min-width:34px;padding:0 10px;border:1px solid #c9d2e3;border-radius:8px;background:#fff;color:#1f2a44;font:inherit;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.15) } .dwo .dkm-t button.on { background:#2b6df3;border-color:#2b6df3;color:#fff } .dwo .nar .dwt .dka { display:none }'

# ---- 큰 사진(서류 창 사진보기) 확대 — 기본 크기보다 작게는 안 줄고 확대만: 휠 · 두 번 누르기 · ＋ − 원래크기 · 확대하면 끌어서 옮기기(2026-12-22 사용자)
js = sub(js, "<div class=\"bx\">${q==='w'?`<img src=\"${P[i]}\" alt=\"${lb} ${i-l0+1}\">`", "<div class=\"bx\">${q==='w'?`<img src=\"${P[i]}\" alt=\"${lb} ${i-l0+1}\" draggable=\"false\"><div class=\"zt\"><button type=\"button\" data-zm=\"in\" aria-label=\"확대\">＋</button><button type=\"button\" data-zm=\"out\" aria-label=\"축소\" disabled>−</button><button type=\"button\" data-zm=\"0\" disabled>원래크기</button></div>`", 1)
js += r"""
;{const ZB=t=>t&&t.closest?t.closest('.cp[data-k="ph"][data-q="w"] .bx'):null,ZMX=6;
 const zGet=m=>({z:+m.dataset.z||1,x:+m.dataset.x||0,y:+m.dataset.y||0});
 const zPut=(m,z,x,y)=>{z=Math.max(1,Math.min(ZMX,z));const w=m.offsetWidth,h=m.offsetHeight,bx=w*(z-1)/2,by=h*(z-1)/2;x=Math.max(-bx,Math.min(bx,x));y=Math.max(-by,Math.min(by,y));if(z===1)x=y=0;
  m.dataset.z=z;m.dataset.x=x;m.dataset.y=y;m.style.transform=z===1?'':`translate(${x}px,${y}px) scale(${z})`;const b=m.parentElement;b.classList.toggle('zon',z>1);const o=b.querySelector('[data-zm="out"]'),r=b.querySelector('[data-zm="0"]'),n=b.querySelector('[data-zm="in"]');if(o)o.disabled=z<=1;if(r)r.disabled=z<=1;if(n)n.disabled=z>=ZMX};
 const zAt=(m,z2,cx,cy)=>{const s=zGet(m),r=m.getBoundingClientRect(),c0x=r.left+r.width/2-s.x,c0y=r.top+r.height/2-s.y,k=1-Math.max(1,Math.min(ZMX,z2))/s.z;zPut(m,z2,s.x+(cx-c0x-s.x)*k,s.y+(cy-c0y-s.y)*k)};
 R0.addEventListener('wheel',e=>{const b=ZB(e.target),m=b&&b.querySelector(':scope > img');if(!m)return;e.preventDefault();const s=zGet(m);zAt(m,s.z*(e.deltaY<0?1.2:1/1.2),e.clientX,e.clientY)},{passive:false});
 R0.addEventListener('dblclick',e=>{const b=ZB(e.target),m=b&&b.querySelector(':scope > img');if(!m||e.target!==m)return;e.preventDefault();const s=zGet(m);if(s.z>1)zPut(m,1,0,0);else zAt(m,2.5,e.clientX,e.clientY)});
 R0.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('[data-zm]'),b=ZB(t),m=b&&b.querySelector(':scope > img');if(!m)return;e.stopPropagation();const s=zGet(m),r=m.getBoundingClientRect(),v=t.dataset.zm;if(v==='0')zPut(m,1,0,0);else zAt(m,s.z*(v==='in'?1.5:1/1.5),r.left+r.width/2,r.top+r.height/2)},true);
 R0.addEventListener('pointerdown',e=>{const b=ZB(e.target),m=b&&b.querySelector(':scope > img');if(!m||e.target!==m||e.button)return;const s=zGet(m);if(s.z<=1)return;e.preventDefault();e.stopPropagation();const X=e.clientX,Y=e.clientY;b.classList.add('zdr');
  const mv=ev=>zPut(m,s.z,s.x+ev.clientX-X,s.y+ev.clientY-Y),up=()=>{b.classList.remove('zdr');window.removeEventListener('pointermove',mv);window.removeEventListener('pointerup',up)};window.addEventListener('pointermove',mv);window.addEventListener('pointerup',up)},true)}
"""
css += ' .cp[data-q="w"] .bx { overflow:hidden } .cp[data-q="w"] .bx > img { transform-origin:center center;transition:transform .12s ease-out;cursor:zoom-in;user-select:none } .cp[data-q="w"] .bx.zon > img { cursor:grab } .cp[data-q="w"] .bx.zdr > img { cursor:grabbing;transition:none } .cp[data-q="w"] .bx .zt { position:absolute;right:12px;bottom:12px;z-index:3;display:flex;gap:6px } .cp[data-q="w"] .bx .zt button { height:34px;min-width:34px;padding:0 10px;border:1px solid #c9d2e3;border-radius:8px;background:rgba(255,255,255,.92);color:#1f2a44;font:inherit;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.15) } .cp[data-q="w"] .bx .zt button:disabled { opacity:.4;cursor:default } @media (prefers-reduced-motion: reduce) { .cp[data-q="w"] .bx > img { transition:none } }'

# ---- 서류(파일 자료) 창 — 지도보기 · 사진보기 탭을 '지도/사진' 하나로, 늘 좌우 두 칸(2026-12-22 사용자 '아예 같이 합쳐, 좌우로')
js = sub(js, "DWS=[...BX.slice(0,9),['rg','건물등기'],['hh','세대열람'],BX[9]]", "DWS=[['pm','지도/사진'],...BX.slice(2,9),['rg','건물등기'],['hh','세대열람'],BX[9]]", 1)
js = sub(js, "else if(PK2(k))pmSet(PW,k,op&&PK2(WK));WK=k;const N=q=>PK2(k)?PK2(q)&&PW[q]:q===k,", "else if(PK2(k)){PW.ph=PW.mp=true}WK=k;const N=q=>q==='pm'?PK2(k):PK2(k)?PK2(q)&&PW[q]:q===k,", 1)
js = sub(js, "((op&&o.querySelector(`.dwn [data-dw=\"${k}\"]`))||", "((op&&o.querySelector(`.dwn [data-dw=\"${PK2(k)?'pm':k}\"]`))||", 1)

# ---- 서류(파일 자료) 창 위 '로드뷰'도 이 창 안에서(카카오 로드뷰, 물건 자리 가장 가까운 곳), 네이버맵은 뺌(2026-12-22 사용자 '카카오맵하고 로드뷰만')
js = sub(js, "${x.la?`<a href=\"https://map.kakao.com/link/roadview/${x.la},${x.ln}\" target=\"_blank\" rel=\"noopener\">로드뷰</a>`:''}<a href=\"https://map.naver.com/p/search/${ea}\" target=\"_blank\" rel=\"noopener\">네이버맵</a>", "<button type=\"button\" class=\"dka${k==='rv'?' on':''}\" data-dw=\"rv\" aria-pressed=\"${k==='rv'}\">로드뷰</button>", 1)
js = sub(js, "PK2(k)||lk||k==='km'?'':", "PK2(k)||lk||k==='km'||k==='rv'?'':", 1)
js = sub(js, "${k==='km'?'':`${sp?", "${k==='rv'?'<div class=\"drs\"><div class=\"dkm\"><div class=\"dkm-m drm\"></div></div><div class=\"dkm\"><div class=\"dkm-m drv\"></div></div></div>':''}${k==='km'||k==='rv'?'':`${sp?", 1)
js = sub(js, "if(k==='km')dwKm(o,x);", "if(k==='km')dwKm(o,x);if(k==='rv')dwRv(o,x);", 1)
js = sub(js, "const dwKm=(o,x)=>{", "const dwRv=(o,x)=>{const b=o.querySelector('.drv'),mb=o.querySelector('.drm');if(!b||!mb)return;const no=(e,t)=>{e.innerHTML=`<p class=\"dkm-no\">${t}</p>`};if(!x.la){no(b,'위치 좌표 없음');return}"
 "Promise.resolve(API.kakao&&API.kakao()).then(()=>{if(!b.isConnected||!window.kakao||!kakao.maps||!KV().Roadview){no(b,'로드뷰를 열지 못했습니다');return}const c=KLL(x.la,x.ln),m=new (KV().Map)(mb,{center:c,level:3}),rv=new (KV().Roadview)(b),rc=new (KV().RoadviewClient)();"
 "new (KV().Marker)({position:c,map:m});m.addOverlayMapTypeId(KV().MapTypeId.ROADVIEW);const W=API.rvWalker&&API.rvWalker(KV(),m,rv,{follow:true,doc:document});if(W)W.show();if(API.tools){const kt=document.createElement('div');kt.className='kmt';mb.appendChild(kt);try{API.tools(kt,KV(),m)}catch(e){}}"
 "const go=(p,r)=>rc.getNearestPanoId(p,r,id=>{if(!b.isConnected)return;if(id==null){if(r>60)no(b,'이 근처 100m 안에 로드뷰가 없습니다');return}rv.setPanoId(id,p)});"
 ""
 "KEV(m,'click',e=>go(e.latLng,50));go(c,100);new ResizeObserver(()=>{if(b.isConnected){rv.relayout();m.relayout()}}).observe(o.querySelector('.drs'))}).catch(()=>no(b,'로드뷰를 열지 못했습니다'))};const dwKm=(o,x)=>{", 1)
css += ' .dwo .kmf { height:100% } .dwo .kmf .cv-ch { display:none!important }'
css += ' .dwo .drs { flex:1;min-width:0;min-height:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px;background:var(--line) } .dwo .drs .dkm { min-height:240px } @media (max-width:900px) { .dwo .drs { grid-template-columns:minmax(0,1fr);grid-template-rows:repeat(2,minmax(0,1fr)) } }'


# 상세1 왼쪽 큰 사진 → 까만 사진 창 대신 새창 3(파일 자료 창) 지도/사진 탭, 누른 사진 그대로(2026-12-22 사용자 '창 3번을 띄우는 거였어')
js = sub(js, "if(d.bg!==undefined){PIX.w.ph=Math.max(0,BV().indexOf(BF()[+d.bg||0]));if(!PWO(PIX.w.ph))dwGo('ph');return true}", "if(d.bg!==undefined){PIX.w.ph=Math.max(0,BV().indexOf(BF()[+d.bg||0]));PIX.w.mp=0;if(!DWO('pm',PIX.w.ph))dwGo('pm');return true}", 1)

# 상세2 큰 사진도 까만 사진 창 대신 새창 3 지도/사진 탭(2026-12-22 사용자)
js = sub(js, "if(!(d.big==='ph'&&PWO(PIX.w.ph))&&", "if(!(d.big==='ph'&&DWO('pm',PIX.w.ph))&&", 1)

# 모든 상세 지도(상세2 · 새창 3 지도/사진 · 카카오맵)의 오른쪽 도구 — 시안 때 모양만 있던 단추 대신 웹 지도와 같은 KakaoMapTools(로드뷰 · 위성 · 지적도 …).
#   우리 ＋− 묶음(1단계보다 더 크게 보기 포함)은 그대로 두고 그 아래에 붙인다(2026-12-22 사용자 '같은 지도 같은 로드뷰인데 왜 따로 작동해, 전부 수정')
js = sub(js, "const KM=el=>{", "const KTM=(el,m)=>{if(!API.tools||el.querySelector(':scope > .kmt'))return;const d=document.createElement('div');d.className='kmt';el.appendChild(d);const x=L[cur];try{API.tools(d,KV(),m,x&&x.la?{lat:x.la,lng:x.ln}:null)}catch(e){}};const KM=el=>{", 1)
js = sub(js, "m=el._km=new (KV().Map)(el.querySelector('.mv-km'),{center:c,level:l});", "m=el._km=new (KV().Map)(el.querySelector('.mv-km'),{center:c,level:l});KTM(el,m);", 1)
css += ' .mapv:has(> .kmt) .mv-tb { display:none!important } .mapv > .kmt .kt { top:8px;right:8px;max-height:calc(100% - 16px) } .mapv > .kmt .kt > :not(.kt-gs) { flex-shrink:0 } .mapv > .kmt .kt-gs { display:flex;flex-direction:column;gap:6px;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;padding:0 0 4px 4px;margin-left:-4px } .mapv > .kmt .kt-gs > * { flex-shrink:0 } #win .mapv > .kmt .kt { top:calc(14px + var(--dy,0px));max-height:calc(100% - 22px - var(--dy,0px)) }'   # 2026-12-22 사용자 — 상세 지도도 관심물건 지도처럼 메뉴 세로 한 줄, 우리 ＋− 묶음 뺌. 넘치면 그 줄 안에서 굴림(막대 보이게)

# 로드뷰 사진 조각 — 상세 창의 img max-width:100% 가 걸려 입체가 깨지고 까맣게 나왔다. 지도 바닥처럼 풀어 준다(2026-12-22 사용자 '상세2 로드뷰 까맣게')
css += ' .kt-rv img, .kt-rv-in img, .drv img { max-width:none!important;max-height:none!important }'

# 카카오 로드뷰 입체 꾸밈 — 카카오는 문서 머리의 빈 <style> 에 insertRule 로 넣어 섀도 안(상세 · 새창 3)엔 안 닿았다 → 사진 조각이 납작하게 쌓여 까맣게(2026-12-22 사용자).
#   그 규칙을 섀도 안 style[data-kk] 로 그대로 옮긴다(규칙 수가 바뀔 때만 다시)
js = sub(js, "const KTM=(el,m)=>{", "{const gi=document.getElementById;document.getElementById=function(a){return gi.call(this,a)||(this===document&&R0&&R0.getElementById?R0.getElementById(a):null)}};   /* 2026-12-22 — 카카오는 선 · 면 · 원 그림 칸을 document.getElementById('daum-maps-shape-N')로 찾는다. 상세 지도는 섀도 안이라 못 찾아 오류 → 노후 · 경사 · 학원 · 상권 색칠, 거리 · 면적 · 반경 재기가 안 그려졌다. 문서에 없으면 섀도 안에서 찾는다 */const KKS=()=>{let t='';for(const sh of document.styleSheets){const o=sh.ownerNode;if(!o||o.tagName!=='STYLE'||o.textContent.trim())continue;try{for(const r of sh.cssRules)t+=r.cssText+'\\n'}catch(e){}}if(t===KKS.t)return;KKS.t=t;let st=R0.querySelector('style[data-kk]');if(!st){st=document.createElement('style');st.setAttribute('data-kk','');R0.appendChild(st)}st.textContent=t};const KKV=()=>[...R0.querySelectorAll('.kt-rv')].some(v=>v.offsetWidth),KKL=()=>{KKS();if(KKV())requestAnimationFrame(KKL);else KKL.on=0},KKG=()=>{if(!KKL.on){KKL.on=1;requestAnimationFrame(KKL)}};setInterval(()=>{KKS();if(KKV())KKG()},700);R0.addEventListener('pointerdown',e=>{if(e.target.closest&&e.target.closest('.kt-rv'))KKG()},true);   /* 2026-12-22 — 카카오는 로드뷰를 돌릴 때 머리 CSS 규칙 값을 바꾼다(개수는 그대로). 개수만 보던 탓에 그림자 안 로드뷰가 안 돌았다 → 글 전체를 비교, 로드뷰가 보이는 동안은 화면마다 복사 */const KTM=(el,m)=>{", 1)

# 새창 3 '로드뷰' — 따로 만든 반반 화면을 걷고 관심물건 지도와 똑같이: 카카오맵 화면(지도 + 오른쪽 메뉴)에서 메뉴의 로드뷰를 켜고 물건 자리 사진을 연다(2026-12-22 사용자 '관심물건이랑 그냥 똑같이 해')
js = sub(js, "${k==='rv'?'<div class=\"drs\"><div class=\"dkm\"><div class=\"dkm-m drm\"></div></div><div class=\"dkm\"><div class=\"dkm-m drv\"></div></div></div>':''}", "", 1)
js = sub(js, "${k==='km'?`<div class=\"dwp dv\"><div><div class=\"cmp kmf\">", "${k==='km'||k==='rv'?`<div class=\"dwp dv\"><div><div class=\"cmp kmf\">", 1)
js = sub(js, "${k==='km'||k==='rv'?'':`${sp?", "${k==='km'||k==='rv'?'':`${sp?", 1)
js = sub(js, "if(k==='km')dwKm(o,x);if(k==='rv')dwRv(o,x);", "if(k==='km'||k==='rv')dwKm(o,x,k==='rv');", 1)
js = sub(js, "const dwKm=(o,x)=>{let n=0;const t=setInterval(()=>{const mv=o.querySelector('.kmf .mapv');if(!o.isConnected||!mv||++n>60){clearInterval(t);return}if(!mv._km)return;clearInterval(t);",
 "const RVON=(mv,x)=>{let n=0;const t=setInterval(()=>{if(!mv.isConnected||++n>40){clearInterval(t);return}const b=[...mv.querySelectorAll('.kmt .kt button')].find(b=>b.textContent.trim()==='로드뷰');if(!b)return;clearInterval(t);if(!b.classList.contains('on'))b.click();setTimeout(()=>{try{KV().event.trigger(mv._km,'click',{latLng:KLL(x.la,x.ln)})}catch(e){}},300)},150)};"
 "const dwKm=(o,x,rv)=>{let n=0;const t=setInterval(()=>{const mv=o.querySelector('.kmf .mapv');if(!o.isConnected||!mv||++n>60){clearInterval(t);return}if(!mv._km)return;clearInterval(t);if(rv)RVON(mv,x);", 1)

# 2026-12-22 사용자 — 상세 지도를 크게 확대했을 때 우리 지도 끌기가 마우스를 가져가 지도 메뉴(거리재기 · 면적재기 · 반경 · 로드뷰 길 누르기 · 사진 돌리기)가 안 되던 것.
# 메뉴 · 로드뷰 사진 위와 재기 · 로드뷰 중에는 카카오에 그대로 넘긴다. 메뉴 위 휠도 메뉴가 굴러가게
js = sub(js, "el.addEventListener('pointerdown',e=>{if(!(MS.ed||MS.xz>1)||e.target.closest('button'))return;", "el.addEventListener('pointerdown',e=>{if(!(MS.ed||MS.xz>1)||e.target.closest('button')||e.target.closest('.kmt')||[...el.querySelectorAll('.kmt .kt-hint, .kmt .kt-rv')].some(x=>x.offsetWidth))return;", 1)
js = sub(js, "el.addEventListener('wheel',e=>{if(MS.ed)", "el.addEventListener('wheel',e=>{if(e.target.closest('.kmt'))return;if(MS.ed)", 1)

# 2026-12-22 사용자 — 상세 지도를 크게(CSS 확대) 본 채로 거리재기 · 면적재기 · 반경 · 로드뷰를 켜면 누른 자리가 어긋나 안 되던 것. 켜는 순간 확대를 1배로
js = sub(js, "const d=document.createElement('div');d.className='kmt';el.appendChild(d);const x=L[cur];", "const d=document.createElement('div');d.className='kmt';el.appendChild(d);d.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('.kt button');if(b&&/로드뷰|거리재기|면적재기|반경표시/.test(b.textContent)&&MS.xz>1){MS.xz=1;mall()}},true);const x=L[cur];", 1)

# 이름 가림 글 걷기 — 이름은 어디든 그대로(2026-12-22 사용자 규칙 '이름 다 나오게 해. 어떤 거든')
js = sub(js, "cu:['현황조사서','임차인 이름만 가림']", "cu:['현황조사서','']", 1)
js = sub(js, "sp:['매물명세서','법원 원본, 임차인 이름만 가림']", "sp:['매물명세서','법원 원본']", 1)
js = sub(js, "${d.ten.length?`${d.ten.length}명 · 이름 가림`:''}", "${d.ten.length?`${d.ten.length}명`:''}", 1)
js = sub(js, "${sp?'PDF 원본, 임차인 이름만 가림':DVN[k][1]}", "${sp?'PDF 원본':DVN[k][1]}", 1)

# 새창 3 — 화면 폭 전부로 열고, 지도/사진은 여백 줄여 꽉 차게(2026-12-22 사용자 '길게 화면 꽉 차게')
css += ' .dwo .dwp:has(.cmp) { padding:12px } .dwo .dwp > div:has(.cmp) { max-width:none;padding:12px 14px 14px } @media (max-width:900px) { .dwo .dwp:has(.cmp) { padding:12px } }'

ex = """
API.ex={
 open:(rows,id)=>{DB=rows;L=rows.slice();cur=-1;open(id)},
 shut:()=>{if($('win').classList.contains('on'))shut()},
 favs:ids=>{Set.prototype.clear.call(fav);ids.forEach(i=>Set.prototype.add.call(fav,i));const b=R0.querySelector('#wf [data-h][data-w]');if(b)b.textContent=fav.has(b.dataset.h)?'♥ 관심물건':'♡ 관심담기'},
 nd:(i,d)=>{ND[i]=d;if(WID===i)open(i)},
 on:()=>$('win').classList.contains('on'),
 wid:()=>WID,
 dw:(k,i)=>{if(!L[cur])return;if(i!=null)PIX.w.ph=i;dwGo(k)},
 mx:(i,m)=>{if(!ND[i])return;ND[i].mx=m;if(WID!==i)return;KCI='';R0.querySelectorAll('.cp[data-k="mp"]').forEach(c=>cpSet(c,PIX[c.dataset.q].mp));mall()}
};"""

out = ('/* 경매검색 새 창 — web/pages/lgwin/mkwin.py 가 시안(sian.index.html)에서 만든 파일. 손으로 고치지 말 것 */\n'
       'window.LGW_INIT=function(host,API){\n'
       'const R0=host.attachShadow({mode:"open"});\n'
       f'R0.innerHTML="<style>"+{json.dumps(css, ensure_ascii=False)}+"</style><div class=\\"bd\\"><div class=\\"lgw-hid\\">"+{json.dumps(hid, ensure_ascii=False)}+"</div>"+{json.dumps(win, ensure_ascii=False)}+"</div>";\n'
       'const BD=R0.querySelector(".bd"),LH="";\n'
       '{\n' + js + ex + '\n}\n'
       'return API.ex};\n')
os.makedirs(os.path.dirname(OUT), exist_ok=True)
open(OUT, 'w', encoding='utf-8').write(out)
print('ok', OUT, len(out))
