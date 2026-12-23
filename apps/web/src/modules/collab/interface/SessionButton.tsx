import { LIMITS } from '@dotto/contract'
import { type JSX, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Toilet } from '../../../shared/toilet/Toilet.tsx'
import type { CollabState } from '../application/collab-session.ts'
import type { RoomState } from '../application/room-controller.ts'
import { useCollabSession, useRoomController } from './CollabContext.tsx'
import { SessionDialog } from './SessionDialog.tsx'
import './collab.css'

const JOINING = 'Joining…'

const labelOf = (state: CollabState, room: RoomState): string => {
  if (room.phase === 'joining') return JOINING
  if (state.phase === 'idle') return 'Share'
  if (state.phase === 'waiting') return JOINING
  if (state.phase === 'hosting' && state.connecting.length > 0) return 'Connecting…'
  const count = `${state.peers.length}/${LIMITS.maxPeers}`
  return `${state.phase === 'hosting' ? 'Sharing' : 'Joined'} ${count}`
}

export function SessionButton(): JSX.Element {
  const session = useCollabSession()
  const room = useRoomController()
  const roomState = useSyncExternalStore(room.subscribe, room.getSnapshot)
  // A string snapshot: cursor moves change the state object but not the label, so no re-render.
  const label = useSyncExternalStore(session.subscribe, () =>
    labelOf(session.getSnapshot(), roomState),
  )
  const phase = useSyncExternalStore(session.subscribe, () => session.getSnapshot().phase)
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  // Kept here so closing the dialog does not lose the open invite.
  const [invite, setInvite] = useState<string | null>(null)

  useEffect(() => {
    if (phase !== 'hosting') setInvite(null)
  }, [phase])

  const close = (): void => setOpen(false)

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="btn collab-session-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {label === JOINING && <Toilet />}
        {label}
      </button>
      {open && (
        <SessionDialog
          onClose={close}
          returnFocus={trigger}
          invite={invite}
          setInvite={setInvite}
        />
      )}
    </>
  )
}
