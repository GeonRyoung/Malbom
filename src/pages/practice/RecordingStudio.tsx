import type { ReactNode } from 'react'
import type { PracticeMaterial } from './material'
import { AvatarGuide } from './AvatarGuide'
import './RecordingStudio.css'

interface Props {
  content: PracticeMaterial
  camera: ReactNode
  live: boolean
  recording: boolean
  paused: boolean
  elapsed: number
  levels: number[]
  status: string
  actions: ReactNode
  onRetake: () => void
  canRetake: boolean
  onStop: () => void
  stopDisabled?: boolean
  guideLocked: boolean
}

export function RecordingStudio({
  content,
  camera,
  live,
  recording,
  paused,
  elapsed,
  levels,
  status,
  actions,
  onStop,
  onRetake,
  canRetake,
  stopDisabled,
  guideLocked,
}: Props) {
  const step = recording || guideLocked ? 2 : live ? 1 : 0
  return (
    <section className="studio-rec" aria-label="발음 녹음">
      <aside className="studio-rec__lesson">
        <ol className="studio-rec__steps" aria-label="연습 순서">
          {['준비', '입모양 보정', '녹음'].map((s, i) => (
            <li key={s} aria-current={step === i ? 'step' : undefined}>
              <b>{i + 1}</b>
              {s}
            </li>
          ))}
        </ol>
        <div className="studio-rec__word">
          <small>연습할 {content.kind === 'word' ? '단어' : '문장'}</small>
          <h1>{content.practiceText}</h1>
          {content.pronunciationText && <p>소리 나는 대로 [{content.pronunciationText}]</p>}
        </div>
        <AvatarGuide content={content} recordingMode locked={guideLocked} />
      </aside>
      <div className="studio-rec__main">
        <div className="studio-rec__camera">
          {camera}
          <span className={'studio-rec__badge' + (recording ? ' is-recording' : '')}>
            {paused ? '일시정지' : recording ? '● 녹음 중' : live ? '카메라 연결됨' : '카메라 준비'}
          </span>
          <span className="studio-rec__clock">{elapsed.toFixed(1)} / 12초</span>
        </div>
        <div className="studio-rec__controls">
          <div className="studio-rec__secondary-actions">
            <button className="studio-rec__cancel" disabled={stopDisabled} onClick={onStop}>
              연습 중단
            </button>
            <button className="studio-rec__cancel" disabled={!canRetake} onClick={onRetake}>
              다시 말하기
            </button>
          </div>
          <div className="studio-rec__signal">
            <div>
              <b>마이크 입력</b>
              <small>{recording ? '실시간 음량' : '녹음 대기'}</small>
            </div>
            <div className="studio-rec__bars" aria-hidden="true">
              {Array.from({ length: 32 }, (_, i) => {
                const value = levels[levels.length - 32 + i] ?? 0
                return (
                  <i
                    key={i}
                    style={{
                      height: Math.max(3, value * 0.49),
                      backgroundColor: value > 3 ? '#ffd05e' : undefined,
                    }}
                  />
                )
              })}
            </div>
          </div>
          {actions}
        </div>
        <p role="status" className="studio-rec__status">
          {status}
        </p>
      </div>
    </section>
  )
}
