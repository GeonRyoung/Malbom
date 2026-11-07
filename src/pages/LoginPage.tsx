import { useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router'
import { ApiError } from '../api/client.ts'
import { useAuth } from '../auth/useAuth.ts'
import { PATHS } from '../routes/paths.ts'
import './LoginPage.css'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface FieldErrors {
  email?: string
  password?: string
}

interface FormError {
  message: string
  /** 이메일 인증이 필요한 경우 인증 화면으로 가는 링크를 함께 보여 줍니다. */
  needsVerification?: boolean
}

function validate(email: string, password: string): FieldErrors {
  const errors: FieldErrors = {}
  if (!email) errors.email = '이메일을 입력해 주세요.'
  else if (!EMAIL_PATTERN.test(email)) errors.email = '이메일 형식을 확인해 주세요.'
  if (!password) errors.password = '비밀번호를 입력해 주세요.'
  return errors
}

function toFormError(error: unknown): FormError {
  if (!(error instanceof ApiError)) {
    return { message: '로그인하지 못했어요. 잠시 후 다시 시도해 주세요.' }
  }
  switch (error.code) {
    case 'INVALID_CREDENTIALS':
    case 'NETWORK_ERROR':
      return { message: error.message }
    case 'EMAIL_VERIFICATION_REQUIRED':
      return { message: error.message, needsVerification: true }
    case 'RATE_LIMITED':
      return {
        message: error.retryAfter ? `${error.message} (${error.retryAfter}초 뒤)` : error.message,
      }
    case 'VALIDATION_ERROR':
      return { message: '입력값을 확인해 주세요.' }
    default:
      return { message: '로그인하지 못했어요. 잠시 후 다시 시도해 주세요.' }
  }
}

/** 로그인 전에 가려던 화면으로 돌아갑니다. 앱 안의 경로만 허용합니다. */
function redirectPath(state: unknown): string {
  const from = (state as { from?: { pathname?: unknown } } | null)?.from?.pathname
  if (
    typeof from === 'string' &&
    from.startsWith('/') &&
    !from.startsWith('//') &&
    from !== PATHS.login
  ) {
    return from
  }
  return PATHS.practice
}

export function LoginPage() {
  const { status, signIn } = useAuth()
  const location = useLocation()
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<FormError | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // 이미 로그인했거나 방금 로그인에 성공하면 원래 가려던 화면으로 보냅니다.
  if (status === 'authenticated') {
    return <Navigate to={redirectPath(location.state)} replace />
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return

    const trimmedEmail = email.trim()
    const errors = validate(trimmedEmail, password)
    setFieldErrors(errors)
    setFormError(null)

    if (errors.email || errors.password) {
      ;(errors.email ? emailRef : passwordRef).current?.focus()
      return
    }

    setSubmitting(true)
    try {
      await signIn(trimmedEmail, password)
    } catch (error) {
      setFormError(toFormError(error))
      setPassword('')
      passwordRef.current?.focus()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="login">
      <h1>로그인</h1>

      <form className="login__form" noValidate onSubmit={handleSubmit} aria-busy={submitting}>
        {formError && (
          <p className="login__error" role="alert">
            {formError.message}
            {formError.needsVerification && (
              <>
                {' '}
                <Link to={PATHS.verifyEmail}>인증 메일 다시 받기</Link>
              </>
            )}
          </p>
        )}

        <div className="login__field">
          <label htmlFor="login-email">이메일</label>
          <input
            ref={emailRef}
            id="login-email"
            type="email"
            name="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-invalid={fieldErrors.email ? true : undefined}
            aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
          />
          {fieldErrors.email && (
            <p id="login-email-error" className="login__field-error">
              {fieldErrors.email}
            </p>
          )}
        </div>

        <div className="login__field">
          <label htmlFor="login-password">비밀번호</label>
          <input
            ref={passwordRef}
            id="login-password"
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-invalid={fieldErrors.password ? true : undefined}
            aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
          />
          {fieldErrors.password && (
            <p id="login-password-error" className="login__field-error">
              {fieldErrors.password}
            </p>
          )}
        </div>

        <button type="submit" disabled={submitting}>
          {submitting ? '로그인하는 중…' : '로그인'}
        </button>
      </form>

      <p className="login__links">
        <Link to={PATHS.signup}>회원가입</Link>
        <Link to={PATHS.sample}>로그인 없이 샘플 체험</Link>
      </p>
    </section>
  )
}
