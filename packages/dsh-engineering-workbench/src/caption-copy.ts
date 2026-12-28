/**
 * Caption-menu copy (zh / en).
 *
 * Same balance rule as the sibling packages: `ZH as const` defines the key set,
 * `EN: Record<CaptionKey, string>` makes a missing English string a compile
 * error, and zh is the runtime fallback. The desktop resolves its own caption
 * strings from `document.documentElement.lang`, so we read the same attribute.
 */
export const ZH = {
  design: '设计',
  review: '评审',
  dfm: 'DFM',
  manufacture: '制造',
  orders: '订单',
  circuitDesign: '电路设计',
  mechanicalDesign: '结构设计',
  openPage: '打开{title}页面',
  needSession: '请先打开会话',
} as const

export type CaptionKey = keyof typeof ZH

export const EN: Record<CaptionKey, string> = {
  design: 'Design',
  review: 'Review',
  dfm: 'DFM',
  manufacture: 'Manufacture',
  orders: 'Orders',
  circuitDesign: 'Circuit Design',
  mechanicalDesign: 'Mech',
  openPage: 'Open {title}',
  needSession: 'Open a session first',
}

export type CaptionCopy = (key: CaptionKey, params?: Record<string, string>) => string

/** `en*` → English; anything else falls back to zh, matching the desktop. */
export function captionCopyFor(lang: string | undefined): CaptionCopy {
  const pack: Record<CaptionKey, string> = lang?.toLowerCase().startsWith('en') ? EN : ZH
  return (key, params) => {
    let text: string = pack[key]
    if (params) {
      for (const name of Object.keys(params)) text = text.split(`{${name}}`).join(params[name]!)
    }
    return text
  }
}
