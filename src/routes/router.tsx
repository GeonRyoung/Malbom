import { createBrowserRouter, Navigate } from 'react-router'
import { AppLayout } from '../layouts/AppLayout.tsx'
import { AnalyzingPage } from '../pages/AnalyzingPage.tsx'
import { ComparePage } from '../pages/ComparePage.tsx'
import { CompletePage } from '../pages/CompletePage.tsx'
import { GraphPage } from '../pages/GraphPage.tsx'
import { GuidePage } from '../pages/GuidePage.tsx'
import { LoginPage } from '../pages/LoginPage.tsx'
import { NotFoundPage } from '../pages/NotFoundPage.tsx'
import { PracticePage } from '../pages/PracticePage.tsx'
import { RecordingPage } from '../pages/RecordingPage.tsx'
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
      { path: PATHS.login, element: <LoginPage /> },
      { path: PATHS.signup, element: <SignupPage /> },
      { path: PATHS.verifyEmail, element: <VerifyEmailPage /> },
      { path: PATHS.sample, element: <SamplePage /> },
      { path: PATHS.sampleResult, element: <ResultPage /> },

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

      { path: '*', element: <NotFoundPage /> },
    ],
  },
])
