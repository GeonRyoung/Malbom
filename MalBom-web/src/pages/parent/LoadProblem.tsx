import { ApiError } from '../../api/client.ts'
import { Button } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'

/**
 * 부모 화면에서 서버 응답을 받지 못했을 때의 안내.
 * 보호자는 치료사가 결과를 공유하고 동의가 끝난 뒤에야 결과·통계·피드백을 볼 수 있어서(그 전에는 서버가 404를 줍니다),
 * 404는 오류가 아니라 "아직 볼 수 없어요"로 말하고 나머지는 다시 시도하게 합니다.
 */
export function LoadProblem({
  error,
  onRetry,
  what,
}: {
  error: unknown
  onRetry: () => void
  /** 불러오던 것의 이름. 예: "연습 결과" */
  what: string
}) {
  if (error instanceof ApiError && error.code === 'NOT_FOUND') {
    return (
      <EmptyState
        title={`아직 ${what}를 볼 수 없어요`}
        description="치료사가 결과를 공유하고 동의가 끝나면 여기에 나타나요."
      />
    )
  }
  return (
    <ErrorState
      type="block"
      title={`${what}를 불러오지 못했어요`}
      description="잠시 후 다시 시도해 주세요."
      actions={<Button onClick={onRetry}>다시 시도</Button>}
    />
  )
}
