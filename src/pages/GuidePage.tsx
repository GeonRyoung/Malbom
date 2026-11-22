import { useEffect, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { getContent } from '../api/content'
import type { ContentDetail } from '../api/types'
import { ArticulationGuide } from '../chimera/ArticulationGuide'
import {
  freeId,
  freeMaterial,
  validSentence,
  presetId,
  presetMaterial,
  words,
} from './practice/material'
import { PATHS } from '../routes/paths'

export function GuidePage() {
  const [query] = useSearchParams()
  const location = useLocation()
  const id = query.get('contentId') || location.state?.contentId
  const direction = query.get('view') === 'side' ? 'side' : 'front'
  const word = words.find((item) => presetId(item.id) === id)
  const sentence = location.state?.sentence
  const material = word
    ? presetMaterial(word)
    : id === freeId && typeof sentence === 'string' && validSentence(sentence)
      ? freeMaterial(sentence)
      : undefined
  if (material)
    return (
      <main className="oral-page">
        <ArticulationGuide
          key={id + material.practiceText}
          content={material}
          initialView={direction}
        />
      </main>
    )
  return (
    <GuideDetail key={id} id={id === freeId ? undefined : id} side={query.get('view') === 'side'} />
  )
}

function GuideDetail({ id, side }: { id?: string; side: boolean }) {
  const [content, setContent] = useState<ContentDetail>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    getContent(id, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setContent(value)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [id, attempt])
  return (
    <main className="oral-page">
      {!content && <Link to={PATHS.practice}>← 연습으로 돌아가기</Link>}
      {!id ? (
        <p>연습 화면에서 단어를 먼저 선택해 주세요.</p>
      ) : failed ? (
        <p role="alert">
          연습 단어를 불러오지 못했어요.{' '}
          <button
            onClick={() => {
              setFailed(false)
              setAttempt((n) => n + 1)
            }}
          >
            다시 시도
          </button>
        </p>
      ) : content?.id === id && content ? (
        <ArticulationGuide key={id} content={content} initialView={side ? 'side' : 'front'} />
      ) : (
        <p role="status">연습 단어를 불러오고 있어요.</p>
      )}
    </main>
  )
}
