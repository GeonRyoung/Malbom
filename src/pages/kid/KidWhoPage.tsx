import { useState } from 'react'
import { useNavigate } from 'react-router'
import adultIcon from '../../assets/kid/icon-adult.svg'
import starIcon from '../../assets/kid/icon-star-white.svg'
import { Mascot } from '../../components/Mascot.tsx'
import { Modal } from '../../components/Modal.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { useAuth } from '../../auth/useAuth.ts'
import { withCopula } from '../../utils/korean.ts'
import { nextAfterWho, readLastWho, readNoticeSeen, writeLastWho } from './kidStart.ts'
import { useKidStart } from './useKidStart.ts'
import './Kid.css'

/**
 * Figma 11 · 누구예요?(아이패드): 로그인 직후 첫 화면. "서아예요"를 고르면 처음 쓰는 아이는 영상·음성 안내(12)와 시작 평가(13)로,
 * 치료사가 평가를 다시 지정했으면 시작 평가로, 두 번째부터는 오늘의 학습(14)으로 갑니다. "어른이에요"는 안내만 보여 줍니다
 * (학습 통계·피드백은 휴대폰에서 봅니다).
 * 시안의 "시연 · 처음 써요/두 번째부터/재평가 지정됨" 버튼은 시연용이라 넣지 않았고, 세 상태는 서버의 평가 목록으로 가립니다.
 */
export function KidWhoPage() {
  const navigate = useNavigate()
  const { deviceAlias } = useAuth()
  const { learnerId, load, reload } = useKidStart()
  const [adultOpen, setAdultOpen] = useState(false)
  const alias = deviceAlias ?? '아이'
  const lastWho = learnerId ? readLastWho(learnerId) : 'child'

  if (load.status === 'loading') return <LoadingState message="준비하고 있어요…" />
  if (load.status === 'error') {
    return (
      <div className="kid-page kid-page--center">
        <ErrorState
          type="block"
          title="준비하지 못했어요"
          description="인터넷 연결을 확인하고 다시 시도해 주세요."
          actions={
            <button type="button" className="kid-btn kid-btn--primary" onClick={reload}>
              다시 시도
            </button>
          }
        />
      </div>
    )
  }

  function chooseChild() {
    if (!learnerId || load.status !== 'ready') return
    writeLastWho(learnerId, 'child')
    navigate(nextAfterWho(load.data, readNoticeSeen(learnerId)))
  }

  function chooseAdult() {
    if (learnerId) writeLastWho(learnerId, 'adult')
    setAdultOpen(true)
  }

  return (
    <div className="kid-page kid-who">
      <Mascot mood="happy" size={100} label="" />
      <h1 className="kid-page__title">누구예요?</h1>
      <p className="kid-page__body">나를 눌러 봐요</p>

      <div className="kid-who__choices">
        <div className="kid-who__card kid-who__card--child">
          <span className="kid-who__avatar kid-who__avatar--child" aria-hidden="true">
            <img src={starIcon} alt="" width={60} height={60} />
          </span>
          <h2 className="kid-who__name">{withCopula(alias)}</h2>
          <p className="kid-page__body kid-who__desc">연습하고 스티커를 받아요</p>
          <button
            type="button"
            className="kid-btn kid-btn--primary kid-who__action"
            onClick={chooseChild}
          >
            연습하러 가기
          </button>
        </div>

        <div className="kid-who__card">
          <span className="kid-who__avatar" aria-hidden="true">
            <img src={adultIcon} alt="" width={60} height={60} />
          </span>
          <h2 className="kid-who__name">어른이에요</h2>
          <p className="kid-page__body kid-who__desc">학습 통계는 휴대폰에서 봐요</p>
          <span className="kid-pill kid-pill--soft">휴대폰에서 봐요</span>
          <button
            type="button"
            className="kid-btn kid-btn--secondary kid-who__action"
            onClick={chooseAdult}
          >
            휴대폰 안내
          </button>
        </div>
      </div>

      <p className="kid-page__caption">
        이 기기는 아이패드예요 · 지난번에 고른 사람: {lastWho === 'adult' ? '어른' : '아이'} · 부모
        화면은 휴대폰에서 봐요
      </p>

      <Modal
        open={adultOpen}
        onClose={() => setAdultOpen(false)}
        title="휴대폰에서 봐요"
        description="학습 통계와 치료사 피드백은 부모님 휴대폰의 말봄 앱에서 볼 수 있어요. 이 아이패드에는 어른 메뉴가 없어요."
        actions={
          <button
            type="button"
            className="kid-btn kid-btn--primary"
            onClick={() => setAdultOpen(false)}
          >
            알겠어요
          </button>
        }
      />
    </div>
  )
}
