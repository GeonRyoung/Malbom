import { useRef, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router'
import { completePracticeSession, getPracticeSession } from '../../api/practice'
import { Mascot } from '../../components/Mascot'
import { StickerBoard } from '../../components/StickerBoard'
import { useRole } from '../../roles/useRole'
import { ChildResult } from '../../features/coach/CoachPages'
import { PATHS } from '../../routes/paths'
import { ArticulationGuide } from '../../chimera/ArticulationGuide'
import { RecordingPage } from '../RecordingPage'
import { GuideCard } from '../practice/GuideCard'
import { readResultState, type ResultState } from '../practice/flow'
import { presetMaterial, words } from '../practice/material'
import './KidPractice.css'

const root = PATHS.kidHome + '/practice'
const notice = root + '/notice'
const finished = root + '/finished'
const capture = {
  practice: PATHS.kidHome,
  recording: root + '/recording',
  result: root + '/result',
  stopped: root + '/stopped',
}
const selection = ['gungmul', 'uyu', 'ap']
  .flatMap((id) => words.filter((word) => word.id === id))
const wordPath = (id: string) => root + '/word/' + id

export function KidHome() {
  const { deviceLearnerId } = useRole()
  return (
    <section className="kip kip--home">
      <div>
        <div className="kip__hello">
          <Mascot size={105} label="" />
          <div><h1>오늘의 연습</h1><p>한 단어씩 해 봐요. 틀려도 괜찮아요.</p></div>
        </div>
        <ol className="kip__list">
          {selection.map((word, i) => (
            <li className="kip__lesson" key={word.id}>
              <span className="kip__number" aria-hidden="true">{i + 1}</span>
              <div><span className="kip__tag">단어 연습</span><h2>{word.text}</h2></div>
              <Link className="kip__action kip__action--primary" to={wordPath(word.id)} aria-label={word.text + ' 시작'}>시작</Link>
            </li>
          ))}
        </ol>
        <Link className="kip__action" to={notice}>카메라와 마이크 안내</Link>
      </div>
      <aside className="kip__stickers">
        <h2>칭찬 스티커판</h2>
        {deviceLearnerId ? <StickerBoard key={deviceLearnerId} learnerId={deviceLearnerId} /> : <p>아이 연습 기기를 연결하면 스티커를 모을 수 있어요.</p>}
      </aside>
    </section>
  )
}

export function KidNotice() {
  return (
    <section className="kip kip--notice">
      <h1>영상과 소리는 이렇게 써요</h1>
      <p>말하기 연습을 할 때 카메라와 마이크를 함께 켜요.</p>
      <div className="kip__columns">
        <section className="kip__panel"><h2>카메라 영상</h2><p>입 모양을 화면에서 볼 수 있어요. 영상은 이 기기 안에서만 처리하고 서버에 보내지 않아요.</p></section>
        <section className="kip__panel"><h2>마이크 소리</h2><p>이 기기에서 소리를 분석해요. 보호자가 음성 검토에 동의하면 연습 녹음도 보내서 담당 치료사가 들을 수 있어요.</p></section>
      </div>
      <Link className="kip__action kip__action--primary" to={PATHS.kidHome}>알겠어요, 단어 고르기</Link>
    </section>
  )
}

export function KidGuide() {
  const { word: id } = useParams()
  const word = selection.find((item) => item.id === id)
  const navigate = useNavigate()
  if (!word) return <Navigate to={PATHS.kidHome} replace />
  const content = presetMaterial(word)
  return (
    <section className="kip">
      <header className="kip__guide-head">
        <div><span className="kip__tag">단어 연습</span><h1>{word.text}</h1><p>먼저 입 모양을 보고, 따라 말해 봐요.</p></div>
        <Link className="kip__action" to={PATHS.kidHome}>단어 바꾸기</Link>
      </header>
      <div className="kip__columns">
        <section className="kip__panel" aria-label="입 모양 따라 하기">
          <h2>① 입 모양 따라 하기</h2>
          <GuideCard content={content} cutGuidePath={wordPath(word.id) + '/guide'} />
        </section>
        <section className="kip__panel kip__say">
          <h2>② 소리 내기</h2>
          <p>‘{word.text}’ 하고 말해 봐요.</p>
          <div className="kip__prompt">
            <Mascot size={104} label="" />
            <p>카메라와 마이크가 같이 켜져요.</p>
            <button type="button" className="kip__action kip__action--primary" onClick={() => navigate(capture.recording, { state: { draft: { catalogKey: word.id }, startKey: crypto.randomUUID() } })}>말하기 시작</button>
          </div>
        </section>
      </div>
      <Link className="kip__action" to={notice}>영상·음성 설명 보기</Link>
    </section>
  )
}

export function KidMouthGuide() {
  const { word: id } = useParams()
  const word = selection.find((item) => item.id === id)
  if (!word) return <Navigate to={PATHS.kidHome} replace />
  return (
    <div className="oral-page">
      <ArticulationGuide key={word.id} content={presetMaterial(word)} returnTo={wordPath(word.id)} />
    </div>
  )
}

export function KidRecording() {
  return <div className="kip kip--record"><RecordingPage paths={capture} /></div>
}

export function KidResult() {
  const { state } = useLocation()
  const result = readResultState(state)
  if (!result) return <Navigate to={PATHS.kidHome} replace />
  return <Result key={JSON.stringify([result.sessionId, result.attempt.id])} result={result} />
}

function Result({ result: { sessionId, attempt, word, reviewAudioFailed } }: { result: ResultState }) {
  const navigate = useNavigate()
  const completeKey = useRef<string | null>(null)
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  async function finishPractice() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError(false)
    try {
      const { session, etag } = await getPracticeSession(sessionId)
      if (session.id !== sessionId) throw new Error('Session mismatch')
      if (session.status !== 'completed') {
        if (session.status !== 'in_progress' || !etag) throw new Error('Session unavailable')
        completeKey.current ??= crypto.randomUUID()
        const updated = await completePracticeSession(sessionId, etag, completeKey.current)
        if (updated.id !== sessionId || updated.status !== 'completed') throw new Error('Completion unconfirmed')
      }
      navigate(finished, { replace: true, state: { sessionId, attemptId: attempt.id } })
    } catch {
      setError(true)
      setBusy(false)
      running.current = false
    }
  }

  return (
    <section className="kip kip--status">
      <Mascot mood="think" size={130} label="" />
      <p className="kip__tag">{attempt.ordinal}번째 시도</p>
      <h1>{word.practiceText}</h1>
      <div className="kip__panel" inert={busy}>
        <ChildResult sessionId={sessionId} attemptId={attempt.id} onRecordAgain={() => navigate(capture.recording, { replace: true, state: { sessionId } })} />
      </div>
      <p>한 번 더 말해도, 여기서 마쳐도 괜찮아요.</p>
      {reviewAudioFailed && <p role="status">연습 결과는 저장했어요. 치료사용 녹음은 전송을 확인하지 못했어요.</p>}
      {error && <p role="alert">연습 완료를 확인하지 못했어요. 다시 눌러 주세요.</p>}
      <button type="button" disabled={busy} className="kip__action kip__action--primary" onClick={finishPractice}>{busy ? '마치는 중…' : '연습 마치기'}</button>
    </section>
  )
}

export function KidFinished() {
  const { deviceLearnerId } = useRole()
  const { state } = useLocation()
  if (typeof state?.sessionId !== 'string' || !state.sessionId || typeof state?.attemptId !== 'string' || !state.attemptId)
    return <Navigate to={PATHS.kidHome} replace />
  return (
    <section className="kip kip--status">
      <div className="kip__celebrate"><Mascot mood="cheer" size={156} label="" /></div>
      <p className="kip__tag">연습 완료</p>
      <h1>끝까지 연습했어요!</h1>
      <p>여기까지 해낸 것만으로도 잘했어요.</p>
      {deviceLearnerId && <StickerBoard key={deviceLearnerId} learnerId={deviceLearnerId} sessionId={state.sessionId} />}
      <Link className="kip__action kip__action--primary" to={PATHS.kidHome} replace>오늘의 연습으로</Link>
    </section>
  )
}

export function KidStopped() {
  return (
    <section className="kip kip--status">
      <Mascot mood="happy" size={112} label="" />
      <h1>쉬었다 해도 괜찮아요</h1>
      <Link className="kip__action kip__action--primary" to={PATHS.kidHome} replace>오늘의 연습으로</Link>
    </section>
  )
}
