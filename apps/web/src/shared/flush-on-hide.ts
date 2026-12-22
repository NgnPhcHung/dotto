/** Saves a pending change when the tab is hidden; pagehide is best effort. Returns the cleanup. */
export const installFlushOnHide = (saver: { flushSave(): void }): (() => void) => {
  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') saver.flushSave()
  }
  const onPageHide = (): void => saver.flushSave()
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pagehide', onPageHide)
  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('pagehide', onPageHide)
  }
}
