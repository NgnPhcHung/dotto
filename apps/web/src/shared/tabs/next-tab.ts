/**
 * Index of the tab a key moves to: arrows wrap around, Home and End jump to the ends.
 * A `current` outside 0..count-1 (for example -1 when nothing is selected) is treated
 * as "before the first tab": ArrowRight goes to the first tab, ArrowLeft to the last.
 * Returns null for any other key or when there are no tabs.
 */
export const nextTab = (current: number, count: number, key: string): number | null => {
  if (count <= 0) return null
  const inRange = current >= 0 && current < count
  if (key === 'ArrowRight') return inRange ? (current + 1) % count : 0
  if (key === 'ArrowLeft') return inRange ? (current - 1 + count) % count : count - 1
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}
