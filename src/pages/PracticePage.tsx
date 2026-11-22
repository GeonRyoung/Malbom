import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { getContent, getContentCategories, getContents } from '../api/content.ts'
import { ApiError } from '../api/client.ts'
import { ErrorState } from '../components/ErrorState.tsx'
import { getProfile } from '../api/account.ts'
import { createPracticeSession } from '../api/practice.ts'
import type { ContentCategory, ContentDetail, ContentSummary } from '../api/types.ts'
import { useAuth } from '../auth/useAuth.ts'
import { PATHS } from '../routes/paths.ts'
import { GuideCard } from './practice/GuideCard.tsx'
import { StartPanel } from './practice/StartPanel.tsx'
import { PracticeStartError } from './practice/PracticeStartError.tsx'
import { WordCard } from './practice/WordCard.tsx'
import { WordPicker, type Load } from './practice/WordPicker.tsx'
import './PracticePage.css'

const LOAD_ERROR = '단어를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.'

function messageOf(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback
}

/** 세션을 만들지 못한 이유를 사용자에게 알맞은 문구로 바꿉니다. */
function startErrorMessage(error: unknown): string {
  const fallback = '녹음을 시작하지 못했어요. 잠시 후 다시 시도해 주세요.'
  if (!(error instanceof ApiError)) return fallback
  switch (error.code) {
    case 'ACTIVE_SESSION_EXISTS':
      return '이미 진행 중인 연습이 있어요. 그 연습을 마치거나 중단한 뒤 다시 시작해 주세요.'
    case 'CONTENT_REVISION_MISMATCH':
      return '단어 내용이 바뀌었어요. 최신 내용을 불러왔으니 다시 시작해 주세요.'
    case 'POLICY_CONSENT_REQUIRED':
      return '약관이 바뀌었어요. 새 약관에 동의한 뒤 연습할 수 있어요.'
    case 'RATE_LIMITED':
      return error.retryAfter ? `${error.message} (${error.retryAfter}초 뒤)` : error.message
    case 'NETWORK_ERROR':
    case 'SERVICE_UNAVAILABLE':
    case 'INVALID_RESPONSE':
      return error.message
    default:
      return fallback
  }
}

const STEPS = ['준비', '입모양 보정', '녹음']

/** Figma 04 · 단어 선택·연습(정면): 왼쪽 단어 선택, 가운데 단어 카드와 입모양 가이드, 오른쪽 녹음 준비. */
export function PracticePage() {
  const navigate = useNavigate()
  const { updateUser } = useAuth()
  const [attempt, setAttempt] = useState(0)
  const [categories, setCategories] = useState<Load<ContentCategory[]>>({ status: 'loading' })
  const [totalCount, setTotalCount] = useState<number>()
  const [categoryId, setCategoryId] = useState<string>()
  const [contents, setContents] = useState<Load<ContentSummary[]>>({ status: 'loading' })
  const [contentId, setContentId] = useState<string>()
  const [detail, setDetail] = useState<ContentDetail>()
  const [detailError, setDetailError] = useState<string>()
  const [detailAttempt, setDetailAttempt] = useState(0)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<unknown>()

  // 카테고리와 전체 단어 수("77개 · 9개 카테고리")
  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      getContentCategories(controller.signal),
      getContents({ pageSize: 1 }, controller.signal),
    ])
      .then(([data, list]) => {
        setCategories({ status: 'ready', data })
        setTotalCount(list.page.totalItems)
        setCategoryId((current) =>
          current && data.some((category) => category.id === current) ? current : data[0]?.id,
        )
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setCategories({ status: 'error', message: messageOf(error, LOAD_ERROR) })
      })
    return () => controller.abort()
  }, [attempt])

  // 고른 카테고리의 단어 목록. 목록이 바뀌면 첫 단어를 자동으로 고릅니다.
  useEffect(() => {
    if (!categoryId) return
    const controller = new AbortController()
    getContents({ categoryId }, controller.signal)
      .then((list) => {
        const items = [...list.items].sort((a, b) => a.sortOrder - b.sortOrder)
        setContents({ status: 'ready', data: items })
        setContentId((current) =>
          current && items.some((item) => item.id === current) ? current : items[0]?.id,
        )
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setContents({ status: 'error', message: messageOf(error, LOAD_ERROR) })
      })
    return () => controller.abort()
  }, [categoryId, attempt])

  // 고른 단어의 상세(입모양 가이드 단계 포함)
  useEffect(() => {
    if (!contentId) return
    const controller = new AbortController()
    getContent(contentId, controller.signal)
      .then((data) => {
        setDetail(data)
        setDetailError(undefined)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setDetail(undefined)
        setDetailError(messageOf(error, '단어 정보를 불러오지 못했어요.'))
      })
    return () => controller.abort()
  }, [contentId, detailAttempt])

  function selectCategory(id: string) {
    if (id === categoryId) return
    setContents({ status: 'loading' })
    setContentId(undefined)
    setDetail(undefined)
    setStartError(undefined)
    setCategoryId(id)
  }

  function selectContent(id: string) {
    setStartError(undefined)
    setContentId(id)
  }

  function reload() {
    setCategories({ status: 'loading' })
    setContents({ status: 'loading' })
    setAttempt((count) => count + 1)
  }

  async function handleStart() {
    if (!detail || starting) return
    setStarting(true)
    setStartError(undefined)
    try {
      const { session } = await createPracticeSession(
        detail.id,
        detail.revision,
        crypto.randomUUID(),
      )
      navigate(PATHS.recording, { state: { sessionId: session.id } })
    } catch (error) {
      setStartError(error)
      // 약관이 바뀌어 동의가 필요하면 최신 사용자 정보로 바꿉니다. 그러면 보호 라우트가 약관 재동의 화면으로 보내고,
      // 동의를 마치면 이 화면으로 돌아옵니다.
      if (error instanceof ApiError && error.code === 'POLICY_CONSENT_REQUIRED') {
        try {
          updateUser((await getProfile()).user)
        } catch {
          // 사용자 정보를 받지 못하면 위의 안내 문구만 보여 줍니다.
        }
      }
      // 단어가 그사이 바뀌었으면 최신 내용을 다시 가져옵니다.
      if (error instanceof ApiError && error.code === 'CONTENT_REVISION_MISMATCH') {
        setDetailAttempt((count) => count + 1)
      }
    } finally {
      setStarting(false)
    }
  }

  const categoryName =
    categories.status === 'ready'
      ? categories.data.find((category) => category.id === detail?.categoryId)?.name
      : undefined

  return (
    <div className="practice">
      <WordPicker
        categories={categories}
        contents={contents}
        totalCount={totalCount}
        categoryId={categoryId}
        contentId={contentId}
        onSelectCategory={selectCategory}
        onSelectContent={selectContent}
        onRetry={reload}
      />

      <div className="practice__main">
        {/* 입모양 보정(2)과 녹음(3) 단계는 카메라·녹음 이슈(#26, #13)에서 이어집니다. */}
        <ol className="practice-stepper" aria-label="연습 순서">
          {STEPS.map((label, index) => (
            <li
              key={label}
              className={
                index === 0 ? 'practice-stepper__item is-active' : 'practice-stepper__item'
              }
              aria-current={index === 0 ? 'step' : undefined}
            >
              <span className="practice-stepper__dot">{index + 1}</span>
              {label}
            </li>
          ))}
        </ol>

        {detailError && (
          <ErrorState
            type="banner"
            title={detailError}
            action={
              <button type="button" onClick={() => setDetailAttempt((count) => count + 1)}>
                다시 불러오기
              </button>
            }
          />
        )}
        <WordCard content={detail} categoryName={categoryName} />
        <GuideCard content={detail} />
      </div>

      <StartPanel
        canStart={Boolean(detail)}
        starting={starting}
        error={
          startError !== undefined && (
            <PracticeStartError error={startError} message={startErrorMessage(startError)} />
          )
        }
        onStart={handleStart}
      />
    </div>
  )
}
