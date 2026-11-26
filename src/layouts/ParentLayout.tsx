import type { CSSProperties } from 'react'
import { Link, NavLink, Outlet, useLocation, useMatch } from 'react-router'
import tabChartIcon from '../assets/icons/tab-chart.svg'
import tabChatIcon from '../assets/icons/tab-chat.svg'
import tabHomeIcon from '../assets/icons/tab-home.svg'
import tabSettingsIcon from '../assets/icons/tab-settings.svg'
import logoMark from '../assets/logo-mark.svg'
import { useRole } from '../roles/useRole.ts'
import { PATHS } from '../routes/paths.ts'
import { MAIN_ID, SkipLink } from '../components/SkipLink.tsx'
import './ParentLayout.css'

const TABS = [
  { to: PATHS.parentHome, label: '홈', icon: tabHomeIcon, end: true },
  { to: PATHS.parentStatistics, label: '통계', icon: tabChartIcon },
  { to: PATHS.parentFeedback, label: '피드백', icon: tabChatIcon },
  { to: PATHS.parentSettings, label: '설정', icon: tabSettingsIcon },
]

/** 설정 안쪽 화면(시안 50·51)은 위쪽 바와 아래 탭 없이 "‹ 설정" 링크만 있는 전체 화면입니다. */
const DETAIL_PATHS: string[] = [PATHS.parentDevice]

/**
 * 부모 모바일 틀(시안 20~25, 29, 41~46): 위에 로고와 연결된 아이 이름, 아래에 탭(홈·통계·피드백·설정).
 * 탭 아이콘은 시안의 아이콘 모양을 쓰고, 색은 선택 여부에 따라 글자색을 따릅니다.
 */
export function ParentLayout() {
  const { context } = useRole()
  const learner = context?.familyLearners[0]
  const { pathname } = useLocation()
  // 선물 화면(시안 41~46)은 위쪽 바 대신 "‹ 제목" 줄을 화면이 직접 그립니다. 승인·구매(41·42·45)는 아래 탭도 없는 전체 화면입니다.
  const gift = pathname.startsWith(PATHS.parentGifts)
  const giftDetail = pathname.startsWith(`${PATHS.parentGifts}/requests/`)
  const detail = DETAIL_PATHS.includes(pathname) || giftDetail
  // 연습 결과 상세(시안 29)는 위쪽 바 대신 "‹ 연습 결과" 줄을 화면이 직접 그리고, 아래 탭은 그대로 둡니다.
  const resultDetail = useMatch(PATHS.parentResultDetail) !== null

  return (
    <div className={detail ? 'parent parent--detail' : 'parent'}>
      <SkipLink />
      {!detail && !resultDetail && !gift && (
        <header className="parent__top">
          <Link to={PATHS.parentHome} className="parent__brand">
            <span className="parent__logo-mark">
              <img src={logoMark} alt="" width={41} height={41} />
            </span>
            <span className="parent__name">말봄</span>
          </Link>
          {learner && (
            <p className="parent__child">
              <span className="parent__child-avatar" aria-hidden="true">
                {[...learner.alias][0]}
              </span>
              {learner.alias}
            </p>
          )}
        </header>
      )}

      <main id={MAIN_ID} tabIndex={-1} className="parent__main">
        <Outlet />
      </main>

      {!detail && (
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
              <span
                className="parent__tab-icon"
                aria-hidden="true"
                style={{ '--icon': `url("${tab.icon}")` } as CSSProperties}
              />
              {tab.label}
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  )
}
