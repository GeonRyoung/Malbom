import { useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { ApiError } from '../../api/client.ts'
import {
  cancelFamilyInvitation,
  getLearner,
  getLearnerStatistics,
  listFamilyInvitations,
  resendFamilyInvitation,
  updateLearningPlan,
} from '../../api/institution.ts'
import type { LearningPlanChange, OrgLearner } from '../../api/types.ts'
import { Button, ButtonLink } from '../../components/Button.tsx'
import { ChoiceChips } from '../../components/ChoiceChips.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Modal } from '../../components/Modal.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { Switch } from '../../components/Switch.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { PATHS, therapistAssignmentPath, therapistResultPath } from '../../routes/paths.ts'
import { formatDate } from '../../utils/date.ts'
import {
  deliveryLabel,
  invitationStatusLabel,
  learnerStageLabel,
  learnerTypeLabel,
  STAGE_OPTIONS,
  UNIT_OPTIONS,
} from '../../utils/learner.ts'
import { addDays, formatMonthDay, todayInSeoul } from '../../utils/week.ts'
import { AssessmentCard, DetailTabs, TasksCard } from './LearnerDetailCards.tsx'
import './LearnerDetailPage.css'

/** 최근 연습을 보여 주는 일수 */
const RECENT_DAYS = 7

type Stage = (typeof STAGE_OPTIONS)[number]['value']
type Unit = (typeof UNIT_OPTIONS)[number]['value']

function saveMessage(error: unknown): string {
  const generic = '저장하지 못했어요. 잠시 후 다시 시도해 주세요.'
  if (!(error instanceof ApiError)) return generic
  if (error.code === 'NETWORK_ERROR' || error.code === 'SERVICE_UNAVAILABLE') return error.message
  if (error.code === 'RATE_LIMITED') return error.message
  return generic
}

function LearnerDetail({ initial }: { initial: OrgLearner }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [learner, setLearner] = useState(initial)
  const [saving, setSaving] = useState(false)
  // 과제를 배정하고 돌아왔으면(과제 배정 화면이 state로 알려 줍니다) 먼저 안내합니다.
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | undefined>(
    (location.state as { assigned?: boolean } | null)?.assigned
      ? { kind: 'ok', text: '과제를 배정했어요. 이용자의 “오늘의 학습”에 나타나요.' }
      : undefined,
  )
  const [cancelOpen, setCancelOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const invited = learner.status === 'invited'
  const active = learner.status === 'active'

  const today = todayInSeoul()
  const from = addDays(today, -(RECENT_DAYS - 1))
  const { load: recent } = useLoad(
    async (signal) =>
      active ? getLearnerStatistics(learner.learnerId, { from, to: today }, signal) : null,
    [learner.learnerId, active, today],
  )
  const { load: invitations, reload: reloadInvitations } = useLoad(
    async (signal) => (invited ? listFamilyInvitations(learner.institutionId, signal) : []),
    [learner.learnerId, learner.institutionId, invited],
  )
  const invitation =
    invitations.status === 'ready'
      ? invitations.data.find(
          (item) =>
            item.learnerId === learner.learnerId &&
            (item.status === 'pending' || item.status === 'expired'),
        )
      : undefined

  /** 학습 단계·단위·결과 공유를 바꿉니다. 그사이 다른 곳에서 바뀌었으면 최신 내용을 다시 불러옵니다. */
  async function change(patch: Omit<LearningPlanChange, 'revision'>) {
    if (saving) return
    setSaving(true)
    setMessage(undefined)
    try {
      setLearner(
        await updateLearningPlan(learner.learnerId, { revision: learner.revision, ...patch }),
      )
      setMessage({ kind: 'ok', text: '저장했어요.' })
    } catch (error) {
      if (error instanceof ApiError && error.code === 'REVISION_MISMATCH') {
        try {
          setLearner(await getLearner(learner.learnerId))
        } catch {
          // 다시 불러오지 못해도 아래 안내로 충분합니다.
        }
        setMessage({
          kind: 'error',
          text: '다른 곳에서 먼저 바뀌어서 최신 내용으로 다시 불러왔어요. 한 번 더 바꿔 주세요.',
        })
      } else {
        setMessage({ kind: 'error', text: saveMessage(error) })
      }
    } finally {
      setSaving(false)
    }
  }

  function changeStage(stage: Stage) {
    // 안정화 단계는 단위(음절·단어·구·문장)와 함께 정합니다. 아직 단위가 없으면 음절부터 시작합니다.
    void change(
      stage === 'stabilization'
        ? { stage, unit: (learner.learningPlan.unit as Unit | undefined) ?? 'syllable' }
        : { stage },
    )
  }

  async function resend() {
    if (!invitation || busy) return
    setBusy(true)
    setMessage(undefined)
    try {
      await resendFamilyInvitation(invitation.invitationId)
      reloadInvitations()
      setMessage({ kind: 'ok', text: '초대를 다시 보냈어요.' })
    } catch (error) {
      setMessage({
        kind: 'error',
        text:
          error instanceof ApiError && error.code === 'INVITATION_CLOSED'
            ? '이미 수락되었거나 취소된 초대예요.'
            : saveMessage(error),
      })
    } finally {
      setBusy(false)
    }
  }

  async function cancelInvitation() {
    if (!invitation || busy) return
    setBusy(true)
    try {
      await cancelFamilyInvitation(invitation.invitationId)
      navigate(PATHS.therapistUsers, { replace: true })
    } catch (error) {
      setCancelOpen(false)
      setMessage({ kind: 'error', text: saveMessage(error) })
      setBusy(false)
    }
  }

  const stage = learner.learningPlan.stage as Stage | undefined
  const unit = learner.learningPlan.unit as Unit | undefined
  const days = Array.from({ length: RECENT_DAYS }, (_, index) => addDays(from, index))
  const perDay = new Map(
    recent.status === 'ready' && recent.data
      ? recent.data.daily.map((day) => [day.date, day.attempts])
      : [],
  )
  const max = Math.max(1, ...days.map((day) => perDay.get(day) ?? 0))

  return (
    <div className="detail">
      <Link to={PATHS.therapistUsers} className="detail__back">
        ← 이용자
      </Link>
      <header className="detail__top">
        <div>
          <h1 className="detail__title">{learner.alias}</h1>
          <p className="detail__sub">
            {learnerTypeLabel(learner)} · {learnerStageLabel(learner)} 단계
          </p>
        </div>
        {active && (
          <div className="detail__actions">
            <ButtonLink variant="secondary" to={therapistResultPath(learner.learnerId)}>
              결과·피드백
            </ButtonLink>
            <ButtonLink to={therapistAssignmentPath(learner.learnerId)}>과제 배정</ButtonLink>
          </div>
        )}
      </header>

      {active && <DetailTabs learnerId={learner.learnerId} />}

      {message && (
        <p
          className={
            message.kind === 'ok' ? 'detail__message' : 'detail__message detail__message--error'
          }
          role={message.kind === 'ok' ? 'status' : 'alert'}
        >
          {message.text}
        </p>
      )}

      <div className="detail__grid">
        <div className="detail__col">
          <section className="detail__card" aria-labelledby="detail-plan">
            <div className="detail__card-head">
              <h2 id="detail-plan" className="detail__card-title">
                학습 단계
              </h2>
              <span className="detail__tag">치료사가 바꿀 수 있어요</span>
            </div>
            <ChoiceChips
              options={STAGE_OPTIONS}
              value={stage}
              onChange={changeStage}
              label="학습 단계"
              disabled={saving}
            />
            {stage === 'stabilization' && (
              <div className="detail__unit">
                <p className="detail__hint">안정화 단계에서는 연습하는 단위를 정해요.</p>
                <ChoiceChips
                  options={UNIT_OPTIONS}
                  value={unit}
                  onChange={(next) => void change({ unit: next })}
                  label="연습 단위"
                  disabled={saving}
                />
              </div>
            )}
          </section>

          {active && <TasksCard learnerId={learner.learnerId} />}

          {active && (
            <section className="detail__card" aria-labelledby="detail-recent">
              <div className="detail__card-head">
                <h2 id="detail-recent" className="detail__card-title">
                  최근 연습
                </h2>
                {recent.status === 'ready' && recent.data && (
                  <span className="detail__muted">
                    지난 {RECENT_DAYS}일 · {recent.data.attempts}회
                  </span>
                )}
              </div>
              {recent.status === 'loading' && <LoadingState />}
              {recent.status === 'error' && (
                <p className="detail__muted">최근 연습을 불러오지 못했어요.</p>
              )}
              {recent.status === 'ready' && recent.data && (
                <>
                  <p className="detail__hint">점수가 아니라 하루에 연습한 횟수예요.</p>
                  <ol className="detail__days" aria-label="최근 7일 연습 횟수">
                    {days.map((day) => (
                      <li key={day} className="detail__day">
                        <span className="detail__day-label">{formatMonthDay(day)}</span>
                        <span className="detail__day-track">
                          <span
                            className="detail__day-bar"
                            style={{ width: `${((perDay.get(day) ?? 0) / max) * 100}%` }}
                          />
                        </span>
                        <span className="detail__day-count">{perDay.get(day) ?? 0}회</span>
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </section>
          )}
        </div>

        <div className="detail__col">
          <section className="detail__card detail__card--row" aria-labelledby="detail-share">
            <div className="detail__row-text">
              <h2 id="detail-share" className="detail__card-title detail__card-title--small">
                보호자 앱에 결과 공유
              </h2>
              <p className="detail__muted">
                {invited
                  ? '보호자 초대 대기 중'
                  : active
                    ? '보호자 인증 완료'
                    : '보관된 이용자예요'}
              </p>
            </div>
            <Switch
              checked={learner.shareResults}
              onChange={(checked) => void change({ shareResults: checked })}
              label="보호자 앱에 결과 공유"
              disabled={saving}
            />
          </section>

          {active && <AssessmentCard learnerId={learner.learnerId} />}

          {invited && (
            <section className="detail__card" aria-labelledby="detail-invite">
              <h2 id="detail-invite" className="detail__card-title">
                보호자 초대
              </h2>
              {invitations.status === 'loading' && <LoadingState />}
              {invitations.status === 'error' && (
                <p className="detail__muted">초대 상태를 불러오지 못했어요.</p>
              )}
              {invitations.status === 'ready' && !invitation && (
                <p className="detail__muted">응답을 기다리는 초대가 없어요.</p>
              )}
              {invitation && (
                <>
                  <p className="detail__invite-status">
                    {invitationStatusLabel(invitation.status)}
                  </p>
                  <p className="detail__muted">
                    {deliveryLabel(invitation.deliveryStatus)} · 초대는{' '}
                    {formatDate(invitation.expiresAt)}까지 쓸 수 있어요.
                  </p>
                  <div className="detail__actions">
                    <Button variant="secondary" disabled={busy} onClick={resend}>
                      초대 다시 보내기
                    </Button>
                    <Button variant="danger" disabled={busy} onClick={() => setCancelOpen(true)}>
                      초대 취소
                    </Button>
                  </div>
                </>
              )}
            </section>
          )}
        </div>
      </div>

      <Modal
        open={cancelOpen}
        onClose={() => !busy && setCancelOpen(false)}
        title="초대를 취소할까요?"
        description="취소하면 이 이용자는 보관되고, 보낸 초대 메일의 링크는 쓸 수 없게 돼요."
        actions={
          <>
            <Button variant="danger" fullWidth disabled={busy} onClick={cancelInvitation}>
              {busy ? '취소하는 중…' : '초대 취소하기'}
            </Button>
            <Button
              variant="secondary"
              fullWidth
              disabled={busy}
              onClick={() => setCancelOpen(false)}
            >
              돌아가기
            </Button>
          </>
        }
      />
    </div>
  )
}

/**
 * Figma 04 · 이용자 상세(개요): 학습 단계 변경, 배정한 과제, 최근 연습 횟수, 시작 평가 지정, 보호자 앱 결과 공유, 보호자 초대 관리.
 * 탭의 과제·기록은 과제 배정(#60)·결과·피드백(#61) 화면으로 이어집니다.
 * 최근 시도 요약(틀린 원인별)·다음 수업 전 확인·잘하는/더 연습할 소리·이 화면 안의 보호자 피드백은 아직 없습니다:
 * 서버가 입술·소리를 따로 판단한 값을 주지 않고(앱이 보내지 않음) 피드백은 결과·피드백 화면에서 씁니다.
 */
export function LearnerDetailPage() {
  const { learnerId = '' } = useParams()
  const { load, reload } = useLoad((signal) => getLearner(learnerId, signal), [learnerId])

  if (load.status === 'loading') return <LoadingState />
  if (load.status === 'error') {
    if (load.error instanceof ApiError && load.error.status === 404) {
      return (
        <EmptyState
          title="찾을 수 없는 이용자예요"
          description="내가 담당하는 이용자만 볼 수 있어요. 목록에서 다시 골라 주세요."
          actions={<ButtonLink to={PATHS.therapistUsers}>이용자 목록으로</ButtonLink>}
        />
      )
    }
    return (
      <ErrorState
        type="block"
        title="이용자 정보를 불러오지 못했어요"
        description="네트워크 연결을 확인한 뒤 다시 시도해 주세요."
        actions={<Button onClick={reload}>다시 불러오기</Button>}
      />
    )
  }
  return <LearnerDetail key={load.data.learnerId} initial={load.data} />
}
