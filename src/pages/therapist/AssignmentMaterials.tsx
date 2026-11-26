import { useState } from 'react'
import type { AssignmentTarget, ContentCategory, ContentSummary } from '../../api/types'
import { Button } from '../../components/Button'
import { Checkbox } from '../../components/Checkbox'
import { ChoiceChips } from '../../components/ChoiceChips'
import {
  categories as soundCategories,
  cleanSentence,
  validSentence,
  words,
} from '../practice/material'

export interface Selection {
  key: string
  text: string
  target: AssignmentTarget
}
interface Choice extends Selection {
  category: string
  pronunciation: string | null
  group?: string
}

function choices(categories: ContentCategory[], contents: ContentSummary[]): Choice[] {
  const names = new Map<string, string>(soundCategories)
  const remote = contents.map((item) => ({
    key: item.id,
    text: item.practiceText,
    target: { contentId: item.id },
    category: categories.find((c) => c.id === item.categoryId)?.name ?? '기관 자료',
    pronunciation: item.pronunciationText,
  }))
  const existing = new Set(remote.map((item) => item.text))
  return [
    ...remote,
    ...words
      .filter((w) => !existing.has(w.text))
      .map((w) => ({
        key: 'preset-' + w.id,
        text: w.text,
        target: { catalogKey: w.id },
        category: names.get(w.category)!,
        pronunciation: w.pron,
        group: w.group || undefined,
      })),
  ]
}

export function AssignmentMaterials({
  categories,
  contents,
  selected,
  limit,
  onChange,
}: {
  categories: ContentCategory[]
  contents: ContentSummary[]
  selected: Selection[]
  limit: number
  onChange: (items: Selection[]) => void
}) {
  const [category, setCategory] = useState('')
  const [group, setGroup] = useState('')
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState('')
  const items = choices(categories, contents)
  const groups = new Map<string, string[]>()
  const inCategory = items.filter((item) => !category || item.category === category)
  for (const item of inCategory) {
    if (category && item.group)
      groups.set(item.group, [...(groups.get(item.group) ?? []), item.text])
  }
  const visible = inCategory.filter(
    (item) => (!group || item.group === group) && item.text.includes(search.trim()),
  )
  const chosen = new Set(selected.map((item) => item.key))
  const chosenTexts = new Set(selected.map((item) => item.text))
  const text = cleanSentence(draft)
  const duplicate = chosenTexts.has(text)
  const add = (item: Selection) => {
    if (selected.length < limit && !chosenTexts.has(item.text)) onChange([...selected, item])
  }
  const remove = (key: string) => onChange(selected.filter((item) => item.key !== key))
  return (
    <section className="assign__card" aria-labelledby="assign-pick">
      <h2 id="assign-pick" className="assign__card-title">
        소리·단어 고르기
      </h2>
      <ChoiceChips
        label="단어 분류"
        value={category}
        onChange={(value) => {
          setCategory(value)
          setGroup('')
        }}
        options={['', ...new Set(items.map((item) => item.category))].map((value) => ({
          value,
          label: value || '전체',
        }))}
      />
      {groups.size > 0 && (
        <div className="assign__field">
          <h3 className="assign__label">최소대립쌍</h3>
          <ChoiceChips
            label="최소대립쌍"
            value={group}
            onChange={setGroup}
            options={[
              { value: '', label: '모든 쌍' },
              ...[...groups]
                .filter(([, labels]) => labels.length > 1)
                .map(([value, labels]) => ({ value, label: labels.join(' ↔ ') })),
            ]}
          />
        </div>
      )}
      <label className="assign__field">
        <span className="assign__label">단어·문장 검색</span>
        <input
          className="assign__textarea"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <ul className="assign__words" aria-label="연습 자료">
        {visible.map((item) => (
          <li key={item.key} className="assign__word">
            <Checkbox
              label={
                <>
                  <strong className="assign__word-text">{item.text}</strong>
                  {item.pronunciation && (
                    <>
                      {' '}
                      <span className="assign__word-sound">[{item.pronunciation}]</span>
                    </>
                  )}
                </>
              }
              checked={chosen.has(item.key)}
              disabled={
                !chosen.has(item.key) && (selected.length >= limit || chosenTexts.has(item.text))
              }
              onChange={(e) => (e.target.checked ? add(item) : remove(item.key))}
            />
            <span className="assign__word-tag">{item.category}</span>
          </li>
        ))}
      </ul>
      {!visible.length && (
        <p className="assign__hint">조건에 맞는 자료가 없어요. 아래에서 직접 추가할 수 있어요.</p>
      )}
      <form
        className="assign__field"
        onSubmit={(e) => {
          e.preventDefault()
          if (!validSentence(text) || duplicate || selected.length >= limit) return
          add({ key: 'custom:' + text, text, target: { customText: text } })
          setDraft('')
        }}
      >
        <label className="assign__label" htmlFor="assign-text">
          단어·문장 직접 입력
        </label>
        <input
          id="assign-text"
          className="assign__textarea"
          value={draft}
          aria-describedby="assign-input-help"
          onChange={(e) => setDraft(e.target.value)}
          placeholder="예) 운동장에서 공을 차요"
        />
        <p className="assign__hint" id="assign-input-help">
          {duplicate
            ? '이미 선택한 자료예요.'
            : '한글과 기본 문장부호로 80자까지 입력할 수 있어요.'}
        </p>
        <Button
          type="submit"
          variant="secondary"
          disabled={!validSentence(text) || duplicate || selected.length >= limit}
        >
          과제에 추가
        </Button>
      </form>
      <p className="assign__hint" aria-live="polite">
        {selected.length
          ? selected.length + '개 선택'
          : '단어를 골라 주세요 (최대 ' + limit + '개)'}
      </p>
      {selected.length > 0 && (
        <ul className="assign__chosen" aria-label="선택한 순서">
          {selected.map((item) => (
            <li key={item.key}>
              <button
                type="button"
                aria-label={item.text + ' 선택 해제'}
                onClick={() => remove(item.key)}
              >
                {item.text} ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
