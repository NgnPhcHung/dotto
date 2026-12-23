import { formatRoomCode, LIMITS, normalizeRoomCode } from '@dotto/contract'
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
import type { Result } from '../../../shared/result.ts'
import { Toilet } from '../../../shared/toilet/Toilet.tsx'
import type { CollabPeer, CollabSession } from '../application/collab-session.ts'
import type { RoomState } from '../application/room-controller.ts'
import { useCollabSession, useRoomController } from './CollabContext.tsx'

export const JOIN_WARNING = 'Joining replaces your current drawing. Save it first to keep it.'
export const LOCK_LINE = 'Layers, frames, palette, New and Open are locked while sharing.'

/** Copy button whose result is announced by a polite live region. */
function CopyButton({
  text,
  failedMessage,
  onFail,
}: {
  text: string
  failedMessage: string
  onFail?: () => void
}): JSX.Element {
  const { state, announced, copy } = useCopy(text, { onFail })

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

function CodeBox({ label, value }: { label: string; value: string }): JSX.Element {
  const id = useId()
  const box = useRef<HTMLTextAreaElement>(null)

  return (
    <div className="collab-field">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} ref={box} readOnly rows={4} value={value} />
      <CopyButton
        text={value}
        failedMessage="Copy failed. The code is selected: copy it by hand."
        onFail={() => box.current?.select()}
      />
    </div>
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

function PasteBox({
  label,
  action,
  busyAction,
  error,
  onSubmit,
  onEdit,
  placeholder,
  singleLine = false,
  children,
}: {
  label: string
  action: string
  busyAction: string
  error: string | null
  onSubmit: (text: string) => Promise<void>
  /** Called when the user edits the field, so the parent can clear its server error. */
  onEdit: () => void
  placeholder?: string
  singleLine?: boolean
  children?: ReactNode
}): JSX.Element {
  const id = useId()
  const errorId = `${id}-error`
  const input = useRef<HTMLInputElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState('')
  const [emptyError, setEmptyError] = useState(false)
  // Kept in the form, so a form mounted again after Cancel is not busy with the old request.
  const [busy, setBusy] = useState(false)
  const shown = emptyError ? 'Enter a code first.' : error
  const field = {
    id,
    value: text,
    spellCheck: false,
    placeholder,
    'aria-invalid': shown !== null,
    'aria-describedby': shown === null ? undefined : errorId,
  }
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
      ;(singleLine ? input : area).current?.focus()
      return
    }
    setEmptyError(false)
    setBusy(true)
    await onSubmit(value)
    setBusy(false)
  }

  return (
    <form className="collab-field" onSubmit={submit}>
      <label htmlFor={id}>{label}</label>
      {singleLine ? (
        <input
          {...field}
          ref={input}
          type="text"
          autoComplete="off"
          autoCapitalize="characters"
          onChange={(e) => change(e.target.value)}
        />
      ) : (
        <textarea {...field} ref={area} rows={4} onChange={(e) => change(e.target.value)} />
      )}
      <p id={errorId} role="status" className="collab-message collab-message--field">
        {shown}
      </p>
      {children}
      <button type="submit" className="btn btn--primary" aria-disabled={busy} aria-busy={busy}>
        {busy && <Toilet />}
        {busy ? busyAction : action}
      </button>
      <span className="sr-only" aria-live="polite">
        {busy ? busyAction : ''}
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

function Host({
  session,
  room,
  peers,
  connecting,
  you,
  invite,
  setInvite,
  onEnd,
}: HostProps): JSX.Element {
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

  const roomCode = room.phase === 'hosting' ? room.code : null
  const isOpening = room.phase === 'hosting' && room.code === null && room.message === null
  const isFull = peers.length >= LIMITS.maxPeers
  const isConnecting = connecting.length > 0

  return (
    <>
      <PeerList peers={peers} you={you} />
      {room.phase === 'hosting' && (
        <p role="status" className="collab-message">
          {room.message}
        </p>
      )}
      {/* An empty live region stays mounted, so screen readers announce the text when it arrives. */}
      <p role="status" className="collab-wait">
        {isConnecting && (
          <>
            <Toilet />
            Connecting {connecting.map((peer) => peer.name).join(', ')}…
          </>
        )}
      </p>
      {isOpening && (
        <p className="collab-wait">
          <Toilet />
          Opening a room…
        </p>
      )}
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
      {roomCode === null && !isOpening && (
        <>
          {!isConnecting && (
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy || isFull}
              aria-busy={making}
              onClick={makeInvite}
            >
              {making && <Toilet />}
              {making ? 'Making code…' : invite === null ? 'Invite a person' : 'New invite code'}
            </button>
          )}
          <p role="status" className="collab-message">
            {inviteError}
          </p>
        </>
      )}
      {roomCode === null && invite !== null && !isConnecting && (
        <>
          <CodeBox label="Invite code: send it to your guest" value={invite} />
          <PasteBox
            key={invite}
            label="Reply code: paste what your guest sends back"
            action="Connect"
            busyAction="Connecting…"
            error={answerError}
            onEdit={() => setAnswerError(null)}
            onSubmit={(code) =>
              run(session.acceptAnswer(code), () => setInvite(null), setAnswerError)
            }
          />
        </>
      )}
      <ConfirmButton
        label="End session"
        question="End the session for everyone?"
        confirmLabel="End session"
        onConfirm={() => {
          setInvite(null)
          onEnd()
        }}
      />
    </>
  )
}

type HostProps = {
  session: CollabSession
  room: RoomState
  peers: readonly CollabPeer[]
  connecting: readonly CollabPeer[]
  you: number | null
  invite: string | null
  setInvite: (invite: string | null) => void
  onEnd: () => void
}

/** The Draw together modal: a shared `Dialog`, so Escape, the X button and the backdrop close it. */
export function SessionDialog({
  onClose,
  returnFocus,
  invite,
  setInvite,
}: {
  onClose: () => void
  /** The button that opened the dialog; focus goes back to it on close. */
  returnFocus?: RefObject<HTMLElement | null>
  invite: string | null
  setInvite: (invite: string | null) => void
}): JSX.Element {
  const session = useCollabSession()
  const room = useRoomController()
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot)
  const roomState = useSyncExternalStore(room.subscribe, room.getSnapshot)
  const titleId = useId()
  const [joinError, setJoinError] = useState<string | null>(null)
  const content = useRef<HTMLDivElement>(null)
  const startButton = useRef<HTMLButtonElement>(null)
  const ended = useRef(false)
  const lastJoin = useRef(0)

  /**
   * Ends the session. The confirm button unmounts at once, so focus first moves to the content
   * wrapper, which stays mounted in every phase. Once the idle state renders, the effect below
   * moves focus on to `Start sharing`.
   */
  const end = (): void => {
    ended.current = true
    content.current?.focus()
    session.end()
  }

  useEffect(() => {
    if (!ended.current) return
    if (state.phase === 'idle') {
      ended.current = false
      startButton.current?.focus()
    }
  }, [state.phase])

  // A short room code goes through the server; a long pd1. invite code is joined by hand.
  const join = async (code: string): Promise<void> => {
    lastJoin.current += 1
    const current = lastJoin.current
    setJoinError(null)
    const result =
      normalizeRoomCode(code) === null ? await session.join(code) : await room.join(code)
    // A cancelled join can end after a newer one started; its error belongs to nobody.
    if (!result.ok && current === lastJoin.current) setJoinError(result.error)
  }

  const start = (): void => {
    setJoinError(null)
    void room.host()
  }

  const message = state.phase === 'waiting' ? null : state.message
  const shared = state.phase === 'hosting' || state.phase === 'joined'

  return (
    <Dialog title="Draw together" onClose={onClose} returnFocus={returnFocus}>
      <div ref={content} tabIndex={-1} className="collab-dialog__content">
        <p role="status" className="collab-message">
          {message}
        </p>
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
            <button type="button" className="btn" onClick={() => room.cancel()}>
              Cancel
            </button>
          </>
        )}
        {state.phase === 'idle' && roomState.phase !== 'joining' && (
          <>
            <section aria-labelledby={`${titleId}-host`}>
              <h3 id={`${titleId}-host`}>Share your drawing</h3>
              <p>Up to {LIMITS.maxPeers} people, you included.</p>
              <button ref={startButton} type="button" className="btn btn--primary" onClick={start}>
                Start sharing
              </button>
            </section>
            <section aria-labelledby={`${titleId}-join`}>
              <h3 id={`${titleId}-join`}>Join a drawing</h3>
              <PasteBox
                label="Room code from the host"
                action="Join"
                busyAction="Joining…"
                error={joinError}
                onSubmit={join}
                onEdit={() => setJoinError(null)}
                placeholder="e.g. K7Q-4PX…"
                singleLine
              >
                <p className="collab-hint">A long invite code works here too.</p>
                <p className="collab-warning">{JOIN_WARNING}</p>
              </PasteBox>
            </section>
          </>
        )}
        {state.phase === 'waiting' && roomState.phase === 'off' && (
          <>
            {state.answerCode === null ? (
              <p className="collab-wait">
                <Toilet />
                Making your reply code…
              </p>
            ) : (
              <CodeBox label="Reply code: send it to the host" value={state.answerCode} />
            )}
            <p role="status" className="collab-wait">
              {state.answerCode !== null && <Toilet />}
              Waiting for the host to paste your reply code…
            </p>
            <button type="button" className="btn" onClick={() => session.cancel()}>
              Cancel
            </button>
          </>
        )}
        {state.phase === 'hosting' && (
          <Host
            session={session}
            room={roomState}
            peers={state.peers}
            connecting={state.connecting}
            you={state.you}
            invite={invite}
            setInvite={setInvite}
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
