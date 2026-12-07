import raw from '../../../../../CHANGELOG.md?raw'
import { parseChangelog, type Release } from './domain/parse-changelog.ts'

export type { ChangeKind, Release, ReleaseSection } from './domain/parse-changelog.ts'
export { parseChangelog }

export const releases: Release[] = parseChangelog(raw)

export const latestRelease: Release | undefined = releases[0]
