import { describe, expect, it } from 'vitest'
import { createCalibration } from './calibration'
import { mouthMetrics, type Landmark, type MouthMetrics } from './mouthMetrics'
import { toMouthFrame } from './mouthTrace'

/** 얼굴 478점을 모두 한가운데 두고, 필요한 점만 옮겨 만든 랜드마크 */
function face(points: Record<number, [number, number]>): Landmark[] {
  const landmarks = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }))
  for (const [index, [x, y]] of Object.entries(points)) landmarks[Number(index)] = { x, y }
  return landmarks
}
// 정사각형 영상에서 얼굴 높이 0.5, 너비 0.4
const frame: Record<number, [number, number]> = {
  10: [0.5, 0.25],
  152: [0.5, 0.75],
  234: [0.3, 0.5],
  454: [0.7, 0.5],
  1: [0.5, 0.5],
  61: [0.42, 0.62],
  291: [0.58, 0.62],
}
const open: Record<number, [number, number]> = { ...frame, 13: [0.5, 0.6], 14: [0.5, 0.65] }

describe('mouthMetrics', () => {
  it('입술 간격·입꼬리 너비·턱 위치를 얼굴 크기로 나눠 구한다', () => {
    const metrics = mouthMetrics(face(open), 1000, 1000)
    expect(metrics?.openness).toBeCloseTo(0.1)
    expect(metrics?.width).toBeCloseTo(0.4)
    expect(metrics?.jaw).toBeCloseTo(0.5)
    expect(metrics?.faceSize).toBeCloseTo(0.5)
  })

  it('영상 크기로 좌표를 픽셀로 바꿔 계산한다', () => {
    // 같은 정규화 좌표라도 가로가 두 배 넓은 영상이면 가로 거리만 두 배가 된다
    const wide = mouthMetrics(face(open), 2000, 1000)
    expect(wide?.openness).toBeCloseTo(0.1)
    expect(wide?.width).toBeCloseTo(0.4)
    expect(wide?.faceSize).toBeCloseTo(0.5)
  })

  it('얼굴이 없거나 점이 모자라거나 영상 크기를 모르면 null', () => {
    expect(mouthMetrics(null, 100, 100)).toBeNull()
    expect(mouthMetrics([], 100, 100)).toBeNull()
    expect(mouthMetrics(face(frame), 0, 0)).toBeNull()
  })
})

function sample(over: Partial<MouthMetrics> = {}): MouthMetrics {
  return { openness: 0.005, width: 0.4, jaw: 0.5, faceSize: 0.5, ...over }
}

describe('createCalibration', () => {
  it('입을 다문 채 2초 가만히 있으면 평균을 기준값으로 삼는다', () => {
    const calibration = createCalibration()
    expect(calibration.update(0, sample())).toMatchObject({ status: 'measuring', hint: 'holding' })
    expect(calibration.update(1000, sample({ openness: 0.01 }))).toMatchObject({
      status: 'measuring',
      progress: 0.5,
    })
    const state = calibration.update(2000, sample())
    expect(state.status).toBe('done')
    if (state.status === 'done') expect(state.baseline.openness).toBeCloseTo(0.0067, 3)
  })

  it('입을 열면 처음부터 다시 센다', () => {
    const calibration = createCalibration()
    calibration.update(0, sample())
    expect(calibration.update(1500, sample({ openness: 0.08 }))).toMatchObject({
      hint: 'mouth-open',
      progress: 0,
    })
    calibration.update(1600, sample())
    expect(calibration.update(3000, sample()).status).toBe('measuring')
    expect(calibration.update(3600, sample()).status).toBe('done')
  })

  it('얼굴이 사라지거나 크게 움직이거나 너무 멀고 가까우면 안내하고 다시 센다', () => {
    const calibration = createCalibration()
    calibration.update(0, sample())
    expect(calibration.update(500, null)).toMatchObject({ hint: 'no-face', progress: 0 })
    calibration.update(600, sample())
    expect(calibration.update(900, sample({ jaw: 0.6 }))).toMatchObject({
      hint: 'moving',
      progress: 0,
    })
    expect(calibration.update(1000, sample({ faceSize: 0.1 }))).toMatchObject({ hint: 'too-far' })
    expect(calibration.update(1100, sample({ faceSize: 0.99 }))).toMatchObject({
      hint: 'too-close',
    })
  })

  it('끝난 뒤에는 기준값을 유지하고, reset하면 다시 잰다', () => {
    const calibration = createCalibration({ holdMs: 100 })
    calibration.update(0, sample())
    expect(calibration.update(100, sample()).status).toBe('done')
    expect(calibration.update(200, sample({ openness: 0.5 })).status).toBe('done')
    calibration.reset()
    expect(calibration.update(300, sample()).status).toBe('measuring')
  })
})

describe('toMouthFrame', () => {
  it('기준값에 견준 값으로 바꾼다', () => {
    const baseline = { openness: 0.01, width: 0.4, jaw: 0.5 }
    const result = toMouthFrame(120, sample({ openness: 0.11, width: 0.2, jaw: 0.58 }), baseline)
    expect(result.t).toBe(120)
    expect(result.openness).toBeCloseTo(0.1)
    expect(result.width).toBeCloseTo(0.5)
    expect(result.jaw).toBeCloseTo(0.08)
  })

  it('기준값이 없으면 지표를 그대로 담는다', () => {
    expect(toMouthFrame(0, sample(), null)).toEqual({ t: 0, openness: 0.005, width: 0.4, jaw: 0.5 })
  })
})
