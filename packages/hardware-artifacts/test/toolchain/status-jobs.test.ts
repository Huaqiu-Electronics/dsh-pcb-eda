/**
 * What a status poll reports about runs it did not start.
 *
 * `docs/tasks/dedicated-window.md` §5 splits the presentations but not the
 * provisioning: the workspace window and the dedicated setup window are two
 * renderers over one Host, and either may hold the run. A window that has just
 * been opened knows no job ids yet, so if the Host answered only what it was
 * asked about, that window would report "waiting" through a download it exists to
 * show. Hence: live runs are part of the machine's state, and the poll carries
 * them whoever started them.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Aria2Error } from '../../src/toolchain/aria2.js'
import { ToolchainManager } from '../../src/toolchain/manager.js'

const manifest = JSON.stringify({
  schemaVersion: 1,
  kicad: [
    { version: '10.0.7-2', sha256: 'a'.repeat(64), platform: 'win', arch: 'x64', url: 'https://example.test/kicad.zip' },
  ],
})

/**
 * A download that never finishes until it is cancelled.
 *
 * The transfer is stubbed rather than pointed at a host, because the state under
 * test is "a job is mid-download", not "HTTP works": aria2 itself is covered by
 * its own cases, and the real-archive suite sees its output.
 */
const stalledDownload = async (options: { signal?: AbortSignal }) => new Promise<string>((_resolve, reject) => {
  const abort = (): void => { reject(new Aria2Error('cancelled', 'the download was cancelled')) }
  // The run may already have been cancelled before it started; the signal says so.
  if (options.signal?.aborted === true) abort()
  else options.signal?.addEventListener('abort', abort, { once: true })
})

describe('status of a run this window did not start', () => {
  let scratch = ''

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'huaqiu-live-jobs-'))
  })

  afterAll(async () => {
    // The cancelled run removes its own scratch files; a retry rides out the
    // window where that cleanup is still closing streams.
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 })
  })

  function manager(): ToolchainManager {
    return new ToolchainManager({
      settings: () => ({}),
      managedRoot: join(scratch, 'toolchains'),
      home: scratch,
      env: {},
      platform: 'win32',
      arch: 'x64',
      watchSetupRequest: false,
      installerSeams: {
        resolveDownloader: async () => join(scratch, 'aria2c.exe'),
        resolveExtractor: async () => join(scratch, '7za.exe'),
        downloadWith: stalledDownload,
      },
      fetchImpl: (async () => new Response(manifest, { status: 200 })) as typeof fetch,
    })
  }

  it('carries a live job the caller never asked about, until it ends', async () => {
    const toolchains = manager()
    try {
      const started = await toolchains.install('kicad')
      const job = started.snapshot
      expect(job).toBeDefined()
      expect(job?.phase).toBe('download')

      // The poll a newly opened window makes: no ids to ask about, because it
      // never saw the start.
      const seen = await toolchains.status()
      expect(seen.jobs?.map(entry => entry.id)).toEqual([job?.id])
      expect(seen.job?.id).toBe(job?.id)

      // Ending it removes it from the live set, so the poll goes quiet again.
      expect(toolchains.cancel(job?.id ?? '')).toBe(true)
      await vi.waitFor(async () => {
        expect((await toolchains.status()).jobs).toBeUndefined()
        expect(toolchains.job(job?.id ?? '')?.phase).toBe('cancelled')
      })
    } finally {
      toolchains.dispose()
    }
  })
})
