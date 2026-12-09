import { PATHS } from '../../routes/paths.ts'
import { words } from '../practice/material.ts'

export type CatalogWord = (typeof words)[number]

/** 미리 정해 둔 단어(words.json)를 키로 찾습니다. */
export function catalogWord(key: string | null | undefined): CatalogWord | undefined {
  return key ? words.find((word) => word.id === key) : undefined
}

/** 학습 지도(15)로 가는 주소. 새로고침해도 이어지도록 단어를 주소에 담습니다. */
export function kidGuidePath(
  target: { key: string } | { content: string },
  assignmentId?: string,
): string {
  const query = new URLSearchParams(
    'key' in target ? { key: target.key } : { content: target.content },
  )
  if (assignmentId) query.set('assignment', assignmentId)
  return `${PATHS.kidGuide}?${query}`
}

/** 치료사가 정한 단위의 아이용 이름 */
const UNIT_NAMES: Record<string, string> = {
  syllable: '음절 연습',
  word: '단어 연습',
  phrase: '구 연습',
  sentence: '문장 연습',
}

export function unitName(unit: string | null | undefined): string {
  return (unit && UNIT_NAMES[unit]) || '단어 연습'
}
