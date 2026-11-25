import { ApiError } from '../../api/client.ts'
import { getInstitutionDashboard, getInstitutionStatistics } from '../../api/institution.ts'
import { Button, ButtonLink } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { StatTile } from '../../components/StatTile.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useInstitution } from '../../roles/useInstitution.ts'
import { PATHS } from '../../routes/paths.ts'
import { NoInstitution } from './NoInstitution.tsx'
import {
  addDays,
  attemptsPerWeek,
  formatMonthDay,
  mondayOf,
  recentMondays,
  todayInSeoul,
} from '../../utils/week.ts'
import './StatisticsPage.css'

/** 막대그래프에 보여 주는 최근 주 수(이번 주 포함) */
const WEEKS = 8

function ManagerOnly() {
  return (
    <EmptyState
      title="기관 관리자만 볼 수 있어요"
      description="기관 전체 학습 통계는 기관 관리자에게만 보여요. 내가 담당하는 이용자의 현황은 대시보드에서 확인할 수 있어요."
      actions={<ButtonLink to={PATHS.therapistHome}>대시보드로 가기</ButtonLink>}
    />
  )
}

/** 지난주와 비교한 연습 횟수 문구 */
function attemptsCaption(current: number, previous: number): string {
  const diff = current - previous
  if (diff === 0) return '지난주와 같아요'
  return diff > 0 ? `지난주보다 ${diff}회 늘었어요` : `지난주보다 ${-diff}회 줄었어요`
}

function Statistics({ institutionId }: { institutionId: string }) {
  const monday = mondayOf(todayInSeoul())
  const mondays = recentMondays(monday, WEEKS)
  const { load, reload } = useLoad(
    async (signal) => {
      const [week, range] = await Promise.all([
        getInstitutionDashboard(institutionId, monday, signal),
        getInstitutionStatistics(
          institutionId,
          { from: mondays[0], to: addDays(monday, 6) },
          signal,
        ),
      ])
      return { week, weekly: attemptsPerWeek(range.daily, mondays) }
    },
    // mondays는 monday에서 정해집니다.
    [institutionId, monday],
  )

  if (load.status === 'loading') return <LoadingState />
  if (load.status === 'error') {
    if (load.error instanceof ApiError && load.error.status === 403) return <ManagerOnly />
    return (
      <ErrorState
        type="block"
        title="학습 통계를 불러오지 못했어요"
        description="네트워크 연결을 확인한 뒤 다시 시도해 주세요."
        actions={<Button onClick={reload}>다시 불러오기</Button>}
      />
    )
  }

  const { week, weekly } = load.data
  const max = Math.max(...weekly, 1)

  return (
    <>
      <section className="stats__tiles" aria-label="이번 주 지표">
        <StatTile
          label="이번 주 연습 횟수"
          value={`${week.attempts}회`}
          caption={attemptsCaption(week.attempts, weekly[WEEKS - 2])}
        />
        <StatTile
          label="이번 주 연습한 이용자"
          value={`${week.participating}명`}
          caption={`전체 ${week.learners}명 중`}
          tone="brand"
        />
        <StatTile
          label="과제를 끝낸 비율"
          value={week.completionRate === null ? '-' : `${Math.round(week.completionRate * 100)}%`}
          caption={
            week.assignedOccurrences === 0
              ? '이번 주 배정된 과제가 없어요'
              : `배정 ${week.assignedOccurrences}개 중 ${week.completedOccurrences}개`
          }
        />
        <StatTile
          label="이번 주 연습을 안 한 이용자"
          value={`${week.notPracticed}명`}
          caption={`전체 ${week.learners}명 중`}
          tone={week.notPracticed > 0 ? 'warn' : 'default'}
        />
      </section>

      <section className="stats__chart" aria-labelledby="stats-chart-title">
        <div className="stats__chart-head">
          <h2 id="stats-chart-title" className="stats__chart-title">
            주간 연습 횟수 (최근 {WEEKS}주)
          </h2>
          <p className="stats__chart-note">기관 전체 · 점수가 아니라 횟수예요</p>
        </div>
        <ol className="stats__bars" aria-label="주별 연습 횟수">
          {mondays.map((weekMonday, index) => {
            const isCurrent = index === WEEKS - 1
            return (
              <li key={weekMonday} className="stats__bar-item">
                <span
                  className={
                    isCurrent ? 'stats__bar-value stats__bar-value--now' : 'stats__bar-value'
                  }
                >
                  {weekly[index]}
                </span>
                <span className="stats__bar-track">
                  <span
                    className={isCurrent ? 'stats__bar stats__bar--now' : 'stats__bar'}
                    style={{ height: `${Math.max(2, (weekly[index] / max) * 100)}%` }}
                  />
                </span>
                <span className="stats__bar-label">
                  <span className="visually-hidden">{formatMonthDay(weekMonday)} 시작 주</span>
                  <span aria-hidden="true">{formatMonthDay(weekMonday)}</span>
                </span>
              </li>
            )
          })}
        </ol>
        <p className="stats__chart-note">
          파란 막대가 이번 주예요. 방학·휴일 주는 연습이 줄 수 있어요.
        </p>
      </section>
    </>
  )
}

/**
 * Figma 56 · 학습 통계: 이번 주 지표 네 가지와 최근 8주 연습 횟수 막대그래프. 기관 관리자만 볼 수 있습니다.
 * 시안과 달라진 점(#58, 백엔드 계약 기준):
 * - "연습한 날(1명당 평균)"은 이용자별 집계가 없어 "이번 주 연습한 이용자(전체 중)"로 바꿨습니다.
 * - 월 선택·CSV 내보내기는 결과 보고서(#62), "이용자별 이번 주"는 이용자별 집계 API가 없어 넣지 않았습니다.
 */
export function StatisticsPage() {
  const institution = useInstitution()
  const monday = mondayOf(todayInSeoul())

  return (
    <div className="stats">
      <header className="stats__top">
        <h1 className="stats__title">학습 통계</h1>
        <p className="stats__sub">
          이번 주 ({formatMonthDay(monday)}–{formatMonthDay(addDays(monday, 6))}) · 기관 전체 · 연습
          횟수와 과제 완료만 보여줘요
        </p>
      </header>
      {!institution ? (
        <NoInstitution />
      ) : institution.canManage ? (
        <Statistics institutionId={institution.institutionId} />
      ) : (
        <ManagerOnly />
      )}
    </div>
  )
}
