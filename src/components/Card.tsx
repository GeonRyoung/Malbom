import type { ComponentPropsWithRef, CSSProperties } from 'react'
import './Card.css'

interface CardProps extends ComponentPropsWithRef<'div'> {
  /** sm 20 · md 24 · lg 28 · xl 32 (Figma 카드별 모서리) */
  radius?: 'sm' | 'md' | 'lg' | 'xl'
  /** default: 흰 배경 + 테두리, subtle: 연한 배경(bg/app) 안의 하위 박스 */
  variant?: 'default' | 'subtle'
  /** CSS padding 값. 기본 24px */
  padding?: string
}

/** Figma 카드: 흰 배경에 1px 테두리. 화면마다 모서리와 안쪽 여백이 달라 props로 고릅니다. */
export function Card({
  radius = 'lg',
  variant = 'default',
  padding,
  className,
  style,
  ...props
}: CardProps) {
  const cssVars = padding ? ({ '--card-padding': padding } as CSSProperties) : undefined
  return (
    <div
      className={['card', `card--${radius}`, `card--${variant}`, className]
        .filter(Boolean)
        .join(' ')}
      style={{ ...cssVars, ...style }}
      {...props}
    />
  )
}
