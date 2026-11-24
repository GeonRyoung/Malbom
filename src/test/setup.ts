import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// 조회에 실패하면 화면 전체 HTML(이미지 데이터 포함)이 쏟아져 읽기 어려워서 메시지만 남긴다.
configure({ getElementError: (message) => new Error(message ?? '요소를 찾지 못했어요.') })

// 입모양 가이드가 계산을 맡기는 Web Worker. 테스트 환경(jsdom)에는 없어서 아무것도 하지 않는 대역을 둔다.
class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  postMessage() {}
  terminate() {}
}
globalThis.Worker = FakeWorker as unknown as typeof Worker

// jsdom의 <dialog>에는 showModal·close가 없어서 열림 상태(open 속성)만 흉내 낸다.
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open')
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})
