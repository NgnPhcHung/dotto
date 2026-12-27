import { type JSX, type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { WhatsNewButton } from './modules/changelog/interface/WhatsNewButton.tsx'
import {
  SessionButton,
  useCollabSession,
  useCursorMarkers,
} from './modules/collab/collab.public.ts'
import { CanvasView, type ViewControls } from './modules/editor/interface/CanvasView.tsx'
import { Icon, LayersIcon } from './modules/editor/interface/icons.tsx'
import { LayersPanel } from './modules/editor/interface/LayersPanel.tsx'
import { PalettePanel } from './modules/editor/interface/PalettePanel.tsx'
import { Timeline } from './modules/editor/interface/Timeline.tsx'
import { Toolbar } from './modules/editor/interface/Toolbar.tsx'
import { TOOLS, ToolRail } from './modules/editor/interface/ToolRail.tsx'
import { useEditorState } from './modules/editor/interface/use-editor-state.ts'
import { ConnectAiButton } from './modules/mcp/interface/ConnectAiButton.tsx'
import { APP_MENU_BUTTON_ID } from './shared/app-menu.ts'

type AppProps = { startupWarning: string | null }

const APP_HEADER_ID = 'app-header'
const COLORS_SHEET_ID = 'app-colors'
const LAYERS_SHEET_ID = 'app-layers'
const TOOLS_SHEET_ID = 'app-tools'

export function App({ startupWarning }: AppProps): JSX.Element {
  const [warning, setWarning] = useState(startupWarning)
  const [zoom, setZoom] = useState(1)
  // CanvasView fills it; the AI view tools read it per call.
  const viewRef = useRef<ViewControls | null>(null)
  const { isMenuOpen, toggleMenu, closeMenu, header, menuButton } = useAppMenu()
  const sheets = useSheets()

  return (
    <div className="app">
      {warning !== null && (
        <div role="alert" className="app__banner">
          <span>{warning}</span>
          <button type="button" className="btn" onClick={() => setWarning(null)}>
            Dismiss warning
          </button>
        </div>
      )}
      <header
        ref={header}
        id={APP_HEADER_ID}
        className={isMenuOpen ? 'app__toolbar app__toolbar--open' : 'app__toolbar'}
      >
        <button
          ref={menuButton}
          id={APP_MENU_BUTTON_ID}
          type="button"
          className="btn app__menu-button"
          aria-label="Menu"
          aria-expanded={isMenuOpen}
          aria-controls={APP_HEADER_ID}
          onClick={toggleMenu}
        >
          <Icon>
            <path d="M4 6h16M4 12h16M4 18h16" />
          </Icon>
        </button>
        <h1 className="app__wordmark">Dotto</h1>
        <Toolbar />
        <div className="app__end">
          <WhatsNewButton />
          <SessionButton />
          <ConnectAiButton viewRef={viewRef} />
        </div>
      </header>
      {isMenuOpen && <div className="app__menu-scrim" aria-hidden="true" onClick={closeMenu} />}
      <div
        ref={sheets.colorsSheet}
        id={COLORS_SHEET_ID}
        tabIndex={-1}
        className={sheets.open === 'colors' ? 'app__colors app__colors--open' : 'app__colors'}
      >
        <PalettePanel />
      </div>
      <ToolButton sheets={sheets} />
      <div
        ref={sheets.toolsSheet}
        id={TOOLS_SHEET_ID}
        tabIndex={-1}
        className={sheets.open === 'tools' ? 'app__rail app__rail--open' : 'app__rail'}
      >
        <ToolRail onPick={sheets.closeAndFocus} />
      </div>
      <main aria-label="Canvas" className="app__canvas">
        <CollabCanvas onZoomChange={setZoom} viewRef={viewRef} />
      </main>
      <SheetButtons sheets={sheets} />
      <aside
        ref={sheets.layersSheet}
        id={LAYERS_SHEET_ID}
        tabIndex={-1}
        className={sheets.open === 'layers' ? 'app__panel app__panel--open' : 'app__panel'}
      >
        <LayersPanel />
      </aside>
      <div className="app__timeline">
        <Timeline />
      </div>
      <StatusBar zoom={zoom} />
      {sheets.open !== null && (
        <div className="app__sheet-scrim" aria-hidden="true" onClick={sheets.closeAndFocus} />
      )}
    </div>
  )
}

// Its own component so ~60 cursor updates a second re-render only the canvas, not the whole app.
type CollabCanvasProps = {
  onZoomChange: (zoom: number) => void
  viewRef: RefObject<ViewControls | null>
}

function CollabCanvas({ onZoomChange, viewRef }: CollabCanvasProps): JSX.Element {
  const session = useCollabSession()
  const markers = useCursorMarkers()
  return (
    <CanvasView
      onZoomChange={onZoomChange}
      onHover={session.moveCursor}
      markers={markers}
      viewRef={viewRef}
    />
  )
}

// -- App menu --

type AppMenu = {
  isMenuOpen: boolean
  toggleMenu: () => void
  closeMenu: () => void
  header: RefObject<HTMLElement | null>
  menuButton: RefObject<HTMLButtonElement | null>
}

/**
 * Open state of the phone menu. CSS shows the menu only at 820px or less. Listeners run only while
 * it is open: Escape, focus leaving the header, or a tap on a button or link in it closes it.
 */
function useAppMenu(): AppMenu {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const header = useRef<HTMLElement>(null)
  const menuButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!isMenuOpen) return
    const close = (): void => setIsMenuOpen(false)
    const isOutside = (target: EventTarget | null): boolean =>
      target instanceof Node && !header.current?.contains(target)

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      close()
      menuButton.current?.focus()
    }
    const onFocusIn = (e: FocusEvent): void => {
      if (isOutside(e.target)) close()
    }
    // The menu button toggles on its own click, so only the other items close here.
    const onClick = (e: MouseEvent): void => {
      const item = e.target instanceof Element ? e.target.closest('button, a') : null
      if (item === null || item === menuButton.current || isOutside(item)) return
      close()
      // Only when the item still has focus: a dialog it opened has already taken focus, which we
      // must not steal.
      if (document.activeElement === item) menuButton.current?.focus()
    }

    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('click', onClick)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('click', onClick)
    }
  }, [isMenuOpen])

  return {
    isMenuOpen,
    toggleMenu: () => setIsMenuOpen((open) => !open),
    closeMenu: () => setIsMenuOpen(false),
    header,
    menuButton,
  }
}

// -- Panel sheets --

type Sheet = 'colors' | 'layers' | 'tools'

type Sheets = {
  open: Sheet | null
  toggle: (sheet: Sheet) => void
  closeAndFocus: () => void
  colorsSheet: RefObject<HTMLDivElement | null>
  layersSheet: RefObject<HTMLElement | null>
  toolsSheet: RefObject<HTMLDivElement | null>
  colorsButton: RefObject<HTMLButtonElement | null>
  layersButton: RefObject<HTMLButtonElement | null>
  toolsButton: RefObject<HTMLButtonElement | null>
}

/**
 * Open state of the phone panel sheets; only one is open. CSS shows a sheet only at 820px or less.
 * Escape or focus leaving the sheet closes it. The scrim closes it through its own onClick, not a
 * document listener: a picker drag that ends outside fires click on a common ancestor.
 */
function useSheets(): Sheets {
  const [open, setOpen] = useState<Sheet | null>(null)
  const colorsSheet = useRef<HTMLDivElement>(null)
  const layersSheet = useRef<HTMLElement>(null)
  const toolsSheet = useRef<HTMLDivElement>(null)
  const colorsButton = useRef<HTMLButtonElement>(null)
  const layersButton = useRef<HTMLButtonElement>(null)
  const toolsButton = useRef<HTMLButtonElement>(null)

  const buttonRef = useCallback(
    (sheet: Sheet): RefObject<HTMLButtonElement | null> =>
      sheet === 'colors' ? colorsButton : sheet === 'layers' ? layersButton : toolsButton,
    [],
  )

  useEffect(() => {
    if (open === null) return
    const sheet = (open === 'colors' ? colorsSheet : open === 'layers' ? layersSheet : toolsSheet)
      .current
    sheet?.focus()

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      setOpen(null)
      buttonRef(open).current?.focus()
    }
    const onFocusIn = (e: FocusEvent): void => {
      if (e.target instanceof Node && !sheet?.contains(e.target)) setOpen(null)
    }

    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('focusin', onFocusIn)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('focusin', onFocusIn)
    }
  }, [open, buttonRef])

  return {
    open,
    toggle: (sheet) => setOpen((current) => (current === sheet ? null : sheet)),
    closeAndFocus: () => {
      if (open === null) return
      setOpen(null)
      buttonRef(open).current?.focus()
    },
    colorsSheet,
    layersSheet,
    colorsButton,
    layersButton,
    toolsButton,
    toolsSheet,
  }
}

// Its own component so a tool change re-renders only the button, not the whole app.
function ToolButton({ sheets }: { sheets: Sheets }): JSX.Element {
  const { activeTool } = useEditorState()

  return (
    <button
      ref={sheets.toolsButton}
      type="button"
      className="btn app__tool-button"
      aria-label="Tools panel"
      aria-expanded={sheets.open === 'tools'}
      aria-controls={TOOLS_SHEET_ID}
      onClick={() => sheets.toggle('tools')}
    >
      {TOOLS.find(({ tool }) => tool === activeTool)?.icon}
    </button>
  )
}

// Its own component so a color change re-renders only the buttons, not the whole app.
function SheetButtons({ sheets }: { sheets: Sheets }): JSX.Element {
  const { activeColor } = useEditorState()

  return (
    <div className="app__sheet-buttons">
      <button
        ref={sheets.layersButton}
        type="button"
        className="btn app__sheet-button"
        aria-label="Layers panel"
        aria-expanded={sheets.open === 'layers'}
        aria-controls={LAYERS_SHEET_ID}
        onClick={() => sheets.toggle('layers')}
      >
        <LayersIcon />
      </button>
      <button
        ref={sheets.colorsButton}
        type="button"
        className="btn app__sheet-button"
        aria-label="Color panel"
        aria-expanded={sheets.open === 'colors'}
        aria-controls={COLORS_SHEET_ID}
        onClick={() => sheets.toggle('colors')}
      >
        <span
          className="app__sheet-swatch"
          style={{
            background: activeColor.endsWith('ff')
              ? activeColor
              : `linear-gradient(to right, ${activeColor.slice(0, 7)} 50%, ${activeColor} 50%)`,
          }}
        />
      </button>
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
        {saveError && 'Autosave failed. Use Save to keep a copy.'}
      </span>
      <a
        className="app__status-link"
        href="https://github.com/NgnPhcHung/dotto"
        target="_blank"
        rel="noopener"
        aria-label="Star on GitHub (opens in a new tab)"
      >
        Star on GitHub
      </a>
    </footer>
  )
}
