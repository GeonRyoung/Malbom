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

/**
 * 연습을 시작할 때 어떤 치료사 숙제의 연습인지 기억해 두었다가, 연습을 마칠 때 그 숙제의 한 회차로 올립니다.
 * 새로고침해도 남도록 이 탭의 sessionStorage에 둡니다(없어도 연습은 이어집니다).
 */
const PRACTICE_KEY = 'malbom:kid-practice'

export function rememberPractice(assignmentId: string | null) {
  try {
    if (assignmentId) sessionStorage.setItem(PRACTICE_KEY, assignmentId)
    else sessionStorage.removeItem(PRACTICE_KEY)
  } catch {
    // 저장할 수 없어도 연습은 그대로 합니다.
  }
}

export function recalledAssignment(): string | null {
  try {
    return sessionStorage.getItem(PRACTICE_KEY)
  } catch {
    return null
  }
}
