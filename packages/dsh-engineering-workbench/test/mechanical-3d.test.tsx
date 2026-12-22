// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Mechanical, previewable, scan, solidcraftGate, stepLike, type WorkspaceModels } from '../src/Mechanical'
import { loadInstallations, openArtifact } from '../../dsh-hardware-ui/src/client/transport'

// The previews themselves are the document renderer's job and are covered
// there; this file is about *which* files reach them and what the panel offers
// to do with one. Mounting is stubbed so no WebGL or wasm is involved.
vi.mock('../../dsh-hardware-ui/src/client/document/step', () => ({
  MAX_STEP_BYTES: 32 * 1024 * 1024,
  mountStepDocument: vi.fn(async () => ({fit: vi.fn(), dispose: vi.fn()})),
}))
vi.mock('../../dsh-hardware-ui/src/client/document/model', () => ({
  MODEL_EXTENSIONS: ['stl', '3mf', 'obj', 'gltf', 'glb', 'ply', 'amf'],
  mountModelDocument: vi.fn(async () => ({fit: vi.fn(), dispose: vi.fn(), metadata: {}, format: 'stl'})),
}))
vi.mock('../../dsh-hardware-ui/src/client/transport', () => ({
  loadInstallations: vi.fn(), openArtifact: vi.fn(), messageOf: String,
}))
afterEach(() => { cleanup(); vi.clearAllMocks(); document.documentElement.lang = 'zh-CN' })

it.each([
  'lid.stl', 'part.STL', 'case.3mf', 'bracket.obj', 'scene.gltf', 'scene.glb', 'cloud.ply', 'part.amf',
  'plate.step', 'plate.STEP', 'plate.stp',
])('previews %s, because the document renderer does', name => {
  expect(previewable(name)).toBe(true)
})

it.each(['main.kicad_pcb', 'notes.txt', 'README', 'model.stp2', 'archive.zip'])('does not preview %s', name => {
  expect(previewable(name)).toBe(false)
})

it('sends STEP to the STEP reader and every mesh to the adapter table', () => {
  expect(['a.step', 'a.STEP', 'a.stp'].every(stepLike)).toBe(true)
  expect(['a.stl', 'a.obj', 'a.glb', 'a.3mf', 'a.amf'].some(stepLike)).toBe(false)
})

it('gates the SolidCraft hand-off on the Host list, never on the previewer', () => {
  const launchable = {formats: ['.step', '.stp', '.stl', '.sc'], launchable: true}
  expect(solidcraftGate({name: 'plate.step', path: '/lab/plate.step'}, launchable)).toEqual({ok: true})
  // Previewable but not a SolidCraft input: the button must not promise it.
  const refused = solidcraftGate({name: 'scene.glb', path: '/lab/scene.glb'}, launchable)
  expect(refused.ok).toBe(false)
  expect(refused.ok === false && refused.reason).toContain('.glb')
  expect(solidcraftGate({name: 'plate.step', path: '/lab/plate.step'},
    {...launchable, launchable: false}).ok).toBe(false)
  // A folder picked through the browser has no Host path to launch.
  expect(solidcraftGate({name: 'plate.step', path: 'x/plate.step', file: new File([], 'plate.step')}, launchable).ok).toBe(false)
  // No report yet: the click goes through and the Host answers.
  expect(solidcraftGate({name: 'scene.obj', path: '/lab/scene.obj'}, undefined)).toEqual({ok: true})
})

it('collects a STEP folder and opens the model in the configured SolidCraft', async () => {
  const files: WorkspaceModels = {
    readBytes: vi.fn(),
    list: async (_session, path) => path === '.'
      ? {ok: true, value: {truncated: false, entries: [{name: 'mechanical', type: 'directory'}]}}
      : {ok: true, value: {truncated: false, entries: [
        {name: 'bracket.STEP', type: 'file'}, {name: 'lid.3mf', type: 'file'}, {name: 'notes.md', type: 'file'},
      ]}},
  }
  vi.mocked(loadInstallations).mockResolvedValue({
    solidcraft: {configured: true, guiAvailable: true, executable: '/tools/solidcraft.exe', inputFormats: ['.step', '.stp', '.stl', '.sc']},
  })
  vi.mocked(openArtifact).mockResolvedValue(undefined)
  render(<Mechanical files={files} sessionId="sess" />)

  expect((await scan(files, 'sess', undefined, new AbortController().signal)).models.map(m => m.name))
    .toEqual(['bracket.STEP', 'lid.3mf'])
  const button = await screen.findByRole('button', {name: '在 SolidCraft 中打开 ↗'})
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false))
  button.click()
  await waitFor(() => expect(openArtifact).toHaveBeenCalledWith({
    application: 'solidcraft', artifactPath: 'mechanical/bracket.STEP', kind: 'mechanical-3d', session: 'sess',
  }))
  expect(await screen.findByText('已在 SolidCraft 中打开。')).toBeTruthy()
})

it('keeps the hand-off disabled for a format SolidCraft does not open', async () => {
  const files: WorkspaceModels = {
    readBytes: vi.fn(),
    list: async () => ({ok: true, value: {truncated: false, entries: [{name: 'scene.obj', type: 'file'}]}}),
  }
  vi.mocked(loadInstallations).mockResolvedValue({
    solidcraft: {configured: true, guiAvailable: true, executable: '/tools/solidcraft.exe', inputFormats: ['.step', '.stl']},
  })
  render(<Mechanical files={files} sessionId="sess" />)
  const button = await screen.findByRole('button', {name: '在 SolidCraft 中打开 ↗'})
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(true))
  expect(button.getAttribute('title')).toContain('.obj')
})


it('offers 3D printing and CNC order entrypoints beside SolidCraft and gates .stl out of CNC', async () => {
  const files: WorkspaceModels = {
    readBytes: vi.fn(),
    list: async () => ({ok: true, value: {truncated: false, entries: [{name: 'part.stl', type: 'file'}]}}),
  }
  vi.mocked(loadInstallations).mockResolvedValue({})
  const openOrder = vi.fn()
  render(<Mechanical files={files} sessionId="sess" openOrder={openOrder} />)

  const order3d = await screen.findByRole('button', {name: '下单 3D 打印'})
  const orderCnc = screen.getByRole('button', {name: '下单 CNC 机加工'})
  expect(order3d.hasAttribute('disabled')).toBe(false)
  expect(orderCnc.hasAttribute('disabled')).toBe(true)
  expect(orderCnc.getAttribute('title')).toContain('.step')
  order3d.click()
  await waitFor(() => expect(openOrder).toHaveBeenCalledWith('sess', '3d-print', expect.objectContaining({path: 'part.stl', name: 'part.stl'})))
})

it('labels the order entrypoints in English for a STEP model and allows CNC', async () => {
  document.documentElement.lang = 'en-US'
  const files: WorkspaceModels = {
    readBytes: vi.fn(),
    list: async () => ({ok: true, value: {truncated: false, entries: [{name: 'bracket.step', type: 'file'}]}}),
  }
  vi.mocked(loadInstallations).mockResolvedValue({})
  const openOrder = vi.fn()
  render(<Mechanical files={files} sessionId="sess" openOrder={openOrder} />)

  const order3d = await screen.findByRole('button', {name: 'Place 3D printing order'})
  const orderCnc = screen.getByRole('button', {name: 'Place CNC machining order'})
  expect(order3d.hasAttribute('disabled')).toBe(false)
  expect(orderCnc.hasAttribute('disabled')).toBe(false)
  orderCnc.click()
  await waitFor(() => expect(openOrder).toHaveBeenCalledWith('sess', 'cnc', expect.objectContaining({path: 'bracket.step', name: 'bracket.step'})))
})
