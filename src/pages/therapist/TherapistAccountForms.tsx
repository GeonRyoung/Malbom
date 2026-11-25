import type { ReactNode } from 'react'
import { useAuth } from '../../auth/useAuth.ts'
import { PATHS } from '../../routes/paths.ts'
import { avatarInitial } from '../../utils/user.ts'
import { AccountDeletePage } from '../AccountDeletePage.tsx'
import { AccountPasswordPage } from '../AccountPasswordPage.tsx'
import { AccountProfilePage } from '../AccountProfilePage.tsx'
import './TherapistAccount.css'

/** 폼 카드 + 오른쪽 안내 카드. 시안 58·59의 두 칸 구성입니다. */
function Frame({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="tacct tacct--form">
      <div className="tacct__form">{children}</div>
      {aside && <aside className="tacct__aside">{aside}</aside>}
    </div>
  )
}

/**
 * Figma 58 · 프로필 수정(치료사 화면). 계정 API에는 표시 이름만 있어서, 연락처·자격·자격 번호·소개 한 줄은 만들지 않았습니다(#3).
 * 오른쪽에는 바꾼 이름이 보호자에게 어떻게 보이는지 예시를 보여 줍니다.
 */
export function TherapistProfilePage() {
  const { user } = useAuth()
  return (
    <Frame
      aside={
        <>
          <h2 className="tacct__aside-title">보호자에게 이렇게 보여요</h2>
          <p className="tacct__hint">피드백을 받을 때 보호자 앱에 나오는 이름이에요. (예시)</p>
          <div className="tacct__preview">
            <p className="tacct__preview-from">
              <span className="tacct__avatar tacct__avatar--small" aria-hidden="true">
                {avatarInitial(user?.displayName ?? '')}
              </span>
              {user?.displayName} 치료사
            </p>
            <p className="tacct__preview-text">
              “입술을 앞으로 모으는 게 좋아졌어요. 집에서는 거울 앞에서 입술 모양만 같이 봐 주세요.”
            </p>
          </div>
        </>
      }
    >
      <AccountProfilePage
        accountPath={PATHS.therapistAccount}
        lead="보호자에게 보이는 이름이에요. 이메일과 소속 기관은 여기서 바꿀 수 없어요."
      />
    </Frame>
  )
}

/** Figma 59 · 비밀번호 변경(치료사 화면). 새 비밀번호 규칙은 백엔드(15자 이상)를 따릅니다. */
export function TherapistPasswordPage() {
  return (
    <Frame
      aside={
        <>
          <h2 className="tacct__aside-title">알아두세요</h2>
          <ul className="tacct__list">
            <li>새 비밀번호는 15자 이상으로 정해요.</li>
            <li>현재 비밀번호와 달라야 해요.</li>
            <li>비밀번호를 잊었다면 로그인 화면에서 “비밀번호 찾기”를 눌러 주세요.</li>
            <li>말봄 직원은 비밀번호를 물어보지 않아요.</li>
          </ul>
        </>
      }
    >
      <AccountPasswordPage accountPath={PATHS.therapistAccount} />
    </Frame>
  )
}

/** 계정 삭제 확인(치료사 화면). 시안 57의 "계정 삭제 요청"이 이어지는 화면으로, 확인 방식은 기존 계정 삭제와 같습니다. */
export function TherapistDeletePage() {
  return (
    <Frame>
      <AccountDeletePage accountPath={PATHS.therapistAccount} />
    </Frame>
  )
}
