import { type JSX, useEffect, useRef, useState } from 'react'
import { env } from '../../../env.ts'
import { useEditorService } from '../../editor/editor.public.ts'
import {
  type BridgeStatus,
  createWsBridge,
  handleBridgeRequest,
  type WsBridge,
} from '../mcp.public.ts'
import './connect-ai.css'

const LABELS: Record<BridgeStatus, string> = {
  disconnected: 'Not connected',
  connecting: 'Connecting…',
  connected: 'AI connected',
  replaced: 'Another tab took over the AI connection',
  error: 'Could not reach the helper app',
}

export function ConnectAiButton(): JSX.Element {
  const service = useEditorService()
  const bridgeRef = useRef<WsBridge | null>(null)
  const helpButton = useRef<HTMLButtonElement>(null)
  const [status, setStatus] = useState<BridgeStatus>('disconnected')
  const [helpOpen, setHelpOpen] = useState(false)

  useEffect(() => {
    const bridge = createWsBridge({
      url: env.mcpUrl,
      onMessage: (raw) => handleBridgeRequest(service, raw),
    })
    bridgeRef.current = bridge
    const unsubscribe = bridge.subscribe(setStatus)
    setStatus(bridge.getStatus())
    return () => {
      bridge.disconnect()
      unsubscribe()
      bridgeRef.current = null
    }
  }, [service])

  const live = status === 'connecting' || status === 'connected'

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
      <button
        type="button"
        className="connect-ai__btn"
        onClick={() => (live ? bridgeRef.current?.disconnect() : bridgeRef.current?.connect())}
      >
        {live ? 'Disconnect AI' : 'Connect AI'}
      </button>
      <span aria-live="polite" className={`connect-ai__badge connect-ai__badge--${status}`}>
        {LABELS[status]}
      </span>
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
          <p>Connect AI links this page to the helper app on your computer.</p>
          <code>
            claude mcp add pixel-drawer -- pnpm -s --filter @pixel-drawer/mcp-server start
          </code>
          <p>
            Run it inside the project folder. The -s flag is needed because the pnpm banner breaks
            stdio.
          </p>
          <p>
            Your browser will ask to allow access to devices on your local network. Choose Allow.
          </p>
          <p>
            If you chose Block: open the lock icon in the address bar &gt; Site settings &gt; allow
            Local network access, then retry.
          </p>
          <p>Make sure the helper app is running on port {new URL(env.mcpUrl).port}.</p>
          <p>
            Using the hosted site? Start the helper with PIXEL_DRAWER_ORIGINS set to the site
            address. By default it only accepts localhost.
          </p>
        </div>
      )}
    </section>
  )
}
