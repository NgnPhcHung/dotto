import { formatRoomCode, LIMITS } from '@dotto/contract'
import {
  type FormEvent,
  type JSX,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useCopy } from '../../../shared/copy/use-copy.ts'
import { Dialog } from '../../../shared/dialog/Dialog.tsx'
import { Toilet } from '../../../shared/toilet/Toilet.tsx'
import type { CollabPeer } from '../application/collab-session.ts'
import type { RoomState } from '../application/room-controller.ts'
import { useCollabSession, useRoomController } from './CollabContext.tsx'

export const JOIN_WARNING = 'Joining replaces your current drawing. Save it first to keep it.'
export const LOCK_LINE = 'Layers, frames, palette, New and Open are locked while sharing.'

/** Copy button whose result is announced by a polite live region. */
function CopyButton({ text, failedMessage }: { text: string; failedMessage: string }): JSX.Element {
  const { state, announced, copy } = useCopy(text)

  return (
    <>
      <button type="button" className="btn" onClick={copy}>
        {state === 'copied' ? 'Copied' : 'Copy'}
      </button>
      <span className="sr-only" aria-live="polite">
        {announced === 'copied' ? 'Copied' : ''}
      </span>
      <p role="status" className="collab-copy-status">
        {state === 'failed' ? failedMessage : ''}
      </p>
    </>
  )
}

function RoomCodeBox({ code }: { code: string }): JSX.Element {
  const id = useId()
  const formatted = formatRoomCode(code)

  return (
    <div className="collab-field">
      <span id={id}>Room code: your guests enter it under Join a drawing</span>
      <output className="collab-room-code" aria-labelledby={id}>
        {formatted}
      </output>
      <CopyButton text={formatted} failedMessage="Copy failed. Copy the code by hand." />
    </div>
  )
}

/**
 * A button that asks first. Clicking it swaps in a short question with a danger confirm button
 * and Cancel. Focus goes to Cancel (the safe choice) and returns to the button on cancel.
 */
function ConfirmButton({
  label,
  question,
  confirmLabel,
  onConfirm,
}: {
  label: string
  question: string
  confirmLabel: string
  onConfirm: () => void
}): JSX.Element {
  const [asking, setAsking] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const returning = useRef(false)

  useEffect(() => {
    if (asking) cancel.current?.focus()
    else if (returning.current) {
      returning.current = false
      trigger.current?.focus()
    }
  }, [asking])

  if (!asking) {
    return (
      <button ref={trigger} type="button" className="btn" onClick={() => setAsking(true)}>
        {label}
      </button>
    )
  }

  return (
    <fieldset className="collab-confirm">
      <legend>{question}</legend>
      <div className="collab-confirm__actions">
        <button type="button" className="btn btn--danger" onClick={onConfirm}>
          {confirmLabel}
        </button>
        <button
          ref={cancel}
          type="button"
          className="btn"
          onClick={() => {
            returning.current = true
            setAsking(false)
          }}
        >
          Cancel
        </button>
      </div>
    </fieldset>
  )
}

function JoinBox({
  error,
  onSubmit,
  onEdit,
  children,
}: {
  error: string | null
  onSubmit: (text: string) => Promise<void>
  /** Called when the user edits the field, so the parent can clear its server error. */
  onEdit: () => void
  children?: ReactNode
}): JSX.Element {
  const id = useId()
  const errorId = `${id}-error`
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [emptyError, setEmptyError] = useState(false)
  // Kept in the form, so a form mounted again after Cancel is not busy with the old request.
  const [busy, setBusy] = useState(false)
  const shown = emptyError ? 'Enter a code first.' : error
  const change = (value: string): void => {
    setText(value)
    setEmptyError(false)
    onEdit()
  }

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    if (busy) return
    const value = text.trim()
    if (value === '') {
      setEmptyError(true)
      input.current?.focus()
      return
    }
    setEmptyError(false)
    setBusy(true)
    await onSubmit(value)
    setBusy(false)
  }

  return (
    <form className="collab-field" onSubmit={submit}>
      <label htmlFor={id}>Room code from the host</label>
      <input
        id={id}
        ref={input}
        type="text"
        value={text}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="characters"
        placeholder="e.g. K7Q-4PX…"
        aria-invalid={shown !== null}
        aria-describedby={shown === null ? undefined : errorId}
        onChange={(e) => change(e.target.value)}
      />
      <p id={errorId} role="status" className="collab-message collab-message--field">
        {shown}
      </p>
      {children}
      <button type="submit" className="btn btn--primary" aria-disabled={busy} aria-busy={busy}>
        {busy && <Toilet />}
        {busy ? 'Joining…' : 'Join'}
      </button>
      <span className="sr-only" aria-live="polite">
        {busy ? 'Joining…' : ''}
      </span>
    </form>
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

function Host({ room, peers, connecting, you, onRetry, retryRef, onEnd }: HostProps): JSX.Element {
  const roomCode = room.phase === 'hosting' ? room.code : null
  const isRoomLost = room.phase === 'hosting' && room.message !== null
  const isFull = peers.length >= LIMITS.maxPeers
  const isConnecting = connecting.length > 0

  return (
    <>
      {isRoomLost && (
        <button ref={retryRef} type="button" className="btn btn--primary" onClick={onRetry}>
          Retry
        </button>
      )}
      <PeerList peers={peers} you={you} />
      {/* An empty live region stays mounted, so screen readers announce the text when it arrives. */}
      <p role="status" className="collab-wait">
        {isConnecting && (
          <>
            <Toilet />
            Connecting {connecting.map((peer) => peer.name).join(', ')}…
          </>
        )}
      </p>
      {roomCode !== null && (
        <>
          <RoomCodeBox code={roomCode} />
          {!isFull && !isConnecting && (
            <p className="collab-wait">
              <Toilet />
              Waiting for guests…
            </p>
          )}
        </>
      )}
      {isFull && <p>The session is full ({LIMITS.maxPeers} people).</p>}
      <ConfirmButton
        label="End session"
        question="End the session for everyone?"
        confirmLabel="End session"
        onConfirm={onEnd}
      />
    </>
  )
}

type HostProps = {
  room: RoomState
  peers: readonly CollabPeer[]
  connecting: readonly CollabPeer[]
  you: number | null
  onRetry: () => void
  retryRef: RefObject<HTMLButtonElement | null>
  onEnd: () => void
}

/** The Draw together modal: a shared `Dialog`, so Escape, the X button and the backdrop close it. */
export function SessionDialog({
  onClose,
  returnFocus,
}: {
  onClose: () => void
  /** The button that opened the dialog; focus goes back to it on close. */
  returnFocus?: RefObject<HTMLElement | null>
}): JSX.Element {
  const session = useCollabSession()
  const room = useRoomController()
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot)
  const roomState = useSyncExternalStore(room.subscribe, room.getSnapshot)
  const titleId = useId()
  const [joinError, setJoinError] = useState<string | null>(null)
  const content = useRef<HTMLDivElement>(null)
  const startButton = useRef<HTMLButtonElement>(null)
  const returning = useRef(false)
  const retryButton = useRef<HTMLButtonElement>(null)
  const lastJoin = useRef(0)

  /**
   * The clicked button unmounts at once, so focus first moves to the content wrapper, which stays
   * mounted in every phase. The effect below then moves it on to `Start sharing` once the idle
   * view is back, or to `Retry` once a lost room's message is back.
   */
  const holdFocus = (): void => {
    returning.current = true
    content.current?.focus()
  }

  const end = (): void => {
    holdFocus()
    session.end()
  }

  const roomCode = roomState.phase === 'hosting' ? roomState.code : null
  const roomMessage =
    roomState.phase === 'failed' || roomState.phase === 'hosting' ? roomState.message : null

  useEffect(() => {
    if (!returning.current) return
    if (state.phase === 'idle' && (roomState.phase === 'off' || roomState.phase === 'failed')) {
      returning.current = false
      startButton.current?.focus()
    } else if (roomState.phase === 'hosting' && roomMessage !== null) {
      returning.current = false
      retryButton.current?.focus()
    } else if (roomCode !== null) {
      // The room opened: nothing is left to return to, and a later loss must not take focus.
      returning.current = false
    }
  }, [state.phase, roomState.phase, roomCode, roomMessage])

  const join = async (code: string): Promise<void> => {
    lastJoin.current += 1
    const current = lastJoin.current
    setJoinError(null)
    const result = await room.join(code)
    // A cancelled join can end after a newer one started; its error belongs to nobody.
    if (!result.ok && current === lastJoin.current) setJoinError(result.error)
  }

  const start = (): void => {
    setJoinError(null)
    holdFocus()
    void room.host()
  }

  const cancelRoom = (): void => {
    holdFocus()
    room.cancel()
  }

  const message = roomMessage ?? (state.phase === 'waiting' ? null : state.message)
  const isOpening =
    roomState.phase === 'opening' ||
    (roomState.phase === 'hosting' && roomState.code === null && roomState.message === null)
  const shared = state.phase === 'hosting' || state.phase === 'joined'

  return (
    <Dialog title="Draw together" onClose={onClose} returnFocus={returnFocus}>
      <div ref={content} tabIndex={-1} className="collab-dialog__content">
        <p role="status" className={isOpening ? 'collab-wait' : 'collab-message'}>
          {isOpening ? (
            <>
              <Toilet />
              Opening a room…
            </>
          ) : (
            message
          )}
        </p>
        {isOpening && (
          <button type="button" className="btn" onClick={cancelRoom}>
            Cancel
          </button>
        )}
        {shared && <p className="collab-lock">{LOCK_LINE}</p>}
        {(roomState.phase === 'joining' ||
          (roomState.phase === 'connecting' && state.phase === 'waiting')) && (
          <>
            <p role="status" className="collab-wait">
              <Toilet />
              {roomState.phase === 'joining' && state.phase !== 'waiting'
                ? `Joining room ${formatRoomCode(roomState.code)}. Waiting for the host to let you in…`
                : 'Connecting to the host…'}
            </p>
            <button type="button" className="btn" onClick={cancelRoom}>
              Cancel
            </button>
          </>
        )}
        {state.phase === 'idle' &&
          roomState.phase !== 'joining' &&
          roomState.phase !== 'opening' && (
            <>
              <section aria-labelledby={`${titleId}-host`}>
                <h3 id={`${titleId}-host`}>Share your drawing</h3>
                <p>Up to {LIMITS.maxPeers} people, you included.</p>
                <button
                  ref={startButton}
                  type="button"
                  className="btn btn--primary"
                  onClick={start}
                >
                  {roomState.phase === 'failed' ? 'Retry' : 'Start sharing'}
                </button>
              </section>
              <section aria-labelledby={`${titleId}-join`}>
                <h3 id={`${titleId}-join`}>Join a drawing</h3>
                <JoinBox error={joinError} onSubmit={join} onEdit={() => setJoinError(null)}>
                  <p className="collab-warning">{JOIN_WARNING}</p>
                </JoinBox>
              </section>
            </>
          )}
        {state.phase === 'hosting' && (
          <Host
            room={roomState}
            peers={state.peers}
            connecting={state.connecting}
            you={state.you}
            onRetry={start}
            retryRef={retryButton}
            onEnd={end}
          />
        )}
        {state.phase === 'joined' && (
          <>
            <PeerList peers={state.peers} you={state.you} />
            <ConfirmButton
              label="Leave session"
              question="Leave this session?"
              confirmLabel="Leave"
              onConfirm={end}
            />
          </>
        )}
      </div>
    </Dialog>
  )
}
