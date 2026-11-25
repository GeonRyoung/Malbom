import { practicalPilot, practicalReply } from './practical'
import { ApiError, apiRequest, apiRequestVoid } from '../../api/client'
import { sliceCard, type Slice, type Scope, type Evidence } from './cards'
import type { Grant, Ask, Reply, Detail } from './ApprovedParentChat'
import type { Review, Share } from './TherapistReview'
const obj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null
const str = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0
const evidence = (x: unknown): x is Evidence =>
  obj(x) && str(x.ref) && str(x.source) && str(x.sentence)
const refs = <T extends { ref: string }>(a: unknown, check: (x: unknown) => x is T): a is T[] =>
  Array.isArray(a) && a.every(check) && new Set(a.map((x) => x.ref)).size === a.length
const recipient = (x: unknown): x is Review['recipients'][number] =>
  obj(x) && str(x.ref) && str(x.label)
function slice(x: unknown): x is Slice {
  if (
    !obj(x) ||
    !str(x.resultId) ||
    !str(x.revision) ||
    x.utteranceId !== x.resultId ||
    !obj(x.card) ||
    x.card.utterance_id !== x.utteranceId ||
    x.card.schema_version !== 'therapist-card.v1-draft'
  )
    return false
  if (x.card.code === 'SYLLABLE_DIFFERENCE')
    return (
      str(x.syllableRef) &&
      typeof x.charIndex === 'number' &&
      Array.isArray(x.card.syllables) &&
      x.card.syllables.length === 1 &&
      sliceCard(x as Slice).code === 'SYLLABLE_DIFFERENCE'
    )
  return (
    x.charIndex === null &&
    x.syllableRef === null &&
    ['TARGET_MATCH', 'REVIEW_REQUIRED'].includes(String(x.card.code)) &&
    Array.isArray(x.card.syllables) &&
    !x.card.syllables.length
  )
}
const review = (x: unknown): x is Review =>
  obj(x) &&
  slice(x.slice) &&
  (x.practicalTarget == null || str(x.practicalTarget)) &&
  refs(x.candidates, evidence) &&
  refs(x.recipients, recipient) &&
  (x.publishedGrant === null ||
    (obj(x.publishedGrant) && str(x.publishedGrant.grantRef) && str(x.publishedGrant.revision)))
const grant = (x: unknown): x is Grant =>
  obj(x) && str(x.grantRef) && slice(x.slice) && refs(x.evidence, evidence)
const list =
  <T>(check: (x: unknown) => x is T) =>
  (x: unknown): x is { items: T[] } =>
    obj(x) && Array.isArray(x.items) && x.items.every(check)
export const reviews = (signal: AbortSignal) =>
  apiRequest('/coach/reviews', { signal, validate: list(review) })
export const grants = (signal: AbortSignal) =>
  apiRequest('/coach/grants', { signal, validate: list(grant) })
export const share = (body: Share) => apiRequestVoid('/coach/shares', { method: 'POST', body })
const grantPath = (id: string, action: 'detail' | 'chat' | 'revoke') =>
  '/coach/grants/' + encodeURIComponent(id) + '/' + action

export const revoke = (id: string, body: Scope) =>
  apiRequestVoid(grantPath(id, 'revoke'), { method: 'POST', body })

const grantReply = async (
  id: string,
  action: 'detail' | 'chat',
  body: Scope,
  signal: AbortSignal,
): Promise<Reply> => {
  try {
    return await apiRequest(grantPath(id, action), {
      method: 'POST',
      body,
      signal,
      validate: (x): x is Reply =>
        obj(x) &&
        ((action === 'chat' && practicalPilot() && practicalReply(x)) || x.status === 'card_only' ||
          (x.status === 'approved' &&
            str(x.resultId) &&
            str(x.revision) &&
            str(x.syllableRef) &&
            str(x.sentenceRef))),
    })
  } catch (error) {
    if (error instanceof ApiError && [401, 403, 404].includes(error.status))
      return { status: 'denied' }
    throw error
  }
}
export const askGrant =
  (id: string): Ask =>
  (body, signal) =>
    grantReply(id, 'chat', body, signal)
export const detailGrant =
  (id: string): Detail =>
  (body, signal) =>
    grantReply(id, 'detail', body, signal)
export const childCard = (sessionId: string, attemptId: string, signal: AbortSignal) =>
  apiRequest(
    '/practice-sessions/' +
      encodeURIComponent(sessionId) +
      '/attempts/' +
      encodeURIComponent(attemptId) +
      '/coach-card',
    {
      signal,
      validate: (x): x is { utteranceId: string; card: unknown; practiceCue?: unknown } =>
        obj(x) && x.utteranceId === attemptId && obj(x.card),
    },
  )
