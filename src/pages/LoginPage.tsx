import { useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router'
import { ApiError } from '../api/client.ts'
import usersIcon from '../assets/icons/users.svg'
import { useAuth } from '../auth/useAuth.ts'
import { Button } from '../components/Button.tsx'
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
  return PATHS.home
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
      <p className="auth-tag">기관 치료사용</p>
      <h1 className="login__title">로그인</h1>
      <p className="login__lead">이용자의 가정 연습 과제를 내고, 수행 상태와 결과를 확인해요.</p>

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

        <div className="login__links">
          <Link to={PATHS.forgotPassword}>비밀번호 찾기</Link>
          <Link to={PATHS.signup}>치료사 회원가입</Link>
          {/* 기관 도입 문의를 받을 주소(화면·메일)가 아직 정해지지 않아 링크 없이 글자로만 둡니다(#57). */}
          <span>기관 도입 문의</span>
        </div>
      </form>

      <hr className="login__line" />

      <div className="login__hint">
        <img src={usersIcon} alt="" width={18} height={18} />
        <div>
          <p className="login__hint-title">이용자(아동·성인)이신가요?</p>
          {/* 보호자는 초대 메일의 링크로(#63), 아이는 아이패드의 연결 코드로(#64) 시작합니다. */}
          <p className="login__hint-text">
            보호자는 이메일로 받은 초대 링크로, 아이는 아이패드의 연결 코드로 시작해요
          </p>
          <Link to={PATHS.deviceConnect} className="login__hint-link">
            아이패드 연결하기
          </Link>
        </div>
      </div>
    </section>
  )
}
