/**
 * The setup model shared by the workspace wizard and the dedicated window.
 *
 * These are the sentences both surfaces are allowed to say about a machine
 * (`docs/tasks/dedicated-window.md` §5): installed, running, failed, waiting —
 * and, for the page as a whole, that partial success is a finished run. Nothing
 * here reads a path, a draft or a toast, so a presentation cannot invent a claim
 * the other would deny.
 */
import { describe, expect, it } from 'vitest'
import {
  installableTools, setupOutcome, setupRows, toolSetupState,
  type ToolSetupRow,
} from '../../src/client/toolchain/setup.js'
import type { InstallJob, ToolchainStatus, ToolchainSnapshot } from '../../src/client/toolchain.js'

function tool(
  id: 'kicad' | 'solidcraft',
  state: ToolchainStatus['kicad']['state'],
  extra: Partial<ToolchainStatus['kicad']> = {},
): ToolchainStatus['kicad'] {
  return { tool: id, state, discovery: { tool: id, state: 'done', candidates: [] }, ...extra }
}

function job(phase: InstallJob['phase'], extra: Partial<InstallJob> = {}): InstallJob {
  return {
    id: 'job-1', tool: 'kicad', version: '10.0.7', phase,
    received: 10, total: 100, percent: 10, message: '下载中', startedAt: 1,
    ...extra,
  }
}

function snapshot(patch: Partial<ToolchainSnapshot> = {}): ToolchainSnapshot {
  return {
    loading: false,
    jobs: {},
    drafts: { kicad: '', solidcraft: '' },
    checks: {},
    confirmed: {},
    toasts: [],
    cancelling: [],
    status: {
      kicad: tool('kicad', 'configured', { version: '10.0.7', installPath: 'C:\\KiCad\\10.0' }),
      solidcraft: tool('solidcraft', 'configured', { version: '0.49.1', installPath: 'C:\\SolidCraft' }),
      setupRequest: { state: 'none' },
      manifest: { state: 'ready', schemaVersion: 1, url: 'https://example.test/manifest.json' },
      target: { platform: 'win32', arch: 'x64', downloadsSupported: true },
      official: { kicad: 'https://www.kicad.org/download/', solidcraft: 'https://example.test/sc' },
    },
    ...patch,
  }
}

describe('toolSetupState', () => {
  it('never calls a running job installed, however configured the tool is', () => {
    const configured = tool('kicad', 'configured', { version: '10.0.7' })
    expect(toolSetupState(configured, job('download'))).toBe('running')
    expect(toolSetupState(configured, job('extract'))).toBe('running')
  })

  it('reports a failure ahead of the Host state it contradicts', () => {
    expect(toolSetupState(tool('kicad', 'unconfigured'), job('failed'))).toBe('failed')
    // A stale "configured" cannot outvote a job the user just watched fail.
    expect(toolSetupState(tool('kicad', 'configured', { version: '10.0.7' }), job('failed'))).toBe('failed')
  })

  it('says waiting — not "installed" — before the Host has answered', () => {
    expect(toolSetupState(undefined, undefined)).toBe('waiting')
    expect(toolSetupState(tool('kicad', 'unconfigured'), undefined)).toBe('waiting')
    expect(toolSetupState(tool('kicad', 'invalid', { error: 'no executable' }), undefined)).toBe('failed')
  })

  it('only counts a job that belongs to the tool', () => {
    expect(toolSetupState(tool('solidcraft', 'unconfigured'), job('download', { tool: 'kicad' }))).toBe('waiting')
  })
})

describe('setupRows', () => {
  it('starts empty, so no surface concludes anything from an absent status', () => {
    expect(setupRows(snapshot({ status: undefined }))).toEqual([])
  })

  it('carries the version of an installed tool and nothing else', () => {
    const [kicad] = setupRows(snapshot())
    expect(kicad).toEqual({ id: 'kicad', state: 'installed', version: '10.0.7' })
  })

  it('reports a rounded, clamped percentage only while a job runs', () => {
    const rows = setupRows(snapshot({ jobs: { kicad: job('download', { percent: 68.4 }) } }))
    expect(rows[0]).toMatchObject({ id: 'kicad', state: 'running', percent: 68, detail: '下载中', phase: 'download' })
    // Verify has no percentage of its own: the row keeps the message, no bar —
    // and it keeps its own name, so the surface can say "校验中" not "解压中".
    const verifying = setupRows(snapshot({
      jobs: { kicad: job('verify', { percent: undefined, received: 0, total: undefined, message: '校验中…' }) },
    }))
    expect(verifying[0]).toMatchObject({ state: 'running', detail: '校验中…', phase: 'verify' })
    expect(verifying[0]?.percent).toBeUndefined()
    // A stage with no job in flight carries no phase at all.
    expect(setupRows(snapshot())[0]?.phase).toBeUndefined()
  })

  it('keeps the Host reason on the row that failed, and only there', () => {
    const rows = setupRows(snapshot({
      jobs: { kicad: job('failed', { percent: undefined, error: 'sha256 mismatch' }) },
    }))
    expect(rows[0]).toMatchObject({ id: 'kicad', state: 'failed', error: 'sha256 mismatch' })
    expect(rows[1]).toMatchObject({ id: 'solidcraft', state: 'installed' })
    expect(rows[1]?.error).toBeUndefined()
  })
})

describe('setupOutcome', () => {
  const row = (id: 'kicad' | 'solidcraft', state: ToolSetupRow['state']): ToolSetupRow => ({ id, state })

  it('waits rather than painting a verdict before the Host answers', () => {
    expect(setupOutcome([])).toBe('waiting')
  })

  it('treats one installed and one failed tool as a finished run', () => {
    expect(setupOutcome([row('kicad', 'installed'), row('solidcraft', 'failed')])).toBe('partial')
    expect(setupOutcome([row('kicad', 'installed'), row('solidcraft', 'waiting')])).toBe('partial')
  })

  it('does not call a run complete while a job is still going', () => {
    expect(setupOutcome([row('kicad', 'installed'), row('solidcraft', 'running')])).toBe('running')
  })

  it('separates "nothing attempted" from "everything failed"', () => {
    expect(setupOutcome([row('kicad', 'waiting'), row('solidcraft', 'waiting')])).toBe('idle')
    expect(setupOutcome([row('kicad', 'failed'), row('solidcraft', 'waiting')])).toBe('failed')
    expect(setupOutcome([row('kicad', 'installed'), row('solidcraft', 'installed')])).toBe('complete')
  })
})

describe('installableTools', () => {
  it('offers a retry for everything that is neither installed nor already running', () => {
    const rows: ToolSetupRow[] = [
      { id: 'kicad', state: 'installed', version: '10.0.7' },
      { id: 'solidcraft', state: 'failed', error: 'timeout' },
    ]
    expect(installableTools(rows)).toEqual(['solidcraft'])
    expect(installableTools([{ id: 'kicad', state: 'running' }, { id: 'solidcraft', state: 'waiting' }]))
      .toEqual(['solidcraft'])
    expect(installableTools([{ id: 'kicad', state: 'installed' }, { id: 'solidcraft', state: 'installed' }]))
      .toEqual([])
  })
})
