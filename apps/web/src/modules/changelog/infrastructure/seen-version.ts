const SEEN_VERSION_STORAGE_KEY = 'pixel-drawer.seen-version'

export const readSeenVersion = (): string | null => {
  try {
    return localStorage.getItem(SEEN_VERSION_STORAGE_KEY)
  } catch {
    return null
  }
}

/** Saves the version as seen. If storage is blocked, the dot comes back on the next page load. */
export const markVersionSeen = (version: string): void => {
  try {
    localStorage.setItem(SEEN_VERSION_STORAGE_KEY, version)
  } catch {}
}
