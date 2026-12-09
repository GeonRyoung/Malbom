import { getContent } from '../../api/content.ts'
import { getKidToday, type KidAssignment } from '../../api/kid.ts'
import type { PracticeSessionContent } from '../../api/types.ts'
import { kidGuidePath, catalogWord } from './kidWords.ts'

/**
 * 치료사 숙제 한 건을 "한 가지 흐름"으로 끝까지 이어 하기 위한 진행.
 *
 * 서버의 규칙(MalBom-was `POST /assignments/{id}/completions`):
 * - 숙제 안의 모든 문장(단어)을 오늘 한 번씩 마쳐야 한 회차가 됩니다. 일부만 마치고 완료를 보내면 409(ASSIGNMENT_NOT_DUE)입니다.
 * - 스티커는 하루 횟수(`repetitionsPerDay`)를 모두 채운 회차에서만 나옵니다(앞 회차의 응답은 stickerDelta 0).
 * - `/today`는 끝낸 숙제도 마감일까지 계속 돌려줍니다. 끝냈는지는 서버가 알려 주지 않아서 이 기기에 저장한 진행으로 압니다.
 * 그래서 아이는 문장을 차례로 끝까지 하고, 마지막 문장을 마친 뒤에만 서버에 완료를 보냅니다.
 */

/** 숙제의 한 칸(문장 또는 단어) */
export interface RunStep {
  /** 카드와 진행 표시에 보여 줄 글자 */
  text: string
  /** 서버 콘텐츠로 배정했을 때의 콘텐츠 번호 */
  contentId?: string
  /** 미리 정해 둔 단어 목록의 키 */
  catalogKey?: string
  /** 서버가 숙제에 담아 준 콘텐츠 스냅샷(서버에서 다시 읽지 못해도 열 수 있게 가져갑니다). */
  material?: PracticeSessionContent
}

export interface AssignmentRun {
  assignmentId: string
  /** 한국 날짜(YYYY-MM-DD). 날짜가 바뀌면 새로 시작합니다. */
  day: string
  steps: RunStep[]
  /** 하루에 몇 번(회차) 할지 */
  repetitions: number
  instruction: string | null
  unit: string | null
  /** 지금 몇 번째 회차인지(0부터). 마친 회차 수와 같습니다. */
  set: number
  /** 이번 회차에서 마친 칸 수. 다음에 할 칸의 순서와 같습니다. */
  done: number
  /** 이미 센 연습 세션 번호(같은 세션을 두 번 세지 않게 합니다). */
  sessions: string[]
  /** 오늘 할 회차를 모두 마쳤는지 */
  finished: boolean
  /** 서버가 이 회차를 인정하지 않아 한 번 처음 문장부터 다시 하게 했는지(같은 일이 반복되지 않게 한 번만 합니다). */
  resynced?: boolean
}

/** 한국 시간 기준 오늘(서버가 하루를 나누는 기준과 같습니다). */
export function koreaDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(now)
}

export function stepKey(step: RunStep): string {
  return step.contentId ?? step.catalogKey ?? step.text
}

function storageKey(learnerId: string, assignmentId: string) {
  return `malbom.kid.run.${learnerId}.${assignmentId}`
}

function isRun(value: unknown): value is AssignmentRun {
  if (typeof value !== 'object' || value === null) return false
  const run = value as Record<string, unknown>
  return (
    typeof run.assignmentId === 'string' &&
    typeof run.day === 'string' &&
    Array.isArray(run.steps) &&
    run.steps.length > 0 &&
    typeof run.repetitions === 'number' &&
    typeof run.set === 'number' &&
    typeof run.done === 'number' &&
    Array.isArray(run.sessions) &&
    typeof run.finished === 'boolean'
  )
}

/** 브라우저 저장소를 못 쓰는 환경에서는 진행을 기억하지 못하고, 숙제를 처음 칸부터 다시 보여 줍니다. */
export function loadRun(learnerId: string, assignmentId: string, day = koreaDay()) {
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(storageKey(learnerId, assignmentId)) ?? 'null',
    )
    return isRun(parsed) && parsed.day === day ? parsed : null
  } catch {
    return null
  }
}

export function saveRun(learnerId: string, run: AssignmentRun) {
  try {
    window.localStorage.setItem(storageKey(learnerId, run.assignmentId), JSON.stringify(run))
  } catch {
    // 저장하지 못하면 이번 화면에서만 이어지고, 다시 열면 처음 칸부터 시작합니다.
  }
}

export function newRun(
  assignment: Pick<KidAssignment, 'id' | 'instruction' | 'unit' | 'repetitionsPerDay'>,
  steps: RunStep[],
  day = koreaDay(),
): AssignmentRun {
  return {
    assignmentId: assignment.id,
    day,
    steps,
    repetitions: Math.max(1, assignment.repetitionsPerDay ?? 1),
    instruction: assignment.instruction,
    unit: assignment.unit,
    set: 0,
    done: 0,
    sessions: [],
    finished: false,
  }
}

/**
 * 오늘의 진행을 불러오고, 없거나 숙제 내용이 바뀌었으면 새로 만듭니다.
 * 서버가 "오늘 숙제 스티커를 이미 받았다"고 알려 주고 이 기기에 진행이 없으면(저장소가 지워진 경우 등)
 * 숙제가 하나뿐일 때에 한해 끝낸 것으로 봅니다.
 */
export function ensureRun(
  learnerId: string,
  assignment: Pick<KidAssignment, 'id' | 'instruction' | 'unit' | 'repetitionsPerDay'>,
  steps: RunStep[],
  options: { serverSaysDone?: boolean } = {},
): AssignmentRun {
  const saved = loadRun(learnerId, assignment.id)
  const fresh = newRun(assignment, steps)
  // 치료사가 문장이나 하루 횟수를 바꿨으면 저장한 진행은 맞지 않으니 처음부터 다시 시작합니다.
  const same =
    saved !== null &&
    saved.repetitions === fresh.repetitions &&
    saved.steps.length === steps.length &&
    saved.steps.every((step, index) => stepKey(step) === stepKey(steps[index]))
  if (saved && same) return { ...saved, instruction: fresh.instruction, unit: fresh.unit }
  const run = fresh
  if (options.serverSaysDone) run.finished = true
  saveRun(learnerId, run)
  return run
}

/** 지금 할 칸. 오늘 할 것을 모두 마쳤으면 null */
export function currentStep(run: AssignmentRun): RunStep | null {
  return run.finished ? null : (run.steps[run.done] ?? null)
}

/** 이번 회차의 칸을 모두 마쳤는지 */
export function setComplete(run: AssignmentRun): boolean {
  return run.done >= run.steps.length
}

/**
 * 이 연습(세션)을 마친 뒤 이어서 할 칸이 더 있는지(같은 회차의 다음 칸 또는 다음 회차).
 * 이미 센 세션이면(마무리를 보내다 실패해 다시 누르는 경우) 한 번 더 세지 않고 지금 진행으로 판단합니다.
 */
export function hasMoreAfter(run: AssignmentRun, sessionId: string): boolean {
  const doneAfter = run.sessions.includes(sessionId) ? run.done : run.done + 1
  return doneAfter < run.steps.length || run.set + 1 < run.repetitions
}

/** 연습 세션 하나를 마쳤다고 기록합니다. 이미 센 세션이면 그대로 돌려줍니다. */
export function recordSession(run: AssignmentRun, sessionId: string): AssignmentRun {
  if (run.sessions.includes(sessionId) || run.finished || setComplete(run)) {
    return run.sessions.includes(sessionId)
      ? run
      : { ...run, sessions: [...run.sessions, sessionId] }
  }
  return { ...run, done: run.done + 1, sessions: [...run.sessions, sessionId] }
}

/**
 * 한 회차를 서버에 완료로 보낸 뒤 호출합니다. 스티커를 받았거나 하루 횟수를 채웠으면 오늘 할 일을 끝낸 것입니다.
 */
export function finishSet(run: AssignmentRun, rewarded: boolean): AssignmentRun {
  const set = run.set + 1
  return { ...run, set, done: 0, finished: rewarded || set >= run.repetitions }
}

/**
 * 서버가 "아직 한 회차를 채우지 않았다"고 해서 이 회차를 처음 문장부터 다시 하게 합니다.
 * 이 기기가 센 진행과 서버가 센 진행이 어긋난 경우를 바로잡기 위한 것으로, 하루 한 번만 합니다.
 */
export function resyncSet(run: AssignmentRun): AssignmentRun {
  return { ...run, done: 0, sessions: [], resynced: true }
}

export function runStatus(run: AssignmentRun | null): 'new' | 'running' | 'done' {
  if (!run) return 'new'
  if (run.finished) return 'done'
  return run.set > 0 || run.done > 0 ? 'running' : 'new'
}

/** 학습 지도(15)로 가는 주소와 화면 상태. 단어를 주소에 담아 새로고침해도 이어집니다. */
export function stepTarget(
  run: Pick<AssignmentRun, 'assignmentId' | 'instruction' | 'unit'>,
  step: RunStep,
): {
  to: string
  state: { material?: PracticeSessionContent; instruction: unknown; unit: unknown }
} {
  const target = step.contentId
    ? { content: step.contentId }
    : { key: step.catalogKey ?? step.text }
  return {
    to: kidGuidePath(target, run.assignmentId),
    state: { material: step.material, instruction: run.instruction, unit: run.unit },
  }
}

/** 지금 가야 할 학습 지도 화면. 오늘 할 것을 모두 마쳤으면 null */
export function currentTarget(run: AssignmentRun) {
  const step = currentStep(run)
  return step ? stepTarget(run, step) : null
}

/**
 * 숙제를 칸으로 나눕니다. 서버가 콘텐츠로 담아 준 것(materials)을 먼저, 없으면 미리 정해 둔 단어(catalogKeys), 그다음 콘텐츠 번호(contentIds) 순서입니다.
 * 콘텐츠 번호만 있으면 글자를 서버에서 가져옵니다.
 */
export async function assignmentSteps(
  assignment: KidAssignment,
  signal?: AbortSignal,
): Promise<RunStep[]> {
  if (assignment.materials.length > 0) {
    return assignment.materials.map((material) => ({
      text: material.practiceText,
      contentId: material.contentId,
      material,
    }))
  }
  const catalog = assignment.catalogKeys.flatMap((key) => {
    const word = catalogWord(key)
    return word ? [{ text: word.text, catalogKey: word.id }] : []
  })
  if (catalog.length > 0) return catalog
  if (assignment.contentIds.length > 0) {
    const contents = await Promise.all(
      assignment.contentIds.map((id) => getContent(id, signal).catch(() => null)),
    )
    return contents.flatMap((content) =>
      content ? [{ text: content.practiceText, contentId: content.id }] : [],
    )
  }
  return []
}

/**
 * 이 숙제 다음에 할 숙제(아직 끝내지 않은 첫 숙제)로 가는 목적지. 없으면 null.
 * 오늘의 숙제를 읽지 못하면 이어 주지 못하고 null입니다(아이는 홈에서 이어서 합니다).
 */
export async function nextAssignmentTarget(learnerId: string, afterAssignmentId: string) {
  try {
    const today = await getKidToday(learnerId)
    for (const assignment of today.assignments) {
      if (assignment.id === afterAssignmentId) continue
      const saved = loadRun(learnerId, assignment.id)
      if (saved?.finished) continue
      const steps = saved?.steps ?? (await assignmentSteps(assignment))
      if (steps.length === 0) continue
      const run = saved ?? ensureRun(learnerId, assignment, steps)
      const target = currentTarget(run)
      if (target) return target
    }
  } catch {
    // 이어 주지 못해도 아이는 홈에서 다음 숙제를 할 수 있습니다.
  }
  return null
}
