/**
 * Catalogue search, shared by the panel and the agent tools.
 *
 * The commercial matcher only ever sees neutral procurement attributes, never a
 * component id, a designator-scoped key or adapter metadata: a part vendor does not
 * know what a schematic symbol is, and sending one would tie the catalogue contract
 * to KiCad by accident.
 *
 * @module
 */

import type { CandidateRecord } from './model'

/** The search text for one purchasing requirement. */
export function searchQueryOf(line: {
  value: string
  footprint: string
  mpn?: string
  description?: string
}): string {
  const explicit = (line.mpn ?? '').trim()
  if (explicit !== '') return explicit.slice(0, 200)
  const footprint = line.footprint.split(':').pop() ?? ''
  const size = footprint.match(/(?:^|_)(\d{4})(?:_|$)/u)?.[1]
  const description = (line.description ?? '').trim()
  const text = [line.value, size ?? footprint, description].filter(part => part !== '').join(' ')
  return text.slice(0, 200)
}

/** The two host tools a search needs, structurally typed. */
export interface CatalogueTools {
  get(name: string): { execute(args: unknown, options?: { signal?: AbortSignal }): Promise<unknown> } | undefined
}

/**
 * Search the Huaqiu catalogue and return candidates in the BOM's own shape.
 *
 * Offers are attached here rather than fetched later: a candidate without a price
 * cannot answer the only question the panel asks ("can I buy this, and for how
 * much"), and a second round trip per candidate would make the grid slow enough to
 * be unusable on a 300-line BOM.
 */
export async function searchCandidates(
  tools: CatalogueTools,
  query: string,
  signal?: AbortSignal,
): Promise<CandidateRecord[]> {
  const find = tools.get('search_hqsch_parts')
  const supply = tools.get('get_hqsch_supply_chain')
  if (find === undefined || supply === undefined) {
    throw new Error('Enable the Huaqiu part search to look up components.')
  }
  const page = await find.execute({ query, page_size: 6, require_eda_model: false }, { ...(signal === undefined ? {} : { signal }) }) as {
    items?: { mpn?: string; manufacturer?: { id?: string; name?: string }; package?: string; huaqiuPn?: string; description?: string }[]
  }
  const items = (page.items ?? []).filter(item => (item.manufacturer?.id ?? '') !== '' && (item.mpn ?? '') !== '')
  if (items.length === 0) return []
  signal?.throwIfAborted()
  const offers = await supply.execute({
    parts: items.map(item => ({ manufacturer_id: item.manufacturer?.id, mpn: item.mpn })),
  }, { ...(signal === undefined ? {} : { signal }) }) as {
    manufacturerId?: string
    mpn?: string
    vendorName?: string
    vendor?: string
    sku?: string
    stock?: number
    moq?: number
    priceBreaks?: CandidateRecord['offers'][number]['priceBreaks']
  }[]
  return items.map(item => ({
    mpn: item.mpn as string,
    manufacturer: item.manufacturer?.name ?? '',
    manufacturerId: item.manufacturer?.id as string,
    ...(item.package === undefined ? {} : { package: item.package }),
    ...(item.huaqiuPn === undefined ? {} : { huaqiuPn: item.huaqiuPn }),
    ...(item.description === undefined ? {} : { description: item.description }),
    offers: offers
      .filter(offer => offer.manufacturerId === item.manufacturer?.id
        && (offer.mpn ?? '').toUpperCase() === (item.mpn ?? '').toUpperCase())
      .map(offer => ({
        ...(offer.vendorName === undefined && offer.vendor === undefined
          ? {}
          : { vendor: offer.vendorName ?? offer.vendor }),
        ...(offer.sku === undefined ? {} : { sku: offer.sku }),
        ...(offer.stock === undefined ? {} : { stock: offer.stock }),
        ...(offer.moq === undefined ? {} : { moq: offer.moq }),
        priceBreaks: offer.priceBreaks ?? [],
      })),
  }))
}
