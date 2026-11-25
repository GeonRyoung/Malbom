import { fixedCard, type Card } from './cards'
export function CardBody({ card, child = false }: { card: Card; child?: boolean }) {
  switch (card.code) {
    case 'TARGET_MATCH':
      return (
        <p>
          {child ? '목표와 다르게 표시된 곳이 없어요.' : '목표와의 차이가 보고되지 않았습니다.'}
        </p>
      )
    case 'REVIEW_REQUIRED':
      return (
        <p>
          {child
            ? '이번에는 발음을 확인하기 어려워요. 다시 녹음해 볼까요?'
            : '음절별 판정을 보류합니다. 필요하면 다시 녹음해 주세요.'}
        </p>
      )
    case 'SYLLABLE_DIFFERENCE':
      return (
        <>
          <p>
            {child
              ? '표시된 글자는 선생님이 확인할 거예요.'
              : '분석에서 차이가 표시된 목표 음절입니다. 오발음 판정이 아닙니다.'}
          </p>
          <ul>
            {card.rows.map((r) => (
              <li key={r.target_char_index}>
                원문 {r.target_char_index + 1}번째 글자 · <strong>{r.target_syllable}</strong>
              </li>
            ))}
          </ul>
        </>
      )
  }
}
// A reference selects catalog copy, never response prose or a browser prediction.
function PracticeCue({
  reference,
  card,
  attemptId,
}: {
  reference: unknown
  card: Card
  attemptId: string
}) {
  if (
    card.code !== 'SYLLABLE_DIFFERENCE' ||
    !reference ||
    typeof reference !== 'object' ||
    Array.isArray(reference)
  )
    return null
  const ref = reference as Record<string, unknown>
  if (
    Object.keys(ref).length !== 6 ||
    ref.schemaVersion !== 'practice-cue.v1' ||
    ref.catalogVersion !== 'pilot-1.0.0' ||
    ref.exampleId !== 'P18-003' ||
    ref.utteranceId !== attemptId ||
    ref.targetCharIndex !== 0 ||
    ref.targetSyllable !== '꽃' ||
    !card.rows.some(
      (r) =>
        r.target_char_index === ref.targetCharIndex && r.target_syllable === ref.targetSyllable,
    )
  )
    return null
  return (
    <section aria-label="고정 연습 문구">
      <h3>표시된 음절 ‘꽃’ → [꼰]</h3>
      <p>목표 발음 ‘꽃나무’ → [꼰나무]</p>
      <p>소리 변화 받침 ㅊ → ㄴ (뒤 음절 ‘나’의 첫소리 ㄴ 앞)</p>
      <ol>
        <li>연습 1 음절 따라 말하기: [꼰]</li>
        <li>연습 2 낱말 따라 말하기: [꼰나무]</li>
        <li>연습 3 낱말 두 번 이어 말하기: [꼰나무] [꼰나무]</li>
      </ol>
      <p>KN-PRON-18 · 팀 작성 설명 · 전문가 검수 전</p>
    </section>
  )
}
export function ChildCards({
  card,
  practiceCue,
  utteranceId,
  onRecordAgain,
}: {
  card: unknown
  practiceCue?: unknown
  utteranceId: string
  onRecordAgain: () => void
}) {
  const validated = fixedCard(card, utteranceId)
  return (
    <section aria-label="연습 결과">
      <h2>내 연습 결과</h2>
      <CardBody child card={validated} />
      <PracticeCue reference={practiceCue} card={validated} attemptId={utteranceId} />
      <button type="button" onClick={onRecordAgain}>
        다시 녹음
      </button>
    </section>
  )
}
