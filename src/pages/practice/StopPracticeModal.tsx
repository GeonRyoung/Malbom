import { useState } from 'react'
import { useNavigate } from 'react-router'
import alertIcon from '../../assets/icons/alert.svg'
import { abandonPracticeSession, getPracticeSession } from '../../api/practice.ts'
import { ApiError } from '../../api/client.ts'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Modal } from '../../components/Modal.tsx'
import { PATHS } from '../../routes/paths.ts'
import type { PracticeDraft } from './material'
import type { StoppedState } from './flow.ts'

interface StopPracticeModalProps {
  open: boolean
  /** "계속 연습하기"와 Esc */
  onContinue: () => void
  sessionId?: string
  draft?: PracticeDraft
  /** 중단한 뒤 "이 단어 다시 시작"에 쓰는 단어 정보 */
  word: StoppedState
}

function stopErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === 'NETWORK_ERROR') return error.message
  return '연습을 중단하지 못했어요. 잠시 후 다시 시도해 주세요.'
}

/**
 * Figma 09 · 연습 중단 확인. "중단하고 나가기"를 누르면 서버의 연습 세션을 중단하고 중단 화면(10)으로 갑니다.
 * 녹음 중(08)과 분석 중(11)이 함께 씁니다.
 */
export function StopPracticeModal({
  open,
  onContinue,
  sessionId,
  word,
  draft,
}: StopPracticeModalProps) {
  const navigate = useNavigate()
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState<string>()

  async function handleStop() {
    if (stopping) return
    if (!sessionId) {
      navigate(PATHS.kidStopped, { replace: true, state: { ...word, draft } })
      return
    }
    setStopping(true)
    setError(undefined)
    let assignmentId: string | null | undefined
    try {
      // 중단 요청의 If-Match는 가장 최근 세션 상태와 짝이어야 해서, 보내기 직전에 다시 조회합니다.
      const { etag, session } = await getPracticeSession(sessionId)
      assignmentId = session.assignmentId
      if (!etag) throw new Error('missing ETag')
      await abandonPracticeSession(sessionId, etag, crypto.randomUUID())
    } catch (stopError) {
      // 이미 끝났거나 만료된 세션은 중단된 것과 같으니 중단 화면으로 보냅니다.
      if (!(stopError instanceof ApiError && stopError.code === 'SESSION_NOT_ACTIVE')) {
        setError(stopErrorMessage(stopError))
        setStopping(false)
        return
      }
    }
    navigate(PATHS.kidStopped, { replace: true, state: { ...word, draft, assignmentId } })
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!stopping) onContinue()
      }}
      icon={alertIcon}
      title="연습을 중단할까요?"
      description="중단하면 이번 연습을 종료해요. 같은 내용으로 다시 시작할 수 있어요."
      actions={
        <>
          <Button fullWidth disabled={stopping} onClick={onContinue}>
            계속 연습하기
          </Button>
          <Button variant="danger" fullWidth disabled={stopping} onClick={handleStop}>
            {stopping ? '중단하는 중…' : '중단하고 나가기'}
          </Button>
        </>
      }
    >
      <span className="stop-word">{word.practiceText}</span>
      {error && <ErrorState type="banner" title={error} />}
    </Modal>
  )
}
