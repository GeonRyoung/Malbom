import { useEffect, useRef } from 'react'
import { Button } from '../../components/Button'
import { ProgressRing } from '../../components/ProgressRing'
import { StepList } from '../../components/StepList'
import '../AnalyzingPage.css'

const stages = [
  '녹음 확인',
  '내 기기에서 음소 인식',
  '서버에서 목표 발음과 비교',
  '연습 결과 불러오기',
]

export function PhoneAnalysisCard({
  stage,
  text,
  audio,
  duration,
  disabled,
  onStop,
}: {
  stage: number
  text: string
  audio: Blob | null
  duration: number
  disabled: boolean
  onStop: () => void
}) {
  const player = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    if (!audio || !player.current) return
    const next = URL.createObjectURL(audio)
    player.current.src = next
    return () => URL.revokeObjectURL(next)
  }, [audio])
  return (
    <section className="analyzing" aria-labelledby="phone-analysis-title">
      <div className="analyzing__card">
        <ProgressRing label="완료한 분석 단계 비율" value={(stage * 100) / stages.length} />
        <h1 className="analyzing__title" id="phone-analysis-title">
          소리를 분석하고 있어요
        </h1>
        <p className="analyzing__lead">{text}</p>
        <div className="analyzing__stages" aria-live="polite">
          <StepList
            steps={stages.map((label, i) => ({
              label,
              status: i < stage ? 'done' : i === stage ? 'active' : 'pending',
            }))}
          />
        </div>
        {audio && (
          <div className="analyzing__playback">
            <span>내 녹음 · {(duration / 1000).toFixed(1)}초</span>
            <audio ref={player} controls aria-label="내 녹음 듣기" />
          </div>
        )}
        <Button variant="secondary" fullWidth disabled={disabled} onClick={onStop}>
          분석 중단
        </Button>
      </div>
    </section>
  )
}
