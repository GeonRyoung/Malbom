import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { ApiError } from '../api/client.ts'
import { confirmEmailVerification, requestEmailVerification } from '../api/registration.ts'
import mailIcon from '../assets/icons/mail-28.svg'
import { useAuth } from '../auth/useAuth.ts'
import { Button } from '../components/Button.tsx'
import { TextField } from '../components/TextField.tsx'
import { useAuthPaths } from '../routes/familyEntry'
import { PATHS } from '../routes/paths.ts'
import type { SignupSuccessState } from './SignupPage.tsx'
import './VerifyEmailPage.css'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// 백엔드(MalBom-was)의 인증 토큰은 43자 URL-safe 문자열입니다.
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
// Figma 03: "인증 메일 다시 보내기 (60초 후 가능)"
const RESEND_COOLDOWN_SECONDS = 60

type LinkState = { status: 'none' } | { status: 'valid'; token: string } | { status: 'rejected' }

/** 메일 링크는 `/verify-email#token=...` 형태입니다. 토큰은 주소의 # 뒤(fragment)에서 읽습니다. */
function readLinkState(hash: string): LinkState {
  const raw = new URLSearchParams(hash.replace(/^#/, '')).get('token')
  if (raw === null) return { status: 'none' }
  return TOKEN_PATTERN.test(raw) ? { status: 'valid', token: raw } : { status: 'rejected' }
}

/** 이전 화면(가입)이 넘긴 이메일. 다른 탭에서 링크로 열면 없습니다. */
function emailFromState(state: unknown): string | undefined {
  const email = (state as Partial<SignupSuccessState> | null)?.email
  return typeof email === 'string' && email ? email : undefined
}

export function VerifyEmailPage() {
  const { status } = useAuth()
  const location = useLocation()
  // 토큰은 메모리(이 상태)에만 둡니다. 화면이 열리면 주소에서는 지웁니다.
  const [link, setLink] = useState<LinkState>(() => readLinkState(location.hash))
  const [initialEmail] = useState(() => emailFromState(location.state))

  // 토큰을 읽은 뒤에는 주소에서 지웁니다(라우터가 쓰는 history.state는 그대로 둡니다).
  // 링크를 같은 탭의 주소창에 붙여 넣으면 화면을 다시 읽지 않고 # 부분만 바뀌므로 hashchange도 듣습니다.
  useEffect(() => {
    const clearHash = () => {
      const { hash, pathname, search } = window.location
      if (hash) window.history.replaceState(window.history.state, '', pathname + search)
    }
    const onHashChange = () => {
      if (!window.location.hash) return
      setLink(readLinkState(window.location.hash))
      clearHash()
    }

    clearHash()
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  // 이미 로그인한 사용자는 인증 화면이 필요 없습니다.
  if (status === 'authenticated') {
    return <Navigate to={PATHS.home} replace />
  }

  return (
    <section className="verify">
      <div className="verify__badge" aria-hidden="true">
        <img src={mailIcon} alt="" width={28} height={28} />
      </div>

      {link.status === 'valid' ? (
        <ConfirmForm token={link.token} onTokenRejected={() => setLink({ status: 'rejected' })} />
      ) : (
        <WaitingView initialEmail={initialEmail} linkRejected={link.status === 'rejected'} />
      )}
    </section>
  )
}

/** 메일 링크로 들어온 경우: 가입할 때 설정한 비밀번호를 다시 받아 인증을 마칩니다. */
function ConfirmForm({ token, onTokenRejected }: { token: string; onTokenRejected: () => void }) {
  const paths = useAuthPaths()
  const navigate = useNavigate()
  const passwordRef = useRef<HTMLInputElement>(null)
  const [password, setPassword] = useState('')
  const [passwordError, setPasswordError] = useState<string>()
  const [formError, setFormError] = useState<string>()
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return

    setFormError(undefined)
    if (!password) {
      setPasswordError('가입할 때 설정한 비밀번호를 입력해 주세요.')
      passwordRef.current?.focus()
      return
    }
    setPasswordError(undefined)

    setSubmitting(true)
    try {
      await confirmEmailVerification(token, password)
      // 인증은 자동 로그인이 아니므로 로그인 화면으로 보냅니다.
      navigate(paths.login, { replace: true, state: { verified: true } })
    } catch (error) {
      if (error instanceof ApiError) {
        switch (error.code) {
          case 'INVALID_OR_EXPIRED_TOKEN':
            onTokenRejected()
            return
          case 'VERIFICATION_PASSWORD_INVALID':
            setPasswordError(error.message)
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
        }
      }
      setFormError('인증하지 못했어요. 잠시 후 다시 시도해 주세요.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <h1 className="verify__title">이메일 인증을 마무리해 주세요</h1>
      <p className="verify__lead">가입할 때 설정한 비밀번호를 입력하면 인증이 완료돼요.</p>

      <form className="verify__form" noValidate onSubmit={handleSubmit} aria-busy={submitting}>
        {formError && (
          <p className="verify__alert" role="alert">
            {formError}
          </p>
        )}
        <TextField
          ref={passwordRef}
          label="비밀번호"
          type="password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={passwordError}
        />
        <Button type="submit" fullWidth disabled={submitting}>
          {submitting ? '인증하는 중…' : '인증하기'}
        </Button>
      </form>
    </>
  )
}

/** 가입 직후(또는 링크가 없거나 쓸 수 없는 경우): 메일을 확인하도록 안내하고 다시 보낼 수 있게 합니다. */
function WaitingView({
  initialEmail,
  linkRejected,
}: {
  initialEmail: string | undefined
  linkRejected: boolean
}) {
  const emailRef = useRef<HTMLInputElement>(null)
  const paths = useAuthPaths()
  const [email, setEmail] = useState(initialEmail ?? '')
  const [emailError, setEmailError] = useState<string>()
  const [sendError, setSendError] = useState<string>()
  const [sent, setSent] = useState(false)
  const [sending, setSending] = useState(false)
  // 가입 직후에는 방금 메일을 보냈으니 바로 다시 보내지 못하게 합니다.
  const [cooldown, setCooldown] = useState(initialEmail ? RESEND_COOLDOWN_SECONDS : 0)

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setTimeout(() => setCooldown((seconds) => seconds - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [cooldown])

  async function handleResend() {
    if (sending || cooldown > 0) return

    const target = email.trim()
    setSendError(undefined)
    setSent(false)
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

    setSending(true)
    try {
      await requestEmailVerification(target)
      setSent(true)
      setCooldown(RESEND_COOLDOWN_SECONDS)
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === 'RATE_LIMITED') {
          setSendError(
            error.retryAfter ? `${error.message} (${error.retryAfter}초 뒤)` : error.message,
          )
          if (error.retryAfter) setCooldown(error.retryAfter)
          return
        }
        if (['NETWORK_ERROR', 'SERVICE_UNAVAILABLE', 'INVALID_RESPONSE'].includes(error.code)) {
          setSendError(error.message)
          return
        }
      }
      setSendError('인증 메일을 보내지 못했어요. 잠시 후 다시 시도해 주세요.')
    } finally {
      setSending(false)
    }
  }

  return (
    <>
      <h1 className="verify__title">메일을 확인해 주세요</h1>
      {linkRejected && (
        <p className="verify__alert" role="alert">
          인증 링크가 올바르지 않거나, 만료됐거나 이미 사용됐어요. 인증 메일을 다시 받아 주세요.
        </p>
      )}
      {initialEmail ? (
        <p className="verify__lead">
          <strong className="verify__email">{initialEmail}</strong> 으로 인증 메일을 보냈어요.
          <br />
          메일의 링크를 눌러 인증을 마쳐 주세요.
        </p>
      ) : (
        <>
          <p className="verify__lead">
            가입할 때 쓴 이메일을 입력하면 인증 메일을 다시 보내 드려요.
          </p>
          <div className="verify__field">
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
              error={emailError}
            />
          </div>
        </>
      )}

      {sendError && (
        <p className="verify__alert" role="alert">
          {sendError}
        </p>
      )}
      {sent && (
        <p className="verify__status" role="status">
          요청을 접수했어요. 해당하는 계정이 있으면 인증 메일을 보내 드려요.
        </p>
      )}

      <div className="verify__note">
        <p className="verify__note-title">메일의 “이메일 인증하기” 링크를 눌러 주세요</p>
        {/* Figma 53의 6자리 인증 코드 입력과 "링크는 24시간" 안내는 백엔드(링크 토큰 방식)에 없어서 넣지 않습니다(#57). */}
        <p className="verify__note-text">인증이 끝나면 로그인 화면으로 가요.</p>
      </div>

      <p className="verify__row">
        <span>메일이 안 왔나요?</span>
        <button
          type="button"
          className="verify__link-button"
          disabled={sending || cooldown > 0}
          onClick={handleResend}
        >
          {sending ? '보내는 중…' : '인증 메일 다시 보내기'}
        </button>
        {cooldown > 0 && <span>· {cooldown}초 뒤에 다시 보낼 수 있어요</span>}
      </p>

      <p className="verify__row">
        <span>스팸함도 확인해 주세요 ·</span>
        <Link to={paths.signup}>이메일 주소 바꾸기</Link>
      </p>

      <p className="verify__row">
        <span>이미 인증했나요?</span>
        <Link to={paths.login}>로그인</Link>
      </p>
    </>
  )
}
