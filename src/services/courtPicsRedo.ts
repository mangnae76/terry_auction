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
  if (!cp || cp.v === 2 || !uid) return 'skip';
  const at = Number(cp.at) || 0; if (!at) return 'skip';
  const isOld = (e: string) => { const t = tsOf(e); return t > 0 && t <= at + 5000; };
  const ext = a.exteriorUrls ?? []; const fp = a.floorPlanUrls ?? [];
  const shots = await courtKeptShotsFor(a.courtName, a.caseNumber, a.propertyNumber, a.propertyType || '');
  if (!shots.whole.length && !shots.plan.length) return 'none';
  const up = async (u: string): Promise<string> => {
    const r = await fetch(u); if (!r.ok) throw new Error(`사진 ${r.status}`);
    return (await saveSitePhoto(a.id, uid, await r.blob())).photoId;
  };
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
