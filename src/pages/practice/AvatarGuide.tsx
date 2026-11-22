import { useEffect, useRef, useState } from 'react'
import './AvatarGuide.css'

interface Controls {
  ready: boolean
  canPause: boolean
  pauseLabel?: string
  canRepeat: boolean
  status: string
}

export function AvatarGuide({ text }: { text: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const observer = useRef<MutationObserver | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  const [view, setView] = useState('front')
  const [slow, setSlow] = useState(false)
  const [repeat, setRepeat] = useState(false)
  const [controls, setControls] = useState<Controls>({
    ready: false,
    canPause: false,
    canRepeat: false,
    status: '아바타를 불러오고 있어요.',
  })
  useEffect(() => () => observer.current?.disconnect(), [])

  function button(selector: string) {
    return frame.current?.contentDocument?.querySelector<HTMLButtonElement>(selector)
  }
  function select(id: string, value: string) {
    const element = frame.current?.contentDocument?.querySelector<HTMLSelectElement>(id)
    if (!element) return
    element.value = value
    element.dispatchEvent(new Event('change', { bubbles: true }))
  }
  function connect() {
    observer.current?.disconnect()
    const doc = frame.current?.contentDocument
    const input = doc?.querySelector<HTMLTextAreaElement>('#text')
    const play = button('#play')
    const pause = button('#pause')
    const loop = doc?.querySelector<HTMLSelectElement>('#repeat')
    const modelError = doc?.querySelector<HTMLElement>('#load-error')
    const speech = doc?.querySelector<HTMLElement>('#speech-status')
    if (!doc || !input || !play || !pause || !loop || !modelError || !speech) {
      setFailed(true)
      return
    }
    // Keep the studio's renderer, camera and audio clock inside its own document.
    const style = doc.createElement('style')
    style.textContent = `
      body > :not(main), main > :not(.studio), .studio > :not(.viewer),
      .viewer > :not(#viewport), .viewer::after { display: none !important }
      html, body, main, .studio, .viewer { display: block; margin: 0; padding: 0;
        width: 100%; height: 100%; min-height: 0; max-width: none; border: 0;
        border-radius: 0; overflow: hidden; }
      .viewer { background: radial-gradient(ellipse at center, #f3f6ff, #dbe4f7) }
    `
    doc.head.appendChild(style)
    frame.current?.setAttribute('data-embedded', '')
    input.value = text
    input.dispatchEvent(new Event('input', { bubbles: true }))
    select('#speed', '1')
    const refresh = () => {
      if (!modelError.hidden) {
        setFailed(true)
        observer.current?.disconnect()
        return
      }
      setControls({
        ready: !play.disabled,
        canPause: !pause.disabled,
        pauseLabel: pause.textContent?.trim(),
        canRepeat: !loop.disabled,
        status: speech.textContent?.trim() || '',
      })
    }
    const changes = new MutationObserver(refresh)
    for (const control of [play, pause, loop, modelError])
      changes.observe(control, { attributes: true, childList: true })
    changes.observe(speech, { childList: true, characterData: true, subtree: true })
    observer.current = changes
    refresh()
  }
  return (
    <div className="avatar-guide">
      {failed ? (
        <div className="avatar-guide__unavailable" role="status">
          <p>아바타를 불러오지 못했어요.</p>
          <button
            type="button"
            onClick={() => {
              setFailed(false)
              setView('front')
              setSlow(false)
              setRepeat(false)
              setControls({
                ready: false,
                canPause: false,
                canRepeat: false,
                status: '다시 불러오고 있어요.',
              })
              setAttempt(attempt + 1)
            }}
          >
            다시 불러오기
          </button>
        </div>
      ) : (
        <>
          <div className="avatar-guide__views" aria-label="아바타 방향" role="group">
            {(['front', 'side'] as const).map((direction) => (
              <button
                key={direction}
                type="button"
                aria-pressed={view === direction}
                disabled={!controls.ready && !controls.canPause}
                onClick={() => {
                  button(`button[data-view="${direction}"]`)?.click()
                  setView(direction)
                }}
              >
                {direction === 'front' ? '정면' : '측면'}
              </button>
            ))}
          </div>
          <iframe
            ref={frame}
            key={attempt}
            title={`${text} 입모양 아바타`}
            src="/avatar/"
            allow="autoplay; camera 'none'; microphone 'none'"
            onLoad={connect}
          />
          <div className="avatar-guide__actions" role="group" aria-label="입모양 재생 설정">
            <button
              type="button"
              disabled={!controls.ready && !controls.canPause}
              onClick={() => button(controls.canPause ? '#pause' : '#play')?.click()}
            >
              {controls.canPause ? controls.pauseLabel || '일시정지' : '재생'}
            </button>
            <button
              type="button"
              disabled={!controls.ready && !controls.canPause}
              aria-pressed={slow}
              onClick={() => {
                select('#speed', slow ? '1' : '0.5')
                setSlow(!slow)
              }}
            >
              0.5× 느리게
            </button>
            <button
              type="button"
              disabled={!controls.canRepeat}
              aria-pressed={repeat}
              onClick={() => {
                select('#repeat', repeat ? 'none' : 'sentence')
                setRepeat(!repeat)
              }}
            >
              반복
            </button>
          </div>
          <small role="status">{controls.status}</small>
        </>
      )}
    </div>
  )
}
