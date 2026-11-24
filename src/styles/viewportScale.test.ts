import { describe, expect, it } from 'vitest'
import { scaleFor } from './viewportScale.ts'

describe('화면 확대 비율', () => {
  it('기준 화면보다 작거나 같으면 확대하지 않는다', () => {
    expect(scaleFor('desktop', 1440, 900)).toBe(1)
    expect(scaleFor('desktop', 1920, 1000)).toBe(1)
    expect(scaleFor('tablet', 1180, 820)).toBe(1)
    expect(scaleFor('tablet', 834, 1194)).toBe(1) // 세로 방향은 CSS 반응형에 맡긴다
  })

  it('기준 화면보다 크면 같은 비율로 키운다', () => {
    expect(scaleFor('desktop', 3840, 2160)).toBe(2)
    expect(scaleFor('tablet', 1366, 1024)).toBe(1.14)
  })

  it('가로·세로 중 더 모자란 쪽에 맞추고, 최대 2.5배까지만 키운다', () => {
    expect(scaleFor('desktop', 3840, 1000)).toBe(1)
    expect(scaleFor('tablet', 7680, 4320)).toBe(2.5)
  })
})
