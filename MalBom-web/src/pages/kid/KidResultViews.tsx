import { useMemo, useState } from 'react'
import { Mascot } from '../../components/Mascot.tsx'
import { AvatarGuide } from '../practice/AvatarGuide.tsx'
import type { PracticeMaterial } from '../practice/material.ts'
import type { StoppedState } from '../practice/flow.ts'
import { KidIcon, type KidIconName } from './KidIcon.tsx'
import type { KidResultView, ResultLetter } from './kidResult.ts'
import './KidResult.css'

/** 결과 화면 아래의 "다음 단어"·"다시 해보기"와 마치는 중·오류 표시 */
export interface ResultActions {
  busy: boolean
  error: boolean
  /** 이 연습을 마치고 가는 버튼의 글자. 숙제를 이어서 하는 중이면 "다음 문장"·"숙제 마치기"처럼 알려 줍니다. */
  nextLabel?: string
  /** 같은 연습으로 다시 녹음합니다. */
  onRetry: () => void
  /** 이 연습을 마치고 다음으로 갑니다(스티커를 받을 수 있으면 스티커 화면으로). */
  onNext: () => void
}

function ErrorLine({ error }: { error: boolean }) {
  return error ? (
    <p className="khome__alert" role="alert">
      연습을 마치지 못했어요. 다시 눌러 주세요.
    </p>
  ) : null
}

function Letters({ letters }: { letters: ResultLetter[] }) {
  return (
    <>
      {letters.map((letter, index) => (
        <span
          key={index}
          className={letter.different ? 'kres__letter kres__letter--different' : 'kres__letter'}
        >
          {letter.text}
        </span>
      ))}
    </>
  )
}

function StepCard({
  tone,
  icon,
  title,
  pill,
  children,
}: {
  tone: 'coral' | 'mint'
  icon: KidIconName
  title: string
  pill?: string
  children: string
}) {
  return (
    <div className={`kres__step kres__step--${tone}`}>
      <p className="kres__step-head">
        <span className="kres__step-icon">
          <KidIcon name={icon} size={14} />
        </span>
        <span className="kres__step-title">{title}</span>
        {pill && <span className="kres__step-pill">{pill}</span>}
      </p>
      <p className="kres__step-text">{children}</p>
    </div>
  )
}

/**
 * 16·17을 합친 결과 · 잘했어요: 왼쪽에 다르게 들린 소리, 오른쪽에 따라 할 입 모양.
 * 입술과 소리는 함께 분석하므로 입술부터·혀 순서로 나누지 않고, 입술(정면)과 혀(옆모습) 그림을 처음부터 고를 수 있게 합니다.
 */
export function ResultView({
  view,
  word,
  ordinal,
  actions,
}: {
  view: Extract<KidResultView, { kind: 'result' | 'great' }>
  word: StoppedState
  ordinal: number
  actions: ResultActions
}) {
  const [replay, setReplay] = useState(0)
  const [direction, setDirection] = useState<'front' | 'side'>('front')
  // 잘했어요 화면은 처음에 응원 그림만 보여 주므로, 시범 보기를 누르면 그 자리에 입 모양 시범을 띄웁니다.
  const [demoOpen, setDemoOpen] = useState(false)
  const material = useMemo<PracticeMaterial>(
    () => ({
      id: word.contentId,
      categoryId: '',
      revision: word.contentRevision,
      kind: 'word',
      practiceText: word.practiceText,
      pronunciationText: word.pronunciationText,
      guideSteps: [],
    }),
    [word],
  )
  const anyDifferent = view.letters.some((letter) => letter.different)

  return (
    <div className="kres">
      <section className="kres__card kres__left" aria-labelledby="kres-word">
        <p className="kpill kpill--subtle kres__count">{ordinal}번째 해 봤어요</p>
        <h1 id="kres-word" className="kres__word">
          <Letters letters={view.letters} />
        </h1>
        {anyDifferent && <p className="kres__hint">색이 다른 글자는 소리가 달라요</p>}
        <p className="kres__sounds">
          목표 [{view.target}] · 내 소리 [{view.heard}]
        </p>

        {view.kind === 'result' ? (
          <StepCard tone="coral" icon="x" title="다르게 들린 소리" pill="해 봐요">
            {view.heardText}
          </StepCard>
        ) : (
          <StepCard tone="mint" icon="check" title="소리" pill="잘했어요">
            소리가 목표에 가깝게 들렸어요. 한 번 더 해 보면 더 좋아져요.
          </StepCard>
        )}

        <div className="kres__replay">
          <button
            type="button"
            className="kbtn kbtn--secondary"
            onClick={() => {
              setDemoOpen(true)
              setReplay((n) => n + 1)
            }}
          >
            시범 보기
          </button>
        </div>

        <div className="kres__spacer" />
        <p className="kres__note">
          <KidIcon name="info" size={16} />
          {view.kind === 'result' ? (
            <span>
              <strong>혀는 카메라로 볼 수 없어요</strong>
              <br />
              입술과 소리를 같이 보고 짐작했어요. 틀릴 수도 있어요.
            </span>
          ) : (
            <span>틀릴 수도 있어요. 참고만 해 줘요.</span>
          )}
        </p>
      </section>

      <section className="kres__card kres__right" aria-labelledby="kres-right">
        {view.kind === 'great' && demoOpen ? (
          <>
            <h2 id="kres-right" className="kres__right-title">
              이렇게 해 봐요
            </h2>
            <div className="kres__stage">
              <AvatarGuide
                key={material.id}
                content={material}
                view="front"
                initialIndex={view.focus}
                replayToken={replay}
              />
            </div>
          </>
        ) : view.kind === 'great' ? (
          <div className="kres__cheer">
            <Mascot mood="cheer" size={200} label="" />
            <h2 id="kres-right" className="kres__right-title">
              잘했어요!
            </h2>
            <p className="kres__sub">입 모양을 천천히 보면서 한 번 더 해 봐요.</p>
          </div>
        ) : (
          <>
            <h2 id="kres-right" className="kres__right-title">
              이렇게 해 봐요
              <span className="kview" role="group" aria-label="보는 방향">
                {(['front', 'side'] as const).map((item) => (
                  <button
                    key={item}
                    type="button"
                    className="kview__button"
                    aria-pressed={direction === item}
                    onClick={() => setDirection(item)}
                  >
                    {item === 'front' ? '입술' : '혀'}
                  </button>
                ))}
              </span>
            </h2>
            <div className="kres__stage">
              <AvatarGuide
                key={material.id}
                content={material}
                view={direction}
                initialIndex={view.focus}
                replayToken={replay}
              />
              {direction === 'side' && <p className="kres__callout">{view.tongueGuide}</p>}
            </div>
            {direction === 'front' && (
              <p className="kres__caption">따라 할 입술 · {view.lipGuide}</p>
            )}
          </>
        )}
        <ErrorLine error={actions.error} />
        <div className="kres__buttons">
          <button
            type="button"
            className="kbtn kbtn--secondary"
            disabled={actions.busy}
            onClick={actions.onNext}
          >
            {actions.busy ? '마치는 중…' : (actions.nextLabel ?? '다음 단어')}
          </button>
          <button
            type="button"
            className="kbtn kbtn--primary"
            disabled={actions.busy}
            onClick={actions.onRetry}
          >
            다시 해보기
          </button>
        </div>
      </section>
    </div>
  )
}

/** 26 다시 녹음해요: 입력 품질 때문에 이번엔 잘했는지 말해 줄 수 없어요 */
export function RetakeView({
  checks,
  actions,
}: {
  checks: Extract<KidResultView, { kind: 'retake' }>['checks']
  actions: ResultActions
}) {
  const icons: Record<(typeof checks)[number]['id'], KidIconName> = {
    sound: 'wave',
    mouth: 'camera',
    video: 'eye',
  }
  return (
    <section className="kres__center" aria-labelledby="kres-retake">
      <Mascot mood="oops" size={140} label="" />
      <h1 id="kres-retake" className="kres__title">
        다시 한 번 말해 볼까요?
      </h1>
      <p className="kres__sub">소리랑 입이 잘 안 보였어요. 이번엔 잘했는지 말해 줄 수 없어요.</p>
      <ul className="kres__checks" aria-label="점검">
        {checks.map((check) => (
          <li key={check.id} className={check.ok ? 'kres__check kres__check--ok' : 'kres__check'}>
            <span className="kres__check-head">
              <KidIcon name={icons[check.id]} size={20} />
              {check.label}
            </span>
            <span className="kres__check-text">{check.text}</span>
          </li>
        ))}
      </ul>
      <ul className="kres__tips">
        {[
          '조용한 곳에서 해 봐요',
          '입을 화면 가운데에 놓아요',
          '손이나 머리카락이 입을 가리지 않게 해요',
        ].map((tip) => (
          <li key={tip}>
            <KidIcon name="check" size={14} />
            {tip}
          </li>
        ))}
      </ul>
      <ErrorLine error={actions.error} />
      <div className="kres__buttons kres__buttons--wide">
        <button
          type="button"
          className="kbtn kbtn--primary"
          disabled={actions.busy}
          onClick={actions.onRetry}
        >
          다시 말하기
        </button>
        <button
          type="button"
          className="kbtn kbtn--secondary"
          disabled={actions.busy}
          onClick={actions.onNext}
        >
          {actions.busy
            ? '마치는 중…'
            : actions.nextLabel
              ? `이번엔 넘어가기 · ${actions.nextLabel}`
              : '이번엔 넘어가기'}
        </button>
      </div>
      <p className="kres__small">다시 해도, 넘어가도 괜찮아요. 끝까지 하면 스티커를 줘요.</p>
    </section>
  )
}

/** 27 판단이 어려워요: 맞다·틀리다를 말하지 않고, 선생님이 볼 수 있게 표시해요 */
export function UnclearView({
  word,
  noExplanation,
  actions,
}: {
  word: string
  noExplanation: boolean
  actions: ResultActions
}) {
  return (
    <section className="kres__center" aria-labelledby="kres-unclear">
      <Mascot mood="think" size={130} label="" />
      <h1 id="kres-unclear" className="kres__word kres__word--plain">
        {word}
      </h1>
      <p className="kpill kpill--subtle">이번엔 잘 모르겠어요</p>
      <ul className="kres__judges" aria-label="소리와 입 모양">
        <li className="kres__judge">
          <span className="kres__judge-q" aria-hidden="true">
            ?
          </span>
          <span className="kres__judge-name">소리와 입 모양</span>
          <span className="kres__judge-text">잘 모르겠어요</span>
        </li>
      </ul>
      <p className="kres__no-judge">맞다 틀리다는 말하지 않을게요.</p>
      <ul className="kres__why">
        <li>
          <KidIcon name="info" size={16} />
          선생님이 나중에 볼 수 있게 표시해 둘게요
        </li>
        {noExplanation && (
          <li>
            <KidIcon name="info" size={16} />이 소리는 설명 자료가 아직 없어서 AI 설명도 없어요
          </li>
        )}
      </ul>
      <ErrorLine error={actions.error} />
      <div className="kres__buttons kres__buttons--wide">
        <button
          type="button"
          className="kbtn kbtn--primary"
          disabled={actions.busy}
          onClick={actions.onRetry}
        >
          다시 해보기
        </button>
        <button
          type="button"
          className="kbtn kbtn--secondary"
          disabled={actions.busy}
          onClick={actions.onNext}
        >
          {actions.busy ? '마치는 중…' : (actions.nextLabel ?? '다음 단어')}
        </button>
      </div>
    </section>
  )
}
