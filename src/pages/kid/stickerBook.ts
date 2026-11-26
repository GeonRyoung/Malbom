import type { StickerKind } from '../../components/Sticker.tsx'

/** 스티커북의 선물 그림은 5×4 조각 20개로 나뉩니다(시안 19: 조각 하나가 128×105). */
export const PIECES = 20
export const PIECE_COLUMNS = 5
export const PIECE_WIDTH = 128
export const PIECE_HEIGHT = 105

/**
 * 스티커를 받을 때 조각이 드러나는 차례. 앞의 12개는 시안 19(12/20)에서 이미 드러난 조각이고,
 * 뒤의 8개는 아직 덮개가 남은 조각입니다. 조각 번호는 `줄 × 5 + 칸`입니다.
 */
export const REVEAL_ORDER = [0, 1, 3, 4, 6, 7, 9, 10, 12, 14, 15, 18, 2, 5, 8, 11, 13, 16, 17, 19]

/** 받은 스티커 수로 드러난 조각 수. 목표 수가 없으면 0입니다. */
export function revealedCount(earned: number, required: number): number {
  if (required <= 0) return 0
  return Math.floor((Math.min(Math.max(earned, 0), required) / required) * PIECES)
}

/** 아직 덮개가 남은 조각 번호들 */
export function coveredPieces(earned: number, required: number): number[] {
  return REVEAL_ORDER.slice(revealedCount(earned, required))
}

/** 스티커를 다 모았는지(목표가 정해져 있고 필요한 수 이상 받음) */
export function isAchieved(board: {
  activeGoal: string | null
  earned: number | null
  required: number | null
}): boolean {
  return (
    board.activeGoal !== null &&
    board.required !== null &&
    board.required > 0 &&
    (board.earned ?? 0) >= board.required
  )
}

export const STICKER_KINDS: StickerKind[] = ['star', 'heart', 'sun', 'leaf']

/** 받은 순서로 본 n번째 스티커의 모양. 서버가 모양을 주지 않아 순서대로 돌려 씁니다. */
export function stickerKind(index: number): StickerKind {
  return STICKER_KINDS[index % STICKER_KINDS.length]
}

/** 18의 진행 줄(8칸)에서 채워진 칸 수. 8장을 모을 때마다 새 줄로 넘어갑니다. */
export function rowFilled(earned: number, slots = 8): number {
  if (earned <= 0) return 0
  return earned % slots === 0 ? slots : earned % slots
}
