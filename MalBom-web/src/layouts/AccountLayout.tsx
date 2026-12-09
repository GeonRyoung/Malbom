import { NavLink, Navigate, Outlet, useNavigate } from 'react-router'
import checkOkIcon from '../assets/icons/check-ok.svg'
import chevronRightIcon from '../assets/icons/chevron-right.svg'
import navUserActiveIcon from '../assets/icons/nav-user-active.svg'
import navUserIcon from '../assets/icons/nav-user.svg'
import navChartActiveIcon from '../assets/icons/nav-chart-active.svg'
import navChartIcon from '../assets/icons/nav-chart.svg'
import navLockActiveIcon from '../assets/icons/nav-lock-active.svg'
import navLockIcon from '../assets/icons/nav-lock.svg'
import navLogoutIcon from '../assets/icons/nav-logout.svg'
import navTrashIcon from '../assets/icons/nav-trash.svg'
import { useAuth } from '../auth/useAuth.ts'
import { AppFooter } from '../components/AppFooter.tsx'
import { AppHeader } from '../components/AppHeader.tsx'
import { PATHS } from '../routes/paths.ts'
import { avatarInitial } from '../utils/user.ts'
import { MAIN_ID, SkipLink } from '../components/SkipLink.tsx'
import './AccountLayout.css'

/** Figma 21~26 · 내 정보와 계정 관리 화면이 함께 쓰는 틀: 헤더 + 왼쪽 계정 메뉴 + 내용 + 푸터. */
export function AccountLayout() {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()

  // 보호 라우트 안에서만 쓰지만, 사용자 정보가 없으면 그릴 것이 없습니다.
  if (!user) return <Navigate to={PATHS.login} replace />

  async function handleSignOut() {
    await signOut()
    navigate(PATHS.login, { replace: true })
  }

  return (
    <div className="account-shell">
      <SkipLink />
      <AppHeader />

      <div className="account">
        <nav className="account-nav" aria-label="계정 메뉴">
          <div className="account-nav__profile">
            <span className="account-nav__avatar" aria-hidden="true">
              {avatarInitial(user.displayName)}
            </span>
            <p className="account-nav__name">{user.displayName}</p>
            <p className="account-nav__email">{user.email}</p>
            <p className="account-badge">
              <img src={checkOkIcon} alt="" width={14} height={14} />
              메일 인증 완료
            </p>
          </div>

          <NavLink to={PATHS.accountProfile} className="account-nav__item">
            {({ isActive }) => (
              <>
                <img
                  src={isActive ? navUserActiveIcon : navUserIcon}
                  alt=""
                  width={20}
                  height={20}
                />
                <span>프로필 수정</span>
                <img src={chevronRightIcon} alt="" width={16} height={16} />
              </>
            )}
          </NavLink>
          <NavLink to={PATHS.accountPassword} className="account-nav__item">
            {({ isActive }) => (
              <>
                <img
                  src={isActive ? navLockActiveIcon : navLockIcon}
                  alt=""
                  width={20}
                  height={20}
                />
                <span>비밀번호 변경</span>
                <img src={chevronRightIcon} alt="" width={16} height={16} />
              </>
            )}
          </NavLink>
          <NavLink to={PATHS.accountStatistics} className="account-nav__item">
            {({ isActive }) => (
              <>
                <img
                  src={isActive ? navChartActiveIcon : navChartIcon}
                  alt=""
                  width={20}
                  height={20}
                />
                <span>학습 통계</span>
                <img src={chevronRightIcon} alt="" width={16} height={16} />
              </>
            )}
          </NavLink>
          <button type="button" className="account-nav__item" onClick={handleSignOut}>
            <img src={navLogoutIcon} alt="" width={20} height={20} />
            <span>로그아웃</span>
            <img src={chevronRightIcon} alt="" width={16} height={16} />
          </button>

          <hr className="account-nav__divider" />

          <NavLink to={PATHS.accountDelete} className="account-nav__item account-nav__item--danger">
            <img src={navTrashIcon} alt="" width={20} height={20} />
            <span>계정 삭제</span>
          </NavLink>
        </nav>

        <main id={MAIN_ID} tabIndex={-1} className="account__content">
          <Outlet />
        </main>
      </div>

      <AppFooter />
    </div>
  )
}
