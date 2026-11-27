import { useEffect, useId, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router'
import { getContent } from '../../api/content.ts'
import { getKidToday } from '../../api/kid.ts'
import { isAssignedMaterial } from '../../api/guards.ts'
import { useAuth } from '../../auth/useAuth.ts'
import { ApiError } from '../../api/client.ts'
import { createPracticeSession } from '../../api/practice.ts'
import cameraIcon from '../../assets/icons/camera.svg'
import type { Direction } from '../../chimera/lesson.ts'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { PATHS } from '../../routes/paths.ts'
import { AvatarGuide, type GuideNotes } from '../practice/AvatarGuide.tsx'
import { presetMaterial, type PracticeMaterial } from '../practice/material.ts'
import { PracticeStartError } from '../practice/PracticeStartError.tsx'
import { loadRun } from './assignmentRun.ts'
import { HintBubble } from './HintBubble.tsx'
import { kidSteps } from './kidNotes.ts'
import { catalogWord, unitName } from './kidWords.ts'
import './Kid.css'

/**
 * Figma 15 · iPad · 학습 지도: 단어 하나를 ① 입 모양 따라 하기(아바타) ② 소리 내기로 나눠 알려 주고,
 * "말하기 시작"으로 카메라·마이크를 함께 켜는 녹음으로 갑니다.
 * 단어는 주소의 `key`(미리 정해 둔 단어) 또는 `content`(서버 콘텐츠)로 정하고, 치료사 숙제면 `assignment`가 함께 있습니다.
 */
export function KidGuidePage() {
  const [params] = useSearchParams()
  const key = params.get('key')
  const contentId = params.get('content')
  const assignmentId = params.get('assignment')
  const { deviceLearnerId } = useAuth()
  const snapshot = useLocation().state?.material

  const word = catalogWord(key)
  const { load, reload } = useLoad(
    async (signal): Promise<PracticeMaterial | null> => {
      if (word) return presetMaterial(word)
      if (!contentId) return null
      if (assignmentId && isAssignedMaterial(snapshot) && snapshot.contentId === contentId) {
        return { ...snapshot, id: snapshot.contentId, revision: snapshot.contentRevision }
      }
      try {
        return await getContent(contentId, signal)
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404 && assignmentId && deviceLearnerId))
          throw error
        const today = await getKidToday(deviceLearnerId, signal)
        const material = today.assignments
          .find((item) => item.id === assignmentId)
          ?.materials.find((item) => item.contentId === contentId)
        if (!material) throw error
        return { ...material, id: material.contentId, revision: material.contentRevision }
      }
    },
    [key, contentId, assignmentId, deviceLearnerId, snapshot],
  )

  if (load.status === 'loading') return <LoadingState />
  if (load.status === 'error') {
    return (
      <section className="kresult" role="alert">
        <h1 className="kresult__title">단어를 불러오지 못했어요</h1>
        <p className="khome__sub">잠시 뒤에 다시 해 봐요.</p>
        <div className="kguide__buttons kresult__buttons">
          <button type="button" className="kbtn kbtn--secondary" onClick={reload}>
            다시 불러오기
          </button>
          <Link to={PATHS.kidHome} className="kbtn kbtn--primary">
            오늘의 연습으로
          </Link>
        </div>
      </section>
    )
  }
  // 주소의 단어가 없거나 알 수 없으면 오늘의 학습으로 돌려보냅니다.
  if (!load.data) return <Navigate to={PATHS.kidHome} replace />
  return (
    <Guide
      material={load.data}
      catalogKey={word?.id ?? null}
      assignmentId={assignmentId}
      note={word?.hint ?? null}
    />
  )
}

function Guide({
  material,
  catalogKey,
  assignmentId,
  note,
}: {
  material: PracticeMaterial
  catalogKey: string | null
  assignmentId: string | null
  note: string | null
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const { deviceLearnerId } = useAuth()
  const state = location.state as { instruction?: unknown; unit?: unknown } | null
  // 숙제의 여러 문장을 차례로 하는 중이면 몇 번째인지 보여 줍니다.
  const run = assignmentId && deviceLearnerId ? loadRun(deviceLearnerId, assignmentId) : null
  const noun = run?.steps.every((step) => step.material?.kind === 'sentence') ? '문장' : '단어'
  const instruction =
    typeof state?.instruction === 'string' && state.instruction ? state.instruction : null
  const unit = typeof state?.unit === 'string' ? state.unit : null

  const [replay, setReplay] = useState(0)
  /** 입 모양을 보는 방향: 정면은 입술, 측면은 혀가 잘 보입니다. */
  const [view, setView] = useState<Direction>('front')
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<unknown>()
  /** 단어마다 있는 한 줄 설명(소리 내는 방법). "설명 다시 보기"를 누르면 말풍선으로 보여 줍니다. */
  const guideStep = material.guideSteps[0]?.instruction ?? note
  const [hintOpen, setHintOpen] = useState(false)
  /** 아바타가 지금 보여 주는 소리의 단계별 설명. 아이가 읽기 쉬운 말로 바꿔 쓰고, 없으면 단어 설명 한 줄을 씁니다. */
  const [guide, setGuide] = useState<GuideNotes>({ syllable: null, notes: [] })
  const steps =
    guide.notes.length > 0 ? kidSteps(guide.notes) : guideStep ? [{ text: guideStep }] : []
  const hintId = useId()

  // Esc로 말풍선을 닫습니다.
  useEffect(() => {
    if (!hintOpen) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setHintOpen(false)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [hintOpen])

  async function start() {
    if (starting) return
    setStarting(true)
    setError(undefined)
    try {
      if (catalogKey) {
        navigate(PATHS.kidRecording, {
          state: {
            draft: assignmentId ? { catalogKey, assignmentId } : { catalogKey },
            startKey: crypto.randomUUID(),
          },
        })
        return
      }
      const { session } = await createPracticeSession(
        {
          contentId: material.id,
          contentRevision: material.revision,
          ...(assignmentId ? { assignmentId } : {}),
        },
        crypto.randomUUID(),
      )
      navigate(PATHS.kidRecording, { state: { sessionId: session.id } })
    } catch (caught) {
      setError(caught)
      setStarting(false)
    }
  }

  return (
    <div className="kguide">
      <header className="kguide__head">
        <div className="kguide__head-text">
          <p className="kguide__tags">
            <span className={assignmentId ? 'kpill kpill--pink' : 'kpill kpill--mint'}>
              {assignmentId ? '선생님 숙제' : '내가 고른 것'}
            </span>
            <span className="kpill kpill--subtle">{unitName(unit)}</span>
          </p>
          <h1 className="kguide__title">{material.practiceText}</h1>
          <p className="kguide__sub">
            {assignmentId ? '선생님이랑 한 소리를 집에서 또 해 봐요' : '천천히 따라 해 봐요'}
          </p>
        </div>
        {assignmentId ? (
          <Link to={PATHS.kidHome} className="kbtn kbtn--secondary">
            나중에 하기
          </Link>
        ) : (
          <Link to={PATHS.kidChoose} className="kbtn kbtn--secondary">
            단어 바꾸기
          </Link>
        )}
      </header>

      {run && !run.finished && (run.steps.length > 1 || run.repetitions > 1) && (
        <p className="kguide__progress" role="status">
          {run.steps.length > 1 && (
            <>
              {noun} {Math.min(run.done + 1, run.steps.length)} / {run.steps.length}
            </>
          )}
          {run.steps.length > 1 && run.repetitions > 1 && ' · '}
          {run.repetitions > 1 && (
            <>
              하루 {run.repetitions}번 중 {Math.min(run.set + 1, run.repetitions)}번째
            </>
          )}
        </p>
      )}

      {instruction && (
        <p className="kguide__note">
          <span className="kguide__teacher" aria-hidden="true">
            선
          </span>
          <span>선생님: “{instruction}”</span>
        </p>
      )}

      <div className="kguide__steps">
        <section className="kstep" aria-labelledby="kstep-1">
          <h2 id="kstep-1" className="kstep__title">
            <span className="kstep__num" aria-hidden="true">
              1
            </span>
            입 모양 따라 하기
            <span className="kview" role="group" aria-label="입 모양 보는 방향">
              {(['front', 'side'] as const).map((direction) => (
                <button
                  key={direction}
                  type="button"
                  className="kview__button"
                  aria-pressed={view === direction}
                  onClick={() => setView(direction)}
                >
                  {direction === 'front' ? '정면' : '측면'}
                </button>
              ))}
            </span>
          </h2>
          <p className="kstep__text">화면의 입 모양을 보고 따라 해요.</p>
          <div className="kstep__guide">
            <AvatarGuide
              key={material.id}
              content={material}
              replayToken={replay}
              chimeraSide
              view={view}
              onNotes={setGuide}
            />
          </div>
        </section>

        <section className="kstep" aria-labelledby="kstep-2">
          <h2 id="kstep-2" className="kstep__title">
            <span className="kstep__num" aria-hidden="true">
              2
            </span>
            소리 내기
          </h2>
          <p className="kstep__text">
            “{material.practiceText}” 하고 말해 봐요. 끝나면 입 모양부터 보여줘요.
          </p>
          <div className="kstep__rec">
            <p className="kstep__hint">
              <img src={cameraIcon} alt="" width={24} height={24} />
              카메라와 마이크가 같이 켜져요
            </p>
            <button
              type="button"
              className="kbtn kbtn--primary kstep__record"
              disabled={starting}
              onClick={() => void start()}
            >
              {starting ? '준비하는 중…' : '말하기 시작'}
            </button>
            <p className="kstep__small">카메라 영상은 이 아이패드 안에서만 써요</p>
          </div>
        </section>
      </div>

      {error !== undefined && (
        <PracticeStartError
          error={error}
          message={
            error instanceof ApiError && error.code === 'ACTIVE_SESSION_EXISTS'
              ? '아직 끝내지 못한 연습이 있어요. 잠시 뒤에 다시 해 봐요.'
              : '연습을 시작하지 못했어요. 다시 눌러 주세요.'
          }
        />
      )}

      <div className="kguide__buttons">
        <div className="kguide__help">
          {hintOpen && steps.length > 0 && (
            <HintBubble
              id={hintId}
              syllable={guide.syllable}
              steps={steps}
              onClose={() => setHintOpen(false)}
            />
          )}
          <button
            type="button"
            className="kbtn kbtn--secondary"
            aria-expanded={steps.length > 0 ? hintOpen : undefined}
            aria-controls={hintOpen && steps.length > 0 ? hintId : undefined}
            onClick={() => {
              setReplay((count) => count + 1)
              setHintOpen(true)
            }}
          >
            설명 다시 보기
          </button>
        </div>
        <button
          type="button"
          className="kbtn kbtn--primary"
          disabled={starting}
          onClick={() => void start()}
        >
          연습 시작
        </button>
      </div>
    </div>
  )
}
