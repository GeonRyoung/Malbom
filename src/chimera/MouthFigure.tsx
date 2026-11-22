import { useEffect, useRef } from 'react'
import type { Direction, MouthFrame } from './lesson'
import type { Vec } from './types'

type Context = CanvasRenderingContext2D
function gradient(c: Context, top: number, bottom: number, ...colors: string[]) {
  const fill = c.createLinearGradient(0, top, 0, bottom)
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color))
  return fill
}
function fill(c: Context, d: string, color: string | CanvasGradient) {
  c.fillStyle = color
  c.fill(new Path2D(d))
}
function front(c: Context, f: MouthFrame) {
  fill(
    c,
    'M60 -15 Q57 70 91 126 Q110 157 150 162 Q190 157 209 126 Q243 70 240 -15 Z',
    gradient(c, -8, 162, '#f0cab5', '#f9ddca', '#e9bfa9'),
  )
  for (const x of [137, 163]) {
    c.beginPath()
    c.ellipse(x, 32, 5, 2.2, 0, 0, Math.PI * 2)
    c.fillStyle = '#b98b79'
    c.fill()
  }
  const half = 32 + Math.max(0, Math.min(1, f.width)) * 25
  const gap = Math.min(27, Math.max(0, f.opening) * 14)
  c.translate(150, 83)
  c.scale(half / 52, 1)
  const cavity = new Path2D(
    'M-52 0 Q-28 ' +
      -gap * 1.13 +
      ' 0 ' +
      -gap * 0.8 +
      ' Q28 ' +
      -gap * 1.13 +
      ' 52 0 Q0 ' +
      gap * 2.1 +
      ' -52 0Z',
  )
  c.fillStyle = '#522732'
  c.fill(cavity)
  c.save()
  c.clip(cavity)
  fill(c, 'M-42 -25 H42 V-1 Q0 7 -42 -1Z', '#fff5e7')
  fill(c, 'M-35 32 Q-8 2 6 9 Q30 8 44 34Z', '#ce7781')
  c.restore()
  fill(
    c,
    'M-52 0 C-34 -5 -19 ' +
      (-gap - 17) +
      ' -8 ' +
      (-gap - 12) +
      ' Q0 ' +
      (-gap - 6) +
      ' 8 ' +
      (-gap - 12) +
      ' C21 ' +
      (-gap - 17) +
      ' 37 -4 52 0 Q28 ' +
      -gap * 1.13 +
      ' 0 ' +
      -gap * 0.8 +
      ' Q-28 ' +
      -gap * 1.13 +
      ' -52 0Z',
    gradient(c, -gap - 15, 1, '#ad5964', '#cf8185', '#a95660'),
  )
  fill(
    c,
    'M-52 0 Q0 ' +
      gap * 2.1 +
      ' 52 0 C33 ' +
      (gap + 14) +
      ' 12 ' +
      (gap + 19) +
      ' 0 ' +
      (gap + 18) +
      ' C-22 ' +
      (gap + 18) +
      ' -40 ' +
      (gap + 9) +
      ' -52 0Z',
    gradient(c, 0, gap + 18, '#b85d68', '#e8a1a1', '#bd7376'),
  )
}
// CHIMERA uses an upward y-axis. Keep the same transform for tissue and label anchors.
const sideOrigin = { x: 96, y: 208 }
const sideScale = 16
function contour(points: Vec[], close = true) {
  const path = new Path2D()
  points.forEach(({ x, y }, i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)))
  if (close) path.closePath()
  return path
}

function side(c: Context, f: MouthFrame, annotated: boolean) {
  c.save()
  c.translate(sideOrigin.x, sideOrigin.y)
  c.scale(sideScale, -sideScale)
  c.lineJoin = 'round'
  c.lineCap = 'round'
  function tissue(path: Path2D, paint: CanvasGradient | string, edge: string, width = 0.055) {
    c.fillStyle = paint
    c.fill(path)
    c.strokeStyle = edge
    c.lineWidth = width
    c.stroke(path)
  }
  const chin = f.lowerLip[f.lowerLip.length - 1]
  // Leave the space between the lips open as the jaw lowers.
  fill(
    c,
    `M-3.5 16 Q4.1 16.8 5.65 12.5 Q6.1 11.7 7.85 11.15
    Q8.65 10.4 7.65 10.2 Q7.1 10.08 6.86 10.4 L6.36 8.35
    L${f.lowerLip[0].x} ${f.lowerLip[0].y} L${chin.x} ${chin.y}
    Q${chin.x + 0.4} ${chin.y - 1.8} 4.1 2.8 Q2.3 2.3 1.8 0 L-3.5 0Z`,
    gradient(c, 14, 2, '#f8e3d4', '#f1cdb8', '#dfa993'),
  )
  fill(c, 'M7.12 10.52 Q7.49 10.8 7.76 10.57 Q7.52 10.41 7.12 10.52Z', '#ab786b')
  tissue(
    contour([...f.outer, f.lowerLip[6], f.lowerTeeth[0], { x: 1, y: 2 }, { x: -0.8, y: -1 }]),
    gradient(c, 10, 3, '#51303d', '#78454d', '#a16469'),
    '#795054',
  )
  const roof = f.outer.filter((p) => p.x >= 0.9 && p.x <= 5.45 && p.y > 9)
  if (roof.length) {
    const nasalFloor = roof.map((p) => ({ x: p.x, y: p.y + 0.28 })).reverse()
    tissue(
      contour([...f.nasalCavity, ...nasalFloor]),
      gradient(c, 11.4, 9.8, '#d9aca2', '#ebc5b5'),
      '#be9086',
    )
    tissue(contour([...roof, ...nasalFloor]), '#ffe2bb', '#b27d73')
  }
  tissue(contour(f.velum), gradient(c, 10.3, 8.6, '#f0c0ab', '#d98d91'), '#a35e6b')
  const tongue = contour([...f.tongue, { x: 3.5, y: 3.4 }, { x: 2.1, y: 2.9 }])
  tissue(tongue, gradient(c, 10, 2, '#f4a4a0', '#db7d86', '#ac576a'), '#9e5061', 0.085)
  c.save()
  c.clip(tongue)
  const dorsum = f.tongue[Math.floor(f.tongue.length * 0.65)]
  c.lineWidth = 0.08
  c.strokeStyle = '#ad536757'
  for (const depth of [0.85, 1.35, 1.85]) {
    c.beginPath()
    c.moveTo(0.9, 2.8)
    c.quadraticCurveTo(dorsum.x - 0.5, dorsum.y - depth, dorsum.x + 2.3, dorsum.y - depth + 0.3)
    c.stroke()
  }
  // Echo the curved surface just inside the tissue so its shape remains visible in small insets.
  c.translate(0.09, -0.15)
  c.lineWidth = 0.09
  c.strokeStyle = '#ffcfbc'
  c.stroke(contour(f.tongue, false))
  c.restore()
  const [base, , , gum] = f.lowerTeeth
  const lowerCrown = [
    ...f.lowerTeeth,
    { x: gum.x + 0.16, y: gum.y - 0.72 },
    { x: base.x + 0.26, y: base.y - 0.12 },
  ]
  for (const teeth of [f.upperTeeth, lowerCrown]) {
    const ys = teeth.map((p) => p.y)
    tissue(
      contour(teeth),
      gradient(c, Math.max(...ys), Math.min(...ys), '#e5c7a4', '#fff9e9', '#fffef8'),
      '#9b8177',
      0.075,
    )
  }
  for (const lip of [f.upperLip, f.lowerLip]) {
    const ys = lip.map((p) => p.y)
    tissue(
      contour(lip),
      gradient(c, Math.max(...ys), Math.min(...ys), '#c9747c', '#e9a0a1', '#b96877'),
      '#a35d67',
    )
    c.strokeStyle = '#f8c4b8'
    c.lineWidth = 0.075
    c.stroke(contour(lip.slice(7, 11), false))
  }
  c.restore()
  if (!annotated) return

  function label(text: string, target: Vec, x: number, y: number, right = false) {
    const tx = sideOrigin.x + target.x * sideScale
    const ty = sideOrigin.y - target.y * sideScale
    c.font = '600 14px "Noto Sans KR", sans-serif'
    const width = c.measureText(text).width + 14
    const edge = right ? x : x + width
    c.beginPath()
    c.moveTo(edge, y)
    c.lineTo(edge + (right ? -9 : 9), y)
    c.lineTo(tx, ty)
    c.strokeStyle = '#644e5a'
    c.lineWidth = 1.2
    c.stroke()
    c.beginPath()
    c.arc(tx, ty, 2.2, 0, 2 * Math.PI)
    c.fillStyle = '#684455'
    c.fill()
    c.beginPath()
    c.roundRect(x, y - 10, width, 20, 6)
    c.fillStyle = '#fffaf5'
    c.fill()
    c.fillStyle = '#4e3744'
    c.textBaseline = 'middle'
    c.fillText(text, x + 7, y)
  }
  if (roof.length)
    label(
      '입천장',
      roof.reduce((a, b) => (a.y > b.y ? a : b)),
      9,
      19,
    )
  // Point inside the tongue body, beneath its moving dorsal surface.
  label('혀', { x: dorsum.x + 0.15, y: dorsum.y - 0.32 }, 9, 81)
  label(
    '윗니',
    { x: (f.upperTeeth[1].x + f.upperTeeth[3].x) / 2, y: f.upperTeeth[1].y },
    242,
    35,
    true,
  )
  label('입술', f.lowerLip[7], 242, 110, true)
}
export function MouthFigure({
  frame,
  view,
  label,
  annotated = false,
}: {
  frame: MouthFrame
  view: Direction
  label: string
  annotated?: boolean
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current?.getContext('2d')
    if (!c) return
    c.setTransform(2, 0, 0, 2, 0, 0)
    c.fillStyle = gradient(c, 0, 164, '#f3f5ff', '#dfe6fc')
    c.fillRect(0, 0, 300, 164)
    c.save()
    if (view === 'side') side(c, frame, annotated)
    else front(c, frame)
    c.restore()
  }, [frame, view, annotated])
  return (
    <canvas
      className="mouth-figure"
      ref={ref}
      width={600}
      height={328}
      role="img"
      aria-label={annotated ? label + ' · 입천장, 혀, 윗니, 입술 위치 표시' : label}
    />
  )
}
