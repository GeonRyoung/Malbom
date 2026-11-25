import { Outlet } from 'react-router'
import logoMark from '../assets/logo-mark.svg'
import { MAIN_ID, SkipLink } from '../components/SkipLink.tsx'
import './FamilyLayout.css'

/** 가족 계정 만들기(시안 08~10)의 모바일 틀: 위에 로고, 가운데 좁은 한 칸. 큰 화면에서도 휴대폰 폭으로 보여 줍니다. */
export function FamilyLayout() {
  return (
    <div className="family">
      <SkipLink />
      <div className="family__frame">
        <header className="family__top">
          <span className="family__logo">
            <img src={logoMark} alt="" width={60} height={60} />
          </span>
          <span className="family__name">말봄</span>
        </header>
        <main id={MAIN_ID} tabIndex={-1} className="family__main">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
