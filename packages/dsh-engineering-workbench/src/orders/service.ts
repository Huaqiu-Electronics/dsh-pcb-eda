/**
 * The unified, read-only Huaqiu order service.
 *
 * It aggregates the three providers and nothing else: no rendering, no HTTP
 * routing, no authentication policy. Two behaviours matter most:
 *
 *  - **Isolation.** Providers are queried concurrently and independently, so a
 *    PCBA outage still leaves the PCB and 3D orders on screen. Whatever a
 *    provider's outcome, it is reported as that provider's outcome rather than
 *    being flattened into one error or one empty list (§7.1).
 *  - **A short memory.** Opening the page, switching a filter and coming back
 *    must not re-hit the vendor; an explicit refresh must. The cache is keyed by
 *    provider *and* page, so refreshing one category cannot invalidate a page
 *    that another category already answered (§7.3).
 *
 * @module
 */

import { t } from '../i18n'
import {
  ORDER_CATEGORIES,
  type HuaqiuOrder,
  type HuaqiuOrderCategory,
  type OrderListOptions,
  type OrderPage,
  type OrdersResponse,
  type ProviderResult,
} from './contract'
import { ArtifactRegistry, type RetainedArtifact } from './download'
import {
  DEFAULT_PAGE_SIZES,
  ORDER_PROVIDERS,
  ProviderFailure,
  type HuaqiuOrderProvider,
} from './providers'

/** How long one provider page is reused before it is fetched again. */
export const ORDER_CACHE_TTL_MS = 45_000

/** The page size a request may ask for, bounded so one call cannot pull a huge page. */
const MAX_PAGE_SIZE = 100

export interface OrdersServiceOptions {
  /**
   * Resolves the Huaqiu access token at call time.
   *
   * A getter rather than a value: a user who signs in after the page is open
   * gets orders on the next refresh without restarting the plugin. Returning
   * `undefined` means "not connected" and is reported per provider.
   */
  readonly token: () => Promise<string | undefined>
  /** Injectable transport; defaults to global fetch. */
  readonly request?: typeof fetch
  /** Injectable clock, for tests. */
  readonly now?: () => number
  readonly cacheTtlMs?: number
  readonly timeoutMs?: number
  /** Origin overrides, used by the investigation tooling and by tests. */
  readonly origins?: Partial<Record<HuaqiuOrderCategory, string>>
  /** Provider overrides, for tests. */
  readonly providers?: readonly HuaqiuOrderProvider[]
  /** Download-handle store; defaults to the process-wide policy in `download.ts`. */
  readonly artifacts?: ArtifactRegistry
}

/** One provider's answer, before it becomes a `ProviderResult`. */
type Answer =
  | {
    readonly kind: 'page'
    readonly category: HuaqiuOrderCategory
    readonly page: OrderPage<HuaqiuOrder>
    readonly cached: boolean
  }
  | {
    readonly kind: 'failure'
    readonly category: HuaqiuOrderCategory
    readonly failure: ProviderFailure
    readonly page: number
    readonly pageSize: number
  }

function positiveInteger(value: number | undefined, maximum: number): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined
  const rounded = Math.floor(value)
  if (rounded < 1) return undefined
  return Math.min(rounded, maximum)
}

/**
 * Newest first, then a stable tie-break.
 *
 * Providers publish their own order, which need not agree with each other — a
 * 3D order and a PCB order placed the same minute must still land in a fixed
 * order rather than swapping places on every refresh.
 */
function newestFirst(a: HuaqiuOrder, b: HuaqiuOrder): number {
  const left = a.createdAt === undefined ? undefined : Date.parse(a.createdAt)
  const right = b.createdAt === undefined ? undefined : Date.parse(b.createdAt)
  if (left !== undefined && right !== undefined && left !== right) return right - left
  if (left !== undefined && right === undefined) return -1
  if (left === undefined && right !== undefined) return 1
  if (a.category !== b.category) return ORDER_CATEGORIES.indexOf(a.category) - ORDER_CATEGORIES.indexOf(b.category)
  return a.id.localeCompare(b.id)
}

export class HuaqiuOrdersService {
  private readonly token: () => Promise<string | undefined>
  private readonly request: typeof fetch
  private readonly now: () => number
  private readonly cacheTtlMs: number
  private readonly timeoutMs: number | undefined
  private readonly origins: Partial<Record<HuaqiuOrderCategory, string>>
  private readonly providers: readonly HuaqiuOrderProvider[]
  private readonly artifacts: ArtifactRegistry
  private readonly cache = new Map<string, { at: number; page: OrderPage<HuaqiuOrder> }>()

  constructor(options: OrdersServiceOptions) {
    this.token = options.token
    this.request = options.request ?? fetch
    this.now = options.now ?? Date.now
    this.cacheTtlMs = options.cacheTtlMs ?? ORDER_CACHE_TTL_MS
    this.timeoutMs = options.timeoutMs
    this.origins = options.origins ?? {}
    this.providers = options.providers ?? ORDER_PROVIDERS
    this.artifacts = options.artifacts ?? new ArtifactRegistry()
  }

  /**
   * Query the requested categories and merge what answered.
   * @param options - page, page size, one category or all, refresh, cancellation.
   * @returns orders from every provider that answered, plus each provider's own outcome.
   */
  async listOrders(options: OrderListOptions = {}): Promise<OrdersResponse> {
    const categories: readonly HuaqiuOrderCategory[] = options.category === undefined
      ? ORDER_CATEGORIES
      : [options.category]
    const page = positiveInteger(options.page, 10_000) ?? 1
    const requestedSize = positiveInteger(options.pageSize, MAX_PAGE_SIZE)
    const token = await this.token().catch(() => undefined)
    const now = this.now()
    const providers: Partial<Record<HuaqiuOrderCategory, ProviderResult>> = {}
    const items: HuaqiuOrder[] = []

    const answers = await Promise.all(categories.map(category => this.readOne({
      category,
      page,
      pageSize: requestedSize ?? DEFAULT_PAGE_SIZES[category],
      ...(token === undefined ? {} : { token }),
      ...(options.refresh === true ? { refresh: true } : {}),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      now,
    })))

    for (const answer of answers) {
      if (answer.kind === 'failure') {
        providers[answer.category] = {
          category: answer.category,
          state: answer.failure.state,
          message: answer.failure.message,
          page: answer.page,
          pageSize: answer.pageSize,
          total: 0,
          pages: 0,
          hasMore: false,
        }
        continue
      }
      const { page: result } = answer
      providers[answer.category] = {
        category: answer.category,
        state: result.items.length === 0 ? 'empty' : 'ok',
        page: result.page,
        pageSize: result.pageSize,
        total: result.total,
        pages: result.pages,
        hasMore: result.hasMore,
      }
      items.push(...result.items)
    }

    items.sort(newestFirst)
    return {
      items,
      providers,
      refreshedAt: new Date(now).toISOString(),
      cached: answers.every(answer => answer.kind === 'page' && answer.cached),
    }
  }

  /** Drop every cached page, so the next read contacts all providers. */
  invalidate(): void {
    this.cache.clear()
  }

  /**
   * The file behind a download handle, or `undefined` when the handle is unknown
   * or has expired. The renderer only ever holds the handle.
   */
  artifact(ref: string): RetainedArtifact | undefined {
    return this.artifacts.resolve(ref)
  }

  private async readOne(input: {
    readonly category: HuaqiuOrderCategory
    readonly page: number
    readonly pageSize: number
    readonly token?: string
    readonly refresh?: boolean
    readonly signal?: AbortSignal
    readonly now: number
  }): Promise<Answer> {
    const { category, page, pageSize, refresh, signal, now } = input
    const provider = this.providers.find(candidate => candidate.category === category)
    if (provider === undefined) {
      return { kind: 'failure' as const, category, failure: new ProviderFailure('unavailable', t('orders.thisOrderTypeIsNot')), page, pageSize }
    }
    if (input.token === undefined) {
      // Not a failure of the vendor: the user simply is not signed in. Saying so
      // is what lets the page offer the login route instead of "no orders" (§4.4).
      return { kind: 'failure' as const, category, failure: new ProviderFailure('unauthenticated', t('orders.theHuaqiuAccountIsNot')), page, pageSize }
    }

    const key = `${category}:${String(page)}:${String(pageSize)}`
    if (refresh !== true) {
      const cached = this.cache.get(key)
      if (cached !== undefined && now - cached.at < this.cacheTtlMs) {
        return { kind: 'page' as const, category, page: cached.page, cached: true }
      }
    }

    try {
      const result = await provider.listOrders({
        page,
        pageSize,
        token: input.token,
        // Each provider describes its own files; binding the category here keeps
        // the URL and the order it belongs to together in one lookup.
        retain: (url, name) => this.artifacts.retain(url, name, category),
        request: this.request,
        ...(this.timeoutMs === undefined ? {} : { timeoutMs: this.timeoutMs }),
        ...(this.origins[category] === undefined ? {} : { origin: this.origins[category] }),
        ...(signal === undefined ? {} : { signal }),
      })
      this.cache.set(key, { at: now, page: result })
      return { kind: 'page' as const, category, page: result, cached: false }
    } catch (error) {
      // A caller that cancelled is not a provider that failed.
      if (signal?.aborted === true) throw error
      const failure = error instanceof ProviderFailure
        ? error
        : new ProviderFailure('unavailable', t('orders.theHuaqiuOrderServiceIs'))
      return { kind: 'failure', category, failure, page, pageSize }
    }
  }
}
