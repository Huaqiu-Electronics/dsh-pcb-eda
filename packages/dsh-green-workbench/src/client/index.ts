/**
 * 绿油工艺台 — browser half.
 *
 * A skin, not a feature: it claims the two brand occupants, adds a token layer
 * and one stylesheet, and contributes no behaviour of its own. Everything it
 * needs is a slot seat and the theme registry, so it injects `theme` and
 * `slots` and nothing else — a cosmetic plugin that gates on a service it does
 * not use is a skin that silently disappears when that service is absent.
 *
 * Works alongside `@huaqiu/dsh-ui-theme-huaqiu` (which owns the red HQ palette
 * and the hero copy) and the engineering workbench (which owns the `.ew-*`
 * surfaces this sheet tints). Neither is a dependency: the rules match whatever
 * is on screen, and a missing surface is a rule that matches nothing.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// `renderer` declares the `slots` service itself; `sidebar` declares the two
// brand slots this package fills. Both are type-only imports — the runtime
// instances come from the application.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { createElement } from 'react'
import { HuaqiuBrandMark, WorkbenchWordmark } from './WorkbenchBrand'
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
    { name: 'sidebar.brand.mark' },
    ({ size }) => createElement(HuaqiuBrandMark, { size }),
  ))
  ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register(
    { name: 'sidebar.brand.name' },
    () => createElement(WorkbenchWordmark),
  ))
  ctx.effect(installWorkbenchSurfaces, 'green workbench: surface stylesheet')
}
