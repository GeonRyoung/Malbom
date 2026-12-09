import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { OrgLearner } from '../../api/types.ts'
import {
  PATHS,
  therapistAssignmentPath,
  therapistResultPath,
  therapistUserPath,
} from '../../routes/paths.ts'
import { learnerStageLabel, learnerTypeLabel } from '../../utils/learner.ts'
import './LearnerHeader.css'

export type LearnerSection = 'overview' | 'assignments' | 'results'

interface LearnerHeaderProps {
  learner: OrgLearner
  /** 탭을 보여 줄 때 지금 보고 있는 탭. 탭이 없는 이용자(초대 중 등)는 비웁니다. */
  current?: LearnerSection
  /** 이름 줄 오른쪽에 놓는 버튼 */
  actions?: ReactNode
}

/**
 * 이용자 한 명의 화면(개요·과제·결과·피드백) 맨 위. 누구의 화면인지(이름·구분·단계)를 크게 보여 주고,
 * 그 아래 탭으로 같은 이용자의 다른 화면을 오갑니다. 한 번 고른 이용자를 그대로 두므로 다시 고르지 않습니다.
 * 다른 이용자를 보려면 왼쪽 위 "이용자 목록"으로 돌아갑니다.
 */
export function LearnerHeader({ learner, current, actions }: LearnerHeaderProps) {
  const tabs = [
    { section: 'overview', label: '개요', to: therapistUserPath(learner.learnerId) },
    { section: 'assignments', label: '과제', to: therapistAssignmentPath(learner.learnerId) },
    { section: 'results', label: '결과·피드백', to: therapistResultPath(learner.learnerId) },
  ] as const

  return (
    <header className="learner-head">
      <Link to={PATHS.therapistUsers} className="learner-head__back therapist-link">
        ← 이용자 목록
      </Link>
      <div className="learner-head__row">
        <span className="learner-head__avatar" aria-hidden="true">
          {[...learner.alias][0]}
        </span>
        <div className="learner-head__id">
          <h1 className="learner-head__name">{learner.alias}</h1>
          <p className="learner-head__chips">
            <span className="learner-head__chip">{learnerTypeLabel(learner)}</span>
            <span className="learner-head__chip">{learnerStageLabel(learner)} 단계</span>
          </p>
        </div>
        {actions && <div className="learner-head__actions">{actions}</div>}
      </div>
      {current && (
        <nav className="learner-head__tabs" aria-label="이용자 정보">
          {tabs.map((tab) =>
            tab.section === current ? (
              <span
                key={tab.section}
                className="learner-head__tab learner-head__tab--current"
                aria-current="page"
              >
                {tab.label}
              </span>
            ) : (
              <Link key={tab.section} to={tab.to} className="learner-head__tab">
                {tab.label}
              </Link>
            ),
          )}
        </nav>
      )}
    </header>
  )
}
