import { useEffect, useRef, useState } from 'react'

function cameraMessage(error: unknown) {
  switch (error instanceof DOMException ? error.name : '') {
    case 'NotAllowedError':
    case 'SecurityError':
      return '주소창의 사이트 설정에서 카메라를 허용한 뒤 다시 연결해 주세요.'
    case 'NotFoundError':
      return '카메라를 찾을 수 없어요. 연결 상태를 확인해 주세요.'
    case 'NotReadableError':
      return '카메라를 열 수 없어요. 다른 앱에서 사용 중인지 확인해 주세요.'
    default:
      return '카메라 연결이 끊겼어요. 다시 연결해 주세요.'
  }
}

export function CameraPreview() {
  const video = useRef<HTMLVideoElement>(null)
  const [enabled, setEnabled] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const [live, setLive] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!enabled) return
    const player = video.current
    if (!player) return
    const lifetime = new AbortController()
    const { signal } = lifetime
    async function connect(player: HTMLVideoElement) {
      if (signal.aborted) return
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('카메라를 사용하려면 HTTPS 주소나 localhost에서 열어 주세요.')
        return
      }
      try {
        const camera = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user' },
          audio: false,
        })
        if (signal.aborted) {
          camera.getTracks().forEach((track) => track.stop())
          return
        }
        signal.addEventListener(
          'abort',
          () => {
            camera.getTracks().forEach((track) => track.stop())
            if (player.srcObject === camera) player.srcObject = null
          },
          { once: true },
        )
        camera.getVideoTracks()[0].addEventListener(
          'ended',
          () => {
            lifetime.abort()
            setLive(false)
            setError('카메라 연결이 끊겼어요. 다시 연결해 주세요.')
          },
          { signal },
        )
        player.srcObject = camera
        await player.play()
        if (!signal.aborted && camera.active) setLive(true)
      } catch (reason) {
        if (signal.aborted) return
        lifetime.abort()
        setError(cameraMessage(reason))
      }
    }
    queueMicrotask(() => void connect(player))
    return () => lifetime.abort()
  }, [enabled, attempt])

  return (
    <div className="start-panel__camera" aria-label="카메라 미리보기">
      <div className="start-panel__frame" hidden={!live}>
        <video
          ref={video}
          muted
          playsInline
          aria-label="내 카메라 영상"
          onResize={({ currentTarget }) => {
            const { videoHeight, videoWidth, parentElement } = currentTarget
            if (videoHeight && videoWidth && parentElement) {
              parentElement.style.setProperty('--camera-ratio', String(videoWidth / videoHeight))
              parentElement.style.setProperty(
                '--mouth-width',
                (35 * Math.min(videoHeight, videoWidth)) / videoWidth + '%',
              )
            }
          }}
        />
        <span className="start-panel__mouth" aria-hidden="true" />
      </div>
      <p className={live ? 'start-panel__live-note' : undefined} role="status">
        {!enabled
          ? '카메라가 꺼져 있어요.'
          : error ||
            (live ? '노란 테두리 안에 입을 맞춰 주세요.' : '카메라 연결을 기다리고 있어요.')}
      </p>
      <button
        type="button"
        className="start-panel__camera-toggle"
        onClick={() => {
          setLive(false)
          setError('')
          if (error) setAttempt((value) => value + 1)
          else setEnabled(!enabled)
        }}
      >
        {error ? '카메라 다시 연결' : enabled ? '카메라 끄기' : '카메라 켜기'}
      </button>
    </div>
  )
}
