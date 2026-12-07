export const MAX_RECENT_COLORS = 10

/** Moves `hex` to the front. Returns `list` itself when `hex` is already first. */
export const pushRecentColor = (
  list: readonly string[],
  hex: string,
  max = MAX_RECENT_COLORS,
): readonly string[] => {
  if (list[0] === hex) return list
  return [hex, ...list.filter((c) => c !== hex)].slice(0, max)
}
