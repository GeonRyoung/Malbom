import { Card } from '../components/Card.tsx'
import { ButtonLink } from '../components/Button.tsx'
import { PATHS } from '../routes/paths.ts'
import './SamplePage.css'

/**
 * 샘플 체험 시작 화면. 헤더의 "샘플로 체험"으로 들어옵니다(로그인 필요).
 * 지금까지 구현한 연습 흐름(단어 고르기 → 입모양 가이드 → 녹음 → 분석 → 결과)을 그대로 체험할 수 있습니다.
 */
export function SamplePage() {
  return (
    <section className="sample">
      <header className="sample__head">
        <h1>샘플로 체험</h1>
        <p>말봄의 발음 연습을 직접 해 볼 수 있어요.</p>
      </header>

      <Card className="sample__card" radius="md" padding="24px">
        <h2>발음 연습 체험</h2>
        <p>단어를 고르고, 입모양 가이드를 본 뒤 녹음하면 소리와 입모양 결과를 확인할 수 있어요.</p>
        <ButtonLink to={PATHS.practice}>연습 시작하기</ButtonLink>
      </Card>

      <p className="sample__notice">
        체험 화면의 결과는 참고용이며, 의료기기가 아니므로 진단·치료에 사용할 수 없어요.
        기관·치료사·보호자 화면은 준비 중이에요.
      </p>
    </section>
  )
}
