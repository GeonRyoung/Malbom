import { listLearnerAssessments } from '../../api/assessments.ts'
import { useAuth } from '../../auth/useAuth.ts'
import { useLoad, type Load } from '../../hooks/useLoad.ts'
import { decideKidStart, type KidStart } from './kidStart.ts'

/** 아이 기기에 연결된 이용자의 시작 상태를 서버의 평가 목록으로 판단합니다. */
export function useKidStart(): {
  learnerId: string | null
  load: Load<KidStart>
  reload: () => void
} {
  const { deviceLearnerId } = useAuth()
  const { load, reload } = useLoad<KidStart>(
    async (signal) => {
      if (!deviceLearnerId) throw new Error('연결된 아이 기기가 아니에요.')
      const { items } = await listLearnerAssessments(deviceLearnerId, signal)
      return decideKidStart(items)
    },
    [deviceLearnerId],
  )
  return { learnerId: deviceLearnerId, load, reload }
}
