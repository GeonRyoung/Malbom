/**
 * 큰 화면(예: 4K를 배율 100%로 쓰는 모니터, 12.9인치 아이패드)에서는 같은 px 크기의 UI가 화면에 비해 너무 작아 보입니다.
 * 기기별 기준 화면보다 크면 페이지 전체를 같은 비율로 키워서, 화면이 커져도 기준 화면과 같은 모습으로 보이게 합니다.
 * 기준보다 작은 화면은 키우지도 줄이지도 않고 CSS 반응형(미디어 쿼리)에 맡깁니다.
 *
 * 기기별 기준 화면(Figma 시안 크기):
 * - desktop: 1920×1000 — 치료사 화면, 로그인·연습 등 기본값
 * - tablet: 1194×834 — 아이 아이패드 화면(KidLayout)
 * - 부모 모바일(390)은 가로 100%(최대 480)의 유동 레이아웃이라 따로 확대하지 않습니다.
 *   폭 기준으로 키우면 데스크탑에서 가운데 좁은 칸이 지나치게 커지기 때문입니다.
 *
 * 주의: 페이지에 zoom이 적용되면 vw·vh도 같이 커집니다. 화면 높이가 필요한 CSS는 vh 대신 `--vh`
 * (확대를 반영한 1vh 길이)를 쓰고, 가로는 퍼센트를 씁니다.
 */
export type ViewportDevice = 'desktop' | 'tablet'

const BASES: Record<ViewportDevice, { width: number; height: number }> = {
  desktop: { width: 1920, height: 1000 },
  tablet: { width: 1194, height: 834 },
}
const MAX_SCALE = 2.5

let device: ViewportDevice = 'desktop'

/** 기준 화면과 현재 창 크기로 확대 비율(1~2.5)을 계산합니다. */
export function scaleFor(target: ViewportDevice, innerWidth: number, innerHeight: number) {
  const base = BASES[target]
  const fit = Math.min(innerWidth / base.width, innerHeight / base.height)
  return Math.round(Math.min(Math.max(fit, 1), MAX_SCALE) * 100) / 100
}

function apply() {
  const root = document.documentElement
  const scale = scaleFor(device, window.innerWidth, window.innerHeight)

  root.style.zoom = scale === 1 ? '' : String(scale)
  root.style.setProperty('--vh', `${window.innerHeight / scale / 100}px`)
}

export function initViewportScale() {
  apply()
  window.addEventListener('resize', apply)
}

/**
 * 화면의 기준 기기를 바꿉니다(예: 아이 화면은 'tablet'). 화면을 떠날 때 부르는 함수를 호출하면 기본값(desktop)으로 돌아갑니다.
 */
export function setViewportDevice(next: ViewportDevice) {
  device = next
  apply()
  return () => {
    if (device !== next) return
    device = 'desktop'
    apply()
  }
}
