import { apiRequest } from './client.ts'
import { isRecord } from './guards.ts'

/** 아이패드에서 고르는 선물 하나(GET /learners/{id}/gift-options의 항목) */
export interface GiftOption {
  giftId: string
  name: string
  category: string
  /** 가격. 서버가 주지 않으면 null이고, 화면은 가격을 보여 주지 않습니다. */
  price: number | null
}

/** 선물 요청 하나(GET /learners/{id}/gift-requests의 항목). status는 서버가 문자열로만 정의합니다. */
export interface GiftRequest {
  requestId: string
  giftId: string
  name: string
  category: string
  status: string
  /** 부모가 거절하면서 아이에게 남긴 글 */
  childMessage: string | null
  /** 스티커판에 올릴 때 정한 목표 장수(10·20·30) */
  stickerTarget: number | null
  /** 요청 때의 가격(원)과 판매처. 아이 화면에는 보여 주지 않습니다. */
  price: number | null
  merchant: string | null
}

function items(value: unknown): Record<string, unknown>[] | null {
  return isRecord(value) && Array.isArray(value.items) && value.items.every(isRecord)
    ? (value.items as Record<string, unknown>[])
    : null
}

/** 부모 예산 안에서 고를 수 있는 선물. 예산을 넘는 선물은 서버가 빼서 줍니다. */
export async function getGiftOptions(
  learnerId: string,
  signal?: AbortSignal,
): Promise<GiftOption[]> {
  const data = await apiRequest(`/learners/${encodeURIComponent(learnerId)}/gift-options`, {
    signal,
    validate: (value): value is { items: Record<string, unknown>[] } => items(value) !== null,
  })
  return data.items.flatMap((item) =>
    typeof item.giftId === 'string' && typeof item.name === 'string'
      ? [
          {
            giftId: item.giftId,
            name: item.name,
            category: typeof item.category === 'string' ? item.category : '',
            price: typeof item.price === 'number' ? item.price : null,
          },
        ]
      : [],
  )
}

/** 고른 선물을 부모에게 승인 요청합니다(201). 이미 요청 중이거나 올라간 선물이 있으면 409입니다. */
export function requestGift(
  learnerId: string,
  giftId: string,
  idempotencyKey: string,
): Promise<{ requestId: string; status: string }> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/gift-requests`, {
    method: 'POST',
    body: { giftId },
    headers: { 'Idempotency-Key': idempotencyKey },
    validate: (value): value is { requestId: string; status: string } =>
      isRecord(value) && typeof value.requestId === 'string' && typeof value.status === 'string',
  })
}

/** 지금까지 한 선물 요청과 부모의 답. 오래된 것부터가 아닐 수 있어 화면에서 요청 번호로 찾습니다. */
export async function getGiftRequests(
  learnerId: string,
  signal?: AbortSignal,
): Promise<GiftRequest[]> {
  const data = await apiRequest(`/learners/${encodeURIComponent(learnerId)}/gift-requests`, {
    signal,
    validate: (value): value is { items: Record<string, unknown>[] } => items(value) !== null,
  })
  return data.items.flatMap((item) =>
    typeof item.requestId === 'string' &&
    typeof item.giftId === 'string' &&
    typeof item.name === 'string' &&
    typeof item.status === 'string'
      ? [
          {
            requestId: item.requestId,
            giftId: item.giftId,
            name: item.name,
            category: typeof item.category === 'string' ? item.category : '',
            status: item.status,
            childMessage:
              typeof item.childMessage === 'string' && item.childMessage ? item.childMessage : null,
            stickerTarget: typeof item.stickerTarget === 'number' ? item.stickerTarget : null,
            price: typeof item.price === 'number' ? item.price : null,
            merchant: typeof item.merchant === 'string' && item.merchant ? item.merchant : null,
          },
        ]
      : [],
  )
}

/** 보호자가 정하는 선물 예산(PUT /learners/{id}/gift-budget). 서버는 원(KRW)만 받습니다. */
export interface GiftBudgetInput {
  maxAmount: number
  /** 스티커를 몇 장 모으면 선물을 받는지의 기본값(10·20·30) */
  defaultStickers: 10 | 20 | 30
}

export function setGiftBudget(
  learnerId: string,
  budget: GiftBudgetInput,
): Promise<{ currency: string; maxAmount: number | null; defaultStickers: number }> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/gift-budget`, {
    method: 'PUT',
    body: { currency: 'KRW', ...budget },
    validate: (
      value,
    ): value is { currency: string; maxAmount: number | null; defaultStickers: number } =>
      isRecord(value) &&
      typeof value.currency === 'string' &&
      (value.maxAmount === null || typeof value.maxAmount === 'number') &&
      typeof value.defaultStickers === 'number',
  })
}

/** 아이가 고른 선물을 승인하거나 거절합니다. 승인은 스티커 목표(10·20·30)를, 거절은 아이에게 전할 짧은 글(300자 이하)을 보냅니다. */
export type GiftDecisionInput =
  | { decision: 'approve'; stickerTarget: 10 | 20 | 30 }
  | { decision: 'decline'; childMessage: string }

export function decideGift(
  requestId: string,
  input: GiftDecisionInput,
): Promise<{ requestId: string; status: string }> {
  return apiRequest(`/gift-requests/${encodeURIComponent(requestId)}/decision`, {
    method: 'POST',
    body: input,
    validate: (value): value is { requestId: string; status: string } =>
      isRecord(value) && typeof value.requestId === 'string' && typeof value.status === 'string',
  })
}

/** 구매를 마쳤다고 기록합니다. 기록하면 아이 화면에 선물이 도착한다는 안내가 나옵니다. */
export function recordGiftPurchase(
  requestId: string,
): Promise<{ purchaseRecordId: string; status: string; purchasedAt: string }> {
  return apiRequest(`/gift-requests/${encodeURIComponent(requestId)}/purchase-records`, {
    method: 'POST',
    body: { confirmation: true },
    validate: (value): value is { purchaseRecordId: string; status: string; purchasedAt: string } =>
      isRecord(value) &&
      typeof value.purchaseRecordId === 'string' &&
      typeof value.status === 'string' &&
      typeof value.purchasedAt === 'string',
  })
}

/** 스티커를 받은 기록(GET /learners/{id}/stickers). 받은 시각만 있고 어떤 연습이었는지는 서버가 주지 않습니다. */
export async function getStickerTimes(learnerId: string, signal?: AbortSignal): Promise<string[]> {
  const data = await apiRequest(`/learners/${encodeURIComponent(learnerId)}/stickers`, {
    signal,
    validate: (value): value is { items: Record<string, unknown>[] } => items(value) !== null,
  })
  return data.items.flatMap((item) => (typeof item.createdAt === 'string' ? [item.createdAt] : []))
}
