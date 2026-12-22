import {
  type CSSProperties,
  cloneElement,
  type FocusEvent,
  type JSX,
  type PointerEvent,
  type ReactElement,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { computeTooltipPosition, type TooltipPlacement } from './position.ts'
import './tooltip.css'

const SHOW_DELAY_MS = 400
const PRESS_FOCUS_WINDOW_MS = 1000

/** Hide function of the tooltip that is open now, so only one tooltip shows at a time. */
let activeHide: (() => void) | undefined

type TriggerProps = {
  ref?: Ref<HTMLElement>
  onPointerEnter?: (event: PointerEvent<HTMLElement>) => void
  onPointerLeave?: (event: PointerEvent<HTMLElement>) => void
  onPointerDown?: (event: PointerEvent<HTMLElement>) => void
  onFocus?: (event: FocusEvent<HTMLElement>) => void
  onBlur?: (event: FocusEvent<HTMLElement>) => void
  'aria-label'?: string
  'aria-describedby'?: string
  'aria-keyshortcuts'?: string
}

type Position = ReturnType<typeof computeTooltipPosition>

export type TooltipProps = {
  /** Text of the tooltip. Empty or `null` renders the child alone, with no tooltip behavior. */
  content: string | null
  /**
   * The trigger's own `aria-describedby` already points at this text, so the tooltip does not
   * add its id there and screen readers do not read it twice.
   */
  triggerDescribed?: boolean
  placement?: TooltipPlacement
  shortcut?: string
  children: ReactElement<TriggerProps>
}

const samePosition = (a: Position, b: Position): boolean =>
  a.top === b.top &&
  a.left === b.left &&
  a.placement === b.placement &&
  a.arrowOffset === b.arrowOffset

const normalize = (text: string | null | undefined): string => (text ?? '').trim().toLowerCase()

/**
 * Converts a visible shortcut such as `Ctrl+Z` into ARIA key names. A `Ctrl` shortcut becomes
 * two alternatives (`Control+Z Meta+Z`) because the app accepts Ctrl or Cmd. A plus key (`+` or
 * `Ctrl++`) becomes `Plus`, because `+` is the key separator in `aria-keyshortcuts`.
 */
const toAriaShortcut = (shortcut: string): string => {
  const keys = shortcut === '+' ? 'Plus' : shortcut.replace(/\+\+$/, '+Plus')
  return /\bCtrl\b/.test(keys)
    ? `${keys.replace(/\bCtrl\b/, 'Control')} ${keys.replace(/\bCtrl\b/, 'Meta')}`
    : keys
}

/**
 * Shows a custom tooltip for a single trigger element without adding a wrapper.
 *
 * Handlers and a ref are attached to the child with `cloneElement`; the child's own
 * handlers and ref keep working. The tooltip shows after a 400 ms mouse or pen hover, or at
 * once on keyboard focus, and never for touch. It is portaled into the trigger's open `<dialog>`
 * when there is one, else into `document.body`. The element tree stays the same when `content`
 * turns empty or back, so a focused trigger keeps its focus.
 */
export const Tooltip = ({
  content,
  placement = 'top',
  shortcut,
  triggerDescribed = false,
  children,
}: TooltipProps): JSX.Element => {
  const id = useId()
  const triggerRef = useRef<HTMLElement | null>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pressedAtRef = useRef(Number.NEGATIVE_INFINITY)
  const [open, setOpen] = useState(false)
  const [host, setHost] = useState<HTMLElement>(document.body)
  const [position, setPosition] = useState<Position | null>(null)
  const childProps = children.props
  const childRef = childProps.ref
  const active = Boolean(content)

  const cancelShow = useCallback((): void => {
    clearTimeout(timerRef.current)
    timerRef.current = undefined
  }, [])

  /**
   * Opens the tooltip. Inside an open `<dialog>` the page is painted under the browser top
   * layer, so the tooltip is portaled into that dialog; elsewhere it goes into `document.body`.
   * The host is recomputed on every show.
   */
  const show = useCallback((): void => {
    setHost(triggerRef.current?.closest<HTMLElement>('dialog[open]') ?? document.body)
    setOpen(true)
  }, [])

  const hide = useCallback((): void => {
    cancelShow()
    setOpen(false)
    setPosition(null)
  }, [cancelShow])

  useEffect(() => cancelShow, [cancelShow])

  useEffect(() => {
    if (!active) hide()
  }, [active, hide])

  const childDisabled = Boolean((childProps as { disabled?: boolean }).disabled)

  const wasDisabledRef = useRef(childDisabled)

  /**
   * Hides and cancels a pending show only when the trigger turns disabled; an already disabled
   * trigger still shows it.
   */
  useEffect(() => {
    if (childDisabled && !wasDisabledRef.current) hide()
    wasDisabledRef.current = childDisabled
  }, [childDisabled, hide])

  useEffect(() => {
    if (!open) return
    if (activeHide && activeHide !== hide) activeHide()
    activeHide = hide
    return () => {
      if (activeHide === hide) activeHide = undefined
    }
  }, [open, hide])

  useEffect(() => {
    if (!open) return
    const onScroll = (event: Event): void => {
      const trigger = triggerRef.current
      if (event.target instanceof Node && trigger && event.target.contains(trigger)) hide()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') hide()
    }
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', hide)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', hide)
    }
  }, [open, hide])

  useLayoutEffect(() => {
    const trigger = triggerRef.current
    const box = tooltipRef.current
    if (!open || !trigger || !box) return
    const triggerRect = trigger.getBoundingClientRect()
    const boxRect = box.getBoundingClientRect()
    const next = computeTooltipPosition({
      trigger: {
        top: triggerRect.top,
        left: triggerRect.left,
        width: triggerRect.width,
        height: triggerRect.height,
      },
      tooltip: { width: boxRect.width, height: boxRect.height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      placement,
    })
    setPosition((previous) => (previous && samePosition(previous, next) ? previous : next))
  })

  const mergedRef = useCallback(
    (node: HTMLElement | null) => {
      triggerRef.current = node
      const childCleanup = typeof childRef === 'function' ? childRef(node) : undefined
      if (childRef && typeof childRef !== 'function') childRef.current = node
      return () => {
        triggerRef.current = null
        if (typeof childCleanup === 'function') childCleanup()
        else if (typeof childRef === 'function') childRef(null)
        else if (childRef) childRef.current = null
      }
    },
    [childRef],
  )

  const onPointerEnter = (event: PointerEvent<HTMLElement>): void => {
    childProps.onPointerEnter?.(event)
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
    cancelShow()
    timerRef.current = setTimeout(() => {
      timerRef.current = undefined
      show()
    }, SHOW_DELAY_MS)
  }

  const onPointerLeave = (event: PointerEvent<HTMLElement>): void => {
    childProps.onPointerLeave?.(event)
    hide()
  }

  /**
   * A pointer press stores its time; a focus within `PRESS_FOCUS_WINDOW_MS` of it is caused by
   * the press and does not open the tooltip. Text fields match `:focus-visible` even on a click
   * or tap, so that check alone is not enough. Mouse focus comes in the same task and a touch
   * tap focuses shortly after pointerup. The press must expire because some presses never
   * focus (Safari on macOS does not focus a button on click; `pointercancel` after a touch
   * drag), and a stale press would skip a later keyboard focus. A blur also resets it.
   */
  const onPointerDown = (event: PointerEvent<HTMLElement>): void => {
    childProps.onPointerDown?.(event)
    pressedAtRef.current = Date.now()
    hide()
  }

  const onFocus = (event: FocusEvent<HTMLElement>): void => {
    childProps.onFocus?.(event)
    const pressed = Date.now() - pressedAtRef.current < PRESS_FOCUS_WINDOW_MS
    pressedAtRef.current = Number.NEGATIVE_INFINITY
    if (pressed) return
    if (!event.currentTarget.matches(':focus-visible')) return
    cancelShow()
    show()
  }

  const onBlur = (event: FocusEvent<HTMLElement>): void => {
    childProps.onBlur?.(event)
    pressedAtRef.current = Number.NEGATIVE_INFINITY
    hide()
  }

  const describes =
    open && !triggerDescribed && normalize(content) !== normalize(childProps['aria-label'])
  const describedBy = describes
    ? [childProps['aria-describedby'], id].filter(Boolean).join(' ')
    : childProps['aria-describedby']

  const side = (position?.placement ?? placement).split('-')[0]
  const style: CSSProperties = position
    ? ({
        top: position.top,
        left: position.left,
        '--tooltip-arrow': `${position.arrowOffset}px`,
      } as CSSProperties)
    : { top: 0, left: 0, visibility: 'hidden' }

  return (
    <>
      {cloneElement(
        children,
        active
          ? {
              ref: mergedRef,
              onPointerEnter,
              onPointerLeave,
              onPointerDown,
              onFocus,
              onBlur,
              'aria-describedby': describedBy,
              'aria-keyshortcuts': shortcut
                ? toAriaShortcut(shortcut)
                : childProps['aria-keyshortcuts'],
            }
          : undefined,
      )}
      {open &&
        active &&
        createPortal(
          <div
            ref={tooltipRef}
            role="tooltip"
            id={id}
            className={`tooltip tooltip--${side}`}
            style={style}
          >
            {content}
            {shortcut ? <kbd className="tooltip__kbd">{shortcut}</kbd> : null}
            <span className="tooltip__arrow" aria-hidden="true" />
          </div>,
          host,
        )}
    </>
  )
}
