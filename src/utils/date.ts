const TIME_ZONE = 'Asia/Seoul'

/** 서버의 통계 기준 날짜(Asia/Seoul)를 `YYYY-MM-DD`로 만듭니다. */
export function toSeoulDate(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

/** 오늘(Asia/Seoul)을 끝으로 최근 `days`일(오늘 포함)의 기간. */
export function recentDays(days: number, now: Date = new Date()): { from: string; to: string } {
  const start = new Date(now.getTime() - (days - 1) * 24 * 60 * 60 * 1000)
  return { from: toSeoulDate(start), to: toSeoulDate(now) }
}

/** ISO 시각을 화면용 `2026.11.04`(Asia/Seoul)로 바꿉니다. 올바르지 않은 값이면 빈 문자열입니다. */
export function formatDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return toSeoulDate(date).replaceAll('-', '.')
}
