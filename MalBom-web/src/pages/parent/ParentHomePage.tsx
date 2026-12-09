import { useState } from 'react'
import { Link } from 'react-router'
import { getLearnerDevice } from '../../api/devices.ts'
import alertWeakIcon from '../../assets/icons/alert-weak.svg'
import tabletIcon from '../../assets/icons/tablet.svg'
import { ButtonLink } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { SkeletonCards } from '../../components/Skeleton.tsx'
import { PronunciationQuestion } from '../../features/coach/PronunciationQuestion.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useRole } from '../../roles/useRole.ts'
import { PATHS } from '../../routes/paths.ts'
import { formatKoreanDate, todayInSeoul } from '../../utils/week.ts'
import { HomeOverview } from './HomeOverview.tsx'
import './ParentDevice.css'

/**
 * Figma 20 · 부모 홈(아이패드 연결 전): 아이패드를 연결해 달라는 안내와 연결하기, "나중에 할게요".
 * 연결된 뒤에는 Figma 21(오늘 연습·이번 주·치료사 피드백·스티커)로 바뀌고, 연결 정보는 설정(25)에서 봅니다.
 */
export function ParentHomePage() {
  const { context } = useRole()
  const learner = context?.familyLearners[0]
  const [later, setLater] = useState(false)
  const { load } = useLoad(
    async (signal) => (learner ? getLearnerDevice(learner.learnerId, signal) : null),
    [learner?.learnerId],
  )

  if (!context) return <SkeletonCards />
  if (!learner) {
    return (
      <EmptyState
        title="아직 연결된 가족이 없어요"
        description="치료사가 보낸 초대 메일의 링크로 가족 계정을 만들어 주세요."
      />
    )
  }

  const device = load.status === 'ready' ? load.data?.device : undefined

  return (
    <>
      <header className="phome__greeting">
        <h1 className="phome__hello">{learner.alias} 님의 오늘</h1>
        <p className="phome__date">{formatKoreanDate(todayInSeoul())}</p>
      </header>

      {load.status === 'loading' && <SkeletonCards />}

      {device === null && !later && (
        <section className="phome__connect" aria-labelledby="phome-connect">
          <div className="phome__head">
            <span className="phome__icon" aria-hidden="true">
              <img src={tabletIcon} alt="" width={24} height={24} />
            </span>
            <div className="phome__text">
              <p className="phome__tag">
                <img src={alertWeakIcon} alt="" width={12} height={12} />
                연결 전
              </p>
              <h2 id="phome-connect" className="phome__title">
                아이패드를 연결해 주세요
              </h2>
              <p className="phome__desc">
                {learner.alias}가 연습하려면 아이패드를 한 번 연결해야 해요. 3분이면 돼요.
              </p>
            </div>
          </div>
          <ol className="phome__steps">
            <li>
              <span className="phome__num">1</span>아이패드에서 말봄 앱을 열어요
            </li>
            <li>
              <span className="phome__num">2</span>화면에 나온 6자리 코드를 여기에 넣어요
            </li>
          </ol>
          <ButtonLink to={PATHS.parentDevice} fullWidth>
            아이패드 연결하기
          </ButtonLink>
          <button type="button" className="phome__later" onClick={() => setLater(true)}>
            나중에 할게요
          </button>
        </section>
      )}

      {device === null && (
        <section className="phome__card" aria-label="연습 기록">
          <h2 className="phome__card-title">아직 연습 기록이 없어요</h2>
          <p className="phome__desc">
            아이패드를 연결하고 {learner.alias}가 연습하면, 오늘 기록과 통계가 여기에 나와요.
          </p>
          {later && <Link to={PATHS.parentDevice}>아이패드 연결하기</Link>}
        </section>
      )}

      {device && <HomeOverview learner={learner} />}

      {load.status === 'error' && (
        <p className="pdev__alert" role="alert">
          연결 상태를 불러오지 못했어요. 잠시 후 다시 열어 주세요.
        </p>
      )}
      <PronunciationQuestion collapsible />
    </>
  )
}
