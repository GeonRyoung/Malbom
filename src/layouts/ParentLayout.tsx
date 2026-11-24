import { Link, NavLink, Outlet } from 'react-router'
import logoMark from '../assets/logo-mark.svg'
import { PATHS } from '../routes/paths.ts'
import { MAIN_ID, SkipLink } from '../components/SkipLink.tsx'
import './ParentLayout.css'

const TABS = [
  { to: PATHS.parentHome, label: '홈', end: true },
  { to: PATHS.parentStatistics, label: '통계' },
  { to: PATHS.parentFeedback, label: '피드백' },
  { to: PATHS.parentSettings, label: '설정' },
]

/** 부모 모바일 틀(시안 20~25, 29, 41~46): 위에 로고, 아래에 탭(홈·통계·피드백·설정). */
export function ParentLayout() {
  return (
    <div className="parent">
      <SkipLink />
      <header className="parent__top">
        <Link to={PATHS.parentHome} className="parent__brand">
          <span className="parent__logo-mark">
            <img src={logoMark} alt="" width={60} height={60} />
          </span>
          <span className="parent__name">말봄</span>
        </Link>
      </header>

      <main id={MAIN_ID} tabIndex={-1} className="parent__main">
        <Outlet />
      </main>

      <nav className="parent__tabs" aria-label="부모 메뉴">
        {TABS.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.end}
            className={({ isActive }) =>
              isActive ? 'parent__tab parent__tab--active' : 'parent__tab'
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
