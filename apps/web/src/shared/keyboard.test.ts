// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { isModalOpen, isTypingTarget } from './keyboard.ts'

afterEach(() => {
  document.body.innerHTML = ''
})

it.each(['input', 'select', 'textarea'])('treats a %s as a typing target', (tag) => {
  expect(isTypingTarget(document.createElement(tag))).toBe(true)
})

it('treats a contentEditable element as a typing target', () => {
  const div = document.createElement('div')
  Object.defineProperty(div, 'isContentEditable', { value: true })
  expect(isTypingTarget(div)).toBe(true)
})

it('does not treat a button as a typing target', () => {
  expect(isTypingTarget(document.createElement('button'))).toBe(false)
})

it('does not treat null or window as a typing target', () => {
  expect(isTypingTarget(null)).toBe(false)
  expect(isTypingTarget(window)).toBe(false)
})

it('reports no modal when none is open', () => {
  expect(isModalOpen()).toBe(false)
})

it('reports a modal when an element has aria-modal true', () => {
  const dialog = document.createElement('div')
  dialog.setAttribute('aria-modal', 'true')
  document.body.append(dialog)
  expect(isModalOpen()).toBe(true)
})
