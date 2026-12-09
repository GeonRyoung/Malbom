import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router'
import { listInstitutionLearners } from '../../api/institution.ts'
import { Button } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import {
  therapistAssignmentPath,
  therapistResultPath,
  therapistUserPath,
} from '../../routes/paths.ts'
import { learnerStageLabel, learnerStatus, learnerTypeLabel } from '../../utils/learner.ts'
import { LOOKBACK_WEEKS, needsCheck } from '../../utils/learnerActivity.ts'
import { formatMonthDayWeekday, mondayOf, todayInSeoul } from '../../utils/week.ts'
import { useActiveAssignmentCounts, type AssignmentCount } from './useActiveAssignmentCounts.ts'
import { useLearnerActivity, type ActivityState } from './useLearnerActivity.ts'
import './LearnerTable.css'

/** 이름 검색을 입력이 멈춘 뒤에 서버로 보내는 대기 시간(ms) */
const SEARCH_DELAY = 300

interface LearnerTableProps {
  institutionId: string
  /** 값이 바뀌면 목록을 다시 불러옵니다(예: 이용자를 초대한 뒤). */
  reloadKey?: number
  /** 이용자 메뉴에서 켭니다: 진행 중인 과제 수와, 과제 배정·결과 보기로 바로 가는 버튼을 더합니다. */
  shortcuts?: boolean
}

/** 진행 중인 과제 수 칩. 있으면 강조하고, 없으면 흐리게 둡니다. */
function AssignmentCountCell({ count }: { count: AssignmentCount }) {
  if (count === undefined) return <td className="learners__muted">불러오는 중</td>
  if (count === null) return <td className="learners__muted">-</td>
  // 진행 중인 과제가 있을 때만 칩으로 눈에 띄게 합니다.
  return count > 0 ? (
    <td>
      <span className="learners__badge learners__badge--running">진행 중 {count}개</span>
    </td>
  ) : (
    <td className="learners__muted">없음</td>
  )
}

/** 연습·과제·마지막 연습 세 칸. 이용자 한 명의 통계에서 만든 값이라 칸마다 불러오는 중·실패를 따로 보여 줍니다. */
function ActivityCells({
  activity,
  today,
}: {
  activity: ActivityState | undefined
  today: string
}) {
  if (activity === undefined) {
    // 이용 중이 아닌 이용자(초대 중 등)는 연습이 없습니다.
    return (
      <>
        <td className="learners__muted">-</td>
        <td className="learners__muted">-</td>
        <td className="learners__muted">-</td>
      </>
    )
  }
  if (activity === 'loading' || activity === 'error') {
    const text = activity === 'loading' ? '불러오는 중' : '-'
    return (
      <>
        <td className="learners__muted" aria-busy={activity === 'loading'}>
          {text}
        </td>
        <td className="learners__muted">{text}</td>
        <td className="learners__muted">{text}</td>
      </>
    )
  }
  const check = needsCheck(activity, today)
  return (
    <>
      <td>{activity.weekAttempts}회</td>
      <td>
        {activity.assigned === 0 ? (
          <span className="learners__muted">과제 없음</span>
        ) : (
          `${activity.completed} / ${activity.assigned}개`
        )}
      </td>
      <td>
        {activity.lastPractice === null
          ? `최근 ${LOOKBACK_WEEKS}주 동안 없어요`
          : formatMonthDayWeekday(activity.lastPractice)}
        {check && <span className="learners__badge learners__badge--check">확인 필요</span>}
      </td>
    </>
  )
}

/**
 * 내가 담당하는 이용자 표(Figma 02 이용자 카드): 이름 검색, 이름·구분·현재 단계·이번 주 연습·과제 수행·마지막 연습·상태.
 * 이름을 누르면 이용자 상세(04)로 갑니다.
 * 연습·과제·마지막 연습은 목록 API에 없어서 이용자마다 통계(GET /learners/{id}/statistics)를 읽어 채웁니다(#58).
 * 시안의 "3일 이상 쉬거나 과제 미수행" 중 쉬는 날 수만 "확인 필요"로 표시합니다. 과제는 주 초에는 아직 못 한 것이 당연해서 뺍니다.
 */
export function LearnerTable({
  institutionId,
  reloadKey = 0,
  shortcuts = false,
}: LearnerTableProps) {
  const titleId = useId()
  const [query, setQuery] = useState('')
  const [applied, setApplied] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setApplied(query.trim()), SEARCH_DELAY)
    return () => window.clearTimeout(timer)
  }, [query])

  const { load, reload } = useLoad(
    (signal) => listInstitutionLearners(institutionId, { q: applied }, signal),
    [institutionId, applied, reloadKey],
  )
  const today = todayInSeoul()
  const assignmentCount = useActiveAssignmentCounts(
    load.status === 'ready' ? load.data : undefined,
    shortcuts,
  )
  const activityOf = useLearnerActivity(
    load.status === 'ready' ? load.data : undefined,
    mondayOf(today),
  )

  return (
    <section className="learners" aria-labelledby={titleId}>
      <div className="learners__head">
        <h2 id={titleId} className="learners__title">
          이용자
        </h2>
        <input
          type="search"
          className="learners__search"
          aria-label="이름으로 찾기"
          placeholder="이름으로 찾기"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {load.status === 'loading' && <LoadingState />}
      {load.status === 'error' && (
        <ErrorState
          type="block"
          title="이용자 목록을 불러오지 못했어요"
          description="네트워크 연결을 확인한 뒤 다시 시도해 주세요."
          actions={<Button onClick={reload}>다시 불러오기</Button>}
        />
      )}
      {load.status === 'ready' &&
        (load.data.length === 0 ? (
          <EmptyState
            title={applied ? '찾는 이용자가 없어요' : '아직 담당하는 이용자가 없어요'}
            description={
              applied
                ? '이름을 다시 확인해 주세요.'
                : '이용자를 초대하면 이곳에서 이번 주 연습을 확인할 수 있어요.'
            }
          />
        ) : (
          <div className="learners__scroll">
            <table className="learners__table">
              <thead>
                <tr>
                  <th scope="col">이름</th>
                  <th scope="col">현재 단계</th>
                  <th scope="col">이번 주 연습</th>
                  <th scope="col">과제 수행</th>
                  <th scope="col">마지막 연습</th>
                  {shortcuts && <th scope="col">진행 중인 과제</th>}
                  <th scope="col">상태</th>
                  {shortcuts && <th scope="col">바로가기</th>}
                </tr>
              </thead>
              <tbody>
                {load.data.map((learner) => {
                  const status = learnerStatus(learner)
                  const activity = activityOf(learner.learnerId)
                  return (
                    <tr key={learner.learnerId}>
                      <th scope="row">
                        <div className="learners__who">
                          <span className="learners__avatar" aria-hidden="true">
                            {[...learner.alias][0]}
                          </span>
                          <div className="learners__who-text">
                            <Link
                              to={therapistUserPath(learner.learnerId)}
                              className="learners__name"
                            >
                              {learner.alias}
                            </Link>
                            <span className="learners__type">{learnerTypeLabel(learner)}</span>
                          </div>
                        </div>
                      </th>
                      <td>{learnerStageLabel(learner)}</td>
                      <ActivityCells activity={activity} today={today} />
                      {shortcuts &&
                        (learner.status === 'active' ? (
                          <AssignmentCountCell count={assignmentCount(learner.learnerId)} />
                        ) : (
                          <td className="learners__muted">-</td>
                        ))}
                      <td>
                        {status.tone === 'ok' ? (
                          // 정상 상태는 색 칩 대신 작은 점으로 줄여, 주의가 필요한 칩이 눈에 띄게 합니다.
                          <span className="learners__state">
                            <span className="learners__dot" aria-hidden="true" />
                            {status.label}
                          </span>
                        ) : (
                          <span className={`learners__badge learners__badge--${status.tone}`}>
                            {status.label}
                          </span>
                        )}
                      </td>
                      {shortcuts && (
                        <td>
                          {learner.status === 'active' ? (
                            <span className="learners__actions">
                              <Link
                                to={therapistAssignmentPath(learner.learnerId)}
                                className="learners__action learners__action--primary"
                                aria-label={`${learner.alias} 과제 배정`}
                              >
                                과제 배정
                              </Link>
                              <Link
                                to={therapistResultPath(learner.learnerId)}
                                className="learners__action"
                                aria-label={`${learner.alias} 결과 보기`}
                              >
                                결과 보기
                              </Link>
                            </span>
                          ) : (
                            <span className="learners__muted">-</span>
                          )}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ))}
    </section>
  )
}
