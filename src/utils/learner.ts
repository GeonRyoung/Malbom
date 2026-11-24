import type { OrgLearner } from '../api/types.ts'

/**
 * 이용자 목록에 쓰는 문구. 계약(WAS 0.4.0 초안)이 단계·단위·상태를 문자열로만 정의해서,
 * 서버 코드에 있는 값(stage 4가지, unit 4가지, status invited·active·archived)을 화면 문구로 옮깁니다.
 * 모르는 값은 서버가 준 글자를 그대로 보여 줍니다.
 */

const STAGES: Record<string, string> = {
  establishment: '확립',
  stabilization: '안정화',
  transfer: '전이',
  maintenance: '유지',
}

const UNITS: Record<string, string> = {
  syllable: '음절',
  word: '단어',
  phrase: '구',
  sentence: '문장',
}

const TYPES: Record<string, string> = { child: '아동', adult: '성인' }

export type LearnerTone = 'ok' | 'weak' | 'neutral'

const STATUSES: Record<string, { label: string; tone: LearnerTone }> = {
  active: { label: '이용 중', tone: 'ok' },
  invited: { label: '초대 중', tone: 'weak' },
  archived: { label: '보관됨', tone: 'neutral' },
}

export function learnerTypeLabel(learner: OrgLearner): string {
  return TYPES[learner.learnerType] ?? learner.learnerType
}

/** 현재 단계: "안정화 · 단어"처럼 단계와 단위를 함께. 아직 정해지지 않았으면 "-" */
export function learnerStageLabel(learner: OrgLearner): string {
  const { stage, unit } = learner.learningPlan
  const parts = [stage && (STAGES[stage] ?? stage), unit && (UNITS[unit] ?? unit)].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : '-'
}

export function learnerStatus(learner: OrgLearner): { label: string; tone: LearnerTone } {
  return STATUSES[learner.status] ?? { label: learner.status, tone: 'neutral' }
}
