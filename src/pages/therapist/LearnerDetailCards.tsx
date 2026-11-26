import { useState } from 'react'
import { Link } from 'react-router'
import { ApiError } from '../../api/client.ts'
import {
  assignAssessment,
  cancelAssessment,
  listLearnerAssessments,
  listLearnerAssignments,
} from '../../api/assessments.ts'
import type { TaskView } from '../../api/types.ts'
import { Button } from '../../components/Button.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { therapistAssignmentPath, therapistResultPath } from '../../routes/paths.ts'
import { formatMonthDay } from '../../utils/week.ts'
import words from '../practice/words.json'

/** 이용자 상세의 탭: 개요(이 화면) · 과제 · 기록 · 평가(이 화면의 평가 카드) */
export function DetailTabs({ learnerId }: { learnerId: string }) {
  return (
    <nav className="detail__tabs" aria-label="이용자 정보">
      <span className="detail__tab detail__tab--current" aria-current="page">
        개요
      </span>
      <Link to={therapistAssignmentPath(learnerId)} className="detail__tab">
        과제
      </Link>
      <Link to={therapistResultPath(learnerId)} className="detail__tab">
        기록
      </Link>
      <a href="#detail-assessment" className="detail__tab">
        평가
      </a>
    </nav>
  )
}

const WORD_TEXT = new Map(words.map((word) => [word.id, word.text]))

/** 과제에 담긴 단어를 쉼표로 이은 이름. 서버 콘텐츠로 배정한 과제는 개수만 압니다. */
function taskTitle(task: TaskView): string {
  const catalog = (task.catalogKeys ?? []).map((key) => WORD_TEXT.get(key) ?? key)
  if (catalog.length > 0) return catalog.join(', ')
  const count = task.contentIds?.length ?? 0
  return count > 0 ? `단어 ${count}개` : '과제'
}

/** 시안 04의 "이번 주 과제": 배정해 둔 과제와 마감, 서버 콘텐츠로 낸 과제의 진행 */
export function TasksCard({ learnerId }: { learnerId: string }) {
  const { load } = useLoad((signal) => listLearnerAssignments(learnerId, signal), [learnerId])
  const tasks =
    load.status === 'ready' ? load.data.items.filter((task) => task.status === 'assigned') : []

  return (
    <section className="detail__card" aria-labelledby="detail-tasks">
      <div className="detail__card-head">
        <h2 id="detail-tasks" className="detail__card-title">
          배정한 과제
        </h2>
        <Link to={therapistAssignmentPath(learnerId)} className="detail__muted">
          배정하러 가기
        </Link>
      </div>
      {load.status === 'loading' && <LoadingState />}
      {load.status === 'error' && <p className="detail__muted">과제를 불러오지 못했어요.</p>}
      {load.status === 'ready' && tasks.length === 0 && (
        <p className="detail__muted">진행 중인 과제가 없어요.</p>
      )}
      {tasks.length > 0 && (
        <ul className="detail__tasks">
          {tasks.map((task) => {
            const total = task.contentIds?.length ?? 0
            const done = task.completedContentIds?.length ?? 0
            return (
              <li key={task.id} className="detail__task">
                <div className="detail__task-text">
                  <p className="detail__task-title">{taskTitle(task)}</p>
                  {task.instruction && <p className="detail__muted">{task.instruction}</p>}
                </div>
                {total > 0 && (
                  <span className="detail__task-count">
                    {done} / {total}
                  </span>
                )}
                <span className="detail__task-meta">
                  {task.dueDate ? `마감 ${formatMonthDay(task.dueDate)}` : '마감 없음'}
                  {task.repetitionsPerDay ? ` · 하루 ${task.repetitionsPerDay}번` : ''}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function assessmentMessage(error: unknown): string {
  // 서버는 진행 중인 평가가 있는데 다른 종류를 지정하면 ASSESSMENT_ACTIVE, 이미 마친 평가를 해제하면 ASSESSMENT_COMPLETE(둘 다 409)를 줍니다.
  if (error instanceof ApiError && error.code === 'ASSESSMENT_ACTIVE') {
    return '다른 종류의 평가가 이미 지정돼 있어요. 새로고침해서 확인해 주세요.'
  }
  if (error instanceof ApiError && error.code === 'ASSESSMENT_COMPLETE') {
    return '이미 마친 평가라 해제할 수 없어요. 새로고침해서 확인해 주세요.'
  }
  if (error instanceof ApiError && error.status === 409) {
    return '이미 지정된 평가가 있거나 지금은 지정할 수 없어요. 새로고침해서 다시 확인해 주세요.'
  }
  if (error instanceof ApiError && (error.code === 'NETWORK_ERROR' || error.status === 429)) {
    return error.message
  }
  return '평가를 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.'
}

/**
 * 시안 04의 "시작 평가": 이용자 아이패드에서 하는 시작 평가를 다시 하도록 지정하거나 지정을 해제합니다.
 * 이용자가 평가를 마치면 지정은 서버가 자동으로 해제합니다. 평가 결과(모두 맞은 비율)는 서버가 아직 평가 단위로 주지 않아 보여 주지 않습니다.
 */
export function AssessmentCard({ learnerId }: { learnerId: string }) {
  const { load, reload } = useLoad(
    (signal) => listLearnerAssessments(learnerId, signal),
    [learnerId],
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const items = load.status === 'ready' ? load.data.items : []
  // 지정돼 있는 평가는 종류(시작·마침)와 상관없이 하나만 있을 수 있어서, 어느 쪽이든 해제할 수 있게 보여 줍니다.
  const assigned = items.find((item) => item.status === 'assigned')
  const completed = items.some(
    (item) => (item.assessmentKind ?? 'initial') === 'initial' && item.status === 'completed',
  )

  async function change(action: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
      reload()
    } catch (caught) {
      setError(assessmentMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      className="detail__card detail__card--row"
      id="detail-assessment"
      aria-labelledby="detail-assess-title"
    >
      <div className="detail__row-text">
        <h2 id="detail-assess-title" className="detail__card-title detail__card-title--small">
          시작 평가
        </h2>
        <p className="detail__muted">
          {load.status === 'loading'
            ? '불러오는 중이에요'
            : load.status === 'error'
              ? '평가 상태를 불러오지 못했어요'
              : assigned
                ? `${assigned.assessmentKind === 'final' ? '마침 평가가 ' : ''}지정됨 · 이용자가 마치면 자동으로 해제돼요`
                : completed
                  ? '시작 평가를 마쳤어요'
                  : '아직 지정한 평가가 없어요'}
        </p>
        {error && (
          <p className="detail__muted detail__muted--error" role="alert">
            {error}
          </p>
        )}
      </div>
      {load.status === 'ready' &&
        (assigned ? (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => void change(() => cancelAssessment(assigned.id))}
          >
            {busy ? '해제하는 중…' : '지정 해제'}
          </Button>
        ) : (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => void change(() => assignAssessment(learnerId, 'initial'))}
          >
            {busy ? '지정하는 중…' : completed ? '다시 하도록 지정' : '평가 지정'}
          </Button>
        ))}
    </section>
  )
}
