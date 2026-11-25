import { Link, useLocation, useNavigate } from 'react-router'
import { getCurrentPolicies } from '../../api/registration.ts'
import { listInstitutionLearners } from '../../api/institution.ts'
import checkOkIcon from '../../assets/icons/check-ok.svg'
import { useAuth } from '../../auth/useAuth.ts'
import { Button, ButtonLink } from '../../components/Button.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useInstitution } from '../../roles/useInstitution.ts'
import { PATHS } from '../../routes/paths.ts'
import { formatDate } from '../../utils/date.ts'
import { avatarInitial } from '../../utils/user.ts'
import './TherapistAccount.css'

/**
 * Figma 57 · 내 정보(치료사 화면): 계정 정보, 계정 보안, 약관, 계정 삭제.
 * 시안과 달라진 점(백엔드 계약 기준, #3):
 * - 연락처·자격(예: 언어재활사 2급)은 계정 API에 없어 보여 주지 않습니다.
 * - "비밀번호 마지막 변경"과 "로그인한 기기"는 조회 API가 없어 뺐습니다.
 * - 약관은 동의한 날짜 대신 지금 적용되는 약관의 버전을 보여 줍니다(동의 일시 조회 API가 없음).
 */
export function TherapistAccountPage() {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const institution = useInstitution()
  const state = location.state as { passwordChanged?: unknown; profileSaved?: unknown } | null
  const notice = state?.passwordChanged
    ? '비밀번호를 바꿨어요.'
    : state?.profileSaved
      ? '프로필을 저장했어요.'
      : undefined

  const { load: learners } = useLoad(
    async (signal) =>
      institution
        ? (await listInstitutionLearners(institution.institutionId, {}, signal)).length
        : null,
    [institution?.institutionId],
  )
  const { load: policies } = useLoad((signal) => getCurrentPolicies(signal), [])

  if (!user) return null

  async function handleSignOut() {
    await signOut()
    navigate(PATHS.login, { replace: true })
  }

  return (
    <div className="tacct">
      <header className="tacct__top">
        <div>
          <h1 className="tacct__title">내 정보</h1>
          <p className="tacct__sub">내 계정과 약관 동의 기록을 확인해요</p>
        </div>
        <div className="tacct__actions">
          <Button variant="secondary" onClick={() => void handleSignOut()}>
            로그아웃
          </Button>
          <ButtonLink to={PATHS.therapistAccountProfile}>프로필 수정</ButtonLink>
        </div>
      </header>

      {notice && (
        <p className="tacct__notice" role="status">
          {notice}
        </p>
      )}

      <div className="tacct__grid">
        <section className="tacct__card" aria-labelledby="tacct-profile">
          <div className="tacct__who">
            <span className="tacct__avatar" aria-hidden="true">
              {avatarInitial(user.displayName)}
            </span>
            <div>
              <h2 id="tacct-profile" className="tacct__name">
                {user.displayName}
              </h2>
              <p className="tacct__hint">담당 치료사</p>
            </div>
          </div>
          <dl className="tacct__info">
            {institution && (
              <div className="tacct__info-row">
                <dt>소속 기관</dt>
                <dd>{institution.name}</dd>
              </div>
            )}
            <div className="tacct__info-row">
              <dt>이메일</dt>
              <dd>{user.email}</dd>
            </div>
            <div className="tacct__info-row">
              <dt>가입일</dt>
              <dd>{formatDate(user.createdAt)}</dd>
            </div>
            {institution && (
              <div className="tacct__info-row">
                <dt>담당 이용자</dt>
                <dd>
                  {learners.status === 'ready' && learners.data !== null
                    ? `${learners.data}명`
                    : '—'}
                </dd>
              </div>
            )}
          </dl>
          <p className="tacct__badge">
            <img src={checkOkIcon} alt="" width={14} height={14} />
            메일 인증됨
          </p>
          <ButtonLink to={PATHS.therapistAccountProfile} variant="secondary" fullWidth>
            프로필 수정
          </ButtonLink>
        </section>

        <div className="tacct__col">
          <section className="tacct__card" aria-labelledby="tacct-security">
            <h2 id="tacct-security" className="tacct__card-title">
              계정 보안
            </h2>
            <div className="tacct__row">
              <div>
                <p className="tacct__label">비밀번호</p>
                <p className="tacct__hint">정기적으로 바꾸면 계정을 더 안전하게 지킬 수 있어요.</p>
              </div>
              <ButtonLink to={PATHS.therapistAccountPassword} variant="secondary">
                비밀번호 변경
              </ButtonLink>
            </div>
          </section>

          <section className="tacct__card" aria-labelledby="tacct-policies">
            <h2 id="tacct-policies" className="tacct__card-title">
              약관·동의 기록
            </h2>
            {policies.status === 'ready' ? (
              <ul className="tacct__policies">
                <li>
                  <span>이용약관 v{policies.data.terms.version}</span>
                  <a href={policies.data.terms.documentUrl} target="_blank" rel="noreferrer">
                    보기
                  </a>
                </li>
                <li>
                  <span>개인정보 처리방침 v{policies.data.privacy.version}</span>
                  <a href={policies.data.privacy.documentUrl} target="_blank" rel="noreferrer">
                    보기
                  </a>
                </li>
              </ul>
            ) : (
              <p className="tacct__hint">
                {policies.status === 'loading' ? '불러오는 중…' : '약관 정보를 불러오지 못했어요.'}
              </p>
            )}
            <p className="tacct__hint">약관이 바뀌면 로그인 직후에 다시 동의를 받아요.</p>
          </section>

          <section className="tacct__card" aria-labelledby="tacct-delete">
            <h2 id="tacct-delete" className="tacct__card-title">
              계정
            </h2>
            <p className="tacct__row">
              <Link to={PATHS.therapistAccountDelete} className="tacct__danger">
                계정 삭제
              </Link>
              <span className="tacct__hint">삭제하면 되돌릴 수 없어요.</span>
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}
