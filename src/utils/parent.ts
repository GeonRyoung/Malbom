import type { ChannelResult, LearningPlan } from '../api/types.ts'
import { addDays, mondayOf } from './week.ts'

export const STAGE_ORDER = ['establishment', 'stabilization', 'transfer', 'maintenance'] as const

const STAGE_LABELS: Record<string, string> = {
  establishment: '확립',
  stabilization: '안정화',
  transfer: '전이',
  maintenance: '유지',
}

const UNIT_LABELS: Record<string, string> = {
  syllable: '음절',
  word: '단어',
  phrase: '구',
  sentence: '문장',
}

export const UNIT_ORDER = ['syllable', 'word', 'phrase', 'sentence'] as const

export function stageLabel(stage: string | undefined): string {
  return stage ? (STAGE_LABELS[stage] ?? stage) : ''
}

export function unitLabel(unit: string | undefined): string {
  return unit ? (UNIT_LABELS[unit] ?? unit) : ''
}

/** "안정화 · 단어"처럼 현재 단계와 단위. 서버에 없으면 빈 문자열입니다. */
export function stageUnitLabel(plan: LearningPlan | undefined): string {
  return [stageLabel(plan?.stage), unitLabel(plan?.unit)].filter(Boolean).join(' · ')
}

/** 이번 주(월~일) 날짜 일곱 개(YYYY-MM-DD) */
export function weekDates(today: string): string[] {
  const monday = mondayOf(today)
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index))
}

/** 같은 길이로 바로 앞선 기간. 예: 7일(11.21~11.27)의 앞은 11.14~11.20 */
export function previousRange(range: { from: string; to: string }): { from: string; to: string } {
  const days = Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000) + 1
  return { from: addDays(range.from, -days), to: addDays(range.from, -1) }
}

/** 입술·소리 한쪽이 맞았는지. 판단한 소리가 없거나 판단하기 어려웠으면 null입니다. */
export function channelOk(channel: ChannelResult | null | undefined): boolean | null {
  if (!channel) return null
  const scored = channel.phones.filter(
    (phone) => phone.targetPhoneId && phone.decision !== 'difficult_to_assess',
  )
  if (scored.length === 0 || channel.decision === 'difficult_to_assess') return null
  return scored.every((phone) => phone.decision === 'match')
}

/** 연습 한 건의 한 줄 요약(시안 24의 문구). 점수가 아니라 안내를 말합니다. */
export function attemptSummary(lip: boolean | null, sound: boolean | null): string {
  if (lip === null && sound === null) return '판단하기 어려웠어요'
  if (lip === true && sound === true) return '입술도 소리도 맞았어요'
  if (lip === true && sound === false) return '입술은 맞고 소리가 달라서 혀·숨을 안내했어요'
  if (lip === false) return '입술부터 고치도록 안내했어요'
  return '맞은 부분과 연습할 부분을 안내했어요'
}
