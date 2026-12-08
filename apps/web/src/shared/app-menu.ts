export const APP_MENU_BUTTON_ID = 'app-menu-button'

/**
 * Focuses `el`. When `el` cannot take focus (null, hidden, disabled or detached), focuses the app
 * menu button instead: on a phone the button that opened a dialog may sit in the closed menu.
 */
export const focusOrMenuButton = (el: HTMLElement | null): void => {
  el?.focus()
  if (el !== null && document.activeElement === el) return
  document.getElementById(APP_MENU_BUTTON_ID)?.focus()
}
