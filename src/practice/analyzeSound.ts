import type { AttemptAnalysisSummary, FeedbackCard } from '../api/types.ts'

/**
 * 녹음 중에 잰 소리 크기(0~100)로 피드백을 만듭니다.
 * 백엔드에 음성 분석 API가 없어 시도의 `analysisSummary`를 프론트가 만들어 저장하기 때문에(#3),
 * 발음이 맞는지는 판단하지 못하고 소리 크기·말한 시간·끊김·시작 시점만 안내합니다.
 * 나중에 서버 분석이 생기면 이 파일만 바꾸면 됩니다.
 */

/** 이 값 이상이면 목소리가 들어온 것으로 봅니다(약 -40dB). 주변 소리는 보통 이보다 낮습니다. */
const VOICE_LEVEL = 20
/** 목소리가 이 길이(ms)보다 짧게 들어오면 말하지 않은 것으로 봅니다. */
const MIN_VOICE_MS = 300
/** 말하는 도중 이 길이(ms) 이상 조용하면 소리가 끊긴 것으로 셉니다. */
const GAP_MS = 300
const QUIET_AVERAGE = 35
const LOUD_AVERAGE = 80
/** 녹음을 시작하고 이 시간(ms) 넘게 지나서 말하기 시작하면 알려 줍니다. */
const LATE_START_MS = 3000

export type AnalysisOutcome =
  | { status: 'succeeded'; summary: AttemptAnalysisSummary }
  /** 목소리가 거의 들어오지 않아 분석할 수 없음 */
  | { status: 'silent' }

function seconds(ms: number): string {
  return (ms / 1000).toFixed(1)
}

/** 말하는 구간 안에서 `GAP_MS` 이상 이어진 조용한 구간의 수 */
function countGaps(levels: readonly number[], first: number, last: number, intervalMs: number) {
  const gapSteps = Math.ceil(GAP_MS / intervalMs)
  let gaps = 0
  let quiet = 0
  for (let index = first; index <= last; index += 1) {
    if (levels[index]! >= VOICE_LEVEL) {
      if (quiet >= gapSteps) gaps += 1
      quiet = 0
    } else {
      quiet += 1
    }
  }
  return gaps
}

/**
 * 녹음한 소리가 서버 분석에 쓸 만한지 소리 크기만으로 확인합니다.
 * - `silent`: 목소리가 거의 들어오지 않았어요. 분석해도 잡음만 읽으니 보내지 않고 다시 녹음하게 합니다.
 * - `loud`: 목소리가 너무 크게 들어와 깨졌을 수 있어요. 서버에 `audio_clipped`로 알립니다.
 * 작게 들어온 소리는 막지 않습니다(조용한 아이도 많아서 기준을 정하기 전까지는 서버 판단에 맡깁니다).
 */
export function soundProblem(
  levels: readonly number[],
  intervalMs: number,
): 'silent' | 'loud' | null {
  const voiced = levels.filter((level) => level >= VOICE_LEVEL)
  if (voiced.length * intervalMs < MIN_VOICE_MS) return 'silent'
  const average = voiced.reduce((sum, level) => sum + level, 0) / voiced.length
  return average > LOUD_AVERAGE ? 'loud' : null
}

export function analyzeSound(levels: readonly number[], intervalMs: number): AnalysisOutcome {
  const voiced = levels.filter((level) => level >= VOICE_LEVEL)
  if (voiced.length * intervalMs < MIN_VOICE_MS) return { status: 'silent' }

  const first = levels.findIndex((level) => level >= VOICE_LEVEL)
  const last = levels.findLastIndex((level) => level >= VOICE_LEVEL)
  const average = voiced.reduce((sum, level) => sum + level, 0) / voiced.length
  const spanMs = (last - first + 1) * intervalMs
  const leadingMs = first * intervalMs
  const gaps = countGaps(levels, first, last, intervalMs)

  const cards: FeedbackCard[] = []

  if (average < QUIET_AVERAGE) {
    cards.push({
      title: '목소리가 작게 들어왔어요',
      message: '마이크에 조금 더 가까이 다가가서 또렷하게 말해 보세요.',
    })
  } else if (average > LOUD_AVERAGE) {
    cards.push({
      title: '목소리가 아주 크게 들어왔어요',
      message: '소리가 깨질 수 있어요. 마이크에서 조금 떨어지거나 조금 줄여서 말해 보세요.',
    })
  } else {
    cards.push({
      title: '목소리 크기가 알맞아요',
      message: '마이크가 목소리를 잘 받았어요. 이 정도 크기로 이어서 연습해 보세요.',
    })
  }

  cards.push({
    title: `${seconds(spanMs)}초 동안 말했어요`,
    message:
      spanMs < 500
        ? '아주 짧게 들어왔어요. 천천히 또박또박 말해 보세요.'
        : '입모양 가이드와 비교하면서 같은 속도로 한 번 더 말해 보세요.',
  })

  cards.push(
    gaps === 0
      ? { title: '소리가 끊기지 않았어요', message: '처음부터 끝까지 이어서 말했어요.' }
      : {
          title: `소리가 ${gaps}번 끊겼어요`,
          message: '단어 안에서는 쉬지 않고 이어서 말해 보세요. 한 번에 말하면 더 자연스러워요.',
        },
  )

  if (leadingMs > LATE_START_MS) {
    cards.push({
      title: `${seconds(leadingMs)}초 뒤에 말하기 시작했어요`,
      message: '준비가 되면 녹음을 시작하고 바로 말해 보세요. 12초 안에 끝낼 수 있어요.',
    })
  }

  return {
    status: 'succeeded',
    summary: { feedbackCards: cards, soundGraph: { intervalMs, levels: [...levels] } },
  }
}
