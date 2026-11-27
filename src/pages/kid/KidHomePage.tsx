import { Link, useLocation } from 'react-router'
import { getKidToday, getStickerBoard, type KidAssignment } from '../../api/kid.ts'
import { getContent } from '../../api/content.ts'
import { useAuth } from '../../auth/useAuth.ts'
import { Mascot } from '../../components/Mascot.tsx'
import { Sticker, type StickerKind } from '../../components/Sticker.tsx'
import { LoadingState } from '../../components/Spinner.tsx'
import { useLoad } from '../../hooks/useLoad.ts'
import { PATHS } from '../../routes/paths.ts'
import { catalogWord, kidGuidePath } from './kidWords.ts'
import './Kid.css'

/** 스티커판 한 장에 들어가는 스티커 수(시안 14: 4×3) */
const SLOTS = 12
const KINDS: StickerKind[] = ['star', 'heart', 'sun', 'leaf']

interface Mission {
  assignment: KidAssignment
  /** 카드에 보여 줄 단어(쉼표로 이어 붙임) */
  title: string
  /** 학습 지도에서 처음 연습할 단어 */
  start: string
}

/** 치료사 숙제를 카드에 쓸 제목과 시작 주소로 바꿉니다. 콘텐츠로 배정한 숙제는 콘텐츠 이름을 서버에서 가져옵니다. */
async function toMission(assignment: KidAssignment, signal: AbortSignal): Promise<Mission | null> {
  const [first] = assignment.materials
  if (first) {
    return {
      assignment,
      title: assignment.materials.map((item) => item.practiceText).join(', '),
      start: kidGuidePath({ content: first.contentId }, assignment.id),
    }
  }
  const catalog = assignment.catalogKeys.flatMap((key) => {
    const word = catalogWord(key)
    return word ? [word] : []
  })
  if (catalog.length > 0) {
    return {
      assignment,
      title: catalog.map((word) => word.text).join(', '),
      start: kidGuidePath({ key: catalog[0].id }, assignment.id),
    }
  }
  if (assignment.contentIds.length > 0) {
    const contents = await Promise.all(
      assignment.contentIds.map((id) => getContent(id, signal).catch(() => null)),
    )
    const found = contents.flatMap((content) => (content ? [content] : []))
    if (found.length > 0) {
      return {
        assignment,
        title: found.map((content) => content.practiceText).join(', '),
        start: kidGuidePath({ content: found[0].id }, assignment.id),
      }
    }
  }
  return null
}

/**
 * Figma 14 · iPad · 오늘의 학습·스티커판: 선생님 숙제와 내가 고른 것, 오른쪽에 오늘의 스티커판.
 * 선생님 숙제는 서버의 오늘의 연습(`/today`)에서 오고, "다시 하기"는 MVP에서 뺐습니다.
 * 지난 연습 결과(`/results`)는 치료사·보호자만 읽을 수 있어서 아이 기기가 다시 할 연습을 알 방법이 없습니다.
 * 스티커 선물·스티커북(#68·#71)은 이어서 만듭니다.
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

  const { load, reload } = useLoad(
    async (signal) => {
      if (!deviceLearnerId) return []
      const today = await getKidToday(deviceLearnerId, signal)
      const missions = await Promise.all(today.assignments.map((item) => toMission(item, signal)))
      return missions.flatMap((mission) => (mission ? [mission] : []))
    },
    [deviceLearnerId],
  )

  const missions = load.status === 'ready' ? load.data : []
  const count = missions.length + 1

  return (
    <div className="khome">
      <section className="khome__today" aria-labelledby="khome-title">
        <div className="khome__greeting">
          <Mascot size={96} label="" />
          <div>
            <h1 id="khome-title" className="khome__title">
              {deviceAlias ? `${deviceAlias}야, 안녕!` : '안녕!'} 오늘은 {count}가지만 해 보자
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
            <li
              key={mission.assignment.id}
              className={
                index === 0
                  ? 'kmission kmission--pink kmission--first'
                  : 'kmission kmission--yellow'
              }
            >
              <span className="kmission__num" aria-hidden="true">
                {index + 1}
              </span>
              <div className="kmission__text">
                <p className="kmission__tags">
                  <span className="kpill kpill--pink">선생님 숙제</span>
                  <span className="kpill kpill--yellow">스티커 1장</span>
                </p>
                <h2 className="kmission__title">{mission.title}</h2>
                <p className="kmission__note">
                  {mission.assignment.instruction ?? '선생님이 준 숙제예요'}
                </p>
                {mission.assignment.materials.length > 1 && (
                  <nav className="kmission__words" aria-label="연습할 과제 단어">
                    {mission.assignment.materials.map((material) => (
                      <Link
                        key={material.contentId}
                        className="kpill"
                        to={kidGuidePath({ content: material.contentId }, mission.assignment.id)}
                        state={{
                          material,
                          instruction: mission.assignment.instruction,
                          unit: mission.assignment.unit,
                        }}
                      >
                        {material.practiceText}
                      </Link>
                    ))}
                  </nav>
                )}
              </div>
              <Link
                to={mission.start}
                state={{
                  material: mission.assignment.materials[0],
                  instruction: mission.assignment.instruction,
                  unit: mission.assignment.unit,
                }}
                className={
                  index === 0
                    ? 'kbtn kbtn--primary kmission__go'
                    : 'kbtn kbtn--secondary kmission__go'
                }
                aria-label={`${mission.title} 시작`}
              >
                시작
              </Link>
            </li>
          ))}
          <li className="kmission kmission--mint">
            <span className="kmission__num" aria-hidden="true">
              {missions.length + 1}
            </span>
            <div className="kmission__text">
              <p className="kmission__tags">
                <span className="kpill kpill--mint">내가 고른 것</span>
                <span className="kpill kpill--yellow">스티커 1장</span>
              </p>
              <h2 className="kmission__title">단어 1개 더</h2>
              <p className="kmission__note">쉬워도 괜찮아요</p>
            </div>
            <Link
              to={PATHS.kidChoose}
              className="kbtn kbtn--secondary kmission__go"
              aria-label="내가 고른 단어 시작"
            >
              시작
            </Link>
          </li>
        </ol>
      </section>

      {deviceLearnerId && <StickerPanel learnerId={deviceLearnerId} />}
    </div>
  )
}

function StickerPanel({ learnerId }: { learnerId: string }) {
  const { load } = useLoad((signal) => getStickerBoard(learnerId, signal), [learnerId])
  const board = load.status === 'ready' ? load.data : null
  const earned = Math.min(board?.earned ?? 0, SLOTS)

  return (
    <aside className="kboard" aria-labelledby="kboard-title">
      <h2 id="kboard-title" className="kboard__title">
        오늘의 스티커판
      </h2>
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
    </aside>
  )
}
