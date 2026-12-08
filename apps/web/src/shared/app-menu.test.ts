// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest'
import { APP_MENU_BUTTON_ID, focusOrMenuButton } from './app-menu.ts'

let menuButton: HTMLButtonElement

beforeEach(() => {
  menuButton = document.createElement('button')
  menuButton.id = APP_MENU_BUTTON_ID
  document.body.append(menuButton)
})

afterEach(() => {
  document.body.replaceChildren()
})

it('focusOrMenuButton: a focusable element gets the focus', () => {
  const newButton = document.createElement('button')
  document.body.append(newButton)

  focusOrMenuButton(newButton)

  expect(document.activeElement).toBe(newButton)
})

it('focusOrMenuButton: a disabled element falls back to the menu button', () => {
  const newButton = document.createElement('button')
  newButton.disabled = true
  document.body.append(newButton)

  focusOrMenuButton(newButton)

  expect(document.activeElement).toBe(menuButton)
})

it('focusOrMenuButton: a detached element falls back to the menu button', () => {
  focusOrMenuButton(document.createElement('button'))

  expect(document.activeElement).toBe(menuButton)
})

it('focusOrMenuButton: an element that refuses focus (hidden by display: none) falls back to the menu button', () => {
  const newButton = document.createElement('button')
  document.body.append(newButton)
  newButton.style.display = 'none'

  focusOrMenuButton(newButton)

  expect(document.activeElement).toBe(menuButton)
})

it('focusOrMenuButton: null falls back to the menu button', () => {
  focusOrMenuButton(null)

  expect(document.activeElement).toBe(menuButton)
})
