import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate } from 'react-router'
import { ApiError } from '../api/client.ts'
import { requestPasswordReset } from '../api/passwordReset.ts'
import chevronLeftIcon from '../assets/icons/chevron-left.svg'
import mailIcon from '../assets/icons/mail.svg'
import tipDotIcon from '../assets/icons/tip-dot.svg'
import { useAuth } from '../auth/useAuth.ts'
import { Button } from '../components/Button.tsx'
import { TextField } from '../components/TextField.tsx'
import { useAuthPaths } from '../routes/familyEntry'
import { PATHS } from '../routes/paths.ts'
import './PasswordResetPage.css'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// Figma 18: "메일 다시 보내기 (60초 후 가능)". 백엔드는 주소당 발송을 15분에 3회로 제한합니다.
const RESEND_COOLDOWN_SECONDS = 60

const GENERIC_ERROR = '재설정 메일을 요청하지 못했어요. 잠시 후 다시 시도해 주세요.'

const TIPS = [
  '메일이 보이지 않으면 스팸함을 확인해 주세요',
  '링크는 보안을 위해 일정 시간 동안만 유효해요',
  '본인이 요청하지 않았다면 이 메일을 무시해도 돼요',
]

function toMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR
  switch (error.code) {
    case 'RATE_LIMITED':
      return error.retryAfter ? `${error.message} (${error.retryAfter}초 뒤)` : error.message
    case 'VALIDATION_ERROR':
      return '이메일 형식을 확인해 주세요.'
    case 'NETWORK_ERROR':
    case 'SERVICE_UNAVAILABLE':
    case 'INVALID_RESPONSE':
      return error.message
    default:
      return GENERIC_ERROR
  }
}

/** Figma 17(메일 요청)과 18(발송 안내): 요청이 접수되면 같은 자리에서 안내 화면으로 바뀝니다. */
export function ForgotPasswordPage() {
  const paths = useAuthPaths()
  const { status } = useAuth()
  const emailRef = useRef<HTMLInputElement>(null)
  const [email, setEmail] = useState('')
  const [emailError, setEmailError] = useState<string>()
  const [formError, setFormError] = useState<string>()
  // 요청이 접수된 주소. 있으면 18 화면을 보여 줍니다.
  const [sentTo, setSentTo] = useState<string>()
  const [submitting, setSubmitting] = useState(false)
  const [cooldown, setCooldown] = useState(0)

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setTimeout(() => setCooldown((seconds) => seconds - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [cooldown])

  // 이미 로그인한 사용자는 재설정이 필요 없습니다.
  if (status === 'authenticated') {
    return <Navigate to={PATHS.home} replace />
  }

  /** 재설정 메일을 요청합니다. 접수되면 true. */
  async function send(target: string): Promise<boolean> {
    setFormError(undefined)
    setSubmitting(true)
    try {
      await requestPasswordReset(target)
      setSentTo(target)
      setCooldown(RESEND_COOLDOWN_SECONDS)
      return true
    } catch (error) {
      setFormError(toMessage(error))
      if (error instanceof ApiError && error.code === 'RATE_LIMITED' && error.retryAfter) {
        setCooldown(error.retryAfter)
      }
      return false
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return

    const target = email.trim()
    if (!target) {
      setEmailError('이메일을 입력해 주세요.')
      emailRef.current?.focus()
      return
    }
    if (!EMAIL_PATTERN.test(target)) {
      setEmailError('이메일 형식을 확인해 주세요.')
      emailRef.current?.focus()
      return
    }
    setEmailError(undefined)
    await send(target)
  }

  async function handleResend() {
    if (!sentTo || submitting || cooldown > 0) return
    await send(sentTo)
  }

  if (sentTo) {
    const resendLabel = submitting
      ? '보내는 중…'
      : cooldown > 0
        ? `메일 다시 보내기 (${cooldown}초 후 가능)`
        : '메일 다시 보내기'

    return (
      <section className="reset-notice reset-notice--wide">
        <div className="reset-notice__badge reset-notice__badge--brand" aria-hidden="true">
          <img src={mailIcon} alt="" width={34} height={34} />
        </div>
        <h1 className="reset__title">메일을 보냈어요</h1>
        <p className="reset__lead">
          <span className="reset-notice__email">{sentTo}</span> 으로 비밀번호 재설정 링크를
          보냈어요.
          <br />
          메일의 링크를 누르면 새 비밀번호를 정할 수 있어요.
        </p>

        <ul className="reset-notice__tips">
          {TIPS.map((tip) => (
            <li key={tip}>
              <img src={tipDotIcon} alt="" width={8} height={8} />
              {tip}
            </li>
          ))}
        </ul>

        {formError && (
          <p className="reset__alert reset-notice__status" role="alert">
            {formError}
          </p>
        )}

        <Button
          variant="secondary"
          fullWidth
          disabled={submitting || cooldown > 0}
          onClick={handleResend}
        >
          {resendLabel}
        </Button>

        <Link className="reset-notice__back" to={paths.login}>
          로그인으로 돌아가기
        </Link>
      </section>
    )
  }

  return (
    <section className="reset">
      <h1 className="reset__title">비밀번호를 잊으셨나요?</h1>
      <p className="reset__lead">
        가입한 이메일 주소를 입력하면 비밀번호 재설정 링크를 보내드려요.
      </p>

      <form className="reset__form" noValidate onSubmit={handleSubmit} aria-busy={submitting}>
        {formError && (
          <p className="reset__alert" role="alert">
            {formError}
          </p>
        )}

        <TextField
          ref={emailRef}
          label="이메일"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          placeholder="example@email.com"
          helper="가입하지 않은 주소여도 같은 안내가 표시돼요."
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={emailError}
        />

        <Button type="submit" fullWidth disabled={submitting}>
          {submitting ? '보내는 중…' : '재설정 메일 보내기'}
        </Button>
      </form>

      <p className="reset__back">
        <img src={chevronLeftIcon} alt="" width={16} height={16} />
        <Link to={paths.login}>로그인으로 돌아가기</Link>
      </p>
    </section>
  )
}
