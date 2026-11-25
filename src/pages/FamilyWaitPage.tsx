import { Navigate } from 'react-router'
import { useAuth } from '../auth/useAuth'
import { Button } from '../components/Button'
import { useRole } from '../roles/useRole'
import { PATHS } from '../routes/paths'
import './Connection.css'

export function FamilyWaitPage() {
  const { user, signOut } = useAuth()
  const { role } = useRole()
  if (role) return <Navigate to={PATHS.home} replace />
  return (
    <section className="connection">
      <h1>가족 초대를 확인해 주세요</h1>
      <p>{user?.email} 계정으로 로그인했어요. 치료사가 보낸 초대 메일을 열고 가족 초대를 수락해 주세요.</p>
      <Button variant="secondary" onClick={() => void signOut()}>다른 계정으로 로그인</Button>
    </section>
  )
}
