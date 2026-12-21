/**
 * Landing-page copy for the blank-session hero.
 *
 * The host renders its own headline, preview badge and composer. There is no
 * slot for the headline text or the line under it, so a skin reaches them the
 * same way the HQ theme does: a tagged DOM pass plus a MutationObserver for
 * heroes mounted after activation. The badge is hidden rather than rewritten.
 * Nothing here is written back to the host source, and every node we touch is
 * restored when the plugin unloads.
 */

/** Copy shown on the workbench landing page. The host's preview badge is hidden, not rewritten. */
export const HERO_COPY = {
  title: '华秋智联',
  subtitle: '描述你的硬件构想，从器件选型到电路设计，一站完成。',
} as const

/** Host headlines accepted as the hero title. The last two cover the case where the HQ theme claimed it first. */
const HERO_TITLES = new Set([
  '探索未至之境',
  'Into the Unknown',
  '电子设计智能体平台',
  'Electronic Design Agent Platform',
])
const PREVIEW_BADGES = new Set(['预览版', 'Preview'])

const TITLE = 'data-hq-workbench-hero-title'
const TITLE_ORIGINAL = 'data-hq-workbench-hero-title-original'
const BADGE = 'data-hq-workbench-hero-badge'
const BADGE_DISPLAY = 'data-hq-workbench-hero-badge-display'
const SUBTITLE = 'data-hq-workbench-hero-subtitle'

/** Markers used by `@huaqiu/dsh-ui-theme-huaqiu`; drop them once we own the copy. */
const HQ_TITLE = 'data-huaqiu-hero-title'
const HQ_TITLE_ORIGINAL = 'data-huaqiu-hero-title-original'
const HQ_BADGE = 'data-huaqiu-hero-badge'
const HQ_BADGE_DISPLAY = 'data-huaqiu-hero-badge-display'

/** Only leaf spans carry copy; container spans hold elements and must be skipped. */
function leafText(node: Element): string | undefined {
  return node.childElementCount === 0 ? node.textContent?.trim() : undefined
}

/** Find the preview badge in the title's own headline row. */
function findBadge(title: HTMLElement): HTMLSpanElement | undefined {
  const group = title.parentElement
  const scope = group?.parentElement ?? group
  if (scope === null || scope === undefined) return undefined
  return [...scope.querySelectorAll('span')].find(node =>
    PREVIEW_BADGES.has(leafText(node) ?? '')
    || node.hasAttribute(BADGE)
    || node.hasAttribute(HQ_BADGE),
  )
}

/** Write the title and badge, remembering what the host had there. */
function claimCopy(title: HTMLElement, badge: HTMLSpanElement | undefined): void {
  if (!title.hasAttribute(TITLE)) {
    title.setAttribute(TITLE_ORIGINAL, title.textContent ?? '')
    title.setAttribute(TITLE, '')
  }
  if (title.textContent !== HERO_COPY.title) title.textContent = HERO_COPY.title
  // Without this the HQ theme's observer would keep restoring its own slogan.
  for (const marker of [HQ_TITLE, HQ_TITLE_ORIGINAL]) title.removeAttribute(marker)

  if (badge === undefined) return
  if (!badge.hasAttribute(BADGE)) {
    badge.setAttribute(BADGE_DISPLAY, badge.style.display)
    badge.setAttribute(BADGE, '')
  }
  // There is no preview badge on this landing page, whatever the host rendered.
  badge.style.display = 'none'
  for (const marker of [HQ_BADGE, HQ_BADGE_DISPLAY]) badge.removeAttribute(marker)
}

/** Insert the subtitle directly under the headline, once and in place. */
function ensureSubtitle(title: HTMLElement): void {
  const existing = document.querySelector(`[${SUBTITLE}]`)
  if (existing !== null) {
    if (existing.textContent !== HERO_COPY.subtitle) existing.textContent = HERO_COPY.subtitle
    return
  }
  const group = title.parentElement
  const headline = group?.parentElement ?? group
  const host = headline?.parentElement ?? headline
  if (host === null || host === undefined) return

  const subtitle = document.createElement('div')
  subtitle.setAttribute(SUBTITLE, '')
  subtitle.textContent = HERO_COPY.subtitle
  host.insertBefore(subtitle, headline?.nextSibling ?? null)
}

function applyHeroCopy(): void {
  for (const title of document.querySelectorAll<HTMLElement>('span')) {
    const text = leafText(title)
    if (HERO_TITLES.has(text ?? '') || title.hasAttribute(TITLE) || title.hasAttribute(HQ_TITLE)) {
      claimCopy(title, findBadge(title))
      ensureSubtitle(title)
    }
  }
}

function restoreHeroCopy(): void {
  for (const title of document.querySelectorAll<HTMLElement>(`span[${TITLE}]`)) {
    title.textContent = title.getAttribute(TITLE_ORIGINAL) ?? ''
    title.removeAttribute(TITLE)
    title.removeAttribute(TITLE_ORIGINAL)
  }
  for (const badge of document.querySelectorAll<HTMLElement>(`span[${BADGE}]`)) {
    badge.style.display = badge.getAttribute(BADGE_DISPLAY) ?? ''
    badge.removeAttribute(BADGE)
    badge.removeAttribute(BADGE_DISPLAY)
  }
  for (const subtitle of document.querySelectorAll(`[${SUBTITLE}]`)) subtitle.remove()
}

/**
 * Brand the blank-session hero for as long as the skin is mounted.
 * @returns disposer restoring every touched node to its host copy.
 */
export function installLandingHeroCopy(): () => void {
  applyHeroCopy()
  const observer = new MutationObserver(() => { applyHeroCopy() })
  observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true })
  return () => {
    observer.disconnect()
    restoreHeroCopy()
  }
}
