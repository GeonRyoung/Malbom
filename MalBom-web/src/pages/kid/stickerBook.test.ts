import { beforeEach, describe, expect, it } from 'vitest'
import {
  PIECES,
  REVEAL_ORDER,
  coveredPieces,
  isAchieved,
  revealedCount,
  rowFilled,
  newlyRevealed,
  readSeenEarned,
  writeSeenEarned,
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

describe('스티커북 새로 드러난 조각', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('마지막으로 본 뒤 새로 받은 만큼의 조각이 드러나는 차례대로 나온다', () => {
    const revealed = newlyRevealed(4, 8, 20)
    expect(revealed).toHaveLength(4)
    expect(revealed.every((piece) => !coveredPieces(8, 20).includes(piece))).toBe(true)
    expect(revealed.every((piece) => coveredPieces(4, 20).includes(piece))).toBe(true)
  })

  it('처음 열었거나 늘지 않았으면 움직일 조각이 없다', () => {
    expect(newlyRevealed(null, 8, 20)).toEqual([])
    expect(newlyRevealed(8, 8, 20)).toEqual([])
    expect(newlyRevealed(12, 8, 20)).toEqual([])
    expect(newlyRevealed(0, 5, 0)).toEqual([])
  })

  it('마지막으로 본 스티커 수를 이 기기에 기억하고, 값이 이상하면 없는 것으로 본다', () => {
    expect(readSeenEarned('learner-1')).toBeNull()
    writeSeenEarned('learner-1', 7)
    expect(readSeenEarned('learner-1')).toBe(7)
    expect(readSeenEarned('learner-2')).toBeNull()
    window.localStorage.setItem('malbom:kid-book-seen:learner-1', 'abc')
    expect(readSeenEarned('learner-1')).toBeNull()
    window.localStorage.setItem('malbom:kid-book-seen:learner-1', '-3')
    expect(readSeenEarned('learner-1')).toBeNull()
  })
})
