// Reuse the original tab identity for Design so saved desktop layouts still resolve.
const baseId = '@huaqiu/dsh-engineering-workbench'
const baseKind = 'huaqiu-engineering-workbench'

export const pages = {
  design: { title: '电路设计', id: baseId, kind: baseKind },
  mechanical: { title: '结构设计', id: baseId + '/mechanical', kind: baseKind + '-mechanical' },
  review: { title: '评审', id: baseId + '/review', kind: baseKind + '-review' },
  manufacture: { title: '制造', id: baseId + '/manufacture', kind: baseKind + '-manufacture' },
  // Read-only view of the account's Huaqiu orders; it needs no project open.
  orders: { title: '订单', id: baseId + '/orders', kind: baseKind + '-orders' },
} as const
export type View = keyof typeof pages
export const views = Object.keys(pages) as View[]
