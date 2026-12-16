import { useMemo, useSyncExternalStore } from 'react'
import { useCollabSession } from './CollabContext.tsx'

/** Same shape as the editor's CanvasMarker; local so the module needs no editor internals. */
export type CursorMarker = { x: number; y: number; color: string; label: string }

const NO_MARKERS: readonly CursorMarker[] = []

/** Other people's cursors. Colors are per slot, so same-name peers still get distinct markers. */
export const useCursorMarkers = (): readonly CursorMarker[] => {
  const session = useCollabSession()
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot)

  return useMemo(() => {
    if (state.phase !== 'hosting' && state.phase !== 'joined') return NO_MARKERS
    const { you, peers, cursors } = state
    return cursors.flatMap((cursor) => {
      const peer = peers.find((p) => p.slot === cursor.slot)
      if (!peer || cursor.slot === you) return []
      return [{ x: cursor.x, y: cursor.y, color: peer.color, label: peer.name }]
    })
  }, [state])
}
