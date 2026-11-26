import { useState } from 'react'
import { apiRequestVoid } from '../../api/client'
import { decisions, type Decision, type ReviewedPhone } from './cards'

export type Candidate = ReviewedPhone & {
  reason: string
  source?: string | null
  excerpt?: string | null
  interval?: { startMs: number; endMs: number; kind: 'observed' | 'context' | 'utterance' } | null
  audioUrl?: string | null
  therapistDecision?: Decision | null
}

export function PhoneReview({
  item,
  resultId,
  shared,
  canShare,
  onShareChange,
}: {
  item: Candidate
  resultId: string
  shared?: Decision
  canShare: boolean
  onShareChange: (decision: Decision | undefined) => void
}) {
  const [saved, setSaved] = useState<Decision | ''>(item.therapistDecision || '')
  const [choice, setChoice] = useState<Decision | ''>(item.therapistDecision || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [audioError, setAudioError] = useState(false)
  const path =
    '/coach/reviews/' + encodeURIComponent(resultId) + '/phones/' + encodeURIComponent(item.ref)
  const interval = item.interval
  const playable = item.audioUrl === '/api/v1' + path + '/audio'
  return (
    <fieldset>
      <legend>{item.label}</legend>
      <p>모델 관찰 · {item.reason}</p>
      {item.source && (
        <p>
          {item.excerpt} <cite>{item.source}</cite>
        </p>
      )}
      {interval && (
        <small>
          {interval.kind === 'observed'
            ? '관찰 구간'
            : interval.kind === 'context'
              ? '앞뒤 소리로 추정한 구간'
              : '전체 발화'}{' '}
          {(interval.startMs / 1000).toFixed(2)}–{(interval.endMs / 1000).toFixed(2)}초
        </small>
      )}
      {playable ? (
        <>
          <audio
            controls
            preload="none"
            aria-label={item.label + ' 녹음 듣기'}
            src={item.audioUrl!}
            onError={() => setAudioError(true)}
          />
          {audioError && (
            <p role="alert">녹음을 재생할 수 없어요. 검토 목록을 새로 조회해 주세요.</p>
          )}
        </>
      ) : (
        <p>이 항목에는 들을 수 있는 녹음이 없어요.</p>
      )}
      <label>
        치료사 판단
        <select
          value={choice}
          disabled={saving}
          onChange={(e) => {
            setChoice(e.target.value as Decision | '')
            onShareChange(undefined)
            setError('')
          }}
        >
          <option value="">선택하세요</option>
          {Object.entries(decisions).map(([k, v]) => (
            <option key={k} value={k} disabled={k === 'different' && (!playable || audioError)}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        disabled={!choice || choice === saved || saving}
        onClick={async () => {
          if (!choice || saving) return
          setSaving(true)
          setError('')
          try {
            await apiRequestVoid(path + '/decision', { method: 'PUT', body: { decision: choice } })
            setSaved(choice)
          } catch {
            setError('판단을 저장하지 못했어요. 다시 시도해 주세요.')
          } finally {
            setSaving(false)
          }
        }}
      >
        {saving ? '저장 중…' : '판단 저장'}
      </button>
      {saved && <span role="status">저장된 판단 · {decisions[saved]}</span>}
      {error && <p role="alert">{error}</p>}
      {canShare && saved && choice === saved && (
        <label>
          <input
            type="checkbox"
            checked={shared === saved}
            onChange={(e) => onShareChange(e.target.checked ? saved : undefined)}
          />
          보호자와 공유할 판단에 포함
        </label>
      )}
    </fieldset>
  )
}
