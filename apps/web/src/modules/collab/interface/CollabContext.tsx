import { createContext, type JSX, type ReactNode, useContext } from 'react'
import type { CollabSession } from '../application/collab-session.ts'
import type { RoomController } from '../application/room-controller.ts'

type Collab = { session: CollabSession; room: RoomController }

const CollabContext = createContext<Collab | null>(null)

export function CollabProvider({
  session,
  room,
  children,
}: Collab & { children: ReactNode }): JSX.Element {
  return <CollabContext.Provider value={{ session, room }}>{children}</CollabContext.Provider>
}

const useCollab = (): Collab => {
  const collab = useContext(CollabContext)
  if (!collab) throw new Error('useCollabSession needs a CollabProvider')
  return collab
}

export const useCollabSession = (): CollabSession => useCollab().session

export const useRoomController = (): RoomController => useCollab().room
