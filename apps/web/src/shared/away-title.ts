export const AWAY_LINES: readonly string[] = [
  'Your pixels miss you',
  'One pixel is crooked...',
  'The canvas is getting cold',
  "Come back, dot your i's",
  'Psst. Your art is waiting',
]

export const AWAY_DELAY_MS = 10_000

export const installAwayTitle = (): (() => void) => {
  let saved: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const restore = (): void => {
    clearTimeout(timer)
    if (saved === null) return
    document.title = saved
    saved = null
  }
  const showAwayLine = (): void => {
    // A repeated hidden event must not save the away line as the real title.
    saved ??= document.title
    document.title = AWAY_LINES[Math.floor(Math.random() * AWAY_LINES.length)] ?? ''
  }
  const onChange = (): void => {
    if (document.visibilityState !== 'hidden') {
      restore()
      return
    }
    clearTimeout(timer)
    timer = setTimeout(showAwayLine, AWAY_DELAY_MS)
  }
  document.addEventListener('visibilitychange', onChange)
  return () => {
    document.removeEventListener('visibilitychange', onChange)
    restore()
  }
}
