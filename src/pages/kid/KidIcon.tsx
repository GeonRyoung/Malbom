import type { ReactNode } from 'react'

export type KidIconName =
  | 'check'
  | 'x'
  | 'lock'
  | 'wave'
  | 'camera'
  | 'eye'
  | 'info'
  | 'star'
  | 'puzzle'
  | 'palette'
  | 'book'
  | 'car'
  | 'smile'
  | 'sparkles'
  | 'gift'
  | 'clock'
  | 'chevron-left'
  | 'heart'
  | 'sun'

const shapes: Record<KidIconName, ReactNode> = {
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  wave: <path d="M3 12c2-6 4-6 6 0s4 6 6 0 4-6 6 0" />,
  camera: (
    <>
      <path d="M4 8h3l2-2.5h6L17 8h3v11H4z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  puzzle: (
    <path d="M9 4h3a2 2 0 1 1 4 0h3v4a2 2 0 1 0 0 4v6h-5a2 2 0 1 0-4 0H5v-5a2 2 0 1 1 0-4V4z" />
  ),
  palette: (
    <>
      <path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.5-2.2-.6-1.4.2-2.8 1.8-2.8H18a3 3 0 0 0 3-3c0-5-4-10-9-10z" />
      <path d="M7.5 11h.01M10.5 7.5h.01M15 8h.01" />
    </>
  ),
  book: <path d="M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2zM12 6v14" />,
  car: (
    <>
      <path d="M3 16v-3.5l2.5-4.5h9l4 4H21v4h-2M3 16h2M9 16h6" />
      <circle cx="7" cy="16.5" r="2" />
      <circle cx="17" cy="16.5" r="2" />
    </>
  ),
  smile: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 14c1 1.8 2.4 2.5 4 2.5s3-.7 4-2.5M9 9.5h.01M15 9.5h.01" />
    </>
  ),
  sparkles: (
    <>
      <path d="M10 4l1.8 5.2L17 11l-5.2 1.8L10 18l-1.8-5.2L3 11l5.2-1.8z" />
      <path d="M18 3v4M16 5h4" />
    </>
  ),
  gift: (
    <>
      <rect x="3" y="9" width="18" height="4" rx="1" />
      <path d="M5 13v7h14v-7M12 9v11M12 9c-2 0-4-1-4-3s3-2.5 4 3zM12 9c2 0 4-1 4-3s-3-2.5-4 3z" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  'chevron-left': <path d="M15 5l-7 7 7 7" />,
  heart: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" />
    </>
  ),
  star: <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />,
}

/** 아이 화면의 작은 선 그림. 글자 옆에서 뜻을 거들 뿐이라 스크린리더는 건너뜁니다. 색은 글자색(currentColor)을 따릅니다. */
export function KidIcon({
  name,
  size = 20,
  strokeWidth = 2.4,
}: {
  name: KidIconName
  size?: number
  strokeWidth?: number
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {shapes[name]}
    </svg>
  )
}
