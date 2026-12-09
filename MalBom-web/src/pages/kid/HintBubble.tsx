import { useState } from 'react'
import { Mascot } from '../../components/Mascot.tsx'
import './Kid.css'

/**
 * "설명 다시 보기" 말풍선: 입 모양 설명을 한 번에 한 단계씩 보여 줍니다.
 * 아이패드를 쓰는 아이는 청각장애 아동이라 소리로 읽어 주는 기능은 두지 않고, 글자와 번호를 크게 한 줄씩만 보여 줍니다.
 * 처음 열면 첫 단계부터 보이고, 닫았다 열면 다시 첫 단계부터입니다.
 * 말풍선은 마스코트 "말봄이"가 말하는 것처럼 보입니다. 열릴 때 말봄이가 아래에서 통통 튀며 나타나고
 * 말풍선이 뒤따라 커집니다(움직임을 줄이는 설정이면 바로 나타납니다).
 */
export function HintBubble({
  id,
  syllable,
  steps,
  onClose,
}: {
  id: string
  /** 지금 보고 있는 음절(예: "학"). 전체를 보고 있으면 null */
  syllable: string | null
  steps: { text: string; label?: string }[]
  onClose: () => void
}) {
  // 보고 있는 음절이 바뀌면(또는 단계 수가 달라지면) 첫 단계부터 다시 시작합니다.
  const place = `${syllable ?? ''}:${steps.length}`
  const [at, setAt] = useState({ place, index: 0 })
  let index = at.index
  if (at.place !== place) {
    setAt({ place, index: 0 })
    index = 0
  }
  const setIndex = (next: number) => setAt({ place, index: next })
  const last = steps.length - 1
  const position = Math.min(index, Math.max(last, 0))
  const step = steps[position]

  if (!step) return null
  // 소리별 단계가 아니라 단어 전체에 대한 한 줄 설명이면 번호와 넘기기 없이 글만 보여 줍니다.
  const numbered = syllable !== null || steps.length > 1

  return (
    <div className="khint">
      <Mascot mood="cheer" size={92} label="" className="khint__mascot" />
      <div id={id} className="kbubble" role="note">
        <div className="kbubble__top">
          <p className="kbubble__title">
            {syllable ? `‘${syllable}’ 소리를 낼 때` : '이렇게 해요'}
          </p>
          {/* 마지막 단계에서는 아래쪽 "다음" 자리의 "닫기"가 닫으므로, 닫기가 둘 보이지 않게 위쪽은 숨깁니다. */}
          {!(numbered && position === last) && (
            <button
              type="button"
              className="kbubble__close"
              aria-label="설명 닫기"
              onClick={onClose}
            >
              닫기
            </button>
          )}
        </div>

        {numbered ? (
          <>
            <p className="kbubble__step" aria-live="polite">
              <span className="kbubble__num" aria-hidden="true">
                {position + 1}
              </span>
              <span className="kbubble__text">{step.text}</span>
            </p>

            <div className="kbubble__controls">
              <button
                type="button"
                className="kbubble__nav"
                disabled={position === 0}
                onClick={() => setIndex(position - 1)}
              >
                이전
              </button>
              <span
                className="kbubble__count"
                aria-label={`${steps.length}단계 중 ${position + 1}단계`}
              >
                {position + 1} / {steps.length}
              </span>
              {position === last ? (
                // 마지막 단계에서는 더 넘길 곳이 없으니 같은 자리의 버튼이 말풍선을 닫습니다.
                <button type="button" className="kbubble__nav kbubble__nav--next" onClick={onClose}>
                  닫기
                </button>
              ) : (
                <button
                  type="button"
                  className="kbubble__nav kbubble__nav--next"
                  onClick={() => setIndex(position + 1)}
                >
                  다음
                </button>
              )}
            </div>
          </>
        ) : (
          <p className="kbubble__plain">{step.text}</p>
        )}
      </div>
    </div>
  )
}
