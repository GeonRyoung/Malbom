import type { Direction } from './lesson'

export function ViewSwitch({
  view,
  onChange,
}: {
  view: Direction
  onChange: (view: Direction) => void
}) {
  return (
    <div className="oral-tabs" role="group" aria-label="입모양 방향">
      {(['front', 'side'] as const).map((v) => (
        <button type="button" key={v} aria-pressed={view === v} onClick={() => onChange(v)}>
          {v === 'front' ? '정면' : '측면'}
        </button>
      ))}
    </div>
  )
}
