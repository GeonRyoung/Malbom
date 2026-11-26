import { needsPronunciationRef, practicalPilot, type PracticalReply } from './practical'
import { useEffect, useRef, useState } from 'react'
import { CardBody } from './FixedCards'
import { scopeOf, sliceCard, type Slice, type Scope, type Evidence } from './cards'
import { decisions, type ReviewedPhone } from './cards'
export type Grant = { grantRef: string; slice: Slice; evidence: Evidence[]; reviewedPhones?: ReviewedPhone[] }
export type Reply =
  PracticalReply | { status: 'denied' | 'card_only' } | (Scope & { status: 'approved'; sentenceRef: string })
export type Ask = (request: Scope & { question: string; priorPronunciationRef?: string }, signal: AbortSignal) => Promise<Reply>
export type Detail = (request: Scope, signal: AbortSignal) => Promise<Reply>
const detailLabel = '승인된 설명 확인'
const prompts = ['어떤 차이인가요?', '어떻게 도울 수 있나요?'] as const
const unavailable = <p role="status">공유된 결과를 볼 수 없습니다.</p>
export function ApprovedParentChat({
  grant,
  ask,
  detail,
}: {
  grant: Grant | null
  ask: Ask
  detail?: Detail
}) {
  return grant ? (
    <ParentView key={JSON.stringify(grant)} g={grant} ask={ask} detail={detail} />
  ) : (
    unavailable
  )
}
function ParentView({ g, ask, detail }: { g: Grant; ask: Ask; detail?: Detail }) {
  const [open, toggle] = useState(false),
    [denied, deny] = useState(false),
    [busy, pending] = useState(false),
    [notice, setNotice] = useState('')
  const [draft, setDraft] = useState('')
  const [turns, update] = useState<{ q: string; message: string; source?: string }[]>([])
  const prior = useRef<string | undefined>(undefined)
  const active = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      active.current?.abort()
    },
    [],
  )
  const c = sliceCard(g.slice),
    enabled = c.code === 'SYLLABLE_DIFFERENCE' && g.evidence.length > 0
  async function send(q?: string) {
    if (active.current || !open || !enabled || denied || (!q && !detail)) return
    if (q !== undefined && (!q.trim() || q.length > 120)) return
    setDraft('')
    const priorPronunciationRef = q && needsPronunciationRef(q) ? prior.current : undefined
    prior.current = undefined
    const ctrl = new AbortController()
    active.current = ctrl
    pending(true)
    setNotice('')
    const fallback = '추가 설명을 표시할 수 없습니다. 결과 카드를 확인해 주세요.'
    const timer = setTimeout(() => {
      if (active.current !== ctrl || ctrl.signal.aborted) return
      ctrl.abort()
      active.current = null
      pending(false)
      update([])
      setNotice(fallback)
    }, 15000)
    try {
      const scope = scopeOf(g.slice)
      const a = q
        ? await ask({ ...scope, question: q, ...(priorPronunciationRef ? { priorPronunciationRef } : {}) }, ctrl.signal)
        : await detail?.(scope, ctrl.signal)
      if (!a) return
      if (ctrl.signal.aborted) return
      if (a.status === 'denied') {
        update([])
        deny(true)
        return
      }
      if (q && practicalPilot() && (a.status === 'practical_model' || a.status === 'practical_clarify')) {
        prior.current = a.status === 'practical_model' ? a.priorPronunciationRef : undefined
        const source = a.status === 'practical_model' ? a.citation.label : undefined
        update((prev) => [...prev.slice(-5), { q: '연습 낱말 질문', message: a.message, source }])
        return
      }
      const entry =
        a.status === 'approved' &&
        a.resultId === g.slice.resultId &&
        a.revision === g.slice.revision &&
        a.syllableRef === g.slice.syllableRef &&
        g.evidence.find((e) => e.ref === a.sentenceRef)
      if (entry) update((prev) => [...prev.slice(-5), { q: prompts.find(p => p === q) ?? (q ? '연습 낱말 질문' : detailLabel), message: entry.sentence, source: entry.source }])
      else {
        update([])
        setNotice(fallback)
      }
    } catch {
      if (!ctrl.signal.aborted) {
        update([])
        setNotice(fallback)
      }
    } finally {
      clearTimeout(timer)
      if (active.current === ctrl) {
        active.current = null
        pending(false)
      }
    }
  }
  if (denied) return unavailable
  return (
    <section aria-label="보호자 공유 결과">
      <h2>치료사가 공유한 결과</h2>
      <CardBody card={c} />
      {g.reviewedPhones?.map(p => <p key={p.ref}>{p.label} · 치료사 판단 <strong>{decisions[p.decision]}</strong></p>)}
      {enabled && (
        <>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => {
              if (open) {
                active.current?.abort()
                active.current = null
                prior.current = undefined
                setDraft('')
                pending(false)
                update([])
                setNotice('')
              }
              toggle(!open)
            }}
          >
            {open ? '대화 닫기' : '이 음절에 대해 질문하기'}
          </button>
          {open && (
            <section aria-label="선택 질문">
              <p>이 음절에 대해 궁금한 질문을 선택하세요.</p>
              {detail && (
                <button type="button" disabled={busy} onClick={() => void send()}>
                  {detailLabel}
                </button>
              )}
              {prompts.map((q) => (
                <button key={q} type="button" disabled={busy} onClick={() => void send(q)}>
                  {q}
                </button>
              ))}
              {practicalPilot() && (
                <form autoComplete="off" onSubmit={e => { e.preventDefault(); if (draft.trim()) void send(draft.trim()) }}>
                  <label>공유된 연습 낱말 질문 (120자 이내)
                    <input value={draft} maxLength={120} disabled={busy} spellCheck={false}
                      onChange={e => setDraft(e.target.value)} />
                  </label>
                  <p>이름이나 연락처 없이, 공유된 낱말의 표준 발음이나 집에서 들려줄 예문을 물어보세요. 아이의 발음을 판정하지는 않아요.</p>
                  <button disabled={busy || !draft.trim()} type="submit">질문 보내기</button>
                </form>
              )}
              <ol aria-label="대화 기록" aria-live="polite">
                {turns.map((t, i) => (
                  <li key={i}>
                    <p>{t.q}</p>
                    <p>
                      {t.message} {t.source && <cite>{t.source}</cite>}
                    </p>
                  </li>
                ))}
              </ol>
              <p role="status">{busy ? '확인 중…' : notice}</p>
            </section>
          )}
        </>
      )}
    </section>
  )
}
