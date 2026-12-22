// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Release } from '../changelog.public.ts'
import { formatReleaseDate, isUpdatesPath, splitInlineCode, UpdatesPage } from './UpdatesPage.tsx'

const fakeReleases: Release[] = [
  {
    version: '2.1.0',
    date: '2026-12-07',
    sections: [
      { kind: 'added', items: ['Step frames with keys `,` and `.`.'] },
      { kind: 'fixed', items: ['No crash on <b>bold</b> names.'] },
    ],
  },
  {
    version: '2.0.0',
    date: '2026-01-01',
    sections: [{ kind: 'changed', items: ['New look.'] }],
  },
]

afterEach(cleanup)

describe('UpdatesPage', () => {
  it('shows one h1 and an h2 per version, newest first', () => {
    render(<UpdatesPage releases={fakeReleases} />)

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1, name: 'Updates' })).toBeTruthy()
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(['v2.1.0', 'v2.0.0'])
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.getByRole('banner')).toBeTruthy()
    expect(screen.getByRole('main')).toBeTruthy()
  })

  it('labels each group with text and lists its items', () => {
    render(<UpdatesPage releases={fakeReleases} />)

    expect(screen.getByRole('list', { name: 'Added' }).textContent).toBe(
      'Step frames with keys , and ..',
    )
    expect(
      within(screen.getByRole('list', { name: 'Fixed' })).getAllByRole('listitem'),
    ).toHaveLength(1)
    expect(screen.getByRole('list', { name: 'Changed' })).toBeTruthy()
  })

  it('renders backtick spans as code and keeps other text plain', () => {
    const { container } = render(<UpdatesPage releases={fakeReleases} />)

    expect([...container.querySelectorAll('code')].map((code) => code.textContent)).toEqual([
      ',',
      '.',
    ])
    expect(container.querySelector('b')).toBeNull()
    expect(screen.getByText('No crash on <b>bold</b> names.')).toBeTruthy()
  })

  it('shows the release date as UTC in a time element', () => {
    const { container } = render(<UpdatesPage releases={fakeReleases} />)

    const time = container.querySelector('time[datetime="2026-12-07"]')
    expect(time?.textContent).toBe(formatReleaseDate('2026-12-07'))
  })

  it('links to the editor', () => {
    render(<UpdatesPage releases={fakeReleases} />)

    expect(screen.getByRole('link', { name: 'Open editor' }).getAttribute('href')).toBe('/')
  })

  it('marks only the first release as latest', () => {
    render(<UpdatesPage releases={fakeReleases} />)

    const [first, second] = screen.getAllByRole('article')
    expect(within(first as HTMLElement).queryByText('Latest')).toBeTruthy()
    expect(within(second as HTMLElement).queryByText('Latest')).toBeNull()
    expect(screen.getAllByText('Latest')).toHaveLength(1)
  })

  it('renders the releases from CHANGELOG.md by default', () => {
    render(<UpdatesPage />)

    expect(screen.getAllByRole('heading', { level: 2 }).length).toBeGreaterThan(0)
  })
})

describe('isUpdatesPath', () => {
  it.each(['/updates', '/updates/'])('accepts %s', (path) => {
    expect(isUpdatesPath(path)).toBe(true)
  })

  it.each(['/', '', '/updates/x', '/updatesx', '/Updates', '/x/updates'])('rejects %s', (path) => {
    expect(isUpdatesPath(path)).toBe(false)
  })
})

describe('formatReleaseDate', () => {
  it('never shifts a day', () => {
    expect(formatReleaseDate('2026-01-01', 'en-GB')).toBe('1 Jan 2026')
  })

  it('formats with the given locale', () => {
    expect(formatReleaseDate('2026-12-07', 'en-GB')).toBe('7 Dec 2026')
    expect(formatReleaseDate('2026-12-07', 'en-US')).toBe('Dec 7, 2026')
  })

  it('uses the default locale when none is given', () => {
    const expected = new Intl.DateTimeFormat(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date('2026-12-07T00:00:00Z'))
    expect(formatReleaseDate('2026-12-07')).toBe(expected)
  })

  it('keeps an invalid date as it is', () => {
    expect(formatReleaseDate('2026-13-45')).toBe('2026-13-45')
  })
})

describe('splitInlineCode', () => {
  it('keeps an unmatched backtick as text', () => {
    expect(splitInlineCode('a `b` c `d')).toEqual([
      { code: false, text: 'a ' },
      { code: true, text: 'b' },
      { code: false, text: ' c ' },
      { code: false, text: '`d' },
    ])
  })
})
