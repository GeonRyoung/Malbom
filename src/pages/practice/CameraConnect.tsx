import { useState } from 'react'
import { Modal } from '../../components/Modal'
import { Button } from '../../components/Button'
import cameraIcon from '../../assets/icons/camera.svg'
import './CameraConnect.css'

export function CameraConnect({
  onConnect,
  busy,
  microphone = false,
}: {
  onConnect: () => void
  busy: boolean
  microphone?: boolean
}) {
  const [confirm, setConfirm] = useState(false)
  return (
    <div className="camera-connect">
      <svg
        className="camera-connect__portrait"
        viewBox="0 0 320 300"
        aria-hidden="true"
        focusable="false"
      >
        <path
          fill="#334361"
          d="M126 172 Q131 204 118 214 C108 225 64 230 43 245 Q21 261 14 300 H306 Q299 261 277 245 C256 230 212 225 202 214 Q189 203 194 172Z"
        />
        <path fill="#465778" d="M132 177 L188 177 L189 200 Q178 216 160 219 Q142 216 131 200Z" />
        <path
          fill="#556685"
          d="M103 109 C100 59 121 26 160 26 C200 26 220 59 217 109 C228 100 227 124 220 133 L213 137 C211 158 196 179 176 192 Q160 204 144 192 C124 180 110 158 107 137 L100 133 C93 123 92 101 103 109Z"
        />
        <path
          fill="none"
          stroke="#405272"
          strokeWidth="2.5"
          strokeLinecap="round"
          d="M121 101 Q131 97 140 101 M180 101 Q189 97 199 101 M160 108 L156 128 Q159 132 165 129 M146 153 Q160 157 174 153"
        />
        <ellipse
          cx="160"
          cy="154"
          rx="26"
          ry="12"
          fill="none"
          stroke="#f2c868"
          strokeWidth="2"
          strokeDasharray="4 4"
        />
      </svg>
      <button
        className="camera-connect__button"
        type="button"
        disabled={busy}
        onClick={() => setConfirm(true)}
      >
        <img src={cameraIcon} alt="" />
        {busy ? '연결 중…' : '카메라 연결'}
      </button>
      <Modal
        open={confirm}
        onClose={() => setConfirm(false)}
        icon={cameraIcon}
        title="카메라를 연결하시겠습니까?"
        description={
          microphone
            ? '입모양과 음성을 녹음할 수 있도록 카메라와 마이크 사용을 허용해 주세요. 녹음은 시작 버튼을 누르면 시작돼요.'
            : '내 입모양을 미리 보려면 카메라 사용을 허용해 주세요.'
        }
        actions={
          <>
            <Button
              onClick={() => {
                setConfirm(false)
                onConnect()
              }}
            >
              연결하기
            </Button>
            <Button variant="secondary" onClick={() => setConfirm(false)}>
              취소
            </Button>
          </>
        }
      />
    </div>
  )
}
