import type { ReactNode } from 'react'

export type TherapistNavIconName = 'dashboard' | 'users' | 'chart' | 'report' | 'subscription'

const SHAPES: Record<TherapistNavIconName, ReactNode> = {
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </>
  ),
  users: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  chart: (
    <>
      <path d="M3 3v18h18" />
      <path d="M8 16v-5" />
      <path d="M13 16V7" />
      <path d="M18 16v-8" />
    </>
  ),
  report: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M8 13h8" />
      <path d="M8 17h5" />
    </>
  ),
  subscription: (
    <>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M2 10h20" />
      <path d="M6 15h4" />
    </>
  ),
}

/**
 * 치료사 왼쪽 메뉴의 아이콘. 선 색을 글자색(currentColor)에 맡겨서, 메뉴가 켜지거나 마우스를 올렸을 때
 * 글자와 함께 색이 바뀝니다. 글자만으로 뜻이 전해지므로 스크린리더에는 숨깁니다.
 */
export function TherapistNavIcon({ name }: { name: TherapistNavIconName }) {
  return (
    <svg
      className="therapist__icon"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {SHAPES[name]}
    </svg>
  )
}
