import type { TaskView } from '../../api/types.ts'
import { PATHS } from '../../routes/paths.ts'

/**
 * 아이패드를 처음 쓰는지(first), 치료사가 시작 평가를 다시 지정했는지(reassess), 두 번째부터인지(returning).
 * 서버 기준(WAS): 평가 상태는 assigned(지정됨) · completed(마침) · canceled(해제)이고, 지정된 평가는 마치면 자동으로 끝납니다.
 * - 지정된 평가가 있고 마친 평가가 하나도 없으면 처음, 마친 평가가 있으면 재평가
 * - 지정된 평가가 없으면 마친 평가가 있을 때 두 번째부터, 평가를 한 번도 마치지 않았으면 처음(평가는 아직 지정되지 않음)
 */
export type KidStartState = 'first' | 'reassess' | 'returning'

export interface KidStart {
  state: KidStartState
  /** 지금 지정돼 있는 평가. 없으면 null */
  assessment: TaskView | null
}

export function decideKidStart(items: readonly TaskView[]): KidStart {
  const assessment = items.find((item) => item.status === 'assigned') ?? null
  const finishedBefore = items.some((item) => item.status === 'completed')
  if (assessment) return { state: finishedBefore ? 'reassess' : 'first', assessment }
  return { state: finishedBefore ? 'returning' : 'first', assessment: null }
}

/**
 * "누구예요?"에서 서아(아이)를 고른 뒤 갈 화면.
 * 처음이면 영상·음성 안내(12)를 한 번 보고, 지정된 평가가 있으면 시작 평가(13), 없으면 오늘의 학습(14)입니다.
 */
export function nextAfterWho(start: KidStart, noticeSeen: boolean): string {
  if (start.state === 'first' && !noticeSeen) return PATHS.kidNotice
  return start.assessment ? PATHS.kidAssessment : PATHS.kidHome
}

function noticeKey(learnerId: string) {
  return `malbom.kid.notice.${learnerId}`
}

function whoKey(learnerId: string) {
  return `malbom.kid.who.${learnerId}`
}

/** 브라우저 저장소를 못 쓰는 환경(사생활 보호 모드 등)에서도 화면은 동작해야 해서 모두 감쌉니다. */
export function readNoticeSeen(learnerId: string): boolean {
  try {
    return window.localStorage.getItem(noticeKey(learnerId)) === '1'
  } catch {
    return false
  }
}

export function markNoticeSeen(learnerId: string) {
  try {
    window.localStorage.setItem(noticeKey(learnerId), '1')
  } catch {
    // 저장하지 못하면 다음에 안내를 한 번 더 보여 줍니다.
  }
}

export type KidWho = 'child' | 'adult'

export function readLastWho(learnerId: string): KidWho {
  try {
    return window.localStorage.getItem(whoKey(learnerId)) === 'adult' ? 'adult' : 'child'
  } catch {
    return 'child'
  }
}

export function writeLastWho(learnerId: string, who: KidWho) {
  try {
    window.localStorage.setItem(whoKey(learnerId), who)
  } catch {
    // 마지막에 고른 사람은 기억하지 못해도 됩니다.
  }
}
