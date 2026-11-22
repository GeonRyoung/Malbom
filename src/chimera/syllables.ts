import { landmarkPhones, phoneLabel, type Phone } from './lesson'

export function hangul(text: string) {
  return Array.from(text.normalize('NFC')).filter((char) => /[가-힣]/.test(char))
}

// A consonant carried over from the preceding written syllable is an onset
// of the next spoken syllable. Its source letter alone cannot determine the row.
export function syllableRows(phones: Phone[], text: string, pronunciation: string | null) {
  const groups: Phone[][] = []
  let group: Phone[] = []
  let hasNucleus = false
  for (const phone of phones) {
    if (!phone.position) continue
    if (hasNucleus && (phone.position === 'onset' || phone.position === 'nucleus')) {
      groups.push(group)
      group = []
      hasNucleus = false
    }
    group.push(phone)
    if (phone.position === 'nucleus' && phone.part !== 'glide') hasNucleus = true
  }
  if (group.length) groups.push(group)
  const written = hangul(text)
  const pronounced = hangul(pronunciation ?? '')
  return groups.map((phones, index) => {
    const nucleus = phones.find((p) => p.position === 'nucleus' && p.part !== 'glide')
    const original = written[index] ?? nucleus?.text ?? ''
    const onset = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'.indexOf(
      phones.find((p) => p.position === 'onset')?.pron ?? 'ㅇ',
    )
    const medial = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'.indexOf(nucleus?.pron ?? '!')
    const final = '·ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'.indexOf(
      phones.find((p) => p.position === 'coda')?.pron ?? '·',
    )
    const sound =
      (pronounced.length === written.length && pronounced[index]) ||
      (Math.min(onset, medial, final) >= 0
        ? String.fromCharCode(0xac00 + (onset * 21 + medial) * 28 + final)
        : original)
    return { original, sound, cuts: landmarkPhones(phones) }
  })
}

function movement(phone: Phone) {
  const p = phoneLabel(phone)
  if ('ㅂㅃㅍㅁ'.includes(p)) return '두 입술 모아 닫기'
  if ('ㅗㅛㅜㅠㅘㅝㅙㅞㅚㅟ'.includes(p)) return '입술 둥글게 모으기'
  if ('ㄱㄲㅋㅇ'.includes(p)) return '혀 뒤쪽 들어 올리기'
  if ('ㄴㄷㄸㅌㄹ'.includes(p)) return '혀끝을 윗잇몸에 대기'
  if ('ㅅㅆㅈㅉㅊ'.includes(p)) return '혀 앞쪽으로 틈 좁히기'
  if ('ㅏㅑㅓㅕ'.includes(p)) return '턱을 내려 입 벌리기'
  if ('ㅣㅐㅔㅒㅖ'.includes(p)) return '입꼬리를 가볍게 펴기'
  if ('ㅡㅢ'.includes(p)) return '입술을 옆으로 펴기'
  return '입모양 이어 가기'
}

export function cutInstruction(
  cuts: ReturnType<typeof landmarkPhones>,
  i: number,
  hasNext: boolean,
) {
  const phone = cuts[i].phone
  if (i > 0 && cuts[i - 1].phone === phone) {
    if (i === cuts.length - 1) return hasNext ? '다음 음절로 이어 가기' : '마지막 소리 마무리하기'
    return '입모양 천천히 이어 가기'
  }
  return movement(phone)
}
