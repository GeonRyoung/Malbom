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
}

/** 09 → 10: 중단한 연습의 단어. 같은 단어를 다시 시작할 때 씁니다. */
export interface StoppedState {
  contentId: string
  contentRevision: number
  practiceText: string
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
  }
}
