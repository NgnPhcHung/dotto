import { type JSX, useState } from 'react'
import { latestRelease, type Release } from '../changelog.public.ts'
import { markVersionSeen, readSeenVersion } from '../infrastructure/seen-version.ts'
import './whats-new.css'

/** `release` defaults to the newest release; `null` means there is none. */
type WhatsNewButtonProps = { release?: Release | null }

export function WhatsNewButton({
  release = latestRelease,
}: WhatsNewButtonProps): JSX.Element | null {
  const [seenVersion, setSeenVersion] = useState(readSeenVersion)

  if (!release) return null

  const tag = `v${release.version}`
  const isNew = seenVersion !== release.version
  const label = `What's new in ${tag} (${isNew ? 'new, ' : ''}opens in a new tab)`

  const onClick = (): void => {
    markVersionSeen(release.version)
    setSeenVersion(release.version)
  }

  return (
    <a
      href="/updates"
      target="_blank"
      rel="noopener"
      className="btn whats-new"
      aria-label={label}
      onClick={onClick}
    >
      What's new
      <span className="whats-new__version">{tag}</span>
      {isNew && <span className="whats-new__dot" aria-hidden="true" />}
    </a>
  )
}
