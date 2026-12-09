import { describe, expect, it } from 'vitest'
import type { TaskView } from '../api/types.ts'
import {
  activeAssignments,
  assignmentTitle,
  assignmentWordKeys,
  isActiveAssignment,
} from './assignments.ts'

const task = (extra: Partial<TaskView> = {}): TaskView => ({
  id: 'a1',
  learnerId: 'learner-1',
  kind: 'assignment',
  status: 'assigned',
  revision: 1,
  createdAt: '2026-11-20T00:00:00.000Z',
  ...extra,
})

describe('진행 중인 과제', () => {
  it('배정된 상태이고 마감일 전(마감 당일 포함)이면 진행 중이다', () => {
    expect(isActiveAssignment(task({ dueDate: '2026-11-28' }), '2026-11-28')).toBe(true)
    expect(isActiveAssignment(task({ dueDate: '2026-11-27' }), '2026-11-28')).toBe(false)
  })

  it('마감일이 없는 과제는 계속 진행 중이다', () => {
    expect(isActiveAssignment(task(), '2026-11-28')).toBe(true)
  })

  it('해제한 과제는 마감 전이어도 진행 중이 아니다', () => {
    const canceled = task({ status: 'canceled', dueDate: '2026-12-31' })
    expect(isActiveAssignment(canceled, '2026-11-28')).toBe(false)
  })

  it('목록에서 진행 중인 과제만 고른다', () => {
    const list = [
      task({ id: 'a1', dueDate: '2026-12-01' }),
      task({ id: 'a2', dueDate: '2026-11-01' }),
      task({ id: 'a3', status: 'canceled' }),
    ]
    expect(activeAssignments(list, '2026-11-28').map((item) => item.id)).toEqual(['a1'])
  })
})

describe('과제 이름과 단어 키', () => {
  it('기본 단어는 단어 이름으로, 서버 콘텐츠는 개수로 부른다', () => {
    expect(assignmentTitle(task({ catalogKeys: ['gungmul', 'ap'] }))).toBe('국물, 앞')
    expect(assignmentTitle(task({ contentIds: ['c1', 'c2'] }))).toBe('단어 2개')
    expect(assignmentTitle(task())).toBe('과제')
  })

  it('과제들에 담긴 단어 키를 한데 모은다', () => {
    const keys = assignmentWordKeys([
      task({ catalogKeys: ['gungmul'] }),
      task({ contentIds: ['c1'] }),
    ])
    expect([...keys].sort()).toEqual(['c1', 'gungmul'])
  })
})
