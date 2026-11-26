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
import { ProtectedRoute } from './ProtectedRoute.tsx'
import { kidRoutes, parentRoutes, therapistRoutes } from './roleRoutes.tsx'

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

  // 가족 계정 만들기(시안 08~10): 초대 메일 링크로 들어옵니다. 초대 확인과 수락은 로그인 없이 시작하고,
  // 동의(09)와 누가 쓰나요?(10)는 로그인한 보호자만 봅니다.
  {
    ...lazyPage(() => import('../layouts/FamilyLayout.tsx'), 'FamilyLayout'),
    // 첫 화면의 코드를 내려받는 동안 보여 줍니다(최상위 경로마다 필요).
    HydrateFallback: LoadingState,
    children: [
      {
        path: PATHS.familyJoin,
        ...lazyPage(() => import('../pages/family/FamilyJoinPage.tsx'), 'FamilyJoinPage'),
      },
      {
        element: <ProtectedRoute />,
        children: [
          {
            path: PATHS.familyConsent,
            ...lazyPage(() => import('../pages/family/FamilyConsentPage.tsx'), 'FamilyConsentPage'),
          },
          {
            path: PATHS.familyRole,
            ...lazyPage(() => import('../pages/family/FamilyRolePage.tsx'), 'FamilyRolePage'),
          },
        ],
      },
    ],
  },

  // 아이패드 연결(시안 48·49): 로그인하지 않은 아이패드에서 코드를 보여 주고 부모의 승인을 기다립니다.
  {
    ...lazyPage(() => import('../layouts/KidLayout.tsx'), 'KidLayout'),
    // 첫 화면의 코드를 내려받는 동안 보여 줍니다(최상위 경로마다 필요).
    HydrateFallback: LoadingState,
    children: [
      {
        path: PATHS.deviceConnect,
        ...lazyPage(() => import('../pages/device/DeviceConnectPage.tsx'), 'DeviceConnectPage'),
      },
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
            children: kidRoutes,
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
      { path: PATHS.login, element: <LoginPage /> },
      { path: PATHS.signup, ...lazyPage(() => import('../pages/SignupPage.tsx'), 'SignupPage') },
      {
        path: PATHS.verifyEmail,
        ...lazyPage(() => import('../pages/VerifyEmailPage.tsx'), 'VerifyEmailPage'),
      },
      {
        path: PATHS.forgotPassword,
        ...lazyPage(() => import('../pages/ForgotPasswordPage.tsx'), 'ForgotPasswordPage'),
      },
      {
        path: PATHS.resetPassword,
        ...lazyPage(() => import('../pages/ResetPasswordPage.tsx'), 'ResetPasswordPage'),
      },

      // 기관에도 가족에도 속하지 않은 로그인 계정이 기관 코드로 치료사 가입하는 화면(로그인 필요)
      {
        element: <ProtectedRoute />,
        children: [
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
