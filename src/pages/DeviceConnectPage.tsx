import { useState } from 'react'
import { Link, Navigate } from 'react-router'
import { exchangePair, isPair, issuePair, resumeDevice, type Pair } from '../api/familyConnection'
import { useAuth } from '../auth/useAuth'
import { Button } from '../components/Button'
import { Mascot } from '../components/Mascot'
import { PATHS } from '../routes/paths'
import './Connection.css'

const storageKey = 'malbom.device-pair'
function readPair(): Pair | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null')
    return isPair(value) && Date.parse(value.expiresAt) > Date.now() ? value : null
  } catch {
    return null
  }
}
export function DeviceConnectPage() {
  const { isAuthenticated } = useAuth()
  const [pair, setPair] = useState(readPair)
  const [connected, setConnected] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (isAuthenticated) return <Navigate to={PATHS.home} replace />
  async function connect(action: 'issue' | 'exchange' | 'resume') {
    setBusy(true)
    setError('')
    try {
      if (action === 'issue') {
        const next = await issuePair()
        setPair(next)
        try {
          sessionStorage.setItem(storageKey, JSON.stringify(next))
        } catch {
          /* The code remains available in this tab. */
        }
      } else {
        if (action === 'resume') await resumeDevice()
        else if (pair) await exchangePair(pair.pairingId)
        setConnected(true)
        try {
          sessionStorage.removeItem(storageKey)
        } catch {
          /* Session cookies hold the binding. */
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '기기 연결을 확인해 주세요.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="connection connection--kid">
      <Mascot size={85} label="" />
      {connected ? (
        <>
          <h1>아이 기기가 연결됐어요!</h1>
          <p>이제 이 기기에서 연습할 수 있어요.</p>
          <a className="btn btn--primary" href={PATHS.kidWelcome}>
            시작하기
          </a>
        </>
      ) : (
        <>
          <h1>아이 기기 연결하기</h1>
          <p>보호자 휴대폰에서 ‘아이 기기 연결’을 열고 여기에 표시된 숫자를 입력해 주세요.</p>
          {pair && (
            <>
              <output className="connection__code" aria-label="연결 코드">
                {pair.code}
              </output>
              <small>
                {new Date(pair.expiresAt).toLocaleTimeString('ko-KR', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                까지 사용할 수 있어요.
              </small>
              <Button disabled={busy} onClick={() => connect('exchange')}>
                보호자 승인 확인
              </Button>
            </>
          )}
          <Button
            variant={pair ? 'secondary' : 'primary'}
            disabled={busy}
            onClick={() => connect('issue')}
          >
            {pair ? '새 코드 받기' : '연결 코드 받기'}
          </Button>
          <button disabled={busy} onClick={() => connect('resume')}>
            이미 연결한 기기로 계속하기
          </button>
          <Link to={PATHS.login}>로그인으로 돌아가기</Link>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </main>
  )
}
export function KidWelcomePage() {
  return (
    <section className="connection connection--kid">
      <Mascot size={85} label="" />
      <h1>누구예요?</h1>
      <Link className="btn btn--primary" to={PATHS.kidHome + '/practice/notice'}>
        저예요 · 연습 시작
      </Link>
      <Link to={PATHS.kidHome + '/practice/notice'}>어른이에요 · 영상·음성 안내 보기</Link>
    </section>
  )
}
