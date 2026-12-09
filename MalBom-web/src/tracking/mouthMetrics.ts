/** MediaPipe 얼굴 랜드마크(478점)에서 입모양 지표를 뽑는 계산. 화면·카메라와 무관한 순수 함수입니다. */

export interface Landmark {
  x: number
  y: number
}

/** 입모양 지표. 모두 얼굴 크기로 나눠 카메라와의 거리가 달라도 비교할 수 있습니다. */
export interface MouthMetrics {
  /** 입술 안쪽 위아래 간격 ÷ 얼굴 높이. 입을 다물면 0에 가깝습니다. */
  openness: number
  /** 입꼬리 사이 거리 ÷ 얼굴 너비. 입술을 모으면(ㅜ·ㅗ) 줄고 벌리면(ㅣ) 늘어납니다. */
  width: number
  /** 코끝~턱 거리 ÷ 얼굴 높이. 턱이 내려가면 늘어납니다. */
  jaw: number
  /** 화면 높이 대비 얼굴 높이. 너무 멀거나 너무 가까운지 안내하는 데 씁니다. */
  faceSize: number
}

// FaceMesh 랜드마크 번호
const UPPER_INNER_LIP = 13
const LOWER_INNER_LIP = 14
const LEFT_MOUTH_CORNER = 61
const RIGHT_MOUTH_CORNER = 291
const NOSE_TIP = 1
const CHIN = 152
const FOREHEAD = 10
const LEFT_CHEEK = 234
const RIGHT_CHEEK = 454
const REQUIRED_POINTS = 455

/**
 * 랜드마크(0~1로 정규화된 좌표)와 영상 크기로 입모양 지표를 구합니다.
 * 가로·세로 비율이 다른 영상에서 거리가 찌그러지지 않게 픽셀 좌표로 바꿔 계산하고, 얼굴이 잡히지 않았으면 `null`입니다.
 */
export function mouthMetrics(
  landmarks: readonly Landmark[] | null | undefined,
  videoWidth: number,
  videoHeight: number,
): MouthMetrics | null {
  if (!landmarks || landmarks.length < REQUIRED_POINTS || !videoWidth || !videoHeight) return null
  const distance = (a: number, b: number) =>
    Math.hypot(
      (landmarks[a].x - landmarks[b].x) * videoWidth,
      (landmarks[a].y - landmarks[b].y) * videoHeight,
    )
  const faceHeight = distance(FOREHEAD, CHIN)
  const faceWidth = distance(LEFT_CHEEK, RIGHT_CHEEK)
  if (!(faceHeight > 0) || !(faceWidth > 0)) return null
  const metrics: MouthMetrics = {
    openness: distance(UPPER_INNER_LIP, LOWER_INNER_LIP) / faceHeight,
    width: distance(LEFT_MOUTH_CORNER, RIGHT_MOUTH_CORNER) / faceWidth,
    jaw: distance(NOSE_TIP, CHIN) / faceHeight,
    faceSize: faceHeight / videoHeight,
  }
  return Object.values(metrics).every(Number.isFinite) ? metrics : null
}
