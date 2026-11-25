import './Switch.css'

interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  /** 스위치가 켜고 끄는 것의 이름. 스크린리더가 읽습니다. 예: "보호자 앱에 결과 공유" */
  label: string
  disabled?: boolean
}

/**
 * 켜고 끄는 스위치(Figma Toggle). 켜짐은 색과 손잡이 위치로, 스크린리더에는 aria-checked로 알립니다.
 */
export function Switch({ checked, onChange, label, disabled }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={checked ? 'switch switch--on' : 'switch'}
      onClick={() => onChange(!checked)}
    >
      <span className="switch__thumb" aria-hidden="true" />
    </button>
  )
}
