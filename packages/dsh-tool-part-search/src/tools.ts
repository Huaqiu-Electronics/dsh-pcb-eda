/** Catalog adapters. Single calls propagate service errors. Batches report per-item errors. */

import { defineTool } from '@deepseek-ai/dsh-tools'
import type { PartIdentifier } from '@huaqiu/part-search'
import { batchItems, runBatch } from './batch.ts'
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

/** Deterministic model content for every canonical part-search value. The value
 *  is already the normalized domain model from `@huaqiu/part-search`. */
function renderJson(_args: unknown, value: unknown) {
  return [{ type: 'text' as const, text: JSON.stringify(value) }]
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

/** The language param shared by detail lookups. */
const LANGUAGE_PARAM = {
  type: 'string',
  enum: ['en', 'zh'],
  description: 'Response language. Default "zh".',
} as const

/**
 * Build the three part-search tool definitions.
 *
 * @param service - the Huaqiu part-search service the tools call. Pass the
 *   shared instance from `index.ts` (or a stub in tests).
 * @returns the three registry-ready tool definitions.
 */
export function createPartSearchTools(service: PartSearchServiceLike) {
  return [
    defineTool({
      name: 'search_hqsch_parts',
      description: 'Use query for one search or items for 1-16 independent searches sharing filters and pagination. Returns huaqiu_pn when available, manufacturer IDs, packages and model availability.',
      parameters: {
        query: {
          type: 'string',
          description:
            'Search keyword: a partial MPN (e.g. "STM32F103"), a description ' +
            '("32-bit microcontroller 72MHz"), or a combined value ("0402 10k resistor"). ' +
            'Max 200 characters. Matching is fuzzy — related models may appear.',
        },
        items: {
          type: 'array', description: 'Use instead of query. Results follow input order.',
          items: { type: 'object', additionalProperties: false, properties: {
            query: { type: 'string', required: true },
          } },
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
          description:
            'When true (default), only return parts that have any EDA model. ' +
            'Set false to search across all parts (e.g. for research).',
        },
        requirements: {
          type: 'object',
          additionalProperties: false,
          description:
            'Fine-grained model requirements. All optional booleans: ' +
            '{ symbol, footprint, model3d, simulation, supplier }.',
          properties: {
            symbol: { type: 'boolean', description: 'Require a schematic symbol.' },
            footprint: { type: 'boolean', description: 'Require a PCB footprint.' },
            model3d: { type: 'boolean', description: 'Require a 3D model.' },
            simulation: { type: 'boolean', description: 'Require a simulation model.' },
            supplier: { type: 'boolean', description: 'Require supplier/stock data.' },
          },
        },
        language: LANGUAGE_PARAM,
      },
      output: { schema: { type: 'json' }, render: renderJson },
      timeoutMs: TOOL_TIMEOUT_MS,
      async execute(args, exec) {
        const search = async (query: string) => {
          const page = await service.searchParts({
            query,
            page: args.page,
            pageSize: args.page_size,
            requireEdaModel: args.require_eda_model,
            requirements: args.requirements,
            language: args.language,
          })
          return { ...page, items: page.items.map(item => ({ ...item, huaqiu_pn: item.huaqiuPn })) }
        }
        if (args.items === undefined) {
          if (typeof args.query !== 'string') throw new Error('Provide query or items')
          return asJson(await search(args.query))
        }
        if (args.query !== undefined) throw new Error('Use either query or items')
        const queries = batchItems(args.items, ({ query }) => {
          if (typeof query !== 'string' || !query.trim() || query.length > 200) {
            throw new Error('query must contain 1 to 200 characters')
          }
          return query.trim()
        })
        return asJson(await runBatch(queries, 4, exec?.signal, search))
      },
    }),

    defineTool({
      name: 'get_hqsch_part',
      description: 'Look up specifications, documents and huaqiu_pn by HQSCH manufacturer ID and exact MPN.',
      parameters: {
        manufacturer_id: {
          type: 'string',
          required: true,
          description: 'Huaqiu manufacturer id (e.g. "7189" for STMicroelectronics).',
        },
        mpn: {
          type: 'string',
          required: true,
          description: 'Manufacturer part number (e.g. "STM32F410T8Y6TR").',
        },
        language: LANGUAGE_PARAM,
      },
      output: { schema: { type: 'json' }, render: renderJson },
      timeoutMs: TOOL_TIMEOUT_MS,
      async execute(args) {
        const identifier = toPartIdentifier(args)
        const { models: _models, ...part } = await service.getPart(identifier, args.language)
        return asJson({ ...part, huaqiu_pn: part.huaqiuPn })
      },
    }),

    defineTool({
      name: 'get_hqsch_supply_chain',
      description: 'Get supplier offers, stock, MOQ, lead times and price breaks for one or more HQSCH parts.',
      parameters: {
        parts: {
          type: 'array',
          required: true,
          description: 'Array of parts to look up supply-chain offers for.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              manufacturer_id: { type: 'string', required: true },
              mpn: { type: 'string', required: true },
            },
          },
        },
      },
      output: { schema: { type: 'json' }, render: renderJson },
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
