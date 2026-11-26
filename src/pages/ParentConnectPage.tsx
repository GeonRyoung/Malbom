import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import {
  approvePair,
  consentLabels,
  getConsent,
  getDevice,
  saveConsent,
  type Choices,
} from '../api/familyConnection'
import { Button } from '../components/Button'
import { PronunciationQuestion } from '../features/coach/PronunciationQuestion'
import { Checkbox } from '../components/Checkbox'
import { TextField } from '../components/TextField'
import { useRole } from '../roles/useRole'
import { mobilePreview } from './parent/MobilePage'
import { PATHS } from '../routes/paths'
import './Connection.css'

export function ParentConnectPage() {
  const learner = useRole().context?.familyLearners[0]
  return learner ? (
    <Connection key={learner.learnerId} id={learner.learnerId} alias={learner.alias} />
  ) : (
    <p>초대받은 이메일로 가족 초대를 먼저 수락해 주세요.</p>
  )
}

function Connection({ id, alias }: { id: string; alias: string }) {
  const [choices, setChoices] = useState<Choices>({})
  const [step, setStep] = useState<'loading' | 'consent' | 'who' | 'code' | 'approved'>('loading')
  const [device, setDevice] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    setError('')
    Promise.all([getConsent(id, ctrl.signal), getDevice(id, ctrl.signal)])
      .then(([cons, link]) => {
        if (ctrl.signal.aborted) return
        setChoices(cons.choices)
        setDevice(link.device?.name ?? '')
        setStep(
          cons.choices.practiceStorage &&
            cons.choices.phoneObservationTransfer &&
            cons.choices.localMediaProcessing
            ? 'code'
            : 'consent',
        )
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e.message)
      })
    return () => ctrl.abort()
  }, [id, attempt])
  async function submit() {
    setBusy(true)
    setError('')
    try {
      if (step === 'consent') {
        await saveConsent(id, choices)
        if (
          choices.practiceStorage &&
          choices.phoneObservationTransfer &&
          choices.localMediaProcessing
        )
          setStep('who')
        else {
          setDevice('')
          setError('선택을 저장했어요. 기기 연결에는 앞의 세 항목에 동의가 필요해요.')
        }
      } else {
        await approvePair(id, code)
        setStep('approved')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장하지 못했어요.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="connection">
      {step === 'loading' && (
        <>
          {error ? (
            <Button onClick={() => setAttempt(attempt + 1)}>다시 불러오기</Button>
          ) : (
            <p>연결 상태를 확인하고 있어요.</p>
          )}
        </>
      )}
      {step === 'consent' && (
        <>
          <h1>{alias}의 보호자 동의</h1>
          <p>연습할 때 사용할 정보를 선택해 주세요.</p>
          {(Object.keys(consentLabels) as (keyof Choices)[]).map((kind) => (
            <Checkbox
              key={kind}
              label={consentLabels[kind]}
              checked={!!choices[kind]}
              onChange={(e) => setChoices({ ...choices, [kind]: e.target.checked })}
            />
          ))}
          <Button disabled={busy} onClick={submit}>
            동의 선택 저장
          </Button>
        </>
      )}
      {step === 'who' && (
        <>
          <h1>누가 쓰나요?</h1>
          <p>{alias}의 보호자 동의를 저장했어요.</p>
          <Link className="btn btn--primary" to={PATHS.parentHome}>
            부모예요 · 부모 홈
          </Link>
          <Button variant="secondary" onClick={() => setStep('code')}>
            아이와 함께 기기 연결하기
          </Button>
        </>
      )}
      {step === 'code' && (
        <>
          <h1>아이 기기 연결</h1>
          <p>
            {device
              ? device + '가 이미 연결되어 있어요. 새 기기로 교체하려면 새 코드를 입력하세요.'
              : '아이 기기의 로그인 화면에서 ‘아이 기기 연결’을 누르고 6자리 코드를 받아 주세요.'}
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <TextField
              label="연결 코드"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))}
            />
            <Button type="submit" fullWidth disabled={busy || code.length !== 6}>
              기기 승인
            </Button>
          </form>
          <button onClick={() => setStep('consent')}>보호자 동의 확인</button>
        </>
      )}
      {step === 'approved' && (
        <>
          <h1>연결을 승인했어요</h1>
          <p>아이 기기에서 ‘보호자 승인 확인’을 누르면 {alias}의 기기 연결이 완료돼요.</p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <Link to={PATHS.parentHome}>부모 홈으로 가기</Link>
    </section>
  )
}
export function FamilyHome() {
  const learner = useRole().context?.familyLearners[0]
  const [device, setDevice] = useState<string | null>()
  const [error, setError] = useState('')
  useEffect(() => {
    const ctrl = new AbortController()
    if (learner)
      getDevice(learner.learnerId, ctrl.signal)
        .then((v) => setDevice(v.device?.name ?? null))
        .catch((e) => {
          if (!ctrl.signal.aborted) setError(e.message)
        })
    return () => ctrl.abort()
  }, [learner?.learnerId])
  return (
    <section className="connection">
      <h1>{learner?.alias ?? '우리 가족'}의 오늘</h1>
      {error ? (
        <p role="alert">{error}</p>
      ) : device === undefined ? (
        <p>기기 상태 확인 중…</p>
      ) : (
        <p>{device ? device + '가 연결되어 있어요.' : '아이의 연습 기기를 연결해 주세요.'}</p>
      )}
      <Link className="btn btn--primary" to={PATHS.parentConnect}>
        아이 기기 연결
      </Link>
      <Link to={PATHS.parentFeedback}>치료사 피드백 보기</Link>
      <Link to={PATHS.parentResults}>공유된 연습 결과 보기</Link>
      <PronunciationQuestion />
      {learner && <Link to={PATHS.parentStickerBoard}>칭찬 스티커판 보기</Link>}
      {mobilePreview && device && (
        <>
          <Link to={PATHS.parentStatistics}>학습 통계 보기</Link>
        </>
      )}
    </section>
  )
}
