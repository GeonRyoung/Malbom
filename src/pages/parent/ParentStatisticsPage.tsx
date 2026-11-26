import { useState } from 'react'
import { getLearnerStatistics } from '../../api/institution.ts'
import { getLearningPlanHistory, type PlanChange } from '../../api/parent.ts'
import type { LearningPlan, UsageView } from '../../api/types.ts'
import checkIcon from '../../assets/icons/check-13-white.svg'
import { ChoiceChips } from '../../components/ChoiceChips.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useRole } from '../../roles/useRole.ts'
import { toSeoulDate } from '../../utils/date.ts'
import {
  STAGE_ORDER,
  UNIT_ORDER,
  previousRange,
  stageLabel,
  unitLabel,
  weekDates,
} from '../../utils/parent.ts'
import { formatRate } from '../../utils/results.ts'
import { addDays, formatMonthDay, todayInSeoul } from '../../utils/week.ts'
import { LoadProblem } from './LoadProblem.tsx'
import './ParentStatistics.css'

type Days = '7' | '30'

const RANGES = [
  { value: '7', label: '7일' },
  { value: '30', label: '30일' },
] as const

const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일']

/** 가장 높은 막대의 높이(px). 연습이 없는 날은 4px의 가는 막대입니다. */
const BAR_MAX = 88
const BAR_EMPTY = 4

interface Data {
  week: UsageView
  now: UsageView
  before: UsageView | null
  history: PlanChange[]
}

/**
 * Figma 22 · 모바일 · 학습 통계·단계: 이번 주 요일별 연습 횟수, 입술·소리가 맞은 비율(이전 → 지금), 학습 단계와 다음 목표.
 * 점수가 아니라 흐름을 보는 화면이라, 맞은 비율은 고른 기간을 바로 앞의 같은 기간과 견줍니다.
 */
export function ParentStatisticsPage() {
  const { context } = useRole()
  const learner = context?.familyLearners[0]

  if (!context) return <LoadingState />
  if (!learner) {
    return (
      <EmptyState
        title="아직 연결된 가족이 없어요"
        description="치료사가 보낸 초대 메일의 링크로 가족 계정을 만들어 주세요."
      />
    )
  }
  return (
    <Statistics key={learner.learnerId} learnerId={learner.learnerId} plan={learner.learningPlan} />
  )
}

function Statistics({ learnerId, plan }: { learnerId: string; plan: LearningPlan | undefined }) {
  const [days, setDays] = useState<Days>('7')
  const today = todayInSeoul()
  const { load, reload } = useLoad(
    async (signal): Promise<Data> => {
      const week = weekDates(today)
      const current = { from: addDays(today, -(Number(days) - 1)), to: today }
      const [weekly, now, before, history] = await Promise.all([
        getLearnerStatistics(learnerId, { from: week[0], to: week[6] }, signal),
        getLearnerStatistics(learnerId, current, signal),
        // 비교할 이전 기간과 학습 계획 이력은 없어도 화면을 그릴 수 있습니다.
        getLearnerStatistics(learnerId, previousRange(current), signal).catch(() => null),
        getLearningPlanHistory(learnerId, signal).catch(() => [] as PlanChange[]),
      ])
      return { week: weekly, now, before, history }
    },
    [learnerId, days, today],
  )

  return (
    <div className="pstat">
      <div className="pstat__head">
        <h1 className="pstat__title">학습 통계</h1>
        <ChoiceChips label="보는 기간" options={RANGES} value={days} onChange={setDays} />
      </div>

      {load.status === 'loading' && <LoadingState />}
      {load.status === 'error' && (
        <LoadProblem error={load.error} onRetry={reload} what="학습 통계" />
      )}
      {load.status === 'ready' && (
        <>
          <Weekly week={load.data.week} today={today} />
          <Ratio now={load.data.now} before={load.data.before} />
          <Stages plan={load.data.week.learningPlan ?? plan} history={load.data.history} />
        </>
      )}
    </div>
  )
}

function Weekly({ week, today }: { week: UsageView; today: string }) {
  const dates = weekDates(today)
  const counts = dates.map((date) => week.daily.find((day) => day.date === date)?.attempts ?? 0)
  const total = counts.reduce((sum, count) => sum + count, 0)
  const practicedDays = counts.filter((count) => count > 0).length
  const max = Math.max(...counts, 1)

  return (
    <section className="pstat__card" aria-labelledby="pstat-week">
      <div className="pstat__card-head">
        <h2 id="pstat-week" className="pstat__card-title">
          이번 주 연습
        </h2>
        <p className="pstat__sum">
          {practicedDays}일 · {total}번
        </p>
      </div>
      <ul className="pstat__bars">
        {counts.map((count, index) => (
          <li key={dates[index]} className="pstat__col">
            <span
              className={count > 0 ? 'pstat__bar' : 'pstat__bar pstat__bar--empty'}
              style={{ height: count > 0 ? Math.max(12, (count / max) * BAR_MAX) : BAR_EMPTY }}
            />
            <span className="pstat__day">
              {WEEKDAYS[index]}
              <span className="visually-hidden"> {count}번</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Ratio({ now, before }: { now: UsageView; before: UsageView | null }) {
  return (
    <section className="pstat__card" aria-labelledby="pstat-ratio">
      <h2 id="pstat-ratio" className="pstat__card-title">
        맞은 비율 (이전 → 지금)
      </h2>
      <RatioRow label="입술이 맞은 비율" before={before?.lipAccuracy} now={now.lipAccuracy} />
      <RatioRow label="소리가 맞은 비율" before={before?.soundAccuracy} now={now.soundAccuracy} />
    </section>
  )
}

function RatioRow({
  label,
  before,
  now,
}: {
  label: string
  before: number | null | undefined
  now: number | null | undefined
}) {
  const current = now ?? null
  const previous = before ?? null
  return (
    <div className="pstat__row">
      <div className="pstat__row-head">
        <p className="pstat__row-label">{label}</p>
        <p className="pstat__row-value">
          {previous === null
            ? formatRate(current)
            : `${formatRate(previous)} → ${formatRate(current)}`}
        </p>
      </div>
      <div className="pstat__track">
        {current !== null && (
          <div className="pstat__fill" style={{ width: `${Math.round(current * 100)}%` }} />
        )}
      </div>
    </div>
  )
}

/** 이력에서 확립 단계를 마친(처음 다른 단계로 넘어간) 날짜. 이력이 없으면 null */
function establishedOn(history: PlanChange[]): string | null {
  const moved = history
    .filter((change) => change.stage && change.stage !== 'establishment')
    .map((change) => Date.parse(change.createdAt))
    .filter((time) => !Number.isNaN(time))
  return moved.length > 0 ? formatMonthDay(toSeoulDate(new Date(Math.min(...moved)))) : null
}

/** 안정화 단계의 단위 흐름: "음절 ✓ → 단어 (진행 중) → 구 → 문장" */
function unitChain(unit: string | undefined): string {
  const at = UNIT_ORDER.findIndex((item) => item === unit)
  return UNIT_ORDER.map((item, index) =>
    index < at
      ? `${unitLabel(item)} ✓`
      : index === at
        ? `${unitLabel(item)} (진행 중)`
        : unitLabel(item),
  ).join(' → ')
}

const FUTURE: Record<string, string> = {
  stabilization: '음절 → 단어 → 구 → 문장',
  transfer: '집·학교에서 써 보기',
  maintenance: '치료가 끝난 뒤 점검',
}

function Stages({ plan, history }: { plan: LearningPlan | undefined; history: PlanChange[] }) {
  const current = STAGE_ORDER.findIndex((stage) => stage === plan?.stage)
  const date = establishedOn(history)

  function description(stage: (typeof STAGE_ORDER)[number], index: number): string {
    if (index < current) {
      return stage === 'establishment'
        ? `치료사와 센터에서 마쳤어요${date ? ` (${date})` : ''}`
        : '마쳤어요'
    }
    if (index === current) {
      if (stage === 'stabilization' && plan?.unit) return unitChain(plan.unit)
      return '진행 중이에요'
    }
    return FUTURE[stage] ?? ''
  }

  return (
    <section className="pstat__card pstat__card--stages" aria-labelledby="pstat-stage">
      <h2 id="pstat-stage" className="pstat__card-title">
        학습 단계
      </h2>
      {current === -1 ? (
        <p className="pstat__muted">치료사가 학습 단계를 정하면 여기에 나타나요.</p>
      ) : (
        <ol className="pstat__stages">
          {STAGE_ORDER.map((stage, index) => {
            const state = index < current ? 'done' : index === current ? 'now' : 'next'
            return (
              <li key={stage} className={`pstat__stage pstat__stage--${state}`}>
                <span className="pstat__dot" aria-hidden="true">
                  {state === 'done' && <img src={checkIcon} alt="" width={13} height={13} />}
                </span>
                <span className="pstat__stage-text">
                  <span className="pstat__stage-name">
                    {stageLabel(stage)}
                    {state === 'done' && <span className="visually-hidden"> 마침</span>}
                    {state === 'now' && <span className="visually-hidden"> 진행 중</span>}
                  </span>
                  <span className="pstat__stage-desc">{description(stage, index)}</span>
                </span>
              </li>
            )
          })}
        </ol>
      )}
      <p className="pstat__goal">
        {plan?.nextGoal
          ? `다음 목표: ${plan.nextGoal} (치료사가 정해요)`
          : '다음 목표는 치료사가 정해요'}
      </p>
    </section>
  )
}
