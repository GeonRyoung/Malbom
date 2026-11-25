import type { ComponentPropsWithRef, ReactNode } from 'react'
import checkIcon from '../assets/icons/check.svg'
import './Checkbox.css'

interface CheckboxProps extends Omit<ComponentPropsWithRef<'input'>, 'type'> {
  label: ReactNode
  /** 약관 같은 내용을 따로 열어 볼 수 있는 주소. 있으면 오른쪽에 "보기" 링크가 붙습니다(새 창). */
  detailHref?: string
  /** 라벨 앞에 놓는 작은 아이콘(SVG 경로). 장식이라 스크린리더는 건너뜁니다. */
  icon?: string
}

/**
 * Figma Checkbox: 22×22 상자(모서리 6), 선택하면 브랜드 색으로 채우고 체크 아이콘을 보여 줍니다.
 * `required`이면 "필수" 표시를 붙이고 보조기기에도 필수 항목으로 알립니다.
 * 실제 입력은 화면에 보이지 않는 기본 체크박스라 키보드와 스크린리더가 그대로 동작합니다.
 */
export function Checkbox({
  label,
  detailHref,
  icon,
  required,
  className,
  ...props
}: CheckboxProps) {
  return (
    <div className={['checkbox', className].filter(Boolean).join(' ')}>
      <label className="checkbox__main">
        <input
          type="checkbox"
          className="checkbox__input"
          required={required}
          aria-required={required || undefined}
          {...props}
        />
        <span className="checkbox__box" aria-hidden="true">
          <img src={checkIcon} alt="" width={14} height={14} />
        </span>
        {icon && <img className="checkbox__icon" src={icon} alt="" width={18} height={18} />}
        <span className="checkbox__label">{label}</span>
        {required && <span className="checkbox__required">필수</span>}
      </label>
      {detailHref && (
        <a
          className="checkbox__detail"
          href={detailHref}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${label} 보기 (새 창)`}
        >
          보기
        </a>
      )}
    </div>
  )
}
