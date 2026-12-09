import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm'
import wasmUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url'
import loaderUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url'
import { MODEL_VERSION, type PhoneObservation, type LocalClip } from './phoneTypes'

env.wasm.numThreads = 1
env.wasm.wasmPaths = {
  wasm: new URL(wasmUrl, self.location.href).href,
  mjs: new URL(loaderUrl, self.location.href).href,
}
const root = import.meta.env.BASE_URL + 'models/' + MODEL_VERSION + '/'

function decode(scores: Float32Array, duration: number): PhoneObservation[] {
  const classes = 47
  const count = scores.length / classes
  const observations: PhoneObservation[] = []
  let previous = -1
  let start = 0
  let sum = 0
  for (let frame = 0; frame <= count; frame++) {
    let id = -1
    let confidence = 0
    if (frame < count) {
      const row = scores.subarray(frame * classes, (frame + 1) * classes)
      id = row.indexOf(Math.max(...row))
      if (id < 0 || !Number.isFinite(row[id])) throw new Error('유효하지 않은 모델 출력이에요.')
      confidence = 1 / row.reduce((total, x) => total + Math.exp(x - row[id]), 0)
      if (!Number.isFinite(confidence)) throw new Error('음소 확률을 계산할 수 없어요.')
    }
    if (id !== previous) {
      if (previous > 0) {
        observations.push({
          phoneId: previous,
          startMs: Math.round((duration * start) / count),
          endMs: Math.round((duration * frame) / count),
          confidence: sum / (frame - start),
        })
      }
      previous = id
      start = frame
      sum = 0
    }
    sum += confidence
  }
  return observations
}

let mouth: InferenceSession
let phones: InferenceSession
self.onmessage = async ({ data }: MessageEvent<LocalClip | 'load'>) => {
  try {
    if (data === 'load') {
      const options = { executionProviders: ['wasm'], enableCpuMemArena: false }
      mouth = await InferenceSession.create(root + 'mouth.onnx', options)
      phones = await InferenceSession.create(root + 'phones.onnx', options)
      self.postMessage({ ready: true })
      return
    }
    const { frames, waveform, durationMs } = data
    const count = frames.length / (96 * 96)
    const features = new Float32Array(count * 512)
    // Only the stem mixes adjacent frames. Overlap by two frames on each side.
    for (let start = 0; start < count; start += 12) {
      const end = Math.min(start + 12, count)
      const left = Math.max(0, start - 2)
      const right = Math.min(count, end + 2)
      const input = new Tensor('uint8', frames.subarray(left * 9216, right * 9216), [
        right - left,
        96,
        96,
      ])
      const output = (await mouth.run({ frames: input })).features
      const values = output.data as Float32Array
      features.set(values.subarray((start - left) * 512, (end - left) * 512), start * 512)
      output.dispose()
      input.dispose()
    }
    const output = (
      await phones.run({
        features: new Tensor('float32', features, [count, 512]),
        waveform: new Tensor('float32', waveform, [waveform.length]),
      })
    ).logits
    if (output.dims.length !== 2 || output.dims[1] !== 47)
      throw new Error('음소 사전과 모델 출력이 달라요.')
    self.postMessage({ observations: decode(output.data as Float32Array, durationMs) })
    output.dispose()
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
