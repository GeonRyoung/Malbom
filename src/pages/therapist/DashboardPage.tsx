import { useEffect, useState } from 'react'
import { getInstitutionDashboard, listInstitutionLearners } from '../../api/institution.ts'
import type { UsageView } from '../../api/types.ts'
import { Button, ButtonLink } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { StatTile } from '../../components/StatTile.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useTherapistContext } from '../../layouts/useTherapistContext.ts'
import type { OrgMembership } from '../../api/types.ts'
import { useInstitution } from '../../roles/useInstitution.ts'
import { PATHS } from '../../routes/paths.ts'
import { NoInstitution } from './NoInstitution.tsx'
import { learnerStageLabel, learnerStatus, learnerTypeLabel } from '../../utils/learner.ts'
import { addDays, formatMonthDay, mondayOf, todayInSeoul } from '../../utils/week.ts'
import './DashboardPage.css'

/** 이름 검색을 입력이 멈춘 뒤에 서버로 보내는 대기 시간(ms) */
const SEARCH_DELAY = 300

/** 지난주와 비교한 문구. 지난주 값을 못 받았으면 보여 주지 않습니다. */
function participatingCaption(current: UsageView, previous: UsageView | null): string | undefined {
  if (!previous) return undefined
  const diff = current.participating - previous.participating
  if (diff === 0) return '지난주와 같아요'
  return diff > 0 ? `지난주보다 +${diff}명` : `지난주보다 −${-diff}명`
}

/**
 * Figma 02 · 기관 대시보드: 이번 주(월~일) 지표 네 가지와 내 이용자 목록.
 * 시안과 달라진 점(#58, 백엔드 계약 기준):
 * - "확인이 필요해요"(3일 이상 쉼·과제 미수행)는 API에 없어 "이번 주 연습 안 한 이용자"로 보여 줍니다.
 * - 목록의 이번 주 연습·과제 수행·마지막 연습은 목록 API에 없어 이름·구분·단계·상태만 보여 줍니다.
 */
export function DashboardPage() {
  const institution = useInstitution()
  return institution ? <Dashboard institution={institution} /> : <NoInstitution />
}

function Dashboard({ institution }: { institution: OrgMembership }) {
  const { subscription } = useTherapistContext()
  const institutionId = institution.institutionId

  const monday = mondayOf(todayInSeoul())
  const { load: week, reload: reloadWeek } = useLoad(
    async (signal) => {
      // 지난주 비교는 덤이라, 못 받아도 이번 주 지표는 보여 줍니다.
      const [current, previous] = await Promise.all([
        getInstitutionDashboard(institutionId, monday, signal),
        getInstitutionDashboard(institutionId, addDays(monday, -7), signal).catch(() => null),
      ])
      return { current, previous }
    },
    [institutionId, monday],
  )

  const [query, setQuery] = useState('')
  const [applied, setApplied] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setApplied(query.trim()), SEARCH_DELAY)
    return () => window.clearTimeout(timer)
  }, [query])
  const { load: learners, reload: reloadLearners } = useLoad(
    (signal) => listInstitutionLearners(institutionId, { q: applied }, signal),
    [institutionId, applied],
  )

  return (
    <div className="dashboard">
      <header className="dashboard__top">
        <div>
          <h1 className="dashboard__title">대시보드</h1>
          <p className="dashboard__sub">
            이번 주 ({formatMonthDay(monday)} – {formatMonthDay(addDays(monday, 6))})
          </p>
        </div>
        {/* 이용자 초대 화면은 #59에서 만듭니다. 그때까지는 이용자 메뉴로 보냅니다. */}
        <ButtonLink to={PATHS.therapistUsers}>이용자 초대</ButtonLink>
      </header>

      {week.status === 'loading' && <LoadingState />}
      {week.status === 'error' && (
        <ErrorState
          type="block"
          title="이번 주 현황을 불러오지 못했어요"
          description="네트워크 연결을 확인한 뒤 다시 시도해 주세요."
          actions={<Button onClick={reloadWeek}>다시 불러오기</Button>}
        />
      )}
      {week.status === 'ready' && (
        <section className="dashboard__tiles" aria-label="이번 주 지표">
          <StatTile
            label={subscription?.seatsIncluded == null ? '이용자' : '이용자 (플랜 한도)'}
            value={
              subscription?.seatsIncluded == null
                ? `${week.data.current.learners}명`
                : `${subscription.seatsUsed} / ${subscription.seatsIncluded}명`
            }
            caption={
              subscription?.seatsIncluded == null
                ? institution.canManage
                  ? '기관 전체 이용자'
                  : '내가 담당하는 이용자'
                : subscription.seatsIncluded > subscription.seatsUsed
                  ? `${subscription.seatsIncluded - subscription.seatsUsed}명 더 초대할 수 있어요`
                  : '이용자 한도에 도달했어요'
            }
            tone="brand"
          />
          <StatTile
            label="이번 주 연습한 이용자"
            value={`${week.data.current.participating}명`}
            caption={participatingCaption(week.data.current, week.data.previous)}
            tone="brand"
          />
          <StatTile
            label="과제 수행"
            value={
              week.data.current.completionRate === null
                ? '-'
                : `${Math.round(week.data.current.completionRate * 100)}%`
            }
            caption={
              week.data.current.assignedOccurrences === 0
                ? '이번 주 배정된 과제가 없어요'
                : `배정 과제 ${week.data.current.assignedOccurrences}개 중 ${week.data.current.completedOccurrences}개`
            }
            tone="brand"
          />
          <StatTile
            label="이번 주 연습 안 한 이용자"
            value={`${week.data.current.notPracticed}명`}
            caption="이번 주 한 번도 연습하지 않았어요"
            tone={week.data.current.notPracticed > 0 ? 'warn' : 'default'}
          />
        </section>
      )}

      <section className="dashboard__card" aria-labelledby="dashboard-learners">
        <div className="dashboard__card-head">
          <h2 id="dashboard-learners" className="dashboard__card-title">
            이용자
          </h2>
          <input
            type="search"
            className="dashboard__search"
            aria-label="이름으로 찾기"
            placeholder="이름으로 찾기"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>

        {learners.status === 'loading' && <LoadingState />}
        {learners.status === 'error' && (
          <ErrorState
            type="block"
            title="이용자 목록을 불러오지 못했어요"
            description="네트워크 연결을 확인한 뒤 다시 시도해 주세요."
            actions={<Button onClick={reloadLearners}>다시 불러오기</Button>}
          />
        )}
        {learners.status === 'ready' &&
          (learners.data.length === 0 ? (
            <EmptyState
              title={applied ? '찾는 이용자가 없어요' : '아직 담당하는 이용자가 없어요'}
              description={
                applied
                  ? '이름을 다시 확인해 주세요.'
                  : '이용자를 초대하면 이곳에서 이번 주 연습을 확인할 수 있어요.'
              }
            />
          ) : (
            <table className="dashboard__table">
              <thead>
                <tr>
                  <th scope="col">이름</th>
                  <th scope="col">구분</th>
                  <th scope="col">현재 단계</th>
                  <th scope="col">상태</th>
                </tr>
              </thead>
              <tbody>
                {learners.data.map((learner) => {
                  const status = learnerStatus(learner)
                  return (
                    <tr key={learner.learnerId}>
                      <th scope="row">
                        <span className="dashboard__avatar" aria-hidden="true">
                          {[...learner.alias][0]}
                        </span>
                        {learner.alias}
                      </th>
                      <td>{learnerTypeLabel(learner)}</td>
                      <td>{learnerStageLabel(learner)}</td>
                      <td>
                        <span className={`dashboard__badge dashboard__badge--${status.tone}`}>
                          {status.label}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ))}
      </section>
    </div>
  )
}
