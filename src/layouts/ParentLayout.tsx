import { useRole } from '../roles/useRole'
import {mobilePreview as mobile} from '../pages/parent/MobilePage'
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
  const alias = useRole().context?.familyLearners[0]?.alias
  return (
    <div className={mobile ? "parent mb" : "parent"}>
      <SkipLink />
      <header className="parent__top">
        <Link to={PATHS.parentHome} className="parent__brand">
          <span className="parent__logo-mark">
            <img src={logoMark} alt="" width={60} height={60} />
          </span>
          <span className="parent__name">말봄</span>
        </Link>
      {mobile && alias && <span className="family"><b>{alias.slice(0,1)}</b> {alias} · 보호자</span>}
      </header>

      <main id={MAIN_ID} tabIndex={-1} className="parent__main">
        <Outlet />
      </main>

      <nav className="parent__tabs" aria-label="부모 메뉴">
        {TABS.map((tab,i) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.end}
            className={({ isActive }) =>
              isActive ? 'parent__tab parent__tab--active' : 'parent__tab'
            }
          >
            {mobile && <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={['M3 10l9-7 9 7v11h-6v-7H9v7H3z','M3 3v17h18M6 14l5-5 4 3 5-7','M3 4h18v13H9l-6 4z','M3 6h7m5 0h6M3 12h12m4 0h2M3 18h2m5 0h11M10 3v6m5 0v6M6 15v6'][i]}/></svg>}{tab.label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
