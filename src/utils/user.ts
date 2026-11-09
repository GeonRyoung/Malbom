/** 표시 이름의 첫 글자(아바타용). 한글처럼 두 글자로 세어지는 문자도 한 글자로 셉니다. */
export function avatarInitial(displayName: string): string {
  return [...displayName.trim()][0] ?? ''
}
