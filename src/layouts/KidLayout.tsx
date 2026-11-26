import { Link, Outlet, useLocation } from 'react-router'
import shieldSmallIcon from '../assets/icons/shield-small.svg'
import logoMark from '../assets/logo-mark.svg'
import { PATHS } from '../routes/paths.ts'
import { useViewportDevice } from '../styles/useViewportDevice.ts'
import { MAIN_ID, SkipLink } from '../components/SkipLink.tsx'
import './KidLayout.css'

/**
 * 아이 아이패드 틀(시안 11~19, 26~27, 30~33, 40): 어른 메뉴가 없습니다. 위에 로고, 아래에 안내를 항상 보여 줍니다.
 * 기준 화면은 1194×834이며, 이보다 큰 아이패드에서는 같은 비율로 키웁니다(styles/viewportScale.ts).
 * 아이용 색상·글꼴·말봄이 마스코트는 UI 키트(components/Mascot·Sticker·RevealCover, tokens.css의 --kid-*)를 각 화면에서 입힙니다.
 */
export function KidLayout() {
  useViewportDevice('tablet')
  const { pathname } = useLocation()
  const inSession = ['recording', 'result'].includes(pathname.split('/').filter(Boolean).at(-1) ?? '')
  const brand = (
    <>
          <span className="kid__logo-mark">
            <img src={logoMark} alt="" width={60} height={60} />
          </span>
          <span className="kid__name">말봄</span>
    </>
  )

  return (
    <div className="kid">
      <SkipLink />
      <header className="kid__top">
        {inSession ? <span className="kid__brand">{brand}</span> : <Link to={PATHS.kidHome} className="kid__brand">{brand}</Link>}
        <p className="kid__tagline">눈으로 확인하는 한국어 발음 연습</p>
      </header>

      <main id={MAIN_ID} tabIndex={-1} className="kid__main">
        <Outlet />
      </main>

      <footer className="kid__notice">
        <img src={shieldSmallIcon} alt="" width={16} height={16} />
        <p>
          의료기기가 아니며 진단·치료에 사용할 수 없습니다 · 영상은 이 기기 안에서만 처리돼요 ·
          보호자가 음성 검토에 동의하면 담당 치료사가 녹음을 들을 수 있어요
        </p>
      </footer>
    </div>
  )
}
