// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply } from '../src/client'
import { ToolRail } from '../src/ToolRail'
import { pages } from '../src/pages'

afterEach(cleanup)

describe('host facts at workbench activation', () => {
  it.each([
    { shell: 'desktop', nativeEmbedding: true, dfm: true },
    { shell: 'desktop', nativeEmbedding: false, dfm: false },
    { shell: 'web', nativeEmbedding: false, dfm: false },
    // A malformed web composition must not expose a Windows native view.
    { shell: 'web', nativeEmbedding: true, dfm: false },
  ] as const)('routes $shell with nativeEmbedding=$nativeEmbedding', ({ shell, nativeEmbedding, dfm }) => {
    const host = document.createElement('div')
    host.dataset.windowsMenu = ''
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<div role="menubar"></div>'
    document.body.append(host)
    const tabs: Record<string, unknown>[] = []
    const disposers: (() => void)[] = []
    const openTab = vi.fn()
    let railProps: Parameters<typeof ToolRail>[0] | undefined
    const facts: Record<string, unknown> = { hostShell: shell, nativeEmbedding }
    const binding = {}
    try {
      apply({
        effect: fn => {
          const dispose = fn()
          if (dispose) disposers.push(dispose)
        },
        slots: {
          inject: (_name, callback) => callback(),
          register: (spec, component) => {
            if (component === ToolRail) {
              expect(spec.name).toBe('shell.overlay')
              railProps = (spec.inject as () => Parameters<typeof ToolRail>[0])()
            }
            return () => {}
          },
        },
        sidebarRightTabs: { register: definition => { tabs.push(definition); return () => {} } },
        sidebarRight: {
          mounted: { getSnapshot: () => 'test-session', subscribe: () => () => {} },
          openTab,
        },
        sessions: { binding: () => binding },
        get: key => facts[key],
        provide: (key, value) => { facts[key] = value },
      })
      expect(railProps).toBeDefined()
      const rail = render(<ToolRail {...railProps!} />)
      const railButton = rail.container.querySelector<HTMLButtonElement>('[data-rail-tool="dfm"]')
      const captionButton = shadow.querySelector<HTMLButtonElement>('[data-engineering-view="dfm"]')
      expect(railButton !== null).toBe(dfm)
      expect(captionButton !== null).toBe(dfm)
      expect(tabs.some(tab => tab.id === pages.dfm.id && tab.kind === pages.dfm.kind)).toBe(dfm)
      if (dfm) {
        captionButton!.click()
        fireEvent.click(railButton!)
        expect(openTab).toHaveBeenCalledTimes(2)
        expect(openTab.mock.calls.map(([kind]) => kind)).toEqual([pages.dfm.kind, pages.dfm.kind])
      }
    } finally {
      cleanup()
      for (const dispose of disposers.reverse()) dispose()
      host.remove()
    }
  })
})
