import { useEffect, useState } from 'react'
import type { Lesson } from './lesson'

export function useLesson(text: string, stills = true) {
  const [lesson, setLesson] = useState<Lesson>()
  const [failure, setFailure] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const worker = new Worker(new URL('./lesson.worker.ts', import.meta.url), { type: 'module' })
    worker.onerror = () => setFailure(true)
    worker.onmessage = ({ data }: MessageEvent<{ lesson?: Lesson }>) => {
      if (data.lesson) setLesson(data.lesson)
      else setFailure(true)
      worker.terminate()
    }
    worker.postMessage({ text, stills })
    return () => worker.terminate()
  }, [text, stills, attempt])
  return {
    lesson,
    failure,
    retry: () => {
      setFailure(false)
      setAttempt((n) => n + 1)
    },
  }
}
