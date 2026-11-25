import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { acceptInvitation, previewInvitation } from '../api/familyConnection'
import { useAuth } from '../auth/useAuth'
import { Button } from '../components/Button'
import { FAMILY_AUTH } from '../routes/familyEntry'
import { PATHS } from '../routes/paths'
import './Connection.css'

export function FamilyInvitationPage() {
  const location = useLocation()
  const { user, signOut } = useAuth()
  const [token, setToken] = useState(
    () => new URLSearchParams(location.hash.slice(1)).get('token') ?? '',
  )
  const [preview, setPreview] = useState<{ institutionName: string; alias: string }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const readHash = () => {
      if (!window.location.hash) return
      setToken(new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '')
      history.replaceState(history.state, '', window.location.pathname)
    }
    readHash()
    window.addEventListener('hashchange', readHash)
    return () => window.removeEventListener('hashchange', readHash)
  }, [])
  useEffect(() => {
    const ctrl = new AbortController()
    setPreview(undefined)
    setError('')
    if (!/^[a-f0-9]{64}$/.test(token)) {
      setError('치료사가 보낸 가족 초대 메일에서 링크를 열어 주세요.')
      return
    }
    previewInvitation(token, ctrl.signal)
      .then(setPreview)
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e.message)
      })
    return () => ctrl.abort()
  }, [token])
  async function accept() {
    setBusy(true)
    setError('')
    try {
      await acceptInvitation(token)
      window.location.replace(PATHS.parentConnect)
    } catch (e) {
      setError(e instanceof Error ? e.message : '초대를 수락할 수 없어요.')
      setBusy(false)
    }
  }
  return (
    <section className="connection">
      <h1>가족 계정을 연결해요</h1>
      {preview && (
        <>
          <p>
            <strong>{preview.institutionName}</strong>에서 {preview.alias}의 보호자를 초대했어요.
          </p>
          {user ? (
            <p>
              {user.email} 계정으로 연결해요.{' '}
              <button type="button" onClick={() => void signOut()}>
                계정 바꾸기
              </button>
            </p>
          ) : (
            <p>초대받은 이메일로 가입하고 로그인한 뒤 이 창에서 초대를 수락하세요.</p>
          )}
          {!user && (
            <div className="connection__links">
              <Link to={FAMILY_AUTH.signup} target="_blank" rel="noopener">
                가족 계정 만들기
              </Link>
              <Link to={FAMILY_AUTH.login} target="_blank" rel="noopener">
                보호자 로그인
              </Link>
            </div>
          )}
          <Button fullWidth disabled={busy} onClick={accept}>
            이 가족 초대 수락
          </Button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {!error && !preview && <p role="status">초대를 확인하고 있어요.</p>}
    </section>
  )
}
