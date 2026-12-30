/**
 * Settings navigation glyph for the ChatGPT plan section.
 *
 * `settings.section.icon` is keyed by the section id, so this spark draws only
 * on this plugin's row. A 24-unit line-art glyph at 1.8 stroke inheriting the
 * nav row's `currentColor`, matching the other settings icons.
 */
import { createElement, type ReactElement } from 'react'

export interface ChatgptPlanSectionIconProps {
  /** Requested square edge in pixels. */
  readonly size?: number
  /** Whether the section is the selected one. */
  readonly active?: boolean
}

/** Settings nav glyph: a four-point spark with a smaller companion spark. */
export function ChatgptPlanSectionIcon(props: ChatgptPlanSectionIconProps): ReactElement {
  const size = props.size ?? 16
  return createElement(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg', width: size, height: size, viewBox: '0 0 24 24',
      fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
      strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      style: { display: 'block', flex: '0 0 auto' },
    },
    createElement('path', {
      key: 'spark',
      d: 'M11 3.5l1.8 5.2 5.2 1.8-5.2 1.8L11 17.5l-1.8-5.2L4 10.5l5.2-1.8z',
    }),
    createElement('path', {
      key: 'companion',
      d: 'M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z',
    }),
  )
}
