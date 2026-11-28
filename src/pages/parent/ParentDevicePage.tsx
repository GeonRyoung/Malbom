import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { ApiError } from '../../api/client.ts'
import { approveDevicePairing, getLearnerDevice, revokeLearnerDevice } from '../../api/devices.ts'
import type { LinkedDevice } from '../../api/types.ts'
import checkIcon from '../../assets/icons/check-white.svg'
import chevronIcon from '../../assets/icons/chevron-left.svg'
import infoIcon from '../../assets/icons/info-circle.svg'
import { Button } from '../../components/Button.tsx'
import { CodeInput } from '../../components/CodeInput.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Modal } from '../../components/Modal.tsx'
import { SkeletonCards } from '../../components/Skeleton.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useRole } from '../../roles/useRole.ts'
import { PATHS } from '../../routes/paths.ts'
import { formatDateTime } from '../../utils/date.ts'
import { formatMonthDayWeekdayTime } from '../../utils/week.ts'
import './ParentDevice.css'

const CODE_LENGTH = 6
/** 승인한 뒤 아이 기기에서 연결이 끝나기를 기다리는 간격과 최대 횟수 */
const POLL_MS = 3000
const POLL_MAX = 20

type Device = NonNullable<LinkedDevice['device']>

function approveProblem(error: unknown): { text: string; consent?: boolean } {
  const generic = '연결하지 못했어요. 잠시 후 다시 시도해 주세요.'
  if (!(error instanceof ApiError)) return { text: generic }
  switch (error.code) {
    case 'NOT_FOUND':
      return {
        text: '코드를 찾지 못했어요. 아이패드에 나온 6자리를 다시 확인해 주세요. 이미 쓴 코드는 다시 쓸 수 없어요.',
      }
    case 'PAIRING_EXPIRED':
      return { text: '코드가 만료됐어요. 아이패드에서 새 코드를 받아 주세요.' }
    case 'CONSENT_REQUIRED':
      return {
        text: '보호자 동의가 필요해요. 필수 항목에 동의한 뒤 연결할 수 있어요.',
        consent: true,
      }
    case 'NETWORK_ERROR':
    case 'SERVICE_UNAVAILABLE':
    case 'RATE_LIMITED':
      return { text: error.message }
    default:
      return { text: generic }
  }
}

interface ManageProps {
  learnerId: string
  alias: string
  device: Device | null
  onChanged: () => void
  /** 연결을 끊은 뒤 안내. 기기 정보를 다시 불러오며 화면이 새로 그려져도 남도록 바깥에서 들고 있습니다. */
  notice: string | undefined
  onNotice: (text: string | undefined) => void
}

/** 코드 입력(50)과 연결된 기기(51)를 오가며 보여 줍니다. */
function DeviceManager({ learnerId, alias, device, onChanged, notice, onNotice }: ManageProps) {
  const [replacing, setReplacing] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ text: string; consent?: boolean }>()
  const [confirmRevoke, setConfirmRevoke] = useState(false)
  // 승인한 뒤 아이 기기에서 연결이 끝나기를 기다리는 동안 이전 기기의 연결 시각(없으면 null)을 기억합니다.
  const [waiting, setWaiting] = useState<{ previous: string | null } | null>(null)
  const [stalled, setStalled] = useState(false)

  const connected = device !== null && !replacing && waiting === null

  // 승인하면 아이 기기가 코드를 확인해 연결을 마칩니다. 새 기기가 나타날 때까지 잠시 기다립니다.
  useEffect(() => {
    if (!waiting) return
    const stop = new AbortController()
    const polls = { count: 0 }
    const timer = window.setInterval(async () => {
      polls.count += 1
      try {
        const latest = await getLearnerDevice(learnerId)
        const linkedAt = latest.device?.linkedAt ?? null
        const done =
          latest.device !== null && (waiting.previous === null || linkedAt !== waiting.previous)
        if (stop.signal.aborted) return
        if (done) {
          window.clearInterval(timer)
          setWaiting(null)
          setReplacing(false)
          setCode('')
          onChanged()
          return
        }
      } catch {
        // 한 번 못 받아도 다음에 다시 확인합니다.
      }
      if (!stop.signal.aborted && polls.count >= POLL_MAX) {
        window.clearInterval(timer)
        setStalled(true)
      }
    }, POLL_MS)
    return () => {
      stop.abort()
      window.clearInterval(timer)
    }
  }, [waiting, learnerId, onChanged])

  async function approve() {
    if (busy || code.length !== CODE_LENGTH) return
    setBusy(true)
    setError(undefined)
    onNotice(undefined)
    try {
      await approveDevicePairing(learnerId, code)
      setStalled(false)
      setWaiting({ previous: device?.linkedAt ?? null })
    } catch (caught) {
      setError(approveProblem(caught))
    } finally {
      setBusy(false)
    }
  }

  async function revoke() {
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      await revokeLearnerDevice(learnerId)
      setConfirmRevoke(false)
      onNotice('연결을 끊었어요. 아이패드는 로그아웃돼요.')
      onChanged()
    } catch (caught) {
      setConfirmRevoke(false)
      setError(approveProblem(caught))
    } finally {
      setBusy(false)
    }
  }

  if (waiting) {
    return (
      <>
        <h1 className="pdev__title">아이패드 연결</h1>
        <p className="pdev__box pdev__box--ok" role="status">
          승인했어요. 아이패드에서 연결이 끝나길 기다리고 있어요.
        </p>
        {stalled && (
          <p className="pdev__alert" role="alert">
            아이패드에서 연결이 아직 끝나지 않았어요. 아이패드 화면을 확인해 주세요.
          </p>
        )}
        <Button
          variant="secondary"
          fullWidth
          onClick={() => setWaiting({ previous: waiting.previous })}
        >
          다시 확인하기
        </Button>
      </>
    )
  }

  if (connected && device) {
    return (
      <>
        <h1 className="pdev__title">아이패드 연결</h1>
        {notice && (
          <p className="pdev__box pdev__box--ok" role="status">
            {notice}
          </p>
        )}
        <section className="pdev__banner" aria-label="연결 상태">
          <span className="pdev__check" aria-hidden="true">
            <img src={checkIcon} alt="" width={20} height={20} />
          </span>
          <div className="pdev__banner-text">
            <p className="pdev__banner-title">{alias}의 아이패드가 연결됐어요</p>
            <p className="pdev__banner-sub">아이패드에서 {alias}가 연습할 수 있어요</p>
          </div>
        </section>
        <dl className="pdev__info">
          <div className="pdev__info-row">
            <dt>기기</dt>
            <dd>{`${device.name} · ${alias}`}</dd>
          </div>
          {device.linkedAt && (
            <div className="pdev__info-row">
              <dt>연결한 날</dt>
              <dd>{formatMonthDayWeekdayTime(device.linkedAt)}</dd>
            </div>
          )}
          {device.lastSeenAt && (
            <div className="pdev__info-row">
              <dt>마지막 사용</dt>
              <dd>{formatDateTime(device.lastSeenAt)}</dd>
            </div>
          )}
          {/* 연결은 연결 코드로만 할 수 있어서 방법은 늘 "연결 코드"입니다. */}
          <div className="pdev__info-row">
            <dt>연결 방법</dt>
            <dd>연결 코드</dd>
          </div>
        </dl>
        <p className="pdev__hint">
          연결을 끊어도 {alias}의 기록과 스티커는 그대로예요. 아이패드에서는 로그아웃돼요.
        </p>
        {error && (
          <p className="pdev__alert" role="alert">
            {error.text}
          </p>
        )}
        <Button variant="secondary" fullWidth onClick={() => setReplacing(true)}>
          다른 아이패드로 바꾸기
        </Button>
        <Button
          variant="danger"
          className="pdev__revoke"
          fullWidth
          disabled={busy}
          onClick={() => setConfirmRevoke(true)}
        >
          연결 끊기
        </Button>
        <Link to={PATHS.parentHome} className="btn btn--primary btn--full">
          부모 홈으로 가기
        </Link>

        <Modal
          open={confirmRevoke}
          onClose={() => !busy && setConfirmRevoke(false)}
          title="연결을 끊을까요?"
          description={`${alias}의 기록과 스티커는 그대로 남아요. 아이패드는 로그아웃되고, 다시 연결하려면 새 코드를 입력해야 해요.`}
          actions={
            <>
              <Button variant="danger" fullWidth disabled={busy} onClick={() => void revoke()}>
                {busy ? '끊는 중…' : '연결 끊기'}
              </Button>
              <Button
                variant="secondary"
                fullWidth
                disabled={busy}
                onClick={() => setConfirmRevoke(false)}
              >
                돌아가기
              </Button>
            </>
          }
        />
      </>
    )
  }

  return (
    <>
      <h1 className="pdev__title">아이패드 연결</h1>
      <p className="pdev__lead">{alias}의 아이패드를 연결해요. 한 번에 한 대만 연결돼요.</p>
      {notice && (
        <p className="pdev__box pdev__box--ok" role="status">
          {notice}
        </p>
      )}

      <ol className="pdev__steps">
        <li>
          <span className="pdev__num">1</span>아이패드에서 말봄 앱을 열어요
        </li>
        <li>
          <span className="pdev__num">2</span>화면에 나온 6자리 코드를 아래에 넣어요
        </li>
      </ol>

      <form
        className="pdev__form"
        onSubmit={(event) => {
          event.preventDefault()
          void approve()
        }}
      >
        <CodeInput label="연결 코드" value={code} onChange={setCode} disabled={busy} />
        <p className="pdev__hint pdev__hint--center">코드는 10분 동안 써요</p>
        {error && (
          <p className="pdev__alert" role="alert">
            {error.text}{' '}
            {error.consent && <Link to={PATHS.familyConsent}>보호자 동의하러 가기</Link>}
          </p>
        )}
        <Button type="submit" fullWidth disabled={busy || code.length !== CODE_LENGTH}>
          {busy ? '연결하는 중…' : '연결하기'}
        </Button>
        {replacing && (
          <Button variant="secondary" fullWidth disabled={busy} onClick={() => setReplacing(false)}>
            취소
          </Button>
        )}
      </form>

      <p className="pdev__box pdev__box--info">
        <img src={infoIcon} alt="" width={18} height={18} />
        <span>
          연결하면 이 아이패드는 {alias} 전용이 돼요. 이전에 연결한 아이패드가 있으면 연결이 풀려요.
          아이패드에는 부모 화면이 없어요.
        </span>
      </p>
    </>
  )
}

/**
 * Figma 50·51 · 아이패드 연결(부모 휴대폰): 아이패드에 나온 6자리 코드를 입력해 연결을 승인하고, 연결된 기기를 확인하거나 끊습니다.
 * 시안과 달라진 점(백엔드 계약 기준): QR로 연결하기와 "남은 시간 9:42"(코드는 아이패드가 만들어 휴대폰은 만료 시각을 모름),
 * 승인한 뒤에는 아이패드에서 연결이 끝나길 기다려 새 기기를 보여 줍니다. "연결 방법"은 코드로만 연결할 수 있어서 늘 "연결 코드"입니다.
 */
export function ParentDevicePage() {
  const { context } = useRole()
  const learner = context?.familyLearners[0]
  const [notice, setNotice] = useState<string>()
  const { load, reload } = useLoad(
    async (signal) => (learner ? getLearnerDevice(learner.learnerId, signal) : null),
    [learner?.learnerId],
  )

  if (!context) return <SkeletonCards />
  if (!learner) {
    return (
      <EmptyState
        title="연결할 이용자가 없어요"
        description="초대 메일의 링크로 가족 계정을 먼저 만들어 주세요."
      />
    )
  }
  if (load.status === 'loading') return <SkeletonCards />
  if (load.status === 'error' || !load.data) {
    return (
      <ErrorState
        type="block"
        title="연결 상태를 불러오지 못했어요"
        description="네트워크 연결을 확인한 뒤 다시 시도해 주세요."
        actions={<Button onClick={reload}>다시 불러오기</Button>}
      />
    )
  }
  return (
    <div className="pdev">
      <Link to={PATHS.parentSettings} className="pdev__back">
        <img src={chevronIcon} alt="" width={20} height={20} />
        설정
      </Link>
      <DeviceManager
        key={load.data.device?.linkedAt ?? load.data.device?.name ?? 'none'}
        learnerId={learner.learnerId}
        alias={learner.alias}
        device={load.data.device}
        onChanged={reload}
        notice={notice}
        onNotice={setNotice}
      />
    </div>
  )
}
