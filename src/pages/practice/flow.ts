import { isPracticeAttempt } from '../../api/guards.ts'
import type { PracticeAttempt } from '../../api/types.ts'

/**
 * 연습 화면(04~15)이 서로 넘기는 라우터 상태.
 * 새로고침하면 사라지므로, 읽는 쪽은 값이 없거나 모양이 다르면 연습 화면으로 돌려보내야 합니다.
 */

/** 04 → 08: 방금 만든 연습 세션 */
export interface RecordingState {
  sessionId: string
}

/** 08 → 11: 녹음이 끝난 세션과 소리 크기 기록(0~100, `intervalMs`마다 한 번 잰 값) */
export interface AnalyzingState {
  sessionId: string
  durationMs: number
  intervalMs: number
  levels: number[]
  /** 시도 저장 요청의 Idempotency-Key. 새로고침·재시도에도 같은 시도가 두 번 저장되지 않게 녹음이 끝날 때 한 번 정합니다. */
  idempotencyKey: string
  /** 분석을 취소(중단)했을 때 중단 화면에 넘길 단어 */
  word: StoppedState
}

/** 11 → 12: 저장된 시도 */
export interface ResultState {
  sessionId: string
  attempt: PracticeAttempt
  word: StoppedState
  assessment?: unknown
  reviewAudioFailed?: boolean
}

/** 09 → 10: 중단한 연습의 단어. 같은 단어를 다시 시작할 때 씁니다. */
export interface StoppedState {
  contentId: string
  contentRevision: number
  practiceText: string
  /** 소리 나는 대로 적은 발음 표기. 없을 수 있습니다. */
  pronunciationText: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function readRecordingState(value: unknown): RecordingState | null {
  if (!isRecord(value) || typeof value.sessionId !== 'string' || !value.sessionId) return null
  return { sessionId: value.sessionId }
}

export function readStoppedState(value: unknown): StoppedState | null {
  if (
    !isRecord(value) ||
    typeof value.contentId !== 'string' ||
    typeof value.contentRevision !== 'number' ||
    typeof value.practiceText !== 'string'
  ) {
    return null
  }
  return {
    contentId: value.contentId,
    contentRevision: value.contentRevision,
    practiceText: value.practiceText,
    pronunciationText: typeof value.pronunciationText === 'string' ? value.pronunciationText : null,
  }
}

export function readAnalyzingState(value: unknown): AnalyzingState | null {
  if (!isRecord(value)) return null
  const word = readStoppedState(value.word)
  if (
    typeof value.sessionId !== 'string' ||
    !value.sessionId ||
    typeof value.durationMs !== 'number' ||
    typeof value.intervalMs !== 'number' ||
    !Array.isArray(value.levels) ||
    !value.levels.every((level) => typeof level === 'number') ||
    typeof value.idempotencyKey !== 'string' ||
    !value.idempotencyKey ||
    !word
  ) {
    return null
  }
  return {
    sessionId: value.sessionId,
    durationMs: value.durationMs,
    intervalMs: value.intervalMs,
    levels: value.levels,
    idempotencyKey: value.idempotencyKey,
    word,
  }
}

export function readResultState(value: unknown): ResultState | null {
  if (!isRecord(value)) return null
  const word = readStoppedState(value.word)
  const attempt = value.attempt
  if (
    typeof value.sessionId !== 'string' ||
    !value.sessionId ||
    !word ||
    !isPracticeAttempt(attempt)
  ) {
    return null
  }
  return { sessionId: value.sessionId, attempt, word, assessment: value.assessment, reviewAudioFailed: value.reviewAudioFailed === true }
}
