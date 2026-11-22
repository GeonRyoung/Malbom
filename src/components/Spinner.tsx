import './Spinner.css'

interface SpinnerProps {
  /** 지름(px). 기본 32 */
  size?: number
}

/** 얼마나 걸릴지 모를 때 쓰는 돌아가는 링. 장식이라 상태 안내는 LoadingState나 옆 글자로 전달합니다. */
export function Spinner({ size = 32 }: SpinnerProps) {
  return <span className="spinner" style={{ width: size, height: size }} aria-hidden="true" />
}

interface LoadingStateProps {
  /** 화면에 보이고 스크린리더가 읽는 안내 문구 */
  message?: string
}

/** 가운데에 스피너와 문구를 보여 주는 로딩 상태. */
export function LoadingState({ message = '불러오는 중…' }: LoadingStateProps) {
  return (
    <div className="loading-state" role="status">
      <Spinner />
      <p className="loading-state__message">{message}</p>
    </div>
  )
}
