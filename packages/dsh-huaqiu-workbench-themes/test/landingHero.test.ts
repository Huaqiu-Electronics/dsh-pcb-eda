// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { HERO_COPY, installLandingHeroCopy } from '../src/client/landingHero'

const TITLE = '[data-hq-workbench-hero-title]'
const BADGE = '[data-hq-workbench-hero-badge]'
let dispose: (() => void) | undefined

afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.replaceChildren()
})

function mountHero(title: string, badge: string) {
  document.body.innerHTML = `
    <div class="host_headline">
      <span class="host_titleGroup"><span>${title}</span><span class="host_previewBadge">${badge}</span></span>
    </div>
    <span class="message">${title}</span>`
}

describe('landing hero copy', () => {
  it('brands only the headline, keeps the preview visible and restores the original on disposal', () => {
    mountHero('探索未至之境', '预览版')
    dispose = installLandingHeroCopy()
    expect(document.querySelector(TITLE)?.textContent).toBe('让硬件创新更简单')
    expect(document.querySelector(BADGE)?.textContent).toBe('预览版')
    expect(document.querySelector<HTMLElement>(BADGE)?.style.display).toBe('')
    expect(document.querySelector('.message')?.textContent).toBe('探索未至之境')
    dispose()
    dispose = undefined
    expect(document.querySelector('.host_titleGroup')?.textContent).toBe('探索未至之境预览版')
    expect(document.querySelector(TITLE)).toBeNull()
    expect(document.querySelector(BADGE)).toBeNull()
  })

  it('handles a late mount and a host language change without duplicating the title', async () => {
    dispose = installLandingHeroCopy()
    mountHero('Into the Unknown', 'Preview')
    await Promise.resolve()
    expect(document.querySelector(TITLE)?.textContent).toBe(HERO_COPY.title)
    expect(document.querySelector(BADGE)?.textContent).toBe('Preview')
    document.querySelector(TITLE)!.textContent = '探索未至之境'
    await Promise.resolve()
    expect(document.querySelectorAll(TITLE)).toHaveLength(1)
    expect(document.querySelector(TITLE)?.textContent).toBe(HERO_COPY.title)
    dispose()
    dispose = undefined
    expect(document.querySelector('.host_titleGroup')?.textContent).toBe('探索未至之境Preview')
  })
})
