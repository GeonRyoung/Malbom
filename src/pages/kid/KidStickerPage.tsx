import { Link, Navigate, useLocation } from 'react-router'
import { getStickerBoard } from '../../api/kid.ts'
import { useAuth } from '../../auth/useAuth.ts'
import { Mascot } from '../../components/Mascot.tsx'
import { Sticker } from '../../components/Sticker.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { PATHS } from '../../routes/paths.ts'
import { rowFilled, stickerKind } from './stickerBook.ts'
import './KidSticker.css'

const SLOTS = 8

/**
 * Figma 18 · iPad · 칭찬 스티커 받기: 끝까지 하면 맞은 개수와 상관없이 스티커를 줍니다.
 * 연습을 마쳐 스티커를 받았을 때만 오고(`state.sticker === 'given'`), 아니면 오늘의 학습으로 돌려보냅니다.
 */
export function KidStickerPage() {
  const { state } = useLocation()
  const { deviceLearnerId } = useAuth()
  const given = state as { sticker?: unknown; kind?: unknown; next?: unknown } | null
  if (given?.sticker !== 'given' || !deviceLearnerId) {
    return <Navigate to={PATHS.kidHome} replace />
  }
  return (
    <Earned
      learnerId={deviceLearnerId}
      homework={given.kind !== 'self'}
      next={readNext(given.next)}
    />
  )
}

/** 스티커를 받은 뒤 이어서 할 숙제(있으면 "다음 숙제 하기"가 거기로 갑니다). */
function readNext(value: unknown): { to: string; state?: unknown } | null {
  if (typeof value !== 'object' || value === null) return null
  const { to, state } = value as { to?: unknown; state?: unknown }
  return typeof to === 'string' && to.startsWith('/') ? { to, state } : null
}

function Earned({
  learnerId,
  homework,
  next,
}: {
  learnerId: string
  homework: boolean
  next: { to: string; state?: unknown } | null
}) {
  const { load } = useLoad((signal) => getStickerBoard(learnerId, signal), [learnerId])
  const board = load.status === 'ready' ? load.data : null
  const earned = board?.earned ?? null
  const filled = earned === null ? 0 : rowFilled(earned, SLOTS)
  // 이번 줄의 앞 칸부터 받은 순서대로 채웁니다.
  const firstOfRow = earned === null ? 0 : earned - filled

  return (
    <section className="ksticker" aria-labelledby="ksticker-title">
      <p className="kpill kpill--yellow">{homework ? '숙제 끝!' : '연습 끝!'}</p>
      <div className="ksticker__hero">
        <Mascot mood="cheer" size={190} label="" />
        <Sticker
          kind={stickerKind(Math.max((earned ?? 1) - 1, 0))}
          size="XL"
          label="새로 받은 스티커"
        />
      </div>
      <h1 id="ksticker-title" className="ksticker__title">
        스티커를 받았어요!
      </h1>
      <p className="ksticker__big">끝까지 해서 받았어요. 잘했어요!</p>
      {earned !== null && (
        <>
          <ul className="ksticker__row" aria-label={`스티커 ${earned}장`}>
            {Array.from({ length: SLOTS }, (_, index) => (
              <li key={index}>
                <Sticker
                  kind={index < filled ? stickerKind(firstOfRow + index) : 'empty'}
                  size="XS"
                  label={index < filled ? undefined : '빈 칸'}
                />
              </li>
            ))}
          </ul>
          <p className="ksticker__sub">
            {earned}장!
            {board?.remaining ? ` ${board.remaining}장 더 모으면 새 스티커가 열려요` : ''}
          </p>
        </>
      )}
      <div className="ksticker__buttons">
        <Link to={PATHS.kidStickerBook} className="kbtn kbtn--primary">
          스티커북에 붙이기
        </Link>
        {next ? (
          <Link to={next.to} state={next.state} replace className="kbtn kbtn--secondary">
            다음 숙제 하기
          </Link>
        ) : (
          <Link to={PATHS.kidHome} replace className="kbtn kbtn--secondary">
            오늘의 학습으로
          </Link>
        )}
      </div>
    </section>
  )
}
