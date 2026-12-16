import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createPartSearchService } from '@huaqiu/part-search'
import { message, object, runCommand, type Runtime } from '../runner.js'
import { json, output, publisher, workspace, type ErcContext } from '../tool-context.js'

const datasheetUrlEndpoint = 'https://task.eda.cn/prod-api/outside/datasheet/v1/components/datasheet-url'

const manufacturerIdPattern = /^\d{1,20}$/

interface CatalogMatch {
  manufacturer_id: string
  manufacturer: string
  mpn: string
}

async function findExactParts(mpn: string, timeoutMs: number, signal: AbortSignal): Promise<CatalogMatch[]> {
  const catalogue = createPartSearchService({
    timeoutMs,
    fetch: (input, options) => fetch(input, {
      ...options,
      signal: options?.signal ? AbortSignal.any([signal, options.signal]) : signal,
    }),
  })
  const key = mpn.toUpperCase()
  const matches = new Map<string, CatalogMatch>()
  for (let page = 1; ; page++) {
    signal.throwIfAborted()
    const result = await catalogue.searchParts({ query: mpn, page, pageSize: 50, requireEdaModel: false })
    for (const part of result.items) {
      const { id, name } = part.manufacturer
      if (part.mpn.toUpperCase() !== key || !id || !manufacturerIdPattern.test(id)) continue
      matches.set(id, { manufacturer_id: id, manufacturer: name, mpn: part.mpn })
    }
    const pages = Math.max(result.pages, Math.ceil(result.total / (result.pageSize || 50)))
    // Once two manufacturers match, the part is ambiguous regardless of the remaining pages.
    if (matches.size > 1 || page >= pages) return [...matches.values()]
  }
}

async function resolveDatasheetUrl(manufacturerId: string, mpn: string, signal: AbortSignal): Promise<string | undefined> {
  const endpoint = new URL(datasheetUrlEndpoint)
  endpoint.searchParams.set('mfgId', manufacturerId)
  endpoint.searchParams.set('mpn', mpn)
  const response = await fetch(endpoint, { signal })
  if (!response.ok) throw new Error(`Datasheet URL lookup failed (HTTP ${response.status})`)

  const result = object(await response.json())
  if (typeof result.code === 'number' && result.code >= 400) {
    throw new Error(`Datasheet URL lookup failed (API code ${result.code})`)
  }
  const payload = result.data == null ? result : object(result.data)
  if (payload.datasheetUrl == null || payload.datasheetUrl === '') return undefined
  if (typeof payload.datasheetUrl !== 'string') throw new Error('Datasheet URL lookup returned an invalid URL')
  return payload.datasheetUrl
}

export function createDatasheetLookupTool(ctx: ErcContext, runtime: Runtime) {
  return defineTool({
    name: 'kicad_erc_lookup_datasheet',
    description: 'Read indexed datasheet sections by exact MPN. If the manufacturer ID is omitted, search the component catalogue and proceed only on a unique exact manufacturer match. '
      + 'Defaults to section IDs 4/5/6. Writes the full JSON under the workspace and returns per-section counts. '
      + 'A missing record or section means the review should look for original manufacturer evidence.',
    parameters: {
      mpn: { type: 'string', required: true, description: 'Exact manufacturer part number. Can be passed by itself when the catalogue identifies one manufacturer.' },
      manufacturer_id: { type: 'string', description: 'Optional manufacturer ID from search_hqsch_parts. Use with mpn to distinguish matching manufacturers.' },
      contentTypes: { type: 'array', items: { type: 'integer' }, description: 'Optional section IDs 1 through 17. Defaults to [4,5,6].' },
    },
    output,
    async execute(args, exec) {
      try {
        const mpn = args.mpn?.trim()
        let manufacturerId = args.manufacturer_id?.trim()
        if (!mpn || mpn.length > 120) throw new Error('Pass an exact mpn (1 to 120 characters)')
        if (manufacturerId !== undefined && !manufacturerIdPattern.test(manufacturerId)) {
          throw new Error('manufacturer_id must contain 1 to 20 digits')
        }
        const contentTypes = [...new Set(args.contentTypes ?? [4, 5, 6])]
        if (!contentTypes.length || contentTypes.some(type => !Number.isInteger(type) || type < 1 || type > 17)) {
          throw new Error('contentTypes must contain section IDs from 1 to 17')
        }
        const { root, session } = await workspace(ctx, exec)
        let resolvedPart: CatalogMatch | undefined
        const signal = AbortSignal.any([exec.signal, AbortSignal.timeout(runtime.timeoutMs)])
        if (manufacturerId === undefined) {
          const candidates = await findExactParts(mpn, runtime.timeoutMs, signal)
          if (candidates.length > 1) return json({ status: 'ambiguous', reason: 'ambiguous_mpn', mpn, candidates })
          resolvedPart = candidates[0]
          if (!resolvedPart) return json({ status: 'not_found', reason: 'mpn_not_found', mpn, sections: {} })
          manufacturerId = resolvedPart.manufacturer_id
        }
        const url = await resolveDatasheetUrl(manufacturerId, resolvedPart?.mpn ?? mpn, signal)
        if (url === undefined) {
          return json({ status: 'not_found', reason: 'datasheet_url_not_found', sections: {}, resolvedPart })
        }
        if (!/^(?:https?:)?\/\/\S+$/i.test(url)) throw new Error('Expected an original HTTP(S) or protocol-relative datasheet URL')
        const { stdout } = await runCommand(runtime.uv, [
          'run', '--script', join(runtime.scriptsDir, 'lookup.py'), '--url', url,
          ...contentTypes.flatMap(type => ['--content-type', String(type)]),
        ], root.displayPath, runtime.timeoutMs, exec.signal, [0, 1, 3])
        const result = object(JSON.parse(stdout))
        if (result.status === 'not_found' || result.status === 'error') {
          return json({ ...result, url, resolvedPart })
        }
        if (result.status !== 'ok') throw new Error('Unknown datasheet lookup status')
        const sections = object(result.sections)
        const publish = publisher(ctx, exec, root, session, 'datasheet')
        const artifact = await publish('datasheet.json', stdout)
        return json({
          status: 'ok', url, urlHash: result.url_hash, artifact, resolvedPart,
          sectionCounts: Object.fromEntries(contentTypes.map(type => {
            const blocks = sections[String(type)]
            return [type, Array.isArray(blocks) ? blocks.length : 0]
          })),
        })
      } catch (error) {
        exec.signal.throwIfAborted()
        return json({ status: 'error', error: message(error) })
      }
    },
  })
}
