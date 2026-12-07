// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Release } from '../changelog.public.ts'
import { markVersionSeen } from '../infrastructure/seen-version.ts'
import { WhatsNewButton } from './WhatsNewButton.tsx'

const release: Release = { version: '1.4.0', date: '2026-12-01', sections: [] }
const newLabel = "What's new in v1.4.0 (new, opens in a new tab)"
const seenLabel = "What's new in v1.4.0 (opens in a new tab)"

const preventNavigation = (event: MouseEvent): void => event.preventDefault()

beforeEach(() => {
  document.addEventListener('click', preventNavigation)
})

afterEach(() => {
  cleanup()
  document.removeEventListener('click', preventNavigation)
  localStorage.clear()
  vi.restoreAllMocks()
})

const hasDot = (link: HTMLElement): boolean => link.querySelector('[aria-hidden="true"]') !== null

describe('WhatsNewButton', () => {
  it('renders a link to /updates in a new tab with the version tag', () => {
    render(<WhatsNewButton release={release} />)

    const link = screen.getByRole('link', { name: /What's new in v1\.4\.0/ })
    expect(link.getAttribute('href')).toBe('/updates')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener')
    expect(link.textContent).toContain("What's new")
    expect(link.textContent).toContain('v1.4.0')
  })

  it('renders nothing without a release', () => {
    const { container } = render(<WhatsNewButton release={null} />)

    expect(container.innerHTML).toBe('')
  })

  it('shows the dot and a "new" label while the version is not seen', () => {
    render(<WhatsNewButton release={release} />)

    const link = screen.getByRole('link', { name: newLabel })
    expect(hasDot(link)).toBe(true)
  })

  it('shows no dot once the version is marked seen', () => {
    markVersionSeen('1.4.0')
    render(<WhatsNewButton release={release} />)

    const link = screen.getByRole('link', { name: seenLabel })
    expect(hasDot(link)).toBe(false)
  })

  it('shows the dot again when a newer version comes out', () => {
    markVersionSeen('1.3.0')
    render(<WhatsNewButton release={release} />)

    expect(screen.getByRole('link', { name: newLabel })).toBeTruthy()
  })

  it('saves the version on click', () => {
    render(<WhatsNewButton release={release} />)

    fireEvent.click(screen.getByRole('link'))

    expect(localStorage.getItem('pixel-drawer.seen-version')).toBe('1.4.0')
    expect(hasDot(screen.getByRole('link', { name: seenLabel }))).toBe(false)
  })

  it('does not crash when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    render(<WhatsNewButton release={release} />)
    const isNewFirst = screen.queryByRole('link', { name: newLabel }) !== null

    fireEvent.click(screen.getByRole('link'))

    expect(isNewFirst).toBe(true)
    expect(setItem).toHaveBeenCalledWith('pixel-drawer.seen-version', '1.4.0')
  })
})
