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
export function ChildCards({
  card,
  utteranceId,
  onRecordAgain,
}: {
  card: unknown
  utteranceId: string
  onRecordAgain: () => void
}) {
  return (
    <section aria-label="연습 결과">
      <h2>내 연습 결과</h2>
      <CardBody child card={fixedCard(card, utteranceId)} />
      <button type="button" onClick={onRecordAgain}>
        다시 녹음
      </button>
    </section>
  )
}
