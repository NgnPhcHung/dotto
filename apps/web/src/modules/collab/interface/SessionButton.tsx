import { LIMITS } from '@dotto/contract'
import { type JSX, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { focusOrMenuButton } from '../../../shared/app-menu.ts'
import type { CollabState } from '../application/collab-session.ts'
import type { RoomState } from '../application/room-controller.ts'
import { useCollabSession, useRoomController } from './CollabContext.tsx'
import { SessionDialog } from './SessionDialog.tsx'
import './collab.css'

const labelOf = (state: CollabState, room: RoomState): string => {
  if (room.phase === 'joining') return 'Joining…'
  if (state.phase === 'idle') return 'Share'
  if (state.phase === 'waiting') return 'Joining…'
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
  // Kept here so closing the dialog does not lose the open invite.
  const [invite, setInvite] = useState<string | null>(null)

  useEffect(() => {
    if (phase !== 'hosting') setInvite(null)
  }, [phase])
  const button = useRef<HTMLButtonElement>(null)

  const close = (): void => {
    setOpen(false)
    focusOrMenuButton(button.current)
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        className="btn collab-session-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {label}
      </button>
      {open && <SessionDialog onClose={close} invite={invite} setInvite={setInvite} />}
    </>
  )
}
