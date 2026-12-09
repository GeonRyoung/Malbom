/** 선물 그림(블록 세트 그림). 서버가 선물 그림을 주지 않아서, 시안의 그림을 자리 표시로 씁니다. */
export function GiftPicture({ className }: { className?: string }) {
  const studs = (x: number[], y: number, w: number, fill: string) =>
    x.map((left) => (
      <ellipse
        key={`${y}-${left}`}
        cx={left + w / 2}
        cy={y + 12.6}
        rx={w / 2}
        ry={12.6}
        fill={fill}
      />
    ))
  return (
    <svg className={className} viewBox="0 0 640 420" role="img" aria-label="선물 그림">
      <rect width="640" height="420" rx="28" fill="var(--kid-sky-light)" />
      <ellipse cx="320" cy="371.7" rx="268.8" ry="18.9" fill="#2f2a55" opacity="0.15" />
      <rect x="51.2" y="235.2" width="537.6" height="117.6" rx="14" fill="var(--kid-coral)" />
      {studs([71.63, 179.15, 286.67, 394.19, 501.71], 220.5, 66.66, '#ffd5cc')}
      <rect x="72.7" y="249.3" width="494.6" height="16.5" rx="6" fill="#fff" opacity="0.28" />
      <rect x="128" y="134.4" width="384" height="100.8" rx="14" fill="#ffb938" />
      {studs([146.24, 242.24, 338.24, 434.24], 119.7, 59.52, '#ffe08a')}
      <rect x="143.4" y="146.5" width="353.3" height="14.1" rx="6" fill="#fff" opacity="0.28" />
      <rect x="204.8" y="42" width="230.4" height="92.4" rx="14" fill="var(--kid-mint)" />
      {studs([226.69, 341.89], 27.3, 71.42, 'var(--kid-mint-soft)')}
      <rect x="214" y="53.1" width="212" height="12.9" rx="6" fill="#fff" opacity="0.28" />
    </svg>
  )
}
