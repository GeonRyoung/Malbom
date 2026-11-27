import type { ChannelResult, EvidenceItem, Explanation, PhoneAssessment } from '../api/types.ts'
import { combinedTally } from './results.ts'

/**
 * AI 설명·근거 검토에 쓰는 문구와 확인. 서버가 값을 문자열로만 정의해서, 서버 코드에 있는 값만 화면 문구로 옮기고
 * 모르는 값은 서버가 준 글자를 그대로 보여 줍니다.
 */

const DECISIONS: Record<string, { label: string; tone: 'ok' | 'weak' | 'neutral' }> = {
  close_to_target: { label: '목표에 가까워요', tone: 'ok' },
  difficult_to_assess: { label: '판단하기 어려워요', tone: 'neutral' },
}

export function decisionLabel(decision: string | null | undefined): {
  label: string
  tone: 'ok' | 'weak' | 'neutral'
} {
  if (!decision) return { label: '판정 없음', tone: 'neutral' }
  return DECISIONS[decision] ?? { label: decision, tone: 'weak' }
}

const STATUSES: Record<string, string> = {
  draft: '초안 · 검토 전',
  returned: '돌려보냈어요',
  approved: '승인했어요',
  fixed_fallback: '설명 없이 판정 문구만',
}

export function explanationStatusLabel(status: string): string {
  return STATUSES[status] ?? status
}

export function verificationLabel(verification: string): string {
  return verification === 'grounded_comparison' ? '판정과 일치' : verification
}

/** 입술·소리 한쪽의 결과를 "맞음 2 / 판단 3"으로 줄입니다. 판단하기 어려운 소리(difficult_to_assess)는 세지 않습니다. */
export function channelSummary(channel: ChannelResult | null | undefined): string {
  if (!channel) return '이 신호는 받지 못했어요'
  const scored = channel.phones.filter(
    (phone) => phone.targetPhoneId && phone.decision !== 'difficult_to_assess',
  )
  if (channel.decision === 'difficult_to_assess' || scored.length === 0) {
    return '판단하기 어려웠어요'
  }
  const matched = scored.filter((phone) => phone.decision === 'match').length
  return `판단한 소리 ${scored.length}개 중 ${matched}개가 맞았어요`
}

/** 입술·소리를 함께 분석한 결과를 "판단한 소리 3개 중 2개가 맞았어요"로 줄입니다. 판단하지 못했으면 그렇게 말합니다. */
export function combinedSummary(assessment: PhoneAssessment | null | undefined): string {
  const { matched, total } = combinedTally(assessment)
  if (total === 0) return '판단하기 어려웠어요'
  return `판단한 소리 ${total}개 중 ${matched}개가 맞았어요`
}

export type CheckTone = 'ok' | 'warn' | 'error'

export interface Check {
  tone: CheckTone
  text: string
}

/** 근거 자료가 이용 가능한 상태인지(검수 완료)를 서버 값으로 판단합니다. 값이 없으면 알 수 없는 것으로 봅니다. */
export function evidenceReviewed(item: EvidenceItem): boolean | null {
  if (typeof item.review_status !== 'string') return null
  return item.review_status === 'approved' || item.review_status === 'released'
}

/**
 * ④ 응답 검증: 서버가 만든 설명을 화면에서 한 번 더 확인합니다.
 * 판정이 달라지지 않았는지, 문장마다 근거가 이어졌는지, 빠진 문장과 근거의 검수 상태를 알려 줍니다.
 */
export function verifyExplanation(
  explanation: Explanation,
  assessment: PhoneAssessment | null,
): Check[] {
  const checks: Check[] = []
  const unchanged = !assessment || explanation.decision === assessment.decision
  checks.push(
    unchanged
      ? { tone: 'ok', text: '판정을 바꾸지 않았어요' }
      : { tone: 'error', text: '설명의 판정이 모델 판정과 달라요' },
  )

  if (explanation.status === 'fixed_fallback' && explanation.sentences.length === 0) {
    checks.push({
      tone: 'warn',
      text: '근거 자료에 이어진 문장이 없어서 AI 설명을 만들지 않았어요',
    })
    checks.push({ tone: 'warn', text: '보호자에게 가는 내용은 판정 문구뿐이에요' })
    return checks
  }

  const known = new Set(explanation.evidence.map((item) => item.chunk_id))
  const unlinked = explanation.sentences.filter(
    (sentence) =>
      sentence.evidenceIds.length === 0 || sentence.evidenceIds.some((id) => !known.has(id)),
  )
  checks.push(
    unlinked.length === 0
      ? { tone: 'ok', text: `문장 ${explanation.sentences.length}개 모두 근거가 이어졌어요` }
      : { tone: 'error', text: `근거가 이어지지 않은 문장이 ${unlinked.length}개 있어요` },
  )
  if (explanation.omittedSentenceIds.length > 0) {
    checks.push({
      tone: 'warn',
      text: `근거가 없어서 빠진 문장이 ${explanation.omittedSentenceIds.length}개 있어요`,
    })
  }
  const unreviewed = explanation.evidence.filter((item) => evidenceReviewed(item) !== true)
  if (unreviewed.length > 0) {
    checks.push({
      tone: 'warn',
      text: `연결된 근거 ${unreviewed.length}개의 검수 상태가 확정되지 않았어요`,
    })
  }
  return checks
}

/** 보호자에게 보내는 글. 설명 없이 판정 문구만 보내는 상태면 판정 문구, 아니면 확인한 문장을 이어 붙입니다. */
export function feedbackText(explanation: Explanation): string {
  if (explanation.sentences.length === 0) return explanation.fixedText
  return explanation.sentences
    .map((sentence) =>
      sentence.practice ? `${sentence.text} ${sentence.practice}` : sentence.text,
    )
    .join('\n')
}

/** 이 근거를 쓴 문장의 번호(1부터) */
export function sentencesUsing(explanation: Explanation, chunkId: string): number[] {
  return explanation.sentences.flatMap((sentence, index) =>
    sentence.evidenceIds.includes(chunkId) ? [index + 1] : [],
  )
}

/** 다시 만들 수 있는지: 초안이거나 돌려보낸 설명이고, 2번 미만으로 만들었을 때 */
export const MAX_GENERATIONS = 2

export function canRegenerate(explanation: Explanation): boolean {
  return (
    (explanation.status === 'draft' || explanation.status === 'returned') &&
    explanation.generationCount < MAX_GENERATIONS &&
    explanation.sentences.length > 0
  )
}
