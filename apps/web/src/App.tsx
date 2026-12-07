import { type JSX, useState } from 'react'
import { WhatsNewButton } from './modules/changelog/interface/WhatsNewButton.tsx'
import { CanvasView } from './modules/editor/interface/CanvasView.tsx'
import { LayersPanel } from './modules/editor/interface/LayersPanel.tsx'
import { PalettePanel } from './modules/editor/interface/PalettePanel.tsx'
import { Timeline } from './modules/editor/interface/Timeline.tsx'
import { Toolbar } from './modules/editor/interface/Toolbar.tsx'
import { ToolRail } from './modules/editor/interface/ToolRail.tsx'
import { useEditorState } from './modules/editor/interface/use-editor-state.ts'
import { ConnectAiButton } from './modules/mcp/interface/ConnectAiButton.tsx'

type AppProps = { startupWarning: string | null }

export function App({ startupWarning }: AppProps): JSX.Element {
  const [warning, setWarning] = useState(startupWarning)
  const [zoom, setZoom] = useState(1)

  return (
    <div className="app">
      {warning !== null && (
        <div role="alert" className="app__banner">
          <span>{warning}</span>
          <button type="button" className="btn" onClick={() => setWarning(null)}>
            Dismiss
          </button>
        </div>
      )}
      <header className="app__toolbar">
        <h1 className="app__wordmark">Pixel Drawer</h1>
        <WhatsNewButton />
        <Toolbar />
        <ConnectAiButton />
      </header>
      <div className="app__colors">
        <PalettePanel />
      </div>
      <div className="app__rail">
        <ToolRail />
      </div>
      <main aria-label="Canvas" className="app__canvas">
        <CanvasView onZoomChange={setZoom} />
      </main>
      <aside className="app__panel">
        <LayersPanel />
      </aside>
      <div className="app__timeline">
        <Timeline />
      </div>
      <StatusBar zoom={zoom} />
    </div>
  )
}

export const formatZoom = (zoom: number): string =>
  zoom >= 1 ? `${Math.round(zoom)}×` : `1/${Math.round(1 / zoom)}×`

// Its own component so a redraw on every stroke point re-renders only the status bar.
function StatusBar({ zoom }: { zoom: number }): JSX.Element {
  const { document: doc, saveError } = useEditorState()

  return (
    <footer className="app__status">
      <span>
        {doc.width} × {doc.height}
      </span>
      <span>{formatZoom(zoom)}</span>
      <span aria-live="polite" className="app__status-warning">
        {saveError && 'Autosave failed'}
      </span>
    </footer>
  )
}
