/**
 * 绿油工艺台's token layer: pine green over paper-and-moss surfaces.
 *
 * Every entry is a `light`/`dark` pair. An override layer is folded into
 * whichever base palette is active, so a single value would be legible in one
 * scheme and invisible in the other — the type makes that impossible to forget.
 */
import type { ThemeTokenOverrides } from '@deepseek-ai/dsh-client-ui-theme/client'

/** Brand green: every alias that means "this is the primary action" points here. */
const PINE = { light: '#396750', dark: '#93cfb0' }
/** The same green under the cursor. */
const PINE_HOVER = { light: '#2d5844', dark: '#b3e2c2' }
/** Pine as a flat wash, for dimmed fills and hover accents on top of a surface. */
const WASH = { light: '#dceadf', dark: '#294c3e' }

export const WORKBENCH_TOKENS: ThemeTokenOverrides = {
  '--dsw-alias-brand-primary': PINE,
  '--dsw-alias-brand-primary-invert': { light: '#fafbf7', dark: '#102e25' },
  '--dsw-alias-brand-primary-new-colorprimary-new-color': PINE,
  '--dsw-alias-brand-text': PINE,
  '--dsw-alias-button-info-fill': PINE,
  '--dsw-alias-button-info-hover': PINE_HOVER,
  '--dsw-alias-button-primary-dimmed': WASH,
  '--dsw-alias-button-primary-fill': PINE,
  '--dsw-alias-button-primary-hover': PINE_HOVER,
  '--dsw-alias-interactive-bg-hover-accent': WASH,
  '--dsw-alias-link': PINE_HOVER,
  '--dsw-alias-state-business-primary': PINE,
  '--dsw-alias-state-business-tertiary': WASH,
  '--dsw-alias-bg-base': { light: '#f6f7f2', dark: '#18261f' },
  '--dsw-alias-bg-layer-1': { light: '#fcfcf8', dark: '#213229' },
  '--dsw-alias-bg-layer-2': { light: '#eef2eb', dark: '#2c3e34' },
  '--dsw-alias-bg-layer-3': { light: '#e3eae1', dark: '#364c40' },
  '--dsw-alias-label-primary': { light: '#293d32', dark: '#f4edde' },
  '--dsw-alias-label-secondary': { light: '#42594b', dark: '#c0cfc3' },
  '--dsw-alias-label-tertiary': { light: '#53695a', dark: '#a5b8a9' },
  '--dsw-specific-bubble': { light: '#e8efe7', dark: '#354539' },
  '--dsw-specific-bubble-highlight': WASH,
  '--dsw-specific-sidebar-fill': { light: '#e1eae2', dark: '#122f28' },
  '--dsw-specific-sidebar-nav-item-active-accent': { light: '#c6d9cc', dark: '#345b4d' },
}
