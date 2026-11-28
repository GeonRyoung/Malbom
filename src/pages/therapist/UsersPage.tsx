import { useState } from 'react'
import { Button } from '../../components/Button.tsx'
import { useInstitution } from '../../roles/useInstitution.ts'
import { InviteDialog } from './InviteDialog.tsx'
import { LearnerTable } from './LearnerTable.tsx'
import { NoInstitution } from './NoInstitution.tsx'
import './UsersPage.css'

/**
 * 이용자 메뉴(시안 03·04의 목록 자리): 내가 담당하는 이용자 표와 초대 창.
 * 시안에는 따로 목록 화면이 없어서 대시보드의 이용자 표를 쓰고, 이름을 누르면 이용자 상세(04)로 갑니다.
 * 과제 배정·결과·피드백은 이용자를 따로 고르는 메뉴 없이, 이 표의 행에서 바로 들어갑니다.
 */
export function UsersPage() {
  const institution = useInstitution()
  const [inviteOpen, setInviteOpen] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  if (!institution) return <NoInstitution />

  return (
    <div className="users">
      <header className="users__top">
        <div>
          <h1 className="users__title">이용자</h1>
          <p className="users__sub">내가 담당하는 이용자</p>
        </div>
        <Button size="md" onClick={() => setInviteOpen(true)}>
          이용자 초대
        </Button>
      </header>

      <LearnerTable institutionId={institution.institutionId} reloadKey={reloadKey} shortcuts />

      <InviteDialog
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        institutionId={institution.institutionId}
        onInvited={() => setReloadKey((count) => count + 1)}
      />
    </div>
  )
}
