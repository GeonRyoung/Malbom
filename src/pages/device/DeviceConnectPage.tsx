import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router'
import { ApiError } from '../../api/client.ts'
import { exchangeDevicePairing, getDevicePairing, issueDevicePairing } from '../../api/devices.ts'
import type { DevicePairing } from '../../api/types.ts'
import { useAuth } from '../../auth/useAuth.ts'
import { Button } from '../../components/Button.tsx'
import { Mascot } from '../../components/Mascot.tsx'
import { PATHS } from '../../routes/paths.ts'
import './Device.css'

/** 아이패드에 나온 코드를 부모가 승인했는지 확인하는 간격 */
const POLL_MS = 2500
/** 서버가 코드와 함께 저장하는 기기 이름. 보호자 휴대폰의 연결된 기기 정보에 이대로 나옵니다. */
const DEVICE_NAME = 'iPad (아이패드)'

type Phase =
  | { kind: 'issuing' }
  | { kind: 'waiting'; pairing: DevicePairing }
  | { kind: 'expired' }
  | { kind: 'connected'; alias: string }
  | { kind: 'error'; message: string }

function connectProblem(error: unknown): string {
  const generic = '연결하지 못했어요. 잠시 후 다시 시도해 주세요.'
  if (!(error instanceof ApiError)) return generic
  if (error.code === 'CONSENT_REQUIRED') {
    return '보호자 동의가 필요해요. 부모님이 휴대폰에서 동의한 뒤 새 코드를 받아 주세요.'
  }
  if (error.code === 'PAIRING_EXPIRED') return '코드가 만료됐어요. 새 코드를 받아 주세요.'
  if (['NETWORK_ERROR', 'SERVICE_UNAVAILABLE', 'RATE_LIMITED'].includes(error.code)) {
    return error.message
  }
  return generic
}

/** 6자리 코드를 칸 여섯 개로 보여 줍니다. */
function Code({ code }: { code: string }) {
  return (
    <output className="device__code" aria-label={`연결 코드 ${code.split('').join(' ')}`}>
      {code.split('').map((digit, index) => (
        <span key={index} className="device__digit" aria-hidden="true">
          {digit}
        </span>
      ))}
    </output>
  )
}

/**
 * Figma 48·49 · 아이패드 연결(아이패드): 6자리 코드를 보여 주고 부모님이 휴대폰에서 승인하길 기다렸다가, 승인되면 연결을 마칩니다.
 * 로그인하지 않은 기기에서 열고, 연결이 끝나면 이 기기는 이용자 전용 아이 기기가 됩니다.
 * 시안과 달라진 점(백엔드 계약 기준): "QR을 찍어요"와 QR 그림은 서버에 QR이 없어 뺐습니다(코드 입력만).
 */
export function DeviceConnectPage() {
  const { isAuthenticated, startDeviceSession } = useAuth()
  const navigate = useNavigate()
  const [phase, setPhase] = useState<Phase>({ kind: 'issuing' })
  // 같은 승인을 두 번 교환하지 않도록 합니다.
  const exchanging = useRef(false)
  // 코드를 연달아 받을 때(개발 서버의 이중 실행, 새 코드 받기) 늦게 온 이전 응답은 버립니다.
  const latestIssue = useRef(0)

  const issue = useCallback(async () => {
    exchanging.current = false
    latestIssue.current += 1
    const mine = latestIssue.current
    setPhase({ kind: 'issuing' })
    try {
      const pairing = await issueDevicePairing(DEVICE_NAME)
      if (mine === latestIssue.current) setPhase({ kind: 'waiting', pairing })
    } catch (error) {
      if (mine === latestIssue.current) setPhase({ kind: 'error', message: connectProblem(error) })
    }
  }, [])

  // 화면이 열리면 코드를 받습니다. 이미 로그인한 기기는 아래에서 홈으로 보냅니다.
  useEffect(() => {
    if (!isAuthenticated) void issue()
    // 처음 한 번만 코드를 받습니다.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [])

  const waitingFor = phase.kind === 'waiting' ? phase.pairing : null
  // 코드를 쓸 수 있는 남은 시간(초). 1초마다 다시 셉니다.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!waitingFor) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [waitingFor])
  const secondsLeft = waitingFor
    ? Math.max(0, Math.ceil((Date.parse(waitingFor.expiresAt) - now) / 1000))
    : 0
  useEffect(() => {
    if (!waitingFor) return
    const expiresAt = Date.parse(waitingFor.expiresAt)
    const timer = window.setInterval(async () => {
      if (exchanging.current) return
      if (Date.now() >= expiresAt) {
        window.clearInterval(timer)
        setPhase({ kind: 'expired' })
        return
      }
      try {
        const { status } = await getDevicePairing(waitingFor.pairingId)
        if (status === 'expired') {
          window.clearInterval(timer)
          setPhase({ kind: 'expired' })
        } else if (status === 'approved') {
          exchanging.current = true
          try {
            const session = await exchangeDevicePairing(waitingFor.pairingId)
            window.clearInterval(timer)
            setPhase({ kind: 'connected', alias: session.alias })
            startDeviceSession(session.learnerId)
          } catch (error) {
            if (error instanceof ApiError && error.code === 'PAIRING_NOT_APPROVED') {
              // 승인이 아직 반영되지 않았을 수 있어서 다음 확인 때 다시 시도합니다.
              exchanging.current = false
            } else {
              window.clearInterval(timer)
              setPhase(
                error instanceof ApiError && error.code === 'PAIRING_EXPIRED'
                  ? { kind: 'expired' }
                  : { kind: 'error', message: connectProblem(error) },
              )
            }
          }
        }
      } catch {
        // 한 번 확인하지 못해도 다음에 다시 확인합니다.
      }
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [waitingFor, startDeviceSession])

  // 이미 로그인했거나 연결된 기기는 연결 화면이 필요 없습니다(연결을 방금 마친 경우는 완료 화면을 먼저 보여 줍니다).
  if (isAuthenticated && phase.kind !== 'connected') return <Navigate to={PATHS.home} replace />

  if (phase.kind === 'connected') {
    return (
      <section className="device">
        <Mascot mood="cheer" size={200} label="" />
        <h1 className="device__title">{phase.alias}의 아이패드가 됐어요!</h1>
        <p className="device__lead">이제 같이 연습해 봐요</p>
        <p className="device__chip device__chip--ok">연결됐어요</p>
        <Button
          className="device__button"
          onClick={() => navigate(PATHS.kidHome, { replace: true })}
        >
          시작하기
        </Button>
        <p className="device__hint">부모님 휴대폰에서 연결을 확인했어요</p>
      </section>
    )
  }

  return (
    <section className="device">
      <Mascot mood="think" size={120} label="" />
      <h1 className="device__title">아이패드 연결하기</h1>
      <p className="device__lead">처음 한 번만 해요 · 부모님이 휴대폰으로 해요</p>

      <div className="device__panels">
        <div className="device__panel">
          <h2 className="device__panel-title">연결 코드</h2>
          {waitingFor && <Code code={waitingFor.code} />}
          {phase.kind === 'issuing' && <p className="device__hint">코드를 만드는 중이에요…</p>}
          {waitingFor && (
            <p className="device__chip" role="status">
              부모님을 기다리는 중
            </p>
          )}
          {phase.kind === 'expired' && (
            <p className="device__chip device__chip--warn" role="status">
              코드가 만료됐어요
            </p>
          )}
          {phase.kind === 'error' && (
            <p className="device__alert" role="alert">
              {phase.message}
            </p>
          )}
          <p className="device__hint">
            코드는 10분 동안 써요
            {waitingFor &&
              ` · 남은 시간 ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`}
          </p>
          <Button
            variant="secondary"
            className="device__button"
            disabled={phase.kind === 'issuing'}
            onClick={() => void issue()}
          >
            새 코드 받기
          </Button>
        </div>

        <div className="device__panel">
          <h2 className="device__panel-title">부모님 휴대폰에서</h2>
          <ol className="device__steps">
            <li>
              <span className="device__num">1</span>말봄 앱을 열어요
            </li>
            <li>
              <span className="device__num">2</span>홈에서 ‘아이패드 연결하기’를 눌러요
            </li>
            <li>
              <span className="device__num">3</span>화면에 나온 코드를 넣어요
            </li>
          </ol>
        </div>
      </div>

      <p className="device__hint">연결하면 이 아이패드는 한 아이 전용이 돼요</p>
      <Link to={PATHS.login} className="device__link">
        로그인 화면으로
      </Link>
    </section>
  )
}
