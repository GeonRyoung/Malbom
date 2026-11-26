import { describe, expect, it } from 'vitest'
import {
  PIECES,
  REVEAL_ORDER,
  coveredPieces,
  isAchieved,
  revealedCount,
  rowFilled,
} from './stickerBook.ts'

describe('스티커북', () => {
  it('조각 차례는 20조각을 한 번씩 모두 담는다', () => {
    expect([...REVEAL_ORDER].sort((a, b) => a - b)).toEqual(
      Array.from({ length: PIECES }, (_, i) => i),
    )
  })

  it('받은 만큼 조각이 드러난다(12/20이면 8조각이 덮여 있다)', () => {
    expect(revealedCount(12, 20)).toBe(12)
    expect(coveredPieces(12, 20)).toHaveLength(8)
    expect(revealedCount(4, 8)).toBe(10)
    expect(coveredPieces(0, 20)).toHaveLength(20)
  })

  it('목표를 넘게 받아도 다 드러난 것으로 보고, 목표가 없으면 드러나지 않는다', () => {
    expect(coveredPieces(30, 20)).toEqual([])
    expect(revealedCount(5, 0)).toBe(0)
    expect(revealedCount(-1, 20)).toBe(0)
  })

  it('목표가 있고 필요한 수 이상 받으면 다 모은 것이다', () => {
    expect(isAchieved({ activeGoal: 'g', earned: 8, required: 8 })).toBe(true)
    expect(isAchieved({ activeGoal: 'g', earned: 7, required: 8 })).toBe(false)
    expect(isAchieved({ activeGoal: null, earned: 8, required: 8 })).toBe(false)
    expect(isAchieved({ activeGoal: 'g', earned: 1, required: null })).toBe(false)
  })

  it('진행 줄은 8장마다 새 줄로 넘어간다', () => {
    expect(rowFilled(0)).toBe(0)
    expect(rowFilled(6)).toBe(6)
    expect(rowFilled(8)).toBe(8)
    expect(rowFilled(9)).toBe(1)
  })
})
