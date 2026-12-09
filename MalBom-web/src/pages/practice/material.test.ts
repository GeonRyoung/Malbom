import { describe, expect, it } from 'vitest'
import { cleanSentence, materialForDraft, validSentence, words } from './material.ts'

describe('직접 입력한 문장', () => {
  it('앞뒤 공백을 지우고 연속 공백을 하나로 줄인다', () => {
    expect(cleanSentence('  국물   먹어요 ')).toBe('국물 먹어요')
  })

  it('한글 문장만 연습할 수 있다', () => {
    expect(validSentence('국물 먹어요.')).toBe(true)
    expect(validSentence('hello')).toBe(false)
    expect(validSentence('국물 abc')).toBe(false)
    expect(validSentence('')).toBe(false)
    expect(validSentence('가'.repeat(81))).toBe(false)
  })
})

describe('연습 초안으로 연습 자료 만들기', () => {
  it('기본 제공 단어는 번호(catalogKey)로 찾는다', () => {
    const word = words[0]
    expect(materialForDraft({ catalogKey: word.id })?.practiceText).toBe(word.text)
    expect(materialForDraft({ catalogKey: 'no-such-word' })).toBeUndefined()
  })

  it('직접 입력한 문장은 연습할 수 있는 문장일 때만 자료로 만든다', () => {
    expect(materialForDraft({ customText: '국물 먹어요' })?.practiceText).toBe('국물 먹어요')
    expect(materialForDraft({ customText: 'abc' })).toBeUndefined()
    expect(materialForDraft(undefined)).toBeUndefined()
  })
})
