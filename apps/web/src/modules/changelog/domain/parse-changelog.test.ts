import { describe, expect, it } from 'vitest'
import { parseChangelog } from './parse-changelog.ts'

const FULL = `# Changelog

All notable changes to this project will be documented in this file.

## [1.4.0] - 2026-12-07

### Added

- Frames: make animations with up to 64 frames.
- Timeline under the canvas: play and step (keys \`,\` and \`.\`).

### Changed

- Export button now opens a menu.

## [1.3.0] - 2026-11-20

### Fixed

- Undo no longer skips a step.

[1.4.0]: https://github.com/NgnPhcHung/pixel_drawer/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/NgnPhcHung/pixel_drawer/compare/v1.2.0...v1.3.0
`

describe('parseChangelog', () => {
  it('parses a full multi-version file, newest first, sections in file order', () => {
    expect(parseChangelog(FULL)).toEqual([
      {
        version: '1.4.0',
        date: '2026-12-07',
        sections: [
          {
            kind: 'added',
            items: [
              'Frames: make animations with up to 64 frames.',
              'Timeline under the canvas: play and step (keys `,` and `.`).',
            ],
          },
          { kind: 'changed', items: ['Export button now opens a menu.'] },
        ],
      },
      {
        version: '1.3.0',
        date: '2026-11-20',
        sections: [{ kind: 'fixed', items: ['Undo no longer skips a step.'] }],
      },
    ])
  })

  it('returns an empty list for an empty string', () => {
    expect(parseChangelog('')).toEqual([])
  })

  it('skips bad lines, items before any version and empty sections', () => {
    const md = [
      '- orphan item before any version',
      '### Added',
      '- orphan item under a group before any version',
      '## [Unreleased]',
      '### Added',
      '- unreleased item',
      '## [1.0] - 2026-01-01',
      '## [1.0.0] - 2026-1-1',
      '## [1.0.0] - 2026-01-01',
      'some intro text',
      '### Added',
      '-missing space',
      '  - nested item',
      '- real item',
      '',
      '### Fixed',
      '',
      '[1.0.0]: https://example.com',
    ].join('\n')

    expect(parseChangelog(md)).toEqual([
      { version: '1.0.0', date: '2026-01-01', sections: [{ kind: 'added', items: ['real item'] }] },
    ])
  })

  it('skips an unknown group and its items', () => {
    const md = [
      '## [2.0.0] - 2026-02-01',
      '### Removed',
      '- removed thing',
      '### Fixed',
      '- fixed thing',
      '### Security',
      '- security thing',
    ].join('\n')

    expect(parseChangelog(md)).toEqual([
      {
        version: '2.0.0',
        date: '2026-02-01',
        sections: [{ kind: 'fixed', items: ['fixed thing'] }],
      },
    ])
  })

  it('sorts by semver descending, not file order', () => {
    const md = [
      '## [1.9.0] - 2026-01-01',
      '## [1.10.0] - 2026-03-01',
      '## [0.1.2] - 2025-01-01',
      '## [2.0.0] - 2026-04-01',
      '## [1.10.1] - 2026-03-02',
    ].join('\n')

    expect(parseChangelog(md).map((r) => r.version)).toEqual([
      '2.0.0',
      '1.10.1',
      '1.10.0',
      '1.9.0',
      '0.1.2',
    ])
  })

  it('accepts CRLF line endings', () => {
    expect(parseChangelog(FULL.replaceAll('\n', '\r\n'))).toEqual(parseChangelog(FULL))
    expect(parseChangelog(FULL.replaceAll('\n', '\r\n'))).toHaveLength(2)
  })

  it('accepts trailing whitespace on a version heading', () => {
    expect(parseChangelog('## [1.0.0] - 2026-01-01 \n### Added\n- a')).toEqual([
      { version: '1.0.0', date: '2026-01-01', sections: [{ kind: 'added', items: ['a'] }] },
    ])
  })

  it('accepts trailing whitespace on a group heading', () => {
    expect(parseChangelog('## [1.0.0] - 2026-01-01\n### Added \n- a')).toEqual([
      { version: '1.0.0', date: '2026-01-01', sections: [{ kind: 'added', items: ['a'] }] },
    ])
  })

  it('ignores a leading UTF-8 BOM', () => {
    expect(parseChangelog('﻿## [1.0.0] - 2026-01-01\n### Added\n- a')).toEqual([
      { version: '1.0.0', date: '2026-01-01', sections: [{ kind: 'added', items: ['a'] }] },
    ])
  })

  it('keeps a repeated group as a separate section', () => {
    const md = ['## [1.0.0] - 2026-01-01', '### Added', '- a', '### Added', '- b'].join('\n')

    expect(parseChangelog(md)).toEqual([
      {
        version: '1.0.0',
        date: '2026-01-01',
        sections: [
          { kind: 'added', items: ['a'] },
          { kind: 'added', items: ['b'] },
        ],
      },
    ])
  })

  it('does not leak items from an Unreleased block after a release', () => {
    const md = [
      '## [1.0.0] - 2026-01-01',
      '### Added',
      '- a',
      '## [Unreleased]',
      '### Added',
      '- leak',
    ].join('\n')

    expect(parseChangelog(md)).toEqual([
      { version: '1.0.0', date: '2026-01-01', sections: [{ kind: 'added', items: ['a'] }] },
    ])
  })
})
