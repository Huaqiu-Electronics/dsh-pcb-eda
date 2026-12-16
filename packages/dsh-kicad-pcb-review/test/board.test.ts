import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { boardObjectId, inspectBoard, layoutTargets, nativeFindings, rootSchematicLocations } from '../src/board.js'
import { locatePcbFinding, pcbReviewForTurn } from '../src/client.js'
import { PUBLISH_TOOL, type PcbReview } from '../src/result.js'

const fixture = new URL('../../dsh-tool-pcb-viewer/test/fixtures/stickhub.kicad_pcb', import.meta.url)

describe('PCB review evidence', () => {
  it('maps legacy PCB timestamps to the identifiers emitted by current KiCad DRC', () => {
    const uuid = '00000000-0000-0000-0000-000055917f89'
    expect(boardObjectId('55917F89')).toBe(uuid)
    expect(boardObjectId(uuid)).toBe(uuid)
    expect(boardObjectId('00000000')).toBeUndefined()
  })

  it('renders the saved review when the agent updates the task list after publishing', () => {
    const result = { ok: true, version: 1, findings: [] }
    const end = { data: { reason: { kind:'completed' } } }
    const publish = { kind:'tool-result', seq:1, call:{name:PUBLISH_TOOL},
      content:[{type:'text',text:JSON.stringify(result)}] }
    const todo = { kind:'tool-result', seq:2, call:{name:'todo_write'}, content:[{type:'text',text:'Completed'}] }
    const failure = { ...publish, seq:3, content:[{type:'text',text:'{"ok":false}'}] }
    const chat = (...blocks: unknown[]) => ({ locations:{getTurn:()=>['one']},
      nodes:{get:()=>({kind:'tool-call',data:{root:{subCalls:blocks}}})} })
    expect(pcbReviewForTurn({turn:1,status:'closed',end},chat(publish,todo))).toEqual(result)
    expect(pcbReviewForTurn({turn:1,status:'open'},chat(publish,todo))).toBeUndefined()
    expect(pcbReviewForTurn({turn:1,status:'closed',end},chat(publish,todo,failure))).toBeUndefined()
  })

  it('reads physical objects and resolves a native DRC location on a real board', () => {
    const { facts, locations } = inspectBoard(readFileSync(fixture, 'utf8'))
    expect(facts.footprints.length).toBeGreaterThan(0)
    expect(facts.vias.length).toBeGreaterThan(0)
    const track = facts.tracks.find(item => item.location?.uuid)!.location!
    const findings = nativeFindings({ coordinate_units: 'mm', violations: [{ type: 'clearance', severity: 'error',
      items: [{ uuid: track.uuid, pos: { x: track.x, y: track.y } }] }],
      schematic_parity: [{ type: 'missing_footprint', items: [{ uuid: 'schematic-only', pos: { x: 3, y: 4 } }] }],
    }, locations)
    expect(findings[0]).toMatchObject({ source: 'drc', severity: 'error', locations: [track] })
    expect(findings[1]).toMatchObject({ source: 'parity', locations: [] })
  })

  it('uses verified PCB references in layout evidence and resolves native parity pads by PCB position', () => {
    const { facts, locations, references } = inspectBoard(readFileSync(fixture, 'utf8'))
    const footprint = facts.footprints.find(item => item.location && item.pads.some(pad => pad.location))!
    const pad = footprint.pads.find(item => item.location)!.location!
    expect(layoutTargets(references, `Check ${footprint.reference} and UNKNOWN999.`, [pad.label])).toEqual([pad, footprint.location])
    const [finding] = nativeFindings({ coordinate_units: 'mm', violations: [], schematic_parity: [{
      type: 'net_conflict', items: [{ pos: { x: pad.x, y: pad.y } }],
    }] }, locations, references)
    expect(finding?.locations).toMatchObject([{ reference: footprint.reference, pad: pad.pad }])
  })

  it('keeps numeric legacy pad labels and unnamed pads out of the footprint reference index', () => {
    const { references } = inspectBoard(`(kicad_pcb (version 4) (host pcbnew 4.0.0)
      (net 0 "") (module "DIP" (layer F.Cu) (at 10 10)
        (fp_text reference U701 (at 0 0) (layer F.SilkS))
        (pad 8 thru_hole rect (at 0 0) (size 2 2) (drill 1) (layers *.Cu *.Mask))
        (pad "" np_thru_hole circle (at 2 2) (size 2 2) (drill 2) (layers *.Cu *.Mask))))`)
    expect(references.get('U701')).toMatchObject([{ label: 'U701' }])
    expect(references.get('U701.8')).toMatchObject([{ pad: '8' }])
  })

  it('routes a matching missing-footprint symbol to the schematic and never uses its schematic coordinates on the PCB', () => {
    const root = '11111111-2222-3333-4444-555555555555'
    const uuid = '22222222-2222-3333-4444-555555555555'
    const schematic = rootSchematicLocations(`(kicad_sch (version 20250114) (uuid "${root}")
      (symbol (lib_id "Device:R") (at 30 40 0) (unit 1) (uuid "${uuid}") (property "Reference" "R1" (at 30 40 0))))`,
    'board.kicad_sch', 'a'.repeat(64))
    const [finding, withNoItems] = nativeFindings({ coordinate_units: 'mm', violations: [], schematic_parity: [{
      type: 'missing_footprint', items: [{ uuid, pos: { x: 30, y: 40 } }],
    }, {
      type: 'missing_footprint', description: '缺失的封装 R1 (10kΩ)', items: [],
    }] }, new Map(), new Map(), schematic)
    expect(finding?.locations).toEqual([])
    expect(finding?.schematicLocations).toMatchObject([{ uuid, sheetPath: `/${root}`, reference: 'R1' }])
    expect(withNoItems?.schematicLocations).toEqual(finding?.schematicLocations)
  })

  it('opens only the mounted session and forwards all verified points to the Review view', () => {
    const sidebar = { mounted: { getSnapshot: () => 'session' }, openTab: vi.fn() }
    const review: PcbReview = { ok: true, version: 1, boardPath: 'board.kicad_pcb', projectPath: 'board.kicad_pro',
      revision: 'a'.repeat(64), artifact: 'review.json', parityChecked: false, findings: [] }
    const locations = [{ x: 1, y: 2, layer: 'B.Cu', label: 'Via' }, { x: 3, y: 4, label: 'Track' }]
    expect(locatePcbFinding(sidebar, 'other', review, locations)).toBe(false)
    expect(locatePcbFinding(sidebar, 'session', review, locations)).toBe(true)
    expect(sidebar.openTab).toHaveBeenCalledExactlyOnceWith('huaqiu-engineering-workbench-review', expect.objectContaining({
      params: expect.objectContaining({ view: 'review', path: review.boardPath,
        pcbFocus: { revision: review.revision, switchProject: true,
          points: [{ x: 1, y: 2, layer: 'B.Cu' }, { x: 3, y: 4 }] } }),
    }))
  })
})
