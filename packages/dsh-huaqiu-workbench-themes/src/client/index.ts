import type { Context as ClientContext } from '@deepseek-ai/cordis'
// `renderer` declares the `slots` service itself; `sidebar` and `conversation`
// declare the brand-mark seats this package empties and the name seat it fills.
// Type-only imports — the runtime instances come from the application.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createElement } from 'react'
import { EmptyBrandMark, BRAND_PRIORITY, WorkbenchMark, WorkbenchWordmark } from './WorkbenchBrand'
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
    () => ctx.theme.overrideTokens('@huaqiu/dsh-huaqiu-workbench-themes', WORKBENCH_TOKENS),
    'Huaqiu workbench: token layer',
  )
  ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register(
    { name: 'sidebar.brand.mark', priority: BRAND_PRIORITY },
    WorkbenchMark,
  ))
  ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register(
    { name: 'conversation.hero.brand.mark', priority: BRAND_PRIORITY },
    EmptyBrandMark,
  ))
  ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register(
    { name: 'sidebar.brand.name', priority: BRAND_PRIORITY },
    () => createElement(WorkbenchWordmark),
  ))
  ctx.effect(installWorkbenchSurfaces, 'Huaqiu workbench: surface stylesheet')
  ctx.effect(installLandingHeroCopy, 'Huaqiu workbench: landing hero copy')
}
