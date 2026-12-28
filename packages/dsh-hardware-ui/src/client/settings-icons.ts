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

/**
 * Xiaoqiu: the prototype's `Cat` glyph.
 *
 * The Xiaoqiu settings section (`id: xiaoqiu`) is owned by the externally
 * maintained `@huaqiu/dsh-xiaoqiu` package, which contributes no navigation
 * icon of its own, so the product UI half fills that keyed icon seat.
 */
export function XiaoqiuSettingsIcon(props: SettingsNavIconProps): ReactElement {
  return glyph(props.size ?? 16, [
    createElement('path', {
      key: 'head',
      d: 'M12 5c.67 0 1.35.09 2 .26 1.78-2 5.03-2.84 6.42-2.26 1.4.58-.42 7-.42 7 .57 1.07 1 2.24 1 3.44C21 17.9 16.97 21 12 21s-9-3-9-7.56c0-1.25.5-2.4 1-3.44 0 0-1.89-6.42-.5-7 1.39-.58 4.72.23 6.5 2.23A9.04 9.04 0 0 1 12 5Z',
    }),
    createElement('path', { key: 'eyes', d: 'M8 14v.5M16 14v.5' }),
    createElement('path', { key: 'nose', d: 'M11.25 16.25h1.5L12 17l-.75-.75Z' }),
  ])
}
