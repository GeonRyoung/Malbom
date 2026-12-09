import checkIcon from '../assets/icons/check.svg'
import './StepList.css'

export type StepStatus = 'done' | 'active' | 'pending'

interface Step {
  label: string
  status: StepStatus
}

const STATUS_TEXT: Record<StepStatus, string> = {
  done: '완료',
  active: '진행 중',
  pending: '대기 중',
}

/**
 * Figma 분석 카드의 단계 목록: 완료(초록 체크) · 진행 중(파란 점 + "진행 중") · 대기(연한 원).
 * 색만으로 구분되지 않도록 상태 글자를 스크린리더에 함께 읽어 줍니다.
 */
export function StepList({ steps }: { steps: readonly Step[] }) {
  return (
    <ol className="steps">
      {steps.map((step) => (
        <li
          key={step.label}
          className={`steps__item steps__item--${step.status}`}
          aria-current={step.status === 'active' ? 'step' : undefined}
        >
          <span className="steps__mark" aria-hidden="true">
            {step.status === 'done' && <img src={checkIcon} alt="" width={14} height={14} />}
            {step.status === 'active' && <span className="steps__pulse" />}
          </span>
          <span className="steps__label">{step.label}</span>
          <span className="visually-hidden">{STATUS_TEXT[step.status]}</span>
          {step.status === 'active' && (
            <span className="steps__badge" aria-hidden="true">
              진행 중
            </span>
          )}
        </li>
      ))}
    </ol>
  )
}
