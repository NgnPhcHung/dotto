export type ChangeKind = 'added' | 'changed' | 'fixed'

export type ReleaseSection = { kind: ChangeKind; items: string[] }

export type Release = { version: string; date: string; sections: ReleaseSection[] }

const VERSION_HEADING = /^## \[(\d+\.\d+\.\d+)\] - (\d{4}-\d{2}-\d{2})$/
const GROUP_HEADING = /^### (Added|Changed|Fixed)$/
const TOP_HEADING = /^#{1,2} /
const ANY_HEADING = /^#+ /
const ITEM = /^- \s*(.*\S)/

/**
 * Parses a Keep a Changelog markdown file into releases, newest version first.
 *
 * Lenient by design: anything that is not a version heading, a known group heading
 * (`Added`, `Changed`, `Fixed`) or an item inside a known group is skipped, never thrown.
 */
export const parseChangelog = (markdown: string): Release[] => {
  const releases: Release[] = []
  let release: Release | undefined
  let section: ReleaseSection | undefined

  for (const rawLine of markdown.replace(/^\uFEFF/, '').split('\n')) {
    const line = rawLine.trimEnd()
    const versionMatch = VERSION_HEADING.exec(line)
    if (versionMatch?.[1] && versionMatch[2]) {
      release = { version: versionMatch[1], date: versionMatch[2], sections: [] }
      releases.push(release)
      section = undefined
      continue
    }

    const groupMatch = GROUP_HEADING.exec(line)
    if (groupMatch?.[1] && release) {
      section = { kind: groupMatch[1].toLowerCase() as ChangeKind, items: [] }
      release.sections.push(section)
      continue
    }

    if (ANY_HEADING.test(line)) {
      section = undefined
      if (TOP_HEADING.test(line)) release = undefined
      continue
    }

    const itemMatch = ITEM.exec(line)
    if (itemMatch?.[1] && section) section.items.push(itemMatch[1])
  }

  return releases
    .map((r) => ({ ...r, sections: r.sections.filter((s) => s.items.length > 0) }))
    .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }))
}
