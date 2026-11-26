// Boundary adapter for Max's therapist-card.v1-draft (never consumes raw assessments).
export const decisions = { allowed: '허용 발음', different: '원음에서 발음 차이 확인', suspected: '발음 오류 의심', hold: '판단 보류' } as const
export type Decision = keyof typeof decisions
export type ReviewedPhone = { ref: string; label: string; decision: Decision }
export type Row = {
  target_char_index: number
  target_syllable: string
  code: 'SYLLABLE_DIFFERENCE'
}
export type Card = {
  code: 'TARGET_MATCH' | 'REVIEW_REQUIRED' | 'SYLLABLE_DIFFERENCE'
  rows: Row[]
}
const hold = (): Card => ({ code: 'REVIEW_REQUIRED', rows: [] })
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object'
export function fixedCard(v: unknown, utterance: string): Card {
  if (
    !record(v) ||
    v.schema_version !== 'therapist-card.v1-draft' ||
    !utterance ||
    v.utterance_id !== utterance ||
    !Array.isArray(v.syllables)
  )
    return hold()
  if (v.code === 'TARGET_MATCH' && !v.syllables.length) return { code: 'TARGET_MATCH', rows: [] }
  if (v.code !== 'SYLLABLE_DIFFERENCE' || !v.syllables.length || v.syllables.length > 1024)
    return hold()
  const rows: Row[] = [],
    indices = new Set<number>()
  for (const item of v.syllables) {
    if (!record(item)) return hold()
    const i = item.target_char_index,
      ch = item.target_syllable
    if (
      typeof i !== 'number' ||
      !Number.isInteger(i) ||
      i < 0 ||
      i >= 1024 ||
      indices.has(i) ||
      typeof ch !== 'string' ||
      ch.length !== 1 ||
      !/^[가-힣]$/.test(ch) ||
      item.code !== 'SYLLABLE_DIFFERENCE'
    )
      return hold()
    indices.add(i)
    rows.push({ target_char_index: i, target_syllable: ch, code: item.code })
  }
  return {
    code: 'SYLLABLE_DIFFERENCE',
    rows: rows.sort((a, b) => a.target_char_index - b.target_char_index),
  }
}
export type Scope = {
  resultId: string
  revision: string
  syllableRef: string | null
}
// One server-authorized review/share slice, not a user-entered character index.
export type Slice = Scope & {
  utteranceId: string
  card: unknown
  charIndex: number | null
}
export function sliceCard(s: Slice): Card {
  const c = fixedCard(s.card, s.utteranceId)
  if (c.code !== 'SYLLABLE_DIFFERENCE') return c
  const row = c.rows.find((r) => r.target_char_index === s.charIndex)
  return s.syllableRef && row ? { code: c.code, rows: [row] } : hold()
}
export const scopeOf = (s: Scope): Scope => ({
  resultId: s.resultId,
  revision: s.revision,
  syllableRef: s.syllableRef,
})
export type Evidence = { ref: string; source: string; sentence: string } // ref pins approved version + sentence
