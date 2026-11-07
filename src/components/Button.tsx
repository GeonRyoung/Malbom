import type { ComponentPropsWithRef } from 'react'
import { Link, type LinkProps } from 'react-router'
import './Button.css'

type Variant = 'primary' | 'secondary'

interface ButtonStyleProps {
  variant?: Variant
  /** 가로 전체 너비 (폼 안의 버튼) */
  fullWidth?: boolean
}

function buttonClass({ variant = 'primary', fullWidth }: ButtonStyleProps, className?: string) {
  return ['btn', `btn--${variant}`, fullWidth && 'btn--full', className].filter(Boolean).join(' ')
}

/** Figma Button: 높이 56, 모서리 16. primary는 브랜드 색, secondary는 흰 배경에 테두리. */
export function Button({
  variant,
  fullWidth,
  className,
  type = 'button',
  ...props
}: ButtonStyleProps & ComponentPropsWithRef<'button'>) {
  return (
    <button type={type} className={buttonClass({ variant, fullWidth }, className)} {...props} />
  )
}

/** 화면 이동용 링크를 버튼 모양으로 보여 줍니다. */
export function ButtonLink({
  variant,
  fullWidth,
  className,
  ...props
}: ButtonStyleProps & LinkProps) {
  return <Link className={buttonClass({ variant, fullWidth }, className)} {...props} />
}
