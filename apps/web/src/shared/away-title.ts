export const AWAY_LINES: readonly string[] = [
  'Your pixels miss you',
  'One pixel is crooked...',
  'The canvas is getting cold',
  "Come back, dot your i's",
  'Psst. Your art is waiting',
]

export const installAwayTitle = (): (() => void) => {
  let saved: string | null = null
  const restore = (): void => {
    if (saved === null) return
    document.title = saved
    saved = null
  }
  const onChange = (): void => {
    if (document.visibilityState !== 'hidden') {
      restore()
      return
    }
    // A repeated hidden event must not save the away line as the real title.
    saved ??= document.title
    document.title = AWAY_LINES[Math.floor(Math.random() * AWAY_LINES.length)] ?? ''
  }
  document.addEventListener('visibilitychange', onChange)
  return () => {
    document.removeEventListener('visibilitychange', onChange)
    restore()
  }
}
