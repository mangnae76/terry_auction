# 낙찰가예측 미리 계산(집 PC) — 웹 낙찰가예측 화면을 운영자 로그인 크롬으로 열어, 화면과 같은 코드로 날마다 계산한 뒤
# 결과 한 장(mai_docs bidPredict/snap/{날짜})만 저장한다. 화면은 그 한 장으로 바로 그린다(2026-12-12 사용자 '탱크옥션처럼').
# 쓰기는 그 한 장 저장만 열고 나머지는 모두 막는다(점검 브라우저 규칙).
#   python3 scripts/bid_snap.py            → 오늘 기준 지난 7일 ~ 앞으로 14일 중 기일목록이 있는 날
#   python3 scripts/bid_snap.py 2026-12-14 → 그날만
import os, sys, time, json, shutil, datetime
from playwright.sync_api import sync_playwright

QA = os.path.expanduser('~/Library/Application Support/myturn-qa/chrome-profile')
PROF = os.path.expanduser('~/Library/Application Support/myturn-qa/snap-profile')   # 점검 프로필을 한 번 복사해 따로 쓴다(동시에 열 수 없어서)
URL = 'https://terryauction-6b374.web.app/web'
LOG = os.path.expanduser('~/Library/Logs/myturn-bidsnap.log')


def log(*a):
    line = time.strftime('%m-%d %H:%M:%S ') + ' '.join(str(x) for x in a)
    print(line, flush=True)
    try:
        with open(LOG, 'a', encoding='utf-8') as f:
            f.write(line + '\n')
    except OSError:
        pass


def guard(route, req):
    u = req.url; m = req.method
    if 'supabase' in u and m in ('POST', 'PATCH', 'PUT', 'DELETE') and '/auth/' not in u and '/rpc/' not in u:
        if '/rest/v1/mai_docs' in u and m == 'POST' and 'bidPredict/snap/' in (req.post_data or ''):
            return route.continue_()   # 미리 계산 한 장만
        return route.abort()
    if 'firestore.googleapis.com' in u and 'Write' in u:
        return route.abort()
    return route.continue_()


def state(pg):
    return pg.evaluate('() => window.__bptState && window.__bptState()')


def run_day(pg, day):
    t0 = time.time()
    pg.evaluate('(d) => window.__bptProduce(d)', day)
    # 차트 · 매각 자료 · 덧붙임을 다 받을 때까지
    while True:
        s = state(pg)
        if s and s['day'] == day and s['hitDay'] == day and s['recs'] > 0 and s['ext'] and not s['extBusy'] and s['cal'] > 0:
            break
        if time.time() - t0 > 240:
            log(day, '시간 초과(받기)', json.dumps(s, ensure_ascii=False)); return False
        pg.wait_for_timeout(1000)
    if s['items'] == 0:
        log(day, '그날 조회수 차트 사건 없음 — 건너뜀'); return False
    # 건물 정보(엘베 · 연식 · 이름) — 그날 사건 전부
    while True:
        s = state(pg)
        if s['lotsLeft'] == 0 and not s['elevBusy']:
            break
        if not s['elevBusy']:
            pg.evaluate('() => window.__bptFillLots()')
        if time.time() - t0 > 480:
            log(day, '건물 정보 일부 못 받음', s['lotsLeft']); break
        pg.wait_for_timeout(1500)
    # 계산이 멈출 때까지(숫자 세 번 같으면)
    last = None; same = 0
    while same < 3 and time.time() - t0 < 540:
        s = state(pg); k = (s['items'], s['preds'], s['sell'], s['month'])
        same = same + 1 if k == last else 0; last = k
        pg.wait_for_timeout(1000)
    r = pg.evaluate('() => window.__bptSave()')
    log(day, f"저장 — 사건 {r['items']} · 예측 {r['preds']} · {r['size'] / 1024:.0f}KB · {time.time() - t0:.0f}초")
    return True


def main():
    if not os.path.isdir(PROF):
        shutil.copytree(QA, PROF, ignore=shutil.ignore_patterns('Singleton*', '*.lock', 'lockfile'))
    days = sys.argv[1:]
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(PROF, channel='chrome', headless=True, viewport={'width': 1728, 'height': 1000})
        pg = ctx.new_page(); pg.route('**/*', guard)
        pg.goto(f'{URL}?v={int(time.time())}#/market/sale/predict/case')
        for _ in range(60):
            if pg.evaluate('() => !!window.__bptProduce'):
                break
            pg.wait_for_timeout(1000)
        else:
            log('화면을 못 열었습니다(로그인 확인)'); ctx.close(); return 1
        if not days:
            t = datetime.date.today()
            days = pg.evaluate('([a, b]) => window.__bptDays(a, b)', [(t - datetime.timedelta(days=7)).isoformat(), (t + datetime.timedelta(days=14)).isoformat()])
        log('시작', len(days), '일', ' '.join(days))
        ok = 0
        for d in days:
            try:
                ok += 1 if run_day(pg, d) else 0
            except Exception as e:   # 한 날이 막혀도 다음 날로
                log(d, '실패', repr(e)[:200])
        log('끝', f'{ok}/{len(days)}일 저장')
        ctx.close()
    return 0


if __name__ == '__main__':
    sys.exit(main())
