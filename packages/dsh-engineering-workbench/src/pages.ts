import type { CopyKey } from './i18n'

// Reuse the original tab identity for Design so saved desktop layouts still resolve.
const baseId = '@huaqiu/dsh-engineering-workbench'
const baseKind = 'huaqiu-engineering-workbench'

export const pages = {
  design: { title: 'common.circuitDesign', id: baseId, kind: baseKind },
  mechanical: { title: 'mech.mechanicalDesign', id: baseId + '/mechanical', kind: baseKind + '-mechanical' },
  review: { title: 'common.review', id: baseId + '/review', kind: baseKind + '-review' },
  manufacture: { title: 'common.manufacture', id: baseId + '/manufacture', kind: baseKind + '-manufacture' },
  // Read-only view of the account's Huaqiu orders; it needs no project open.
  orders: { title: 'common.orders', id: baseId + '/orders', kind: baseKind + '-orders' },
  // 3D printing / CNC order configurator opened from the Mech tab toolbar.
  mechOrder: { title: 'mechOrder.tabTitle', id: baseId + '/mech-order', kind: baseKind + '-mech-order' },
  // Embedded HQDFM window. Registered only on a desktop host that can embed a
  // native window, so on every other host this page is never reachable.
  dfm: { title: 'dfm.tabTitle', id: baseId + '/dfm', kind: baseKind + '-dfm' },
} as const
export type View = keyof typeof pages
export const views = Object.keys(pages) as View[]
