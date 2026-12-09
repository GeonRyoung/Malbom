import { useAuth } from '../auth/useAuth.ts'
import { ROLE_LABELS, ROLES } from './roles.ts'
import { useRole } from './useRole.ts'
import './DevRoleSwitcher.css'

/**
 * 개발 서버에서만 보이는 역할 미리보기. 백엔드에 역할이 생기기 전(#56)에 치료사·부모·아이 화면을
 * 번갈아 확인하는 용도이며 운영 빌드에는 들어가지 않습니다(main.tsx에서 지연 로딩).
 */
export function DevRoleSwitcher() {
  const { isAuthenticated } = useAuth()
  const { role, setRole } = useRole()
  if (!isAuthenticated) return null

  return (
    <div className="dev-role" role="group" aria-label="역할 미리보기(개발용)">
      <span className="dev-role__label">역할 (개발용)</span>
      {ROLES.map((item) => (
        <button
          key={item}
          type="button"
          className={item === role ? 'dev-role__button dev-role__button--on' : 'dev-role__button'}
          aria-pressed={item === role}
          onClick={() => setRole(item)}
        >
          {ROLE_LABELS[item]}
        </button>
      ))}
    </div>
  )
}
