import type { BridgeResponse } from '@pixel-drawer/contract'
import { type JSX, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { env } from '../../../env.ts'
import { focusOrMenuButton } from '../../../shared/app-menu.ts'
import { type EditorService, useEditorService } from '../../editor/editor.public.ts'
import {
  type BridgeStatus,
  type ConfirmNewDocument,
  createRelayBridge,
  createWsBridge,
  handleBridgeRequest,
  loadRelayToken,
  type WsBridge,
} from '../mcp.public.ts'
import { ConfirmNewDocumentDialog } from './ConfirmNewDocumentDialog.tsx'
import { HelpDialog } from './HelpDialog.tsx'
import { useNewDocumentConfirm } from './use-new-document-confirm.ts'
import './connect-ai.css'

type Mode = 'relay' | 'local'
type CopyState = 'idle' | 'copied' | 'failed'
type DrawMode = 'blast' | 'realtime'
type Client = 'app' | 'code'

const LABELS: Record<BridgeStatus, string> = {
  disconnected: 'Not connected',
  connecting: 'Connecting…',
  connected: 'AI connected',
  replaced: 'Another tab took over the AI connection',
  error: 'Could not reach the helper app',
}
const RELAY_ERROR_LABEL = 'Lost the link to the AI. Try again.'
const RELAY_WAITING_LABEL = 'Waiting for AI'
const DRAW_MODE_STORAGE_KEY = 'pixel-drawer.ai-draw-mode'
const DRAW_MODE_LABELS: Record<DrawMode, string> = { blast: 'Blast', realtime: 'Realtime' }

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

// -- Draw mode --

const loadDrawMode = (): DrawMode => {
  try {
    return localStorage.getItem(DRAW_MODE_STORAGE_KEY) === 'realtime' ? 'realtime' : 'blast'
  } catch {
    // Storage is blocked by the browser: fall back to the default.
    return 'blast'
  }
}

const saveDrawMode = (drawMode: DrawMode): void => {
  try {
    localStorage.setItem(DRAW_MODE_STORAGE_KEY, drawMode)
  } catch {
    // Storage is blocked by the browser: the choice lasts for this page load only.
  }
}

// -- Bridge --

// The draw mode is read per message, so changing it never reconnects the bridge.
const createBridge = (
  mode: Mode,
  service: EditorService,
  token: string,
  isRealtime: () => boolean,
  confirmNewDocument: ConfirmNewDocument,
): WsBridge => {
  const onMessage = (raw: unknown): Promise<BridgeResponse> =>
    handleBridgeRequest(service, raw, { reveal: isRealtime(), confirmNewDocument })

  return mode === 'relay'
    ? createRelayBridge({ token, onMessage })
    : createWsBridge({ url: env.mcpUrl, onMessage })
}

/** Copies `text` to the clipboard and keeps the result to show on the copy button. */
const useCopy = (text: string): [CopyState, () => Promise<void>] => {
  const [copyState, setCopyState] = useState<CopyState>('idle')

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      setCopyState('copied')
    } catch {
      // No clipboard access (old browser or denied): the user can still select the text.
      setCopyState('failed')
    }
  }

  return [copyState, copy]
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
        <li>In a chat, open + &gt; Connectors and turn Pixel Drawer on.</li>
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
  const command = `claude mcp add --transport http --scope user pixel-drawer ${url}`
  const [copyState, copyCommand] = useCopy(command)

  return (
    <>
      <p>Run this in a terminal:</p>
      <code>{command}</code>
      <button type="button" className="btn" onClick={copyCommand}>
        {COPY_COMMAND_LABELS[copyState]}
      </button>
      <ol>
        <li>
          Check it with <code>claude mcp list</code>, or <code>/mcp</code> in a session.
        </li>
        <li>Keep this tab open. Ask Claude to draw.</li>
      </ol>
    </>
  )
}

const nextClient = (key: string, current: Client): Client | undefined => {
  const index = CLIENTS.indexOf(current)
  if (key === 'ArrowRight') return CLIENTS[(index + 1) % CLIENTS.length]
  if (key === 'ArrowLeft') return CLIENTS[(index - 1 + CLIENTS.length) % CLIENTS.length]
  if (key === 'Home') return CLIENTS[0]
  if (key === 'End') return CLIENTS.at(-1)
  return undefined
}

function RelayHelp({ url }: { url: string }): JSX.Element {
  const id = useId()
  const [copyState, copyUrl] = useCopy(url)
  const [client, setClient] = useState<Client>('app')
  const tabRefs = useRef<Partial<Record<Client, HTMLButtonElement | null>>>({})
  const tabId = (option: Client): string => `${id}-tab-${option}`
  const panelId = (option: Client): string => `${id}-panel-${option}`

  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>): void => {
    const next = nextClient(e.key, client)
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
      <button type="button" className="btn" onClick={copyUrl}>
        {COPY_LINK_LABELS[copyState]}
      </button>
      <p>
        Claude can draw only after you click Connect AI on this page, and only while this tab stays
        open.
      </p>
      <div className="connect-ai__tabs" role="tablist" aria-label="Use with">
        {CLIENTS.map((option) => (
          <button
            key={option}
            ref={(node) => {
              tabRefs.current[option] = node
            }}
            type="button"
            role="tab"
            id={tabId(option)}
            className="connect-ai__tab"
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
      <p>Keep the link private: anyone who has it can draw on this page.</p>
    </>
  )
}

function LocalHelp(): JSX.Element {
  return (
    <>
      <p>Connect AI links this page to the helper app on your computer.</p>
      <code>claude mcp add pixel-drawer -- pnpm -s --filter @pixel-drawer/mcp-server start</code>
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
        Using the hosted site? Start the helper with PIXEL_DRAWER_ORIGINS set to the site address.
        By default it only accepts localhost.
      </p>
    </>
  )
}

export function ConnectAiButton(): JSX.Element {
  const service = useEditorService()
  const bridgeRef = useRef<WsBridge | null>(null)
  const helpButton = useRef<HTMLButtonElement>(null)
  const [token] = useState(loadRelayToken)
  const [mode, setMode] = useState<Mode>('relay')
  const [status, setStatus] = useState<BridgeStatus>('disconnected')
  const [helpOpen, setHelpOpen] = useState(false)
  const [drawMode, setDrawMode] = useState<DrawMode>(loadDrawMode)
  const drawModeRef = useRef(drawMode)
  const { pending, confirm, dismiss } = useNewDocumentConfirm()

  useEffect(() => {
    const isRealtime = (): boolean => drawModeRef.current === 'realtime'
    const bridge = createBridge(mode, service, token, isRealtime, confirm)
    bridgeRef.current = bridge
    // A dropped or closed bridge cannot carry the answer: the confirm closes as a failure.
    const unsubscribe = bridge.subscribe((next) => {
      setStatus(next)
      if (!isLive(next)) dismiss()
    })
    setStatus(bridge.getStatus())
    return () => {
      bridge.disconnect()
      unsubscribe()
      bridgeRef.current = null
    }
  }, [mode, service, token, confirm, dismiss])

  const live = isLive(status)
  const relayLabels: Partial<Record<BridgeStatus, string>> = {
    error: RELAY_ERROR_LABEL,
    connecting: RELAY_WAITING_LABEL,
  }
  const label = (mode === 'relay' ? relayLabels[status] : undefined) ?? LABELS[status]

  const changeDrawMode = (next: DrawMode): void => {
    drawModeRef.current = next
    setDrawMode(next)
    saveDrawMode(next)
  }

  const closeHelp = (): void => {
    setHelpOpen(false)
    focusOrMenuButton(helpButton.current)
  }

  const toggleConnection = (): void => {
    if (live) {
      bridgeRef.current?.disconnect()
      return
    }
    bridgeRef.current?.connect()
    if (mode === 'relay') setHelpOpen(true)
  }

  return (
    <section className="connect-ai" aria-label="AI connection">
      <span aria-live="polite" className={`connect-ai__badge connect-ai__badge--${status}`}>
        <span className="connect-ai__dot" aria-hidden="true" />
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
        ref={helpButton}
        type="button"
        className="btn connect-ai__help-toggle"
        aria-expanded={helpOpen}
        aria-haspopup="dialog"
        aria-label="Help: connect AI"
        onClick={() => setHelpOpen(true)}
      >
        ?
      </button>
      {helpOpen && (
        <HelpDialog title="Connect AI help" onClose={closeHelp}>
          {mode === 'relay' ? (
            <RelayHelp url={`${window.location.origin}/api/mcp/${token}`} />
          ) : (
            <LocalHelp />
          )}
          <label className="connect-ai__mode">
            <input
              type="checkbox"
              checked={mode === 'local'}
              onChange={(e) => setMode(e.target.checked ? 'local' : 'relay')}
            />
            Use the local helper app instead (advanced)
          </label>
          <fieldset className="connect-ai__draw-mode">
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
            <p>Blast shows the result at once. Realtime shows each pixel as the AI paints it.</p>
          </fieldset>
        </HelpDialog>
      )}
      {pending && (
        <ConfirmNewDocumentDialog
          size={pending.size}
          onReplace={() => pending.answer('replace')}
          onCancel={() => pending.answer('cancel')}
        />
      )}
    </section>
  )
}
