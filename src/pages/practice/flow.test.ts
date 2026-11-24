import { describe, expect, it } from 'vitest'
import { readRecordingState, readStoppedState } from './flow.ts'

describe('화면이 넘기는 라우터 상태 읽기', () => {
  it('세션 번호가 있어야 녹음 상태로 읽는다', () => {
    expect(readRecordingState({ sessionId: 's-1' })).toEqual({ sessionId: 's-1' })
    expect(readRecordingState({ sessionId: '' })).toBeNull()
    expect(readRecordingState(null)).toBeNull()
    expect(readRecordingState('s-1')).toBeNull()
  })

  it('새로고침으로 상태가 사라졌거나 모양이 다르면 중단 상태로 읽지 않는다', () => {
    expect(readStoppedState(undefined)).toBeNull()
    expect(readStoppedState({ contentId: 'c', practiceText: '국물' })).toBeNull()
  })

  it('발음 표기가 없으면 null로 읽는다', () => {
    expect(readStoppedState({ contentId: 'c', contentRevision: 2, practiceText: '국물' })).toEqual({
      contentId: 'c',
      contentRevision: 2,
      practiceText: '국물',
      pronunciationText: null,
    })
  })
})
