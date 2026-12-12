// 운영자 메일 — 화면(accessControl)과 중계 서버(worker)가 같이 읽는다(2026-12-12). 이 파일은 다른 것을 import 하지 않는다.
/** 기본 운영자 — 코드 · 규칙에 박아 둔다(모두 빼서 아무도 못 들어가는 일을 막으려고, 운영 화면에서 못 뺀다).
 *  나머지는 DB adminConfig/main.admins. firestore.rules 의 isAdmin() 도 같은 셈이다 */
export const BASE_ADMIN_EMAILS = ['mangnae760723@gmail.com', 'dark_0417@nate.com'];
/** DB 문서가 생기기 전 운영자(2026-11-02 추가) — 규칙도 문서가 없을 때만 인정한다 */
export const LEGACY_ADMIN_EMAILS = ['hansun440@gmail.com'];
