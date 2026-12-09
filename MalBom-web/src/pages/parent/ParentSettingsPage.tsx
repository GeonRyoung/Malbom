import { useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { useAuth } from '../../auth/useAuth.ts'
import { getLearnerDevice } from '../../api/devices.ts'
import { getLearnerConsent, setLearnerConsent } from '../../api/family.ts'
import {
  getGiftBudget,
  getNotificationPreferences,
  requestFamilyDeletion,
  setNotificationPreferences,
  type NotificationPreferences,
} from '../../api/parent.ts'
import type { ConsentChoices, ConsentKind, FamilyLearner } from '../../api/types.ts'
import chevronIcon from '../../assets/icons/chevron-right-18.svg'
import trashIcon from '../../assets/icons/trash-red.svg'
import { Button } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { Modal } from '../../components/Modal.tsx'
import { SkeletonCards, SkeletonGroup, Skeleton } from '../../components/Skeleton.tsx'
import { Switch } from '../../components/Switch.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useRole } from '../../roles/useRole.ts'
import { PATHS } from '../../routes/paths.ts'
import './ParentSettings.css'

const CONSENTS: { kind: ConsentKind; title: string; note: string; required: boolean }[] = [
  { kind: 'practiceStorage', title: '연습 기록 저장', note: '필수', required: true },
  {
    kind: 'phoneObservationTransfer',
    title: '음성·결과 서버 전송 (분석·AI 설명)',
    note: '필수 · 보관 기간은 확정 후 안내',
    required: true,
  },
  {
    kind: 'localMediaProcessing',
    title: '영상은 기기 안에서만 처리',
    note: '필수',
    required: true,
  },
  { kind: 'research', title: '연구 참여', note: '선택 · 이름을 지운 기록 사용', required: false },
]

const REQUIRED: readonly ConsentKind[] = [
  'practiceStorage',
  'phoneObservationTransfer',
  'localMediaProcessing',
]

/**
 * Figma 25 · 모바일 · 설정·동의: 가족 계정과 아이패드 연결, 동의 관리(철회), 알림, 선물 예산, 기록 삭제 요청, 로그아웃.
 * 선물 예산 바꾸기는 선물 화면(#72)에서 하고 여기서는 지금 값만 보여 줍니다.
 */
export function ParentSettingsPage() {
  const { context } = useRole()
  const learner = context?.familyLearners[0]

  if (!context) return <SkeletonCards />
  if (!learner) {
    return (
      <>
        <EmptyState
          title="아직 연결된 가족이 없어요"
          description="치료사가 보낸 초대 메일의 링크로 가족 계정을 만들어 주세요."
        />
        <SignOut />
      </>
    )
  }
  return (
    <div className="pset">
      <h1 className="visually-hidden">설정·동의</h1>
      <Account learner={learner} />
      <Consents learnerId={learner.learnerId} alias={learner.alias} />
      <Notifications learnerId={learner.learnerId} />
      <DeleteRecords learnerId={learner.learnerId} alias={learner.alias} />
      <SignOut />
    </div>
  )
}

function Account({ learner }: { learner: FamilyLearner }) {
  const { user } = useAuth()
  const { load } = useLoad(
    (signal) => getLearnerDevice(learner.learnerId, signal),
    [learner.learnerId],
  )
  const connected = load.status === 'ready' && load.data.device !== null
  const kind = learner.learnerType === 'adult' ? '성인' : '아동'

  return (
    <section className="pset__card pset__card--account" aria-labelledby="pset-account">
      <h2 id="pset-account" className="pset__title">
        가족 계정
      </h2>
      {user && <p className="pset__caption">{user.email}</p>}
      <p className="pset__caption">
        {learner.alias} · {kind}
      </p>
      <Link to={PATHS.parentDevice} className="pset__link-row">
        <span className="pset__link-text">
          아이패드 연결 · {load.status === 'loading' ? '확인 중' : connected ? '연결됨' : '연결 전'}
        </span>
        <img src={chevronIcon} alt="" width={18} height={18} />
      </Link>
    </section>
  )
}

function Consents({ learnerId, alias }: { learnerId: string; alias: string }) {
  const { load, reload } = useLoad((signal) => getLearnerConsent(learnerId, signal), [learnerId])
  const [saved, setSaved] = useState<ConsentChoices | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [withdraw, setWithdraw] = useState<ConsentKind | null>(null)

  const choices: ConsentChoices = saved ?? (load.status === 'ready' ? load.data.choices : {})

  async function save(kind: ConsentKind, accepted: boolean) {
    setSaving(true)
    setError('')
    try {
      // 필수 세 가지는 항상 함께 보내야 해서, 바꾸지 않은 값도 지금 값 그대로 보냅니다.
      const next: ConsentChoices = {
        practiceStorage: choices.practiceStorage ?? false,
        phoneObservationTransfer: choices.phoneObservationTransfer ?? false,
        localMediaProcessing: choices.localMediaProcessing ?? false,
        research: choices.research ?? false,
        [kind]: accepted,
      }
      const view = await setLearnerConsent(learnerId, next)
      setSaved(view.choices)
      setWithdraw(null)
    } catch {
      setWithdraw(null)
      setError('동의를 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.')
    } finally {
      setSaving(false)
    }
  }

  function toggle(kind: ConsentKind, next: boolean) {
    // 필수 동의를 거두면 아이패드 연결이 끊기므로 한 번 더 묻습니다.
    if (!next && REQUIRED.includes(kind)) setWithdraw(kind)
    else void save(kind, next)
  }

  return (
    <section className="pset__card" aria-labelledby="pset-consents">
      <h2 id="pset-consents" className="pset__head">
        동의 관리
      </h2>
      {load.status === 'loading' && <SettingsSkeleton />}
      {load.status === 'error' && (
        <div className="pset__row">
          <p className="pset__text">동의 내용을 불러오지 못했어요.</p>
          <Button variant="secondary" onClick={reload}>
            다시 시도
          </Button>
        </div>
      )}
      {load.status === 'ready' &&
        CONSENTS.map((item) => (
          <div key={item.kind} className="pset__row pset__row--two">
            <div className="pset__text">
              <p className="pset__label">{item.title}</p>
              <p className="pset__caption">{item.note}</p>
            </div>
            <Switch
              checked={choices[item.kind] === true}
              onChange={(next) => toggle(item.kind, next)}
              label={item.title}
              disabled={saving}
            />
          </div>
        ))}
      {error && (
        <p className="pset__error" role="alert">
          {error}
        </p>
      )}

      <Modal
        open={withdraw !== null}
        onClose={() => !saving && setWithdraw(null)}
        title="동의를 거둘까요?"
        description={`필수 동의를 거두면 ${alias}의 아이패드 연결이 끊기고, 다시 동의하기 전에는 연습 결과를 볼 수 없어요.`}
        actions={
          <>
            <Button
              variant="danger"
              fullWidth
              disabled={saving}
              onClick={() => withdraw && void save(withdraw, false)}
            >
              {saving ? '저장하는 중…' : '동의 거두기'}
            </Button>
            <Button
              variant="secondary"
              fullWidth
              disabled={saving}
              onClick={() => setWithdraw(null)}
            >
              취소
            </Button>
          </>
        }
      />
    </section>
  )
}

function Notifications({ learnerId }: { learnerId: string }) {
  const { load } = useLoad((signal) => getNotificationPreferences(signal), [])
  const budget = useLoad((signal) => getGiftBudget(learnerId, signal), [learnerId])
  const [saved, setSaved] = useState<NotificationPreferences | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const preferences = saved ?? (load.status === 'ready' ? load.data : null)

  async function change(patch: Partial<NotificationPreferences>) {
    if (!preferences) return
    setSaving(true)
    setError('')
    try {
      setSaved(await setNotificationPreferences({ ...preferences, ...patch }))
    } catch {
      setError('알림 설정을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.')
    } finally {
      setSaving(false)
    }
  }

  const amount =
    budget.load.status === 'ready'
      ? budget.load.data.maxAmount === null
        ? '아직 정하지 않았어요'
        : `${budget.load.data.maxAmount / 10_000}만 원 이하`
      : null

  return (
    <section className="pset__card" aria-labelledby="pset-notify">
      <h2 id="pset-notify" className="pset__head">
        알림·선물
      </h2>
      {load.status === 'loading' && <SettingsSkeleton />}
      {load.status === 'error' && (
        <p className="pset__text pset__row">알림 설정을 불러오지 못했어요.</p>
      )}
      {preferences && (
        <>
          <ToggleRow
            label="치료사 피드백이 오면 알려줘요"
            checked={preferences.feedback}
            disabled={saving}
            onChange={(feedback) => void change({ feedback })}
          />
          <ToggleRow
            label="연습을 안 한 날 저녁에 알려줘요"
            checked={preferences.inactivity}
            disabled={saving}
            onChange={(inactivity) => void change({ inactivity })}
          />
        </>
      )}
      {amount && (
        <Link to={PATHS.parentGiftBudget} className="pset__link-row">
          <span className="pset__link-text">선물 예산 · {amount}</span>
          <img src={chevronIcon} alt="" width={18} height={18} />
        </Link>
      )}
      {error && (
        <p className="pset__error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

function ToggleRow({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className="pset__row">
      <p className="pset__label">{label}</p>
      <Switch checked={checked} onChange={onChange} label={label} disabled={disabled} />
    </div>
  )
}

function DeleteRecords({ learnerId, alias }: { learnerId: string; alias: string }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  async function request() {
    setBusy(true)
    setError('')
    try {
      await requestFamilyDeletion(learnerId, 'practice_records')
      setOpen(false)
      setNotice('기록 삭제를 요청했어요. 접수되면 아이패드 연결이 끊기고 기록이 지워져요.')
    } catch {
      setOpen(false)
      setError('삭제를 요청하지 못했어요. 잠시 후 다시 시도해 주세요.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button type="button" className="pset__delete" onClick={() => setOpen(true)}>
        <img src={trashIcon} alt="" width={18} height={18} />
        <span className="pset__delete-text">
          <span className="pset__delete-title">기록 삭제 요청</span>
          <span className="pset__caption">지운 뒤에는 되돌릴 수 없어요</span>
        </span>
      </button>
      {notice && (
        <p className="pset__notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="pset__error" role="alert">
          {error}
        </p>
      )}
      <Modal
        open={open}
        onClose={() => !busy && setOpen(false)}
        title="기록 삭제를 요청할까요?"
        description={`${alias}의 연습 기록이 지워지고 아이패드 연결이 끊겨요. 지운 뒤에는 되돌릴 수 없어요.`}
        actions={
          <>
            <Button variant="danger" fullWidth disabled={busy} onClick={() => void request()}>
              {busy ? '요청하는 중…' : '삭제 요청'}
            </Button>
            <Button variant="secondary" fullWidth disabled={busy} onClick={() => setOpen(false)}>
              취소
            </Button>
          </>
        }
      />
    </>
  )
}

function SignOut(): ReactNode {
  const { signOut } = useAuth()
  const navigate = useNavigate()
  return (
    <button
      type="button"
      className="pset__signout"
      onClick={async () => {
        await signOut()
        navigate(PATHS.login, { replace: true })
      }}
    >
      로그아웃
    </button>
  )
}

/** 카드 안에서 설정 줄이 불러와지는 동안 보여 주는 자리(카드 안이라 카드를 한 겹 더 두르지 않습니다). */
function SettingsSkeleton() {
  return (
    <SkeletonGroup>
      <Skeleton width="60%" height={16} />
      <Skeleton width="90%" />
    </SkeletonGroup>
  )
}
