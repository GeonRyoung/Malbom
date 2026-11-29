import { describe, expect, it } from 'vitest'
import { soundProblem } from './analyzeSound.ts'

const INTERVAL = 100

/** 크기 `level`인 구간을 `count`개 이어 붙인 소리 크기 기록 */
const run = (level: number, count: number) => Array.from({ length: count }, () => level)

describe('녹음 소리 크기 확인', () => {
  it('목소리가 거의 안 들어오면 silent', () => {
    expect(soundProblem(run(3, 30), INTERVAL)).toBe('silent')
    expect(soundProblem([], INTERVAL)).toBe('silent')
  })

  it('목소리가 0.3초보다 짧게만 들어와도 silent', () => {
    expect(soundProblem([...run(3, 20), ...run(50, 2), ...run(3, 8)], INTERVAL)).toBe('silent')
  })

  it('목소리가 0.3초 이상 들어오면 막지 않는다', () => {
    expect(soundProblem([...run(3, 10), ...run(50, 3), ...run(3, 10)], INTERVAL)).toBeNull()
  })

  it('작게 들어온 소리는 막지 않는다', () => {
    expect(soundProblem(run(22, 20), INTERVAL)).toBeNull()
  })

  it('아주 크게 들어오면 loud', () => {
    expect(soundProblem(run(95, 20), INTERVAL)).toBe('loud')
  })
})
