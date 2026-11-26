import { useEffect, useRef, useState } from 'react'
import { CoachPage } from '../../features/coach/CoachPages'
import { Link, useSearchParams } from 'react-router'
import { SharedFeed } from '../../features/coach/SharedFeed'
import { getLearnerResult, listLearnerResults } from '../../api/results.ts'
import type { ResultDetail, ResultEntry } from '../../api/types.ts'
import { ChoiceChips } from '../../components/ChoiceChips.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useRole } from '../../roles/useRole.ts'
import { parentResultPath } from '../../routes/paths.ts'
import { toSeoulDate } from '../../utils/date.ts'
import { attemptSummary, channelOk } from '../../utils/parent.ts'
import { addDays, formatMonthDayWeekday, mondayOf, todayInSeoul } from '../../utils/week.ts'
import { JudgeDot } from './JudgeDot.tsx'
import { LoadProblem } from './LoadProblem.tsx'
import { ParentSegment } from './ParentSegment.tsx'
import './ParentResults.css'

type Range = 'week' | 'last' | 'all'

const RANGES = [
  { value: 'week', label: '이번 주' },
  { value: 'last', label: '지난주' },
  { value: 'all', label: '전체' },
] as const

/** 한 번에 판정을 불러올 연습의 최대 수. 더 오래된 것은 단어만 보이고 눌러서 자세히 봅니다. */
const DETAIL_LIMIT = 40
const CONCURRENCY = 4

type Detail = ResultDetail | 'error'

function dayOf(entry: ResultEntry): string {
  const date = new Date(entry.recordedAt)
  return Number.isNaN(date.getTime()) ? '' : toSeoulDate(date)
}

function inRange(day: string, range: Range, today: string): boolean {
  if (range === 'all') return true
  const monday = mondayOf(today)
  return range === 'week'
    ? day >= monday && day <= addDays(monday, 6)
    : day >= addDays(monday, -7) && day <= addDays(monday, -1)
}

/** 연습 한 건의 판정(입술·소리)을 4개씩 동시에 불러옵니다. 한 번 불러온 것은 다시 부르지 않습니다. */
function useAttemptDetails(learnerId: string, ids: string[]): Record<string, Detail> {
  const [details, setDetails] = useState<Record<string, Detail>>({})
  const started = useRef(new Set<string>())
  const finished = useRef(new Set<string>())
  const key = ids.join(',')

  useEffect(() => {
    const controller = new AbortController()
    const startedIds = started.current
    const finishedIds = finished.current
    const queue = key ? key.split(',').filter((id) => !startedIds.has(id)) : []
    const cursor = { next: 0 }
    for (const id of queue) startedIds.add(id)

    async function worker() {
      while (cursor.next < queue.length) {
        const id = queue[cursor.next++]
        let result: Detail
        try {
          result = await getLearnerResult(learnerId, id, controller.signal)
        } catch {
          result = 'error'
        }
        if (controller.signal.aborted) return
        finishedIds.add(id)
        setDetails((previous) => ({ ...previous, [id]: result }))
      }
    }
    void Promise.all(Array.from({ length: CONCURRENCY }, worker))

    return () => {
      controller.abort()
      // 끝나지 않은 것은 다음에 다시 불러올 수 있게 되돌립니다.
      for (const id of queue) if (!finishedIds.has(id)) startedIds.delete(id)
    }
  }, [learnerId, key])

  return details
}

/**
 * Figma 24 · 모바일 · 연습 결과: 날짜별로 연습한 단어와 입술·소리 판정, 한 줄 요약을 보여 주고
 * 누르면 상세(29)로 갑니다. 점수가 아니라 참고용 안내입니다.
 */
export function ParentResultsPage() {
  const { context } = useRole()
  const [params] = useSearchParams()
  const learner = context?.familyLearners[0]

  if (!context) return <LoadingState />
  if (params.get('share')) return <SharedFeed results />

  return (
    <div className="pres">
      <h1 className="visually-hidden">연습 결과</h1>
      <ParentSegment />
      {learner ? (
        <Results key={learner.learnerId} learnerId={learner.learnerId} />
      ) : (
        <EmptyState
          title="아직 연결된 가족이 없어요"
          description="치료사가 보낸 초대 메일의 링크로 가족 계정을 만들어 주세요."
        />
      )}
      {learner && <CoachPage role="parent" />}
    </div>
  )
}

function Results({ learnerId }: { learnerId: string }) {
  const [range, setRange] = useState<Range>('week')
  const { load, reload } = useLoad((signal) => listLearnerResults(learnerId, signal), [learnerId])

  const today = todayInSeoul()
  const entries =
    load.status === 'ready'
      ? load.data
          .filter((entry) => inRange(dayOf(entry), range, today))
          .sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt))
      : []
  const details = useAttemptDetails(
    learnerId,
    entries.slice(0, DETAIL_LIMIT).map((entry) => entry.attemptId),
  )

  const days = [...new Set(entries.map(dayOf))]

  return (
    <>
      <ChoiceChips label="보는 기간" options={RANGES} value={range} onChange={setRange} />

      {load.status === 'loading' && <LoadingState />}
      {load.status === 'error' && (
        <LoadProblem error={load.error} onRetry={reload} what="연습 결과" />
      )}
      {load.status === 'ready' && entries.length === 0 && (
        <EmptyState
          title="이 기간의 연습 결과가 없어요"
          description="아이가 연습하면 날짜별로 여기에 나타나요."
        />
      )}

      {days.map((day) => (
        <section key={day} className="pres__day" aria-label={formatMonthDayWeekday(day)}>
          <h2 className="pres__date">{formatMonthDayWeekday(day)}</h2>
          <ul className="pres__card">
            {entries
              .filter((entry) => dayOf(entry) === day)
              .map((entry) => (
                <li key={entry.attemptId}>
                  <Attempt entry={entry} detail={details[entry.attemptId]} />
                </li>
              ))}
          </ul>
        </section>
      ))}

      {load.status === 'ready' && entries.length > 0 && (
        <p className="pres__note">
          왼쪽 동그라미는 입술, 오른쪽은 소리예요. 점수가 아니라 참고용이에요. AI가 쉬운 말로
          설명하고 판정은 바꾸지 않아요. 혀는 직접 재지 못해 안내용이에요.
        </p>
      )}
    </>
  )
}

function Attempt({ entry, detail }: { entry: ResultEntry; detail: Detail | undefined }) {
  const loaded = detail !== undefined && detail !== 'error'
  const lip = loaded ? channelOk(detail.assessment?.lipDecision) : null
  const sound = loaded ? channelOk(detail.assessment?.soundDecision) : null
  return (
    <Link to={parentResultPath(entry.attemptId)} className="pres__attempt">
      <span className="pres__word">{entry.word}</span>
      {loaded && (
        <>
          <JudgeDot ok={lip} label="입술" />
          <JudgeDot ok={sound} label="소리" />
        </>
      )}
      <span className="pres__summary">
        {loaded ? attemptSummary(lip, sound) : detail === 'error' ? '자세히 보기' : '불러오는 중…'}
      </span>
    </Link>
  )
}
