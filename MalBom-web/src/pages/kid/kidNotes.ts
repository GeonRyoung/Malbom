import type { CutStep } from '../../chimera/syllables.ts'
import type { GuideNote } from '../practice/AvatarGuide.tsx'

/**
 * 아이패드의 입 모양 설명 문구. 어른용 문구(chimera/syllables.ts)의 "혀 뒤쪽 들어 올리기"·"틈 좁히기" 같은 말은
 * 아이가 몸 부위 이름과 용어를 몰라 어렵기 때문에, 소리를 흉내 내는 말과 몸짓으로 짧게 다시 썼습니다.
 * 소리 내는 방법이 임상적으로 맞는지는 언어재활사 검토가 필요합니다.
 */
export function kidMovement(phone: string): string {
  if ('ㅂㅃㅍㅁ'.includes(phone)) return '입술을 꼭 붙여요'
  if ('ㅗㅛㅜㅠㅘㅝㅙㅞㅚㅟ'.includes(phone)) return '입술을 동그랗게 “오” 해요'
  if ('ㄱㄲㅋㅇ'.includes(phone)) return '혀 안쪽을 위로 올려요'
  if ('ㄴㄷㄸㅌㄹ'.includes(phone)) return '혀끝을 윗니 뒤에 톡 대요'
  if ('ㅅㅆㅈㅉㅊ'.includes(phone)) return '혀를 앞으로 해서 “스” 바람을 내요'
  if ('ㅏㅑㅓㅕ'.includes(phone)) return '입을 크게 “아” 벌려요'
  if ('ㅣㅐㅔㅒㅖ'.includes(phone)) return '입꼬리를 옆으로 쭉 펴요'
  if ('ㅡㅢ'.includes(phone)) return '입술을 옆으로 쭉 펴요'
  if (phone === 'ㅎ') return '“하” 하고 숨을 내쉬어요'
  return '입 모양을 바꿔요'
}

export function kidStepText(step: CutStep): string {
  switch (step.kind) {
    case 'move':
      return kidMovement(step.phone)
    case 'continue':
      return '그대로 이어서 말해요'
    case 'next':
      return '다음 소리로 넘어가요'
    case 'end':
      return '끝까지 또박또박 말해요'
  }
}

/** 단계 한 줄을 아이용 문구로 바꿉니다. 단계 종류를 모르는 안내(서버가 준 문장)는 그대로 씁니다. */
export function kidNoteText(note: GuideNote): string {
  return note.step ? kidStepText(note.step) : note.text
}

/**
 * 말풍선에 보여 줄 단계들. 단계마다 아이용 문구로 바꾸고, 바로 앞 단계와 똑같은 말은 한 단계로 합칩니다.
 * 소리가 둘이어도 입 모양이 같으면(예: "뭐"의 ㅜ와 ㅝ) 같은 설명이 두 번 나오기 때문입니다.
 */
export function kidSteps(notes: GuideNote[]): { text: string }[] {
  const steps: { text: string }[] = []
  for (const note of notes) {
    const text = kidNoteText(note)
    if (steps.at(-1)?.text !== text) steps.push({ text })
  }
  return steps
}
