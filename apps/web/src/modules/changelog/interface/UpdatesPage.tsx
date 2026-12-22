import { type JSX, useId } from 'react'
import {
  releases as allReleases,
  type ChangeKind,
  type Release,
  type ReleaseSection,
} from '../changelog.public.ts'
import './updates.css'

const KIND_LABEL: Record<ChangeKind, string> = {
  added: 'Added',
  changed: 'Changed',
  fixed: 'Fixed',
}

/** True for `/updates` and `/updates/`, the paths that show the updates page instead of the editor. */
export const isUpdatesPath = (pathname: string): boolean => /^\/updates\/?$/.test(pathname)

/**
 * Formats an ISO `YYYY-MM-DD` date as e.g. "7 Dec 2026", read as UTC so it never shifts a day.
 * Uses the browser locale unless `locale` is given.
 */
export const formatReleaseDate = (isoDate: string, locale?: string): string => {
  const date = new Date(`${isoDate}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return isoDate
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date)
}

type InlinePart = { code: boolean; text: string }

/**
 * Splits text on backtick pairs: odd parts are inline code.
 * A trailing unmatched backtick is kept as plain text.
 */
export const splitInlineCode = (text: string): InlinePart[] => {
  const parts = text.split('`')
  const unmatched = parts.length % 2 === 0 ? parts.pop() : undefined
  const result = parts.map((part, i) => ({ code: i % 2 === 1, text: part }))
  if (unmatched !== undefined) result.push({ code: false, text: `\`${unmatched}` })
  return result.filter((part) => part.text !== '')
}

function InlineText({ text }: { text: string }): JSX.Element {
  return (
    <>
      {splitInlineCode(text).map((part, i) =>
        // biome-ignore lint/suspicious/noArrayIndexKey: parts are static and never reorder
        part.code ? <code key={i}>{part.text}</code> : <span key={i}>{part.text}</span>,
      )}
    </>
  )
}

function SectionList({ section }: { section: ReleaseSection }): JSX.Element {
  const labelId = useId()
  return (
    <div className="updates__group">
      <h3 id={labelId} className={`updates__tag updates__tag--${section.kind}`}>
        {KIND_LABEL[section.kind]}
      </h3>
      <ul aria-labelledby={labelId} className="updates__list">
        {section.items.map((item, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: items are static and may repeat
          <li key={i}>
            <InlineText text={item} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function ReleaseArticle({ release, latest }: { release: Release; latest: boolean }): JSX.Element {
  const headingId = useId()
  return (
    <article aria-labelledby={headingId} className="updates__release">
      <div className="updates__release-head">
        <h2 id={headingId} className="updates__version">
          v{release.version}
        </h2>
        {latest && <span className="updates__latest">Latest</span>}
        <time dateTime={release.date} className="updates__date">
          {formatReleaseDate(release.date)}
        </time>
      </div>
      {release.sections.map((section, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a kind may appear twice in one release
        <SectionList key={i} section={section} />
      ))}
    </article>
  )
}

type UpdatesPageProps = { releases?: Release[] }

export function UpdatesPage({ releases = allReleases }: UpdatesPageProps): JSX.Element {
  return (
    <div className="updates">
      <header className="updates__bar">
        <span className="app__wordmark">Dotto</span>
        <a href="/" className="btn updates__back">
          Open editor
        </a>
      </header>
      <main className="updates__main">
        <h1 className="updates__title">Updates</h1>
        <p className="updates__intro">New features, changes and fixes in each version.</p>
        {releases.map((release, i) => (
          <ReleaseArticle key={release.version} release={release} latest={i === 0} />
        ))}
      </main>
    </div>
  )
}
