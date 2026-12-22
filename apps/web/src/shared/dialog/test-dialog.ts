type DialogMethods = Pick<HTMLDialogElement, 'showModal' | 'close'>

/**
 * Stubs `HTMLDialogElement.prototype.showModal` and `close` for jsdom, which does not implement
 * them: they only set and remove the `open` attribute. Call it in `beforeEach` (or at the top of
 * a test file) and call the returned function to restore the originals.
 */
export const stubDialog = (): (() => void) => {
  const proto = HTMLDialogElement.prototype
  const original: Partial<DialogMethods> = {
    showModal: Object.getOwnPropertyDescriptor(proto, 'showModal')?.value,
    close: Object.getOwnPropertyDescriptor(proto, 'close')?.value,
  }

  proto.showModal = function showModal(this: HTMLDialogElement): void {
    this.setAttribute('open', '')
  }
  proto.close = function close(this: HTMLDialogElement): void {
    this.removeAttribute('open')
  }

  return () => {
    for (const key of ['showModal', 'close'] as const) {
      const method = original[key]
      if (method) proto[key] = method
      else delete (proto as Partial<DialogMethods>)[key]
    }
  }
}
