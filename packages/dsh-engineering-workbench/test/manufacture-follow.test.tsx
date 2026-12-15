// @vitest-environment jsdom
/**
 * The BOM panel follows the Host's commits.
 *
 * The agent edits the same document through the same store, and the panel used to
 * read it once at mount: an agent's write stayed invisible until the user pressed
 * 刷新 — the reported symptom was a chat that said "revision 8" next to a panel
 * showing revision 2. These tests drive the real client code against a fake
 * transport, so what is asserted is the wiring: one stream, one read per unseen
 * revision, and nothing read for a commit the panel already shows.
 */
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Manufacture } from '../src/Manufacture'
import { BOM_EVENTS_ENDPOINT } from '../src/bom/client'
import { emptyDocument } from '../src/bom/model'

const PROJECT = '/lab/test-gen-1215/test-gen-1215.kicad_pro'

/** The panel's transport: every operation answers one document at the asked revision. */
function payloadAt(revision: number) {
  return {
    projectPath: PROJECT,
    projectId: 'p1',
    document: { ...emptyDocument('p1', PROJECT, '2026-12-15T06:00:23.000Z'), revision },
    groups: [],
    synced: false,
  }
}

/** A server-sent-events source the test can talk into. */
class FakeSource {
  static opened: FakeSource[] = []
  readonly listeners = new Map<string, ((event: { data: string }) => void)[]>()
  closed = false
  constructor(readonly url: string) { FakeSource.opened.push(this) }
  addEventListener(type: string, listener: (event: { data: string }) => void) {
    const list = this.listeners.get(type) ?? []
    list.push(listener)
    this.listeners.set(type, list)
  }
  close() { this.closed = true }
  emit(commit: { projectPath: string; revision: number }) {
    for (const listener of this.listeners.get('bom-commit') ?? []) listener({ data: JSON.stringify(commit) })
  }
}

let revision = 2
let reads = 0

beforeEach(() => {
  revision = 2
  reads = 0
  FakeSource.opened = []
  vi.stubGlobal('EventSource', FakeSource)
  vi.stubGlobal('fetch', vi.fn(async () => {
    reads += 1
    return { ok: true, status: 200, json: async () => payloadAt(revision) } as unknown as Response
  }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderPanel() {
  return render(
    <Manufacture
      tab="BOM"
      path={PROJECT}
      board=""
      cwd="/lab"
      session="s1"
      reference="r"
      select={() => {}}
      ask={() => {}}
    />,
  )
}

it('reads the revision the Host commits while the panel is open', async () => {
  const { container } = renderPanel()
  await waitFor(() => { expect(container.textContent).toContain('版本 2') })
  expect(FakeSource.opened[0]?.url).toBe(BOM_EVENTS_ENDPOINT)

  // The agent applies an operation: the Host commits revision 9 and announces it.
  revision = 9
  FakeSource.opened[0]?.emit({ projectPath: PROJECT, revision: 9 })

  await waitFor(() => { expect(container.textContent).toContain('版本 9') })
  // No spinner, no message: the read is a consequence of the agent's write.
  expect(container.textContent).not.toContain('保存中')
})

it('ignores a commit it already shows, and one for another project', async () => {
  const { container } = renderPanel()
  await waitFor(() => { expect(container.textContent).toContain('版本 2') })
  const settled = reads

  FakeSource.opened[0]?.emit({ projectPath: PROJECT, revision: 2 })
  FakeSource.opened[0]?.emit({ projectPath: '/lab/other/other.kicad_pro', revision: 40 })
  // Give a stray read the chance to land before asserting it never happened.
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(reads).toBe(settled)
  expect(container.textContent).toContain('版本 2')
})

it('closes the stream when the panel unmounts', async () => {
  const { unmount } = renderPanel()
  await waitFor(() => { expect(FakeSource.opened).toHaveLength(1) })
  unmount()
  expect(FakeSource.opened[0]?.closed).toBe(true)
})