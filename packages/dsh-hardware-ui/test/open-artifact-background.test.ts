// @vitest-environment jsdom
/**
 * Opening a native editor hands the foreground to that editor.
 *
 * On macOS the Desktop shell must leave fullscreen and hide the workspace
 * after the Host confirms the launch, otherwise a fullscreen workbench stays in
 * its own Space and the opened KiCad window is not visible. Browser sessions
 * have no `window.dshDesktop` bridge and keep working unchanged.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openArtifact } from '../src/client/transport.js'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('openArtifact', () => {
  it('asks the Desktop shell to step back once the launch succeeds', async () => {
    const hideForExternalApp = vi.fn(async () => {})
    vi.stubGlobal('dshDesktop', { hideForExternalApp })
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }))
    vi.stubGlobal('fetch', fetchMock)

    await openArtifact({
      application: 'kicad', artifactPath: '/lab/Controller.kicad_sch',
      projectPath: '/lab/Controller.kicad_pro', kind: 'schematic', session: 's',
    })

    expect(fetchMock).toHaveBeenCalledWith('/api/v1/hardware/open', expect.objectContaining({ method: 'POST' }))
    expect(hideForExternalApp).toHaveBeenCalledOnce()
  })

  it('keeps the workspace in front when the native launch fails', async () => {
    const hideForExternalApp = vi.fn(async () => {})
    vi.stubGlobal('dshDesktop', { hideForExternalApp })
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false, status: 422, json: async () => ({ ok: false, error: { code: 'INVALID_PATH', message: 'missing' } }),
    })))

    await expect(openArtifact({
      application: 'kicad', artifactPath: '/lab/missing.kicad_sch', kind: 'schematic',
    })).rejects.toThrow()
    expect(hideForExternalApp).not.toHaveBeenCalled()
  })

  it('launches without a Desktop bridge', async () => {
    vi.stubGlobal('dshDesktop', undefined)
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) })))

    await expect(openArtifact({
      application: 'kicad', artifactPath: '/lab/Controller.kicad_sch', kind: 'schematic',
    })).resolves.toBeUndefined()
  })
})
