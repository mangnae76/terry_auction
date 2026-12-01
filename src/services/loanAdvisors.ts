// 대출상담사 목록(2026-12-01 사용자) — 운영진이 엑셀로 올리고(운영 › 대출상담사 목록), 회원은 통합도구 › 대출상담사 찾기에서 본다.
// DB loanAdvisors/list 하나(로그인 회원 읽기 · 운영진 쓰기 — firestore.rules). 개인 연락처라 코드 · 공개 설정(siteConfig)에는 두지 않는다.
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, firestore } from './firebase';
import { readSheetRows } from './saleExcel';

export type LoanAdvisor = { name: string; phone: string; note: string; group: string };

const ref = () => { if (!firestore) throw new Error('Firestore 가 준비되지 않았습니다.'); return doc(firestore, 'loanAdvisors', 'list'); };

export const loadLoanAdvisors = async (): Promise<{ items: LoanAdvisor[]; updatedAt: number }> => {
  const s = await getDoc(ref());
  if (!s.exists()) return { items: [], updatedAt: 0 };
  const d = s.data() as { items?: LoanAdvisor[]; updatedAt?: { toMillis?: () => number } };
  return { items: Array.isArray(d.items) ? d.items : [], updatedAt: d.updatedAt?.toMillis?.() ?? 0 };
};

export const saveLoanAdvisors = async (items: LoanAdvisor[]) => {
  await setDoc(ref(), { items, updatedAt: serverTimestamp(), updatedBy: auth?.currentUser?.email ?? '' });
};

const txt = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
const phoneOf = (v: unknown) => { const d = String(v ?? '').replace(/\D/g, ''); return d.length >= 9 ? d : ''; };

/** 엑셀 → 목록. 머리 줄(이름 · 전화)을 찾아 그 칸으로 읽고, 글 한 칸만 있는 줄('일 반 대 출')은 묶음 이름으로 */
export const parseLoanAdvisorSheet = async (buf: ArrayBuffer): Promise<LoanAdvisor[]> => {
  const rows = await readSheetRows(buf);
  let nameCol = 1; let phoneCol = 2; let noteCol = 3; let group = '';
  const out: LoanAdvisor[] = [];
  const seen = new Set<string>();
  rows.forEach((r) => {
    const cells = r.map(txt);
    const filled = cells.filter(Boolean);
    const hName = cells.findIndex((c) => /^(이름|성명|상담사)$/.test(c.replace(/\s/g, '')));
    const hPhone = cells.findIndex((c) => /전화|연락처|휴대폰/.test(c));
    if (hName >= 0 && hPhone >= 0) { nameCol = hName; phoneCol = hPhone; const hn = cells.findIndex((c) => /비고|메모|설명/.test(c)); noteCol = hn >= 0 ? hn : -1; return; }
    const uniq = [...new Set(filled)];   // 칸 합치기 줄은 같은 글이 여러 칸에 들어온다
    if (uniq.length === 1 && !phoneOf(uniq[0])) { group = uniq[0].replace(/\s+/g, ''); return; }
    const name = cells[nameCol] ?? ''; const phone = phoneOf(r[phoneCol]);
    if (!name || !phone || seen.has(phone)) return;
    seen.add(phone);
    out.push({ name, phone, note: noteCol >= 0 ? cells[noteCol] ?? '' : '', group });
  });
  return out;
};
