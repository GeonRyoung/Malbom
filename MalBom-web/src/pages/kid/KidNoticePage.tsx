import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { getLearnerConsent } from '../../api/family.ts'
import arrowIcon from '../../assets/kid/icon-arrow-right.svg'
import cameraInkIcon from '../../assets/kid/icon-camera-ink.svg'
import cameraPinkIcon from '../../assets/kid/icon-camera-pink.svg'
import checkIcon from '../../assets/kid/icon-check-ink.svg'
import deviceIcon from '../../assets/kid/icon-device.svg'
import eyeIcon from '../../assets/kid/icon-eye.svg'
import micInkIcon from '../../assets/kid/icon-mic-ink.svg'
import micPinkIcon from '../../assets/kid/icon-mic-pink.svg'
import serverIcon from '../../assets/kid/icon-server.svg'
import shieldIcon from '../../assets/kid/icon-shield-pink.svg'
import sparkleIcon from '../../assets/kid/icon-sparkle.svg'
import { useAuth } from '../../auth/useAuth.ts'
import { LoadingState } from '../../components/Spinner.tsx'
import { PATHS } from '../../routes/paths.ts'
import { markNoticeSeen } from './kidStart.ts'
import { useKidStart } from './useKidStart.ts'
import { usePermissionState, type PermissionLabel } from './usePermissionState.ts'
import './Kid.css'

const PERMISSION_TEXT: Record<PermissionLabel, { text: string; tone: 'ok' | 'off' | 'wait' }> = {
  granted: { text: '허용됨', tone: 'ok' },
  denied: { text: '막혀 있음', tone: 'off' },
  prompt: { text: '처음 쓸 때 물어봐요', tone: 'wait' },
  unknown: { text: '처음 쓸 때 물어봐요', tone: 'wait' },
}

function FlowNode({ icon, label, active }: { icon: string; label: string; active?: boolean }) {
  return (
    <li className={active ? 'kid-flow__node kid-flow__node--active' : 'kid-flow__node'}>
      <img src={icon} alt="" width={22} height={22} />
      <span>{label}</span>
    </li>
  )
}

function FlowArrow() {
  return (
    <li className="kid-flow__arrow" aria-hidden="true">
      <img src={arrowIcon} alt="" width={16} height={16} />
    </li>
  )
}

function Permission({
  icon,
  title,
  description,
  pill,
  tone,
}: {
  icon: string
  title: string
  description: string
  pill: string
  tone: 'ok' | 'off' | 'wait' | 'muted'
}) {
  return (
    <li className="kid-perm">
      <img src={icon} alt="" width={22} height={22} />
      <div className="kid-perm__text">
        <p className="kid-perm__title">{title}</p>
        <p className="kid-perm__desc">{description}</p>
      </div>
      <span className={`kid-pill kid-pill--${tone}`}>{pill}</span>
    </li>
  )
}

/**
 * Figma 12 · 영상·음성 안내(아이패드): 처음 한 번만 보여 줍니다. 카메라 영상은 이 기기 안에서만 처리하고 저장하지 않으며,
 * 소리는 분석을 위해 서버로 보낸다는 것과 카메라·마이크 사용, 연구 참여(선택) 상태를 알려 줍니다. 보호자가 휴대폰에서 먼저 동의한 상태입니다.
 * "알겠어요, 시작하기"를 누르면 안내를 본 것으로 기억하고, 지정된 시작 평가가 있으면 평가(13)로, 없으면 오늘의 학습(14)으로 갑니다.
 * "나중에"는 기억하지 않고 "누구예요?"로 돌아가서 다음에 다시 보여 줍니다.
 * 시안과 달라진 점: 위쪽의 "센터 · 선생님" 칩은 아이 기기가 볼 수 있는 API가 없어 뺐고, 카메라·마이크 상태는 브라우저의 실제 권한을,
 * 연구 참여는 보호자의 동의 값을 읽어 보여 줍니다(읽지 못하면 "부모님이 정한 대로").
 */
export function KidNoticePage() {
  const navigate = useNavigate()
  const { deviceAlias, deviceLearnerId } = useAuth()
  const { load } = useKidStart()
  const camera = usePermissionState('camera')
  const microphone = usePermissionState('microphone')
  const [research, setResearch] = useState<boolean | null>(null)
  const alias = deviceAlias ?? '아이'

  useEffect(() => {
    if (!deviceLearnerId) return
    const controller = new AbortController()
    getLearnerConsent(deviceLearnerId, controller.signal).then(
      (consent) => setResearch(consent.choices.research === true),
      () => setResearch(null),
    )
    return () => controller.abort()
  }, [deviceLearnerId])

  if (load.status === 'loading') return <LoadingState message="준비하고 있어요…" />

  function start() {
    if (deviceLearnerId) markNoticeSeen(deviceLearnerId)
    const assessment = load.status === 'ready' ? load.data.assessment : null
    navigate(assessment ? PATHS.kidAssessment : PATHS.kidHome, { replace: true })
  }

  const cameraText = PERMISSION_TEXT[camera]
  const micText = PERMISSION_TEXT[microphone]

  return (
    <div className="kid-page kid-notice">
      <h1 className="kid-page__title kid-page__title--left">영상과 소리는 이렇게 쓰여요</h1>
      <p className="kid-page__body kid-page__body--left">
        {alias}가 연습할 때 이렇게 써요. 부모님이 휴대폰 앱에서 먼저 동의했어요.
      </p>

      <div className="kid-notice__lanes">
        <section className="kid-lane" aria-labelledby="kid-lane-camera">
          <header className="kid-lane__head">
            <span className="kid-lane__badge">
              <img src={cameraPinkIcon} alt="" width={22} height={22} />
            </span>
            <h2 id="kid-lane-camera" className="kid-lane__title">
              카메라 영상
            </h2>
          </header>
          <ol className="kid-flow" aria-label="카메라 영상이 쓰이는 순서">
            <FlowNode icon={cameraInkIcon} label="카메라" />
            <FlowArrow />
            <FlowNode icon={deviceIcon} label="이 기기 안에서 입술 모양 계산" active />
            <FlowArrow />
            <FlowNode icon={eyeIcon} label="화면에 입모양 표시" />
          </ol>
          <span className="kid-pill kid-pill--ok">저장 안 함 · 서버로 보내지 않음</span>
          <p className="kid-lane__note">
            영상은 기기 밖으로 나가지 않아요. 입모양 분석도 이 기기 안에서 하고, 영상은 저장하지
            않고 바로 지워요.
          </p>
        </section>

        <section className="kid-lane" aria-labelledby="kid-lane-sound">
          <header className="kid-lane__head">
            <span className="kid-lane__badge">
              <img src={micPinkIcon} alt="" width={22} height={22} />
            </span>
            <h2 id="kid-lane-sound" className="kid-lane__title">
              소리 (음성)
            </h2>
          </header>
          <ol className="kid-flow" aria-label="소리가 쓰이는 순서">
            <FlowNode icon={micInkIcon} label="마이크" />
            <FlowArrow />
            <FlowNode icon={serverIcon} label="서버에서 소리 분석" active />
            <FlowArrow />
            <FlowNode icon={checkIcon} label="결과 표시" />
          </ol>
          <span className="kid-pill kid-pill--warn">서버로 전송 · 보관 기간은 확정 후 안내</span>
          <p className="kid-lane__note">
            소리와 결과는 분석과 AI 설명을 위해 서버로 보내져요. 센터 치료사는 결과 요약만 볼 수
            있어요.
          </p>
        </section>
      </div>

      <ul className="kid-perms">
        <Permission
          icon={cameraPinkIcon}
          title="카메라 사용"
          description="입모양을 화면에 보여줄 때 써요. 꺼도 연습할 수 있어요."
          pill={cameraText.text}
          tone={cameraText.tone}
        />
        <Permission
          icon={micPinkIcon}
          title="마이크 사용"
          description="소리를 분석할 때 꼭 필요해요."
          pill={micText.text}
          tone={micText.tone}
        />
        <Permission
          icon={shieldIcon}
          title="연구 참여 (선택)"
          description="이름을 지운 기록을 연구에 써요. 부모님이 정한 대로 유지돼요."
          pill={research === null ? '부모님이 정한 대로' : research ? '참여 중' : '사용 안 함'}
          tone="muted"
        />
      </ul>

      <p className="kid-note">
        <img src={sparkleIcon} alt="" width={18} height={18} />
        결과 설명은 AI가 써요. 판정은 AI 설명이 바꾸지 못해요. 설명마다 근거와 검수 상태가 같이
        보여요.
      </p>

      <div className="kid-notice__buttons">
        <button
          type="button"
          className="kid-btn kid-btn--secondary"
          onClick={() => navigate(PATHS.kidWho)}
        >
          나중에
        </button>
        <button type="button" className="kid-btn kid-btn--primary" onClick={start}>
          알겠어요, 시작하기
        </button>
      </div>
    </div>
  )
}
