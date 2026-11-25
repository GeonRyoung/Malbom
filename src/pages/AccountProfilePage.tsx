import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { getProfile, updateDisplayName, type ProfileSnapshot } from '../api/account.ts'
import { ApiError } from '../api/client.ts'
import { useAuth } from '../auth/useAuth.ts'
import { Button, ButtonLink } from '../components/Button.tsx'
import { TextField } from '../components/TextField.tsx'
import { PATHS } from '../routes/paths.ts'
import { avatarInitial } from '../utils/user.ts'
import './AccountForm.css'
import './AccountProfilePage.css'

// 백엔드(MalBom-was) 계약: 표시 이름 2~30자
const NAME_MIN = 2
const NAME_MAX = 30

/** 내 정보 화면이 "프로필을 저장했다"는 안내를 보여 주도록 넘기는 값. */
export interface ProfileSavedState {
  profileSaved: true
}

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; snapshot: ProfileSnapshot }
  | { status: 'error'; message: string }

const GENERIC_ERROR = '프로필을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.'

/** 한글처럼 두 글자 이상으로 세어지는 문자도 서버와 같은 기준(글자 수)으로 셉니다. */
function countChars(value: string) {
  return [...value].length
}

/** Figma 22 · 프로필 수정: 표시 이름을 바꿉니다. 이메일은 바꿀 수 없어 보여 주기만 합니다. */
export function AccountProfilePage({
  accountPath = PATHS.account,
  lead = '연습 화면 오른쪽 위에 보이는 이름과 아이콘이에요.',
}: {
  /** 저장·취소 뒤에 가는 "내 정보" 화면. 치료사 화면은 자기 틀 안의 내 정보로 보냅니다. */
  accountPath?: string
  lead?: string
}) {
  const { updateUser } = useAuth()
  const navigate = useNavigate()
  const nameRef = useRef<HTMLInputElement>(null)
  const [load, setLoad] = useState<LoadState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [displayName, setDisplayName] = useState('')
  const [nameError, setNameError] = useState<string>()
  const [formError, setFormError] = useState<string>()
  const [submitting, setSubmitting] = useState(false)

  // 수정 요청에 쓸 ETag(If-Match)를 얻으려고, 화면이 열릴 때 최신 프로필을 가져옵니다.
  useEffect(() => {
    const controller = new AbortController()
    getProfile(controller.signal)
      .then((snapshot) => {
        setLoad({ status: 'ready', snapshot })
        setDisplayName(snapshot.user.displayName)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setLoad({
          status: 'error',
          message:
            error instanceof ApiError
              ? error.message
              : '프로필을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.',
        })
      })
    return () => controller.abort()
  }, [attempt])

  function reload() {
    setLoad({ status: 'loading' })
    setFormError(undefined)
    setNameError(undefined)
    setAttempt((count) => count + 1)
  }

  if (load.status === 'loading') {
    return (
      <section className="account-panel">
        <h1 className="account-panel__title">프로필 수정</h1>
        <p className="account-panel__lead" role="status">
          불러오는 중…
        </p>
      </section>
    )
  }

  if (load.status === 'error') {
    return (
      <section className="account-panel">
        <h1 className="account-panel__title">프로필 수정</h1>
        <p className="account-panel__alert" role="alert">
          {load.message}{' '}
          <button type="button" className="account-profile__retry" onClick={reload}>
            다시 불러오기
          </button>
        </p>
      </section>
    )
  }

  const { user, etag } = load.snapshot
  const trimmed = displayName.trim()
  const unchanged = trimmed === user.displayName

  function validate(): string | undefined {
    const length = countChars(trimmed)
    if (!trimmed) return '표시 이름을 입력해 주세요.'
    if (length < NAME_MIN || length > NAME_MAX) {
      return `표시 이름은 ${NAME_MIN}자 이상 ${NAME_MAX}자 이하로 입력해 주세요.`
    }
    return undefined
  }

  function handleSubmitError(error: unknown) {
    if (!(error instanceof ApiError)) {
      setFormError(GENERIC_ERROR)
      return
    }
    switch (error.code) {
      case 'REVISION_MISMATCH':
        // 다른 곳(다른 기기)에서 프로필이 먼저 바뀐 경우: 최신 내용을 다시 불러옵니다.
        setFormError('다른 곳에서 프로필이 바뀌었어요. 최신 내용을 불러왔으니 다시 확인해 주세요.')
        setAttempt((count) => count + 1)
        return
      case 'VALIDATION_ERROR':
        setNameError(error.errors[0]?.reason ?? '입력값을 확인해 주세요.')
        nameRef.current?.focus()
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
    if (submitting || unchanged) return

    const problem = validate()
    setNameError(problem)
    setFormError(undefined)
    if (problem) {
      nameRef.current?.focus()
      return
    }
    if (!etag) {
      // 서버가 ETag를 주지 않으면 안전하게 수정할 수 없습니다.
      setFormError('프로필 정보를 확인하지 못했어요. 다시 불러와 주세요.')
      return
    }

    setSubmitting(true)
    try {
      const saved = await updateDisplayName(trimmed, etag)
      updateUser(saved.user)
      const state: ProfileSavedState = { profileSaved: true }
      navigate(accountPath, { replace: true, state })
    } catch (error) {
      handleSubmitError(error)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="account-panel">
      <h1 className="account-panel__title">프로필 수정</h1>
      <p className="account-panel__lead">{lead}</p>

      <div className="account-profile__avatar" aria-hidden="true">
        {avatarInitial(trimmed || user.displayName)}
      </div>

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

          <TextField
            ref={nameRef}
            label="표시 이름"
            name="displayName"
            autoComplete="nickname"
            helper="다른 사람에게 공개되지 않아요."
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            error={nameError}
          />

          {/* 백엔드에는 이메일을 바꾸는 API가 없어 보여 주기만 합니다. */}
          <TextField label="이메일" name="email" value={user.email} readOnly />
        </div>

        <div className="account-panel__buttons">
          <ButtonLink to={accountPath} variant="secondary">
            취소
          </ButtonLink>
          <Button type="submit" disabled={submitting || unchanged}>
            {submitting ? '저장하는 중…' : '저장'}
          </Button>
        </div>
      </form>
    </section>
  )
}
