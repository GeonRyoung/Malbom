import { useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate } from 'react-router'
import { ApiError } from '../api/client.ts'
import { joinInstitution } from '../api/institution.ts'
import { useAuth } from '../auth/useAuth.ts'
import { Button } from '../components/Button.tsx'
import { TextField } from '../components/TextField.tsx'
import { PATHS } from '../routes/paths.ts'
import { useRole } from '../roles/useRole.ts'
import './InstitutionJoinPage.css'

// 백엔드 규칙: 기관 코드는 6자 이상 80자 이하
const CODE_MIN = 6
const CODE_MAX = 80

const GENERIC_ERROR = '기관에 가입하지 못했어요. 잠시 후 다시 시도해 주세요.'

/** 서버가 보낸 오류를 화면 문구로 바꿉니다. 코드 입력칸 아래에 보여 줄 문구와, 폼 위에 보여 줄 문구로 나뉩니다. */
function toMessage(error: unknown): { field?: string; form?: string } {
  if (!(error instanceof ApiError)) return { form: GENERIC_ERROR }
  switch (error.code) {
    case 'NOT_FOUND':
      // 서버는 코드가 틀린 경우와 이 이메일이 기관 명단에 없는 경우를 같은 응답으로 줍니다.
      return {
        form: '기관 코드가 맞지 않거나, 이 계정의 이메일이 기관에 등록되어 있지 않아요. 기관 관리자에게 확인해 주세요.',
      }
    case 'VALIDATION_ERROR':
      return { field: `기관 코드는 ${CODE_MIN}자 이상 ${CODE_MAX}자 이하로 입력해 주세요.` }
    case 'RATE_LIMITED':
      return {
        form: error.retryAfter ? `${error.message} (${error.retryAfter}초 뒤)` : error.message,
      }
    case 'NETWORK_ERROR':
    case 'SERVICE_UNAVAILABLE':
    case 'INVALID_RESPONSE':
      return { form: error.message }
    default:
      return { form: GENERIC_ERROR }
  }
}

/**
 * 로그인한 계정이 기관에도 가족에도 속하지 않을 때 기관 코드로 치료사 가입을 합니다(#57, 시안 52의 기관 코드).
 * 기관 가입 API는 로그인이 필요해서 회원가입·이메일 인증·로그인을 마친 뒤의 별도 단계입니다.
 */
export function InstitutionJoinPage() {
  const { user, signOut } = useAuth()
  const { context, reload } = useRole()
  const navigate = useNavigate()
  const inputRef = useRef<HTMLInputElement>(null)
  const [code, setCode] = useState('')
  const [fieldError, setFieldError] = useState<string>()
  const [formError, setFormError] = useState<string>()
  const [submitting, setSubmitting] = useState(false)

  // 이미 소속이 있는 계정(직접 주소로 들어온 경우)은 가입할 것이 없어서 홈으로 보냅니다.
  // 개발용 역할 스위처로 고른 역할(role)이 아니라 서버가 알려 준 실제 소속으로 판단합니다.
  // 역할로 판단하면 소속이 없는 계정이 스위처로 치료사를 고른 채 '기관 코드 입력하기'를 눌렀을 때 곧바로 홈으로 되돌려집니다.
  if (context && (context.memberships.length > 0 || context.familyLearners.length > 0)) {
    return <Navigate to={PATHS.home} replace />
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return

    const trimmed = code.trim()
    setFormError(undefined)
    if (trimmed.length < CODE_MIN || trimmed.length > CODE_MAX) {
      setFieldError(
        trimmed
          ? `기관 코드는 ${CODE_MIN}자 이상 ${CODE_MAX}자 이하로 입력해 주세요.`
          : '기관 코드를 입력해 주세요.',
      )
      inputRef.current?.focus()
      return
    }
    setFieldError(undefined)

    setSubmitting(true)
    try {
      await joinInstitution(trimmed)
      // 소속이 생겼으니 역할을 다시 불러온 뒤 홈에서 역할에 맞는 화면으로 갑니다.
      reload()
      navigate(PATHS.home, { replace: true })
    } catch (error) {
      const message = toMessage(error)
      setFieldError(message.field)
      setFormError(message.form)
      inputRef.current?.focus()
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSignOut() {
    await signOut()
    navigate(PATHS.login, { replace: true })
  }

  return (
    <section className="join">
      <p className="auth-tag">기관 치료사용</p>
      <h1 className="join__title">기관 코드를 입력해 주세요</h1>
      <p className="join__lead">
        {user ? `${user.email} 계정을 ` : '이 계정을 '}기관 관리자에게 받은 코드로 기관에 연결해요.
      </p>

      <form className="join__form" noValidate onSubmit={handleSubmit} aria-busy={submitting}>
        {formError && (
          <p className="join__error" role="alert">
            {formError}
          </p>
        )}

        <TextField
          ref={inputRef}
          label="기관 코드"
          name="institutionCode"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="예: SUN-4821"
          helper="기관 관리자에게 받은 코드예요. 코드가 없으면 기관에 문의해 주세요."
          value={code}
          onChange={(event) => setCode(event.target.value)}
          error={fieldError}
        />

        <Button type="submit" fullWidth disabled={submitting}>
          {submitting ? '가입하는 중…' : '기관에 가입하기'}
        </Button>
      </form>

      <div className="join__links">
        <Link to={PATHS.sample}>샘플로 먼저 체험하기</Link>
        <button type="button" className="join__signout" onClick={handleSignOut}>
          로그아웃
        </button>
      </div>
    </section>
  )
}
