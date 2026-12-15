import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { apply, type ErcContext } from '../src/index.js'
import * as runner from '../src/runner.js'

function fixture() {
  const root = resolve('review-workspace')
  const tools = new Map<string, ToolDefinition>()
  const unregister = vi.fn()
  const registerSkill = vi.fn(() => unregister)
  const fs: ErcContext['fs'] = {
    resolve: async (path, options) => ({ displayPath: resolve(options.cwd ?? root, path) }),
    contains: (dir, target) => {
      const path = relative(dir.displayPath, target.displayPath)
      return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
    },
    stat: async () => ({ type: 'file' }),
    readText: vi.fn(),
    writeText: vi.fn(),
  }
  const ctx: ErcContext = {
    fs,
    sandboxPolicy: { resolve: () => ({}) },
    skills: { register: registerSkill },
    tools: {
      register(tool) {
        tools.set(tool.name, tool)
        return () => { tools.delete(tool.name) }
      },
    },
  }
  const exec = {
    signal: new AbortController().signal,
    agent: { session: { header: { cwd: root } } },
  } as ToolRunContext
  return { ctx, tools, exec, registerSkill, unregister }
}

describe('local ERC plugin', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('registers the netlist, circuit rules, datasheet and review tools used by the review skill', () => {
    const { ctx, tools, registerSkill, unregister } = fixture()
    const dispose = apply(ctx)
    const names = ['kicad_export_netlist', 'kicad_check_circuit_rules', 'kicad_erc_lookup_datasheet', 'kicad_publish_review']
    expect([...tools.keys()]).toEqual(names)
    expect(registerSkill).toHaveBeenCalledWith(expect.objectContaining({
      name: 'kicad-erc-review', source: 'runtime',
    }))
    for (const name of names) {
      expect(registerSkill).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining(name) }))
    }
    expect(registerSkill).not.toHaveBeenCalledWith(expect.objectContaining({
      content: expect.stringContaining('kicad_erc_run_native'),
    }))
    dispose()
    expect(tools.size).toBe(0)
    expect(unregister).toHaveBeenCalledOnce()
  })

  it('rejects netlist export for schematics outside the workspace', async () => {
    const { ctx, tools, exec } = fixture()
    apply(ctx)
    const result = await tools.get('kicad_export_netlist')!.execute({ schematicPath: '../other.kicad_sch' }, exec)
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('current workspace') })
    expect(ctx.fs.writeText).not.toHaveBeenCalled()
  })

  it('exports and publishes the native netlist', async () => {
    const { ctx, tools, exec } = fixture()
    const native = vi.spyOn(runner, 'exportNativeNetlist').mockImplementation(
      async (_runtime, schematic, _workspace, _signal, publish) => ({
        ok: true, schematicPath: schematic, files: {
          netlist: await publish('netlist.xml', 'native output'),
          reviewInput: await publish('review-input.json', '{}'),
        },
      }),
    )
    apply(ctx)
    const result = await tools.get('kicad_export_netlist')!.execute({ schematicPath: 'saved.kicad_sch' }, exec)
    expect(native).toHaveBeenCalledOnce()
    expect(native.mock.calls[0]?.[1]).toBe(resolve('review-workspace', 'saved.kicad_sch'))
    expect(result).toMatchObject({ ok: true, files: {
      netlist: expect.stringContaining('netlist.xml'), reviewInput: expect.stringContaining('review-input.json'),
    } })
    expect(ctx.fs.writeText).toHaveBeenCalledTimes(2)
  })

  it('retries export with the host CLI path for one invocation', async () => {
    const { ctx, tools, exec, registerSkill } = fixture()
    const native = vi.spyOn(runner, 'exportNativeNetlist')
      .mockRejectedValueOnce(new runner.KiCadCliStartError('kicad-cli failed: ENOENT'))
      .mockResolvedValue({ ok: true, schematicPath: 'saved.kicad_sch', files: {
        netlist: 'netlist.xml', reviewInput: 'review-input.json',
      } })
    apply(ctx, { kicadCliPath: 'configured-kicad-cli' })
    const { execute } = tools.get('kicad_export_netlist')!
    const input = { schematicPath: 'saved.kicad_sch' }
    const kicadCliPath = resolve('KiCad install', 'bin', process.platform === 'win32' ? 'kicad-cli.exe' : 'kicad-cli')

    await expect(execute(input, exec)).resolves.toMatchObject({ ok: false, code: 'CLI_START_FAILED' })
    await expect(execute({ ...input, kicadCliPath }, exec)).resolves.toMatchObject({
      ok: true, files: { reviewInput: 'review-input.json' },
    })
    await execute(input, exec)
    expect(native.mock.calls.map(([runtime]) => runtime.kicadCli)).toEqual([
      'configured-kicad-cli', kicadCliPath, 'configured-kicad-cli',
    ])
    expect(registerSkill).toHaveBeenCalledWith(expect.objectContaining({
      content: expect.stringContaining('get_eda_host_info'),
    }))
  })

  it.each(['', 'bin/kicad-cli', resolve('bin', 'python')])(
    'rejects an invalid CLI override (%s) before export',
    async (kicadCliPath) => {
      const { ctx, tools, exec } = fixture()
      const native = vi.spyOn(runner, 'exportNativeNetlist')
      apply(ctx)
      await expect(tools.get('kicad_export_netlist')!.execute({
        schematicPath: 'saved.kicad_sch', kicadCliPath,
      }, exec)).resolves.toMatchObject({
        ok: false, error: expect.stringContaining('absolute local path to kicad-cli'),
      })
      expect(native).not.toHaveBeenCalled()
      expect(ctx.fs.writeText).not.toHaveBeenCalled()
    },
  )

  it('runs selected circuit rules on the existing XML and publishes their own report', async () => {
    const { ctx, tools, exec } = fixture()
    const netlistPath = resolve('review-workspace', 'netlist.xml')
    const stdout = JSON.stringify({
      netlistSha256: 'fixture-hash', rules: ['SP-001'], findings: [{ rule_id: 'SP-001' }],
      summary: { findings: 1, byRule: { 'SP-001': 1 } },
    })
    const run = vi.spyOn(runner, 'runCommand').mockResolvedValue({ code: 0, stdout })
    apply(ctx)
    const result = await tools.get('kicad_check_circuit_rules')!.execute({
      netlistPath: 'netlist.xml', rules: ['SP-001', 'SP-001'],
    }, exec)
    expect(run).toHaveBeenCalledOnce()
    expect(run.mock.calls[0]?.[1]).toEqual([
      '-B', '-X', 'utf8', expect.stringContaining(join('scripts', 'circuit_rules.py')), '--rule=SP-001', netlistPath,
    ])
    expect(result).toMatchObject({
      ok: true, netlistPath, netlistSha256: 'fixture-hash', rules: ['SP-001'],
      summary: { findings: 1 }, files: { circuitRules: expect.stringContaining('circuit-rules.json') },
    })
    expect(ctx.fs.writeText).toHaveBeenCalledOnce()
  })

  it('rejects out-of-workspace XML before running circuit rules', async () => {
    const { ctx, tools, exec } = fixture()
    const run = vi.spyOn(runner, 'runCommand')
    apply(ctx)
    const result = await tools.get('kicad_check_circuit_rules')!.execute({ netlistPath: '../external.xml' }, exec)
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('current workspace') })
    expect(run).not.toHaveBeenCalled()
    expect(ctx.fs.writeText).not.toHaveBeenCalled()
  })

  const snapshotPath = '.erc-review/netlist-1234/review-input.json'
  const schematicPath = resolve('review-workspace', 'saved.kicad_sch')
  const revision = 'a'.repeat(64)
  const snapshot = {
    schematicPath, sourceHashes: { [schematicPath]: revision },
    netlistSha256: createHash('sha256').update('native output').digest('hex'),
  }
  const requested = {
    schematicPath, reviewInputPath: snapshotPath,
    findings: [{
      title: 'Unconnected signal', status: 'confirmed', severity: 'high',
      targets: [{ reference: 'U1', pin: '4' }, { reference: 'U1', pin: '99' }],
    }],
  }

  it('publishes a review with verified physical targets and retains unmatched targets', async () => {
    const { ctx, tools, exec } = fixture()
    vi.mocked(ctx.fs.readText).mockResolvedValueOnce(JSON.stringify(snapshot)).mockResolvedValueOnce('native output')
    vi.spyOn(runner, 'runCommand').mockResolvedValue({ code: 0, stdout: JSON.stringify({
      sourceHashes: snapshot.sourceHashes,
      locations: [{ reference: 'U1', path: schematicPath, uuid: 'symbol', sheetPath: '/root', pins: ['4'] }],
    }) })
    apply(ctx)
    const result = await tools.get('kicad_publish_review')!.execute(requested, exec)
    expect(result).toMatchObject({
      ok: true, version: 1, artifact: expect.stringContaining('review.json'),
      findings: [{ targets: requested.findings[0]!.targets, locations: [{
        reference: 'U1', pin: '4', path: schematicPath, sheetPath: '/root', uuid: 'symbol', revision,
      }] }],
    })
    expect(ctx.fs.writeText).toHaveBeenCalledOnce()
  })

  it('rejects stale review input without publishing a card', async () => {
    const { ctx, tools, exec } = fixture()
    vi.mocked(ctx.fs.readText).mockResolvedValueOnce(JSON.stringify(snapshot)).mockResolvedValueOnce('native output')
    vi.spyOn(runner, 'runCommand').mockResolvedValue({ code: 0, stdout: JSON.stringify({
      sourceHashes: { [schematicPath]: 'b'.repeat(64) }, locations: [],
    }) })
    apply(ctx)
    const result = await tools.get('kicad_publish_review')!.execute(requested, exec)
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('changed after netlist export') })
    expect(ctx.fs.writeText).not.toHaveBeenCalled()
  })

  it('rejects unsupported datasheet content types', async () => {
    const { ctx, tools, exec } = fixture()
    apply(ctx)
    const result = await tools.get('kicad_erc_lookup_datasheet')!.execute({
      mpn: 'INA226AIDGSR', contentTypes: [18],
    }, exec)
    expect(result).toMatchObject({ status: 'error', error: expect.stringContaining('1 to 17') })
  })

  it('resolves an exact part and passes the API URL unchanged to the existing label lookup', async () => {
    const { ctx, tools, exec } = fixture()
    const url = '//file.elecfans.com/sample.pdf'
    const fetch = vi.fn().mockResolvedValue(Response.json({ datasheetUrl: url }))
    vi.stubGlobal('fetch', fetch)
    const stdout = JSON.stringify({ status: 'ok', url_hash: 'sample', sections: { 5: [{}] } })
    const command = vi.spyOn(runner, 'runCommand').mockResolvedValue({ code: 0, stdout })
    apply(ctx)
    const result = await tools.get('kicad_erc_lookup_datasheet')!.execute({
      manufacturer_id: '8598', mpn: 'TEST+PART/1', contentTypes: [5],
    }, exec)

    const [endpoint] = fetch.mock.calls[0] as [URL]
    expect(endpoint.pathname).toBe('/prod-api/outside/datasheet/v1/components/datasheet-url')
    expect(Object.fromEntries(endpoint.searchParams)).toEqual({ mfgId: '8598', mpn: 'TEST+PART/1' })
    expect(command.mock.calls[0]?.[1].slice(-4)).toEqual(['--url', url, '--content-type', '5'])
    expect(result).toMatchObject({ status: 'ok', url, sectionCounts: { 5: 1 } })
    expect(ctx.fs.writeText).toHaveBeenCalledOnce()
  })

  it('resolves a unique exact MPN and ignores fuzzy results', async () => {
    const { ctx, tools, exec } = fixture()
    const url = '//file.elecfans.com/sample.pdf?filename=original.pdf'
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ code: 200000, pages: 1, result: [
        { mpn: 'INA226AIDGST', manufacturer_id: 42, manufacturer: 'Other' },
        { mpn: 'INA226AIDGSR', manufacturer_id: 7614, manufacturer: 'TI' },
      ] }))
      .mockResolvedValueOnce(Response.json({ datasheetUrl: url }))
    vi.stubGlobal('fetch', fetch)
    const stdout = JSON.stringify({ status: 'ok', url_hash: 'sample', sections: { 5: [{}] } })
    const command = vi.spyOn(runner, 'runCommand').mockResolvedValue({ code: 0, stdout })
    apply(ctx)
    const result = await tools.get('kicad_erc_lookup_datasheet')!.execute({
      mpn: 'ina226aidgsr', contentTypes: [5],
    }, exec)

    expect(fetch.mock.calls[0]?.[0]).toBe('https://kiapi.eda.cn/api/chiplet/products/kicad/queryPage')
    const endpoint = fetch.mock.calls[1]?.[0] as URL
    expect(Object.fromEntries(endpoint.searchParams)).toEqual({ mfgId: '7614', mpn: 'INA226AIDGSR' })
    expect(command.mock.calls[0]?.[1].slice(-4)).toEqual(['--url', url, '--content-type', '5'])
    expect(result).toMatchObject({
      status: 'ok', url, sectionCounts: { 5: 1 },
      resolvedPart: { manufacturer_id: '7614', manufacturer: 'TI', mpn: 'INA226AIDGSR' },
    })
  })

  it('checks later catalogue pages before choosing a manufacturer', async () => {
    const { ctx, tools, exec } = fixture()
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ code: 200000, pages: 2, result: [
        { mpn: 'PC817C', manufacturer_id: 9783, manufacturer: 'UMW' },
      ] }))
      .mockResolvedValueOnce(Response.json({ code: 200000, pages: 2, result: [
        { mpn: 'PC817C', manufacturer_id: 9428, manufacturer: 'Slkor' },
      ] }))
    vi.stubGlobal('fetch', fetch)
    const command = vi.spyOn(runner, 'runCommand')
    apply(ctx)
    const result = await tools.get('kicad_erc_lookup_datasheet')!.execute({ mpn: 'PC817C' }, exec)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(JSON.parse(fetch.mock.calls[1]?.[1].body).pageNum).toBe(2)
    expect(result).toMatchObject({
      status: 'ambiguous', reason: 'ambiguous_mpn',
      candidates: [
        { manufacturer_id: '9783', manufacturer: 'UMW' },
        { manufacturer_id: '9428', manufacturer: 'Slkor' },
      ],
    })
    expect(command).not.toHaveBeenCalled()
  })

  it('returns not found when the catalogue only finds similar part numbers', async () => {
    const { ctx, tools, exec } = fixture()
    const fetch = vi.fn().mockResolvedValue(Response.json({ code: 200000, pages: 1, result: [
      { mpn: 'INA226AIDGST', manufacturer_id: 7614, manufacturer: 'TI' },
    ] }))
    vi.stubGlobal('fetch', fetch)
    const command = vi.spyOn(runner, 'runCommand')
    apply(ctx)
    const result = await tools.get('kicad_erc_lookup_datasheet')!.execute({ mpn: 'INA226AIDGSR' }, exec)
    expect(result).toMatchObject({ status: 'not_found', reason: 'mpn_not_found' })
    expect(fetch).toHaveBeenCalledOnce()
    expect(command).not.toHaveBeenCalled()
  })

  it('looks up the original URL internally and queries the default sections', async () => {
    const { ctx, tools, exec } = fixture()
    const url = 'https://example.invalid/part.pdf'
    const fetch = vi.fn().mockResolvedValue(Response.json({ datasheetUrl: url }))
    vi.stubGlobal('fetch', fetch)
    const response = { status: 'not_found', reason: 'url_not_indexed', sections: {} }
    const command = vi.spyOn(runner, 'runCommand').mockResolvedValue({
      code: 3, stdout: JSON.stringify(response),
    })
    apply(ctx)
    const lookup = tools.get('kicad_erc_lookup_datasheet')!
    expect(lookup.parameters).toMatchObject({
      properties: { mpn: { type: 'string' } }, required: ['mpn'],
    })
    expect(lookup.parameters.properties).not.toHaveProperty('url')
    const result = await lookup.execute({ mpn: 'INA226AIDGSR', manufacturer_id: '7614' }, exec)

    expect(result).toEqual({ ...response, url })
    expect(fetch).toHaveBeenCalledOnce()
    expect(command.mock.calls[0]?.[1].slice(-8)).toEqual([
      '--url', url, '--content-type', '4', '--content-type', '5', '--content-type', '6',
    ])
  })

  it.each([
    { url: 'https://example.invalid/part.pdf' },
    { manufacturer_id: '7614' },
  ])('requires an MPN for lookup input %j', async (args) => {
    const { ctx, tools, exec } = fixture()
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    apply(ctx)
    await expect(tools.get('kicad_erc_lookup_datasheet')!.execute(args, exec))
      .rejects.toThrow('missing required property "mpn"')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('validates the manufacturer id before contacting the API', async () => {
    const { ctx, tools, exec } = fixture()
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    apply(ctx)
    const result = await tools.get('kicad_erc_lookup_datasheet')!.execute({
      manufacturer_id: 'TI', mpn: 'INA226AIDGSR',
    }, exec)
    expect(result).toMatchObject({ status: 'error', error: expect.stringContaining('1 to 20 digits') })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reports a missing part URL without running the label lookup', async () => {
    const { ctx, tools, exec } = fixture()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ datasheetUrl: null })))
    const command = vi.spyOn(runner, 'runCommand')
    apply(ctx)
    const result = await tools.get('kicad_erc_lookup_datasheet')!.execute({
      manufacturer_id: '8598', mpn: 'sample',
    }, exec)
    expect(result).toEqual({ status: 'not_found', reason: 'datasheet_url_not_found', sections: {} })
    expect(command).not.toHaveBeenCalled()
  })

  it('accepts configured process exit codes and rejects other failures', async () => {
    const signal = new AbortController().signal
    await expect(runner.runCommand(process.execPath, ['-e', 'process.exit(3)'], process.cwd(), 5000, signal, [0, 3]))
      .resolves.toMatchObject({ code: 3 })
    await expect(runner.runCommand(process.execPath, ['-e', 'process.exit(2)'], process.cwd(), 5000, signal, [0, 3]))
      .rejects.toThrow('exit 2')
  })
})
