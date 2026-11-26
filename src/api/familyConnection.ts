import { apiRequest, apiRequestVoid, setCsrfToken } from './client'
import { isConsentView, isLinkedDevice, isRecord } from './guards'
import type { ConsentChoices } from './types'

const tokenPath = '/family-invitations/'
export function previewInvitation(token: string, signal: AbortSignal) {
  return apiRequest(tokenPath + 'preview', {
    method: 'POST',
    body: { token },
    signal,
    validate: (v): v is { institutionName: string; alias: string } =>
      isRecord(v) && typeof v.institutionName === 'string' && typeof v.alias === 'string',
  })
}
export const acceptInvitation = (token: string) =>
  apiRequestVoid(tokenPath + 'accept', { method: 'POST', body: { token } })

export const consentLabels = {
  practiceStorage: '연습 기록 저장',
  phoneObservationTransfer: '음성·입술 관찰 정보 전송',
  localMediaProcessing: '기기에서 영상·음성 처리',
  therapistAudioReview: '담당 치료사가 발음 차이를 들을 수 있도록 연습 음성을 서버에 저장 (선택)',
  research: '연구 참여 (선택)',
}
export type Choices = Partial<Record<keyof typeof consentLabels, boolean>>
export function getConsent(id: string, signal?: AbortSignal) {
  return apiRequest('/learners/' + encodeURIComponent(id) + '/consents', {
    signal,
    validate: isConsentView,
  })
}

export function saveConsent(id: string, values: ConsentChoices) {
  const kinds = Object.keys(consentLabels) as (keyof ConsentChoices)[]
  const choices = kinds
    .filter((kind) => values[kind] !== undefined)
    .map((kind) => ({
      kind,
      accepted: values[kind] === true,
    }))
  return apiRequest('/learners/' + encodeURIComponent(id) + '/consents', {
    method: 'PUT',
    body: { policyVersion: 'family-v1', choices },
    validate: isConsentView,
  })
}

export function getDevice(id: string, signal?: AbortSignal) {
  return apiRequest('/learners/' + encodeURIComponent(id) + '/device', {
    signal,
    validate: isLinkedDevice,
  })
}

export function revokeDevice(id: string) {
  return apiRequestVoid('/learners/' + encodeURIComponent(id) + '/device', { method: 'DELETE' })
}

export interface Pair {
  pairingId: string
  code: string
  expiresAt: string
}
export function isPair(v: unknown): v is Pair {
  return (
    isRecord(v) &&
    typeof v.pairingId === 'string' &&
    typeof v.code === 'string' &&
    /^\d{6}$/.test(v.code) &&
    typeof v.expiresAt === 'string' &&
    Number.isFinite(Date.parse(v.expiresAt))
  )
}
export const issuePair = () =>
  apiRequest('/device-pairings', {
    method: 'POST',
    body: { deviceName: '아이 연습 기기' },
    validate: isPair,
  })
export const approvePair = (learnerId: string, code: string) =>
  apiRequestVoid('/device-pairings/approve', { method: 'POST', body: { learnerId, code } })
export const exchangePair = (id: string) =>
  apiRequestVoid('/device-pairings/' + encodeURIComponent(id) + '/exchange', { method: 'POST' })
export async function resumeDevice(signal?: AbortSignal) {
  const device = await apiRequest('/device-sessions/resume', {
    method: 'POST',
    signal,
    validate: (value): value is { learnerId: string; alias: string; csrfToken: string } =>
      isRecord(value) &&
      typeof value.learnerId === 'string' &&
      !!value.learnerId &&
      typeof value.alias === 'string' &&
      typeof value.csrfToken === 'string' &&
      !!value.csrfToken,
  })
  if (!signal?.aborted) setCsrfToken(device.csrfToken)
  return device
}
