/**
 * The order page as a DSH tab.
 *
 * Order pages now open in DSH's built-in `browser` tab (`setOrderPageOpener` in
 * `index.ts`), so PCB and PCBA orders share the same Browser experience from the
 * first step through the SMT portal. This legacy `hardware-order` tab body is
 * kept registered only so a session restoring an older order tab still renders;
 * new orders never target it.
 *
 * @module
 */
import { createElement, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { orderReference } from '../../../hardware-artifacts/src/order-links.js'
import { messageOf, resolveOrderUrl } from './transport.js'
import { COPY, HARDWARE_UI_NS } from './copy.js'
import { C, MONO } from './theme.js'

/** Tab kind `openTab` names for an order page. */
export const ORDER_TAB_KIND = 'hardware-order'
/** Implementation identity of the order tab body. */
export const ORDER_TAB_ID = '@huaqiu/dsh-hardware-ui/order'

/** The slice of tab info this body reads. */
interface TabInfo {
  readonly tab: {
    readonly id: string
    readonly navigation: {
      readonly params?: Readonly<Record<string, unknown>>
      readonly revision?: number
    }
  }
}

export interface OrderTabProps {
  /** Standard kit hook supplied by the pane tab seat. */
  readonly useTabInfo?: () => TabInfo
  /** Direct URL, used by tests and by a tab seeded without navigation params. */
  readonly url?: string
}

const BAR: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10, padding: '0 10px', height: 34,
  borderBottom: `1px solid ${C.borderSoft}`, background: C.base, flex: '0 0 auto',
}
const LABEL: CSSProperties = { fontSize: 11.5, fontWeight: 600, color: C.text }
const ADDRESS: CSSProperties = {
  flex: 1, minWidth: 0, fontFamily: MONO, fontSize: 10.5, color: C.text3,
  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
}
const LINK: CSSProperties = {
  fontSize: 10.5, color: C.accent, textDecoration: 'none', flex: '0 0 auto',
}

/** The order id, which is the only part of the URL that is safe to show. */
function orderLabel(url: string): string {
  try {
    const id = new URL(url).searchParams.get('id')
    return id === null ? COPY.order.tabTitle : COPY.order.tabOrder(id)
  } catch {
    return COPY.order.tabTitle
  }
}

/**
 * One order page: a slim header plus the page itself.
 * @param props - tab info from the seat, or a direct URL.
 * @returns the framed order page.
 */
export function OrderTabBody(props: OrderTabProps): ReactNode {
  const navigation = props.useTabInfo?.().tab.navigation
  const params = navigation?.params
  const fromParams = typeof params?.url === 'string' ? params.url : undefined
  const url = fromParams ?? props.url
  const [page, setPage] = useState<{ source: string; revision?: number; target?: string; error?: string }>()
  useEffect(() => {
    if (!url) return
    let active = true
    const revision = navigation?.revision
    void resolveOrderUrl(url).then(
      target => { if (active) setPage({ source: url, revision, target }) },
      error => { if (active) setPage({ source: url, revision, error: messageOf(error) }) },
    )
    return () => { active = false }
  }, [url, navigation?.revision])
  if (url === undefined || url === '') {
    return createElement('div', { style: { padding: 16, color: C.text3, fontSize: 12 } }, COPY.order.tabMissing)
  }
  if (page?.source !== url || page.revision !== navigation?.revision) return null
  if (!page.target) return createElement('div', { role: 'alert' }, page.error)
  return createElement(
    'div',
    { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } },
    createElement(
      'div',
      { style: BAR },
      createElement('span', { style: LABEL }, COPY.order.tabTitle),
      createElement('span', { style: ADDRESS, title: COPY.order.tabAddressHint }, orderLabel(url)),
      createElement('a', {
        href: orderReference(url), target: '_blank', rel: 'noreferrer', style: LINK,
      }, COPY.order.openInSystemBrowser),
    ),
    createElement('iframe', {
      src: page.target,
      title: COPY.order.tabTitle,
      // A payment page needs scripts, forms, popups and downloads; the framed
      // origin is hqpcb.com and this app is localhost, so same-origin access
      // stays impossible across the boundary.
      sandbox: 'allow-scripts allow-forms allow-same-origin allow-popups allow-downloads allow-modals',
      referrerPolicy: 'no-referrer',
      style: { flex: '1 1 auto', width: '100%', border: 0, background: '#fff' },
    }),
  )
}

/** Registration face for the order tab body. */
export function orderTabRegistration(): {
  readonly name: string
  readonly key: string
  readonly locale: string
  readonly inject: () => Record<string, never>
} {
  return { name: 'sidebar.right.pane.tab', key: ORDER_TAB_ID, locale: HARDWARE_UI_NS, inject: () => ({}) }
}
