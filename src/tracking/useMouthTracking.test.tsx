import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { FaceTracker } from './faceTracker'
import { useMouthTracking } from './useMouthTracking'

const video = { current: null }

describe('useMouthTracking', () => {
  it('카메라가 꺼져 있으면 모델을 불러오지 않는다', () => {
    const createTracker = vi.fn()
    const { result } = renderHook(() => useMouthTracking({ video, active: false, createTracker }))
    expect(createTracker).not.toHaveBeenCalled()
    expect(result.current.status).toBe('off')
    expect(result.current.canRecord).toBe(false)
  })

  it('모델을 못 불러와도 던지지 않고 추적 없이 녹음할 수 있게 한다', async () => {
    const createTracker = vi.fn().mockRejectedValue(new Error('404'))
    const { result } = renderHook(() => useMouthTracking({ video, active: true, createTracker }))
    await waitFor(() => expect(result.current.status).toBe('unavailable'))
    expect(result.current.canRecord).toBe(true)
    expect(result.current.endTrace()).toBeNull()
  })

  it('추적 중에는 보정을 마치기 전까지 녹음을 막고, 건너뛰면 열어 준다', async () => {
    const tracker: FaceTracker = { detect: () => null, close: vi.fn() }
    const { result, unmount } = renderHook(() =>
      useMouthTracking({ video, active: true, createTracker: async () => tracker }),
    )
    await waitFor(() => expect(result.current.status).toBe('tracking'))
    expect(result.current.canRecord).toBe(false)
    act(() => result.current.skipCalibration())
    expect(result.current.canRecord).toBe(true)
    unmount()
    expect(tracker.close).toHaveBeenCalled()
  })

  it('녹음을 시작해야 입모양을 모으고, 끝내면 결과를 한 번만 돌려준다', () => {
    const { result } = renderHook(() =>
      useMouthTracking({ video, active: false, createTracker: vi.fn() }),
    )
    expect(result.current.endTrace()).toBeNull()
    act(() => result.current.beginTrace())
    expect(result.current.endTrace()).toEqual({ baseline: null, frames: [] })
    expect(result.current.endTrace()).toBeNull()
  })

  it('불러오다 늦게 끝난 추적기는 닫는다', async () => {
    let finish: (tracker: FaceTracker) => void = () => undefined
    const tracker: FaceTracker = { detect: () => null, close: vi.fn() }
    const { unmount } = renderHook(() =>
      useMouthTracking({
        video,
        active: true,
        createTracker: () => new Promise<FaceTracker>((resolve) => (finish = resolve)),
      }),
    )
    unmount()
    await act(async () => finish(tracker))
    expect(tracker.close).toHaveBeenCalled()
  })
})
