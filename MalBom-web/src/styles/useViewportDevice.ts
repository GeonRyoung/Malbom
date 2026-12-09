import { useEffect } from 'react'
import { setViewportDevice, type ViewportDevice } from './viewportScale.ts'

/** 이 화면이 열려 있는 동안 확대 기준을 해당 기기 크기로 바꿉니다(styles/viewportScale.ts). */
export function useViewportDevice(device: ViewportDevice) {
  useEffect(() => setViewportDevice(device), [device])
}
