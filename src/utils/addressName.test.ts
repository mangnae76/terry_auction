import { describe, it, expect } from 'vitest';
import { addressParts, buildingNameOf, dropKnownFloor, letterDongName, letterDongText } from './addressName';

describe('주소 안 건물명 (BUG-0011)', () => {
  it('지번 뒤 건물명을 찾는다', () => {
    expect(buildingNameOf('인천광역시 서구 검암동 678-8 프리스틴 106동 4층402호')).toBe('프리스틴');
    expect(buildingNameOf('인천광역시 서구 검암동 679-2, 부경캐슬 3층 304호')).toBe('부경캐슬');
  });
  it('이름이 없으면 빈값', () => {
    expect(buildingNameOf('인천 서구 검암동 678-8, 106동 4층401호 (검암동,프리스틴)')).toBe('');
    expect(buildingNameOf('인천광역시 서구 검암동 637-2 4층403호')).toBe('');
  });
  it('손으로 적은 이름이 없어도 이름 · 호를 나눈다', () => {
    const p = addressParts('인천광역시 서구 검암동 678-8 프리스틴 106동 4층402호');
    expect(p.name).toBe('프리스틴');
    expect(`${p.mid}${p.unit}`).toContain('402호');
  });
});

describe('letterDongText', () => {
  it('지번 뒤 한글로 읽은 영문 동을 알파벳으로', () => {
    expect(letterDongText('인천광역시 서해구 검암동 528-1 아이원파크 에이동 2층202호')).toBe('인천광역시 서해구 검암동 528-1 아이원파크 A동 2층202호');
    expect(letterDongText('인천 서구 가정동 1-2 무지개 비동 301호')).toBe('인천 서구 가정동 1-2 무지개 B동 301호');
  });
  it('지명 동 · 지번 앞은 그대로', () => {
    expect(letterDongText('경기 안산시 상록구 이동 123-4 행복빌 2층201호')).toBe('경기 안산시 상록구 이동 123-4 행복빌 2층201호');
    expect(letterDongText('인천 서구 검암동 665-7 라움-2 201호')).toBe('인천 서구 검암동 665-7 라움-2 201호');
  });
});

describe('letterDongName', () => {
  it('이름 뒤 한글 동을 알파벳으로', () => {
    expect(letterDongName('아이원파크 에이동')).toBe('아이원파크 A동');
    expect(letterDongName('아이원파크 에이동 203호')).toBe('아이원파크 A동 203호');
    expect(letterDongName('라움-2')).toBe('라움-2');
  });
});

describe('dropKnownFloor', () => {
  it('호수로 아는 층은 뗀다', () => {
    expect(dropKnownFloor('검암동 528-1 아이원파크 A동 2층202호')).toBe('검암동 528-1 아이원파크 A동 202호');
    expect(dropKnownFloor('라움-2 4층 403호')).toBe('라움-2 403호');
    expect(dropKnownFloor('타워 10층1001호')).toBe('타워 1001호');
  });
  it('호수로 층을 모르면 둔다', () => {
    expect(dropKnownFloor('행복빌 2층 2호')).toBe('행복빌 2층 2호');
    expect(dropKnownFloor('행복빌 3층1호')).toBe('행복빌 3층1호');
    expect(dropKnownFloor('행복빌 지하1층 101호')).toBe('행복빌 지하1층 101호');
  });
});
