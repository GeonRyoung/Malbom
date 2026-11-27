import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { getInstitutionSubscription } from '../api/institution.ts'
import logoMark from '../assets/logo-mark.svg'
import { useAuth } from '../auth/useAuth.ts'
import { useLoad } from '../hooks/useLoad.ts'
import { useInstitution } from '../roles/useInstitution.ts'
import { PATHS } from '../routes/paths.ts'
import { avatarInitial } from '../utils/user.ts'
import { MAIN_ID, SkipLink } from '../components/SkipLink.tsx'
import { TherapistNavIcon, type TherapistNavIconName } from './TherapistNavIcon.tsx'
import type { TherapistContext } from './useTherapistContext.ts'
import './TherapistLayout.css'

/**
 * 과제 배정·결과·피드백은 이용자 한 명의 화면이라 따로 메뉴를 두지 않고 "이용자" 아래에 둡니다.
 * 그 화면들에서도 "이용자" 메뉴가 켜져 있도록 함께 보는 경로를 적어 둡니다.
 */
const NAV_ITEMS: {
  to: string
  label: string
  icon: TherapistNavIconName
  end?: boolean
  also?: string[]
}[] = [
  { to: PATHS.therapistHome, label: '대시보드', icon: 'dashboard', end: true },
  {
    to: PATHS.therapistUsers,
    label: '이용자',
    icon: 'users',
    also: [PATHS.therapistAssignments, PATHS.therapistResults],
  },
  { to: PATHS.therapistStatistics, label: '학습 통계', icon: 'chart' },
  { to: PATHS.therapistReports, label: '결과 보고서', icon: 'report' },
  { to: PATHS.therapistSubscription, label: '구독·이용자 관리', icon: 'subscription' },
]

/**
 * 치료사 데스크탑 틀(시안 02~07, 55~56): 왼쪽 메뉴 + 왼쪽 아래 내 이름 + 내용.
 * 메뉴 위에는 기관 이름과, 기관 관리자에게는 이용자 수·한도를 보여 줍니다.
 */
export function TherapistLayout() {
  const { user } = useAuth()
  const institution = useInstitution()
  const { pathname } = useLocation()

  // 요금제·이용자 수는 기관 관리자만 받을 수 있습니다. 불러오지 못해도 화면은 쓸 수 있어서 값이 없는 것으로 둡니다.
  const { load: subscriptionLoad } = useLoad(
    async (signal) =>
      institution?.canManage
        ? getInstitutionSubscription(institution.institutionId, signal).catch(() => null)
        : null,
    [institution?.institutionId, institution?.canManage],
  )
  const subscription = subscriptionLoad.status === 'ready' ? subscriptionLoad.data : null
  const seats = subscription
    ? `이용자 ${subscription.seatsUsed}${
        subscription.seatsIncluded === null ? '' : ` / ${subscription.seatsIncluded}`
      }명`
    : null

  return (
    <div className="therapist">
      <SkipLink />
      <aside className="therapist__side">
        <Link to={PATHS.therapistHome} className="therapist__brand">
          {/* 로고 SVG는 그림자까지 포함한 영역이라 자리(44×44)에서 살짝 넘치게 놓습니다. */}
          <span className="therapist__logo-mark">
            <img src={logoMark} alt="" width={60} height={60} />
          </span>
          <span className="therapist__name">말봄</span>
        </Link>

        {institution ? (
          <div className="therapist__org-box">
            <p className="therapist__org-name">{institution.name}</p>
            {seats && <p className="therapist__org-seats">{seats}</p>}
          </div>
        ) : (
          <p className="therapist__org">기관 관리</p>
        )}

        <nav className="therapist__nav" aria-label="치료사 메뉴">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                isActive || item.also?.some((path) => pathname.startsWith(path))
                  ? 'therapist__item therapist__item--active'
                  : 'therapist__item'
              }
            >
              <TherapistNavIcon name={item.icon} />
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="therapist__spacer" />

        {user && (
          <NavLink to={PATHS.therapistAccount} className="therapist__me" aria-label="내 정보">
            <span className="therapist__avatar" aria-hidden="true">
              {avatarInitial(user.displayName)}
            </span>
            <span className="therapist__me-text">
              <span className="therapist__me-name">{user.displayName}</span>
              <span className="therapist__me-role">담당 치료사</span>
            </span>
          </NavLink>
        )}
      </aside>

      <main id={MAIN_ID} tabIndex={-1} className="therapist__main">
        <Outlet context={{ subscription } satisfies TherapistContext} />
      </main>
    </div>
  )
}
