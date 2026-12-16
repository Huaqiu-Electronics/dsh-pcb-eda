// @vitest-environment jsdom
import { expect, it } from 'vitest'
import boardText from '../../dsh-tool-pcb-viewer/test/fixtures/stickhub.kicad_pcb?raw'
import { parseEcadSource } from '../../dsh-hardware-ui/src/client/document/mount'
import { matches, partsOf } from '../src/files'
import { requestsIn, TOOL, validRequest } from '../src/navigation.mjs'
import { apply } from '../src/tool.mjs'

function registeredTool() {
  let tool: any
  apply({effect: (fn: Function) => fn(), tools: {register: (value: unknown) => {tool = value}}})
  return tool
}
it('round trips successful tool results, skips unrelated chat and deduplicates both projections', async () => {
  const tool = registeredTool()
  const args = {view:'review', path:'boards/control.kicad_pcb', reference:'J1'}
  const result = await tool.execute(args)
  const event = {kind:'tool-result', call:{name:TOOL}, content:tool.output.render(args, result)}
  expect(requestsIn([{children:[event]}, event, {...event,call:{name:'other'}}])).toEqual([result])
  expect(requestsIn([{kind:'user',content:event.content}])).toEqual([])
  expect(await tool.execute(args)).not.toHaveProperty('requestId', result.requestId)
})
it('rejects unsupported workbench views and artifacts', async () => {
  const tool = registeredTool()
  await expect(tool.execute({view:'order'})).rejects.toThrow()
  await expect(tool.execute({view:'design',path:'file.txt'})).rejects.toThrow()
  expect((await tool.execute({view:'manufacture',action:'suggest'})).action).toBe('suggest')
})
it('keeps automatic project selection out of model navigation requests and history', async () => {
  const uuid = '11111111-2222-3333-4444-555555555555'
  const args = {
    view:'review', project:'/demo/target.kicad_pro', path:'/demo/target.kicad_sch',
    schematicFocus:{ uuid, sheetPath:`/${uuid}`, revision:'a'.repeat(64), switchProject:true },
  }
  expect(validRequest(args)).toBe(true)
  expect(validRequest({...args,path:'/demo/target.kicad_pcb'})).toBe(false)
  await expect(registeredTool().execute(args)).rejects.toThrow()
  const event = {
    kind:'tool-result', call:{name:TOOL},
    content:[{type:'text',text:JSON.stringify({...args,requestId:'focus',issuedAt:Date.now()})}],
  }
  expect(requestsIn([event])).toEqual([])
})
it('accepts the order list as a view of its own, with no design file', async () => {
  const tool = registeredTool()
  expect(await tool.execute({view:'orders'})).toMatchObject({view:'orders'})
  expect(await tool.execute({view:'orders',action:'suggest'})).toMatchObject({action:'suggest'})
  // The order list is account-scoped: a board path would be a promise it cannot keep.
  await expect(tool.execute({view:'orders',path:'boards/a.kicad_pcb'})).rejects.toThrow()
  await expect(tool.execute({view:'orders',project:'boards/a.kicad_pro'})).rejects.toThrow()
})
it('matches whole workspace-relative paths and respects platform case', () => {
  expect(matches('C:/demo/pcb/a.kicad_pcb', './pcb/A.kicad_pcb')).toBe(true)
  expect(matches('/demo/alpha.kicad_pcb', 'pha.kicad_pcb')).toBe(false)
  expect(matches('/demo/A.kicad_pcb', 'a.kicad_pcb')).toBe(false)
})
it('reads component identities, footprints and nets from a real board fixture', () => {
  const board = parseEcadSource('pcb',boardText)
  if (!('footprints' in board)) throw new Error('Expected PCB')
  const parts = partsOf(board.footprints)
  expect(parts.length).toBeGreaterThan(3)
  expect(parts.some(p=>p.footprint && p.value && p.pins.some(pin=>pin.net==='GND'))).toBe(true)
})
