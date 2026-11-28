import { Link, useParams } from 'react-router'
import { ApiError } from '../../api/client.ts'
import { getLearnerResult } from '../../api/results.ts'
import type { EvidenceItem, Explanation, PhoneAssessment, ResultDetail } from '../../api/types.ts'
import backIcon from '../../assets/icons/back-chevron.svg'
import bookIcon from '../../assets/icons/book-blue.svg'
import checkIcon from '../../assets/icons/check-16-ok.svg'
import sparkleIcon from '../../assets/icons/sparkle-blue.svg'
import { Button } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { SkeletonCards } from '../../components/Skeleton.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useRole } from '../../roles/useRole.ts'
import { PATHS } from '../../routes/paths.ts'
import {
  combinedSummary,
  decisionLabel,
  evidenceReviewed,
  feedbackText,
  sourceUrl,
} from '../../utils/explanation.ts'
import { assessmentOk } from '../../utils/parent.ts'
import { formatMonthDayWeekdayTime } from '../../utils/week.ts'
import { JudgeDot } from './JudgeDot.tsx'
import './ParentResultDetail.css'

/** 부모에게 보여 줄 판정 이름. 서버 값은 문자열이라 알려진 값만 옮기고, 목표에 가깝지 않은 판정은 "연습 권장"으로 말합니다. */
function verdict(decision: string | null | undefined): {
  label: string
  tone: 'ok' | 'weak' | 'neutral'
} {
  const { label, tone } = decisionLabel(decision)
  return tone === 'weak' ? { label: '연습 권장', tone } : { label, tone }
}

const POLICIES: Record<string, string> = {
  verbatim: '그대로 보여 줘도 돼요',
  paraphrase_only: '쉬운 말로만 써요',
}

/** 부모에게 보여도 되는 근거(치료사만 보는 internal_only는 뺍니다). */
function visibleEvidence(explanation: Explanation, detail: ResultDetail): EvidenceItem[] {
  if (
    explanation.sentences.length &&
    explanation.sentences.every((s) => s.verification === 'observed_comparison')
  )
    return []
  const items =
    explanation.evidence.length > 0 ? explanation.evidence : (detail.assessment?.evidence ?? [])
  return items.filter((item) => item.display_policy !== 'internal_only')
}

/**
 * Figma 29 · 모바일 · 연습 결과 상세(AI 설명): 단어와 판정, 소리와 입 모양(함께 분석한 결과), 치료사가 확인해 보낸 AI 설명과 근거.
 * 설명은 판정을 바꾸지 못하고, 치료사가 확인해 보낸 것(publishedExplanation)만 보여 줍니다.
 */
export function ParentResultDetailPage() {
  const { attemptId = '' } = useParams()
  const { context } = useRole()
  const learner = context?.familyLearners[0]

  if (!context) return <SkeletonCards />
  if (!learner) {
    return (
      <EmptyState
        title="아직 연결된 가족이 없어요"
        description="치료사가 보낸 초대 메일의 링크로 가족 계정을 만들어 주세요."
      />
    )
  }
  return <Detail key={attemptId} learnerId={learner.learnerId} attemptId={attemptId} />
}

function Detail({ learnerId, attemptId }: { learnerId: string; attemptId: string }) {
  const { load, reload } = useLoad(
    (signal) => getLearnerResult(learnerId, attemptId, signal),
    [learnerId, attemptId],
  )
  const detail = load.status === 'ready' ? load.data : null

  return (
    <div className="pdet">
      <header className="pdet__bar">
        <Link to={PATHS.parentResults} className="pdet__back">
          <img src={backIcon} alt="" width={22} height={22} />
          <h1 className="pdet__title">연습 결과</h1>
        </Link>
        {detail && (
          <time className="pdet__time" dateTime={detail.recordedAt}>
            {formatMonthDayWeekdayTime(detail.recordedAt)}
          </time>
        )}
      </header>

      {load.status === 'loading' && <SkeletonCards />}
      {load.status === 'error' &&
        (load.error instanceof ApiError && load.error.code === 'NOT_FOUND' ? (
          <EmptyState
            title="연습 결과를 찾지 못했어요"
            description="목록으로 돌아가 다시 골라 주세요."
          />
        ) : (
          <ErrorState
            type="block"
            title="연습 결과를 불러오지 못했어요"
            description="잠시 후 다시 시도해 주세요."
            actions={<Button onClick={reload}>다시 시도</Button>}
          />
        ))}
      {detail && <Body detail={detail} />}
    </div>
  )
}

function Body({ detail }: { detail: ResultDetail }) {
  const assessment = detail.assessment
  const { label, tone } = verdict(assessment?.decision)
  const explanation = detail.publishedExplanation ?? null
  const evidence = explanation ? visibleEvidence(explanation, detail) : []
  const evidenceDone =
    evidence.length > 0 && evidence.every((item) => evidenceReviewed(item) === true)

  return (
    <>
      <div className="pdet__word-row">
        <p className="pdet__word">{detail.word}</p>
        <span className={`pdet__pill pdet__pill--${tone}`}>{label}</span>
      </div>

      {assessment ? (
        <div className="pdet__judges">
          <Judge title="소리와 입 모양" assessment={assessment} />
        </div>
      ) : (
        <p className="pdet__plain">이 연습은 소리와 입 모양을 판단하지 못했어요.</p>
      )}

      {explanation ? (
        <>
          <section className="pdet__ai" aria-labelledby="pdet-ai">
            <h2 id="pdet-ai" className="pdet__ai-head">
              <img src={sparkleIcon} alt="" width={16} height={16} />
              말봄 AI 설명
            </h2>
            <p className="pdet__ai-text">“{feedbackText(explanation)}”</p>
          </section>

          {evidence.length > 0 && (
            <section className="pdet__evidence" aria-labelledby="pdet-evidence">
              <div className="pdet__evidence-head">
                <img src={bookIcon} alt="" width={16} height={16} />
                <h2 id="pdet-evidence" className="pdet__evidence-title">
                  근거 ({evidenceDone ? '검수한 자료' : '검수 전 자료'})
                </h2>
                {!evidenceDone && <span className="pdet__pill pdet__pill--weak">초안</span>}
              </div>
              <ul className="pdet__evidence-list">
                {evidence.map((item) => {
                  const url = sourceUrl(item)
                  return (
                    <li key={item.chunk_id}>
                      • {item.title ?? '근거 자료'}
                      {url && (
                        <>
                          {' '}
                          <a href={url} target="_blank" rel="noreferrer">
                            원문 보기
                          </a>
                        </>
                      )}
                    </li>
                  )
                })}
              </ul>
              <p className="pdet__evidence-state">
                검수 상태: {evidenceDone ? '완료' : '초안'} · 이용 조건:{' '}
                {POLICIES[evidence[0].display_policy ?? ''] ?? '미확정'}
              </p>
            </section>
          )}

          <p className="pdet__checked">
            <img src={checkIcon} alt="" width={16} height={16} />
            치료사가 설명 문장을 확인하고 보냈어요
          </p>
        </>
      ) : (
        <p className="pdet__plain">치료사가 확인해 보낸 설명이 아직 없어요.</p>
      )}

      <p className="pdet__note">
        AI 설명은 틀릴 수 있어요. 판정은 설명이 바꾸지 못해요. 궁금하면 치료사에게 물어보세요.
      </p>
    </>
  )
}

function Judge({ title, assessment }: { title: string; assessment: PhoneAssessment }) {
  return (
    <div className="pdet__judge">
      <div className="pdet__judge-head">
        <JudgeDot ok={assessmentOk(assessment)} label={title} />
        <span className="pdet__judge-title">{title}</span>
      </div>
      <p className="pdet__judge-text">{combinedSummary(assessment)}</p>
    </div>
  )
}
