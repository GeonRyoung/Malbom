import type { CSSProperties, ReactNode } from 'react'
import './Skeleton.css'

interface SkeletonProps {
  /** 너비. 숫자는 px, 문자열은 그대로(예: '60%'). 기본은 가득 채움 */
  width?: number | string
  /** 높이(px). 기본 14 */
  height?: number
  /** 모서리 반지름(px). 기본 8, 원은 '50%' */
  radius?: number | string
  className?: string
}

/** 내용이 들어올 자리를 잡아 두는 회색 막대. 장식이라 스크린리더에는 숨깁니다. */
export function Skeleton({ width, height = 14, radius, className }: SkeletonProps) {
  const style: CSSProperties = { width, height, borderRadius: radius }
  return (
    <span
      className={className ? `skeleton ${className}` : 'skeleton'}
      style={style}
      aria-hidden="true"
    />
  )
}

interface SkeletonGroupProps {
  /** 스크린리더가 읽는 안내 문구 */
  label?: string
  children: ReactNode
}

/**
 * 스켈레톤 묶음. 하나의 로딩 상태로 읽히도록 role="status"와 숨은 안내 문구를 붙입니다.
 * 화면이 실제 내용으로 바뀌면 통째로 사라집니다.
 */
export function SkeletonGroup({ label = '불러오는 중…', children }: SkeletonGroupProps) {
  return (
    <div className="skeleton-group" role="status" aria-busy="true">
      <span className="visually-hidden">{label}</span>
      {children}
    </div>
  )
}

/** 제목 줄 + 본문 줄 여러 개가 있는 카드 모양 자리. */
export function SkeletonCard({ lines = 2, height }: { lines?: number; height?: number }) {
  return (
    <div className="skeleton-card" style={height ? { minHeight: height } : undefined}>
      <Skeleton width="40%" height={18} />
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} width={index === lines - 1 ? '65%' : '100%'} />
      ))}
    </div>
  )
}

/** 동그라미(또는 아이콘) + 두 줄 글자가 가로로 놓인 목록 행 여러 개. */
export function SkeletonRows({ count = 3 }: { count?: number }) {
  return (
    <div className="skeleton-card skeleton-rows">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="skeleton-row">
          <Skeleton width={40} height={40} radius="50%" />
          <div className="skeleton-row__text">
            <Skeleton width="55%" height={16} />
            <Skeleton width="80%" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** 카드 여러 장이 쌓인 화면(홈·통계·설정 등)이 불러와지는 동안 보여 주는 자리. */
export function SkeletonCards({ count = 2, label }: { count?: number; label?: string }) {
  return (
    <SkeletonGroup label={label}>
      {Array.from({ length: count }, (_, index) => (
        <SkeletonCard key={index} lines={index === 0 ? 3 : 2} />
      ))}
    </SkeletonGroup>
  )
}

/** 목록 화면(연습 결과·피드백·선물 이력 등)이 불러와지는 동안 보여 주는 자리. */
export function SkeletonList({ rows = 4, label }: { rows?: number; label?: string }) {
  return (
    <SkeletonGroup label={label}>
      <SkeletonRows count={rows} />
    </SkeletonGroup>
  )
}
