// @vitest-environment jsdom
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, inject } from '../src/client'
import { WORKBENCH_TOKENS } from '../src/client/tokens'

interface FakeSlot {
  name: string
  component: ComponentType<{ size?: number }>
}

/** The two services `apply` reads, recording what it asked of them. */
function fakeContext() {
  const slots: FakeSlot[] = []
  const disposers: Array<() => void> = []
  const overrideTokens = vi.fn(() => () => {})
  const context = {
    theme: { overrideTokens },
    slots: {
      inject: (key: string, callback: () => () => void) => {
        expect(typeof key).toBe('string')
        disposers.push(callback())
        return () => {}
      },
      register: (spec: { name: string }, component: FakeSlot['component']) => {
        slots.push({ name: spec.name, component })
        return () => {}
      },
    },
    effect: (fn: () => (() => void) | void) => {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return () => {}
    },
  }
  return { context: context as unknown as ClientContext, slots, disposers, overrideTokens }
}

const markup = (slot: FakeSlot | undefined, props: { size?: number }): string =>
  renderToStaticMarkup(createElement(slot!.component, props))

describe('green workbench client', () => {
  afterEach(() => {
    document.head.replaceChildren()
    document.body.replaceChildren()
  })

  it('asks for nothing beyond the slot seat and the theme registry', () => {
    // A skin that injects a service it does not read is a skin that vanishes
    // from deployments which lack that service.
    expect([...inject]).toEqual(['theme', 'slots'])
  })

  it('claims both sidebar brand occupants', () => {
    const { context, slots } = fakeContext()
    apply(context)
    expect(slots.map(slot => slot.name)).toEqual([
      'sidebar.brand.mark',
      'conversation.hero.brand.mark',
      'sidebar.brand.name',
    ])
  })

  it('registers its token layer under its own package name', () => {
    const { context, overrideTokens } = fakeContext()
    apply(context)
    expect(overrideTokens).toHaveBeenCalledTimes(1)
    expect(overrideTokens).toHaveBeenCalledWith('@huaqiu/dsh-green-workbench', WORKBENCH_TOKENS)
  })

  it('renders no logo in either brand-mark slot', () => {
    const { context, slots } = fakeContext()
    apply(context)
    const sidebar = markup(slots.find(slot => slot.name === 'sidebar.brand.mark'), { size: 18 })
    const hero = markup(slots.find(slot => slot.name === 'conversation.hero.brand.mark'), { size: 34 })
    expect(sidebar).toBe('')
    expect(hero).toBe('')
  })

  it('typesets the product name and its qualifier as one wordmark', () => {
    const { context, slots } = fakeContext()
    apply(context)
    const name = markup(slots.find(slot => slot.name === 'sidebar.brand.name'), {})
    expect(name).toContain('class="hq-workbench-wordmark"')
    expect(name).toContain('<strong>华秋智联</strong>')
    expect(name).toContain('<small>硬件工作台</small>')
  })

  it('brands the landing hero as part of applying the skin', () => {
    document.body.innerHTML = '<div><div><span>探索未至之境</span><span>预览版</span></div></div>'
    const { context } = fakeContext()
    apply(context)
    expect(document.querySelector('[data-hq-workbench-hero-title]')?.textContent).toBe('华秋智联')
    expect(document.querySelector('[data-hq-workbench-hero-subtitle]')?.textContent)
      .toBe('描述你的硬件构想，从器件选型到电路设计，一站完成。')
    expect(document.querySelector<HTMLElement>('[data-hq-workbench-hero-badge]')?.style.display).toBe('none')
  })

  it('installs the surface sheet with the plugin and takes it away again', () => {
    const { context, disposers } = fakeContext()
    apply(context)
    expect(document.head.querySelector('style[data-hq-workbench-surfaces]')).not.toBeNull()

    for (const dispose of disposers.reverse()) dispose()
    expect(document.head.querySelector('style[data-hq-workbench-surfaces]')).toBeNull()
  })
})
