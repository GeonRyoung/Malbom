import { apiRequest } from './client.ts'
import { isDeletionRequest, isRecord } from './guards.ts'
import type { DeletionRequest, DeletionScope, LearningPlan } from './types.ts'

/** 오늘의 연습(GET /learners/{id}/today)에서 보호자 홈이 쓰는 것: 아직 끝내지 않은 치료사 과제 */
export interface TodayView {
  date: string
  assignments: { id: string }[]
}

function isTodayView(value: unknown): value is TodayView {
  return (
    isRecord(value) &&
    typeof value.date === 'string' &&
    Array.isArray(value.assignments) &&
    value.assignments.every((item) => isRecord(item) && typeof item.id === 'string')
  )
}

/** 오늘 아직 끝내지 않은(배정됨) 치료사 과제와 오늘 날짜(Asia/Seoul) */
export function getLearnerToday(learnerId: string, signal?: AbortSignal): Promise<TodayView> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/today`, {
    signal,
    validate: isTodayView,
  })
}

/** 모은 칭찬 스티커 수(GET /learners/{id}/stickers) */
export async function getStickerCount(learnerId: string, signal?: AbortSignal): Promise<number> {
  const { earned } = await apiRequest(`/learners/${encodeURIComponent(learnerId)}/stickers`, {
    signal,
    validate: (value): value is { earned: number } =>
      isRecord(value) && typeof value.earned === 'number',
  })
  return earned
}

/** 학습 계획이 바뀐 기록 한 건: 바뀐 뒤의 계획(단계·단위 등)과 바뀐 시각 */
export interface PlanChange extends LearningPlan {
  id: string
  createdAt: string
}

/** 학습 계획 이력(오래된 순이 아닐 수 있어 화면에서 정렬합니다). */
export async function getLearningPlanHistory(
  learnerId: string,
  signal?: AbortSignal,
): Promise<PlanChange[]> {
  const { items } = await apiRequest(
    `/learners/${encodeURIComponent(learnerId)}/learning-plan/history`,
    {
      signal,
      validate: (value): value is { items: PlanChange[] } =>
        isRecord(value) &&
        Array.isArray(value.items) &&
        value.items.every(
          (item) =>
            isRecord(item) && typeof item.id === 'string' && typeof item.createdAt === 'string',
        ),
    },
  )
  return items
}

/** 알림 설정(GET·PUT /me/notification-preferences) */
export interface NotificationPreferences {
  /** 치료사 피드백이 오면 알려 줘요 */
  feedback: boolean
  /** 선물 승인 요청이 오면 알려 줘요 */
  gift: boolean
  /** 연습을 안 한 날 저녁에 알려 줘요 */
  inactivity: boolean
  reminderTime?: string
  timezone?: string
}

function isPreferences(value: unknown): value is NotificationPreferences {
  return (
    isRecord(value) &&
    typeof value.feedback === 'boolean' &&
    typeof value.gift === 'boolean' &&
    typeof value.inactivity === 'boolean'
  )
}

export function getNotificationPreferences(signal?: AbortSignal): Promise<NotificationPreferences> {
  return apiRequest('/me/notification-preferences', { signal, validate: isPreferences })
}

/** 알림 설정을 저장합니다. 세 가지(feedback·gift·inactivity)를 모두 보내야 해서 바꾸지 않은 값도 함께 보냅니다. */
export function setNotificationPreferences(
  preferences: NotificationPreferences,
): Promise<NotificationPreferences> {
  return apiRequest('/me/notification-preferences', {
    method: 'PUT',
    body: preferences,
    validate: isPreferences,
  })
}

/** 선물 예산(GET /learners/{id}/gift-budget). maxAmount가 null이면 아직 정하지 않았습니다. */
export interface GiftBudget {
  currency: string
  maxAmount: number | null
  defaultStickers: number
}

export function getGiftBudget(learnerId: string, signal?: AbortSignal): Promise<GiftBudget> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/gift-budget`, {
    signal,
    validate: (value): value is GiftBudget =>
      isRecord(value) &&
      typeof value.currency === 'string' &&
      (value.maxAmount === null || typeof value.maxAmount === 'number') &&
      typeof value.defaultStickers === 'number',
  })
}

/**
 * 보호자가 아이의 기록 삭제를 요청합니다(202). 바로 지워지지 않고 접수되며, 이용자는 "삭제 요청 중"이 되고 기기 연결이 끊깁니다.
 */
export function requestFamilyDeletion(
  learnerId: string,
  scope: DeletionScope,
): Promise<DeletionRequest> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/deletion-requests`, {
    method: 'POST',
    body: { scope, confirmation: true },
    validate: isDeletionRequest,
  })
}
