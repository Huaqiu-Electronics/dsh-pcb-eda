/**
 * 绿油工艺台 — browser half.
 *
 * A skin, not a feature: it claims the brand slots, adds a token layer and one
 * stylesheet, and contributes no behaviour of its own. Everything it needs is
 * a slot seat and the theme registry, so it injects `theme` and `slots` and
 * nothing else — a cosmetic plugin that gates on a service it does not use is
 * a skin that silently disappears when that service is absent. Both mark slots
 * are occupied by an empty component so neither the host's fish nor the HQ
 * mark is rendered.
 *
 * Works alongside `@huaqiu/dsh-ui-theme-huaqiu` (which owns the red HQ palette)
 * and the engineering workbench (which owns the `.ew-*` surfaces this sheet
 * tints). Neither is a dependency: the rules match whatever is on screen, and a
 * missing surface is a rule that matches nothing. The workbench also claims the
 * blank-session hero copy itself, so an HQ theme that claimed it first is taken
 * over rather than copied.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// `renderer` declares the `slots` service itself; `sidebar` and `conversation`
// declare the brand-mark seats this package empties and the name seat it fills.
// Type-only imports — the runtime instances come from the application.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createElement } from 'react'
import { EmptyBrandMark, NO_LOGO_PRIORITY, WorkbenchWordmark } from './WorkbenchBrand'
import { installLandingHeroCopy } from './landingHero'
import { WORKBENCH_TOKENS } from './tokens'
import { installWorkbenchSurfaces } from './workbenchSurfaces'

/**
 * Only the two services this package actually reads. `renderer` and `sidebar`
 * are imported for their slot declarations, not injected: they own the slots
 * being filled, and they are guaranteed present whenever the slot exists.
 */
export const inject = ['theme', 'slots'] as const

/** Install the workbench colours, brand occupants and surface stylesheet. */
export function apply(ctx: ClientContext): void {
  ctx.effect(
    () => ctx.theme.overrideTokens('@huaqiu/dsh-green-workbench', WORKBENCH_TOKENS),
    'green workbench: token layer',
  )
  ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register(
    { name: 'sidebar.brand.mark', priority: NO_LOGO_PRIORITY },
    EmptyBrandMark,
  ))
  ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register(
    { name: 'conversation.hero.brand.mark', priority: NO_LOGO_PRIORITY },
    EmptyBrandMark,
  ))
  ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register(
    { name: 'sidebar.brand.name' },
    () => createElement(WorkbenchWordmark),
  ))
  ctx.effect(installWorkbenchSurfaces, 'green workbench: surface stylesheet')
  ctx.effect(installLandingHeroCopy, 'green workbench: landing hero copy')
}
