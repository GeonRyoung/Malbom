import { apiRequest } from './client'
import { isRecord } from './guards'

interface Stickers {
  earned: number
  items: { id: string; sessionId?: string }[]
}
type Goal = { activeGoal: null } | { activeGoal: string; earned: number; required: number }

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function getStickers(id: string, signal: AbortSignal) {
  return apiRequest('/learners/' + encodeURIComponent(id) + '/stickers', {
    signal,
    validate: (v): v is Stickers =>
      isRecord(v) && count(v.earned) && Array.isArray(v.items) &&
      v.items.every(item => isRecord(item) && typeof item.id === 'string' &&
        (item.sessionId === undefined || typeof item.sessionId === 'string')),
  })
}

export function getStickerGoal(id: string, signal: AbortSignal) {
  return apiRequest('/learners/' + encodeURIComponent(id) + '/sticker-board', {
    signal,
    validate: (v): v is Goal => isRecord(v) && (v.activeGoal === null ||
      (typeof v.activeGoal === 'string' && count(v.earned) && count(v.required) && v.required > 0)),
  })
}
