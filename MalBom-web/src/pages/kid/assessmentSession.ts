import { ApiError } from '../../api/client.ts'
import {
  abandonPracticeSession,
  completePracticeSession,
  createPracticeSession,
  getPracticeSession,
  type SessionSnapshot,
} from '../../api/practice.ts'
import { words } from '../practice/material.ts'

/** 시작 평가의 문항 수. 서버가 평가 하나에 단어 8개를 묶고, 마칠 때 세션 8개를 받습니다. */
export const ASSESSMENT_WORD_COUNT = 8

export interface AssessmentWord {
  key: string
  /** 아이에게 보여 줄 글자 */
  text: string
}

/** 평가 문항의 단어 키를 화면에 보일 글자로 바꿉니다. 알 수 없는 키는 키 그대로 보여 줍니다. */
export function assessmentWords(keys: readonly string[]): AssessmentWord[] {
  return keys.map((key) => ({ key, text: words.find((word) => word.id === key)?.text ?? key }))
}

function storageKey(assessmentId: string) {
  return `malbom.kid.assessment.${assessmentId}`
}

/**
 * 이 기기에서 이미 마친 문항의 연습 세션 번호(순서대로). 평가를 마칠 때 서버에 8개를 한꺼번에 보내야 해서,
 * 중간에 나갔다 와도 이어서 하도록 저장해 둡니다. 저장소를 못 쓰면 처음부터 다시 합니다.
 */
export function readDoneSessions(assessmentId: string): string[] {
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(storageKey(assessmentId)) ?? '[]',
    )
    return Array.isArray(parsed) && parsed.every((id) => typeof id === 'string')
      ? parsed.slice(0, ASSESSMENT_WORD_COUNT)
      : []
  } catch {
    return []
  }
}

export function writeDoneSessions(assessmentId: string, sessionIds: readonly string[]) {
  try {
    window.localStorage.setItem(storageKey(assessmentId), JSON.stringify(sessionIds))
  } catch {
    // 저장하지 못해도 이번 화면에서는 이어서 합니다.
  }
}

export function clearDoneSessions(assessmentId: string) {
  try {
    window.localStorage.removeItem(storageKey(assessmentId))
  } catch {
    // 지우지 못해도 평가가 끝난 뒤에는 쓰이지 않습니다.
  }
}

/**
 * 평가 문항의 연습 세션을 엽니다. 사용자당 진행 중인 세션은 하나라서, 지난번에 끝내지 못한 세션이 남아 있으면(409 ACTIVE_SESSION_EXISTS)
 * 그 세션을 중단하고 다시 엽니다. 첫 요청은 거절된 응답이 다시 돌아올 수 있어서 두 번째 요청에는 새 키를 씁니다.
 */
export async function openAssessmentSession(
  catalogKey: string,
  assessmentId: string,
  idempotencyKey: string,
): Promise<SessionSnapshot> {
  try {
    return await createPracticeSession({ catalogKey, assessmentId }, idempotencyKey)
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'ACTIVE_SESSION_EXISTS' || !error.resourceId)
      throw error
    const active = await getPracticeSession(error.resourceId)
    if (active.etag)
      await abandonPracticeSession(error.resourceId, active.etag, crypto.randomUUID())
    return createPracticeSession({ catalogKey, assessmentId }, crypto.randomUUID())
  }
}

/** 저장된 시도가 있는 세션을 마칩니다(최신 ETag를 다시 읽어 보냅니다). */
export async function finishAssessmentSession(sessionId: string): Promise<void> {
  const { etag } = await getPracticeSession(sessionId)
  if (!etag) throw new Error('연습을 마치지 못했어요.')
  await completePracticeSession(sessionId, etag, crypto.randomUUID())
}
