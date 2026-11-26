import { useId, type ComponentPropsWithRef } from 'react'
import './CodeInput.css'

interface CodeInputProps extends Omit<ComponentPropsWithRef<'input'>, 'value' | 'onChange'> {
  value: string
  onChange: (value: string) => void
  /** 입력할 숫자의 수. 기본 6자리 */
  length?: number
  /** 스크린리더가 읽는 이름. 예: "연결 코드" */
  label: string
}

/**
 * 숫자 코드 입력(Figma 50): 칸 여섯 개로 보여 주지만 실제 입력은 하나라서 붙여 넣기와 키보드·스크린리더가 그대로 동작합니다.
 * 숫자만 받고, 칸 수를 넘는 입력은 잘라 냅니다.
 */
export function CodeInput({
  value,
  onChange,
  length = 6,
  label,
  disabled,
  ...props
}: CodeInputProps) {
  const id = useId()
  const digits = Array.from({ length }, (_, index) => value[index] ?? '')

  return (
    <div className="code-input">
      <label className="visually-hidden" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="code-input__field"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={length}
        pattern="[0-9]*"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, length))}
        {...props}
      />
      <div className="code-input__boxes" aria-hidden="true">
        {digits.map((digit, index) => (
          <span
            key={index}
            className={
              index === Math.min(value.length, length - 1)
                ? 'code-input__box code-input__box--current'
                : 'code-input__box'
            }
          >
            {digit}
          </span>
        ))}
      </div>
    </div>
  )
}
