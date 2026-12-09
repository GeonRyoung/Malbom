import { apiRequest } from './client.ts'
import { isConsentView, isFamilyAccept, isFamilyPreview } from './guards.ts'
import type {
  ConsentChoices,
  ConsentKind,
  ConsentView,
  FamilyAccept,
  FamilyPreview,
} from './types.ts'

/**
 * 초대 메일 링크의 토큰으로 초대를 미리 봅니다(로그인 필요 없음). 이용자 이름과 기관 이름만 내려옵니다.
 * 토큰이 틀렸거나 이미 쓰였거나 취소됐으면 404, 만료됐으면 410(`INVITATION_EXPIRED`)입니다.
 */
export function previewFamilyInvitation(
  token: string,
  signal?: AbortSignal,
): Promise<FamilyPreview> {
  return apiRequest('/family-invitations/preview', {
    method: 'POST',
    body: { token },
    signal,
    validate: isFamilyPreview,
  })
}

/**
 * 로그인한 계정으로 초대를 수락합니다(201). 초대를 받은 이메일의 계정이어야 하고(아니면 404),
 * 이미 연결된 가족이 있으면 409(`FAMILY_ALREADY_LINKED`), 이미 수락·취소된 초대면 409(`INVITATION_CLOSED`)입니다.
 */
export function acceptFamilyInvitation(token: string): Promise<FamilyAccept> {
  return apiRequest('/family-invitations/accept', {
    method: 'POST',
    body: { token },
    validate: isFamilyAccept,
  })
}

/** 보호자 동의 내용. 아직 동의한 적이 없으면 revision 0이고 choices가 비어 있습니다. */
export function getLearnerConsent(learnerId: string, signal?: AbortSignal): Promise<ConsentView> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/consents`, {
    signal,
    validate: isConsentView,
  })
}

const KINDS: readonly ConsentKind[] = [
  'practiceStorage',
  'phoneObservationTransfer',
  'localMediaProcessing',
  'research',
]

/**
 * 보호자 동의를 저장합니다. 필수 세 가지는 항상 보내야 하고(아니면 422), 하나라도 동의하지 않으면
 * 서버가 이용자 기기 연결을 끊습니다. 같은 내용을 다시 보내도 새 기록이 생기지 않습니다.
 */
export function setLearnerConsent(
  learnerId: string,
  choices: ConsentChoices,
): Promise<ConsentView> {
  return apiRequest(`/learners/${encodeURIComponent(learnerId)}/consents`, {
    method: 'PUT',
    body: {
      policyVersion: 'family-v1',
      choices: KINDS.filter((kind) => choices[kind] !== undefined).map((kind) => ({
        kind,
        accepted: choices[kind] === true,
      })),
    },
    validate: isConsentView,
  })
}
