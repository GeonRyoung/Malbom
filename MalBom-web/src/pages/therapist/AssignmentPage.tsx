import { useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import {
  getAllContents,
  getContentCategories,
  getPracticeCatalog,
  type PracticeCatalog,
} from '../../api/content.ts'
import { ApiError } from '../../api/client.ts'
import { listLearnerAssignments } from '../../api/assessments.ts'
import { createAssignment, getLearner } from '../../api/institution.ts'
import type {
  AssignmentRequest,
  AssignmentTarget,
  AssignmentUnit,
  ContentCategory,
  ContentSummary,
  OrgLearner,
  TaskView,
} from '../../api/types.ts'
import alertIcon from '../../assets/icons/alert-weak.svg'
import infoIcon from '../../assets/icons/info-circle.svg'
import starIcon from '../../assets/icons/star.svg'
import { useAuth } from '../../auth/useAuth.ts'
import { Button, ButtonLink } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { ChoiceChips } from '../../components/ChoiceChips.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Modal } from '../../components/Modal.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { PATHS, therapistUserPath } from '../../routes/paths.ts'
import { activeAssignments, assignmentTitle, assignmentWordKeys } from '../../utils/assignments.ts'
import { addDays, formatMonthDay, formatMonthDayWeekday, todayInSeoul } from '../../utils/week.ts'
import { cleanSentence, validSentence } from '../practice/material.ts'
import { LearnerHeader } from './LearnerHeader.tsx'
import './AssignmentPage.css'

/** 한 번에 배정할 수 있는 콘텐츠 수의 상한(계약) */
const MAX_CONTENTS = 100
const MAX_REPETITIONS = 30
const MAX_INSTRUCTION = 500
/** 단어 목록을 처음 보여주는 개수이자, '더보기'를 누를 때마다 더 펼치는 개수 */
const WORDS_PAGE_SIZE = 8

const PERIOD_OPTIONS = [
  { value: '3', label: '3일' },
  { value: '7', label: '7일' },
  { value: '14', label: '14일' },
] as const

const UNIT_CHOICES = [
  { value: 'syllable', label: '음절' },
  { value: 'word', label: '단어' },
  { value: 'phrase', label: '구' },
  { value: 'sentence', label: '문장' },
] as const

const ALL = 'all'
/** 이미 진행 중인 과제 안내에 풀어서 보여 주는 과제 수(나머지는 "외 N개") */
const MAX_SHOWN_EXISTING = 2

function isUnit(value: string | undefined): value is AssignmentUnit {
  return UNIT_CHOICES.some((choice) => choice.value === value)
}

function submitMessage(error: unknown): string {
  const generic = '배정하지 못했어요. 잠시 후 다시 시도해 주세요.'
  if (!(error instanceof ApiError)) return generic
  if (error.code === 'ASSIGNMENT_TARGET_INVALID') {
    return '지금은 이 이용자에게 과제를 배정할 수 없어요. 이용 중인 이용자인지 확인해 주세요.'
  }
  if (error.code === 'CONTENT_INVALID') {
    return '고른 단어 중에 지금은 쓸 수 없는 것이 있어요. 목록을 다시 불러온 뒤 골라 주세요.'
  }
  if (error.code === 'NETWORK_ERROR' || error.code === 'SERVICE_UNAVAILABLE') return error.message
  if (error.code === 'RATE_LIMITED') return error.message
  return generic
}

interface SelectedItem {
  id: string
  text: string
  target: AssignmentTarget
}

interface Choice extends SelectedItem {
  pronunciation: string | null
  categoryId: string
}

/**
 * 서버에 게시된 연습 콘텐츠가 하나도 없으면(아직 채우기 전) 서버 기본 카탈로그 단어(소리 종류별)를 고르게 합니다.
 * 목록 조회와 과제 생성에 같은 서버 카탈로그 키(catalogKey)를 씁니다.
 */
function catalogChoices(catalog: PracticeCatalog): {
  categories: Pick<ContentCategory, 'id' | 'name'>[]
  choices: Choice[]
} {
  return {
    categories: catalog.categories,
    choices: catalog.words.map((word) => ({
      id: word.id,
      text: word.text,
      pronunciation: word.pron && word.pron !== word.text ? word.pron : null,
      categoryId: word.category,
      target: { catalogKey: word.id },
    })),
  }
}

function contentChoices(contents: ContentSummary[]): Choice[] {
  return contents.map((content) => ({
    id: content.id,
    text: content.practiceText,
    pronunciation: content.pronunciationText || null,
    categoryId: content.categoryId,
    target: { contentId: content.id },
  }))
}

interface FormProps {
  learner: OrgLearner
  categories: ContentCategory[]
  contents: ContentSummary[]
  catalog: PracticeCatalog | null
  /** 이 이용자에게 이미 배정돼 있는 과제(마감 전). 불러오지 못했으면 null */
  existing: TaskView[] | null
}

/** 마감·하루 횟수·진행을 한 줄로 */
function taskSummary(task: TaskView): string {
  const total = task.contentIds?.length ?? 0
  const done = task.completedContentIds?.length ?? 0
  return [
    task.dueDate ? `마감 ${formatMonthDay(task.dueDate)}` : '마감 없음',
    task.repetitionsPerDay ? `하루 ${task.repetitionsPerDay}번` : '',
    total > 0 ? `${done} / ${total}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * 이미 진행 중인 과제가 있다는 안내. 서버는 과제를 여러 개 받아 주지만, 이용자 아이패드에는 모두 나타나고
 * 칭찬 스티커는 과제 종류로 하루 1장만 받으므로, 같은 이용자에게 또 배정하기 전에 먼저 보여 줍니다.
 */
function ExistingAssignments({ tasks }: { tasks: TaskView[] | null }) {
  if (tasks === null) {
    return (
      <p className="assign__existing assign__existing--soft" role="status">
        진행 중인 과제를 확인하지 못했어요. 이미 배정했는지 이용자 개요에서 확인해 주세요.
      </p>
    )
  }
  if (tasks.length === 0) return null
  const shown = tasks.slice(0, MAX_SHOWN_EXISTING)
  const more = tasks.length - shown.length
  return (
    <section className="assign__existing" aria-labelledby="assign-existing">
      <img src={alertIcon} alt="" width={20} height={20} className="assign__existing-icon" />
      <div className="assign__existing-body">
        <h2 id="assign-existing" className="assign__existing-title">
          이미 진행 중인 과제가 {tasks.length}개 있어요
        </h2>
        <ul className="assign__existing-list">
          {shown.map((task) => (
            <li key={task.id}>
              <strong>{assignmentTitle(task)}</strong>
              <span className="assign__hint">{taskSummary(task)}</span>
            </li>
          ))}
          {more > 0 && <li className="assign__hint">외 {more}개 더 있어요</li>}
        </ul>
        <p className="assign__hint">
          새로 배정하면 아이 아이패드의 “오늘의 학습”에 함께 나타나요. 과제로 받는 칭찬 스티커는
          하루에 1장이라, 과제가 여러 개여도 더 받지는 않아요.
        </p>
      </div>
    </section>
  )
}

function AssignmentForm({
  learner,
  categories: serverCategories,
  contents,
  catalog,
  existing,
}: FormProps) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [category, setCategory] = useState(ALL)
  const [shownCount, setShownCount] = useState(WORDS_PAGE_SIZE)
  // 고른 순서대로 배정되도록 배열로 둡니다.
  const [selected, setSelected] = useState<SelectedItem[]>([])
  const [draft, setDraft] = useState('')
  const [showDraftError, setShowDraftError] = useState(false)
  const draftInput = useRef<HTMLInputElement>(null)
  const [days, setDays] = useState<(typeof PERIOD_OPTIONS)[number]['value']>('7')
  const [repetitions, setRepetitions] = useState(1)
  const [instruction, setInstruction] = useState('')
  const [unit, setUnit] = useState<AssignmentUnit>(
    isUnit(learner.learningPlan.unit) ? learner.learningPlan.unit : 'word',
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const [confirmOpen, setConfirmOpen] = useState(false)
  // 같은 내용을 다시 보낼 때(네트워크 오류 뒤 재시도) 같은 키를 써서 중복 배정을 막습니다.
  const pending = useRef<{ signature: string; key: string }>(undefined)

  const today = todayInSeoul()
  const dueDate = addDays(today, Number(days))
  const { categories, choices } = catalog
    ? catalogChoices(catalog)
    : { categories: serverCategories, choices: contentChoices(contents) }
  const selectedIds = new Set(selected.map((item) => item.id))
  const categoryName = new Map(categories.map((item) => [item.id, item.name]))
  const visible = category === ALL ? choices : choices.filter((c) => c.categoryId === category)
  const shownWords = visible.slice(0, shownCount)
  const hiddenCount = visible.length - shownWords.length
  const customItems = selected.filter((item) => 'customText' in item.target)
  const text = cleanSentence(draft)
  const draftItem = { id: 'custom:' + text, text, target: { customText: text } }
  function validateDraft() {
    if (!validSentence(text)) return '한글 단어나 문장을 문장부호 포함 80자 이내로 입력해 주세요.'
    if (selectedIds.has(draftItem.id)) return '이미 추가한 문구예요.'
    if (selected.length >= MAX_CONTENTS)
      return `한 과제에 최대 ${MAX_CONTENTS}개까지 담을 수 있어요.`
    return ''
  }
  const draftError = text ? validateDraft() : ''
  const items = text && !draftError ? [...selected, draftItem] : selected
  // 이미 배정된 과제에 들어 있는 단어를 또 고르면 어떤 단어인지 알려 줍니다.
  const existingKeys = assignmentWordKeys(existing ?? [])
  const repeated = items.filter((item) => existingKeys.has(item.id)).map((item) => item.text)

  function toggle(choice: SelectedItem, checked: boolean) {
    setSelected((current) => {
      if (!checked) return current.filter((item) => item.id !== choice.id)
      return current.length >= MAX_CONTENTS || current.some((item) => item.id === choice.id)
        ? current
        : [...current, choice]
    })
  }

  function addDraft() {
    if (!text || saving) return
    setShowDraftError(Boolean(draftError))
    if (!draftError) {
      setSelected(items)
      setDraft('')
    }
    draftInput.current?.focus()
  }

  /** 이미 진행 중인 과제가 있으면 한 번 더 확인한 뒤(confirmed) 배정합니다. */
  async function submit(confirmed = false) {
    if (saving) return
    if (draftError) {
      setShowDraftError(true)
      draftInput.current?.focus()
      return
    }
    if (!items.length) return
    if (!confirmed && existing && existing.length > 0) {
      setConfirmOpen(true)
      return
    }
    setConfirmOpen(false)
    const targets = items.map((item) => item.target)
    const request: AssignmentRequest = {
      ...(targets.every((target) => 'contentId' in target)
        ? { contentIds: targets.map((target) => target.contentId) }
        : { targets }),
      targetPhones: [],
      unit,
      dueDate,
      repetitionsPerDay: repetitions,
      instruction: instruction.trim(),
      feedbackOrder: 'lip_then_sound',
    }
    const signature = JSON.stringify(request)
    if (pending.current?.signature !== signature) {
      pending.current = { signature, key: crypto.randomUUID() }
    }
    setSaving(true)
    setError(undefined)
    try {
      await createAssignment(learner.learnerId, request, pending.current.key)
      navigate(therapistUserPath(learner.learnerId), { state: { assigned: true } })
    } catch (caught) {
      setError(submitMessage(caught))
      setSaving(false)
    }
  }

  const preview = items.length
    ? items.map((item) => item.text).join(' · ')
    : '연습할 단어나 문장을 골라 주세요'
  const trimmed = instruction.trim()

  return (
    <div className="assign">
      <LearnerHeader learner={learner} current="assignments" />

      <ExistingAssignments tasks={existing} />

      {error && (
        <p className="assign__error" role="alert">
          {error}
        </p>
      )}

      <div className="assign__grid">
        <section className="assign__card" aria-labelledby="assign-pick">
          <h2 id="assign-pick" className="assign__card-title">
            소리·단어 고르기
          </h2>
          <div className="assign__field">
            <label className="assign__label" htmlFor="assign-custom">
              자유 단어·문장
            </label>
            <div className="assign__custom-row">
              <input
                ref={draftInput}
                id="assign-custom"
                className="assign__text-input"
                value={draft}
                disabled={saving}
                placeholder="예) 토끼가 풀을 먹어요."
                aria-describedby="assign-custom-help"
                aria-invalid={showDraftError && Boolean(draftError)}
                onChange={(event) => {
                  setDraft(event.target.value)
                  setShowDraftError(false)
                }}
                onKeyDown={(event) => {
                  if (
                    event.key === 'Enter' &&
                    !event.nativeEvent.isComposing &&
                    event.nativeEvent.keyCode !== 229
                  ) {
                    event.preventDefault()
                    addDraft()
                  }
                }}
              />
              <Button variant="tonal" disabled={saving || !text} onClick={addDraft}>
                추가
              </Button>
            </div>
            <p id="assign-custom-help" className="assign__hint" aria-live="polite">
              {showDraftError && draftError
                ? draftError
                : '한 번에 한 단어나 문장을 입력해 주세요. 문구 하나당 최대 80자예요.'}
            </p>
            {customItems.length > 0 && (
              <ul className="assign__custom-items" aria-label="추가한 자유 단어·문장">
                {customItems.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      disabled={saving}
                      aria-label={`${item.text} 삭제`}
                      onClick={() => toggle(item, false)}
                    >
                      {item.text} <span aria-hidden="true">×</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {categories.length > 0 && (
            <ChoiceChips
              options={[
                { value: ALL, label: '전체' },
                ...categories.map((c) => ({ value: c.id, label: c.name })),
              ]}
              value={category}
              onChange={(next) => {
                setCategory(next)
                setShownCount(WORDS_PAGE_SIZE)
              }}
              label="단어 분류"
              className="assign__categories"
            />
          )}
          {visible.length === 0 ? (
            <p className="assign__hint">고를 수 있는 단어가 아직 없어요.</p>
          ) : (
            <ul className="assign__words">
              {shownWords.map((choice) => (
                <li key={choice.id} className="assign__word">
                  <Checkbox
                    label={
                      <>
                        <strong className="assign__word-text">{choice.text}</strong>
                        {choice.pronunciation && (
                          <>
                            {' '}
                            <span className="assign__word-sound">[{choice.pronunciation}]</span>
                          </>
                        )}
                      </>
                    }
                    checked={selectedIds.has(choice.id)}
                    disabled={
                      saving || (!selectedIds.has(choice.id) && selected.length >= MAX_CONTENTS)
                    }
                    onChange={(event) => toggle(choice, event.target.checked)}
                  />
                  {category === ALL && (
                    <span className="assign__word-tag">
                      {categoryName.get(choice.categoryId) ?? ''}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {hiddenCount > 0 && (
            <Button
              size="md"
              variant="tonal"
              fullWidth
              onClick={() => setShownCount((count) => count + WORDS_PAGE_SIZE)}
            >
              더보기 ({hiddenCount}개 더)
            </Button>
          )}
          <p className="assign__hint" aria-live="polite">
            {items.length === 0
              ? `연습할 단어나 문장을 골라 주세요 (최대 ${MAX_CONTENTS}개)`
              : `${items.length}개 선택`}
          </p>
        </section>

        <section className="assign__card" aria-labelledby="assign-settings">
          <h2 id="assign-settings" className="assign__card-title">
            배정 설정
          </h2>

          <div className="assign__field">
            <h3 className="assign__label">기간</h3>
            <div className="assign__period">
              <ChoiceChips options={PERIOD_OPTIONS} value={days} onChange={setDays} label="기간" />
              <span className="assign__hint">마감 {formatMonthDayWeekday(dueDate)}</span>
            </div>
          </div>

          <div className="assign__field">
            <h3 className="assign__label">하루 연습 횟수</h3>
            <div className="assign__stepper">
              <button
                type="button"
                className="assign__step"
                aria-label="하루 연습 횟수 줄이기"
                disabled={repetitions <= 1}
                onClick={() => setRepetitions((count) => Math.max(1, count - 1))}
              >
                −
              </button>
              <output className="assign__count" aria-live="polite">
                {repetitions}번씩
              </output>
              <button
                type="button"
                className="assign__step"
                aria-label="하루 연습 횟수 늘리기"
                disabled={repetitions >= MAX_REPETITIONS}
                onClick={() => setRepetitions((count) => Math.min(MAX_REPETITIONS, count + 1))}
              >
                +
              </button>
            </div>
          </div>

          <div className="assign__field">
            <label className="assign__label" htmlFor="assign-instruction">
              치료사 지시 (이용자에게 보여요)
            </label>
            <textarea
              id="assign-instruction"
              className="assign__textarea"
              rows={4}
              maxLength={MAX_INSTRUCTION}
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              placeholder="예: 입술을 먼저 동그랗게 모으고 시작해요."
            />
          </div>

          <div className="assign__field">
            <h3 className="assign__label">연습 단위</h3>
            <ChoiceChips options={UNIT_CHOICES} value={unit} onChange={setUnit} label="연습 단위" />
            <p className="assign__hint">
              음절 → 단어 → 구 → 문장 순서로 올라가요. 단계가 오르면 알려드려요.
            </p>
          </div>

          <h3 className="assign__label">완료 보상</h3>
          <div className="assign__box assign__box--reward">
            <img src={starIcon} alt="" width={20} height={20} />
            <div>
              <p className="assign__box-title assign__box-title--brand">칭찬 스티커 1장</p>
              <p className="assign__hint">끝까지 하면 받아요. 맞은 개수와는 상관없어요.</p>
            </div>
          </div>

          <div className="assign__box">
            <img src={infoIcon} alt="" width={18} height={18} />
            <div>
              <p className="assign__box-title">피드백: 입술과 소리를 함께 분석해요</p>
              <p className="assign__hint">
                다르게 들린 소리와 입술·혀 안내를 한 화면에서 함께 알려줘요.
              </p>
            </div>
          </div>
        </section>

        <aside className="assign__preview" aria-label="아이 아이패드 미리보기">
          <h2 className="assign__preview-title">아이 아이패드에는 이렇게 보여요</h2>
          <div className="assign__preview-card">
            <p className="assign__preview-from">
              <span className="assign__preview-avatar" aria-hidden="true">
                {(user?.displayName ?? '치').slice(0, 1)}
              </span>
              {user?.displayName ? `${user.displayName} 치료사의 과제` : '치료사의 과제'}
            </p>
            <p className="assign__preview-words">{preview}</p>
            {trimmed && <p className="assign__preview-note">“{trimmed}”</p>}
            <p className="assign__preview-tags">
              <span className="assign__tag">
                마감 {formatMonthDayWeekday(dueDate).slice(0, 5)} · 하루 {repetitions}번
              </span>
              <span className="assign__tag assign__tag--sticker">스티커 1장</span>
            </p>
          </div>
          <p className="assign__hint assign__preview-foot">
            배정하면 아이 아이패드의 “오늘의 학습”에 먼저 나타나요.
          </p>
        </aside>
      </div>

      <div className="assign__bar">
        <p className="assign__bar-summary" aria-live="polite">
          {items.length === 0
            ? '연습할 단어나 문장을 골라 주세요'
            : `선택 ${items.length}개 · 마감 ${formatMonthDayWeekday(dueDate)} · 하루 ${repetitions}번`}
        </p>
        <div className="assign__bar-actions">
          <ButtonLink size="md" variant="secondary" to={therapistUserPath(learner.learnerId)}>
            취소
          </ButtonLink>
          <Button
            size="md"
            disabled={saving || (!selected.length && !text)}
            onClick={() => void submit()}
          >
            {saving ? '배정하는 중…' : '배정하기'}
          </Button>
        </div>
      </div>

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="이미 진행 중인 과제가 있어요"
        description={`${learner.alias}에게 진행 중인 과제가 ${existing?.length ?? 0}개 있어요. 새 과제를 더 배정할까요?`}
        actions={
          <>
            <Button fullWidth onClick={() => setConfirmOpen(false)}>
              돌아가기
            </Button>
            <Button variant="secondary" fullWidth onClick={() => void submit(true)}>
              추가로 배정하기
            </Button>
          </>
        }
      >
        {confirmOpen && (
          <div className="assign__confirm">
            <ul className="assign__existing-list">
              {(existing ?? []).slice(0, MAX_SHOWN_EXISTING).map((task) => (
                <li key={task.id}>
                  <strong>{assignmentTitle(task)}</strong>
                  <span className="assign__hint">{taskSummary(task)}</span>
                </li>
              ))}
            </ul>
            {repeated.length > 0 && (
              <div className="assign__repeated">
                <p className="assign__hint">이미 배정된 단어가 들어 있어요</p>
                <ul className="assign__chips">
                  {repeated.map((word) => (
                    <li key={word} className="assign__chip">
                      {word}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}

/**
 * Figma 05 · 과제 배정(#60): 단어를 고르고(서버의 연습 콘텐츠, 없으면 서버 기본 카탈로그 단어), 기간·하루 연습 횟수·치료사 지시·연습 단위를 정해 배정합니다.
 * 계약에 없는 것은 만들지 않았습니다. 시안의 소리별 분류(입술 소리·받침·기식…)와 단어마다의 소리 표시는
 * 콘텐츠에 해당 정보가 없어서 서버의 카테고리로 나누고, 시범 운영 영상 피드백 켜기/끄기는 과제 필드에 없어서 뺐습니다.
 */
export function AssignmentPage() {
  const { learnerId = '' } = useParams()
  const { load, reload } = useLoad(
    async (signal) => {
      const [learner, categories, contents, assignments] = await Promise.all([
        getLearner(learnerId, signal),
        getContentCategories(signal),
        getAllContents(signal),
        // 진행 중인 과제를 못 불러와도 배정은 할 수 있어서, 못 불러왔다는 표시(null)만 남깁니다.
        listLearnerAssignments(learnerId, signal).then(
          (list) => list.items,
          (error: unknown) => {
            if (signal.aborted) throw error
            return null
          },
        ),
      ])
      const catalog = contents.length ? null : await getPracticeCatalog(signal)
      return {
        learner,
        categories,
        contents,
        catalog,
        existing: assignments && activeAssignments(assignments, todayInSeoul()),
      }
    },
    [learnerId],
  )

  if (load.status === 'loading') return <LoadingState />
  if (load.status === 'error') {
    if (load.error instanceof ApiError && load.error.status === 404) {
      return (
        <EmptyState
          title="찾을 수 없는 이용자예요"
          description="내가 담당하는 이용자만 볼 수 있어요. 목록에서 다시 골라 주세요."
          actions={<ButtonLink to={PATHS.therapistAssignments}>이용자 고르기</ButtonLink>}
        />
      )
    }
    return (
      <ErrorState
        type="block"
        title="과제 배정 화면을 불러오지 못했어요"
        description="네트워크 연결을 확인한 뒤 다시 시도해 주세요."
        actions={<Button onClick={reload}>다시 불러오기</Button>}
      />
    )
  }

  const { learner, categories, contents, catalog, existing } = load.data
  if (learner.status !== 'active') {
    return (
      <EmptyState
        title="아직 과제를 배정할 수 없어요"
        description="이용 중인 이용자에게만 과제를 배정할 수 있어요. 초대한 보호자가 가입하면 배정할 수 있어요."
        actions={<ButtonLink to={therapistUserPath(learner.learnerId)}>이용자 상세로</ButtonLink>}
      />
    )
  }
  return (
    <AssignmentForm
      key={learner.learnerId}
      learner={learner}
      categories={categories}
      contents={contents}
      catalog={catalog}
      existing={existing}
    />
  )
}
