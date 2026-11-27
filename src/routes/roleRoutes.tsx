import type { RouteObject } from 'react-router'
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
    ...lazyPage(() => import('../pages/parent/ParentStatisticsPage.tsx'), 'ParentStatisticsPage'),
  },
  {
    path: PATHS.parentFeedback,
    ...lazyPage(() => import('../pages/parent/ParentFeedbackPage.tsx'), 'ParentFeedbackPage'),
  },
  {
    path: PATHS.parentResults,
    ...lazyPage(() => import('../pages/parent/ParentResultsPage.tsx'), 'ParentResultsPage'),
  },
  {
    path: PATHS.parentResultDetail,
    ...lazyPage(
      () => import('../pages/parent/ParentResultDetailPage.tsx'),
      'ParentResultDetailPage',
    ),
  },
  {
    path: PATHS.parentGifts,
    ...lazyPage(() => import('../pages/parent/ParentGiftPages.tsx'), 'ParentGiftBoardPage'),
  },
  {
    path: PATHS.parentGiftBudget,
    ...lazyPage(() => import('../pages/parent/ParentGiftPages.tsx'), 'ParentGiftBudgetPage'),
  },
  {
    path: PATHS.parentGiftHistory,
    ...lazyPage(() => import('../pages/parent/ParentGiftPages.tsx'), 'ParentGiftHistoryPage'),
  },
  {
    path: PATHS.parentGiftRequest,
    ...lazyPage(() => import('../pages/parent/ParentGiftPages.tsx'), 'ParentGiftRequestPage'),
  },
  {
    path: PATHS.parentGiftPurchase,
    ...lazyPage(() => import('../pages/parent/ParentGiftPages.tsx'), 'ParentGiftPurchasePage'),
  },
  {
    path: PATHS.parentSettings,
    ...lazyPage(() => import('../pages/parent/ParentSettingsPage.tsx'), 'ParentSettingsPage'),
  },
]

/**
 * 아이(아이패드): #65~#68, #71. 누구예요?·영상·음성 안내·시작 평가(#65)는 문지기 밖에 두고,
 * 나머지 화면은 KidStartGate가 시작 평가·안내를 마쳤는지 확인한 뒤 엽니다.
 */
export const kidRoutes: RouteObject[] = [
  { path: PATHS.kidWho, ...lazyPage(() => import('../pages/kid/KidWhoPage.tsx'), 'KidWhoPage') },
  {
    path: PATHS.kidNotice,
    ...lazyPage(() => import('../pages/kid/KidNoticePage.tsx'), 'KidNoticePage'),
  },
  {
    path: PATHS.kidAssessment,
    ...lazyPage(() => import('../pages/kid/KidAssessmentPage.tsx'), 'KidAssessmentPage'),
  },
  {
    ...lazyPage(() => import('../pages/kid/KidStartGate.tsx'), 'KidStartGate'),
    children: [
      {
        path: PATHS.kidHome,
        ...lazyPage(() => import('../pages/kid/KidHomePage.tsx'), 'KidHomePage'),
      },
      {
        path: PATHS.kidChoose,
        ...lazyPage(() => import('../pages/kid/KidChoosePage.tsx'), 'KidChoosePage'),
      },
      {
        path: PATHS.kidGuide,
        ...lazyPage(() => import('../pages/kid/KidGuidePage.tsx'), 'KidGuidePage'),
      },
      {
        path: PATHS.kidRecording,
        ...lazyPage(() => import('../pages/kid/KidRecordingPage.tsx'), 'KidRecordingPage'),
      },
      {
        path: PATHS.kidResult,
        ...lazyPage(() => import('../pages/kid/KidResultPage.tsx'), 'KidResultPage'),
      },
      {
        path: PATHS.kidSticker,
        ...lazyPage(() => import('../pages/kid/KidStickerPage.tsx'), 'KidStickerPage'),
      },
      {
        path: PATHS.kidStickerBook,
        ...lazyPage(() => import('../pages/kid/KidStickerBookPage.tsx'), 'KidStickerBookPage'),
      },
      {
        path: PATHS.kidGifts,
        ...lazyPage(() => import('../pages/kid/KidGiftPages.tsx'), 'KidGiftChoosePage'),
      },
      {
        path: PATHS.kidGiftAsk,
        ...lazyPage(() => import('../pages/kid/KidGiftPages.tsx'), 'KidGiftAskPage'),
      },
      {
        path: PATHS.kidGiftStatus,
        ...lazyPage(() => import('../pages/kid/KidGiftPages.tsx'), 'KidGiftStatusPage'),
      },
      {
        path: PATHS.kidStopped,
        ...lazyPage(() => import('../pages/kid/KidResultPage.tsx'), 'KidStoppedPage'),
      },
    ],
  },
]
