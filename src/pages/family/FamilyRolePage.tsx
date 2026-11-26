import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '../../auth/useAuth.ts'
import { Button } from '../../components/Button.tsx'
import { useRole } from '../../roles/useRole.ts'
import { PATHS } from '../../routes/paths.ts'
import {
  readLastFamilyRole,
  saveLastFamilyRole,
  type FamilyRole,
} from '../../utils/familyInvite.ts'
import './Family.css'

const CHOICES: ReadonlyArray<{
  role: FamilyRole
  title: string
  description: string
  note?: string
}> = [
  {
    role: 'parent',
    title: '부모예요',
    description: '아이의 학습 통계·단계, 치료사 피드백을 봐요.',
  },
  {
    role: 'child',
    title: '아이예요',
    description: '아이는 아이패드에서 연습해요. 이 휴대폰에서는 연습하지 않아요.',
    note: '아이패드를 추천해요',
  },
]

/**
 * Figma 10 · 누가 쓰나요?: 가족 계정으로 로그인한 뒤 부모인지 아이인지 고릅니다. 마지막에 고른 사람은 이 기기에 기억합니다.
 * 부모는 부모 홈으로 가고, 아이는 이 휴대폰에서 연습하지 않으므로 아이패드 사용 안내를 보여 줍니다
 * (아이패드 연결 자체는 부모 설정의 기기 연결에서 이어서 만듭니다).
 */
export function FamilyRolePage() {
  const { user } = useAuth()
  const { setRole } = useRole()
  const navigate = useNavigate()
  const last = user ? readLastFamilyRole(user.id) : null
  const [guide, setGuide] = useState(false)

  function choose(role: FamilyRole) {
    if (user) saveLastFamilyRole(user.id, role)
    if (role === 'parent') {
      setRole('parent')
      navigate(PATHS.parentHome, { replace: true })
    } else {
      setGuide(true)
    }
  }

  if (guide) {
    return (
      <>
        <h1 className="family__title">아이는 아이패드에서 연습해요</h1>
        <p className="family__lead">
          이 휴대폰에서는 아이가 연습하지 않아요. 아이패드를 이렇게 연결해 주세요.
        </p>
        <ol className="family__steps">
          <li>아이패드에서 말봄을 열어요.</li>
          <li>화면에 나온 연결 코드를 확인해요.</li>
          <li>이 휴대폰의 부모 화면에서 연결을 승인해요.</li>
        </ol>
        <div className="family__actions family__actions--bottom">
          <Button fullWidth onClick={() => choose('parent')}>
            부모 화면으로 가기
          </Button>
          <Button variant="secondary" fullWidth onClick={() => setGuide(false)}>
            다시 고르기
          </Button>
        </div>
      </>
    )
  }

  return (
    <>
      <h1 className="family__title">누가 쓰나요?</h1>
      <p className="family__lead">가족 계정으로 로그인했어요. 한 가지를 골라 주세요.</p>

      <div className="family__choices">
        {CHOICES.map((choice) => (
          <button
            key={choice.role}
            type="button"
            className={
              last === choice.role ? 'family__choice family__choice--last' : 'family__choice'
            }
            onClick={() => choose(choice.role)}
          >
            <span className="family__choice-icon" aria-hidden="true">
              {choice.role === 'parent' ? '👪' : '★'}
            </span>
            <span className="family__choice-text">
              <span className="family__choice-title">{choice.title}</span>
              <span className="family__hint">{choice.description}</span>
              {choice.note && <span className="family__tag">{choice.note}</span>}
            </span>
            <span aria-hidden="true">›</span>
          </button>
        ))}
      </div>

      {last && (
        <p className="family__hint family__hint--center family__foot">
          지난번에 고른 사람: {last === 'parent' ? '부모' : '아이'} · 로그아웃은 설정에서 할 수
          있어요
        </p>
      )}
    </>
  )
}
