/**
 * 화면 경로 상수. 번호는 이전 시안(개인 이용자용, 00~27)의 화면 번호입니다.
 * 지금까지 구현한 연습 화면(04~15)은 로그인한 뒤 "샘플로 체험"으로 들어가는 `/sample` 아래에 둡니다.
 */
export const PATHS = {
  // 로그인 후 홈(시안 02 기관 대시보드 자리). 헤더의 "샘플로 체험"으로 /sample에 들어갑니다.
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
} as const
