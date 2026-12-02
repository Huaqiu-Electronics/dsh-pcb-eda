import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { NativeToolName } from '@huaqiu/dsh-plugin-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HardwareArtifactService, groupBomRows, parseCsv } from '../src/service.js'

let root: string

beforeEach(() => {
  // Canonicalized: the service authorizes through realpath, and macOS's
  // /var -> /private/var symlink would otherwise fail every exact-path assertion.
  root = realpathSync(mkdtempSync(join(tmpdir(), 'hw-artifacts-')))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function write(relative: string, content = ''): string {
  const path = join(root, relative)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content, 'utf8')
  return path
}

const IS_WINDOWS = process.platform === 'win32'

/**
 * Install a fake KiCad tree in the layout this host platform resolves.
 * @param name - directory under the temp root, so a test can install two.
 * @returns the installation root and the executables it contains.
 */
function fakeKicad(name = 'kicad'): {
  root: string; cli: string; eeschema: string; pcbnew: string; projectManager: string
} {
  if (process.platform === 'darwin') {
    const app = join(root, name, 'KiCad.app')
    const cli = write(join(name, 'KiCad.app/Contents/MacOS/kicad-cli'), '')
    const projectManager = write(join(name, 'KiCad.app/Contents/MacOS/kicad'), '')
    const eeschema = write(join(name, 'KiCad.app/Contents/Applications/eeschema.app/Contents/MacOS/eeschema'), '')
    const pcbnew = write(join(name, 'KiCad.app/Contents/Applications/pcbnew.app/Contents/MacOS/pcbnew'), '')
    return { root: app, cli, eeschema, pcbnew, projectManager }
  }
  const suffix = IS_WINDOWS ? '.exe' : ''
  const installRoot = join(root, name)
  const cli = write(join(name, 'bin', `kicad-cli${suffix}`), '')
  const projectManager = write(join(name, 'bin', `kicad${suffix}`), '')
  const eeschema = write(join(name, 'bin', `eeschema${suffix}`), '')
  const pcbnew = write(join(name, 'bin', `pcbnew${suffix}`), '')
  return { root: installRoot, cli, eeschema, pcbnew, projectManager }
}

/**
 * Install a fake portable SolidCraft distribution.
 *
 * The layout is the one the resolver reads on this platform: both executables
 * at the installation root, which is what a portable archive extracts to.
 * @param name - directory under the temp root, so a test can install two.
 * @returns the installation root and the two executables it contains.
 */
function fakeSolidcraft(name = 'solidcraft-0.49.1'): { root: string; gui: string; cli: string } {
  const suffix = IS_WINDOWS ? '.exe' : ''
  const cli = write(join(name, `solidcraft-cli${suffix}`), '')
  // The capitalised spelling the resolver looks for first on every platform;
  // writing `solidcraft.exe` would still resolve on Windows, but by accident.
  const gui = write(join(name, `SolidCraft${suffix}`), '')
  return { root: join(root, name), gui, cli }
}

function sheet(file: string, name = file): string {
  return `  (sheet (at 10 10) (size 20 20) (uuid "0000") (property "Sheetname" "${name}") (property "Sheetfile" "${file}"))\n`
}

function schematic(children: readonly string[] = []): string {
  return `(kicad_sch (version 20231120)\n${children.map(child => sheet(child)).join('')})\n`
}

describe('deterministic discovery', () => {
  it('resolves one unambiguous project and keeps source identities', () => {
    write('main.kicad_pro', '{}')
    write('main.kicad_sch', schematic([]))
    write('main.kicad_pcb')
    write('mech/assembly.step')

    const result = new HardwareArtifactService().discover(root)
    expect(result.issue).toBeUndefined()
    expect(result.selected?.schematic?.path).toBe(join(root, 'main.kicad_sch'))
    expect(result.selected?.rootSheet?.path).toBe(join(root, 'main.kicad_sch'))
    expect(result.selected?.sheets).toEqual([])
    expect(result.selected?.bom?.sourcePath).toBe(join(root, 'main.kicad_sch'))
    expect(result.selected?.pcb3d?.sourcePath).toBe(join(root, 'main.kicad_pcb'))
    expect(result.selected?.defaultBoard).toBe(join(root, 'main.kicad_pcb'))
    expect(result.selected?.mechanical.map(model => model.path)).toEqual([join(root, 'mech/assembly.step')])
  })

  it('resolves the child hierarchy from sheet references and ignores unrelated siblings', () => {
    write('main.kicad_pro', '{}')
    write('main.kicad_sch', schematic(['sub/power.kicad_sch', 'sub/mcu.kicad_sch']))
    write('sub/power.kicad_sch', schematic(['regulator.kicad_sch']))
    write('sub/regulator.kicad_sch', schematic([]))
    write('sub/mcu.kicad_sch', schematic([]))
    write('unrelated.kicad_sch', schematic([]))

    const result = new HardwareArtifactService().discover(root)
    const sheets = (result.selected?.sheets ?? []).map(sheet => sheet.path)
    expect(sheets).toEqual([
      join(root, 'sub/mcu.kicad_sch'),
      join(root, 'sub/power.kicad_sch'),
      join(root, 'sub/regulator.kicad_sch'),
    ])
    expect(sheets).not.toContain(join(root, 'unrelated.kicad_sch'))
    expect(result.selected?.selectionRequired).toBe(false)
  })

  it('tolerates a cyclic sheet reference instead of recursing forever', () => {
    write('main.kicad_pro', '{}')
    write('main.kicad_sch', schematic(['a.kicad_sch']))
    write('a.kicad_sch', schematic(['main.kicad_sch', 'b.kicad_sch']))
    write('b.kicad_sch', schematic([]))
    const result = new HardwareArtifactService().discover(root)
    expect((result.selected?.sheets ?? []).map(sheet => sheet.path)).toEqual([
      join(root, 'a.kicad_sch'),
      join(root, 'b.kicad_sch'),
    ])
  })

  it('states order readiness from the files it found, and never from that it did not check', () => {
    // One directory per case: discovery also assigns a unique schematic or board
    // from the scanned tree, so a shared root would blur what is being asserted.
    write('both/board.kicad_pro', '{}')
    write('both/board.kicad_sch', schematic([]))
    write('both/board.kicad_pcb')
    write('nosch/board.kicad_pro', '{}')
    write('nosch/board.kicad_pcb')
    write('noboard/sch.kicad_pro', '{}')
    write('noboard/sch.kicad_sch', schematic([]))
    const service = new HardwareArtifactService()
    const orderOf = (dir: string): unknown => service.discover(join(root, dir)).selected?.order

    // A board and a schematic: both operations can be packaged.
    expect(orderOf('both')).toEqual({ pcb: { ready: true }, pcba: { ready: true } })
    // A board but no schematic: PCBA has no BOM or positions to export.
    expect(orderOf('nosch')).toEqual({ pcb: { ready: true }, pcba: { ready: false, reason: 'no-schematic' } })
    // A schematic but no board: neither operation has anything to manufacture.
    expect(orderOf('noboard')).toEqual({
      pcb: { ready: false, reason: 'no-board' },
      pcba: { ready: false, reason: 'no-board' },
    })
  })

  it('requires explicit selection for multiple projects', () => {
    write('a.kicad_pro', '{}')
    write('b.kicad_pro', '{}')
    const result = new HardwareArtifactService().discover(root)
    expect(result.issue?.code).toBe('selection-required')
    expect(result.projects).toHaveLength(2)
  })

  it('ranks a project-owned board ahead of an unrelated neighbour', () => {
    write('main.kicad_pro', '{}')
    write('main.kicad_sch', schematic([]))
    write('power.kicad_pcb')
    write('main.kicad_pcb')
    const result = new HardwareArtifactService().discover(root)
    expect(result.selected?.boards.map(board => board.path)).toEqual([
      join(root, 'main.kicad_pcb'),
      join(root, 'power.kicad_pcb'),
    ])
    expect(result.selected?.defaultBoard).toBe(join(root, 'main.kicad_pcb'))
    expect(result.issue).toBeUndefined()
  })

  it('requires explicit board selection when no candidate is demonstrably owned', () => {
    write('board.kicad_pro', '{}')
    write('board.kicad_sch', schematic([]))
    write('alpha.kicad_pcb')
    write('beta.kicad_pcb')
    const result = new HardwareArtifactService().discover(root)
    expect(result.issue?.code).toBe('selection-required')
    expect(result.selected?.defaultBoard).toBeUndefined()
    expect(result.selected?.boards.map(board => board.path)).toEqual([
      join(root, 'alpha.kicad_pcb'),
      join(root, 'beta.kicad_pcb'),
    ])
  })

  it('honours an explicit manifest without creating it', () => {
    write('custom.pro', '{}')
    write('root_sch.kicad_sch', schematic([]))
    write('board_a.kicad_pcb')
    write('mech/case.step')
    write('.hardware-engineering.json', JSON.stringify({
      project: 'custom.pro',
      schematic: 'root_sch.kicad_sch',
      boards: [{ id: 'a', path: 'board_a.kicad_pcb' }],
      mechanical: [{ id: 'case', path: 'mech/case.step' }],
    }))

    const result = new HardwareArtifactService().discover(root)
    expect(result.manifestPath).toBe(join(root, '.hardware-engineering.json'))
    expect(result.issue).toBeUndefined()
    expect(result.selected?.path).toBe(join(root, 'custom.pro'))
    expect(result.selected?.schematic?.path).toBe(join(root, 'root_sch.kicad_sch'))
    expect(result.selected?.boards[0]?.id).toBe(`pcb:${join(root, 'board_a.kicad_pcb')}`)
    expect(result.selected?.defaultBoard).toBe(join(root, 'board_a.kicad_pcb'))
  })

  it('excludes build and archive folders from default discovery', () => {
    write('main.kicad_pro', '{}')
    write('dist/old.kicad_pcb')
    write('backup/copy.kicad_pcb')
    const result = new HardwareArtifactService().discover(root)
    expect(result.selected?.boards).toEqual([])
  })
})

describe('installation resolution and agent context', () => {
  it('resolves KiCad CLI and editors from one root, and reports missing SolidCraft', () => {
    const app = fakeKicad()
    const service = new HardwareArtifactService({ kicadRoot: app.root, probeVersion: () => '10.0.7' })
    const installed = service.installations()
    expect(installed.kicad).toMatchObject({
      configured: true,
      version: '10.0.7',
      cli: app.cli,
      pcbEditor: app.pcbnew,
      schematicEditor: app.eeschema,
    })
    expect(installed.solidcraft.configured).toBe(false)
    expect(installed.solidcraft.guiAvailable).toBe(false)
    expect(installed.solidcraft.cliAvailable).toBe(false)
    const text = service.environmentText()
    expect(text).toContain('<hardware_environment>')
    expect(text).toContain('configured: true')
    expect(text).toContain('installed: false')
    // §8.2: the prompt reaches a model provider, so no local path may travel in
    // it. The facts that matter (availability, version, formats) still do.
    expect(text).not.toContain(app.cli)
    expect(text).not.toContain(app.root)
    expect(text).toContain('cli_available: false')
    expect(text).toContain('input_formats: .step, .stp, .stl, .sc')
  })

  it('passes validated paths only through scoped child env', () => {
    const app = fakeKicad()
    const service = new HardwareArtifactService({ kicadRoot: app.root, probeVersion: () => '10.0.7' })
    expect(service.childEnvironment()).toEqual({
      HUAQIU_KICAD_CLI: app.cli,
      HUAQIU_KICAD_PCBNEW: app.pcbnew,
      HUAQIU_KICAD_EESCHEMA: app.eeschema,
    })
  })

  it('does not report an executable that failed validation', () => {
    const app = fakeKicad()
    const service = new HardwareArtifactService({ kicadRoot: app.root, probeVersion: () => undefined })
    expect(service.installations().kicad.configured).toBe(false)
    expect(service.environmentText()).toContain('did not answer a version probe')
  })
})

describe('native launch', () => {
  it('opens the exact selected schematic with no shell', async () => {
    const app = fakeKicad()
    const sch = write('main.kicad_sch', schematic([]))
    const calls: { command: string; args: readonly string[]; options: unknown }[] = []
    const service = new HardwareArtifactService({
      kicadRoot: app.root,
      probeVersion: () => '10.0.7',
      spawnProcess: (command, args, options) => {
        calls.push({ command, args, options })
        return { pid: 4242 }
      },
    })
    await expect(service.open({ application: 'kicad', artifactPath: sch, kind: 'schematic' })).resolves.toEqual({
      launched: true,
      command: app.eeschema,
      args: [sch],
      cwd: root,
      pid: 4242,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.options).toMatchObject({ cwd: root, detached: true, stdio: 'ignore', shell: false })
  })

  it('opens the exact selected PCB for the 3D destination', async () => {
    const app = fakeKicad()
    const board = write('main.kicad_pcb', '(kicad_pcb)')
    const calls: readonly string[][] = []
    const service = new HardwareArtifactService({
      kicadRoot: app.root,
      probeVersion: () => '10.0.7',
      spawnProcess: (_command, args) => {
        (calls as string[][]).push([...args])
        return { pid: 7 }
      },
    })
    await service.open({ application: 'kicad', artifactPath: board, kind: 'pcb-3d' })
    expect(calls).toEqual([[board]])
  })

  it('opens a project in the project manager, not in a board editor', async () => {
    const app = fakeKicad()
    const project = write('main.kicad_pro', '{}')
    const launched: { command: string; args: readonly string[] }[] = []
    const service = new HardwareArtifactService({
      kicadRoot: app.root,
      probeVersion: () => '10.0.7',
      spawnProcess: (command, args) => {
        launched.push({ command, args })
        return { pid: 11 }
      },
    })
    await service.open({ application: 'kicad', artifactPath: project, kind: 'project' })
    // One editor per document type: a `.kicad_pro` is the project manager's, and
    // handing it to `pcbnew` would open the wrong window (§3).
    expect(launched).toEqual([{ command: app.projectManager, args: [project] }])
    expect(launched[0]?.command).not.toBe(app.pcbnew)
    expect(launched[0]?.command).not.toBe(app.eeschema)
  })

  it('does not claim a worksheet, which has no verified editor resolution', async () => {
    const app = fakeKicad()
    // KiCad's page-layout editor can open one from its own menu, but this
    // product resolves no worksheet editor and §2 enables a format only after
    // its support is verified — so the route refuses rather than guessing.
    const worksheet = write('layout.kicad_wks', '(page_layout)')
    const spawn = vi.fn(() => ({ pid: 1 }))
    const service = new HardwareArtifactService({
      kicadRoot: app.root,
      probeVersion: () => '10.0.7',
      spawnProcess: spawn,
    })
    await expect(service.open({ application: 'kicad', artifactPath: worksheet, kind: 'schematic' }))
      .rejects.toMatchObject({ code: 'unsupported-artifact', status: 415 })
    expect(spawn).not.toHaveBeenCalled()
  })

  it('reports the formats KiCad verifiably opens, configured or not', () => {
    const app = fakeKicad()
    const configured = new HardwareArtifactService({ kicadRoot: app.root, probeVersion: () => '10.0.7' })
    expect(configured.installations().kicad).toMatchObject({
      configured: true,
      guiAvailable: true,
      inputFormats: ['.kicad_sch', '.kicad_pcb', '.kicad_pro'],
    })
    // `.kicad_wks` is absent on purpose: no editor resolution, no claim.
    expect(configured.installations().kicad.inputFormats).not.toContain('.kicad_wks')
    // Nothing installed: the list still answers "what would a hand-off accept?".
    expect(new HardwareArtifactService().installations().kicad.inputFormats)
      .toEqual(['.kicad_sch', '.kicad_pcb', '.kicad_pro'])
  })

  it('tells the agent the same KiCad formats, without local paths', () => {
    const app = fakeKicad()
    const text = new HardwareArtifactService({ kicadRoot: app.root, probeVersion: () => '10.0.7' }).environmentText()
    // One source for the routing table: the prompt and the header button read
    // the same list, so the agent cannot promise a format the action withholds.
    expect(text).toContain('input_formats: .kicad_sch, .kicad_pcb, .kicad_pro')
    expect(text).not.toContain('.kicad_wks')
    expect(text).not.toContain(app.root)
    expect(text).not.toContain(app.eeschema)
  })

  it('uses the newly configured installation on the next launch, not a cached one', async () => {
    // §5: the configuration is authoritative and a change takes effect without
    // a restart. The service reads settings through a thunk, so the second
    // launch must resolve the second root — never the first one's executable.
    const first = fakeKicad()
    const second = fakeKicad('kicad-10.0.8')
    const board = write('main.kicad_pcb', '(kicad_pcb)')
    let settings: { kicadRoot?: string } = { kicadRoot: first.root }
    const commands: string[] = []
    const service = new HardwareArtifactService({
      settings: () => settings,
      probeVersion: () => '10.0.7',
      spawnProcess: (command) => {
        commands.push(command)
        return { pid: 5 }
      },
    })
    await service.open({ application: 'kicad', artifactPath: board, kind: 'pcb' })
    settings = { kicadRoot: second.root }
    await service.open({ application: 'kicad', artifactPath: board, kind: 'pcb' })
    expect(commands).toHaveLength(2)
    expect(commands[0]).not.toBe(commands[1])
    expect(commands[1]?.startsWith(second.root)).toBe(true)
    // A removed installation does not silently fall back to the previous one.
    settings = {}
    await expect(service.open({ application: 'kicad', artifactPath: board, kind: 'pcb' }))
      .rejects.toMatchObject({ code: 'missing-executable', status: 412 })
    expect(commands).toHaveLength(2)
  })

  it('refuses a missing or unsupported artifact', async () => {
    const app = fakeKicad()
    const service = new HardwareArtifactService({ kicadRoot: app.root, probeVersion: () => '10.0.7' })
    await expect(service.open({ application: 'kicad', artifactPath: join(root, 'nope.kicad_pcb'), kind: 'pcb' }))
      .rejects.toThrow(/does not exist/)
    const txt = write('notes.txt')
    await expect(service.open({ application: 'kicad', artifactPath: txt, kind: 'schematic' }))
      .rejects.toThrow(/unsupported KiCad artifact/)
  })

  it('reports an unconfigured installation rather than guessing a binary', async () => {
    const sch = write('main.kicad_sch', schematic([]))
    const service = new HardwareArtifactService()
    await expect(service.open({ application: 'kicad', artifactPath: sch, kind: 'schematic' }))
      .rejects.toThrow(/no editor/)
  })
})

describe('SolidCraft hand-off', () => {
  it('launches the validated GUI with the document as one argument', async () => {
    const app = fakeSolidcraft()
    // A space and non-ASCII characters in the path are the point: argv entries
    // are passed as an array, so nothing has to be quoted and nothing can be
    // split or mis-encoded on the way to the OS (§7.4, §12).
    const design = write('mech/左侧 支架.step', 'ISO-10303-21;')
    const calls: { command: string; args: readonly string[]; options: unknown }[] = []
    const service = new HardwareArtifactService({
      solidcraftRoot: app.root,
      probeVersion: () => '0.49.1',
      spawnProcess: (command, args, options) => {
        calls.push({ command, args, options })
        return { pid: 99 }
      },
    })
    await expect(service.open({ application: 'solidcraft', artifactPath: design, kind: 'mechanical-3d' })).resolves.toEqual({
      launched: true,
      command: app.gui,
      args: [design],
      cwd: join(root, 'mech'),
      pid: 99,
    })
    expect(calls).toHaveLength(1)
    // No shell, and the working directory is the document's own folder: a
    // portable distribution resolves its plugin and importer folders relative to
    // the process, not to the CWD, but the file it is handed is relative to it.
    expect(calls[0]?.options).toMatchObject({ detached: true, stdio: 'ignore', shell: false, cwd: join(root, 'mech') })
  })

  it('reports the input formats as a property of the application, configured or not', () => {
    const app = fakeSolidcraft()
    const configured = new HardwareArtifactService({ solidcraftRoot: app.root, probeVersion: () => '0.49.1' })
    expect(configured.installations().solidcraft).toMatchObject({
      configured: true,
      guiAvailable: true,
      cliAvailable: true,
      // What a hand-off would accept: the product's SolidCraft inputs, `.stl`
      // included because the document header hands `.step` and `.stl` to it.
      inputFormats: ['.step', '.stp', '.stl', '.sc'],
    })
    // Nothing installed: the format list still answers "what would this open?",
    // which is what the document action and the agent prompt both ask.
    expect(new HardwareArtifactService().installations().solidcraft.inputFormats).toEqual(['.step', '.stp', '.stl', '.sc'])
  })

  it('launches a .stl document through the configured GUI, and still refuses what it cannot read', async () => {
    const app = fakeSolidcraft()
    const stl = write('mech/bracket.stl', 'solid fixture')
    const calls: { command: string; args: readonly string[] }[] = []
    const service = new HardwareArtifactService({
      solidcraftRoot: app.root,
      probeVersion: () => '0.49.1',
      spawnProcess: (command, args) => {
        calls.push({ command, args })
        return { pid: 7 }
      },
    })
    // The document header hands `.step` and `.stl` to the configured SolidCraft,
    // so the launch accepts both; the GUI, not the CLI, is what receives them.
    await expect(service.open({ application: 'solidcraft', artifactPath: stl, kind: 'mechanical-3d' }))
      .resolves.toMatchObject({ launched: true, command: app.gui, args: [stl] })
    expect(calls).toHaveLength(1)

    // §7.1 still holds for the formats the previewer draws but nothing hands off.
    const target = write('mech/bracket.3mf', 'solid fixture')
    await expect(service.open({ application: 'solidcraft', artifactPath: target, kind: 'mechanical-3d' }))
      .rejects.toMatchObject({ code: 'unsupported-artifact', status: 415 })
  })

  it('refuses to launch from a CLI-only extraction', async () => {
    // A portable archive that lost its GUI: the CLI still resolves and still
    // answers a version, and that must not enable a document hand-off (§6.2).
    const suffix = IS_WINDOWS ? '.exe' : ''
    write(`cli-only/solidcraft-cli${suffix}`, '')
    const installRoot = join(root, 'cli-only')
    const design = write('mech/part.step', '')
    const service = new HardwareArtifactService({ solidcraftRoot: installRoot, probeVersion: () => '0.49.1' })
    expect(service.installations().solidcraft).toMatchObject({
      configured: true,
      guiAvailable: false,
      cliAvailable: true,
    })
    await expect(service.open({ application: 'solidcraft', artifactPath: design, kind: 'mechanical-3d' }))
      .rejects.toMatchObject({ code: 'missing-executable', status: 412 })
  })

  it('re-checks the file after resolving the installation, before spawning', async () => {
    // Resolving an installation runs both executables to read their versions,
    // which is long enough for a document to be deleted underneath the action.
    // The first existence check passes; the launch must not (§7.2 step 3).
    const app = fakeSolidcraft()
    const design = write('mech/part.step', '')
    const spawn = vi.fn(() => ({ pid: 1 }))
    const service = new HardwareArtifactService({
      solidcraftRoot: app.root,
      probeVersion: () => {
        rmSync(design, { force: true })
        return '0.49.1'
      },
      spawnProcess: spawn,
    })
    await expect(service.open({ application: 'solidcraft', artifactPath: design, kind: 'mechanical-3d' }))
      .rejects.toMatchObject({ code: 'missing-artifact', status: 404 })
    expect(spawn).not.toHaveBeenCalled()
  })

  it('states the two halves separately to the agent, and no local paths', () => {
    const app = fakeSolidcraft()
    // Only the CLI half of a portable extraction.
    const suffix = IS_WINDOWS ? '.exe' : ''
    write(`cli-only/solidcraft-cli${suffix}`, '')
    const text = (root: string): string => new HardwareArtifactService({
      solidcraftRoot: root,
      probeVersion: () => '0.49.1',
    }).environmentText()

    const complete = text(app.root)
    expect(complete).toContain('installed: true')
    expect(complete).toContain('gui_launch: true')
    expect(complete).toContain('cli_available: true')
    expect(complete).toContain('input_formats: .step, .stp, .stl, .sc')
    // §8.2: a model provider needs the capability, not where it lives on disk.
    expect(complete).not.toContain(app.root)
    expect(complete).not.toContain(app.gui)

    // GUI missing, CLI present: the agent may describe a command line but must
    // not promise a hand-off (§6.2, §8.2).
    const cliOnly = text(join(root, 'cli-only'))
    expect(cliOnly).toContain('installed: true')
    expect(cliOnly).toContain('gui_launch: false')
    expect(cliOnly).toContain('cli_available: true')
    // Neither: no claim, and a pointer at where the user fixes it.
    const neither = text(join(root, 'nowhere'))
    expect(neither).toContain('installed: false')
    expect(neither).toMatch(/missing: .*SolidCraft/)
    expect(neither).toContain('Settings → Hardware Engineering')
    // The validation error survives — it says what is wrong — but the directory
    // it looked in does not travel to the model provider (§8.2).
    expect(neither).toContain('no solidcraft executable under <path>')
    expect(neither).not.toContain(root)
  })

  it('redacts the configured installation paths without mangling the sentence', () => {
    // The replacement is by identity, so a root with spaces and non-ASCII
    // characters is redacted as a whole — a path-shaped pattern loose enough to
    // catch it would also eat prose like "step/stp".
    const name = 'SolidCraft 安装 0.49.1'
    mkdirSync(join(root, name), { recursive: true })
    writeFileSync(join(root, name, 'readme.txt'), 'no executables in this extraction')
    const text = new HardwareArtifactService({ solidcraftRoot: join(root, name) }).environmentText()
    expect(text).toContain('error: no solidcraft executable under <path>')
    expect(text).not.toContain(name)
    expect(text).not.toContain('安装')
    // A clean report substitutes nothing.
    expect(new HardwareArtifactService().environmentText()).not.toContain('<path>')
  })

  it('reports a spawn the OS refused instead of claiming a launch', async () => {
    const app = fakeSolidcraft()
    const design = write('mech/part.step', '')
    // A configured executable can still fail to exec (permissions, a corrupted
    // image, a removed drive). The action must surface that, not a success.
    const refused = new HardwareArtifactService({
      solidcraftRoot: app.root,
      probeVersion: () => '0.49.1',
      spawnProcess: () => { throw Object.assign(new Error('spawn EACCES'), { code: 'EACCES' }) },
    })
    await expect(refused.open({ application: 'solidcraft', artifactPath: design, kind: 'mechanical-3d' }))
      .rejects.toMatchObject({ code: 'launch-failed', status: 500 })

    // The same failure through `spawn`'s asynchronous `error` event: the call
    // resolves only after the event, so this path is the one that keeps
    // "launched" honest for a real child process.
    const asyncFailure = new HardwareArtifactService({
      solidcraftRoot: app.root,
      probeVersion: () => '0.49.1',
      spawnProcess: () => ({
        pid: undefined,
        once(event: string, listener: (error: Error) => void) {
          if (event === 'error') queueMicrotask(() => { listener(new Error('spawn ENOENT')) })
          return this
        },
        removeListener() {},
      }),
    })
    await expect(asyncFailure.open({ application: 'solidcraft', artifactPath: design, kind: 'mechanical-3d' }))
      .rejects.toMatchObject({ code: 'launch-failed', status: 500 })
  })

  it('never falls back to PATH when the configured installation is removed', async () => {
    const app = fakeSolidcraft()
    const design = write('mech/part.step', '')
    let settings: { solidcraftRoot?: string } = { solidcraftRoot: app.root }
    const spawn = vi.fn(() => ({ pid: 1 }))
    const service = new HardwareArtifactService({
      settings: () => settings,
      probeVersion: () => '0.49.1',
      spawnProcess: spawn,
    })
    await service.open({ application: 'solidcraft', artifactPath: design, kind: 'mechanical-3d' })
    settings = {}
    // §5: no silent substitution, no system association, no PATH lookup — the
    // action stops and the settings page is where the user fixes it.
    await expect(service.open({ application: 'solidcraft', artifactPath: design, kind: 'mechanical-3d' }))
      .rejects.toMatchObject({ code: 'not-configured', status: 412 })
    expect(spawn).toHaveBeenCalledTimes(1)
  })

  it('reflects a settings change without a restart', () => {
    // The environment text is a thunk over live settings, so a write from the
    // settings panel reaches the agent on the next prompt (§8.1, §10.5).
    let settings: { solidcraftRoot?: string } = {}
    const service = new HardwareArtifactService({ settings: () => settings, probeVersion: () => '0.49.1' })
    expect(service.environmentText()).toContain('installed: false')
    settings = { solidcraftRoot: fakeSolidcraft().root }
    expect(service.environmentText()).toContain('installed: true')
    settings = {}
    expect(service.environmentText()).toContain('installed: false')
  })
})

describe('source reads', () => {
  it('returns saved text with a content revision', async () => {
    const sch = write('main.kicad_sch', schematic([]))
    const service = new HardwareArtifactService()
    const result = await service.readSource({ artifactPath: sch })
    expect(result.kind).toBe('schematic')
    expect(result.revision).toMatch(/^[0-9a-f]{64}$/)
    expect(result.text).toContain('kicad_sch')
    expect(result.bytes).toBe(Buffer.byteLength(result.text))
  })

  it('reads a schematic anywhere on the machine', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'hw-outside-'))
    try {
      const sch = join(outside, 'other.kicad_sch')
      writeFileSync(sch, schematic([]))
      const service = new HardwareArtifactService()
      // No discovery, no session, no root: the user's own file is readable.
      await expect(service.readSource({ artifactPath: sch }))
        .resolves.toMatchObject({ path: realpathSync(sch), kind: 'schematic' })
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  /**
   * Regression: `authorizedRoots()` used to union a session's discovery, so a
   * workspace switch (or a relaunch that emptied the discovery cache) refused a
   * file the user could see in their own tree with "artifact is outside the
   * authorized workspace". Discovery is now a convenience, never a gate, so
   * every one of these reads succeeds whatever the session history says.
   */
  it('reads without any discovery in any session', async () => {
    const sch = write('main.kicad_sch', schematic([]))
    const other = mkdtempSync(join(tmpdir(), 'hw-other-workspace-'))
    try {
      const service = new HardwareArtifactService()
      service.discover(root, undefined, 'session-a')
      service.discover(other, undefined, 'session-b')

      await expect(service.readSource({ artifactPath: sch, sessionId: 'session-a' }))
        .resolves.toMatchObject({ path: realpathSync(sch) })
      await expect(service.readSource({ artifactPath: sch, sessionId: 'session-b' }))
        .resolves.toMatchObject({ path: realpathSync(sch) })
      // A read that names no session at all is just as valid.
      await expect(service.readSource({ artifactPath: sch }))
        .resolves.toMatchObject({ path: realpathSync(sch) })
    } finally {
      rmSync(other, { recursive: true, force: true })
    }
  })

  it('keeps the unscoped discovery working for embeds without sessions', async () => {
    const sch = write('main.kicad_sch', schematic([]))
    const service = new HardwareArtifactService()
    service.discover(root)
    await expect(service.readSource({ artifactPath: sch })).resolves.toMatchObject({ path: realpathSync(sch) })
  })

  it('rejects a relative identity and a path that does not exist', async () => {
    const service = new HardwareArtifactService()
    await expect(service.readSource({ artifactPath: '../escape.kicad_sch' }))
      .rejects.toMatchObject({ code: 'invalid-identity', status: 400 })
    // Absolute but absent: a plain 404, named after the path, not a fence.
    await expect(service.readSource({ artifactPath: join(root, '..', 'escape.kicad_sch') }))
      .rejects.toMatchObject({ code: 'missing-artifact', status: 404 })
  })

  it('follows a symlink to the file it names', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'hw-link-'))
    try {
      const target = join(outside, 'secret.kicad_sch')
      writeFileSync(target, schematic([]))
      const link = join(root, 'linked.kicad_sch')
      try {
        symlinkSync(target, link, 'file')
      } catch {
        return // Windows without Developer Mode: symlinks unavailable, nothing to assert
      }
      const service = new HardwareArtifactService()
      await expect(service.readSource({ artifactPath: link }))
        .resolves.toMatchObject({ path: realpathSync(target) })
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('rejects unsupported file types and oversized sources', async () => {
    const txt = write('notes.txt', 'hello')
    const service = new HardwareArtifactService()
    await expect(service.readSource({ artifactPath: txt }))
      .rejects.toMatchObject({ code: 'unsupported-artifact', status: 415 })

    const big = write('big.kicad_sch', 'x'.repeat(64))
    const limited = new HardwareArtifactService({ maxSourceBytes: 32 })
    await expect(limited.readSource({ artifactPath: big }))
      .rejects.toMatchObject({ code: 'too-large', status: 413 })
  })

  it('rejects a stale expected revision', async () => {
    const sch = write('main.kicad_sch', schematic([]))
    const service = new HardwareArtifactService()
    const first = await service.readSource({ artifactPath: sch })
    await expect(service.readSource({ artifactPath: sch, expectedRevision: 'deadbeef' }))
      .rejects.toMatchObject({ code: 'stale-revision', status: 409 })
    const second = await service.readSource({ artifactPath: sch, expectedRevision: first.revision })
    expect(second.revision).toBe(first.revision)
  })
})

describe('pcb glb export', () => {
  const GLB = Buffer.concat([Buffer.from('glTF'), Buffer.alloc(8, 1)])

  function serviceWithCli(runCommand: (
    command: string,
    args: readonly string[],
    options: { cwd: string; timeoutMs: number; signal?: AbortSignal },
  ) => Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }>): HardwareArtifactService {
    const app = fakeKicad()
    return new HardwareArtifactService({
      kicadRoot: app.root,
      probeVersion: () => '10.0.7',
      cacheRoot: join(root, '.cache'),
      runCommand: async (command, args, options) => {
        const output = args[args.indexOf('--output') + 1]
        const result = await runCommand(command, args, options)
        // A successful fake CLI must leave a valid GLB behind, as kicad-cli does.
        if (output !== undefined && result.exitCode === 0 && !existsSync(output)) {
          writeFileSync(output, GLB)
        }
        return result
      },
    })
  }

  it('exports the selected board with explicit argv and publishes atomically', async () => {
    const board = write('main.kicad_pcb', '(kicad_pcb (version 20231120))')
    const calls: { command: string; args: readonly string[]; cwd: string }[] = []
    const service = serviceWithCli(async (command, args, options) => {
      calls.push({ command, args, cwd: options.cwd })
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
    })
    const result = await service.exportGlb({ artifactPath: board })
    expect(result.cached).toBe(false)
    expect(result.revision).toMatch(/^[0-9a-f]{64}$/)
    // The model is the fabricated board, not just its substrate: a KiCad 10 CLI
    // is asked for tracks/vias, pads and zone fills.
    expect(result.geometry).toBe('tracks-pads-zones')
    expect(calls).toHaveLength(1)
    expect(calls[0]?.args).toHaveLength(9)
    expect(calls[0]?.args.slice(0, 6)).toEqual([
      'pcb', 'export', 'glb', '--include-tracks', '--include-pads', '--include-zones',
    ])
    expect(calls[0]?.args[calls[0].args.length - 1]).toBe(board)
    expect(calls[0]?.args[calls[0].args.indexOf('--output') + 1]).toMatch(/\.glb$/u)
    expect(calls[0]?.cwd).toBe(root)
    expect(result.file).toMatch(/-tracks-pads-zones\.glb$/u)
    expect(service.glbFile(board, result.revision)).toBe(result.file)
  })

  it('asks only for what each CLI generation accepts', async () => {
    const board = write('main.kicad_pcb', '(kicad_pcb (version 20231120))')
    const argvFor = async (version: string | undefined): Promise<readonly string[]> => {
      const calls: (readonly string[])[] = []
      const app = fakeKicad()
      const service = new HardwareArtifactService({
        kicadRoot: app.root,
        ...(version === undefined ? {} : { probeVersion: () => version }),
        cacheRoot: join(root, '.cache'),
        runCommand: async (_command, args) => {
          calls.push(args)
          const output = args[args.indexOf('--output') + 1]
          if (output !== undefined) writeFileSync(output, GLB)
          return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
        },
      })
      await service.exportGlb({ artifactPath: board })
      return calls[0] ?? []
    }

    // 8.0 has tracks/vias and zones; `--include-pads` only arrived with 9.0, and
    // an unparseable argument is a non-zero exit, not a warning.
    expect(await argvFor('8.0.0')).toEqual([
      'pcb', 'export', 'glb', '--include-tracks', '--include-zones', '--output',
      expect.stringMatching(/\.glb$/u), board,
    ])
    // 9.0 and 10.0 take the full set.
    expect(await argvFor('9.0.7')).toContain('--include-pads')
    expect(await argvFor('10.0.7')).toContain('--include-pads')
    // 7.x has no conductor export at all, and an unreadable version promises
    // nothing: the body and component models still export, the view still works.
    expect(await argvFor('7.0.1')).toEqual(['pcb', 'export', 'glb', '--output', expect.stringMatching(/\.glb$/u), board])
  })

  it('re-exports when the CLI changes the geometry it can produce', async () => {
    const board = write('main.kicad_pcb', '(kicad_pcb (version 20231120))')
    const app = fakeKicad()
    let version = '10.0.7'
    let runs = 0
    const service = new HardwareArtifactService({
      kicadRoot: app.root,
      probeVersion: () => version,
      cacheRoot: join(root, '.cache'),
      runCommand: async (_command, args) => {
        runs += 1
        const output = args[args.indexOf('--output') + 1]
        if (output !== undefined) writeFileSync(output, GLB)
        return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
      },
    })
    await expect(service.exportGlb({ artifactPath: board })).resolves.toMatchObject({ geometry: 'tracks-pads-zones' })
    // Same board, same revision, but the installation now resolves an 8.0 CLI:
    // the cached copper file must not answer for geometry it does not contain.
    version = '8.0.0'
    await expect(service.exportGlb({ artifactPath: board })).resolves.toMatchObject({ geometry: 'tracks-zones', cached: false })
    expect(runs).toBe(2)
  })

  it('invalidates the cache when board content changes', async () => {
    const board = write('main.kicad_pcb', '(kicad_pcb (version 20231120))')
    let runs = 0
    const service = serviceWithCli(async () => {
      runs += 1
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
    })
    await service.exportGlb({ artifactPath: board })
    await service.exportGlb({ artifactPath: board })
    expect(runs).toBe(1)
    // Same size, same second: only the content hash can tell them apart.
    writeFileSync(board, '(kicad_pcb (version 20231121))')
    const after = await service.exportGlb({ artifactPath: board })
    expect(runs).toBe(2)
    expect(after.cached).toBe(false)
  })

  it('shares one export between concurrent callers', async () => {
    const board = write('main.kicad_pcb', '(kicad_pcb)')
    let runs = 0
    const service = serviceWithCli(async () => {
      runs += 1
      await new Promise(resolve => setTimeout(resolve, 20))
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
    })
    const [left, right] = await Promise.all([
      service.exportGlb({ artifactPath: board }),
      service.exportGlb({ artifactPath: board }),
    ])
    expect(runs).toBe(1)
    expect(left.revision).toBe(right.revision)
  })

  it('reports a timeout and leaves no partial output', async () => {
    const board = write('main.kicad_pcb', '(kicad_pcb)')
    const service = serviceWithCli(async () => ({ exitCode: null, stdout: '', stderr: '', timedOut: true }))
    await expect(service.exportGlb({ artifactPath: board }))
      .rejects.toMatchObject({ code: 'export-timeout', status: 504 })
    expect(() => service.glbFile(board, 'anything')).toThrowError(/not available/)
  })

  it('reports a CLI failure without publishing the result', async () => {
    const board = write('main.kicad_pcb', '(kicad_pcb)')
    const service = serviceWithCli(async () => ({ exitCode: 3, stdout: '', stderr: 'unsupported board', timedOut: false }))
    await expect(service.exportGlb({ artifactPath: board }))
      .rejects.toMatchObject({ code: 'export-failed', status: 502 })
  })

  it('rejects an unconfigured CLI instead of falling back to PATH', async () => {
    const board = write('main.kicad_pcb', '(kicad_pcb)')
    const service = new HardwareArtifactService({ cacheRoot: join(root, '.cache') })
    await expect(service.exportGlb({ artifactPath: board }))
      .rejects.toMatchObject({ code: 'not-configured', status: 412 })
  })

  it('rejects a non-board artifact', async () => {
    const sch = write('main.kicad_sch', schematic([]))
    const service = serviceWithCli(async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false }))
    await expect(service.exportGlb({ artifactPath: sch }))
      .rejects.toMatchObject({ code: 'unsupported-artifact', status: 415 })
  })
})

describe('pcb glb optimization', () => {
  const GLB = Buffer.concat([Buffer.from('glTF'), Buffer.alloc(8, 1)])
  const OPTIMIZED = Buffer.concat([Buffer.from('glTF'), Buffer.alloc(4, 2)])

  /**
   * A service whose KiCad CLI writes `GLB` and whose gltfpack writes `OPTIMIZED`.
   * @param optimizer - how the second command behaves; omitted means no capability.
   * @returns the service, the argv of every run, and the warnings it raised.
   */
  function serviceWithOptimizer(optimizer?: (
    args: readonly string[],
    output: string,
  ) => Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }>): {
    service: HardwareArtifactService
    runs: { command: string; args: readonly string[] }[]
    warnings: string[]
  } {
    const app = fakeKicad()
    const runs: { command: string; args: readonly string[] }[] = []
    const warnings: string[] = []
    const service = new HardwareArtifactService({
      kicadRoot: app.root,
      probeVersion: () => '10.0.7',
      cacheRoot: join(root, '.cache'),
      ...(optimizer === undefined ? {} : {
        nativeTools: () => ({
          resolve: async (name: NativeToolName) => (name === 'gltfpack'
            ? { name, executablePath: join(root, 'native-tools', 'gltfpack.exe'), version: '1.3', platform: 'win32', architecture: 'x64' }
            : undefined),
        }),
      }),
      warn: (message: string) => { warnings.push(message) },
      runCommand: async (command, args) => {
        runs.push({ command, args })
        if (command.includes('gltfpack')) {
          return optimizer === undefined
            ? { exitCode: 0, stdout: '', stderr: '', timedOut: false }
            : optimizer(args, String(args[args.indexOf('-o') + 1]))
        }
        const output = args[args.indexOf('--output') + 1]
        if (output !== undefined) writeFileSync(output, GLB)
        return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
      },
    })
    return { service, runs, warnings }
  }

  it('exports with the KiCad CLI alone when no native tools are packaged', async () => {
    const board = write('main.kicad_pcb', '(kicad_pcb)')
    const { service, runs, warnings } = serviceWithOptimizer()
    const result = await service.exportGlb({ artifactPath: board })
    // Absence is normal — a DSH Server or a Desktop build without the optimizer —
    // so it is neither a failure nor something to warn about.
    expect(runs).toHaveLength(1)
    expect(warnings).toEqual([])
    expect(result.bytes).toBe(GLB.length)
    expect(readFileSync(result.file).equals(GLB)).toBe(true)
  })

  it('exports with the KiCad CLI alone when the capability omits gltfpack', async () => {
    const board = write('main.kicad_pcb', '(kicad_pcb)')
    const app = fakeKicad()
    const runs: string[] = []
    const service = new HardwareArtifactService({
      kicadRoot: app.root,
      probeVersion: () => '10.0.7',
      cacheRoot: join(root, '.cache'),
      nativeTools: () => ({ resolve: async () => undefined }),
      runCommand: async (command, args) => {
        runs.push(command)
        const output = args[args.indexOf('--output') + 1]
        if (output !== undefined) writeFileSync(output, GLB)
        return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
      },
    })
    const result = await service.exportGlb({ artifactPath: board })
    expect(runs).toHaveLength(1)
    expect(result.bytes).toBe(GLB.length)
  })

  it('serves the optimized GLB when gltfpack succeeds', async () => {
    const board = write('main.kicad_pcb', '(kicad_pcb)')
    const { service, runs, warnings } = serviceWithOptimizer(async (_args, output) => {
      writeFileSync(output, OPTIMIZED)
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
    })
    const result = await service.exportGlb({ artifactPath: board })
    expect(runs).toHaveLength(2)
    expect(runs[1]?.command).toContain('gltfpack.exe')
    // `-kn` keeps node names (the viewer picks components by name) and `-noq`
    // avoids a quantization extension the preview loader may not implement.
    expect(runs[1]?.args.slice(2)).toEqual(['-o', expect.stringMatching(/optimized\.glb$/u), '-kn', '-noq'])
    expect(warnings).toEqual([])
    expect(result.bytes).toBe(OPTIMIZED.length)
    expect(readFileSync(result.file).equals(OPTIMIZED)).toBe(true)
    // The output path and the cached entry stay the ones the KiCad run defined.
    expect(result.file.endsWith('.glb')).toBe(true)
    expect(result.cached).toBe(false)
  })

  /** What one run answers, as the service reads it. */
  type Run = { exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }
  /** How the fake optimizer behaves for one invocation. */
  type Behave = (args: readonly string[], output: string) => Promise<Run>

  const failures: [string, Behave][] = [
    ['refuses to start', () => Promise.reject(new Error('spawn EFTYPE'))],
    ['exits non-zero', async () => ({ exitCode: 2, stdout: '', stderr: 'bad mesh', timedOut: false })],
    ['times out', async () => ({ exitCode: null, stdout: '', stderr: '', timedOut: true })],
    ['writes nothing', async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false })],
    ['writes an empty file', async (_args, output) => {
      writeFileSync(output, '')
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
    }],
    ['writes a non-GLB file', async (_args, output) => {
      writeFileSync(output, '{"asset":{}}')
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
    }],
  ]

  it.each(failures)('keeps the KiCad GLB when the optimizer %s', async (_case, behave) => {
    const board = write('main.kicad_pcb', '(kicad_pcb)')
    const { service, runs, warnings } = serviceWithOptimizer(behave)
    const result = await service.exportGlb({ artifactPath: board })
    expect(runs).toHaveLength(2)
    expect(result.bytes).toBe(GLB.length)
    expect(readFileSync(result.file).equals(GLB)).toBe(true)
    // Reported once, and never as a pipeline failure.
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/the preview keeps the KiCad GLB/u)
  })

  it('keeps the KiCad GLB when discovery itself fails', async () => {
    const board = write('main.kicad_pcb', '(kicad_pcb)')
    const app = fakeKicad()
    const warnings: string[] = []
    const service = new HardwareArtifactService({
      kicadRoot: app.root,
      probeVersion: () => '10.0.7',
      cacheRoot: join(root, '.cache'),
      nativeTools: () => { throw new Error('service is malformed') },
      warn: (message: string) => { warnings.push(message) },
      runCommand: async (_command, args) => {
        const output = args[args.indexOf('--output') + 1]
        if (output !== undefined) writeFileSync(output, GLB)
        return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
      },
    })
    const result = await service.exportGlb({ artifactPath: board })
    expect(result.bytes).toBe(GLB.length)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/native-tool discovery is unavailable/u)
  })
})

describe('bom projection', () => {
  const csv = [
    '"Reference","Value","Footprint","MPN","DNP"',
    '"R1","10k","Resistor_SMD:R_0603_1608Metric","RC0603FR-0710KL",""',
    '"R2","10k","Resistor_SMD:R_0603_1608Metric","RC0603FR-0710KL",""',
    '"R3","10k","Resistor_SMD:R_0603_1608Metric","RC0603-OTHER",""',
    '"U1","STM32F103","Package_QFP:LQFP-48_7x7mm_P0.5mm","STM32F103C8T6","DNP"',
    '"C1","100n","Capacitor_SMD:C_0603_1608Metric","GRM188R71C104KA01D",""',
  ].join('\r\n')

  function serviceWithBomCli(): HardwareArtifactService {
    const app = fakeKicad()
    return new HardwareArtifactService({
      kicadRoot: app.root,
      probeVersion: () => '10.0.7',
      cacheRoot: join(root, '.cache'),
      runCommand: async (_command, args) => {
        const output = args[args.indexOf('--output') + 1]
        if (output !== undefined) writeFileSync(output, csv)
        return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
      },
    })
  }

  it('groups by value, footprint, MPN and DNP without merging distinct parts', () => {
    const rows = groupBomRows(parseCsv(csv))
    expect(rows).toHaveLength(4)
    const resistor = rows.find(row => row.references.includes('R1'))
    expect(resistor?.quantity).toBe(2)
    expect(resistor?.references).toEqual(['R1', 'R2'])
    expect(resistor?.fields.MPN).toBe('RC0603FR-0710KL')
    const variant = rows.find(row => row.references.includes('R3'))
    expect(variant?.quantity).toBe(1)
    expect(rows.find(row => row.dnp)?.references).toEqual(['U1'])
  })

  it('reads the default kicad-cli header (Refs/Qty) and grouped reference cells', () => {
    // The default `kicad-cli sch export bom` field set, as emitted by KiCad 10.
    const defaultHeader = [
      '"Refs","Value","Footprint","Qty","DNP"',
      '"C16","2n2","winterbloom:C_0402_HandSolder","1",""',
      '"C17","2n2","winterbloom:C_0402_HandSolder","1",""',
      '"R1, R2","10k","Resistor_SMD:R_0603_1608Metric","2",""',
      '"U1","TL072","Package_SO:SOIC-8","1","DNP"',
    ].join('\r\n')
    const rows = groupBomRows(parseCsv(defaultHeader))
    expect(rows).toHaveLength(3)
    const capacitor = rows.find(row => row.references.includes('C16'))
    expect(capacitor?.references).toEqual(['C16', 'C17'])
    expect(capacitor?.quantity).toBe(2)
    expect(rows.find(row => row.references.includes('R1'))?.references).toEqual(['R1', 'R2'])
    expect(rows.find(row => row.dnp)?.references).toEqual(['U1'])
    // A BOM with no recognizable reference column yields no rows rather than
    // silently numbering unrelated cells.
    expect(groupBomRows(parseCsv('"Value","Qty"\r\n"10k","1"'))).toHaveLength(0)
  })

  it('exports from the saved root schematic and caches by content revision', async () => {
    const sch = write('main.kicad_sch', schematic([]))
    const service = serviceWithBomCli()
    const first = await service.exportBom({ artifactPath: sch })
    expect(first.rows).toHaveLength(4)
    expect(first.source).toBe('kicad-cli-bom')
    const second = await service.exportBom({ artifactPath: sch })
    expect(second.cached).toBe(true)
    writeFileSync(sch, schematic(['sub/x.kicad_sch']))
    const third = await service.exportBom({ artifactPath: sch })
    expect(third.cached).toBe(false)
  })

  it('rejects a board artifact and an unconfigured CLI', async () => {
    const board = write('main.kicad_pcb', '(kicad_pcb)')
    const service = serviceWithBomCli()
    await expect(service.exportBom({ artifactPath: board }))
      .rejects.toMatchObject({ code: 'unsupported-artifact', status: 415 })
    const sch = write('main2.kicad_sch', schematic([]))
    await expect(new HardwareArtifactService({ cacheRoot: join(root, 'c') }).exportBom({ artifactPath: sch }))
      .rejects.toMatchObject({ code: 'not-configured', status: 412 })
  })
})
