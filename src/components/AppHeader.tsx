import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { getHealth } from '../api/health.ts'
import { useAuth } from '../auth/useAuth.ts'
import logoMarkSmall from '../assets/logo-mark-small.svg'
import logoMark from '../assets/logo-mark.svg'
import { PATHS } from '../routes/paths.ts'
import { avatarInitial } from '../utils/user.ts'
import { ButtonLink } from './Button.tsx'
import './AppHeader.css'

interface AppHeaderProps {
  /** 로고만 보여 줍니다(약관 재동의·계정 삭제 완료처럼 메뉴가 없는 화면). */
  minimal?: boolean
  /** "샘플로 체험" 버튼을 숨깁니다(이미 샘플 체험 화면 안). */
  hideSample?: boolean
}

type ModelStatus = 'checking' | 'ready' | 'preparing'

/** Figma 앱 헤더: 로고·서비스 이름, 분석 모델 상태, 샘플 체험, 계정. */
export function AppHeader({ minimal = false, hideSample = false }: AppHeaderProps) {
  const { user } = useAuth()
  const [status, setStatus] = useState<ModelStatus>('checking')

  // 서비스가 요청을 받을 준비가 됐는지(getHealth)로 "분석 모델 준비됨"을 보여 줍니다.
  useEffect(() => {
    if (minimal) return
    const controller = new AbortController()
    getHealth(controller.signal)
      .then(() => setStatus('ready'))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setStatus('preparing')
      })
    return () => controller.abort()
  }, [minimal])

  return (
    <header className="app-header">
      <Link
        to={PATHS.home}
        className={minimal ? 'app-header__brand app-header__brand--small' : 'app-header__brand'}
      >
        {/* 로고 SVG는 그림자까지 포함한 영역이라 자리(44×44, 작은 로고는 36×36)에서 살짝 넘치게 놓습니다. */}
        <span className="app-header__logo-mark">
          {minimal ? (
            <img src={logoMarkSmall} alt="" width={52} height={52} />
          ) : (
            <img src={logoMark} alt="" width={60} height={60} />
          )}
        </span>
        <span className="app-header__name">말봄</span>
      </Link>
      {!minimal && (
        <>
          <p className="app-header__tagline">눈으로 확인하는 한국어 발음 연습</p>
          <div className="app-header__spacer" />
          {status !== 'checking' && (
            <p
              className={
                status === 'ready'
                  ? 'app-header__model'
                  : 'app-header__model app-header__model--preparing'
              }
              role="status"
            >
              <span className="app-header__dot" aria-hidden="true" />
              {status === 'ready' ? '분석 모델 준비됨' : '분석 모델 준비 중'}
            </p>
          )}
          {user && !hideSample && (
            <ButtonLink to={PATHS.sample} className="app-header__sample">
              샘플로 체험
            </ButtonLink>
          )}
          {user && (
            <Link to={PATHS.account} className="app-header__account">
              <span className="app-header__avatar" aria-hidden="true">
                {avatarInitial(user.displayName)}
              </span>
              {user.displayName}님
            </Link>
          )}
        </>
      )}
    </header>
  )
}
