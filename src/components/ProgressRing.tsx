import type { ReactNode } from 'react'
import './ProgressRing.css'

interface ProgressRingProps {
  /** 0~100 */
  value: number
  /** 지름(px). Figma 분석 카드는 132 */
  size?: number
  /** 링 가운데에 보이는 내용. 기본은 "62%" 형태 */
  children?: ReactNode
  /** 스크린리더용 이름. 예: "음성 분석 진행률" */
  label: string
}

const STROKE = 12
const RADIUS = 60
const VIEW = 132
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

/** Figma 분석 카드의 진행 링: 지름 132, 선 12. 12시 방향에서 시계 방향으로 채워집니다. */
export function ProgressRing({ value, size = VIEW, children, label }: ProgressRingProps) {
  const clamped = Math.min(100, Math.max(0, value))
  const offset = CIRCUMFERENCE * (1 - clamped / 100)

  return (
    <div
      className="ring"
      style={{ width: size, height: size }}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
    >
      <svg viewBox={`0 0 ${VIEW} ${VIEW}`} width={size} height={size} aria-hidden="true">
        <circle
          className="ring__track"
          cx={VIEW / 2}
          cy={VIEW / 2}
          r={RADIUS}
          strokeWidth={STROKE}
        />
        <circle
          className="ring__value"
          cx={VIEW / 2}
          cy={VIEW / 2}
          r={RADIUS}
          strokeWidth={STROKE}
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="ring__label">{children ?? `${Math.round(clamped)}%`}</span>
    </div>
  )
}
