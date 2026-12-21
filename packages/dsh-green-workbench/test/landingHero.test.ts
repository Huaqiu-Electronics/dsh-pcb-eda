// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { HERO_COPY, installLandingHeroCopy } from '../src/client/landingHero'

const TITLE = '[data-hq-workbench-hero-title]'
const BADGE = '[data-hq-workbench-hero-badge]'
const SUBTITLE = '[data-hq-workbench-hero-subtitle]'

const disposers: Array<() => void> = []
const install = (): void => { disposers.push(installLandingHeroCopy()) }

/** Mirror the host's headline row: headline > titleGroup > title + badge. */
function stockHero(): void {
  document.body.innerHTML = `
    <div class="stack">
      <div class="headline">
        <span class="fish"></span>
        <span class="titleGroup"><span>探索未至之境</span><span>预览版</span></span>
      </div>
      <div class="body"></div>
    </div>`
}

describe('landing hero copy', () => {
  afterEach(() => {
    for (const dispose of disposers.reverse()) dispose()
    disposers.length = 0
    document.body.replaceChildren()
  })

  it('uses the workbench copy verbatim', () => {
    expect(HERO_COPY).toEqual({
      title: '华秋智联',
      subtitle: '描述你的硬件构想，从器件选型到电路设计，一站完成。',
    })
  })

  it('brands the stock hero and restores it on disposal', () => {
    stockHero()
    const stack = document.querySelector('.stack')
    const headline = document.querySelector('.headline')
    install()

    const title = document.querySelector(TITLE)
    const badge = document.querySelector<HTMLElement>(BADGE)
    const subtitle = document.querySelector(SUBTITLE)
    expect(title?.textContent).toBe('华秋智联')
    expect(badge?.textContent).toBe('预览版')
    expect(badge?.style.display).toBe('none')
    expect(subtitle?.textContent).toBe(HERO_COPY.subtitle)
    expect(subtitle?.parentElement).toBe(stack)
    expect(subtitle?.previousElementSibling).toBe(headline)

    for (const dispose of disposers.reverse()) dispose()
    disposers.length = 0

    expect(document.querySelector('.titleGroup')?.textContent).toBe('探索未至之境预览版')
    expect(document.querySelector(TITLE)).toBeNull()
    expect(document.querySelector(BADGE)).toBeNull()
    expect(document.querySelector(SUBTITLE)).toBeNull()
  })

  it('takes over a hero already claimed by the HQ theme', () => {
    document.body.innerHTML = `
      <div><div>
        <span data-huaqiu-hero-title data-huaqiu-hero-title-original="探索未至之境">电子设计智能体平台</span>
        <span data-huaqiu-hero-badge data-huaqiu-hero-badge-display="none" style="display: none">预览版</span>
      </div></div>`
    install()

    expect(document.querySelector(TITLE)?.textContent).toBe('华秋智联')
    expect(document.querySelector<HTMLElement>(BADGE)?.style.display).toBe('none')
    expect(document.querySelector('[data-huaqiu-hero-title]')).toBeNull()
    expect(document.querySelector('[data-huaqiu-hero-badge]')).toBeNull()
    expect(document.querySelector(SUBTITLE)).not.toBeNull()

    for (const dispose of disposers.reverse()) dispose()
    disposers.length = 0

    expect(document.querySelectorAll('span')[0]?.textContent).toBe('电子设计智能体平台')
    expect(document.querySelectorAll('span')[1]?.style.display).toBe('none')
  })

  it('brands a hero mounted after installation without duplicating the subtitle', async () => {
    install()
    document.body.innerHTML = '<div><div><span>Into the Unknown</span><span>Preview</span></div></div>'
    await Promise.resolve()

    expect(document.querySelector(TITLE)?.textContent).toBe('华秋智联')
    expect(document.querySelector<HTMLElement>(BADGE)?.style.display).toBe('none')
    expect(document.querySelectorAll(SUBTITLE)).toHaveLength(1)

    document.body.append(document.createTextNode('later mutation'))
    await Promise.resolve()
    expect(document.querySelectorAll(SUBTITLE)).toHaveLength(1)
  })
})
