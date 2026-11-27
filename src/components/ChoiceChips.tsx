import { useId } from 'react'
import './ChoiceChips.css'

interface Option<T extends string> {
  value: T
  label: string
}

interface ChoiceChipsProps<T extends string> {
  options: readonly Option<T>[]
  value: T | undefined
  onChange: (value: T) => void
  /** 그룹 이름. 화면에는 보이지 않고 스크린리더가 읽습니다. 예: "이용자 구분" */
  label: string
  disabled?: boolean
  /** 모양을 바꿀 때(예: 한 줄로 밀기) 붙이는 클래스 */
  className?: string
}

/**
 * 알약 모양 선택지(Figma Chip): 여럿 중 하나를 고릅니다(예: 아동 / 청소년·성인, 확립 / 안정화 / 전이 / 유지).
 * 실제 입력은 보이지 않는 라디오 버튼이라 키보드(화살표)와 스크린리더가 그대로 동작합니다.
 */
export function ChoiceChips<T extends string>({
  options,
  value,
  onChange,
  label,
  disabled,
  className,
}: ChoiceChipsProps<T>) {
  const name = useId()

  return (
    <fieldset className={className ? `chips ${className}` : 'chips'} disabled={disabled}>
      <legend className="visually-hidden">{label}</legend>
      {options.map((option) => (
        <label key={option.value} className="chips__item">
          <input
            type="radio"
            name={name}
            className="chips__input"
            checked={value === option.value}
            onChange={() => onChange(option.value)}
          />
          <span className="chips__label">{option.label}</span>
        </label>
      ))}
    </fieldset>
  )
}
