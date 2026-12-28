/**
 * Settings navigation glyphs contributed by this plugin.
 *
 * `settings.section.icon` is a list slot keyed by the settings section id, so
 * each registration draws only on the row it names and an unmatched id never
 * renders. Line art follows the prototype
 * (`docs/prototype/ee_studio_settings_icon_prototype.html`): 24-unit Lucide
 * glyphs at 1.8 stroke, inheriting the nav row's `currentColor`.
 */
import { createElement, type ReactElement, type ReactNode } from 'react'

/** Props the settings shell hands every `settings.section.icon` contribution. */
export interface SettingsNavIconProps {
  /** Requested square edge in pixels. */
  readonly size?: number
  /** Whether the icon's section is the selected one. */
  readonly active?: boolean
}

const STROKE = {
  fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
  strokeLinecap: 'round', strokeLinejoin: 'round',
} as const

function glyph(size: number, children: readonly ReactNode[]): ReactElement {
  return createElement(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg', width: size, height: size, viewBox: '0 0 24 24',
      'aria-hidden': true, style: { display: 'block', flex: '0 0 auto' },
      ...STROKE,
    },
    ...children,
  )
}

/** Hardware Engineering: the prototype's `Cpu` glyph. */
export function HardwareSettingsIcon(props: SettingsNavIconProps): ReactElement {
  return glyph(props.size ?? 16, [
    createElement('rect', { key: 'die', x: 4, y: 4, width: 16, height: 16, rx: 2 }),
    createElement('rect', { key: 'core', x: 9, y: 9, width: 6, height: 6, rx: 1 }),
    createElement('path', { key: 'pins', d: 'M9 2v2M15 2v2M9 20v2M15 20v2M2 9h2M2 15h2M20 9h2M20 15h2' }),
  ])
}
