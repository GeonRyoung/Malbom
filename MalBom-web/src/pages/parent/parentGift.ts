import type { GiftRequest } from '../../api/gifts.ts'
import { giftPhase } from '../kid/kidGifts.ts'

/**
 * 보호자 선물 화면(시안 41~46)이 쓰는 판단·표시 도우미.
 * 선물 요청 상태는 서버가 문자열로만 정의해서(값의 목록이 계약에 없음) 이름으로 알아봅니다.
 */

/** 보호자가 할 일에 따른 요청 상태: 승인 기다림 · 승인함(스티커 모으는 중) · 구매 기록함 · 거절함 */
export type ParentGiftStage = 'pending' | 'approved' | 'purchased' | 'declined'

export function parentGiftStage(status: string): ParentGiftStage {
  const phase = giftPhase(status)
  if (phase === 'declined') return 'declined'
  if (/purchas|deliver|fulfil|bought/i.test(status)) return 'purchased'
  return phase === 'approved' ? 'approved' : 'pending'
}

export function formatWon(amount: number): string {
  return `${amount.toLocaleString('ko-KR')}원`
}

/** 예산 이름: 만 원 단위면 "5만 원 이하", 아니면 "52,000원 이하" */
export function budgetLabel(maxAmount: number): string {
  return maxAmount >= 10_000 && maxAmount % 10_000 === 0
    ? `${maxAmount / 10_000}만 원 이하`
    : `${formatWon(maxAmount)} 이하`
}

export type BudgetCheck =
  { kind: 'unknown' } | { kind: 'within'; remaining: number } | { kind: 'over'; excess: number }

/** 선물 가격을 예산과 견줍니다. 예산이나 가격을 모르면 알 수 없음입니다. */
export function checkBudget(maxAmount: number | null, price: number | null): BudgetCheck {
  if (maxAmount === null || price === null) return { kind: 'unknown' }
  return price <= maxAmount
    ? { kind: 'within', remaining: maxAmount - price }
    : { kind: 'over', excess: price - maxAmount }
}

/** 아이에게 전할 말(시안 42). 가격 때문이라고 직접 말하지 않아도 되도록 고를 수 있는 말을 먼저 둡니다. */
export const DECLINE_REASONS = [
  '조금 비싸요. 다른 선물을 골라 볼까?',
  '지금은 사 주기 어려워요. 다음에 고르자',
  '다른 선물이 좋겠어요',
] as const

/** 서버가 받는 아이에게 전할 말의 최대 길이 */
export const CHILD_MESSAGE_MAX = 300

export const STICKER_TARGETS = [10, 20, 30] as const
export type StickerTarget = (typeof STICKER_TARGETS)[number]

export function asStickerTarget(value: number | null | undefined): StickerTarget {
  return STICKER_TARGETS.find((target) => target === value) ?? 20
}

/** 날짜(서울 기준) 하나를 "오늘"·"어제"·"11월 3일"로 */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const seoul = (date: Date) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(date)
  const day = seoul(new Date(iso))
  if (day === seoul(now)) return '오늘'
  if (day === seoul(new Date(now.getTime() - 24 * 60 * 60 * 1000))) return '어제'
  const [, month, date] = day.split('-')
  return `${Number(month)}월 ${Number(date)}일`
}

/** 지금 보호자가 챙겨야 할 요청 하나: 승인을 기다리는 것이 먼저, 없으면 스티커를 모으는 중이거나 구매를 기다리는 것 */
export function currentRequest(requests: GiftRequest[]): GiftRequest | null {
  return (
    [...requests].reverse().find((request) => parentGiftStage(request.status) === 'pending') ??
    [...requests].reverse().find((request) => parentGiftStage(request.status) === 'approved') ??
    null
  )
}
