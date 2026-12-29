import { describe, expect, it } from 'vitest'
import type {
  Part,
  PartSearchPage,
  PartIdentifier,
  SearchPartsOptions,
  SupplyOffer,
} from '@huaqiu/part-search'
import type { PartSearchServiceLike } from '../src/service.js'
import { runBatch } from '../src/batch.ts'
import { createPartSearchTools } from '../src/tools.js'

/** A stub service recording calls so the adapter contract is locked. */
function createStubService() {
  const calls: string[] = []
  const service: PartSearchServiceLike = {
    async searchParts(options: SearchPartsOptions) {
      calls.push(`searchParts:${JSON.stringify(options)}`)
      return { page: 1, pageSize: 10, pages: 1, total: 1, items: [] }
    },
    async getPart(input: PartIdentifier, language?: string) {
      calls.push(`getPart:${input.manufacturerId}/${input.mpn}/${language ?? ''}`)
      return {} as Part
    },
    async getSupplyChain(parts: readonly PartIdentifier[]) {
      calls.push(`getSupplyChain:${parts.length}`)
      return [] as SupplyOffer[]
    },
  }
  return { service, calls }
}

type Tool = {
  name: string
  execute(args: unknown): Promise<unknown>
  output: { render(args: unknown, value: unknown): unknown[] }
}

describe('createPartSearchTools', () => {
  it('returns the three part-search tools in stable order', () => {
    const { service } = createStubService()
    const tools = createPartSearchTools(service) as unknown as Tool[]
    expect(tools.map((t) => t.name)).toEqual([
      'search_hqsch_parts',
      'get_hqsch_part',
      'get_hqsch_supply_chain',
    ])
  })

  it('exposes the exact Huaqiu number without legacy model URLs', async () => {
    const { service } = createStubService()
    const item = { huaqiuPn: 'G1736645', mpn: 'X' }
    service.searchParts = async () => ({ items: [item] } as unknown as PartSearchPage)
    service.getPart = async () => ({ ...item, models: { symbol: { url: 'legacy' } } } as unknown as Part)
    const tools = createPartSearchTools(service) as unknown as Tool[]
    const expected = { ...item, huaqiu_pn: item.huaqiuPn }
    expect(await tools[0]!.execute({ query: 'X' })).toEqual({ items: [expected] })
    expect(await tools[1]!.execute({ manufacturer_id: '1', mpn: 'X' })).toEqual(expected)
  })

  it('maps snake_case args to the service for search', async () => {
    const { service, calls } = createStubService()
    const tools = createPartSearchTools(service) as unknown as Tool[]
    const result = await tools[0]!.execute({
      query: 'STM32F103',
      page: 2,
      page_size: 20,
      require_eda_model: true,
      requirements: { footprint: true },
      language: 'en',
    })
    expect(result).toEqual({ page: 1, pageSize: 10, pages: 1, total: 1, items: [] })
    expect(calls).toEqual([
      'searchParts:{"query":"STM32F103","page":2,"pageSize":20,"requireEdaModel":true,"requirements":{"footprint":true},"language":"en"}',
    ])
  })

  it('forwards undefined optional args untouched (library defaults apply)', async () => {
    const { service, calls } = createStubService()
    const tools = createPartSearchTools(service) as unknown as Tool[]
    await tools[0]!.execute({ query: '0402 10k resistor' })
    expect(calls).toEqual(['searchParts:{"query":"0402 10k resistor"}'])
  })

  it('maps manufacturer_id/mpn/language for detail', async () => {
    const { service, calls } = createStubService()
    const tools = createPartSearchTools(service) as unknown as Tool[]
    await tools[1]!.execute({ manufacturer_id: '7189', mpn: 'STM32F410T8Y6TR', language: 'zh' })
    expect(calls).toEqual([
      'getPart:7189/STM32F410T8Y6TR/zh',
    ])
  })

  it('maps the parts array for supply-chain (batched)', async () => {
    const { service, calls } = createStubService()
    const tools = createPartSearchTools(service) as unknown as Tool[]
    await tools[2]!.execute({
      parts: [
        { manufacturer_id: '7189', mpn: 'STM32F103C8T6' },
        { manufacturer_id: '1944', mpn: 'LD1117S33TR' },
      ],
    })
    expect(calls).toEqual(['getSupplyChain:2'])
  })

  it('renders every canonical value as a single text block', async () => {
    const { service } = createStubService()
    const tools = createPartSearchTools(service) as unknown as Tool[]
    const value = { page: 1, pageSize: 10, pages: 1, total: 0, items: [] }
    const blocks = tools[0]!.output.render({ query: 'x' }, value) as Array<{ type: string; text: string }>
    expect(blocks).toHaveLength(1)
    expect(blocks[0]!.type).toBe('text')
    expect(JSON.parse(blocks[0]!.text)).toEqual(value)
  })

  it('strips undefined optional fields so the canonical value is lossless JSON', async () => {
    const service: PartSearchServiceLike = {
      async searchParts() {
        // Mirrors the library normalizer: optional fields are `undefined`.
        return {
          page: 1,
          pageSize: 10,
          pages: 1,
          total: 1,
          items: [{ mpn: 'X', manufacturer: { id: '1', name: 'M' }, huaqiuPn: undefined, datasheetUrl: undefined }],
        } as unknown as PartSearchPage
      },
      async getPart() {
        return {} as Part
      },
      async getSupplyChain() {
        return [] as SupplyOffer[]
      },
    }
    const tools = createPartSearchTools(service) as unknown as Tool[]
    const result = await tools[0]!.execute({ query: 'X' })
    // undefined must be gone; JSON round-trip must succeed.
    expect(JSON.stringify(result)).not.toContain('undefined')
    expect(JSON.parse(JSON.stringify(result))).toEqual(
      JSON.parse('{"page":1,"pageSize":10,"pages":1,"total":1,"items":[{"mpn":"X","manufacturer":{"id":"1","name":"M"}}]}'),
    )
  })
})

it('groups independent searches, preserves positions and reports individual failures', async () => {
  const { service } = createStubService()
  const calls: string[] = []
  service.searchParts = async ({ query, pageSize }) => {
    calls.push(query)
    if (query === 'bad') throw new Error('unavailable')
    return { page: 1, pageSize: pageSize!, pages: 1, total: 0, items: [] }
  }
  const [tool] = createPartSearchTools(service) as unknown as Tool[]
  const items = ['A', 'bad', 'A'].map(query => ({ query }))
  const value = { page: 1, pageSize: 3, pages: 1, total: 0, items: [] }
  expect(await tool!.execute({ items, page_size: 3 })).toEqual({
    total: 3, succeeded: 2, failed: 1,
    results: [{ index: 0, value }, { index: 1, error: 'unavailable' }, { index: 2, value }],
  })
  expect(calls).toEqual(['A', 'bad'])
  for (const input of [{}, { query: 'X', items }, { items: [] }, { items: Array(17).fill(items[0]) }, { items: [{}] }]) {
    await expect(tool!.execute(input)).rejects.toThrow()
  }
  expect(calls).toHaveLength(2)
})

it('bounds independent work and stops scheduling items after cancellation', async () => {
  let active = 0
  let peak = 0
  const numbers = [0, 1, 2, 3, 4, 5]
  const batch = await runBatch(numbers, 4, undefined, async n => {
    peak = Math.max(peak, ++active)
    await new Promise(resolve => setTimeout(resolve, 6 - n))
    active--
    return n
  })
  expect(peak).toBe(4)
  expect(batch.results).toEqual(numbers.map(index => ({ index, value: index })))
  const controller = new AbortController()
  const started: number[] = []
  await expect(runBatch(numbers, 1, controller.signal, async n => {
    started.push(n)
    controller.abort()
    return n
  })).rejects.toThrow(/abort/i)
  expect(started).toEqual([0])
})
