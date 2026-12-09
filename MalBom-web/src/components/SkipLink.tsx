import './SkipLink.css'

/** 본문 영역(<main>)의 id. 스킵 링크와 화면 이동 안내(a11y/routeAnnouncer.ts)가 함께 씁니다. */
export const MAIN_ID = 'main-content'

/**
 * 키보드·스크린리더 사용자가 반복되는 머리글·메뉴를 건너뛰고 본문으로 바로 가는 링크입니다.
 * 평소에는 숨겨져 있다가 Tab으로 처음 포커스를 받으면 화면 위쪽에 나타납니다.
 */
export function SkipLink() {
  return (
    <a
      className="skip-link"
      href={`#${MAIN_ID}`}
      onClick={(event) => {
        // 주소에 #main-content를 붙이지 않고 본문으로 포커스만 옮깁니다.
        event.preventDefault()
        document.getElementById(MAIN_ID)?.focus()
      }}
    >
      본문으로 건너뛰기
    </a>
  )
}
