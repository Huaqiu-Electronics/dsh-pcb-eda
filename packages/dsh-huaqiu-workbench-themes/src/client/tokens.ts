import type { ThemeTokenOverrides } from '@deepseek-ai/dsh-client-ui-theme/client'

const primary = { light: '#617c90', dark: '#a4c5ff' }
const hover = { light: '#4d6070', dark: '#c4dcff' }
const wash = { light: '#e3e9ee', dark: '#304664' }
const surface = { light: '#fbfaf7', dark: '#283245' }
const muted = { light: '#66737e', dark: '#a9c0e5' }

export const WORKBENCH_TOKENS: ThemeTokenOverrides = {
  '--dsw-alias-brand-primary': primary,
  '--dsw-alias-brand-primary-invert': { light: '#ffffff', dark: '#101a29' },
  '--dsw-alias-brand-primary-new-colorprimary-new-color': primary,
  '--dsw-alias-brand-text': primary,
  '--dsw-alias-button-info-fill': primary,
  '--dsw-alias-button-info-hover': hover,
  '--dsw-alias-button-primary-dimmed': wash,
  '--dsw-alias-button-primary-fill': primary,
  '--dsw-alias-button-primary-hover': hover,
  '--dsw-alias-button-elevated-fill': surface,
  '--dsw-alias-button-floating-hover': wash,
  '--dsw-alias-interactive-bg-hover-accent': wash,
  '--dsw-alias-interactive-bg-hover': { light: '#e4e5e3', dark: '#364257' },
  '--dsw-alias-interactive-bg-active': wash,
  '--dsw-alias-link': hover,
  '--dsw-alias-state-business-primary': primary,
  '--dsw-alias-state-business-tertiary': wash,
  '--dsw-alias-bg-base': { light: '#f4f3ef', dark: '#101a29' },
  '--dsw-alias-bg-layer-1': surface,
  '--dsw-alias-bg-layer-2': { light: '#eeece6', dark: '#303b50' },
  '--dsw-alias-bg-layer-3': { light: '#e6e4df', dark: '#3b465b' },
  '--dsw-alias-bg-overlay': surface,
  '--dsw-alias-border-l1': { light: '#e0ded9', dark: '#394357' },
  '--dsw-alias-border-l2': { light: '#d3d5d5', dark: '#49556b' },
  '--dsw-alias-border-l3': { light: '#c8d0d5', dark: '#59677e' },
  '--dsw-alias-label-primary': { light: '#2e3a45', dark: '#eef6ff' },
  '--dsw-alias-label-secondary': { light: '#4d6070', dark: '#d1dcf1' },
  '--dsw-alias-label-tertiary': muted,
  '--dsw-alias-label-caption': muted,
  '--dsw-specific-input-major': { light: '#f8f7f4', dark: '#2d334a' },
  '--dsw-specific-bubble': { light: '#e6ebee', dark: '#354665' },
  '--dsw-specific-bubble-highlight': wash,
  '--dsw-specific-sidebar-fill': { light: '#ece8e1', dark: '#2d333e' },
  '--dsw-specific-sidebar-nav-item-active-accent': wash,
}
