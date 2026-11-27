import { useEffect, useRef, useState } from 'react'
import { apiRequest } from '../../api/client.ts'
import { isRecord } from '../../api/guards.ts'
import { Button } from '../../components/Button.tsx'
import { TextField } from '../../components/TextField.tsx'

import './PronunciationQuestion.css'

type Source = {
  document: string
  url: string
  section?: string
  explanation?: string
  quote?: string
  label?: string
  license?: string
  license_url?: string
}
type Answer = { status: 'answer' | 'abstain'; message?: string; hits: { citation: Source }[] }

function isSource(c: unknown): c is Source {
  return (
    isRecord(c) &&
    typeof c.document === 'string' &&
    typeof c.url === 'string' &&
    c.url.startsWith('https://') &&
    ['section', 'explanation', 'quote', 'label', 'license', 'license_url'].every(
      (key) => c[key] === undefined || typeof c[key] === 'string',
    )
  )
}

function isAnswer(value: unknown): value is Answer {
  return (
    isRecord(value) &&
    ['answer', 'abstain'].includes(String(value.status)) &&
    (value.message === undefined || typeof value.message === 'string') &&
    Array.isArray(value.hits) &&
    value.hits.every((hit) => isRecord(hit) && isSource(hit.citation))
  )
}

export function PronunciationQuestion({ collapsible = false }: { collapsible?: boolean }) {
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function ask() {
    if (!question.trim() || request.current) return
    const c = new AbortController()
    request.current = c
    setBusy(true)
    setError('')
    setAnswer(null)
    try {
      const result = await apiRequest('/coach/public-reference/search', {
        method: 'POST',
        body: { question: question.trim() },
        signal: c.signal,
        validate: isAnswer,
      })
      if (!c.signal.aborted) setAnswer(result)
    } catch {
      if (!c.signal.aborted) setError('발음 자료를 불러오지 못했어요. 다시 시도해 주세요.')
    } finally {
      request.current = null
      if (!c.signal.aborted) setBusy(false)
    }
  }
  const content = (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void ask()
        }}
      >
        <TextField
          label="궁금한 낱말이나 발음"
          maxLength={300}
          value={question}
          disabled={busy}
          autoComplete="off"
          placeholder="궁금한 발음을 물어보세요"
          onChange={(e) => {
            setQuestion(e.target.value)
            setAnswer(null)
            setError('')
          }}
        />
        <Button fullWidth type="submit" disabled={busy || !question.trim()}>
          {busy ? '찾는 중…' : '발음 찾아보기'}
        </Button>
      </form>
      {error && <p role="alert">{error}</p>}
      {answer && (
        <div aria-live="polite">
          <p>
            {answer.message ||
              answer.hits[0]?.citation.explanation ||
              answer.hits[0]?.citation.quote}
          </p>
          {answer.hits.map(({ citation }, i) => (
            <p key={i}>
              <a href={citation.url} target="_blank" rel="noreferrer">
                {[citation.document, citation.section].filter(Boolean).join(' · ')}
              </a>
              {citation.label && <small> · {citation.label}</small>}
            </p>
          ))}
          {answer.hits.some((h) => h.citation.license === 'CC BY-SA 2.0 KR') && (
            <small>
              국립국어원 한국어기초사전 발음 자료 ·{' '}
              <a
                href="https://creativecommons.org/licenses/by-sa/2.0/kr/"
                target="_blank"
                rel="noreferrer"
              >
                CC BY-SA 2.0 KR
              </a>
            </small>
          )}
        </div>
      )}
    </>
  )
  return collapsible ? (
    <details className="pronunciation-question">
      <summary>발음 물어보기</summary>
      {content}
    </details>
  ) : (
    <section aria-label="발음 사전 질문" className="pronunciation-question">
      <h2>발음 물어보기</h2>
      {content}
    </section>
  )
}
