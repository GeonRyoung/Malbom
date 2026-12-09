export function cameraMessage(error: unknown) {
  switch (error instanceof DOMException ? error.name : '') {
    case 'NotAllowedError':
    case 'SecurityError':
      return '주소창의 사이트 설정에서 카메라를 허용한 뒤 다시 연결해 주세요.'
    case 'NotFoundError':
      return '카메라를 찾을 수 없어요. 연결 상태를 확인해 주세요.'
    case 'NotReadableError':
      return '카메라를 열 수 없어요. 다른 앱에서 사용 중인지 확인해 주세요.'
    default:
      return '카메라 연결이 끊겼어요. 다시 연결해 주세요.'
  }
}
