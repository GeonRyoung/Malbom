import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router'
import {
  decideGift,
  getGiftRequests,
  getStickerTimes,
  recordGiftPurchase,
  setGiftBudget,
  type GiftRequest,
} from '../../api/gifts.ts'
import { markGiftNoticesRead } from '../../api/notifications.ts'
import { getGiftBudget } from '../../api/parent.ts'
import { getStickerBoard } from '../../api/kid.ts'
import { Button, ButtonLink } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { GiftPicture } from '../../components/GiftPicture.tsx'
import { Mascot } from '../../components/Mascot.tsx'
import { RevealCover } from '../../components/RevealCover.tsx'
import { SegmentedToggle } from '../../components/SegmentedToggle.tsx'
import { SkeletonCards } from '../../components/Skeleton.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { useRole } from '../../roles/useRole.ts'
import { PATHS, parentGiftPurchasePath, parentGiftRequestPath } from '../../routes/paths.ts'
import { KidIcon } from '../kid/KidIcon.tsx'
import { giftLook } from '../kid/kidGifts.ts'
import { PIECES, PIECE_COLUMNS, coveredPieces, isAchieved } from '../kid/stickerBook.ts'
import { LoadProblem } from './LoadProblem.tsx'
import {
  CHILD_MESSAGE_MAX,
  DECLINE_REASONS,
  STICKER_TARGETS,
  asStickerTarget,
  budgetLabel,
  checkBudget,
  currentRequest,
  dayLabel,
  formatWon,
  parentGiftStage,
} from './parentGift.ts'
import './ParentGift.css'

/** 최근 받은 스티커 줄의 아이콘(홈의 칭찬 스티커와 같은 별·하트·해) */
const STICKER_ICONS = ['star', 'heart', 'sun'] as const

/** 선물 화면이 다루는 아이. 가족 정보를 읽는 중이면 undefined, 연결된 아이가 없으면 null입니다. */
function useLearner() {
  const { context } = useRole()
  return context ? (context.familyLearners[0] ?? null) : undefined
}

function WithLearner({
  children,
}: {
  children: (learner: { learnerId: string; alias: string }) => ReactNode
}) {
  const learner = useLearner()
  if (learner === undefined) return <SkeletonCards />
  if (learner === null) {
    return (
      <EmptyState
        title="아직 연결된 가족이 없어요"
        description="치료사가 보낸 초대 메일의 링크로 가족 계정을 만들어 주세요."
      />
    )
  }
  return <>{children(learner)}</>
}

/** 화면 위쪽 줄: 왼쪽에 돌아가기(또는 닫기), 가운데에 제목 */
function Bar({ title, to, close = false }: { title: string; to: string; close?: boolean }) {
  return (
    <header className="pgift__bar">
      <Link to={to} className="pgift__bar-link" aria-label={close ? '닫기' : '뒤로'}>
        <KidIcon name={close ? 'x' : 'chevron-left'} size={24} />
      </Link>
      <h1 className="pgift__bar-title">{title}</h1>
      <span className="pgift__bar-slot" aria-hidden="true" />
    </header>
  )
}

function GiftTile({ gift }: { gift: Pick<GiftRequest, 'name' | 'category'> }) {
  return (
    <span className="pgift__tile" aria-hidden="true">
      <KidIcon name={giftLook(gift.name, gift.category).icon} size={24} strokeWidth={2} />
    </span>
  )
}

function Pill({
  tone,
  icon,
  children,
}: {
  tone: 'ok' | 'weak' | 'hard'
  icon: 'check' | 'clock' | 'x'
  children: string
}) {
  return (
    <span className={`pgift__pill pgift__pill--${tone}`}>
      <KidIcon name={icon} size={14} strokeWidth={2.6} />
      {children}
    </span>
  )
}

function ErrorText({ children }: { children: string }) {
  return (
    <p className="pgift__error" role="alert">
      {children}
    </p>
  )
}

/** 시안 43 · 선물 예산 설정: 한 번에 살 수 있는 금액과 스티커 기본 개수 */
export function ParentGiftBudgetPage() {
  return <WithLearner>{(learner) => <Budget learnerId={learner.learnerId} />}</WithLearner>
}

const AMOUNT_PRESETS = [30_000, 50_000, 80_000] as const
const MAX_SLIDER = 100_000

function Budget({ learnerId }: { learnerId: string }) {
  const { load, reload } = useLoad((signal) => getGiftBudget(learnerId, signal), [learnerId])
  const [amount, setAmount] = useState<number | null>(null)
  const [custom, setCustom] = useState(false)
  const [stickers, setStickers] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')

  if (load.status === 'loading') return <SkeletonCards />
  if (load.status === 'error') {
    return <LoadProblem error={load.error} onRetry={reload} what="선물 예산" />
  }
  const maxAmount = amount ?? load.data.maxAmount ?? 50_000
  const defaultStickers = asStickerTarget(stickers ?? load.data.defaultStickers)
  const valid = Number.isInteger(maxAmount) && maxAmount >= 0 && maxAmount <= 100_000_000

  async function save() {
    if (saving || !valid) return
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      await setGiftBudget(learnerId, { maxAmount, defaultStickers })
      setSaved(true)
    } catch {
      setError('선물 예산을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="pgift">
      <Bar title="선물 예산" to={PATHS.parentSettings} />
      <h2 className="pgift__title">한 번에 살 수 있는 선물 금액</h2>
      <p className="pgift__sub">이 금액이 넘는 선물은 아이가 고를 수 없게 할 수 있어요.</p>
      <div className="pgift__chips" role="group" aria-label="선물 예산 고르기">
        {AMOUNT_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            className="pgift__chip"
            aria-pressed={!custom && maxAmount === preset}
            onClick={() => {
              setCustom(false)
              setAmount(preset)
              setSaved(false)
            }}
          >
            {preset / 10_000}만 원
          </button>
        ))}
        <button
          type="button"
          className="pgift__chip"
          aria-pressed={custom}
          onClick={() => setCustom(true)}
        >
          직접 입력
        </button>
      </div>
      <section className="pgift__card pgift__amount" aria-label="선물 예산">
        <p className="pgift__caption">선물 예산</p>
        <p className="pgift__big" role="status">
          {valid ? budgetLabel(maxAmount) : '금액을 확인해 주세요'}
        </p>
        {custom ? (
          <label className="pgift__field">
            <input
              aria-label="선물 예산(원)"
              type="number"
              inputMode="numeric"
              min={0}
              max={100_000_000}
              step={1000}
              value={Number.isNaN(maxAmount) ? '' : maxAmount}
              onChange={(event) => {
                setAmount(event.target.value === '' ? Number.NaN : Number(event.target.value))
                setSaved(false)
              }}
            />
            <span>원</span>
          </label>
        ) : (
          <input
            type="range"
            className="pgift__slider"
            aria-label="선물 예산"
            min={0}
            max={MAX_SLIDER}
            step={10_000}
            value={Math.min(maxAmount, MAX_SLIDER)}
            onChange={(event) => {
              setAmount(Number(event.target.value))
              setSaved(false)
            }}
          />
        )}
      </section>
      <section className="pgift__card" aria-labelledby="pgift-default">
        <p id="pgift-default" className="pgift__label">
          스티커 기본 개수
        </p>
        <SegmentedToggle
          label="스티커 기본 개수"
          options={STICKER_TARGETS.map((target) => ({
            value: String(target),
            label: `${target}장`,
          }))}
          value={String(defaultStickers)}
          onChange={(value) => {
            setStickers(Number(value))
            setSaved(false)
          }}
        />
        <p className="pgift__caption">선물을 승인할 때 이 장수가 먼저 골라져 있어요.</p>
      </section>
      <p className="pgift__note">
        <KidIcon name="info" size={18} />
        판매처 가격은 바뀔 수 있어요. 승인할 때와 구매할 때 가격을 한 번 더 보여드려요.
      </p>
      {error && <ErrorText>{error}</ErrorText>}
      {saved && (
        <p className="pgift__saved" role="status">
          저장했어요
        </p>
      )}
      <Button fullWidth disabled={saving || !valid} onClick={() => void save()}>
        {saving ? '저장하는 중…' : '저장하기'}
      </Button>
    </div>
  )
}

/** 시안 41 · 선물 승인 요청, 42 · 선물 거절하기 */
export function ParentGiftRequestPage() {
  const { requestId = '' } = useParams()
  return (
    <WithLearner>
      {(learner) => <RequestFlow learner={learner} requestId={requestId} />}
    </WithLearner>
  )
}

function RequestFlow({
  learner,
  requestId,
}: {
  learner: { learnerId: string; alias: string }
  requestId: string
}) {
  const navigate = useNavigate()
  const { load, reload } = useLoad(
    async (signal) => {
      const [requests, budget] = await Promise.all([
        getGiftRequests(learner.learnerId, signal),
        getGiftBudget(learner.learnerId, signal).catch(() => null),
      ])
      return { request: requests.find((item) => item.requestId === requestId) ?? null, budget }
    },
    [learner.learnerId, requestId],
  )
  const [step, setStep] = useState<'approve' | 'decline'>('approve')
  const [target, setTarget] = useState<number | null>(null)
  const [reason, setReason] = useState<number | 'custom'>(0)
  const [custom, setCustom] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (load.status === 'loading') return <SkeletonCards />
  if (load.status === 'error') {
    return <LoadProblem error={load.error} onRetry={reload} what="선물 요청" />
  }
  const { request, budget } = load.data
  if (!request) {
    return (
      <>
        <Bar title="선물 승인 요청" to={PATHS.parentGifts} />
        <EmptyState
          title="선물 요청을 찾지 못했어요"
          description="이미 답했거나 아이가 다시 골랐을 수 있어요."
          actions={<ButtonLink to={PATHS.parentGiftHistory}>선물 이력 보기</ButtonLink>}
        />
      </>
    )
  }
  if (parentGiftStage(request.status) !== 'pending') {
    return <Navigate to={PATHS.parentGiftHistory} replace />
  }

  const stickerTarget = asStickerTarget(target ?? budget?.defaultStickers)
  const check = checkBudget(budget?.maxAmount ?? null, request.price)
  const message = reason === 'custom' ? custom.trim() : DECLINE_REASONS[reason]

  async function submit(body: Parameters<typeof decideGift>[1]) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await decideGift(request!.requestId, body)
      navigate(PATHS.parentGifts, { replace: true })
    } catch {
      setError('답을 보내지 못했어요. 잠시 후 다시 시도해 주세요.')
      setBusy(false)
    }
  }

  if (step === 'decline') {
    return (
      <div className="pgift pgift--detail">
        <header className="pgift__bar">
          <button
            type="button"
            className="pgift__bar-link"
            aria-label="뒤로"
            onClick={() => setStep('approve')}
          >
            <KidIcon name="chevron-left" size={24} />
          </button>
          <h1 className="pgift__bar-title">선물 거절하기</h1>
          <span className="pgift__bar-slot" aria-hidden="true" />
        </header>
        <h2 className="pgift__title">{learner.alias}에게 어떤 말을 전할까요?</h2>
        <fieldset className="pgift__reasons">
          <legend className="visually-hidden">아이에게 전할 말</legend>
          {[...DECLINE_REASONS, null].map((text, index) => {
            const value = text === null ? 'custom' : index
            return (
              <label
                key={text ?? 'custom'}
                className={reason === value ? 'pgift__reason pgift__reason--on' : 'pgift__reason'}
              >
                <input
                  type="radio"
                  name="decline-reason"
                  checked={reason === value}
                  onChange={() => setReason(value)}
                />
                <span>{text ?? '직접 쓰기'}</span>
              </label>
            )
          })}
        </fieldset>
        {reason === 'custom' && (
          <label className="pgift__textarea">
            <span className="visually-hidden">아이에게 전할 말</span>
            <textarea
              rows={3}
              maxLength={CHILD_MESSAGE_MAX}
              value={custom}
              placeholder="아이가 읽기 쉬운 짧은 말로 써 주세요"
              onChange={(event) => setCustom(event.target.value)}
            />
          </label>
        )}
        <section className="pgift__preview" aria-label="아이 화면 미리보기">
          <p className="pgift__caption pgift__caption--bold">
            {learner.alias} 화면에는 이렇게 보여요
          </p>
          <div className="pgift__preview-row">
            <Mascot mood="think" size={64} label="" />
            <p className="pgift__preview-text">{message || '전할 말을 골라 주세요'}</p>
          </div>
        </section>
        <p className="pgift__caption">
          가격 때문이라고 아이에게 직접 말하지 않아도 돼요. 아이 화면에는 그림과 짧은 글만 나와요.
        </p>
        {error && <ErrorText>{error}</ErrorText>}
        <div className="pgift__spacer" />
        <div className="pgift__buttons">
          <Button variant="secondary" disabled={busy} onClick={() => setStep('approve')}>
            취소
          </Button>
          <Button
            disabled={busy || !message}
            onClick={() => void submit({ decision: 'decline', childMessage: message })}
          >
            {busy ? '보내는 중…' : '보내기'}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="pgift pgift--detail">
      <Bar title="선물 승인 요청" to={PATHS.parentGifts} />
      <section className="pgift__banner" aria-label="선물 요청">
        <span className="pgift__avatar" aria-hidden="true">
          {[...learner.alias][0]}
        </span>
        <div>
          <p className="pgift__banner-title">{learner.alias}가 선물을 골랐어요</p>
          <p className="pgift__caption">승인을 기다리고 있어요</p>
        </div>
      </section>
      <section className="pgift__card pgift__product" aria-labelledby="pgift-name">
        <div className="pgift__product-pic" aria-hidden="true">
          <KidIcon
            name={giftLook(request.name, request.category).icon}
            size={72}
            strokeWidth={1.5}
          />
        </div>
        <div className="pgift__product-info">
          <h2 id="pgift-name" className="pgift__product-name">
            {request.name}
          </h2>
          {request.merchant && <p className="pgift__caption">판매처 {request.merchant}</p>}
          {request.price !== null && (
            <p className="pgift__price">
              <strong>{formatWon(request.price)}</strong>
              <span className="pgift__caption">오늘 기준 · 바뀔 수 있어요</span>
            </p>
          )}
        </div>
      </section>
      {budget && budget.maxAmount !== null && (
        <section className="pgift__card" aria-label="내 선물 예산">
          <p className="pgift__row">
            <span className="pgift__label">내 선물 예산</span>
            <strong className="pgift__brand">{budgetLabel(budget.maxAmount)}</strong>
          </p>
          {check.kind === 'within' && (
            <Pill tone="ok" icon="check">
              {`예산 안이에요 · ${formatWon(check.remaining)} 남아요`}
            </Pill>
          )}
          {check.kind === 'over' && (
            <Pill tone="weak" icon="clock">
              {`예산을 ${formatWon(check.excess)} 넘어요`}
            </Pill>
          )}
        </section>
      )}
      <section className="pgift__card" aria-labelledby="pgift-count">
        <p id="pgift-count" className="pgift__label">
          스티커를 몇 장 모으면 받을까요?
        </p>
        <SegmentedToggle
          label="스티커 개수"
          options={STICKER_TARGETS.map((value) => ({ value: String(value), label: `${value}장` }))}
          value={String(stickerTarget)}
          onChange={(value) => setTarget(Number(value))}
        />
        <p className="pgift__caption">숙제를 끝까지 하면 받고, 점수와는 상관없어요.</p>
      </section>
      {error && <ErrorText>{error}</ErrorText>}
      <div className="pgift__spacer" />
      <div className="pgift__buttons">
        <Button variant="secondary" disabled={busy} onClick={() => setStep('decline')}>
          거절하기
        </Button>
        <Button disabled={busy} onClick={() => void submit({ decision: 'approve', stickerTarget })}>
          {busy ? '보내는 중…' : '승인하기'}
        </Button>
      </div>
    </div>
  )
}

/** 시안 44 · 선물 스티커판 진행: 선물 그림이 스티커를 받은 만큼 드러나요 */
export function ParentGiftBoardPage() {
  return <WithLearner>{(learner) => <Board learner={learner} />}</WithLearner>
}

function Board({ learner }: { learner: { learnerId: string; alias: string } }) {
  const { load, reload } = useLoad(
    async (signal) => {
      const [board, requests, times] = await Promise.all([
        getStickerBoard(learner.learnerId, signal),
        getGiftRequests(learner.learnerId, signal),
        getStickerTimes(learner.learnerId, signal).catch(() => [] as string[]),
      ])
      return { board, requests, times }
    },
    [learner.learnerId],
  )
  // 선물 소식(홈의 알림)은 선물 스티커판을 열어 보면 읽은 것으로 칩니다.
  useEffect(() => {
    void markGiftNoticesRead(learner.learnerId)
  }, [learner.learnerId])

  if (load.status === 'loading') return <SkeletonCards />
  if (load.status === 'error') {
    return <LoadProblem error={load.error} onRetry={reload} what="선물 스티커판" />
  }
  const { board, requests, times } = load.data
  const current = currentRequest(requests)
  const pending = current && parentGiftStage(current.status) === 'pending' ? current : null
  const collecting = current && parentGiftStage(current.status) === 'approved' ? current : null
  const earned = board.earned ?? 0
  const required = board.required ?? 0
  const hasGoal = board.activeGoal !== null && required > 0
  const covered = hasGoal ? coveredPieces(earned, required) : []
  const recent = [...times].sort().reverse().slice(0, 3)

  return (
    <div className="pgift">
      <Bar title={`${learner.alias}의 선물 스티커판`} to={PATHS.parentHome} />
      {pending && (
        <Link
          to={parentGiftRequestPath(pending.requestId)}
          className="pgift__banner pgift__banner--link"
        >
          <span className="pgift__avatar" aria-hidden="true">
            {[...learner.alias][0]}
          </span>
          <span>
            <span className="pgift__banner-title">{learner.alias}가 선물을 골랐어요</span>
            <span className="pgift__caption">{pending.name} · 눌러서 승인해 주세요</span>
          </span>
        </Link>
      )}
      {hasGoal ? (
        <section className="pgift__card pgift__progress" aria-label="선물 진행">
          <div className="pgift__picture">
            <GiftPicture className="pgift__picture-svg" />
            {covered.map((piece) => (
              <RevealCover
                key={piece}
                className="pgift__cover"
                style={{
                  left: `${((piece % PIECE_COLUMNS) * 100) / PIECE_COLUMNS}%`,
                  top: `${(Math.floor(piece / PIECE_COLUMNS) * 100) / (PIECES / PIECE_COLUMNS)}%`,
                  width: `${100 / PIECE_COLUMNS}%`,
                  height: `${100 / (PIECES / PIECE_COLUMNS)}%`,
                }}
              />
            ))}
          </div>
          <div className="pgift__progress-info">
            <p className="pgift__row">
              <strong className="pgift__product-name">{collecting?.name ?? '선물'}</strong>
              <strong className="pgift__brand">
                {Math.min(earned, required)} / {required}장
              </strong>
            </p>
            <div
              className="pgift__track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={required}
              aria-valuenow={Math.min(earned, required)}
              aria-label="스티커 모으기"
            >
              <div
                className="pgift__bar-fill"
                style={{ width: `${Math.min(100, (earned / required) * 100)}%` }}
              />
            </div>
            <p className="pgift__caption">
              {earned >= required
                ? '스티커를 다 모았어요'
                : `${board.remaining ?? required - earned}장 남았어요`}
            </p>
          </div>
        </section>
      ) : (
        <EmptyState
          title="아직 모으고 있는 선물이 없어요"
          description={`${learner.alias}가 선물을 고르면 여기에서 승인할 수 있어요.`}
        />
      )}
      {recent.length > 0 && (
        <section className="pgift__card" aria-labelledby="pgift-recent">
          <h2 id="pgift-recent" className="pgift__label">
            최근 받은 스티커
          </h2>
          <ul className="pgift__recent">
            {recent.map((time, index) => (
              <li key={time + index} className="pgift__recent-row">
                <span className="pgift__tile pgift__tile--small" aria-hidden="true">
                  <KidIcon
                    name={
                      STICKER_ICONS[
                        (earned - 1 - index + STICKER_ICONS.length * 10) % STICKER_ICONS.length
                      ]
                    }
                    size={14}
                    strokeWidth={2.2}
                  />
                </span>
                <span className="pgift__recent-text">{dayLabel(time)}</span>
                <strong className="pgift__brand">+1장</strong>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="pgift__note">
        <KidIcon name="info" size={18} />
        숙제를 끝까지 하면 스티커를 받아요. 점수와 상관없어요.
        {collecting?.price != null && ` 승인 때 가격은 ${formatWon(collecting.price)}이었어요.`}
      </p>
      <div className="pgift__spacer" />
      {collecting && isAchieved(board) && (
        <ButtonLink to={parentGiftPurchasePath(collecting.requestId)} fullWidth>
          선물 구매하러 가기
        </ButtonLink>
      )}
      <ButtonLink to={PATHS.parentGiftHistory} variant="secondary" fullWidth>
        선물 이력 보기
      </ButtonLink>
    </div>
  )
}

/** 시안 45 · 선물 구매 알림: 스티커를 다 모으면 구매를 기록해요 */
export function ParentGiftPurchasePage() {
  const { requestId = '' } = useParams()
  return (
    <WithLearner>{(learner) => <Purchase learner={learner} requestId={requestId} />}</WithLearner>
  )
}

function Purchase({
  learner,
  requestId,
}: {
  learner: { learnerId: string; alias: string }
  requestId: string
}) {
  const navigate = useNavigate()
  const { load, reload } = useLoad(
    async (signal) => {
      const [requests, board] = await Promise.all([
        getGiftRequests(learner.learnerId, signal),
        getStickerBoard(learner.learnerId, signal).catch(() => null),
      ])
      return { request: requests.find((item) => item.requestId === requestId) ?? null, board }
    },
    [learner.learnerId, requestId],
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (load.status === 'loading') return <SkeletonCards />
  if (load.status === 'error') {
    return <LoadProblem error={load.error} onRetry={reload} what="선물 구매 정보" />
  }
  const { request, board } = load.data
  if (!request || parentGiftStage(request.status) === 'declined') {
    return <Navigate to={PATHS.parentGiftHistory} replace />
  }
  if (parentGiftStage(request.status) !== 'approved') {
    return <Navigate to={PATHS.parentGiftHistory} replace />
  }
  const target = request.stickerTarget ?? board?.required ?? null

  async function record() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await recordGiftPurchase(request!.requestId)
      // 서버는 구매를 기록할 때도 보호자에게 선물 알림을 만들어서, 내가 한 일이 새 소식으로 남지 않게 읽음 처리합니다.
      void markGiftNoticesRead(learner.learnerId)
      navigate(PATHS.parentGiftHistory, { replace: true, state: { purchased: request!.name } })
    } catch {
      setError('구매 기록을 남기지 못했어요. 잠시 후 다시 시도해 주세요.')
      setBusy(false)
    }
  }

  return (
    <div className="pgift pgift--detail">
      <Bar title="선물 구매" to={PATHS.parentGifts} close />
      <p className="pgift__headline">
        {learner.alias}가 스티커를 다 모았어요! 약속한 선물을 사 주세요.
      </p>
      <section className="pgift__card pgift__product" aria-labelledby="pgift-buy-name">
        <div className="pgift__product-pic" aria-hidden="true">
          <KidIcon
            name={giftLook(request.name, request.category).icon}
            size={72}
            strokeWidth={1.5}
          />
        </div>
        <div className="pgift__product-info">
          <p className="pgift__row">
            <strong id="pgift-buy-name" className="pgift__product-name">
              {request.name}
            </strong>
            {target !== null && (
              <Pill tone="ok" icon="check">{`스티커 ${board?.earned ?? target} / ${target}`}</Pill>
            )}
          </p>
          {request.merchant && <p className="pgift__caption">판매처 {request.merchant}</p>}
          {request.price !== null && (
            <p className="pgift__price">
              <strong>{formatWon(request.price)}</strong>
              <span className="pgift__caption">승인 때 가격 · 지금은 다를 수 있어요</span>
            </p>
          )}
        </div>
      </section>
      <p className="pgift__note">
        <KidIcon name="info" size={18} />
        판매처의 가격은 바뀔 수 있어요. 구매하기 전에 가격을 꼭 확인하세요.
      </p>
      <div className="pgift__spacer" />
      <p className="pgift__label">구매하셨나요?</p>
      {error && <ErrorText>{error}</ErrorText>}
      <Button variant="secondary" fullWidth disabled={busy} onClick={() => void record()}>
        {busy ? '기록하는 중…' : '구매 완료했어요'}
      </Button>
      <p className="pgift__caption pgift__caption--center">
        구매 완료로 알려 주면 {learner.alias} 화면에 “선물이 도착해요!”가 나와요
      </p>
      <Link to={PATHS.parentGifts} className="pgift__later">
        나중에 살게요
      </Link>
    </div>
  )
}

/** 시안 46 · 선물 이력: 구매 완료 · 구매 대기 · 승인 거절 */
export function ParentGiftHistoryPage() {
  return <WithLearner>{(learner) => <History learner={learner} />}</WithLearner>
}

function History({ learner }: { learner: { learnerId: string; alias: string } }) {
  const { state } = useLocation()
  const purchased =
    typeof (state as { purchased?: unknown } | null)?.purchased === 'string'
      ? (state as { purchased: string }).purchased
      : null
  const { load, reload } = useLoad(
    async (signal) => {
      const [requests, budget, board] = await Promise.all([
        getGiftRequests(learner.learnerId, signal),
        getGiftBudget(learner.learnerId, signal).catch(() => null),
        getStickerBoard(learner.learnerId, signal).catch(() => null),
      ])
      return { requests, budget, board }
    },
    [learner.learnerId],
  )
  const rows = useMemo(
    () => (load.status === 'ready' ? [...load.data.requests].reverse() : []),
    [load],
  )

  if (load.status === 'loading') return <SkeletonCards />
  if (load.status === 'error') {
    return <LoadProblem error={load.error} onRetry={reload} what="선물 이력" />
  }
  const { requests, budget, board } = load.data
  const current = currentRequest(requests)
  const achieved = board !== null && isAchieved(board)

  return (
    <div className="pgift">
      <Bar title="선물 이력" to={PATHS.parentGifts} />
      {purchased && (
        <section className="pgift__done" role="status">
          <KidIcon name="check" size={22} strokeWidth={2.6} />
          <div>
            <p className="pgift__done-title">{purchased}를 구매 완료로 기록했어요</p>
            <p className="pgift__caption">{learner.alias}에게 “선물이 도착해요!”를 보여줬어요</p>
          </div>
        </section>
      )}
      {rows.length === 0 ? (
        <EmptyState
          title="아직 선물 이력이 없어요"
          description={`${learner.alias}가 선물을 고르면 여기에 나타나요.`}
        />
      ) : (
        <ul className="pgift__history">
          {rows.map((request) => {
            const stage = parentGiftStage(request.status)
            const ready =
              stage === 'approved' && achieved && current?.requestId === request.requestId
            const content = (
              <>
                <GiftTile gift={request} />
                <span className="pgift__history-text">
                  <span className="pgift__product-name">{request.name}</span>
                  <span className="pgift__caption">
                    {stage === 'purchased'
                      ? `스티커 ${request.stickerTarget ?? ''}${request.stickerTarget ? '장 · ' : ''}구매 완료`
                      : stage === 'declined'
                        ? request.childMessage
                          ? `“${request.childMessage}”라고 전했어요`
                          : '거절했어요'
                        : stage === 'approved'
                          ? ready
                            ? `스티커 ${request.stickerTarget ?? ''}${request.stickerTarget ? '장 ' : ''}달성 · 구매 필요`
                            : '스티커를 모으는 중'
                          : '승인을 기다리고 있어요'}
                  </span>
                </span>
                {stage === 'purchased' && (
                  <Pill tone="ok" icon="check">
                    구매 완료
                  </Pill>
                )}
                {stage === 'declined' && (
                  <Pill tone="hard" icon="x">
                    승인 거절
                  </Pill>
                )}
                {stage === 'pending' && (
                  <Pill tone="weak" icon="clock">
                    승인 대기
                  </Pill>
                )}
                {stage === 'approved' && (
                  <Pill tone={ready ? 'weak' : 'ok'} icon={ready ? 'clock' : 'check'}>
                    {ready ? '구매 대기' : '모으는 중'}
                  </Pill>
                )}
              </>
            )
            const to =
              stage === 'pending'
                ? parentGiftRequestPath(request.requestId)
                : ready
                  ? parentGiftPurchasePath(request.requestId)
                  : null
            return (
              <li key={request.requestId}>
                {to ? (
                  <Link to={to} className="pgift__card pgift__history-row">
                    {content}
                  </Link>
                ) : (
                  <div className="pgift__card pgift__history-row">{content}</div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <p className="pgift__caption pgift__caption--center">
        선물 {requests.length}개
        {budget && budget.maxAmount !== null ? ` · 예산 ${budgetLabel(budget.maxAmount)}` : ''}
      </p>
    </div>
  )
}
