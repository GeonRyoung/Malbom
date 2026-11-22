import { createBrowserRouter, Navigate } from 'react-router'
import { AccountLayout } from '../layouts/AccountLayout.tsx'
import { AppLayout } from '../layouts/AppLayout.tsx'
import { AuthLayout } from '../layouts/AuthLayout.tsx'
import { AccountDeletedPage } from '../pages/AccountDeletedPage.tsx'
import { AccountDeletePage } from '../pages/AccountDeletePage.tsx'
import { AccountPage } from '../pages/AccountPage.tsx'
import { AccountPasswordPage } from '../pages/AccountPasswordPage.tsx'
import { AccountProfilePage } from '../pages/AccountProfilePage.tsx'
import { AccountStatisticsPage } from '../pages/AccountStatisticsPage.tsx'
import { PagePlaceholder } from '../components/PagePlaceholder.tsx'
import { AnalyzingPage } from '../pages/AnalyzingPage.tsx'
import { ComparePage } from '../pages/ComparePage.tsx'
import { CompletePage } from '../pages/CompletePage.tsx'
import { ConsentPage } from '../pages/ConsentPage.tsx'
import { ForgotPasswordPage } from '../pages/ForgotPasswordPage.tsx'
import { GraphPage } from '../pages/GraphPage.tsx'
import { GuidePage } from '../pages/GuidePage.tsx'
import { LoginPage } from '../pages/LoginPage.tsx'
import { NotFoundPage } from '../pages/NotFoundPage.tsx'
import { PracticePage } from '../pages/PracticePage.tsx'
import { RecordingPage } from '../pages/RecordingPage.tsx'
import { ResetPasswordPage } from '../pages/ResetPasswordPage.tsx'
import { ResultPage } from '../pages/ResultPage.tsx'
import { SamplePage } from '../pages/SamplePage.tsx'
import { SignupPage } from '../pages/SignupPage.tsx'
import { StoppedPage } from '../pages/StoppedPage.tsx'
import { VerifyEmailPage } from '../pages/VerifyEmailPage.tsx'
import { PATHS } from './paths.ts'
import { ProtectedRoute } from './ProtectedRoute.tsx'

export const router = createBrowserRouter([
  {
    path: PATHS.home,
    element: <AppLayout />,
    children: [
      { index: true, element: <Navigate to={PATHS.practice} replace /> },

      // 로그인 없이 접근할 수 있는 화면
      { path: PATHS.sample, element: <SamplePage /> },
      {
        path: PATHS.sampleResult,
        element: <PagePlaceholder screen="16" title="샘플 결과·피드백" />,
      },
      // 계정 삭제를 마친 뒤(이미 로그아웃된 상태)에 보는 화면
      { path: PATHS.accountDeleted, element: <AccountDeletedPage /> },

      // 약관이 바뀐 사용자가 동의하는 화면(로그인 필요, 동의 전에도 들어올 수 있음)
      {
        element: <ProtectedRoute allowPendingConsent />,
        children: [{ path: PATHS.consent, element: <ConsentPage /> }],
      },

      // 로그인이 필요한 연습 화면
      {
        element: <ProtectedRoute />,
        children: [
          { path: PATHS.practice, element: <PracticePage /> },
          { path: PATHS.guide, element: <GuidePage /> },
          { path: PATHS.recording, element: <RecordingPage /> },
          { path: PATHS.stopped, element: <StoppedPage /> },
          { path: PATHS.analyzing, element: <AnalyzingPage /> },
          { path: PATHS.result, element: <ResultPage /> },
          { path: PATHS.compare, element: <ComparePage /> },
          { path: PATHS.graph, element: <GraphPage /> },
          { path: PATHS.complete, element: <CompletePage /> },
        ],
      },

      // 개발 서버에서만 공통 컴포넌트 갤러리를 연다. 운영 빌드에서는 이 줄과 갤러리 코드가 제외된다.
      ...(import.meta.env.DEV
        ? [
            {
              path: '/dev/components',
              lazy: async () => ({
                Component: (await import('../pages/ComponentGalleryPage.tsx')).ComponentGalleryPage,
              }),
            },
          ]
        : []),

      { path: '*', element: <NotFoundPage /> },
    ],
  },

  // 내 정보와 계정 관리(21~26)는 앱 헤더 + 왼쪽 계정 메뉴 틀을 씁니다.
  {
    element: <ProtectedRoute allowPendingConsent />,
    children: [
      {
        element: <AccountLayout />,
        children: [
          { path: PATHS.account, element: <AccountPage /> },
          { path: PATHS.accountProfile, element: <AccountProfilePage /> },
          { path: PATHS.accountPassword, element: <AccountPasswordPage /> },
          { path: PATHS.accountStatistics, element: <AccountStatisticsPage /> },
          { path: PATHS.accountDelete, element: <AccountDeletePage /> },
        ],
      },
    ],
  },

  // 로그인·회원가입·메일 인증(01~03)과 비밀번호 재설정은 앱 헤더 없이 브랜드 패널과 함께 보여 줍니다.
  {
    element: <AuthLayout />,
    children: [
      { path: PATHS.login, element: <LoginPage /> },
      { path: PATHS.signup, element: <SignupPage /> },
      { path: PATHS.verifyEmail, element: <VerifyEmailPage /> },
      { path: PATHS.forgotPassword, element: <ForgotPasswordPage /> },
      { path: PATHS.resetPassword, element: <ResetPasswordPage /> },
    ],
  },
])
