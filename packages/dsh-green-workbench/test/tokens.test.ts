import { describe, expect, it } from 'vitest'
import { WORKBENCH_TOKENS } from '../src/client/tokens'
import { WORKBENCH_CSS } from '../src/client/workbenchSurfaces'

const HEX = /^#[0-9a-f]{6}$/iu

describe('workbench token layer', () => {
  it('gives every token both palette modes', () => {
    for (const [name, pair] of Object.entries(WORKBENCH_TOKENS)) {
      expect(HEX.test(pair.light), `${name} light=${pair.light}`).toBe(true)
      expect(HEX.test(pair.dark), `${name} dark=${pair.dark}`).toBe(true)
    }
  })

  it('keeps the alias layer on one brand green', () => {
    // Everything the host reads as "primary action" has to agree, or a button
    // and its own focus ring come out two different greens.
    const primary = WORKBENCH_TOKENS['--dsw-alias-brand-primary']
    for (const name of [
      '--dsw-alias-brand-primary-new-colorprimary-new-color',
      '--dsw-alias-brand-text',
      '--dsw-alias-button-primary-fill',
      '--dsw-alias-state-business-primary',
    ]) {
      expect(WORKBENCH_TOKENS[name]).toEqual(primary)
    }
  })

  it('resolves every token the stylesheet reads', () => {
    // A misspelt `var(--dsw-…)` is silent: the declaration becomes invalid and
    // the host's own value wins, so the skin looks "slightly off" rather than
    // broken. Every variable must therefore be either overridden here or
    // assigned by the sheet itself.
    const assignedHere = new Set([...WORKBENCH_CSS.matchAll(/(--dsw-[\w-]+)\s*:/gu)].map(match => match[1] ?? ''))
    const read = new Set([...WORKBENCH_CSS.matchAll(/var\((--dsw-[\w-]+)\)/gu)].map(match => match[1] ?? ''))
    const unresolved = [...read].filter(name => !(name in WORKBENCH_TOKENS) && !assignedHere.has(name))
    expect(unresolved).toEqual([])
  })
})
