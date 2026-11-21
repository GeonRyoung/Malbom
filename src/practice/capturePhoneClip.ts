import type { LocalClip } from './phoneTypes'

/** The square over the camera preview is also the exact area sampled by the model. */
export async function capturePhoneClip(
  video: HTMLVideoElement,
  stream: MediaStream,
  stop: AbortSignal,
  discard: AbortSignal,
): Promise<LocalClip> {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 96
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx || !video.videoWidth) throw new Error('카메라 화면을 확인해 주세요.')
  const audio = new MediaRecorder(new MediaStream(stream.getAudioTracks()))
  const chunks: Blob[] = []
  const pictures: { at: number; pixels: Uint8Array }[] = []
  const origin = performance.now()
  let tick = 0
  const sample = () => {
    const side = Math.min(video.videoWidth, video.videoHeight) * 0.35
    ctx.drawImage(
      video,
      (video.videoWidth - side) / 2,
      (video.videoHeight - side) / 2,
      side,
      side,
      0,
      0,
      96,
      96,
    )
    const rgba = ctx.getImageData(0, 0, 96, 96).data
    const pixels = new Uint8Array(96 * 96)
    for (let i = 0; i < pixels.length; i++) {
      pixels[i] = Math.round(
        0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2],
      )
    }
    pictures.push({ at: performance.now() - origin, pixels })
  }
  const finish = () => {
    if (audio.state !== 'inactive') audio.stop()
  }
  let elapsed = 0
  const timer = window.setTimeout(finish, 12000)
  try {
    await new Promise<void>((resolve, reject) => {
      audio.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data)
      }
      audio.onerror = () => reject(new Error('마이크 녹음에 실패했어요.'))
      audio.onstop = () => {
        elapsed = performance.now() - origin
        resolve()
      }
      audio.start()
      sample()
      tick = window.setInterval(sample, 1000 / 30)
      stop.addEventListener('abort', finish, { once: true })
      discard.addEventListener('abort', finish, { once: true })
      if (stop.aborted || discard.aborted) finish()
    })
  } finally {
    clearTimeout(timer)
    clearInterval(tick)
    stop.removeEventListener('abort', finish)
    discard.removeEventListener('abort', finish)
    finish()
    stream.getTracks().forEach((track) => track.stop())
  }
  discard.throwIfAborted()
  const decoder = new OfflineAudioContext(1, 1, 14400)
  const blob = new Blob(chunks, { type: audio.mimeType })
  const decoded = await decoder.decodeAudioData(await blob.arrayBuffer())
  const durationMs = Math.min(Math.round(elapsed), Math.floor(decoded.duration * 1000), 12000)
  if (durationMs < 1000 || pictures.length < 2)
    throw new Error('입을 네모 안에 두고 1초 이상 읽어 주세요.')
  const waveform = new Float32Array(Math.round(durationMs * 14.4))
  for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
    const samples = decoded.getChannelData(ch)
    for (let i = 0; i < waveform.length; i++) waveform[i] += samples[i] / decoded.numberOfChannels
  }
  const mean = waveform.reduce((s, x) => s + x, 0) / waveform.length
  const std = Math.sqrt(waveform.reduce((s, x) => s + (x - mean) ** 2, 0) / waveform.length)
  if (!(std > 1e-6)) throw new Error('음성이 들리지 않아요. 마이크를 확인해 주세요.')
  for (let i = 0; i < waveform.length; i++) waveform[i] = (waveform[i] - mean) / std
  const count = Math.max(2, Math.round(durationMs * 0.03))
  const frames = new Uint8Array(count * 9216)
  let index = 0
  for (let i = 0; i < count; i++) {
    const at = (i * 1000) / 30
    while (index + 1 < pictures.length && pictures[index + 1].at <= at) index++
    frames.set(pictures[index].pixels, i * 9216)
  }
  return { waveform, frames, durationMs }
}
