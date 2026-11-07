import type { ReactNode } from 'react'
import { IconBadge } from './IconBadge.tsx'
import './EmptyState.css'

interface EmptyStateProps {
  /** 위쪽 원형 아이콘(SVG 경로) */
  icon?: string
  title: string
  description?: string
  /** 아래 버튼·링크 */
  actions?: ReactNode
}

/**
 * 보여 줄 내용이 없을 때의 안내(예: 아직 연습 기록이 없어요).
 * Figma에는 빈 상태 전용 디자인이 없어서, 10 · 연습 중단됨 카드의 구성(아이콘 → 제목 → 설명 → 버튼)을 따랐습니다.
 * 실제 문구와 화면이 정해지면 디자인에 맞춰 조정합니다.
 */
export function EmptyState({ icon, title, description, actions }: EmptyStateProps) {
  return (
    <div className="empty-state">
      {icon && <IconBadge src={icon} size="lg" tone="neutral" />}
      <h2 className="empty-state__title">{title}</h2>
      {description && <p className="empty-state__description">{description}</p>}
      {actions && <div className="empty-state__actions">{actions}</div>}
    </div>
  )
}
