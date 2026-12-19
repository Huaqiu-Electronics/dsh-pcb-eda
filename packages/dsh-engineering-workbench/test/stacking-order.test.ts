// @vitest-environment jsdom
/**
 * The project completion list hangs out of the header, over whatever the pane
 * below paints. The pane floats several layers on top of its canvas, so the
 * header's layer has to outrank all of them — otherwise the list is buried under
 * the drawer or the side-panel ball and looks like it never opened.
 *
 * These are the numbers, asserted against the stylesheets themselves because no
 * layout engine runs in the tests.
 */
import { expect, it } from 'vitest'
import { styles } from '../src/styles'
import { ecadStyles } from '../src/ecad/theme'

/** The `z-index` a rule declares, or `undefined` when it declares none. */
function zIndexOf(css: string, selector: string): number | undefined {
  const quoted = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const rule = new RegExp(`(?:^|\\n)${quoted}\\s*\\{([^}]*)\\}`).exec(css)
  const declared = rule?.[1] === undefined ? undefined : /z-index\s*:\s*(-?\d+)/.exec(rule[1])?.[1]
  return declared === undefined ? undefined : Number(declared)
}

it('keeps the header above every layer the pane floats over its canvas', () => {
  const header = zIndexOf(styles, '.ew-head')
  expect(header).toBeTypeOf('number')

  // The layers ECAD draws on top of itself, lowest first.
  const floated = ['.ecad-root .home-button', '.ecad-root .ecad-drawer', '.ecad-root .ecad-candidates', '.ecad-root .panel-ball']
  for (const selector of floated) {
    const layer = zIndexOf(ecadStyles, selector)
    expect(layer, `${selector} declares a z-index`).toBeTypeOf('number')
    expect(layer!, `${selector} sits below the header`).toBeLessThan(header!)
  }
})

it('keeps the completion list out of the desktop window drag rectangles', () => {
  // 壳层只给 button / input 这类控件重新打开指针事件，`[role=option]` 不在其列；
  // 没有这一行，落在菜单上的按下会被窗口拖拽吃掉。
  const rule = /(?:^|\n)\.ew-project-menu\s*\{([^}]*)\}/
  const body = rule.exec(styles)?.[1] ?? ''
  expect(body).toContain('-webkit-app-region:no-drag')
})
