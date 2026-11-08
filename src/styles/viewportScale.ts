/**
 * 큰 모니터(예: 4K를 배율 100%로 쓰는 화면)에서는 같은 px 크기의 UI가 화면에 비해 너무 작아 보입니다.
 * 기준 화면(1920×1000)보다 크면 페이지 전체를 같은 비율로 키워서, 화면이 커져도 1920 화면과 같은 모습으로 보이게 합니다.
 * 기준보다 작은 화면은 키우지도 줄이지도 않고 CSS 반응형(미디어 쿼리)에 맡깁니다.
 *
 * 주의: 페이지에 zoom이 적용되면 vw·vh도 같이 커집니다. 화면 높이가 필요한 CSS는 vh 대신 `--vh`
 * (확대를 반영한 1vh 길이)를 쓰고, 가로는 퍼센트를 씁니다.
 */
const BASE_WIDTH = 1920
const BASE_HEIGHT = 1000
const MAX_SCALE = 2.5

export function initViewportScale() {
  const root = document.documentElement

  const update = () => {
    const fit = Math.min(window.innerWidth / BASE_WIDTH, window.innerHeight / BASE_HEIGHT)
    const scale = Math.round(Math.min(Math.max(fit, 1), MAX_SCALE) * 100) / 100

    root.style.zoom = scale === 1 ? '' : String(scale)
    root.style.setProperty('--vh', `${window.innerHeight / scale / 100}px`)
  }

  update()
  window.addEventListener('resize', update)
}
