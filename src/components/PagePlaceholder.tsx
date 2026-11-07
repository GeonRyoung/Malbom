interface PagePlaceholderProps {
  /** Figma 화면 번호 */
  screen: string
  title: string
}

/** 화면별 이슈에서 실제 UI로 교체하기 전까지 쓰는 자리표시 화면입니다. */
export function PagePlaceholder({ screen, title }: PagePlaceholderProps) {
  return (
    <section>
      <p>화면 {screen}</p>
      <h1>{title}</h1>
      <p>구현 예정입니다.</p>
    </section>
  )
}
