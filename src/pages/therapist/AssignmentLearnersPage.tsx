import { Link } from 'react-router'
import { listInstitutionLearners } from '../../api/institution.ts'
import { Button } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useInstitution } from '../../roles/useInstitution.ts'
import { therapistAssignmentPath } from '../../routes/paths.ts'
import { learnerStageLabel, learnerTypeLabel } from '../../utils/learner.ts'
import { NoInstitution } from './NoInstitution.tsx'
import './AssignmentLearnersPage.css'

/**
 * 과제 메뉴: 과제를 배정할 이용자를 고르는 목록입니다. 시안(05)은 이용자 한 명의 배정 화면이라서,
 * 메뉴로 들어왔을 때 먼저 이용자를 고르게 합니다. 이용 중인 이용자만 과제를 받을 수 있습니다.
 */
export function AssignmentLearnersPage() {
  const institution = useInstitution()
  if (!institution) return <NoInstitution />
  return <LearnerPicker institutionId={institution.institutionId} />
}

function LearnerPicker({ institutionId }: { institutionId: string }) {
  const { load, reload } = useLoad(
    async (signal) =>
      (await listInstitutionLearners(institutionId, {}, signal)).filter(
        (learner) => learner.status === 'active',
      ),
    [institutionId],
  )

  return (
    <div className="assign-pick">
      <header className="assign-pick__top">
        <h1 className="assign-pick__title">과제 배정</h1>
        <p className="assign-pick__sub">과제를 배정할 이용자를 골라 주세요.</p>
      </header>

      {load.status === 'loading' && <LoadingState />}
      {load.status === 'error' && (
        <ErrorState
          type="block"
          title="이용자 목록을 불러오지 못했어요"
          description="네트워크 연결을 확인한 뒤 다시 시도해 주세요."
          actions={<Button onClick={reload}>다시 불러오기</Button>}
        />
      )}
      {load.status === 'ready' &&
        (load.data.length === 0 ? (
          <EmptyState
            title="과제를 배정할 수 있는 이용자가 없어요"
            description="이용 중인 이용자에게만 과제를 배정할 수 있어요. 초대한 보호자가 가입하면 이곳에 나타나요."
          />
        ) : (
          <ul className="assign-pick__list">
            {load.data.map((learner) => (
              <li key={learner.learnerId}>
                <Link to={therapistAssignmentPath(learner.learnerId)} className="assign-pick__item">
                  <span className="assign-pick__name">{learner.alias}</span>
                  <span className="assign-pick__meta">
                    {learnerTypeLabel(learner)} · {learnerStageLabel(learner)} 단계
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ))}
    </div>
  )
}
