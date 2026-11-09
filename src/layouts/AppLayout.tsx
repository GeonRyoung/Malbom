import { Outlet, useLocation } from 'react-router'
import { AppHeader } from '../components/AppHeader.tsx'
import { PATHS } from '../routes/paths.ts'
import './AppLayout.css'

export function AppLayout() {
  const { pathname } = useLocation()
  const isSample = pathname.startsWith(PATHS.sample)
  // 계정 삭제를 마친 화면(Figma 27)은 로그아웃된 상태라 로고만 보여 줍니다.
  const isDeleted = pathname === PATHS.accountDeleted

  return (
    <>
      {/* "샘플로 체험" 노출 화면 범위는 #3에서 확정합니다. 지금은 샘플 화면을 제외한 모든 화면에 둡니다. */}
      <AppHeader minimal={isDeleted} hideSample={isSample} />
      <main className="app-main">
        <Outlet />
      </main>
    </>
  )
}
