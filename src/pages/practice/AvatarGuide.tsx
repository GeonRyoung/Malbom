import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { freeId, type PracticeMaterial } from './material'
import { PATHS } from '../../routes/paths'
import {
  hangul,
  cutInstruction,
  cutStep,
  syllableRows,
  type CutStep,
} from '../../chimera/syllables'
import { phoneLabel, type Direction } from '../../chimera/lesson'
import { useLesson } from '../../chimera/useLesson'
import { ChimeraSideView } from '../../chimera/ChimeraSideView'
import { ViewSwitch } from '../../chimera/ViewSwitch'
import './AvatarGuide.css'

// 정면은 입 확대 화면, 측면은 혀 단면 화면으로 보여 준다.
const viewerButton = { front: 'mouth', side: 'tongue' } as const

const embedStyle = `
body > :not(main), main > :not(.studio), .studio > :not(.viewer),
.viewer > :not(#viewport), .viewer::after { display: none !important }
html, body, main, .studio, .viewer { display: block; margin: 0; padding: 0;
 width: 100%; height: 100%; min-height: 0; max-width: none; border: 0;
 border-radius: 0; overflow: hidden }
.viewer {background:radial-gradient(ellipse at center,#f3f6ff,#dbe4f7)}
`

function ControlIcon({ kind }: { kind: 'play' | 'pause' | 'slow' | 'repeat' }) {
  const paths = {
    play: 'M8 5v14l11-7z',
    pause: 'M8 5v14M16 5v14',
    slow: 'M5 17a8 8 0 1 1 14 0M12 13l-3-3M7 17h10',
    repeat: 'M4 11V9a3 3 0 0 1 3-3h12m-3-3 3 3-3 3M20 13v2a3 3 0 0 1-3 3H5m3-3-3 3 3 3',
  }
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill={kind === 'play' ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[kind]} />
    </svg>
  )
}

/** 지금 보고 있는 소리의 단계별 설명 한 줄. label은 "ㅂ · 불"처럼 어떤 소리의 설명인지입니다. */
export interface GuideNote {
  text: string
  label?: string
  /** 어떤 단계인지(없으면 서버가 준 안내 문장). 화면이 자기 말투로 다시 쓸 때 씁니다. */
  step?: CutStep
}

/** 지금 보고 있는 음절(전체를 보면 null)과 그 소리의 단계별 설명 */
export interface GuideNotes {
  syllable: string | null
  notes: GuideNote[]
}

export function AvatarGuide({
  content,
  recordingMode = false,
  chimeraSide = false,
  locked = false,
  view = 'front',
  onViewChange,
  onNotes,
  replayToken = 0,
  initialIndex = 0,
}: {
  content: PracticeMaterial
  recordingMode?: boolean
  chimeraSide?: boolean
  locked?: boolean
  view?: Direction
  onViewChange?: (view: Direction) => void
  /** 화면 밖에서 단계별 설명(예: 말풍선)을 보여 줄 수 있도록, 지금 소리의 설명이 바뀔 때마다 알려 줍니다. */
  onNotes?: (guide: GuideNotes) => void
  /** 값이 바뀔 때마다 지금 고른 음절(전체면 단어 전체)을 처음부터 다시 재생합니다. 고른 음절은 그대로 둡니다. */
  replayToken?: number
  /** 처음에 고를 음절의 자리(0부터). 글자 수를 넘으면 처음 글자를 고릅니다. */
  initialIndex?: number
}) {
  const { practiceText: text } = content
  const showChimera = chimeraSide && view === 'side'
  const { lesson, failure: lessonFailed, retry: retryLesson } = useLesson(text, chimeraSide)
  const rows = useMemo(
    () => (lesson ? syllableRows(lesson.phones, text, content.pronunciationText) : []),
    [lesson, text, content.pronunciationText],
  )
  const letters = hangul(text)
  const pronunciation = hangul(content.pronunciationText ?? '')
  const frame = useRef<HTMLIFrameElement>(null)
  const observer = useRef<MutationObserver | null>(null)
  const pending = useRef<{ index: number; repeat: boolean } | null>(null)
  const [index, setIndex] = useState<number | null>(
    letters.length ? (initialIndex < letters.length ? initialIndex : 0) : null,
  )
  const [retry, setRetry] = useState(0)
  const [failed, setFailed] = useState(false)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [slow, setSlow] = useState(false)
  const [repeat, setRepeat] = useState(false)
  const [status, setStatus] = useState('아바타를 불러오고 있어요.')
  const [pausedByUser, setPausedByUser] = useState(false)
  const avatarView = chimeraSide ? 'front' : view
  const viewRef = useRef(avatarView)
  useEffect(() => {
    viewRef.current = avatarView
  })
  const current = index === null ? undefined : rows[index]
  const canChooseSyllable = ready || (showChimera && Boolean(lesson?.frames.length))
  const notes: GuideNote[] = current
    ? current.cuts.map(({ phone }, j) => ({
        text: cutInstruction(current.cuts, j, index !== null && index < rows.length - 1),
        label: phoneLabel(phone) + ' · ' + current.sound,
        step: cutStep(current.cuts, j, index !== null && index < rows.length - 1),
      }))
    : [...content.guideSteps]
        .sort((a, b) => a.order - b.order)
        .map((step) => ({ text: step.instruction }))
  const notesKey = JSON.stringify({ syllable: current?.original ?? null, notes })
  const notesCallback = useRef(onNotes)
  useEffect(() => {
    notesCallback.current = onNotes
  })
  useEffect(() => {
    notesCallback.current?.(JSON.parse(notesKey) as GuideNotes)
  }, [notesKey])

  function element<T extends HTMLElement>(selector: string) {
    return frame.current?.contentDocument?.querySelector<T>(selector)
  }
  function click(selector: string) {
    element<HTMLButtonElement>(selector)?.click()
  }
  function setOption(selector: string, value: string, notify = true) {
    const el = element<HTMLSelectElement>(selector)
    if (el) {
      el.value = value
      if (notify) el.dispatchEvent(new Event('change', { bubbles: true }))
    }
  }
  function sound(enabled: boolean) {
    const el = element<HTMLInputElement>('#tts-enabled')
    if (el && el.checked !== enabled) {
      el.checked = enabled
      el.dispatchEvent(new Event('change'))
    }
  }
  function syllableButtons() {
    return frame.current?.contentDocument?.querySelectorAll<HTMLButtonElement>('#timeline button')
  }
  function playSyllable(i: number, loop: boolean) {
    const chip = syllableButtons()?.[i]
    if (!chip) {
      sound(true)
      click('#stop')
      setStatus('음절 위치를 불러오지 못했어요. 다시 재생해 주세요.')
      return
    }
    chip.click()
    sound(true)
    setOption('#repeat', loop ? 'syllable' : 'none', loop)
    if (!loop) click('#play-syllable')
  }
  function connect() {
    observer.current?.disconnect()
    const doc = frame.current?.contentDocument
    const input = element<HTMLTextAreaElement>('#text')
    const play = element<HTMLButtonElement>('#play')
    const pause = element<HTMLButtonElement>('#pause')
    const speech = element<HTMLElement>('#speech-status')
    const error = element<HTMLElement>('#load-error')
    if (!doc || !input || !play || !pause || !speech || !error) {
      setFailed(true)
      return
    }
    const style = doc.createElement('style')
    style.textContent = embedStyle
    doc.head.appendChild(style)
    frame.current?.setAttribute('data-embedded', '')
    input.value = text
    input.dispatchEvent(new Event('input', { bubbles: true }))
    setOption('#speed', '1')
    click('button[data-view="' + viewerButton[viewRef.current] + '"]')
    const refresh = () => {
      if (!error.hidden) {
        setFailed(true)
        return
      }
      const request = pending.current
      // The viewer prepares the whole word muted so even the first play uses
      // its contextual syllable boundaries, including liaison and nasalization.
      if (request && speech.dataset.state === 'playing' && !pause.disabled) {
        pending.current = null
        playSyllable(request.index, request.repeat)
        return
      }
      if (
        request &&
        !play.disabled &&
        (speech.dataset.state === 'error' || !element<HTMLElement>('#text-error')?.hidden)
      ) {
        pending.current = null
        sound(true)
      }
      setReady(!play.disabled && !pending.current)
      setPlaying(!pause.disabled && pause.textContent === '일시정지' && !pending.current)
      setStatus(speech.textContent ?? '')
    }
    const watch = new MutationObserver(refresh)
    for (const el of [play, pause, speech, error])
      watch.observe(el, { attributes: true, childList: true, characterData: true, subtree: true })
    observer.current = watch
    refresh()
  }
  useEffect(() => () => observer.current?.disconnect(), [])
  // Show the selected vowel even before the full-word audio timeline has loaded.
  const previewLetter = current?.sound ?? (index === null ? undefined : letters[index])
  useEffect(() => {
    if (!ready || !previewLetter || syllableButtons()?.length || pending.current) return
    const vowel = Math.floor(((previewLetter.charCodeAt(0) - 0xac00) % 588) / 28)
    const poses = [
      'A',
      'E',
      'A',
      'E',
      'EO',
      'E',
      'EO',
      'E',
      'O',
      'A',
      'E',
      'E',
      'O',
      'U',
      'EO',
      'E',
      'I',
      'U',
      'EU',
      'I',
      'I',
    ]
    click('button[data-pose="' + poses[vowel] + '"]')
  }, [ready, previewLetter, index])
  useEffect(() => {
    if (ready) click('button[data-view="' + viewerButton[avatarView] + '"]')
  }, [ready, avatarView])
  useEffect(() => {
    if (locked) {
      pending.current = null
      click('#stop')
      sound(false)
    }
  }, [locked])
  const replayNow = useRef<() => void>(() => {})
  const lastReplay = useRef(replayToken)
  useEffect(() => {
    replayNow.current = () => {
      if (!ready || failed || locked) return
      setPausedByUser(false)
      startSelection()
    }
  })
  useEffect(() => {
    if (replayToken === lastReplay.current) return
    lastReplay.current = replayToken
    replayNow.current()
  }, [replayToken])
  function choose(i: number | null) {
    if (index === i) return
    setPausedByUser(false)
    if (i !== null && syllableButtons()?.[i]) {
      setOption('#repeat', 'none', false)
      syllableButtons()?.[i].click()
    } else {
      click('#stop')
    }
    pending.current = null
    sound(true)
    setIndex(i)
  }
  function play() {
    if (playing) {
      setPausedByUser(true)
      click('#pause')
      return
    }
    if (pausedByUser) {
      setPausedByUser(false)
      click('#pause')
      return
    }
    startSelection()
  }
  function startSelection() {
    if (index === null) {
      sound(true)
      setOption('#repeat', repeat ? 'sentence' : 'none', false)
      click('#play')
      return
    }
    if (syllableButtons()?.[index]) {
      playSyllable(index, repeat)
      return
    }
    pending.current = { index, repeat }
    setReady(false)
    sound(false)
    click('#play')
  }
  function toggleRepeat() {
    const next = !repeat
    setRepeat(next)
    if (playing && index !== null) playSyllable(index, next)
    else if (playing) setOption('#repeat', next ? 'sentence' : 'none')
    else if (pausedByUser) {
      setPausedByUser(false)
    }
  }
  return (
    <section className="guide-card avatar-guide" aria-label="입모양 가이드">
      <header className="guide-card__head avatar-head">
        <h2>입모양 가이드</h2>
        {!recordingMode && onViewChange && <ViewSwitch view={view} onChange={onViewChange} />}
      </header>
      <div className="avatar-syllables" role="group" aria-label="연습할 음절">
        {letters.map((letter, i) => {
          const reading =
            rows[i]?.sound ?? (pronunciation.length === letters.length ? pronunciation[i] : letter)
          return (
            <button
              key={i}
              type="button"
              aria-label={i + 1 + '번째 음절 ' + letter}
              aria-pressed={index === i}
              disabled={locked || !canChooseSyllable}
              onClick={() => choose(i)}
            >
              {letter}
              {reading !== letter ? ' → [' + reading + ']' : ''}
            </button>
          )
        })}
        {letters.length > 1 && (
          <button
            type="button"
            disabled={locked || !canChooseSyllable}
            aria-pressed={index === null}
            onClick={() => choose(null)}
          >
            전체
          </button>
        )}
      </div>
      <div className="avatar-body">
        {failed ? (
          <div className="avatar-unavailable">
            <p>
              {showChimera ? '음성 재생기를 불러오지 못했어요.' : '아바타를 불러오지 못했어요.'}
            </p>
            <button
              type="button"
              onClick={() => {
                setFailed(false)
                setReady(false)
                setRepeat(false)
                setSlow(false)
                setPlaying(false)
                setPausedByUser(false)
                pending.current = null
                setRetry((n) => n + 1)
              }}
            >
              다시 불러오기
            </button>
          </div>
        ) : (
          <iframe
            key={retry}
            ref={frame}
            aria-hidden={showChimera || undefined}
            inert={showChimera}
            title={text + ' MakeHuman 입모양 아바타'}
            src="/avatar/"
            allow="autoplay; camera 'none'; microphone 'none'"
            onLoad={connect}
          />
        )}
        {showChimera && (
          <div className="avatar-chimera">
            {lessonFailed ? (
              <div role="alert">
                <p>측면 입모양을 불러오지 못했어요.</p>
                <button type="button" onClick={retryLesson}>
                  다시 시도
                </button>
              </div>
            ) : lesson?.frames.length ? (
              <ChimeraSideView
                lesson={lesson}
                rows={rows}
                index={index}
                player={frame}
                text={text}
                playing={playing}
                followAudio={playing || pausedByUser}
              />
            ) : (
              <p role="status">측면 입모양을 준비하고 있어요.</p>
            )}
          </div>
        )}
        {!recordingMode && (
          <ol className="avatar-notes">
            {current
              ? current.cuts.map(({ phone }, j) => (
                  <li key={j}>
                    <b>{j + 1}</b>
                    <span>
                      {cutInstruction(current.cuts, j, index !== null && index < rows.length - 1)}
                      <small>
                        {phoneLabel(phone)} · {current.sound}
                      </small>
                    </span>
                  </li>
                ))
              : [...content.guideSteps]
                  .sort((a, b) => a.order - b.order)
                  .map((s) => (
                    <li key={s.order}>
                      <b>{s.order}</b>
                      <span>
                        {s.instruction}
                        {s.image && <img src={s.image.url} alt={s.image.altText} />}
                      </span>
                    </li>
                  ))}
          </ol>
        )}
      </div>
      <div className="avatar-footer">
        <div className="avatar-actions" role="group" aria-label="입모양 재생 설정">
          <button type="button" disabled={locked || !ready || failed} onClick={play}>
            <ControlIcon kind={playing ? 'pause' : 'play'} />
            {playing ? '일시정지' : pausedByUser ? '이어 재생' : '재생'}
          </button>
          <button
            type="button"
            disabled={locked || !ready || failed}
            aria-pressed={slow}
            onClick={() => {
              setOption('#speed', slow ? '1' : '0.5')
              setSlow(!slow)
            }}
          >
            <ControlIcon kind="slow" />
            0.5× 느리게
          </button>
          <button
            type="button"
            disabled={locked || !ready || failed}
            aria-pressed={repeat}
            onClick={toggleRepeat}
          >
            <ControlIcon kind="repeat" />
            반복
          </button>
        </div>
        {!recordingMode && (
          <Link
            className="practice-link"
            state={content.id === freeId ? { sentence: content.practiceText } : undefined}
            to={PATHS.guide + '?' + new URLSearchParams({ contentId: content.id, view })}
          >
            3컷으로 보기 →
          </Link>
        )}
      </div>
      <small className="avatar-status" role="status">
        {status}
      </small>
    </section>
  )
}
