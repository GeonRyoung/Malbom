import { Button } from '../../components/Button.tsx'
import type { ReactNode } from 'react'
import { CameraPreview } from './CameraPreview'

interface StartPanelProps {
  /** 단어를 골라 시작할 수 있는 상태 */
  canStart: boolean
  starting: boolean
  error: ReactNode
  onStart: () => void
}

/** 연습 세션을 만든 뒤 기기 내 발음 인식 화면으로 이동합니다. */
export function StartPanel({ canStart, starting, error, onStart }: StartPanelProps) {
  return (
    <aside className="start-panel" aria-label="녹음 준비">
      <CameraPreview />

      <div className="start-panel__spacer" />

      {error}

      <Button fullWidth disabled={!canStart || starting} onClick={onStart}>
        {starting ? '준비하는 중…' : '녹음 시작'}
      </Button>
      <p className="start-panel__note">Chrome(localhost) 권장 · 마이크와 카메라 허용이 필요해요</p>
    </aside>
  )
}
