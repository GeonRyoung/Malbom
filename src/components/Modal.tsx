import { useEffect, useId, useRef, type ReactNode } from 'react'
import { IconBadge } from './IconBadge.tsx'
import './Modal.css'

interface ModalProps {
  open: boolean
  /** Esc 키를 눌렀을 때 호출됩니다. 닫을지는 호출한 쪽이 open 값으로 정합니다. */
  onClose: () => void
  title: string
  description?: string
  /** 제목 위에 놓는 원형 아이콘(SVG 경로) */
  icon?: string
  /** 설명 아래 추가 내용. 예: 연습 중인 단어 칩 */
  children?: ReactNode
  /** 아래쪽 버튼들. 세로로 쌓입니다. */
  actions?: ReactNode
}

/**
 * Figma Stop dialog 기반 모달. 브라우저 기본 <dialog>를 써서 열려 있는 동안
 * 뒤 화면을 조작할 수 없고(포커스 가둠), Esc로 닫을 수 있습니다.
 * 바깥 영역을 눌러도 닫히지 않습니다. 연습 중단처럼 실수로 닫히면 안 되는 확인에 쓰기 위해서입니다.
 */
export function Modal({ open, onClose, title, description, icon, children, actions }: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={dialogRef}
      className="modal"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        // 브라우저가 알아서 닫지 않게 하고, 상태는 호출한 쪽이 관리합니다.
        event.preventDefault()
        onClose()
      }}
    >
      <div className="modal__body">
        {icon && <IconBadge src={icon} />}
        <h2 id={titleId} className="modal__title">
          {title}
        </h2>
        {description && (
          <p id={descriptionId} className="modal__description">
            {description}
          </p>
        )}
        {children}
        {actions && <div className="modal__actions">{actions}</div>}
      </div>
    </dialog>
  )
}
