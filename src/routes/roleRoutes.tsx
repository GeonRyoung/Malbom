import { CoachPage } from '../features/coach/CoachPages'
import { Link, type RouteObject } from 'react-router'
import { PagePlaceholder } from '../components/PagePlaceholder.tsx'
import { PATHS } from './paths.ts'

/**
 * 역할별 화면 경로. 화면이 구현되기 전까지는 자리표시를 두고, 각 화면 이슈에서 실제 화면으로 바꿉니다.
 * 번호는 시안(언어재활 기관) 화면 번호입니다.
 */

/** 치료사(데스크탑): #58~#62, #70 */
export const therapistRoutes: RouteObject[] = [
  { path: PATHS.therapistHome, element: <PagePlaceholder screen="02" title="기관 대시보드" /> },
  { path: PATHS.therapistUsers, element: <PagePlaceholder screen="03·04" title="이용자" /> },
  { path: PATHS.therapistAssignments, element: <PagePlaceholder screen="05" title="과제 배정" /> },
  { path: PATHS.therapistResults, element: <CoachPage role="therapist" /> },
  { path: PATHS.therapistStatistics, element: <PagePlaceholder screen="56" title="학습 통계" /> },
  { path: PATHS.therapistReports, element: <PagePlaceholder screen="06" title="결과 보고서" /> },
  {
    path: PATHS.therapistSubscription,
    element: <PagePlaceholder screen="07" title="구독·이용자 관리" />,
  },
]

/** 부모(모바일): #63, #64, #69, #72 */
export const parentRoutes: RouteObject[] = [
  { path: PATHS.parentHome, element: <PagePlaceholder screen="21" title="부모 홈" /> },
  {
    path: PATHS.parentStatistics,
    element: <PagePlaceholder screen="22" title="학습 통계·단계" />,
  },
  {
    path: PATHS.parentFeedback,
    element: (
      <section>
        <h1>치료사 피드백</h1>
        <Link to={PATHS.parentResults}>공유된 연습 결과 보기</Link>
      </section>
    ),
  },
  { path: PATHS.parentResults, element: <CoachPage role="parent" /> },
  { path: PATHS.parentSettings, element: <PagePlaceholder screen="25" title="설정·동의" /> },
]

/** 아이(아이패드): #65~#68, #71 */
export const kidRoutes: RouteObject[] = [
  { path: PATHS.kidHome, element: <PagePlaceholder screen="14" title="오늘의 학습·스티커판" /> },
]
