/**
 * The read-only Huaqiu order contract.
 *
 * Four independent Huaqiu services (PCB, PCBA, 3D printing, CNC machining) answer
 * with their own models, so the workbench shows one shape and keeps each provider's
 * own vocabulary inside it: the raw identifier, the raw status value and a
 * provider-specific `details` record survive the trip, and nothing here invents
 * a lifecycle a provider did not state.
 *
 * This module is imported by both halves of the package, so it must stay
 * type-only: no Node import may appear here (the browser bundle inlines it).
 *
 * @module
 */

/** The four manufacturing services the account can hold orders with. */
export type HuaqiuOrderCategory = 'pcb' | 'pcba' | '3d-print' | 'cnc'

/** Every category, in the order the filter strip shows them. */
export const ORDER_CATEGORIES: readonly HuaqiuOrderCategory[] = Object.freeze(['pcb', 'pcba', '3d-print', 'cnc'])

/** Short labels for the filter strip and the card's category chip. */
export const ORDER_CATEGORY_LABELS: Readonly<Record<HuaqiuOrderCategory, string>> = Object.freeze({
  pcb: 'PCB',
  pcba: 'PCBA',
  '3d-print': '3D 打印',
  cnc: 'CNC 机加工',
})

/**
 * A lifecycle state, when one is actually evidenced.
 *
 * Deliberately small and optional: a provider that never publishes a readable
 * status stays `unknown` instead of being forced into this vocabulary.
 */
export type HuaqiuOrderStatus =
  | 'unpaid'
  | 'pending'
  | 'processing'
  | 'shipped'
  | 'completed'
  | 'cancelled'
  | 'expired'
  | 'unknown'

/**
 * One manufacturing file the vendor listed for an order.
 *
 * The name is shown as a download link. The link does **not** point at the
 * vendor: `ref` is an opaque handle minted by the host, and the host resolves it
 * to the private (sometimes expiring) vendor URL at click time. A signed URL or
 * a token therefore never enters renderer state (§4.2/§12).
 *
 * `ref` is absent when no address could be minted for the file — the payload
 * carried none, or carried one outside the allowed domains — and the name is
 * then shown without a link rather than as a link that cannot work.
 */
export interface OrderArtifact {
  /** The file name the vendor published, verbatim. */
  name: string
  /** What the vendor calls this kind of file (BOM, 坐标文件, …), when it says. */
  kind?: string
  /** Opaque download handle; see {@link OrderArtifact.name}'s note. */
  ref?: string
}

/** One order, normalised across the four providers. */
export interface HuaqiuOrder {
  /** Provider-scoped identity; unique together with `category`. */
  id: string
  /** The number the vendor's own page shows, when it publishes one. */
  orderNumber?: string
  category: HuaqiuOrderCategory
  /** Design or product name — what the user recognises the order by. */
  title: string
  /** A one-line summary of the manufacturing parameters. */
  description?: string
  /** ISO 8601 creation time, converted from the site's China Standard Time. */
  createdAt?: string
  quantity?: number
  amount?: { value: number; currency: string }
  status: {
    /** The provider's own value, untouched (a code, a state string, or null). */
    raw: string | number | null
    /** Human-readable text the provider published, when it published one. */
    label: string
    /** Only set when the evidence supports it (see `normalize.ts`). */
    normalized?: HuaqiuOrderStatus
  }
  payment?: {
    /** The provider's own payment field — never a guess at "paid". */
    rawStatus?: string | number
    amount?: number
  }
  /** Public thumbnail, when the provider serves one. */
  previewImage?: string
  /**
   * The fabrication files the vendor listed: the PCB package, a BOM, a position
   * file, a 3D model. Empty when the payload names none.
   */
  artifacts?: OrderArtifact[]
  source: {
    provider: HuaqiuOrderCategory
    originalId: string
  }
  /**
   * Provider-specific facts for the detail view.
   *
   * Curated, not a dump of the response: private file URLs, invoice blocks,
   * delivery addresses and telephone numbers never enter this record.
   */
  details: Record<string, unknown>
}

/** One page of normalised orders from one provider. */
export interface OrderPage<T> {
  items: T[]
  page: number
  pageSize: number
  total: number
  pages: number
  hasMore: boolean
}

/**
 * How one provider answered.
 *
 * `empty` is a real answer ("this account has no such orders"); every failure
 * state is distinct from it, so an API outage can never render as "no orders".
 */
export type ProviderState =
  | 'ok'
  | 'empty'
  | 'unauthenticated'
  | 'network'
  | 'rate-limited'
  | 'invalid-response'
  | 'unavailable'

/** One provider's outcome, including the pagination it reported. */
export interface ProviderResult {
  readonly category: HuaqiuOrderCategory
  readonly state: ProviderState
  /** Sanitised, user-facing reason. Never carries a token or a private URL. */
  readonly message?: string
  readonly page: number
  readonly pageSize: number
  readonly total: number
  readonly pages: number
  readonly hasMore: boolean
}

/** What one Orders request returns. */
export interface OrdersResponse {
  /** The requested categories, newest first. */
  readonly items: HuaqiuOrder[]
  /** Only the categories this request asked for. */
  readonly providers: Partial<Record<HuaqiuOrderCategory, ProviderResult>>
  /** ISO 8601 time this answer was assembled. */
  readonly refreshedAt: string
  /** True when every provider answered from the short-lived in-memory cache. */
  readonly cached: boolean
}

/** What a caller may ask for. */
export interface OrderListOptions {
  page?: number
  pageSize?: number
  /** Omit to query all four providers. */
  category?: HuaqiuOrderCategory
  /** Bypass the in-memory cache for this request. */
  refresh?: boolean
  signal?: AbortSignal
}

/** The narrow authentication dependency (§4.1): a token, or nothing. */
export interface HuaqiuAuthProvider {
  getAccessToken(): Promise<string | null>
}
