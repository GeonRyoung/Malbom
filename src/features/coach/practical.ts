// This is a local build opt-in, never a substitute for grant authorization.
export const practicalPilot = () => import.meta.env.VITE_CAREGIVER_PRACTICAL === 'true' &&
  ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
export type PracticalReply = {status: 'practical_clarify'; message: string} | {
  status: 'practical_model'; message: string; target: string; pronunciations: string[];
  priorPronunciationRef?: string; reportedVariantAccepted: string | null; citation: {sourceId: string; label: string; url: string; version: string}
}
const object = (v: unknown): v is Record<string,unknown> => typeof v === 'object' && v !== null
const word = (v: unknown): v is string => typeof v === 'string' && /^[가-힣]{1,12}$/.test(v)
const priorRef = (v: unknown): v is string => typeof v === 'string' && /^[0-4][.][0-9]{1,11}[.][0-9a-f]{32}$/.test(v)
export const needsPronunciationRef = (q: string) =>
  /(?:^| )(?:그|첫 번째|두 번째|앞에 나온|뒤에 나온) (?:발음|소리)(?:으로|로) /.test(q.normalize('NFC'))
export function practicalReply(v: unknown): v is PracticalReply {
  if (!object(v) || typeof v.message !== 'string' || !v.message.trim() || v.message.length > 300 || /[\u0000-\u001f\u007f]/.test(v.message)) return false
  if (v.status === 'practical_clarify') return v.message === '어느 발음을 들려주고 싶으세요? 공유된 낱말의 표준 발음을 다시 확인해 주세요.' || v.message === '어떤 낱말을 들려주고 싶으세요? 치료사가 공유한 연습 낱말 하나를 확인해 주세요.'
  const c = v.citation, p = v.pronunciations
  if (v.status !== 'practical_model' || !word(v.target) || !Array.isArray(p) || p.length < 1 || p.length > 2 || !p.every(word) || (v.reportedVariantAccepted !== null && (!word(v.reportedVariantAccepted) || !p.includes(v.reportedVariantAccepted))) || !object(c)) return false
  return (v.priorPronunciationRef === undefined || (p.length === 2 && priorRef(v.priorPronunciationRef))) && typeof c.sourceId === 'string' && /^SPR(13|14|17|23|30)$/.test(c.sourceId) &&
    c.label === '국립국어원 표준 발음법 제'+c.sourceId.slice(3)+'항' &&
    c.version === 'nikl-practical-2026-11-25-v1' && c.url === 'https://www.korean.go.kr/kornorms/regltn/regltnView.do?regltn_code=0002'
}
