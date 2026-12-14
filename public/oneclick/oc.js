/* 마이턴 원클릭(2026-12-14) — 즐겨찾기 단추가 법원경매정보 화면에서 이 파일을 불러 돌린다.
   단추에는 '이 파일 불러오기'만 들어 있어서, 여기를 고치면 고객이 단추를 다시 설치하지 않아도 된다.
   고객 브라우저에 이미 떠 있는 화면 글만 읽어 마이턴옥션 물건등록으로 넘긴다. 법원에 따로 요청하지 않는다.
   ① 물건 하나를 연 상세 화면 → 화면 글(#oc=)   ② 물건상세검색 결과 목록 → 체크한 줄(없으면 쪽 전체)의 칸 글(#ocl=) */
(function () {
  var me = document.currentScript && document.currentScript.src;
  var ORIGIN = me ? me.replace(/\/oneclick\/oc\.js.*$/, '') : 'https://terryauction-6b374.web.app';
  var TAG = '마이턴 원클릭: ';
  if (!/courtauction\.go\.kr$/.test(location.hostname)) { alert(TAG + '법원경매정보 화면에서 눌러 주세요.'); return; }
  var go = function (k, v) { window.open(ORIGIN + '/web#' + k + '=' + encodeURIComponent(v), '_blank'); };

  var main = document.getElementById('mf_wfm_mainFrame') || document.body;
  var t = main.innerText || '';
  if (/물건기본정보/.test(t) && /기일내역/.test(t)) {
    var i = t.indexOf('\n유의사항\n'); if (i > 0) t = t.slice(0, i);
    go('oc', t); return;
  }

  /* 물건상세검색 결과 목록 — 줄마다 칸(cell_줄_칸) 글을 그대로 넘긴다. 읽기는 마이턴 쪽에서 */
  var G = 'mf_wfm_mainFrame_grd_gdsDtlSrchResult';
  var rows = [];
  for (var r = 0; r < 200; r += 1) {
    var c0 = document.getElementById(G + '_cell_' + r + '_1');
    if (!c0) break;
    var cells = [];
    for (var c = 0; c <= 10; c += 1) { var el = document.getElementById(G + '_cell_' + r + '_' + c); cells.push(el ? el.innerText : ''); }
    var box = document.getElementById('G_' + G + '___checkbox_checkBox_' + r);
    rows.push({ on: !!(box && box.checked), cells: cells });
  }
  if (rows.length) {
    var picked = rows.filter(function (x) { return x.on; });
    if (!picked.length) {
      if (rows.length > 1 && !confirm(TAG + '체크한 물건이 없습니다. 이 쪽 ' + rows.length + '건을 모두 등록할까요?')) return;
      picked = rows;
    }
    go('ocl', JSON.stringify(picked.map(function (x) { return x.cells; }))); return;
  }
  alert(TAG + '물건상세검색 결과 목록이나 물건상세 화면에서 눌러 주세요.');
})();
