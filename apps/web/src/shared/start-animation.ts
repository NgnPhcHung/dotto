const MODIFIER_KEYS = ['Alt', 'AltGraph', 'Control', 'Meta', 'Shift']

/** Time until the first lid loop ends; NaN when nothing moves (reduced motion). */
const firstLoopLeftMs = (root: HTMLElement): number => {
  const animation = root.querySelector('.toilet__lid')?.getAnimations()[0]
  const timing = animation?.effect?.getTiming()
  return Number(timing?.delay) + Number(timing?.duration) - Number(animation?.currentTime)
}

/**
 * Resolves when the app may show: after the first lid loop of a page load, or at the first press.
 *
 * The press does not reach the app. A touch ends the wait only when the last finger lifts and
 * sends no click. A key that was already down does not repeat into the app until it is pressed
 * again, also after a slow script load, so the key listener is added even when there is no wait.
 *
 * A key repeat and a modifier alone do not end the wait: both can be left over from a reload
 * shortcut, and the second key of another shortcut would reach the app.
 */
export const playStartAnimation = (root: HTMLElement): Promise<void> =>
  new Promise((resolve) => {
    const over = new AbortController()
    const end = (): void => {
      over.abort()
      // A new task: resolving inside the event lets React render during it, so the app hears it.
      setTimeout(resolve)
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.repeat) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if (!root.querySelector('.splash')) window.removeEventListener('keydown', onKeyDown, true)
      if (!MODIFIER_KEYS.includes(e.key)) end()
    }
    window.addEventListener('keydown', onKeyDown, true)

    const leftMs = firstLoopLeftMs(root)
    if (!(leftMs > 0)) {
      end()
      return
    }
    const { signal } = over
    const cancel = (e: Event): void => e.preventDefault()
    const onMouseDown = (e: Event): void => {
      cancel(e)
      end()
    }
    const onTouchEnd = (e: TouchEvent): void => {
      if (e.touches.length === 0) end()
    }
    window.addEventListener('mousedown', onMouseDown, { signal })
    window.addEventListener('touchstart', cancel, { passive: false, signal })
    window.addEventListener('touchend', onTouchEnd, { signal })
    // A press made before this script ran. `isActive` belongs to this page load only, while Chrome
    // keeps `hasBeenActive` across a reload and a same-tab navigation.
    setTimeout(end, navigator.userActivation?.isActive ? 0 : leftMs)
  })
