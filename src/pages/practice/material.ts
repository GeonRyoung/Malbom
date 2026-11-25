import type { ContentDetail } from '../../api/types'
import words from './words.json'

export type PracticeMaterial = Pick<
  ContentDetail,
  'id' | 'categoryId' | 'practiceText' | 'pronunciationText' | 'revision' | 'guideSteps' | 'kind'
>

export const categories = [
  ['contrast', '평음·격음·경음'],
  ['sibilant', 'ㅅ / ㅆ'],
  ['lips', '순음'],
  ['nasal', '비음'],
  ['vowel', '모음'],
  ['liquid', 'ㄹ'],
  ['coda', '받침'],
  ['diphthong', '이중모음'],
  ['sentence', '문장·억양'],
] as const
export { words }
export const presetId = (key: string) => 'preset-' + key
export const freeId = 'free-sentence'

export function presetMaterial(word: (typeof words)[number]): PracticeMaterial {
  return {
    id: presetId(word.id),
    categoryId: word.category,
    revision: 1,
    kind: word.category === 'sentence' ? 'sentence' : 'word',
    practiceText: word.text,
    pronunciationText: word.pron,
    guideSteps: [{ order: 1, image: null, instruction: word.hint }],
  }
}

export function cleanSentence(value: string) {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ')
}

export function validSentence(value: string) {
  return value.length <= 80 && /[가-힣]/u.test(value) && /^[가-힣 .,!?…·'"“”‘’()-]+$/u.test(value)
}

export function freeMaterial(text: string): PracticeMaterial {
  return {
    id: freeId,
    categoryId: freeId,
    revision: 1,
    kind: 'sentence',
    practiceText: text,
    pronunciationText: null,
    guideSteps: [],
  }
}

/** 연습할 것. 치료사 숙제로 하는 연습이면 assignmentId가 함께 있고, 세션을 만들 때 서버에 그대로 보냅니다. */
export type PracticeDraft =
  { catalogKey: string; assignmentId?: string } | { customText: string; assignmentId?: string }

export function materialForDraft(draft: unknown) {
  if (!draft || typeof draft !== 'object') return
  if ('catalogKey' in draft) {
    const word = words.find((item) => item.id === draft.catalogKey)
    if (word) return presetMaterial(word)
  } else if (
    'customText' in draft &&
    typeof draft.customText === 'string' &&
    validSentence(draft.customText)
  ) {
    return freeMaterial(draft.customText)
  }
}
