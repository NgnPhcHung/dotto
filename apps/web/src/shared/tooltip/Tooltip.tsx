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
  content: string
  placement?: TooltipPlacement
  shortcut?: string
  children: ReactElement<TriggerProps>
}

const samePosition = (a: Position, b: Position): boolean =>
  a.top === b.top &&
  a.left === b.left &&
  a.placement === b.placement &&
  a.arrowOffset === b.arrowOffset

const normalize = (text: string | undefined): string => (text ?? '').trim().toLowerCase()

/**
 * Converts a visible shortcut such as `Ctrl+Z` into ARIA key names. A `Ctrl` shortcut becomes
 * two alternatives (`Control+Z Meta+Z`) because the app accepts Ctrl or Cmd.
 */
const toAriaShortcut = (shortcut: string): string =>
  /\bCtrl\b/.test(shortcut)
    ? `${shortcut.replace(/\bCtrl\b/, 'Control')} ${shortcut.replace(/\bCtrl\b/, 'Meta')}`
    : shortcut

/**
 * Shows a custom tooltip for a single trigger element without adding a wrapper.
 *
 * Handlers and a ref are attached to the child with `cloneElement`; the child's own
 * handlers and ref keep working. The tooltip shows after a 400 ms mouse or pen hover, or at
 * once on keyboard focus, and never for touch. It is portaled into `document.body`.
 */
export const Tooltip = ({
  content,
  placement = 'top',
  shortcut,
  children,
}: TooltipProps): JSX.Element => {
  const id = useId()
  const triggerRef = useRef<HTMLElement | null>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<Position | null>(null)
  const childProps = children.props
  const childRef = childProps.ref

  const cancelShow = useCallback((): void => {
    clearTimeout(timerRef.current)
    timerRef.current = undefined
  }, [])

  const hide = useCallback((): void => {
    cancelShow()
    setOpen(false)
    setPosition(null)
  }, [cancelShow])

  useEffect(() => cancelShow, [cancelShow])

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
      setOpen(true)
    }, SHOW_DELAY_MS)
  }

  const onPointerLeave = (event: PointerEvent<HTMLElement>): void => {
    childProps.onPointerLeave?.(event)
    hide()
  }

  const onPointerDown = (event: PointerEvent<HTMLElement>): void => {
    childProps.onPointerDown?.(event)
    hide()
  }

  const onFocus = (event: FocusEvent<HTMLElement>): void => {
    childProps.onFocus?.(event)
    if (!event.currentTarget.matches(':focus-visible')) return
    cancelShow()
    setOpen(true)
  }

  const onBlur = (event: FocusEvent<HTMLElement>): void => {
    childProps.onBlur?.(event)
    hide()
  }

  const describes = open && normalize(content) !== normalize(childProps['aria-label'])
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
      {cloneElement(children, {
        ref: mergedRef,
        onPointerEnter,
        onPointerLeave,
        onPointerDown,
        onFocus,
        onBlur,
        'aria-describedby': describedBy,
        'aria-keyshortcuts': shortcut ? toAriaShortcut(shortcut) : childProps['aria-keyshortcuts'],
      })}
      {open &&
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
          document.body,
        )}
    </>
  )
}
