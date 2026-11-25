import type { PracticeMaterial } from './material'
import { AvatarGuide } from './AvatarGuide'

export function GuideCard({
  content,
  cutGuidePath,
}: {
  content: PracticeMaterial | undefined
  cutGuidePath?: string
}) {
  if (content)
    return (
      <AvatarGuide
        key={content.id + ':' + content.revision + ':' + content.practiceText}
        content={content}
        cutGuidePath={cutGuidePath}
      />
    )
  return (
    <section className="guide-card">
      <h2>입모양 가이드</h2>
      <p className="guide-card__empty">연습할 내용을 선택하면 입모양 가이드가 보여요.</p>
    </section>
  )
}
