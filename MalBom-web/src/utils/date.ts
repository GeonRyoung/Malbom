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

/** `from`부터 `to`까지(양 끝 포함) 모든 날짜를 `YYYY-MM-DD`로 돌려줍니다. 순서가 거꾸로면 빈 목록입니다. */
export function eachDate(from: string, to: string): string[] {
  const dates: string[] = []
  const end = Date.parse(`${to}T00:00:00Z`)
  for (let time = Date.parse(`${from}T00:00:00Z`); time <= end; time += 24 * 60 * 60 * 1000) {
    dates.push(new Date(time).toISOString().slice(0, 10))
  }
  return dates
}

const TIME_FORMAT = new Intl.DateTimeFormat('ko-KR', {
  timeZone: TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** ISO 시각을 `오늘 14:02`, 아니면 `11월 4일 14:02`(Asia/Seoul)로 바꿉니다. 올바르지 않은 값이면 빈 문자열입니다. */
export function formatDateTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const time = TIME_FORMAT.format(date)
  const day = toSeoulDate(date)
  if (day === toSeoulDate(now)) return `오늘 ${time}`
  const [, month, dayOfMonth] = day.split('-')
  return `${Number(month)}월 ${Number(dayOfMonth)}일 ${time}`
}

/** ISO 시각의 시각만 `14:02`(Asia/Seoul)로 */
export function formatClock(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : TIME_FORMAT.format(date)
}
