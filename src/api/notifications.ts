import { apiRequest } from './client.ts'
import { isRecord } from './guards.ts'

/**
 * 보호자의 알림 한 건(GET /me/notifications의 항목).
 * 서버가 알림을 직접 만들고(선물 요청·스티커 목표 달성·구매 기록은 모두 type "gift", 연습 안 한 날은 "inactivity"),
 * 어떤 일인지는 알려 주지 않아서 종류(type)와 어느 이용자의 알림인지만 압니다.
 */
export interface Notice {
  notificationId: string
  learnerId: string
  type: string
  createdAt: string
  /** 읽은 시각. 아직 안 읽었으면 null */
  readAt: string | null
}

export interface NoticeList {
  unreadCount: number
  items: Notice[]
}

function isNotice(value: unknown): value is Notice {
  return (
    isRecord(value) &&
    typeof value.notificationId === 'string' &&
    typeof value.learnerId === 'string' &&
    typeof value.type === 'string' &&
    typeof value.createdAt === 'string' &&
    (value.readAt === null || typeof value.readAt === 'string')
  )
}

function isNoticeList(value: unknown): value is NoticeList {
  return (
    isRecord(value) &&
    typeof value.unreadCount === 'number' &&
    Array.isArray(value.items) &&
    value.items.every(isNotice)
  )
}

/** 내 알림 목록(최신순). 안 읽은 것만, 또는 한 종류만 볼 수 있습니다. */
export function listNotices(
  query: { unread?: boolean; type?: string } = {},
  signal?: AbortSignal,
): Promise<NoticeList> {
  const params = new URLSearchParams()
  if (query.unread) params.set('unread', 'true')
  if (query.type) params.set('type', query.type)
  const suffix = params.size ? `?${params}` : ''
  return apiRequest(`/me/notifications${suffix}`, { signal, validate: isNoticeList })
}

/** 알림을 읽음으로 바꿉니다. 이미 읽은 알림이면 처음 읽은 시각을 그대로 돌려줍니다. */
export function markNoticeRead(notificationId: string): Promise<{ readAt: string }> {
  return apiRequest(`/me/notifications/${encodeURIComponent(notificationId)}`, {
    method: 'PATCH',
    body: { read: true },
    validate: (value): value is { readAt: string } =>
      isRecord(value) && typeof value.readAt === 'string',
  })
}

/** 안 읽은 알림 중 이 이용자의 선물 알림 */
export async function listUnreadGiftNotices(
  learnerId: string,
  signal?: AbortSignal,
): Promise<Notice[]> {
  const { items } = await listNotices({ unread: true, type: 'gift' }, signal)
  return items.filter((item) => item.learnerId === learnerId)
}

/**
 * 이 이용자의 선물 알림을 모두 읽음으로 바꿉니다. 알림을 못 바꿔도 화면 사용에는 지장이 없어서
 * 실패는 조용히 넘깁니다(다음에 열 때 다시 시도합니다).
 */
export async function markGiftNoticesRead(learnerId: string): Promise<void> {
  try {
    const notices = await listUnreadGiftNotices(learnerId)
    await Promise.allSettled(notices.map((notice) => markNoticeRead(notice.notificationId)))
  } catch {
    // 읽음 표시는 덤이라 실패해도 넘어갑니다.
  }
}
