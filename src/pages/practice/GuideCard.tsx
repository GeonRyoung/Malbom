import { useState } from 'react'
import { Link } from 'react-router'
import type { ContentDetail } from '../../api/types.ts'
import { PATHS } from '../../routes/paths.ts'

interface GuideCardProps {
  content: ContentDetail | undefined
}

/**
 * Figma 04 · 입모양 가이드: 서버가 주는 단계(`guideSteps`)를 목록으로 보여 주고, 고른 단계의 그림을 왼쪽에 띄웁니다.
 * 정면/측면 전환, 음절 탭, 3D 재생·속도·반복은 계약에 데이터가 없어(#11·#27) 아직 없습니다.
 */
export function GuideCard({ content }: GuideCardProps) {
  // 단어가 바뀌면 첫 단계부터 다시 보여 주도록, 상태를 단어(key)에 묶어 둡니다.
  return <GuideBody key={content?.id ?? 'none'} content={content} />
}

function GuideBody({ content }: GuideCardProps) {
  const steps = content ? [...content.guideSteps].sort((a, b) => a.order - b.order) : []
  const [activeIndex, setActiveIndex] = useState(0)
  const active = steps[activeIndex]

  return (
    <section className="guide-card" aria-labelledby="guide-card-title">
      <div className="guide-card__head">
        <h2 id="guide-card-title">입모양 가이드</h2>
      </div>

      {!content && <p className="guide-card__empty">단어를 고르면 입모양 가이드가 보여요.</p>}
      {content && steps.length === 0 && (
        <p className="guide-card__empty">이 단어는 아직 입모양 가이드가 없어요.</p>
      )}

      {content && steps.length > 0 && (
        <>
          <div className="guide-card__body">
            <div className="guide-card__stage">
              {active?.image ? (
                <img src={active.image.url} alt={active.image.altText} />
              ) : (
                <p>이 단계의 그림은 준비 중이에요.</p>
              )}
            </div>

            <ol className="guide-steps">
              {steps.map((step, index) => (
                <li key={step.order}>
                  <button
                    type="button"
                    className={
                      index === activeIndex ? 'guide-step guide-step--active' : 'guide-step'
                    }
                    aria-current={index === activeIndex ? 'step' : undefined}
                    onClick={() => setActiveIndex(index)}
                  >
                    <span className="guide-step__num" aria-hidden="true">
                      {step.order}
                    </span>
                    <span className="guide-step__text">{step.instruction}</span>
                  </button>
                </li>
              ))}
            </ol>
          </div>

          <div className="guide-card__controls">
            <Link to={PATHS.guide} state={{ contentId: content.id }} className="practice-link">
              3컷으로 보기 →
            </Link>
          </div>
        </>
      )}
    </section>
  )
}
