import { useEffect, useState } from 'react'

/** granted: 허용됨 · denied: 막혀 있음 · prompt: 처음 쓸 때 물어봄 · unknown: 이 브라우저에서는 미리 알 수 없음 */
export type PermissionLabel = 'granted' | 'denied' | 'prompt' | 'unknown'

/** 카메라·마이크 사용 권한을 미리 읽습니다. 읽지 못하는 브라우저(예: 일부 Safari)에서는 unknown입니다. */
export function usePermissionState(name: 'camera' | 'microphone'): PermissionLabel {
  const [state, setState] = useState<PermissionLabel>('unknown')

  useEffect(() => {
    let status: PermissionStatus | null = null
    let alive = true
    const read = () => {
      if (alive && status) setState(status.state)
    }
    navigator.permissions
      ?.query({ name: name as PermissionName })
      .then((result) => {
        if (!alive) return
        status = result
        read()
        result.addEventListener('change', read)
      })
      .catch(() => undefined)
    return () => {
      alive = false
      status?.removeEventListener('change', read)
    }
  }, [name])

  return state
}
