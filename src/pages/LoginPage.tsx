import { useNavigate } from 'react-router'
import { useAuth } from '../auth/useAuth.ts'
import { PagePlaceholder } from '../components/PagePlaceholder.tsx'
import { PATHS } from '../routes/paths.ts'

export function LoginPage() {
  const { signIn } = useAuth()
  const navigate = useNavigate()

  return (
    <>
      <PagePlaceholder screen="01" title="로그인" />
      {/* 보호 라우트 확인용 임시 버튼입니다. 실제 로그인 구현(#7)에서 제거합니다. */}
      {import.meta.env.DEV && (
        <button
          type="button"
          onClick={() => {
            signIn()
            navigate(PATHS.practice)
          }}
        >
          (개발용) 로그인 처리
        </button>
      )}
    </>
  )
}
