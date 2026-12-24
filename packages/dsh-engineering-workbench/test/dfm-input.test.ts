import { describe, expect, it } from 'vitest'
import { classifyDfmInput, isDirectDfmHintPath, isDfmExportSource } from '../src/dfm-input'

describe('DFM workbench input classification', () => {
  it('accepts only the four DFM export source ids', () => {
    expect(isDfmExportSource('kicad')).toBe(true)
    expect(isDfmExportSource('altium')).toBe(true)
    expect(isDfmExportSource('allegro')).toBe(true)
    expect(isDfmExportSource('gerber')).toBe(true)
    for (const bad of ['solidcraft', 'HQDFM', '', undefined, null, 42]) {
      expect(isDfmExportSource(bad)).toBe(false)
    }
  })

  it('recognizes direct non-KiCad hint paths that bypass KiCad board matching', () => {
    expect(isDirectDfmHintPath('C:/boards/Main.PcbDoc')).toBe(true)
    expect(isDirectDfmHintPath('/tmp/Main.brd')).toBe(true)
    expect(isDirectDfmHintPath('/tmp/gerbers.zip')).toBe(true)
    expect(isDirectDfmHintPath('C:/gerbers/revA')).toBe(true)
    expect(isDirectDfmHintPath('gerbers/revA/')).toBe(true)
    expect(isDirectDfmHintPath('/ws/board.kicad_pcb')).toBe(false)
    expect(isDirectDfmHintPath(undefined)).toBe(false)
    expect(isDirectDfmHintPath('   ')).toBe(false)
  })

  it('classifies by suffix and honors a valid explicit source hint', () => {
    expect(classifyDfmInput('/ws/MAIN.KICAD_PCB')).toBe('kicad')
    expect(classifyDfmInput('/ws/Main.pcbdoc')).toBe('altium')
    expect(classifyDfmInput('C:\\boards\\main.BRD')).toBe('allegro')
    expect(classifyDfmInput('/ws/gerber-out')).toBe('gerber')
    expect(classifyDfmInput('/ws/gerber-out/archive.zip')).toBe('gerber')
    expect(classifyDfmInput('/ws/file-without-extension')).toBe('gerber')
    expect(classifyDfmInput('/ws/custom-name', 'allegro')).toBe('allegro')
    expect(classifyDfmInput('/ws/board.kicad_pcb', 'not-a-source')).toBe('kicad')
  })
})
