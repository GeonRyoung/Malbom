import { ButtonLink } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { PATHS } from '../../routes/paths.ts'

/**
 * 기관 소속이 없는 계정이 치료사 화면을 열었을 때의 안내.
 * 운영에서는 소속이 없으면 기관 코드 가입 화면으로 가서 볼 일이 없고, 개발용 역할 스위처로 치료사 화면을 미리 볼 때 나옵니다.
 */
export function NoInstitution() {
  return (
    <EmptyState
      title="소속된 기관이 없어요"
      description="기관 코드로 가입하면 이곳에서 기관의 현황을 볼 수 있어요."
      actions={<ButtonLink to={PATHS.institutionJoin}>기관 코드 입력하기</ButtonLink>}
    />
  )
}
