import { LIMITS } from '@dotto/contract'
import {
  type JSX,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import type { Result } from '../../../shared/result.ts'
import type { CollabPeer, CollabSession } from '../application/collab-session.ts'
import { useCollabSession } from './CollabContext.tsx'

export const JOIN_WARNING = 'Joining replaces your current drawing. Save it first to keep it.'
export const LOCK_LINE = 'Layers, frames, palette, New and Open are locked while sharing.'

type CopyState = 'idle' | 'copied' | 'failed'

const FOCUSABLE = 'button:not(:disabled), textarea:not(:disabled)'

function CodeBox({ label, value }: { label: string; value: string }): JSX.Element {
  const id = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const [copy, setCopy] = useState<CopyState>('idle')

  const onCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value)
      setCopy('copied')
    } catch {
      // No clipboard access: select the text so the user can copy by hand.
      box.current?.select()
      setCopy('failed')
    }
  }

  return (
    <div className="collab-field">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} ref={box} readOnly rows={4} value={value} />
      <button type="button" className="btn" onClick={onCopy}>
        {copy === 'copied' ? 'Copied' : 'Copy'}
      </button>
      {copy === 'failed' && (
        <p role="status">Copy failed. The code is selected: copy it by hand.</p>
      )}
    </div>
  )
}

function PasteBox({
  label,
  action,
  busy,
  error,
  onSubmit,
  children,
}: {
  label: string
  action: string
  busy: boolean
  error: string | null
  onSubmit: (text: string) => void
  children?: ReactNode
}): JSX.Element {
  const id = useId()
  const errorId = `${id}-error`
  const [text, setText] = useState('')

  return (
    <div className="collab-field">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        rows={4}
        value={text}
        spellCheck={false}
        aria-invalid={error !== null}
        aria-describedby={error === null ? undefined : errorId}
        onChange={(e) => setText(e.target.value)}
      />
      <p id={errorId} role="status" className="collab-message collab-message--field">
        {error}
      </p>
      {children}
      <button
        type="button"
        className="btn btn--primary"
        disabled={busy || text.trim() === ''}
        onClick={() => onSubmit(text.trim())}
      >
        {action}
      </button>
    </div>
  )
}

function PeerList({
  peers,
  you,
}: {
  peers: readonly CollabPeer[]
  you: number | null
}): JSX.Element {
  return (
    <ul className="collab-peers" aria-label="People">
      {peers.map((peer) => (
        <li key={peer.slot}>
          <span className="collab-swatch" style={{ background: peer.color }} aria-hidden="true" />
          {peer.name}
          {peer.slot === you ? ' (you)' : ''}
        </li>
      ))}
    </ul>
  )
}

function Host({ session, peers, you, invite, setInvite }: HostProps): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [making, setMaking] = useState(false)
  const [inviteError, setInviteError] = useState<string | null>(null)
  const [answerError, setAnswerError] = useState<string | null>(null)

  const run = async <T,>(
    task: Promise<Result<T>>,
    onValue: (value: T) => void,
    onError: (message: string | null) => void,
  ): Promise<void> => {
    onError(null)
    setBusy(true)
    const result = await task
    setBusy(false)
    if (result.ok) onValue(result.value)
    else onError(result.error)
  }

  const makeInvite = async (): Promise<void> => {
    setMaking(true)
    await run(
      session.invite(),
      (code) => {
        setInvite(code)
        setAnswerError(null)
      },
      setInviteError,
    )
    setMaking(false)
  }

  return (
    <>
      <PeerList peers={peers} you={you} />
      <button
        type="button"
        className="btn btn--primary"
        disabled={busy || peers.length >= LIMITS.maxPeers}
        onClick={makeInvite}
      >
        {making ? 'Making code…' : invite === null ? 'Invite a person' : 'New invite code'}
      </button>
      <p role="status" className="collab-message">
        {inviteError}
      </p>
      {peers.length >= LIMITS.maxPeers && <p>The session is full ({LIMITS.maxPeers} people).</p>}
      {invite !== null && (
        <>
          <CodeBox label="Invite code: send it to your guest" value={invite} />
          <PasteBox
            key={invite}
            label="Reply code: paste what your guest sends back"
            action="Connect"
            busy={busy}
            error={answerError}
            onSubmit={(code) =>
              run(session.acceptAnswer(code), () => setInvite(null), setAnswerError)
            }
          />
        </>
      )}
      <button
        type="button"
        className="btn"
        onClick={() => {
          setInvite(null)
          session.end()
        }}
      >
        End session
      </button>
    </>
  )
}

type HostProps = {
  session: CollabSession
  peers: readonly CollabPeer[]
  you: number | null
  invite: string | null
  setInvite: (invite: string | null) => void
}

/** A modal on document.body: Escape or Close closes it, Tab stays inside. */
export function SessionDialog({
  onClose,
  invite,
  setInvite,
}: {
  onClose: () => void
  invite: string | null
  setInvite: (invite: string | null) => void
}): JSX.Element {
  const session = useCollabSession()
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot)
  const titleId = useId()
  const dialog = useRef<HTMLDivElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const [joinError, setJoinError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    closeButton.current?.focus()
    const { overflow } = document.body.style
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        onClose()
        return
      }
      const root = dialog.current
      if (e.key !== 'Tab' || !root) return
      const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)]
      const edge = e.shiftKey ? items[0] : items.at(-1)
      if (document.activeElement === edge || !root.contains(document.activeElement)) {
        e.preventDefault()
        ;(e.shiftKey ? items.at(-1) : items[0])?.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const join = async (code: string): Promise<void> => {
    setJoinError(null)
    setBusy(true)
    const result = await session.join(code)
    setBusy(false)
    if (!result.ok) setJoinError(result.error)
  }

  const start = (): void => {
    setJoinError(null)
    session.start()
  }

  const message = state.phase === 'waiting' ? null : state.message
  const shared = state.phase === 'hosting' || state.phase === 'joined'

  return createPortal(
    <div className="collab-backdrop" role="presentation">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="collab-dialog"
      >
        <header className="collab-dialog__header">
          <h2 id={titleId}>Draw together</h2>
          <button ref={closeButton} type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </header>
        <div className="collab-dialog__body">
          <p role="status" className="collab-message">
            {message}
          </p>
          {shared && <p className="collab-lock">{LOCK_LINE}</p>}
          {state.phase === 'idle' && (
            <>
              <section aria-labelledby={`${titleId}-host`}>
                <h3 id={`${titleId}-host`}>Share your drawing</h3>
                <p>Up to {LIMITS.maxPeers} people, you included.</p>
                <button type="button" className="btn btn--primary" onClick={start}>
                  Start sharing
                </button>
              </section>
              <section aria-labelledby={`${titleId}-join`}>
                <h3 id={`${titleId}-join`}>Join a drawing</h3>
                <PasteBox
                  label="Invite code from the host"
                  action="Join"
                  busy={busy}
                  error={joinError}
                  onSubmit={join}
                >
                  <p className="collab-warning">{JOIN_WARNING}</p>
                </PasteBox>
              </section>
            </>
          )}
          {state.phase === 'waiting' && (
            <>
              {state.answerCode === null ? (
                <p>Making your reply code…</p>
              ) : (
                <CodeBox label="Reply code: send it to the host" value={state.answerCode} />
              )}
              <p role="status">Waiting for the host to paste your reply code…</p>
              <button type="button" className="btn" onClick={() => session.cancel()}>
                Cancel
              </button>
            </>
          )}
          {state.phase === 'hosting' && (
            <Host
              session={session}
              peers={state.peers}
              you={state.you}
              invite={invite}
              setInvite={setInvite}
            />
          )}
          {state.phase === 'joined' && (
            <>
              <PeerList peers={state.peers} you={state.you} />
              <button type="button" className="btn" onClick={() => session.end()}>
                Leave session
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
