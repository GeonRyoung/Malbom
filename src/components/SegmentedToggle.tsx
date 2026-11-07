import { useRef, type KeyboardEvent } from 'react'
import './SegmentedToggle.css'

interface Option<T extends string> {
  value: T
  label: string
}

interface SegmentedToggleProps<T extends string> {
  options: readonly Option<T>[]
  value: T
  onChange: (value: T) => void
  /** 스크린리더가 읽을 그룹 이름. 예: "입모양 보기 방향" */
  label: string
}

/**
 * Figma View toggle: 둘 이상의 보기 중 하나를 고르는 분할 토글(정면 / 측면 단면).
 * 라디오 그룹처럼 동작하고, 좌우 화살표 키로 선택을 옮길 수 있습니다.
 */
export function SegmentedToggle<T extends string>({
  options,
  value,
  onChange,
  label,
}: SegmentedToggleProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0
    if (!step) return
    event.preventDefault()
    const next = (index + step + options.length) % options.length
    onChange(options[next].value)
    refs.current[next]?.focus()
  }

  return (
    <div className="toggle" role="radiogroup" aria-label={label}>
      {options.map((option, index) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            ref={(element) => {
              refs.current[index] = element
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            // 선택된 항목만 Tab으로 들어오고, 나머지는 화살표 키로 이동합니다.
            tabIndex={selected ? 0 : -1}
            className={['toggle__seg', selected && 'toggle__seg--selected']
              .filter(Boolean)
              .join(' ')}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
