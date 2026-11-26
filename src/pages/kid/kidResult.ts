import {
  comparisonRows,
  type ComparisonRow,
  type SoundEdit,
} from '../../practice/syllableComparison.ts'
import { kidMovement } from './kidNotes.ts'

/**
 * 아이패드 결과 화면(시안 16·17·26·27)이 어떤 모양으로 보여 줄지 정합니다.
 * 서버의 분석 결과(assessment)에서 입력 품질, 판단 가능 여부, 목표와 다르게 들린 소리를 읽어 오고,
 * 맞다·틀리다를 단정하지 않는 말로 바꿔 줍니다. 값이 없으면 단정하지 않고 "알 수 없음"으로 둡니다.
 */

/** 서버가 알려 주는 입력(녹음) 품질 문제. 앱이 `qualitySignals`를 보낼 때만 채워집니다. */
export type QualityFlag = 'mouth_occluded' | 'noise_detected' | 'audio_clipped' | 'signal_missing'

const QUALITY_FLAGS: readonly string[] = [
  'mouth_occluded',
  'noise_detected',
  'audio_clipped',
  'signal_missing',
]

/** 입술·소리 한쪽 판단: 맞음 · 다름 · 알 수 없음(판단이 없거나 판단하기 어려움) */
export type ChannelState = 'ok' | 'differs' | 'unknown'

export interface ResultLetter {
  text: string
  /** 이 글자의 소리가 목표와 다르게 들렸는지 */
  different: boolean
}

/** 26 다시 녹음해요에서 보여 주는 점검 한 칸 */
export interface QualityCheck {
  id: 'sound' | 'mouth' | 'video'
  label: string
  text: string
  ok: boolean
}

interface ResultBase {
  letters: ResultLetter[]
  /** 목표 발음(소리 나는 대로) */
  target: string
  /** 내 소리(인식된 소리) */
  heard: string
  /** 다르게 들린 첫 글자의 자리. 아바타가 그 글자를 먼저 보여 줍니다. */
  focus: number
}

export type KidResultView =
  /** 분석 자료가 없어서 서버가 준 안내 카드만 보여 줍니다. */
  | { kind: 'plain' }
  /** 26: 입력 품질 때문에 판단하지 못했어요 */
  | { kind: 'retake'; checks: QualityCheck[] }
  /** 27: 맞다·틀리다를 말하지 않고, 선생님이 볼 수 있게 표시해요 */
  | { kind: 'unclear'; noExplanation: boolean }
  /** 모두 목표에 가깝게 들렸어요 */
  | ({ kind: 'great' } & ResultBase)
  /** 16(입술부터) · 17(혀·숨) */
  | ({
      kind: 'result'
      stage: 'lips' | 'sound'
      lips: ChannelState
      sound: ChannelState
      /** 다르게 들린 첫 소리가 든 글자 */
      syllable: string
      lipText: string
      soundText: string
      /** 17의 옆모습 그림 위에 붙이는 한 줄(혀 쓰는 법) */
      callout: string
    } & ResultBase)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

const VOWELS = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'
const isSyllable = (char: string) => char >= '가' && char <= '힣'

/** 한 글자의 모음 자모(없으면 글자 그대로) */
function vowelOf(char: string): string {
  if (!isSyllable(char)) return char
  return VOWELS[Math.floor(((char.charCodeAt(0) - 0xac00) % 588) / 28)]
}

/** 서버의 입술 또는 소리 판단 한쪽을 읽습니다. 판단이 없거나 모두 "판단하기 어려워요"면 알 수 없음입니다. */
function channelState(value: unknown): ChannelState {
  if (!isRecord(value) || !Array.isArray(value.phones)) return 'unknown'
  const scored = value.phones.filter(
    (phone) =>
      isRecord(phone) && Boolean(phone.targetPhoneId) && phone.decision !== 'difficult_to_assess',
  )
  if (scored.length === 0) return 'unknown'
  return scored.every((phone) => isRecord(phone) && phone.decision === 'match') ? 'ok' : 'differs'
}

function readFlags(assessment: Record<string, unknown>): QualityFlag[] {
  const flags = assessment.qualityFlags
  return Array.isArray(flags)
    ? flags.filter((flag): flag is QualityFlag => QUALITY_FLAGS.includes(String(flag)))
    : []
}

/** 26의 점검 세 칸: 소리·입·영상. 서버가 알려 준 문제만 "문제 있음"으로 표시합니다. */
export function qualityChecks(flags: QualityFlag[]): QualityCheck[] {
  const loud = flags.includes('noise_detected')
  const clipped = flags.includes('audio_clipped')
  const mouth = flags.includes('mouth_occluded')
  const missing = flags.includes('signal_missing')
  return [
    {
      id: 'sound',
      label: '소리',
      ok: !loud && !clipped,
      text: loud ? '주변 소리가 커요' : clipped ? '소리가 너무 커요' : '소리가 잘 들어왔어요',
    },
    {
      id: 'mouth',
      label: '입',
      ok: !mouth,
      text: mouth ? '입이 안 보여요' : '입이 잘 보여요',
    },
    {
      id: 'video',
      label: '영상',
      ok: !missing,
      text: missing ? '영상이 잘 안 들어왔어요' : '잘 보여요',
    },
  ]
}

/** 소리 하나가 다르게 들린 것을 아이가 읽기 쉬운 한 문장으로 */
function editSentence(edit: SoundEdit): string {
  const particle = edit.role === 'vowel' ? '가' : '이'
  const target = `${edit.role === 'final' ? '받침 ' : ''}[${edit.target ?? ''}]`
  if (edit.kind === 'substitution') return `${target}${particle} [${edit.observed}] 같았어요`
  if (edit.kind === 'deletion') return `${target}${particle} 안 들렸어요`
  return `[${edit.observed}] 소리가 더 들렸어요`
}

const LIP_CONSONANTS = 'ㅂㅃㅍㅁ'

/** 다르게 들린 글자에서 입술로 할 일. 입술소리면 그 소리, 아니면 글자의 모음을 따릅니다. */
function lipGuide(row: ComparisonRow): string {
  const lip = row.edits.find((edit) => edit.target && LIP_CONSONANTS.includes(edit.target))?.target
  return kidMovement(lip ?? vowelOf(row.target))
}

/** 다르게 들린 글자에서 혀·숨으로 할 일. 혀를 쓰는 자음이 있으면 그 소리를, 없으면 입술 안내를 따릅니다. */
function tongueGuide(row: ComparisonRow): string {
  const tongue = row.edits.find(
    (edit) => edit.role !== 'vowel' && edit.target && !LIP_CONSONANTS.includes(edit.target),
  )?.target
  return tongue ? kidMovement(tongue) : lipGuide(row)
}

function toLetters(text: string, targets: ComparisonRow[], aligned: boolean): ResultLetter[] {
  const chars = [...text]
  let next = 0
  return chars.map((char) => ({
    text: char,
    different: aligned && isSyllable(char) ? targets[next++].different : false,
  }))
}

/**
 * 분석 결과로 결과 화면의 모양을 정합니다.
 * - 입력 품질 문제(decisionReason 또는 qualityFlags)가 있으면 다시 녹음하게 합니다(26).
 * - 서버가 판단하기 어렵다고 했거나 소리를 비교하지 못했으면 맞다·틀리다를 말하지 않습니다(27).
 * - 다르게 들린 소리가 있으면 입술부터 알려 줍니다(16). 입술이 맞다고 판단됐을 때만 혀·숨으로 넘어갑니다(17).
 */
export function kidResultView(assessment: unknown, practiceText: string): KidResultView {
  if (!isRecord(assessment)) return { kind: 'plain' }
  const flags = readFlags(assessment)
  if (assessment.decisionReason === 'input_quality' || flags.length > 0) {
    return { kind: 'retake', checks: qualityChecks(flags) }
  }
  const rows = comparisonRows(assessment)
  if (assessment.decision === 'difficult_to_assess' || !rows) {
    const evidence = assessment.evidence
    return { kind: 'unclear', noExplanation: !Array.isArray(evidence) || evidence.length === 0 }
  }

  const targets = rows.filter((row) => row.target)
  // 글자 수와 목표 음절 수가 같을 때만 글자마다 다름을 표시합니다(수가 다르면 어느 글자인지 알 수 없습니다).
  const aligned = [...practiceText].filter(isSyllable).length === targets.length
  const firstDifferent = targets.findIndex((row) => row.different)
  const base: ResultBase = {
    letters: toLetters(practiceText, targets, aligned),
    target: targets.map((row) => row.target).join(''),
    heard: rows.map((row) => row.observed.split(' · ').join('')).join('') || '—',
    focus: aligned ? Math.max(0, firstDifferent) : 0,
  }
  if (!rows.some((row) => row.different)) return { kind: 'great', ...base }

  const lips = channelState(assessment.lipDecision)
  const sound = channelState(assessment.soundDecision)
  const stage = lips === 'ok' ? 'sound' : 'lips'
  // 다르게 들린 첫 묶음(글자에 닿지 않는 끼어든 소리뿐이면 그 묶음)
  const row = targets[firstDifferent] ?? rows.find((item) => item.different) ?? rows[0]
  const sentences = rows
    .flatMap((item) => item.edits)
    .slice(0, 2)
    .map(editSentence)
  const soundText = sentences.length > 0 ? `${sentences.join('. ')}.` : '소리가 조금 달랐어요.'
  const guide = lipGuide(row)
  return {
    kind: 'result',
    stage,
    lips,
    sound,
    syllable: row.target || '',
    lipText:
      lips === 'ok' ? '입술이 좋아졌어요! 그대로 해 봐요.' : `“${row.target}” 소리는 ${guide}.`,
    soundText:
      stage === 'sound'
        ? `${soundText} ${tongueGuide(row)}.`
        : `${soundText} 입술부터 하고 다시 해 봐요.`,
    callout: tongueGuide(row),
    ...base,
  }
}
