// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  getEcadThemeMode,
  getEcadThemeOverride,
  setEcadThemeOverride,
  subscribeEcadThemeMode,
  syncEcadThemeMode,
  toggleEcadThemeMode,
  useEcadThemeOverride,
  useEcadThemeMode,
} from '../src/client/theme-mode.js'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function probe(): { read: () => string; unmount: () => void } {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root: Root = createRoot(container)
  let value!: string
  function Probe(): null {
    value = useEcadThemeMode()
    return null
  }
  act(() => { root.render(<Probe />) })
  return {
    read: () => value,
    unmount: () => {
      act(() => root.unmount())
      container.remove()
    },
  }
}

beforeEach(() => {
  setEcadThemeOverride(undefined)
  localStorage.clear()
  document.body.removeAttribute('data-ds-dark-theme')
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.className = ''
  syncEcadThemeMode()
})

afterEach(() => {
  setEcadThemeOverride(undefined)
  localStorage.clear()
  document.body.removeAttribute('data-ds-dark-theme')
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.className = ''
  syncEcadThemeMode()
})

describe('ECAD canvas theme mode', () => {
  it('follows DSH body[data-ds-dark-theme] and re-renders on toggle', () => {
    const p = probe()
    expect(p.read()).toBe('light')
    expect(getEcadThemeMode()).toBe('light')

    act(() => {
      document.body.setAttribute('data-ds-dark-theme', '')
      syncEcadThemeMode()
    })
    expect(p.read()).toBe('dark')
    expect(getEcadThemeMode()).toBe('dark')

    act(() => {
      document.body.removeAttribute('data-ds-dark-theme')
      syncEcadThemeMode()
    })
    expect(p.read()).toBe('light')
    p.unmount()
  })

  it('falls back to html[data-theme] on hosts that mark the root', () => {
    const p = probe()
    act(() => {
      document.documentElement.setAttribute('data-theme', 'dark')
      syncEcadThemeMode()
    })
    expect(p.read()).toBe('dark')
    p.unmount()
  })

  it('pins an explicit override over the host palette and persists it', () => {
    document.body.setAttribute('data-ds-dark-theme', '')
    syncEcadThemeMode()
    const p = probe()
    expect(p.read()).toBe('dark')

    act(() => { setEcadThemeOverride('light') })
    expect(p.read()).toBe('light')
    expect(getEcadThemeOverride()).toBe('light')
    expect(localStorage.getItem('dsh:ecad-canvas-theme')).toBe('light')

    // A host flip while pinned must not disturb the canvas.
    act(() => {
      document.body.removeAttribute('data-ds-dark-theme')
      syncEcadThemeMode()
    })
    expect(p.read()).toBe('light')

    act(() => { setEcadThemeOverride(undefined) })
    expect(p.read()).toBe('light')
    expect(getEcadThemeOverride()).toBeUndefined()
    expect(localStorage.getItem('dsh:ecad-canvas-theme')).toBeNull()
    p.unmount()
  })

  it('toggles the effective theme and exposes the override reactively', () => {
    let override: string | undefined
    function OverrideProbe(): null {
      override = useEcadThemeOverride()
      return null
    }
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => { root.render(<OverrideProbe />) })

    expect(override).toBeUndefined()
    act(() => { toggleEcadThemeMode() })
    expect(getEcadThemeMode()).toBe('dark')
    expect(override).toBe('dark')

    act(() => { toggleEcadThemeMode() })
    expect(getEcadThemeMode()).toBe('light')
    expect(override).toBe('light')

    act(() => root.unmount())
    container.remove()
  })

  it('notifies non-React subscribers until they unsubscribe', () => {
    let calls = 0
    const unsubscribe = subscribeEcadThemeMode(() => { calls += 1 })
    expect(calls).toBe(0)

    document.body.setAttribute('data-ds-dark-theme', '')
    syncEcadThemeMode()
    expect(calls).toBe(1)

    document.body.removeAttribute('data-ds-dark-theme')
    syncEcadThemeMode()
    expect(calls).toBe(2)

    unsubscribe()
    document.body.setAttribute('data-ds-dark-theme', '')
    syncEcadThemeMode()
    expect(calls).toBe(2)
  })
})
