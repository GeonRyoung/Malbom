import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'

/** 메일 링크 토큰의 상태. 토큰은 서버가 정한 URL-safe 문자열이라 모양만 가볍게 확인합니다. */
export type TokenLink =
  { status: 'none' } | { status: 'valid'; token: string } | { status: 'rejected' }

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,256}$/

function readTokenLink(hash: string): TokenLink {
  const raw = new URLSearchParams(hash.replace(/^#/, '')).get('token')
  if (raw === null) return { status: 'none' }
  return TOKEN_PATTERN.test(raw) ? { status: 'valid', token: raw } : { status: 'rejected' }
}

/**
 * 메일 링크(`/경로#token=...`)의 토큰을 주소의 # 뒤(fragment)에서 읽어 메모리(상태)로 옮기고,
 * 주소에서는 지웁니다. 토큰이 query·로그·분석 도구로 새지 않게 하기 위해서입니다.
 * 링크를 같은 탭의 주소창에 붙여 넣으면 화면을 다시 읽지 않고 # 부분만 바뀌므로 hashchange도 듣습니다.
 *
 * 두 번째 값은 서버가 토큰을 거절했을 때(만료·사용됨) 호출해 화면을 "링크 오류" 상태로 바꿉니다.
 */
export function useFragmentToken(): [TokenLink, () => void] {
  const location = useLocation()
  const [link, setLink] = useState<TokenLink>(() => readTokenLink(location.hash))

  useEffect(() => {
    // 라우터가 쓰는 history.state는 그대로 두고 # 부분만 지웁니다.
    const clearHash = () => {
      const { hash, pathname, search } = window.location
      if (hash) window.history.replaceState(window.history.state, '', pathname + search)
    }
    const onHashChange = () => {
      if (!window.location.hash) return
      setLink(readTokenLink(window.location.hash))
      clearHash()
    }

    clearHash()
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  return [link, () => setLink({ status: 'rejected' })]
}
