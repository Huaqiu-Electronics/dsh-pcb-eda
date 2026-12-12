/**
 * The UI's PCBA button and the agent's `bom_submit_order` are the same request.
 *
 * This is the wire-level half of that claim: the transport, un-mocked, posts to
 * the Workbench BOM route twice — prepare, then submit — and never touches the
 * `/hardware/order/smt` endpoint that used to re-export the schematic's BOM at
 * upload time. `order-panel.test.tsx` covers the other half (that the card calls
 * this function instead of `placeOrder`).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { placeSmtOrder } from '../src/client/transport.js'

const BOM = '/api/v1/engineering-workbench/bom'

interface Sent {
  readonly url: string
  readonly body: Record<string, unknown>
}

/** One host answer: the envelope, and whether the route should refuse it. */
interface Answer {
  readonly ok?: boolean
  readonly payload: unknown
}

/** Answer each POST in order; every request is recorded first. */
function stubHost(answers: readonly Answer[]): Sent[] {
  const sent: Sent[] = []
  const fetchMock = vi.fn(async (url: string, init: { body?: string }) => {
    sent.push({ url, body: JSON.parse(init.body ?? '{}') as Record<string, unknown> })
    const answer = answers[sent.length - 1]
    const ok = answer?.ok ?? true
    return { ok, status: ok ? 200 : 422, json: async () => answer?.payload }
  })
  vi.stubGlobal('fetch', fetchMock)
  return sent
}

/** What `submit-order` answers: a placed order with the snapshot it came from. */
const PLACED = {
  ok: true,
  kind: 'smt',
  orderUrl: 'https://www.hqpcb.com/mycenter/orders/smt/quote?id=7',
  status: 'ready',
  message: 'order created',
  endpoint: 'https://www.eda.cn/api',
  archive: { zipName: 'a.zip', zipBytes: 10, files: [] },
  snapshotId: 'snap-1',
}

afterEach(() => { vi.unstubAllGlobals() })

describe('placeSmtOrder', () => {
  it('prepares a snapshot, then submits that snapshot', async () => {
    const sent = stubHost([{ payload: { ok: true, snapshot: { snapshotId: 'snap-1' } } }, { payload: PLACED }])
    const placed = await placeSmtOrder({
      board: 'C:/w/a.kicad_pcb', cwd: 'C:/w', session: 's1', quantity: 10,
    })

    expect(sent.map(entry => entry.url)).toEqual([BOM, BOM])
    expect(sent[0]?.body).toEqual({
      operation: 'prepare-order',
      board: 'C:/w/a.kicad_pcb',
      cwd: 'C:/w',
      session: 's1',
      assemblyQty: 10,
    })
    // The quantity is carried by the snapshot, not re-sent: re-pricing on submit
    // would be a second decision the person never saw.
    expect(sent[1]?.body).toEqual({ operation: 'submit-order', cwd: 'C:/w', session: 's1', snapshotId: 'snap-1' })
    expect(placed.snapshotId).toBe('snap-1')
    expect(placed.orderUrl).toBe(PLACED.orderUrl)
  })

  it('never posts to the removed hardware assembly endpoint', async () => {
    const sent = stubHost([{ payload: { ok: true, snapshot: { snapshotId: 'snap-1' } } }, { payload: PLACED }])
    await placeSmtOrder({ board: 'C:/w/a.kicad_pcb' })
    expect(sent.some(entry => entry.url.includes('/hardware/order'))).toBe(false)
  })

  it('turns the blockers of a refused preparation into one sentence, and uploads nothing', async () => {
    const sent = stubHost([{
      ok: false,
      payload: {
        error: 'assembly is not ready to order',
        code: 'blockers',
        // The blockers that survive are the ones the vendor cannot work around.
        blockers: [{ code: 'missing-position', message: 'no position', designators: ['R1', 'R2'] }],
      },
    }])
    await expect(placeSmtOrder({ board: 'C:/w/a.kicad_pcb' })).rejects.toThrow(/R1, R2 — 板上找不到坐标，无法贴装/)
    // One request only: a refusal at preparation must not reach submit.
    expect(sent).toHaveLength(1)
  })
})
