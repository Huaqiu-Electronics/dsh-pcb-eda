import { describe, expect, it } from 'vitest'
import { inspectBoard } from '../src/board.js'
import { compareDrc, coverageFor, fontWarnings } from '../src/checks.js'
import type { PcbFinding, PcbReview } from '../src/result.js'
import { measure, tracePath } from '../src/topology.js'

function finding(uuid: string, x: number): PcbFinding {
  return { title:'short', rule:'shorting_items', source:'drc', severity:'error', status:'confirmed',
    locations:[{ uuid, x, y:5, label:'track' }] }
}

const sample = (via: boolean) => inspectBoard(`(kicad_pcb (version 20240108) (generator pcbnew)
  (layers (0 "F.Cu" signal) (31 "B.Cu" signal))
  (net 1 "VCC")
  (footprint "Test" (layer "F.Cu") (at 1 1)
    (property "Reference" "J1")
    (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net 1 "VCC")))
  (footprint "Test" (layer "B.Cu") (at 4 5)
    (property "Reference" "U1")
    (pad "2" smd rect (at 0 0) (size 1 1) (layers "B.Cu") (net 1 "VCC")))
  (segment (start 1 1) (end 4 1) (width 1) (layer "F.Cu") (net 1))
  (segment (start 4 1) (end 4 5) (width 0.25) (layer "B.Cu") (net 1))
  ${via ? '(via (at 4 1) (size 1) (drill 0.5) (layers "F.Cu" "B.Cu") (net 1))' : ''})`)

describe('PCB workflow', () => {
  it('matches duplicates once each even with regenerated KiCad IDs', () => {
    const result = compareDrc([finding('a',1),finding('b',1)],[finding('c',1),finding('d',2)],false)
    expect(result.comparison).toEqual({saved:2,refilled:2,resolved:1,added:1})
    expect(result.findings.map(f=>f.comparison)).toEqual(['both','savedOnly','refilledOnly'])
  })
  it('keeps unreviewed, unavailable and contradictory checks distinct', () => {
    const report:PcbReview = { ok:true, version:1, revision:'v', artifact:'', boardPath:'test',
      parityChecked:false, findings:[finding('a',1)] }
    const result = coverageFor([{area:'connections',status:'passed',evidence:'checked'}],report)
    expect(result).toHaveLength(18)
    expect(result.find(x=>x.area==='connections')?.status).toBe('pending')
    expect(result.find(x=>x.area==='parity')?.status).toBe('blocked')
    expect(result.find(x=>x.area==='power')?.status).toBe('missing')
    expect(()=>coverageFor([{area:'power',status:'passed',evidence:' '}],report)).toThrow()
  })
  it('deduplicates diagnostic font messages', () => {
    expect(fontWarnings('12:00:01: 找不到字体 A\n12:00:02: 找不到字体 A\nFont B not found\nDone')).toEqual(['找不到字体 A','Font B not found'])
  })
  it('distinguishes routed distance from center distance and locates the bottleneck', () => {
    const board = sample(true)
    expect(measure(board,'J1','U1').centerDistanceMm).toBe(5)
    const path = tracePath(board,'J1.1','U1.2','VCC')
    expect(path).toMatchObject({lengthMm:7,minWidth:0.25,viaCount:1,layers:['F.Cu','B.Cu']})
    expect(path.narrow).toHaveLength(1)
    expect(()=>tracePath(board,'J1.1','U1.2','GND')).toThrow(/same named net/)
  })
  it('does not jump between disconnected layers at matching coordinates', () => {
    expect(()=>tracePath(sample(false),'J1.1','U1.2')).toThrow(/No explicit/)
  })
})
