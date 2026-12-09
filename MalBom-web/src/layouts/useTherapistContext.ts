import { useOutletContext } from 'react-router'
import type { OrgSubscription } from '../api/types.ts'

/** 치료사 틀(TherapistLayout)이 안쪽 화면에 넘기는 값 */
export interface TherapistContext {
  /** 기관의 이용자 수와 한도. 기관 관리자가 아니거나 불러오지 못하면 null */
  subscription: OrgSubscription | null
}

export function useTherapistContext(): TherapistContext {
  return useOutletContext<TherapistContext>()
}
