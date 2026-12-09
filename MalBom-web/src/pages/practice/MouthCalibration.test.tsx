import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { CalibrationState } from '../../tracking/calibration.ts'
import type { MouthTracking } from '../../tracking/useMouthTracking.ts'
import { MouthCalibration } from './MouthCalibration.tsx'

function tracking(over: Partial<MouthTracking> = {}): MouthTracking {
  const calibration: CalibrationState = { status: 'measuring', progress: 0.5, hint: 'holding' }
  return {
    status: 'tracking',
    calibration,
    skipped: false,
    canRecord: false,
    recalibrate: vi.fn(),
    skipCalibration: vi.fn(),
    beginTrace: vi.fn(),
    endTrace: vi.fn(),
    ...over,
  }
}

describe('입모양 보정 안내', () => {
  it('기본(보정을 마쳐야 녹음)은 안내와 건너뛰기를 보여 준다', () => {
    render(<MouthCalibration tracking={tracking()} />)

    expect(screen.getByText('입을 다문 채 2초 가만히 있어 주세요')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '보정 건너뛰기' })).toBeInTheDocument()
  })

  it('모델을 불러오는 중이면 어른 화면은 준비 중이라고 알려 준다', () => {
    render(<MouthCalibration tracking={tracking({ status: 'loading' })} />)

    expect(screen.getByRole('status')).toHaveTextContent('입모양 추적을 준비하고 있어요')
  })

  it('아이 화면은 짧은 글과 진행 막대만 보여 주고 건너뛰기 버튼이 없다', () => {
    render(<MouthCalibration tracking={tracking()} mode="optional" />)

    expect(screen.getByText('입을 꼭 다물어요')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: '입모양 보정' })).toHaveAttribute(
      'aria-valuenow',
      '50',
    )
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('아이 화면은 모델을 불러오는 중이거나 보정을 마쳤거나 추적을 못 쓰면 아무것도 보여 주지 않는다', () => {
    const done: CalibrationState = {
      status: 'done',
      baseline: { openness: 0, width: 0.4, jaw: 0.5 },
    }
    for (const over of [
      { status: 'loading' as const },
      { calibration: done },
      { status: 'unavailable' as const },
      { status: 'off' as const },
      { skipped: true },
    ]) {
      const { container, unmount } = render(
        <MouthCalibration tracking={tracking(over)} mode="optional" />,
      )
      expect(container).toBeEmptyDOMElement()
      unmount()
    }
  })
})
