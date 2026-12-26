import { describe, expect, it, vi } from 'vitest'
import { apply, inject, openFinding, ReviewCard } from '../src/client/index.js'
import { reviewForTurn, type ReviewChat } from '../src/client/turn-review.js'
import type { ReactElement } from 'react'
import type { ReviewResult } from '../src/review-result.js'

const location = {
  reference: 'U2', pin: '37', path: '/demo/child.kicad_sch', uuid: 'symbol', sheetPath: '/root/child', revision: 'a'.repeat(64),
}
const result: ReviewResult = {
  ok: true, version: 1, schematicPath: '/demo/main.kicad_sch', projectPath: '/demo/main.kicad_pro', artifact: '/demo/review.json',
  findings: [{ title: 'Debug signal disconnected', severity: 'high', status: 'confirmed', targets: [location], locations: [location] }],
}
const finished = { turn: 1, status: 'closed', end: { data: { reason: { kind: 'completed' } } } }
const publish = {
  kind: 'tool-result', seq: 10, call: { name: 'kicad_publish_review' },
  content: [{ type: 'text', text: JSON.stringify(result) }],
}
function chat(...blocks: unknown[]): ReviewChat {
  return {
    locations: { getTurn: turn => turn === 1 ? blocks.map((_, i) => String(i)) : [] },
    nodes: { get: key => ({ kind: 'tool-call', data: { root: blocks[Number(key)] } }) },
  }
}

describe('review card', () => {
  it('only selects the completed turn’s final tool result including nested dispatches', () => {
    expect(reviewForTurn(finished, chat({ subCalls: [publish] }))).toEqual(result)
    expect(reviewForTurn({ ...finished, turn: 2 }, chat(publish))).toBeUndefined()
    expect(reviewForTurn({ ...finished, status: 'open' }, chat(publish))).toBeUndefined()
    expect(reviewForTurn(finished, chat(publish, {
      ...publish, seq: 11, content: [{ type: 'text', text: '{"ok":false}' }],
    }))).toBeUndefined()
  })

  it('passes the injected right sidebar to the rendered turn card', () => {
    const openTab = vi.fn()
    const register = vi.fn<Parameters<typeof apply>[0]['slots']['register']>(() => () => {})
    apply({
      effect: callback => { callback() },
      slots: { inject: (_name, callback) => callback(), register },
      sidebarRight: { mounted: { getSnapshot: () => 'session-1' }, openTab },
    })
    expect(inject).toContain('sidebarRight')
    const component = register.mock.calls[0]?.[1] as
      (props: { sessionId: string; turn: typeof finished; useChat: <T>(read: (state: ReviewChat) => T) => T }) =>
        ReactElement<Parameters<typeof ReviewCard>[0]>
    const card = component({ sessionId: 'session-1', turn: finished, useChat: read => read(chat(publish)) })
    expect(card.type).toBe(ReviewCard)
    expect(card.props.onLocate(location)).toBe(true)
    expect(openTab).toHaveBeenCalledOnce()
    expect(openTab.mock.calls[0]?.[1].params.schematicFocus.pin).toBe(location.pin)
  })

  it('opens an exact sheet and pin in the Review tab of the mounted session', () => {
    const sidebar = { mounted: { getSnapshot: () => 'session-1' }, openTab: vi.fn() }
    expect(openFinding(sidebar, 'other-session', result.projectPath!, location)).toBe(false)
    expect(openFinding(sidebar, 'session-1', result.projectPath!, location)).toBe(true)
    expect(sidebar.openTab).toHaveBeenCalledExactlyOnceWith('huaqiu-engineering-workbench-review', {
      revealIfOpened: true,
      params: {
        view: 'review', project: result.projectPath, path: location.path,
        reference: 'U2', requestId: expect.any(String),
        schematicFocus: { uuid: 'symbol', pin: '37', sheetPath: '/root/child', revision: location.revision, switchProject: true },
      },
    })
  })
})
