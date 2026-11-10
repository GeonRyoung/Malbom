import shieldSmallIcon from '../assets/icons/shield-small.svg'
import './AppFooter.css'

/** Figma 앱 푸터: 의료기기가 아니라는 안내와 기록 저장 위치. */
export function AppFooter() {
  return (
    <footer className="app-footer">
      <img src={shieldSmallIcon} alt="" width={16} height={16} />
      <p>의료기기가 아니며 진단·치료에 사용할 수 없습니다 · 기록은 내 계정(서버)에 저장됩니다</p>
    </footer>
  )
}
