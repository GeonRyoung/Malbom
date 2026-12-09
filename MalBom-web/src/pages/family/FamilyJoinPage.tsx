import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { acceptFamilyInvitation, previewFamilyInvitation } from '../../api/family.ts'
import { ApiError } from '../../api/client.ts'
import checkOkIcon from '../../assets/icons/check-ok.svg'
import { useAuth } from '../../auth/useAuth.ts'
import { Button, ButtonLink } from '../../components/Button.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useFragmentToken } from '../../hooks/useFragmentToken.ts'
import { useLoad } from '../../hooks/useLoad.ts'
import { useRole } from '../../roles/useRole.ts'
import { PATHS } from '../../routes/paths.ts'
import { formatDate } from '../../utils/date.ts'
import {
  clearPendingInvite,
  readPendingInvite,
  savePendingInvite,
} from '../../utils/familyInvite.ts'
import './Family.css'

const TOKEN_PATTERN = /^[a-f0-9]{64}$/

/** 수락 오류를 화면 문구로 바꿉니다. 토큰이 더는 쓸 수 없는 경우(`closed`)는 기억해 둔 토큰도 지웁니다. */
function acceptProblem(error: unknown): { text: string; closed: boolean } {
  const generic = '초대를 수락하지 못했어요. 잠시 후 다시 시도해 주세요.'
  if (!(error instanceof ApiError)) return { text: generic, closed: false }
  switch (error.code) {
    case 'INVITATION_EXPIRED':
      return {
        text: '초대가 만료됐어요. 치료사에게 초대를 다시 보내 달라고 해 주세요.',
        closed: true,
      }
    case 'FAMILY_ALREADY_LINKED':
      return { text: '이 계정에는 이미 연결된 가족이 있어요.', closed: true }
    case 'INVITATION_CLOSED':
      return { text: '이미 수락했거나 취소된 초대예요.', closed: true }
    case 'NOT_FOUND':
      return {
        text: '이 초대를 받은 이메일의 계정으로 로그인해 주세요. 다른 이메일로 가입했다면 로그아웃한 뒤 초대받은 이메일로 다시 로그인해 주세요.',
        closed: false,
      }
    case 'NETWORK_ERROR':
    case 'SERVICE_UNAVAILABLE':
    case 'RATE_LIMITED':
      return { text: error.message, closed: false }
    default:
      return { text: generic, closed: false }
  }
}

function Invite({ token, onClosed }: { token: string; onClosed: () => void }) {
  const { user, status, signOut } = useAuth()
  const { reload } = useRole()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const { load, reload: reloadPreview } = useLoad(
    (signal) => previewFamilyInvitation(token, signal),
    [token],
  )

  async function accept() {
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      const accepted = await acceptFamilyInvitation(token)
      clearPendingInvite()
      // 연결된 이용자가 생겼으니 역할 정보를 다시 불러옵니다.
      reload()
      navigate(PATHS.familyConsent, { replace: true, state: { learnerId: accepted.learnerId } })
    } catch (caught) {
      const problem = acceptProblem(caught)
      if (problem.closed) {
        clearPendingInvite()
        onClosed()
      }
      setError(problem.text)
    } finally {
      setBusy(false)
    }
  }

  if (load.status === 'loading') return <LoadingState />

  if (load.status === 'error') {
    const expired = load.error instanceof ApiError && load.error.code === 'INVITATION_EXPIRED'
    const unreachable =
      load.error instanceof ApiError &&
      ['NETWORK_ERROR', 'SERVICE_UNAVAILABLE', 'RATE_LIMITED'].includes(load.error.code)
    return (
      <>
        <h1 className="family__title">초대를 확인하지 못했어요</h1>
        <p className="family__lead">
          {expired
            ? '초대가 만료됐어요. 치료사에게 초대를 다시 보내 달라고 해 주세요.'
            : unreachable
              ? '네트워크 연결을 확인한 뒤 다시 시도해 주세요.'
              : '이미 수락했거나 취소된 초대일 수 있어요. 메일의 링크를 다시 확인해 주세요.'}
        </p>
        {unreachable && <Button onClick={reloadPreview}>다시 시도하기</Button>}
        <ButtonLink to={PATHS.login} variant="secondary">
          로그인 화면으로
        </ButtonLink>
      </>
    )
  }

  const { institutionName, alias, expiresAt } = load.data
  const loggedIn = status === 'authenticated' && user

  return (
    <>
      <h1 className="family__title">가족 계정을 만들어요</h1>
      <p className="family__lead">
        부모 1명과 아이 1명이 한 가족 계정을 써요. 로그인하면 “부모인가요? 아이인가요?”를 골라요.
      </p>

      <section className="family__box family__box--ok" aria-label="초대 확인">
        <p className="family__box-title">
          <img src={checkOkIcon} alt="" width={18} height={18} />
          초대를 확인했어요
        </p>
        <p className="family__box-main">{institutionName}</p>
        <p className="family__hint">초대받은 이용자: {alias}</p>
        <p className="family__hint">{formatDate(expiresAt)}까지 쓸 수 있어요.</p>
      </section>

      {error && (
        <p className="family__alert" role="alert">
          {error}
        </p>
      )}

      {loggedIn ? (
        <div className="family__actions">
          <p className="family__hint">
            {user.email} 계정으로 수락해요. 초대를 받은 이메일이 아니면 수락되지 않아요.
          </p>
          <Button fullWidth disabled={busy} onClick={() => void accept()}>
            {busy ? '수락하는 중…' : '초대 수락하기'}
          </Button>
          <button
            type="button"
            className="family__link"
            onClick={() => void signOut().then(() => navigate(PATHS.login, { replace: true }))}
          >
            다른 계정으로 로그인
          </button>
        </div>
      ) : (
        <div className="family__actions">
          <p className="family__hint">
            초대를 받은 이메일로 계정을 만들거나 로그인한 뒤에 수락할 수 있어요. 동의 전에는
            영상·음성이 쓰이지 않아요.
          </p>
          <ButtonLink to={PATHS.signup} fullWidth>
            계정 만들기
          </ButtonLink>
          <p className="family__hint family__hint--center">
            이미 계정이 있나요?{' '}
            <Link to={PATHS.login} state={{ from: { pathname: PATHS.familyJoin } }}>
              로그인
            </Link>
          </p>
        </div>
      )}
    </>
  )
}

/**
 * Figma 08 · 가족 계정 만들기: 초대 메일의 링크(`/family/join#token=…`)로 들어와 초대를 확인하고, 초대받은 이메일의 계정으로 수락합니다.
 * 시안과 달라진 점(백엔드 계약 기준):
 * - 시안의 "초대 코드 SUN-4821"은 서버가 메일 링크의 토큰(64자)을 쓰므로 링크로 확인하고, 초대한 치료사 이름 대신 기관 이름과 이용자 이름을 보여 줍니다.
 * - 계정 만들기는 이메일 인증이 필요해서 화면 안의 이메일·비밀번호 폼 대신 기존 회원가입으로 보냅니다. 인증 뒤 로그인하면 이 화면으로 이어집니다.
 */
export function FamilyJoinPage() {
  const [link] = useFragmentToken()
  const [closed, setClosed] = useState(false)
  const linkToken = link.status === 'valid' && TOKEN_PATTERN.test(link.token) ? link.token : null
  // 링크의 토큰이 있으면 이 탭에 기억해, 로그인·가입하는 동안 화면이 바뀌어도 이어 갑니다.
  useEffect(() => {
    if (linkToken) savePendingInvite(linkToken)
  }, [linkToken])
  const token = linkToken ?? (closed ? null : readPendingInvite())

  if (!token || !TOKEN_PATTERN.test(token)) {
    return (
      <>
        <h1 className="family__title">초대 링크가 필요해요</h1>
        <p className="family__lead">
          치료사가 보낸 초대 메일의 “가족 계정 만들기” 링크로 들어와 주세요. 링크가 이상하거나
          만료됐다면 치료사에게 초대를 다시 보내 달라고 해 주세요.
        </p>
        <ButtonLink to={PATHS.login} variant="secondary">
          로그인 화면으로
        </ButtonLink>
      </>
    )
  }
  return <Invite key={token} token={token} onClosed={() => setClosed(true)} />
}
