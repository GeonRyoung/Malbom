import { describe, expect, it } from 'vitest'
import { cutInstruction, cutStep } from '../../chimera/syllables.ts'
import { kidMovement, kidNoteText, kidStepText, kidSteps } from './kidNotes.ts'

describe('아이용 입 모양 설명', () => {
  it('소리의 종류마다 아이가 알아듣는 짧은 말로 바꾼다', () => {
    expect(kidMovement('ㅂ')).toBe('입술을 꼭 붙여요')
    expect(kidMovement('ㅜ')).toBe('입술을 동그랗게 “오” 해요')
    expect(kidMovement('ㄱ')).toBe('혀 안쪽을 위로 올려요')
    expect(kidMovement('ㄹ')).toBe('혀끝을 윗니 뒤에 톡 대요')
    expect(kidMovement('ㅅ')).toBe('혀를 앞으로 해서 “스” 바람을 내요')
    expect(kidMovement('ㅏ')).toBe('입을 크게 “아” 벌려요')
    expect(kidMovement('ㅣ')).toBe('입꼬리를 옆으로 쭉 펴요')
    expect(kidMovement('ㅡ')).toBe('입술을 옆으로 쭉 펴요')
    expect(kidMovement('ㅎ')).toBe('“하” 하고 숨을 내쉬어요')
    expect(kidMovement('?')).toBe('입 모양을 바꿔요')
  })

  it('이어 가기·다음 소리·마무리도 쉬운 말로 쓴다', () => {
    expect(kidStepText({ kind: 'continue' })).toBe('그대로 이어서 말해요')
    expect(kidStepText({ kind: 'next' })).toBe('다음 소리로 넘어가요')
    expect(kidStepText({ kind: 'end' })).toBe('끝까지 또박또박 말해요')
  })

  it('아이가 어려워하는 용어와 몸 부위 이름은 쓰지 않는다', () => {
    const phones = 'ㅂㅗㄱㄴㅅㅏㅣㅡ'.split('')
    const texts = [
      ...phones.map(kidMovement),
      ...['continue', 'next', 'end'].map((kind) => kidStepText({ kind } as never)),
    ]
    for (const text of texts) {
      expect(text).not.toMatch(/음절|윗잇몸|틈|들어 올리기|마무리/)
    }
  })

  it('단계 종류를 모르는 안내(서버 문장)는 그대로 둔다', () => {
    expect(kidNoteText({ text: '입술을 모아요.' })).toBe('입술을 모아요.')
    expect(kidNoteText({ text: '두 입술 모아 닫기', step: { kind: 'move', phone: 'ㅂ' } })).toBe(
      '입술을 꼭 붙여요',
    )
  })
})

describe('어른용 단계 문구(변하지 않아야 함)', () => {
  // 어른용 화면과 아이용 화면이 같은 단계 구분을 쓰되, 어른용 문구는 그대로여야 한다.
  // 같은 소리를 이어 가는 컷은 같은 소리 객체를 가리킨다.
  const sound = { pron: 'ㅂ' }
  const cuts = [{ phone: sound }, { phone: sound }, { phone: sound }] as never

  it('같은 소리를 이어 가는 단계를 구분한다', () => {
    expect(cutStep(cuts, 0, false)).toEqual({ kind: 'move', phone: 'ㅂ' })
    expect(cutStep(cuts, 1, false)).toEqual({ kind: 'continue' })
    expect(cutStep(cuts, 2, false)).toEqual({ kind: 'end' })
    expect(cutStep(cuts, 2, true)).toEqual({ kind: 'next' })
  })

  it('어른용 문구는 그대로다', () => {
    expect(cutInstruction(cuts, 0, false)).toBe('두 입술 모아 닫기')
    expect(cutInstruction(cuts, 1, false)).toBe('입모양 천천히 이어 가기')
    expect(cutInstruction(cuts, 2, false)).toBe('마지막 소리 마무리하기')
    expect(cutInstruction(cuts, 2, true)).toBe('다음 음절로 이어 가기')
  })
})

describe('말풍선 단계 만들기', () => {
  const move = (phone: string) => ({ text: '', step: { kind: 'move', phone } as const })

  it('바로 앞 단계와 같은 말은 한 단계로 합친다(소리는 둘이어도 입 모양이 같은 경우)', () => {
    // "뭐": ㅁ → ㅜ → ㅝ 처럼 둘째·셋째가 같은 "입술을 동그랗게" 설명이 되는 경우
    expect(kidSteps([move('ㅁ'), move('ㅜ'), move('ㅝ')])).toEqual([
      { text: '입술을 꼭 붙여요' },
      { text: '입술을 동그랗게 “오” 해요' },
    ])
  })

  it('떨어져 있는 같은 말은 합치지 않는다', () => {
    expect(kidSteps([move('ㅂ'), move('ㅏ'), move('ㅁ')]).map((step) => step.text)).toEqual([
      '입술을 꼭 붙여요',
      '입을 크게 “아” 벌려요',
      '입술을 꼭 붙여요',
    ])
  })

  it('이어 가기가 이어지면 하나로 합치고, 서버 문장은 그대로 둔다', () => {
    expect(
      kidSteps([
        { text: '입술을 모아요.' },
        { text: '', step: { kind: 'continue' } },
        { text: '', step: { kind: 'continue' } },
      ]),
    ).toEqual([{ text: '입술을 모아요.' }, { text: '그대로 이어서 말해요' }])
  })

  it('설명이 없으면 빈 목록이다', () => {
    expect(kidSteps([])).toEqual([])
  })
})
