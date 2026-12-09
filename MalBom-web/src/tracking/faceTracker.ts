import wasmUrl from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url'
import loaderUrl from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url'
import type { Landmark } from './mouthMetrics'

export interface FaceTracker {
  /** 영상 한 장면에서 얼굴 랜드마크를 찾습니다. 얼굴이 없으면 `null`. `timestampMs`는 프레임마다 커져야 합니다. */
  detect(video: HTMLVideoElement, timestampMs: number): Landmark[] | null
  close(): void
}

/**
 * 얼굴 랜드마크 모델(face_landmarker.task) 주소. 큰 파일이라 저장소에 넣지 않고 서버에서 받습니다.
 * 기본은 백엔드(MalBom-was)가 서빙하는 `/vendor/mediapipe/`이며 `VITE_FACE_MODEL_URL`로 바꿀 수 있습니다.
 */
export const FACE_MODEL_URL: string =
  import.meta.env.VITE_FACE_MODEL_URL?.trim() ||
  import.meta.env.BASE_URL + 'vendor/mediapipe/face_landmarker.task'

/** MediaPipe(wasm)를 불러와 얼굴 추적기를 만듭니다. 모델·wasm을 못 불러오면 던지니 부르는 쪽이 추적 없이 이어 가야 합니다. */
export async function createFaceTracker(modelUrl = FACE_MODEL_URL): Promise<FaceTracker> {
  const { FaceLandmarker } = await import('@mediapipe/tasks-vision')
  const fileset = {
    wasmLoaderPath: new URL(loaderUrl, location.href).href,
    wasmBinaryPath: new URL(wasmUrl, location.href).href,
  }
  const create = (delegate: 'GPU' | 'CPU') =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelUrl, delegate },
      runningMode: 'VIDEO',
      numFaces: 1,
    })
  let landmarker: Awaited<ReturnType<typeof create>>
  try {
    landmarker = await create('GPU')
  } catch {
    // GPU를 못 쓰는 기기는 CPU로 한 번 더 시도합니다(모델 주소가 틀렸다면 여기서도 던집니다).
    landmarker = await create('CPU')
  }
  return {
    detect(video, timestampMs) {
      const { faceLandmarks } = landmarker.detectForVideo(video, timestampMs)
      return faceLandmarks[0] ?? null
    },
    close: () => landmarker.close(),
  }
}
