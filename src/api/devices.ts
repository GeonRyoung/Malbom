import { apiRequest, apiRequestVoid, setCsrfToken } from './client.ts'
import {
  isDevicePairing,
  isDeviceSession,
  isLinkedDevice,
  isPairingApproval,
  isPairingStatus,
} from './guards.ts'
import type {
  DevicePairing,
  DeviceSession,
  LinkedDevice,
  PairingApproval,
  PairingStatus,
} from './types.ts'

/**
 * 아이 기기(아이패드)에 연결 코드를 만듭니다(201). 로그인하지 않은 기기의 임시 세션으로 부르고,
 * 같은 기기가 다시 부르면 이전 코드는 지워집니다. 코드는 6자리 숫자이고 10분 동안 쓸 수 있습니다.
 */
export function issueDevicePairing(deviceName: string): Promise<DevicePairing> {
  return apiRequest('/device-pairings', {
    method: 'POST',
    body: { deviceName },
    validate: isDevicePairing,
  })
}

/** 보호자가 코드를 승인했는지 확인합니다(pending · approved · expired · exchanged). 코드를 만든 기기만 볼 수 있습니다. */
export function getDevicePairing(pairingId: string, signal?: AbortSignal): Promise<PairingStatus> {
  return apiRequest(`/device-pairings/${encodeURIComponent(pairingId)}`, {
    signal,
    validate: isPairingStatus,
  })
}

/**
 * 보호자가 아이 기기에 나온 코드를 입력해 연결을 승인합니다. 보호자 동의(필수 3가지)가 있어야 하고(아니면 403 CONSENT_REQUIRED),
 * 코드가 틀렸거나 이미 쓰였으면 404, 10분이 지났으면 410(PAIRING_EXPIRED)입니다.
 */
export function approveDevicePairing(learnerId: string, code: string): Promise<PairingApproval> {
  return apiRequest('/device-pairings/approve', {
    method: 'POST',
    body: { learnerId, code },
    validate: isPairingApproval,
  })
}

/**
 * 승인된 코드로 아이 기기를 연결합니다. 이 기기가 아이 연습용 세션을 받고, 이전에 연결한 기기는 연결이 풀립니다.
 * 응답의 CSRF 토큰을 보관해 이어지는 요청에 씁니다. 아직 승인하지 않았으면 409(PAIRING_NOT_APPROVED)입니다.
 */
export async function exchangeDevicePairing(pairingId: string): Promise<DeviceSession> {
  const session = await apiRequest(`/device-pairings/${encodeURIComponent(pairingId)}/exchange`, {
    method: 'POST',
    validate: isDeviceSession,
  })
  setCsrfToken(session.csrfToken)
  return session
}

/**
 * 연결된 아이 기기를 새로고침 뒤에도 이어서 씁니다. 연결할 때 받은 기기 쿠키로 아이 연습용 세션을 다시 받고,
 * 연결이 풀렸거나 쿠키가 없으면 404입니다.
 */
export async function resumeDeviceSession(signal?: AbortSignal): Promise<DeviceSession> {
  const session = await apiRequest('/device-sessions/resume', {
    method: 'POST',
    signal,
    validate: isDeviceSession,
  })
  setCsrfToken(session.csrfToken)
  return session
}

/** 보호자가 이용자에게 연결된 기기를 조회합니다. 연결된 기기가 없으면 device가 null입니다. */
export function getLearnerDevice(learnerId: string, signal?: AbortSignal): Promise<LinkedDevice> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/device`, {
    signal,
    validate: isLinkedDevice,
  })
}

/** 연결을 끊습니다(204). 기기의 세션이 지워져 아이패드는 로그아웃되고, 연습 기록과 스티커는 그대로입니다. */
export function revokeLearnerDevice(learnerId: string): Promise<void> {
  return apiRequestVoid(`/learners/${encodeURIComponent(learnerId)}/device`, { method: 'DELETE' })
}
