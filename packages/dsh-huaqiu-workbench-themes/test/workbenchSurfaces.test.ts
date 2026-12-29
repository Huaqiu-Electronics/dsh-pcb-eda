// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { WORKBENCH_CSS, installWorkbenchSurfaces } from '../src/client/workbenchSurfaces'

const SHEET = 'style[data-hq-workbench-surfaces]'

describe('installWorkbenchSurfaces', () => {
  afterEach(() => {
    document.head.replaceChildren()
  })

  it('installs one tagged sheet and removes it on disposal', () => {
    const dispose = installWorkbenchSurfaces()

    const sheets = document.head.querySelectorAll(SHEET)
    expect(sheets).toHaveLength(1)
    expect(sheets[0]?.textContent).toBe(WORKBENCH_CSS)

    dispose()
    expect(document.head.querySelector(SHEET)).toBeNull()
  })

  it('covers the sidebar, the workbench header and the hardware panel', () => {
    // The three surfaces the skin exists for. A host rename turns one of these
    // into a rule that matches nothing, which is invisible in a screenshot of
    // a page whose other rules still apply — so they are pinned here.
    expect(WORKBENCH_CSS).toContain('[data-pane="sidebar"]')
    expect(WORKBENCH_CSS).toContain('.ew-head')
    expect(WORKBENCH_CSS).toContain('[data-hardware-header]')
  })

  it('scopes the dark-mode surface rules to the dark palette', () => {
    // These assign tokens for the *surface*, so an unscoped copy would leak the
    // dark sidebar into the light scheme.
    const scoped = [...WORKBENCH_CSS.matchAll(/(--dsw-alias-[\w-]+)\s*:\s*#[\da-f]{6}/giu)]
    expect(scoped.length).toBeGreaterThan(2)
    for (const match of scoped) {
      const ruleStart = WORKBENCH_CSS.lastIndexOf('}', match.index) + 1
      const selector = WORKBENCH_CSS.slice(ruleStart, WORKBENCH_CSS.indexOf('{', ruleStart))
      expect(selector).toMatch(/body(\[data-ds-dark-theme\]|:not\(\[data-ds-dark-theme\]\))/u)
    }
  })

  it('provides a mask for every rail destination', () => {
    for (const tool of ['schematic', 'pcb', '3d', 'mechanical', 'review', 'manufacture', 'dfm', 'orders']) {
      expect(WORKBENCH_CSS).toContain(`[data-rail-tool="${tool}"] { --hq-rail-icon:`)
    }
  })

  it('keeps backdrop-filter off the sidebar column so fixed caption controls stay in the viewport caption', () => {
    // position: fixed inside a backdrop-filtered ancestor anchors to that ancestor
    // instead of the viewport, moving the Windows caption toggle below the strip.
    const rules = [...WORKBENCH_CSS.matchAll(/([^{}]+)\{([^}]*)\}/gu)]
    const columnBlurRules = rules.filter(([, selector, body]) =>
      selector!.includes('[class*="_sidebarCol"]') && !selector!.includes('::before') && /backdrop-filter\s*:/u.test(body!),
    )
    expect(columnBlurRules).toEqual([])
    expect(WORKBENCH_CSS).toContain(':not([data-sidebar-drawer]) > :is([data-pane="sidebar"], [class*="_sidebarCol"])::before')
  })

  it('uses the same masks on Start and the rail', () => {
    for (const [view, tool] of Object.entries({
      design: 'schematic', mechanical: 'mechanical', review: 'review', manufacture: 'manufacture',
      orders: 'orders', mechOrder: '3d', dfm: 'dfm',
    })) {
      const guide = WORKBENCH_CSS.split(`[data-ew-guide="${view}"] { --hq-guide-icon: `)[1]?.split('; }')[0]
      const rail = WORKBENCH_CSS.split(`[data-rail-tool="${tool}"] { --hq-rail-icon: `)[1]?.split('; }')[0]
      expect(guide).toBeTruthy()
      expect(guide).toBe(rail)
    }
  })

  it('no longer styles the panel destination strip', () => {
    // The panel opens one destination per tab; the strip went away. A rule that
    // still targets it is dead weight pretending to be a skin feature.
    expect(WORKBENCH_CSS).not.toContain('[data-hardware-destinations]')
  })
})
