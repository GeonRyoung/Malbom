export const MODEL_VERSION = 'olkavs-g2pk2-epoch7-v1'
export interface PhoneObservation {
  phoneId: number
  startMs: number
  endMs: number
  confidence: number
}
/** 서버 계약(`QualitySignals.flags`)이 받는 입력(녹음) 품질 문제 */
export type QualityFlag = 'mouth_occluded' | 'noise_detected' | 'audio_clipped' | 'signal_missing'
export interface LocalClip {
  frames: Uint8Array<ArrayBuffer>
  waveform: Float32Array<ArrayBuffer>
  durationMs: number
}
