import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { listLearnerAssignments } from '../../api/assessments.ts'
import { listInstitutionLearners } from '../../api/institution.ts'
import { Button } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useInstitution } from '../../roles/useInstitution.ts'
import { therapistAssignmentPath, therapistResultPath } from '../../routes/paths.ts'
import { activeAssignments } from '../../utils/assignments.ts'
import { learnerStageLabel, learnerTypeLabel } from '../../utils/learner.ts'
import { formatMonthDayWeekday, mondayOf, todayInSeoul } from '../../utils/week.ts'
import { NoInstitution } from './NoInstitution.tsx'
import { useLearnerActivity, type ActivityState } from './useLearnerActivity.ts'
import './LearnerPickerPage.css'

interface PickerProps {
  title: string
  description: string
  /** 이용자 줄 오른쪽에 보여 줄 현황: 과제 메뉴는 진행 중인 과제, 결과 메뉴는 이번 주 연습 */
  kind: 'assignments' | 'results'
  /** 이용자를 눌렀을 때 가는 화면 */
  pathFor: (learnerId: string) => string
  emptyDescription: string
}

/**
 * 이용자 한 명을 골라 들어가는 메뉴(과제, 결과·피드백)의 첫 화면. 시안(05, 55)은 이용자 한 명의 화면이라서,
 * 메뉴로 들어왔을 때 먼저 이용자를 고르게 합니다. 이용 중인 이용자만 과제를 받고 결과가 쌓입니다.
 */
function LearnerPickerPage(props: PickerProps) {
  const institution = useInstitution()
  if (!institution) return <NoInstitution />
  return <LearnerPicker institutionId={institution.institutionId} {...props} />
}

/** 과제 메뉴: 과제를 배정할 이용자를 고릅니다(05). */
export function AssignmentLearnersPage() {
  return (
    <LearnerPickerPage
      title="과제 배정"
      kind="assignments"
      description="과제를 배정할 이용자를 골라 주세요."
      pathFor={therapistAssignmentPath}
      emptyDescription="이용 중인 이용자에게만 과제를 배정할 수 있어요. 초대한 보호자가 가입하면 이곳에 나타나요."
    />
  )
}

/** 결과·피드백 메뉴: 결과를 보고 보호자에게 피드백을 보낼 이용자를 고릅니다(55). */
export function ResultLearnersPage() {
  return (
    <LearnerPickerPage
      title="결과·피드백"
      kind="results"
      description="결과를 보고 피드백을 보낼 이용자를 골라 주세요."
      pathFor={therapistResultPath}
      emptyDescription="이용 중인 이용자의 연습 결과가 이곳에 모여요. 초대한 보호자가 가입하면 나타나요."
    />
  )
}

/** 진행 중인 과제 수. 불러오는 중이면 undefined, 못 불러오면 null */
function useActiveAssignmentCounts(learnerIds: string[], enabled: boolean) {
  const key = enabled ? learnerIds.join(',') : ''
  const [result, setResult] = useState<{ key: string; byId: Record<string, number | null> }>({
    key: '',
    byId: {},
  })
  useEffect(() => {
    if (!key) return
    const controller = new AbortController()
    const today = todayInSeoul()
    for (const id of key.split(',')) {
      listLearnerAssignments(id, controller.signal).then(
        (list) => record(id, activeAssignments(list.items, today).length),
        () => {
          if (!controller.signal.aborted) record(id, null)
        },
      )
    }
    function record(id: string, count: number | null) {
      setResult((previous) => ({
        key,
        byId: { ...(previous.key === key ? previous.byId : {}), [id]: count },
      }))
    }
    return () => controller.abort()
  }, [key])
  return (learnerId: string) => (result.key === key ? result.byId[learnerId] : undefined)
}

function AssignmentStatus({ count }: { count: number | null | undefined }) {
  if (count === undefined) return <span className="learner-pick__status">확인하는 중</span>
  if (count === null) return <span className="learner-pick__status">과제 확인 못 함</span>
  return count === 0 ? (
    <span className="learner-pick__status">진행 중인 과제 없음</span>
  ) : (
    <span className="learner-pick__status learner-pick__status--busy">
      진행 중인 과제 {count}개
    </span>
  )
}

function PracticeStatus({ activity }: { activity: ActivityState | undefined }) {
  if (activity === undefined || activity === 'loading') {
    return <span className="learner-pick__status">확인하는 중</span>
  }
  if (activity === 'error') return <span className="learner-pick__status">연습 확인 못 함</span>
  return (
    <span className="learner-pick__status">
      이번 주 {activity.weekAttempts}회 ·{' '}
      {activity.lastPractice === null
        ? '최근 연습 없음'
        : `마지막 ${formatMonthDayWeekday(activity.lastPractice)}`}
    </span>
  )
}

function LearnerPicker({
  institutionId,
  title,
  description,
  kind,
  pathFor,
  emptyDescription,
}: PickerProps & { institutionId: string }) {
  const { load, reload } = useLoad(
    async (signal) =>
      (await listInstitutionLearners(institutionId, {}, signal)).filter(
        (learner) => learner.status === 'active',
      ),
    [institutionId],
  )
  const learners = load.status === 'ready' ? load.data : undefined
  const assignmentCount = useActiveAssignmentCounts(
    (learners ?? []).map((learner) => learner.learnerId),
    kind === 'assignments',
  )
  const activityOf = useLearnerActivity(
    kind === 'results' ? learners : undefined,
    mondayOf(todayInSeoul()),
  )

  return (
    <div className="learner-pick">
      <header className="learner-pick__top">
        <h1 className="learner-pick__title">{title}</h1>
        <p className="learner-pick__sub">{description}</p>
      </header>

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
          <EmptyState title="아직 이용 중인 이용자가 없어요" description={emptyDescription} />
        ) : (
          <ul className="learner-pick__list">
            {load.data.map((learner) => (
              <li key={learner.learnerId}>
                <Link to={pathFor(learner.learnerId)} className="learner-pick__item">
                  <span className="learner-pick__name">{learner.alias}</span>
                  <span className="learner-pick__meta">
                    {learnerTypeLabel(learner)} · {learnerStageLabel(learner)} 단계
                  </span>
                  {kind === 'assignments' ? (
                    <AssignmentStatus count={assignmentCount(learner.learnerId)} />
                  ) : (
                    <PracticeStatus activity={activityOf(learner.learnerId)} />
                  )}
                </Link>
              </li>
            ))}
          </ul>
        ))}
    </div>
  )
}
