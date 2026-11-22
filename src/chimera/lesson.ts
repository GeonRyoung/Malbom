import type { Vec } from './types'

export type Direction = 'front' | 'side'
export interface Phone {
  part?: 'glide' | 'vowel'
  ipa: string
  pron?: string
  text?: string
  position?: 'onset' | 'nucleus' | 'coda'
  t0: number
  t1: number
}
export interface MouthFrame {
  tongue: Vec[]
  outer: Vec[]
  upperLip: Vec[]
  lowerLip: Vec[]
  upperTeeth: Vec[]
  lowerTeeth: Vec[]
  velum: Vec[]
  nasalCavity: Vec[]
  opening: number
  width: number
}
export interface Lesson {
  fps: number
  frames: MouthFrame[]
  phones: Phone[]
}
export function frameAt(lesson: Lesson, time: number) {
  return lesson.frames[Math.min(lesson.frames.length - 1, Math.floor(time * lesson.fps))]
}
export function focusTime(phone: Phone) {
  return (phone.t0 + phone.t1) / 2
}
export function landmarkPhones(phones: Phone[]) {
  const last = phones.length - 1
  if (phones.length >= 3) {
    return [0, Math.round(last / 2), last].map((index) => ({
      phone: phones[index],
      time: focusTime(phones[index]),
    }))
  }
  return [0.15, 0.5, 0.85].map((fraction) => {
    const time = phones[0].t0 + fraction * (phones[last].t1 - phones[0].t0)
    const phone = phones.find((p) => time < p.t1) ?? phones[last]
    return { phone, time: Math.max(time, phone.t0) }
  })
}
export function phoneLabel(phone: Phone) {
  return phone.pron || phone.ipa
}
