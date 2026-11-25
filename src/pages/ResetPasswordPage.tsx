import { useRef, useState, type FormEvent } from 'react'
import { Navigate } from 'react-router'
import { ApiError } from '../api/client.ts'
import { confirmPasswordReset } from '../api/passwordReset.ts'
import alertWeakIcon from '../assets/icons/alert-weak.svg'
import checkCircleIcon from '../assets/icons/check-circle.svg'
import checkSmallIcon from '../assets/icons/check-small.svg'
import { useAuth } from '../auth/useAuth.ts'
import { Button, ButtonLink } from '../components/Button.tsx'
import { TextField } from '../components/TextField.tsx'
import { useFragmentToken } from '../hooks/useFragmentToken.ts'
import { useAuthPaths } from '../routes/familyEntry'
import { PATHS } from '../routes/paths.ts'
import './PasswordResetPage.css'

// 백엔드(MalBom-was) 계약: 새 비밀번호 15~128자, 기존 비밀번호와 달라야 함.
// Figma 19의 "8자 이상, 영문과 숫자 포함"은 백엔드 규칙에 맞춰 바꿨습니다.
const PASSWORD_MIN = 15
const PASSWORD_MAX = 128

const GENERIC_ERROR = '비밀번호를 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.'

/** 한글처럼 두 글자 이상으로 세어지는 문자도 서버와 같은 기준(글자 수)으로 셉니다. */
function countChars(value: string) {
  return [...value].length
}

/** Figma 19(새 비밀번호) → 20(완료) / 28(링크 만료): 메일 링크(`/reset-password#token=...`)로 들어옵니다. */
export function ResetPasswordPage() {
  const { status } = useAuth()
  // 토큰은 메모리(이 상태)에만 둡니다. 화면이 열리면 주소에서는 지웁니다.
  const [link, rejectLink] = useFragmentToken()
  // 비밀번호를 바꾸는 데 쓴 토큰. 같은 탭에서 새 링크를 열면 다른 토큰이라 폼이 다시 보입니다.
  const [doneToken, setDoneToken] = useState<string>()

  // 이미 로그인한 사용자는 재설정이 필요 없습니다.
  if (status === 'authenticated') {
    return <Navigate to={PATHS.home} replace />
  }

  if (link.status === 'valid' && link.token === doneToken) return <DoneScreen />
  if (link.status === 'valid') {
    return (
      <NewPasswordForm
        token={link.token}
        onTokenRejected={rejectLink}
        onDone={() => setDoneToken(link.token)}
      />
    )
  }
  return <ExpiredScreen />
}

/** Figma 20 · 비밀번호 재설정 완료. 자동 로그인은 하지 않고, 서버가 모든 기기의 세션을 끝냅니다. */
function DoneScreen() {
  const paths = useAuthPaths()
  return (
    <section className="reset-notice">
      <div className="reset-notice__badge reset-notice__badge--ok" aria-hidden="true">
        <img src={checkCircleIcon} alt="" width={36} height={36} />
      </div>
      <h1 className="reset__title">비밀번호를 바꿨어요</h1>
      <p className="reset__lead">
        새 비밀번호로 로그인해 주세요.
        <br />
        보안을 위해 다른 기기에서는 로그아웃돼요.
      </p>
      <ButtonLink to={paths.login} replace fullWidth>
        로그인하기
      </ButtonLink>
    </section>
  )
}

/** Figma 28 · 재설정 링크 만료. 링크가 없거나 올바르지 않은 경우에도 새 링크를 받도록 안내합니다. */
function ExpiredScreen() {
  const paths = useAuthPaths()
  return (
    <section className="reset-notice">
      <div className="reset-notice__badge reset-notice__badge--weak" aria-hidden="true">
        <img src={alertWeakIcon} alt="" width={36} height={36} />
      </div>
      <h1 className="reset__title">재설정 링크가 만료됐어요</h1>
      <p className="reset__lead">
        보안을 위해 링크는 일정 시간 동안만 쓸 수 있어요.
        <br />
        이미 사용한 링크도 다시 쓸 수 없어요. 새 링크를 받아 주세요.
      </p>
      <ButtonLink to={paths.forgotPassword} fullWidth>
        재설정 메일 다시 받기
      </ButtonLink>
      <ButtonLink to={paths.login} variant="secondary" fullWidth>
        로그인으로
      </ButtonLink>
    </section>
  )
}

function NewPasswordForm({
  token,
  onTokenRejected,
  onDone,
}: {
  token: string
  onTokenRejected: () => void
  onDone: () => void
}) {
  const passwordRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLInputElement>(null)
  const [password, setPassword] = useState('')
  const [passwordConfirm, setPasswordConfirm] = useState('')
  const [passwordError, setPasswordError] = useState<string>()
  const [confirmError, setConfirmError] = useState<string>()
  const [formError, setFormError] = useState<string>()
  const [submitting, setSubmitting] = useState(false)

  // 입력하는 동안 규칙을 만족하는지 체크리스트로 보여 줍니다.
  const length = countChars(password)
  const lengthMet = length >= PASSWORD_MIN && length <= PASSWORD_MAX
  const matchMet = passwordConfirm !== '' && password === passwordConfirm

  function validate(): boolean {
    let passwordProblem: string | undefined
    if (!password) passwordProblem = '새 비밀번호를 입력해 주세요.'
    else if (length < PASSWORD_MIN) {
      passwordProblem = `비밀번호는 ${PASSWORD_MIN}자 이상으로 입력해 주세요.`
    } else if (length > PASSWORD_MAX) {
      passwordProblem = `비밀번호는 ${PASSWORD_MAX}자 이하로 입력해 주세요.`
    }

    let confirmProblem: string | undefined
    if (!passwordConfirm) confirmProblem = '비밀번호를 한 번 더 입력해 주세요.'
    else if (password !== passwordConfirm) confirmProblem = '두 비밀번호가 서로 달라요.'

    setPasswordError(passwordProblem)
    setConfirmError(confirmProblem)
    if (passwordProblem) passwordRef.current?.focus()
    else if (confirmProblem) confirmRef.current?.focus()
    return !passwordProblem && !confirmProblem
  }

  function handleSubmitError(error: unknown) {
    if (!(error instanceof ApiError)) {
      setFormError(GENERIC_ERROR)
      return
    }
    switch (error.code) {
      case 'INVALID_OR_EXPIRED_TOKEN':
        // 한 번 거절된 링크는 다시 쓸 수 없으니 만료 안내(28)로 바꿉니다.
        onTokenRejected()
        return
      case 'PASSWORD_NOT_ALLOWED':
        // 기존 비밀번호와 같거나 사용할 수 없는 비밀번호(차단 목록)
        setPasswordError(error.message)
        setPassword('')
        setPasswordConfirm('')
        passwordRef.current?.focus()
        return
      case 'VALIDATION_ERROR':
        setPasswordError('입력값을 확인해 주세요.')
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
    if (!validate()) return

    setSubmitting(true)
    try {
      await confirmPasswordReset(token, password)
      onDone()
    } catch (error) {
      handleSubmitError(error)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="reset reset--tight">
      <h1 className="reset__title">새 비밀번호 설정</h1>
      <p className="reset__lead">메일의 링크로 열린 화면이에요. 새 비밀번호를 입력해 주세요.</p>

      <form className="reset__form" noValidate onSubmit={handleSubmit} aria-busy={submitting}>
        {formError && (
          <p className="reset__alert" role="alert">
            {formError}
          </p>
        )}

        <TextField
          ref={passwordRef}
          label="새 비밀번호"
          type="password"
          name="newPassword"
          autoComplete="new-password"
          placeholder={`${PASSWORD_MIN}자 이상`}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={passwordError}
        />

        <TextField
          ref={confirmRef}
          label="새 비밀번호 확인"
          type="password"
          name="newPasswordConfirm"
          autoComplete="new-password"
          placeholder="한 번 더 입력해 주세요"
          value={passwordConfirm}
          onChange={(event) => setPasswordConfirm(event.target.value)}
          error={confirmError}
        />

        <ul className="reset__rules" aria-label="비밀번호 규칙">
          <Rule met={lengthMet}>{`${PASSWORD_MIN}자 이상`}</Rule>
          <Rule met={matchMet}>두 비밀번호가 같아야 해요</Rule>
        </ul>

        <Button type="submit" fullWidth disabled={submitting}>
          {submitting ? '바꾸는 중…' : '비밀번호 변경하기'}
        </Button>
      </form>

      <p className="reset__expired-hint">
        링크가 열리지 않나요?
        <button type="button" onClick={onTokenRejected}>
          만료된 링크 안내
        </button>
      </p>
    </section>
  )
}

function Rule({ met, children }: { met: boolean; children: string }) {
  return (
    <li className={met ? 'reset__rule reset__rule--met' : 'reset__rule'}>
      <span className="reset__rule-mark" aria-hidden="true">
        {met && <img src={checkSmallIcon} alt="" width={11} height={11} />}
      </span>
      {children}
      <span className="reset__sr-only">{met ? ' (충족)' : ' (미충족)'}</span>
    </li>
  )
}
