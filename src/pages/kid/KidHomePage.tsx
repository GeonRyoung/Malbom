import { Link, useLocation } from 'react-router'
import { getGiftRequests } from '../../api/gifts.ts'
import { activityDone, getKidToday, getStickerBoard, type KidToday } from '../../api/kid.ts'
import { useAuth } from '../../auth/useAuth.ts'
import { Mascot } from '../../components/Mascot.tsx'
import { Sticker, type StickerKind } from '../../components/Sticker.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { PATHS } from '../../routes/paths.ts'
import {
  assignmentSteps,
  currentTarget,
  ensureRun,
  runStatus,
  type AssignmentRun,
} from './assignmentRun.ts'
import { giftEntry, subjectParticle, type GiftEntry } from './kidGifts.ts'
import './Kid.css'

/** 스티커판 한 장에 들어가는 스티커 수(시안 14: 4×3) */
const SLOTS = 12
const KINDS: StickerKind[] = ['star', 'heart', 'sun', 'leaf']

interface Mission {
  assignment: KidToday['assignments'][number]
  /** 카드에 보여 줄 제목 */
  title: string
  /** 이 기기에 저장한 오늘의 진행(어디까지 했는지) */
  run: AssignmentRun
}

interface Home {
  today: KidToday
  missions: Mission[]
}

/** 카드 제목: 두 개까지는 쉼표로 잇고, 더 많으면 첫 번째 글자와 개수로 줄입니다. */
function titleOf(texts: string[]): string {
  return texts.length <= 2 ? texts.join(', ') : `${texts[0]} 외 ${texts.length - 1}개`
}

/**
 * 치료사 숙제를 카드(제목·진행)로 바꿉니다. 서버는 끝낸 숙제도 마감일까지 계속 돌려주므로,
 * 끝냈는지는 서버의 "오늘 숙제 스티커를 받았는지"와 이 기기의 진행으로 가립니다.
 */
async function toMissions(
  learnerId: string,
  today: KidToday,
  signal: AbortSignal,
): Promise<Mission[]> {
  const serverDone = activityDone(today, 'assignment') && today.assignments.length === 1
  const missions = await Promise.all(
    today.assignments.map(async (assignment): Promise<Mission | null> => {
      const steps = await assignmentSteps(assignment, signal)
      if (steps.length === 0) return null
      const run = ensureRun(learnerId, assignment, steps, { serverSaysDone: serverDone })
      return { assignment, title: titleOf(steps.map((step) => step.text)), run }
    }),
  )
  return missions.flatMap((mission) => (mission ? [mission] : []))
}

/**
 * Figma 14 · iPad · 오늘의 학습·스티커판: 선생님 숙제와 내가 고른 것, 오른쪽에 오늘의 스티커판.
 * 선생님 숙제는 서버의 오늘의 연습(`/today`)에서 오고, "다시 하기"는 MVP에서 뺐습니다.
 * 지난 연습 결과(`/results`)는 치료사·보호자만 읽을 수 있어서 아이 기기가 다시 할 연습을 알 방법이 없습니다.
 * 숙제에 문장이 여러 개면 "시작" 한 번으로 차례로 끝까지 이어서 하고(assignmentRun.ts), 끝낸 숙제는 끝났다고 보여 줍니다.
 */
export function KidHomePage() {
  const { deviceLearnerId, deviceAlias } = useAuth()
  const location = useLocation()
  const returned = location.state as { finished?: unknown; sticker?: unknown } | null
  const finished = Boolean(returned?.finished)
  const doneMessage =
    returned?.sticker === 'given'
      ? '스티커 1장을 받았어요! 정말 잘했어요.'
      : returned?.sticker === 'already'
        ? '오늘 받을 스티커는 이미 다 받았어요. 연습을 마쳤어요!'
        : '오늘도 연습을 마쳤어요! 정말 잘했어요.'

  const { load, reload } = useLoad<Home | null>(
    async (signal) => {
      if (!deviceLearnerId) return null
      const today = await getKidToday(deviceLearnerId, signal)
      return { today, missions: await toMissions(deviceLearnerId, today, signal) }
    },
    [deviceLearnerId],
  )

  const home = load.status === 'ready' ? load.data : null
  const missions = home?.missions ?? []
  const selfDone = home ? activityDone(home.today, 'self') : false
  const total = missions.length + 1
  const doneCount =
    missions.filter((mission) => runStatus(mission.run) === 'done').length + (selfDone ? 1 : 0)
  const left = total - doneCount
  // 아직 안 끝낸 첫 숙제를 강조합니다.
  const firstOpen = missions.findIndex((mission) => runStatus(mission.run) !== 'done')

  return (
    <div className="khome">
      <section className="khome__today" aria-labelledby="khome-title">
        <div className="khome__greeting">
          <Mascot size={96} label="" />
          <div>
            <h1 id="khome-title" className="khome__title">
              {deviceAlias ? `${deviceAlias}야, 안녕! ` : '안녕! '}
              {home && left === 0 ? '오늘 할 일을 다 했어요!' : `오늘은 ${left}가지만 해 보자`}
            </h1>
            <p className="khome__sub">끝까지 하면 스티커를 줘요. 틀려도 괜찮아요.</p>
          </div>
        </div>

        {finished && (
          <p className="khome__done" role="status">
            {doneMessage}
          </p>
        )}
        {load.status === 'loading' && <LoadingState />}
        {load.status === 'error' && (
          <p className="khome__alert" role="alert">
            선생님 숙제를 불러오지 못했어요.{' '}
            <button type="button" className="kid-link" onClick={reload}>
              다시 불러오기
            </button>
          </p>
        )}

        <ol className="khome__list">
          {missions.map((mission, index) => (
            <MissionCard
              key={mission.assignment.id}
              mission={mission}
              first={index === firstOpen}
              index={index}
            />
          ))}
          <li className="kmission kmission--mint">
            <span className="kmission__num" aria-hidden="true">
              {missions.length + 1}
            </span>
            <div className="kmission__text">
              <p className="kmission__tags">
                <span className="kpill kpill--mint">내가 고른 것</span>
                <span className="kpill kpill--yellow">
                  {selfDone ? '스티커 받았어요' : '스티커 1장'}
                </span>
              </p>
              <h2 className="kmission__title">단어 1개 더</h2>
              <p className="kmission__note">
                {selfDone ? '더 해도 좋아요. 스티커는 하루 한 장이에요' : '쉬워도 괜찮아요'}
              </p>
            </div>
            <Link
              to={PATHS.kidChoose}
              className="kbtn kbtn--secondary kmission__go"
              aria-label="내가 고른 단어 시작"
            >
              {selfDone ? '더 해 보기' : '시작'}
            </Link>
          </li>
        </ol>
      </section>

      {deviceLearnerId && (
        <StickerPanel learnerId={deviceLearnerId} todayStickers={home?.today.stickersToday ?? 0} />
      )}
    </div>
  )
}

/** 선생님 숙제 카드: 끝냈으면 끝났다고, 하는 중이면 "이어서 하기"와 진행을, 아니면 "시작"을 보여 줍니다. */
function MissionCard({
  mission,
  first,
  index,
}: {
  mission: Mission
  first: boolean
  index: number
}) {
  const { assignment, run, title } = mission
  const status = runStatus(run)
  const target = currentTarget(run)
  const rounds =
    run.repetitions > 1 ? ` · ${Math.min(run.set + 1, run.repetitions)}/${run.repetitions}번째` : ''

  return (
    <li
      className={
        status === 'done'
          ? 'kmission kmission--pink kmission--finished'
          : first
            ? 'kmission kmission--pink kmission--first'
            : 'kmission kmission--yellow'
      }
    >
      <span className="kmission__num" aria-hidden="true">
        {status === 'done' ? '✓' : index + 1}
      </span>
      <div className="kmission__text">
        <p className="kmission__tags">
          <span className="kpill kpill--pink">선생님 숙제</span>
          <span className="kpill kpill--yellow">스티커 1장</span>
          {status === 'done' && <span className="kpill kpill--mint">오늘 다 했어요</span>}
        </p>
        <h2 className="kmission__title">{title}</h2>
        <p className="kmission__note">{assignment.instruction ?? '선생님이 준 숙제예요'}</p>
        {run.steps.length > 1 && (
          <ol className="kmission__words" aria-label="연습할 과제 단어">
            {run.steps.map((step, position) => {
              const stepDone = status === 'done' || position < run.done
              const current = status !== 'done' && position === run.done
              return (
                <li
                  key={position}
                  className={
                    current
                      ? 'kpill kpill--pink kmission__step'
                      : stepDone
                        ? 'kpill kpill--mint kmission__step'
                        : 'kpill kpill--subtle kmission__step'
                  }
                  aria-current={current ? 'step' : undefined}
                >
                  {stepDone ? '✓ ' : ''}
                  {step.text}
                </li>
              )
            })}
          </ol>
        )}
        {status === 'running' && (
          <p className="kmission__progress" role="status">
            {run.done}/{run.steps.length}개 했어요{rounds}
          </p>
        )}
      </div>
      {target ? (
        <Link
          to={target.to}
          state={target.state}
          className={
            first ? 'kbtn kbtn--primary kmission__go' : 'kbtn kbtn--secondary kmission__go'
          }
          aria-label={`${title} ${status === 'running' ? '이어서 하기' : '시작'}`}
        >
          {status === 'running' ? '이어서 하기' : '시작'}
        </Link>
      ) : null}
    </li>
  )
}

/** 선물 칸의 글자와 가는 곳 */
function giftLinkOf(entry: GiftEntry): { title: string; text: string; label: string; to: string } {
  const name = entry.request?.name
  switch (entry.kind) {
    case 'waiting':
      return {
        title: '엄마·아빠에게 물어봤어요',
        text: `${name ?? '선물'} · 기다리는 중이에요`,
        label: '소식 보기',
        to: PATHS.kidGiftStatus,
      }
    case 'collecting':
      return {
        title: name ? `${name} 모으는 중` : '선물 그림 모으는 중',
        text: '스티커를 받을 때마다 그림이 나와요',
        label: '스티커북 보기',
        to: PATHS.kidStickerBook,
      }
    case 'arrived':
      return {
        title: '선물이 도착해요!',
        text: name ? `${name}${subjectParticle(name)} 곧 와요` : '선물이 곧 와요',
        label: '소식 보기',
        to: PATHS.kidGiftStatus,
      }
    case 'declined':
      return {
        title: '이번에는 다른 선물을 골라 봐요',
        text: '괜찮아요. 스티커는 그대로 있어요',
        label: '다른 선물 고르기',
        to: PATHS.kidGifts,
      }
    default:
      return {
        title: '갖고 싶은 선물이 있나요?',
        text: '스티커를 다 모으면 받을 수 있어요',
        label: '선물 고르기',
        to: PATHS.kidGifts,
      }
  }
}

/**
 * 스티커판 아래의 선물 칸: 선물 소식(승인 기다리는 중·승인됨·거절됨·도착)을 홈에서 바로 보고 그곳으로 갑니다.
 * 선물 요청 이력을 읽지 못하면(예: 부모가 선물을 아직 정하지 않음) 칸을 숨기고, 스티커북 링크만 둡니다.
 */
function GiftCorner({ learnerId, hasGoal }: { learnerId: string; hasGoal: boolean }) {
  const { load } = useLoad(
    (signal) => getGiftRequests(learnerId, signal).catch(() => null),
    [learnerId],
  )
  if (load.status !== 'ready') return null
  const entry = load.data ? giftEntry(load.data, hasGoal) : null
  const link = entry ? giftLinkOf(entry) : null
  return (
    <div className="kboard__gift">
      {link && (
        <>
          <p className="kboard__gift-title">{link.title}</p>
          <p className="kboard__sub">{link.text}</p>
          <Link
            to={link.to}
            state={entry?.request ? { requestId: entry.request.requestId } : undefined}
            className="kbtn kbtn--primary kboard__gift-go"
          >
            {link.label}
          </Link>
        </>
      )}
      {entry?.kind !== 'collecting' && (
        <Link to={PATHS.kidStickerBook} className="kbtn kbtn--secondary kboard__gift-go">
          스티커북 보기
        </Link>
      )}
    </div>
  )
}

/**
 * 스티커판의 장수는 "선물 목표를 승인한 뒤" 받은 스티커만 셉니다(서버 규칙). 목표를 정하기 전에 받은 스티커는 0장으로 보여서,
 * 스티커를 받고도 못 받은 것처럼 보이지 않게 오늘 받은 스티커 수를 따로 알려 줍니다.
 */
function StickerPanel({ learnerId, todayStickers }: { learnerId: string; todayStickers: number }) {
  const { load } = useLoad((signal) => getStickerBoard(learnerId, signal), [learnerId])
  const board = load.status === 'ready' ? load.data : null
  const earned = Math.min(board?.earned ?? 0, SLOTS)

  return (
    <aside className="kboard" aria-labelledby="kboard-title">
      <h2 id="kboard-title" className="kboard__title">
        오늘의 스티커판
      </h2>
      {todayStickers > 0 && (
        <p className="kboard__sub" role="status">
          오늘 받은 스티커 {todayStickers}장
        </p>
      )}
      {board && board.earned !== null ? (
        <>
          <p className="kboard__sub">
            스티커 {board.earned}장!
            {board.remaining ? ` ${board.remaining}장 더 모으면 새 스티커가 열려요` : ''}
          </p>
          <ul className="kboard__grid" aria-label={`스티커 ${board.earned}장`}>
            {Array.from({ length: SLOTS }, (_, index) => (
              <li key={index}>
                <Sticker
                  kind={index < earned ? KINDS[index % KINDS.length] : 'empty'}
                  size="M"
                  label={index < earned ? undefined : '빈 칸'}
                />
              </li>
            ))}
          </ul>
          {board.required ? (
            <div
              className="kboard__track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={board.required}
              aria-valuenow={Math.min(board.earned, board.required)}
              aria-label="스티커 모으기"
            >
              <div
                className="kboard__bar"
                style={{ width: `${Math.min(100, (board.earned / board.required) * 100)}%` }}
              />
            </div>
          ) : null}
        </>
      ) : (
        <p className="kboard__sub">
          {load.status === 'loading'
            ? '스티커판을 불러오고 있어요.'
            : '연습을 마치면 스티커를 모을 수 있어요.'}
        </p>
      )}
      <GiftCorner learnerId={learnerId} hasGoal={board?.activeGoal != null} />
    </aside>
  )
}
