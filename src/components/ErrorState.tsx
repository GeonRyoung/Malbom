import type { ReactNode } from 'react'
import alertCircleIcon from '../assets/icons/alert-circle.svg'
import alertCircle22Icon from '../assets/icons/alert-circle-22.svg'
import alertCircle30Icon from '../assets/icons/alert-circle-30.svg'
import { IconBadge } from './IconBadge.tsx'
import './ErrorState.css'

interface ErrorStateProps {
  /**
   * inline: 입력창 아래의 한 줄 오류(입력 오류)
   * banner: 화면 위쪽 배너(일부 기능에만 문제가 있을 때)
   * block: 화면 전체가 막혔을 때의 카드
   */
  type?: 'inline' | 'banner' | 'block'
  /** 무슨 일이 생겼는지(원인) */
  title: string
  /** 어떻게 하면 되는지(해결 방법). inline에는 없습니다. */
  description?: string
  /** banner 오른쪽의 글자 버튼·링크. 예: <button>다시 시도</button> */
  action?: ReactNode
  /** block 아래의 버튼 1~2개. 가로로 같은 너비로 나뉩니다. 예: <Button>다시 시도</Button> */
  actions?: ReactNode
  /** 입력창의 `aria-describedby`가 가리키는 용도(inline) */
  id?: string
  className?: string
}

/**
 * Figma 오류 상태(Error State): inline · banner · block.
 * 오류는 항상 아이콘 + 글자 + 색을 함께 보여 줍니다(색만으로, 소리만으로 알리지 않습니다).
 * 오류 색은 status-sub, 배경은 status-sub-bg를 씁니다.
 * banner·block은 나타나면 스크린리더가 바로 읽도록 role="alert"입니다.
 */
export function ErrorState({
  type = 'inline',
  title,
  description,
  action,
  actions,
  id,
  className,
}: ErrorStateProps) {
  const classes = (name: string) => ['error-state', name, className].filter(Boolean).join(' ')

  if (type === 'inline') {
    return (
      <p id={id} className={classes('error-state--inline')}>
        <img src={alertCircleIcon} alt="" width={14} height={14} />
        {title}
      </p>
    )
  }

  if (type === 'banner') {
    return (
      <div id={id} role="alert" className={classes('error-state--banner')}>
        <img src={alertCircle22Icon} alt="" width={22} height={22} />
        <div className="error-state__text">
          <p className="error-state__title">{title}</p>
          {description && <p className="error-state__description">{description}</p>}
        </div>
        {action && <div className="error-state__action">{action}</div>}
      </div>
    )
  }

  return (
    <div id={id} role="alert" className={classes('error-state--block')}>
      <IconBadge src={alertCircle30Icon} tone="error" />
      <h2 className="error-state__title">{title}</h2>
      {description && <p className="error-state__description">{description}</p>}
      {actions && <div className="error-state__actions">{actions}</div>}
    </div>
  )
}
