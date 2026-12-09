import { describe, expect, it } from 'vitest'
import { withCopula } from './korean.ts'

describe('withCopula', () => {
  it('받침이 없으면 예요, 있으면 이에요를 붙인다', () => {
    expect(withCopula('서아')).toBe('서아예요')
    expect(withCopula('하늘')).toBe('하늘이에요')
  })

  it('이름이 비어 있으면 아이예요', () => {
    expect(withCopula('  ')).toBe('아이예요')
  })
})
