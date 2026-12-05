// 시도 · 시군구 표 — 국토부 실거래가 쓰는 LAWD_CD 5자리를 같이 들고 있다.
//
// 시장정보와 관리자 도구가 같은 표를 봐야 한다. 두 벌로 두면 한쪽만 고쳐져
// 같은 지역이 화면마다 달라진다.

export interface DistrictOption {
  label: string;
  lawdCode: string;
}

export interface RegionGroup {
  sido: string;
  districts: DistrictOption[];
}

export const REGION_GROUPS: RegionGroup[] = [
  // 수도권 밖은 브이월드 시군구(LT_C_ADSIGG_INFO) 그대로 — 국토부 실거래와 같은 구 단위 · 새 코드(전남광주 12 · 강원 51 · 전북 52). 옛 코드(29 · 46 · 42 · 45)로 부르면 0건(2026-12-05 확인). jobs/trade-nightly/lawd-nation.json 과 같은 목록
  {
    sido: '서울특별시',
    districts: [
      { label: '종로구', lawdCode: '11110' }, { label: '중구', lawdCode: '11140' },
      { label: '용산구', lawdCode: '11170' }, { label: '성동구', lawdCode: '11200' },
      { label: '광진구', lawdCode: '11215' }, { label: '동대문구', lawdCode: '11230' },
      { label: '중랑구', lawdCode: '11260' }, { label: '성북구', lawdCode: '11290' },
      { label: '강북구', lawdCode: '11305' }, { label: '도봉구', lawdCode: '11320' },
      { label: '노원구', lawdCode: '11350' }, { label: '은평구', lawdCode: '11380' },
      { label: '서대문구', lawdCode: '11410' }, { label: '마포구', lawdCode: '11440' },
      { label: '양천구', lawdCode: '11470' }, { label: '강서구', lawdCode: '11500' },
      { label: '구로구', lawdCode: '11530' }, { label: '금천구', lawdCode: '11545' },
      { label: '영등포구', lawdCode: '11560' }, { label: '동작구', lawdCode: '11590' },
      { label: '관악구', lawdCode: '11620' }, { label: '서초구', lawdCode: '11650' },
      { label: '강남구', lawdCode: '11680' }, { label: '송파구', lawdCode: '11710' },
      { label: '강동구', lawdCode: '11740' },
    ],
  },
  {
    sido: '부산광역시',
    districts: [
      { label: '중구', lawdCode: '26110' }, { label: '서구', lawdCode: '26140' },
      { label: '동구', lawdCode: '26170' }, { label: '영도구', lawdCode: '26200' },
      { label: '부산진구', lawdCode: '26230' }, { label: '동래구', lawdCode: '26260' },
      { label: '남구', lawdCode: '26290' }, { label: '북구', lawdCode: '26320' },
      { label: '해운대구', lawdCode: '26350' }, { label: '사하구', lawdCode: '26380' },
      { label: '금정구', lawdCode: '26410' }, { label: '강서구', lawdCode: '26440' },
      { label: '연제구', lawdCode: '26470' }, { label: '수영구', lawdCode: '26500' },
      { label: '사상구', lawdCode: '26530' }, { label: '기장군', lawdCode: '26710' },
    ],
  },
  {
    sido: '대구광역시',
    districts: [
      { label: '중구', lawdCode: '27110' }, { label: '동구', lawdCode: '27140' },
      { label: '서구', lawdCode: '27170' }, { label: '남구', lawdCode: '27200' },
      { label: '북구', lawdCode: '27230' }, { label: '수성구', lawdCode: '27260' },
      { label: '달서구', lawdCode: '27290' }, { label: '달성군', lawdCode: '27710' },
      { label: '군위군', lawdCode: '27720' },
    ],
  },
  {
    sido: '인천광역시',
    districts: [
      // 2026년 인천 중구 · 동구가 제물포구 · 영종구로 바뀌었다. 옛 코드(28110 · 28140)로는 실거래가 0건 —
      // 2026-11-01 국토부 실거래 API로 새 코드에 거래가 오는 것을 확인했다.
      { label: '제물포구', lawdCode: '28125' }, { label: '영종구', lawdCode: '28155' },
      { label: '미추홀구', lawdCode: '28177' }, { label: '연수구', lawdCode: '28185' },
      { label: '남동구', lawdCode: '28200' }, { label: '부평구', lawdCode: '28237' },
      { label: '계양구', lawdCode: '28245' },
      // 2026년 인천 서구가 서해구·검단구로 나뉘었다. 옛 서구 코드(28260)로는
      // 실거래가 한 건도 오지 않는다 — 새 코드로 바꾸고 검단구를 더했다.
      { label: '서해구', lawdCode: '28275' }, { label: '검단구', lawdCode: '28290' },
      { label: '강화군', lawdCode: '28710' }, { label: '옹진군', lawdCode: '28720' },
    ],
  },
  {
    sido: '대전광역시',
    districts: [
      { label: '동구', lawdCode: '30110' }, { label: '중구', lawdCode: '30140' },
      { label: '서구', lawdCode: '30170' }, { label: '유성구', lawdCode: '30200' },
      { label: '대덕구', lawdCode: '30230' },
    ],
  },
  {
    sido: '울산광역시',
    districts: [
      { label: '중구', lawdCode: '31110' }, { label: '남구', lawdCode: '31140' },
      { label: '동구', lawdCode: '31170' }, { label: '북구', lawdCode: '31200' },
      { label: '울주군', lawdCode: '31710' },
    ],
  },
  {
    sido: '세종특별자치시',
    districts: [
      { label: '세종시', lawdCode: '36110' },
    ],
  },
  {
    sido: '경기도',
    districts: [
      // 구가 있는 시는 구 코드로 — 국토부 실거래는 시 코드(수원시 41110 등)로 부르면 0건이다.
      // 화성시는 2026년 만세 · 효행 · 병점 · 동탄구로 나뉘었다. 모두 2026-11-01 국토부 API로 거래가 오는 것을 확인했다.
      { label: '수원시 장안구', lawdCode: '41111' }, { label: '수원시 권선구', lawdCode: '41113' },
      { label: '수원시 팔달구', lawdCode: '41115' }, { label: '수원시 영통구', lawdCode: '41117' },
      { label: '성남시 수정구', lawdCode: '41131' }, { label: '성남시 중원구', lawdCode: '41133' },
      { label: '성남시 분당구', lawdCode: '41135' },
      { label: '의정부시', lawdCode: '41150' },
      { label: '안양시 만안구', lawdCode: '41171' }, { label: '안양시 동안구', lawdCode: '41173' },
      { label: '부천시 원미구', lawdCode: '41192' }, { label: '부천시 소사구', lawdCode: '41194' },
      { label: '부천시 오정구', lawdCode: '41196' }, { label: '광명시', lawdCode: '41210' },
      { label: '평택시', lawdCode: '41220' }, { label: '동두천시', lawdCode: '41250' },
      { label: '안산시 상록구', lawdCode: '41271' }, { label: '안산시 단원구', lawdCode: '41273' },
      { label: '고양시 덕양구', lawdCode: '41281' }, { label: '고양시 일산동구', lawdCode: '41285' },
      { label: '고양시 일산서구', lawdCode: '41287' },
      { label: '과천시', lawdCode: '41290' }, { label: '구리시', lawdCode: '41310' },
      { label: '남양주시', lawdCode: '41360' }, { label: '오산시', lawdCode: '41370' },
      { label: '시흥시', lawdCode: '41390' }, { label: '군포시', lawdCode: '41410' },
      { label: '의왕시', lawdCode: '41430' }, { label: '하남시', lawdCode: '41450' },
      { label: '용인시 처인구', lawdCode: '41461' }, { label: '용인시 기흥구', lawdCode: '41463' },
      { label: '용인시 수지구', lawdCode: '41465' }, { label: '파주시', lawdCode: '41480' },
      { label: '이천시', lawdCode: '41500' }, { label: '안성시', lawdCode: '41550' },
      { label: '김포시', lawdCode: '41570' },
      { label: '화성시 만세구', lawdCode: '41591' }, { label: '화성시 효행구', lawdCode: '41593' },
      { label: '화성시 병점구', lawdCode: '41595' }, { label: '화성시 동탄구', lawdCode: '41597' },
      { label: '광주시', lawdCode: '41610' }, { label: '양주시', lawdCode: '41630' },
      { label: '포천시', lawdCode: '41650' }, { label: '여주시', lawdCode: '41670' },
      { label: '연천군', lawdCode: '41800' }, { label: '가평군', lawdCode: '41820' },
      { label: '양평군', lawdCode: '41830' },
    ],
  },
  {
    sido: '강원특별자치도',
    districts: [
      { label: '춘천시', lawdCode: '51110' }, { label: '원주시', lawdCode: '51130' },
      { label: '강릉시', lawdCode: '51150' }, { label: '동해시', lawdCode: '51170' },
      { label: '태백시', lawdCode: '51190' }, { label: '속초시', lawdCode: '51210' },
      { label: '삼척시', lawdCode: '51230' }, { label: '홍천군', lawdCode: '51720' },
      { label: '횡성군', lawdCode: '51730' }, { label: '영월군', lawdCode: '51750' },
      { label: '평창군', lawdCode: '51760' }, { label: '정선군', lawdCode: '51770' },
      { label: '철원군', lawdCode: '51780' }, { label: '화천군', lawdCode: '51790' },
      { label: '양구군', lawdCode: '51800' }, { label: '인제군', lawdCode: '51810' },
      { label: '고성군', lawdCode: '51820' }, { label: '양양군', lawdCode: '51830' },
    ],
  },
  {
    sido: '충청북도',
    districts: [
      { label: '청주시 상당구', lawdCode: '43111' }, { label: '청주시 서원구', lawdCode: '43112' },
      { label: '청주시 흥덕구', lawdCode: '43113' }, { label: '청주시 청원구', lawdCode: '43114' },
      { label: '충주시', lawdCode: '43130' }, { label: '제천시', lawdCode: '43150' },
      { label: '보은군', lawdCode: '43720' }, { label: '옥천군', lawdCode: '43730' },
      { label: '영동군', lawdCode: '43740' }, { label: '증평군', lawdCode: '43745' },
      { label: '진천군', lawdCode: '43750' }, { label: '괴산군', lawdCode: '43760' },
      { label: '음성군', lawdCode: '43770' }, { label: '단양군', lawdCode: '43800' },
    ],
  },
  {
    sido: '충청남도',
    districts: [
      { label: '천안시 동남구', lawdCode: '44131' }, { label: '천안시 서북구', lawdCode: '44133' },
      { label: '공주시', lawdCode: '44150' }, { label: '보령시', lawdCode: '44180' },
      { label: '아산시', lawdCode: '44200' }, { label: '서산시', lawdCode: '44210' },
      { label: '논산시', lawdCode: '44230' }, { label: '계룡시', lawdCode: '44250' },
      { label: '당진시', lawdCode: '44270' }, { label: '금산군', lawdCode: '44710' },
      { label: '부여군', lawdCode: '44760' }, { label: '서천군', lawdCode: '44770' },
      { label: '청양군', lawdCode: '44790' }, { label: '홍성군', lawdCode: '44800' },
      { label: '예산군', lawdCode: '44810' }, { label: '태안군', lawdCode: '44825' },
    ],
  },
  {
    sido: '전북특별자치도',
    districts: [
      { label: '전주시 완산구', lawdCode: '52111' }, { label: '전주시 덕진구', lawdCode: '52113' },
      { label: '군산시', lawdCode: '52130' }, { label: '익산시', lawdCode: '52140' },
      { label: '정읍시', lawdCode: '52180' }, { label: '남원시', lawdCode: '52190' },
      { label: '김제시', lawdCode: '52210' }, { label: '완주군', lawdCode: '52710' },
      { label: '진안군', lawdCode: '52720' }, { label: '무주군', lawdCode: '52730' },
      { label: '장수군', lawdCode: '52740' }, { label: '임실군', lawdCode: '52750' },
      { label: '순창군', lawdCode: '52770' }, { label: '고창군', lawdCode: '52790' },
      { label: '부안군', lawdCode: '52800' },
    ],
  },
  {
    sido: '전남광주통합특별시',
    districts: [
      { label: '목포시', lawdCode: '12110' }, { label: '여수시', lawdCode: '12130' },
      { label: '순천시', lawdCode: '12150' }, { label: '나주시', lawdCode: '12170' },
      { label: '광양시', lawdCode: '12190' }, { label: '동구', lawdCode: '12210' },
      { label: '서구', lawdCode: '12240' }, { label: '남구', lawdCode: '12270' },
      { label: '북구', lawdCode: '12300' }, { label: '광산구', lawdCode: '12330' },
      { label: '담양군', lawdCode: '12710' }, { label: '곡성군', lawdCode: '12720' },
      { label: '구례군', lawdCode: '12730' }, { label: '고흥군', lawdCode: '12740' },
      { label: '보성군', lawdCode: '12750' }, { label: '화순군', lawdCode: '12760' },
      { label: '장흥군', lawdCode: '12770' }, { label: '강진군', lawdCode: '12780' },
      { label: '해남군', lawdCode: '12790' }, { label: '영암군', lawdCode: '12800' },
      { label: '무안군', lawdCode: '12810' }, { label: '함평군', lawdCode: '12820' },
      { label: '영광군', lawdCode: '12830' }, { label: '장성군', lawdCode: '12840' },
      { label: '완도군', lawdCode: '12850' }, { label: '진도군', lawdCode: '12860' },
      { label: '신안군', lawdCode: '12870' },
    ],
  },
  {
    sido: '경상북도',
    districts: [
      { label: '포항시 남구', lawdCode: '47111' }, { label: '포항시 북구', lawdCode: '47113' },
      { label: '경주시', lawdCode: '47130' }, { label: '김천시', lawdCode: '47150' },
      { label: '안동시', lawdCode: '47170' }, { label: '구미시', lawdCode: '47190' },
      { label: '영주시', lawdCode: '47210' }, { label: '영천시', lawdCode: '47230' },
      { label: '상주시', lawdCode: '47250' }, { label: '문경시', lawdCode: '47280' },
      { label: '경산시', lawdCode: '47290' }, { label: '의성군', lawdCode: '47730' },
      { label: '청송군', lawdCode: '47750' }, { label: '영양군', lawdCode: '47760' },
      { label: '영덕군', lawdCode: '47770' }, { label: '청도군', lawdCode: '47820' },
      { label: '고령군', lawdCode: '47830' }, { label: '성주군', lawdCode: '47840' },
      { label: '칠곡군', lawdCode: '47850' }, { label: '예천군', lawdCode: '47900' },
      { label: '봉화군', lawdCode: '47920' }, { label: '울진군', lawdCode: '47930' },
      { label: '울릉군', lawdCode: '47940' },
    ],
  },
  {
    sido: '경상남도',
    districts: [
      { label: '창원시 의창구', lawdCode: '48121' }, { label: '창원시 성산구', lawdCode: '48123' },
      { label: '창원시 마산합포구', lawdCode: '48125' }, { label: '창원시 마산회원구', lawdCode: '48127' },
      { label: '창원시 진해구', lawdCode: '48129' }, { label: '진주시', lawdCode: '48170' },
      { label: '통영시', lawdCode: '48220' }, { label: '사천시', lawdCode: '48240' },
      { label: '김해시', lawdCode: '48250' }, { label: '밀양시', lawdCode: '48270' },
      { label: '거제시', lawdCode: '48310' }, { label: '양산시', lawdCode: '48330' },
      { label: '의령군', lawdCode: '48720' }, { label: '함안군', lawdCode: '48730' },
      { label: '창녕군', lawdCode: '48740' }, { label: '고성군', lawdCode: '48820' },
      { label: '남해군', lawdCode: '48840' }, { label: '하동군', lawdCode: '48850' },
      { label: '산청군', lawdCode: '48860' }, { label: '함양군', lawdCode: '48870' },
      { label: '거창군', lawdCode: '48880' }, { label: '합천군', lawdCode: '48890' },
    ],
  },
  {
    sido: '제주특별자치도',
    districts: [
      { label: '제주시', lawdCode: '50110' }, { label: '서귀포시', lawdCode: '50130' },
    ],
  },
];

/** 그 시도의 시군구 목록 — 없으면 빈 배열 */
export const districtsOf = (sido: string): DistrictOption[] =>
  REGION_GROUPS.find((g) => g.sido === sido)?.districts ?? [];

/** 시도 이름만 (전국은 넣지 않는다 — 부르는 쪽에서 따로 다룬다) */
export const SIDO_NAMES: string[] = REGION_GROUPS.map((g) => g.sido);
