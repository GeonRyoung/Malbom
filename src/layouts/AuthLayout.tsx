import { Outlet } from 'react-router'
import cameraIcon from '../assets/icons/camera.svg'
import handIcon from '../assets/icons/hand.svg'
import shieldIcon from '../assets/icons/shield.svg'
import logoMark from '../assets/logo-mark.svg'
import logoMarkHero from '../assets/logo-mark-hero.svg'
import { MAIN_ID, SkipLink } from '../components/SkipLink.tsx'
import { useFamilyEntry } from '../routes/familyEntry'
import './AuthLayout.css'

const POINTS = [
  { icon: handIcon, text: '손끝·거울로 확인하는 교정 팁' },
  { icon: cameraIcon, text: '입모양 추적으로 모양 비교' },
  { icon: shieldIcon, text: '기록은 내 계정에 안전하게 저장' },
]

/** 로그인·회원가입·메일 인증(Figma 01~03)이 함께 쓰는 화면: 왼쪽 브랜드 패널 + 오른쪽 폼. */
export function AuthLayout() {
  if (useFamilyEntry()) {
    return (
      <div className="family-auth">
        <SkipLink />
        <header className="family-auth__brand"><img src={logoMark} width={48} height={48} alt="" />말봄</header>
        <main id={MAIN_ID} tabIndex={-1} className="family-auth__main"><Outlet /></main>
      </div>
    )
  }
  return (
    <div className="auth">
      <SkipLink />
      <aside className="auth__brand">
        <div className="auth__logo">
          {/* 로고 SVG는 그림자까지 포함한 60×60 영역이라 44×44 자리에서 살짝 넘치게 놓습니다. */}
          <span className="auth__logo-mark">
            <img src={logoMark} alt="" width={60} height={60} />
          </span>
          <span className="auth__logo-name">말봄</span>
        </div>

        <div className="auth__hero" aria-hidden="true">
          <img src={logoMarkHero} alt="" width={132} height={132} />
        </div>

        <h2 className="auth__headline">
          소리 없이,
          <br />
          눈으로 확인하는 발음 연습
        </h2>
        <p className="auth__description">
          한 번 녹음하면 어떤 소리가 어떻게 들렸는지 색과 그래프, 입모양으로 알려줘요.
        </p>

        <ul className="auth__points">
          {POINTS.map((point) => (
            <li key={point.text}>
              <img src={point.icon} alt="" width={20} height={20} />
              {point.text}
            </li>
          ))}
        </ul>

        <p className="auth__notice">
          말봄은 연습을 돕는 보조 도구이며 의료기기가 아닙니다. 진단·치료에 사용할 수 없어요.
        </p>
      </aside>

      <main id={MAIN_ID} tabIndex={-1} className="auth__form-side">
        <Outlet />
      </main>
    </div>
  )
}
