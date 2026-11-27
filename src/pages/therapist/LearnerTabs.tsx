import { Link } from 'react-router'
import {
  PATHS,
  therapistAssignmentPath,
  therapistResultPath,
  therapistUserPath,
} from '../../routes/paths.ts'
import './LearnerTabs.css'

export type LearnerSection = 'overview' | 'assignments' | 'results'

const SWITCH_TO = {
  assignments: PATHS.therapistAssignments,
  results: PATHS.therapistResults,
} as const

/**
 * 이용자 한 명의 화면(개요·과제·결과·피드백)을 오가는 탭. 한 번 고른 이용자를 그대로 두고 탭만 바꾸므로
 * 과제를 배정하다가 결과를 볼 때 이용자를 다시 고르지 않습니다. 다른 이용자를 보려면 "이용자 바꾸기"를 씁니다.
 */
export function LearnerTabs({
  learnerId,
  current,
}: {
  learnerId: string
  current: LearnerSection
}) {
  const tabs = [
    { section: 'overview', label: '개요', to: therapistUserPath(learnerId) },
    { section: 'assignments', label: '과제', to: therapistAssignmentPath(learnerId) },
    { section: 'results', label: '결과·피드백', to: therapistResultPath(learnerId) },
  ] as const

  return (
    <div className="learner-tabs">
      <nav className="learner-tabs__list" aria-label="이용자 정보">
        {tabs.map((tab) =>
          tab.section === current ? (
            <span
              key={tab.section}
              className="learner-tabs__tab learner-tabs__tab--current"
              aria-current="page"
            >
              {tab.label}
            </span>
          ) : (
            <Link key={tab.section} to={tab.to} className="learner-tabs__tab">
              {tab.label}
            </Link>
          ),
        )}
      </nav>
      {current !== 'overview' && (
        <Link to={SWITCH_TO[current]} className="learner-tabs__switch">
          이용자 바꾸기
        </Link>
      )}
    </div>
  )
}
