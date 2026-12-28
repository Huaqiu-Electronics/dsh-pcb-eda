export const HERO_COPY = { title: '让硬件创新更简单' } as const

const headlines = new Set([
  '探索未至之境',
  'Into the Unknown',
  '电子设计智能体平台',
  'Electronic Design Agent Platform',
])
const TITLE = 'data-hq-workbench-hero-title'
const BADGE = 'data-hq-workbench-hero-badge'

// The host exposes a mark slot but owns the headline and preview badge.
// Restrict copy changes to the headline so messages with identical text survive.
export function installLandingHeroCopy(): () => void {
  const originals = new Map<HTMLElement, string>()
  function update() {
    for (const group of document.querySelectorAll('[class*="_titleGroup"]')) {
      const title = group.querySelector<HTMLElement>(':scope > span:first-child')
      const badge = group.querySelector<HTMLElement>(':scope > [class*="_previewBadge"]')
      if (!title || !badge) continue
      const text = title.textContent ?? ''
      if (headlines.has(text) || title.hasAttribute('data-huaqiu-hero-title')) {
        originals.set(title, text)
        title.removeAttribute('data-huaqiu-hero-title')
        title.removeAttribute('data-huaqiu-hero-title-original')
        title.setAttribute(TITLE, '')
        badge.setAttribute(BADGE, '')
        if (text !== HERO_COPY.title) title.textContent = HERO_COPY.title
      }
    }
    for (const title of originals.keys()) {
      if (!title.isConnected) originals.delete(title)
    }
  }
  update()
  const observer = new MutationObserver(update)
  observer.observe(document.body, { childList: true, characterData: true, subtree: true })
  return () => {
    observer.disconnect()
    for (const [title, original] of originals) {
      if (title.textContent === HERO_COPY.title) title.textContent = original
      title.removeAttribute(TITLE)
      title.parentElement?.querySelector(`[${BADGE}]`)?.removeAttribute(BADGE)
    }
  }
}
