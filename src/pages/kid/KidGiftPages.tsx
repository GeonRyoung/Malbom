import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { ApiError } from '../../api/client.ts'
import {
  getGiftOptions,
  getGiftRequests,
  requestGift,
  type GiftOption,
  type GiftRequest,
} from '../../api/gifts.ts'
import { useAuth } from '../../auth/useAuth.ts'
import { Mascot } from '../../components/Mascot.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { PATHS } from '../../routes/paths.ts'
import { KidIcon } from './KidIcon.tsx'
import { giftCategories, giftLook, giftPhase, pickRequest, subjectParticle } from './kidGifts.ts'
import './Kid.css'
import './KidSticker.css'
import './KidGift.css'

/** 선물 그림 자리: 서버가 선물 그림을 주지 않아서 이름·종류에 맞는 그림 아이콘을 바탕색 위에 보여 줍니다. */
function GiftTile({
  name,
  category,
  size = 'm',
}: {
  name: string
  category: string
  size?: 's' | 'm' | 'l'
}) {
  const { icon, tone } = giftLook(name, category)
  const pixels = size === 'l' ? 180 : size === 'm' ? 72 : 52
  return (
    <span className={`kgift__tile kgift__tile--${size} kgift__tone--${tone}`} aria-hidden="true">
      <KidIcon name={icon} size={pixels} strokeWidth={1.5} />
    </span>
  )
}

function Problem({ title, retry }: { title: string; retry?: () => void }) {
  return (
    <section className="ksticker" role="alert">
      <h1 className="ksticker__title">{title}</h1>
      <div className="ksticker__buttons">
        {retry && (
          <button type="button" className="kbtn kbtn--secondary" onClick={retry}>
            다시 불러오기
          </button>
        )}
        <Link to={PATHS.kidHome} className="kbtn kbtn--primary">
          오늘의 학습으로
        </Link>
      </div>
    </section>
  )
}

/** Figma 30 · iPad · 선물 고르기: 종류별로 선물을 보고 하나를 골라요. 예산을 넘는 선물은 서버가 빼서 줍니다. */
export function KidGiftChoosePage() {
  const { deviceLearnerId } = useAuth()
  const navigate = useNavigate()
  const [category, setCategory] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const { load, reload } = useLoad(
    (signal) => (deviceLearnerId ? getGiftOptions(deviceLearnerId, signal) : Promise.resolve([])),
    [deviceLearnerId],
  )

  const gifts = useMemo(() => (load.status === 'ready' ? load.data : []), [load])
  const categories = giftCategories(gifts)
  const shown = category ? gifts.filter((gift) => gift.category === category) : gifts
  // 고른 선물이 지금 보이는 목록에 없으면(종류를 바꿨을 때) 첫 선물을 고른 것으로 둡니다.
  const current = shown.find((gift) => gift.giftId === picked) ?? shown[0] ?? null

  if (load.status === 'loading') return <LoadingState />
  if (load.status === 'error') return <Problem title="선물을 불러오지 못했어요" retry={reload} />

  return (
    <div className="kgift">
      <header className="kgift__top">
        <Mascot size={84} label="" />
        <div className="kgift__top-text">
          <h1 className="ksticker__title kgift__title">갖고 싶은 선물을 골라 봐!</h1>
          <p className="ksticker__sub">스티커를 다 모으면 받을 수 있어요</p>
        </div>
        <Link to={PATHS.kidHome} className="kbtn kbtn--secondary kgift__back">
          <KidIcon name="chevron-left" size={24} />
          오늘의 학습
        </Link>
      </header>

      {gifts.length === 0 ? (
        <p className="kgift__empty">
          지금 고를 수 있는 선물이 없어요. 엄마·아빠와 선물을 정한 뒤에 다시 와 봐요.
        </p>
      ) : (
        <>
          <div className="kgift__chips" role="group" aria-label="선물 종류">
            {[null, ...categories].map((name) => (
              <button
                key={name ?? 'all'}
                type="button"
                className="kgift__chip"
                aria-pressed={category === name}
                onClick={() => setCategory(name)}
              >
                {name ?? '전체'}
              </button>
            ))}
          </div>
          <ul className="kgift__grid">
            {shown.map((gift) => (
              <li key={gift.giftId}>
                <button
                  type="button"
                  className="kgift__card"
                  aria-pressed={current?.giftId === gift.giftId}
                  onClick={() => setPicked(gift.giftId)}
                >
                  <GiftTile name={gift.name} category={gift.category} />
                  <span className="kgift__name">{gift.name}</span>
                  {current?.giftId === gift.giftId && (
                    <span className="kgift__picked" aria-hidden="true">
                      <KidIcon name="check" size={26} />
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="kbtn kbtn--primary kgift__go"
            disabled={!current}
            onClick={() => current && navigate(PATHS.kidGiftAsk, { state: { gift: current } })}
          >
            <KidIcon name="gift" size={26} />
            {current ? `${current.name}로 할래요!` : '선물을 골라 봐요'}
          </button>
        </>
      )}
    </div>
  )
}

function readGift(value: unknown): GiftOption | null {
  if (typeof value !== 'object' || value === null) return null
  const gift = (value as { gift?: unknown }).gift
  if (typeof gift !== 'object' || gift === null) return null
  const { giftId, name, category } = gift as Record<string, unknown>
  return typeof giftId === 'string' && typeof name === 'string'
    ? { giftId, name, category: typeof category === 'string' ? category : '', price: null }
    : null
}

/** Figma 31 · iPad · 부모에게 물어보기: 고른 선물을 부모에게 승인 요청해요. 다시 고를 수도 있어요. */
export function KidGiftAskPage() {
  const { state } = useLocation()
  const gift = readGift(state)
  const { deviceLearnerId } = useAuth()
  const navigate = useNavigate()
  const requestKey = useRef<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!gift || !deviceLearnerId) return <Navigate to={PATHS.kidGifts} replace />

  async function ask() {
    if (!gift || !deviceLearnerId || busy) return
    setBusy(true)
    setError('')
    requestKey.current ??= crypto.randomUUID()
    try {
      const { requestId } = await requestGift(deviceLearnerId, gift.giftId, requestKey.current)
      navigate(PATHS.kidGiftStatus, { replace: true, state: { requestId } })
    } catch (caught) {
      // 이미 물어본 선물이 있거나 올라간 선물이 있으면 그 소식을 보여 줍니다.
      if (caught instanceof ApiError && caught.status === 409) {
        navigate(PATHS.kidGiftStatus, { replace: true })
        return
      }
      setError('엄마·아빠에게 물어보지 못했어요. 다시 눌러 주세요.')
      setBusy(false)
    }
  }

  return (
    <div className="kask">
      <section className="kask__card" aria-labelledby="kask-gift">
        <GiftTile name={gift.name} category={gift.category} size="l" />
        <h1 id="kask-gift" className="ksticker__title">
          {gift.name}
        </h1>
      </section>
      <section className="kask__ask" aria-label="엄마·아빠에게 물어보기">
        <Mascot size={150} label="" />
        <div className="kask__bubble">
          <p className="kask__q">이 선물이 갖고 싶어요?</p>
          <p className="kask__q kask__q--pink">엄마·아빠에게 물어볼까요?</p>
          <p className="ksticker__sub">허락해 주시면 스티커판에 올라가요</p>
        </div>
        {error && (
          <p className="khome__alert" role="alert">
            {error}
          </p>
        )}
        <button
          type="button"
          className="kbtn kbtn--primary kask__button"
          disabled={busy}
          onClick={() => void ask()}
        >
          <KidIcon name="sparkles" size={26} />
          {busy ? '물어보는 중…' : '엄마·아빠에게 물어볼래요'}
        </button>
        <Link to={PATHS.kidGifts} replace className="kbtn kbtn--secondary kask__button">
          다시 고를래요
        </Link>
      </section>
    </div>
  )
}

const POLL_MS = 8000

/**
 * Figma 32 · 승인 기다리는 중 / 33 · 승인됨 · 스티커판에 올라감, 그리고 거절됐을 때.
 * 부모의 답은 선물 요청 이력에서 읽고, 기다리는 동안에는 몇 초마다 다시 확인합니다.
 */
export function KidGiftStatusPage() {
  const { state } = useLocation()
  const requestId =
    typeof (state as { requestId?: unknown } | null)?.requestId === 'string'
      ? (state as { requestId: string }).requestId
      : null
  const { deviceLearnerId } = useAuth()
  const [result, setResult] = useState<
    { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; request: GiftRequest | null }
  >({ kind: 'loading' })
  const [tick, setTick] = useState(0)

  const request = result.kind === 'ready' ? result.request : null
  const waiting =
    result.kind === 'ready' && request !== null && giftPhase(request.status) === 'waiting'

  useEffect(() => {
    if (!deviceLearnerId) return
    const controller = new AbortController()
    getGiftRequests(deviceLearnerId, controller.signal)
      .then((requests) => setResult({ kind: 'ready', request: pickRequest(requests, requestId) }))
      .catch((error) => {
        if (!controller.signal.aborted && !(error instanceof DOMException)) {
          // 이미 받아 둔 소식이 있으면 잠깐 안 읽혀도 그대로 둡니다.
          setResult((previous) => (previous.kind === 'ready' ? previous : { kind: 'error' }))
        }
      })
    return () => controller.abort()
  }, [deviceLearnerId, requestId, tick])

  useEffect(() => {
    if (!waiting) return
    const timer = window.setInterval(() => setTick((n) => n + 1), POLL_MS)
    return () => window.clearInterval(timer)
  }, [waiting])

  if (!deviceLearnerId) return <Navigate to={PATHS.kidHome} replace />
  if (result.kind === 'loading') return <LoadingState />
  if (result.kind === 'error') {
    return <Problem title="소식을 불러오지 못했어요" retry={() => setTick((n) => n + 1)} />
  }
  if (!request) return <Navigate to={PATHS.kidGifts} replace />

  const phase = giftPhase(request.status)

  if (phase === 'approved' && /purchas|deliver|fulfil|bought/i.test(request.status)) {
    return (
      <section className="ksticker ksticker--reward" aria-labelledby="kgs-title">
        <Mascot mood="cheer" size={150} label="" />
        <h1 id="kgs-title" className="ksticker__title">
          선물이 도착해요!
        </h1>
        <p className="ksticker__h2 kgift__approved">
          {request.name}
          {subjectParticle(request.name)} 곧 올 거예요
        </p>
        <GiftTile name={request.name} category={request.category} size="l" />
        <div className="ksticker__buttons">
          <Link to={PATHS.kidHome} className="kbtn kbtn--primary">
            오늘의 학습으로
          </Link>
        </div>
      </section>
    )
  }

  if (phase === 'approved') {
    return (
      <section className="ksticker ksticker--reward" aria-labelledby="kgs-title">
        <Mascot mood="cheer" size={150} label="" />
        <h1 id="kgs-title" className="ksticker__title">
          엄마·아빠가 좋아요 했어요!
        </h1>
        <p className="ksticker__h2 kgift__approved">
          {request.name}
          {subjectParticle(request.name)} 스티커판에 올라갔어요
        </p>
        <GiftTile name={request.name} category={request.category} size="l" />
        {request.stickerTarget !== null && (
          <p className="ksticker__sub">스티커 {request.stickerTarget}장을 모으면 완성돼요</p>
        )}
        <div className="ksticker__buttons">
          <Link to={PATHS.kidStickerBook} className="kbtn kbtn--primary">
            <KidIcon name="star" size={26} />
            스티커판 보러 가기
          </Link>
        </div>
      </section>
    )
  }

  if (phase === 'declined') {
    return (
      <section className="ksticker" aria-labelledby="kgs-title">
        <Mascot mood="oops" size={150} label="" />
        <h1 id="kgs-title" className="ksticker__title">
          이번에는 다른 선물을 골라 봐요
        </h1>
        {request.childMessage && <p className="kgift__message">“{request.childMessage}”</p>}
        <p className="ksticker__sub">괜찮아요. 스티커는 그대로 있어요</p>
        <div className="ksticker__buttons">
          <Link to={PATHS.kidGifts} replace className="kbtn kbtn--primary">
            다른 선물 고르기
          </Link>
          <Link to={PATHS.kidHome} className="kbtn kbtn--secondary">
            오늘의 학습으로
          </Link>
        </div>
      </section>
    )
  }

  return (
    <section className="ksticker" aria-labelledby="kgs-title">
      <Mascot mood="think" size={200} label="" />
      <h1 id="kgs-title" className="ksticker__title">
        엄마·아빠에게 물어봤어요
      </h1>
      <p className="ksticker__sub">허락해 주실 때까지 조금만 기다려요</p>
      <div className="kgift__waiting">
        <GiftTile name={request.name} category={request.category} size="s" />
        <div className="kgift__waiting-text">
          <p className="ksticker__h2">{request.name}</p>
          <p className="kgift__status" role="status">
            <KidIcon name="clock" size={20} />
            기다리는 중
          </p>
        </div>
      </div>
      <div className="ksticker__buttons">
        <Link to={PATHS.kidHome} className="kbtn kbtn--secondary">
          오늘의 학습 하러 가기
        </Link>
      </div>
    </section>
  )
}
