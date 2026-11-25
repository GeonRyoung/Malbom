import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { getStickerGoal, getStickers } from '../api/stickers'
import { useLoad } from '../hooks/useLoad'
import { useRole } from '../roles/useRole'
import { PATHS } from '../routes/paths'
import { Sticker } from './Sticker'
import './StickerBoard.css'

const capacity = 12
const designs = ['star', 'heart', 'sun', 'leaf'] as const

export function StickerBoard({ learnerId, sessionId }: { learnerId: string; sessionId?: string }) {
  const { load, reload } = useLoad(async signal => {
    const [stickers, goal] = await Promise.all([
      getStickers(learnerId, signal), getStickerGoal(learnerId, signal),
    ])
    return { stickers, goal }
  }, [learnerId])
  const [selected, setSelected] = useState<number | null>(null)
  useEffect(() => {
    const refresh = () => { if (!document.hidden) reload() }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [reload])
  if (load.status === 'loading') return <p role="status">스티커를 불러오고 있어요.</p>
  if (load.status === 'error') return <div><p role="alert">스티커를 불러오지 못했어요.</p><button onClick={reload}>다시 불러오기</button></div>
  const { stickers, goal } = load.data
  const boards = Math.max(1, Math.ceil(stickers.earned / capacity))
  const page = Math.min(selected ?? boards, boards)
  return (
    <div className="sticker-board">
      {sessionId && <p>{stickers.items.some(item => item.sessionId === sessionId)
        ? '이번 연습으로 스티커 한 장을 받았어요!'
        : '오늘 자유 연습 스티커는 이미 모았어요.'}</p>}
      <p><strong>모은 스티커 {stickers.earned}장</strong></p>
      {stickers.earned === 0 && <p>오늘의 자유 연습을 마치면 첫 스티커를 받아요.</p>}
      <div className="sticker-board__grid" aria-hidden="true">
        {Array.from({ length: capacity }, (_, i) => {
          const index = (page - 1) * capacity + i
          return <Sticker key={i} kind={index < stickers.earned ? designs[index % designs.length] : 'empty'} label="" />
        })}
      </div>
      {boards > 1 && <nav aria-label="스티커판 넘기기">
        <button disabled={page === 1} onClick={() => setSelected(page - 1)}>이전 판</button>
        <span>{page} / {boards}</span>
        <button disabled={page === boards} onClick={() => setSelected(page + 1)}>다음 판</button>
      </nav>}
      {goal.activeGoal !== null && <p>선물 목표 {goal.required}장 중 {goal.earned}장</p>}
      <button onClick={reload}>새로고침</button>
    </div>
  )
}

export function ParentStickerBoard() {
  const learners = useRole().context?.familyLearners ?? []
  const [selected, setSelected] = useState('')
  const learner = learners.find(item => item.learnerId === selected) ?? learners[0]
  return (
    <section className="connection">
      <Link to={PATHS.parentHome}>‹ 가족 홈</Link>
      <h1>칭찬 스티커판</h1>
      {learners.length > 1 && <label>아이 선택 <select value={learner?.learnerId} onChange={e => setSelected(e.target.value)}>
        {learners.map(item => <option key={item.learnerId} value={item.learnerId}>{item.alias}</option>)}
      </select></label>}
      {learner ? <><h2>{learner.alias}의 스티커</h2><StickerBoard key={learner.learnerId} learnerId={learner.learnerId} /></> : <p>가족 초대를 먼저 수락해 주세요.</p>}
    </section>
  )
}
