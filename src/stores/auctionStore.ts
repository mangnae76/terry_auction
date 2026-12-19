import { userMessage } from '../services/userMessage';
import { BUILDING_NAME_AUTO_KEY, fillMissingBuildingNames } from '../services/buildingNameFill';
import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { searchAuctionsFromPublicData } from '../services/publicDataApi';
import type { ApiSourceError, ApiSourceStatus } from '../services/publicDataApi';
import type { ParsedPdfAuction } from '../services/pdfAuctionImport';
import type { AuctionDetail, AuctionSearchParams, AuctionStatus, AuctionSummary, NearBidRow, RealTradeRow } from '../types/auction';
import {
  deleteAuctionDoc,
  getFirestoreWarning,
  isFirestoreAvailable,
  subscribeAuctionList,
  upsertAuction,
  upsertAuctionBatch,
} from '../services/auctionRepository';
import { useAuthStore } from './authStore';
import { stageLabelOf } from '../utils/stageLabel';
import { courtDisp } from '../services/courtName';
import { startUiPrefSync } from '../services/uiPrefSync';
import { startAdminSync } from '../services/adminConfigRepository';
import { mergeReimport } from '../services/pdfReimport';
import { changedLabels, editDetailOn } from '../services/editFieldLabels';
import { editLogTag } from '../services/editLogText';
import { applyCourtNext, courtDocOf, courtNowOf, needsCourtNext, type CourtEnd, type CourtNow } from '../services/courtNext';
import type { CourtItem } from '../services/courtItems';

const createNearBidRow = (): NearBidRow => ({
  saleInfo: '',
  appraisal: '',
  minimum: '',
  winning: '',
  rate: '',
  expectedWinning: '',
});

const isMeaningfulNearBidRow = (row: NearBidRow) =>
  [row.saleInfo, row.appraisal, row.minimum, row.winning, row.rate, row.expectedWinning].some((value) => value.trim().length > 0);

const serializeNearBidRows = (rows: NearBidRow[]) => {
  const meaningfulRows = rows.filter(isMeaningfulNearBidRow);
  return {
    nearBidSaleInfo: meaningfulRows.map((row) => row.saleInfo).join('\n'),
    nearBidAppraisal: meaningfulRows.map((row) => row.appraisal).join('\n'),
    nearBidMinimum: meaningfulRows.map((row) => row.minimum).join('\n'),
    nearBidWinning: meaningfulRows.map((row) => row.winning).join('\n'),
    nearBidRate: meaningfulRows.map((row) => row.rate).join('\n'),
    nearBidExpectedWinning: meaningfulRows.map((row) => row.expectedWinning).join('\n'),
  };
};

const createRealTradeRow = (): RealTradeRow => ({
  type: '매매',
  contractDate: '',
  price: '',
  area: '',
  floor: '',
});

const isMeaningfulRealTradeRow = (row: RealTradeRow) =>
  [row.contractDate, row.price, row.area, row.floor].some((value) => value.trim().length > 0) ||
  (row.type.trim().length > 0 && row.type.trim() !== '매매');

const serializeRealTradeRows = (rows: RealTradeRow[]) => {
  const meaningfulRows = rows.filter(isMeaningfulRealTradeRow);
  const latestRow = meaningfulRows[0];
  const pastRow = meaningfulRows[1];
  return {
    latestTradeNote: latestRow ? `${latestRow.type}${latestRow.floor ? ` / ${latestRow.floor}층` : ''}` : '없음',
    latestTradeArea: latestRow?.area ?? '',
    latestTradePrice: latestRow?.price ?? '',
    latestTradeJeonse: '',
    latestTradeComparedPrice: '0',
    latestTradeRatio: '',
    pastTradeInfo: pastRow ? `${pastRow.type}${pastRow.floor ? ` / ${pastRow.floor}층` : ''}` : '',
    pastTradeCommonPrice: pastRow?.price ?? '',
    pastTradeJeonse: '',
    pastTradeRatio: '',
  };
};

const normalizeRealTradeRows = (excelAnalysis?: Partial<AuctionDetail['excelAnalysis']> | null): RealTradeRow[] => {
  const rawRows = Array.isArray(excelAnalysis?.realTradeRows) ? excelAnalysis.realTradeRows : [];
  const normalizedRows = rawRows
    .map((row) => ({
      type: row?.type?.trim?.() || '매매',
      contractDate: row?.contractDate?.trim?.() ?? '',
      price: row?.price?.trim?.() ?? '',
      area: row?.area?.trim?.() ?? '',
      floor: row?.floor?.trim?.() ?? '',
    }))
    .filter(isMeaningfulRealTradeRow);

  if (normalizedRows.length > 0) {
    return normalizedRows;
  }

  const legacyRows: RealTradeRow[] = [];
  const latestInfo = typeof excelAnalysis?.latestTradeNote === 'string' ? excelAnalysis.latestTradeNote.trim() : '';
  const latestArea = typeof excelAnalysis?.latestTradeArea === 'string' ? excelAnalysis.latestTradeArea.trim() : '';
  const latestPrice = typeof excelAnalysis?.latestTradePrice === 'string' ? excelAnalysis.latestTradePrice.trim() : '';
  if ((latestInfo && latestInfo !== '없음') || latestArea || latestPrice) {
    legacyRows.push({
      type: latestInfo.startsWith('매매') ? '매매' : latestInfo || '매매',
      contractDate: '',
      price: latestPrice,
      area: latestArea,
      floor: latestInfo.match(/(\d+)층/)?.[1] ?? '',
    });
  }

  const pastInfo = typeof excelAnalysis?.pastTradeInfo === 'string' ? excelAnalysis.pastTradeInfo.trim() : '';
  const pastPrice = typeof excelAnalysis?.pastTradeCommonPrice === 'string' ? excelAnalysis.pastTradeCommonPrice.trim() : '';
  if (pastInfo || pastPrice) {
    legacyRows.push({
      type: pastInfo.startsWith('매매') ? '매매' : pastInfo || '매매',
      contractDate: '',
      price: pastPrice,
      area: '',
      floor: pastInfo.match(/(\d+)층/)?.[1] ?? '',
    });
  }

  return legacyRows.length > 0 ? legacyRows : [createRealTradeRow()];
};

const splitLegacyNearBidField = (value: unknown) =>
  typeof value === 'string'
    ? value
        .split('\n')
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
    : [];

const normalizeNearBidRows = (excelAnalysis?: Partial<AuctionDetail['excelAnalysis']> | null): NearBidRow[] => {
  const rawRows = Array.isArray(excelAnalysis?.nearBidRows) ? excelAnalysis.nearBidRows : [];
  const normalizedRows = rawRows
    .map((row) => ({
      saleInfo: row?.saleInfo?.trim?.() ?? '',
      appraisal: row?.appraisal?.trim?.() ?? '',
      minimum: row?.minimum?.trim?.() ?? '',
      winning: row?.winning?.trim?.() ?? '',
      rate: row?.rate?.trim?.() ?? '',
      expectedWinning: row?.expectedWinning?.trim?.() ?? '',
    }))
    .filter(isMeaningfulNearBidRow);

  if (normalizedRows.length > 0) {
    return normalizedRows;
  }

  const saleInfos = splitLegacyNearBidField(excelAnalysis?.nearBidSaleInfo);
  const appraisals = splitLegacyNearBidField(excelAnalysis?.nearBidAppraisal);
  const minimums = splitLegacyNearBidField(excelAnalysis?.nearBidMinimum);
  const winnings = splitLegacyNearBidField(excelAnalysis?.nearBidWinning);
  const rates = splitLegacyNearBidField(excelAnalysis?.nearBidRate);
  const expectedWinnings = splitLegacyNearBidField(excelAnalysis?.nearBidExpectedWinning);
  const rowCount = Math.max(
    saleInfos.length,
    appraisals.length,
    minimums.length,
    winnings.length,
    rates.length,
    expectedWinnings.length,
  );

  if (rowCount === 0) {
    return [createNearBidRow()];
  }

  return Array.from({ length: rowCount }, (_, index) => ({
    saleInfo: saleInfos[index] ?? '',
    appraisal: appraisals[index] ?? '',
    minimum: minimums[index] ?? '',
    winning: winnings[index] ?? '',
    rate: rates[index] ?? '',
    expectedWinning: expectedWinnings[index] ?? '',
  }));
};

const defaultExcelAnalysis = () => ({
  expectedAvgPrice: 0,
  bidPriceRatio: 70,
  loanRatio: 80,
  acquisitionTaxRate: 1.1,
  legalCostRate: 0.5,
  interestRate: 4.5,
  transferTaxRate: 15,
  brokerageRate: 0.4,
  repairCost: 0,
  evictionCost: 0,
  nearestSubway: '',
  subwayDistanceM: 0,
  schoolInfo: '',
  jobAccess: '',
  infraInfo: '',
  resaleDemand: '',
  saleStrategy: '',
  memo: '',
  marketYear: '2025Y',
  nearOfferSaleInfo: '',
  nearOfferExclusiveArea: '',
  nearOfferCommonPrice: '',
  nearOfferJeonsePrice: '',
  nearOfferNaverPrice: '',
  nearOfferRatio: '',
  nearOfferAvgPrice: '',
  nearOfferAvgJeonse: '',
  nearOfferAvgNaver: '',
  nearOfferAvgRatio: '',
  realTradeRows: [createRealTradeRow()],
  realTradeSaleInfo: '',
  realTradeArea: '',
  realTradeCommonPrice: '',
  realTradeJeonse: '',
  realTradeLocalAvg: '',
  realTradeRatio: '',
  latestTradeNote: '없음',
  latestTradeArea: '',
  latestTradePrice: '',
  latestTradeJeonse: '0',
  latestTradeComparison: '64.0%',
  latestTradeComparedPrice: '0',
  latestTradeRatio: '#DIV/0!',
  pastTradeInfo: '',
  pastTradeCommonPrice: '',
  pastTradeJeonse: '',
  pastTradeRatio: '0.0%',
  unitPrice: '0.00',
  unitPriceCommonPrice: '#DIV/0!',
  unitPriceJeonsePrice: '#DIV/0!',
  unitPriceNaverPrice: '#DIV/0!',
  unitPriceRatio: '#DIV/0!',
  nearBidRows: [createNearBidRow()],
  nearBidSaleInfo: '',
  nearBidAppraisal: '',
  nearBidMinimum: '',
  nearBidWinning: '',
  nearBidRate: '',
  nearBidExpectedWinning: '',
  regionMarket: '',
  regionBrokerName: '',
  regionContact: '',
  summaryText: '',
  summaryContact: '',
});

const defaultBidCost = () => ({
  bidRate: 70.01,
  loanRate: 80,
  acquisitionTaxRate: 1.1,
  legalCostRate: 0.5,
  midRepaymentRate: 1.0,
  interestRate3m: 4.5,
  // 매도중개료는 쓰는 사람이 정한다 — 기본은 0% (자동으로 끼어들지 않게)
  brokerageRate: 0,
  arrearsFee: 0,
  // 늘 드는 돈이라 기본값을 넣어 둔다 — 화면에서 고칠 수 있다
  repairCost: 10_000_000,
  evictionCost: 1_000_000,
  salePrice: 0,
  incomeTaxRate: 15,
  localTaxRate: 10,
  loanAmount: 0,
  acquisitionTaxAmount: 0,
  legalCostAmount: 0,
  interestAmount: 0,
  midRepaymentAmount: 0,
  brokerageAmount: 0,
  advertisingCost: 9_000_000,
});

const defaultMarketDemand = () => ({
  practicalArea: '전용12평',
  practicalFamilyType: '1.5룸~2룸',
  practicalPeople: '1인',
  practicalKeyword: '입지:직장,교통,인프라,공원',
  districtLocation: `경매 "단지"가 입지조건에 가까울 수록 선호도 높음`,
  complexLocation: `경매 "동"이 입지조건에 가까울 수록 선호도 높음`,
  schoolInfoA: '',
  schoolInfoB: '',
  schoolInfoC: '',
  transportInfo: '',
  jobInfo: '',
  infraInfo: '',
  layoutType: '',
  totalHouseholds: '',
  floorCurrent: '5F',
  floorTarget: '4F',
  corridorType: '계단식',
  parking: 'O',
  elevator: '없음',
  inspectionTarget: '평지',
  inspectionResult: '없음',
  maintenanceTarget: '',
  maintenanceResult: '',
  structureHeating: '복합',
  structureView: '입력',
  structureEntrance: '판상형',
  roomType: '',
  bathCount: '',
  roomCount: '',
  repairCondition: '',
  buildingInside: '',
  houseInside: '조사X',
  demandNote: '전세가격으로 등수결과 확인',
  tradeVolumeRate: '0.7%',
  tradeVolumeSupply: '307',
  tradeVolumeMonths: '거래량 월 3개',
  tradeVolumeNote: '지방이라도 이 기준 충족시 매매수요 있다',
  listingRate: '5%',
  listingSupply: '307',
  listingCurrent: '매물 25개 적체',
  listingNote: '세대수 대비 매물수 5% 초과시 많이 쌓인것',
  lowPriceAvgPyeong: '',
  lowPriceDecision: '',
  lowPriceTarget: '',
  lowPriceNote: '',
  marketSurveyNoTrade: '경쟁단지들 가치등수를 정하고 그 단지들의 최근 실거래로 경매단지평형 시세추정',
});

const defaultRightsChecklist = () => [
  {
    id: 'c1',
    label: '★배당요구 종기일확인',
    note: '대항력 임차인인 경우, 배당 종기일이 지난 후 배당요구 경우 있다.\n배당신청 및 날짜까지 확인 필요하다. 이 경우 낙찰자 인수 이다.',
    checked: false,
  },
  {
    id: 'c2',
    label: '★토지별도 등기확인',
    note: '토지만의 별도 등기가 있을 경우\n토지 별도등기자가 먼저 배당 받을 수 있음',
    checked: false,
  },
  {
    id: 'c3',
    label: '★임금채권 및 최선순위 배당 확인',
    note: '선순위 임차인 있을 경우, 임금채권등 최선 순위이기 때문에 선순위 임차인 낙찰자 인수 가능성 있음\n법인의 경우 임금채권 의심/근로복지공단(체당금)최우선 변제',
    checked: false,
  },
  {
    id: 'c4',
    label: '★당해세,금액,법정기일 확인',
    note: '법정기일 빠른 세금이 있는 경우 확인 필요\n확정일자 보다 법정기일이 빠를 경우 선순위 이다. (당해세)\n이 경우에는 매각 불허가 처리도 가능',
    checked: false,
  },
];

const normalizeStatus = (status: string): AuctionStatus => {
  // 단계에 '손품'이 추가됐는데 여기서 받아 주지 않아, 저장할 때마다 '임장예정'으로 되돌아갔다
  if (status === '손품') {
    return '손품';
  }
  if (status === '임장예정') {
    return '임장예정';
  }
  if (status === '임장완료' || status === '임장') {
    return '임장완료';
  }
  if (status === '낙찰') {
    return '낙찰';
  }
  if (status === '입찰' || status === '유찰') {
    return '입찰';
  }
  if (status === '보류') {
    return '보류';
  }
  // 모르는 값(빈 값·옛 단계 이름)은 가장 앞 단계로 떨어뜨린다.
  // 예전 기본값이 '임장예정'이라, 휴지통에서 꺼내는 것만으로 임장예정이 되고
  // 그대로 동선 목록에까지 올라가 버렸다.
  return '손품';
};

/** 차수 — '신건' · 'n차'. '유찰 n회'는 n+1차로(관심물건 · 직접입력이 그렇게 저장했다). 예전엔 2 · 3차 말고는 전부 신건으로 바꿔 버렸다(2026-11-21 고침 — 4차 · 유찰 1회가 신건으로 보임) */
const normalizeRound = (round: string) => {
  const s = String(round ?? '').trim();
  if (!s || s === '1차' || s === '신건') return '신건';
  const n = /^(\d+)\s*차$/.exec(s); if (n) return Number(n[1]) <= 1 ? '신건' : `${Number(n[1])}차`;
  const f = /^유찰\s*(\d+)\s*회$/.exec(s); if (f) return Number(f[1]) >= 1 ? `${Number(f[1]) + 1}차` : '신건';
  return '신건';
};

const createId = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `auction-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
};

const defaultPdfFields = () => ({
  roadAddress: '',
  commonAreaM2: 0,
  commonAreaPyeong: 0,
  structureType: '',
  appraisalCompany: '',
  priceDate: '',
  preservationDate: '',
  caseStartDate: '',
  creditorName: '',
  nearbyStation: '',
  cancellationBaseDate: '',
  distributionRequestDate: '',
  smallAmountBaseDate: '',
  auctionHistory: [] as AuctionDetail['auctionHistory'],
});

const defaultBasicInfoOptions = () => ({
  auctionKind: '임의' as const,
  surveyStatus: '점유자관계미상',
  occupancyRows: [
    { label: '점유O', name: '', date: '', fixed: '', opposition: '대항력X' as const, depositAmount: '' },
    { label: '점유X', name: '', date: '', fixed: '', opposition: '대항력O' as const, depositAmount: '' },
    { label: '입력', name: '주택도시', date: '', fixed: '', opposition: '대항력O' as const, depositAmount: '' },
  ],
  officialPriceBand: '1억 미만' as const,
  officialPriceValue: 0,
  ownerName: '',
  debtorName: '',
  ownerDebtorStatus: '알수없음' as const,
  takeoverContent: 'X' as const,
  delinquentCharges: '',
  mailStatus: '',
  occupancyStatus: '점유X' as const,
  oppositionStatus: '대항력X' as const,
});

const sampleAuctions: AuctionDetail[] = [
  {
    ...defaultPdfFields(),
    id: '2024-50551',
    eventDate: '2025-06-27',
    courtName: '인천지방법원',
    caseNumber: '2024타경50551',
    propertyNumber: '',
    auctionKind: '임의',
    auctionRound: '2차',
    status: '입찰',
    isInterested: false,
    isFieldTrip: false,
    propertyType: '빌라',
    address: '인천 서구 검암동 502-3 뉴월드빌5차 2층 203호',
    approvalDate: '2009-03-15',
    buildingAreaM2: 44.5,
    buildingAreaPyeong: 13.5,
    landAreaM2: 28.3,
    landAreaPyeong: 8.6,
    floorInfo: '2차 매각',
    valuationWarning: '임차인 대항력 여부 반드시 확인 필요',
    surveyStatus: '점유자관계미상',
    occupancyRows: [
      { label: '점유O', name: '', date: '', fixed: '', opposition: '대항력X', depositAmount: '' },
      { label: '점유X', name: '', date: '', fixed: '', opposition: '대항력O', depositAmount: '' },
      { label: '입력', name: '주택도시', date: '', fixed: '', opposition: '대항력O', depositAmount: '' },
    ],
    officialPriceBand: '1억 미만',
    officialPriceValue: 0,
    ownerName: '',
    debtorName: '',
    ownerDebtorStatus: '알수없음',
    takeoverContent: 'X',
    delinquentCharges: '',
    mailStatus: '',
    occupancyStatus: '점유X',
    oppositionStatus: '대항력X',
    metrics: {
      appraisalValue: 168000000,
      minimumBidValue: 117600000,
      myBidValue: 120000000,
      bidRate: 71.3,
    },
    expectedSaleValue: 122200000,
    expectedProfitRate: 72.6,
    fieldSurvey: {
      occupantNote: '공시가 1억 미만, 취득세 중과 제외. 공동현관 비밀번호 불명.',
      rentalIssue: '미문부재',
      keyIssue: '미확인',
      arrearsMaintenance: 3200000,
      arrearsUtilities: 850000,
      totalArrears: 4050000,
      surveyMemo: '현장 방문 시 채권 확인 필요',
      checklist: [
        { id: 's1', label: '외관/동선 체크', checked: true },
        { id: 's2', label: '점유/명도 체크', checked: false },
      ],
    },
    rights: {
      baseDate: '2025-03-05',
      totalClaimAmount: 155700000,
      items: [
        { id: 'r1', type: '근저당', creditor: '국민은행', amount: 140000000, registeredAt: '2018-06-20', cleared: true },
        { id: 'r2', type: '가압류', creditor: 'OO캐피탈', amount: 12500000, registeredAt: '2023-11-03', cleared: true },
        { id: 'r3', type: '압류', creditor: '부평구청', amount: 3200000, registeredAt: '2024-04-18', cleared: true },
      ],
      checklist: [
        { id: 'c1', label: '★ 배당요구 종기일 확인', note: '해당일자 이상 없음 확인', checked: true },
        { id: 'c2', label: '★ 토지 별도등기 확인', note: '별도등기 없음', checked: true },
        { id: 'c3', label: '★ 임금채권 / 최선순위 배당 확인', note: '법인 아님, 임금채권 해당 없음', checked: true },
        { id: 'c4', label: '★ 당해세 / 금액 / 법정기일 확인', note: '당해세 인수 위험 없음 확인', checked: true },
      ],
    },
    excelAnalysis: defaultExcelAnalysis(),
    bidCost: defaultBidCost(),
    marketDemand: defaultMarketDemand(),
  },
  {
    ...defaultPdfFields(),
    id: '2024-53394',
    eventDate: '2025-06-27',
    courtName: '인천지방법원',
    caseNumber: '2024타경53394',
    propertyNumber: '',
    auctionKind: '임의',
    auctionRound: '3차',
    status: '보류',
    isInterested: false,
    isFieldTrip: false,
    propertyType: '주택',
    address: '인천 미추홀구 주안동 395-13 3층 302호',
    approvalDate: '2010-03-12',
    buildingAreaM2: 48.8,
    buildingAreaPyeong: 14.8,
    landAreaM2: 22.5,
    landAreaPyeong: 6.8,
    floorInfo: '3차 매각',
    valuationWarning: '',
    surveyStatus: '점유자관계미상',
    occupancyRows: [
      { label: '점유O', name: '', date: '', fixed: '', opposition: '대항력X', depositAmount: '' },
      { label: '점유X', name: '', date: '', fixed: '', opposition: '대항력O', depositAmount: '' },
      { label: '입력', name: '주택도시', date: '', fixed: '', opposition: '대항력O', depositAmount: '' },
    ],
    officialPriceBand: '1억 미만',
    officialPriceValue: 0,
    ownerName: '',
    debtorName: '',
    ownerDebtorStatus: '알수없음',
    takeoverContent: 'X',
    delinquentCharges: '',
    mailStatus: '',
    occupancyStatus: '점유X',
    oppositionStatus: '대항력X',
    metrics: {
      appraisalValue: 88000000,
      minimumBidValue: 43120000,
      myBidValue: 44900000,
      bidRate: 51,
    },
    expectedSaleValue: 61000000,
    expectedProfitRate: 69.3,
    fieldSurvey: {
      occupantNote: '',
      rentalIssue: '',
      keyIssue: '',
      arrearsMaintenance: 0,
      arrearsUtilities: 0,
      totalArrears: 0,
      surveyMemo: '',
      checklist: [
        { id: 's1', label: '외관/동선 체크', checked: false },
        { id: 's2', label: '점유/명도 체크', checked: false },
      ],
    },
    rights: { baseDate: '', totalClaimAmount: 0, items: [], checklist: defaultRightsChecklist() },
    excelAnalysis: defaultExcelAnalysis(),
    bidCost: defaultBidCost(),
    marketDemand: defaultMarketDemand(),
  },
];

/** 새 물건 비용 기본값을 덮어쓸 것 — 웹은 명도비를 0원으로 시작한다(명도비는 명도분석에서 계산해 세금분석에 넣는다). 앱은 비워 둔다 */
let draftCostOverride: Partial<ReturnType<typeof defaultBidCost>> = {};
export const setDraftCostDefaults = (patch: Partial<ReturnType<typeof defaultBidCost>>) => { draftCostOverride = { ...patch }; };

const createDraftAuction = (): AuctionDetail => ({
  id: createId(),
  eventDate: new Date().toISOString().slice(0, 10),
  courtName: '',
  caseNumber: '',
  propertyNumber: '',
  auctionKind: '임의',
  auctionRound: '신건',
  status: '임장예정',
  isInterested: true,
  isFieldTrip: false,
  propertyType: '빌라',
  address: '',
  roadAddress: '',
  approvalDate: '',
  buildingAreaM2: 0,
  buildingAreaPyeong: 0,
  landAreaM2: 0,
  landAreaPyeong: 0,
  commonAreaM2: 0,
  commonAreaPyeong: 0,
  structureType: '',
  appraisalCompany: '',
  priceDate: '',
  preservationDate: '',
  caseStartDate: '',
  creditorName: '',
  nearbyStation: '',
  cancellationBaseDate: '',
  distributionRequestDate: '',
  smallAmountBaseDate: '',
  auctionHistory: [],
  floorInfo: '',
  valuationWarning: '',
  surveyStatus: '점유자관계미상',
  occupancyRows: [
    { label: '점유O', name: '', date: '', fixed: '', opposition: '대항력X', depositAmount: '' },
    { label: '점유X', name: '', date: '', fixed: '', opposition: '대항력O', depositAmount: '' },
    { label: '입력', name: '주택도시', date: '', fixed: '', opposition: '대항력O', depositAmount: '' },
  ],
  officialPriceBand: '1억 미만',
  officialPriceValue: 0,
  ownerName: '',
  debtorName: '',
  ownerDebtorStatus: '알수없음',
  takeoverContent: 'X',
  delinquentCharges: '',
  mailStatus: '',
  occupancyStatus: '점유X',
  oppositionStatus: '대항력X',
  metrics: {
    appraisalValue: 0,
    minimumBidValue: 0,
    myBidValue: 0,
    bidRate: 0,
  },
  expectedSaleValue: 0,
  expectedSaleValue2: '',
  expectedProfitRate: 0,
  fieldSurvey: {
    occupantNote: '',
    rentalIssue: '',
    keyIssue: '',
    arrearsMaintenance: 0,
    arrearsUtilities: 0,
    totalArrears: 0,
    surveyMemo: '',
    checklist: [
      { id: 's1', label: '외관/동선 체크', checked: false },
      { id: 's2', label: '점유/명도 체크', checked: false },
    ],
  },
  rights: {
    baseDate: '',
    totalClaimAmount: 0,
    items: [],
    checklist: defaultRightsChecklist(),
  },
  excelAnalysis: defaultExcelAnalysis(),
  bidCost: { ...defaultBidCost(), ...draftCostOverride },
  marketDemand: defaultMarketDemand(),
  importMeta: {
    source: 'manual',
    pdfFieldKeys: [],
  },
  sitePhotos: [],
  floorPlanUrl: '',
  saleClassification: '',
  progressNote: '',
  registryRows: [],
  registryWarnings: '',
  relatedCaseRows: [],
  tenantOtherNotes: '',
  tenantTotalDeposit: '',
  tenantInfoRows: [],
  adminAgencyItems: [],
  buildingHeader: {
    locationDetail: '',
    households: '',
    landAreaTotal: '',
    buildingCoverage: '',
    permitDate: '',
    buildingAreaTotal: '',
    floorAreaRatio: '',
    startDate: '',
    totalFloorArea: '',
    mainUse: '',
    approvalDate: '',
    parking: '',
    floors: '',
    elevator: '',
    exclusiveFloorRows: [],
    unitLocation: '',
    unitExclusiveArea: '',
    unitCommonArea: '',
    unitFloor: '',
    unitStructure: '',
    unitTotalParking: '',
    unitHouseholds: '',
  },
});

const cloneAuction = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** 목록 필터용 물건종류 묶음 */
export const PROPERTY_TYPE_GROUPS: Record<string, RegExp> = {
  '연립·다세대': /다세대|연립|도시형|빌라/,   // 이름 · 순서 — 연립·다세대 먼저(유형 규칙, 2026-12-14)
  아파트: /아파트/,   // 도시형생활주택·빌라도 여기에 걸린다
  다가구: /다가구/,
  상가: /상가|근린|점포|오피스|사무/,
};

export const useAuctionStore = defineStore('auction', () => {
  // allAuctions = Firestore 원본(숨긴 것 포함). auctions = 화면에 보여줄 목록.
  // 삭제는 DB에서 지우지 않고 hidden 플래그만 세우므로, 모든 화면이 쓰는 이 한 곳에서 걸러낸다.
  const allAuctions = ref<AuctionDetail[]>([...sampleAuctions]);
  // 목록에 서는 것 = 휴지통에도 보관함에도 없는 것
  const auctions = computed(() => allAuctions.value.filter((item) => !item.hidden && !item.archived));
  const hiddenAuctions = computed(() => allAuctions.value.filter((item) => item.hidden));
  const hiddenCount = computed(() => hiddenAuctions.value.length);
  /** 보관함 — 버린 것이 아니라 잠시 내려놓은 물건 */
  const archivedAuctions = computed(() => allAuctions.value.filter((item) => item.archived && !item.hidden));
  const archivedCount = computed(() => archivedAuctions.value.length);
  const activeStatus = ref<AuctionStatus | '전체'>('전체');
  const searchKeyword = ref('');
  const selectedCourt = ref('전체');
  const selectedRegion = ref('전체');
  const selectedBidDate = ref('');
  /** 물건종류 묶음 — 비면 전체 */
  const selectedPropertyType = ref('');
  const sortMode = ref<'latest' | 'court' | 'region'>('latest');
  const loading = ref(false);
  const apiWarning = ref('');
  const lastSources = ref<string[]>([]);
  const apiSourceErrors = ref<ApiSourceError[]>([]);
  const apiSourceStatuses = ref<ApiSourceStatus[]>([]);
  const storageWarning = ref('');
  const syncReady = ref(false);
  let unsubscribeRealtime: (() => void) | null = null;

  // 보이는 이름 하나로 묶는다 — '부천지원' · '인천지방법원 부천지원' 이 둘 다 '부천법원'으로 두 번 나왔다(2026-12-19 사용자, 웹과 같은 규칙)
  const courtOptions = computed(() => ['전체', ...[...new Set(auctions.value.map((item) => courtDisp(item.courtName)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'))]);
  const regionOptions = computed(() => [
    '전체',
    ...new Set(
      auctions.value.map((item) => {
        const parts = item.address.trim().split(/\s+/);
        return parts.slice(0, Math.min(2, parts.length)).join(' ');
      }),
    ),
  ]);

  const filteredAuctions = computed(() =>
    auctions.value
      .filter((item) => {
        const statusMatched = activeStatus.value === '전체' || item.status === activeStatus.value;
        const courtMatched = selectedCourt.value === '전체' || courtDisp(item.courtName) === courtDisp(selectedCourt.value);
        const itemRegion = item.address.trim().split(/\s+/).slice(0, 2).join(' ');
        const regionMatched = selectedRegion.value === '전체' || itemRegion === selectedRegion.value;
        const bidDateMatched = selectedBidDate.value.length === 0 || item.eventDate === selectedBidDate.value;
        const typeMatched =
          selectedPropertyType.value.length === 0 ||
          PROPERTY_TYPE_GROUPS[selectedPropertyType.value]?.test(item.propertyType ?? '') === true;
        const keyword = searchKeyword.value.trim().toLowerCase();
        const keywordMatched =
          keyword.length === 0 ||
          item.address.toLowerCase().includes(keyword) ||
          item.caseNumber.toLowerCase().includes(keyword) ||
          item.eventDate.includes(keyword);
        return statusMatched && courtMatched && regionMatched && bidDateMatched && typeMatched && keywordMatched;
      })
      .sort((a, b) => {
        if (sortMode.value === 'court') {
          return courtDisp(a.courtName).localeCompare(courtDisp(b.courtName), 'ko');
        }
        if (sortMode.value === 'region') {
          const regionA = a.address.trim().split(/\s+/).slice(0, 2).join(' ');
          const regionB = b.address.trim().split(/\s+/).slice(0, 2).join(' ');
          return regionA.localeCompare(regionB, 'ko');
        }
        return b.eventDate.localeCompare(a.eventDate);
      }),
  );

  const summary = computed<AuctionSummary>(() => {
    const totalBidAmount = auctions.value.reduce((sum, auction) => sum + auction.metrics.myBidValue, 0);
    return {
      totalItems: auctions.value.length,
      wonItems: auctions.value.filter((item) => item.status === '입찰').length,
      activeBids: auctions.value.filter((item) => item.status === '임장완료').length,
      totalBidAmount,
    };
  });

  const setFilter = (status: AuctionStatus | '전체') => {
    activeStatus.value = status;
  };

  const setKeyword = (keyword: string) => {
    searchKeyword.value = keyword;
  };
  const setCourt = (court: string) => {
    selectedCourt.value = court;
  };
  const setRegion = (region: string) => {
    selectedRegion.value = region;
  };
  const setSortMode = (mode: 'latest' | 'court' | 'region') => {
    sortMode.value = mode;
  };
  const setPropertyType = (group: string) => {
    selectedPropertyType.value = group;
  };

  const setBidDate = (date: string) => {
    selectedBidDate.value = date;
  };

  const resetListFilters = () => {
    activeStatus.value = '전체';
    selectedCourt.value = '전체';
    selectedRegion.value = '전체';
    selectedBidDate.value = '';
    selectedPropertyType.value = '';
    searchKeyword.value = '';
    sortMode.value = 'latest';
  };

  const getById = (id: string) => auctions.value.find((item) => item.id === id);

  const normalizeFlags = (auction: AuctionDetail): AuctionDetail => {
    const normalizedStatus = normalizeStatus(auction.status);
    const normalizedNearBidRows = normalizeNearBidRows(auction.excelAnalysis);
    const serializedNearBidRows = serializeNearBidRows(normalizedNearBidRows);
    const normalizedRealTradeRows = normalizeRealTradeRows(auction.excelAnalysis);
    const serializedRealTradeRows = serializeRealTradeRows(normalizedRealTradeRows);
    return {
      ...auction,
      ...defaultBasicInfoOptions(),
      status: normalizedStatus,
      auctionRound: normalizeRound(auction.auctionRound),
      propertyNumber: auction.propertyNumber ?? '',
      auctionKind: auction.auctionKind ?? '임의',
      isInterested: auction.isInterested ?? normalizedStatus === '임장예정',
      isFieldTrip: auction.isFieldTrip ?? normalizedStatus === '임장완료',
      officialPriceBand: auction.officialPriceBand ?? '1억 미만',
      officialPriceValue: auction.officialPriceValue ?? 0,
      roadAddress: auction.roadAddress ?? '',
      commonAreaM2: auction.commonAreaM2 ?? 0,
      commonAreaPyeong: auction.commonAreaPyeong ?? 0,
      structureType: auction.structureType ?? '',
      appraisalCompany: auction.appraisalCompany ?? '',
      priceDate: auction.priceDate ?? '',
      preservationDate: auction.preservationDate ?? '',
      caseStartDate: auction.caseStartDate ?? '',
      creditorName: auction.creditorName ?? '',
      nearbyStation: auction.nearbyStation ?? '',
      cancellationBaseDate: auction.cancellationBaseDate ?? '',
      distributionRequestDate: auction.distributionRequestDate ?? '',
      smallAmountBaseDate: auction.smallAmountBaseDate ?? '',
      auctionHistory: auction.auctionHistory ?? [],
      ownerDebtorStatus: auction.ownerDebtorStatus ?? '알수없음',
      takeoverContent: auction.takeoverContent ?? 'X',
      surveyStatus: auction.surveyStatus ?? '점유자관계미상',
      occupancyRows:
        auction.occupancyRows && auction.occupancyRows.length === 3
          ? auction.occupancyRows
          : defaultBasicInfoOptions().occupancyRows,
      ownerName: auction.ownerName ?? '',
      debtorName: auction.debtorName ?? '',
      delinquentCharges: auction.delinquentCharges ?? '',
      mailStatus: auction.mailStatus ?? '',
      occupancyStatus: auction.occupancyStatus ?? '점유X',
      oppositionStatus: auction.oppositionStatus ?? '대항력X',
      fieldSurvey: {
        ...auction.fieldSurvey,
        checklist:
          auction.fieldSurvey?.checklist && auction.fieldSurvey.checklist.length > 0
            ? auction.fieldSurvey.checklist
            : [
                { id: 's1', label: '외관/동선 체크', checked: false },
                { id: 's2', label: '점유/명도 체크', checked: false },
              ],
      },
      excelAnalysis: {
        ...defaultExcelAnalysis(),
        ...auction.excelAnalysis,
        ...serializedRealTradeRows,
        ...serializedNearBidRows,
        realTradeRows: normalizedRealTradeRows,
        nearBidRows: normalizedNearBidRows,
      },
      bidCost: {
        ...defaultBidCost(),
        ...auction.bidCost,
      },
      marketDemand: {
        ...defaultMarketDemand(),
        ...auction.marketDemand,
        districtLocation: auction.marketDemand?.districtLocation?.trim() || defaultMarketDemand().districtLocation,
        complexLocation: auction.marketDemand?.complexLocation?.trim() || defaultMarketDemand().complexLocation,
        roomType: auction.marketDemand?.roomType === '1' ? '' : (auction.marketDemand?.roomType ?? ''),
        bathCount: auction.marketDemand?.bathCount === '1' ? '' : (auction.marketDemand?.bathCount ?? ''),
        roomCount: auction.marketDemand?.roomCount === '1' ? '' : (auction.marketDemand?.roomCount ?? ''),
      },
      rights: {
        ...auction.rights,
        checklist:
          auction.rights?.checklist && auction.rights.checklist.length > 0
            ? auction.rights.checklist
            : defaultRightsChecklist(),
      },
      importMeta: {
        source: auction.importMeta?.source ?? 'manual',
        pdfFieldKeys: auction.importMeta?.pdfFieldKeys ?? [],
        pdfFileName: auction.importMeta?.pdfFileName ?? '',
        pdfFileId: auction.importMeta?.pdfFileId ?? '',
        pdfFolderUrl: auction.importMeta?.pdfFolderUrl ?? '',
      },
    };
  };

  const saveAuctionToLocal = (auction: AuctionDetail) => {
    const normalized = normalizeFlags(auction);
    const index = allAuctions.value.findIndex((item) => item.id === normalized.id);
    if (index >= 0) {
      allAuctions.value[index] = normalized;
      return;
    }
    allAuctions.value.unshift(normalized);
  };

  // 주소에 건물명이 없는 물건 — 건축물대장 건물명으로 정보요약 건물명 칸을 채운다(사용자가 적은 값은 그대로).
  // 물건이 올 때마다 부르지만 물건마다 한 번만 찾아본다(services/buildingNameFill)
  let nameFillTimer = 0;
  const scheduleNameFill = () => {
    if (typeof window === 'undefined') return;
    window.clearTimeout(nameFillTimer);
    nameFillTimer = window.setTimeout(() => {
      void fillMissingBuildingNames(auctions.value, async (id, name, mark) => {
        const cur = allAuctions.value.find((x) => x.id === id);
        if (!cur || String(cur.basicSummary?.['sum.buildingName'] ?? '').trim()) return;   // 그 사이 사용자가 적었다
        cur.basicSummary = { ...(cur.basicSummary ?? {}), ...(name ? { 'sum.buildingName': name } : {}), [BUILDING_NAME_AUTO_KEY]: mark };
        await saveAuction(cur, { silent: true });
      });
    }, 2500);
  };
  // 유찰된 물건의 매각기일을 법원 자료의 다음 기일로 넘긴다(services/courtNext, 2026-12-20). 담아 둔 물건의 법원 문서만 읽는다(바뀐 날만 새로, 나머지는 보관본).
  // 화면 값만 바꾸고 여기서 저장하지 않는다 — 사용자가 그 물건을 고쳐 저장할 때 같이 저장된다
  let courtDocs: { key: string; items: CourtItem[]; results: CourtItem[] } = { key: '', items: [], results: [] };
  /** 다음 기일이 없는 지난 물건의 마지막 결과 — 매각(매각가) · 유찰 · 불허가 */
  const courtEnd = ref<Record<string, CourtEnd>>({});
  /** 관심물건 위 탭(진행 · 예정 · 매각 · 종국 · 진행외)과 카드 사진 번호 — 법원 자료를 읽기 전엔 비어 있다 */
  const courtNow = ref<Record<string, CourtNow>>({});
  const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const applyCourt = () => {
    const today = kstToday(); const end: Record<string, CourtEnd> = {};
    const next = allAuctions.value.map((a) => {
      const r = applyCourtNext(a, courtDocs.items, courtDocs.results, today);
      if (!r) return a;
      if (r.end) end[a.id] = r.end;
      // 넘긴 칸은 '이미 있는 값'으로 친다 — 물건을 열기만 해도 저장되는 일이 없게
      const was = lastWritten.get(a.id); const now = fieldsOf(r.auction);
      if (was) lastWritten.set(a.id, { ...was, eventDate: now.eventDate, auctionRound: now.auctionRound, auctionHistory: now.auctionHistory, metrics: now.metrics });
      return r.auction;
    });
    courtNow.value = Object.fromEntries(allAuctions.value.map((a) => [a.id, courtNowOf(a, courtDocs.items, courtDocs.results, today)]));
    courtEnd.value = end;   // 결과를 먼저 — 목록을 보는 쪽(웹)이 바뀐 목록을 그릴 때 같이 읽는다
    allAuctions.value = next;
  };
  const syncCourtNext = async () => {
    const today = kstToday(); const mine = allAuctions.value.filter((a) => !!a.eventDate && (needsCourtNext(a) || /타경/.test(String(a.caseNumber ?? ''))));   // 낙찰 물건도 — 탭 · 사진 번호
    if (!mine.length) { courtEnd.value = {}; courtNow.value = {}; return; }
    const past = mine.filter((a) => a.eventDate.slice(0, 10) < today);
    const courts = [...new Set(mine.map((a) => courtDocOf(a.courtName)).filter(Boolean))].sort();
    const months = [...new Set(past.map((a) => `${courtDocOf(a.courtName)}_${a.eventDate.slice(0, 7)}`))].sort();
    const key = `${today}|${courts.join()}|${months.join()}`;
    if (courtDocs.key === key) { applyCourt(); return; }
    try {
      const { loadCourtDocs } = await import('../services/courtItems');
      const d = await loadCourtDocs(courts, months);
      if (d.items.length) { courtDocs = { key, ...d }; applyCourt(); }
    } catch { /* 법원 자료를 못 읽으면 담을 때 값 그대로 */ }
  };
  const resubscribeForUid = (uid: string) => {
    // 화면 설정(정렬 · 읽음 표시 · 마지막 물건 …)을 내 설정 DB 와 맞춘다 — 웹 · 앱 같이
    void startUiPrefSync(uid);
    // 운영자 목록(DB adminConfig) — 운영자면 받아 깔고, 아니면 막혀 빈 목록
    startAdminSync(uid);
    if (unsubscribeRealtime) {
      unsubscribeRealtime();
      unsubscribeRealtime = null;
    }
    allAuctions.value = []; // 사용자 전환 시 잔여 데이터 클리어
    if (!isFirestoreAvailable()) {
      storageWarning.value = getFirestoreWarning() ?? 'Firestore 연결 실패, 로컬 샘플 데이터 모드로 동작합니다.';
      return;
    }
    if (!uid) return; // 로그아웃 상태에서는 구독 안 함
    unsubscribeRealtime = subscribeAuctionList(
      uid,
      (rows, changedIds) => {
        allAuctions.value = rows.map((row) => normalizeFlags(row));
        // 서버에 있는 값 — 바뀐 물건만 지금 떠 둔다(화면이 안쪽 칸을 고치기 전에). 저장할 때 이것과 같으면 쓰지 않는다
        const changed = new Set(changedIds ?? []);
        allAuctions.value.forEach((a) => { if (changed.has(a.id)) lastWritten.set(a.id, fieldsOf(a)); });
        void syncCourtNext();
        scheduleNameFill();
        if (import.meta.env.DEV) {
          // 세는 일도 개발 중에만 — 자료가 많으면 동기화마다 도는 자리였다
          const dbRows = rows.filter((r) => !r.id.startsWith('onbid-'));
          console.log(
            `[auctionStore] Firestore 동기화 (uid=${uid}): 전체 ${rows.length}건 / DB 등록 ${dbRows.length}건`,
          );
        }
      },
      (message) => {
        storageWarning.value = message;
      },
    );
    storageWarning.value = '';
  };

  const initializeStorage = () => {
    if (syncReady.value) return;
    const authStore = useAuthStore();
    // 현재 uid로 1차 구독 + uid 변화 추적
    resubscribeForUid(authStore.uid);
    watch(() => authStore.uid, (newUid) => {
      resubscribeForUid(newUid);
    });
    syncReady.value = true;
  };

  const disposeStorage = () => {
    if (unsubscribeRealtime) {
      unsubscribeRealtime();
      unsubscribeRealtime = null;
    }
    syncReady.value = false;
  };

  // 최근 작성 — 지금 어느 화면에서 고치는지(물건상세가 탭을 바꿀 때 적는다). 저장할 때 물건의 editLog 맨 앞에 한 줄
  let editWhere = '';
  const setEditWhere = (where: string) => { editWhere = where; };
  const EDIT_MERGE_MS = 5 * 60 * 1000;   // 같은 화면에서 5분 안에 또 저장하면 한 줄로 합친다(자동 저장이 줄을 늘리지 않게)
  const logEdit = (auction: AuctionDetail, where: string, what?: string, items: string[] = []) => {
    const now = Date.now();
    // 탭마다 마지막으로 고친 시각 — editLog 는 다섯 줄만 남아 오래된 탭 날짜가 사라진다(2026-11-07, 웹 '분석 진행' 상자)
    const tag = editLogTag(where);
    if (tag) auction.tabAt = { ...(auction.tabAt ?? {}), [tag]: now };
    const log = [...(auction.editLog ?? [])];
    // 고친 칸 이름(웹) — 맨 위 줄에 이미 다 있으면 새로 쓸 것이 없다
    const sameItems = items.every((x) => (log[0]?.items ?? []).includes(x));
    // 맨 위(가장 최근) 줄과 화면 · 내용이 같으면 아무것도 바꾸지 않는다 — 시각도 그대로(물건마다).
    // 같은 저장이 되풀이돼도 '방금'으로 다시 찍히거나 마이페이지 최근 작성이 깜빡이지 않게
    if (log[0] && log[0].where === where && (log[0].what ?? '') === (what ?? log[0].what ?? '') && sameItems) return;
    // 같은 화면 줄이 5분 안에 있으면(맨 위가 아니어도) 그 줄을 맨 위로 올리며 고친다 —
    // 두 화면이 번갈아 저장해도(손품조사 ↔ 가격분석) 줄이 번갈아 쌓이지 않게
    const i = log.findIndex((e) => e.where === where && now - e.at < EDIT_MERGE_MS);
    const was = i >= 0 ? log.splice(i, 1)[0] : null;
    const w = what ?? was?.what;
    // 5분 안 같은 화면 줄과 합칠 때 고친 칸 이름도 합친다(최근 것 먼저, 열두 개까지)
    const its = [...new Set([...items, ...(was?.items ?? [])])].slice(0, 12);
    log.unshift({ at: now, where, ...(w ? { what: w } : {}), ...(its.length ? { items: its } : {}) });
    auction.editLog = log.slice(0, 5);
  };
  // ===== 같은 내용 다시 쓰기 막기 · 반복 저장 기록 =====
  // 화면이 물건을 불러온 그대로(바뀐 칸 없이) 또 저장하면 서버에 쓰지 않는다 — '불러옴 → 저장 → 다시 불러옴' 고리가
  // 쉬지 않고 Firestore 에 쓰던 일(손품조사 탭 깜빡임)을 끊는다. 최근 작성(editLog)은 내용으로 치지 않는다.
  // 그래도 한 물건이 10초에 5번 넘게 바뀌어 저장되면 어느 화면 · 어느 칸인지 콘솔에 남긴다(원인 찾기).
  const sortedJson = (v: unknown): string => {
    if (v === undefined || v === null) return 'null';
    if (Array.isArray(v)) return `[${v.map(sortedJson).join(',')}]`;
    if (typeof v === 'object') return `{${Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] != null).map((k) => `${JSON.stringify(k)}:${sortedJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
    return JSON.stringify(v);
  };
  // 물건마다 '서버에 있는 값'(동기화로 내려온 값 · 내가 마지막으로 쓴 값) — 같으면 다시 쓰지 않는다
  const lastWritten = new Map<string, Record<string, string>>();
  const saveTimes = new Map<string, number[]>();
  const fieldsOf = (a: AuctionDetail): Record<string, string> => Object.fromEntries(
    Object.entries(a).filter(([k]) => k !== 'editLog' && k !== 'tabAt' && k !== 'lastSavedAt').map(([k, v]) => [k, sortedJson(v)]),
  );
  const changedFields = (id: string, now: Record<string, string>): string[] => {
    const was = lastWritten.get(id);
    if (!was) return ['(처음)'];
    return [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((k) => (was[k] ?? 'null') !== (now[k] ?? 'null'));
  };

  /** opts.where · note — 최근 작성에 남길 화면 · 내용. silent — 사람이 고친 게 아닌 자동 채움은 남기지 않는다 */
  const saveAuction = async (auction: AuctionDetail, opts: { where?: string; note?: string; silent?: boolean } = {}) => {
    const where = opts.where || editWhere;
    const authStore = useAuthStore();
    // 로그인된 사용자 uid 강제 부여 (이전 데이터/draft 자동 마이그레이션)
    if (authStore.uid) auction.uid = authStore.uid;
    const fields = fieldsOf(auction);
    const changed = changedFields(auction.id, fields);
    if (!changed.length) { saveAuctionToLocal(auction); return; }   // 서버 값과 같다 — 다시 쓰지 않는다(같은 메뉴를 같은 값으로 또 저장해도 패스)
    const now = Date.now();
    const times = [...(saveTimes.get(auction.id) ?? []).filter((t) => now - t < 10000), now];
    saveTimes.set(auction.id, times);
    if (times.length >= 5) {
      // 바뀐 칸마다 처음 달라지는 자리 앞뒤 글자 — 무엇이 왔다 갔다 하는지 보인다
      const was = lastWritten.get(auction.id) ?? {};
      const diff = changed.filter((k) => k !== '(처음)').slice(0, 4).map((k) => {
        const a = was[k] ?? 'null'; const b = fields[k] ?? 'null';
        let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
        return { 칸: k, 전: a.slice(Math.max(0, i - 60), i + 120), 후: b.slice(Math.max(0, i - 60), i + 120) };
      });
      console.warn('[저장 반복]', auction.id, { where: where || '(화면 모름)', note: opts.note, changed, count10s: times.length, diff }, new Error('저장 부른 곳').stack);
    }
    // 웹 — 무엇을 고쳤는지 칸 이름까지(앱은 꺼져 있어 빈 목록). 단계처럼 글(note)이 따로 오는 줄은 그 글만
    const items = editDetailOn() && !opts.note && !opts.silent ? changedLabels(changed, lastWritten.get(auction.id) ?? {}, fields) : [];
    lastWritten.set(auction.id, fields);
    if (!opts.silent && where) logEdit(auction, where, opts.note, items);
    auction.lastSavedAt = now;   // 실제로 적을 때만 — 위 비교(fieldsOf)에서는 뺀다
    saveAuctionToLocal(auction);
    if (!isFirestoreAvailable()) {
      return;
    }
    try {
      await upsertAuction(auction);
    } catch (err) {
      lastWritten.delete(auction.id);   // 못 썼다 — 다음 저장은 같은 내용이어도 다시 쓴다
      throw err;
    }
  };

  /** 물건 문서 밖(필요경비 · 사업경비 · 자금입출금 장부 등)에서 고친 것도 그 물건의 최근 작성(editLog)에 남긴다.
   *  where 가 없으면 지금 화면(setEditWhere). 줄이 그대로면(같은 화면 5분 안) 쓰지 않는다 */
  const noteEdit = async (auctionId: string | null | undefined, where?: string, note?: string) => {
    const w = where || editWhere;
    if (!auctionId || !w) return;
    const a = allAuctions.value.find((x) => x.id === auctionId);
    if (!a) return;
    const before = JSON.stringify(a.editLog ?? []);
    const next: AuctionDetail = { ...a, editLog: [...(a.editLog ?? [])] };
    logEdit(next, w, note);
    if (JSON.stringify(next.editLog ?? []) === before) return;
    allAuctions.value = allAuctions.value.map((x) => (x.id === auctionId ? next : x));
    saveAuctionToLocal(next);
    if (!isFirestoreAvailable()) return;
    try { await upsertAuction(next); } catch { /* 기록 한 줄만 못 남긴다 */ }
  };

  /**
   * 목록에서 감춘다. Firestore 문서는 그대로 두고 hidden 플래그만 세운다.
   * (실수로 지워도 되살릴 수 있게 — 실제 문서 삭제는 하지 않는다)
   */
  const hideAuctions = async (ids: string[]) => {
    if (ids.length === 0) return;
    const target = new Set(ids);
    const changed: AuctionDetail[] = [];
    allAuctions.value = allAuctions.value.map((item) => {
      if (!target.has(item.id) || item.hidden) return item;
      const next = { ...item, hidden: true };
      changed.push(next);
      return next;
    });
    if (changed.length === 0 || !isFirestoreAvailable()) return;
    await upsertAuctionBatch(changed);
  };

  const deleteAuction = async (id: string) => hideAuctions([id]);

  /** 보관함에 넣는다 — 휴지통과 달리 '버린 것' 이 아니다 */
  const archiveAuctions = async (ids: string[], on = true) => {
    if (ids.length === 0) return;
    const target = new Set(ids);
    const changed: AuctionDetail[] = [];
    allAuctions.value = allAuctions.value.map((item) => {
      if (!target.has(item.id) || !!item.archived === on) return item;
      const next = { ...item, archived: on };
      changed.push(next);
      return next;
    });
    if (changed.length === 0 || !isFirestoreAvailable()) return;
    await upsertAuctionBatch(changed);
  };

  /**
   * 되살릴 수 없게 문서를 지운다.
   * 지우기에 실패한 것은 화면에서도 빼지 않는다 — 전에는 먼저 빼고 지웠더니,
   * 규칙에 막혀 문서가 남아도 사라진 듯 보이다가 다음에 열면 보관함에 그대로
   * 돌아와 있었다. 못 지운 건수를 돌려줘 화면이 알리게 한다.
   */
  const purgeAuctions = async (ids: string[]): Promise<{ removed: string[]; failed: Array<{ id: string; reason: string }> }> => {
    if (ids.length === 0) return { removed: [], failed: [] };
    if (!isFirestoreAvailable()) {
      // 저장소가 없으면 이 기기에서만 치운다 (예전과 같다)
      const target = new Set(ids);
      allAuctions.value = allAuctions.value.filter((item) => !target.has(item.id));
      return { removed: [...ids], failed: [] };
    }
    const removed: string[] = [];
    const failed: Array<{ id: string; reason: string }> = [];
    await Promise.all(ids.map(async (id) => {
      try {
        await deleteAuctionDoc(id);
        removed.push(id);
      } catch (err) {
        const reason = (err as { code?: string })?.code
          ?? (userMessage(err));
        console.warn('[auctions] 완전삭제 실패:', id, err);
        failed.push({ id, reason });
      }
    }));
    if (removed.length > 0) {
      const gone = new Set(removed);
      allAuctions.value = allAuctions.value.filter((item) => !gone.has(item.id));
    }
    return { removed, failed };
  };

  /** 숨긴 물건을 전부 다시 보이게 한다 */
  /** ids를 주면 그 물건만, 안 주면 숨긴 물건 전부를 되살린다 */
  const restoreHiddenAuctions = async (ids?: string[]) => {
    const target = ids && ids.length > 0 ? new Set(ids) : null;
    const changed: AuctionDetail[] = [];
    // 같은 사건번호가 이미 보이는 물건이면 번호를 붙여 되살린다 — '사건번호 (1)' · '(2)' (화면 표시는 caseLabelOf)
    const shown = allAuctions.value.filter((x) => !x.hidden);
    allAuctions.value = allAuctions.value.map((item) => {
      if (!item.hidden) return item;
      if (target && !target.has(item.id)) return item;
      // 되살리기는 '치우기를 되돌린다'는 뜻이다 — 단계도, 적어 둔 것도 건드리지 않는다.
      // 전에는 손품조사로 되돌렸는데, 임장예정·입찰진행 진척이 소리 없이 사라져 더 성가셨다.
      const same = item.caseNumber ? shown.filter((x) => x.id !== item.id && x.caseNumber === item.caseNumber) : [];
      const dupNo = same.length ? Math.max(0, ...same.map((x) => x.dupNo ?? 0)) + 1 : item.dupNo;
      const next: AuctionDetail = { ...item, hidden: false, ...(dupNo ? { dupNo } : {}) };
      shown.push(next);
      changed.push(next);
      return next;
    });
    if (changed.length === 0 || !isFirestoreAvailable()) return;
    await upsertAuctionBatch(changed);
  };

  const importParsedPdfAuctions = async (items: ParsedPdfAuction[]) => {
    if (items.length === 0) {
      return [];
    }

    const imported = items.map((parsed) => {
      // 휴지통 물건은 다른 물건으로 본다 — 거기에 덮어쓰면 휴지통에 남아 선정물건에 안 보였다
      const existing = allAuctions.value.find((auction) => auction.caseNumber === parsed.caseNumber && !auction.hidden);
      const base = existing
        ? { ...createDraftAuction(), ...cloneAuction(existing), id: existing.id }
        : createDraftAuction();
      const pdfFieldKeys = [
        'caseNumber',
        'eventDate',
        'address',
        'roadAddress',
        'approvalDate',
        'auctionKind',
        'auctionRound',
        'propertyType',
        'buildingAreaM2',
        'buildingAreaPyeong',
        'landAreaM2',
        'landAreaPyeong',
        'commonAreaM2',
        'commonAreaPyeong',
        'structureType',
        'appraisalCompany',
        'priceDate',
        'preservationDate',
        'caseStartDate',
        'creditorName',
        'nearbyStation',
        'cancellationBaseDate',
        'distributionRequestDate',
        'smallAmountBaseDate',
        'auctionHistory',
        'floorInfo',
        'officialPriceBand',
        'officialPriceValue',
        'valuationWarning',
        'surveyStatus',
        'delinquentCharges',
        'ownerName',
        'debtorName',
        'takeoverContent',
        'occupancyStatus',
        'oppositionStatus',
        'metrics.appraisalValue',
        'metrics.minimumBidValue',
        'metrics.myBidValue',
        'metrics.bidRate',
        'metrics.depositValue',
        'occupancyRows.0.name',
        'occupancyRows.0.date',
        'occupancyRows.0.fixed',
        'occupancyRows.0.opposition',
        'occupancyRows.0.depositAmount',
        'fieldSurvey.occupantNote',
        'fieldSurvey.totalArrears',
        'fieldSurvey.surveyMemo',
        'rights.baseDate',
        'rights.totalClaimAmount',
        'excelAnalysis.nearestSubway',
        'excelAnalysis.summaryText',
        'excelAnalysis.realTradeRows',
        'excelAnalysis.nearBidRows',
        'excelAnalysis.nearBidSaleInfo',
        'excelAnalysis.nearBidAppraisal',
        'excelAnalysis.nearBidMinimum',
        'excelAnalysis.nearBidWinning',
        'excelAnalysis.nearBidRate',
        'excelAnalysis.nearBidExpectedWinning',
        'bidCost.bidRate',
        'marketDemand.schoolInfoA',
        'marketDemand.schoolInfoB',
        'marketDemand.schoolInfoC',
        'marketDemand.transportInfo',
        'marketDemand.infraInfo',
        'marketDemand.marketSurveyNoTrade',
      ];
      // 공시가격 섹션이 빠진 최신 양식에서는 매각구분 배지의 "공시가 1~2억" 표기로 구간을 잡는다
      const officialPriceBand =
        parsed.officialPriceValue > 0
          ? (parsed.officialPriceValue >= 100000000 ? '1억 이상' : '1억 미만')
          : parsed.officialPriceBand || base.officialPriceBand;
      const occupancyRows = cloneAuction(base.occupancyRows);

      if (occupancyRows.length > 0) {
        occupancyRows[0] = {
          ...occupancyRows[0],
          name: parsed.occupancyStatus === '점유O' ? parsed.occupancySummary || occupancyRows[0].name : occupancyRows[0].name,
          date: parsed.rightsBaseDate || occupancyRows[0].date,
          fixed: parsed.takeoverContent === 'O' ? '인수 가능성 확인' : occupancyRows[0].fixed,
          opposition: parsed.oppositionStatus,
          depositAmount:
            parsed.occupancySummary.match(/-?\d[\d,]*/)?.[0]?.replace(/[^\d,.-]/g, '') || occupancyRows[0].depositAmount,
        };
      }

      const full = normalizeFlags({
        ...base,
        id: existing?.id ?? base.id,
        eventDate: parsed.eventDate || base.eventDate,
        courtName: parsed.courtName || base.courtName,
        courtDept: parsed.courtDept || base.courtDept,
        courtPhone: parsed.courtPhone || base.courtPhone,
        caseNumber: parsed.caseNumber || base.caseNumber,
        auctionKind: parsed.auctionKind ?? base.auctionKind,
        auctionRound: parsed.auctionRound || base.auctionRound,
        // 새로 들어온 물건은 '손품'부터 — 사용자가 '임장예정'으로 옮겨야 임장경로에 뜬다
        status: existing?.status ?? '손품',
        isInterested: true,
        // 휴지통에 넣어 둔 물건은 다시 스캔해도 되살리지 않는다 —
        // 사용자가 일부러 치운 것이라, 스캔 한 번에 돌아오면 치운 의미가 없다
        hidden: existing?.hidden ?? false,
        // 보관함에 둔 물건도 스캔 한 번에 돌아오지 않는다
        archived: existing?.archived ?? false,
        isFieldTrip: existing?.isFieldTrip ?? false,
        propertyType: parsed.propertyType || base.propertyType,
        address: parsed.address || base.address || parsed.sourceName,
        roadAddress: parsed.roadAddress || base.roadAddress,
        approvalDate: parsed.approvalDate || base.approvalDate,
        buildingAreaM2: parsed.buildingAreaM2 || base.buildingAreaM2,
        buildingAreaPyeong: parsed.buildingAreaPyeong || base.buildingAreaPyeong,
        landAreaM2: parsed.landAreaM2 || base.landAreaM2,
        landAreaPyeong: parsed.landAreaPyeong || base.landAreaPyeong,
        commonAreaM2: parsed.commonAreaM2 || base.commonAreaM2,
        commonAreaPyeong: parsed.commonAreaPyeong || base.commonAreaPyeong,
        structureType: parsed.structureType || base.structureType,
        appraisalCompany: parsed.appraisalCompany || base.appraisalCompany,
        priceDate: parsed.priceDate || base.priceDate,
        preservationDate: parsed.preservationDate || base.preservationDate,
        caseStartDate: parsed.caseStartDate || base.caseStartDate,
        creditorName: parsed.creditorName || base.creditorName,
        nearbyStation: parsed.nearestStation || base.nearbyStation,
        cancellationBaseDate: parsed.cancellationBaseDate || base.cancellationBaseDate,
        distributionRequestDate: parsed.distributionRequestDate || base.distributionRequestDate,
        smallAmountBaseDate: parsed.smallAmountBaseDate || base.smallAmountBaseDate,
        auctionHistory: parsed.auctionHistory.length > 0 ? parsed.auctionHistory : base.auctionHistory,
        floorInfo:
          base.floorInfo ||
          [parsed.auctionRound, parsed.minimumBidRate > 0 ? `${parsed.minimumBidRate}%` : '']
            .filter(Boolean)
            .join(' · '),
        valuationWarning: parsed.notes || base.valuationWarning,
        surveyStatus: parsed.surveyStatus || base.surveyStatus,
        occupancyRows,
        officialPriceBand,
        officialPriceValue: parsed.officialPriceValue || base.officialPriceValue,
        officialPriceNote: parsed.officialPriceNote || base.officialPriceNote || '',
        ownerName: parsed.ownerName || base.ownerName,
        debtorName: parsed.debtorName || base.debtorName,
        takeoverContent: parsed.takeoverContent,
        delinquentCharges: parsed.delinquentCharges || base.delinquentCharges,
        occupancyStatus: parsed.occupancyStatus,
        oppositionStatus: parsed.oppositionStatus,
        metrics: {
          ...base.metrics,
          appraisalValue: parsed.appraisalValue || base.metrics.appraisalValue,
          minimumBidValue: parsed.minimumBidValue || base.metrics.minimumBidValue,
          myBidValue: parsed.minimumBidValue || base.metrics.myBidValue,
          bidRate: parsed.minimumBidRate || base.metrics.bidRate,
          depositValue: parsed.depositValue || base.metrics.depositValue,
        },
        fieldSurvey: {
          ...base.fieldSurvey,
          occupantNote: parsed.occupancySummary || base.fieldSurvey.occupantNote,
          totalArrears: parsed.delinquentCharges ? Number(parsed.delinquentCharges.replace(/[^\d.-]/g, '')) : base.fieldSurvey.totalArrears,
          surveyMemo: parsed.notes || base.fieldSurvey.surveyMemo,
        },
        rights: {
          ...base.rights,
          baseDate: parsed.rightsBaseDate || base.rights.baseDate,
          totalClaimAmount: parsed.rightsClaimAmount || base.rights.totalClaimAmount,
        },
        excelAnalysis: {
          ...base.excelAnalysis,
          realTradeRows: parsed.realTradeRows.length > 0 ? parsed.realTradeRows : base.excelAnalysis.realTradeRows,
          nearBidRows: parsed.nearBidRows.length > 0 ? parsed.nearBidRows : base.excelAnalysis.nearBidRows,
          nearestSubway: parsed.nearestStation || base.excelAnalysis.nearestSubway,
          summaryText: parsed.notes || base.excelAnalysis.summaryText,
          nearBidSaleInfo: parsed.nearBidSaleInfo || base.excelAnalysis.nearBidSaleInfo,
          nearBidAppraisal: parsed.nearBidAppraisal || base.excelAnalysis.nearBidAppraisal,
          nearBidMinimum: parsed.nearBidMinimum || base.excelAnalysis.nearBidMinimum,
          nearBidWinning: parsed.nearBidWinning || base.excelAnalysis.nearBidWinning,
          nearBidRate: parsed.nearBidRate || base.excelAnalysis.nearBidRate,
          nearBidExpectedWinning: parsed.nearBidExpectedWinning || base.excelAnalysis.nearBidExpectedWinning,
        },
        bidCost: {
          ...base.bidCost,
          bidRate: parsed.minimumBidRate || base.bidCost.bidRate,
        },
        marketDemand: {
          ...base.marketDemand,
          schoolInfoA: parsed.elementarySchools ? `초: ${parsed.elementarySchools}` : base.marketDemand.schoolInfoA,
          schoolInfoB: parsed.middleSchools ? `중: ${parsed.middleSchools}` : base.marketDemand.schoolInfoB,
          schoolInfoC: parsed.highSchools ? `고: ${parsed.highSchools}` : base.marketDemand.schoolInfoC,
          transportInfo: parsed.nearestStation || base.marketDemand.transportInfo,
          infraInfo: parsed.adminAgencies || base.marketDemand.infraInfo,
          demandNote: parsed.notes || base.marketDemand.demandNote,
          marketSurveyNoTrade: parsed.notes || base.marketDemand.marketSurveyNoTrade,
        },
        importMeta: {
          source: 'pdf',
          pdfFieldKeys,
          pdfFileName: parsed.sourceName || base.importMeta?.pdfFileName,
          pdfFileId: parsed.sourceFileId || base.importMeta?.pdfFileId,
          pdfFolderUrl: parsed.sourceFolderUrl || base.importMeta?.pdfFolderUrl,
          // 다시 읽으면 그때 AI 가 채운 칸으로 갈아 끼운다 (AI 를 안 썼으면 빈 목록)
          aiFilledFields: parsed.aiFilledFields ?? [],
        },
        saleClassification: parsed.saleClassification || base.saleClassification,
        progressNote: parsed.progressNote || base.progressNote,
        registryRows: parsed.registryRows.length > 0 ? parsed.registryRows : base.registryRows,
        registryWarnings: parsed.registryWarnings || base.registryWarnings,
        relatedCaseRows: parsed.relatedCaseRows.length > 0 ? parsed.relatedCaseRows : base.relatedCaseRows,
        tenantOtherNotes: parsed.tenantOtherNotes || base.tenantOtherNotes,
        tenantTotalDeposit: parsed.tenantTotalDeposit || base.tenantTotalDeposit,
        buildingHeader: (
          parsed.buildingHeader.locationDetail ||
          parsed.buildingHeader.unitLocation ||
          parsed.buildingHeader.unitExclusiveArea ||
          parsed.buildingHeader.totalFloorArea
        ) ? parsed.buildingHeader : base.buildingHeader,
        tenantInfoRows: parsed.tenantInfoRows.length > 0 ? parsed.tenantInfoRows : base.tenantInfoRows,
        adminAgencyItems: parsed.adminAgencyItems.length > 0 ? parsed.adminAgencyItems : base.adminAgencyItems,
        pdfNearbyEnv: Object.keys(parsed.pdfNearbyEnv ?? {}).length > 0 ? parsed.pdfNearbyEnv : base.pdfNearbyEnv,
        aptComplexInfo: parsed.aptComplexInfo ?? base.aptComplexInfo,
        arrearsInfo: parsed.arrearsInfo ?? base.arrearsInfo,
        locationSummary: parsed.locationSummary ?? base.locationSummary,
      });
      // 이미 있는 물건 — 사용자가 정리한 내용은 그대로, 회차 · 최저가 · 매각기일만 바꾸고 빈 칸만 채운다(2026-11-07)
      return existing ? mergeReimport(existing, full) : full;
    });

    // 로그인 사용자 uid를 모든 import 결과에 부여 (없으면 Firestore 규칙에 의해 저장 거부됨)
    const authStore = useAuthStore();
    if (authStore.uid) {
      imported.forEach((auction) => { auction.uid = authStore.uid; });
    }

    imported.forEach((auction) => {
      saveAuctionToLocal(auction);
    });

    if (isFirestoreAvailable()) {
      await upsertAuctionBatch(imported);
    }

    return imported;
  };

  const updateQuickStatus = async (id: string, updates: Pick<AuctionDetail, 'isInterested' | 'isFieldTrip'>) => {
    const current = getById(id);
    if (!current) {
      return;
    }
    let nextStatus = current.status;
    if (updates.isFieldTrip) {
      nextStatus = '임장완료';
    } else if (updates.isInterested) {
      nextStatus = '임장예정';
    } else if (current.status === '임장완료' || current.status === '임장예정') {
      nextStatus = '보류';
    }
    await saveAuction({
      ...current,
      ...updates,
      status: nextStatus,
    });
  };

  const toggleInterested = async (id: string) => {
    const current = getById(id);
    if (!current) {
      return;
    }
    await updateQuickStatus(id, {
      isInterested: !current.isInterested,
      isFieldTrip: current.isFieldTrip,
    });
  };

  const toggleFieldTrip = async (id: string) => {
    const current = getById(id);
    if (!current) {
      return;
    }
    await updateQuickStatus(id, {
      isInterested: current.isInterested,
      isFieldTrip: !current.isFieldTrip,
    });
  };

  const setStatus = async (id: string, status: AuctionStatus) => {
    const current = getById(id);
    if (!current) {
      return;
    }
    const next: AuctionDetail = {
      ...current,
      status,
      // 입찰 단계를 벗어나면 '입찰진행' 표시도 함께 내린다.
      // 이 규칙을 화면마다 따로 두면 한쪽만 고쳐져 단계가 겹쳐 보인다 — 여기 한 곳에만 둔다.
      bidStatus: status === '입찰' ? current.bidStatus : '',
      // 낙찰일 · 매도일도 같이 지운다 — 남으면 다시 입찰로 올렸을 때 지난 낙찰일이 수익분석에 되살아난다 (BUG-0012)
      ...(status === '입찰' ? {} : { wonDate: '', sellDate: '' }),
      isInterested: status === '임장예정',
      isFieldTrip: status === '임장완료',
    };
    // 최근 작성에 '단계 낙찰 → 임장예정' 처럼 남긴다 — 어느 화면에서 바꿨든 같은 줄
    // 단계 이름이 그대로면(화면이 먼저 바꿔 저장한 뒤 딸림 규칙만 맞추는 저장) 기록을 남기지 않는다 — 앞 줄을 '임장예정 → 임장예정'으로 덮지 않게
    const from = stageLabelOf(current); const to = stageLabelOf(next);
    await saveAuction(next, from === to ? { silent: true } : { where: '단계', note: `${from} → ${to}` });
  };

  const createNewAuction = () => createDraftAuction();

  const loadFromPublicApi = async (params: AuctionSearchParams) => {
    loading.value = true;
    try {
      const result = await searchAuctionsFromPublicData(params);
      if (result.items.length > 0) {
        if (isFirestoreAvailable()) {
          await upsertAuctionBatch(result.items);
        } else {
          const merged = [...result.items, ...allAuctions.value];
          const deduped = new Map<string, AuctionDetail>();
          merged.forEach((item) => deduped.set(item.id, normalizeFlags(item)));
          allAuctions.value = [...deduped.values()].map((item) => normalizeFlags(item));
        }
      }
      apiWarning.value = result.warning ?? '';
      lastSources.value = result.sources;
      apiSourceErrors.value = result.errors;
      apiSourceStatuses.value = result.sourceStatuses;
    } finally {
      loading.value = false;
    }
  };

  return {
    courtEnd,
    courtNow,
    auctions,
    hiddenAuctions,
    hiddenCount,
    archivedAuctions,
    archivedCount,
    archiveAuctions,
    loading,
    summary,
    activeStatus,
    searchKeyword,
    selectedCourt,
    selectedRegion,
    selectedBidDate,
    selectedPropertyType,
    sortMode,
    courtOptions,
    regionOptions,
    apiWarning,
    lastSources,
    apiSourceErrors,
    apiSourceStatuses,
    storageWarning,
    syncReady,
    filteredAuctions,
    setFilter,
    setKeyword,
    setCourt,
    setRegion,
    setBidDate,
    setPropertyType,
    setSortMode,
    resetListFilters,
    getById,
    saveAuction,
    setEditWhere,
    noteEdit,
    deleteAuction,
    purgeAuctions,
    hideAuctions,
    restoreHiddenAuctions,
    importParsedPdfAuctions,
    toggleInterested,
    toggleFieldTrip,
    setStatus,
    createNewAuction,
    initializeStorage,
    disposeStorage,
    loadFromPublicApi,
  };
});
