import { useState } from 'react'
import { ApiError } from '../../api/client.ts'
import {
  getInstitutionSubscription,
  listInstitutionLearners,
  requestLearnerDeletion,
  requestPlanChange,
  setLearnerLifecycle,
} from '../../api/institution.ts'
import type { DeletionScope, OrgLearner, OrgSubscription } from '../../api/types.ts'
import { Button } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { ChoiceChips } from '../../components/ChoiceChips.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Modal } from '../../components/Modal.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { TextField } from '../../components/TextField.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useInstitution } from '../../roles/useInstitution.ts'
import { learnerStageLabel, learnerStatus, learnerTypeLabel } from '../../utils/learner.ts'
import { DELETION_SCOPES, formatWon, planLabel } from '../../utils/subscription.ts'
import { InviteDialog } from './InviteDialog.tsx'
import { NoInstitution } from './NoInstitution.tsx'
import './SubscriptionPage.css'

const PLAN_MAX = 40

type Tab = 'active' | 'archived'

/** 사용 중 탭에는 이용 중·초대 중, 보관 탭에는 보관됨을 둡니다. 삭제 요청 중인 이용자는 어느 탭에도 두지 않고 따로 보여 줍니다. */
function tabOf(learner: OrgLearner): Tab | null {
  if (learner.status === 'active' || learner.status === 'invited') return 'active'
  if (learner.status === 'archived') return 'archived'
  return null
}

function errorMessage(error: unknown, generic: string): string {
  if (!(error instanceof ApiError)) return generic
  if (error.code === 'NETWORK_ERROR' || error.code === 'SERVICE_UNAVAILABLE') return error.message
  if (error.code === 'RATE_LIMITED') return error.message
  if (error.code === 'DELETION_PENDING') return '삭제 요청을 처리하는 중이라 바꿀 수 없어요.'
  if (error.code === 'FORBIDDEN') return '기관 관리자만 할 수 있어요.'
  return generic
}

/** 구독·이용자 관리는 기관 관리자만 쓸 수 있습니다. */
export function SubscriptionPage() {
  const institution = useInstitution()
  if (!institution) return <NoInstitution />
  if (!institution.canManage) {
    return (
      <EmptyState
        title="기관 관리자만 볼 수 있어요"
        description="요금제와 이용자 관리는 기관 관리자에게만 보여요. 필요하면 관리자에게 문의해 주세요."
      />
    )
  }
  return <Subscription institutionId={institution.institutionId} name={institution.name} />
}

function PlanCard({ subscription }: { subscription: OrgSubscription }) {
  return (
    <section className="sub__plan" aria-label="현재 요금제">
      <div className="sub__plan-head">
        <span className="sub__plan-label">현재 요금제</span>
        <span className="sub__plan-tag">{planLabel(subscription.plan)}</span>
      </div>
      <p className="sub__plan-name">{planLabel(subscription.plan)}</p>
      <p className="sub__plan-note">
        {subscription.estimate == null
          ? '아직 정해진 요금이 없어요.'
          : `다음 결제 예정 ${formatWon(subscription.estimate, subscription.currency)}`}
      </p>
      {subscription.requestedPlan && (
        <p className="sub__plan-note">
          변경을 요청해 두었어요: {planLabel(subscription.requestedPlan)}
        </p>
      )}
    </section>
  )
}

function SeatsCard({ subscription }: { subscription: OrgSubscription }) {
  const { seatsUsed, seatsIncluded } = subscription
  const ratio = seatsIncluded ? Math.min(1, seatsUsed / seatsIncluded) : 0
  return (
    <section className="sub__card" aria-labelledby="sub-seats">
      <div className="sub__card-head">
        <h2 id="sub-seats" className="sub__card-title">
          이용자 수
        </h2>
        <span className="sub__seats">
          {seatsIncluded === null ? `${seatsUsed}명` : `${seatsUsed} / ${seatsIncluded}명`}
        </span>
      </div>
      {seatsIncluded !== null && (
        <div
          className="sub__bar"
          role="progressbar"
          aria-label="이용자 수"
          aria-valuemin={0}
          aria-valuemax={seatsIncluded}
          aria-valuenow={Math.min(seatsUsed, seatsIncluded)}
        >
          <span className="sub__bar-fill" style={{ width: `${ratio * 100}%` }} />
        </div>
      )}
      <p className="sub__hint">
        {seatsIncluded === null
          ? '포함된 이용자 수에 한도가 없어요.'
          : seatsUsed >= seatsIncluded
            ? '포함된 이용자 수를 모두 썼어요.'
            : `${seatsIncluded - seatsUsed}명 더 초대할 수 있어요.`}
      </p>
    </section>
  )
}

function PaymentCard({ subscription }: { subscription: OrgSubscription }) {
  return (
    <section className="sub__card" aria-labelledby="sub-payment">
      <h2 id="sub-payment" className="sub__card-title">
        다음 결제 예정
      </h2>
      {subscription.estimate == null ? (
        <p className="sub__hint">요금이 정해지면 이곳에 보여 드려요.</p>
      ) : (
        <div className="sub__total">
          <span>합계</span>
          <strong>{formatWon(subscription.estimate, subscription.currency)}</strong>
        </div>
      )}
    </section>
  )
}

interface PlanDialogProps {
  open: boolean
  onClose: () => void
  institutionId: string
  subscription: OrgSubscription
  onRequested: (plan: string) => void
}

function PlanDialog({ open, onClose, institutionId, subscription, onRequested }: PlanDialogProps) {
  const [plan, setPlan] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  function close() {
    setPlan('')
    setError(undefined)
    onClose()
  }

  async function submit() {
    const requestedPlan = plan.trim()
    if (busy) return
    if (!requestedPlan) {
      setError('원하는 요금제를 입력해 주세요.')
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      await requestPlanChange(institutionId, {
        requestedPlan,
        revision: subscription.revision ?? 1,
      })
      setPlan('')
      onRequested(requestedPlan)
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.code === 'REVISION_MISMATCH'
          ? '그사이 바뀐 내용이 있어요. 화면을 다시 불러온 뒤 요청해 주세요.'
          : errorMessage(caught, '요청하지 못했어요. 잠시 후 다시 시도해 주세요.'),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => !busy && close()}
      title="요금제 변경을 요청할까요?"
      description="요청하면 담당자가 확인해요. 요금제가 바로 바뀌지는 않아요."
      actions={
        <>
          <Button fullWidth disabled={busy} onClick={submit}>
            {busy ? '요청하는 중…' : '변경 요청하기'}
          </Button>
          <Button variant="secondary" fullWidth disabled={busy} onClick={close}>
            돌아가기
          </Button>
        </>
      }
    >
      <TextField
        label="원하는 요금제"
        value={plan}
        maxLength={PLAN_MAX}
        error={error}
        onChange={(event) => setPlan(event.target.value)}
      />
    </Modal>
  )
}

interface DeleteDialogProps {
  learner: OrgLearner | null
  onClose: () => void
  institutionId: string
  onDone: (alias: string) => void
}

/** 삭제 요청: 범위를 고르고 확인해야 보낼 수 있습니다. 바로 지워지는 것이 아니라 요청이 접수됩니다. */
function DeleteDialog({ learner, onClose, institutionId, onDone }: DeleteDialogProps) {
  const [scope, setScope] = useState<DeletionScope>('all')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  function close() {
    setConfirmed(false)
    setError(undefined)
    setScope('all')
    onClose()
  }

  async function submit() {
    if (!learner || !confirmed || busy) return
    setBusy(true)
    setError(undefined)
    try {
      await requestLearnerDeletion(institutionId, learner.learnerId, scope)
      const alias = learner.alias
      close()
      onDone(alias)
    } catch (caught) {
      setError(errorMessage(caught, '삭제를 요청하지 못했어요. 잠시 후 다시 시도해 주세요.'))
    } finally {
      setBusy(false)
    }
  }

  const current = DELETION_SCOPES.find((item) => item.value === scope)

  return (
    <Modal
      open={learner !== null}
      onClose={() => !busy && close()}
      title={learner ? `${learner.alias} 님의 기록을 삭제할까요?` : ''}
      description="삭제를 요청하면 이용자 기기 연결이 끊기고, 요청이 확인된 뒤 기록이 지워져요. 지운 기록은 되돌릴 수 없어요."
      actions={
        <>
          <Button variant="danger" fullWidth disabled={!confirmed || busy} onClick={submit}>
            {busy ? '요청하는 중…' : '삭제 요청하기'}
          </Button>
          <Button variant="secondary" fullWidth disabled={busy} onClick={close}>
            돌아가기
          </Button>
        </>
      }
    >
      <div className="sub__delete">
        <ChoiceChips
          options={DELETION_SCOPES.map((item) => ({ value: item.value, label: item.label }))}
          value={scope}
          onChange={setScope}
          label="삭제할 범위"
          disabled={busy}
        />
        {current && <p className="sub__hint">{current.description}</p>}
        <Checkbox
          label="되돌릴 수 없다는 것을 확인했어요"
          checked={confirmed}
          disabled={busy}
          onChange={(event) => setConfirmed(event.target.checked)}
        />
        {error && (
          <p className="sub__error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}

interface ManageProps {
  institutionId: string
  learners: OrgLearner[]
  onChanged: () => void
  onMessage: (message: { kind: 'ok' | 'error'; text: string }) => void
}

function LearnerManagement({ institutionId, learners, onChanged, onMessage }: ManageProps) {
  const [tab, setTab] = useState<Tab>('active')
  const [busyId, setBusyId] = useState<string>()
  const [deleting, setDeleting] = useState<OrgLearner | null>(null)
  const [archiving, setArchiving] = useState<OrgLearner | null>(null)

  const activeCount = learners.filter((learner) => tabOf(learner) === 'active').length
  const archivedCount = learners.filter((learner) => tabOf(learner) === 'archived').length
  const rows = learners.filter((learner) => tabOf(learner) === tab || tabOf(learner) === null)

  async function changeLifecycle(learner: OrgLearner, status: 'active' | 'archived') {
    if (busyId) return
    setBusyId(learner.learnerId)
    try {
      await setLearnerLifecycle(learner.learnerId, { status, revision: learner.revision })
      onMessage({
        kind: 'ok',
        text:
          status === 'archived'
            ? `${learner.alias} 님을 보관했어요.`
            : `${learner.alias} 님을 다시 사용 중으로 바꿨어요.`,
      })
    } catch (caught) {
      onMessage({
        kind: 'error',
        text:
          caught instanceof ApiError && caught.code === 'REVISION_MISMATCH'
            ? '다른 곳에서 먼저 바뀌어서 최신 내용으로 다시 불러왔어요. 한 번 더 눌러 주세요.'
            : errorMessage(caught, '바꾸지 못했어요. 잠시 후 다시 시도해 주세요.'),
      })
    } finally {
      setBusyId(undefined)
      onChanged()
    }
  }

  return (
    <section className="sub__manage" aria-labelledby="sub-manage">
      <div className="sub__card-head">
        <h2 id="sub-manage" className="sub__card-title">
          이용자 관리
        </h2>
        <ChoiceChips
          options={[
            { value: 'active', label: `사용 중 ${activeCount}` },
            { value: 'archived', label: `보관 ${archivedCount}` },
          ]}
          value={tab}
          onChange={setTab}
          label="이용자 구분"
        />
      </div>

      {rows.length === 0 ? (
        <p className="sub__hint">
          {tab === 'active' ? '사용 중인 이용자가 없어요.' : '보관한 이용자가 없어요.'}
        </p>
      ) : (
        <table className="sub__table">
          <thead>
            <tr>
              <th scope="col">이름</th>
              <th scope="col">구분</th>
              <th scope="col">현재 단계</th>
              <th scope="col">상태</th>
              <th scope="col">관리</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((learner) => {
              const status = learnerStatus(learner)
              const pending = tabOf(learner) === null
              const busy = busyId === learner.learnerId
              return (
                <tr key={learner.learnerId}>
                  <th scope="row">{learner.alias}</th>
                  <td>{learnerTypeLabel(learner)}</td>
                  <td>{learnerStageLabel(learner)}</td>
                  <td>
                    <span className={`sub__badge sub__badge--${status.tone}`}>{status.label}</span>
                  </td>
                  <td>
                    {pending ? (
                      <span className="sub__hint">삭제를 요청해 처리 중이에요</span>
                    ) : (
                      <span className="sub__row-actions">
                        {learner.status === 'archived' ? (
                          <button
                            type="button"
                            className="sub__link"
                            disabled={busy}
                            aria-label={`${learner.alias} 사용 중으로 되돌리기`}
                            onClick={() => void changeLifecycle(learner, 'active')}
                          >
                            되돌리기
                          </button>
                        ) : learner.status === 'active' ? (
                          <button
                            type="button"
                            className="sub__link"
                            disabled={busy}
                            aria-label={`${learner.alias} 보관`}
                            onClick={() => setArchiving(learner)}
                          >
                            보관
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="sub__link sub__link--danger"
                          disabled={busy}
                          aria-label={`${learner.alias} 삭제`}
                          onClick={() => setDeleting(learner)}
                        >
                          삭제
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      <p className="sub__hint">
        이용자를 삭제하면 연습 기록도 함께 지워져요. 보관은 기록을 남기고 인원에서 제외해요. (기록
        보관 기간은 확정 후 안내)
      </p>

      <Modal
        open={archiving !== null}
        onClose={() => setArchiving(null)}
        title={archiving ? `${archiving.alias} 님을 보관할까요?` : ''}
        description="보관하면 이용자 기기 연결이 끊기고 이용자 수에서 빠져요. 기록은 남아 있고, 언제든 다시 사용 중으로 되돌릴 수 있어요."
        actions={
          <>
            <Button
              fullWidth
              onClick={() => {
                const target = archiving
                setArchiving(null)
                if (target) void changeLifecycle(target, 'archived')
              }}
            >
              보관하기
            </Button>
            <Button variant="secondary" fullWidth onClick={() => setArchiving(null)}>
              돌아가기
            </Button>
          </>
        }
      />

      <DeleteDialog
        learner={deleting}
        onClose={() => setDeleting(null)}
        institutionId={institutionId}
        onDone={(alias) => {
          onMessage({ kind: 'ok', text: `${alias} 님의 삭제를 요청했어요.` })
          onChanged()
        }}
      />
    </section>
  )
}

function Subscription({ institutionId, name }: { institutionId: string; name: string }) {
  const [inviteOpen, setInviteOpen] = useState(false)
  const [planOpen, setPlanOpen] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string }>()

  const { load, reload } = useLoad(
    async (signal) => {
      const [subscription, learners] = await Promise.all([
        getInstitutionSubscription(institutionId, signal),
        listInstitutionLearners(institutionId, {}, signal),
      ])
      return { subscription, learners }
    },
    [institutionId],
  )
  // 보관·삭제 뒤처럼 다시 불러오는 동안에는 앞서 받은 내용을 그대로 두어, 이용자 탭이 처음으로 돌아가지 않게 합니다.
  const [data, setData] = useState<{ subscription: OrgSubscription; learners: OrgLearner[] }>()
  if (load.status === 'ready' && load.data !== data) setData(load.data)

  return (
    <div className="sub">
      <header className="sub__top">
        <div>
          <h1 className="sub__title">구독·이용자 관리</h1>
          <p className="sub__sub">{name}</p>
        </div>
        <div className="sub__actions">
          <Button variant="secondary" onClick={() => setInviteOpen(true)}>
            이용자 초대
          </Button>
          <Button disabled={!data} onClick={() => setPlanOpen(true)}>
            요금제 변경
          </Button>
        </div>
      </header>

      {message && (
        <p
          className={message.kind === 'ok' ? 'sub__message' : 'sub__message sub__message--error'}
          role={message.kind === 'ok' ? 'status' : 'alert'}
        >
          {message.text}
        </p>
      )}

      {!data && load.status === 'loading' && <LoadingState />}
      {!data && load.status === 'error' && (
        <ErrorState
          type="block"
          title="구독 정보를 불러오지 못했어요"
          description="기관 관리자만 볼 수 있어요. 네트워크 연결을 확인한 뒤 다시 시도해 주세요."
          actions={<Button onClick={reload}>다시 불러오기</Button>}
        />
      )}
      {data && (
        <div className="sub__grid">
          <div className="sub__col">
            <PlanCard subscription={data.subscription} />
            <SeatsCard subscription={data.subscription} />
            <PaymentCard subscription={data.subscription} />
          </div>
          <LearnerManagement
            institutionId={institutionId}
            learners={data.learners}
            onChanged={reload}
            onMessage={setMessage}
          />
        </div>
      )}

      <InviteDialog
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        institutionId={institutionId}
        onInvited={reload}
      />
      {data && (
        <PlanDialog
          open={planOpen}
          onClose={() => setPlanOpen(false)}
          institutionId={institutionId}
          subscription={data.subscription}
          onRequested={(plan) => {
            setPlanOpen(false)
            setMessage({
              kind: 'ok',
              text: `요금제 변경(${plan})을 요청했어요. 담당자가 확인해요.`,
            })
            reload()
          }}
        />
      )}
    </div>
  )
}
