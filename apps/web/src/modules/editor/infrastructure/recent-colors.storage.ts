import type { RecentColorsStore } from '../application/editor.ports.ts'

const RECENT_COLORS_STORAGE_KEY = 'pixel-drawer.recent-colors'

/**
 * Keeps recent colors in localStorage as a JSON array of strings. The storage is read lazily
 * and every access is guarded, so blocked or full storage never throws: `load()` gives an
 * empty list and `save()` does nothing, and the colors are lost on the next page load.
 */
export const createLocalRecentColorsStore = (storage?: Storage): RecentColorsStore => ({
  load: () => {
    try {
      const raw = (storage ?? localStorage).getItem(RECENT_COLORS_STORAGE_KEY)
      if (raw === null) return []
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) return []
      return parsed.filter((item): item is string => typeof item === 'string')
    } catch {
      return []
    }
  },
  save: (colors) => {
    try {
      ;(storage ?? localStorage).setItem(RECENT_COLORS_STORAGE_KEY, JSON.stringify(colors))
    } catch {}
  },
})
