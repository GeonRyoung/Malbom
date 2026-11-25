import type { ChannelResult, ResultDetail } from '../api/types.ts'

/**
 * 연습 결과를 단어별로 모읍니다. 서버에는 소리별 집계가 없어서(결과 한 건마다 입술·소리 판단이 들어 있습니다)
 * 단어별 입술 맞음·소리 맞음·모두 맞은 비율을 화면에서 셉니다. 센 방법은 서버가 기관·이용자 통계에서 쓰는 것과 같습니다.
 * - 입술·소리: 목표 소리 중 "판단하기 어려워요"(difficult_to_assess)를 뺀 것 가운데 맞은(match) 비율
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
  lip: Tally
  sound: Tally
  both: Tally
}

const UNSCORED = 'difficult_to_assess'
const MIN_CONFIDENCE = 0.5

/** 비율(0~1). 센 것이 없으면 null */
export function rate(tally: Tally): number | null {
  return tally.total > 0 ? tally.matched / tally.total : null
}

/** 0.583 → "58%". 값이 없으면 "—" */
export function formatRate(value: number | null): string {
  return value === null ? '—' : `${Math.round(value * 100)}%`
}

function tallyChannel(channel: ChannelResult | null | undefined): Tally {
  const tally = { matched: 0, total: 0 }
  for (const phone of channel?.phones ?? []) {
    if (!phone.targetPhoneId || phone.decision === UNSCORED) continue
    tally.total += 1
    if (phone.decision === 'match') tally.matched += 1
  }
  return tally
}

function tallyBoth(result: ResultDetail): Tally {
  const tally = { matched: 0, total: 0 }
  const assessment = result.assessment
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
      lip: { matched: 0, total: 0 },
      sound: { matched: 0, total: 0 },
      both: { matched: 0, total: 0 },
    }
    words.set(result.word, {
      ...current,
      attempts: current.attempts + 1,
      recordedAt: current.recordedAt > result.recordedAt ? current.recordedAt : result.recordedAt,
      lip: add(current.lip, tallyChannel(result.assessment?.lipDecision)),
      sound: add(current.sound, tallyChannel(result.assessment?.soundDecision)),
      both: add(current.both, tallyBoth(result)),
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
