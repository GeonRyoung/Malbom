import { useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { deleteAccount } from '../api/account.ts'
import { ApiError } from '../api/client.ts'
import warningIcon from '../assets/icons/warning-triangle.svg'
import xSubIcon from '../assets/icons/x-sub.svg'
import { Button, ButtonLink } from '../components/Button.tsx'
import { Checkbox } from '../components/Checkbox.tsx'
import { TextField } from '../components/TextField.tsx'
import { PATHS } from '../routes/paths.ts'
import type { AccountDeletedState } from './AccountDeletedPage.tsx'
import './AccountForm.css'

// 연습 기록 수(Figma의 "시도 27회, 연습한 단어 14개")는 전체 기간 통계 조회 범위가 계약에 없어 넣지 않았습니다.
const LOSSES = ['연습 기록과 학습 통계', '프로필과 계정 정보 (이름, 이메일)', '약관 동의 내역']

const GENERIC_ERROR = '계정을 삭제하지 못했어요. 잠시 후 다시 시도해 주세요.'

/** Figma 26 · 계정 삭제 확인: 되돌릴 수 없음을 알리고 현재 비밀번호로 본인 확인 후 삭제합니다. */
export function AccountDeletePage({ accountPath = PATHS.account }: { accountPath?: string }) {
  const navigate = useNavigate()
  const passwordRef = useRef<HTMLInputElement>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [password, setPassword] = useState('')
  const [confirmError, setConfirmError] = useState<string>()
  const [passwordError, setPasswordError] = useState<string>()
  const [formError, setFormError] = useState<string>()
  const [submitting, setSubmitting] = useState(false)

  function handleSubmitError(error: unknown) {
    if (!(error instanceof ApiError)) {
      setFormError(GENERIC_ERROR)
      return
    }
    switch (error.code) {
      case 'CURRENT_PASSWORD_INVALID':
        // 현재 비밀번호가 맞지 않음(403)
        setPasswordError('현재 비밀번호가 맞지 않아요.')
        setPassword('')
        passwordRef.current?.focus()
        return
      case 'VALIDATION_ERROR':
        setPasswordError(error.errors[0]?.reason ?? '비밀번호를 확인해 주세요.')
        setPassword('')
        passwordRef.current?.focus()
        return
      case 'RATE_LIMITED':
        setFormError(
          error.retryAfter ? `${error.message} (${error.retryAfter}초 뒤)` : error.message,
        )
        return
      case 'NETWORK_ERROR':
      case 'SERVICE_UNAVAILABLE':
      case 'INVALID_RESPONSE':
        setFormError(error.message)
        return
      default:
        setFormError(GENERIC_ERROR)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return

    setFormError(undefined)
    setConfirmError(confirmed ? undefined : '삭제되는 내용을 확인해 주세요.')
    setPasswordError(password ? undefined : '비밀번호를 입력해 주세요.')
    if (!confirmed) return
    if (!password) {
      passwordRef.current?.focus()
      return
    }

    setSubmitting(true)
    try {
      await deleteAccount(password)
      // 로그인 상태는 완료 화면(27)이 정리합니다. 여기서 지우면 보호 라우트가 먼저 로그인 화면으로 보냅니다.
      const state: AccountDeletedState = { accountDeleted: true }
      navigate(PATHS.accountDeleted, { replace: true, state })
    } catch (error) {
      handleSubmitError(error)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="account-panel account-panel--tight account-panel--wide">
      <h1 className="account-panel__title">계정 삭제</h1>

      <div className="account-warning">
        <img src={warningIcon} alt="" width={24} height={24} />
        <div>
          <p className="account-warning__title">삭제하면 되돌릴 수 없어요</p>
          <p className="account-warning__text">삭제한 계정과 기록은 복구할 수 없어요.</p>
        </div>
      </div>

      <p className="account-panel__subtitle">이런 정보가 삭제돼요</p>
      <ul className="account-loss">
        {LOSSES.map((loss) => (
          <li key={loss}>
            <img src={xSubIcon} alt="" width={16} height={16} />
            {loss}
          </li>
        ))}
      </ul>

      <form
        className="account-panel__form"
        noValidate
        onSubmit={handleSubmit}
        aria-busy={submitting}
      >
        <div className="account-panel__fields">
          {formError && (
            <p className="account-panel__alert" role="alert">
              {formError}
            </p>
          )}

          <div>
            <Checkbox
              label="위 내용을 확인했어요"
              checked={confirmed}
              onChange={(event) => {
                setConfirmed(event.target.checked)
                setConfirmError(undefined)
              }}
              aria-invalid={confirmError ? true : undefined}
            />
            {confirmError && (
              <p className="account-panel__alert" role="alert">
                {confirmError}
              </p>
            )}
          </div>

          <TextField
            ref={passwordRef}
            label="비밀번호 확인"
            type="password"
            name="currentPassword"
            autoComplete="current-password"
            helper="본인 확인을 위해 현재 비밀번호를 입력해 주세요."
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            error={passwordError}
          />
        </div>

        <div className="account-panel__buttons">
          <ButtonLink to={accountPath} variant="secondary">
            취소
          </ButtonLink>
          <Button type="submit" className="account-panel__danger" disabled={submitting}>
            {submitting ? '삭제하는 중…' : '계정 영구 삭제'}
          </Button>
        </div>
      </form>
    </section>
  )
}
