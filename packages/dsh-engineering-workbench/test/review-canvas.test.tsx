// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { EcadWorkspace } from '../src/ecad/EcadWorkspace'
import { parseSchematicText } from '@huaqiu/dsh-kicad-review-core/kicad-parse'
import type { ProjectModel } from '../src/ecad/adapters/project-model'

const viewer = vi.hoisted(() => ({ show_erc: vi.fn() }))
vi.mock('@huaqiu/ecad-renderer', async () => {
  const { useLayoutEffect } = await import('react')
  return {
    EcadViewer: () => <div>Full viewer</div>,
    KicadCanvas({ onReady }: { onReady: (canvas: unknown) => void }) {
      useLayoutEffect(() => onReady(viewer), [onReady])
      return null
    },
  }
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

const path = '/demo/root.kicad_sch'
const sheet = parseSchematicText('(kicad_sch (uuid "root") (symbol (lib_id "Device:R") (uuid "part")))')
const revision = 'a'.repeat(64)
const model: ProjectModel = {
  projectPath: '/demo/root.kicad_pro', name: 'root', entryPath: path, entryKind: 'schematic',
  rootSchPath: path, schematics: new Map([[path, sheet]]), pcbs: new Map(),
  revisions: new Map([[path, revision]]), failures: [],
}
const hierarchy = [{ name:'root', sheetPath:'/root', document:sheet, missing:false, children:[] }]
const target = { uuid:'part', sheetPath:'/root', pin:'1', revision }

it('focuses a saved pin only on explicit request and allows returning to the full viewer', () => {
  const close = vi.fn()
  const props = { kind:'schematic' as const, path, model, hierarchy }
  const view = render(<EcadWorkspace {...props} />)
  expect(screen.getByText('Full viewer')).toBeTruthy()
  view.rerender(<EcadWorkspace {...props} focus={{requestId:'r', schematicFocus:target}} dismissFocus={close}/>)
  expect(viewer.show_erc).toHaveBeenCalledWith('part', [{pin_num:'1', severity:'warning'}])
  fireEvent.click(screen.getByRole('button'))
  expect(close).toHaveBeenCalledOnce()
})

it.each([{revision:'b'.repeat(64)}, {sheetPath:'/other'}, {uuid:'missing'}])('rejects stale or mismatched targets %o', change => {
  render(<EcadWorkspace kind="schematic" path={path} hierarchy={hierarchy} model={model}
    focus={{ requestId:'r', schematicFocus:{...target, ...change} }}/>)
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(viewer.show_erc).not.toHaveBeenCalled()
})
