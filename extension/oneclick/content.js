// 마이턴 원클릭(2026-12-14 시험판) — 법원경매정보 물건상세 화면에만 '마이턴에 등록' 단추를 띄운다.
// 누르면 고객 브라우저에 이미 떠 있는 화면 글(유의사항 앞까지)만 마이턴옥션으로 넘긴다. 이 확장은 법원에 따로 요청하지 않는다.
(() => {
  const TARGET = 'https://terryauction-6b374.web.app/oneclick/test.html';   /* 시험판 — 등록 붙이면 물건등록 주소로 바꾼다 */
  const ID = 'myturn-oneclick-btn';
  const frame = () => document.getElementById('mf_wfm_mainFrame') || document.body;
  const isDetail = (t) => /물건기본정보/.test(t) && /기일내역/.test(t) && /\d{4}타경\d+/.test(t);

  const make = () => {
    const b = document.createElement('button');
    b.id = ID; b.type = 'button';
    b.innerHTML = '<span style="width:28px;height:28px;border-radius:50%;background:#fff;color:#213366;display:inline-grid;place-items:center;font-weight:800;font-size:14px">M</span><span>마이턴에 등록</span>';
    b.setAttribute('style', [
      'position:fixed', 'right:24px', 'bottom:24px', 'z-index:2147483647', 'display:inline-flex', 'align-items:center', 'gap:8px',
      'height:46px', 'padding:0 20px 0 9px', 'border:0', 'border-radius:23px', 'background:#213366', 'color:#fff',
      'font:700 15px/1 "Noto Sans KR","Malgun Gothic","Apple SD Gothic Neo",sans-serif', 'cursor:pointer',
      'box-shadow:0 6px 18px rgba(33,51,102,.3)'
    ].join(';'));
    b.addEventListener('click', () => {
      let t = frame().innerText || '';
      if (!isDetail(t)) { alert('마이턴 원클릭: 물건상세조회 화면에서 눌러 주세요.'); return; }
      const i = t.indexOf('\n유의사항\n'); if (i > 0) t = t.slice(0, i);
      window.open(`${TARGET}#oc=${encodeURIComponent(t)}`, '_blank');
    });
    return b;
  };

  /* 법원 화면은 한 장짜리라 주소가 안 바뀐다 — 화면이 바뀔 때마다(0.6초 모아서) 물건상세인지 다시 본다 */
  let timer = 0;
  const sync = () => {
    timer = 0;
    const on = isDetail(frame().innerText || '');
    const b = document.getElementById(ID);
    if (on && !b) document.body.appendChild(make());
    if (!on && b) b.remove();
  };
  new MutationObserver(() => { if (!timer) timer = setTimeout(sync, 600); }).observe(document.body, { childList: true, subtree: true });
  sync();
})();
