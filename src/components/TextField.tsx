import { useId, useState, type ComponentPropsWithRef } from 'react'
import eyeIcon from '../assets/icons/eye.svg'
import './TextField.css'

interface TextFieldProps extends ComponentPropsWithRef<'input'> {
  label: string
  /** 있으면 오류 상태로 표시하고 입력창 아래에 보여 줍니다. */
  error?: string
}

/**
 * Figma Input Field (default / focus / error / filled).
 * type="password"이면 오른쪽에 비밀번호 표시 버튼(눈 아이콘)이 붙습니다.
 */
export function TextField({ label, error, type, id, className, ...props }: TextFieldProps) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const errorId = `${inputId}-error`
  const isPassword = type === 'password'
  const [revealed, setRevealed] = useState(false)

  return (
    <div className={['field', className].filter(Boolean).join(' ')}>
      <label className="field__label" htmlFor={inputId}>
        {label}
      </label>
      <div
        className={['field__control', error && 'field__control--error'].filter(Boolean).join(' ')}
      >
        <input
          id={inputId}
          className="field__input"
          type={isPassword && revealed ? 'text' : type}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          {...props}
        />
        {isPassword && (
          <button
            type="button"
            className="field__toggle"
            aria-label="비밀번호 표시"
            aria-pressed={revealed}
            onClick={() => setRevealed((value) => !value)}
          >
            <img src={eyeIcon} alt="" width={22} height={22} />
          </button>
        )}
      </div>
      {error && (
        <p id={errorId} className="field__error">
          {error}
        </p>
      )}
    </div>
  )
}
