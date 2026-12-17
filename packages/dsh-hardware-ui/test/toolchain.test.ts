/**
 * The shared toolchain controller: what each surface is allowed to conclude.
 *
 * These tests use a transport instead of HTTP, so they pin the *policy* — when a
 * green pill is legal, which transitions notify, and when a draft may be
 * overwritten — rather than the route shapes (those live in the Host package).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SETUP_REQUEST_BEAT_MS,
  ToolchainController, jobCancelling, jobPercent, jobRunning, pendingSetupRequest, setupComplete, setupIncomplete, setupRequestSatisfied, setupSummary,
  toolchainAvailability,
  type InstallJob, type SetupRequestView, type ToolchainStatus, type ToolchainTransport,
} from '../src/client/toolchain.js'
import { statusPill, discoveryLine } from '../src/client/toolchain-view.js'

/** One tool row, configured or not. */
function tool(
  id: 'kicad' | 'solidcraft',
  state: 'configured' | 'unconfigured' | 'invalid' | 'validating',
  extra: Partial<ToolchainStatus['kicad']> = {},
): ToolchainStatus['kicad'] {
  return {
    tool: id,
    state,
    discovery: { tool: id, state: 'done', candidates: [] },
    ...extra,
  }
}

function status(overrides: {
  kicad?: ToolchainStatus['kicad']
  solidcraft?: ToolchainStatus['solidcraft']
  setupRequest?: ToolchainStatus['setupRequest']
  job?: InstallJob
  jobs?: readonly InstallJob[]
} = {}): ToolchainStatus {
  const jobs = overrides.jobs ?? (overrides.job === undefined ? [] : [overrides.job])
  return {
    kicad: overrides.kicad ?? tool('kicad', 'configured', { version: '10.0.7', installPath: '/opt/kicad' }),
    solidcraft: overrides.solidcraft ?? tool('solidcraft', 'configured', { version: '0.49.1', installPath: '/opt/sc' }),
    setupRequest: overrides.setupRequest ?? { state: 'none' },
    manifest: { state: 'ready', schemaVersion: 1, url: 'https://example.test/manifest.json' },
    target: { platform: 'win32', arch: 'x64', downloadsSupported: true },
    official: { kicad: 'https://www.kicad.org/download/', solidcraft: 'https://example.test/sc' },
    ...(jobs.length === 0 ? {} : { job: jobs[0], jobs }),
  }
}

function job(phase: InstallJob['phase'], extra: Partial<InstallJob> = {}): InstallJob {
  return {
    id: 'job-1', tool: 'kicad', version: '10.0.7-2', phase,
    received: 10, total: 100, percent: 10, message: `${phase}…`, startedAt: 1,
    ...extra,
  }
}

/** A transport that answers from a script, and records what was asked. */
function fakeTransport(script: {
  status?: ToolchainStatus | (() => ToolchainStatus)
  setupRequest?: () => SetupRequestView
  save?: (tool: string, path: string) => { ok: boolean; error?: string; version?: string; installPath?: string }
  validate?: (tool: string, path: string) => { ok: boolean; error?: string; version?: string; installPath?: string }
} = {}): ToolchainTransport & { readonly calls: string[] } {
  const calls: string[] = []
  const answer = (): ToolchainStatus => (typeof script.status === 'function' ? script.status() : script.status ?? status())
  return {
    calls,
    status: async ids => { calls.push(ids === undefined || ids.length === 0 ? 'status' : `status:${ids.join('|')}`); return answer() },
    validate: async (tool, path) => {
      calls.push(`validate:${path}`)
      return script.validate?.(tool, path) ?? { ok: true, version: '10.0.7', installPath: path }
    },
    save: async (tool, path) => {
      calls.push(`save:${tool}:${path}`)
      return script.save?.(tool, path) ?? { ok: true, version: '10.0.7', installPath: path }
    },
    browse: async () => { calls.push('browse'); return { kind: 'picked', path: '/picked/kicad' } },
    install: async () => { calls.push('install'); return job('download') },
    cancel: async id => { calls.push(`cancel:${id}`); return true },
    discover: async () => { calls.push('discover') },
    acceptSetupRequest: async () => { calls.push('accept-setup-request'); return true },
    setupRequest: async () => {
      calls.push('setup-request')
      return script.setupRequest?.() ?? { state: 'none' }
    },
  }
}

describe('toolchain status projections', () => {
  it('never paints green before a validation succeeded', () => {
    expect(statusPill(tool('kicad', 'unconfigured'), undefined).tone).toBe('warn')
    expect(statusPill(tool('kicad', 'invalid', { error: 'no executable' }), undefined).tone).toBe('accent')
    expect(statusPill(tool('kicad', 'validating'), undefined).tone).toBe('muted')
    expect(statusPill(tool('kicad', 'configured', { version: '10.0.7' }), undefined))
      .toEqual({ text: 'v10.0.7', tone: 'ok' })
  })

  it('reports progress instead of the version while a job runs', () => {
    expect(statusPill(tool('kicad', 'configured', { version: '10.0.7' }), job('download', { percent: 42 })))
      .toMatchObject({ tone: 'info', text: '下载中 42%' })
    expect(statusPill(tool('kicad', 'configured'), job('extract', { percent: undefined, total: undefined })).text).toBe('解压中')
  })

  it('names the stage that has no number instead of calling it extraction', () => {
    // §9: verify and promote are indeterminate. They used to borrow the
    // extractor's label because it was the only non-download branch.
    const verifying = statusPill(tool('kicad', 'configured'), job('verify'))
    expect(verifying).toEqual({ text: '校验中…', tone: 'info' })
    expect(statusPill(tool('kicad', 'configured'), job('promote')).text).toBe('安装中…')
    // A stage that does print a percentage keeps it in the pill.
    expect(statusPill(tool('kicad', 'configured'), job('extract', { percent: 61 })).text).toBe('解压中 61%')
  })

  it('only claims a failure for the tool the failed job belonged to', () => {
    expect(statusPill(tool('solidcraft', 'unconfigured'), job('failed', { tool: 'kicad' })).tone).toBe('warn')
  })

  it('turns discovery into one line, and never into a configured claim', () => {
    const found = tool('kicad', 'unconfigured', {
      discovery: {
        tool: 'kicad', state: 'done', candidates: [],
        selected: { path: '/Program Files/KiCad/8.0', origin: 'system', valid: true, version: '8.0.0' },
      },
    })
    expect(discoveryLine(found)).toMatchObject({ tone: 'ok' })
    expect(discoveryLine(tool('kicad', 'unconfigured'))).toBeUndefined()
    expect(discoveryLine(tool('kicad', 'unconfigured', { discovery: { tool: 'kicad', state: 'running', candidates: [] } })))
      .toMatchObject({ tone: 'muted' })
  })

  it('summarises both tools for the sidebar tooltip', () => {
    expect(setupComplete(status())).toBe(true)
    expect(setupIncomplete(status())).toBe(false)
    expect(setupComplete(status({ solidcraft: tool('solidcraft', 'unconfigured') }))).toBe(false)
    expect(setupSummary(status({ solidcraft: tool('solidcraft', 'unconfigured') })))
      .toContain('SolidCraft')
  })

  it('reports each tool independently, and never infers availability from the wizard flag', () => {
    const oneMissing = status({ solidcraft: tool('solidcraft', 'unconfigured') })
    expect(toolchainAvailability(oneMissing)).toEqual({ kicad: true, solidcraft: false })
    // The sidebar dot is guidance; it is not a first-launch gate.
    expect(setupIncomplete(oneMissing)).toBe(true)
    expect(setupComplete(oneMissing)).toBe(false)
  })

  it('offers only the components the installer asked for and the host still lacks', () => {
    const request = status({
      solidcraft: tool('solidcraft', 'unconfigured'),
      setupRequest: { state: 'pending', components: ['kicad', 'solidcraft'], remaining: ['solidcraft'] },
    })
    expect(pendingSetupRequest(request)?.remaining).toEqual(['solidcraft'])
    expect(setupRequestSatisfied(request)).toBe(false)
    // A request whose components all resolve is satisfied, not pending work.
    const satisfied = status({
      setupRequest: { state: 'pending', components: ['kicad', 'solidcraft'], remaining: [] },
    })
    expect(setupRequestSatisfied(satisfied)).toBe(true)
    expect(pendingSetupRequest(status())).toBeUndefined()
  })

  it('derives percent from bytes when the host has no estimate', () => {
    expect(jobPercent(job('download', { percent: undefined, received: 25, total: 100 }))).toBe(25)
    expect(jobPercent(job('download', { percent: undefined, total: undefined }))).toBeUndefined()
    expect(jobRunning(job('download'))).toBe(true)
    expect(jobRunning(job('done'))).toBe(false)
  })
})

describe('toolchain controller', () => {
  let controller: ToolchainController

  beforeEach(() => {
    controller = new ToolchainController(fakeTransport(), 1_000_000)
  })

  it('boots once: one status read and one background discovery', async () => {
    const transport = fakeTransport()
    const booted = new ToolchainController(transport, 1_000_000)
    booted.start()
    booted.start()
    await Promise.resolve()
    await Promise.resolve()
    expect(transport.calls.filter(call => call === 'discover')).toHaveLength(1)
    expect(transport.calls.filter(call => call === 'status')).toHaveLength(1)
    booted.stop()
  })

  it('keeps text the user is typing when a poll answers an empty root', async () => {
    const transport = fakeTransport({ status: status({ kicad: tool('kicad', 'unconfigured') }) })
    controller = new ToolchainController(transport, 1_000_000)
    await controller.refresh()
    controller.setDraft('kicad', 'D:/typing/kicad')
    await controller.refresh()
    expect(controller.getSnapshot().drafts.kicad).toBe('D:/typing/kicad')
  })

  it('moves the input when the authoritative root changes', async () => {
    let current = status({ kicad: tool('kicad', 'configured', { installPath: '/a' }) })
    controller = new ToolchainController(fakeTransport({ status: () => current }), 1_000_000)
    await controller.refresh()
    expect(controller.getSnapshot().drafts.kicad).toBe('/a')
    current = status({ kicad: tool('kicad', 'configured', { installPath: '/b' }) })
    await controller.refresh()
    expect(controller.getSnapshot().drafts.kicad).toBe('/b')
  })

  it('notifies only on the transitions §11 allows, and never twice', async () => {
    let current = status({ job: job('download') })
    const transport = fakeTransport({ status: () => current })
    transport.install = async () => { transport.calls.push('install'); return job('download') }
    controller = new ToolchainController(transport, 1_000_000)
    await controller.refresh(['job-1'])
    current = status({ job: job('verify') })
    await controller.refresh(['job-1'])
    const afterVerify = controller.getSnapshot().toasts.map(item => item.text)
    expect(afterVerify.some(text => text.includes('下载完成'))).toBe(true)
    // A repeat of the same phase is not news.
    await controller.refresh(['job-1'])
    expect(controller.getSnapshot().toasts.map(item => item.text)).toEqual(afterVerify)
    current = status({ job: job('done', { percent: undefined, received: 100 }) })
    await controller.refresh(['job-1'])
    expect(controller.getSnapshot().toasts.some(item => item.text.includes('已安装'))).toBe(true)
  })

  it('reports a checksum failure in its own words', async () => {
    let current = status({ job: job('download') })
    controller = new ToolchainController(fakeTransport({ status: () => current }), 1_000_000)
    await controller.refresh(['job-1'])
    current = status({ job: job('failed', { errorCode: 'checksum-mismatch', error: 'sha256 mismatch' }) })
    await controller.refresh(['job-1'])
    expect(controller.getSnapshot().toasts.at(-1)?.text).toContain('校验值不匹配')
  })

  it('a save that validates notifies green and refreshes the host status', async () => {
    const transport = fakeTransport()
    controller = new ToolchainController(transport, 1_000_000)
    const outcome = await controller.save('kicad', '/opt/kicad')
    expect(outcome.ok).toBe(true)
    expect(transport.calls).toContain('save:kicad:/opt/kicad')
    expect(transport.calls.filter(call => call === 'status').length).toBeGreaterThanOrEqual(1)
    expect(controller.getSnapshot().toasts.at(-1)?.tone).toBe('ok')
    expect(controller.getSnapshot().saving).toBeUndefined()
  })

  it('a save the host rejects keeps the user where they are', async () => {
    controller = new ToolchainController(
      fakeTransport({ save: () => ({ ok: false, error: 'kicad-cli not found' }) }),
      1_000_000,
    )
    const outcome = await controller.save('kicad', '/nope')
    expect(outcome.ok).toBe(false)
    expect(controller.getSnapshot().toasts.at(-1)?.tone).toBe('warn')
    expect(controller.getSnapshot().saving).toBeUndefined()
  })

  it('a save adopts the stored root, so the card stops saying "not saved"', async () => {
    // Reported: the user picked a validated executable, the Host accepted it, the
    // toast said so, and the card still read "Not saved · click Validate and save"
    // because the input kept the executable path while the Host stored the root.
    const transport = fakeTransport({
      status: () => status({ kicad: tool('kicad', 'configured', { version: '10.0.7', installPath: 'C:\\KiCad\\10.0' }) }),
      save: () => ({ ok: true, version: '10.0.7', installPath: 'C:\\KiCad\\10.0' }),
    })
    controller = new ToolchainController(transport, 1_000_000)
    controller.setDraft('kicad', 'C:\\KiCad\\10.0\\bin\\kicad-cli.exe')

    const outcome = await controller.save('kicad', 'C:\\KiCad\\10.0\\bin\\kicad-cli.exe')

    expect(outcome.ok).toBe(true)
    const snapshot = controller.getSnapshot()
    // The input now shows what is stored, so the "unsaved" verdict cannot survive.
    expect(snapshot.drafts.kicad).toBe('C:\\KiCad\\10.0')
    expect(snapshot.checks.kicad).toMatchObject({ state: 'valid', version: '10.0.7' })
    // …and the card carries a success badge instead of a path line.
    expect(snapshot.confirmed.kicad).toMatchObject({ version: '10.0.7' })
  })

  it('the success badge retracts itself after a while', async () => {
    vi.useFakeTimers()
    try {
      controller = new ToolchainController(fakeTransport(), 1_000_000)
      await controller.save('kicad', '/opt/kicad')
      expect(controller.getSnapshot().confirmed.kicad).toBeDefined()
      vi.advanceTimersByTime(6_500)
      expect(controller.getSnapshot().confirmed.kicad).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('notices an installer handoff written while the window is already open', async () => {
    // The reported scenario the idle beat exists for: the user launches the app,
    // then runs the installer over it. The installer's second process writes the
    // request, hands the single-instance lock back and quits — so no launch, no
    // IPC and no poll tells this window anything. Only the beat asks.
    vi.useFakeTimers()
    try {
      let pending = false
      const request: SetupRequestView = { state: 'pending', components: ['kicad'], remaining: ['kicad'], requestedAt: '2026-01-01T00:00:00.000Z' }
      const transport = fakeTransport({
        status: () => status({
          setupRequest: pending ? request : { state: 'none' },
          kicad: tool('kicad', pending ? 'unconfigured' : 'configured', pending ? {} : { version: '10.0.7' }),
        }),
        setupRequest: () => (pending ? request : { state: 'none' }),
      })
      controller = new ToolchainController(transport, 1_000_000)
      controller.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(pendingSetupRequest(controller.getSnapshot().status)).toBeUndefined()
      const readsBefore = transport.calls.filter(call => call === 'status').length

      // The file appears out of band; nothing in this process observed it.
      pending = true
      await vi.advanceTimersByTimeAsync(SETUP_REQUEST_BEAT_MS)

      expect(transport.calls).toContain('setup-request')
      // A changed answer pulls the full status, which is what decides `remaining`.
      expect(transport.calls.filter(call => call === 'status').length).toBeGreaterThan(readsBefore)
      expect(pendingSetupRequest(controller.getSnapshot().status)).toMatchObject({ state: 'pending', remaining: ['kicad'] })
      // …and the beat is still armed, so a request that never landed is re-asked.
      expect(transport.calls.filter(call => call === 'setup-request').length).toBeGreaterThanOrEqual(1)
    } finally {
      controller.stop()
      vi.useRealTimers()
    }
  })

  it('a repeat beat with the same request does not churn the status', async () => {
    vi.useFakeTimers()
    try {
      const request: SetupRequestView = { state: 'pending', components: ['solidcraft'], remaining: ['solidcraft'], requestedAt: '2026-01-01T00:00:00.000Z' }
      const transport = fakeTransport({
        status: () => status({ setupRequest: request }),
        setupRequest: () => request,
      })
      controller = new ToolchainController(transport, 1_000_000)
      controller.start()
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(SETUP_REQUEST_BEAT_MS)
      const readsAfterFirstBeat = transport.calls.filter(call => call === 'status').length
      // A request this client already adopted is not news on the next beat.
      await vi.advanceTimersByTimeAsync(SETUP_REQUEST_BEAT_MS)
      expect(transport.calls.filter(call => call === 'status').length).toBe(readsAfterFirstBeat)
    } finally {
      controller.stop()
      vi.useRealTimers()
    }
  })

  it('accepting the handoff consumes it and re-reads the status', async () => {
    const transport = fakeTransport()
    controller = new ToolchainController(transport, 1_000_000)
    const accepted = await controller.acceptSetupRequest()
    expect(accepted).toBe(true)
    expect(transport.calls).toContain('accept-setup-request')
    // The page accepted the request, so the next status must not offer it again.
    expect(transport.calls).toContain('status')
  })

  it('an accept the host cannot do is a warning, and the request survives', async () => {
    const transport = fakeTransport()
    transport.acceptSetupRequest = async () => { throw new Error('EBUSY') }
    controller = new ToolchainController(transport, 1_000_000)
    expect(await controller.acceptSetupRequest()).toBe(false)
    expect(controller.getSnapshot().toasts.at(-1)).toMatchObject({ tone: 'warn' })
  })

  it('typing a path asks the Host for its verdict instead of trusting the text', async () => {
    vi.useFakeTimers()
    try {
      const transport = fakeTransport({
        validate: (_tool, path) => path === 'C:\\Good' ? { ok: true, version: '10.0.7' } : { ok: false, error: 'no kicad-cli' },
      })
      controller = new ToolchainController(transport, 1_000_000)

      controller.setDraft('kicad', 'C:\\Good')
      expect(controller.getSnapshot().checks.kicad?.state).toBe('pending')
      await vi.advanceTimersByTimeAsync(600)
      expect(controller.getSnapshot().checks.kicad).toMatchObject({ state: 'valid', version: '10.0.7' })

      controller.setDraft('kicad', 'C:\\Bad')
      await vi.advanceTimersByTimeAsync(600)
      expect(controller.getSnapshot().checks.kicad).toMatchObject({ state: 'invalid', error: 'no kicad-cli' })

      // Emptying the field drops the verdict instead of keeping a stale one.
      controller.setDraft('kicad', '  ')
      expect(controller.getSnapshot().checks.kicad).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a late answer cannot overwrite a newer verdict', async () => {
    vi.useFakeTimers()
    try {
      const transport = fakeTransport({
        validate: (_tool, path) => path === 'C:\\Slow' ? { ok: false, error: 'stale' } : { ok: true, version: '10.0.7' },
      })
      controller = new ToolchainController(transport, 1_000_000)
      controller.setDraft('kicad', 'C:\\Slow')
      await vi.advanceTimersByTimeAsync(600)
      controller.setDraft('kicad', 'C:\\Fast')
      await vi.advanceTimersByTimeAsync(600)
      expect(controller.getSnapshot().checks.kicad?.state).toBe('valid')
    } finally {
      vi.useRealTimers()
    }
  })

  it('an install the host cannot offer degrades to a warning, not an error', async () => {
    const transport = fakeTransport()
    transport.install = async () => undefined
    controller = new ToolchainController(transport, 1_000_000)
    await controller.install('kicad')
    expect(controller.getSnapshot().toasts.at(-1)).toMatchObject({ tone: 'warn' })
  })

  it('keeps both bars alive when both tools download at the same time', async () => {
    // The reported bug: start SolidCraft while KiCad is at 16% and KiCad's bar
    // vanished, because the client mirrored a single "current job" id.
    const kicadJob = job('download', { id: 'job-kicad', tool: 'kicad', percent: 16 })
    const craftJob = job('download', { id: 'job-craft', tool: 'solidcraft', percent: 90, version: '0.49.1' })
    const transport = fakeTransport()
    transport.install = async tool => {
      transport.calls.push(`install:${tool}`)
      return tool === 'kicad' ? kicadJob : craftJob
    }
    controller = new ToolchainController(transport, 1_000_000)

    await controller.install('kicad')
    transport.calls.length = 0
    // The Host now answers about both runs in one poll; before the fix only the
    // second id survived, so one card had no job to draw.
    transport.status = async ids => {
      transport.calls.push(`status:${(ids ?? []).join('|')}`)
      return status({ jobs: [kicadJob, craftJob] })
    }
    await controller.install('solidcraft')

    const snapshot = controller.getSnapshot()
    expect(snapshot.jobs.kicad).toMatchObject({ id: 'job-kicad', percent: 16 })
    expect(snapshot.jobs.solidcraft).toMatchObject({ id: 'job-craft', percent: 90 })
    expect(transport.calls).toContain('status:job-kicad|job-craft')
  })

  it('notifies once per phase per tool, so two runs do not mute each other', async () => {
    let current = status({ jobs: [job('download', { id: 'job-kicad', tool: 'kicad' })] })
    const transport = fakeTransport({ status: () => current })
    controller = new ToolchainController(transport, 1_000_000)
    await controller.refresh(['job-kicad'])
    current = status({
      jobs: [
        job('verify', { id: 'job-kicad', tool: 'kicad' }),
        job('download', { id: 'job-craft', tool: 'solidcraft' }),
      ],
    })
    await controller.refresh(['job-kicad', 'job-craft'])
    current = status({
      jobs: [
        job('verify', { id: 'job-kicad', tool: 'kicad' }),
        job('verify', { id: 'job-craft', tool: 'solidcraft' }),
      ],
    })
    await controller.refresh(['job-kicad', 'job-craft'])
    // Both tools reached `verify`, so both get their own "download done" notice.
    expect(controller.getSnapshot().toasts.filter(item => item.text.includes('下载完成'))).toHaveLength(2)
  })

  it('a picked path lands in the draft, never in the configuration', async () => {
    const transport = fakeTransport()
    controller = new ToolchainController(transport, 1_000_000)
    await controller.browse('kicad')
    expect(controller.getSnapshot().drafts.kicad).toBe('/picked/kicad')
    expect(transport.calls).not.toContain('save:kicad:/picked/kicad')
  })

  it('an unsupported chooser says so instead of failing silently', async () => {
    const transport = fakeTransport()
    transport.browse = async () => ({ kind: 'unsupported', message: 'no zenity' })
    controller = new ToolchainController(transport, 1_000_000)
    expect(await controller.browse('kicad')).toBeUndefined()
    expect(controller.getSnapshot().toasts.at(-1)?.tone).toBe('warn')
  })

  it('the picker lists what discovery found and takes the chosen row into the draft', async () => {
    const candidate = {
      path: 'C:\\Program Files\\KiCad\\10.0\\bin\\kicad-cli.exe',
      origin: 'system' as const, valid: true, version: '10.0.7',
    }
    const transport = fakeTransport({
      status: status({
        kicad: tool('kicad', 'unconfigured', {
          discovery: { tool: 'kicad', state: 'done', candidates: [candidate] },
        }),
      }),
    })
    controller = new ToolchainController(transport, 1_000_000)
    await controller.refresh()
    controller.openPicker('kicad')
    expect(controller.getSnapshot().picker?.tool).toBe('kicad')
    expect(controller.getSnapshot().picker?.chosen).toBeUndefined()
    expect(controller.getSnapshot().picker?.candidates).toHaveLength(1)

    controller.choosePick(candidate.path)
    expect(controller.getSnapshot().picker?.chosen).toBe(candidate.path)

    controller.confirmPick()
    expect(controller.getSnapshot().picker).toBeUndefined()
    expect(controller.getSnapshot().drafts.kicad).toBe(candidate.path)
    expect(transport.calls).not.toContain(`save:kicad:${candidate.path}`)
  })

  it('the picker closes without touching the draft when nothing was chosen', () => {
    controller.openPicker('solidcraft')
    controller.confirmPick()
    expect(controller.getSnapshot().drafts.solidcraft).toBe('')
    controller.closePicker()
    expect(controller.getSnapshot().picker).toBeUndefined()
  })

  it('the native link hands the choice to the OS dialog and closes on a pick', async () => {
    controller.openPicker('kicad')
    await controller.nativePick()
    expect(controller.getSnapshot().picker).toBeUndefined()
    expect(controller.getSnapshot().drafts.kicad).toBe('/picked/kicad')
  })

  it('a cancelled OS dialog leaves the picker open, not stuck', async () => {
    const transport = fakeTransport()
    transport.browse = async () => ({ kind: 'cancelled' })
    controller = new ToolchainController(transport, 1_000_000)
    controller.openPicker('kicad')
    await controller.nativePick()
    expect(controller.getSnapshot().picker).toMatchObject({ tool: 'kicad', nativePending: false })
  })

  it('dismissing a toast removes it and is idempotent', async () => {
    controller.toast('info', 'one')
    const id = controller.getSnapshot().toasts[0]?.id ?? 0
    controller.dismiss(id)
    expect(controller.getSnapshot().toasts).toHaveLength(0)
    controller.dismiss(id)
    expect(controller.getSnapshot().toasts).toHaveLength(0)
  })

  it('caps the stack so a noisy host cannot flood the overlay', () => {
    for (let index = 0; index < 6; index += 1) controller.toast('info', `notice ${index}`)
    expect(controller.getSnapshot().toasts).toHaveLength(3)
  })

  it('cancel keeps the job on screen until the host says it stopped', async () => {
    // A request is not a result: the Host still owns a live aria2/7-Zip process,
    // so the bar must stay — relabelled — and the poll stays scoped to that job.
    const transport = fakeTransport({ status: () => status({ job: job('download') }) })
    controller = new ToolchainController(transport, 1_000_000)
    await controller.cancel('job-1')
    expect(transport.calls).toContain('cancel:job-1')
    expect(transport.calls.filter(call => call.startsWith('status'))).toEqual(['status:job-1'])
    const snapshot = controller.getSnapshot()
    expect(snapshot.jobs.kicad).toMatchObject({ id: 'job-1', phase: 'download' })
    expect(jobCancelling(snapshot, snapshot.jobs.kicad)).toBe(true)
  })

  it('a cancel the host refuses stops claiming the job is being stopped', async () => {
    // `false` means nothing was running: drop the relabel and re-read that id so
    // the surface shows the phase it actually ended in, not a stuck spinner.
    const transport = fakeTransport({ status: () => status({ job: job('cancelled') }) })
    transport.cancel = async id => { transport.calls.push(`cancel:${id}`); return false }
    controller = new ToolchainController(transport, 1_000_000)
    await controller.cancel('job-1')
    const snapshot = controller.getSnapshot()
    expect(snapshot.cancelling).toEqual([])
    expect(jobCancelling(snapshot, snapshot.jobs.kicad)).toBe(false)
    expect(snapshot.jobs.kicad).toMatchObject({ phase: 'cancelled' })
  })

  it('stop() detaches listeners so an unloaded plugin cannot notify', () => {
    const listener = vi.fn()
    controller.subscribe(listener)
    controller.stop()
    controller.toast('info', 'after stop')
    expect(listener).not.toHaveBeenCalled()
  })

  it('wakes capability listeners for a configuration change, not for noise', async () => {
    // A document action re-reads the installation report on this signal, and
    // that report probes both installations — so it must fire for a new root,
    // not for a keystroke in the path field or a notice (§5).
    let current = status({ kicad: tool('kicad', 'configured', { installPath: '/a', appPath: '/a/kicad' }) })
    controller = new ToolchainController(fakeTransport({ status: () => current }), 1_000_000)
    const capability = vi.fn()
    controller.onCapabilityChange(capability)

    await controller.refresh()
    expect(capability).toHaveBeenCalledTimes(1)
    // Drafts, notices and pickers are UI state, not capability.
    controller.setDraft('kicad', '/typing/kicad')
    controller.toast('info', 'notice')
    expect(capability).toHaveBeenCalledTimes(1)

    current = status({ kicad: tool('kicad', 'configured', { installPath: '/b', appPath: '/b/kicad' }) })
    await controller.refresh()
    expect(capability).toHaveBeenCalledTimes(2)
    // The same answer again is not a change.
    await controller.refresh()
    expect(capability).toHaveBeenCalledTimes(2)

    // A verdict change counts too: an installation that became invalid must
    // take the action away.
    current = status({ kicad: tool('kicad', 'invalid', { installPath: '/b', error: 'no kicad-cli' }) })
    await controller.refresh()
    expect(capability).toHaveBeenCalledTimes(3)
  })

  it('stop() also detaches capability listeners', () => {
    const capability = vi.fn()
    controller.onCapabilityChange(capability)
    controller.stop()
    controller.toast('info', 'after stop')
    expect(capability).not.toHaveBeenCalled()
  })
})
