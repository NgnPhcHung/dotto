// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer'
import { LIMITS } from '@pixel-drawer/contract'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fromDense } from '../../editor/editor.public.ts'
import { toDocumentV2 } from './document.mapper.ts'
import { importDocumentFile } from './import-document.use-case.ts'

beforeEach(() => {
  vi.stubGlobal('Blob', NodeBlob)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('rejects an oversized file without reading it', async () => {
  const file = new File(['x'], 'a.json')
  Object.defineProperty(file, 'size', { value: LIMITS.maxFileBytes + 1 })
  const text = vi.spyOn(file, 'text')
  const r = await importDocumentFile(file)
  expect(r.ok).toBe(false)
  expect(text).not.toHaveBeenCalled()
})

it('round trips a valid file', async () => {
  const doc = {
    width: 1,
    height: 1,
    layers: [
      {
        id: 'l1',
        name: 'L',
        visible: true,
        cels: [
          fromDense(Uint8Array.of(1, 2, 3, 4), 1, 1),
          fromDense(Uint8Array.of(5, 6, 7, 8), 1, 1),
        ],
      },
    ],
    palette: ['#ff0000ff'],
    fps: 12,
    modifiedAt: new Date(5).toISOString(),
  }
  const file = new File([JSON.stringify(await toDocumentV2(doc))], 'a.json')
  const r = await importDocumentFile(file)
  expect(r).toEqual({ ok: true, value: doc })
})

it('returns the mapper error for broken JSON', async () => {
  const r = await importDocumentFile(new File(['{nope'], 'a.json'))
  expect(r).toEqual({ ok: false, error: 'This file is not valid JSON.' })
})

it('reads a file of exactly the size limit', async () => {
  const file = new File(['x'], 'a.json')
  Object.defineProperty(file, 'size', { value: LIMITS.maxFileBytes })
  const text = vi.spyOn(file, 'text')
  await importDocumentFile(file)
  expect(text).toHaveBeenCalledOnce()
})

it('returns an error when the file cannot be read', async () => {
  const file = new File(['x'], 'a.json')
  vi.spyOn(file, 'text').mockRejectedValue(new DOMException('gone', 'NotReadableError'))
  const r = await importDocumentFile(file)
  expect(r).toEqual({ ok: false, error: 'This file could not be read.' })
})
