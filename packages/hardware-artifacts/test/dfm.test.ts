/**
 * DFM dataset lifecycle: each export owns a fresh directory, release deletes
 * it, and a Host shutdown discards whatever the renderer never released.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HardwareArtifactService } from '../src/service.js'

let root: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'hw-dfm-')))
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

function service(): HardwareArtifactService {
  const app = join(root, 'KiCad.app')
  write('KiCad.app/Contents/MacOS/kicad-cli', '')
  write('KiCad.app/Contents/MacOS/kicad', '')
  return new HardwareArtifactService({
    kicadRoot: app,
    probeVersion: () => '10.0.7',
    cacheRoot: join(root, '.cache'),
    runCommand: async (_command, args) => {
      const out = args[args.indexOf('--output') + 1] ?? ''
      if (args[1] === 'export' && args[2] === 'gerbers') {
        mkdirSync(out, { recursive: true })
        writeFileSync(join(out, 'main-F_Cu.gbr'), 'G04 plot*\n')
        writeFileSync(join(out, 'main-Edge_Cuts.gbr'), 'G04 edge*\n')
      } else if (args[1] === 'export' && args[2] === 'drill') {
        writeFileSync(join(out, 'main.drl'), 'M48\n')
      }
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false }
    },
  })
}

describe('DFM Gerber datasets', () => {
  it('exports into a fresh directory per call and releases on demand', async () => {
    const board = write('demo.kicad_pcb', '(kicad_pcb (version 20240108))\n')
    const api = service()
    const first = await api.exportGerberDataset({ boardPath: board })
    const second = await api.exportGerberDataset({ boardPath: board })
    expect(second.directory).not.toBe(first.directory)
    expect(first.files.map(file => file.name)).toEqual(['main-Edge_Cuts.gbr', 'main-F_Cu.gbr', 'main.drl'])
    expect(existsSync(first.directory)).toBe(true)

    expect(api.releaseGerberDataset(first.datasetId)).toBe(true)
    expect(existsSync(first.directory)).toBe(false)
    expect(api.releaseGerberDataset(first.datasetId)).toBe(false)
    expect(existsSync(second.directory)).toBe(true)
  })

  it('discards only the datasets it exported, and tolerates repeated shutdown', async () => {
    const board = write('demo.kicad_pcb', '(kicad_pcb (version 20240108))\n')
    const api = service()
    const released = await api.exportGerberDataset({ boardPath: board })
    const kept = await api.exportGerberDataset({ boardPath: board })
    expect(api.releaseGerberDataset(released.datasetId)).toBe(true)

    api.discardDfmDatasets()
    expect(existsSync(kept.directory)).toBe(false)
    api.discardDfmDatasets()
    expect(existsSync(kept.directory)).toBe(false)
  })
})