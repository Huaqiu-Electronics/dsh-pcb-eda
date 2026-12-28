import { describe, expect, it } from 'vitest'
import type { ReactElement } from 'react'
import { ABOUT_SECTION_ID, apply } from '../src/client/index.js'
import { AboutSectionIcon } from '../src/client/SectionIcon.js'

interface SlotRegistration {
  readonly name: string
  readonly id?: string
  readonly component?: unknown
}

function fakeContext(): {
  registrations: SlotRegistration[]
  context: Parameters<typeof apply>[0]
} {
  const registrations: SlotRegistration[] = []
  const context = {
    locale: { register: () => undefined, bind: () => (key: string) => key },
    effect: (fn: () => (() => void) | void) => { fn() },
    slots: {
      inject: (_key: string, callback: () => () => void) => callback(),
      register: (spec: SlotRegistration, component?: unknown) => {
        registrations.push({ ...spec, component })
        return () => {}
      },
    },
  }
  return { registrations, context }
}

describe('about settings navigation icon', () => {
  it('registers the Info glyph under the About section id', () => {
    const { registrations, context } = fakeContext()
    apply(context)
    const section = registrations.find(entry => entry.name === 'settings.section')
    const icon = registrations.find(entry => entry.name === 'settings.section.icon')
    expect(section?.id).toBe(ABOUT_SECTION_ID)
    expect(icon?.id).toBe(ABOUT_SECTION_ID)
    expect(icon?.component).toBe(AboutSectionIcon)
  })

  it('draws a 24-unit line-art glyph that inherits the row colour', () => {
    const svg = AboutSectionIcon({ size: 16, active: true }) as ReactElement<Record<string, unknown>>
    expect(svg.type).toBe('svg')
    expect(svg.props).toMatchObject({
      width: 16, height: 16, viewBox: '0 0 24 24',
      fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
    })
    const children = svg.props.children as ReactElement[]
    expect(children.map(child => child.type)).toEqual(['circle', 'path', 'path'])
  })
})
