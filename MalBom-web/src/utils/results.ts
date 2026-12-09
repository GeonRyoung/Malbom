import type { PhoneAssessment, ResultDetail } from '../api/types.ts'

/**
 * 연습 결과를 단어별로 모읍니다. 서버에는 소리별 집계가 없어서 단어별 모두 맞은 비율을 화면에서 셉니다.
 * 센 방법은 서버가 기관·이용자 통계에서 쓰는 것과 같습니다.
 * 입술과 소리는 모델이 함께 분석하므로 따로 세지 않습니다.
 * - 모두 맞은 비율: 입력(녹음) 품질 때문에 판단하지 못한 결과를 빼고, 신뢰도 0.5 이상인 소리 구간 중 맞은 비율
 */

/** 이 비율 이상이면 "목표에 가까워요". 계약에 기준이 없어서 정한 값이니 치료사 안내가 정해지면 바꿉니다. */
export const GOAL_RATE = 0.7

export type ResultStatus = 'close' | 'practice' | 'unclear'

export interface Tally {
  matched: number
  total: number
}

export interface WordResult {
  word: string
  attempts: number
  /** 가장 최근에 연습한 시각 */
  recordedAt: string
  both: Tally
}

const MIN_CONFIDENCE = 0.5

/** 비율(0~1). 센 것이 없으면 null */
export function rate(tally: Tally): number | null {
  return tally.total > 0 ? tally.matched / tally.total : null
}

/** 0.583 → "58%". 값이 없으면 "—" */
export function formatRate(value: number | null): string {
  return value === null ? '—' : `${Math.round(value * 100)}%`
}

/**
 * 입술·소리를 함께 분석한 소리 구간 중 맞은 수. 입력(녹음) 품질 때문에 판단하지 못한 결과는 세지 않습니다.
 * 보호자·치료사 화면이 같은 기준으로 "모두 맞았는지"를 말하도록 여기서 모읍니다.
 */
export function combinedTally(assessment: PhoneAssessment | null | undefined): Tally {
  const tally = { matched: 0, total: 0 }
  if (!assessment || assessment.decisionReason === 'input_quality') return tally
  for (const segment of assessment.segments) {
    if (!segment.targetPhoneId || (segment.confidence ?? 0) < MIN_CONFIDENCE) continue
    tally.total += 1
    if (segment.operation === 'match') tally.matched += 1
  }
  return tally
}

function add(a: Tally, b: Tally): Tally {
  return { matched: a.matched + b.matched, total: a.total + b.total }
}

/** 단어별로 모읍니다. 가장 최근에 연습한 단어가 앞에 옵니다. */
export function groupByWord(results: ResultDetail[]): WordResult[] {
  const words = new Map<string, WordResult>()
  for (const result of results) {
    const current = words.get(result.word) ?? {
      word: result.word,
      attempts: 0,
      recordedAt: result.recordedAt,
      both: { matched: 0, total: 0 },
    }
    words.set(result.word, {
      ...current,
      attempts: current.attempts + 1,
      recordedAt: current.recordedAt > result.recordedAt ? current.recordedAt : result.recordedAt,
      both: add(current.both, combinedTally(result.assessment)),
    })
  }
  return [...words.values()].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
}

/** 모두 맞은 비율로 정한 상태. 센 것이 없으면 판단하기 어려운 것으로 봅니다. */
export function statusOf(word: WordResult): ResultStatus {
  const both = rate(word.both)
  if (both === null) return 'unclear'
  return both >= GOAL_RATE ? 'close' : 'practice'
}
