// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { HERO_COPY, installLandingHeroCopy } from '../src/client/landingHero'

const TITLE = '[data-hq-workbench-hero-title]'
const BADGE = '[data-hq-workbench-hero-badge]'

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
    expect(HERO_COPY).toEqual({ title: '让硬件创新更简单' })
  })

  it('brands the stock hero and restores it on disposal', () => {
    stockHero()
    install()

    const title = document.querySelector(TITLE)
    const badge = document.querySelector<HTMLElement>(BADGE)
    expect(title?.textContent).toBe(HERO_COPY.title)
    expect(badge?.textContent).toBe('预览版')
    expect(badge?.style.display).toBe('none')
    // No line is inserted under the headline: the slogan is the title itself.
    expect(document.querySelector('[data-hq-workbench-hero-subtitle]')).toBeNull()

    for (const dispose of disposers.reverse()) dispose()
    disposers.length = 0

    expect(document.querySelector('.titleGroup')?.textContent).toBe('探索未至之境预览版')
    expect(document.querySelector(TITLE)).toBeNull()
    expect(document.querySelector(BADGE)).toBeNull()
  })

  it('takes over a hero already claimed by the HQ theme', () => {
    document.body.innerHTML = `
      <div><div>
        <span data-huaqiu-hero-title data-huaqiu-hero-title-original="探索未至之境">电子设计智能体平台</span>
        <span data-huaqiu-hero-badge data-huaqiu-hero-badge-display="none" style="display: none">预览版</span>
      </div></div>`
    install()

    expect(document.querySelector(TITLE)?.textContent).toBe(HERO_COPY.title)
    expect(document.querySelector<HTMLElement>(BADGE)?.style.display).toBe('none')
    expect(document.querySelector('[data-huaqiu-hero-title]')).toBeNull()
    expect(document.querySelector('[data-huaqiu-hero-badge]')).toBeNull()

    for (const dispose of disposers.reverse()) dispose()
    disposers.length = 0

    expect(document.querySelectorAll('span')[0]?.textContent).toBe('电子设计智能体平台')
    expect(document.querySelectorAll('span')[1]?.style.display).toBe('none')
  })

  it('brands a hero mounted after installation without duplicating the title', async () => {
    install()
    document.body.innerHTML = '<div><div><span>Into the Unknown</span><span>Preview</span></div></div>'
    await Promise.resolve()

    expect(document.querySelector(TITLE)?.textContent).toBe(HERO_COPY.title)
    expect(document.querySelector<HTMLElement>(BADGE)?.style.display).toBe('none')
    expect(document.querySelectorAll(TITLE)).toHaveLength(1)

    document.body.append(document.createTextNode('later mutation'))
    await Promise.resolve()
    expect(document.querySelectorAll(TITLE)).toHaveLength(1)
    expect(document.querySelector('[data-hq-workbench-hero-subtitle]')).toBeNull()
  })
})
