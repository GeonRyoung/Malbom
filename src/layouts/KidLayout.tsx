import { Link, Outlet } from 'react-router'
import decorPink from '../assets/kid/decor-pink.svg'
import decorSky from '../assets/kid/decor-sky.svg'
import decorSkySmall from '../assets/kid/decor-sky-small.svg'
import decorYellow from '../assets/kid/decor-yellow.svg'
import shieldSmallIcon from '../assets/icons/shield-small.svg'
import logoMark from '../assets/logo-mark.svg'
import { useAuth } from '../auth/useAuth.ts'
import { PATHS } from '../routes/paths.ts'
import { useViewportDevice } from '../styles/useViewportDevice.ts'
import { MAIN_ID, SkipLink } from '../components/SkipLink.tsx'
import './KidLayout.css'

/**
 * 아이 아이패드 틀(시안 11~19, 26~27, 30~33, 40, 48~49): 어른 메뉴가 없습니다. 위에 로고와 한 줄 소개, 아래에 안내를 항상 보여 주고,
 * 배경에는 연한 동그라미 장식이 깔립니다. 기준 화면은 1194×834이며, 이보다 큰 아이패드에서는 같은 비율로 키웁니다(styles/viewportScale.ts).
 * 아이 화면의 제목·버튼·숫자는 Jua 글꼴(--font-kid-*), 설명 글은 Noto Sans KR Medium을 씁니다.
 * 아이 기기로 연결돼 있으면 위쪽 오른쪽에 "OO 가족"이 보입니다.
 */
export function KidLayout() {
  useViewportDevice('tablet')
  const { deviceAlias } = useAuth()

  return (
    <div className="kid">
      <SkipLink />
      <div className="kid__decor" aria-hidden="true">
        <img className="kid__decor-item kid__decor-item--sky-small" src={decorSkySmall} alt="" />
        <img className="kid__decor-item kid__decor-item--sky" src={decorSky} alt="" />
        <img className="kid__decor-item kid__decor-item--yellow" src={decorYellow} alt="" />
        <img className="kid__decor-item kid__decor-item--pink" src={decorPink} alt="" />
      </div>

      <header className="kid__top">
        <Link to={PATHS.kidHome} className="kid__brand">
          <span className="kid__logo-mark">
            <img src={logoMark} alt="" width={60} height={60} />
          </span>
          <span className="kid__name">말봄</span>
        </Link>
        <p className="kid__tagline">눈으로 확인하는 한국어 발음 연습</p>
        {deviceAlias && (
          <p className="kid__account">
            <span className="kid__avatar" aria-hidden="true">
              {[...deviceAlias][0]}
            </span>
            {deviceAlias} 가족
          </p>
        )}
      </header>

      <main id={MAIN_ID} tabIndex={-1} className="kid__main">
        <Outlet />
      </main>

      <footer className="kid__notice">
        <img src={shieldSmallIcon} alt="" width={16} height={16} />
        <p>
          의료기기가 아니며 진단·치료에 사용할 수 없습니다 · 영상은 이 기기 안에서만 처리돼요 ·
          음성과 결과는 서버로 전송돼요
        </p>
      </footer>
    </div>
  )
}
