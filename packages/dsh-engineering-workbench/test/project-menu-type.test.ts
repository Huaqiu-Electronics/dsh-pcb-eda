/**
 * The completion list is portalled out of the workbench panel so that no pane
 * painted above the header can bury it. That moves it out of the panel's type
 * context too: unless it restates the scale, it inherits the document's, and
 * every option renders larger than the same option in the panel itself.
 *
 * No layout engine runs in the tests, so the numbers are asserted against the
 * stylesheets themselves.
 */
import { expect, it } from 'vitest'
import { styles } from '../src/styles'

/** The value a rule declares for `property`, or `undefined` when it declares none. */
function declared(css: string, selector: string, property: string): string | undefined {
  const quoted = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const body = new RegExp(`(?:^|\\n)${quoted}\\s*\\{([^}]*)\\}`).exec(css)?.[1]
  if (body === undefined) return undefined
  return new RegExp(`(?:^|;|\\s)${property}\\s*:\\s*([^;]+)`).exec(body)?.[1]?.trim()
}

it('gives the portalled list its own type scale', () => {
  // It inherits from the document now, not from the panel, so nothing else can
  // supply this: without it the option name shows at the page default.
  expect(declared(styles, '.ew-project-menu', 'font-size'), 'the list declares a font-size').toBe('13px')
  // Without an explicit rhythm the names and the paths sit on different leading.
  expect(declared(styles, '.ew-project-menu', 'line-height')).toBe('1.5')
})

it('keeps the portalled list at the panel type scale', () => {
  expect(declared(styles, '.ew-project-menu', 'font-size')).toBe(declared(styles, '.ew', 'font-size'))
  // The dimmed path under each name has its own declared size, so it does not
  // inherit the page default either.
  expect(declared(styles, '.ew-project-menu li>span', 'font-size')).toBe('12px')
})
