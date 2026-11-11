import type { ContentCategory, ContentSummary } from '../../api/types.ts'
import { ErrorState } from '../../components/ErrorState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'

export type Load<T> =
  { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error'; message: string }

interface WordPickerProps {
  categories: Load<ContentCategory[]>
  contents: Load<ContentSummary[]>
  /** 전체 단어 수(카테고리와 상관없이). 아직 모르면 undefined */
  totalCount: number | undefined
  categoryId: string | undefined
  contentId: string | undefined
  onSelectCategory: (categoryId: string) => void
  onSelectContent: (contentId: string) => void
  onRetry: () => void
}

/** Figma 04 · 단어 선택: 카테고리 칩과 단어 목록. 최소대립쌍·정확/약함 배지는 계약에 데이터가 없어 보여 주지 않습니다. */
export function WordPicker({
  categories,
  contents,
  totalCount,
  categoryId,
  contentId,
  onSelectCategory,
  onSelectContent,
  onRetry,
}: WordPickerProps) {
  const categoryCount = categories.status === 'ready' ? categories.data.length : undefined

  return (
    <section className="word-picker" aria-labelledby="word-picker-title">
      <div className="word-picker__head">
        <h2 id="word-picker-title">단어 선택</h2>
        {totalCount !== undefined && categoryCount !== undefined && (
          <p>
            {totalCount}개 · {categoryCount}개 카테고리
          </p>
        )}
      </div>

      {categories.status === 'loading' && <LoadingState message="단어를 불러오는 중…" />}

      {categories.status === 'error' && (
        <ErrorState
          type="banner"
          title={categories.message}
          action={
            <button type="button" onClick={onRetry}>
              다시 불러오기
            </button>
          }
        />
      )}

      {categories.status === 'ready' && categories.data.length === 0 && (
        <p className="word-picker__empty">아직 등록된 단어가 없어요.</p>
      )}

      {categories.status === 'ready' && categories.data.length > 0 && (
        <>
          <div className="chips" role="group" aria-label="카테고리">
            {categories.data.map((category) => (
              <button
                key={category.id}
                type="button"
                className={category.id === categoryId ? 'chip chip--selected' : 'chip'}
                aria-pressed={category.id === categoryId}
                onClick={() => onSelectCategory(category.id)}
              >
                {category.name}
              </button>
            ))}
          </div>

          <p className="word-picker__label">단어</p>

          {contents.status === 'loading' && <LoadingState message="단어를 불러오는 중…" />}
          {contents.status === 'error' && (
            <ErrorState
              type="banner"
              title={contents.message}
              action={
                <button type="button" onClick={onRetry}>
                  다시 불러오기
                </button>
              }
            />
          )}
          {contents.status === 'ready' && contents.data.length === 0 && (
            <p className="word-picker__empty">이 카테고리에는 아직 단어가 없어요.</p>
          )}
          {contents.status === 'ready' && contents.data.length > 0 && (
            <ul className="word-list">
              {contents.data.map((content) => (
                <li key={content.id}>
                  <button
                    type="button"
                    className={
                      content.id === contentId ? 'word-row word-row--selected' : 'word-row'
                    }
                    aria-pressed={content.id === contentId}
                    onClick={() => onSelectContent(content.id)}
                  >
                    <span className="word-row__text">{content.practiceText}</span>
                    {content.pronunciationText && (
                      <span className="word-row__pron">[{content.pronunciationText}]</span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
