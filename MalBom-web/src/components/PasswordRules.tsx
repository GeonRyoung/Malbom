import checkSmallIcon from '../assets/icons/check-small.svg'
import './PasswordRules.css'

export interface PasswordRule {
  label: string
  met: boolean
}

/** Figma 비밀번호 규칙 체크리스트: 만족한 규칙은 초록 원에 체크, 아직이면 회색 원. */
export function PasswordRules({ rules }: { rules: PasswordRule[] }) {
  return (
    <ul className="password-rules" aria-label="비밀번호 규칙">
      {rules.map((rule) => (
        <li
          key={rule.label}
          className={
            rule.met ? 'password-rules__item password-rules__item--met' : 'password-rules__item'
          }
        >
          <span className="password-rules__mark" aria-hidden="true">
            {rule.met && <img src={checkSmallIcon} alt="" width={11} height={11} />}
          </span>
          {rule.label}
          <span className="password-rules__sr-only">{rule.met ? ' (충족)' : ' (미충족)'}</span>
        </li>
      ))}
    </ul>
  )
}
