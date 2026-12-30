/**
 * Route-level authorization: the workspace a request is checked against comes
 * from the session it names, never from whichever session discovered last.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHardwareHandler, type WorkspaceResolver } from '../src/routes.js'
import { HardwareArtifactService } from '../src/service.js'

let workspaceA: string
let workspaceB: string

beforeEach(() => {
  // Canonicalized for the same reason as the service tests: /var is a symlink
  // to /private/var on macOS and every authorized path is a realpath.
  workspaceA = realpathSync(mkdtempSync(join(tmpdir(), 'hw-routes-a-')))
  workspaceB = realpathSync(mkdtempSync(join(tmpdir(), 'hw-routes-b-')))
  mkdirSync(workspaceA, { recursive: true })
  mkdirSync(workspaceB, { recursive: true })
})

afterEach(() => {
  rmSync(workspaceA, { recursive: true, force: true })
  rmSync(workspaceB, { recursive: true, force: true })
})

interface Reply {
  readonly status: number
  readonly body: Record<string, unknown>
}

type Handler = (req: IncomingMessage, res: ServerResponse) => void

/** Drive one handler call with a JSON body and a loopback Host header. */
async function call(handler: Handler, path: string, init: { method?: string; body?: unknown } = {}): Promise<Reply> {
  const payload = init.body === undefined ? [] : [Buffer.from(JSON.stringify(init.body))]
  const request = Object.assign(Readable.from(payload), {
    method: init.method ?? 'GET',
    url: path,
    headers: { host: '127.0.0.1:3080', 'content-type': 'application/json' },
  }) as unknown as IncomingMessage
  return await new Promise<Reply>((resolve, reject) => {
    const response = {
      statusCode: 0,
      writeHead(status: number) {
        this.statusCode = status
      },
      end(text: string | Uint8Array) {
        try {
          const raw = typeof text === 'string' ? text : Buffer.from(text).toString('utf8')
          resolve({ status: this.statusCode, body: JSON.parse(raw) as Record<string, unknown> })
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)))
        }
      },
    }
    handler(request, response as unknown as ServerResponse)
  })
}

/** A service whose KiCad is deliberately absent, so export routes stop at 412. */
function harness(): { handler: Handler; resolver: WorkspaceResolver } {
  const service = new HardwareArtifactService({ kicadRoot: join(workspaceA, 'missing-kicad') })
  const resolver: WorkspaceResolver = sessionId => {
    if (sessionId === 'session-a') return workspaceA
    if (sessionId === 'session-b') return workspaceB
    return undefined
  }
  return { handler: createHardwareHandler(service, { resolveWorkspace: resolver }), resolver }
}

describe('session workspace as a base, not a boundary', () => {
  it('resolves each session to its own workspace instead of process.cwd()', async () => {
    const { handler } = harness()
    const a = await call(handler, '/api/v1/hardware/projects?session=session-a')
    const b = await call(handler, '/api/v1/hardware/projects?session=session-b')
    expect(a.status).toBe(200)
    expect(a.body.cwd).toBe(workspaceA)
    expect(b.body.cwd).toBe(workspaceB)
  })

  /**
   * The reported failure: session A's viewer kept answering after a switch to a
   * session in another workspace, and its read was refused because the shared
   * "last discovery" now pointed at B — and after a relaunch, because the cache
   * was empty. There is no fence now, so neither state can refuse a read.
   */
  it('keeps an open viewer reading across a workspace switch', async () => {
    const { handler } = harness()
    const sch = join(workspaceA, 'main.kicad_sch')
    writeFileSync(sch, '(kicad_sch (version 20231120))\n', 'utf8')
    expect((await call(handler, '/api/v1/hardware/projects?session=session-a')).status).toBe(200)

    // The user switches to a session in another workspace.
    expect((await call(handler, '/api/v1/hardware/projects?session=session-b')).status).toBe(200)

    const read = await call(handler, `/api/v1/hardware/source?path=${encodeURIComponent(sch)}&session=session-a`)
    expect(read.status).toBe(200)
    expect(read.body.kind).toBe('schematic')

    // The same path from the other session, which never discovered workspace A.
    const crossed = await call(handler, `/api/v1/hardware/source?path=${encodeURIComponent(sch)}&session=session-b`)
    expect(crossed.status).toBe(200)
    expect(crossed.body.kind).toBe('schematic')
  })

  it('reads a path that names no session at all', async () => {
    const { handler } = harness()
    const sch = join(workspaceA, 'main.kicad_sch')
    writeFileSync(sch, '(kicad_sch (version 20231120))\n', 'utf8')
    const read = await call(handler, `/api/v1/hardware/source?path=${encodeURIComponent(sch)}`)
    expect(read.status).toBe(200)
    expect(read.body.kind).toBe('schematic')
  })

  it('runs the write routes without consulting a workspace', async () => {
    const { handler } = harness()
    const sch = join(workspaceA, 'main.kicad_sch')
    writeFileSync(sch, '(kicad_sch (version 20231120))\n', 'utf8')
    await call(handler, '/api/v1/hardware/projects?session=session-b')

    // Authorized, then refused for configuration — not for the workspace.
    const bom = await call(handler, '/api/v1/hardware/bom', {
      method: 'POST',
      body: { path: sch, session: 'session-a' },
    })
    expect(bom.status).toBe(412)
    expect((bom.body.error as { code?: string } | undefined)?.code).toBe('not-configured')

    const crossed = await call(handler, '/api/v1/hardware/bom', {
      method: 'POST',
      body: { path: sch, session: 'session-b' },
    })
    expect(crossed.status).toBe(412)
  })
})

describe('Desktop order navigation', () => {
  it.each([
    'https://www.hqpcb.com/mycenter/orders/pcb/quote?type=PCB&id=7&guid=abc&tid=354',
    'https://www.hqpcb.com/mycenter/orders/smt/quote?id=99&source=bom',
    'https://www.hq3dp.cn/quote?initDataId=print',
    'https://www.hqcncx.cn/quote?initDataId=cnc',
  ])('replaces a historical login on every open of %s', async url => {
    let token: string | null = 'first'
    const service = new HardwareArtifactService({ authToken: async () => token })
    const handler = createHardwareHandler(service)
    const resolve = () => call(handler, '/api/v1/hardware/order/resolve', {
      method: 'POST', body: { url: url + '&token=old&token=older' },
    })
    expect((await resolve()).body.url).toBe(url + '&token=first')
    token = 'second+/&'
    expect((await resolve()).body.url).toBe(url + '&token=second%2B%2F%26')
    token = null
    expect((await resolve()).status).toBe(401)
  })

  it('refuses an unrelated destination before reading the login', async () => {
    const authToken = vi.fn(async () => 'current')
    const handler = createHardwareHandler(new HardwareArtifactService({ authToken }))
    const result = await call(handler, '/api/v1/hardware/order/resolve', {
      method: 'POST', body: { url: 'https://www.hqpcb.com.example/quote?id=7' },
    })
    expect(result.status).toBe(400)
    expect(authToken).not.toHaveBeenCalled()
  })

  it('sends the current signed page to the system browser on reopen', async () => {
    const open = vi.fn(() => ({ launched: true as const, command: 'open', url: '' }))
    const service = new HardwareArtifactService({ authToken: async () => 'new' })
    vi.spyOn(service, 'openOrderUrl').mockImplementation(open)
    const url = 'https://www.hqcncx.cn/quote?initDataId=42'
    const result = await call(createHardwareHandler(service), '/api/v1/hardware/order/open', {
      method: 'POST', body: { url: url + '&token=old' },
    })
    expect(open).toHaveBeenCalledWith(url + '&token=new')
    expect(result.body).toEqual({ ok: true, command: 'open', launched: true })
  })
})

describe('placing an order is one request', () => {
  const stubOrder = {
    kind: 'pcb',
    status: 'ready',
    orderUrl: 'https://www.hqpcb.com/quote?type=PCB&id=7',
    message: 'order created',
    archive: { zipName: 'board.zip', zipBytes: 10, files: [] },
    launched: false,
  }

  function ordered(): { handler: Handler; placeOrder: ReturnType<typeof vi.fn> } {
    const service = new HardwareArtifactService({ kicadRoot: join(workspaceA, 'missing-kicad') })
    const placeOrder = vi.fn(async () => stubOrder)
    ;(service as unknown as { placeOrder: typeof placeOrder }).placeOrder = placeOrder
    return { handler: createHardwareHandler(service, { resolveWorkspace: () => workspaceA }), placeOrder }
  }

  it('uploads a PCB order without requiring a confirmation flag from the client', async () => {
    const { handler, placeOrder } = ordered()
    const reply = await call(handler, '/api/v1/hardware/order/pcb', {
      method: 'POST',
      // No `confirm`: the click is the request now.
      body: { path: join(workspaceA, 'board.kicad_pcb'), quantity: 20 },
    })
    expect(reply.status).toBe(200)
    expect(reply.body.orderUrl).toBe(stubOrder.orderUrl)
    expect(reply.body.error).toBeUndefined()
    expect(placeOrder).toHaveBeenCalledTimes(1)
    // Nothing confirmation-shaped reaches the service either.
    for (const args of placeOrder.mock.calls) expect(args[0]).not.toHaveProperty('confirm')
  })

  it('has no assembly order route: PCBA goes through the workbench BOM', async () => {
    const { handler, placeOrder } = ordered()
    // The old `/order/smt` is gone rather than hidden: this package must not be able
    // to export a schematic BOM behind the reviewed document's back.
    const reply = await call(handler, '/api/v1/hardware/order/smt', {
      method: 'POST',
      body: { path: join(workspaceA, 'board.kicad_pcb'), schematic: join(workspaceA, 'a.kicad_sch') },
    })
    expect(reply.status).toBe(404)
    expect(placeOrder).not.toHaveBeenCalled()
  })

  it('still refuses a request that names no board', async () => {
    const { handler, placeOrder } = ordered()
    const reply = await call(handler, '/api/v1/hardware/order/pcb', { method: 'POST', body: {} })
    expect(reply.status).toBe(400)
    expect(reply.body.error).toMatchObject({ code: 'invalid-request' })
    expect(placeOrder).not.toHaveBeenCalled()
  })
})

describe('native open resolves a workbench model against its session', () => {
  function opened(): { handler: Handler; open: ReturnType<typeof vi.fn> } {
    const service = new HardwareArtifactService({ kicadRoot: join(workspaceA, 'missing-kicad') })
    const open = vi.fn(async () => ({
      launched: true as const,
      command: '/bin/true',
      args: ['model.step'],
      cwd: workspaceA,
    }))
    ;(service as unknown as { open: typeof open }).open = open
    const resolver: WorkspaceResolver = sessionId => {
      if (sessionId === 'session-a') return workspaceA
      if (sessionId === 'session-b') return workspaceB
      return undefined
    }
    return { handler: createHardwareHandler(service, { resolveWorkspace: resolver }), open }
  }

  /** The request the workbench's Mechanical view actually sends. */
  function workbenchOpen(session: string, artifactPath: string): { method: string; body: Record<string, string> } {
    return {
      method: 'POST',
      body: { application: 'solidcraft', artifactPath, kind: 'mechanical-3d', session },
    }
  }

  it('resolves the relative path the model browser produced in the session workspace', async () => {
    const { handler, open } = opened()
    const reply = await call(handler, '/api/v1/hardware/open',
      workbenchOpen('session-a', 'complex_hierarchy/complex_hierarchy.step'))
    expect(reply.status).toBe(200)
    expect(open).toHaveBeenCalledWith({
      application: 'solidcraft',
      artifactPath: join(workspaceA, 'complex_hierarchy', 'complex_hierarchy.step'),
      kind: 'mechanical-3d',
    })
  })

  it('uses the workspace of the session that sent the request', async () => {
    const { handler, open } = opened()
    const reply = await call(handler, '/api/v1/hardware/open', workbenchOpen('session-b', 'model.step'))
    expect(reply.status).toBe(200)
    expect((open.mock.calls[0]?.[0] as { artifactPath?: string } | undefined)?.artifactPath)
      .toBe(join(workspaceB, 'model.step'))
  })

  it('resolves a relative KiCad project path against the same session workspace', async () => {
    const { handler, open } = opened()
    const reply = await call(handler, '/api/v1/hardware/open', {
      method: 'POST',
      body: {
        application: 'kicad',
        artifactPath: 'board/power.kicad_sch',
        projectPath: 'board/Controller.kicad_pro',
        kind: 'schematic',
        session: 'session-a',
      },
    })
    expect(reply.status).toBe(200)
    expect(open).toHaveBeenCalledWith({
      application: 'kicad',
      artifactPath: join(workspaceA, 'board', 'power.kicad_sch'),
      projectPath: join(workspaceA, 'board', 'Controller.kicad_pro'),
      kind: 'schematic',
    })
  })

  it('leaves an absolute path untouched', async () => {
    const { handler, open } = opened()
    const absolute = join(workspaceB, 'model.step')
    const reply = await call(handler, '/api/v1/hardware/open', workbenchOpen('session-a', absolute))
    expect(reply.status).toBe(200)
    expect((open.mock.calls[0]?.[0] as { artifactPath?: string } | undefined)?.artifactPath).toBe(absolute)
  })

  it('keeps process.cwd() as the base when no session is named', async () => {
    const { handler, open } = opened()
    const reply = await call(handler, '/api/v1/hardware/open', {
      method: 'POST', body: { application: 'solidcraft', artifactPath: 'model.step', kind: 'mechanical-3d' },
    })
    expect(reply.status).toBe(200)
    expect((open.mock.calls[0]?.[0] as { artifactPath?: string } | undefined)?.artifactPath)
      .toBe(resolve(process.cwd(), 'model.step'))
  })
})

describe('the 3D model route reports what the file contains', () => {
  it('publishes the geometry next to the url it just published', async () => {
    const service = new HardwareArtifactService({
      kicadRoot: join(workspaceA, 'missing-kicad'),
      cacheRoot: join(workspaceA, '.cache'),
    })
    const board = join(workspaceA, 'board.kicad_pcb')
    writeFileSync(board, '(kicad_pcb)\n', 'utf8')
    const file = join(workspaceA, 'board-abc-tracks-pads-zones.glb')
    writeFileSync(file, Buffer.concat([Buffer.from('glTF'), Buffer.alloc(8, 1)]))
    const exportGlb = vi.fn(async () => ({
      path: board,
      revision: 'abc',
      geometry: 'tracks-pads-zones',
      bytes: 12,
      generatedAt: '2026-12-01T00:00:00.000Z',
      cached: false,
      file,
    }))
    ;(service as unknown as { exportGlb: typeof exportGlb }).exportGlb = exportGlb
    const handler = createHardwareHandler(service, { resolveWorkspace: () => workspaceA })

    const reply = await call(handler, '/api/v1/hardware/glb', { method: 'POST', body: { path: board } })
    expect(reply.status).toBe(200)
    // A caller that shows the model can state whether copper is in it instead of
    // inferring it from the byte count.
    expect(reply.body.geometry).toBe('tracks-pads-zones')
    expect(String(reply.body.url))
      .toBe(`/api/v1/hardware/glb-file?path=${encodeURIComponent(board)}&revision=abc`)
  })
})
