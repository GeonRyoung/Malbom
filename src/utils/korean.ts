/** 한글 글자의 받침(종성) 여부. 한글 음절이 아니면 받침이 없는 것으로 봅니다. */
function hasFinalConsonant(char: string): boolean {
  const code = char.charCodeAt(0) - 0xac00
  return code >= 0 && code <= 11171 && code % 28 !== 0
}

/** 이름 뒤에 "이에요/예요"를 붙입니다. 받침이 있으면 "이에요"(예: 하늘이에요), 없으면 "예요"(예: 서아예요). */
export function withCopula(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '아이예요'
  return `${trimmed}${hasFinalConsonant([...trimmed].at(-1)!) ? '이에요' : '예요'}`
}
