import { Link, Outlet, useLocation } from 'react-router'
import { PATHS } from '../routes/paths.ts'
import './AppLayout.css'

export function AppLayout() {
  const { pathname } = useLocation()
  const isSample = pathname.startsWith(PATHS.sample)

  return (
    <>
      <header className="app-header">
        <Link to={PATHS.home} className="app-header__brand">
          말봄
        </Link>
        {/* 노출 화면 범위는 #3에서 확정합니다. 지금은 샘플 화면을 제외한 모든 화면에 둡니다. */}
        {!isSample && (
          <nav aria-label="보조 메뉴">
            <Link to={PATHS.sample}>샘플로 체험</Link>
          </nav>
        )}
      </header>
      <main className="app-main">
        <Outlet />
      </main>
    </>
  )
}
