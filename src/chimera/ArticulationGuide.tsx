import { useState } from 'react'
import { Link } from 'react-router'
import { freeId, type PracticeMaterial } from '../pages/practice/material'
import { PATHS } from '../routes/paths'
import { MouthFigure } from './MouthFigure'
import { frameAt, phoneLabel, type Direction } from './lesson'
import { cutInstruction, syllableRows } from './syllables'
import { useLesson } from './useLesson'
import './guide.css'

export function ArticulationGuide({
  content,
  initialView = 'front',
  returnTo = PATHS.practice,
}: {
  content: PracticeMaterial
  initialView?: Direction
  returnTo?: string
}) {
  const [view, setView] = useState(initialView)
  const [wordIndex, setWordIndex] = useState(0)
  const { practiceText, pronunciationText } = content
  const { lesson, failure, retry } = useLesson(practiceText)
  const sentenceRows = lesson ? syllableRows(lesson.phones, practiceText, pronunciationText) : []
  const words = content.id === freeId ? (practiceText.match(/[가-힣]+/gu) ?? []) : []
  const word = words[wordIndex]
  const offset = words.slice(0, wordIndex).join('').length
  const rows = word ? sentenceRows.slice(offset, offset + word.length) : sentenceRows
  const inset = view === 'front' ? 'side' : 'front'
  return (
    <section
      className={word ? 'oral-guide oral-guide--paged' : 'oral-guide'}
      aria-label="입모양 가이드 3컷"
    >
      <header className="oral-head">
        <div>
          <h1>입모양 가이드 · 3컷</h1>
          <p>작은 그림을 눌러 혀 단면이나 입술을 크게 보세요.</p>
        </div>
          <Link
            className="oral-back"
            to={returnTo}
            state={
              content.id === freeId
                ? { sentence: content.practiceText, view }
                : { contentId: content.id, categoryId: content.categoryId, view }
            }
          >
            연습으로 돌아가기
          </Link>
      </header>
      {word && (
        <div className="guide-word-title" aria-live="polite" aria-atomic="true">
          <span>
            낱말 {wordIndex + 1} / {words.length}
          </span>
          <h3>{word}</h3>
        </div>
      )}
      {word && (
        <nav className="guide-word-nav" aria-label="낱말 이동">
          <button
            type="button"
            aria-label="이전 낱말"
            disabled={wordIndex === 0}
            onClick={() => setWordIndex((i) => Math.max(0, i - 1))}
          >
            <span aria-hidden="true">←</span>
          </button>
          <button
            type="button"
            aria-label="다음 낱말"
            disabled={wordIndex === words.length - 1}
            onClick={() => setWordIndex((i) => Math.min(words.length - 1, i + 1))}
          >
            <span aria-hidden="true">→</span>
          </button>
        </nav>
      )}
      <div className="guide-rows">
        {failure ? (
          <p role="alert">
            가이드를 불러오지 못했어요. <button onClick={retry}>다시 시도</button>
          </p>
        ) : !lesson ? (
          <p role="status">입모양을 준비하고 있어요.</p>
        ) : !rows.length ? (
          <p>표시할 한국어 음절이 없어요.</p>
        ) : (
          rows.map(({ original, sound, cuts }, i) => (
            <section
              className="syllable-strip"
              key={offset + i}
              aria-label={i + 1 + '번째 음절 ' + original}
            >
              <div className="syllable-name">
                <h3>
                  {original}
                  {original !== sound && <span> → [{sound}]</span>}
                </h3>
                <p>{i + 1}번째 음절</p>
              </div>
              <ol className={view === 'side' ? 'oral-cuts oral-cuts--side' : 'oral-cuts'}>
                {cuts.map(({ phone, time }, j) => {
                  const frame = frameAt(lesson, time)
                  const role = { onset: '첫소리', nucleus: '모음', coda: '받침' }[
                    phone.position ?? 'nucleus'
                  ]
                  return (
                    <li key={j}>
                      <figure>
                        <div className="cut-picture">
                          <MouthFigure
                            frame={frame}
                            view={view}
                            annotated={view === 'side'}
                            label={view === 'front' ? '정면 입모양' : '측면 단면'}
                          />
                          <button
                            type="button"
                            className="cut-inset"
                            aria-label={`${original} ${j + 1}번째 장면 · ${inset === 'side' ? '혀 단면 크게 보기' : '입술 크게 보기'}`}
                            onClick={() => setView(inset)}
                          >
                            <MouthFigure
                              frame={frame}
                              view={inset}
                              label={inset === 'side' ? '측면 단면' : '정면 입모양'}
                            />
                          </button>
                        </div>
                        <figcaption>
                          <strong>
                            <b>{j + 1}</b>
                            {cutInstruction(cuts, j, offset + i < sentenceRows.length - 1)}
                          </strong>
                          <small>
                            {role} · {phoneLabel(phone)}
                          </small>
                        </figcaption>
                      </figure>
                    </li>
                  )
                })}
              </ol>
            </section>
          ))
        )}
      </div>
    </section>
  )
}
