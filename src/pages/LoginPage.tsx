import { useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router'
import { ApiError } from '../api/client.ts'
import { useAuth } from '../auth/useAuth.ts'
import { Button, ButtonLink } from '../components/Button.tsx'
import { TextField } from '../components/TextField.tsx'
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
  // 이메일 인증을 마치고 넘어온 경우(인증은 자동 로그인이 아니라서 안내를 보여 줍니다).
  const justVerified = Boolean((location.state as { verified?: unknown } | null)?.verified)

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
      <h1 className="login__title">로그인</h1>
      <p className="login__lead">계정으로 로그인하면 연습 기록을 이어서 볼 수 있어요.</p>

      {justVerified && (
        <p className="login__notice" role="status">
          이메일 인증이 완료됐어요. 로그인해 주세요.
        </p>
      )}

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

        <TextField
          ref={emailRef}
          label="이메일"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          placeholder="example@email.com"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={fieldErrors.email}
        />

        <TextField
          ref={passwordRef}
          label="비밀번호"
          type="password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={fieldErrors.password}
        />

        <Button type="submit" fullWidth disabled={submitting}>
          {submitting ? '로그인하는 중…' : '로그인'}
        </Button>

        <p className="login__forgot">
          <Link to={PATHS.forgotPassword}>비밀번호를 잊으셨나요?</Link>
        </p>
      </form>

      <div className="login__divider" aria-hidden="true">
        <span>또는</span>
      </div>

      <ButtonLink to={PATHS.sample} variant="secondary" fullWidth>
        로그인 없이 샘플 체험
      </ButtonLink>

      <p className="login__signup">
        처음이신가요? <Link to={PATHS.signup}>회원가입</Link>
      </p>
    </section>
  )
}
