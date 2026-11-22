import { useEffect, useMemo, useState } from 'react'
import { getPracticeStatistics } from '../api/account.ts'
import { ApiError } from '../api/client.ts'
import type { PracticeStatistics } from '../api/types.ts'
import { useAuth } from '../auth/useAuth.ts'
import { SegmentedToggle } from '../components/SegmentedToggle.tsx'
import { eachDate, recentDays, toSeoulDate } from '../utils/date.ts'
import './AccountStatisticsPage.css'

type Period = '7' | '30' | 'all'

const PERIODS = [
  { value: '7', label: '최근 7일' },
  { value: '30', label: '최근 30일' },
  { value: 'all', label: '전체' },
] as const

/** 일별 차트에 그릴 수 있는 날짜 수의 상한. 더 길면 가장 최근 날짜만 보여 줍니다. */
const MAX_CHART_DAYS = 60

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; statistics: PracticeStatistics }
  | { status: 'error'; message: string }

/** 기간 선택에 맞는 조회 구간(Asia/Seoul 날짜). 전체는 가입한 날부터 오늘까지입니다. */
function rangeOf(period: Period, createdAt: string): { from: string; to: string } {
  if (period === 'all') {
    const to = toSeoulDate(new Date())
    const joined = toSeoulDate(new Date(createdAt))
    return { from: joined <= to ? joined : to, to }
  }
  return recentDays(Number(period))
}

/** `2026-11-04` → `11.04` */
function shortDate(date: string): string {
  return date.slice(5).replace('-', '.')
}

/**
 * Figma 24 · 학습 통계: 기간별 연습 합계와 일별 시도 횟수.
 * 주별 음소 상태 비율, 자주 나오는 교정 포인트, 많이 연습한 단어는 백엔드 계약에 데이터가 없어 만들지 않았습니다.
 */
export function AccountStatisticsPage() {
  const { user } = useAuth()
  const [period, setPeriod] = useState<Period>('30')
  const [load, setLoad] = useState<LoadState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const createdAt = user?.createdAt ?? ''

  useEffect(() => {
    const controller = new AbortController()
    const { from, to } = rangeOf(period, createdAt)
    getPracticeStatistics(from, to, controller.signal)
      .then((statistics) => setLoad({ status: 'ready', statistics }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setLoad({
          status: 'error',
          message:
            error instanceof ApiError
              ? error.message
              : '학습 통계를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.',
        })
      })
    return () => controller.abort()
  }, [period, createdAt, attempt])

  function changePeriod(next: Period) {
    if (next === period) return
    setLoad({ status: 'loading' })
    setPeriod(next)
  }

  function reload() {
    setLoad({ status: 'loading' })
    setAttempt((count) => count + 1)
  }

  return (
    <>
      <div className="stats-title">
        <h1>학습 통계</h1>
        <SegmentedToggle
          label="통계 기간"
          options={PERIODS}
          value={period}
          onChange={changePeriod}
        />
      </div>

      {load.status === 'loading' && (
        <p className="stats-status" role="status">
          불러오는 중…
        </p>
      )}
      {load.status === 'error' && (
        <p className="stats-status stats-status--error" role="alert">
          {load.message}{' '}
          <button type="button" onClick={reload}>
            다시 불러오기
          </button>
        </p>
      )}
      {load.status === 'ready' && <StatisticsBody statistics={load.statistics} />}
    </>
  )
}

function StatisticsBody({ statistics }: { statistics: PracticeStatistics }) {
  const { totals, daily, from, to } = statistics

  // 시도를 기록했거나 연습을 시작한 날을 "연습한 날"로 셉니다.
  const practicedDays = daily.filter((day) => day.attemptsRecorded > 0 || day.sessionsStarted > 0)
  const tiles = [
    { value: `${practicedDays.length}일`, label: '연습한 날' },
    { value: `${totals.attemptsRecorded}회`, label: '시도 횟수' },
    { value: `${totals.distinctContentsPracticed}개`, label: '연습한 단어' },
    { value: `${totals.sessionsCompleted}개`, label: '완료한 연습' },
  ]

  // 연습하지 않은 날도 0으로 채워서 날짜가 빠짐없이 이어지게 합니다.
  const bars = useMemo(() => {
    const byDate = new Map(daily.map((day) => [day.date, day.attemptsRecorded]))
    const dates = eachDate(from, to)
    return dates.slice(-MAX_CHART_DAYS).map((date) => ({ date, count: byDate.get(date) ?? 0 }))
  }, [daily, from, to])
  const truncated = eachDate(from, to).length > MAX_CHART_DAYS
  const max = Math.max(1, ...bars.map((bar) => bar.count))

  return (
    <>
      <div className="stats-tiles">
        {tiles.map((tile) => (
          <div key={tile.label} className="stats-tile">
            <p className="stats-tile__value">{tile.value}</p>
            <p className="stats-tile__label">{tile.label}</p>
          </div>
        ))}
      </div>

      <section className="stats-card" aria-labelledby="stats-daily-title">
        <h2 id="stats-daily-title">일별 시도 횟수</h2>
        {totals.attemptsRecorded === 0 ? (
          <p className="stats-card__empty">이 기간에는 연습 기록이 없어요.</p>
        ) : (
          <>
            <div
              className="stats-bars"
              role="img"
              aria-label={`${shortDate(bars[0].date)}부터 ${shortDate(bars.at(-1)?.date ?? bars[0].date)}까지 ${practicedDays.length}일 연습, 시도 ${totals.attemptsRecorded}회`}
            >
              {bars.map((bar) => (
                <div
                  key={bar.date}
                  className="stats-bar"
                  title={`${shortDate(bar.date)} · ${bar.count}회`}
                >
                  <span
                    className={
                      bar.count > 0 ? 'stats-bar__fill' : 'stats-bar__fill stats-bar__fill--zero'
                    }
                    style={{
                      height: `${Math.max(bar.count > 0 ? 4 : 2, (bar.count / max) * 100)}%`,
                    }}
                  />
                </div>
              ))}
            </div>
            <div className="stats-axis">
              <span>{shortDate(bars[0].date)}</span>
              <span>{shortDate(bars.at(-1)?.date ?? bars[0].date)}</span>
            </div>
            <p className="stats-card__note">
              {truncated ? `가장 최근 ${MAX_CHART_DAYS}일까지만 보여 줘요. ` : ''}
              점수가 아니라 하루 동안 기록한 시도 횟수예요.
            </p>
          </>
        )}
      </section>
    </>
  )
}
