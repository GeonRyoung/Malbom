import { useState } from 'react'
import { Link } from 'react-router'
import type { ContentDetail } from '../../api/types.ts'
import { PATHS } from '../../routes/paths.ts'
import { AvatarGuide } from './AvatarGuide'

interface GuideCardProps {
  content: ContentDetail | undefined
}

export function GuideCard({ content }: GuideCardProps) {
  // 단어가 바뀌면 첫 단계부터 다시 보여 주도록, 상태를 단어(key)에 묶어 둡니다.
  return <GuideBody key={content?.id ?? 'none'} content={content} />
}

function GuideBody({ content }: GuideCardProps) {
  const steps = content ? [...content.guideSteps].sort((a, b) => a.order - b.order) : []
  const [activeIndex, setActiveIndex] = useState(0)
  const [showIllustration, setShowIllustration] = useState(false)
  const active = steps[activeIndex]

  return (
    <section className="guide-card" aria-labelledby="guide-card-title">
      <div className="guide-card__head">
        <h2 id="guide-card-title">입모양 가이드</h2>
      </div>

      {!content && <p className="guide-card__empty">단어를 고르면 입모양 가이드가 보여요.</p>}
      {content && (
        <>
          <div className="guide-card__body">
            {showIllustration && active?.image ? (
              <div className="guide-card__stage">
                <img src={active.image.url} alt={active.image.altText} />
              </div>
            ) : (
              <AvatarGuide key={content.practiceText} text={content.practiceText} />
            )}

            {steps.length > 0 && (
              <ol className="guide-steps">
                {steps.map((step, index) => (
                  <li key={step.order}>
                    <button
                      type="button"
                      className={
                        index === activeIndex ? 'guide-step guide-step--active' : 'guide-step'
                      }
                      aria-current={index === activeIndex ? 'step' : undefined}
                      onClick={() => {
                        setActiveIndex(index)
                        setShowIllustration(Boolean(step.image))
                      }}
                    >
                      <span className="guide-step__num" aria-hidden="true">
                        {step.order}
                      </span>
                      <span className="guide-step__text">{step.instruction}</span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div className="guide-card__controls">
            {showIllustration && (
              <button
                type="button"
                className="practice-link"
                onClick={() => setShowIllustration(false)}
              >
                아바타로 보기
              </button>
            )}
            {steps.length > 0 && (
              <Link to={PATHS.guide} state={{ contentId: content.id }} className="practice-link">
                3컷으로 보기 →
              </Link>
            )}
          </div>
        </>
      )}
    </section>
  )
}
