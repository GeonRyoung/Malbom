export const MODEL_VERSION = 'olkavs-g2pk2-epoch7-v1'
export interface PhoneObservation {
  phoneId: number
  startMs: number
  endMs: number
  confidence: number
}
export interface LocalClip {
  frames: Uint8Array<ArrayBuffer>
  waveform: Float32Array<ArrayBuffer>
  durationMs: number
}
