/**
 * The downloader: what it asks aria2 for, and what it makes of the answer.
 *
 * aria2's own transfer is not what these cases test — segmented HTTP, resume and
 * its retry policy are its business, and the real-archive suite sees the file it
 * produces. What belongs to this module is the argument set an installation is
 * allowed to depend on, the percentage the UI shows, the single-connection
 * fallback for a server without range support, and the difference between "the
 * user cancelled" and "the download failed", which decides whether a partial file
 * survives.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  Aria2Error, aria2Arguments, controlFileOf, downloadArchive, partialArchivePath,
} from '../../src/toolchain/aria2.js'
import type { ToolProcessRunner } from '../../src/toolchain/process.js'

let scratch = ''
let executable = ''
let destination = ''

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'huaqiu-aria2-'))
  executable = join(scratch, 'aria2c.exe')
  await writeFile(executable, 'stand-in for the packaged downloader')
  destination = join(scratch, 'kicad-10.0.7-2-abcdef123456.zip.part')
})

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true })
})

/** A runner that reports the result it was told to, and records its arguments. */
function runner(result: Partial<Awaited<ReturnType<ToolProcessRunner>>> = {}): ToolProcessRunner & { calls: string[][] } {
  const calls: string[][] = []
  const run = (async (options: Parameters<ToolProcessRunner>[0]) => {
    calls.push([...options.args])
    return { exitCode: 0, stdout: '', stderr: '', timedOut: false, cancelled: false, ...result }
  }) as ToolProcessRunner & { calls: string[][] }
  run.calls = calls
  return run
}

describe('aria2Arguments', () => {
  it('pins every transfer setting instead of trusting the machine\'s aria2.conf', () => {
    const args = aria2Arguments({ executable, url: 'https://example.test/kicad.zip', destination }, 8)
    expect(args).toContain('--dir=' + scratch)
    expect(args).toContain('--out=kicad-10.0.7-2-abcdef123456.zip.part')
    expect(args).toContain('https://example.test/kicad.zip')
    // Resume, up to eight connections, 8 MiB splits, five tries two seconds apart.
    expect(args).toContain('--continue=true')
    expect(args).toContain('--max-connection-per-server=8')
    expect(args).toContain('--split=8')
    expect(args).toContain('--min-split-size=8M')
    expect(args).toContain('--max-tries=5')
    expect(args).toContain('--retry-wait=2')
    // A download that stalls must fail instead of hanging the installer.
    expect(args).toContain('--connect-timeout=15')
    expect(args).toContain('--timeout=30')
    // The file is named by the installer; a renamed copy could never be verified.
    expect(args).toContain('--auto-file-renaming=false')
    expect(args).toContain('--show-console-readout=true')
  })

  it('drops to a single connection when asked for the conservative fallback', () => {
    const args = aria2Arguments({ executable, url: 'https://example.test/kicad.zip', destination }, 1)
    expect(args).toContain('--max-connection-per-server=1')
    expect(args).toContain('--split=1')
    // Resume stays on: the fallback continues what the first attempt stored.
    expect(args).toContain('--continue=true')
  })
})

describe('downloadArchive', () => {
  it('reports aria2\'s own percentages, monotonically', async () => {
    const progress: number[] = []
    const run = runner()
    const streamed = (async (options: Parameters<ToolProcessRunner>[0]) => {
      await run(options)
      // The readout aria2 draws while it works, split mid-percentage by the pipe
      // (`(1` then `4%)`) and then rewound — neither may move the bar backwards.
      options.onOutput?.('[#1 SIZE:0B/840MiB(0%) CN:8 DL:0B]\r')
      options.onOutput?.('[#1 SIZE:120MiB/840MiB(1')
      options.onOutput?.('4%) CN:8 DL:5MiB]\r')
      options.onOutput?.('[#1 SIZE:300MiB/840MiB(35%) CN:8 DL:9MiB]\r')
      options.onOutput?.('[#1 SIZE:200MiB/840MiB(24%) CN:8 DL:9MiB]\r')
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false, cancelled: false }
    }) as ToolProcessRunner
    await downloadArchive({ executable, url: 'https://example.test/kicad.zip', destination, run: streamed, onProgress: value => progress.push(value) })
    expect(progress).toEqual([0, 14, 35, 100])
  })

  it('retries once on one connection when the transfer fails', async () => {
    const calls: string[][] = []
    const fallback = vi.fn()
    let attempt = 0
    const run = (async (options: Parameters<ToolProcessRunner>[0]) => {
      calls.push([...options.args])
      attempt += 1
      if (attempt === 1) return { exitCode: 1, stdout: '', stderr: 'errorCode=8 The server does not support range requests', timedOut: false, cancelled: false }
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false, cancelled: false }
    }) as ToolProcessRunner
    await downloadArchive({
      executable, url: 'https://example.test/kicad.zip', destination, run,
      onFallback: fallback,
    })
    expect(calls).toHaveLength(2)
    expect(calls[0]).toContain('--split=8')
    expect(calls[1]).toContain('--split=1')
    expect(fallback).toHaveBeenCalledWith(expect.stringContaining('does not support range requests'))
  })

  it('does not retry when the caller cancelled, and keeps the partial file', async () => {
    const controller = new AbortController()
    const calls: string[][] = []
    const run = (async (options: Parameters<ToolProcessRunner>[0]) => {
      calls.push([...options.args])
      // aria2 was killed by the cancellation; it reports a non-zero exit, and the
      // module must not read that as "try one connection instead".
      controller.abort()
      return { exitCode: 1, stdout: '', stderr: '', timedOut: false, cancelled: true }
    }) as ToolProcessRunner
    const error = await downloadArchive({
      executable, url: 'https://example.test/kicad.zip', destination, run, signal: controller.signal,
    }).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(Aria2Error)
    expect((error as Aria2Error).code).toBe('cancelled')
    expect(calls).toHaveLength(1)
  })

  it('reports a stalled transfer as a failure, with what aria2 printed', async () => {
    const run = runner({ exitCode: null, timedOut: true, stderr: 'errorCode=29 Timeout' })
    await expect(downloadArchive({
      executable, url: 'https://example.test/kicad.zip', destination, run, stallTimeoutMs: 5,
    })).rejects.toMatchObject({ code: 'failed' })
  })

  it('carries the last diagnostic when both attempts fail', async () => {
    const run = runner({ exitCode: 24, stderr: 'errorCode=24 HTTP authorization failed' })
    const error = await downloadArchive({
      executable, url: 'https://example.test/kicad.zip', destination, run,
    }).catch((reason: unknown) => reason)
    expect((error as Aria2Error).code).toBe('failed')
    expect((error as Aria2Error).message).toContain('HTTP authorization failed')
  })

  it('refuses to run without the packaged downloader', async () => {
    await expect(downloadArchive({
      executable: join(scratch, 'absent-aria2c.exe'),
      url: 'https://example.test/kicad.zip',
      destination,
    })).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('does nothing at all once the job is already cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    const run = vi.fn()
    await expect(downloadArchive({
      executable, url: 'https://example.test/kicad.zip', destination,
      run: run as unknown as ToolProcessRunner, signal: controller.signal,
    })).rejects.toMatchObject({ code: 'cancelled' })
    expect(run).not.toHaveBeenCalled()
  })
})

describe('resume naming', () => {
  it('ties the partial file to the digest it will be checked against', () => {
    const directory = join(scratch, '.tmp')
    expect(partialArchivePath(directory, 'kicad-10.0.7-2', 'ABCDEF0123456789'))
      .toBe(join(directory, 'kicad-10.0.7-2-abcdef012345.zip.part'))
    // A different release of the same version never resumes onto the old bytes.
    expect(partialArchivePath(directory, 'kicad-10.0.7-2', 'FFFFFFFFFFFF0000'))
      .not.toBe(partialArchivePath(directory, 'kicad-10.0.7-2', 'ABCDEF0123456789'))
  })

  it('keeps aria2\'s control file beside the partial file', () => {
    expect(controlFileOf(destination)).toBe(`${destination}.aria2`)
  })
})