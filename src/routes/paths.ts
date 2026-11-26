/**
 * 화면 경로 상수. 번호는 이전 시안(개인 이용자용, 00~27)의 화면 번호입니다.
 * 지금까지 구현한 연습 화면(04~15)은 로그인한 뒤 "샘플로 체험"으로 들어가는 `/sample` 아래에 둡니다.
 */
export const PATHS = {
  // 로그인 후 홈: 역할(치료사·부모·아이)에 맞는 홈으로 보냅니다.
  home: '/',
  // 01 로그인
  login: '/login',
  // 02 회원가입
  signup: '/signup',
  // 03 메일 인증
  verifyEmail: '/verify-email',
  // 비밀번호 재설정(Figma 화면 없음): 요청 화면과, 메일 링크(`#token=`)가 여는 새 비밀번호 화면
  forgotPassword: '/forgot-password',
  resetPassword: '/reset-password',
  // 샘플 체험 시작 화면(로그인 필요). 헤더의 "샘플로 체험" 버튼이 여기로 옵니다.
  sample: '/sample',
  // 로그인한 계정이 기관에도 가족에도 속하지 않을 때 기관 코드로 치료사 가입(#57)
  institutionJoin: '/institution/join',
  // 04·05 단어 선택·연습 (정면/측면은 화면 안의 토글)
  practice: '/sample/practice',
  // 06·07 입모양 가이드 3컷 (정면/측면은 화면 안의 토글)
  guide: '/sample/practice/guide',
  // 08 녹음 중 (09 연습 중단 확인은 모달이라 경로가 없음)
  recording: '/sample/practice/recording',
  // 10 연습 중단됨
  stopped: '/sample/practice/stopped',
  // 11 분석 중
  analyzing: '/sample/practice/analyzing',
  // 12 결과·피드백
  result: '/sample/practice/result',
  // 13 입모양 비교
  compare: '/sample/practice/result/compare',
  // 14 소리 그래프·기록
  graph: '/sample/practice/result/graph',
  // 15 연습 완료
  complete: '/sample/practice/complete',
  // 25 약관 재동의(약관이 바뀐 사용자가 동의하기 전에는 연습 화면으로 갈 수 없음)
  consent: '/consent',
  // 21 내 정보와 계정 관리(23 비밀번호 변경, 26 계정 삭제 확인, 27 계정 삭제 완료)
  account: '/account',
  accountProfile: '/account/profile',
  accountPassword: '/account/password',
  // 24 학습 통계
  accountStatistics: '/account/statistics',
  accountDelete: '/account/delete',
  accountDeleted: '/account/deleted',

  // ── 치료사(데스크탑) 영역. 번호는 시안(언어재활 기관) 화면 번호입니다. ──
  // 02 기관 대시보드
  therapistHome: '/therapist',
  // 03 이용자 초대·04 이용자 상세가 들어올 이용자 목록
  therapistUsers: '/therapist/users',
  // 04 이용자 상세 (:learnerId는 이용자 번호). 링크를 만들 때는 therapistUserPath를 씁니다.
  therapistUserDetail: '/therapist/users/:learnerId',
  // 05 과제 배정: 이용자를 고르는 목록과, 이용자 한 명에게 배정하는 화면(:learnerId). 링크는 therapistAssignmentPath를 씁니다.
  therapistAssignments: '/therapist/assignments',
  therapistAssignmentNew: '/therapist/assignments/:learnerId',
  // 55 결과·피드백(28 AI 설명·근거 검토로 이어짐)
  therapistResults: '/therapist/results',
  therapistResultNew: '/therapist/results/:learnerId',
  // 28 AI 설명·근거 검토 (:attemptId는 연습 한 건. 없으면 가장 최근 시도)
  therapistExplanation: '/therapist/results/:learnerId/attempts/:attemptId?',
  // 56 학습 통계
  therapistStatistics: '/therapist/statistics',
  // 57 내 정보, 58 프로필 수정, 59 비밀번호 변경 (계정 삭제 확인은 같은 틀 안에서)
  therapistAccount: '/therapist/account',
  therapistAccountProfile: '/therapist/account/profile',
  therapistAccountPassword: '/therapist/account/password',
  therapistAccountDelete: '/therapist/account/delete',
  // 06 결과 보고서
  therapistReports: '/therapist/reports',
  // 07 구독·이용자 관리
  therapistSubscription: '/therapist/subscription',

  // ── 가족 계정 만들기(모바일): 초대 메일 링크로 들어와 계정을 연결하고(08), 보호자 동의(09), 누가 쓰나요?(10)
  familyJoin: '/family/join',
  familyConsent: '/family/consent',
  familyRole: '/family/role',

  // ── 아이패드 연결: 아이패드의 코드 표시(48)·연결 완료(49). 로그인하지 않은 기기에서 엽니다.
  deviceConnect: '/device/connect',

  // ── 부모(모바일) 영역: 아래 탭 홈·통계·피드백·설정 ──
  // 21 부모 홈
  parentHome: '/parent',
  // 22 학습 통계·단계
  parentStatistics: '/parent/statistics',
  // 23 치료사 피드백
  parentFeedback: '/parent/feedback',
  // 24 연습 결과(피드백 탭 안의 탭)
  parentResults: '/parent/feedback/results',
  // 29 연습 결과 상세(AI 설명)
  parentResultDetail: '/parent/feedback/results/:attemptId',
  // 25 설정·동의
  parentSettings: '/parent/settings',
  // 43 선물 예산 · 44 선물 스티커판 · 46 선물 이력 · 41~42 선물 승인 요청 · 45 선물 구매
  parentGifts: '/parent/gifts',
  parentGiftBudget: '/parent/gifts/budget',
  parentGiftHistory: '/parent/gifts/history',
  parentGiftRequest: '/parent/gifts/requests/:requestId',
  parentGiftPurchase: '/parent/gifts/requests/:requestId/purchase',
  // 50 모바일 코드 입력·51 연결된 기기
  parentDevice: '/parent/device',

  // ── 아이(아이패드) 영역: 어른 메뉴 없음 ──
  // 11 누구예요?(로그인 직후 첫 화면)
  kidWho: '/kid/who',
  // 12 영상·음성 안내(처음 한 번만)
  kidNotice: '/kid/notice',
  // 13 시작 평가(처음 또는 치료사가 다시 지정했을 때만)
  kidAssessment: '/kid/assessment',
  // 14 오늘의 학습·스티커판
  kidHome: '/kid',
  // 15 학습 지도(단어마다) → 녹음 → 결과(16·17·26·27)
  kidGuide: '/kid/practice',
  kidChoose: '/kid/practice/choose',
  kidRecording: '/kid/practice/recording',
  kidResult: '/kid/practice/result',
  kidStopped: '/kid/practice/stopped',
  // 18 칭찬 스티커 받기
  kidSticker: '/kid/sticker',
  // 19 스티커북·선물 만들기(스티커를 다 모으면 40 보상 달성)
  kidStickerBook: '/kid/stickers',
  // 30 선물 고르기 → 31 부모에게 물어보기 → 32 승인 기다리는 중 / 33 승인됨
  kidGifts: '/kid/gifts',
  kidGiftAsk: '/kid/gifts/ask',
  kidGiftStatus: '/kid/gifts/status',
} as const

/** 선물 승인 요청(41·42) 주소 */
export function parentGiftRequestPath(requestId: string): string {
  return `/parent/gifts/requests/${encodeURIComponent(requestId)}`
}

/** 선물 구매(45) 주소 */
export function parentGiftPurchasePath(requestId: string): string {
  return `${parentGiftRequestPath(requestId)}/purchase`
}

/** 부모의 연습 결과 상세(29) 주소 */
export function parentResultPath(attemptId: string): string {
  return `/parent/feedback/results/${encodeURIComponent(attemptId)}`
}

/** 이용자 상세(04) 주소 */
export function therapistUserPath(learnerId: string): string {
  return `/therapist/users/${encodeURIComponent(learnerId)}`
}

/** 이용자에게 과제를 배정하는 화면(05) 주소 */
export function therapistAssignmentPath(learnerId: string): string {
  return `/therapist/assignments/${encodeURIComponent(learnerId)}`
}

/** 이용자의 결과·피드백 화면(55) 주소 */
export function therapistResultPath(learnerId: string): string {
  return `/therapist/results/${encodeURIComponent(learnerId)}`
}

/** AI 설명·근거 검토(28) 주소. attemptId가 없으면 가장 최근 시도를 엽니다. */
export function therapistExplanationPath(learnerId: string, attemptId?: string): string {
  const base = `/therapist/results/${encodeURIComponent(learnerId)}/attempts`
  return attemptId ? `${base}/${encodeURIComponent(attemptId)}` : base
}
