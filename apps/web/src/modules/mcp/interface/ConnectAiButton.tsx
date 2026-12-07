import { type JSX, useEffect, useRef, useState } from 'react'
import { env } from '../../../env.ts'
import { type EditorService, useEditorService } from '../../editor/editor.public.ts'
import {
  type BridgeStatus,
  createRelayBridge,
  createWsBridge,
  handleBridgeRequest,
  loadRelayToken,
  type WsBridge,
} from '../mcp.public.ts'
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
const CLIENT_LABELS: Record<Client, string> = { app: 'Claude app', code: 'Claude Code' }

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
): WsBridge => {
  const onMessage = (raw: unknown) => handleBridgeRequest(service, raw, { reveal: isRealtime() })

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

function RelayHelp({ url }: { url: string }): JSX.Element {
  const [copyState, copyUrl] = useCopy(url)
  const [client, setClient] = useState<Client>('app')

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
      <fieldset className="connect-ai__client">
        <legend>Use with</legend>
        {(['app', 'code'] as const).map((option) => (
          <label key={option} className="connect-ai__mode">
            <input
              type="radio"
              name="ai-client"
              value={option}
              checked={client === option}
              onChange={() => setClient(option)}
            />
            {CLIENT_LABELS[option]}
          </label>
        ))}
      </fieldset>
      {client === 'app' ? <AppSteps /> : <CodeSteps url={url} />}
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

  useEffect(() => {
    const bridge = createBridge(mode, service, token, () => drawModeRef.current === 'realtime')
    bridgeRef.current = bridge
    const unsubscribe = bridge.subscribe(setStatus)
    setStatus(bridge.getStatus())
    return () => {
      bridge.disconnect()
      unsubscribe()
      bridgeRef.current = null
    }
  }, [mode, service, token])

  const live = status === 'connecting' || status === 'connected'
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

  const toggleConnection = (): void => {
    if (live) {
      bridgeRef.current?.disconnect()
      return
    }
    bridgeRef.current?.connect()
    if (mode === 'relay') setHelpOpen(true)
  }

  return (
    <section
      className="connect-ai"
      aria-label="AI connection"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && helpOpen) {
          setHelpOpen(false)
          helpButton.current?.focus()
        }
      }}
    >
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
        aria-label="Help: connect AI"
        onClick={() => setHelpOpen(!helpOpen)}
      >
        ?
      </button>
      {helpOpen && (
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
        </div>
      )}
    </section>
  )
}
