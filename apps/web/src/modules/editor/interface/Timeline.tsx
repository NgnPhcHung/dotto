import { type JSX, useEffect, useRef, useState } from 'react'
import type { Result } from '../../../shared/result.ts'
import { Tooltip } from '../../../shared/tooltip/Tooltip.tsx'
import { frameCount } from '../domain/layer.ts'
import { useEditorService } from './EditorContext.tsx'
import {
  DuplicateIcon,
  FrameLeftIcon,
  FrameRightIcon,
  OnionIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  TrashIcon,
} from './icons.tsx'
import { useEditorState } from './use-editor-state.ts'
import './timeline.css'

export function Timeline(): JSX.Element {
  const service = useEditorService()
  const { document: doc, activeFrame, onionSkin } = useEditorState()
  const [playing, setPlaying] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  const [failure, setFailure] = useState<{ message: string; doc: typeof doc } | null>(null)
  const stripRef = useRef<HTMLOListElement>(null)
  const n = frameCount(doc)
  const fps = doc.fps
  // The message belongs to the document it came from; a new document hides it.
  const error = failure?.doc === doc ? failure.message : ''
  const setError = (message: string): void => setFailure(message ? { message, doc } : null)
  const commitFps = (): void => {
    if (draft === null) return
    const result = service.setFps(Number(draft))
    setError(result.ok ? '' : result.error)
    setDraft(null)
  }

  useEffect(() => {
    if (n <= 1) setPlaying(false)
  }, [n])

  useEffect(() => {
    stripRef.current?.children[activeFrame]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeFrame])

  useEffect(() => {
    if (!playing) return
    const id = setInterval(() => {
      const s = service.getSnapshot()
      service.setActiveFrame((s.activeFrame + 1) % frameCount(s.document))
    }, 1000 / fps)
    return () => clearInterval(id)
  }, [playing, fps, service])

  const run = (result: Result<void>): void => {
    setPlaying(false)
    setError(result.ok ? '' : result.error)
  }
  const go = (index: number): void => {
    setError('')
    service.setActiveFrame(index)
  }

  return (
    <section aria-label="Timeline" className="timeline">
      <div className="timeline__group timeline__transport">
        <Tooltip content="Play" placement="top">
          <button
            type="button"
            className="timeline__btn"
            aria-label="Play"
            aria-pressed={playing}
            disabled={n <= 1}
            onClick={() => setPlaying(!playing)}
          >
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
        </Tooltip>
        <Tooltip content="Previous frame" placement="top" shortcut=",">
          <button
            type="button"
            className="timeline__btn"
            aria-label="Previous frame"
            onClick={() => go((activeFrame - 1 + n) % n)}
          >
            ‹
          </button>
        </Tooltip>
        <Tooltip content="Next frame" placement="top" shortcut=".">
          <button
            type="button"
            className="timeline__btn"
            aria-label="Next frame"
            onClick={() => go((activeFrame + 1) % n)}
          >
            ›
          </button>
        </Tooltip>
      </div>
      <ol className="timeline__strip" ref={stripRef}>
        {Array.from({ length: n }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: frames have no id, index is identity
          <li key={i}>
            <button
              type="button"
              className="timeline__cell"
              aria-current={i === activeFrame ? 'true' : undefined}
              aria-label={`Frame ${i + 1}`}
              onClick={() => go(i)}
            >
              {i + 1}
            </button>
          </li>
        ))}
      </ol>
      <div className="timeline__rest">
        <div className="timeline__group">
          <Tooltip content="Add frame" placement="top">
            <button
              type="button"
              className="timeline__btn"
              aria-label="Add frame"
              onClick={() => run(service.addFrame())}
            >
              <PlusIcon />
            </button>
          </Tooltip>
          <Tooltip content="Duplicate frame" placement="top">
            <button
              type="button"
              className="timeline__btn"
              aria-label="Duplicate frame"
              onClick={() => run(service.duplicateFrame())}
            >
              <DuplicateIcon />
            </button>
          </Tooltip>
          <Tooltip content="Delete frame" placement="top">
            <button
              type="button"
              className="timeline__btn"
              aria-label="Delete frame"
              disabled={n <= 1}
              onClick={() => run(service.deleteFrame())}
            >
              <TrashIcon />
            </button>
          </Tooltip>
          <Tooltip content="Move frame left" placement="top">
            <button
              type="button"
              className="timeline__btn"
              aria-label="Move frame left"
              disabled={activeFrame === 0}
              onClick={() => run(service.moveFrame(-1))}
            >
              <FrameLeftIcon />
            </button>
          </Tooltip>
          <Tooltip content="Move frame right" placement="top">
            <button
              type="button"
              className="timeline__btn"
              aria-label="Move frame right"
              disabled={activeFrame >= n - 1}
              onClick={() => run(service.moveFrame(1))}
            >
              <FrameRightIcon />
            </button>
          </Tooltip>
        </div>
        <div className="timeline__group">
          <Tooltip content="Onion skin" placement="top">
            <button
              type="button"
              className="timeline__btn"
              aria-label="Onion skin"
              aria-pressed={onionSkin}
              onClick={() => service.setOnionSkin(!onionSkin)}
            >
              <OnionIcon />
            </button>
          </Tooltip>
          <label className="timeline__fps">
            FPS
            <input
              type="number"
              min={1}
              max={30}
              value={draft ?? String(fps)}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitFps()
              }}
              onBlur={commitFps}
            />
          </label>
        </div>
        <span className="timeline__count">
          {activeFrame + 1} / {n}
        </span>
      </div>
      <span role="status" className="timeline__error">
        {error}
      </span>
    </section>
  )
}
