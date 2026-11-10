import type { ContentDetail } from '../../api/types.ts'

interface WordCardProps {
  content: ContentDetail | undefined
  categoryName: string | undefined
}

/** Figma 04 · 단어 카드: 분류, 연습할 단어, 소리 나는 대로 읽는 법. */
export function WordCard({ content, categoryName }: WordCardProps) {
  if (!content) {
    return (
      <section className="word-card word-card--empty">
        <p className="word-card__caption">왼쪽에서 연습할 단어를 골라 주세요.</p>
      </section>
    )
  }

  const kindLabel = content.kind === 'word' ? '단어' : '문장'
  return (
    <section className="word-card" aria-label="연습할 단어">
      <p className="word-card__caption">
        {categoryName ? `${categoryName} · ` : ''}
        {kindLabel} 연습
      </p>
      <p className="word-card__word">{content.practiceText}</p>
      {content.pronunciationText && (
        <p className="word-card__pron">소리 나는 대로 [{content.pronunciationText}]</p>
      )}
    </section>
  )
}
