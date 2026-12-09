import type { createBrowserRouter } from 'react-router'
import { MAIN_ID } from '../components/SkipLink.tsx'

type Router = ReturnType<typeof createBrowserRouter>

const SUFFIX = '말봄'
/** 화면 이동 뒤 새 화면이 그려지기를 기다리는 시간(ms) */
const SETTLE_MS = 100

/** 새 화면의 제목(h1, 없으면 h2)으로 문서 제목을 바꿉니다. 제목을 찾지 못하면 기본 제목으로 둡니다. */
function updateTitle() {
  const main = document.getElementById(MAIN_ID)
  const heading = main?.querySelector('h1') ?? main?.querySelector('h2')
  const title = heading?.textContent?.trim()
  document.title = title ? `${title} · ${SUFFIX}` : SUFFIX
}

/** 늦게 그려지는 화면(데이터를 불러온 뒤 제목이 생기는 화면)을 위해 제목이 비었으면 몇 번 더 확인합니다. */
function updateTitleLater() {
  for (const delay of [400, 1500]) {
    window.setTimeout(() => {
      if (document.title === SUFFIX) updateTitle()
    }, delay)
  }
}

/**
 * 한 화면 앱은 페이지를 새로 불러오지 않아서, 이 처리가 없으면 스크린리더가 화면이 바뀐 것을 알리지 않고
 * 탭 제목도 그대로입니다. 첫 화면과 화면 이동(경로가 바뀔 때)마다 문서 제목을 바꾸고,
 * 화면 이동 때는 본문으로 포커스도 옮겨 스크린리더가 새 화면을 읽게 합니다.
 * 같은 경로에서 쿼리·상태만 바뀔 때는 아무것도 하지 않습니다.
 */
export function initRouteAnnouncer(router: Router) {
  let last = router.state.location.pathname

  // 첫 화면: 사용자가 직접 연 화면이므로 제목만 바꾸고 포커스는 건드리지 않습니다.
  window.setTimeout(updateTitle, SETTLE_MS)
  updateTitleLater()

  router.subscribe((state) => {
    if (state.navigation.state !== 'idle' || state.location.pathname === last) return
    last = state.location.pathname
    document.title = SUFFIX
    // 새 화면이 그려진 뒤에 읽어야 해서 잠시 기다립니다. (requestAnimationFrame은 백그라운드 탭에서 멈춰서 쓰지 않습니다.)
    window.setTimeout(() => {
      updateTitle()
      document.getElementById(MAIN_ID)?.focus({ preventScroll: true })
    }, SETTLE_MS)
    updateTitleLater()
  })
}
