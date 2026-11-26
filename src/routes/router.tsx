import { createBrowserRouter, type RouteObject } from 'react-router'
import { AppLayout } from '../layouts/AppLayout.tsx'
import { AuthLayout } from '../layouts/AuthLayout.tsx'
import { LoadingState } from '../components/Spinner.tsx'
import { LoginPage } from '../pages/LoginPage.tsx'
import { NotFoundPage } from '../pages/NotFoundPage.tsx'
import { RoleHome } from '../roles/RoleHome.tsx'
import { RoleRoute } from '../roles/RoleRoute.tsx'
import { lazyPage } from './lazyPage.ts'
import { PATHS } from './paths.ts'
import { FAMILY_AUTH } from './familyEntry'
import { ProtectedRoute } from './ProtectedRoute.tsx'
import { parentRoutes, therapistRoutes } from './roleRoutes.tsx'

/** 화면 경로 목록. 테스트에서 메모리 라우터로 같은 경로를 쓰려고 따로 내보냅니다. */
export const routes: RouteObject[] = [
  {
    path: PATHS.home,
    element: <AppLayout />,
    // 첫 화면의 코드를 내려받는 동안 보여 줍니다(최상위 경로마다 필요).
    HydrateFallback: LoadingState,
    children: [
      // 계정 삭제를 마친 뒤(이미 로그아웃된 상태)에 보는 화면
      {
        path: PATHS.accountDeleted,
        ...lazyPage(() => import('../pages/AccountDeletedPage.tsx'), 'AccountDeletedPage'),
      },

      // 로그인이 필요한 화면: 홈(역할별 홈으로 보냄), 그리고 "샘플로 체험"으로 들어가는 샘플 시작 화면과
      // 지금까지 구현한 연습 화면
      {
        element: <ProtectedRoute />,
        children: [
          { index: true, element: <RoleHome /> },
          {
            path: PATHS.sample,
            ...lazyPage(() => import('../pages/SamplePage.tsx'), 'SamplePage'),
          },
          {
            path: PATHS.practice,
            ...lazyPage(() => import('../pages/PracticePage.tsx'), 'PracticePage'),
          },
          { path: PATHS.guide, ...lazyPage(() => import('../pages/GuidePage.tsx'), 'GuidePage') },
          {
            path: PATHS.recording,
            ...lazyPage(() => import('../pages/RecordingPage.tsx'), 'RecordingPage'),
          },
          {
            path: PATHS.stopped,
            ...lazyPage(() => import('../pages/StoppedPage.tsx'), 'StoppedPage'),
          },
          {
            path: PATHS.analyzing,
            ...lazyPage(() => import('../pages/AnalyzingPage.tsx'), 'AnalyzingPage'),
          },
          {
            path: PATHS.result,
            ...lazyPage(() => import('../pages/ResultPage.tsx'), 'ResultPage'),
          },
          {
            path: PATHS.compare,
            ...lazyPage(() => import('../pages/ComparePage.tsx'), 'ComparePage'),
          },
          { path: PATHS.graph, ...lazyPage(() => import('../pages/GraphPage.tsx'), 'GraphPage') },
          {
            path: PATHS.complete,
            ...lazyPage(() => import('../pages/CompletePage.tsx'), 'CompletePage'),
          },
        ],
      },

      // 개발 서버에서만 공통 컴포넌트 갤러리를 연다. 운영 빌드에서는 이 줄과 갤러리 코드가 제외된다.
      ...(import.meta.env.DEV
        ? [
            {
              path: '/dev/components',
              ...lazyPage(
                () => import('../pages/ComponentGalleryPage.tsx'),
                'ComponentGalleryPage',
              ),
            },
          ]
        : []),

      { path: '*', element: <NotFoundPage /> },
    ],
  },

  // 역할별 영역(시안 사용자 플로우): 치료사(데스크탑) · 부모(모바일) · 아이(아이패드).
  // 다른 역할이 주소로 들어오면 자기 역할의 홈으로 보냅니다.
  {
    element: <ProtectedRoute />,
    // 첫 화면의 코드를 내려받는 동안 보여 줍니다(최상위 경로마다 필요).
    HydrateFallback: LoadingState,
    children: [
      {
        element: <RoleRoute role="therapist" />,
        children: [
          {
            ...lazyPage(() => import('../layouts/TherapistLayout.tsx'), 'TherapistLayout'),
            children: therapistRoutes,
          },
        ],
      },
      {
        element: <RoleRoute role="parent" />,
        children: [
          {
            ...lazyPage(() => import('../layouts/ParentLayout.tsx'), 'ParentLayout'),
            children: parentRoutes,
          },
        ],
      },
      {
        element: <RoleRoute role="child" />,
        children: [
          {
            ...lazyPage(() => import('../layouts/KidLayout.tsx'), 'KidLayout'),
            children: [
              { path: PATHS.kidWelcome, ...lazyPage(() => import('../pages/DeviceConnectPage'), 'KidWelcomePage') },
              { path: PATHS.kidHome, ...lazyPage(() => import('../pages/kid/KidPractice'), 'KidHome') },
              { path: '/kid/practice/notice', ...lazyPage(() => import('../pages/kid/KidPractice'), 'KidNotice') },
              { path: '/kid/practice/word/:word', ...lazyPage(() => import('../pages/kid/KidPractice'), 'KidGuide') },
              { path: '/kid/practice/word/:word/guide', ...lazyPage(() => import('../pages/kid/KidPractice'), 'KidMouthGuide') },
              { path: '/kid/practice/assignment/:assignment/:word', ...lazyPage(() => import('../pages/kid/KidPractice'), 'KidAssignedGuide') },
              { path: '/kid/practice/assignment/:assignment/:word/guide', ...lazyPage(() => import('../pages/kid/KidPractice'), 'KidAssignedMouthGuide') },
              { path: '/kid/practice/recording', ...lazyPage(() => import('../pages/kid/KidPractice'), 'KidRecording') },
              { path: '/kid/practice/result', ...lazyPage(() => import('../pages/kid/KidPractice'), 'KidResult') },
              { path: '/kid/practice/finished', ...lazyPage(() => import('../pages/kid/KidPractice'), 'KidFinished') },
              { path: '/kid/practice/stopped', ...lazyPage(() => import('../pages/kid/KidPractice'), 'KidStopped') },
            ],
          },
        ],
      },
    ],
  },

  // 내 정보와 계정 관리(21~26)는 앱 헤더 + 왼쪽 계정 메뉴 틀을 씁니다.
  {
    element: <ProtectedRoute allowPendingConsent />,
    // 첫 화면의 코드를 내려받는 동안 보여 줍니다(최상위 경로마다 필요).
    HydrateFallback: LoadingState,
    children: [
      {
        ...lazyPage(() => import('../layouts/AccountLayout.tsx'), 'AccountLayout'),
        children: [
          {
            path: PATHS.account,
            ...lazyPage(() => import('../pages/AccountPage.tsx'), 'AccountPage'),
          },
          {
            path: PATHS.accountProfile,
            ...lazyPage(() => import('../pages/AccountProfilePage.tsx'), 'AccountProfilePage'),
          },
          {
            path: PATHS.accountPassword,
            ...lazyPage(() => import('../pages/AccountPasswordPage.tsx'), 'AccountPasswordPage'),
          },
          {
            path: PATHS.accountStatistics,
            ...lazyPage(
              () => import('../pages/AccountStatisticsPage.tsx'),
              'AccountStatisticsPage',
            ),
          },
          {
            path: PATHS.accountDelete,
            ...lazyPage(() => import('../pages/AccountDeletePage.tsx'), 'AccountDeletePage'),
          },
        ],
      },
    ],
  },

  // 로그인·회원가입·메일 인증(01~03)과 비밀번호 재설정은 앱 헤더 없이 브랜드 패널과 함께 보여 줍니다.
  {
    element: <AuthLayout />,
    // 첫 화면의 코드를 내려받는 동안 보여 줍니다(최상위 경로마다 필요).
    HydrateFallback: LoadingState,
    children: [
      { path: PATHS.familyInvitation, ...lazyPage(() => import('../pages/FamilyInvitationPage'), 'FamilyInvitationPage') },
      { path: PATHS.deviceConnect, ...lazyPage(() => import('../pages/DeviceConnectPage'), 'DeviceConnectPage') },
      ...[PATHS, FAMILY_AUTH].flatMap((paths) => [
        { path: paths.login, element: <LoginPage /> },
        { path: paths.signup, ...lazyPage(() => import('../pages/SignupPage.tsx'), 'SignupPage') },
        {
          path: paths.verifyEmail,
          ...lazyPage(() => import('../pages/VerifyEmailPage.tsx'), 'VerifyEmailPage'),
        },
        {
          path: paths.forgotPassword,
          ...lazyPage(() => import('../pages/ForgotPasswordPage.tsx'), 'ForgotPasswordPage'),
        },
        {
          path: paths.resetPassword,
          ...lazyPage(() => import('../pages/ResetPasswordPage.tsx'), 'ResetPasswordPage'),
        },
      ]),

      // 기관에도 가족에도 속하지 않은 로그인 계정이 기관 코드로 치료사 가입하는 화면(로그인 필요)
      {
        element: <ProtectedRoute />,
        children: [
          {
            path: PATHS.familyWait,
            ...lazyPage(() => import('../pages/FamilyWaitPage'), 'FamilyWaitPage'),
          },
          {
            path: PATHS.institutionJoin,
            ...lazyPage(() => import('../pages/InstitutionJoinPage.tsx'), 'InstitutionJoinPage'),
          },
        ],
      },

      // 약관이 바뀐 사용자가 로그인 직후 동의하는 화면(로그인 필요, 동의 전에도 들어올 수 있음)
      {
        element: <ProtectedRoute allowPendingConsent />,
        children: [
          {
            path: PATHS.consent,
            ...lazyPage(() => import('../pages/ConsentPage.tsx'), 'ConsentPage'),
          },
        ],
      },
    ],
  },
]

export const router = createBrowserRouter(routes)
