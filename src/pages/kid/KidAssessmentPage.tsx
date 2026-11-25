import { useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router'
import { completeAssessment } from '../../api/assessments.ts'
import type { TaskView } from '../../api/types.ts'
import checkIcon from '../../assets/kid/icon-check-white-12.svg'
import infoIcon from '../../assets/kid/icon-info-sub.svg'
import micIcon from '../../assets/kid/icon-mic-white.svg'
import mouthGuide from '../../assets/kid/mouth-guide.png'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Mascot } from '../../components/Mascot.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { Switch } from '../../components/Switch.tsx'
import { PATHS } from '../../routes/paths.ts'
import { usePhoneTake } from '../practice/usePhoneTake.ts'
import {
  ASSESSMENT_WORD_COUNT,
  assessmentWords,
  clearDoneSessions,
  finishAssessmentSession,
  openAssessmentSession,
  readDoneSessions,
  writeDoneSessions,
  type AssessmentWord,
} from './assessmentSession.ts'
import { useKidStart } from './useKidStart.ts'
import './Kid.css'
import './KidAssessment.css'

/**
 * Figma 13 · 시작 평가(아이패드): "처음 말해 보기" 단어 8개를 한 개씩 읽습니다. 처음 쓰거나 치료사가 다시 지정했을 때만 열리고,
 * 8개를 마치면 서버가 평가를 끝내(지정 해제) 오늘의 학습(14)으로 갑니다. 평가 중에는 맞았는지 틀렸는지·고쳐 주는 말을 보여 주지 않고,
 * 쉬었다 와도 마친 문항부터 이어서 합니다. 지정된 평가가 없으면 오늘의 학습으로 보냅니다.
 */
export function KidAssessmentPage() {
  const { load, reload } = useKidStart()

  if (load.status === 'loading') return <LoadingState message="준비하고 있어요…" />
  if (load.status === 'error') {
    return (
      <div className="kid-page kid-page--center">
        <ErrorState
          type="block"
          title="준비하지 못했어요"
          description="인터넷 연결을 확인하고 다시 시도해 주세요."
          actions={
            <button type="button" className="kid-btn kid-btn--primary" onClick={reload}>
              다시 시도
            </button>
          }
        />
      </div>
    )
  }
  const { assessment } = load.data
  if (!assessment) return <Navigate to={PATHS.kidHome} replace />
  return <AssessmentRun assessment={assessment} />
}

function AssessmentRun({ assessment }: { assessment: TaskView }) {
  const navigate = useNavigate()
  const words = assessmentWords(assessment.catalogKeys ?? [])
  const [doneIds, setDoneIds] = useState(() => readDoneSessions(assessment.id))
  const [finishing, setFinishing] = useState(false)
  const [finishError, setFinishError] = useState(false)

  const validWords = words.length === ASSESSMENT_WORD_COUNT
  const index = doneIds.length

  async function finish(ids: string[]) {
    setFinishing(true)
    setFinishError(false)
    try {
      await completeAssessment(assessment.id, ids)
      clearDoneSessions(assessment.id)
      navigate(PATHS.kidHome, { replace: true })
    } catch {
      setFinishError(true)
      setFinishing(false)
    }
  }

  // 문항을 모두 마쳤는데 평가를 끝내지 못한 채 돌아온 경우(예: 마지막에 네트워크가 끊김)에는 바로 이어서 끝냅니다.
  const resumed = useRef(false)
  useEffect(() => {
    if (!validWords || index < ASSESSMENT_WORD_COUNT || resumed.current) return
    resumed.current = true
    void finish(doneIds)
    // 이어서 끝내기는 화면이 열릴 때 한 번만 합니다.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [])

  function wordDone(sessionId: string) {
    const next = [...doneIds, sessionId]
    writeDoneSessions(assessment.id, next)
    setDoneIds(next)
    if (next.length === ASSESSMENT_WORD_COUNT) void finish(next)
  }

  if (!validWords) {
    return (
      <div className="kid-page kid-page--center">
        <ErrorState
          type="block"
          title="평가 문항을 불러오지 못했어요"
          description="선생님께 알려 주세요. 잠시 뒤 다시 열어 볼 수도 있어요."
          actions={
            <button
              type="button"
              className="kid-btn kid-btn--secondary"
              onClick={() => navigate(PATHS.kidWho)}
            >
              처음으로
            </button>
          }
        />
      </div>
    )
  }

  if (index >= ASSESSMENT_WORD_COUNT) {
    return (
      <div className="kid-page kid-page--center">
        {finishError ? (
          <ErrorState
            type="block"
            title="평가를 마무리하지 못했어요"
            description="인터넷 연결을 확인하고 다시 시도해 주세요. 한 문항은 이미 저장돼 있어요."
            actions={
              <button
                type="button"
                className="kid-btn kid-btn--primary"
                onClick={() => void finish(doneIds)}
              >
                다시 시도
              </button>
            }
          />
        ) : (
          <>
            <Mascot mood="cheer" size={96} />
            <p className="kid-page__title">다 했어요!</p>
            <LoadingState message={finishing ? '마무리하고 있어요…' : '잠시만요…'} />
          </>
        )}
      </div>
    )
  }

  return (
    <div className="kid-assess">
      <aside className="kid-assess__progress">
        <h1 className="kid-assess__title">처음 말해 보기</h1>
        <p className="kid-assess__count">
          {index + 1} / {ASSESSMENT_WORD_COUNT} · 약 5분
        </p>
        <ol className="kid-assess__words" aria-label="평가 단어 목록">
          {words.map((word, position) => (
            <li
              key={word.key}
              className={
                position < index
                  ? 'kid-word kid-word--done'
                  : position === index
                    ? 'kid-word kid-word--current'
                    : 'kid-word'
              }
              aria-current={position === index ? 'step' : undefined}
            >
              <span className="kid-word__dot" aria-hidden="true">
                {position < index ? (
                  <img src={checkIcon} alt="" width={12} height={12} />
                ) : (
                  position + 1
                )}
              </span>
              <span className="kid-word__text">{word.text}</span>
              {position < index && <span className="visually-hidden">마쳤어요</span>}
            </li>
          ))}
        </ol>
        <p className="kid-assess__rest">쉬었다 해도 돼요.</p>
      </aside>

      <AssessmentWordStep
        key={words[index].key}
        word={words[index]}
        position={index}
        assessmentId={assessment.id}
        onDone={wordDone}
      />
    </div>
  )
}

/**
 * 단어 하나를 읽고 저장하는 단계. 단어마다 새로 열려서 카메라·녹음 상태가 이어지지 않습니다.
 * 저장이 끝나면 그 세션을 마치고 다음 단어로 넘어가며, 결과(맞고 틀림)는 보여 주지 않습니다.
 */
function AssessmentWordStep({
  word,
  position,
  assessmentId,
  onDone,
}: {
  word: AssessmentWord
  position: number
  assessmentId: string
  onDone: (sessionId: string) => void
}) {
  const [showMouth, setShowMouth] = useState(false)
  const sessionKey = useRef(crypto.randomUUID())
  const opened = useRef<ReturnType<typeof openAssessmentSession> | null>(null)
  const startWhenReady = useRef(false)

  const {
    video,
    phase,
    message,
    elapsed,
    serverError,
    connectCamera,
    record,
    retrySave,
    finishRecording,
  } = usePhoneTake({
    resolveSession: async () => {
      opened.current ??= openAssessmentSession(word.key, assessmentId, sessionKey.current)
      try {
        return (await opened.current).session
      } catch (error) {
        opened.current = null
        throw error
      }
    },
    onSaved: async ({ session }) => {
      await finishAssessmentSession(session.id)
      onDone(session.id)
    },
  })

  // 카메라가 준비되면 "말하기 시작"을 누른 아이를 위해 바로 녹음을 시작합니다.
  useEffect(() => {
    if (phase === 'ready' && startWhenReady.current) {
      startWhenReady.current = false
      void record()
    }
  }, [phase, record])

  function start() {
    if (phase === 'ready') void record()
    else if (phase === 'idle' || phase === 'error') {
      startWhenReady.current = true
      void connectCamera()
    }
  }

  const live = phase === 'warming' || phase === 'ready' || phase === 'recording'
  const processing = phase === 'inferring' || phase === 'saving' || phase === 'finishing'
  const recording = phase === 'recording'

  return (
    <>
      <section className="kid-assess__prompt" aria-live="polite">
        <Mascot mood="happy" size={96} label="" />
        <span className="kid-pill kid-pill--ask">{position + 1}번째 단어</span>
        <p className="kid-assess__word" lang="ko">
          {word.text}
        </p>
        <p className="kid-page__body">이 말을 읽어 봐요</p>

        {(phase === 'idle' || phase === 'loading' || phase === 'warming' || phase === 'ready') && (
          <button
            type="button"
            className="kid-assess__record"
            disabled={phase === 'loading' || phase === 'warming'}
            onClick={start}
          >
            <img src={micIcon} alt="" width={24} height={24} />
            {phase === 'loading' || phase === 'warming' ? '준비하고 있어요' : '말하기 시작'}
          </button>
        )}
        {recording && (
          <button
            type="button"
            className="kid-assess__record kid-assess__record--live"
            disabled={elapsed < 1.2}
            onClick={finishRecording}
          >
            다 말했어요
          </button>
        )}
        {processing && (
          <p className="kid-assess__status" role="status">
            잘 들었어요. 잠깐만 기다려 줘요…
          </p>
        )}
        {recording && (
          <p className="kid-assess__status" role="status">
            듣고 있어요 · {Math.floor(elapsed)}초
          </p>
        )}
        {(phase === 'error' || phase === 'retry') && (
          <div className="kid-assess__problem" role="alert">
            <p>{message || '다시 해 볼까요?'}</p>
            <button
              type="button"
              className="kid-btn kid-btn--primary"
              onClick={phase === 'retry' ? () => void retrySave() : start}
            >
              {phase === 'retry' ? '다시 보내기' : '다시 해 볼게요'}
            </button>
          </div>
        )}
        {serverError !== undefined && (
          <p className="kid-assess__status" role="alert">
            서버와 이어지지 않았어요. 잠시 뒤 다시 해 봐요.
          </p>
        )}

        <ul className="kid-assess__notes">
          {[
            '시험이 아니에요. 지금 말하는 모습만 봐요.',
            '틀려도 괜찮아요. 선생님이랑 나중에 같이 봐요.',
            '오늘은 고쳐 주는 말이 안 나와요.',
          ].map((text) => (
            <li key={text}>
              <img src={infoIcon} alt="" width={14} height={14} />
              {text}
            </li>
          ))}
        </ul>
      </section>

      <aside className="kid-assess__camera" aria-label="카메라">
        <div className="kid-assess__camera-head">
          <h2 className="kid-assess__title">카메라</h2>
          <span className="kid-pill kid-pill--ok kid-pill--big">이 아이패드 안에서만 써요</span>
        </div>
        <div className="kid-assess__preview">
          <div className="kid-assess__frame">
            <video
              ref={video}
              muted
              playsInline
              aria-label="내 카메라 영상"
              className={showMouth && live ? 'is-shown' : undefined}
              onResize={({ currentTarget: el }) => {
                if (!el.videoHeight || !el.videoWidth) return
                el.parentElement?.style.setProperty(
                  '--camera-ratio',
                  String(el.videoWidth / el.videoHeight),
                )
                el.parentElement?.style.setProperty(
                  '--mouth-width',
                  (35 * Math.min(el.videoHeight, el.videoWidth)) / el.videoWidth + '%',
                )
              }}
            />
            <img className="kid-assess__guide" src={mouthGuide} alt="" width={170} height={96} />
          </div>
          <p className="kid-assess__hint">입을 동그라미 안에 넣어요</p>
        </div>
        <div className="kid-assess__toggle">
          <div>
            <p className="kid-assess__toggle-title">입 모양 보기</p>
            <p className="kid-assess__toggle-state">
              {showMouth ? '내 입이 보여요' : '오늘은 꺼져 있어요'}
            </p>
          </div>
          <Switch checked={showMouth} onChange={setShowMouth} label="내 입 모양 보기" />
        </div>
      </aside>
    </>
  )
}
