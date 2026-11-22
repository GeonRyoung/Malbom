import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import pauseIcon from '../assets/icons/pause.svg'
import { ApiError } from '../api/client.ts'
import { createPracticeSession } from '../api/practice.ts'
import { Button, ButtonLink } from '../components/Button.tsx'
import { PracticeStartError } from './practice/PracticeStartError.tsx'
import { IconBadge } from '../components/IconBadge.tsx'
import { PATHS } from '../routes/paths.ts'
import { readStoppedState } from './practice/flow.ts'
import { materialForDraft } from './practice/material'
import './StoppedPage.css'

function restartErrorMessage(error: unknown): string {
  const fallback = '다시 시작하지 못했어요. 잠시 후 다시 시도해 주세요.'
  if (!(error instanceof ApiError)) return fallback
  switch (error.code) {
    case 'CONTENT_REVISION_MISMATCH':
      return '단어 내용이 바뀌었어요. 단어 목록에서 다시 골라 주세요.'
    case 'ACTIVE_SESSION_EXISTS':
      return '이미 진행 중인 연습이 있어요. 그 연습을 마치거나 중단한 뒤 다시 시작해 주세요.'
    case 'POLICY_CONSENT_REQUIRED':
      return '약관이 바뀌었어요. 새 약관에 동의한 뒤 연습할 수 있어요.'
    case 'NETWORK_ERROR':
    case 'SERVICE_UNAVAILABLE':
    case 'INVALID_RESPONSE':
      return error.message
    default:
      return fallback
  }
}

/** Figma 10 · 연습 중단됨. 중단한 단어를 다시 시작하거나, 다른 단어를 고르러 갑니다. */
export function StoppedPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const word = readStoppedState(location.state)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<unknown>()

  async function restart() {
    if (!word || starting) return
    if (materialForDraft(location.state?.draft)) {
      navigate(PATHS.recording, {
        replace: true,
        state: { draft: location.state.draft, startKey: crypto.randomUUID() },
      })
      return
    }
    setStarting(true)
    setError(undefined)
    try {
      const { session } = await createPracticeSession(
        { contentId: word.contentId, contentRevision: word.contentRevision },
        crypto.randomUUID(),
      )
      navigate(PATHS.recording, { replace: true, state: { sessionId: session.id } })
    } catch (restartError) {
      setError(restartError)
      setStarting(false)
    }
  }

  return (
    <section className="stopped" aria-labelledby="stopped-title">
      <IconBadge src={pauseIcon} size="lg" tone="neutral" />
      <h1 id="stopped-title" className="stopped__title">
        연습을 중단했어요
      </h1>
      {word && <p className="stopped__target">{word.practiceText}</p>}
      <ul className="stopped__summary">
        <li>이번 연습을 종료했어요.</li>
        <li>같은 내용으로 다시 시작할 수 있어요.</li>
        <li>다른 단어나 문장으로 연습할 수도 있어요.</li>
      </ul>

      {error !== undefined && (
        <PracticeStartError error={error} message={restartErrorMessage(error)} />
      )}

      <div className="stopped__actions">
        {word && (
          <Button fullWidth disabled={starting} onClick={restart}>
            {starting ? '준비하는 중…' : '같은 내용 다시 시작'}
          </Button>
        )}
        <ButtonLink to={PATHS.practice} replace variant="secondary" fullWidth>
          다른 연습 고르기
        </ButtonLink>
        <ButtonLink to={PATHS.home} replace variant="secondary" fullWidth>
          홈으로 돌아가기
        </ButtonLink>
      </div>
    </section>
  )
}
