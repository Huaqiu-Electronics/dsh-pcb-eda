/**
 * The installer handoff: one small, versioned file between two processes.
 *
 * These tests pin the properties that make the handoff safe to trust as a
 * *request* — schema refusal instead of guessing, quarantine of a broken file,
 * consumption only after acceptance, and delivery to a process that is already
 * running (`docs/tasks/more-robust-way.md` §3).
 */
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  PRODUCT_HOME_DIR_NAME, SETUP_REQUEST_FILENAME, SETUP_REQUEST_VERSION, SetupRequestSource,
  decodeSetupRequest, parseSetupRequest, productHome, readSetupRequest, remainingComponents, setupRequestPath,
} from '../../src/toolchain/setup-request.js'
import { ToolchainManager } from '../../src/toolchain/manager.js'

/** NSIS writes with `FileWrite` on a Unicode build, which is UTF-16LE with a BOM. */
function utf16le(text: string): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])
}

const valid = JSON.stringify({
  version: SETUP_REQUEST_VERSION,
  source: 'installer',
  components: ['kicad', 'solidcraft'],
  requestedAt: '2026-12-11T00:00:00.000Z',
})

describe('handoff document', () => {
  it('accepts the document the installer writes', () => {
    const parsed = parseSetupRequest(valid)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.request).toEqual({
      version: 1, source: 'installer', components: ['kicad', 'solidcraft'],
      requestedAt: '2026-12-11T00:00:00.000Z',
    })
  })

  it('decodes UTF-16LE and BOM-prefixed UTF-8 as well as plain UTF-8', () => {
    const plain = Buffer.from(valid, 'utf8')
    const utf8Bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), plain])
    // A UTF-16LE writer that omits the mark is still the installer's own output.
    const utf16NoBom = Buffer.from(valid, 'utf16le')
    for (const bytes of [plain, utf8Bom, utf16le(valid), utf16NoBom]) {
      const decoded = decodeSetupRequest(bytes)
      expect(decoded.charCodeAt(0)).not.toBe(0xfeff)
      expect(parseSetupRequest(decoded).ok).toBe(true)
    }
  })

  it('refuses a version it does not know instead of guessing the format', () => {
    const parsed = parseSetupRequest(JSON.stringify({ ...JSON.parse(valid), version: 2 }))
    expect(parsed).toMatchObject({ ok: false, code: 'unsupported-version' })
  })

  it('refuses a document another writer produced', () => {
    const parsed = parseSetupRequest(JSON.stringify({ ...JSON.parse(valid), source: 'settings' }))
    expect(parsed).toMatchObject({ ok: false, code: 'not-installer' })
  })

  it('refuses an unknown component, an empty list and non-JSON', () => {
    expect(parseSetupRequest(JSON.stringify({ ...JSON.parse(valid), components: ['altium'] })))
      .toMatchObject({ ok: false, code: 'unknown-component' })
    expect(parseSetupRequest(JSON.stringify({ ...JSON.parse(valid), components: [] })))
      .toMatchObject({ ok: false, code: 'no-components' })
    expect(parseSetupRequest('{')).toMatchObject({ ok: false, code: 'invalid-json' })
    expect(parseSetupRequest('[]')).toMatchObject({ ok: false, code: 'invalid-shape' })
  })

  it('deduplicates a component named twice', () => {
    const parsed = parseSetupRequest(JSON.stringify({
      version: 1, source: 'installer', components: ['kicad', 'kicad'],
    }))
    expect(parsed.ok && parsed.request.components).toEqual(['kicad'])
  })

  it('keeps only the components the Host does not already resolve', () => {
    const parsed = parseSetupRequest(valid)
    if (!parsed.ok) throw new Error('fixture must parse')
    expect(remainingComponents(parsed.request, { kicad: true, solidcraft: false })).toEqual(['solidcraft'])
    expect(remainingComponents(parsed.request, { kicad: true, solidcraft: true })).toEqual([])
    expect(remainingComponents(parsed.request, { kicad: false, solidcraft: false })).toEqual(['kicad', 'solidcraft'])
  })

  it('lives in the product home, following an explicit DSH_HOME', () => {
    expect(setupRequestPath({}, 'C:\\Users\\someone')).toBe(join('C:\\Users\\someone', PRODUCT_HOME_DIR_NAME, SETUP_REQUEST_FILENAME))
    expect(productHome({ DSH_HOME: 'D:\\dsh' }, 'C:\\Users\\someone')).toBe('D:\\dsh')
    // A blank override is not an override; it must not resolve to the cwd.
    expect(productHome({ DSH_HOME: '  ' }, 'C:\\Users\\someone'))
      .toBe(join('C:\\Users\\someone', PRODUCT_HOME_DIR_NAME))
  })
})

describe('handoff delivery', () => {
  let scratch = ''
  let path = ''

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'huaqiu-setup-request-'))
    path = join(scratch, SETUP_REQUEST_FILENAME)
  })

  afterAll(async () => {
    await rm(scratch, { recursive: true, force: true })
  })

  it('reports nothing when the installer never ran', () => {
    expect(readSetupRequest(path)).toEqual({ state: 'none' })
    const source = new SetupRequestSource({ path, watchFile: false })
    source.start()
    expect(source.current()).toEqual({ state: 'none' })
    source.dispose()
  })

  it('reports a pending request, and consumes it only when accepted', async () => {
    await writeFile(path, utf16le(valid))
    const source = new SetupRequestSource({ path, watchFile: false })
    source.start()
    const pending = source.current()
    expect(pending.state).toBe('pending')
    // Reading is not consuming: until the page accepts it, a restart re-delivers.
    expect(source.current().state).toBe('pending')
    expect(source.accept()).toBe(true)
    expect(source.current()).toEqual({ state: 'none' })
    expect(existsSync(path)).toBe(false)
    expect(source.accept()).toBe(false)
    source.dispose()
  })

  it('quarantines a malformed request so it is not re-delivered forever', async () => {
    await writeFile(path, Buffer.from('{"version": 9, "source": "installer", "components": ["kicad"]}'))
    const source = new SetupRequestSource({ path, watchFile: false })
    source.start()
    expect(source.current()).toMatchObject({ state: 'rejected', code: 'unsupported-version' })
    expect(existsSync(`${path}.rejected`)).toBe(true)
    expect(existsSync(path)).toBe(false)
    source.dispose()
    await rm(`${path}.rejected`, { force: true })
  })

  it('delivers a request written while the application is already running', async () => {
    // The installer launches a second process, which quits and focuses the
    // owner; the owner only learns about the request through this file.
    const source = new SetupRequestSource({ path, watchFile: false, pollMs: 10 })
    source.start()
    expect(source.current().state).toBe('none')
    await writeFile(path, utf16le(valid))
    await new Promise(resolve => setTimeout(resolve, 120))
    expect(source.current().state).toBe('pending')
    source.dispose()
    await rm(path, { force: true })
  })

  it('notices a replaced request without a restart', async () => {
    await writeFile(path, utf16le(valid))
    const source = new SetupRequestSource({ path, watchFile: false })
    source.start()
    const first = source.current()
    expect(first.state).toBe('pending')

    // A second installer run overwrites the file with a different selection.
    await rename(path, `${path}.old`)
    await writeFile(path, utf16le(JSON.stringify({ version: 1, source: 'installer', components: ['solidcraft'] })))
    source.refresh()
    const replaced = source.current()
    expect(replaced.state).toBe('pending')
    if (replaced.state !== 'pending') return
    expect(replaced.request.components).toEqual(['solidcraft'])
    source.dispose()
    await rm(`${path}.old`, { force: true })
    await rm(path, { force: true })
  })
})

describe('host status', () => {
  let scratch = ''
  const manifest = JSON.stringify({
    schemaVersion: 1,
    kicad: [
      { version: '10.0.7-2', sha256: 'a'.repeat(64), platform: 'win', arch: 'x64', url: 'https://example.test/kicad.zip' },
    ],
    solidcraft: [
      { version: '0.49.1', sha256: 'b'.repeat(64), platform: 'win', arch: 'x64', url: 'https://example.test/solidcraft.zip' },
    ],
  })

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'huaqiu-status-request-'))
  })

  afterAll(async () => {
    await rm(scratch, { recursive: true, force: true })
  })

  /** A manager wired to a scratch home and an offline manifest. */
  function manager(): ToolchainManager {
    return new ToolchainManager({
      settings: () => ({}),
      managedRoot: join(scratch, 'toolchains'),
      home: scratch,
      env: {},
      platform: 'win32',
      arch: 'x64',
      watchSetupRequest: false,
      setupRequestPath: join(scratch, SETUP_REQUEST_FILENAME),
      fetchImpl: (async () => new Response(manifest, { status: 200 })) as typeof fetch,
    })
  }

  it('reports the request with the components still missing, and consumes it on accept', async () => {
    await writeFile(join(scratch, SETUP_REQUEST_FILENAME), utf16le(valid))
    const toolchains = manager()
    try {
      const status = await toolchains.status()
      expect(status.setupRequest).toMatchObject({
        state: 'pending',
        components: ['kicad', 'solidcraft'],
        remaining: ['kicad', 'solidcraft'],
      })
      // Neither tool is configured in this fixture, so the request must not be
      // mistaken for an installation.
      expect(status.kicad.state).toBe('unconfigured')
      expect(toolchains.acceptSetupRequest()).toBe(true)
      expect((await toolchains.status()).setupRequest).toEqual({ state: 'none' })
      expect(await readFile(join(scratch, SETUP_REQUEST_FILENAME), 'utf8').catch(() => '')).toBe('')
    } finally {
      toolchains.dispose()
    }
  })

  it('reports a rejected request without naming a component', async () => {
    await writeFile(join(scratch, SETUP_REQUEST_FILENAME), Buffer.from('{"version":2}'))
    const toolchains = manager()
    try {
      const status = await toolchains.status()
      expect(status.setupRequest).toMatchObject({ state: 'rejected', error: { code: 'unsupported-version' } })
      expect(status.setupRequest.components).toBeUndefined()
    } finally {
      toolchains.dispose()
    }
    await rm(join(scratch, `${SETUP_REQUEST_FILENAME}.rejected`), { force: true })
  })
})
