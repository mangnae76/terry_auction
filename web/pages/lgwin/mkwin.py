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
       + css)

# ---- 스크립트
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
# 지도 = 웹 카카오 지도(바깥 DOM)를 슬롯으로 비춰 넣는다 — 지도 도구 CSS 가 웹 것 그대로 먹게
js = sub(js, '<div class="mph mpk"><span>지도<small>시안에는 이 물건 지도 그림 없음, 실제 화면은 카카오 지도</small></span></div>',
         '<div class="mph mpk lgw-km" data-kq="${q}" style="display:block;position:relative;padding:0;border-style:solid;overflow:hidden"><slot name="km-${q}"></slot></div>', 1)
# 명세서는 PDF 원본 그대로(가리지 않음) — 웹 서류 창과 같은 글
js = sub(js, "sp?'PDF 원본, 임차인 이름만 가림':", "sp?'PDF 원본':", 1)
js = sub(js, "sp:['매물명세서','법원 원본, 임차인 이름만 가림']", "sp:['매물명세서','법원 원본']", 1)
# 닫을 때 목록 다시 그리지 않음(목록은 웹 것)
js = sub(js, "WID='';draw();if(MP())mlist()};", "WID='';API.closed&&API.closed()};", 1)

ex = """
API.ex={
 open:(rows,id)=>{DB=rows;L=rows.slice();cur=-1;open(id)},
 shut:()=>{if($('win').classList.contains('on'))shut()},
 favs:ids=>{Set.prototype.clear.call(fav);ids.forEach(i=>Set.prototype.add.call(fav,i));const b=R0.querySelector('#wf [data-h][data-w]');if(b)b.textContent=fav.has(b.dataset.h)?'♥ 관심물건':'♡ 관심담기'},
 nd:(i,d)=>{ND[i]=d;if(WID===i)open(i)},
 on:()=>$('win').classList.contains('on'),
 wid:()=>WID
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
