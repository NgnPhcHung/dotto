import type { BridgeResponse, DrawMode, SessionInfo } from '@dotto/contract'
import {
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { env } from '../../../env.ts'
import { type CopyState, useCopy } from '../../../shared/copy/use-copy.ts'
import { Dialog } from '../../../shared/dialog/Dialog.tsx'
import { nextTab } from '../../../shared/tabs/next-tab.ts'
import { Toilet } from '../../../shared/toilet/Toilet.tsx'
import {
  type CollabSession,
  type RoomController,
  useCollabSession,
  useRoomController,
} from '../../collab/collab.public.ts'
import { type EditorService, useEditorService } from '../../editor/editor.public.ts'
import {
  type BridgeStatus,
  type ConfirmAction,
  createRelayBridge,
  createWsBridge,
  handleBridgeRequest,
  loadRelayToken,
  type SessionControls,
  type ViewControls,
  type WsBridge,
} from '../mcp.public.ts'
import { ConfirmAiDialog } from './ConfirmAiDialog.tsx'
import { useAiConfirm } from './use-ai-confirm.ts'
import '../../../shared/tabs/tabs.css'
import './connect-ai.css'

type Mode = 'relay' | 'local'
type Client = 'app' | 'code'
type AiFreedom = 'decide' | 'ask'

const LABELS: Record<BridgeStatus, string> = {
  disconnected: 'Not connected',
  connecting: 'Connecting…',
  connected: 'AI connected',
  replaced: 'Another tab took over the AI connection',
  error: 'Could not reach the helper app',
}
const RELAY_ERROR_LABEL = 'Lost the link to the AI. Try again.'
const RELAY_WAITING_LABEL = 'Waiting for AI'
const DRAW_MODE_STORAGE_KEY = 'dotto.ai-draw-mode'
const LINK_STORAGE_KEY = 'dotto.ai-link'
const DRAW_MODE_LABELS: Record<DrawMode, string> = { blast: 'Blast', realtime: 'Realtime' }
const AI_FREEDOM_STORAGE_KEY = 'dotto.ai-freedom'
const AI_FREEDOM_LABELS: Record<AiFreedom, string> = {
  decide: 'AI decides',
  ask: 'Ask me first',
}

const COPY_LINK_LABELS: Record<CopyState, string> = {
  idle: 'Copy link',
  copied: 'Copied',
  failed: 'Copy failed. Select the link and copy it.',
}
const COPY_COMMAND_LABELS: Record<CopyState, string> = {
  idle: 'Copy command',
  copied: 'Copied',
  failed: 'Copy failed. Select the command and copy it.',
}
const CLIENTS: readonly Client[] = ['app', 'code']
const CLIENT_LABELS: Record<Client, string> = { app: 'Claude app', code: 'Claude Code' }

// Relay stays 'connecting' while it already answers calls, so both count as live.
const isLive = (status: BridgeStatus): boolean => status === 'connecting' || status === 'connected'

// -- Stored choices --

/** A missing, unknown or unreadable value gives `fallback`. */
const loadChoice = <TOther extends string, TFallback extends string>(
  key: string,
  other: TOther,
  fallback: TFallback,
): TOther | TFallback => {
  try {
    return localStorage.getItem(key) === other ? other : fallback
  } catch {
    // Storage is blocked by the browser: fall back to the default.
    return fallback
  }
}

const saveChoice = (key: string, choice: string): void => {
  try {
    localStorage.setItem(key, choice)
  } catch {
    // Storage is blocked by the browser: the choice lasts for this page load only.
  }
}

// -- Link was on --

// Per tab (sessionStorage), so a reload brings the link back only in the tab that had it.
const loadLinkMode = (): Mode | null => {
  try {
    const saved = sessionStorage.getItem(LINK_STORAGE_KEY)

    return saved === 'relay' || saved === 'local' ? saved : null
  } catch {
    // Storage is blocked by the browser: the link does not come back after a reload.
    return null
  }
}

const saveLinkMode = (mode: Mode): void => {
  try {
    sessionStorage.setItem(LINK_STORAGE_KEY, mode)
  } catch {
    // Storage is blocked by the browser: the link does not come back after a reload.
  }
}

const clearLinkMode = (): void => {
  try {
    sessionStorage.removeItem(LINK_STORAGE_KEY)
  } catch {
    // Storage is blocked by the browser: there is no flag to clear.
  }
}

// -- Draw together --

const NO_SESSION: SessionInfo = { phase: 'off', roomCode: null, message: null }

// The mcp module never sees the collab internals: the AI gets this narrow view of the room.
const createSessionControls = (room: RoomController, session: CollabSession): SessionControls => {
  const isJoiningRoom = (): boolean => {
    const { phase } = room.getSnapshot()

    return phase === 'joining' || phase === 'connecting'
  }
  // The session starts only once the room is open, so the AI is told it is hosting already.
  const isOpeningRoom = (): boolean => room.getSnapshot().phase === 'opening'

  return {
    info: () => {
      const roomState = room.getSnapshot()
      const { phase } = session.getSnapshot()

      if (phase === 'hosting') {
        return roomState.phase === 'hosting'
          ? { phase, roomCode: roomState.code, message: roomState.message }
          : { ...NO_SESSION, phase }
      }
      if (phase === 'joined') return { ...NO_SESSION, phase }
      if (isOpeningRoom()) return { ...NO_SESSION, phase: 'hosting' }
      if (phase === 'waiting' || isJoiningRoom()) return { ...NO_SESSION, phase: 'joining' }

      return NO_SESSION
    },
    host: () => room.host(),
    join: (code) => room.join(code),
    end: () => (isJoiningRoom() || isOpeningRoom() ? room.cancel() : session.end()),
  }
}

// -- Bridge --

const allowAtOnce: ConfirmAction = async () => 'ok'

// The draw mode, the confirm and the view are read per message, so changing them never reconnects
// the bridge.
const createBridge = (
  mode: Mode,
  service: EditorService,
  token: string,
  readDrawMode: () => DrawMode,
  readConfirm: () => ConfirmAction,
  readView: () => ViewControls | null,
  session: SessionControls,
): WsBridge => {
  const onMessage = (raw: unknown): Promise<BridgeResponse> =>
    handleBridgeRequest(service, raw, {
      drawMode: readDrawMode(),
      confirm: readConfirm(),
      view: readView(),
      session,
    })

  return mode === 'relay'
    ? createRelayBridge({ token, onMessage })
    : createWsBridge({ url: env.mcpUrl, onMessage })
}

type CopyButtonProps = { text: string; labels: Record<CopyState, string> }

/** Copy button whose result is also announced by a polite live region. */
function CopyButton({ text, labels }: CopyButtonProps): JSX.Element {
  const { state, announced, copy } = useCopy(text, { resetFailed: true })

  return (
    <div className="connect-ai__copy">
      <button type="button" className="btn" onClick={copy}>
        {labels[state]}
      </button>
      <span className="sr-only" aria-live="polite">
        {announced === 'idle' ? '' : labels[announced]}
      </span>
    </div>
  )
}

function AppSteps(): JSX.Element {
  return (
    <>
      <ol>
        <li>Open Customize &gt; Connectors &gt; + Add &gt; Add custom connector.</li>
        <li>
          Paste the link as the URL. If it asks for a sign-in method, choose No sign-in. Save. You
          do this only once.
        </li>
        <li>In a chat, open + &gt; Connectors and turn Dotto on.</li>
        <li>Keep this tab open. Ask Claude to draw.</li>
      </ol>
      <p>
        Works on claude.ai and in the Claude desktop app. On Team or Enterprise, an Owner adds it in
        Organization settings &gt; Connectors.
      </p>
    </>
  )
}

function CodeSteps({ url }: { url: string }): JSX.Element {
  const command = `claude mcp add --transport http --scope user dotto ${url}`

  return (
    <>
      <p>Run this in a terminal:</p>
      <code>{command}</code>
      <CopyButton text={command} labels={COPY_COMMAND_LABELS} />
      <ol>
        <li>
          Check it with <code>claude mcp list</code>, or <code>/mcp</code> in a session.
        </li>
        <li>Keep this tab open. Ask Claude to draw.</li>
      </ol>
    </>
  )
}

function RelayHelp({ url }: { url: string }): JSX.Element {
  const id = useId()
  const [client, setClient] = useState<Client>('app')
  const tabRefs = useRef<Partial<Record<Client, HTMLButtonElement | null>>>({})
  const tabId = (option: Client): string => `${id}-tab-${option}`
  const panelId = (option: Client): string => `${id}-panel-${option}`

  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>): void => {
    const index = nextTab(CLIENTS.indexOf(client), CLIENTS.length, e.key)
    const next = index === null ? undefined : CLIENTS[index]
    if (next === undefined) return
    e.preventDefault()
    setClient(next)
    tabRefs.current[next]?.focus()
  }

  return (
    <>
      <p>
        Connect AI lets Claude draw on this page: in the Claude app (web or desktop) or in Claude
        Code. Nothing to install.
      </p>
      <code>{url}</code>
      <CopyButton text={url} labels={COPY_LINK_LABELS} />
      <p>
        Claude can draw only after you click Connect AI on this page, and only while this tab stays
        open.
      </p>
      <div className="tabs connect-ai__tabs" role="tablist" aria-label="Use with">
        {CLIENTS.map((option) => (
          <button
            key={option}
            ref={(node) => {
              tabRefs.current[option] = node
            }}
            type="button"
            role="tab"
            id={tabId(option)}
            className="tabs__tab"
            aria-selected={client === option}
            aria-controls={panelId(option)}
            tabIndex={client === option ? 0 : -1}
            onClick={() => setClient(option)}
            onKeyDown={onTabKeyDown}
          >
            {CLIENT_LABELS[option]}
          </button>
        ))}
      </div>
      {CLIENTS.map((option) => (
        <div
          key={option}
          className="connect-ai__tabpanel"
          role="tabpanel"
          id={panelId(option)}
          aria-labelledby={tabId(option)}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the ARIA tabs pattern makes a tabpanel focusable
          tabIndex={0}
          hidden={client !== option}
        >
          {option === 'app' ? <AppSteps /> : <CodeSteps url={url} />}
        </div>
      ))}
      <p>
        Keep the link private: anyone who has it can draw on this page. With "AI decides", they can
        also do the five actions listed under AI freedom without your OK.
      </p>
    </>
  )
}

function LocalHelp(): JSX.Element {
  return (
    <>
      <p>Connect AI links this page to the helper app on your computer.</p>
      <code>claude mcp add dotto -- pnpm -s --filter @dotto/mcp-server start</code>
      <p>
        Run it inside the project folder. The -s flag is needed because the pnpm banner breaks
        stdio.
      </p>
      <p>Your browser will ask to allow access to devices on your local network. Choose Allow.</p>
      <p>
        If you chose Block: open the lock icon in the address bar &gt; Site settings &gt; allow
        Local network access, then retry.
      </p>
      <p>Make sure the helper app is running on port {new URL(env.mcpUrl).port}.</p>
      <p>
        Using the hosted site? Start the helper with DOTTO_ORIGINS set to the site address. By
        default it only accepts localhost.
      </p>
    </>
  )
}

type ConnectAiButtonProps = {
  /** The canvas camera; the view tools refuse while it is empty. */
  viewRef?: RefObject<ViewControls | null>
}

export function ConnectAiButton({ viewRef }: ConnectAiButtonProps): JSX.Element {
  const service = useEditorService()
  const bridgeRef = useRef<WsBridge | null>(null)
  const [token] = useState(loadRelayToken)
  const [mode, setMode] = useState<Mode>(() => loadLinkMode() ?? 'relay')
  const [status, setStatus] = useState<BridgeStatus>('disconnected')
  const [helpOpen, setHelpOpen] = useState(false)
  const helpTrigger = useRef<HTMLButtonElement | null>(null)
  const [drawMode, setDrawMode] = useState<DrawMode>(() =>
    loadChoice(DRAW_MODE_STORAGE_KEY, 'realtime', 'blast'),
  )
  const drawModeRef = useRef(drawMode)
  const [freedom, setFreedom] = useState<AiFreedom>(() =>
    loadChoice(AI_FREEDOM_STORAGE_KEY, 'ask', 'decide'),
  )
  const freedomRef = useRef(freedom)
  const freedomHelpId = useId()
  const { pending, confirm, dismiss } = useAiConfirm()
  const room = useRoomController()
  const collabSession = useCollabSession()
  const session = useMemo(() => createSessionControls(room, collabSession), [room, collabSession])

  useEffect(() => {
    const readDrawMode = (): DrawMode => drawModeRef.current
    const readView = (): ViewControls | null => viewRef?.current ?? null
    const readConfirm = (): ConfirmAction => (freedomRef.current === 'ask' ? confirm : allowAtOnce)
    const bridge = createBridge(mode, service, token, readDrawMode, readConfirm, readView, session)
    bridgeRef.current = bridge
    // A dropped or closed bridge cannot carry the answer: the confirm closes as a failure. A relay
    // poll that fails does not drop it, as its reply goes by a separate POST.
    const unsubscribe = bridge.subscribe((next) => {
      setStatus(next)
      const isSocketDrop = mode === 'local' && next === 'connecting'
      if (!isLive(next) || isSocketDrop) dismiss()
      if (next === 'replaced') clearLinkMode()
    })
    // The cleanup below never clears the flag, so this also starts the link again under StrictMode.
    if (loadLinkMode() === mode) bridge.connect()
    setStatus(bridge.getStatus())
    return () => {
      bridge.disconnect()
      unsubscribe()
      bridgeRef.current = null
    }
  }, [mode, service, token, confirm, dismiss, viewRef, session])

  const live = isLive(status)
  const relayLabels: Partial<Record<BridgeStatus, string>> = {
    error: RELAY_ERROR_LABEL,
    connecting: RELAY_WAITING_LABEL,
  }
  const label = (mode === 'relay' ? relayLabels[status] : undefined) ?? LABELS[status]

  const changeDrawMode = (next: DrawMode): void => {
    drawModeRef.current = next
    setDrawMode(next)
    saveChoice(DRAW_MODE_STORAGE_KEY, next)
    if (next === 'blast') service.redraw()
  }

  const changeFreedom = (next: AiFreedom): void => {
    freedomRef.current = next
    setFreedom(next)
    saveChoice(AI_FREEDOM_STORAGE_KEY, next)
  }

  const changeMode = (next: Mode): void => {
    clearLinkMode()
    setMode(next)
  }

  const closeHelp = (): void => setHelpOpen(false)

  const openHelp = (e: MouseEvent<HTMLButtonElement>): void => {
    helpTrigger.current = e.currentTarget
    setHelpOpen(true)
  }

  const toggleConnection = (e: MouseEvent<HTMLButtonElement>): void => {
    if (live) {
      clearLinkMode()
      bridgeRef.current?.disconnect()
      return
    }
    saveLinkMode(mode)
    bridgeRef.current?.connect()
    if (mode === 'relay') openHelp(e)
  }

  return (
    <section className="connect-ai" aria-label="AI connection">
      <span
        aria-live="polite"
        title={label}
        className={`connect-ai__badge connect-ai__badge--${status}`}
      >
        {status === 'connecting' ? (
          <Toilet />
        ) : (
          <span className="connect-ai__dot" aria-hidden="true" />
        )}
        {label}
      </span>
      <button
        type="button"
        className={live ? 'btn' : 'btn btn--primary'}
        onClick={toggleConnection}
      >
        {live ? 'Disconnect AI' : 'Connect AI'}
      </button>
      <button
        type="button"
        className="btn connect-ai__help-toggle"
        aria-expanded={helpOpen}
        aria-haspopup="dialog"
        aria-label="Help: connect AI"
        onClick={openHelp}
      >
        ?
      </button>
      {helpOpen && (
        <Dialog title="Connect AI help" onClose={closeHelp} returnFocus={helpTrigger}>
          <div className="connect-ai__help">
            {mode === 'relay' ? (
              <RelayHelp url={`${window.location.origin}/api/mcp/${token}`} />
            ) : (
              <LocalHelp />
            )}
            <label className="connect-ai__mode">
              <input
                type="checkbox"
                checked={mode === 'local'}
                onChange={(e) => changeMode(e.target.checked ? 'local' : 'relay')}
              />
              Use the local helper app instead (advanced)
            </label>
            <fieldset className="connect-ai__choice">
              <legend>AI drawing</legend>
              {(['blast', 'realtime'] as const).map((option) => (
                <label key={option} className="connect-ai__mode">
                  <input
                    type="radio"
                    name="ai-draw-mode"
                    value={option}
                    checked={drawMode === option}
                    onChange={() => changeDrawMode(option)}
                  />
                  {DRAW_MODE_LABELS[option]}
                </label>
              ))}
              <p>Blast shows the result at once. Realtime draws it by hand, stroke by stroke.</p>
            </fieldset>
            <fieldset className="connect-ai__choice" aria-describedby={freedomHelpId}>
              <legend>AI freedom</legend>
              {(['decide', 'ask'] as const).map((option) => (
                <label key={option} className="connect-ai__mode">
                  <input
                    type="radio"
                    name="ai-freedom"
                    value={option}
                    checked={freedom === option}
                    onChange={() => changeFreedom(option)}
                  />
                  {AI_FREEDOM_LABELS[option]}
                </label>
              ))}
              <p id={freedomHelpId}>
                Covers five actions: new canvas, open a drawing, clear the palette, start a Draw
                together room, join a room. AI decides does them without asking. Ask me first shows
                a dialog before each. Anyone with the room code can see and change the drawing.
                Joining a room replaces your drawing for good: undo cannot bring it back.
              </p>
            </fieldset>
          </div>
        </Dialog>
      )}
      {pending && (
        <ConfirmAiDialog
          request={pending.request}
          onConfirm={() => pending.answer('ok')}
          onCancel={() => pending.answer('cancel')}
        />
      )}
    </section>
  )
}
