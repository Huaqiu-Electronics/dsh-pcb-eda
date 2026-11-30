// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { Copperbean } from '../src/client/Copperbean'
import { zh } from '../src/client/locales'

afterEach(cleanup)

it('greets on demand and returns focus to the launcher on Escape', () => {
  render(<Copperbean t={key => zh[key]} />)
  const trigger = screen.getByRole('button', { name: zh.petName })
  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole('button', { name: zh.sayHello }))
  expect(screen.getByText(zh.petHello)).toBeTruthy()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)
})

it('closes on an outside pointer and cleans up the portalled panel on unload', () => {
  const view = render(<Copperbean t={key => zh[key]} />)
  const trigger = screen.getByRole('button', { name: zh.petName })
  fireEvent.click(trigger)
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(trigger)
  expect(screen.getByRole('dialog')).toBeTruthy()
  view.unmount()
  expect(screen.queryByRole('dialog')).toBeNull()
})
