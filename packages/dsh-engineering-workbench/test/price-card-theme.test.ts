/**
 * The PCB and PCBA order cards used to paint their badge and hover cue with
 * fixed dark-green/blue inks. Those read fine on the light surface but became
 * almost invisible on the host's dark palette. The accents now derive from the
 * theme's label token, which flips from dark ink to light ink with the palette.
 */
import { expect, it } from 'vitest'
import { styles } from '../src/styles'

/** All declarations of one exact selector, or '' when the rule is absent. */
function declared(selector: string): string {
  const quoted = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return [...styles.matchAll(new RegExp(`(?:^|\\n)${quoted}\\s*\\{([^}]*)\\}`, 'g'))].map(match => match[1]).join(';')
}

it('derives the order-card accents from the theme label token', () => {
  const tokens = declared('.ew-manufacture')
  expect(tokens).toContain('--ew-price-pcb-accent')
  expect(tokens).toContain('--ew-price-smt-accent')
  expect(tokens).toContain('--ew-price-action-fill')
  expect(tokens).toContain('var(--dsw-alias-label-primary')
})

it('paints the two badges, the hover cue and the order buttons from those accents', () => {
  expect(declared('.ew-price-badge[data-kind=pcb]')).toContain('color:var(--ew-price-pcb-accent)')
  expect(declared('.ew-price-badge[data-kind=smt]')).toContain('color:var(--ew-price-smt-accent)')
  expect(declared('.ew-price-factcue')).toContain('color:var(--ew-price-pcb-accent)')

  const button = declared('.ew .ew-price-order')
  expect(button).toContain('background:var(--ew-price-action-fill)')
  expect(button).toContain('color:var(--dsw-alias-label-primary-inverted')
})
