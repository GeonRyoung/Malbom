import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate } from 'react-router'
import { ApiError } from '../api/client.ts'
import { getCurrentPolicies, register } from '../api/registration.ts'
import type { CurrentPolicies } from '../api/types.ts'
import { useAuth } from '../auth/useAuth.ts'
import { Button } from '../components/Button.tsx'
import { Checkbox } from '../components/Checkbox.tsx'
import { TextField } from '../components/TextField.tsx'
import { FAMILY_AUTH, useAuthPaths } from '../routes/familyEntry'
import { PATHS } from '../routes/paths.ts'
import './SignupPage.css'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// 백엔드(MalBom-was) 가입 계약: 이름 2~30자, 비밀번호 15~128자.
const NAME_MIN = 2
const NAME_MAX = 30
const PASSWORD_MIN = 15
const PASSWORD_MAX = 128

type FieldName = 'displayName' | 'email' | 'password' | 'passwordConfirm'
type FieldErrors = Partial<Record<FieldName, string>>

/** 백엔드(MalBom-was) 가입 계약의 동의 항목: 이용약관, 개인정보 수집·이용 */
interface Consents {
  terms: boolean
  privacy: boolean
}

type PolicyState =
  | { status: 'loading' }
  | { status: 'ready'; policies: CurrentPolicies }
  | { status: 'error'; message: string }

/** 가입 화면이 인증 메일 화면(03)에 넘기는 값. 비밀번호는 넘기지 않습니다. */
export interface SignupSuccessState {
  email: string
}

/** 한글처럼 두 글자 이상으로 세어지는 문자도 서버와 같은 기준(글자 수)으로 셉니다. */
function countChars(value: string) {
  return [...value].length
}

function validate(values: Record<FieldName, string>): FieldErrors {
  const errors: FieldErrors = {}
  const nameLength = countChars(values.displayName)
  if (!values.displayName) errors.displayName = '이름을 입력해 주세요.'
  else if (nameLength < NAME_MIN || nameLength > NAME_MAX) {
    errors.displayName = `이름은 ${NAME_MIN}자 이상 ${NAME_MAX}자 이하로 입력해 주세요.`
  }

  if (!values.email) errors.email = '이메일을 입력해 주세요.'
  else if (!EMAIL_PATTERN.test(values.email)) errors.email = '이메일 형식을 확인해 주세요.'

  const passwordLength = countChars(values.password)
  if (!values.password) errors.password = '비밀번호를 입력해 주세요.'
  else if (passwordLength < PASSWORD_MIN) {
    errors.password = `비밀번호는 ${PASSWORD_MIN}자 이상으로 입력해 주세요.`
  } else if (passwordLength > PASSWORD_MAX) {
    errors.password = `비밀번호는 ${PASSWORD_MAX}자 이하로 입력해 주세요.`
  }

  if (!values.passwordConfirm) errors.passwordConfirm = '비밀번호를 한 번 더 입력해 주세요.'
  else if (values.password !== values.passwordConfirm) {
    errors.passwordConfirm = '비밀번호가 서로 달라요.'
  }
  return errors
}

/** 422 오류의 필드 위치(JSON 포인터, 예: /displayName)를 화면의 입력창으로 옮깁니다. */
function fieldFromPointer(pointer: string): FieldName | 'consent' | null {
  const name = pointer.split('/')[1]
  if (name === 'displayName' || name === 'email' || name === 'password') return name
  if (name === 'consent') return 'consent'
  return null
}

const GENERIC_ERROR = '가입하지 못했어요. 잠시 후 다시 시도해 주세요.'

export function SignupPage() {
  const { status, user } = useAuth()
  const paths = useAuthPaths()
  const family = paths === FAMILY_AUTH
  const navigate = useNavigate()
  const displayNameRef = useRef<HTMLInputElement>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const passwordConfirmRef = useRef<HTMLInputElement>(null)
  const [values, setValues] = useState<Record<FieldName, string>>({
    displayName: '',
    email: '',
    password: '',
    passwordConfirm: '',
  })
  const [consents, setConsents] = useState<Consents>({ terms: false, privacy: false })
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [consentError, setConsentError] = useState<string>()
  const [formError, setFormError] = useState<string>()
  const [submitting, setSubmitting] = useState(false)
  const [policyState, setPolicyState] = useState<PolicyState>({ status: 'loading' })
  const [policyAttempt, setPolicyAttempt] = useState(0)

  // 약관·개인정보 버전과 문서 주소는 가입 요청에 필요해서 화면이 열릴 때 가져옵니다.
  useEffect(() => {
    const controller = new AbortController()
    getCurrentPolicies(controller.signal)
      .then((policies) => setPolicyState({ status: 'ready', policies }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setPolicyState({
          status: 'error',
          message:
            error instanceof ApiError
              ? error.message
              : '약관 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.',
        })
      })
    return () => controller.abort()
  }, [policyAttempt])

  function reloadPolicies() {
    setPolicyState({ status: 'loading' })
    setPolicyAttempt((attempt) => attempt + 1)
  }

  // 이미 로그인한 사용자는 가입 화면이 필요 없습니다.
  if (status === 'authenticated' && user) {
    return <Navigate to={family ? PATHS.parentHome : PATHS.home} replace />
  }

  function setValue(name: FieldName, value: string) {
    setValues((current) => ({ ...current, [name]: value }))
  }

  function setConsent(name: keyof Consents, checked: boolean) {
    setConsents((current) => ({ ...current, [name]: checked }))
    setConsentError(undefined)
  }

  function setAllConsents(checked: boolean) {
    setConsents({ terms: checked, privacy: checked })
    setConsentError(undefined)
  }

  function handleSubmitError(error: unknown) {
    if (!(error instanceof ApiError)) {
      setFormError(GENERIC_ERROR)
      return
    }

    switch (error.code) {
      case 'POLICY_VERSION_MISMATCH':
        // 약관이 바뀐 경우: 최신 문서를 다시 받고 동의를 다시 받습니다.
        setConsents((current) => ({ ...current, terms: false, privacy: false }))
        setFormError('약관이 바뀌었어요. 내용을 확인하고 다시 동의해 주세요.')
        reloadPolicies()
        return
      case 'PASSWORD_NOT_ALLOWED':
        setFieldErrors({ password: error.message })
        passwordRef.current?.focus()
        return
      case 'VALIDATION_ERROR': {
        const next: FieldErrors = {}
        let consentProblem = false
        for (const item of error.errors) {
          const target = fieldFromPointer(item.field)
          if (target === 'consent') consentProblem = true
          else if (target) next[target] = '입력값을 확인해 주세요.'
        }
        setFieldErrors(next)
        if (consentProblem) setConsentError('필수 항목에 모두 동의해 주세요.')
        if (Object.keys(next).length === 0 && !consentProblem)
          setFormError('입력값을 확인해 주세요.')
        return
      }
      case 'RATE_LIMITED':
        setFormError(
          error.retryAfter ? `${error.message} (${error.retryAfter}초 뒤)` : error.message,
        )
        return
      case 'SERVICE_UNAVAILABLE':
      case 'NETWORK_ERROR':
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

    const trimmed = {
      ...values,
      displayName: values.displayName.trim(),
      email: values.email.trim(),
    }
    const errors = validate(trimmed)
    const missingConsent = !(consents.terms && consents.privacy)
    setFieldErrors(errors)
    setConsentError(missingConsent ? '필수 항목에 모두 동의해 주세요.' : undefined)
    setFormError(undefined)

    // 위에서부터 첫 번째 오류 입력창으로 포커스를 옮깁니다.
    const inputs = [
      ['displayName', displayNameRef],
      ['email', emailRef],
      ['password', passwordRef],
      ['passwordConfirm', passwordConfirmRef],
    ] as const
    const firstInvalid = inputs.find(([name]) => errors[name])
    if (firstInvalid) {
      firstInvalid[1].current?.focus()
      return
    }
    if (missingConsent) return

    if (policyState.status !== 'ready') {
      setFormError('약관 정보를 불러온 뒤에 가입할 수 있어요.')
      return
    }
    const { terms, privacy } = policyState.policies

    setSubmitting(true)
    try {
      await register({
        email: trimmed.email,
        password: trimmed.password,
        displayName: trimmed.displayName,
        consent: {
          termsVersion: terms.version,
          privacyVersion: privacy.version,
          termsAccepted: true,
          privacyAccepted: true,
        },
      })
      const state: SignupSuccessState = { email: trimmed.email }
      navigate(paths.verifyEmail, { state })
    } catch (error) {
      handleSubmitError(error)
    } finally {
      setSubmitting(false)
    }
  }

  const policies = policyState.status === 'ready' ? policyState.policies : null

  return (
    <section className="signup">
      {!family && <p className="auth-tag">치료사 · 보호자</p>}
      <h1 className="signup__title">{family ? '가족 계정을 만들어요' : '회원가입'}</h1>
      <p className="signup__lead">{family ? '치료사의 초대를 받은 이메일로 가입해 주세요.' : '가입 후 이메일을 인증해 주세요. 보호자는 초대받은 이메일로 가입해 주세요.'}</p>

      <form className="signup__form" noValidate onSubmit={handleSubmit} aria-busy={submitting}>
        {formError && (
          <p className="signup__error" role="alert">
            {formError}
          </p>
        )}

        <TextField
          ref={displayNameRef}
          label="이름"
          name="displayName"
          autoComplete="name"
          placeholder="예: 이서연"
          value={values.displayName}
          onChange={(event) => setValue('displayName', event.target.value)}
          error={fieldErrors.displayName}
        />

        <TextField
          ref={emailRef}
          label="이메일"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          placeholder="example@email.com"
          value={values.email}
          onChange={(event) => setValue('email', event.target.value)}
          error={fieldErrors.email}
        />

        {/* Figma 52의 "기관 코드"와 선택 동의("서비스 개선을 위한 이름 지운 기록 활용")는 백엔드 가입 API에 없어서
            넣지 않습니다(#57). 비밀번호 규칙도 시안(8자 이상)이 아니라 백엔드 규칙(15자 이상)을 따릅니다. */}
        <div className="signup__row">
          <TextField
            ref={passwordRef}
            label="비밀번호"
            type="password"
            name="password"
            autoComplete="new-password"
            placeholder={`${PASSWORD_MIN}자 이상`}
            value={values.password}
            onChange={(event) => setValue('password', event.target.value)}
            error={fieldErrors.password}
          />

          <TextField
            ref={passwordConfirmRef}
            label="비밀번호 확인"
            type="password"
            name="passwordConfirm"
            autoComplete="new-password"
            placeholder="입력해 주세요"
            value={values.passwordConfirm}
            onChange={(event) => setValue('passwordConfirm', event.target.value)}
            error={fieldErrors.passwordConfirm}
          />
        </div>

        <fieldset
          className="signup__consents"
          aria-describedby={consentError ? 'consent-error' : undefined}
        >
          <legend className="signup__sr-only">약관 동의</legend>
          <Checkbox
            label="전체 동의"
            checked={consents.terms && consents.privacy}
            onChange={(event) => setAllConsents(event.target.checked)}
          />
          <Checkbox
            label="이용약관 동의"
            required
            checked={consents.terms}
            onChange={(event) => setConsent('terms', event.target.checked)}
            detailHref={policies?.terms.documentUrl}
          />
          <Checkbox
            label="개인정보 수집·이용 동의"
            required
            checked={consents.privacy}
            onChange={(event) => setConsent('privacy', event.target.checked)}
            detailHref={policies?.privacy.documentUrl}
          />

          {consentError && (
            <p id="consent-error" className="signup__consent-error" role="alert">
              {consentError}
            </p>
          )}
          {policyState.status === 'loading' && (
            <p className="signup__policy-status" role="status">
              약관 정보를 불러오는 중이에요.
            </p>
          )}
          {policyState.status === 'error' && (
            <p className="signup__policy-status signup__policy-status--error" role="alert">
              {policyState.message}{' '}
              <button type="button" className="signup__retry" onClick={reloadPolicies}>
                다시 불러오기
              </button>
            </p>
          )}
        </fieldset>

        <Button type="submit" fullWidth disabled={submitting}>
          {submitting ? '가입하는 중…' : '가입하고 메일 인증하기'}
        </Button>
      </form>

      <p className="signup__login">
        이미 계정이 있나요? <Link to={paths.login}>로그인</Link>
      </p>
    </section>
  )
}
