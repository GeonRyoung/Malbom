import happy from '../assets/kid/mascot-happy.svg'
import think from '../assets/kid/mascot-think.svg'
import cheer from '../assets/kid/mascot-cheer.svg'
import oops from '../assets/kid/mascot-oops.svg'
import './Mascot.css'

export type MascotMood = 'happy' | 'think' | 'cheer' | 'oops'

const images: Record<MascotMood, string> = { happy, think, cheer, oops }

const defaultLabels: Record<MascotMood, string> = {
  happy: '웃고 있는 말봄이',
  think: '궁금해하는 말봄이',
  cheer: '기뻐하는 말봄이',
  oops: '아쉬워하는 말봄이',
}

interface MascotProps {
  /** happy 기본 · think 생각·질문 · cheer 칭찬·성공 · oops 아쉬움(틀려도 괜찮아요) */
  mood?: MascotMood
  /** 가로·세로 크기(px). 기본 200 — Figma 말봄이 기본 크기입니다. */
  size?: number
  /** 스크린리더용 설명. 장식으로만 쓰면 빈 문자열을 넘깁니다. 기본은 표정 설명입니다. */
  label?: string
  className?: string
}

/**
 * 아이 화면의 마스코트 "말봄이"(Figma Mascot). 정사각형 칸 안에 그리고, 잎·그림자는 칸 밖으로 조금 나옵니다.
 * 표정(mood)을 글자 없이 시각으로 전달하므로, 의미가 있는 자리에서는 label을 함께 둡니다.
 */
export function Mascot({ mood = 'happy', size = 200, label, className }: MascotProps) {
  const alt = label ?? defaultLabels[mood]
  return (
    <span
      className={['mascot', className].filter(Boolean).join(' ')}
      style={{ width: size, height: size }}
    >
      <img src={images[mood]} alt={alt} />
    </span>
  )
}
