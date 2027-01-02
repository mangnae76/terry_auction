// 예전 법원 사진 다시 넣기(2026-12-19 사용자 '예전 법원 사진 지우고 새 규칙으로 다시 넣어').
// 웹 검색 등록 때 법원 사진을 본건사진 · 평면도 칸에 옮겨 둔 물건(courtPics)만. 옮긴 사진은 그때 칸이 비어 있을 때만 들어갔으므로
// 사진 번호(저장 시각 14자리)가 courtPics.at 이전인 것 = 법원에서 옮긴 사진. 그 뒤 사용자가 올린 사진은 건드리지 않는다.
// 새 사진(courtShotPick — 건물 1장 + 도면)을 먼저 올리고 물건을 저장한 뒤에 예전 파일을 지운다(중간에 실패해도 사진이 비지 않게).
// 스토리지에 새 사진이 없으면 아무것도 바꾸지 않는다.
import type { AuctionDetail } from '../types/auction';
import { courtKeptShotsFor } from './courtDetail';
import { deleteSitePhoto, saveSitePhoto } from './sitePhotoRepository';

const tsOf = (entry: string): number => { const m = /(\d{14})-[0-9a-z]{6,}/i.exec(String(entry ?? '')); return m ? Number(m[1]) : 0; };

export const courtPicsRedo = async (
  a: AuctionDetail, uid: string, save: (next: AuctionDetail) => Promise<unknown>,
): Promise<'done' | 'skip' | 'none'> => {
  const cp = a.courtPics;
  if (!cp && uid) {
    /* 법원 사진을 옮긴 적 없는 물건(PDF 등록 등) — 평면도 칸이 비어 있으면 도면만 대법원 상세에서 받아 넣는다
       (2027-01-02 사용자 '검암동 · 경서동 앱에 추가되어 있는 것들 도면 찾아서 넣어줘'). 건물 사진은 건드리지 않는다 */
    if ((a.floorPlanUrls ?? []).length || a.floorPlanUrl) return 'skip';
    if (a.courtPlanAsk && Date.now() - Number(a.courtPlanAsk) < 7 * 864e5) return 'skip';
    if (!a.courtName || !/타경/.test(String(a.caseNumber ?? ''))) return 'skip';
    const live = await courtKeptShotsFor(a.courtName, a.caseNumber, a.propertyNumber, a.propertyType || '', true);
    const got: string[] = [];
    for (const u of live.plan) {
      try { const r = await fetch(u); if (!r.ok) continue; got.push((await saveSitePhoto(a.id, uid, await r.blob())).photoId); } catch { /* 한 장 못 받으면 넘김 */ }
    }
    await save({ ...a, ...(got.length ? { floorPlanUrls: got } : {}), courtPlanAsk: Date.now() });
    return got.length ? 'done' : 'none';
  }
  if (!cp || cp.v === 2 || !uid) return 'skip';
  const at = Number(cp.at) || 0; if (!at) return 'skip';
  const isOld = (e: string) => { const t = tsOf(e); return t > 0 && t <= at + 5000; };
  const ext = a.exteriorUrls ?? []; const fp = a.floorPlanUrls ?? [];
  const shots = await courtKeptShotsFor(a.courtName, a.caseNumber, a.propertyNumber, a.propertyType || '');
  const up = async (u: string): Promise<string> => {
    const r = await fetch(u); if (!r.ok) throw new Error(`사진 ${r.status}`);
    return (await saveSitePhoto(a.id, uid, await r.blob())).photoId;
  };
  if (!shots.whole.length && !shots.plan.length) {
    /* 스토리지 보관본을 못 읽을 때 — 도면이 없는 물건만 도면을 대법원 상세에서 받아 평면도 칸에 더한다(2027-01-02 사용자
       '경서동 도면이 안 들어간 것들 넣어줘 · 사진은 필요 없고 도면 · 법원 사이트 접속해서 받아도 괜찮아').
       건물 사진은 그대로 둔다. 도면이 법원에도 없으면 물어본 시각만 적고 7일 안엔 다시 묻지 않는다 */
    if (cp.plan || fp.length || a.floorPlanUrl) return 'none';
    if (cp.planAsk && Date.now() - Number(cp.planAsk) < 7 * 864e5) return 'none';
    const live = await courtKeptShotsFor(a.courtName, a.caseNumber, a.propertyNumber, a.propertyType || '', true);
    const got: string[] = [];
    for (const u of live.plan) { try { got.push(await up(u)); } catch { /* 한 장 못 받으면 넘김 */ } }
    if (!got.length) { await save({ ...a, courtPics: { ...cp, planAsk: Date.now() } }); return 'none'; }
    await save({ ...a, floorPlanUrls: [...fp, ...got], courtPics: { ...cp, plan: true, v: 2, planAsk: Date.now() } });
    return 'done';
  }
  const newExt: string[] = []; const newPlan: string[] = [];
  for (const u of shots.whole) newExt.push(await up(u));
  for (const u of shots.plan) newPlan.push(await up(u));
  const oldIds = [...ext, ...fp].filter(isOld);
  const next: AuctionDetail = {
    ...a,
    exteriorUrls: [...ext.filter((e) => !isOld(e)), ...newExt],
    floorPlanUrls: [...fp.filter((e) => !isOld(e)), ...newPlan],
    courtPics: { whole: newExt.length > 0, door: false, plan: newPlan.length > 0, at: Date.now(), v: 2 },
  };
  await save(next);
  for (const e of oldIds) await deleteSitePhoto(e, uid).catch(() => undefined);
  return 'done';
};
