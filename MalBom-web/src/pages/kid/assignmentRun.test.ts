import { beforeEach, describe, expect, it } from 'vitest'
import {
  currentStep,
  ensureRun,
  finishSet,
  hasMoreAfter,
  koreaDay,
  loadRun,
  newRun,
  recordSession,
  runStatus,
  saveRun,
  setComplete,
  stepTarget,
  type RunStep,
} from './assignmentRun.ts'

const assignment = { id: 'a-1', instruction: '천천히', unit: 'sentence', repetitionsPerDay: 1 }
const steps: RunStep[] = [
  { text: '하나', contentId: 'c-1' },
  { text: '둘', contentId: 'c-2' },
  { text: '셋', catalogKey: 'gul' },
]

beforeEach(() => {
  window.localStorage.clear()
})

describe('한국 날짜', () => {
  it('UTC로는 전날이어도 한국 시간 기준 날짜를 쓴다', () => {
    expect(koreaDay(new Date('2026-11-27T16:30:00.000Z'))).toBe('2026-11-28')
    expect(koreaDay(new Date('2026-11-27T14:59:00.000Z'))).toBe('2026-11-27')
  })
})

describe('연습 세션 기록', () => {
  it('세션을 마칠 때마다 다음 칸으로 넘어가고, 같은 세션은 두 번 세지 않는다', () => {
    let run = newRun(assignment, steps)
    expect(currentStep(run)?.text).toBe('하나')

    run = recordSession(run, 's-1')
    expect(run.done).toBe(1)
    expect(currentStep(run)?.text).toBe('둘')

    expect(recordSession(run, 's-1')).toBe(run)
    run = recordSession(run, 's-2')
    run = recordSession(run, 's-3')
    expect(setComplete(run)).toBe(true)
    expect(currentStep(run)).toBeNull()
  })

  it('이번 회차를 다 채운 뒤에 온 세션은 칸을 더 넘기지 않는다', () => {
    let run = newRun(assignment, steps.slice(0, 1))
    run = recordSession(run, 's-1')
    run = recordSession(run, 's-2')
    expect(run.done).toBe(1)
  })
})

describe('이어서 할 것이 더 있는지', () => {
  it('마지막 칸이 아니면 다음 칸이 있고, 마지막 칸이면 하루 횟수가 남았을 때만 있다', () => {
    const once = newRun(assignment, steps)
    expect(hasMoreAfter(once, 's-1')).toBe(true)
    expect(hasMoreAfter({ ...once, done: 2 }, 's-3')).toBe(false)

    const twice = newRun({ ...assignment, repetitionsPerDay: 2 }, steps)
    expect(hasMoreAfter({ ...twice, done: 2 }, 's-3')).toBe(true)
    expect(hasMoreAfter({ ...twice, set: 1, done: 2 }, 's-6')).toBe(false)
  })

  it('이미 센 세션이면 한 번 더 세지 않고 지금 진행으로 판단한다(마무리를 다시 누르는 경우)', () => {
    const run = { ...newRun(assignment, steps), done: 3, sessions: ['s-1', 's-2', 's-3'] }
    expect(hasMoreAfter(run, 's-3')).toBe(false)
  })
})

describe('회차 끝내기', () => {
  it('스티커를 받았으면 오늘 할 것을 끝낸 것이고, 아니면 하루 횟수를 채울 때까지 처음 칸부터 다시 한다', () => {
    const twice = { ...newRun({ ...assignment, repetitionsPerDay: 2 }, steps), done: 3 }

    const next = finishSet(twice, false)
    expect(next).toMatchObject({ set: 1, done: 0, finished: false })
    expect(finishSet({ ...next, done: 3 }, false).finished).toBe(true)
    expect(finishSet({ ...twice }, true).finished).toBe(true)
  })

  it('상태: 아직 안 함 · 하는 중 · 끝', () => {
    const run = newRun(assignment, steps)
    expect(runStatus(null)).toBe('new')
    expect(runStatus(run)).toBe('new')
    expect(runStatus({ ...run, done: 1 })).toBe('running')
    expect(runStatus({ ...run, set: 1 })).toBe('running')
    expect(runStatus({ ...run, finished: true })).toBe('done')
  })
})

describe('저장한 진행', () => {
  it('저장한 진행을 오늘 것만 불러온다', () => {
    saveRun('learner-1', { ...newRun(assignment, steps), done: 2 })
    expect(loadRun('learner-1', 'a-1')?.done).toBe(2)
    expect(loadRun('learner-2', 'a-1')).toBeNull()

    saveRun('learner-1', { ...newRun(assignment, steps, '2000-01-01'), done: 2 })
    expect(loadRun('learner-1', 'a-1')).toBeNull()
  })

  it('깨진 저장값은 없는 것으로 본다', () => {
    window.localStorage.setItem('malbom.kid.run.learner-1.a-1', '{"done":"x"}')
    expect(loadRun('learner-1', 'a-1')).toBeNull()
    window.localStorage.setItem('malbom.kid.run.learner-1.a-1', 'not json')
    expect(loadRun('learner-1', 'a-1')).toBeNull()
  })

  it('숙제 내용(문장)이 바뀌면 처음부터 다시 시작한다', () => {
    ensureRun('learner-1', assignment, steps)
    saveRun('learner-1', { ...loadRun('learner-1', 'a-1')!, done: 2 })
    expect(ensureRun('learner-1', assignment, steps).done).toBe(2)

    const changed = [steps[0], { text: '다른', contentId: 'c-9' }, steps[2]]
    expect(ensureRun('learner-1', assignment, changed).done).toBe(0)
  })

  it('하루 횟수가 바뀌어도 저장한 진행을 쓰지 않고 처음부터 다시 시작한다', () => {
    saveRun('learner-1', { ...newRun(assignment, steps), done: 2 })
    expect(ensureRun('learner-1', { ...assignment, repetitionsPerDay: 3 }, steps)).toMatchObject({
      done: 0,
      repetitions: 3,
    })
  })

  it('서버가 오늘 숙제 스티커를 받았다고 알려 주고 이 기기에 진행이 없으면 끝낸 것으로 본다', () => {
    expect(ensureRun('learner-1', assignment, steps, { serverSaysDone: true }).finished).toBe(true)
    // 이 기기에 진행이 있으면 그 진행을 따른다.
    saveRun('learner-2', { ...newRun(assignment, steps), done: 1 })
    expect(ensureRun('learner-2', assignment, steps, { serverSaysDone: true }).finished).toBe(false)
  })
})

describe('학습 지도로 가는 주소', () => {
  it('콘텐츠는 content로, 미리 정해 둔 단어는 key로 가고 숙제 번호를 함께 싣는다', () => {
    const run = newRun(assignment, steps)
    expect(stepTarget(run, steps[0]).to).toBe('/kid/practice?content=c-1&assignment=a-1')
    expect(stepTarget(run, steps[2]).to).toBe('/kid/practice?key=gul&assignment=a-1')
    expect(stepTarget(run, steps[0]).state).toMatchObject({
      instruction: '천천히',
      unit: 'sentence',
    })
  })
})
