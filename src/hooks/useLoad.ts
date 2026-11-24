import { useCallback, useEffect, useState } from 'react'

export type Load<T> =
  { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error'; error: unknown }

/**
 * 화면이 열릴 때(그리고 deps가 바뀔 때) 서버에서 값을 불러옵니다. 화면을 떠나거나 deps가 바뀌면 진행 중인 요청을 취소합니다.
 * reload로 다시 불러올 수 있습니다.
 */
export function useLoad<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  deps: readonly unknown[],
): { load: Load<T>; reload: () => void } {
  const [load, setLoad] = useState<Load<T>>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setLoad({ status: 'loading' })
    fetcher(controller.signal)
      .then((data) => setLoad({ status: 'ready', data }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setLoad({ status: 'error', error })
      })
    return () => controller.abort()
    // fetcher는 호출하는 쪽에서 deps로 관리합니다.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [...deps, attempt])

  const reload = useCallback(() => setAttempt((count) => count + 1), [])
  return { load, reload }
}
