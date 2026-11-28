// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { downloadBlob } from './download.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('clicks a connected link with url and filename, then revokes and removes it', () => {
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    expect(this.href).toBe('blob:x')
    expect(this.download).toBe('a.txt')
    expect(this.isConnected).toBe(true)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  })
  downloadBlob(new Blob(['a']), 'a.txt')
  expect(click).toHaveBeenCalledOnce()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x')
  expect(document.querySelector('a')).toBeNull()
})
