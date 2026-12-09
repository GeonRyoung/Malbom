import type { ComponentPropsWithRef } from 'react'
import { Link, type LinkProps } from 'react-router'
import './Button.css'

/**
 * danger: 흰 배경에 빨간 글자(되돌릴 수 없거나 기록이 사라지는 선택, 예: 중단하고 나가기)
 * tonal: 연한 파랑 배경에 파란 글자(보조 이동, 예: 입모양 비교·소리 그래프 보기)
 */
type Variant = 'primary' | 'secondary' | 'danger' | 'tonal'

interface ButtonStyleProps {
  variant?: Variant
  /** md: 데스크탑(치료사) 화면용 40px. 정하지 않으면 56px(아이패드·휴대폰 화면) */
  size?: 'md'
  /** 가로 전체 너비 (폼 안의 버튼) */
  fullWidth?: boolean
}

function buttonClass(
  { variant = 'primary', size, fullWidth }: ButtonStyleProps,
  className?: string,
) {
  return ['btn', `btn--${variant}`, size && `btn--${size}`, fullWidth && 'btn--full', className]
    .filter(Boolean)
    .join(' ')
}

/** Figma Button: 높이 56, 모서리 16. primary는 브랜드 색, secondary는 흰 배경에 테두리. */
export function Button({
  variant,
  size,
  fullWidth,
  className,
  type = 'button',
  ...props
}: ButtonStyleProps & ComponentPropsWithRef<'button'>) {
  return (
    <button
      type={type}
      className={buttonClass({ variant, size, fullWidth }, className)}
      {...props}
    />
  )
}

/** 화면 이동용 링크를 버튼 모양으로 보여 줍니다. */
export function ButtonLink({
  variant,
  size,
  fullWidth,
  className,
  ...props
}: ButtonStyleProps & LinkProps) {
  return <Link className={buttonClass({ variant, size, fullWidth }, className)} {...props} />
}
