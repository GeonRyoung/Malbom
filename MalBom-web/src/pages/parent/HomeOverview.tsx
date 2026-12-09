import { useState } from 'react'
import { Link } from 'react-router'
import { getLearnerStatistics } from '../../api/institution.ts'
import { getLearnerToday, getStickerCount } from '../../api/parent.ts'
import { listLearnerFeedback } from '../../api/results.ts'
import type { FamilyLearner, UsageView } from '../../api/types.ts'
import alertWeakIcon from '../../assets/icons/alert-weak.svg'
import check16Icon from '../../assets/icons/check-16-white.svg'
import check24Icon from '../../assets/icons/check-24-white.svg'
import starIcon from '../../assets/icons/sticker-star.svg'
import heartIcon from '../../assets/icons/sticker-heart.svg'
import sunIcon from '../../assets/icons/sticker-sun.svg'
import { SkeletonCards } from '../../components/Skeleton.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { PATHS } from '../../routes/paths.ts'
import { toSeoulDate } from '../../utils/date.ts'
import { isNewFeedback, published, readSeen } from '../../utils/feedbackSeen.ts'
import { stageUnitLabel, weekDates } from '../../utils/parent.ts'
import { formatRate } from '../../utils/results.ts'
import { addDays, formatMonthDayWeekday, todayInSeoul } from '../../utils/week.ts'
import { GiftNoticeCard } from './GiftNoticeCard.tsx'
import { LoadProblem } from './LoadProblem.tsx'
import './ParentHome.css'

const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일']

interface Progress {
  week: UsageView
  lastWeek: UsageView | null
  /** 아직 끝내지 않은 오늘의 치료사 과제 수. 알 수 없으면 null */
  pending: number | null
}

/**
 * Figma 21 · 모바일 · 부모 홈(아이패드 연결 뒤): 오늘 연습 여부, 이번 주 연습과 단계, 최신 치료사 피드백, 칭찬 스티커.
 * 각 카드는 따로 불러와서 하나가 실패해도 나머지는 보입니다.
 */
export function HomeOverview({ learner }: { learner: FamilyLearner }) {
  const learnerId = learner.learnerId
  const today = todayInSeoul()
  const { load, reload } = useLoad(
    async (signal): Promise<Progress> => {
      const week = weekDates(today)
      const [thisWeek, lastWeek, todayView] = await Promise.all([
        getLearnerStatistics(learnerId, { from: week[0], to: week[6] }, signal),
        getLearnerStatistics(
          learnerId,
          { from: addDays(week[0], -7), to: addDays(week[0], -1) },
          signal,
        ).catch(() => null),
        getLearnerToday(learnerId, signal).catch(() => null),
      ])
      return {
        week: thisWeek,
        lastWeek,
        pending: todayView ? todayView.assignments.length : null,
      }
    },
    [learnerId, today],
  )

  if (load.status === 'loading') return <SkeletonCards count={3} />
  if (load.status === 'error') {
    return <LoadProblem error={load.error} onRetry={reload} what="연습 기록" />
  }

  return (
    <>
      <TodayCard progress={load.data} today={today} />
      <GiftNoticeCard learnerId={learnerId} />
      <ProgressCard progress={load.data} learner={learner} today={today} />
      <FeedbackCard learnerId={learnerId} today={today} />
      <StickerCard learnerId={learnerId} />
    </>
  )
}

function TodayCard({ progress, today }: { progress: Progress; today: string }) {
  const attempts = progress.week.daily.find((day) => day.date === today)?.attempts ?? 0
  const pending = progress.pending ?? 0
  const done = attempts > 0 && pending === 0

  if (done) {
    return (
      <section className="hov__today hov__today--ok" aria-label="오늘 연습">
        <span className="hov__today-icon hov__today-icon--ok" aria-hidden="true">
          <img src={check24Icon} alt="" width={24} height={24} />
        </span>
        <div className="hov__today-text">
          <h2 className="hov__today-title hov__today-title--ok">오늘 연습을 마쳤어요</h2>
          <p className="hov__today-sub">오늘 {attempts}번 연습했어요</p>
        </div>
      </section>
    )
  }
  return (
    <section className="hov__today hov__today--wait" aria-label="오늘 연습">
      <span className="hov__today-icon hov__today-icon--wait" aria-hidden="true">
        <img src={alertWeakIcon} alt="" width={24} height={24} />
      </span>
      <div className="hov__today-text">
        <h2 className="hov__today-title">
          {pending > 0 ? '오늘 연습이 남아 있어요' : '오늘은 아직 연습하지 않았어요'}
        </h2>
        <p className="hov__today-sub">
          {pending > 0
            ? `치료사 숙제 ${pending}개가 남았어요`
            : '아이패드에서 오늘의 연습을 시작해 보세요'}
        </p>
      </div>
    </section>
  )
}

function ProgressCard({
  progress,
  learner,
  today,
}: {
  progress: Progress
  learner: FamilyLearner
  today: string
}) {
  const dates = weekDates(today)
  const stage = stageUnitLabel(learner.learningPlan ?? progress.week.learningPlan)
  const now = progress.week.combinedAccuracy ?? null
  const before = progress.lastWeek?.combinedAccuracy ?? null

  return (
    <section className="hov__card" aria-labelledby="hov-progress">
      <div className="hov__card-head">
        <h2 id="hov-progress" className="hov__card-title">
          잘 되고 있나요?
        </h2>
        {stage && <span className="hov__pill">{stage}</span>}
      </div>
      <ul className="hov__days">
        {dates.map((date, index) => {
          const practiced = progress.week.daily.some((day) => day.date === date && day.attempts > 0)
          return (
            <li key={date} className="hov__day">
              <span className={practiced ? 'hov__dot hov__dot--on' : 'hov__dot'}>
                {practiced && <img src={check16Icon} alt="" width={16} height={16} />}
                <span className="visually-hidden">{practiced ? '연습함' : '연습 안 함'}</span>
              </span>
              <span className="hov__day-name">{WEEKDAYS[index]}</span>
            </li>
          )
        })}
      </ul>
      {now !== null && (
        <p className="hov__compare">
          <span className="hov__compare-label">모두 맞은 비율</span>
          <span className="hov__compare-value">
            {before === null ? formatRate(now) : `${formatRate(before)} → ${formatRate(now)}`}
          </span>
        </p>
      )}
    </section>
  )
}

function FeedbackCard({ learnerId, today }: { learnerId: string; today: string }) {
  const { load } = useLoad((signal) => listLearnerFeedback(learnerId, signal), [learnerId])
  const [seenAt] = useState(() => readSeen(learnerId))
  const items = load.status === 'ready' ? published(load.data) : []
  const latest = items[0]
  if (!latest) return null

  const day = toSeoulDate(new Date(latest.publishedAt))
  const fresh = isNewFeedback(latest, latest, seenAt)

  return (
    <section className="hov__feedback" aria-labelledby="hov-feedback">
      <div className="hov__feedback-head">
        <span className="hov__avatar" aria-hidden="true">
          치
        </span>
        <h2 id="hov-feedback" className="hov__feedback-from">
          치료사 · {day === today ? '오늘' : formatMonthDayWeekday(day)}
        </h2>
        {fresh && <span className="hov__new" role="img" aria-label="새 피드백" />}
      </div>
      <p className="hov__feedback-body">“{latest.body}”</p>
      <Link to={PATHS.parentFeedback} className="hov__feedback-link">
        피드백 전체 보기
      </Link>
    </section>
  )
}

function StickerCard({ learnerId }: { learnerId: string }) {
  const { load } = useLoad((signal) => getStickerCount(learnerId, signal), [learnerId])
  if (load.status !== 'ready') return null
  // 서버가 스티커 수를 주지 않는 경우(예: 접근이 막힌 경우)에는 카드를 숨깁니다.
  return (
    <section className="hov__stickers" aria-label="칭찬 스티커">
      <span className="hov__sticker hov__sticker--star" aria-hidden="true">
        <img src={starIcon} alt="" width={15} height={15} />
      </span>
      <span className="hov__sticker hov__sticker--heart" aria-hidden="true">
        <img src={heartIcon} alt="" width={15} height={15} />
      </span>
      <span className="hov__sticker hov__sticker--sun" aria-hidden="true">
        <img src={sunIcon} alt="" width={15} height={15} />
      </span>
      <p className="hov__sticker-text">칭찬 스티커 {load.data}장</p>
      <Link to={PATHS.parentGifts} className="hov__sticker-link">
        선물 스티커판
      </Link>
    </section>
  )
}
