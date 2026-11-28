import type { TaskView } from '../api/types.ts'
import words from '../pages/practice/words.json'

const WORD_TEXT = new Map(words.map((word) => [word.id, word.text]))

/**
 * 지금 이용자의 "오늘의 학습"에 나타나는 과제인지. 해제한 과제와 마감일이 지난 과제는 아닙니다.
 * 서버는 마감일까지 과제를 계속 내려 주므로(끝낸 과제도), 마감 전이면 진행 중으로 봅니다.
 */
export function isActiveAssignment(task: TaskView, today: string): boolean {
  return task.status === 'assigned' && (!task.dueDate || task.dueDate >= today)
}

export function activeAssignments(tasks: TaskView[], today: string): TaskView[] {
  return tasks.filter((task) => isActiveAssignment(task, today))
}

/** 과제에 담긴 단어를 쉼표로 이은 이름. 서버 콘텐츠로 배정한 과제는 개수만 압니다. */
export function assignmentTitle(task: TaskView): string {
  const catalog = (task.catalogKeys ?? []).map((key) => WORD_TEXT.get(key) ?? key)
  if (catalog.length > 0) return catalog.join(', ')
  const count = task.contentIds?.length ?? 0
  return count > 0 ? `단어 ${count}개` : '과제'
}

/** 과제에 담긴 단어 번호(서버 콘텐츠 번호와 기본 단어 키). 새로 고른 단어가 겹치는지 볼 때 씁니다. */
export function assignmentWordKeys(tasks: TaskView[]): Set<string> {
  return new Set(tasks.flatMap((task) => [...(task.catalogKeys ?? []), ...(task.contentIds ?? [])]))
}
