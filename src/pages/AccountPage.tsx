import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { getPracticeStatistics } from '../api/account.ts'
import { ApiError } from '../api/client.ts'
import type { PracticeStatistics } from '../api/types.ts'
import checkOkIcon from '../assets/icons/check-ok.svg'
import { useAuth } from '../auth/useAuth.ts'
import { ButtonLink } from '../components/Button.tsx'
import { PATHS } from '../routes/paths.ts'
import { formatDate, recentDays } from '../utils/date.ts'
import './AccountPage.css'

const SUMMARY_DAYS = 30

type SummaryState =
  | { status: 'loading' }
  | { status: 'ready'; statistics: PracticeStatistics }
  | { status: 'error'; message: string }

/** Figma 21 · 내 정보: 계정 정보와 최근 30일 학습 요약. */
export function AccountPage() {
  const { user } = useAuth()
  const location = useLocation()
  // 비밀번호 변경(23)을 마치고 넘어온 경우
  const state = location.state as { passwordChanged?: unknown; profileSaved?: unknown } | null
  const notice = state?.passwordChanged
    ? '비밀번호를 바꿨어요.'
    : state?.profileSaved
      ? '프로필을 저장했어요.'
      : undefined
  const [summary, setSummary] = useState<SummaryState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { from, to } = recentDays(SUMMARY_DAYS)
    getPracticeStatistics(from, to, controller.signal)
      .then((statistics) => setSummary({ status: 'ready', statistics }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setSummary({
          status: 'error',
          message:
            error instanceof ApiError
              ? error.message
              : '학습 요약을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.',
        })
      })
    return () => controller.abort()
  }, [attempt])

  function reload() {
    setSummary({ status: 'loading' })
    setAttempt((count) => count + 1)
  }

  if (!user) return null

  return (
    <>
      <div className="account-title">
        <h1>내 정보</h1>
        <ButtonLink to={PATHS.practice} variant="secondary">
          연습으로 돌아가기
        </ButtonLink>
      </div>

      {notice && (
        <p className="account-notice" role="status">
          {notice}
        </p>
      )}

      <div className="account-row">
        <section className="account-card" aria-labelledby="account-info-title">
          <h2 id="account-info-title">계정 정보</h2>
          <dl className="account-info">
            <div className="account-info__row">
              <dt>표시 이름</dt>
              <dd>{user.displayName}</dd>
              <Link to={PATHS.accountProfile}>수정</Link>
            </div>
            <div className="account-info__row">
              <dt>이메일</dt>
              <dd>{user.email}</dd>
              <p className="account-badge">
                <img src={checkOkIcon} alt="" width={14} height={14} />
                인증 완료
              </p>
            </div>
            <div className="account-info__row">
              <dt>비밀번호</dt>
              <dd aria-label="표시하지 않음">••••••••••</dd>
              <Link to={PATHS.accountPassword}>변경</Link>
            </div>
            <div className="account-info__row">
              <dt>가입일</dt>
              <dd>{formatDate(user.createdAt)}</dd>
            </div>
          </dl>
        </section>

        <section className="account-card account-card--gap" aria-labelledby="account-summary-title">
          <div className="account-card__head">
            <h2 id="account-summary-title">학습 요약 · 최근 {SUMMARY_DAYS}일</h2>
            <Link to={PATHS.accountStatistics}>통계 보기</Link>
          </div>
          <SummaryTiles summary={summary} onRetry={reload} />
        </section>
      </div>
    </>
  )
}

function SummaryTiles({ summary, onRetry }: { summary: SummaryState; onRetry: () => void }) {
  if (summary.status === 'loading') {
    return (
      <p className="account-summary__status" role="status">
        불러오는 중…
      </p>
    )
  }
  if (summary.status === 'error') {
    return (
      <p className="account-summary__status account-summary__status--error" role="alert">
        {summary.message}{' '}
        <button type="button" onClick={onRetry}>
          다시 불러오기
        </button>
      </p>
    )
  }

  const { totals, daily } = summary.statistics
  // 시도를 기록했거나 연습을 시작한 날을 "연습한 날"로 셉니다.
  const practicedDays = daily.filter((day) => day.attemptsRecorded > 0 || day.sessionsStarted > 0)
  const tiles = [
    { value: `${practicedDays.length}일`, label: '연습한 날' },
    { value: `${totals.attemptsRecorded}회`, label: '시도 횟수' },
    { value: `${totals.distinctContentsPracticed}개`, label: '연습한 단어' },
  ]

  return (
    <div className="account-tiles">
      {tiles.map((tile) => (
        <div key={tile.label} className="account-tile">
          <p className="account-tile__value">{tile.value}</p>
          <p className="account-tile__label">{tile.label}</p>
        </div>
      ))}
    </div>
  )
}
