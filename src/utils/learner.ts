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
  deletion_requested: { label: '삭제 요청 중', tone: 'weak' },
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

/** 학습 단계·단위 선택지(서버 값과 화면 문구). 단위는 안정화 단계에서 고릅니다. */
export const STAGE_OPTIONS = [
  { value: 'establishment', label: '확립' },
  { value: 'stabilization', label: '안정화' },
  { value: 'transfer', label: '전이' },
  { value: 'maintenance', label: '유지' },
] as const

export const UNIT_OPTIONS = [
  { value: 'syllable', label: '음절' },
  { value: 'word', label: '단어' },
  { value: 'phrase', label: '구' },
  { value: 'sentence', label: '문장' },
] as const

/** 초대 메일의 발송 상태(서버 코드 기준: pending · retry · sent · failed) */
export function deliveryLabel(deliveryStatus: string): string {
  const labels: Record<string, string> = {
    pending: '메일을 보내는 중이에요',
    retry: '메일을 다시 보내는 중이에요',
    sent: '메일을 보냈어요',
    failed: '메일을 보내지 못했어요',
  }
  return labels[deliveryStatus] ?? '메일 발송 상태를 확인하는 중이에요'
}

/** 초대의 진행 상태(서버 값: pending · expired · accepted · canceled) */
export function invitationStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    pending: '응답을 기다리고 있어요',
    expired: '초대가 만료됐어요',
    accepted: '초대를 수락했어요',
    canceled: '초대를 취소했어요',
  }
  return labels[status] ?? status
}
