import type { ContentCategory, ContentSummary } from '../../api/types'
import {
  categories as presetCategories,
  cleanSentence,
  presetId,
  validSentence,
  words,
} from './material'

export type Load<T> =
  { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error'; message: string }

interface Props {
  mode: 'words' | 'free'
  onMode: (mode: Props['mode']) => void
  draft: string
  onDraft: (text: string) => void
  onApply: () => void
  applied: boolean
  group: string | null
  onGroup: (group: string | null) => void
  presetWords: typeof words
  categories: Load<ContentCategory[]>
  contents: Load<ContentSummary[]>
  totalCount?: number
  categoryId: string
  contentId?: string
  onSelectCategory: (id: string) => void
  onSelectContent: (id: string) => void
  onRetry: () => void
}

export function WordPicker(p: Props) {
  const isPreset = p.presetWords.length > 0
  const remote = p.categories.status === 'ready' ? p.categories.data : []
  const categories = [...presetCategories, ...remote.map(({ id, name }) => [id, name])]
  const groups = new Map<string, string[]>()
  for (const word of p.presetWords) {
    if (word.group) groups.set(word.group, [...(groups.get(word.group) ?? []), word.text])
  }
  const items = isPreset
    ? p.presetWords
        .filter((w) => !p.group || w.group === p.group)
        .map((w) => ({ id: presetId(w.id), practiceText: w.text, pronunciationText: w.pron }))
    : p.contents.status === 'ready'
      ? p.contents.data
      : []
  const value = cleanSentence(p.draft)
  const valid = validSentence(value)
  return (
    <section className="word-picker" aria-label="연습 내용 선택">
      <div className="practice-modes" role="group" aria-label="연습 방식">
        {(['words', 'free'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={p.mode === mode}
            onClick={() => p.onMode(mode)}
          >
            {mode === 'words' ? '단어 선택' : '자유 문장'}
          </button>
        ))}
      </div>
      {p.mode === 'free' ? (
        <form
          className="sentence-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (valid) p.onApply()
          }}
        >
          <label htmlFor="practice-sentence">연습할 문장</label>
          <textarea
            id="practice-sentence"
            rows={5}
            value={p.draft}
            onChange={(event) => p.onDraft(event.target.value)}
            placeholder="예) 오늘은 날씨가 참 좋아요."
            aria-describedby="sentence-help sentence-count"
          />
          <div className="sentence-meta">
            <p id="sentence-help">
              {value && !valid
                ? value.length > 80
                  ? '80자 이내로 줄여 주세요.'
                  : '한글과 기본 문장부호로 입력해 주세요.'
                : '한글로 최대 80자까지 입력할 수 있어요.'}
            </p>
            <span id="sentence-count">{value.length}/80</span>
          </div>
          <button className="sentence-apply" type="submit" disabled={!valid || p.applied}>
            {p.applied ? '문장 적용됨' : '문장 적용'}
          </button>
        </form>
      ) : (
        <>
          <div className="word-picker__head">
            <h2>발음 카테고리</h2>
            <p>
              {words.length + (p.totalCount ?? 0)}개 · {categories.length}개 카테고리
            </p>
          </div>
          <div className="chips" role="group" aria-label="발음 카테고리">
            {categories.map(([id, name]) => (
              <button
                key={id}
                type="button"
                className={'chip' + (id === p.categoryId ? ' chip--selected' : '')}
                aria-pressed={id === p.categoryId}
                onClick={() => p.onSelectCategory(id)}
              >
                {name}
              </button>
            ))}
          </div>
          {groups.size > 0 && (
            <>
              <p className="word-picker__label">최소대립쌍</p>
              <div className="pair-chips" role="group" aria-label="최소대립쌍">
                {[...groups]
                  .filter(([, labels]) => labels.length > 1)
                  .map(([key, labels]) => (
                    <button
                      type="button"
                      key={key}
                      aria-pressed={p.group === key}
                      onClick={() => p.onGroup(p.group === key ? null : key)}
                    >
                      {labels.join(' ↔ ')}
                    </button>
                  ))}
              </div>
            </>
          )}
          <p className="word-picker__label">
            {p.categoryId === 'sentence' ? '연습 문장' : '연습 단어'}
          </p>
          {!isPreset && p.contents.status === 'loading' && <p role="status">단어를 불러오는 중…</p>}
          {(p.categories.status === 'error' || (!isPreset && p.contents.status === 'error')) && (
            <button type="button" className="practice-link" onClick={p.onRetry}>
              서버 단어 다시 불러오기
            </button>
          )}
          {!isPreset && p.contents.status === 'ready' && !items.length && (
            <p>등록된 단어가 없어요.</p>
          )}
          <ul className="word-list">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={'word-row' + (item.id === p.contentId ? ' word-row--selected' : '')}
                  aria-pressed={item.id === p.contentId}
                  onClick={() => p.onSelectContent(item.id)}
                >
                  <span className="word-row__text">{item.practiceText}</span>
                  {item.pronunciationText && (
                    <span className="word-row__pron">[{item.pronunciationText}]</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
