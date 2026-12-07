// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { downloadBlob } from '../../../shared/download.ts'
import { createLayer } from '../../editor/editor.public.ts'
import { toDocumentV2 } from './document.mapper.ts'
import { exportDocumentFile } from './export-document.use-case.ts'

vi.mock('../../../shared/download.ts', () => ({ downloadBlob: vi.fn() }))

beforeEach(() => {
  vi.stubGlobal('Blob', NodeBlob)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('downloads a json blob named drawing.pixel.json', async () => {
  const doc = {
    width: 1,
    height: 1,
    layers: [createLayer('l1', 'L', 1, 1)],
    palette: [],
    fps: 8,
    modifiedAt: new Date(1).toISOString(),
  }
  await exportDocumentFile(doc)
  expect(downloadBlob).toHaveBeenCalledOnce()
  const [blob, name] = vi.mocked(downloadBlob).mock.calls[0] ?? []
  expect(blob?.type).toBe('application/json')
  expect(name).toBe('drawing.pixel.json')
  expect(JSON.parse((await blob?.text()) ?? '')).toEqual(await toDocumentV2(doc))
})
