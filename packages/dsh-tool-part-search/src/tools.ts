/**
 * The four Huaqiu part-search DSH tools — the DSH tool adapter layer.
 *
 * This module is a **pure adapter**: every tool reads validated arguments,
 * calls one `PartSearchServiceLike` operation (see `service.ts`), and returns
 * the normalized domain model as its canonical JSON value. It never touches the
 * wire protocol, `@huaqiu/part-search` internals, or any DSH host service.
 *
 * Renderers project compact views for the model. Direct tool consumers retain the full value.
 *
 * Error model: `PartSearchError` subclasses thrown by the service propagate to
 * the DSH tool runtime, which surfaces the message to the model as a tool
 * failure (same observable contract as the old HQ Edge proxy, which threw on
 * upstream failure).
 *
 * @module @huaqiu/dsh-tool-part-search/tools
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import type { EdaModels, PartIdentifier, PartSearchPage, Part, SupplyOffer } from '@huaqiu/part-search'
import type { PartSearchServiceLike } from './service.js'

/**
 * Structural alias of the DSH `JsonValue` (dsh-session). Kept local so the
 * plugin does not need `@deepseek-ai/dsh-session` as a direct dependency for
 * a type only; the alias is structurally identical to `JsonValue`, which is
 * what `defineTool`'s `{ type: 'json' }` output infers.
 */
type Json = string | number | boolean | null | Json[] | { [key: string]: Json }

/** Per-tool cooperative execution budget (ms). The upstream may be a fresh
 *  fetch (~15s); give headroom so `exec.signal` aborts gracefully. */
const TOOL_TIMEOUT_MS = 30_000

const FULL = { type: 'boolean', description: 'Include all result fields.' } as const

/** Only the presentation changes. Full results and BOM consumers use the same canonical JSON. */
function render<T>(compact: (value: T) => unknown) {
  return (args: unknown, value: unknown) => {
    const view = (args as { full?: boolean })?.full ? value : compact(value as T)
    return [{ type: 'text' as const, text: JSON.stringify(view) }]
  }
}

function candidates(page: PartSearchPage) {
  return {
    ...page,
    items: page.items.map(({ imageUrl, datasheetUrl, category, ...part }) => ({
      ...part, category: category?.name,
    })),
  }
}

function modelLinks(models: EdaModels) {
  return Object.fromEntries(Object.entries(models).map(([kind, model]) => [
    kind, { url: model.url, format: model.format },
  ]))
}

function details(part: Part) {
  const { categories, attributes, tags, images, models, ...identity } = part
  return {
    ...identity,
    categories: categories.map(category => category.name),
    attributes: attributes.map(({ name, value, group }) => ({ name, value, group })),
    tags: tags.map(tag => tag.label),
    models: Object.keys(models),
  }
}

/** Preserve every offer, quantity break, zero price and currency with a quoted price. */
function offers(items: SupplyOffer[]) {
  return items.map(({ distributorUrl, priceBreaks, ...offer }) => ({
    ...offer,
    priceBreaks: priceBreaks.map(({ prices, ...range }) => ({
      ...range, prices: Object.fromEntries(Object.entries(prices).filter(([, price]) => price != null)),
    })),
  }))
}

/**
 * The normalized domain model is plain JSON **except** that optional fields
 * are present as `undefined`, which is not lossless JSON and fails the DSH
 * runtime's canonical-value validation. The JSON round-trip strips
 * `undefined` properties (and array holes → null) so the canonical value is
 * always valid lossless JSON.
 */
function asJson<T>(value: T): Json {
  return JSON.parse(JSON.stringify(value)) as Json
}

/** The language param shared by detail / models lookups. */
const LANGUAGE_PARAM = {
  type: 'string',
  enum: ['en', 'zh'],
  description: 'Default zh.',
} as const

/**
 * Build the four part-search tool definitions.
 *
 * @param service - the Huaqiu part-search service the tools call. Pass the
 *   shared instance from `index.ts` (or a stub in tests).
 * @returns the four registry-ready tool definitions.
 */
export function createPartSearchTools(service: PartSearchServiceLike) {
  return [
    defineTool({
      name: 'search_hqsch_parts',
      description: 'Search HQSCH parts by keyword or MPN. Reuse manufacturer.id and exact mpn for lookups. If missing, retry with require_eda_model=false.',
      parameters: {
        query: {
          type: 'string',
          required: true,
          description: 'Fuzzy MPN or description, up to 200 characters.',
        },
        page: {
          type: 'integer',
          description: '1-based page index. Default 1.',
        },
        page_size: {
          type: 'integer',
          description: 'Page size, 1-50. Default 10.',
        },
        require_eda_model: {
          type: 'boolean',
          description: 'Require any EDA model. Default true.',
        },
        requirements: {
          type: 'object',
          additionalProperties: false,
          description: 'Required model or supplier data.',
          properties: {
            symbol: { type: 'boolean', description: 'Require a schematic symbol.' },
            footprint: { type: 'boolean', description: 'Require a PCB footprint.' },
            model3d: { type: 'boolean', description: 'Require a 3D model.' },
            simulation: { type: 'boolean', description: 'Require a simulation model.' },
            supplier: { type: 'boolean', description: 'Require supplier/stock data.' },
          },
        },
        language: LANGUAGE_PARAM,
        full: FULL,
      },
      output: { schema: { type: 'json' }, render: render(candidates) },
      timeoutMs: TOOL_TIMEOUT_MS,
      async execute(args) {
        const page = await service.searchParts({
          query: args.query,
          page: args.page,
          pageSize: args.page_size,
          requireEdaModel: args.require_eda_model,
          requirements: args.requirements,
          language: args.language,
        })
        return asJson(page)
      },
    }),

    defineTool({
      name: 'get_hqsch_part',
      description: 'Inspect one HQSCH part, including specs, lifecycle and documents. Use get_hqsch_part_models for model URLs.',
      parameters: {
        manufacturer_id: {
          type: 'string',
          required: true,
          description: 'HQSCH manufacturer.id.',
        },
        mpn: {
          type: 'string',
          required: true,
          description: 'Exact MPN.',
        },
        language: LANGUAGE_PARAM,
        full: FULL,
      },
      output: { schema: { type: 'json' }, render: render(details) },
      timeoutMs: TOOL_TIMEOUT_MS,
      async execute(args) {
        const identifier = toPartIdentifier(args)
        return asJson(await service.getPart(identifier, args.language))
      },
    }),

    defineTool({
      name: 'get_hqsch_part_models',
      description: 'Get symbol, footprint, 3D and simulation URLs and formats without downloading files.',
      parameters: {
        manufacturer_id: {
          type: 'string',
          required: true,
          description: 'HQSCH manufacturer.id.',
        },
        mpn: {
          type: 'string',
          required: true,
          description: 'Exact MPN.',
        },
        language: LANGUAGE_PARAM,
        full: FULL,
      },
      output: { schema: { type: 'json' }, render: render(modelLinks) },
      timeoutMs: TOOL_TIMEOUT_MS,
      async execute(args) {
        const identifier = toPartIdentifier(args)
        return asJson(await service.getEdaModels(identifier, args.language))
      },
    }),

    defineTool({
      name: 'get_hqsch_supply_chain',
      description: 'Batch lookup of vendor stock, MOQ, lead times and price tiers by part.',
      parameters: {
        parts: {
          type: 'array',
          required: true,
          description: 'Exact part identities.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              manufacturer_id: { type: 'string', required: true },
              mpn: { type: 'string', required: true },
            },
          },
        },
        full: FULL,
      },
      output: { schema: { type: 'json' }, render: render(offers) },
      timeoutMs: TOOL_TIMEOUT_MS,
      async execute(args) {
        const parts: PartIdentifier[] = args.parts.map((part) => ({
          manufacturerId: part.manufacturer_id,
          mpn: part.mpn,
        }))
        return asJson(await service.getSupplyChain(parts))
      },
    }),
  ]
}

/** Narrow the shared `manufacturer_id` + `mpn` args into a PartIdentifier. */
function toPartIdentifier(args: { manufacturer_id: string; mpn: string }): PartIdentifier {
  return { manufacturerId: args.manufacturer_id, mpn: args.mpn }
}
