import { useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { changePassword } from '../api/account.ts'
import { ApiError } from '../api/client.ts'
import { Button, ButtonLink } from '../components/Button.tsx'
import { PasswordRules } from '../components/PasswordRules.tsx'
import { TextField } from '../components/TextField.tsx'
import { PATHS } from '../routes/paths.ts'
import './AccountForm.css'

// 백엔드(MalBom-was) 계약: 새 비밀번호 15~128자, 현재 비밀번호와 달라야 함.
// Figma 23의 "8자 이상 / 영문과 숫자 포함"은 백엔드 규칙에 맞춰 바꿨습니다.
const PASSWORD_MIN = 15
const PASSWORD_MAX = 128

/** 내 정보 화면이 "비밀번호를 바꿨다"는 안내를 보여 주도록 넘기는 값. */
export interface PasswordChangedState {
  passwordChanged: true
}

type FieldName = 'currentPassword' | 'newPassword' | 'newPasswordConfirm'
type FieldErrors = Partial<Record<FieldName, string>>

const GENERIC_ERROR = '비밀번호를 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.'

/** 한글처럼 두 글자 이상으로 세어지는 문자도 서버와 같은 기준(글자 수)으로 셉니다. */
function countChars(value: string) {
  return [...value].length
}

/** 422 오류의 필드 위치(JSON 포인터, 예: /currentPassword)를 화면의 입력창으로 옮깁니다. */
function fieldFromPointer(pointer: string): FieldName | null {
  const name = pointer.split('/')[1]
  if (name === 'currentPassword' || name === 'newPassword') return name
  return null
}

/** Figma 23 · 비밀번호 변경: 현재 비밀번호를 확인하고 새 비밀번호를 정합니다. */
export function AccountPasswordPage({ accountPath = PATHS.account }: { accountPath?: string }) {
  const navigate = useNavigate()
  const currentRef = useRef<HTMLInputElement>(null)
  const newRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLInputElement>(null)
  const [values, setValues] = useState<Record<FieldName, string>>({
    currentPassword: '',
    newPassword: '',
    newPasswordConfirm: '',
  })
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string>()
  const [submitting, setSubmitting] = useState(false)

  function setValue(name: FieldName, value: string) {
    setValues((current) => ({ ...current, [name]: value }))
  }

  // 입력하는 동안 규칙을 만족하는지 체크리스트로 보여 줍니다.
  const newLength = countChars(values.newPassword)
  const lengthMet = newLength >= PASSWORD_MIN && newLength <= PASSWORD_MAX
  const differentMet =
    values.newPassword !== '' &&
    values.currentPassword !== '' &&
    values.newPassword !== values.currentPassword

  function validate(): FieldErrors {
    const errors: FieldErrors = {}
    if (!values.currentPassword) errors.currentPassword = '현재 비밀번호를 입력해 주세요.'

    if (!values.newPassword) errors.newPassword = '새 비밀번호를 입력해 주세요.'
    else if (newLength < PASSWORD_MIN) {
      errors.newPassword = `비밀번호는 ${PASSWORD_MIN}자 이상으로 입력해 주세요.`
    } else if (newLength > PASSWORD_MAX) {
      errors.newPassword = `비밀번호는 ${PASSWORD_MAX}자 이하로 입력해 주세요.`
    } else if (values.newPassword === values.currentPassword) {
      errors.newPassword = '현재 비밀번호와 다른 비밀번호를 입력해 주세요.'
    }

    if (!values.newPasswordConfirm) errors.newPasswordConfirm = '비밀번호를 한 번 더 입력해 주세요.'
    else if (values.newPassword !== values.newPasswordConfirm) {
      errors.newPasswordConfirm = '두 비밀번호가 서로 달라요.'
    }
    return errors
  }

  function handleSubmitError(error: unknown) {
    if (!(error instanceof ApiError)) {
      setFormError(GENERIC_ERROR)
      return
    }
    switch (error.code) {
      case 'PASSWORD_NOT_ALLOWED':
        // 현재와 같거나 사용할 수 없는 비밀번호(차단 목록)
        setFieldErrors({ newPassword: error.message })
        setValues((current) => ({ ...current, newPassword: '', newPasswordConfirm: '' }))
        newRef.current?.focus()
        return
      case 'CURRENT_PASSWORD_INVALID':
        // 현재 비밀번호가 맞지 않음(403)
        setFieldErrors({ currentPassword: '현재 비밀번호가 맞지 않아요.' })
        setValue('currentPassword', '')
        currentRef.current?.focus()
        return
      case 'VALIDATION_ERROR': {
        const next: FieldErrors = {}
        for (const item of error.errors) {
          const target = fieldFromPointer(item.field)
          if (target) next[target] = item.reason
        }
        if (Object.keys(next).length === 0) {
          setFormError('입력값을 확인해 주세요.')
          return
        }
        setFieldErrors(next)
        if (next.currentPassword) {
          setValue('currentPassword', '')
          currentRef.current?.focus()
        } else {
          newRef.current?.focus()
        }
        return
      }
      case 'RATE_LIMITED':
        // 현재 비밀번호를 연달아 틀리면 제한됩니다.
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

    const errors = validate()
    setFieldErrors(errors)
    setFormError(undefined)

    // 위에서부터 첫 번째 오류 입력창으로 포커스를 옮깁니다.
    const inputs = [
      ['currentPassword', currentRef],
      ['newPassword', newRef],
      ['newPasswordConfirm', confirmRef],
    ] as const
    const firstInvalid = inputs.find(([name]) => errors[name])
    if (firstInvalid) {
      firstInvalid[1].current?.focus()
      return
    }

    setSubmitting(true)
    try {
      await changePassword(values.currentPassword, values.newPassword)
      const state: PasswordChangedState = { passwordChanged: true }
      navigate(accountPath, { replace: true, state })
    } catch (error) {
      handleSubmitError(error)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="account-panel">
      <h1 className="account-panel__title">비밀번호 변경</h1>
      <p className="account-panel__lead">보안을 위해 현재 비밀번호를 먼저 확인해요.</p>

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
            ref={currentRef}
            label="현재 비밀번호"
            type="password"
            name="currentPassword"
            autoComplete="current-password"
            value={values.currentPassword}
            onChange={(event) => setValue('currentPassword', event.target.value)}
            error={fieldErrors.currentPassword}
          />

          <TextField
            ref={newRef}
            label="새 비밀번호"
            type="password"
            name="newPassword"
            autoComplete="new-password"
            placeholder={`${PASSWORD_MIN}자 이상`}
            value={values.newPassword}
            onChange={(event) => setValue('newPassword', event.target.value)}
            error={fieldErrors.newPassword}
          />

          <TextField
            ref={confirmRef}
            label="새 비밀번호 확인"
            type="password"
            name="newPasswordConfirm"
            autoComplete="new-password"
            placeholder="한 번 더 입력해 주세요"
            value={values.newPasswordConfirm}
            onChange={(event) => setValue('newPasswordConfirm', event.target.value)}
            error={fieldErrors.newPasswordConfirm}
          />

          <PasswordRules
            rules={[
              { label: `${PASSWORD_MIN}자 이상`, met: lengthMet },
              { label: '현재 비밀번호와 달라야 해요', met: differentMet },
            ]}
          />
        </div>

        <div className="account-panel__buttons">
          <ButtonLink to={accountPath} variant="secondary">
            취소
          </ButtonLink>
          <Button type="submit" disabled={submitting}>
            {submitting ? '바꾸는 중…' : '비밀번호 변경'}
          </Button>
        </div>
      </form>
    </section>
  )
}
