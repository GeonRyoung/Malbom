import { MobilePage, mobilePreview } from '../pages/parent/MobilePage'
import { type RouteObject } from 'react-router'
import { PagePlaceholder } from '../components/PagePlaceholder.tsx'
import { lazyPage } from './lazyPage.ts'
import { PATHS } from './paths.ts'

/**
 * 역할별 화면 경로. 화면이 구현되기 전까지는 자리표시를 두고, 각 화면 이슈에서 실제 화면으로 바꿉니다.
 * 번호는 시안(언어재활 기관) 화면 번호입니다.
 */

/** 치료사(데스크탑): #58~#62, #70. 대시보드·학습 통계(#58), 이용자 초대·목록·상세(#59), 과제 배정(#60), 결과·피드백(#61)은 구현했고 나머지는 자리표시입니다. */
export const therapistRoutes: RouteObject[] = [
  {
    path: PATHS.therapistHome,
    ...lazyPage(() => import('../pages/therapist/DashboardPage.tsx'), 'DashboardPage'),
  },
  {
    path: PATHS.therapistUsers,
    ...lazyPage(() => import('../pages/therapist/UsersPage.tsx'), 'UsersPage'),
  },
  {
    path: PATHS.therapistUserDetail,
    ...lazyPage(() => import('../pages/therapist/LearnerDetailPage.tsx'), 'LearnerDetailPage'),
  },
  {
    path: PATHS.therapistAssignments,
    ...lazyPage(() => import('../pages/therapist/LearnerPickerPage.tsx'), 'AssignmentLearnersPage'),
  },
  {
    path: PATHS.therapistAssignmentNew,
    ...lazyPage(() => import('../pages/therapist/AssignmentPage.tsx'), 'AssignmentPage'),
  },
  {
    path: PATHS.therapistResults,
    ...lazyPage(() => import('../pages/therapist/LearnerPickerPage.tsx'), 'ResultLearnersPage'),
  },
  {
    path: PATHS.therapistResultNew,
    ...lazyPage(() => import('../pages/therapist/ResultsPage.tsx'), 'ResultsPage'),
  },
  {
    path: PATHS.therapistStatistics,
    ...lazyPage(() => import('../pages/therapist/StatisticsPage.tsx'), 'StatisticsPage'),
  },
  {
    path: PATHS.therapistReview,
    ...lazyPage(() => import('../features/coach/ReviewDesk'), 'ReviewDesk'),
  },
  { path: PATHS.therapistReports, element: <PagePlaceholder screen="06" title="결과 보고서" /> },
  {
    path: PATHS.therapistSubscription,
    element: <PagePlaceholder screen="07" title="구독·이용자 관리" />,
  },
]

/** 보호자 모바일 화면과 기존 가족 초대·동의 링크. */
export const parentRoutes: RouteObject[] = [
  {
    path: PATHS.parentHome,
    ...lazyPage(() => import('../pages/parent/ParentHomePage'), 'ParentHomePage'),
  },
  {
    path: PATHS.parentStatistics,
    ...lazyPage(() => import('../pages/parent/ParentStatisticsPage'), 'ParentStatisticsPage'),
  },
  {
    path: PATHS.parentFeedback,
    ...lazyPage(() => import('../pages/parent/ParentFeedbackPage'), 'ParentFeedbackPage'),
  },
  {
    path: PATHS.parentResults,
    ...lazyPage(() => import('../pages/parent/ParentResultsPage'), 'ParentResultsPage'),
  },
  {
    path: PATHS.parentResultDetail,
    ...lazyPage(() => import('../pages/parent/ParentResultDetailPage'), 'ParentResultDetailPage'),
  },
  {
    path: PATHS.parentSettings,
    ...lazyPage(() => import('../pages/parent/ParentSettingsPage'), 'ParentSettingsPage'),
  },
  {
    path: PATHS.parentDevice,
    ...lazyPage(() => import('../pages/parent/ParentDevicePage'), 'ParentDevicePage'),
  },
  {
    path: PATHS.parentConnect,
    ...lazyPage(() => import('../pages/ParentConnectPage'), 'ParentConnectPage'),
  },
  {
    path: PATHS.parentStickerBoard,
    ...lazyPage(() => import('../components/StickerBoard'), 'ParentStickerBoard'),
  },
  ...(mobilePreview ? [{ path: '/parent/gifts/:step', element: <MobilePage /> }] : []),
]
