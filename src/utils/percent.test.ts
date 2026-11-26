import { describe, expect, it } from 'vitest'
import { addMonths, formatMonth, formatPercent, monthRange } from './percent.ts'

describe('비율·달 계산', () => {
  it('비율을 퍼센트로 보여 주고 값이 없으면 줄표로 보여 준다', () => {
    expect(formatPercent(0.583)).toBe('58%')
    expect(formatPercent(0)).toBe('0%')
    expect(formatPercent(null)).toBe('—')
    expect(formatPercent(undefined)).toBe('—')
  })

  it('달을 앞뒤로 옮기고 연 경계를 넘는다', () => {
    expect(addMonths('2026-11', -1)).toBe('2026-10')
    expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(addMonths('2026-12', 1)).toBe('2027-01')
  })

  it('그 달의 첫날과 마지막 날을 구한다', () => {
    expect(monthRange('2026-11')).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(monthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
  })

  it('"2026년 11월"로 보여 준다', () => {
    expect(formatMonth('2026-11')).toBe('2026년 11월')
  })
})
