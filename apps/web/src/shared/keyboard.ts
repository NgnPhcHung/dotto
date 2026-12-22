/** True when the event target is a field where typing must not trigger shortcuts. */
export const isTypingTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable === true)

/** Any open modal blocks shortcuts, also when a click on its text moved focus to body. */
export const isModalOpen = (): boolean => document.querySelector('[aria-modal="true"]') !== null
