import type { SoundGraph as SoundGraphData } from '../api/types.ts'
import './SoundGraph.css'

/** 화면에 그리는 막대 수의 상한. 소리 크기 기록이 이보다 길면 구간마다 가장 큰 값을 씁니다. */
const MAX_BARS = 60

function toBars(levels: readonly number[]): number[] {
  const group = Math.max(1, Math.ceil(levels.length / MAX_BARS))
  const bars: number[] = []
  for (let start = 0; start < levels.length; start += group) {
    bars.push(Math.max(...levels.slice(start, start + group)))
  }
  return bars
}

/**
 * 소리 크기 그래프. 녹음하는 동안 `intervalMs`마다 잰 크기(0~100)를 막대로 보여 줍니다.
 * 막대가 높을수록 크게 들어온 것이고, 소리를 들을 수 없어도 말한 구간을 눈으로 확인할 수 있습니다.
 */
export function SoundGraph({ intervalMs, levels }: SoundGraphData) {
  const bars = toBars(levels)
  const totalSeconds = (levels.length * intervalMs) / 1000

  return (
    <figure className="sound-graph">
      <div
        className="sound-graph__bars"
        role="img"
        aria-label={`소리 크기 그래프. 모두 ${totalSeconds.toFixed(1)}초를 기록했어요.`}
      >
        {bars.map((level, index) => (
          <span
            key={index}
            className="sound-graph__bar"
            style={{ height: `${Math.max(3, level)}%` }}
          />
        ))}
      </div>
      <figcaption className="sound-graph__axis" aria-hidden="true">
        <span>0초</span>
        <span>{totalSeconds.toFixed(1)}초</span>
      </figcaption>
    </figure>
  )
}
