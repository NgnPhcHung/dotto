import type { ComponentProps, JSX } from 'react'
import { Tooltip } from '../../../shared/tooltip/Tooltip.tsx'
import { LOCKED_MESSAGE } from '../application/editor.service.ts'

/** Shows the lock tooltip on a control while the session is locked; otherwise passes it through. */
export function LockTip({
  locked,
  children,
}: {
  locked: boolean
  children: ComponentProps<typeof Tooltip>['children']
}): JSX.Element {
  return locked ? <Tooltip content={LOCKED_MESSAGE}>{children}</Tooltip> : children
}
