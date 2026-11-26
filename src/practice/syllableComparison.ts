// olkavs-46-v1. Silent initial ㅇ is implicit; coda ㅇ has its own ID.
const initials = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅈㅉㅊㅋㅌㅍㅎ'
const vowels = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'
const finals = 'ㄱㄴㄷㄹㅁㅂㅇ'
const finalSlots = [1, 4, 7, 8, 16, 17, 21]
const isInitial = (id: number) => id >= 1 && id <= 18
const isVowel = (id: number) => id >= 19 && id <= 39
const isFinal = (id: number) => id >= 40 && id <= 46
const validId = (v: unknown): v is number =>
  Number.isInteger(v) && Number(v) >= 1 && Number(v) <= 46

function splitSounds(ids: number[]) {
  const units: number[][] = []
  let i = 0
  while (i < ids.length) {
    const start = i
    if (isInitial(ids[i])) i++
    if (isVowel(ids[i])) {
      i++
      if (isFinal(ids[i])) i++
    }
    if (start === i) i++
    units.push(ids.slice(start, i))
  }
  return units
}

function sound(id: number) {
  if (isInitial(id)) return initials[id - 1]
  if (isVowel(id)) return vowels[id - 19]
  return '받침 ' + finals[id - 40]
}

/** 소리 하나를 자모와 자리(첫소리·모음·받침)로 나눕니다. */
function part(id: number): { role: SoundEdit['role']; jamo: string } {
  if (isInitial(id)) return { role: 'initial', jamo: initials[id - 1] }
  if (isVowel(id)) return { role: 'vowel', jamo: vowels[id - 19] }
  return { role: 'final', jamo: finals[id - 40] }
}

function display(ids: number[]) {
  return splitSounds(ids)
    .map((unit) => {
      const vowel = unit.find(isVowel)
      if (vowel === undefined) return sound(unit[0])
      const initial = isInitial(unit[0])
        ? 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'.indexOf(sound(unit[0]))
        : 11
      const end = unit.find(isFinal)
      return String.fromCharCode(
        0xac00 + initial * 588 + (vowel - 19) * 28 + (end ? finalSlots[end - 40] : 0),
      )
    })
    .join(' · ')
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** 목표와 다르게 들린 소리 하나. 대치는 target이 observed로, 생략은 target이 안 들렸고, 삽입은 observed가 더 들린 것입니다. */
export interface SoundEdit {
  kind: 'substitution' | 'deletion' | 'insertion'
  role: 'initial' | 'vowel' | 'final'
  target?: string
  observed?: string
}

export interface ComparisonRow {
  target: string
  observed: string
  changes: string[]
  different: boolean
  review: boolean
  /** 이 묶음에서 목표와 다르게 들린 소리들(비교에서 뺀 추가 인식은 넣지 않습니다) */
  edits: SoundEdit[]
}

/** A gap in WAS segment IDs denotes an insertion suppressed by server feedback.
 * Consume it from the full observation sequence to keep subsequent sounds aligned. */
export function comparisonRows(assessment: unknown): ComparisonRow[] | null {
  if (!record(assessment) || assessment.vocabularyVersion !== 'olkavs-46-v1') return null
  const { targetPhoneIds: targets, observedPhoneIds: observed, segments } = assessment
  if (
    !Array.isArray(targets) ||
    !targets.length ||
    !targets.every(validId) ||
    !Array.isArray(observed) ||
    !observed.every(validId) ||
    !Array.isArray(segments)
  )
    return null
  const units = splitSounds(targets)
  const owners = units.flatMap((unit, i) => unit.map(() => i))
  type Group = {
    ids: number[]
    changes: string[]
    edits: SoundEdit[]
    different: boolean
    review: boolean
  }
  const group = (): Group => ({
    ids: [],
    changes: [],
    edits: [],
    different: false,
    review: false,
  })
  const groups = units.map(group)
  const boundaries = new Map<number, Group>()
  let t = 0,
    p = 0,
    event = 0
  function insertion(id: number, ignored: boolean, review: boolean) {
    const boundary = t === 0 || t === owners.length || owners[t - 1] !== owners[t]
    const index = owners[t] ?? units.length
    const dest = boundary ? (boundaries.get(index) ?? group()) : groups[index]
    if (boundary) boundaries.set(index, dest)
    dest.ids.push(id)
    dest.changes.push(sound(id) + (ignored ? ' 추가 인식 · 비교 제외' : ' 삽입'))
    if (!ignored)
      dest.edits.push({ kind: 'insertion', role: part(id).role, observed: part(id).jamo })
    dest.different ||= !ignored
    dest.review ||= review
  }
  for (const s of segments) {
    if (!record(s) || typeof s.segmentId !== 'string' || !/^s\d+$/.test(s.segmentId)) return null
    const n = Number(s.segmentId.slice(1))
    if (n < event || n - event > observed.length - p) return null
    while (event < n) {
      insertion(observed[p++], true, false)
      event++
    }
    const a = s.targetPhoneId,
      b = s.observedPhoneId
    if (
      (a !== null && (!validId(a) || a !== targets[t])) ||
      (b !== null && (!validId(b) || b !== observed[p])) ||
      (a === null && b === null)
    )
      return null
    const op =
      a === null ? 'insertion' : b === null ? 'deletion' : a === b ? 'match' : 'substitution'
    if (s.operation !== op) return null
    const review = typeof s.confidence === 'number' && s.confidence < 0.5
    if (a === null && b !== null) insertion(b, false, review)
    if (a !== null) {
      const dest = groups[owners[t++]]
      if (b !== null) dest.ids.push(b)
      if (b === null) {
        dest.changes.push(sound(a) + ' 생략')
        dest.edits.push({ kind: 'deletion', role: part(a).role, target: part(a).jamo })
      } else if (a !== b) {
        dest.changes.push(sound(a) + ' → ' + sound(b) + ' 대치')
        dest.edits.push({
          kind: 'substitution',
          role: part(a).role,
          target: part(a).jamo,
          observed: part(b).jamo,
        })
      }
      dest.different ||= a !== b
      dest.review ||= review
    }
    if (b !== null) p++
    event++
  }
  if (t !== targets.length) return null
  while (p < observed.length) insertion(observed[p++], true, false)
  const rows: ComparisonRow[] = []
  function add(target: string, g: Group) {
    rows.push({
      target,
      observed: display(g.ids),
      changes: g.changes,
      edits: g.edits,
      different: g.different,
      review: g.review,
    })
  }
  for (let i = 0; i <= units.length; i++) {
    const extra = boundaries.get(i)
    if (extra) add('', extra)
    if (i < units.length) add(display(units[i]), groups[i])
  }
  return rows
}
