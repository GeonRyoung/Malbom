import type { GiftRequest } from '../../api/gifts.ts'
import type { KidIconName } from './KidIcon.tsx'

/** 부모의 답에 따라 아이가 보는 화면: 기다리는 중(32) · 승인됨(33) · 거절됨 */
export type GiftPhase = 'waiting' | 'approved' | 'declined'

/**
 * 서버가 선물 요청 상태를 문자열로만 정의해서(값의 목록이 계약에 없음) 이름으로 알아봅니다.
 * 승인·구매는 승인된 것, 거절·반려는 거절된 것이고, 처음 보는 값은 아이에게 틀린 소식을 주지 않도록 기다리는 중으로 봅니다.
 */
export function giftPhase(status: string): GiftPhase {
  const value = status.toLowerCase()
  if (/declin|reject|denied|refus/.test(value)) return 'declined'
  if (/approv|accept|purchas|complet|deliver|fulfil/.test(value)) return 'approved'
  return 'waiting'
}

/** 부모가 구매를 기록해 선물이 오는 중인 요청 */
export function giftPurchased(status: string): boolean {
  return giftPhase(status) === 'approved' && /purchas|deliver|fulfil|bought/i.test(status)
}

/**
 * 아이가 지금 선물에서 어디에 있는지(홈·스티커북이 보여 줄 다음 할 일).
 * - choose: 아직 고른 선물이 없음 → 선물 고르기
 * - waiting: 부모에게 물어보고 기다리는 중 → 소식 보기
 * - collecting: 승인돼서 스티커를 모으는 중 → 스티커북
 * - arrived: 부모가 구매를 기록함 → 소식 보기("선물이 도착해요!")
 * - declined: 마지막 요청이 거절됨 → 다른 선물 고르기
 * 거절된 요청은 지난 일이라, 거절되지 않은 가장 최근 요청이 있으면 그것을 따릅니다.
 */
export type GiftEntry =
  | { kind: 'choose'; request: null }
  | { kind: 'declined'; request: GiftRequest }
  | { kind: 'waiting' | 'collecting' | 'arrived'; request: GiftRequest | null }

export function giftEntry(requests: GiftRequest[], hasGoal: boolean): GiftEntry {
  const open = [...requests].reverse().find((request) => giftPhase(request.status) !== 'declined')
  if (open) {
    const phase = giftPhase(open.status)
    if (phase === 'waiting') return { kind: 'waiting', request: open }
    return { kind: giftPurchased(open.status) ? 'arrived' : 'collecting', request: open }
  }
  const last = requests.at(-1)
  if (last) return { kind: 'declined', request: last }
  // 요청 이력을 읽지 못했어도 스티커판에 모으는 선물이 있으면 모으는 중으로 봅니다.
  return hasGoal ? { kind: 'collecting', request: null } : { kind: 'choose', request: null }
}

/** 요청 번호로 찾고, 번호가 없거나 못 찾으면 가장 마지막 요청을 씁니다. */
export function pickRequest(requests: GiftRequest[], requestId: string | null): GiftRequest | null {
  return requests.find((request) => request.requestId === requestId) ?? requests.at(-1) ?? null
}

export type GiftTone = 'coral' | 'yellow' | 'sky' | 'mint' | 'pink' | 'subtle'

const LOOKS: [RegExp, { icon: KidIconName; tone: GiftTone }][] = [
  [/블록|퍼즐/, { icon: 'puzzle', tone: 'coral' }],
  [/색칠|그림|물감|미술/, { icon: 'palette', tone: 'yellow' }],
  [/책/, { icon: 'book', tone: 'sky' }],
  [/자동차|기차|비행기/, { icon: 'car', tone: 'mint' }],
  [/인형/, { icon: 'smile', tone: 'pink' }],
  [/반짝|만들기/, { icon: 'sparkles', tone: 'subtle' }],
]

/**
 * 선물 그림이 없어서(서버가 이미지를 주지 않음) 알맞은 그림 아이콘과 바탕색을 고릅니다.
 * 종류("인형·탈것"처럼 여러 선물을 묶은 이름)보다 선물 이름을 먼저 보고, 이름으로 모르면 종류를 봅니다.
 */
export function giftLook(name: string, category: string): { icon: KidIconName; tone: GiftTone } {
  for (const text of [name, category]) {
    const found = LOOKS.find(([pattern]) => pattern.test(text))
    if (found) return found[1]
  }
  return { icon: 'gift', tone: 'pink' }
}

/** 이름 뒤에 붙는 주격 조사: 받침이 있으면 "이", 없으면 "가" */
export function subjectParticle(name: string): '이' | '가' {
  const last = [...name.trim()].at(-1) ?? ''
  if (last < '가' || last > '힣') return '가'
  return (last.charCodeAt(0) - 0xac00) % 28 === 0 ? '가' : '이'
}

/** 선물 종류 칩: 서버가 준 종류를 처음 나온 순서대로 */
export function giftCategories(gifts: { category: string }[]): string[] {
  return [...new Set(gifts.map((gift) => gift.category).filter(Boolean))]
}
