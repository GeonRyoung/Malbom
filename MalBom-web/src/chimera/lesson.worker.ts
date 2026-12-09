import { CONTROL_KEYS, GESTURE_RECORD, LAYOUT_VERSION, writeGestures } from './wire'
import type { Gesture } from './types'
import type { Lesson, MouthFrame, Phone } from './lesson'

type Api = Record<string, (...args: number[]) => number> & { memory: WebAssembly.Memory }
interface Plan {
  gestures: Gesture[]
  segments: Phone[]
  end: number
}
const rate = 44100
const fps = 30
const body = { female: 0, child: 0 }

async function render(text: string, stills: boolean): Promise<Lesson> {
  const response = await fetch(import.meta.env.BASE_URL + 'chimera/chimera.wasm')
  if (!response.ok) throw new Error('engine unavailable')
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {})
  const api = instance.exports as unknown as Api
  if (
    api.chimera_layout_version() !== LAYOUT_VERSION ||
    api.chimera_gesture_record_size() !== GESTURE_RECORD
  )
    throw new Error('incompatible gesture format')
  function call<T>(fn: string, args: object): T {
    const bytes = new TextEncoder().encode(JSON.stringify({ fn, ...args }))
    const ptr = api.chimera_alloc(bytes.length)
    let status: number
    try {
      new Uint8Array(api.memory.buffer, ptr, bytes.length).set(bytes)
      status = api.chimera_call(ptr, bytes.length)
    } finally {
      api.chimera_free(ptr, bytes.length)
    }
    if (status) throw new Error(fn)
    return JSON.parse(
      new TextDecoder().decode(
        new Uint8Array(api.memory.buffer, api.chimera_result_ptr(), api.chimera_result_len()),
      ),
    )
  }

  const { plan } = call<{ plan: Plan }>('planKoreanSpeech', {
    text,
    options: { body, rate: 1, f0: 125, t0: 0 },
  })
  if (!plan.segments.length || plan.gestures.length > 4000) throw new Error('unsupported utterance')
  if (!stills) return { phones: plan.segments, frames: [], fps }
  const { model } = call<{ model: number }>('model', { body, sampleRate: rate })
  const engine = api.engine_new(rate)
  try {
    const count = writeGestures(api.memory.buffer, api.engine_records(engine), plan.gestures, 4000)
    const offset = api.engine_schedule(engine, count, 0, 1)
    const totalSamples = Math.ceil((offset + plan.end) * rate)
    const frames: MouthFrame[] = []
    const block = rate / fps
    for (let start = 0; start < totalSamples; start += block) {
      const length = Math.min(block, totalSamples - start)
      api.engine_render(engine, length)
      const tele = api.engine_telemetry(engine)
      const values = new Float64Array(api.memory.buffer, tele + 16 * 8, 17)
      const artic = Object.fromEntries(CONTROL_KEYS.slice(0, 17).map((key, i) => [key, values[i]]))
      const { tongue, outer, upperLip, lowerLip, upperTeeth, lowerTeeth, velum, nasalCavity } =
        call<MouthFrame>('frame', { model, artic })
      frames.push({
        tongue,
        outer,
        upperLip,
        lowerLip,
        upperTeeth,
        lowerTeeth,
        velum,
        nasalCavity,
        opening: artic.lipAp,
        width: artic.lipWidth,
      })
    }
    return {
      fps,
      frames,
      phones: plan.segments.map((s) => ({ ...s, t0: s.t0 + offset, t1: s.t1 + offset })),
    }
  } finally {
    api.engine_free(engine)
  }
}
self.onmessage = async ({ data }: MessageEvent<{ text: string; stills: boolean }>) => {
  try {
    const lesson = await render(data.text, data.stills)
    self.postMessage({ lesson })
  } catch {
    self.postMessage({ error: true })
  }
}
