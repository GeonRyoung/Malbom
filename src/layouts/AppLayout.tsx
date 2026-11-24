import { Outlet, useLocation } from 'react-router'
import { AppFooter } from '../components/AppFooter.tsx'
import { AppHeader } from '../components/AppHeader.tsx'
import { PATHS } from '../routes/paths.ts'
import { MAIN_ID, SkipLink } from '../components/SkipLink.tsx'
import './AppLayout.css'

export function AppLayout() {
  const { pathname } = useLocation()
  // 연습 화면(Figma 04~15)은 가운데 몰린 폭이 아니라 화면 전체 폭을 씁니다.
  const isPractice = pathname.startsWith(PATHS.practice)
  // 계정 삭제를 마친 화면(Figma 27)과 약관 재동의 화면(25)은 로고만 보여 주고 푸터도 없습니다.
  const isDeleted = pathname === PATHS.accountDeleted || pathname === PATHS.consent

  return (
    <div className="app-shell">
      <SkipLink />
      {/* "샘플로 체험"은 로그인한 사용자에게 모든 화면에서 보입니다(로그인 전에는 숨김). */}
      <AppHeader minimal={isDeleted} />
      <main
        id={MAIN_ID}
        tabIndex={-1}
        className={isPractice ? 'app-main app-main--wide' : 'app-main'}
      >
        <Outlet />
      </main>
      {!isDeleted && <AppFooter />}
    </div>
  )
}
