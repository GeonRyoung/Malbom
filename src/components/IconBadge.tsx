import './IconBadge.css'

interface IconBadgeProps {
  /** 아이콘 SVG 경로 (import한 자산) */
  src: string
  /** md 64(아이콘 30) · lg 76(아이콘 34) */
  size?: 'md' | 'lg'
  /** warning: 연한 주황 배경(모달 경고), neutral: 연한 회청색 배경(중단·빈 상태), error: 연한 빨강 배경(오류 상태) */
  tone?: 'warning' | 'neutral' | 'error'
}

/** 모달과 상태 안내 카드 위쪽에 놓는 원형 아이콘. 장식이라 스크린리더는 건너뜁니다. */
export function IconBadge({ src, size = 'md', tone = 'warning' }: IconBadgeProps) {
  return (
    <span className={`icon-badge icon-badge--${size} icon-badge--${tone}`} aria-hidden="true">
      <img src={src} alt="" />
    </span>
  )
}
