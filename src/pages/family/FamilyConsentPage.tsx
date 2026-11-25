import { useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'
import { getLearnerConsent, setLearnerConsent } from '../../api/family.ts'
import { ApiError } from '../../api/client.ts'
import type { ConsentChoices, ConsentKind } from '../../api/types.ts'
import lockIcon from '../../assets/icons/shield-small.svg'
import { Button } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useRole } from '../../roles/useRole.ts'
import { PATHS } from '../../routes/paths.ts'
import './Family.css'

interface Item {
  kind: ConsentKind
  required: boolean
  title: string
  description: string
}

/** 시안 09의 동의 항목. 필수 세 가지와 선택 한 가지로, 서버의 동의 항목(kind)과 같습니다. */
const ITEMS: readonly Item[] = [
  {
    kind: 'practiceStorage',
    required: true,
    title: '연습 기록 저장',
    description: '이름·소리별 결과·날짜를 저장하고 치료사가 봐요.',
  },
  {
    kind: 'phoneObservationTransfer',
    required: true,
    title: '음성·결과 서버 전송',
    description: '소리와 결과는 분석·AI 설명을 위해 서버로 보내져요. 보관 기간은 확정 후 안내해요.',
  },
  {
    kind: 'localMediaProcessing',
    required: true,
    title: '영상은 기기 안에서만',
    description: '영상은 이 기기 안에서만 처리하고 저장·전송하지 않아요.',
  },
  {
    kind: 'research',
    required: false,
    title: '연구 참여',
    description: '이름을 지운 기록을 평가 비교에 써요.',
  },
]

const REQUIRED = ITEMS.filter((item) => item.required).map((item) => item.kind)

function saveProblem(error: unknown): string {
  const generic = '동의를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.'
  if (!(error instanceof ApiError)) return generic
  if (error.code === 'CONSENT_CHOICES_INVALID') return '동의 항목을 다시 확인해 주세요.'
  if (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN') {
    return '이 가족 계정의 보호자만 동의할 수 있어요.'
  }
  if (['NETWORK_ERROR', 'SERVICE_UNAVAILABLE', 'RATE_LIMITED'].includes(error.code)) {
    return error.message
  }
  return generic
}

function ConsentForm({
  learnerId,
  alias,
  initial,
}: {
  learnerId: string
  alias: string
  initial: ConsentChoices
}) {
  const navigate = useNavigate()
  const [choices, setChoices] = useState<ConsentChoices>(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [declined, setDeclined] = useState(false)

  const allRequired = REQUIRED.every((kind) => choices[kind] === true)

  async function save() {
    if (busy || !allRequired) return
    setBusy(true)
    setError(undefined)
    try {
      await setLearnerConsent(learnerId, { ...choices, research: choices.research === true })
      navigate(PATHS.familyRole, { replace: true })
    } catch (caught) {
      setError(saveProblem(caught))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1 className="family__title">{alias} 님의 보호자 동의</h1>
      <p className="family__lead">동의하기 전에는 영상·음성이 쓰이지 않아요.</p>

      <fieldset className="family__consent">
        <legend className="visually-hidden">보호자 동의 항목</legend>
        {ITEMS.map((item) => (
          <div key={item.kind} className="family__consent-item">
            <Checkbox
              label={
                <>
                  <span
                    className={item.required ? 'family__tag' : 'family__tag family__tag--optional'}
                  >
                    {item.required ? '필수' : '선택'}
                  </span>{' '}
                  <strong>{item.title}</strong>
                </>
              }
              checked={choices[item.kind] === true}
              disabled={busy}
              onChange={(event) =>
                setChoices((current) => ({ ...current, [item.kind]: event.target.checked }))
              }
            />
            <p className="family__hint family__consent-text">{item.description}</p>
          </div>
        ))}
      </fieldset>

      <p className="family__box family__box--note">
        <img src={lockIcon} alt="" width={18} height={18} />
        동의는 설정에서 언제든 철회하고 기록 삭제도 요청할 수 있어요.
      </p>

      {error && (
        <p className="family__alert" role="alert">
          {error}
        </p>
      )}
      {declined && (
        <p className="family__alert family__alert--note" role="status">
          동의하지 않으면 영상·음성을 쓰는 연습을 시작할 수 없어요. 나중에 설정에서 동의할 수
          있어요.
        </p>
      )}

      <div className="family__actions family__actions--bottom">
        <Button fullWidth disabled={!allRequired || busy} onClick={() => void save()}>
          {busy ? '저장하는 중…' : '필수 항목에 동의하고 시작'}
        </Button>
        {declined ? (
          <Button
            variant="secondary"
            fullWidth
            onClick={() => navigate(PATHS.familyRole, { replace: true })}
          >
            동의 없이 계속하기
          </Button>
        ) : (
          <Button variant="secondary" fullWidth disabled={busy} onClick={() => setDeclined(true)}>
            동의하지 않아요
          </Button>
        )}
      </div>
    </>
  )
}

/**
 * Figma 09 · 보호자 동의: 필수 3가지(연습 기록 저장, 음성·결과 서버 전송, 영상은 기기 안에서만)와 선택 1가지(연구 참여)를 받습니다.
 * 시안은 필수 항목이 처음부터 체크돼 있지만, 동의는 직접 고르는 것이라서 모두 꺼진 채로 시작합니다.
 * 동의 전에 영상·음성을 쓰지 않는 것은 연습 화면(이후 이슈)이 지키고, 여기서는 동의를 저장하고 다음으로 보냅니다.
 */
export function FamilyConsentPage() {
  const location = useLocation()
  const { context } = useRole()
  const stateLearnerId = (location.state as { learnerId?: unknown } | null)?.learnerId
  const learner =
    context?.familyLearners.find((item) => item.learnerId === stateLearnerId) ??
    context?.familyLearners[0]
  const learnerId = typeof stateLearnerId === 'string' ? stateLearnerId : learner?.learnerId

  const { load, reload } = useLoad(
    async (signal) => (learnerId ? getLearnerConsent(learnerId, signal) : null),
    [learnerId],
  )

  // 연결된 이용자가 없으면 동의할 대상이 없습니다.
  if (!learnerId) {
    if (context) return <Navigate to={PATHS.home} replace />
    return <LoadingState />
  }
  if (load.status === 'loading') return <LoadingState />
  if (load.status === 'error' || !load.data) {
    return (
      <ErrorState
        type="block"
        title="동의 내용을 불러오지 못했어요"
        description="네트워크 연결을 확인한 뒤 다시 시도해 주세요."
        actions={<Button onClick={reload}>다시 불러오기</Button>}
      />
    )
  }
  return (
    <ConsentForm
      key={learnerId}
      learnerId={learnerId}
      alias={learner?.alias ?? '이용자'}
      initial={load.data.choices}
    />
  )
}
