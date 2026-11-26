import { describe, expect, it } from 'vitest'
import type { GiftRequest } from '../../api/gifts.ts'
import {
  asStickerTarget,
  budgetLabel,
  checkBudget,
  currentRequest,
  dayLabel,
  formatWon,
  parentGiftStage,
} from './parentGift.ts'

const request = (requestId: string, status: string): GiftRequest => ({
  requestId,
  giftId: 'g',
  name: '블록 세트',
  category: '블록·퍼즐',
  status,
  childMessage: null,
  stickerTarget: null,
  price: 39_900,
  merchant: '○○몰',
})

describe('보호자 선물 요청 상태', () => {
  it('승인 · 구매 · 거절 · 기다림으로 나눈다(처음 보는 값은 기다림)', () => {
    expect(parentGiftStage('approved')).toBe('approved')
    expect(parentGiftStage('purchased')).toBe('purchased')
    expect(parentGiftStage('declined')).toBe('declined')
    expect(parentGiftStage('requested')).toBe('pending')
    expect(parentGiftStage('???')).toBe('pending')
  })

  it('지금 챙길 요청은 승인 기다림이 먼저, 없으면 스티커 모으는 중이다', () => {
    const list = [
      request('a', 'purchased'),
      request('b', 'approved'),
      request('c', 'declined'),
      request('d', 'requested'),
    ]
    expect(currentRequest(list)?.requestId).toBe('d')
    expect(currentRequest(list.filter((item) => item.requestId !== 'd'))?.requestId).toBe('b')
    expect(currentRequest([request('a', 'purchased'), request('c', 'declined')])).toBeNull()
  })
})

describe('금액 표시', () => {
  it('원과 예산 이름을 보여 준다', () => {
    expect(formatWon(39_900)).toBe('39,900원')
    expect(budgetLabel(50_000)).toBe('5만 원 이하')
    expect(budgetLabel(52_000)).toBe('52,000원 이하')
    expect(budgetLabel(5_000)).toBe('5,000원 이하')
  })

  it('가격을 예산과 견준다', () => {
    expect(checkBudget(50_000, 39_900)).toEqual({ kind: 'within', remaining: 10_100 })
    expect(checkBudget(30_000, 39_900)).toEqual({ kind: 'over', excess: 9_900 })
    expect(checkBudget(null, 39_900)).toEqual({ kind: 'unknown' })
    expect(checkBudget(50_000, null)).toEqual({ kind: 'unknown' })
  })

  it('스티커 목표는 10·20·30만 받고 그 밖이면 20장으로 한다', () => {
    expect(asStickerTarget(30)).toBe(30)
    expect(asStickerTarget(15)).toBe(20)
    expect(asStickerTarget(null)).toBe(20)
  })
})

describe('날짜 이름', () => {
  const now = new Date('2026-11-26T03:00:00.000Z')

  it('오늘·어제·월일로 말한다(서울 기준)', () => {
    expect(dayLabel('2026-11-26T01:00:00.000Z', now)).toBe('오늘')
    expect(dayLabel('2026-11-25T01:00:00.000Z', now)).toBe('어제')
    expect(dayLabel('2026-11-03T01:00:00.000Z', now)).toBe('11월 3일')
  })
})
