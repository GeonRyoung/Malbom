import './Sticker.css'

export type StickerKind = 'star' | 'heart' | 'sun' | 'leaf' | 'empty'
export type StickerSize = 'XS' | 'S' | 'M' | 'XL'

const files = import.meta.glob<string>('../assets/kid/sticker-*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
})

/** Figma Sticker 크기: XS 44 · S 56 · M 70 · XL 240 */
const pixels: Record<StickerSize, number> = { XS: 44, S: 56, M: 70, XL: 240 }

/** 스티커가 뜻하는 칭찬. 스티커 그림만으로는 뜻을 알 수 없어서 스크린리더에도 이 글을 읽어 줍니다. */
const meanings: Record<StickerKind, string> = {
  star: '잘했어요 스티커',
  heart: '끝까지 했어요 스티커',
  sun: '매일매일 스티커',
  leaf: '새 소리 스티커',
  empty: '아직 받지 못한 스티커 칸',
}

interface StickerProps {
  /** star 잘했어요 · heart 끝까지 했어요 · sun 매일매일 · leaf 새 소리 · empty 빈 칸 */
  kind?: StickerKind
  size?: StickerSize
  /** 스크린리더용 설명. 장식으로만 쓰면 빈 문자열을 넘깁니다. 기본은 스티커 뜻입니다. */
  label?: string
  className?: string
}

/** 아이에게 주는 칭찬 스티커(Figma Sticker). 색과 그림이 함께 달라서 색만으로 구분하지 않습니다. */
export function Sticker({ kind = 'star', size = 'XS', label, className }: StickerProps) {
  const px = pixels[size]
  const src = files[`../assets/kid/sticker-${kind}-${size.toLowerCase()}.svg`]
  return (
    <img
      className={['sticker', className].filter(Boolean).join(' ')}
      src={src}
      width={px}
      height={px}
      alt={label ?? meanings[kind]}
    />
  )
}
