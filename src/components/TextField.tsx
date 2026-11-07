import { useId, useState, type ComponentPropsWithRef } from 'react'
import alertCircleIcon from '../assets/icons/alert-circle.svg'
import eyeIcon from '../assets/icons/eye.svg'
import './TextField.css'

interface TextFieldProps extends ComponentPropsWithRef<'input'> {
  label: string
  /** 있으면 오류 상태로 표시하고 입력창 아래에 보여 줍니다. */
  error?: string
  /** 입력창 아래의 안내 문구. 오류가 있으면 오류 문구가 대신 보입니다. */
  helper?: string
}

/**
 * Figma Input Field (default / focus / error / filled).
 * type="password"이면 오른쪽에 비밀번호 표시 버튼(눈 아이콘)이 붙습니다.
 */
export function TextField({ label, error, helper, type, id, className, ...props }: TextFieldProps) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const errorId = `${inputId}-error`
  const helperId = `${inputId}-helper`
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
          aria-describedby={error ? errorId : helper ? helperId : undefined}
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
      {error ? (
        <p id={errorId} className="field__error">
          <img src={alertCircleIcon} alt="" width={14} height={14} />
          {error}
        </p>
      ) : (
        helper && (
          <p id={helperId} className="field__helper">
            {helper}
          </p>
        )
      )}
    </div>
  )
}
