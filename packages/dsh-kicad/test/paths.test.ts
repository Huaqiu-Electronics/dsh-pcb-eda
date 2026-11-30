/**
 * Packed-Electron installs (bundled-kicad-python-ipc-runtime §5; packaged-app defect).
 *
 *   app.asar package -> skills root on disk (app.asar.unpacked) -> spawn cwd + script path
 *
 * A packaged DSH Desktop keeps `@huaqiu/dsh-kicad` inside `app.asar`. Electron
 * patches `fs`, so the skill text still loads, but the bundled Python templates
 * are executed by a native interpreter with `cwd = <skill>/scripts`:
 *
 *   - `spawn` with an asar cwd fails the whole call with `ENOENT` on the
 *     executable, which reads like "bundled Python is missing";
 *   - a native interpreter cannot open a `.py` that only exists inside the
 *     archive even when the cwd is real.
 *
 * These tests pin both halves of the fix: resolution redirects to the unpacked
 * twin when it exists, and a still-packed tree fails with the packaging cause
 * instead of a phantom interpreter error.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

import { classifyRun, runKicadScript } from '../src/ipc.js'
import { isPackedArchivePath, scriptsDir, skillsRoot, unpackedPath } from '../src/paths.js'
import { kicadScript } from '../src/scripts.js'

const roots: string[] = []

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-kicad-packed-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

describe('archive detection', () => {
  it('recognises paths that cross an app.asar archive', () => {
    expect(isPackedArchivePath('C:\\app\\resources\\app.asar\\dsh\\node_modules\\@huaqiu\\dsh-kicad\\skills\\kicad-ipc\\scripts')).toBe(true)
    expect(isPackedArchivePath('/opt/app/resources/app.asar/dsh/node_modules/@huaqiu/dsh-kicad/skills/kicad-ipc/scripts')).toBe(true)
    expect(isPackedArchivePath('C:\\app\\resources\\app.asar.unpacked\\dsh\\lib\\index.mjs')).toBe(false)
    expect(isPackedArchivePath('C:\\code\\dsh-pcb-eda\\packages\\dsh-kicad\\skills')).toBe(false)
  })

  it('redirects only when the unpacked twin is really on disk', async () => {
    const root = await workspace()
    const packed = join(root, 'resources', 'app.asar', 'dsh', 'skills')
    const unpacked = join(root, 'resources', 'app.asar.unpacked', 'dsh', 'skills')
    expect(unpackedPath(packed)).toBe(packed)
    await mkdir(unpacked, { recursive: true })
    expect(unpackedPath(packed)).toBe(unpacked)
    expect(unpackedPath(join(root, 'elsewhere'))).toBe(join(root, 'elsewhere'))
  })
})

describe('skills root inside a packaged application', () => {
  it('resolves to the unpacked skill tree so the scripts are real files', async () => {
    const root = await workspace()
    const lib = join(root, 'resources', 'app.asar', 'dsh', 'node_modules', '@huaqiu', 'dsh-kicad', 'lib')
    const unpackedSkill = join(root, 'resources', 'app.asar.unpacked', 'dsh', 'node_modules', '@huaqiu', 'dsh-kicad', 'skills', 'kicad-ipc')
    await mkdir(lib, { recursive: true })
    await mkdir(unpackedSkill, { recursive: true })
    await writeFile(join(lib, 'index.mjs'), 'export {}\n')

    const resolved = skillsRoot(pathToFileURL(join(lib, 'index.mjs')).href)
    expect(resolved).toBe(join(root, 'resources', 'app.asar.unpacked', 'dsh', 'node_modules', '@huaqiu', 'dsh-kicad', 'skills'))
    expect(isPackedArchivePath(scriptsDir(join(resolved, 'kicad-ipc')))).toBe(false)
  })

  it('keeps a readable archive path when the package was packed flat', async () => {
    const root = await workspace()
    const lib = join(root, 'resources', 'app.asar', 'dsh', 'node_modules', '@huaqiu', 'dsh-kicad', 'lib')
    await mkdir(lib, { recursive: true })
    await writeFile(join(lib, 'index.mjs'), 'export {}\n')
    expect(skillsRoot(pathToFileURL(join(lib, 'index.mjs')).href))
      .toBe(join(root, 'resources', 'app.asar', 'dsh', 'node_modules', '@huaqiu', 'dsh-kicad', 'skills'))
  })
})

describe('running scripts from a packed archive', () => {
  it('refuses before spawning and names the packaging cause', async () => {
    const run = await runKicadScript({
      scriptsDir: 'C:\\app\\resources\\app.asar\\dsh\\node_modules\\@huaqiu\\dsh-kicad\\skills\\kicad-ipc\\scripts',
      pythonPath: 'C:\\app\\resources\\runtime\\primary-runtime\\dependencies\\python\\python.exe',
      script: kicadScript('diagnose_ipc_connection'),
      timeoutMs: 5_000,
    })
    expect(run.exitCode).toBeNull()
    expect(run.startFailure).toBe('packed-archive')
    const error = classifyRun(run)
    expect(error?.kind).toBe('FAILED_PRECONDITION')
    expect(error?.message).toContain('app.asar')
    expect(error?.message).toContain('asarUnpack')
    expect(error?.message).toContain('DSH_KICAD_SKILLS_DIR')
    // The failure must not be attributed to a missing interpreter.
    expect(error?.message).not.toContain('Could not start the Python interpreter')
  })
})
