import type { Feedback } from '../api/types.ts'

/**
 * 서버는 피드백을 읽었는지 알려 주지 않아서, 이 브라우저에서 마지막으로 본 피드백의 시각을 기억해
 * "새 피드백"을 가립니다. 피드백 화면이 열릴 때 기록하고, 홈은 읽기만 합니다.
 */
const seenKey = (learnerId: string) => `malbom:feedback-seen:${learnerId}`

export function readSeen(learnerId: string): string | null {
  try {
    return localStorage.getItem(seenKey(learnerId))
  } catch {
    return null
  }
}

export function writeSeen(learnerId: string, publishedAt: string) {
  try {
    localStorage.setItem(seenKey(learnerId), publishedAt)
  } catch {
    // 저장할 수 없어도 화면은 그대로 보여 줍니다.
  }
}

export type PublishedFeedback = Feedback & { publishedAt: string }

/** 보낸 것만 최신순으로(서버가 이미 정렬하지만 화면에서 한 번 더 확인합니다). */
export function published(items: Feedback[]): PublishedFeedback[] {
  return items
    .filter((item): item is PublishedFeedback => item.publishedAt !== null)
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
}

/** 마지막으로 본 시각보다 새로 온 것. 한 번도 안 봤다면 가장 최근 한 건만 새 것으로 봅니다. */
export function isNewFeedback(
  item: PublishedFeedback,
  latest: PublishedFeedback,
  seenAt: string | null,
): boolean {
  return seenAt === null ? item === latest : Date.parse(item.publishedAt) > Date.parse(seenAt)
}
