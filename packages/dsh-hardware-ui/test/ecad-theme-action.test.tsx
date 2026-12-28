// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { EcadThemeAction } from '../src/client/document/EcadThemeAction.js'
import { getEcadThemeMode, setEcadThemeOverride, syncEcadThemeMode } from '../src/client/theme-mode.js'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

function render(path: string | undefined): void {
  act(() => { root.render(<EcadThemeAction absolutePath={path} />) })
}

beforeEach(() => {
  setEcadThemeOverride(undefined)
  localStorage.clear()
  document.body.removeAttribute('data-ds-dark-theme')
  syncEcadThemeMode()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  setEcadThemeOverride(undefined)
  localStorage.clear()
  document.body.removeAttribute('data-ds-dark-theme')
  syncEcadThemeMode()
})

describe('ECAD document header theme action', () => {
  it('offers the light canvas on a dark host and pins it on click', () => {
    document.body.setAttribute('data-ds-dark-theme', '')
    syncEcadThemeMode()
    render('E:/project/tinytapeout-demo.kicad_sch')

    const toggle = container.querySelector<HTMLButtonElement>('[data-ecad-theme-toggle]')
    expect(toggle?.textContent).toBe('浅色画布')
    expect(container.querySelector('[data-ecad-theme-reset]')).toBeNull()

    act(() => { toggle?.click() })
    expect(getEcadThemeMode()).toBe('light')
    expect(getComputedOverride()).toBe('light')
    expect(container.querySelector('[data-ecad-theme-toggle]')?.textContent).toBe('深色画布')
    expect(container.querySelector('[data-ecad-theme-reset]')).not.toBeNull()
  })

  it('restores host tracking via the reset button', () => {
    setEcadThemeOverride('light')
    document.body.setAttribute('data-ds-dark-theme', '')
    syncEcadThemeMode()
    render('E:/project/board.kicad_pcb')

    const reset = container.querySelector<HTMLButtonElement>('[data-ecad-theme-reset]')
    expect(reset?.textContent).toBe('跟随宿主')
    act(() => { reset?.click() })
    expect(getComputedOverride()).toBeUndefined()
    expect(getEcadThemeMode()).toBe('dark')
    expect(container.querySelector('[data-ecad-theme-reset]')).toBeNull()
  })

  it('renders nothing for non-ECAD files', () => {
    render('E:/project/README.md')
    expect(container.querySelector('[data-ecad-theme-toggle]')).toBeNull()
    render(undefined)
    expect(container.querySelector('[data-ecad-theme-toggle]')).toBeNull()
  })
})

function getComputedOverride(): string | undefined {
  return localStorage.getItem('dsh:ecad-canvas-theme') ?? undefined
}
