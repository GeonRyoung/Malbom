import { useState } from 'react'
import { CardBody } from './FixedCards'
import { PhoneReview, type Candidate } from './PhoneReview'
import type { Decision } from './cards'
import { sliceCard, scopeOf, type Scope, type Slice, type Evidence } from './cards'
export type Review = {
  slice: Slice
  recipients: { ref: string; label: string }[]
  candidates: Evidence[]
  phoneCandidates?: Candidate[]
  practicalTarget?: string | null
  publishedGrant: { grantRef: string; revision: string } | null
}
export type Share = Scope & { recipientRef: string; evidenceRefs: string[]; practicalTarget?: string; phoneSelections?: { ref: string; decision: Decision }[] }
type Props = {
  review: Review
  onShare: (request: Share) => Promise<void>
  onRevoke?: (id: string, request: Scope) => Promise<void>
}
export function TherapistReview(p: Props) {
  return <ReviewForm key={JSON.stringify(p.review)} {...p} />
}
function ReviewForm({ review: r, onShare, onRevoke }: Props) {
  const [recipient, pick] = useState(''),
    [refs, select] = useState<string[]>([])
  const [state, set] = useState<'idle' | 'pending' | 'done' | 'revoked' | 'unknown'>('idle')
  const [phoneChoices, setPhoneChoices] = useState<Record<string, Decision>>({})
  const c = sliceCard(r.slice),
    locked = state !== 'idle'
  // An invalid difference-to-scope join must not become a shareable approval.
  const shareable =
    c.code === 'SYLLABLE_DIFFERENCE' || (r.slice.syllableRef === null && r.slice.charIndex === null)
  return (
    <section aria-label="치료사 검토">
      <h2>연습 결과 검토</h2>
      <CardBody card={c} />
      {(r.phoneCandidates ?? []).map(item => <PhoneReview key={item.ref} item={item}
        resultId={r.slice.resultId} shared={phoneChoices[item.ref]} canShare={r.recipients.length > 0 && !locked}
        onShareChange={value => {
          setPhoneChoices(previous => {
            const next = { ...previous }
            if (value) next[item.ref] = value
            else delete next[item.ref]
            return next
          })
        }} />)}
      {r.recipients.length > 0 && <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (locked || !shareable || !r.recipients.some((x) => x.ref === recipient)) return
          set('pending')
          try {
            await onShare({
              ...scopeOf(r.slice),
              recipientRef: recipient,
              evidenceRefs: c.code === 'SYLLABLE_DIFFERENCE' ? refs : [],
              ...(Object.keys(phoneChoices).length > 0 ? {
                phoneSelections: Object.entries(phoneChoices).map(([ref, decision]) => ({ref, decision})),
              } : {}),
            })
            set('done')
          } catch {
            set('unknown')
          }
        }}
      >
        <fieldset disabled={locked || !shareable}>
          <legend>보호자에게 공유할 범위</legend>
          <label>
            공유 대상{' '}
            <select value={recipient} onChange={(e) => pick(e.target.value)}>
              <option value="">선택하세요</option>
              {r.recipients.map((x) => (
                <option key={x.ref} value={x.ref}>
                  {x.label}
                </option>
              ))}
            </select>
          </label>
          {c.code === 'SYLLABLE_DIFFERENCE' && (
            <fieldset>
              <legend>확인한 근거만 선택</legend>
              {r.candidates.map((x) => (
                <label key={x.ref}>
                  <input
                    type="checkbox"
                    checked={refs.includes(x.ref)}
                    disabled={refs.length >= 5 && !refs.includes(x.ref)}
                    onChange={(e) =>
                      select(e.target.checked ? [...refs, x.ref] : refs.filter((v) => v !== x.ref))
                    }
                  />
                  {x.sentence} · {x.source}
                </label>
              ))}
              <p>선택하지 않으면 결과 카드만 공유합니다.</p>
            </fieldset>
          )}
          <button disabled={!recipient} type="submit">
            검토 완료 및 선택한 보호자에게 공유
          </button>
        </fieldset>
      </form>}
      {r.publishedGrant && onRevoke && (
        <button
          type="button"
          disabled={locked}
          onClick={async () => {
            if (locked || !r.publishedGrant) return
            set('pending')
            try {
              await onRevoke(r.publishedGrant.grantRef, {
                ...scopeOf(r.slice),
                revision: r.publishedGrant.revision,
              })
              set('revoked')
            } catch {
              set('unknown')
            }
          }}
        >
          공유 철회
        </button>
      )}
      <p role="status">
        {state === 'pending'
          ? '공유 확인 중…'
          : state === 'done'
            ? '공유되었습니다.'
            : state === 'revoked'
              ? '공유를 철회했습니다.'
              : state === 'unknown'
                ? '공유 상태를 확인하지 못했습니다. 새로 조회해 주세요.'
                : ''}
      </p>
    </section>
  )
}
