// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createEditorService } from '../application/editor.service.ts'
import { EditorProvider } from './EditorContext.tsx'
import { ToolRail } from './ToolRail.tsx'

const setup = () => {
  let nextId = 0
  const service = createEditorService(
    {
      now: () => new Date('2026-11-28T10:00:00.000Z'),
      newId: () => `layer${++nextId}`,
      setTimer: () => 0,
      clearTimer: () => undefined,
    },
    { width: 32, height: 32 },
  )
  render(
    <EditorProvider service={service}>
      <ToolRail />
    </EditorProvider>,
  )
  return service
}

afterEach(cleanup)

describe('ToolRail', () => {
  it('sets the tool when its button is clicked', () => {
    const service = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Eraser' }))
    expect(service.getSnapshot().activeTool).toBe('eraser')
  })

  it('marks only the active tool as pressed', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Line' }))
    const pressed = screen
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-pressed') === 'true')
      .map((b) => b.getAttribute('aria-label'))
    expect(pressed).toEqual(['Line'])
  })
})
