import { useState } from 'react'
import { Link } from 'react-router'
import { getLearnerDevice } from '../../api/devices.ts'
import deviceIcon from '../../assets/icons/document.svg'
import { ButtonLink } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useRole } from '../../roles/useRole.ts'
import { PATHS } from '../../routes/paths.ts'
import { formatKoreanDate, todayInSeoul } from '../../utils/week.ts'
import './ParentDevice.css'

/**
 * Figma 20 · 부모 홈(아이패드 연결 전): 아이패드를 연결해 달라는 안내와 연결하기, "나중에 할게요".
 * 연결된 뒤에는 연결 상태 카드로 바뀝니다. 오늘의 연습 기록·치료사 피드백 요약은 부모 홈의 나머지(#69)에서 이어서 만듭니다.
 */
export function ParentHomePage() {
  const { context } = useRole()
  const learner = context?.familyLearners[0]
  const [later, setLater] = useState(false)
  const { load } = useLoad(
    async (signal) => (learner ? getLearnerDevice(learner.learnerId, signal) : null),
    [learner?.learnerId],
  )

  if (!context) return <LoadingState />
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
    <div className="phome">
      <header>
        <h1 className="pdev__title">{learner.alias} 님의 오늘</h1>
        <p className="phome__date">{formatKoreanDate(todayInSeoul())}</p>
      </header>

      {load.status === 'loading' && <LoadingState />}

      {device === null && !later && (
        <section className="phome__card" aria-labelledby="phome-connect">
          <div className="phome__head">
            <span className="phome__icon" aria-hidden="true">
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="5" y="2.5" width="14" height="19" rx="3" />
                <path d="M11 18.5h2" />
              </svg>
            </span>
            <span className="phome__tag">연결 전</span>
          </div>
          <h2 id="phome-connect" className="phome__title">
            아이패드를 연결해 주세요
          </h2>
          <p className="pdev__lead">
            {learner.alias}가 연습하려면 아이패드를 한 번 연결해야 해요. 3분이면 돼요.
          </p>
          <ol className="pdev__steps">
            <li>
              <span className="pdev__num">1</span>아이패드에서 말봄 앱을 열어요
            </li>
            <li>
              <span className="pdev__num">2</span>화면에 나온 6자리 코드를 여기에 넣어요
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
        <section className="phome__card phome__card--plain" aria-label="연습 기록">
          <h2 className="phome__sub-title">아직 연습 기록이 없어요</h2>
          <p className="pdev__lead">
            아이패드를 연결하고 {learner.alias}가 연습하면 오늘 기록과 통계가 여기에 나와요.
          </p>
        </section>
      )}

      {device === null && later && (
        <section className="phome__card phome__card--done">
          <p className="pdev__lead">
            아이패드를 연결하면 {learner.alias}의 연습 기록이 여기에 나와요.
          </p>
          <Link to={PATHS.parentDevice}>아이패드 연결하기</Link>
        </section>
      )}

      {device && (
        <section className="phome__card phome__card--done" aria-label="아이패드 연결 상태">
          <p className="pdev__lead">
            <img src={deviceIcon} alt="" width={16} height={16} /> {device.name}가 연결돼 있어요.
          </p>
          <Link to={PATHS.parentDevice}>연결 정보 보기</Link>
        </section>
      )}

      {load.status === 'error' && (
        <p className="pdev__alert" role="alert">
          연결 상태를 불러오지 못했어요. 잠시 후 다시 열어 주세요.
        </p>
      )}
    </div>
  )
}
