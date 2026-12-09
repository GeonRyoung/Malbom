import { apiRequest } from './client.ts'
import { isAssignedMaterial, isRecord } from './guards.ts'
import type { PracticeSessionContent } from './types.ts'

/** 아이패드에서 보는 오늘의 치료사 숙제 한 건(GET /learners/{id}/today의 assignments 항목) */
export interface KidAssignment {
  id: string
  /** 미리 정해 둔 단어 목록의 키(words.json). 치료사가 콘텐츠로 배정했다면 비어 있습니다. */
  catalogKeys: string[]
  /** 서버 콘텐츠로 배정했을 때의 콘텐츠 번호 */
  contentIds: string[]
  materials: PracticeSessionContent[]
  /** 치료사가 적은 지시 문구 */
  instruction: string | null
  unit: string | null
  repetitionsPerDay: number | null
}

/** 오늘의 3가지(서버가 정한 종류): 선생님 숙제 · 다시 하기 · 내가 고른 것 */
export type KidActivityMode = 'assignment' | 'retry' | 'self'

export interface KidToday {
  date: string
  /**
   * 오늘 받을 수 있는 선생님 숙제. 서버는 마감일까지, 이미 끝낸 숙제도 계속 돌려줍니다.
   * 끝냈는지는 `activities`(스티커를 받았는지)와 이 기기에 저장한 진행(assignmentRun.ts)으로 가립니다.
   */
  assignments: KidAssignment[]
  /** 오늘 받은 스티커 수 */
  stickersToday: number
  /** 오늘의 3가지 중 스티커를 받은 것 */
  activities: { mode: KidActivityMode; completed: boolean }[]
}

/** 오늘 이 종류의 스티커를 이미 받았는지 */
export function activityDone(today: KidToday, mode: KidActivityMode): boolean {
  return today.activities.some((item) => item.mode === mode && item.completed)
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function isKidToday(value: unknown): value is {
  date: string
  assignments: Record<string, unknown>[]
  stickersToday?: unknown
  activities?: unknown
} {
  return (
    isRecord(value) &&
    typeof value.date === 'string' &&
    Array.isArray(value.assignments) &&
    value.assignments.every((item) => isRecord(item) && typeof item.id === 'string')
  )
}

/** 오늘의 연습(GET /learners/{id}/today): 마감이 지나지 않은 치료사 숙제와 오늘 받은 스티커. */
export async function getKidToday(learnerId: string, signal?: AbortSignal): Promise<KidToday> {
  const data = await apiRequest(`/learners/${encodeURIComponent(learnerId)}/today`, {
    signal,
    validate: isKidToday,
  })
  const activities = Array.isArray(data.activities) ? data.activities : []
  return {
    date: data.date,
    stickersToday: typeof data.stickersToday === 'number' ? data.stickersToday : 0,
    activities: activities.flatMap((item) =>
      isRecord(item) &&
      (item.mode === 'assignment' || item.mode === 'retry' || item.mode === 'self') &&
      typeof item.completed === 'boolean'
        ? [{ mode: item.mode, completed: item.completed }]
        : [],
    ),
    assignments: data.assignments.map((item) => ({
      id: String(item.id),
      catalogKeys: strings(item.catalogKeys),
      contentIds: strings(item.contentIds),
      materials: Array.isArray(item.materials) ? item.materials.filter(isAssignedMaterial) : [],
      instruction:
        typeof item.instruction === 'string' && item.instruction ? item.instruction : null,
      unit: typeof item.unit === 'string' ? item.unit : null,
      repetitionsPerDay: typeof item.repetitionsPerDay === 'number' ? item.repetitionsPerDay : null,
    })),
  }
}

/** 칭찬 스티커판(GET /learners/{id}/sticker-board). 정해 둔 목표가 없으면 activeGoal이 null이고 나머지는 없습니다. */
export interface StickerBoardView {
  activeGoal: string | null
  earned: number | null
  required: number | null
  remaining: number | null
}

export function getStickerBoard(
  learnerId: string,
  signal?: AbortSignal,
): Promise<StickerBoardView> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/sticker-board`, {
    signal,
    validate: (value): value is StickerBoardView => isRecord(value) && 'activeGoal' in value,
  }).then((value) => ({
    activeGoal: typeof value.activeGoal === 'string' ? value.activeGoal : null,
    earned: typeof value.earned === 'number' ? value.earned : null,
    required: typeof value.required === 'number' ? value.required : null,
    remaining: typeof value.remaining === 'number' ? value.remaining : null,
  }))
}

/**
 * 끝낸 연습을 치료사 숙제의 한 회차로 올려 스티커를 받습니다(201). `occurrenceId`는 회차를 구분하는 값이고,
 * 이미 쓴 회차면 409(OCCURRENCE_USED), 오늘 받을 수 있는 만큼 받았거나 기한이 지났으면 409(ASSIGNMENT_NOT_DUE)입니다.
 */
export function completeAssignment(
  assignmentId: string,
  sessionId: string,
  occurrenceId: string,
): Promise<{ stickerDelta: number }> {
  return apiRequest(`/assignments/${encodeURIComponent(assignmentId)}/completions`, {
    method: 'POST',
    body: { sessionId, occurrenceId },
    validate: (value): value is { stickerDelta: number } =>
      isRecord(value) && typeof value.stickerDelta === 'number',
  })
}
