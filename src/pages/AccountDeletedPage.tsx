import { useEffect } from 'react'
import { useLocation } from 'react-router'
import checkCircleIcon from '../assets/icons/check-circle.svg'
import { useAuth } from '../auth/useAuth.ts'
import { ButtonLink } from '../components/Button.tsx'
import { PATHS } from '../routes/paths.ts'
import './AccountDeletedPage.css'

/** 계정 삭제 확인(26)이 완료 화면(27)에 넘기는 값. */
export interface AccountDeletedState {
  accountDeleted: true
}

/** Figma 27 · 계정 삭제 완료. 서버가 이미 세션을 끝냈으니 누구나 볼 수 있는 화면입니다. */
export function AccountDeletedPage() {
  const { clearSession } = useAuth()
  const location = useLocation()
  const justDeleted = Boolean(
    (location.state as { accountDeleted?: unknown } | null)?.accountDeleted,
  )

  // 방금 삭제한 경우에만, 로그아웃 요청 없이 이 브라우저의 로그인 상태를 지웁니다.
  useEffect(() => {
    if (justDeleted) clearSession()
  }, [justDeleted, clearSession])

  return (
    <section className="account-deleted">
      <div className="account-deleted__badge" aria-hidden="true">
        <img src={checkCircleIcon} alt="" width={36} height={36} />
      </div>
      <h1 className="account-deleted__title">계정을 삭제했어요</h1>
      <p className="account-deleted__lead">
        그동안 말봄을 이용해 주셔서 고마워요.
        <br />
        같은 이메일로 언제든 다시 가입할 수 있어요.
      </p>
      <ButtonLink to={PATHS.login} replace fullWidth>
        처음으로
      </ButtonLink>
    </section>
  )
}
