import type { DeletionScope } from '../api/types.ts'

/**
 * 구독·이용자 관리에 쓰는 문구. 요금제 이름은 서버가 문자열로만 주고 지금은 시범 운영(pilot)뿐이라서,
 * 아는 값만 화면 문구로 옮기고 모르는 값은 서버가 준 글자를 그대로 보여 줍니다.
 */
const PLANS: Record<string, string> = { pilot: '시범 운영' }

export function planLabel(plan: string): string {
  return PLANS[plan] ?? plan
}

/** 원 단위 금액을 "110,000원"으로. 통화가 KRW가 아니면 통화 코드를 붙입니다. */
export function formatWon(amount: number, currency = 'KRW'): string {
  const value = amount.toLocaleString('ko-KR')
  return currency === 'KRW' ? `${value}원` : `${value} ${currency}`
}

export const DELETION_SCOPES: ReadonlyArray<{
  value: DeletionScope
  label: string
  description: string
}> = [
  {
    value: 'practice_records',
    label: '연습 기록만',
    description: '이용자의 연습 기록을 지우고, 보호자 연결은 그대로 둬요.',
  },
  {
    value: 'family_link',
    label: '보호자 연결만',
    description: '보호자와의 연결을 끊고, 연습 기록은 그대로 둬요.',
  },
  {
    value: 'all',
    label: '전부',
    description: '연습 기록과 보호자 연결을 모두 지워요.',
  },
]
