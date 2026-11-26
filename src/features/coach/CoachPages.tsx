import { useState, useCallback, useEffect, type ReactNode } from 'react'
import { useAuth } from '../../auth/useAuth'
import { ApprovedParentChat } from './ApprovedParentChat'
import { TherapistReview } from './TherapistReview'
import { PronunciationQuestion } from './PronunciationQuestion'
import { ChildCards } from './FixedCards'
import { askGrant, detailGrant, grants, reviews, share, revoke, childCard } from './http'

// Remount on account/scope changes and refresh. Ignore late responses on unmount.
function Load<T>({
  read,
  children,
  fallback,
  loading,
}: {
  read: (signal: AbortSignal) => Promise<T>
  children: (v: T) => ReactNode
  fallback?: ReactNode
  loading?: ReactNode
}) {
  const [data, set] = useState<T | null>(null),
    [failed, fail] = useState(false)
  useEffect(() => {
    const c = new AbortController()
    read(c.signal).then(
      (x) => {
        if (!c.signal.aborted) set(x)
      },
      () => {
        if (!c.signal.aborted) fail(true)
      },
    )
    return () => c.abort()
  }, [read])
  if (failed) return fallback ?? <p role="status">결과를 불러올 수 없습니다.</p>
  return data === null ? (loading ?? <p role="status">결과 확인 중…</p>) : children(data)
}
export function CoachPage({ role }: { role: 'parent' | 'therapist' }) {
  const { user, status } = useAuth(),
    [version, reload] = useState(0),
    [write, reportWrite] = useState<{ userId: string; message: string } | null>(null)
  if (!user || status !== 'authenticated') return null
  return (
    <section
      id={role === 'parent' ? 'shared-practice' : undefined}
      className={role === 'parent' ? 'parent-shared' : undefined}
      key={JSON.stringify([user.id, version, role])}
    >
      {role === 'parent' ? <h2>공유된 연습 결과</h2> : <h1>연습 결과 검토</h1>}
      {role === 'parent' && <PronunciationQuestion />}
      <button
        onClick={() => {
          reportWrite(null)
          reload((n) => n + 1)
        }}
      >
        새로 조회
      </button>
      {role === 'therapist' && write?.userId === user.id && <p role="status">{write.message}</p>}
      {role === 'parent' ? (
        <Load read={grants}>
          {({ items }) =>
            items.length ? (
              items.map((g) => (
                <ApprovedParentChat
                  key={g.grantRef}
                  grant={g}
                  ask={askGrant(g.grantRef)}
                  detail={detailGrant(g.grantRef)}
                />
              ))
            ) : (
              <p>공유된 결과가 없습니다.</p>
            )
          }
        </Load>
      ) : (
        <Load read={reviews}>
          {({ items }) =>
            items.length ? (
              items.map((r) => (
                <TherapistReview
                  key={JSON.stringify([r.slice.resultId, r.slice.revision, r.slice.syllableRef])}
                  review={r}
                  onShare={async (body) => {
                    await share(body)
                    reportWrite({
                      userId: user.id,
                      message: '공유되었습니다.',
                    })
                    reload((n) => n + 1)
                  }}
                  onRevoke={async (id, body) => {
                    await revoke(id, body)
                    reportWrite({
                      userId: user.id,
                      message: '공유를 철회했습니다.',
                    })
                    reload((n) => n + 1)
                  }}
                />
              ))
            ) : (
              <p>검토할 결과가 없습니다.</p>
            )
          }
        </Load>
      )}
    </section>
  )
}
export function ChildResult({
  sessionId,
  attemptId,
  onRecordAgain,
}: {
  sessionId: string
  attemptId: string
  onRecordAgain: () => void
}) {
  const { user, status, deviceLearnerId } = useAuth()
  const actorId = user?.id ?? deviceLearnerId
  const reader = useCallback(
    (signal: AbortSignal) => childCard(sessionId, attemptId, signal),
    [sessionId, attemptId],
  )
  if (!actorId || status !== 'authenticated') return null
  return (
    <Load
      key={JSON.stringify([actorId, sessionId, attemptId])}
      read={reader}
      loading={
        <>
          <p role="status">결과 확인 중…</p>
          <button onClick={onRecordAgain}>다시 녹음</button>
        </>
      }
      fallback={<ChildCards card={null} utteranceId="" onRecordAgain={onRecordAgain} />}
    >
      {(data) => <ChildCards {...data} onRecordAgain={onRecordAgain} />}
    </Load>
  )
}
