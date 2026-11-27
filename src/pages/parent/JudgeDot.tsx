import checkIcon from '../../assets/icons/check-11-white.svg'
import xIcon from '../../assets/icons/x-11-white.svg'
import './JudgeDot.css'

/**
 * 소리와 입 모양을 함께 본 판단 동그라미(시안 24·29). 맞으면 초록 체크, 아니면 빨간 엑스, 판단하지 못했으면 빈 회색 동그라미입니다.
 * 색만으로 알리지 않도록 아이콘 모양과 숨은 글자를 함께 둡니다.
 */
export function JudgeDot({ ok, label }: { ok: boolean | null; label: string }) {
  const state = ok === null ? 'none' : ok ? 'ok' : 'no'
  return (
    <span className={`judge-dot judge-dot--${state}`}>
      {ok !== null && <img src={ok ? checkIcon : xIcon} alt="" width={11} height={11} />}
      <span className="visually-hidden">
        {label} {ok === null ? '판단하기 어려움' : ok ? '맞음' : '달라요'}
      </span>
    </span>
  )
}
