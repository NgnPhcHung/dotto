// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { type JSX, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubDialog } from '../../../shared/dialog/test-dialog.ts'
import {
  exportPngBytes,
  exportPngFile,
  exportSpriteSheetBytes,
  exportSpriteSheetFile,
} from '../../export/export.public.ts'
import { createEditorService } from '../application/editor.service.ts'
import type { EditorDocument } from '../domain/layer.ts'
import { EditorProvider } from './EditorContext.tsx'
import { DEFAULT_EXPORT_CHOICES, type ExportChoices, ExportDialog } from './ExportDialog.tsx'
import { Toolbar } from './Toolbar.tsx'

vi.mock('../../export/export.public.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../export/export.public.ts')>()),
  exportPngFile: vi.fn(),
  exportSpriteSheetFile: vi.fn(),
  exportPngBytes: vi.fn(),
  exportSpriteSheetBytes: vi.fn(),
}))

const createService = (width = 32, height = 32, frames = 1) => {
  let nextId = 0
  const service = createEditorService(
    {
      now: () => new Date('2026-11-28T10:00:00.000Z'),
      newId: () => `layer${++nextId}`,
      setTimer: () => 0,
      clearTimer: () => undefined,
    },
    { width, height },
  )
  for (let i = 1; i < frames; i++) service.addFrame()
  return service
}

type HarnessProps = {
  doc: EditorDocument
  activeFrame?: number
  initial?: Partial<ExportChoices>
  onClose?: () => void
}

const Harness = ({ doc, activeFrame = 0, initial, onClose }: HarnessProps): JSX.Element => {
  const [choices, setChoices] = useState<ExportChoices>({ ...DEFAULT_EXPORT_CHOICES, ...initial })
  return (
    <ExportDialog
      document={doc}
      activeFrame={activeFrame}
      choices={choices}
      onChoicesChange={setChoices}
      onClose={onClose ?? (() => undefined)}
    />
  )
}

const open = (
  width = 32,
  height = 32,
  options: { frames?: number; initial?: Partial<ExportChoices>; onClose?: () => void } = {},
) => {
  const service = createService(width, height, options.frames)
  const { document: doc, activeFrame } = service.getSnapshot()
  const view = render(
    <Harness
      doc={doc}
      activeFrame={activeFrame}
      initial={options.initial}
      onClose={options.onClose}
    />,
  )
  return { doc, activeFrame, view }
}

const group = (name: string) => screen.getByRole('group', { name })
const radio = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name })
const checkedIn = (name: string) =>
  [...group(name).querySelectorAll<HTMLInputElement>('input[type="radio"]')]
    .filter((r) => r.checked)
    .map((r) => r.closest('label')?.textContent)
const exportButton = () => screen.getByRole('button', { name: 'Export' })
const hexField = () => screen.getByLabelText<HTMLInputElement>('Background hex')
const swatch = () => screen.getByLabelText<HTMLInputElement>('Pick background color')
/** Lets the preview delay pass inside `act`, so a preview that does start is flushed. */
const afterPreviewDelay = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 150)))

type Bytes = Awaited<ReturnType<typeof exportPngBytes>>
type Saved = Awaited<ReturnType<typeof exportPngFile>>

const deferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

let restoreDialog: () => void
let urlCount = 0
const createObjectURL = vi.fn((_blob: Blob) => `blob:${++urlCount}`)
const revokeObjectURL = vi.fn((_url: string) => undefined)

beforeEach(() => {
  restoreDialog = stubDialog()
  vi.clearAllMocks()
  urlCount = 0
  vi.mocked(exportPngFile).mockResolvedValue({ ok: true, value: undefined })
  vi.mocked(exportSpriteSheetFile).mockResolvedValue({ ok: true, value: undefined })
  vi.mocked(exportPngBytes).mockResolvedValue({ ok: true, value: new Uint8Array([1]) })
  vi.mocked(exportSpriteSheetBytes).mockResolvedValue({ ok: true, value: new Uint8Array([2]) })
  URL.createObjectURL = createObjectURL
  URL.revokeObjectURL = revokeObjectURL
})

afterEach(() => {
  cleanup()
  restoreDialog()
  Reflect.deleteProperty(URL, 'createObjectURL')
  Reflect.deleteProperty(URL, 'revokeObjectURL')
})

describe('ExportDialog', () => {
  it('shows the three choice groups with the defaults checked', () => {
    open()
    expect(screen.getByRole('dialog', { name: 'Export PNG' })).toBeTruthy()
    expect(checkedIn('Frames')).toEqual(['Current frame'])
    expect(checkedIn('Scale')).toEqual(['1x'])
    expect(checkedIn('Background')).toEqual(['Transparent'])
    expect(screen.getByText('32 x 32 px')).toBeTruthy()
    expect(document.activeElement).toBe(radio('Current frame'))
  })

  it('updates the output size when the scale changes', () => {
    open()
    fireEvent.click(radio('16x'))
    expect(checkedIn('Scale')).toEqual(['16x'])
    expect(screen.getByText('512 x 512 px')).toBeTruthy()
  })

  it('names each group of radios apart, so arrow keys stay inside a group', () => {
    open()
    const names = ['Frames', 'Scale', 'Background'].map((g) => {
      const inputs = [...group(g).querySelectorAll<HTMLInputElement>('input[type="radio"]')]
      expect(new Set(inputs.map((i) => i.name)).size).toBe(1)
      return inputs[0]?.name
    })
    expect(new Set(names).size).toBe(3)
  })

  it('disables scales over the PNG limit and says why', () => {
    open(2000, 200)
    expect(['1x', '2x', '4x', '8x', '16x'].map((s) => radio(s).disabled)).toEqual([
      false,
      false,
      true,
      true,
      true,
    ])
    expect(group('Scale').getAttribute('aria-describedby')).toBeTruthy()
    expect(screen.getByText('Larger scales go over the 4096 px limit.')).toBeTruthy()
  })

  it('uses the sheet size for the sheet: 5 frames of 300 x 300 make a 3 x 2 grid', () => {
    open(300, 300, { frames: 5 })
    fireEvent.click(radio('All frames (sprite sheet)'))
    expect(screen.getByText('900 x 600 px')).toBeTruthy()
    expect(screen.getByText('5 frames, 3 x 2 grid')).toBeTruthy()
    expect(radio('4x').disabled).toBe(false)
    expect(radio('8x').disabled).toBe(true)
  })

  it('falls back to the largest scale that fits and exports with it', async () => {
    const { doc } = open(300, 300, { frames: 5, initial: { scale: 16 } })
    expect(checkedIn('Scale')).toEqual(['8x'])
    expect(screen.getByText('2400 x 2400 px')).toBeTruthy()
    fireEvent.click(radio('All frames (sprite sheet)'))
    expect(checkedIn('Scale')).toEqual(['4x'])
    expect(screen.getByText('3600 x 2400 px')).toBeTruthy()
    fireEvent.click(exportButton())
    await waitFor(() => expect(exportSpriteSheetFile).toHaveBeenCalledWith(doc, 4, null))
  })

  it('disables Export when the sheet does not fit even at 1x', () => {
    open(1500, 1500, { frames: 5, initial: { what: 'sheet' } })
    expect(checkedIn('Scale')).toEqual([])
    expect((exportButton() as HTMLButtonElement).disabled).toBe(true)
    const note = screen.getByText(/even at 1x/)
    expect(exportButton().getAttribute('aria-describedby')).toBe(note.id)
  })

  it('brings the picked 16x back after the sheet, once the frame fits again', () => {
    open(200, 200, { frames: 5 })
    fireEvent.click(radio('16x'))
    expect(checkedIn('Scale')).toEqual(['16x'])
    fireEvent.click(radio('All frames (sprite sheet)'))
    expect(checkedIn('Scale')).toEqual(['4x'])
    fireEvent.click(radio('Current frame'))
    expect(checkedIn('Scale')).toEqual(['16x'])
  })

  it('exports the active frame with the scale and no background', async () => {
    const service = createService(16, 16, 3)
    act(() => service.setActiveFrame(1))
    const { document: doc } = service.getSnapshot()
    render(<Harness doc={doc} activeFrame={1} />)
    fireEvent.click(radio('2x'))
    fireEvent.click(exportButton())
    await waitFor(() => expect(exportPngFile).toHaveBeenCalledWith(doc, 2, 1, null))
    expect(exportSpriteSheetFile).not.toHaveBeenCalled()
  })

  it('exports the sheet when All frames is chosen', async () => {
    const { doc } = open(16, 16, { frames: 2 })
    fireEvent.click(radio('All frames (sprite sheet)'))
    fireEvent.click(exportButton())
    await waitFor(() => expect(exportSpriteSheetFile).toHaveBeenCalledWith(doc, 1, null))
    expect(exportPngFile).not.toHaveBeenCalled()
  })

  it('passes white by default when Color is chosen', async () => {
    const { doc } = open()
    fireEvent.click(radio('Color'))
    expect(hexField().value).toBe('#FFFFFF')
    fireEvent.click(exportButton())
    await waitFor(() =>
      expect(exportPngFile).toHaveBeenCalledWith(doc, 1, 0, { r: 255, g: 255, b: 255 }),
    )
  })

  it('passes a typed hex color and picks Color for it', async () => {
    const { doc } = open()
    const hex = hexField()
    fireEvent.change(hex, { target: { value: '1a2b3c' } })
    fireEvent.keyDown(hex, { key: 'Enter' })
    expect(checkedIn('Background')).toEqual(['Color'])
    expect(hex.value).toBe('#1A2B3C')
    fireEvent.click(exportButton())
    await waitFor(() =>
      expect(exportPngFile).toHaveBeenCalledWith(doc, 1, 0, { r: 26, g: 43, b: 60 }),
    )
  })

  it('takes the color from the swatch picker', async () => {
    const { doc } = open()
    fireEvent.change(swatch(), { target: { value: '#ff0000' } })
    expect(checkedIn('Background')).toEqual(['Color'])
    fireEvent.click(exportButton())
    await waitFor(() =>
      expect(exportPngFile).toHaveBeenCalledWith(doc, 1, 0, { r: 255, g: 0, b: 0 }),
    )
  })

  it('rejects a bad hex color and does not export', () => {
    open()
    const hex = hexField()
    fireEvent.change(hex, { target: { value: '#12xz' } })
    fireEvent.blur(hex)
    expect(hex.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('alert').textContent).toBe('Use 6 hex digits, like #1A2B3C.')
    fireEvent.click(exportButton())
    expect(exportPngFile).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(hex)
  })

  it('rejects a 3 digit hex color', () => {
    open()
    const hex = hexField()
    fireEvent.change(hex, { target: { value: '#fff' } })
    fireEvent.keyDown(hex, { key: 'Enter' })
    expect(hex.getAttribute('aria-invalid')).toBe('true')
    expect(checkedIn('Background')).toEqual(['Transparent'])
  })

  it('accepts a pasted hex color with spaces around it', () => {
    open()
    const hex = hexField()
    fireEvent.change(hex, { target: { value: ' #1a2b3c ' } })
    fireEvent.keyDown(hex, { key: 'Enter' })
    expect(hex.getAttribute('aria-invalid')).toBeNull()
    expect(hex.value).toBe('#1A2B3C')
  })

  it('moves the swatch to a committed hex color, in lowercase', () => {
    open()
    const hex = hexField()
    fireEvent.change(hex, { target: { value: '#1A2B3C' } })
    fireEvent.keyDown(hex, { key: 'Enter' })
    expect(swatch().value).toBe('#1a2b3c')
  })

  it('exports with hex text that is still pending when Export is pressed', async () => {
    const { doc } = open()
    fireEvent.change(hexField(), { target: { value: '00ff00' } })
    fireEvent.click(exportButton())
    await waitFor(() =>
      expect(exportPngFile).toHaveBeenCalledWith(doc, 1, 0, { r: 0, g: 255, b: 0 }),
    )
  })

  it('drops bad hex text when Transparent is chosen, so it does not block Export', async () => {
    const { doc } = open(32, 32, { initial: { background: 'color' } })
    const hex = hexField()
    fireEvent.change(hex, { target: { value: '#12xz' } })
    fireEvent.blur(hex)
    expect(hex.getAttribute('aria-invalid')).toBe('true')
    fireEvent.click(radio('Transparent'))
    expect(hex.getAttribute('aria-invalid')).toBeNull()
    expect(hex.value).toBe('#FFFFFF')
    fireEvent.click(exportButton())
    await waitFor(() => expect(exportPngFile).toHaveBeenCalledWith(doc, 1, 0, null))
  })

  it('exports once on a double click and shows the busy state while it runs', async () => {
    const user = userEvent.setup()
    const saved = deferred<Saved>()
    vi.mocked(exportPngFile).mockReturnValueOnce(saved.promise)
    open()
    await user.dblClick(exportButton())
    expect(exportPngFile).toHaveBeenCalledTimes(1)
    const busy = screen.getByRole('button', { name: 'Exporting...' })
    expect(busy.getAttribute('aria-busy')).toBe('true')
    expect(busy.querySelector('.toilet')?.getAttribute('aria-hidden')).toBe('true')
    await act(async () => saved.resolve({ ok: true, value: undefined }))
    expect(exportPngFile).toHaveBeenCalledTimes(1)
    expect(exportButton().hasAttribute('aria-busy')).toBe(false)
    expect(exportButton().querySelector('.toilet')).toBeNull()
  })

  it('closes after a successful export', async () => {
    const onClose = vi.fn()
    open(32, 32, { onClose })
    fireEvent.click(exportButton())
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('shows an export error inside the dialog and stays open', async () => {
    vi.mocked(exportSpriteSheetFile).mockResolvedValueOnce({ ok: false, error: 'Sheet too big.' })
    const onClose = vi.fn()
    open(32, 32, { onClose, initial: { what: 'sheet' } })
    fireEvent.click(exportButton())
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Sheet too big.')
    expect(screen.getByRole('dialog').contains(alert)).toBe(true)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('shows a message when the export throws and stays open', async () => {
    vi.mocked(exportPngFile).mockRejectedValueOnce(new Error('x'))
    const onClose = vi.fn()
    open(32, 32, { onClose })
    fireEvent.click(exportButton())
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not create the file. Try again, or try a smaller scale.',
    )
    expect(exportButton().querySelector('.toilet')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('encodes the preview once without a background and paints the color behind it', async () => {
    const { doc } = open()
    const preview = await screen.findByRole('img', { name: 'Preview of the current frame' })
    expect(exportPngBytes).toHaveBeenCalledWith(doc, 1, 0, null)
    expect(preview.style.backgroundColor).toBe('')

    fireEvent.click(radio('Color'))
    expect(preview.style.backgroundColor).toBe('rgb(255, 255, 255)')
    fireEvent.change(swatch(), { target: { value: '#ff0000' } })
    expect(preview.style.backgroundColor).toBe('rgb(255, 0, 0)')
    await afterPreviewDelay()
    expect(exportPngBytes).toHaveBeenCalledTimes(1)

    fireEvent.click(radio('Transparent'))
    expect(preview.style.backgroundColor).toBe('')
  })

  it('revokes each preview URL when it is replaced and on close', async () => {
    const { doc, view } = open(16, 16, { frames: 2 })
    const frame = await screen.findByRole('img', { name: 'Preview of the current frame' })
    expect(frame.getAttribute('src')).toBe('blob:1')

    fireEvent.click(radio('All frames (sprite sheet)'))
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:1')
    const sheet = await screen.findByRole('img', { name: 'Preview of the sprite sheet' })
    expect(sheet.getAttribute('src')).toBe('blob:2')
    expect(exportSpriteSheetBytes).toHaveBeenLastCalledWith(doc, 1, null)
    expect(revokeObjectURL).not.toHaveBeenCalledWith('blob:2')

    view.unmount()
    expect(revokeObjectURL).toHaveBeenCalledTimes(2)
    expect(revokeObjectURL).toHaveBeenLastCalledWith('blob:2')
  })

  it('drops a stale preview that resolves after a newer one', async () => {
    const older = deferred<Bytes>()
    const newer = deferred<Bytes>()
    vi.mocked(exportPngBytes).mockReturnValueOnce(older.promise)
    vi.mocked(exportSpriteSheetBytes).mockReturnValueOnce(newer.promise)
    open(16, 16, { frames: 2 })
    await waitFor(() => expect(exportPngBytes).toHaveBeenCalledTimes(1))
    fireEvent.click(radio('All frames (sprite sheet)'))
    await waitFor(() => expect(exportSpriteSheetBytes).toHaveBeenCalledTimes(1))

    await act(async () => newer.resolve({ ok: true, value: new Uint8Array([2]) }))
    const preview = screen.getByRole('img', { name: 'Preview of the sprite sheet' })
    expect(preview.getAttribute('src')).toBe('blob:1')

    await act(async () => older.resolve({ ok: true, value: new Uint8Array([1]) }))
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(preview.getAttribute('src')).toBe('blob:1')
    expect(preview.getAttribute('alt')).toBe('Preview of the sprite sheet')
  })

  it('turns the preview off above about 1024 x 1024 base pixels', async () => {
    open(1100, 1000)
    expect(screen.getByText('Preview is off for very large images.')).toBeTruthy()
    await afterPreviewDelay()
    expect(exportPngBytes).not.toHaveBeenCalled()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('uses the sheet size for the preview limit', async () => {
    open(600, 600, { frames: 4 })
    await screen.findByRole('img', { name: 'Preview of the current frame' })
    fireEvent.click(radio('All frames (sprite sheet)'))
    expect(screen.getByText('Preview is off for very large images.')).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
    await afterPreviewDelay()
    expect(exportSpriteSheetBytes).not.toHaveBeenCalled()
  })

  it('keeps the choices after closing and reopening from the toolbar', async () => {
    const service = createService(16, 16, 2)
    render(
      <EditorProvider service={service}>
        <Toolbar />
      </EditorProvider>,
    )
    const openButton = screen.getByRole('button', { name: 'Export' })
    fireEvent.click(openButton)
    fireEvent.click(radio('All frames (sprite sheet)'))
    fireEvent.click(radio('4x'))
    fireEvent.change(hexField(), { target: { value: '#00ff00' } })
    fireEvent.keyDown(hexField(), { key: 'Enter' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(openButton)
    expect(checkedIn('Frames')).toEqual(['All frames (sprite sheet)'])
    expect(checkedIn('Scale')).toEqual(['4x'])
    expect(checkedIn('Background')).toEqual(['Color'])
    expect(hexField().value).toBe('#00FF00')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Export' }))
    await waitFor(() =>
      expect(exportSpriteSheetFile).toHaveBeenCalledWith(service.getSnapshot().document, 4, {
        r: 0,
        g: 255,
        b: 0,
      }),
    )
  })
})
