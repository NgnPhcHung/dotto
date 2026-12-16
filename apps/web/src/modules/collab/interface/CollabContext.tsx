import { createContext, type JSX, type ReactNode, useContext } from 'react'
import type { CollabSession } from '../application/collab-session.ts'

const CollabContext = createContext<CollabSession | null>(null)

export function CollabProvider({
  session,
  children,
}: {
  session: CollabSession
  children: ReactNode
}): JSX.Element {
  return <CollabContext.Provider value={session}>{children}</CollabContext.Provider>
}

export const useCollabSession = (): CollabSession => {
  const session = useContext(CollabContext)
  if (!session) throw new Error('useCollabSession needs a CollabProvider')
  return session
}
