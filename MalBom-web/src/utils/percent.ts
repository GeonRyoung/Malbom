/** 0.583 → "58%". 값이 없으면(채점된 것이 없는 경우 등) "—" */
export function formatPercent(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${Math.round(value * 100)}%`
}

/** 1~12월 */
function monthParts(month: string): { year: number; month: number } {
  return { year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)) }
}

/** 2026-11 → "2026년 11월" */
export function formatMonth(month: string): string {
  const { year, month: m } = monthParts(month)
  return `${year}년 ${m}월`
}

/** 달을 앞뒤로 옮깁니다. */
export function addMonths(month: string, offset: number): string {
  const { year, month: m } = monthParts(month)
  const index = year * 12 + (m - 1) + offset
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

/** 그 달의 첫날과 마지막 날(YYYY-MM-DD) */
export function monthRange(month: string): { from: string; to: string } {
  const { year, month: m } = monthParts(month)
  const lastDay = new Date(Date.UTC(year, m, 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` }
}
