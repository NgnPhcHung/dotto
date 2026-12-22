import { type JSX, useEffect, useRef, useState } from 'react'
import type { Result } from '../../../shared/result.ts'
import { Tooltip } from '../../../shared/tooltip/Tooltip.tsx'
import { frameCount } from '../domain/layer.ts'
import { useEditorService } from './EditorContext.tsx'
import { createFramePreviews, previewBox } from './frame-preview.ts'
import {
  DuplicateIcon,
  FrameLeftIcon,
  FrameRightIcon,
  OnionIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  PreviewsIcon,
  TrashIcon,
} from './icons.tsx'
import { LockTip } from './LockTip.tsx'
import { useEditorState } from './use-editor-state.ts'
import './timeline.css'

const FRAME_PREVIEWS_STORAGE_KEY = 'dotto.frame-previews'

/** Previews are on unless the user turned them off; blocked storage means the default. */
const loadPreviewsOn = (): boolean => {
  try {
    return localStorage.getItem(FRAME_PREVIEWS_STORAGE_KEY) !== 'off'
  } catch {
    return true
  }
}

/** With blocked storage the choice lasts for this page load only. */
const savePreviewsOn = (on: boolean): void => {
  try {
    localStorage.setItem(FRAME_PREVIEWS_STORAGE_KEY, on ? 'on' : 'off')
  } catch {}
}

export function Timeline(): JSX.Element {
  const service = useEditorService()
  const { document: doc, activeFrame, onionSkin, playing, sessionLocked: locked } = useEditorState()
  const [previewsOn, setPreviewsOn] = useState(loadPreviewsOn)
  const [previews] = useState(createFramePreviews)
  const [draft, setDraft] = useState<string | null>(null)
  const [prevLocked, setPrevLocked] = useState(locked)
  const [failure, setFailure] = useState<{ message: string; doc: typeof doc } | null>(null)
  const stripRef = useRef<HTMLOListElement>(null)
  const n = frameCount(doc)
  const fps = doc.fps
  /** A lock drops an FPS value typed before it, so a later blur does not commit it. */
  if (locked !== prevLocked) {
    setPrevLocked(locked)
    if (locked) setDraft(null)
  }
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
    stripRef.current?.children[activeFrame]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeFrame])

  useEffect(() => {
    if (!previewsOn) return
    previews.update(service.getSnapshot())
    const unsubscribe = service.subscribe(() => previews.update(service.getSnapshot()))
    return () => {
      unsubscribe()
      previews.reset()
    }
  }, [previewsOn, previews, service])

  useEffect(() => {
    if (!playing) return
    const id = setInterval(() => {
      const s = service.getSnapshot()
      service.setActiveFrame((s.activeFrame + 1) % frameCount(s.document))
    }, 1000 / fps)
    return () => clearInterval(id)
  }, [playing, fps, service])

  const run = (result: Result<void>): void => {
    service.setPlaying(false)
    setError(result.ok ? '' : result.error)
  }
  const go = (index: number): void => {
    setError('')
    service.setActiveFrame(index)
  }
  const togglePreviews = (): void => {
    savePreviewsOn(!previewsOn)
    setPreviewsOn(!previewsOn)
  }
  const box = previewBox(doc.width, doc.height)

  return (
    <section aria-label="Timeline" className="timeline">
      <div className="timeline__controls">
        <div className="timeline__group">
          <Tooltip content={playing ? 'Pause' : 'Play'} placement="top">
            <button
              type="button"
              className="timeline__btn"
              aria-label={playing ? 'Pause' : 'Play'}
              disabled={n <= 1}
              onClick={() => service.setPlaying(!playing)}
            >
              {playing ? <PauseIcon /> : <PlayIcon />}
            </button>
          </Tooltip>
          <Tooltip content="Previous frame" placement="top" shortcut=",">
            <button
              type="button"
              className="timeline__btn timeline__btn--wide-only"
              aria-label="Previous frame"
              onClick={() => go((activeFrame - 1 + n) % n)}
            >
              ‹
            </button>
          </Tooltip>
          <Tooltip content="Next frame" placement="top" shortcut=".">
            <button
              type="button"
              className="timeline__btn timeline__btn--wide-only"
              aria-label="Next frame"
              onClick={() => go((activeFrame + 1) % n)}
            >
              ›
            </button>
          </Tooltip>
        </div>
        <div className="timeline__group">
          <LockTip locked={locked} tooltip="Add frame">
            <button
              type="button"
              className="timeline__btn"
              aria-label="Add frame"
              onClick={() => run(service.addFrame())}
            >
              <PlusIcon />
            </button>
          </LockTip>
          <LockTip locked={locked} tooltip="Duplicate frame">
            <button
              type="button"
              className="timeline__btn"
              aria-label="Duplicate frame"
              onClick={() => run(service.duplicateFrame())}
            >
              <DuplicateIcon />
            </button>
          </LockTip>
          <LockTip locked={locked} tooltip="Delete frame">
            <button
              type="button"
              className="timeline__btn"
              aria-label="Delete frame"
              disabled={n <= 1}
              onClick={() => run(service.deleteFrame())}
            >
              <TrashIcon />
            </button>
          </LockTip>
          <LockTip locked={locked} tooltip="Move frame left">
            <button
              type="button"
              className="timeline__btn timeline__btn--wide-only"
              aria-label="Move frame left"
              disabled={activeFrame === 0}
              onClick={() => run(service.moveFrame(-1))}
            >
              <FrameLeftIcon />
            </button>
          </LockTip>
          <LockTip locked={locked} tooltip="Move frame right">
            <button
              type="button"
              className="timeline__btn timeline__btn--wide-only"
              aria-label="Move frame right"
              disabled={activeFrame >= n - 1}
              onClick={() => run(service.moveFrame(1))}
            >
              <FrameRightIcon />
            </button>
          </LockTip>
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
            <LockTip locked={locked}>
              <input
                type="number"
                name="fps"
                inputMode="numeric"
                autoComplete="off"
                min={1}
                max={30}
                value={draft ?? String(fps)}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitFps()
                }}
                onBlur={commitFps}
              />
            </LockTip>
          </label>
        </div>
        <span className="timeline__count">
          {activeFrame + 1} / {n}
        </span>
        <Tooltip content="Frame previews" placement="top">
          <button
            type="button"
            className="timeline__btn"
            aria-label="Frame previews"
            aria-pressed={previewsOn}
            onClick={togglePreviews}
          >
            <PreviewsIcon />
          </button>
        </Tooltip>
      </div>
      <ol className="timeline__strip" ref={stripRef}>
        {Array.from({ length: n }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: frames have no id, index is identity
          <li key={i}>
            <button
              type="button"
              className={previewsOn ? 'timeline__cell timeline__cell--preview' : 'timeline__cell'}
              aria-current={i === activeFrame ? 'true' : undefined}
              aria-label={`Frame ${i + 1}`}
              onClick={() => go(i)}
            >
              {previewsOn ? (
                <>
                  {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: a canvas without tabIndex is not focusable */}
                  <canvas
                    ref={previews.ref(i)}
                    className="timeline__preview"
                    width={box.width}
                    height={box.height}
                    aria-hidden="true"
                  />
                  <span className="timeline__number">{i + 1}</span>
                </>
              ) : (
                i + 1
              )}
            </button>
          </li>
        ))}
      </ol>
      <span role="status" className="timeline__error">
        {error}
      </span>
    </section>
  )
}
