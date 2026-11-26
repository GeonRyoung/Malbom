import { useState } from 'react'
import { Link } from 'react-router'
import { getKidToday, getStickerBoard } from '../../api/kid.ts'
import { useAuth } from '../../auth/useAuth.ts'
import { Mascot } from '../../components/Mascot.tsx'
import { RevealCover } from '../../components/RevealCover.tsx'
import { Sticker } from '../../components/Sticker.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { PATHS } from '../../routes/paths.ts'
import {
  PIECES,
  PIECE_COLUMNS,
  PIECE_HEIGHT,
  PIECE_WIDTH,
  coveredPieces,
  isAchieved,
  stickerKind,
} from './stickerBook.ts'
import './KidSticker.css'

/** 선물 그림(블록 세트 그림). 서버가 선물 그림을 주지 않아서, 시안의 그림을 자리 표시로 씁니다. */
function GiftPicture({ className }: { className?: string }) {
  const studs = (x: number[], y: number, w: number, fill: string) =>
    x.map((left) => (
      <ellipse
        key={`${y}-${left}`}
        cx={left + w / 2}
        cy={y + 12.6}
        rx={w / 2}
        ry={12.6}
        fill={fill}
      />
    ))
  return (
    <svg className={className} viewBox="0 0 640 420" role="img" aria-label="선물 그림">
      <rect width="640" height="420" rx="28" fill="var(--kid-sky-light)" />
      <ellipse cx="320" cy="371.7" rx="268.8" ry="18.9" fill="#2f2a55" opacity="0.15" />
      <rect x="51.2" y="235.2" width="537.6" height="117.6" rx="14" fill="var(--kid-coral)" />
      {studs([71.63, 179.15, 286.67, 394.19, 501.71], 220.5, 66.66, '#ffd5cc')}
      <rect x="72.7" y="249.3" width="494.6" height="16.5" rx="6" fill="#fff" opacity="0.28" />
      <rect x="128" y="134.4" width="384" height="100.8" rx="14" fill="#ffb938" />
      {studs([146.24, 242.24, 338.24, 434.24], 119.7, 59.52, '#ffe08a')}
      <rect x="143.4" y="146.5" width="353.3" height="14.1" rx="6" fill="#fff" opacity="0.28" />
      <rect x="204.8" y="42" width="230.4" height="92.4" rx="14" fill="var(--kid-mint)" />
      {studs([226.69, 341.89], 27.3, 71.42, 'var(--kid-mint-soft)')}
      <rect x="214" y="53.1" width="212" height="12.9" rx="6" fill="#fff" opacity="0.28" />
    </svg>
  )
}

/**
 * Figma 19 · iPad · 스티커북·선물 만들기와 40 · 보상 달성.
 * 스티커를 받을 때마다 선물 그림이 한 조각씩 나타나고, 목표를 다 모으면 보상 달성 화면을 먼저 보여 줍니다.
 * 선물 이름·그림은 서버가 주지 않아 시안의 그림을 자리 표시로 쓰고, "선물 바꾸기"는 선물 고르기(30)로 이어집니다.
 */
export function KidStickerBookPage() {
  const { deviceLearnerId } = useAuth()
  const [showBook, setShowBook] = useState(false)
  const { load, reload } = useLoad(
    async (signal) => {
      if (!deviceLearnerId) return null
      const [board, today] = await Promise.all([
        getStickerBoard(deviceLearnerId, signal),
        // 오늘 받을 수 있는 장수는 덤이라, 못 읽어도 스티커북은 보여 줍니다.
        getKidToday(deviceLearnerId, signal).catch(() => null),
      ])
      return { board, receivable: today ? today.assignments.length : null }
    },
    [deviceLearnerId],
  )

  if (load.status === 'loading') return <LoadingState />
  if (load.status === 'error' || !load.data) {
    return (
      <section className="ksticker" role="alert">
        <h1 className="ksticker__title">스티커북을 불러오지 못했어요</h1>
        <div className="ksticker__buttons">
          <button type="button" className="kbtn kbtn--secondary" onClick={reload}>
            다시 불러오기
          </button>
          <Link to={PATHS.kidHome} className="kbtn kbtn--primary">
            오늘의 학습으로
          </Link>
        </div>
      </section>
    )
  }

  const { board, receivable } = load.data
  const earned = board.earned ?? 0
  const required = board.required ?? 0

  if (isAchieved(board) && !showBook) {
    return (
      <section className="ksticker ksticker--reward" aria-labelledby="kreward-title">
        <Mascot mood="cheer" size={120} label="" />
        <h1 id="kreward-title" className="ksticker__display">
          다 모았어요!
        </h1>
        <GiftPicture className="kbook__reward-picture" />
        <p className="ksticker__h2">선물 그림이 다 나왔어요!</p>
        <p className="ksticker__sub">엄마·아빠에게 보여 줘요</p>
        <p className="kbook__total">
          <span className="kbook__total-stickers" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((index) => (
              <Sticker key={index} kind={stickerKind(index)} size="XS" label="" />
            ))}
          </span>
          <strong>
            {Math.min(earned, required)} / {required}
          </strong>
        </p>
        <div className="ksticker__buttons">
          <button type="button" className="kbtn kbtn--primary" onClick={() => setShowBook(true)}>
            스티커북 보기
          </button>
          <Link to={PATHS.kidHome} className="kbtn kbtn--secondary">
            오늘의 학습으로
          </Link>
        </div>
      </section>
    )
  }

  const hasGoal = board.activeGoal !== null && required > 0
  const covered = hasGoal ? coveredPieces(earned, required) : []
  const recent = Array.from(
    { length: Math.min(4, earned) },
    (_, index) => earned - Math.min(4, earned) + index,
  )

  return (
    <div className="kbook">
      <section className="kbook__card" aria-labelledby="kbook-title">
        <header className="kbook__head">
          <Mascot size={60} label="" />
          <h1 id="kbook-title" className="ksticker__h2">
            {hasGoal ? '선물 그림 만들기' : '스티커북'}
          </h1>
          {hasGoal && (
            <span className="kbook__count">
              {Math.min(earned, required)} / {required}
            </span>
          )}
        </header>
        {hasGoal ? (
          <>
            <div className="kbook__picture">
              <GiftPicture className="kbook__svg" />
              {covered.map((piece) => (
                <RevealCover
                  key={piece}
                  className="kbook__cover"
                  width={PIECE_WIDTH}
                  height={PIECE_HEIGHT}
                  style={{
                    left: (piece % PIECE_COLUMNS) * PIECE_WIDTH,
                    top: Math.floor(piece / PIECE_COLUMNS) * PIECE_HEIGHT,
                  }}
                />
              ))}
            </div>
            <p className="ksticker__sub" data-pieces={PIECES}>
              스티커를 받을 때마다 그림이 한 조각씩 나와요
            </p>
          </>
        ) : (
          <p className="ksticker__sub">아직 모으는 선물이 없어요. 선생님이나 부모님과 정해 봐요.</p>
        )}
      </section>

      <aside className="kbook__panel" aria-labelledby="kbook-panel-title">
        <h2 id="kbook-panel-title" className="ksticker__h2">
          스티커 {earned}장 모았어!
        </h2>
        {hasGoal && (
          <>
            <p className="ksticker__sub">
              {earned >= required
                ? '선물 그림이 다 나왔어요'
                : `${board.remaining ?? required - earned}장 더 모으면 선물 그림이 완성돼요`}
            </p>
            <div
              className="kboard__track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={required}
              aria-valuenow={Math.min(earned, required)}
              aria-label="스티커 모으기"
            >
              <div
                className="kboard__bar"
                style={{ width: `${Math.min(100, (earned / required) * 100)}%` }}
              />
            </div>
          </>
        )}
        {recent.length > 0 && (
          <ul className="kbook__recent" aria-label="최근에 받은 스티커">
            {recent.map((index) => (
              <li key={index}>
                <Sticker kind={stickerKind(index)} size="S" />
              </li>
            ))}
          </ul>
        )}
        {receivable !== null && (
          <p className="ksticker__sub">
            {receivable > 0
              ? `오늘은 ${receivable}장을 받을 수 있어요`
              : '오늘 받을 스티커는 다 받았어요'}
          </p>
        )}
        <div className="kbook__spacer" />
        <Link to={PATHS.kidHome} className="kbtn kbtn--primary kbook__go">
          오늘의 학습 하러 가기
        </Link>
        <Link to={PATHS.kidGifts} className="kbtn kbtn--secondary kbook__go">
          {hasGoal ? '선물 바꾸기' : '선물 고르기'}
        </Link>
      </aside>
    </div>
  )
}
