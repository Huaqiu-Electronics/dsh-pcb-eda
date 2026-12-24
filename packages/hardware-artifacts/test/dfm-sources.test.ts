/**
 * Multi-source DFM export abstraction and generalized `/dfm/export` routing.
 */
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GerberDfmExporter, HqpcbLiteDfmExporter, isGerberLayerFile, unpackGerberZip,
} from '../src/dfm-export.js'
import { createHardwareHandler } from '../src/routes.js'
import { HardwareArtifactService } from '../src/service.js'

let root: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'hw-dfm-sources-')))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function write(relative: string, content = ''): string {
  const path = join(root, relative)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
  return path
}

function kicadService(extra: ConstructorParameters<typeof HardwareArtifactService>[0] = {}): HardwareArtifactService {
  write('KiCad.app/Contents/MacOS/kicad-cli', '')
  write('KiCad.app/Contents/MacOS/kicad', '')
  return new HardwareArtifactService({
    kicadRoot: join(root, 'KiCad.app'),
    probeVersion: () => '10.0.7',
    cacheRoot: join(root, '.cache'),
    runCommand: async (_command, args) => {
      const out = args[args.indexOf('--output') + 1] ?? ''
      if (args[2] === 'gerbers') {
        mkdirSync(out, { recursive: true })
        writeFileSync(join(out, 'main-F_Cu.gbr'), 'G04 plot*\n')
      } else if (args[2] === 'drill') {
        writeFileSync(join(out, 'main.drl'), 'M48\n')
      }
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
    },
    ...extra,
  })
}

interface RecordedCall {
  readonly url: string
  readonly method: string
  readonly body?: Record<string, unknown>
}

function hqpcbLiteFetch(options: {
  readonly zip?: Uint8Array
  readonly failImport?: boolean
  readonly statusOk?: boolean
} = {}): { fetchImpl: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = []
  const zip = options.zip ?? zipSync({
    'board/CopperTop.GTL': new TextEncoder().encode('G04 top*\n'),
    'board/CopperBottom.GBL': new TextEncoder().encode('G04 bot*\n'),
    'board/BoardOutline.GKO': new TextEncoder().encode('G04 edge*\n'),
    'board/PTH.drl': new TextEncoder().encode('M48\n'),
  })
  const fetchImpl = (async (input: unknown, init?: { method?: string; body?: unknown }) => {
    const url = String(input)
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : undefined
    calls.push({ url, method: init?.method ?? 'GET', ...(body === undefined ? {} : { body }) })
    if (url.endsWith('/hqpcb-lite/status')) {
      return new Response(JSON.stringify({ ok: options.statusOk !== false }), {
        status: options.statusOk === false ? 404 : 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url.endsWith('/api/pcb/import/altium') || url.endsWith('/api/pcb/import/allegro')) {
      if (options.failImport === true) {
        return new Response(JSON.stringify({ ok: false, error: 'unsupported board encoding' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ ok: true, session: { id: 'hq-session-1' } }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url.endsWith('/api/pcb/gerber')) {
      return new Response(Buffer.from(zip), {
        status: 200,
        headers: { 'content-type': 'application/zip' },
      })
    }
    return new Response('not found', { status: 404 })
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

describe('Gerber input validation and archive safety', () => {
  it('recognizes extended, Protel and Allegro Gerber suffixes, and excludes drills/metadata', () => {
    for (const name of ['top.gbr', 'top.ger', 'CopperTop.GTL', 'CopperBottom.GBL', 'outline.GM1', 'BoardOutline.GKO', 'top.art']) {
      expect(isGerberLayerFile(name), name).toBe(true)
    }
    for (const name of ['main.drl', 'PTH.xln', 'board.gbrjob', 'bom.csv', 'readme.txt']) {
      expect(isGerberLayerFile(name), name).toBe(false)
    }
  })

  it('rejects zip-slip entries and never writes outside the target directory', () => {
    const target = join(root, 'unpack-target')
    const evil = zipSync({ '../escape.gbr': new TextEncoder().encode('bad') })
    expect(() => unpackGerberZip(evil, target)).toThrow(/unsafe path/)
    expect(existsSync(join(root, 'escape.gbr'))).toBe(false)

    const absolute = zipSync({ '/abs.gbr': new TextEncoder().encode('bad') })
    expect(() => unpackGerberZip(absolute, target)).toThrow(/unsafe path/)

    const corrupt = new TextEncoder().encode('not a zip at all')
    expect(() => unpackGerberZip(corrupt, target)).toThrow(/not a readable zip/)
  })

  it('flattens a single wrapper folder from a Gerber zip and validates non-empty layers', async () => {
    const zipPath = write('gerbers.zip', '')
    writeFileSync(zipPath, zipSync({
      'MyExport/top.gbr': new TextEncoder().encode('G04 top*\n'),
      'MyExport/drill.drl': new TextEncoder().encode('M48\n'),
    }))
    const service = kicadService()
    const dataset = await service.exportDfmDataset({ source: 'gerber', inputPath: zipPath })
    expect(dataset.directory.startsWith(join(root, '.cache', 'dfm'))).toBe(true)
    expect(dataset.files.map(file => file.name)).toEqual(['drill.drl', 'top.gbr'])
    expect(service.releaseGerberDataset(dataset.datasetId)).toBe(true)
    expect(existsSync(dataset.directory)).toBe(false)
  })

  it('reuses an existing Gerber directory without regeneration and never deletes user files', async () => {
    const dir = join(root, 'user-gerbers')
    write('user-gerbers/CopperTop.GTL', 'G04 top*\n')
    write('user-gerbers/board.drl', 'M48\n')
    const runCommand = vi.fn(async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false }))
    const service = kicadService({ runCommand })

    const dataset = await service.exportDfmDataset({ source: 'gerber', inputPath: dir })
    expect(dataset.directory).toBe(realpathSync(dir))
    expect(dataset.files.map(file => file.name)).toEqual(['CopperTop.GTL', 'board.drl'])
    expect(runCommand).not.toHaveBeenCalled()

    expect(service.releaseGerberDataset(dataset.datasetId)).toBe(true)
    expect(service.releaseGerberDataset(dataset.datasetId)).toBe(false)
    expect(existsSync(join(dir, 'CopperTop.GTL'))).toBe(true)

    // Shutdown cleanup after a second export also leaves user data intact.
    const second = await service.exportDfmDataset({ source: 'gerber', inputPath: dir })
    expect(second.datasetId).not.toBe(dataset.datasetId)
    service.discardDfmDatasets()
    expect(existsSync(dir)).toBe(true)
    expect(readdirSync(dir)).toHaveLength(2)
  })

  it('rejects empty and drill-only Gerber datasets', async () => {
    const emptyDir = join(root, 'empty-gerber')
    mkdirSync(emptyDir)
    const drillOnly = join(root, 'drill-only')
    write('drill-only/main.drl', 'M48\n')
    const service = kicadService()
    await expect(service.exportDfmDataset({ source: 'gerber', inputPath: emptyDir })).rejects.toMatchObject({
      code: 'invalid-gerber-dataset', status: 400,
    })
    await expect(service.exportDfmDataset({ source: 'gerber', inputPath: drillOnly })).rejects.toMatchObject({
      code: 'invalid-gerber-dataset', status: 400,
    })
  })

  it('exports via HqpcbLiteDfmExporter directly with supports() routing', async () => {
    const { fetchImpl, calls } = hqpcbLiteFetch()
    const exporter = new HqpcbLiteDfmExporter({
      kind: 'allegro',
      origin: () => 'http://127.0.0.1:3080',
      fetchImpl,
    })
    const brd = write('board.brd', 'brd-bytes')
    const out = join(root, 'allegro-out')
    expect(exporter.supports({ source: 'allegro', inputPath: brd, outputDirectory: out })).toBe(true)
    expect(exporter.supports({ source: 'altium', inputPath: brd, outputDirectory: out })).toBe(false)
    const result = await exporter.export({ source: 'allegro', inputPath: brd, outputDirectory: out })
    expect(result.gerberDirectory).toBe(out)
    expect(calls.map(call => new URL(call.url).pathname)).toEqual([
      '/hqpcb-lite/api/pcb/import/allegro',
      '/hqpcb-lite/api/pcb/gerber',
    ])
    expect(calls[0]?.body).toMatchObject({ brd: realpathSync(brd), overwrite: true })
    expect(existsSync(join(out, 'board.hqpcbx'))).toBe(false)
    expect(existsSync(join(out, '.hqpcb-lite'))).toBe(false)
    expect(existsSync(join(out, 'CopperTop.GTL'))).toBe(true)
  })
})

describe('AD and Allegro DFM export through HQ PCB Lite', () => {
  it('converts Altium .PcbDoc via HQ PCB Lite HTTP API, flattens wrapper and cleans work files', async () => {
    const { fetchImpl, calls } = hqpcbLiteFetch()
    const service = kicadService({ hqpcbLiteOrigin: () => 'http://127.0.0.1:3080', fetchImpl })
    const pcbdoc = write('Design.PcbDoc', 'ole-bytes')
    const dataset = await service.exportDfmDataset({ source: 'altium', inputPath: pcbdoc })
    expect(dataset.boardPath).toBe(realpathSync(pcbdoc))
    expect(dataset.files.map(file => file.name)).toEqual([
      'BoardOutline.GKO', 'CopperBottom.GBL', 'CopperTop.GTL', 'PTH.drl',
    ])
    const paths = calls.map(call => new URL(call.url).pathname)
    expect(paths).toEqual(['/hqpcb-lite/api/pcb/import/altium', '/hqpcb-lite/api/pcb/gerber'])
    expect(calls[0]?.body?.pcbdoc).toBe(realpathSync(pcbdoc))
    expect(calls[0]?.body?.overwrite).toBe(true)
    expect(calls[1]?.body).toEqual({ session: 'hq-session-1', vendor: 'auto' })
    expect(existsSync(join(dataset.directory, '.hqpcb-lite'))).toBe(false)
    expect(service.releaseGerberDataset(dataset.datasetId)).toBe(true)
    expect(existsSync(dataset.directory)).toBe(false)
  })

  it('converts Allegro .brd via /import/allegro and maps upstream failures to hqpcb-lite-failed with cleanup', async () => {
    const ok = hqpcbLiteFetch()
    const service = kicadService({ hqpcbLiteOrigin: () => 'http://127.0.0.1:3080', fetchImpl: ok.fetchImpl })
    const brd = write('allegro.brd', 'brd')
    const dataset = await service.exportDfmDataset({ source: 'allegro', inputPath: brd })
    expect(ok.calls[0]?.url).toContain('/hqpcb-lite/api/pcb/import/allegro')
    expect(ok.calls[0]?.body?.brd).toBe(realpathSync(brd))
    service.releaseGerberDataset(dataset.datasetId)

    const failing = hqpcbLiteFetch({ failImport: true })
    const failingService = kicadService({
      hqpcbLiteOrigin: () => 'http://127.0.0.1:3080',
      fetchImpl: failing.fetchImpl,
      cacheRoot: join(root, '.cache-fail'),
    })
    await expect(failingService.exportDfmDataset({ source: 'altium', inputPath: write('bad.PcbDoc') }))
      .rejects.toMatchObject({ code: 'hqpcb-lite-failed', status: 502 })
    expect(existsSync(join(root, '.cache-fail', 'dfm')) && readdirSync(join(root, '.cache-fail', 'dfm')).length > 0).toBe(false)
  })

  it('refuses non-loopback HQ PCB Lite origins and missing origin cleanly', async () => {
    const remote = new HqpcbLiteDfmExporter({ kind: 'altium', origin: () => 'https://remote.example.test' })
    const missing = new HqpcbLiteDfmExporter({ kind: 'altium', origin: () => undefined })
    const req = { source: 'altium' as const, inputPath: write('safe.PcbDoc'), outputDirectory: join(root, 'o') }
    await expect(remote.export(req)).rejects.toMatchObject({ code: 'hqpcb-lite-unavailable' })
    await expect(missing.export(req)).rejects.toMatchObject({ code: 'hqpcb-lite-unavailable' })
  })

  it('preserves KiCad export behavior and rejects mismatched source extensions', async () => {
    const drillOutputs: string[] = []
    const service = kicadService({
      runCommand: async (_command, args) => {
        const out = args[args.indexOf('--output') + 1] ?? ''
        if (args[2] === 'gerbers') {
          mkdirSync(out, { recursive: true })
          writeFileSync(join(out, 'main-F_Cu.gbr'), 'G04 plot*\n')
        } else if (args[2] === 'drill') {
          drillOutputs.push(out)
          writeFileSync(join(out, 'main.drl'), 'M48\n')
        }
        return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
      },
    })
    const board = write('board.kicad_pcb', '(kicad_pcb)')
    const dataset = await service.exportDfmDataset({ source: 'kicad', inputPath: board })
    expect(dataset.files.map(file => file.name)).toEqual(['main-F_Cu.gbr', 'main.drl'])
    // KiCad 8/9 drill CLI requires `--output` to end with a path separator.
    expect(drillOutputs).toHaveLength(1)
    expect(/[\\/]$/.test(drillOutputs[0] ?? '')).toBe(true)
    service.releaseGerberDataset(dataset.datasetId)

    await expect(service.exportDfmDataset({ source: 'altium', inputPath: board }))
      .rejects.toMatchObject({ code: 'unsupported-artifact', status: 415 })
    await expect(service.exportDfmDataset({ source: 'kicad', inputPath: write('x.brd') }))
      .rejects.toMatchObject({ code: 'unsupported-artifact', status: 415 })

    const kicad = new GerberDfmExporter()
    expect(kicad.supports({ source: 'gerber', inputPath: '', outputDirectory: '' })).toBe(true)
    expect(kicad.supports({ source: 'kicad', inputPath: '', outputDirectory: '' })).toBe(false)
  })

  it('aborts an in-progress KiCad export and removes partial dataset output', async () => {
    const controller = new AbortController()
    write('KiCad.app/Contents/MacOS/kicad-cli', '')
    write('KiCad.app/Contents/MacOS/kicad', '')
    const service = new HardwareArtifactService({
      kicadRoot: join(root, 'KiCad.app'),
      probeVersion: () => '10.0.7',
      cacheRoot: join(root, '.cache-cancel'),
      runCommand: async (_command, args) => {
        const out = args[args.indexOf('--output') + 1] ?? ''
        mkdirSync(out, { recursive: true })
        writeFileSync(join(out, 'partial.gbr'), 'partial')
        controller.abort()
        return { exitCode: null, stdout: '', stderr: '', timedOut: true }
      },
    })
    await expect(service.exportDfmDataset({
      source: 'kicad',
      inputPath: write('cancel.kicad_pcb'),
      signal: controller.signal,
    })).rejects.toBeDefined()
    const base = join(root, '.cache-cancel', 'dfm')
    expect(existsSync(base) ? readdirSync(base) : []).toEqual([])
  })
})

type Handler = (req: IncomingMessage, res: ServerResponse) => void

async function callRoute(handler: Handler, path: string, body: unknown) {
  const payload = [Buffer.from(JSON.stringify(body))]
  const request = Object.assign(Readable.from(payload), {
    method: 'POST',
    url: path,
    headers: { host: '127.0.0.1:3080', 'content-type': 'application/json' },
  }) as unknown as IncomingMessage
  return await new Promise<{ status: number; body: Record<string, unknown> }>((resolve, reject) => {
    const response = {
      statusCode: 0,
      writeHead(status: number) { this.statusCode = status },
      end(text: string | Uint8Array) {
        const raw = typeof text === 'string' ? text : Buffer.from(text).toString('utf8')
        resolve({ status: this.statusCode, body: JSON.parse(raw) as Record<string, unknown> })
      },
    }
    void Promise.resolve(handler(request, response as unknown as ServerResponse)).catch(reject)
  })
}

describe('POST /api/v1/hardware/dfm/export source dispatch and compatibility', () => {
  it('keeps legacy KiCad `{ path }` callers working with default source and stable response fields', async () => {
    const service = kicadService()
    write('ws/board.kicad_pcb', '(kicad_pcb)')
    const handler = createHardwareHandler(service, {
      resolveWorkspace: sessionId => (sessionId === 's1' ? join(root, 'ws') : undefined),
    })
    const res = await callRoute(handler, '/api/v1/hardware/dfm/export', { path: 'board.kicad_pcb', session: 's1' })
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    const dataset = res.body.dataset as Record<string, unknown>
    for (const key of ['datasetId', 'directory', 'boardPath', 'revision', 'generatedAt', 'files', 'totalBytes']) {
      expect(dataset[key], key).toBeDefined()
    }
    service.releaseGerberDataset(dataset.datasetId as string)
  })

  it('dispatches source + inputPath and resolves relative inputPath against session workspace', async () => {
    const exportDfmDataset = vi.fn(async () => ({
      datasetId: 'dfm-mabc1234-deadbeef', directory: '/tmp/x', boardPath: '/tmp/in',
      revision: 'r', generatedAt: new Date().toISOString(), files: [{ name: 'a.gbr', bytes: 1 }], totalBytes: 1,
    }))
    const fakeService = { exportDfmDataset, releaseGerberDataset: () => false } as unknown as HardwareArtifactService
    const handler = createHardwareHandler(fakeService, { resolveWorkspace: () => join(root, 'ws') })
    write('ws/gerbers/top.gbr')
    const res = await callRoute(handler, '/api/v1/hardware/dfm/export', {
      source: 'gerber', inputPath: 'gerbers', session: 's1',
    })
    expect(res.status).toBe(200)
    expect(exportDfmDataset).toHaveBeenCalledWith(expect.objectContaining({
      source: 'gerber',
      inputPath: join(root, 'ws', 'gerbers'),
    }))
  })

  it('rejects invalid source, missing input path and wrong board extension with 400/415', async () => {
    const service = kicadService()
    const handler = createHardwareHandler(service)
    const badSource = await callRoute(handler, '/api/v1/hardware/dfm/export', { source: 'protel', inputPath: '/tmp/a.gbr' })
    expect(badSource.status).toBe(400)
    expect((badSource.body.error as { code: string }).code).toBe('invalid-request')

    const missing = await callRoute(handler, '/api/v1/hardware/dfm/export', { source: 'gerber' })
    expect(missing.status).toBe(400)

    const mismatch = await callRoute(handler, '/api/v1/hardware/dfm/export', { source: 'altium', inputPath: write('not-pcb.txt') })
    expect(mismatch.status).toBe(415)
    expect((mismatch.body.error as { code: string }).code).toBe('unsupported-artifact')
  })
})
