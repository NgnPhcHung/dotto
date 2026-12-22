import {
  type ChangeEvent,
  cloneElement,
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  useId,
} from 'react'
import { Tooltip, type TooltipProps } from '../../../shared/tooltip/Tooltip.tsx'
import { LOCKED_MESSAGE } from '../application/editor.service.ts'

type LockableProps = TooltipProps['children']['props'] & {
  type?: string
  disabled?: boolean
  readOnly?: boolean
  onClick?: (event: MouseEvent<HTMLElement>) => void
  onChange?: (event: ChangeEvent<HTMLElement>) => void
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void
  'aria-disabled'?: boolean | 'true' | 'false'
}

/** Input types whose value is typed, so `readOnly` applies to them. */
const TEXT_INPUT_TYPES = new Set(['text', 'number', 'search', 'email', 'url', 'tel', 'password'])

const isTextField = (element: ReactElement<LockableProps>): boolean =>
  element.type === 'textarea' ||
  (element.type === 'input' && TEXT_INPUT_TYPES.has(element.props.type ?? 'text'))

/**
 * Props that lock a control without `disabled`, so it stays focusable and its tooltip can tell
 * keyboard and screen-reader users why it does nothing. Clicks (also from Enter and Space) and
 * changes are swallowed, so a controlled checkbox, radio, range or select snaps back to its
 * value. Text fields become `readOnly`.
 */
const lockedProps = (element: ReactElement<LockableProps>): Partial<LockableProps> => ({
  disabled: false,
  'aria-disabled': true,
  ...(isTextField(element) && { readOnly: true }),
  onClick: () => undefined,
  onChange: () => undefined,
  onKeyDown: (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') element.props.onKeyDown?.(event)
  },
})

/**
 * Wraps one control. While the session is locked the control gets `aria-disabled` instead of
 * `disabled`, ignores activation and shows the lock tooltip, which keyboard focus also opens.
 * The lock reason is also a static hidden description linked by `aria-describedby`, so screen
 * readers reach it without keyboard focus. A `disabled` prop on the child (for another reason)
 * applies only while unlocked. Otherwise it shows `tooltip`, or no tooltip when there is none.
 * The Tooltip stays mounted in both states, so a focused control keeps its focus.
 *
 * The description is `hidden` because `aria-describedby` still reads a directly referenced hidden
 * element: this keeps it out of the name of a wrapping `<label>` and the virtual cursor.
 */
export function LockTip({
  locked,
  tooltip,
  children,
}: {
  locked: boolean
  tooltip?: string
  children: ReactElement<LockableProps>
}): JSX.Element {
  const reasonId = useId()
  const describedBy = [children.props['aria-describedby'], reasonId].filter(Boolean).join(' ')
  const trigger = locked
    ? cloneElement(children, { ...lockedProps(children), 'aria-describedby': describedBy })
    : children
  return (
    <>
      <Tooltip content={locked ? LOCKED_MESSAGE : (tooltip ?? null)} triggerDescribed={locked}>
        {trigger}
      </Tooltip>
      {locked && (
        <span id={reasonId} hidden>
          {LOCKED_MESSAGE}
        </span>
      )}
    </>
  )
}
