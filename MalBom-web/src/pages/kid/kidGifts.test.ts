import { describe, expect, it } from 'vitest'
import type { GiftRequest } from '../../api/gifts.ts'
import {
  giftCategories,
  giftEntry,
  giftLook,
  giftPhase,
  giftPurchased,
  pickRequest,
  subjectParticle,
} from './kidGifts.ts'

const request = (requestId: string, status = 'requested'): GiftRequest => ({
  requestId,
  giftId: 'gift-1',
  name: '블록 세트',
  category: '블록·퍼즐',
  status,
  childMessage: null,
  stickerTarget: null,
  price: null,
  merchant: null,
})

describe('선물 요청 상태', () => {
  it('승인·구매는 승인됨, 거절·반려는 거절됨으로 본다', () => {
    expect(giftPhase('approved')).toBe('approved')
    expect(giftPhase('purchased')).toBe('approved')
    expect(giftPhase('declined')).toBe('declined')
    expect(giftPhase('REJECTED')).toBe('declined')
  })

  it('처음 보는 값은 아이에게 틀린 소식을 주지 않도록 기다리는 중으로 본다', () => {
    expect(giftPhase('requested')).toBe('waiting')
    expect(giftPhase('pending_review')).toBe('waiting')
    expect(giftPhase('')).toBe('waiting')
  })

  it('요청 번호로 찾고, 없으면 가장 마지막 요청을 쓴다', () => {
    const list = [request('a'), request('b'), request('c')]
    expect(pickRequest(list, 'b')?.requestId).toBe('b')
    expect(pickRequest(list, 'zzz')?.requestId).toBe('c')
    expect(pickRequest(list, null)?.requestId).toBe('c')
    expect(pickRequest([], null)).toBeNull()
  })
})

describe('선물 그림 자리', () => {
  it('이름과 종류에 맞는 그림을 고르고, 모르면 선물 그림을 쓴다', () => {
    expect(giftLook('블록 세트', '블록·퍼즐').icon).toBe('puzzle')
    expect(giftLook('색칠 놀이', '그림·만들기').icon).toBe('palette')
    expect(giftLook('동화책', '책').icon).toBe('book')
    expect(giftLook('장난감 자동차', '인형·탈것').icon).toBe('car')
    expect(giftLook('곰돌이 인형', '').icon).toBe('smile')
    expect(giftLook('신기한 것', '기타').icon).toBe('gift')
    // 종류가 같아도 이름을 먼저 본다
    expect(giftLook('곰돌이 인형', '인형·탈것').icon).toBe('smile')
    expect(giftLook('반짝이 만들기', '그림·만들기').icon).toBe('sparkles')
  })

  it('종류 칩은 처음 나온 순서로 한 번씩만, 빈 종류는 뺀다', () => {
    expect(
      giftCategories([
        { category: '책' },
        { category: '블록' },
        { category: '책' },
        { category: '' },
      ]),
    ).toEqual(['책', '블록'])
  })
})

describe('주격 조사', () => {
  it('받침이 있으면 이, 없으면 가를 붙인다', () => {
    expect(subjectParticle('블록 세트')).toBe('가')
    expect(subjectParticle('동화책')).toBe('이')
    expect(subjectParticle('곰돌이 인형')).toBe('이')
    expect(subjectParticle('')).toBe('가')
  })
})

describe('선물 소식 칸(홈·스티커북)', () => {
  it('요청한 선물이 없으면 선물 고르기, 모으는 선물만 있으면 모으는 중이다', () => {
    expect(giftEntry([], false).kind).toBe('choose')
    expect(giftEntry([], true).kind).toBe('collecting')
  })

  it('승인을 기다리는 중 · 승인돼서 모으는 중 · 구매돼서 도착하는 중을 가른다', () => {
    expect(giftEntry([request('a', 'requested')], false).kind).toBe('waiting')
    expect(giftEntry([request('a', 'approved')], true).kind).toBe('collecting')
    expect(giftEntry([request('a', 'purchased')], false).kind).toBe('arrived')
    expect(giftPurchased('approved')).toBe(false)
    expect(giftPurchased('purchased')).toBe(true)
  })

  it('거절된 요청뿐이면 다른 선물 고르기이고, 거절 뒤에 새로 물어봤으면 새 요청을 따른다', () => {
    expect(giftEntry([request('a', 'declined')], false).kind).toBe('declined')
    const entry = giftEntry([request('a', 'declined'), request('b', 'requested')], false)
    expect(entry.kind).toBe('waiting')
    expect(entry.request?.requestId).toBe('b')
    // 거절된 요청이 더 나중에 와도 거절되지 않은 가장 최근 요청이 우선한다.
    expect(giftEntry([request('a', 'approved'), request('b', 'declined')], true).kind).toBe(
      'collecting',
    )
  })
})
