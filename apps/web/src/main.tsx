import { StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { App } from './App.tsx'
import { isUpdatesPath, UpdatesPage } from './modules/changelog/interface/UpdatesPage.tsx'
import {
  CollabProvider,
  createCollabSession,
  createPeerConnector,
  createRoomController,
  createRoomSignaling,
  createYjsOpLog,
} from './modules/collab/collab.public.ts'
import { createIndexedDbStore } from './modules/document/document.public.ts'
import {
  createEditorService,
  createLocalRecentColorsStore,
  type DocumentStore,
  type EditorDeps,
  type EditorService,
  type StoreLoadResult,
} from './modules/editor/editor.public.ts'
import { EditorProvider } from './modules/editor/interface/EditorContext.tsx'
import { installAwayTitle } from './shared/away-title.ts'
import { installFlushOnHide } from './shared/flush-on-hide.ts'
import { playStartAnimation } from './shared/start-animation.ts'
import './styles.css'

const AUTOSAVE_UNAVAILABLE = 'Autosave is not available'
// Layer ids allow 12 lowercase hex chars; the first 12 of a UUID are all random.
const newShortId = (): string => crypto.randomUUID().replaceAll('-', '').slice(0, 12)

export type Restored = { service: EditorService; startupWarning: string | null }

// Load first: a store is given to the service only if load() resolved, so a failed
// load can never let autosave overwrite the saved drawing.
export const restoreEditor = async (
  store: DocumentStore,
  deps: Omit<EditorDeps, 'store'>,
): Promise<Restored> => {
  let result: StoreLoadResult
  try {
    result = await store.load()
  } catch {
    // No IndexedDB or it failed to open: the user still gets a new document.
    return { service: createEditorService(deps), startupWarning: AUTOSAVE_UNAVAILABLE }
  }
  const service = createEditorService({ ...deps, store })
  if (result.status === 'ok') service.openDocument(result.document)
  return {
    service,
    startupWarning:
      result.status === 'corrupt'
        ? `The saved drawing could not be restored: ${result.message}`
        : null,
  }
}

const showFatalError = (root: HTMLElement, error: unknown): void => {
  console.error(error)
  const message = document.createElement('p')
  message.className = 'startup-error'
  message.setAttribute('role', 'alert')
  message.textContent = 'Dotto stopped working. Reload the page.'
  root.replaceChildren(message)
}

// React reports render errors here, not to the caller of render().
const createAppRoot = (root: HTMLElement): Root =>
  createRoot(root, {
    onUncaughtError: (error, errorInfo) => {
      console.error(errorInfo.componentStack)
      showFatalError(root, error)
    },
  })

const start = async (root: HTMLElement, shown: Promise<void>): Promise<void> => {
  // Restore before the first render: input on a blank canvas would autosave over the drawing.
  const { service, startupWarning } = await restoreEditor(createIndexedDbStore(), {
    now: () => new Date(),
    newId: newShortId,
    recentColors: createLocalRecentColorsStore(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => {
      if (typeof handle === 'number') clearTimeout(handle)
    },
  })
  installFlushOnHide(service)

  const session = createCollabSession({
    editor: service,
    connector: createPeerConnector(),
    createOpLog: createYjsOpLog,
    now: Date.now,
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (handle) => {
      if (typeof handle === 'number') clearInterval(handle)
    },
    logError: (message) => console.error(message),
  })
  const room = createRoomController({
    session,
    signaling: createRoomSignaling(),
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  })

  await shown
  createAppRoot(root).render(
    <StrictMode>
      <EditorProvider service={service}>
        <CollabProvider session={session} room={room}>
          <App startupWarning={startupWarning} />
        </CollabProvider>
      </EditorProvider>
    </StrictMode>,
  )
}

const showUpdates = async (root: HTMLElement, shown: Promise<void>): Promise<void> => {
  document.title = 'Updates · Dotto'
  await shown
  createAppRoot(root).render(
    <StrictMode>
      <UpdatesPage />
    </StrictMode>,
  )
}

const root = document.getElementById('root')
if (root) {
  installAwayTitle()
  const boot = isUpdatesPath(window.location.pathname) ? showUpdates : start
  boot(root, playStartAnimation(root)).catch((error: unknown) => showFatalError(root, error))
}
