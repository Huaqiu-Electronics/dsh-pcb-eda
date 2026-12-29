import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply, Config } from '../src/index.ts'
import { searchModules } from '../src/search.ts'

process.env.DSH_ENABLE_EDA_SEARCH = '1'

test('catalog searches are read-only and available without HQ Edge', async () => {
  const tools = new Map<string, any>()
  let host: object | undefined
  apply({
    tools: { register(tool: any) { tools.set(tool.name, tool); return () => tools.delete(tool.name) } },
    skills: { registerProvider: () => () => {} },
    get: () => host,
    effect: (fn: () => unknown) => fn(),
  } as never, { search: { maxResults: 5 } })
  assert.deepEqual([...tools.keys()], ['eda_module_rag_search', 'eda_module_category_search',
    'eda_module_precise_search', 'download_eda_module_schematic'])
  const download = tools.get('download_eda_module_schematic')
  const exec = { signal: new AbortController().signal }
  await assert.rejects(download.execute({ moduleId: '1' }, exec), /requires an agent session workspace/)
  host = { context: { getTargetHost: () => 'other' } }
  await assert.rejects(download.execute({ moduleId: '1' }, exec), /only in KiCad/)
  assert.ok(!('kicadCliPath' in download.parameters.properties))
  assert.ok(!('analysis' in download.output.schema.properties))
})

test('search settings merge with bounded defaults and map catalog candidates', async () => {
  const config = Config({ search: { maxResults: 5 } })
  assert.equal(config.download.maxZipBytes, 20000000)
  assert.equal(config.search.requestTimeoutMs, 30000)
  for (const kind of ['rag', 'category', 'precise'] as const) {
    const { hits } = await searchModules(kind, {}, config.search, new AbortController().signal, async (url, init) => {
      assert.equal(String(url), 'https://gen.eda.cn/api/es/' + kind + '_search')
      assert.equal(JSON.parse(String(init?.body)).top_k, 5)
      return Response.json({ page_number: 1, total: 1, hits: [{ source: {
        id: '42', name: 'Demo', categories: ['Power'], short_description: 'DC'
      } }] })
    })
    assert.equal(hits[0]?.id, '42')
  }
})

test('module views share columns without losing candidates, IDs or download paths', () => {
  const tools = new Map<string, any>()
  apply({
    tools: { register(tool: any) { tools.set(tool.name, tool); return () => tools.delete(tool.name) } },
    skills: { registerProvider: () => () => {} },
    effect: (fn: () => unknown) => fn(),
  } as never)
  const hit = { id: '0001', name: 'Demo', shortDescription: '3.3 V', categories: ['DC', 'DC'] }
  const page = { total: 50, pageNumber: 1, hits: [hit, { ...hit, id: '0002' }] }
  for (const [name, tool] of tools) {
    assert.ok(tool.description.length <= 150)
    if (!name.startsWith('eda_module_')) continue
    const [{ text }] = tool.output.render({}, page)
    assert.ok(text.length < JSON.stringify(page).length)
    assert.deepEqual(JSON.parse(text), {
      total: 50, pageNumber: 1, columns: ['id', 'name', 'shortDescription', 'categories'],
      hits: [['0001', 'Demo', '3.3 V', ['DC']], ['0002', 'Demo', '3.3 V', ['DC']]],
    })
    assert.deepEqual(JSON.parse(tool.output.render({}, { ...page, hits: [] })[0].text).hits, [])
    assert.deepEqual(hit.categories, ['DC', 'DC'])
  }
  const asset = { footprintName: 'QFN', footprintPath: '/project/a.kicad_mod' }
  const files = {
    moduleId: '0001', moduleName: 'Demo', schematicPath: '/project/a.kicad_sch', schematicStatus: 'existing',
    sourceProjectPath: null, sourceProjectStatus: 'absent',
  }
  const saved = { ...files, footprints: [{ ...asset, archiveEntry: 'a', sha256: 'hash' }] }
  const download = tools.get('download_eda_module_schematic')
  assert.deepEqual(JSON.parse(download.output.render({}, saved)[0].text), { ...files, footprints: [asset] })
  assert.equal(saved.footprints[0]!.sha256, 'hash')
})

test('compact and full searches share one successful page per session', async t => {
  const tools = new Map<string, any>()
  apply({
    tools: { register(tool: any) { tools.set(tool.name, tool); return () => tools.delete(tool.name) } },
    skills: { registerProvider: () => () => {} }, effect: (fn: () => unknown) => fn(),
  } as never)
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    if (++calls === 1) return new Response(null, { status: 503 })
    return Response.json({ page_number: 1, total: 7, hits: Array.from({ length: 7 }, (_, i) => ({
      source: { id: String(i + 1), name: 'Demo', categories: ['DC'], short_description: 'x'.repeat(200) },
    })) })
  })
  const tool = tools.get('eda_module_rag_search')
  const exec = { agent: { session: {} }, signal: new AbortController().signal }
  const args = { query: 'DC' }
  await assert.rejects(tool.execute(args, exec), /503/)
  const first = await tool.execute(args, exec)
  const view = JSON.parse(tool.output.render(args, first)[0].text)
  assert.equal(view.hits.length, 5)
  assert.equal(view.hits[0][2].length, 100)
  assert.equal(view.moreOnPage, 2)
  const full = { ...args, full: true }
  const all = JSON.parse(tool.output.render(full, await tool.execute(full, exec))[0].text)
  assert.equal(all.hits.length, 7)
  assert.equal(all.hits[0][2].length, 200)
  assert.equal(calls, 2)
  await tool.execute(args, { ...exec, agent: { session: {} } })
  assert.equal(calls, 3)
})
