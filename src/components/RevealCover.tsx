import type { CSSProperties } from 'react'
import starIcon from '../assets/kid/reveal-star.svg'
import './RevealCover.css'

interface RevealCoverProps {
  /** 가로·세로 크기(px). 기본은 Figma 크기 128×105입니다. */
  width?: number
  height?: number
  className?: string
  /** 선물 그림 위에 조각 자리로 놓을 때의 위치 같은 추가 스타일 */
  style?: CSSProperties
}

/**
 * 스티커 그림 조각을 덮는 칸(Figma Reveal cover).
 * 스티커를 받으면 덮개가 하나씩 사라지고 아래의 선물 그림이 드러납니다. 장식이라 스크린리더는 건너뜁니다.
 */
export function RevealCover({ width = 128, height = 105, className, style }: RevealCoverProps) {
  return (
    <span
      className={['reveal-cover', className].filter(Boolean).join(' ')}
      style={{ width, height, ...style }}
      aria-hidden="true"
    >
      <img src={starIcon} alt="" width={34} height={34} />
    </span>
  )
}
