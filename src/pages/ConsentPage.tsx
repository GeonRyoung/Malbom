import { useEffect, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'
import { acceptPolicies, getProfile } from '../api/account.ts'
import { ApiError } from '../api/client.ts'
import { getCurrentPolicies } from '../api/registration.ts'
import type { CurrentPolicies } from '../api/types.ts'
import fileTextIcon from '../assets/icons/file-text.svg'
import { useAuth } from '../auth/useAuth.ts'
import { Button } from '../components/Button.tsx'
import { Checkbox } from '../components/Checkbox.tsx'
import { PATHS } from '../routes/paths.ts'
import { formatDate } from '../utils/date.ts'
import './ConsentPage.css'

type PolicyState =
  | { status: 'loading' }
  | { status: 'ready'; policies: CurrentPolicies }
  | { status: 'error'; message: string }

const GENERIC_ERROR = '동의를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.'

/** 동의한 뒤 돌아갈 화면. 앱 안의 경로만 허용합니다. */
function redirectPath(state: unknown): string {
  const from = (state as { from?: { pathname?: unknown } } | null)?.from?.pathname
  if (
    typeof from === 'string' &&
    from.startsWith('/') &&
    !from.startsWith('//') &&
    from !== PATHS.consent
  ) {
    return from
  }
  return PATHS.home
}

/** 새 약관이 시행된 날짜: 이용약관·개인정보 처리방침 중 더 늦은 시행일 */
function effectiveDate(policies: CurrentPolicies): string {
  const latest = [policies.terms.effectiveAt, policies.privacy.effectiveAt].sort().at(-1) ?? ''
  return formatDate(latest)
}

/**
 * Figma 25 · 약관 재동의: 약관이 바뀐 사용자가 새 약관에 동의해야 연습을 이어갈 수 있습니다.
 * 백엔드 동의 항목은 이용약관·개인정보 수집·이용 두 가지입니다(Figma의 세 번째 항목은 계약에 없음).
 */
export function ConsentPage() {
  const { user, updateUser, signOut } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [policyState, setPolicyState] = useState<PolicyState>({ status: 'loading' })
  const [policyAttempt, setPolicyAttempt] = useState(0)
  const [terms, setTerms] = useState(false)
  const [privacy, setPrivacy] = useState(false)
  const [formError, setFormError] = useState<string>()
  const [submitting, setSubmitting] = useState(false)

  // 지금 시행 중인 약관의 버전과 문서 주소(동의 요청에 버전이 필요합니다)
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
    setPolicyAttempt((count) => count + 1)
  }

  // 동의할 것이 없는 사용자(이미 동의했거나 직접 주소로 들어온 경우)는 원래 가려던 화면으로 보냅니다.
  if (user && !user.policyConsentRequired) {
    return <Navigate to={redirectPath(location.state)} replace />
  }

  const allChecked = terms && privacy
  const policies = policyState.status === 'ready' ? policyState.policies : null

  function setAll(checked: boolean) {
    setTerms(checked)
    setPrivacy(checked)
    setFormError(undefined)
  }

  async function handleSubmit() {
    if (!policies || !allChecked || submitting) return
    setSubmitting(true)
    setFormError(undefined)
    try {
      await acceptPolicies(policies.terms.version, policies.privacy.version)
      // 서버의 최신 사용자 정보로 바꾸면 policyConsentRequired가 꺼져, 위의 Navigate가 원래 화면으로 보냅니다.
      const fresh = await getProfile()
      updateUser(fresh.user)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'POLICY_VERSION_MISMATCH') {
        // 그사이 약관이 또 바뀐 경우: 최신 문서를 다시 받고 동의를 다시 받습니다.
        setAll(false)
        setFormError('약관이 또 바뀌었어요. 내용을 확인하고 다시 동의해 주세요.')
        reloadPolicies()
      } else if (error instanceof ApiError && error.code === 'RATE_LIMITED') {
        setFormError(
          error.retryAfter ? `${error.message} (${error.retryAfter}초 뒤)` : error.message,
        )
      } else if (
        error instanceof ApiError &&
        ['NETWORK_ERROR', 'SERVICE_UNAVAILABLE', 'INVALID_RESPONSE'].includes(error.code)
      ) {
        setFormError(error.message)
      } else {
        setFormError(GENERIC_ERROR)
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSignOut() {
    await signOut()
    navigate(PATHS.login, { replace: true })
  }

  const documents = policies
    ? ([
        { key: 'terms', label: '이용약관', policy: policies.terms, checked: terms, set: setTerms },
        {
          key: 'privacy',
          label: '개인정보 처리방침',
          policy: policies.privacy,
          checked: privacy,
          set: setPrivacy,
        },
      ] as const)
    : []

  return (
    <section className="consent" aria-labelledby="consent-title">
      <h1 id="consent-title" className="consent__title">
        약관이 바뀌었어요
      </h1>
      {/* Figma 54의 "v2025.11 → v2025.12"(이전 버전)와 변경 내용 설명은 백엔드가 주지 않아서 새 버전과 시행일만 보여 줍니다(#57). */}
      <p className="consent__lead">
        {policies ? `${effectiveDate(policies)}부터 새 약관이 적용돼요. ` : ''}
        계속 쓰려면 변경된 내용에 동의해 주세요.
      </p>

      {policyState.status === 'loading' && (
        <p className="consent__status" role="status">
          약관 정보를 불러오는 중이에요.
        </p>
      )}
      {policyState.status === 'error' && (
        <p className="consent__alert" role="alert">
          {policyState.message}{' '}
          <button type="button" className="consent__retry" onClick={reloadPolicies}>
            다시 불러오기
          </button>
        </p>
      )}
      {formError && (
        <p className="consent__alert" role="alert">
          {formError}
        </p>
      )}

      {documents.map(({ key, label, policy, checked, set }) => (
        <div className="consent__card" key={key}>
          <Checkbox
            label={label}
            icon={fileTextIcon}
            required
            checked={checked}
            onChange={(event) => set(event.target.checked)}
          />
          <p className="consent__version">
            버전 {policy.version} · 시행일 {formatDate(policy.effectiveAt)}
          </p>
          <a
            className="consent__full"
            href={policy.documentUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${label} 전문 보기 (새 창)`}
          >
            전문 보기
          </a>
        </div>
      ))}

      <Checkbox
        label="변경된 약관에 모두 동의해요"
        checked={allChecked}
        disabled={!policies}
        onChange={(event) => setAll(event.target.checked)}
      />

      <Button fullWidth disabled={!policies || !allChecked || submitting} onClick={handleSubmit}>
        {submitting ? '저장하는 중…' : '동의하고 계속하기'}
      </Button>
      <Button variant="secondary" fullWidth onClick={handleSignOut}>
        동의하지 않고 로그아웃
      </Button>
      <p className="consent__note">
        동의하지 않으면 서비스를 이용할 수 없어요. 계정 삭제는 내 정보에서 할 수 있어요.
      </p>
    </section>
  )
}
