// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { playStartAnimation } from './start-animation.ts'

let root: HTMLElement

/** Puts the start screen on the page; jsdom has no CSS animations, so the lid's one is faked. */
const showSplash = ({ currentTime = 0, moving = true } = {}): void => {
  root.innerHTML = '<div class="splash"><svg><g class="toilet__lid"></g></svg></div>'
  const animation = { currentTime, effect: { getTiming: () => ({ delay: 200, duration: 800 }) } }
  Object.assign(root.querySelector('.toilet__lid') as Element, {
    getAnimations: () => (moving ? [animation] : []),
  })
}

const watch = (): (() => boolean) => {
  let shown = false
  void playStartAnimation(root).then(() => {
    shown = true
  })
  return () => shown
}

/** 1 ms is enough for the task in which the app is shown. */
const tick = (ms = 1) => vi.advanceTimersByTimeAsync(ms)

const press = (key: string, repeat = false): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true })
  document.body.dispatchEvent(event)
  return event
}

/** Keys that get past the start screen, as the editor's window listeners would see them. */
const listenToKeys = () => {
  const heard = vi.fn()
  window.addEventListener('keydown', heard)
  return { heard, stop: () => window.removeEventListener('keydown', heard) }
}

beforeEach(() => {
  vi.useFakeTimers()
  root = document.createElement('div')
  document.body.append(root)
  showSplash()
})

afterEach(async () => {
  await vi.runAllTimersAsync()
  root.replaceChildren()
  press('a')
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  root.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('shows the app when the first lid loop ends, counting the time already played', async () => {
  showSplash({ currentTime: 300 })
  const shown = watch()
  await tick(699)
  expect(shown()).toBe(false)
  await tick(2)
  expect(shown()).toBe(true)
})

it('waits again on the next page load', async () => {
  watch()
  await tick(1000)
  const shown = watch()
  await tick(999)
  expect(shown()).toBe(false)
  await tick(2)
  expect(shown()).toBe(true)
})

it.each([
  ['nothing moves (reduced motion)', { moving: false }],
  ['loading took longer than one loop', { currentTime: 1500 }],
])('adds no wait when %s', async (_, splash) => {
  showSplash(splash)
  const shown = watch()
  await tick()
  expect(shown()).toBe(true)
})

it('adds no wait when the user pressed something before the script ran', async () => {
  vi.stubGlobal('navigator', { userActivation: { isActive: true, hasBeenActive: true } })
  const shown = watch()
  await tick()
  expect(shown()).toBe(true)
})

it('waits on a reload, where only the sticky activation is left from the page before', async () => {
  vi.stubGlobal('navigator', { userActivation: { isActive: false, hasBeenActive: true } })
  const shown = watch()
  await tick(999)
  expect(shown()).toBe(false)
})

it('keeps waiting at a repeating key, such as a reload key still held', async () => {
  const shown = watch()
  expect(press('F5', true).defaultPrevented).toBe(true)
  await tick()
  expect(shown()).toBe(false)
})

it('ends the wait at a mouse press and cancels it', async () => {
  const shown = watch()
  const first = new Event('mousedown', { bubbles: true, cancelable: true })
  document.body.dispatchEvent(first)
  await tick()
  expect(shown()).toBe(true)
  expect(first.defaultPrevented).toBe(true)

  const later = new Event('mousedown', { bubbles: true, cancelable: true })
  document.body.dispatchEvent(later)
  expect(later.defaultPrevented).toBe(false)
})

it('ends the wait when the last finger lifts, with every touch cancelled', async () => {
  const shown = watch()
  const touch = (type: string, fingersLeft: number): Event => {
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.assign(event, { touches: { length: fingersLeft } })
    document.body.dispatchEvent(event)
    return event
  }
  expect(touch('touchstart', 1).defaultPrevented).toBe(true)
  expect(touch('touchstart', 2).defaultPrevented).toBe(true)
  expect(touch('touchend', 1).defaultPrevented).toBe(true)
  await tick()
  expect(shown()).toBe(false)
  expect(touch('touchend', 0).defaultPrevented).toBe(true)
  await tick()
  expect(shown()).toBe(true)
  expect(touch('touchstart', 1).defaultPrevented).toBe(false)
})

/** Shows an app button and returns a click on it that tells whether the button heard it. */
const showButton = (): ((pointerType: string) => boolean) => {
  root.innerHTML = '<button></button>'
  const button = root.querySelector('button') as HTMLButtonElement
  return (pointerType) => {
    const heard = vi.fn()
    button.addEventListener('click', heard, { once: true })
    const event = new MouseEvent('click', { bubbles: true, cancelable: true })
    button.dispatchEvent(Object.assign(event, { pointerType }))
    return heard.mock.calls.length === 1
  }
}

it.each(['touch', 'pen'])('stops one %s click that no press on the app started', async (type) => {
  watch()
  await tick(2000)
  const click = showButton()
  expect(click('')).toBe(true)
  expect(click('mouse')).toBe(true)
  expect(click(type)).toBe(false)
  expect(click(type)).toBe(true)
})

it('lets a touch click through after a press on the app', async () => {
  watch()
  await tick(2000)
  const click = showButton()
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  expect(click('touch')).toBe(true)
})

it('keeps the guard for the app after a touch click on the start screen', async () => {
  watch()
  await tick(2000)
  const splash = root.querySelector('.splash') as HTMLElement
  const event = new MouseEvent('click', { bubbles: true, cancelable: true })
  splash.dispatchEvent(Object.assign(event, { pointerType: 'touch' }))
  expect(showButton()('touch')).toBe(false)
})

it('shows the app only after the press has been handled, so it cannot reach the app', async () => {
  const shown = watch()
  let shownDuringPress = false
  const later = async () => {
    await Promise.resolve()
    await Promise.resolve()
    shownDuringPress = shown()
  }
  window.addEventListener('keydown', () => void later(), { once: true })
  press('e')
  await Promise.resolve()
  await Promise.resolve()
  expect(shownDuringPress).toBe(false)
  expect(shown()).toBe(false)
  await tick()
  expect(shown()).toBe(true)
})

it('ends the wait at a key and drops its repeats until a new press', async () => {
  const shown = watch()
  press('e')
  await tick()
  expect(shown()).toBe(true)

  root.innerHTML = '<main></main>'
  const { heard, stop } = listenToKeys()
  expect(press('e', true).defaultPrevented).toBe(true)
  expect(heard).not.toHaveBeenCalled()
  press('e')
  press('e', true)
  expect(heard).toHaveBeenCalledTimes(2)
  stop()
})

it('drops the repeats of a key held since before the script ran, with no wait left', async () => {
  showSplash({ currentTime: 2000 })
  watch()
  await tick()
  root.innerHTML = '<main></main>'
  const { heard, stop } = listenToKeys()
  press(']', true)
  expect(heard).not.toHaveBeenCalled()
  stop()
})

it('does not end the wait at a modifier alone, so a shortcut cannot slip through', async () => {
  const shown = watch()
  press('Control')
  await tick()
  expect(shown()).toBe(false)
  press('z')
  await tick()
  expect(shown()).toBe(true)
})
