import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { getGiftRequests } from '../../api/gifts.ts'
import { getKidToday, getStickerBoard } from '../../api/kid.ts'
import { useAuth } from '../../auth/useAuth.ts'
import { Mascot } from '../../components/Mascot.tsx'
import { GiftPicture } from '../../components/GiftPicture.tsx'
import { RevealCover } from '../../components/RevealCover.tsx'
import { Sticker } from '../../components/Sticker.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { PATHS } from '../../routes/paths.ts'
import { giftEntry } from './kidGifts.ts'
import {
  PIECES,
  PIECE_COLUMNS,
  PIECE_HEIGHT,
  PIECE_WIDTH,
  coveredPieces,
  isAchieved,
  newlyRevealed,
  readSeenEarned,
  stickerKind,
  writeSeenEarned,
} from './stickerBook.ts'
import './KidSticker.css'

/**
 * Figma 19 · iPad · 스티커북·선물 만들기와 40 · 보상 달성.
 * 스티커를 받을 때마다 선물 그림이 한 조각씩 나타나고, 목표를 다 모으면 보상 달성 화면을 먼저 보여 줍니다.
 * 선물 이름·그림은 서버가 주지 않아 시안의 그림을 자리 표시로 씁니다.
 * 시안의 "선물 바꾸기"는 MVP에서 뺐습니다. 서버가 진행 중인 선물(승인 대기·모으는 중·구매 대기)이 있으면
 * 다른 선물 요청을 409(GIFT_ACTIVE)로 막고 선물을 취소·교체하는 API도 없어서, 모으는 중에는 선물 고르기로 보내지 않습니다.
 */
export function KidStickerBookPage() {
  const { deviceLearnerId } = useAuth()
  const [showBook, setShowBook] = useState(false)
  /** 마지막으로 스티커북을 봤을 때의 스티커 수(이 화면을 열 때 한 번만 읽습니다). */
  const [seen] = useState(() => (deviceLearnerId ? readSeenEarned(deviceLearnerId) : null))
  /** 새로 드러난 조각의 덮개가 사라지기 시작했는지 */
  const [opened, setOpened] = useState(false)
  const { load, reload } = useLoad(
    async (signal) => {
      if (!deviceLearnerId) return null
      const [board, today, requests] = await Promise.all([
        getStickerBoard(deviceLearnerId, signal),
        // 오늘 받을 수 있는 장수는 덤이라, 못 읽어도 스티커북은 보여 줍니다.
        getKidToday(deviceLearnerId, signal).catch(() => null),
        // 선물 소식도 덤입니다. 못 읽으면 선물 고르기로 안내합니다.
        getGiftRequests(deviceLearnerId, signal).catch(() => []),
      ])
      return { board, receivable: today ? today.assignments.length : null, requests }
    },
    [deviceLearnerId],
  )

  const boardEarned = load.status === 'ready' && load.data ? (load.data.board.earned ?? 0) : null
  const boardRequired = load.status === 'ready' && load.data ? (load.data.board.required ?? 0) : 0
  const reveal = boardEarned === null ? [] : newlyRevealed(seen, boardEarned, boardRequired)
  // 잠깐 덮개가 덮인 모습을 보여 준 뒤 새로 받은 만큼의 덮개를 하나씩 걷습니다. 본 만큼은 바로 기억해 둡니다.
  useEffect(() => {
    if (boardEarned === null || !deviceLearnerId) return
    writeSeenEarned(deviceLearnerId, boardEarned)
    if (reveal.length === 0) return
    const timer = window.setTimeout(() => setOpened(true), 700)
    return () => window.clearTimeout(timer)
    // reveal은 seen·boardEarned로 정해져서 따로 의존하지 않습니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardEarned, deviceLearnerId])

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

  const { board, receivable, requests } = load.data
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
  // 승인을 기다리는 중이거나 선물이 도착한 때는 새 선물을 고르게 하지 않고 그 소식으로 보냅니다.
  const gift = giftEntry(requests, hasGoal)
  const news = gift.kind === 'waiting' || gift.kind === 'arrived'
  const covered = hasGoal ? coveredPieces(earned, required) : []
  // 새로 드러난 조각은 처음에는 덮개를 덮어 두었다가 opened가 되면 걷습니다.
  const pieces = hasGoal ? [...covered, ...reveal] : []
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
              {pieces.map((piece) => {
                const opening = reveal.includes(piece)
                return (
                  <RevealCover
                    key={piece}
                    className={
                      opening && opened ? 'kbook__cover kbook__cover--open' : 'kbook__cover'
                    }
                    width={PIECE_WIDTH}
                    height={PIECE_HEIGHT}
                    style={{
                      left: (piece % PIECE_COLUMNS) * PIECE_WIDTH,
                      top: Math.floor(piece / PIECE_COLUMNS) * PIECE_HEIGHT,
                      transitionDelay: opening ? `${reveal.indexOf(piece) * 150}ms` : undefined,
                    }}
                  />
                )
              })}
            </div>
            <p className="ksticker__sub" data-pieces={PIECES}>
              스티커를 받을 때마다 그림이 한 조각씩 나와요
            </p>
          </>
        ) : (
          <p className="ksticker__sub">
            {news
              ? '엄마·아빠에게 물어봤어요. 허락해 주시면 선물 그림이 나와요.'
              : '아직 모으는 선물이 없어요. 선생님이나 부모님과 정해 봐요.'}
          </p>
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
        {!hasGoal &&
          (news ? (
            <Link
              to={PATHS.kidGiftStatus}
              state={gift.request ? { requestId: gift.request.requestId } : undefined}
              className="kbtn kbtn--secondary kbook__go"
            >
              선물 소식 보기
            </Link>
          ) : (
            <Link to={PATHS.kidGifts} className="kbtn kbtn--secondary kbook__go">
              선물 고르기
            </Link>
          ))}
      </aside>
    </div>
  )
}
