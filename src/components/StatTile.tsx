import './StatTile.css'

interface StatTileProps {
  label: string
  /** 큰 글씨로 보여 주는 값. 예: 38회 */
  value: string
  /** 값 아래 한 줄 설명 */
  caption?: string
  /** brand: 강조(파랑), warn: 확인이 필요한 값(주황) */
  tone?: 'default' | 'brand' | 'warn'
}

/** 기관 대시보드·학습 통계 위쪽의 지표 카드(Figma 02 stat, 56 tile): 작은 이름 → 큰 값 → 한 줄 설명. */
export function StatTile({ label, value, caption, tone = 'default' }: StatTileProps) {
  return (
    <div className="stat-tile">
      <p className="stat-tile__label">{label}</p>
      <p className={`stat-tile__value stat-tile__value--${tone}`}>{value}</p>
      {caption && <p className="stat-tile__caption">{caption}</p>}
    </div>
  )
}
