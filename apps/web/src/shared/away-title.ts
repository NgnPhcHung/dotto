export const AWAY_LINES: readonly string[] = [
  'Your pixels miss you',
  'One pixel is crooked...',
  'The canvas is getting cold',
  "Come back, dot your i's",
  'Psst. Your art is waiting',
]

export const AWAY_DELAY_MS = 10_000

export const NEEDS_OK_TITLE = 'The AI needs your OK'

let waiting = 0
let onWaitingChange: (() => void) | undefined

/** Holds the OK title while the tab is hidden. Call the returned release once, when the wait ends. */
export const awaitOkTitle = (): (() => void) => {
  waiting += 1
  onWaitingChange?.()
  return () => {
    waiting -= 1
    onWaitingChange?.()
  }
}

export const installAwayTitle = (): (() => void) => {
  let saved: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const restore = (): void => {
    clearTimeout(timer)
    if (saved === null) return
    document.title = saved
    saved = null
  }
  const show = (title: string): void => {
    saved = document.title
    document.title = title
  }
  const showAwayLine = (): void =>
    show(AWAY_LINES[Math.floor(Math.random() * AWAY_LINES.length)] ?? '')
  const onChange = (): void => {
    restore()
    if (document.visibilityState !== 'hidden') return
    if (waiting > 0) show(NEEDS_OK_TITLE)
    else timer = setTimeout(showAwayLine, AWAY_DELAY_MS)
  }
  onWaitingChange = onChange
  document.addEventListener('visibilitychange', onChange)
  return () => {
    onWaitingChange = undefined
    document.removeEventListener('visibilitychange', onChange)
    restore()
  }
}
