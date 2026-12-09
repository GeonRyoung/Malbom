import { Outlet, useLocation } from 'react-router'
import { AppFooter } from '../components/AppFooter.tsx'
import { AppHeader } from '../components/AppHeader.tsx'
import { PATHS } from '../routes/paths.ts'
import { MAIN_ID, SkipLink } from '../components/SkipLink.tsx'
import './AppLayout.css'

export function AppLayout() {
  const { pathname } = useLocation()
  // 계정 삭제를 마친 화면(Figma 27)은 로고만 보여 주고 푸터도 없습니다.
  const isDeleted = pathname === PATHS.accountDeleted

  return (
    <div className="app-shell">
      <SkipLink />
      <AppHeader minimal={isDeleted} />
      <main id={MAIN_ID} tabIndex={-1} className="app-main">
        <Outlet />
      </main>
      {!isDeleted && <AppFooter />}
    </div>
  )
}
