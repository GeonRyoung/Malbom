import { useEffect, useState, type RefObject } from 'react'
import { frameAt, type Lesson } from './lesson'
import { MouthFigure } from './MouthFigure'
import type { syllableRows } from './syllables'

type Rows = ReturnType<typeof syllableRows>

function interpolate(time: number, from: number, to: number, start: number, end: number) {
  if (to <= from) return start
  const fraction = Math.max(0, Math.min(1, (time - from) / (to - from)))
  return start + fraction * (end - start)
}

export function ChimeraSideView({
  lesson,
  rows,
  index,
  player,
  followAudio,
  playing,
  text,
}: {
  lesson: Lesson
  rows: Rows
  index: number | null
  player: RefObject<HTMLIFrameElement | null>
  followAudio: boolean
  playing: boolean
  text: string
}) {
  const selected = index === null ? undefined : rows[index]
  const preview = selected?.cuts[1].time ?? rows[0]?.cuts[0].time ?? 0
  const [frame, setFrame] = useState(() => frameAt(lesson, preview))

  useEffect(() => {
    if (!followAudio) return
    const doc = player.current?.contentDocument
    const scrub = doc?.querySelector<HTMLInputElement>('#scrub')
    if (!doc || !scrub || !rows.length) return
    const chips = Array.from(doc.querySelectorAll<HTMLButtonElement>('#timeline button'))
    const spans = chips.map(({ dataset }) => ({
      start: Number(dataset.start),
      end: Number(dataset.end),
    }))
    const timed =
      spans.length === rows.length &&
      spans.every((s) => Number.isFinite(s.start) && s.end > s.start)
    let request = 0
    function sample() {
      if (!scrub || scrub.disabled) return
      const position = scrub.valueAsNumber
      const min = Number(scrub.min)
      const max = Number(scrub.max)
      const last = rows[rows.length - 1]
      let next: number
      if (timed) {
        // The TTS voice and CHIMERA have different durations, including pauses between words.
        const i = spans.findIndex((s) => position <= s.end)
        if (i < 0) next = last.end
        else if (position < spans[i].start) {
          next = interpolate(
            position,
            spans[i - 1]?.end ?? 0,
            spans[i].start,
            rows[i - 1]?.end ?? 0,
            rows[i].start,
          )
        } else
          next = interpolate(position, spans[i].start, spans[i].end, rows[i].start, rows[i].end)
      } else if (selected) {
        // Earlier avatar builds expose the selected audio window through the scrubber.
        next = interpolate(position, min, max, selected.start, selected.end)
      } else {
        next = interpolate(position, min, max, 0, last.end)
        const active = rows[chips.findIndex((chip) => chip.hasAttribute('aria-current'))]
        if (active) next = Math.max(active.start, Math.min(active.end, next))
      }
      setFrame(frameAt(lesson, next))
      if (playing) request = requestAnimationFrame(sample)
    }
    sample()
    return () => cancelAnimationFrame(request)
  }, [player, rows, selected, lesson, followAudio, playing])

  return (
    <MouthFigure
      view="side"
      frame={followAudio ? frame : frameAt(lesson, preview)}
      annotated
      label={(selected?.original ?? text) + ' CHIMERA 측면 입모양'}
    />
  )
}
