import { Link } from 'react-router'
import { ApiError } from '../../api/client.ts'
import { ErrorState } from '../../components/ErrorState.tsx'
import { PATHS } from '../../routes/paths.ts'

export function PracticeStartError({ error, message }: { error: unknown; message: string }) {
  if (error instanceof ApiError && error.code === 'ACTIVE_SESSION_EXISTS' && error.resourceId) {
    return (
      <ErrorState
        type="banner"
        title="진행 중인 연습이 있어요."
        description="이전 연습을 이어가거나, 연습 중단을 눌러 다른 단어를 시작할 수 있어요."
        action={
          <Link to={PATHS.kidRecording} replace state={{ sessionId: error.resourceId }}>
            진행 중인 연습 열기
          </Link>
        }
      />
    )
  }
  return <ErrorState type="banner" title={message} />
}
