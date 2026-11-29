# Firebase → Supabase 이전 메모

2026-11-29 시작, 2026-11-30 정리. 기본 구조는 [DB.md](DB.md)(Firestore)를 함께 보세요.

---

## 1. 나누는 기준 (확정)

옮긴 자료가 안정되면 Firebase 쪽은 지우고, **DB 는 두 곳으로 나눠 쓴다.**

| 어디 | 무엇 |
|---|---|
| **Firebase** | 로그인(Authentication) · 회원 자료(내 물건 · 자금관리 · 임장 · 문의 · 게시글 · 전자책 구매 등) · 사진 · 파일(Storage) · 운영 설정(siteConfig 등) · 마이 상태 · 명령 · 대기열 |
| **Supabase** | 실거래(국토부) · 매각물건 · 마이가 모은 자료(기일 · 조회수 · 달력 · 관심물건 · 모은 동네) · 공용 캐시(국토부 · 건축물대장 등 다시 받을 수 있는 자료) |

- 새 기능도 이 기준으로 자리를 정한다. **한 자료를 양쪽에 나눠 두지 않는다.**
- 두 DB 를 한 번에 묶어 조회할 일은 없다 — 화면에서 따로 불러와 붙인다.
- 회원 자료 이전은 서버 이전을 정하거나 Firebase 요금 · 한도 문제가 생기기 전엔 하지 않는다(작고, 실시간 갱신 · 저장 규칙에 묶여 있고, 다시 받을 수 없는 자료라 위험이 크다).

**감수하는 것**

- 백업이 두 곳 — Firebase · Supabase 를 각각 챙긴다.
- 장애 지점이 두 곳 — 한쪽이 멈추면 그쪽 화면만 안 된다.
- Supabase 는 Firebase 로그인을 믿고 열어 준다 → Firebase 로그인이 멈추면 Supabase 자료도 못 읽는다.

---

## 2. 연결 방식

- Supabase 프로젝트 `myturnauction`(서울, 무료 요금제).
- **로그인은 Firebase 그대로.** Supabase Third-Party Auth 로 우리 Firebase 로그인 토큰을 받는다.
  - 우리 토큰엔 `role` 이 없어 Supabase 는 `anon` 으로 본다 → 표마다 `grant … to anon, authenticated, service_role` + 정책에서 `iss`(우리 Firebase) · `sub` 를 확인한다.
  - 읽기 = 로그인한 회원, 쓰기 = 운영자 이메일 + 서버(비밀 키).
  - 새 표를 만들면 `service_role` 에도 grant 해야 Worker 가 쓴다(안 하면 403).
- **키 두는 곳**
  - 공개 키 · 주소 → `.env`(`VITE_SUPABASE_URL` · `VITE_SUPABASE_PUBLISHABLE_KEY`)
  - 비밀 키 → Cloudflare Worker 비밀값(`SUPABASE_SECRET_KEY`) · GitHub Actions 비밀값(`SUPABASE_SECRET_KEY`)에만. **저장소 · .env · 채팅에 절대 두지 않는다.**
  - 마이는 비밀 키 없이 마이의 Firebase 로그인(운영자 계정) + 공개 키로 쓴다(`agent_config.myturn.json` 의 `supabaseUrl` · `supabaseKey`).
- **저장소 스위치** — 운영 › 저장소 스위치(임시), DB `siteConfig/dataBackend`. 묶음 cache · sale · user, 기본 firebase. 코드는 `src/services/dataBackend.ts`.
- 되돌리기 기점: 태그 `restore-261129-before-supabase`.

### 표

| 표 | 내용 | 쓰는 쪽 |
|---|---|---|
| `cache_docs` | 공용 캐시 문서(collection · id · payload) | 웹(국토부 달 자료 빼고) · Worker · 새벽 적재 |
| `trades` | 실거래 한 건 한 줄(시군구 · 종류 · 달 · 날짜 · 금액 · 면적 · 층 · 해제 여부 …) | Worker · 새벽 적재(그 달을 지우고 다시 넣기) |
| `auction_sales` | 매각물건 한 건 한 줄(사건번호 + 소재지) | 마이 |
| `mai_docs` | 마이 문서(기일 · 조회수 · 달력 · 관심물건 · 모은 동네, path = Firestore 경로) | 마이 |

---

## 3. 지금까지 한 것

| 날짜 | 한 것 |
|---|---|
| 11-29 | 프로젝트 · 로그인 연결 · 권한(GRANT · 정책), 저장소 스위치, 기점 태그 |
| 11-29 밤 | **1단계 공용 캐시 켬**(cache=supabase) — Supabase 에 없으면 Firebase 를 읽기만. 국토부 달 자료는 Worker 만 적음(정상 응답 · 한 쪽짜리만) |
| 11-29 | 지난 자료 한 번 복사 — 실거래 813,428줄(`trades`) · 매각물건 1,606건(`auction_sales`) · 마이 문서 521개(`mai_docs`, 명세서 PDF 뺌) |
| 11-30 | Worker → `cache_docs` + `trades` 같이 쓰기(시험 주소로 확인) |
| 11-30 | 새벽 적재 → Firebase + Supabase 같이 쓰기, 오류 응답을 0건으로 저장하던 버그 고침, 예약 다시 켬(매일 01:17), 범위 인천 전체 + 안산 상록 · 단원 |
| 11-30 | 마이 → Firebase + Supabase 같이 쓰기(`auction-web/agent/supabase_mirror.py`, 지금 자료로 시험 확인) |

---

## 4. 할 것

1. **같이 쓰기 확인** — 새벽 적재 뒤 `trades` 가 늘었는지, 마이 새 수집이 들어왔는지, 저장량(Supabase 무료 500MB · Firebase 무료 1GiB).
2. **대조** — 지역별로 Firebase · Supabase 건수가 같은지.
3. **읽기 전환** — 웹 실거래 화면을 `trades` 표로, 매각물건 화면을 `auction_sales` 로(스위치 '매각물건' 열기).
4. **정리** — 전환 뒤 `cache_docs` 의 실거래 달 묶음(cacheTradeMonth) 지우기, 2~4주 지켜본 뒤 Firebase 쪽 쓰기 끄고 지우기.
5. **매일 백업** — Supabase 무료엔 자동 백업이 없다. 방법을 정한다.

---

## 5. 한계 (알고 쓰기)

- 명세서 PDF · 마이 상태 · 명령 · 대기열은 Supabase 에 적지 않는다.
- 웹에서 지운 매각물건은 Supabase 에서 지워지지 않는다(덮어쓰기만).
- Worker 는 한 쪽에 다 든 달만 적는다(여러 쪽짜리 달은 새벽 적재가 채운다).
- 국토부가 오류를 내면 그 달은 저장하지 않고 넘어간다(0건으로 덮어쓰지 않음).
