import { useRef, useState, type FormEvent } from 'react'
import { ApiError } from '../../api/client.ts'
import { inviteFamily } from '../../api/institution.ts'
import type { FamilyInvite, InviteRequest } from '../../api/types.ts'
import { Button } from '../../components/Button.tsx'
import { ChoiceChips } from '../../components/ChoiceChips.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { Modal } from '../../components/Modal.tsx'
import { TextField } from '../../components/TextField.tsx'
import { useTherapistContext } from '../../layouts/useTherapistContext.ts'
import { formatDate } from '../../utils/date.ts'
import { deliveryLabel } from '../../utils/learner.ts'
import './InviteDialog.css'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// 백엔드 규칙: 이메일은 공백·한글 없이 화면에 찍히는 ASCII 문자만, 254자 이하
const ASCII_PATTERN = /^[\x21-\x7E]+$/
const ALIAS_MAX = 60
const EMAIL_MAX = 254

const TYPES = [
  { value: 'child', label: '아동' },
  { value: 'adult', label: '청소년·성인' },
] as const

/** 서버 오류를 화면 문구로 바꿉니다. */
function toMessage(error: unknown): string {
  const generic = '초대를 보내지 못했어요. 잠시 후 다시 시도해 주세요.'
  if (!(error instanceof ApiError)) return generic
  switch (error.code) {
    case 'VALIDATION_ERROR':
      return '입력한 내용을 확인해 주세요. 이메일은 영문·숫자 주소만 쓸 수 있어요.'
    case 'RATE_LIMITED':
      return error.retryAfter ? `${error.message} (${error.retryAfter}초 뒤)` : error.message
    case 'NETWORK_ERROR':
    case 'SERVICE_UNAVAILABLE':
    case 'INVALID_RESPONSE':
      return error.message
    default:
      return generic
  }
}

interface InviteFormProps {
  institutionId: string
  onClose: () => void
  onInvited: () => void
}

/** 모달이 열릴 때마다 새로 그려져서 입력값과 결과가 처음 상태로 시작합니다. */
function InviteForm({ institutionId, onClose, onInvited }: InviteFormProps) {
  const { subscription } = useTherapistContext()
  const aliasRef = useRef<HTMLInputElement>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const [type, setType] = useState<InviteRequest['learnerType']>('child')
  const [alias, setAlias] = useState('')
  const [email, setEmail] = useState('')
  const [startAssessment, setStartAssessment] = useState(false)
  const [shareResults, setShareResults] = useState(false)
  const [aliasError, setAliasError] = useState<string>()
  const [emailError, setEmailError] = useState<string>()
  const [formError, setFormError] = useState<string>()
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState<{ invite: FamilyInvite; alias: string; email: string }>()
  // 같은 요청을 다시 보낼 때(예: 네트워크 오류 뒤)는 같은 키를 써서 이용자가 둘 만들어지지 않게 합니다.
  // 내용을 고쳤다면 다른 요청이라 새 키를 씁니다.
  const attempt = useRef<{ body: string; key: string } | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return

    const trimmedAlias = alias.trim()
    const trimmedEmail = email.trim()
    setFormError(undefined)
    const nextAliasError = !trimmedAlias
      ? '이름을 입력해 주세요.'
      : [...trimmedAlias].length > ALIAS_MAX
        ? `이름은 ${ALIAS_MAX}자 이하로 입력해 주세요.`
        : undefined
    const nextEmailError = !trimmedEmail
      ? type === 'child'
        ? '보호자 이메일을 입력해 주세요.'
        : '이메일을 입력해 주세요.'
      : !EMAIL_PATTERN.test(trimmedEmail) ||
          !ASCII_PATTERN.test(trimmedEmail) ||
          trimmedEmail.length > EMAIL_MAX
        ? '영문·숫자로 된 이메일 형식을 확인해 주세요.'
        : undefined
    setAliasError(nextAliasError)
    setEmailError(nextEmailError)
    if (nextAliasError) return aliasRef.current?.focus()
    if (nextEmailError) return emailRef.current?.focus()

    const request: InviteRequest = {
      learnerType: type,
      alias: trimmedAlias,
      guardianEmail: trimmedEmail,
      startAssessment,
      shareResults,
    }
    const body = JSON.stringify(request)
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() }

    setSubmitting(true)
    try {
      const invite = await inviteFamily(institutionId, request, attempt.current.key)
      setDone({ invite, alias: trimmedAlias, email: trimmedEmail })
      onInvited()
    } catch (error) {
      setFormError(toMessage(error))
    } finally {
      setSubmitting(false)
    }
  }

  if (done) {
    return (
      <div className="invite__done" role="status">
        <p>
          <strong>{done.alias}</strong> 님의 초대를 <strong>{done.email}</strong>(으)로 보냈어요.
        </p>
        <p>
          {deliveryLabel(done.invite.deliveryStatus)}. 초대는 {formatDate(done.invite.expiresAt)}
          까지 쓸 수 있어요. 이용자 상세에서 다시 보내거나 취소할 수 있어요.
        </p>
        <Button fullWidth onClick={onClose}>
          확인
        </Button>
      </div>
    )
  }

  return (
    <form className="invite" noValidate onSubmit={handleSubmit} aria-busy={submitting}>
      {formError && (
        <p className="invite__error" role="alert">
          {formError}
        </p>
      )}

      <div className="invite__group">
        <p className="invite__label">이용자 구분</p>
        <ChoiceChips options={TYPES} value={type} onChange={setType} label="이용자 구분" />
      </div>

      <TextField
        ref={aliasRef}
        label="이름 (또는 별칭)"
        name="alias"
        autoComplete="off"
        value={alias}
        onChange={(event) => setAlias(event.target.value)}
        error={aliasError}
      />

      <TextField
        ref={emailRef}
        label={type === 'child' ? '보호자 이메일' : '초대 메일을 받을 이메일'}
        type="email"
        name="guardianEmail"
        autoComplete="off"
        inputMode="email"
        placeholder="guardian@example.com"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={emailError}
      />

      <div className="invite__options">
        <Checkbox
          label="시작 평가(사전 평가)를 함께 진행"
          checked={startAssessment}
          onChange={(event) => setStartAssessment(event.target.checked)}
        />
        <Checkbox
          label="보호자 앱에 연습 결과 공유"
          checked={shareResults}
          onChange={(event) => setShareResults(event.target.checked)}
        />
      </div>

      {/* 시안의 기관 코드 복사와 추가 요금 문구는 넣지 않았습니다: 기관 코드는 API로 받을 수 없고, 요금은 확정 전입니다(#59). */}
      {subscription && (
        <p className="invite__note">
          현재 이용자 {subscription.seatsUsed}
          {subscription.seatsIncluded === null ? '' : ` / ${subscription.seatsIncluded}`}명
        </p>
      )}

      <div className="invite__buttons">
        <Button type="button" variant="secondary" fullWidth onClick={onClose}>
          취소
        </Button>
        <Button type="submit" fullWidth disabled={submitting}>
          {submitting ? '보내는 중…' : '초대 보내기'}
        </Button>
      </div>
    </form>
  )
}

interface InviteDialogProps {
  open: boolean
  onClose: () => void
  institutionId: string
  /** 초대를 보낸 직후(이용자 목록을 다시 불러오는 데 씁니다) */
  onInvited: () => void
}

/**
 * Figma 03 · 이용자 초대: 대시보드 위에 뜨는 창. 구분·이름·이메일·시작 평가·결과 공유를 받아 초대를 보냅니다.
 * 보낸 뒤에는 결과(누구에게, 메일 발송 상태, 유효 기간)를 같은 창에서 알려 줍니다.
 */
export function InviteDialog({ open, onClose, institutionId, onInvited }: InviteDialogProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="이용자 초대"
      description="초대 메일이 가요. 메일의 링크로 로그인해 수락하면 이용자 연결이 끝나요."
    >
      {open && <InviteForm institutionId={institutionId} onClose={onClose} onInvited={onInvited} />}
    </Modal>
  )
}
