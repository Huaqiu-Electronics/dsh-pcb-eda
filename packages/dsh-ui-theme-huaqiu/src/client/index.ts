/** HuaQiu color tokens and HQ brand occupants for a DSH Web client. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { ThemeTokenOverrides } from '@deepseek-ai/dsh-client-ui-theme/client'
import { createElement } from 'react'
import { Copperbean } from './Copperbean'
import { workbenchCss } from './workbenchStyles'
import { HuaqiuBrandMark, HuaqiuBrandName } from './HuaqiuBrand'
import { installLegacyHeroBranding } from './legacyHeroBranding'
import { en, zh, type HuaqiuBrandKey } from './locales'

export const inject = ['theme', 'slots', 'locale']
export const HUAQIU_BRAND_NS = 'brand.huaqiu'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'brand.huaqiu': HuaqiuBrandKey
  }
}

const pine = { light: '#194c3d', dark: '#93cfb0' }
const pineHover = { light: '#28644f', dark: '#b3e2c2' }
const wash = { light: '#d9e7da', dark: '#294c3e' }
export const HUAQIU_TOKENS: ThemeTokenOverrides = {
  '--dsw-alias-brand-primary': pine,
  '--dsw-alias-brand-primary-invert': { light: '#fff8ea', dark: '#102e25' },
  '--dsw-alias-brand-primary-new-colorprimary-new-color': pine,
  '--dsw-alias-brand-text': pine,
  '--dsw-alias-button-info-fill': pine,
  '--dsw-alias-button-info-hover': pineHover,
  '--dsw-alias-button-primary-dimmed': wash,
  '--dsw-alias-button-primary-fill': pine,
  '--dsw-alias-button-primary-hover': pineHover,
  '--dsw-alias-interactive-bg-hover-accent': wash,
  '--dsw-alias-link': pineHover,
  '--dsw-alias-state-business-primary': pine,
  '--dsw-alias-state-business-tertiary': wash,
  '--dsw-alias-bg-base': { light: '#f1eadf', dark: '#18261f' },
  '--dsw-alias-bg-layer-1': { light: '#f8f3ea', dark: '#213229' },
  '--dsw-alias-bg-layer-2': { light: '#eae1d3', dark: '#2c3e34' },
  '--dsw-alias-bg-layer-3': { light: '#e1d7c8', dark: '#364c40' },
  '--dsw-alias-label-primary': { light: '#202d25', dark: '#f4edde' },
  '--dsw-alias-label-secondary': { light: '#48564a', dark: '#c0cfc3' },
  '--dsw-alias-label-tertiary': { light: '#626a5e', dark: '#a5b8a9' },
  '--dsw-specific-bubble': { light: '#e8dfd1', dark: '#354539' },
  '--dsw-specific-bubble-highlight': wash,
  '--dsw-specific-sidebar-fill': { light: '#153f35', dark: '#122f28' },
  '--dsw-specific-sidebar-nav-item-active-accent': { light: '#345f50', dark: '#345b4d' },
}

/** Install HuaQiu colors and brand occupants without altering the host source. */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.theme.overrideTokens('@huaqiu/dsh-ui-theme-huaqiu', HUAQIU_TOKENS), 'huaqiu theme: token override')
  ctx.effect(() => ctx.locale.register(HUAQIU_BRAND_NS, { zh, en }), 'huaqiu theme: brand dictionaries')
  const t = ctx.locale.bind(HUAQIU_BRAND_NS)
  ctx.effect(() => {
    const style = document.createElement('style')
    style.textContent = workbenchCss
    document.head.append(style)
    return () => style.remove()
  }, 'huaqiu workbench surfaces')
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register(
    { name: 'sidebar.footer.action', id: 'huaqiu-copperbean', locale: HUAQIU_BRAND_NS },
    () => createElement(Copperbean, { t }),
  ))
  ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({ name: 'sidebar.brand.mark' }, ({ size }) => createElement(HuaqiuBrandMark, { size })))
  ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({ name: 'sidebar.brand.name' }, () => createElement(HuaqiuBrandName, { label: t('name') })))
  ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register({ name: 'conversation.hero.brand.mark' }, ({ size, className }) => createElement(HuaqiuBrandMark, { className, size })))
  ctx.effect(() => installLegacyHeroBranding(() => t('slogan')), 'huaqiu theme: legacy hero branding')
}
