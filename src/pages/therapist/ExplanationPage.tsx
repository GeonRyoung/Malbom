import { useRef, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router'
import { ApiError } from '../../api/client.ts'
import {
  createExplanation,
  getExplanation,
  regenerateExplanation,
  reviewExplanation,
} from '../../api/explanations.ts'
import { getLearner } from '../../api/institution.ts'
import {
  createFeedback,
  getLearnerResult,
  listLearnerResults,
  publishFeedback,
} from '../../api/results.ts'
import type {
  EvidenceItem,
  Explanation,
  Feedback,
  OrgLearner,
  PhoneAssessment,
  ResultDetail,
  ResultEntry,
} from '../../api/types.ts'
import { Button, ButtonLink } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { PATHS, therapistExplanationPath, therapistResultPath } from '../../routes/paths.ts'
import { formatDateTime } from '../../utils/date.ts'
import {
  canRegenerate,
  combinedSummary,
  decisionLabel,
  evidenceReviewed,
  explanationStatusLabel,
  feedbackText,
  MAX_GENERATIONS,
  omittedDifferences,
  quoteLabel,
  type SentenceQuote,
  sentenceParts,
  sentencesUsing,
  sourceUrl,
  verificationLabel,
  verifyExplanation,
} from '../../utils/explanation.ts'
import './ExplanationPage.css'

/** 만든 설명과 중복 방지 키를 브라우저에 기억해 두어, 화면을 다시 열어도 같은 설명을 이어서 검토합니다. */
function remember(key: string, value?: string): string | null {
  try {
    if (value !== undefined) window.sessionStorage.setItem(key, value)
    return window.sessionStorage.getItem(key)
  } catch {
    return value ?? null
  }
}

const explanationKey = (attemptId: string) => `malbom.explanation.${attemptId}`
const createKey = (attemptId: string) => `malbom.explanation-create.${attemptId}`

const OMITTED_OPEN_MAX = 3

const DISPLAY_POLICIES: Record<string, string> = {
  verbatim: '그대로 보여 줘도 돼요',
  paraphrase_only: '바꿔 쓴 설명만 보여 줘요',
  internal_only: '치료사만 볼 수 있어요',
}

function errorText(error: unknown, generic: string): string {
  if (!(error instanceof ApiError)) return generic
  switch (error.code) {
    case 'ASSESSMENT_REVISION_MISMATCH':
      return '분석 결과가 바뀌었어요. 화면을 다시 열어 주세요.'
    case 'EXPLANATION_FINAL':
      return '지금 상태에서는 바꿀 수 없어요. 화면을 다시 열어 주세요.'
    case 'REVIEW_INCOMPLETE':
      return '모든 문장을 확인한 뒤에 승인할 수 있어요.'
    case 'REVIEW_REQUIRED':
      return '설명 검토를 마친 뒤에 보낼 수 있어요.'
    case 'CONSENT_REQUIRED':
      return '보호자 결과 공유 동의가 없어서 보낼 수 없어요. 이용자 상세에서 결과 공유를 확인해 주세요.'
    case 'REVISION_MISMATCH':
      return '다른 곳에서 먼저 바뀌었어요. 화면을 다시 열어 주세요.'
    case 'NETWORK_ERROR':
    case 'SERVICE_UNAVAILABLE':
    case 'RATE_LIMITED':
      return error.message
    default:
      return generic
  }
}

function Badge({
  tone,
  children,
}: {
  tone: 'ok' | 'weak' | 'neutral' | 'brand'
  children: string
}) {
  return <span className={`expl__badge expl__badge--${tone}`}>{children}</span>
}

function DecisionCard({ assessment }: { assessment: PhoneAssessment | null }) {
  const decision = decisionLabel(assessment?.decision)
  return (
    <section className="expl__card" aria-labelledby="expl-decision">
      <div className="expl__card-head">
        <h2 id="expl-decision" className="expl__card-title">
          ① 모델 판정
        </h2>
        <span className="expl__badges">
          {assessment?.inputQuality && (
            <Badge tone="neutral">{`입력 품질 ${assessment.inputQuality}`}</Badge>
          )}
          <Badge tone={decision.tone}>{decision.label}</Badge>
        </span>
      </div>
      {assessment ? (
        <>
          <p className="expl__hint">{combinedSummary(assessment)}</p>
          {assessment.summary && <p className="expl__hint">{assessment.summary}</p>}
        </>
      ) : (
        <p className="expl__hint">아직 분석이 끝나지 않았어요.</p>
      )}
    </section>
  )
}

/** 문장이 근거에서 그대로 가져온 글. 고치지 않은 원문이라 출처와 함께 보여 줍니다. */
function QuoteBlock({ quote }: { quote: SentenceQuote }) {
  const url = quote.item ? sourceUrl(quote.item) : null
  return (
    <figure className="expl__quote">
      <blockquote className="expl__quote-text">{quote.text}</blockquote>
      <figcaption className="expl__row">
        <Badge tone="neutral">{quoteLabel(quote.item)}</Badge>
        {(quote.item?.kind === 'target_reference' || quote.item?.kind === 'phone_inventory') && (
          <Badge tone="neutral">발음 참고 자료</Badge>
        )}
        <span className="expl__hint">
          {quote.item?.title ?? quote.item?.source_id ?? quote.evidenceId}
        </span>
        {url && (
          <a className="expl__link" href={url} target="_blank" rel="noreferrer">
            원문 보기
          </a>
        )}
      </figcaption>
    </figure>
  )
}

interface EvidenceCardProps {
  items: EvidenceItem[]
  explanation: Explanation | null
}

function EvidenceCard({ items, explanation }: EvidenceCardProps) {
  const reviewed = items.filter((item) => evidenceReviewed(item) === true).length
  return (
    <section className="expl__card" aria-labelledby="expl-evidence">
      <div className="expl__card-head">
        <h2 id="expl-evidence" className="expl__card-title">
          ③ 근거 (검색된 자료)
        </h2>
        <Badge tone={items.length > 0 && reviewed === items.length ? 'ok' : 'weak'}>
          {`검수 완료 ${reviewed} / ${items.length}`}
        </Badge>
      </div>
      {items.length === 0 ? (
        <p className="expl__hint">연결할 근거 자료를 찾지 못했어요.</p>
      ) : (
        <ul className="expl__list">
          {items.map((item, index) => {
            const used = explanation ? sentencesUsing(explanation, item.chunk_id) : []
            const isReviewed = evidenceReviewed(item)
            const url = sourceUrl(item)
            return (
              <li key={item.chunk_id} className="expl__evidence">
                <div className="expl__row">
                  <span className="expl__tag">{`③-${index + 1}`}</span>
                  <span className="expl__evidence-title">
                    {item.title ?? item.source_id ?? item.chunk_id}
                  </span>
                  {explanation && (
                    <span className="expl__used">
                      {used.length > 0 ? `쓰인 문장 ${used.join('·')}번` : '쓰인 문장 없음'}
                    </span>
                  )}
                </div>
                <div className="expl__badges">
                  <Badge tone={isReviewed === true ? 'ok' : 'weak'}>
                    {`검수 상태: ${isReviewed === null ? '값 없음' : String(item.review_status)}`}
                  </Badge>
                  <Badge tone="neutral">
                    {item.display_policy
                      ? (DISPLAY_POLICIES[item.display_policy] ?? item.display_policy)
                      : '이용 조건: 값 없음'}
                  </Badge>
                  {item.license && <Badge tone="neutral">{`이용조건 ${item.license}`}</Badge>}
                </div>
                {item.text && (
                  <p className="expl__evidence-text" aria-label={`근거 원문 ${index + 1}`}>
                    {item.text}
                  </p>
                )}
                {url && (
                  <a className="expl__link" href={url} target="_blank" rel="noreferrer">
                    원문 출처 보기
                  </a>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <p className="expl__hint">
        검수 상태와 이용 조건은 서버가 준 값 그대로예요. 값이 없으면 “값 없음”으로 보여요.
      </p>
    </section>
  )
}

interface ReviewerProps {
  learner: OrgLearner
  detail: ResultDetail
  initial: Explanation | null
}

function Reviewer({ learner, detail, initial }: ReviewerProps) {
  const assessment = detail.assessment
  const [explanation, setExplanation] = useState<Explanation | null>(initial)
  const [confirmed, setConfirmed] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [feedbackStarted, setFeedbackStarted] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string }>()
  // 보내는 도중에 실패하면 이어서 보낼 수 있게, 만든 피드백 초안과 중복 방지 키를 남겨 둡니다.
  const sending = useRef<{ key: string; draft?: Feedback }>(undefined)

  const alreadySent = detail.publishedExplanation != null || sent
  const revision = assessment?.contentRevision

  async function run(action: () => Promise<void>, failure: string) {
    if (busy) return
    setBusy(true)
    setMessage(undefined)
    try {
      await action()
    } catch (error) {
      setMessage({ kind: 'error', text: errorText(error, failure) })
    } finally {
      setBusy(false)
    }
  }

  const create = () =>
    run(async () => {
      if (revision === undefined) return
      // 같은 시도에서는 같은 키를 써서, 다시 눌러도 설명이 여러 개 생기지 않게 합니다.
      const key = remember(createKey(detail.attemptId)) ?? crypto.randomUUID()
      remember(createKey(detail.attemptId), key)
      const created = await createExplanation(learner.learnerId, detail.attemptId, revision, key)
      remember(explanationKey(detail.attemptId), created.explanationId)
      setExplanation(created)
      setConfirmed([])
    }, 'AI 설명을 만들지 못했어요. 잠시 후 다시 시도해 주세요.')

  const regenerate = (sentenceId: string) =>
    run(async () => {
      if (!explanation) return
      setExplanation(
        await regenerateExplanation(explanation.explanationId, explanation.revision, [sentenceId]),
      )
      // 표현이 바뀌었으니 확인을 처음부터 다시 합니다.
      setConfirmed([])
    }, '다시 만들지 못했어요. 잠시 후 다시 시도해 주세요.')

  const giveBack = () =>
    run(async () => {
      if (!explanation) return
      setExplanation(
        await reviewExplanation(explanation.explanationId, {
          decision: 'return',
          revision: explanation.revision,
          sentenceIds: [],
        }),
      )
      setConfirmed([])
    }, '돌려보내지 못했어요. 잠시 후 다시 시도해 주세요.')

  const send = () =>
    run(async () => {
      if (!explanation) return
      let current = explanation
      // 문장이 있는 설명은 모든 문장을 확인했다는 승인을 먼저 합니다. 설명 없이 판정 문구만 보내는 상태는 승인이 필요 없습니다.
      if (current.status !== 'approved' && current.status !== 'fixed_fallback') {
        current = await reviewExplanation(current.explanationId, {
          decision: 'approve',
          revision: current.revision,
          sentenceIds: current.sentences.map((sentence) => sentence.id),
        })
        setExplanation(current)
      }
      sending.current ??= { key: crypto.randomUUID() }
      const flow = sending.current
      const fullText = feedbackText(current)
      // 긴 설명은 연결된 연습 결과에서 인용과 함께 전문을 읽을 수 있습니다.
      const body =
        fullText.length <= 2000
          ? fullText
          : `${current.fixedText}\n자세한 음절별 설명과 출처는 이 연습의 결과 상세에서 확인해 주세요.`
      flow.draft ??= await createFeedback(learner.learnerId, body, flow.key, {
        attemptId: detail.attemptId,
        explanationId: current.explanationId,
      })
      setFeedbackStarted(true)
      await publishFeedback(flow.draft.feedbackId, flow.draft.revision)
      sending.current = undefined
      setSent(true)
      setMessage({ kind: 'ok', text: '보호자에게 보냈어요.' })
    }, '보내지 못했어요. 잠시 후 다시 시도해 주세요.')

  const sentences = explanation?.sentences ?? []
  const allConfirmed = sentences.length > 0 && sentences.every((s) => confirmed.includes(s.id))
  const fallback = explanation?.status === 'fixed_fallback'
  const approvable = explanation?.status === 'approved' || fallback
  const canSend = !busy && !alreadySent && explanation !== null && (approvable || allConfirmed)
  const checks = explanation ? verifyExplanation(explanation, assessment) : []
  const failed = checks.some((check) => check.tone === 'error')
  const evidenceItems = explanation?.evidence ?? assessment?.evidence ?? []
  const omittedSegments = explanation ? omittedDifferences(explanation, assessment) : []
  const retrySegment = omittedSegments[0]?.segmentId
  const poorQuality =
    assessment?.decisionReason === 'input_quality' || assessment?.inputQuality === 'flagged'
  const sendLabel = fallback
    ? '판정 문구만 보내기'
    : approvable
      ? '보호자에게 보내기'
      : '승인하고 보호자에게 보내기'

  return (
    <>
      <header className="expl__top">
        <div>
          <h1 className="expl__title">AI 설명 · 근거 검토</h1>
          <p className="expl__sub">
            {learner.alias} · {detail.word} · {formatDateTime(detail.recordedAt)} · 판정은 AI 설명이
            바꾸지 못해요
          </p>
        </div>
        <div className="expl__actions">
          <ButtonLink variant="secondary" to={therapistResultPath(learner.learnerId)}>
            결과로 돌아가기
          </ButtonLink>
          <Button disabled={!canSend || failed} onClick={() => void send()}>
            {busy ? '처리하는 중…' : alreadySent ? '보냈어요' : sendLabel}
          </Button>
        </div>
      </header>

      {message && (
        <p
          className={message.kind === 'ok' ? 'expl__message' : 'expl__message expl__message--error'}
          role={message.kind === 'ok' ? 'status' : 'alert'}
        >
          {message.text}
        </p>
      )}
      {detail.publishedExplanation && (
        <p className="expl__message">이 시도의 설명은 이미 보호자에게 보냈어요.</p>
      )}

      <DecisionCard assessment={assessment} />

      <section className="expl__card expl__card--ai" aria-labelledby="expl-ai">
        <div className="expl__card-head">
          <h2 id="expl-ai" className="expl__card-title">
            ② AI 설명 (보호자에게 보이는 글)
          </h2>
          {explanation && (
            <span className="expl__badges">
              {explanation.generator === 'comparison' && !fallback && (
                <Badge tone="neutral">음소 비교 · 발음 자료</Badge>
              )}
              <Badge tone={fallback ? 'neutral' : approvable ? 'ok' : 'brand'}>
                {fallback
                  ? '생성하지 않았어요'
                  : `${explanationStatusLabel(explanation.status)} · 다시 만들기 ${explanation.generationCount} / ${MAX_GENERATIONS}`}
              </Badge>
            </span>
          )}
        </div>

        {!explanation && (
          <div className="expl__empty">
            <p className="expl__hint">
              {revision === undefined
                ? '분석이 끝나면 AI 설명을 만들 수 있어요.'
                : '연결된 근거에 맞는 문장만 골라 설명 초안을 만들어요. 판정은 바뀌지 않아요.'}
            </p>
            <Button disabled={busy || revision === undefined} onClick={() => void create()}>
              {busy ? '만드는 중…' : 'AI 설명 만들기'}
            </Button>
          </div>
        )}

        {explanation && fallback && (
          <>
            <p className="expl__hint">
              {poorQuality
                ? '녹음 품질 때문에 음절별 비교를 보류했어요.'
                : '이번 시도에서 근거와 함께 설명할 수 있는 차이를 확인하지 못했어요.'}
            </p>
            <p className="expl__sentence expl__sentence--fixed">{explanation.fixedText}</p>
            {retrySegment &&
              !alreadySent &&
              !feedbackStarted &&
              explanation.generationCount === 0 &&
              !explanation.reviewedAt &&
              !poorQuality && (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void regenerate(retrySegment)}
                >
                  음절별 근거 다시 찾기
                </Button>
              )}
          </>
        )}

        {explanation && !fallback && (
          <>
            <p className="expl__hint">
              각 문장의 인식 결과와 연결된 근거를 확인한 뒤 승인하고 보낼 수 있어요.
            </p>
            <ol className="expl__list">
              {sentences.map((sentence, index) => {
                const parts = sentenceParts(sentence, explanation.evidence)
                return (
                  <li key={sentence.id} className="expl__sentence">
                    <div className="expl__row">
                      <Badge tone="brand">{verificationLabel(sentence.verification)}</Badge>
                      {sentence.evidenceIds.length > 0 && (
                        <Badge tone="neutral">{`근거 ${sentence.evidenceIds.length}개`}</Badge>
                      )}
                    </div>
                    {parts.lead && <p className="expl__sentence-text">{parts.lead}</p>}
                    {parts.quotes.map((quote) => (
                      <QuoteBlock key={quote.evidenceId} quote={quote} />
                    ))}
                    {sentence.practice && <p className="expl__hint">{sentence.practice}</p>}
                    {explanation.status !== 'approved' && (
                      <div className="expl__row expl__row--end">
                        <Checkbox
                          label={`${index + 1}번 문장을 확인했어요`}
                          checked={confirmed.includes(sentence.id)}
                          disabled={busy || alreadySent}
                          onChange={(event) =>
                            setConfirmed((current) =>
                              event.target.checked
                                ? [...current, sentence.id]
                                : current.filter((id) => id !== sentence.id),
                            )
                          }
                        />
                        <Button
                          variant="secondary"
                          disabled={busy || alreadySent || !canRegenerate(explanation)}
                          aria-label={`${index + 1}번 문장 다시 만들기`}
                          onClick={() => void regenerate(sentence.id)}
                        >
                          다시 만들기
                        </Button>
                      </div>
                    )}
                  </li>
                )
              })}
            </ol>
            {explanation.status !== 'approved' && !alreadySent && (
              <div className="expl__row">
                <Button variant="secondary" disabled={busy} onClick={() => void giveBack()}>
                  이 설명 쓰지 않기
                </Button>
                <span className="expl__hint">
                  쓰지 않으면 돌려보내고, 다시 만든 횟수를 다 쓰면 판정 문구만 보내요.
                </span>
              </div>
            )}
          </>
        )}
        {omittedSegments.length > 0 && !poorQuality && (
          <details className="expl__omitted" open={omittedSegments.length <= OMITTED_OPEN_MAX}>
            <summary className="expl__omitted-summary">
              치료사 확인이 필요한 음소 구간 {omittedSegments.length}개
            </summary>
            <p className="expl__hint">
              인식 정보나 출처가 부족해 보호자에게 보내는 설명에서 보류한 구간이에요.
            </p>
            <ul className="expl__list">
              {omittedSegments.map((segment) => (
                <li key={segment.segmentId} className="expl__omitted-item">
                  {segment.message ?? '이 구간의 인식 결과를 확인해 주세요.'}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {(evidenceItems.length > 0 ||
        !sentences.length ||
        sentences.some((s) => s.verification !== 'observed_comparison')) && (
        <EvidenceCard items={evidenceItems} explanation={explanation} />
      )}

      {explanation && (
        <section
          className={failed ? 'expl__card expl__card--error' : 'expl__card expl__card--warn'}
          aria-labelledby="expl-verify"
        >
          <h2 id="expl-verify" className="expl__card-title">
            {failed ? '④ 응답 검증 · 통과하지 못했어요' : '④ 응답 검증'}
          </h2>
          <ul className="expl__checks">
            {checks.map((check) => (
              <li key={check.text} className={`expl__check expl__check--${check.tone}`}>
                <span aria-hidden="true">
                  {check.tone === 'ok' ? '✓' : check.tone === 'error' ? '✕' : '!'}
                </span>
                {check.text}
              </li>
            ))}
          </ul>
          <p className="expl__hint">
            발음 규칙이나 사전 설명을 인용한 문장은 출처를 확인해요. 다시 만들기는 최대{' '}
            {MAX_GENERATIONS}번이에요.
          </p>
        </section>
      )}
    </>
  )
}

function AttemptReview({ learner, attempt }: { learner: OrgLearner; attempt: ResultEntry }) {
  const { load, reload } = useLoad(
    async (signal) => {
      const detail = await getLearnerResult(learner.learnerId, attempt.attemptId, signal)
      const storedId = remember(explanationKey(attempt.attemptId))
      // 기억해 둔 설명이 있으면 이어서 검토하고, 지워졌거나 못 받으면 새로 시작합니다.
      const initial = storedId ? await getExplanation(storedId, signal).catch(() => null) : null
      return { detail, initial }
    },
    [learner.learnerId, attempt.attemptId],
  )

  if (load.status === 'loading') return <LoadingState />
  if (load.status === 'error') {
    return (
      <ErrorState
        type="block"
        title="결과를 불러오지 못했어요"
        description="네트워크 연결을 확인한 뒤 다시 시도해 주세요."
        actions={<Button onClick={reload}>다시 불러오기</Button>}
      />
    )
  }
  return <Reviewer learner={learner} detail={load.data.detail} initial={load.data.initial} />
}

function Attempts({
  learner,
  attempts,
  attemptId,
}: {
  learner: OrgLearner
  attempts: ResultEntry[]
  attemptId: string | undefined
}) {
  const current = attempts.find((attempt) => attempt.attemptId === attemptId)
  return (
    <div className="expl">
      <nav className="expl__side" aria-label="최근 시도">
        <h2 className="expl__card-title">최근 시도</h2>
        <p className="expl__hint">
          {learner.alias} · 연습 {attempts.length}건
        </p>
        <ul className="expl__list">
          {attempts.map((attempt) => (
            <li key={attempt.attemptId}>
              <Link
                to={therapistExplanationPath(learner.learnerId, attempt.attemptId)}
                className={
                  attempt.attemptId === attemptId
                    ? 'expl__attempt expl__attempt--on'
                    : 'expl__attempt'
                }
                aria-current={attempt.attemptId === attemptId ? 'page' : undefined}
              >
                <span className="expl__attempt-word">{attempt.word}</span>
                <span className="expl__hint">{formatDateTime(attempt.recordedAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="expl__main">
        {current ? (
          <AttemptReview key={current.attemptId} learner={learner} attempt={current} />
        ) : (
          <EmptyState title="찾을 수 없는 시도예요" description="왼쪽 목록에서 다시 골라 주세요." />
        )}
      </div>
    </div>
  )
}

/**
 * Figma 28 · AI 설명·근거 검토(#70): 연습 한 건의 ① 모델 판정, ② AI 설명(문장별 확인), ③ 근거, ④ 응답 검증을 보고
 * 승인해서 보호자에게 보냅니다. 판정은 AI 설명이 바꾸지 못합니다. 비교할 문장이 없으면 판정 문구만 보냅니다.
 * 시안과 달라진 점(백엔드 계약 기준):
 * - "이 문장 빼기"는 API에 없어서, 문장마다 "다시 만들기"(최대 2번)와 "이 설명 쓰지 않기"(돌려보내기)로 바꿨습니다.
 *   서버가 비교를 보류한 구간은 빠진 문장으로 보여 줍니다.
 * - 이 시도의 설명 목록 API가 없어서, 만든 설명의 번호는 이 브라우저(세션)에 기억해 두고 같은 키로 다시 만들어도 같은 설명이 돌아옵니다.
 * - 근거의 "종류"는 서버가 주지 않아 검수 상태와 이용 조건만 보여 줍니다. "숨기기"는 API에 없어 뺐습니다.
 */
export function ExplanationPage() {
  const { learnerId = '', attemptId } = useParams()
  const { load, reload } = useLoad(
    async (signal) => {
      const [learner, results] = await Promise.all([
        getLearner(learnerId, signal),
        listLearnerResults(learnerId, signal),
      ])
      const attempts = [...results].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
      return { learner, attempts }
    },
    [learnerId],
  )

  if (load.status === 'loading') return <LoadingState />
  if (load.status === 'error') {
    if (load.error instanceof ApiError && load.error.status === 404) {
      return (
        <EmptyState
          title="찾을 수 없는 이용자예요"
          description="내가 담당하는 이용자만 볼 수 있어요. 목록에서 다시 골라 주세요."
          actions={<ButtonLink to={PATHS.therapistResults}>이용자 고르기</ButtonLink>}
        />
      )
    }
    return (
      <ErrorState
        type="block"
        title="시도 목록을 불러오지 못했어요"
        description="네트워크 연결을 확인한 뒤 다시 시도해 주세요."
        actions={<Button onClick={reload}>다시 불러오기</Button>}
      />
    )
  }

  const { learner, attempts } = load.data
  if (attempts.length === 0) {
    return (
      <EmptyState
        title="아직 연습한 시도가 없어요"
        description="이용자가 연습하면 이곳에서 AI 설명을 검토할 수 있어요."
        actions={
          <ButtonLink to={therapistResultPath(learner.learnerId)}>결과로 돌아가기</ButtonLink>
        }
      />
    )
  }
  // 시도를 고르지 않고 들어오면 가장 최근 시도를 엽니다.
  if (!attemptId) {
    return (
      <Navigate to={therapistExplanationPath(learner.learnerId, attempts[0].attemptId)} replace />
    )
  }
  return <Attempts learner={learner} attempts={attempts} attemptId={attemptId} />
}
