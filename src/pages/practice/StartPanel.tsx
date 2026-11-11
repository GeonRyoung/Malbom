import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'

interface StartPanelProps {
  /** 단어를 골라 시작할 수 있는 상태 */
  canStart: boolean
  starting: boolean
  error: string | undefined
  onStart: () => void
}

/**
 * Figma 04 · 오른쪽 패널. 카메라 미리보기와 입모양 보정은 카메라 추적(#26)에서 만들기 때문에
 * 지금은 자리만 두고, 녹음 시작(연습 세션 만들기)만 동작합니다.
 */
export function StartPanel({ canStart, starting, error, onStart }: StartPanelProps) {
  return (
    <aside className="start-panel" aria-label="녹음 준비">
      <div className="start-panel__camera">
        <p>카메라 입모양 추적은 준비 중이에요.</p>
      </div>

      <div className="start-panel__spacer" />

      {error && <ErrorState type="banner" title={error} />}

      <Button fullWidth disabled={!canStart || starting} onClick={onStart}>
        {starting ? '준비하는 중…' : '녹음 시작'}
      </Button>
      <p className="start-panel__note">Chrome(localhost) 권장 · 마이크와 카메라 허용이 필요해요</p>
    </aside>
  )
}
