// 권리분석 AI — 진행 상태를 화면 밖(물건별 하나)에 둔다(2026-12-10 사용자 '다른 페이지 가면 멈추는 것 같다').
// 분석 요청은 화면을 떠나도 끝까지 가고, 다시 들어오면 '분석 중… 1분 12초'가 이어진다.
// 웹은 'rights-ai:change' 이벤트로 머리 띠에 진행 · 완료를 띄운다. 탭을 닫거나 새로고침하면 끊긴다(브라우저 안에서 도는 일).
import { reactive } from 'vue';

export type RightsAiJob = { id: string; caseNo: string; startedAt: number; state: 'running' | 'done' | 'error'; err?: string; endedAt?: number; abort: AbortController };
export const rightsAiJobs = reactive(new Map<string, RightsAiJob>());

const emit = () => {
  try {
    window.dispatchEvent(new CustomEvent('rights-ai:change', {
      detail: [...rightsAiJobs.values()].map((j) => ({ id: j.id, caseNo: j.caseNo, startedAt: j.startedAt, state: j.state, err: j.err || '', endedAt: j.endedAt || 0 })),
    }));
  } catch { /* 창 밖(시험) */ }
};
export const startRightsAiJob = (id: string, caseNo: string): RightsAiJob => {
  const j: RightsAiJob = { id, caseNo, startedAt: Date.now(), state: 'running', abort: new AbortController() };
  rightsAiJobs.set(id, j); emit();
  return rightsAiJobs.get(id) as RightsAiJob;
};
export const endRightsAiJob = (id: string, state: 'done' | 'error', err = '') => {
  const j = rightsAiJobs.get(id); if (!j) return;
  j.state = state; j.err = err; j.endedAt = Date.now(); emit();
};
export const clearRightsAiJob = (id: string) => { if (rightsAiJobs.delete(id)) emit(); };
export const runningRightsAi = (id: string | undefined | null) => { const j = id ? rightsAiJobs.get(id) : undefined; return j && j.state === 'running' ? j : null; };
export const cancelRightsAiJob = (id: string) => { runningRightsAi(id)?.abort.abort(); };
