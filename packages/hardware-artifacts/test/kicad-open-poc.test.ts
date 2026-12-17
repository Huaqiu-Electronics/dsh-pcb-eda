/**
 * Project-aware KiCad launch through the optional `kicad-open-poc` helper.
 *
 * The helper is a Windows x64 package input: it must be used only when a valid
 * KiCad Project Manager executable and a matching project/design pair exist,
 * awaited for completion, and bypassed to the existing direct editor launch
 * whenever it is unavailable or cannot be started. A helper that starts and
 * exits non-zero is a reported failure, never silently retried as a direct open.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveKicadOpenPocTarget } from '../src/kicad-open-poc.js'
import { HardwareArtifactService, type HardwareArtifactsOptions } from '../src/service.js'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

interface Fixture {
  readonly root: string
  readonly kicadRoot: string
  readonly kicadExe: string
  readonly schematicExe: string
  readonly boardExe: string
  readonly helperPath: string
  readonly projectDir: string
  readonly projectPath: string
  readonly rootSch: string
  readonly childSch: string
  readonly rootPcb: string
  readonly otherPcb: string
  readonly loosePcb: string
  readonly nonconformingProject: string
  readonly nonconformingSch: string
}

function fixture(options: { readonly omitKicad?: boolean } = {}): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'kicad-open-poc-service-'))
  roots.push(root)
  const exe = process.platform === 'win32' ? '.exe' : ''
  const kicadRoot = join(root, 'KiCad 10')
  const bin = join(kicadRoot, 'bin')
  mkdirSync(bin, { recursive: true })
  const kicadExe = join(bin, `kicad${exe}`)
  const schematicExe = join(bin, `eeschema${exe}`)
  const boardExe = join(bin, `pcbnew${exe}`)
  const cli = join(bin, `kicad-cli${exe}`)
  if (!options.omitKicad) writeFileSync(kicadExe, 'stub kicad')
  writeFileSync(schematicExe, 'stub eeschema')
  writeFileSync(boardExe, 'stub pcbnew')
  writeFileSync(cli, 'stub kicad-cli')

  const helperPath = join(root, 'native-tools', 'kicad-open-poc.exe')
  mkdirSync(join(root, 'native-tools'), { recursive: true })
  writeFileSync(helperPath, 'stub helper')

  const projectDir = join(root, 'My Project 中文')
  mkdirSync(projectDir, { recursive: true })
  const projectPath = join(projectDir, 'Controller.kicad_pro')
  const rootSch = join(projectDir, 'Controller.kicad_sch')
  const childSch = join(projectDir, 'power.kicad_sch')
  const rootPcb = join(projectDir, 'Controller.kicad_pcb')
  const otherPcb = join(projectDir, 'front-panel.kicad_pcb')
  const loosePcb = join(projectDir, 'loose.kicad_pcb')
  writeFileSync(projectPath, '{}')
  writeFileSync(rootSch, '(kicad_sch (version 20231120))\n')
  writeFileSync(childSch, '(kicad_sch (version 20231120))\n')
  writeFileSync(rootPcb, '(kicad_pcb (version 20240108))\n')
  writeFileSync(otherPcb, '(kicad_pcb (version 20240108))\n')
  writeFileSync(loosePcb, '(kicad_pcb (version 20240108))\n')

  const nonconformingDir = join(root, 'nonconforming')
  mkdirSync(nonconformingDir, { recursive: true })
  const nonconformingProject = join(nonconformingDir, 'board.kicad_pro')
  const nonconformingSch = join(nonconformingDir, 'main.kicad_sch')
  writeFileSync(nonconformingProject, '{}')
  writeFileSync(nonconformingSch, '(kicad_sch (version 20231120))\n')

  return {
    root, kicadRoot, kicadExe, schematicExe, boardExe, helperPath,
    projectDir, projectPath, rootSch, childSch, rootPcb, otherPcb, loosePcb,
    nonconformingProject, nonconformingSch,
  }
}

interface Harness {
  readonly service: HardwareArtifactService
  readonly spawnProcess: ReturnType<typeof vi.fn>
  readonly runCommand: ReturnType<typeof vi.fn>
  readonly warn: ReturnType<typeof vi.fn>
}

function harness(
  files: Fixture,
  overrides: Partial<HardwareArtifactsOptions> & {
    readonly helperResolve?: () => Promise<{ name: string; executablePath: string; version: string; platform: string; architecture: string } | undefined>
  } = {},
): Harness {
  const spawnProcess = vi.fn(() => ({ pid: 4242 }))
  const runCommand = vi.fn(async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false }))
  const warn = vi.fn()
  const resolveHelper = overrides.helperResolve ?? (async () => ({
    name: 'kicadOpenPoc',
    executablePath: files.helperPath,
    version: '0.2.0',
    platform: 'win32',
    architecture: 'x64',
  }))
  const service = new HardwareArtifactService({
    kicadRoot: files.kicadRoot,
    probeVersion: () => '10.0.7',
    platform: 'win32',
    architecture: 'x64',
    nativeTools: () => ({ resolve: () => resolveHelper() as never }),
    spawnProcess,
    runCommand,
    warn,
    ...overrides,
  })
  return { service, spawnProcess, runCommand, warn }
}

function directLaunch(harness: Harness, command: string, path: string, cwd: string): void {
  expect(harness.spawnProcess).toHaveBeenCalledWith(command, [path], {
    cwd, detached: true, stdio: 'ignore', windowsHide: true, shell: false,
  })
}

describe('resolveKicadOpenPocTarget', () => {
  it('uses the active project root for a Workbench schematic even when a child sheet is displayed', () => {
    const files = fixture()
    expect(resolveKicadOpenPocTarget({
      artifactPath: files.childSch,
      projectPath: files.projectPath,
      kind: 'schematic',
    })).toEqual({ editor: 'schematic', projectPath: files.projectPath })
  })

  it('requires the selected Workbench board to be the project expected root board', () => {
    const files = fixture()
    expect(resolveKicadOpenPocTarget({
      artifactPath: files.rootPcb,
      projectPath: files.projectPath,
      kind: 'pcb',
    })).toEqual({ editor: 'pcb', projectPath: files.projectPath })
    expect(resolveKicadOpenPocTarget({
      artifactPath: files.otherPcb,
      projectPath: files.projectPath,
      kind: 'pcb',
    })).toBeUndefined()
  })

  it('recognizes only same-stem project siblings when no project context is supplied', () => {
    const files = fixture()
    expect(resolveKicadOpenPocTarget({ artifactPath: files.rootSch, kind: 'schematic' }))
      .toEqual({ editor: 'schematic', projectPath: files.projectPath })
    expect(resolveKicadOpenPocTarget({ artifactPath: files.childSch, kind: 'schematic' })).toBeUndefined()
    expect(resolveKicadOpenPocTarget({ artifactPath: files.rootPcb, kind: 'pcb' }))
      .toEqual({ editor: 'pcb', projectPath: files.projectPath })
    expect(resolveKicadOpenPocTarget({ artifactPath: files.loosePcb, kind: 'pcb' })).toBeUndefined()
    expect(resolveKicadOpenPocTarget({ artifactPath: files.projectPath, kind: 'project' })).toBeUndefined()
  })

  it('does not pass a nonconforming project/editor combination to the helper', () => {
    const files = fixture()
    expect(resolveKicadOpenPocTarget({
      artifactPath: files.nonconformingSch,
      projectPath: files.nonconformingProject,
      kind: 'schematic',
    })).toBeUndefined()
  })
})

describe('HardwareArtifactService helper launch', () => {
  it('awaits the helper with the exact argv for a Workbench schematic request', async () => {
    const files = fixture()
    const h = harness(files)
    const result = await h.service.open({
      application: 'kicad', artifactPath: files.rootSch, projectPath: files.projectPath, kind: 'schematic',
    })
    const args = ['--editor', 'schematic', '--kicad', files.kicadExe, files.projectPath]
    expect(h.runCommand).toHaveBeenCalledWith(files.helperPath, args, { cwd: files.projectDir, timeoutMs: 0 })
    expect(h.spawnProcess).not.toHaveBeenCalled()
    expect(result).toEqual({ launched: true, command: files.helperPath, args, cwd: files.projectDir })
  })

  it('opens the project root for a child sheet instead of treating the child as project root', async () => {
    const files = fixture()
    const h = harness(files)
    await h.service.open({
      application: 'kicad', artifactPath: files.childSch, projectPath: files.projectPath, kind: 'schematic',
    })
    expect(h.runCommand).toHaveBeenCalledWith(
      files.helperPath,
      ['--editor', 'schematic', '--kicad', files.kicadExe, files.projectPath],
      { cwd: files.projectDir, timeoutMs: 0 },
    )
  })

  it('uses the PCB editor helper for the expected root board', async () => {
    const files = fixture()
    const h = harness(files)
    await h.service.open({
      application: 'kicad', artifactPath: files.rootPcb, projectPath: files.projectPath, kind: 'pcb',
    })
    expect(h.runCommand).toHaveBeenCalledWith(
      files.helperPath,
      ['--editor', 'pcb', '--kicad', files.kicadExe, files.projectPath],
      { cwd: files.projectDir, timeoutMs: 0 },
    )
  })

  it('keeps the direct PCB launch for an arbitrary selected board', async () => {
    const files = fixture()
    const h = harness(files)
    const result = await h.service.open({
      application: 'kicad', artifactPath: files.otherPcb, projectPath: files.projectPath, kind: 'pcb',
    })
    expect(h.runCommand).not.toHaveBeenCalled()
    directLaunch(h, files.boardExe, files.otherPcb, files.projectDir)
    expect(result.pid).toBe(4242)
  })

  it('uses the helper for a root schematic and board found by same-stem sibling', async () => {
    const files = fixture()
    const h = harness(files)
    await h.service.open({ application: 'kicad', artifactPath: files.rootSch, kind: 'schematic' })
    await h.service.open({ application: 'kicad', artifactPath: files.rootPcb, kind: 'pcb' })
    expect(h.runCommand).toHaveBeenNthCalledWith(1,
      files.helperPath, ['--editor', 'schematic', '--kicad', files.kicadExe, files.projectPath],
      { cwd: files.projectDir, timeoutMs: 0 })
    expect(h.runCommand).toHaveBeenNthCalledWith(2,
      files.helperPath, ['--editor', 'pcb', '--kicad', files.kicadExe, files.projectPath],
      { cwd: files.projectDir, timeoutMs: 0 })
  })

  it('keeps the direct launch for child schematics and loose boards without a project sibling', async () => {
    const files = fixture()
    const h = harness(files)
    await h.service.open({ application: 'kicad', artifactPath: files.childSch, kind: 'schematic' })
    directLaunch(h, files.schematicExe, files.childSch, files.projectDir)
    h.spawnProcess.mockClear()
    await h.service.open({ application: 'kicad', artifactPath: files.loosePcb, kind: 'pcb' })
    directLaunch(h, files.boardExe, files.loosePcb, files.projectDir)
    expect(h.runCommand).not.toHaveBeenCalled()
  })

  it('keeps the project manager direct launch for .kicad_pro documents', async () => {
    const files = fixture()
    const h = harness(files)
    await h.service.open({ application: 'kicad', artifactPath: files.projectPath, kind: 'project' })
    expect(h.runCommand).not.toHaveBeenCalled()
    directLaunch(h, files.kicadExe, files.projectPath, files.projectDir)
  })

  it('falls back to direct launch when the installation has no project manager executable', async () => {
    const files = fixture({ omitKicad: true })
    const h = harness(files)
    await h.service.open({
      application: 'kicad', artifactPath: files.rootSch, projectPath: files.projectPath, kind: 'schematic',
    })
    expect(h.runCommand).not.toHaveBeenCalled()
    directLaunch(h, files.schematicExe, files.rootSch, files.projectDir)
  })

  it.each([
    ['registry missing', { nativeTools: undefined }],
    ['native tool not advertised', { nativeTools: () => ({ resolve: async () => undefined }) }],
    ['helper executable missing on disk', { helperResolve: async () => ({
      name: 'kicadOpenPoc', executablePath: '/missing/kicad-open-poc.exe', version: '0.2.0', platform: 'win32', architecture: 'x64',
    }) }],
    ['runner cannot start helper', { runCommand: vi.fn(async () => { throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }) }) }],
  ])('falls back to direct launch when the helper is unavailable (%s)', async (_label, overrides) => {
    const files = fixture()
    const h = harness(files, overrides as Partial<HardwareArtifactsOptions>)
    const result = await h.service.open({
      application: 'kicad', artifactPath: files.rootSch, projectPath: files.projectPath, kind: 'schematic',
    })
    directLaunch(h, files.schematicExe, files.rootSch, files.projectDir)
    expect(result.pid).toBe(4242)
  })

  it.each([
    ['darwin', 'x64'],
    ['linux', 'x64'],
    ['win32', 'arm64'],
  ])('never invokes the helper on unsupported runtime %s/%s', async (platform, architecture) => {
    const files = fixture()
    const h = harness(files, { platform: platform as NodeJS.Platform, architecture })
    await h.service.open({
      application: 'kicad', artifactPath: files.rootSch, projectPath: files.projectPath, kind: 'schematic',
    })
    expect(h.runCommand).not.toHaveBeenCalled()
    directLaunch(h, files.schematicExe, files.rootSch, files.projectDir)
  })

  it('reports a non-zero helper exit with its diagnostic output and does not launch directly', async () => {
    const files = fixture()
    const h = harness(files, {
      runCommand: vi.fn(async () => ({ exitCode: 6, stdout: '', stderr: 'requested PCB Editor menu item was not found', timedOut: false })),
    })
    await expect(h.service.open({
      application: 'kicad', artifactPath: files.rootPcb, projectPath: files.projectPath, kind: 'pcb',
    })).rejects.toMatchObject({
      code: 'launch-failed',
      status: 500,
      message: expect.stringContaining('requested PCB Editor menu item was not found'),
    })
    expect(h.spawnProcess).not.toHaveBeenCalled()
  })

  it('reports a helper timeout with launch-failed and does not launch directly', async () => {
    const files = fixture()
    const h = harness(files, {
      runCommand: vi.fn(async () => ({ exitCode: null, stdout: '', stderr: '', timedOut: true })),
    })
    await expect(h.service.open({
      application: 'kicad', artifactPath: files.rootSch, projectPath: files.projectPath, kind: 'schematic',
    })).rejects.toMatchObject({ code: 'launch-failed', status: 500, message: expect.stringContaining('timed out') })
    expect(h.spawnProcess).not.toHaveBeenCalled()
  })

  it('reports a missing configured KiCad installation without invoking a PATH fallback', async () => {
    const files = fixture()
    const h = harness(files, { kicadRoot: join(files.root, 'no-kicad') })
    await expect(h.service.open({
      application: 'kicad', artifactPath: files.rootSch, projectPath: files.projectPath, kind: 'schematic',
    })).rejects.toMatchObject({ code: 'missing-executable', status: 412 })
    expect(h.runCommand).not.toHaveBeenCalled()
    expect(h.spawnProcess).not.toHaveBeenCalled()
  })

  it('leaves the existing SolidCraft direct launch unaffected', async () => {
    const files = fixture()
    const exe = process.platform === 'win32' ? '.exe' : ''
    const solidcraftRoot = join(files.root, 'SolidCraft App')
    mkdirSync(solidcraftRoot, { recursive: true })
    writeFileSync(join(solidcraftRoot, `solidcraft-cli${exe}`), 'stub cli')
    writeFileSync(join(solidcraftRoot, `SolidCraft${exe}`), 'stub gui')
    const mechanical = join(files.root, 'mechanical')
    mkdirSync(mechanical, { recursive: true })
    const model = join(mechanical, 'plate.step')
    writeFileSync(model, 'STEP')
    const h = harness(files, {
      solidcraftRoot,
      probeVersion: (_executable, tool) => (tool === 'solidcraft' ? '0.49.1' : '10.0.7'),
    })
    const result = await h.service.open({ application: 'solidcraft', artifactPath: model, kind: 'mechanical-3d' })
    expect(h.runCommand).not.toHaveBeenCalled()
    directLaunch(h, join(solidcraftRoot, `SolidCraft${exe}`), model, mechanical)
    expect(result.pid).toBe(4242)
  })
})