import type { RouteObject } from 'react-router'
import { PagePlaceholder } from '../components/PagePlaceholder.tsx'
import { lazyPage } from './lazyPage.ts'
import { PATHS } from './paths.ts'

/**
 * 역할별 화면 경로. 화면이 구현되기 전까지는 자리표시를 두고, 각 화면 이슈에서 실제 화면으로 바꿉니다.
 * 번호는 시안(언어재활 기관) 화면 번호입니다.
 */

/** 치료사(데스크탑): #58~#62, #70. 대시보드·학습 통계(#58), 이용자 초대·목록·상세(#59), 과제 배정(#60), 결과·피드백(#61), 결과 보고서·구독(#62)은 구현했고 나머지는 자리표시입니다. */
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
    path: PATHS.therapistExplanation,
    ...lazyPage(() => import('../pages/therapist/ExplanationPage.tsx'), 'ExplanationPage'),
  },
  {
    path: PATHS.therapistStatistics,
    ...lazyPage(() => import('../pages/therapist/StatisticsPage.tsx'), 'StatisticsPage'),
  },
  {
    path: PATHS.therapistAccount,
    ...lazyPage(
      () => import('../pages/therapist/TherapistAccountPage.tsx'),
      'TherapistAccountPage',
    ),
  },
  {
    path: PATHS.therapistAccountProfile,
    ...lazyPage(
      () => import('../pages/therapist/TherapistAccountForms.tsx'),
      'TherapistProfilePage',
    ),
  },
  {
    path: PATHS.therapistAccountPassword,
    ...lazyPage(
      () => import('../pages/therapist/TherapistAccountForms.tsx'),
      'TherapistPasswordPage',
    ),
  },
  {
    path: PATHS.therapistAccountDelete,
    ...lazyPage(
      () => import('../pages/therapist/TherapistAccountForms.tsx'),
      'TherapistDeletePage',
    ),
  },
  {
    path: PATHS.therapistReports,
    ...lazyPage(() => import('../pages/therapist/ReportsPage.tsx'), 'ReportsPage'),
  },
  {
    path: PATHS.therapistSubscription,
    ...lazyPage(() => import('../pages/therapist/SubscriptionPage.tsx'), 'SubscriptionPage'),
  },
]

/** 부모(모바일): #63, #64, #69, #72 */
export const parentRoutes: RouteObject[] = [
  {
    path: PATHS.parentHome,
    ...lazyPage(() => import('../pages/parent/ParentHomePage.tsx'), 'ParentHomePage'),
  },
  {
    path: PATHS.parentDevice,
    ...lazyPage(() => import('../pages/parent/ParentDevicePage.tsx'), 'ParentDevicePage'),
  },
  {
    path: PATHS.parentStatistics,
    element: <PagePlaceholder screen="22" title="학습 통계·단계" />,
  },
  { path: PATHS.parentFeedback, element: <PagePlaceholder screen="23" title="치료사 피드백" /> },
  { path: PATHS.parentResults, element: <PagePlaceholder screen="24" title="연습 결과" /> },
  { path: PATHS.parentSettings, element: <PagePlaceholder screen="25" title="설정·동의" /> },
]

/** 아이(아이패드): #65~#68, #71 */
export const kidRoutes: RouteObject[] = [
  { path: PATHS.kidHome, element: <PagePlaceholder screen="14" title="오늘의 학습·스티커판" /> },
]
