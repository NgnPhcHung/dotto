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

const LABELS: Record<BridgeStatus, string> = {
  disconnected: 'Not connected',
  connecting: 'Connecting…',
  connected: 'AI connected',
  replaced: 'Another tab took over the AI connection',
  error: 'Could not reach the helper app',
}
const RELAY_ERROR_LABEL = 'Lost the link to the AI. Try again.'
const RELAY_WAITING_LABEL = 'Waiting for AI'

const COPY_LABELS: Record<CopyState, string> = {
  idle: 'Copy link',
  copied: 'Copied',
  failed: 'Copy failed. Select the link and copy it.',
}

const createBridge = (mode: Mode, service: EditorService, token: string): WsBridge => {
  const onMessage = (raw: unknown) => handleBridgeRequest(service, raw)

  return mode === 'relay'
    ? createRelayBridge({ token, onMessage })
    : createWsBridge({ url: env.mcpUrl, onMessage })
}

function RelayHelp({ url }: { url: string }): JSX.Element {
  const [copyState, setCopyState] = useState<CopyState>('idle')

  const copyUrl = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(url)
      setCopyState('copied')
    } catch {
      // No clipboard access (old browser or denied): the user can still select the link.
      setCopyState('failed')
    }
  }

  return (
    <>
      <p>Connect AI lets Claude on claude.ai draw on this page. Nothing to install.</p>
      <code>{url}</code>
      <button type="button" className="connect-ai__btn" onClick={copyUrl}>
        {COPY_LABELS[copyState]}
      </button>
      <ol>
        <li>Click Connect AI on this page.</li>
        <li>Copy the link above.</li>
        <li>On claude.ai, open Customize &gt; Connectors and add a custom connector.</li>
        <li>Paste the link as the URL and save. You do this only once.</li>
        <li>Keep this tab open. Ask Claude to draw.</li>
      </ol>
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

  useEffect(() => {
    const bridge = createBridge(mode, service, token)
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
        className={live ? 'connect-ai__btn' : 'connect-ai__btn connect-ai__btn--primary'}
        onClick={toggleConnection}
      >
        {live ? 'Disconnect AI' : 'Connect AI'}
      </button>
      <button
        ref={helpButton}
        type="button"
        className="connect-ai__btn"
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
            Use the local helper app (Claude Code)
          </label>
        </div>
      )}
    </section>
  )
}
