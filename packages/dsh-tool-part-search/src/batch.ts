import type { JsonSchemaNode } from '@deepseek-ai/dsh-tools'

const batchLimit = 16

/** Validate all identities before starting any project writes. */
export function batchItems<T>(items: unknown, parse: (item: Record<string, unknown>) => T): T[] {
  if (!Array.isArray(items) || !items.length || items.length > batchLimit) {
    throw new Error(`items must contain 1 to ${batchLimit} entries`)
  }
  return items.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`items[${index}] must be an object`)
    try {
      return parse(item)
    } catch (error) {
      throw new Error(`items[${index}]: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
}

type Outcome<R> = { value: R } | { error: string }

/** Reuse identical work within one call, including failures, without caching across calls. */
export async function runBatch<T, R>(
  items: T[], concurrency: number, signal: AbortSignal | undefined, run: (item: T) => Promise<R>,
) {
  const keys = items.map(item => JSON.stringify(item))
  const unique = [...new Map(items.map((item, index) => [keys[index]!, item]))]
  const outcomes = new Map<string, Outcome<R>>()
  let cursor = 0
  async function worker() {
    while (cursor < unique.length) {
      signal?.throwIfAborted()
      const [key, item] = unique[cursor++]!
      try {
        outcomes.set(key, { value: await run(item) })
      } catch (error) {
        signal?.throwIfAborted()
        outcomes.set(key, { error: (error instanceof Error ? error.message : String(error)).slice(0, 500) })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, unique.length) }, worker))
  signal?.throwIfAborted()
  const results = keys.map((key, index) => ({ index, ...outcomes.get(key)! }))
  const failed = results.filter(row => 'error' in row).length
  return { total: results.length, succeeded: results.length - failed, failed, results }
}

export function withBatchOutput(single: JsonSchemaNode): JsonSchemaNode {
  const index = { type: 'integer' } as const
  const batch: JsonSchemaNode = {
    type: 'object', additionalProperties: false, required: ['total', 'succeeded', 'failed', 'results'],
    properties: {
      total: index, succeeded: index, failed: index,
      results: { type: 'array', items: { oneOf: [
        { type: 'object', additionalProperties: false, properties: { index, value: single }, required: ['index', 'value'] },
        { type: 'object', additionalProperties: false, properties: { index, error: { type: 'string' } }, required: ['index', 'error'] },
      ] } },
    },
  }
  return { oneOf: [single, batch] }
}
