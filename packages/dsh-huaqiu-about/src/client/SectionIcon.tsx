/**
 * Settings navigation glyph for the About section.
 *
 * `settings.section.icon` is keyed by the section id, so the Info circle draws
 * only on this plugin's row. Line art follows the prototype
 * (`docs/prototype/ee_studio_settings_icon_prototype.html`): a 24-unit Lucide
 * glyph at 1.8 stroke, inheriting the nav row's `currentColor`.
 */
import { createElement, type ReactElement } from 'react'

export interface AboutSectionIconProps {
  /** Requested square edge in pixels. */
  readonly size?: number
  /** Whether the About section is the selected one. */
  readonly active?: boolean
}

export function AboutSectionIcon(props: AboutSectionIconProps): ReactElement {
  const size = props.size ?? 16
  return createElement(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg', width: size, height: size, viewBox: '0 0 24 24',
      fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
      strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      style: { display: 'block', flex: '0 0 auto' },
    },
    createElement('circle', { key: 'ring', cx: 12, cy: 12, r: 10 }),
    createElement('path', { key: 'stem', d: 'M12 16v-4' }),
    createElement('path', { key: 'dot', d: 'M12 8h.01' }),
  )
}
